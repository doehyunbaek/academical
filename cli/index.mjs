#!/usr/bin/env node
import { Command, Option } from 'commander';
import { Settings } from 'luxon';
import { randomUUID } from 'node:crypto';
import { authenticate, login, logout } from './auth.mjs';
import { runWithState, snapshotDocument } from './storage.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { calendars, calendarId, title, day, query, free, stats, mutate } from './calendar.mjs';

const cli = new Command('academical')
  .description('Manage Academical cloud data. Run login once. Dates: YYYY-MM-DD, today, tomorrow. Times: HH:mm.')
  .option('--json', 'compact JSON output')
  .option('--zone <name>', 'calendar wall-clock zone, e.g. Asia/Seoul (default: system)')
  .option('--dry-run', 'preview a change without saving it')
  .showHelpAfterError();
const print = result => console.log(JSON.stringify(result, null, cli.opts().json ? 0 : 2));
function cloud(cmd, fn) {
  cmd.action(async (...args) => {
    const { zone, dryRun } = cli.opts();
    if (zone) {
      Settings.defaultZone = zone;
      if (!Settings.defaultZone.isValid) throw new Error('Invalid time zone');
    }
    const auth = await authenticate();
    print(await runWithState(auth, s => fn(s, ...args), dryRun));
  });
}
const filter = cmd => cmd.option('--calendar <id>', 'active calendar ID or unique name');
const range = cmd => filter(cmd).option('--from <date>', 'first day (default today)').option('--to <date>', 'last day inclusive (default 7 days)');
const scope = cmd => cmd.option('--series', 'entire series').option('--occurrence <date>', 'one occurrence only; edits detach it');
const fields = cmd => filter(cmd).option('--start <datetime>', '"YYYY-MM-DD HH:mm" (date optional for edits)')
  .option('--end <datetime>', 'HH:mm or "YYYY-MM-DD HH:mm"').option('--all-day <date>', 'single all-day event').option('--notes <text>');

cli.hook('preAction', (_, command) => {
  if (cli.opts().dryRun && ['login', 'logout'].includes(command.name())) throw new Error('--dry-run only applies to calendar data');
});
cli.command('login').description('Sign in through a temporary localhost page').option('--port <number>', 'fixed callback port for SSH forwarding')
  .action(async opts => {
    if (opts.port !== undefined && (!/^\d+$/.test(opts.port) || Number(opts.port) > 65535)) throw new Error('Invalid callback port');
    print(await login(opts.port));
  });
cli.command('logout').description('Remove local credentials').action(async () => print(await logout()));
cli.command('snapshot').description('Back up the signed-in account’s complete Academical cloud document locally').action(async () => {
  const doc = await snapshotDocument(await authenticate());
  const dir = join(homedir(), '.local', 'share', 'academical', 'snapshots');
  const path = join(dir, new Date().toISOString().replaceAll(':', '-') + '.json');
  const dryRun = !!cli.opts().dryRun;
  if (!dryRun) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(path, JSON.stringify(doc, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  }
  print({ path, dryRun, updateTime: doc.updateTime, events: doc.fields.events.arrayValue.values?.length ?? 0 });
});
cloud(cli.command('calendars'), calendars);
cloud(cli.command('calendar-add <name>').option('--color <hex>', 'RGB hex', '#188038'), (s, name, opts) => {
  if (!/^#[a-f0-9]{6}$/i.test(opts.color)) throw new Error('Use #rrggbb');
  const item = { id: randomUUID(), name: title(name), color: opts.color, imported: true };
  (s.customCalendars ??= []).push(item);
  return item;
});
cloud(filter(cli.command('today')), (s, opts) => query(s, day(), day(), opts));
cloud(filter(cli.command('week').description('Current Monday through Sunday')), (s, opts) => {
  const start = day().startOf('week');
  return query(s, start, start.plus({ days: 6 }), opts);
});
function events(s, opts) {
  const start = day(opts.from);
  return query(s, start, opts.to ? day(opts.to) : start.plus({ days: 6 }), opts);
}
cloud(range(cli.command('events')), events);
cloud(range(cli.command('search <text>').description('Search titles and notes within a date range')), (s, search, opts) => events(s, { ...opts, search }));
cloud(filter(cli.command('free')).option('--date <day>', 'day to check', 'today').option('--duration <length>', 'minimum gap', '30m')
  .option('--from <time>', 'window start', '09:00').option('--to <time>', 'window end', '18:00'), free);
cloud(filter(cli.command('stats')).option('--last <days>', 'days including today', '7d'), stats);
cloud(fields(cli.command('add <title>')).addOption(new Option('--repeat <rule>').choices(['daily','weekly','weekdays']))
  .option('--until <date>', 'last repeat date inclusive'), (s, arg, opts) => mutate(s, 'add', arg, opts));
cloud(scope(fields(cli.command('update <id>'))).option('--title <text>'), (s, arg, opts) => {
  if (!['title','notes','start','end','allDay','calendar'].some(key => opts[key] !== undefined)) throw new Error('Specify at least one change');
  return mutate(s, 'update', arg, opts);
});
cloud(scope(cli.command('delete <id>')).option('--confirm', 'required for deletion'), (s, arg, opts) => {
  if (!opts.confirm && !cli.opts().dryRun) throw new Error('Preview with --dry-run or pass --confirm');
  return mutate(s, 'delete', arg, opts);
});
const papers = cli.command('papers');
cloud(papers.command('list'), s => s.paperTasks ?? []);
cloud(filter(papers.command('add <title>')), (s, input, opts) => {
  const task = { id: randomUUID(), title: title(input), calendar: calendarId(s, opts.calendar), done: false, createdAt: new Date().toISOString() };
  (s.paperTasks ??= []).push(task);
  return task;
});
cloud(papers.command('done <id>'), (s, id) => {
  const task = s.paperTasks?.find(t => t.id === id);
  if (!task) throw new Error('Unknown paper ID');
  if (!task.done) Object.assign(task, { done: true, readAt: new Date().toISOString() });
  return task;
});

try { await cli.parseAsync(); }
catch (err) {
  console.error(JSON.stringify({ error: err.message }));
  process.exitCode = 1;
}
