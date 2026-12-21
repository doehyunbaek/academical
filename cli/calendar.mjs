import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { defaultCalendars, doesEventStartOnDate } from '../src/calendar/model.mjs';

export function calendars(s) {
  const order = s.calendarOrderIds ?? [];
  const rank = id => order.includes(id) ? order.indexOf(id) : Infinity;
  return [...defaultCalendars, ...(s.customCalendars ?? [])]
    .filter(c => !s.deletedCalendarIds?.includes(c.id))
    .map(c => ({ ...c, name: s.calendarNameOverrides?.[c.id] || c.name,
      color: s.calendarColorOverrides?.[c.id] || c.color, archived: !!s.archivedCalendarIds?.includes(c.id) }))
    .sort((a, b) => rank(a.id) - rank(b.id));
}

export function calendarId(s, name) {
  const list = calendars(s).filter(c => !c.archived);
  const match = list.find(c => c.id === name);
  if (match) return match.id;
  const names = name === undefined ? list.slice(0, 1) : list.filter(c => c.name.toLowerCase() === name.toLowerCase());
  if (names.length !== 1) throw new Error('Specify a unique active calendar ID from academical calendars');
  return names[0].id;
}

export function title(value) {
  if (!value.trim()) throw new Error('Title cannot be empty');
  return value.trim();
}

// The browser stores floating wall times. Use the user's zone for relative dates,
// then do calendar arithmetic without converting the stored clock values to UTC.
export function day(value = 'today') {
  const now = DateTime.local();
  if (value === 'today' || value === 'tomorrow') value = now.plus({ days: Number(value === 'tomorrow') }).toISODate();
  const date = DateTime.fromISO(value, { zone: 'utc' });
  if (!date.isValid || date.toISODate() !== value) throw new Error('Use YYYY-MM-DD, today or tomorrow');
  return date;
}

function clock(value) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('Use HH:mm (24-hour clock)');
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}

function moment(value, fallback) {
  const parts = value.trim().split(/[ T]/);
  const time = parts.pop();
  const date = parts.length ? day(parts.join(' ')) : fallback;
  if (!date) throw new Error('Include a date with --start');
  const dt = date.plus({ minutes: clock(time) });
  const local = dt.setZone('local', { keepLocalTime: true });
  if (!local.isValid || local.hour !== dt.hour) throw new Error('Invalid local time');
  return dt;
}

function span(e, date) {
  const start = date.plus({ minutes: e.time ? clock(e.time) : 0 });
  const days = e.durationDays || 1;
  const end = start.plus(e.time ? { days: days - 1, minutes: e.durationMinutes ?? 60 } : { days });
  return { start, end };
}

const stamp = dt => dt.toFormat("yyyy-MM-dd'T'HH:mm");

export function query(s, from, to, { calendar, search } = {}) {
  const stop = to.plus({ days: 1 });
  if (to < from || stop.diff(from, 'days').days > 366) throw new Error('Select 1–366 days');
  const ids = calendar === undefined ? calendars(s).filter(c => !c.archived).map(c => c.id) : [calendarId(s, calendar)];
  const rows = [];
  for (const event of s.events) {
    const { instanceOverrides = {}, excludedDates, ...base } = event;
    if (event.date > to.toISODate()) continue;
    const recurring = (event.repeat ?? 'none') !== 'none';
    const lookback = Math.max(...[base, ...Object.values(instanceOverrides)].map(e => (e.durationDays || 1) + Math.floor((e.durationMinutes || 0) / 1440)));
    const earliest = from.minus({ days: lookback });
    if ((recurring ? event.repeatUntil : event.date) < earliest.toISODate()) continue;
    let date = recurring && event.date < earliest.toISODate() ? earliest : day(event.date);
    for (; date < stop; date = recurring ? date.plus({ days: 1 }) : stop) {
      const key = date.toISODate();
      if (!doesEventStartOnDate(event, key)) continue;
      const e = { ...base, ...instanceOverrides[key], date: key };
      if (!ids.includes(e.calendar)) continue;
      if (search && !`${e.title} ${e.notes ?? ''}`.toLowerCase().includes(search.toLowerCase())) continue;
      const { start, end } = span(e, date);
      if (start < from && end <= from) continue;
      rows.push({ ...e, id: event.id, start: stamp(start), end: stamp(end) });
    }
  }
  return rows.sort((a, b) => a.start.localeCompare(b.start));
}

