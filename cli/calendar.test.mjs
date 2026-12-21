import test from 'node:test';
import assert from 'node:assert/strict';
import { Settings } from 'luxon';
import { day, query, mutate, free, stats } from './calendar.mjs';
import { runWithState, snapshotDocument } from './storage.mjs';

const monday = day('2026-07-06');
const add = (s, args = {}) => mutate(s, 'add', 'Lab meeting', { start: '2026-07-06 09:00', calendar: 'research', ...args });

test('range expands weekly rules, exceptions, overrides and detached edits', () => {
  const s = { events: [] };
  const e = add(s, { repeat: 'weekly', until: '2026-07-27' });
  e.instanceOverrides = { '2026-07-13': { time: '10:00', notes: 'new room' } };
  assert.throws(() => mutate(s, 'delete', e.id, {}), /series/);
  mutate(s, 'delete', e.id, { occurrence: '2026-07-20' });
  const end = day('2026-08-03');
  const meetings = () => query(s, monday, end);
  assert.deepEqual(meetings().map(row => row.start), ['2026-07-06T09:00','2026-07-13T10:00','2026-07-27T09:00']);
  mutate(s, 'update', e.id, { occurrence: '2026-07-13', start: '2026-07-14 11:00' });
  assert.equal(meetings()[1].notes, 'new room');
  assert.equal(meetings()[1].start, '2026-07-14T11:00');
  assert.notEqual(meetings()[1].id, e.id);
  mutate(s, 'delete', e.id, { series: true });
  assert.equal(meetings().length, 1);
});

test('query filters calendars, respects renamed calendars and preserves unknown data', () => {
  const s = { events: [], calendarNameOverrides: { research: 'Lab' }, archivedCalendarIds: ['personal'] };
  const e = add(s, { calendar: 'lab', end: '10:30' });
  e.other = ['custom'];
  mutate(s, 'update', e.id, { start: '11:00' });
  assert.deepEqual(e.other, ['custom']);
  assert.equal(query(s, monday, monday, { search: 'MEET', calendar: 'research' })[0].end, '2026-07-06T12:30');
  assert.throws(() => add(s, { calendar: 'personal' }));
  assert.throws(() => add(s, { end: '08:00' }));
  assert.throws(() => day('2026-02-29'));
  assert.throws(() => query(s, monday, monday.plus({ days: 366 })));
});

test('availability merges overlapping and overnight events and blocks full days', () => {
  const s = { events: [] };
  const options = { date: '2026-07-06', from: '08:00', to: '13:00', duration: '1h' };
  add(s, { start: '2026-07-05 23:00', end: '2026-07-06 09:30' });
  add(s, { end: '11:00' });
  add(s, { start: '2026-07-06 09:30' });
  assert.deepEqual(free(s, options), [{ start: '2026-07-06T11:00', end: '2026-07-06T13:00' }]);
  mutate(s, 'add', 'Holiday', { allDay: options.date });
  assert.deepEqual(free(s, options), []);
});

test('relative dates and timed statistics use calendar zone', t => {
  t.after(() => Settings.resetCaches());
  t.after(() => { Settings.defaultZone = 'system'; Settings.now = Date.now; });
  Settings.now = () => Date.parse('2026-07-05T18:00:00Z');
  Settings.defaultZone = 'Asia/Seoul';
  const s = { events: [] };
  add(s, { start: 'today 09:00', repeat: 'weekdays' });
  assert.equal(day('tomorrow').toISODate(), '2026-07-07');
  assert.equal(stats(s, { last: '7d' }).timedMinutes.research, 60);
});

const auth = { uid: 'fake', token: 'test' };
const snapshot = () => Response.json({ updateTime: '2026-07-06T12:00:00.123456Z', fields: {
  events: { arrayValue: {} }, unrelated: { timestampValue: '2026-07-06T12:00:00Z' },
} });

test('snapshot is read-only and retains unknown typed fields without auth headers', async () => {
  const doc = await snapshotDocument(auth, async (url, opts) => {
    assert.match(url, /users\/fake\/academical\/state$/);
    assert.equal(opts.method ?? 'GET', 'GET');
    return snapshot();
  });
  assert.deepEqual(doc, await snapshot().json());
});

test('read and dry-run never write; patch is field-masked and conditional', async () => {
  let writes = 0;
  const request = async (url, opts) => {
    if (!opts.method) return snapshot();
    writes++;
    const params = new URL(url).searchParams;
    assert.equal(params.get('currentDocument.updateTime'), '2026-07-06T12:00:00.123456Z');
    assert.deepEqual(params.getAll('updateMask.fieldPaths'), ['events', 'updatedAt']);
    const { fields } = JSON.parse(opts.body);
    assert.equal(fields.events.arrayValue.values[0].mapValue.fields.durationMinutes.integerValue, '60');
    assert.equal(fields.unrelated, undefined);
    return Response.json({ error: { status: 'FAILED_PRECONDITION' } }, { status: 400 });
  };
  assert.deepEqual(await runWithState(auth, s => s.events, false, request), []);
  assert.equal((await runWithState(auth, add, true, request)).dryRun, true);
  assert.equal(writes, 0);
  await assert.rejects(runWithState(auth, add, false, request), /concurrently/);
  assert.equal(writes, 1);
});