export function free(s, opts) {
  const date = day(opts.date);
  let cursor = clock(opts.from);
  const end = clock(opts.to);
  if (cursor >= end || !/^[1-9]\d*[mh]$/.test(opts.duration)) throw new Error('Use an increasing time window and duration like 30m or 2h');
  const min = parseInt(opts.duration) * (opts.duration.endsWith('h') ? 60 : 1);
  const slots = [];
  function gap(until) {
    const time = minutes => stamp(date.plus({ minutes }));
    if (until - cursor >= min) slots.push({ start: time(cursor), end: time(until) });
  }
  for (const e of query(s, date, date, opts)) {
    const { start, end: finish } = span(e, day(e.date));
    if (finish <= start) continue;
    gap(Math.min(end, start.diff(date, 'minutes').minutes));
    cursor = Math.max(cursor, finish.diff(date, 'minutes').minutes);
    if (cursor >= end) break;
  }
  gap(end);
  return slots;
}

export function stats(s, opts) {
  if (!/^[1-9]\d*d$/.test(opts.last)) throw new Error('Use --last 7d (1–366 days)');
  const to = day(), from = to.minus({ days: parseInt(opts.last) - 1 });
  const events = query(s, from, to, opts);
  const minutes = new Map();
  for (const e of events.filter(e => e.time)) {
    const { start, end } = span(e, day(e.date));
    const duration = (Math.min(end, to.plus({ days: 1 })) - Math.max(start, from)) / 60000;
    minutes.set(e.calendar, (minutes.get(e.calendar) ?? 0) + duration);
  }
  return { from: from.toISODate(), to: to.toISODate(), count: events.length, timedMinutes: Object.fromEntries(minutes) };
}

export function mutate(s, command, arg, opts) {
  const create = command === 'add';
  const matches = s.events.filter(e => e.id === arg);
  if (!create && matches.length !== 1) throw new Error('Expected one exact event ID');
  const source = create ? { id: randomUUID(), title: title(arg), calendar: calendarId(s, opts.calendar), repeat: 'none', notes: '', durationDays: 1, durationMinutes: 60 } : matches[0];
  const recurring = source.repeat && source.repeat !== 'none';
  if (recurring && !!opts.series === !!opts.occurrence) throw new Error('Choose --series or --occurrence YYYY-MM-DD');
  if (!recurring && (opts.series || opts.occurrence)) throw new Error('Not a recurring event');
  const key = opts.occurrence && day(opts.occurrence).toISODate();
  if (key && !doesEventStartOnDate(source, key)) throw new Error('No occurrence on that date');
  const exclude = () => { source.excludedDates = [...(source.excludedDates ?? []), key].sort(); };
  if (command === 'delete') {
    if (key) exclude();
    else s.events.splice(s.events.indexOf(source), 1);
    return { deleted: source.id, occurrence: key ?? null, title: source.title };
  }
  const e = { ...source };
  if (key) {
    Object.assign(e, source.instanceOverrides?.[key], { date: key, id: randomUUID(), repeat: 'none' });
    delete e.excludedDates; delete e.instanceOverrides; delete e.repeatUntil;
    exclude(); // Detach just this occurrence, including moves to another day.
  }
  if (opts.title !== undefined) e.title = title(opts.title);
  if (opts.notes !== undefined) e.notes = opts.notes;
  if (opts.calendar !== undefined) e.calendar = calendarId(s, opts.calendar);
  if (opts.repeat) e.repeat = opts.repeat;
  if (opts.until) {
    if (e.repeat === 'none') throw new Error('--until requires --repeat');
    e.repeatUntil = day(opts.until).toISODate();
  }
  if (opts.allDay) {
    if (opts.start || opts.end) throw new Error('Do not combine --all-day with times');
    e.date = day(opts.allDay).toISODate(); e.time = ''; e.durationDays = 1;
  } else {
    if (create && !opts.start) throw new Error('Specify --start or --all-day');
    if (opts.start) {
      const start = moment(opts.start, e.date ? day(e.date) : undefined);
      e.date = start.toISODate(); e.time = start.toFormat('HH:mm');
    }
    if (opts.end) {
      if (!e.time) throw new Error('Set --start for timed events');
      const date = day(e.date);
      const end = moment(opts.end, date);
      const minutes = end.diff(date, 'minutes').minutes - clock(e.time);
      if (minutes <= 0) throw new Error('End must be after start');
      e.durationDays = 1 + Math.floor(minutes / 1440);
      e.durationMinutes = minutes % 1440;
    }
  }
  if (e.repeatUntil && e.repeatUntil < e.date) throw new Error('Repeat end precedes start');
  if (create || key) s.events.push(e);
  else Object.assign(source, e);
  return e;
}
