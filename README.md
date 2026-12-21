# Academical Calendar

A first Google-Calendar-inspired calendar prototype for academic planning.

## Run locally

```bash
python3 -m http.server 8000
```

Open <http://localhost:8000>.

## CLI for Pi and the terminal

Use Node.js 22.12+ and sign in to the **web app** once to create the cloud state. Then run:

```sh
npm install
npm link             # or replace academical below with node cli/index.mjs
academical login     # open the printed localhost link and sign in with the same Google account
academical calendars --json
academical today --json
```

The temporary login page listens on loopback for three minutes. Firebase Authentication must allow `localhost` as an authorized domain. For a remote shell, forward a port (`ssh -L 8765:127.0.0.1:8765 HOST`) and use `academical login --port 8765`. No admin credentials or running web app are required. The CLI stores a Firebase refresh token **in plaintext**, owner-only on Unix, in `~/.config/academical/<projectId>.json`. This grants the signed-in user's Firebase access, not just read access. Only use it with trusted local accounts and agents. `academical logout` removes the local file; it does not revoke sessions elsewhere.

Pi can run the CLI directly via Bash. See `AGENTS.md` for usage guidance. Examples:

```sh
academical week --json
academical search 'lab' --from 2026-07-01 --to 2026-07-31
academical free --date tomorrow --from 08:00 --to 18:00 --duration 2h --zone Asia/Seoul
academical stats --last 7d
academical calendar-add 'Lab'
academical add 'Writing' --calendar research --start 'tomorrow 14:00' --end '16:00' --dry-run
academical add 'Standup' --start '2026-07-06 09:00' --end 09:30 --repeat weekdays --until 2026-07-31
academical update EVENT_ID --occurrence 2026-07-07 --start 10:00
academical delete EVENT_ID --series --dry-run
academical papers add 'Paper title' --calendar research
academical papers list
academical papers done PAPER_ID
```

- Commands print JSON (`--json` for compact output). See `academical COMMAND --help`. Use `--dry-run` to preview data changes. To delete, replace `--dry-run` with `--confirm`. No bulk-delete command is provided.
- Events/search default to today plus six days, inclusive, up to 366 days. `week` starts Monday. Queries cover all active calendars regardless of browser visibility, excluding browser-only deadline overlays. Names or IDs work with `--calendar`; new events default to the first active calendar and one hour. All-day events block availability. Stats sum timed event minutes, including overlaps.
- Times are floating wall times as in the browser. `--zone` sets the local zone for relative dates and time validation, not conversion of existing events. Recurring edits require `--series` or `--occurrence DATE`; a single edit creates a detached event. `papers add` saves the supplied text literally without browser metadata lookup.
- The CLI reads Firestore, not localStorage. Each write patches changed fields only if the document version still matches. On a conflict, read again before retrying. Avoid simultaneous browser edits: the existing web sync may ask which version to keep for edits/deletions. Choose cloud only if it includes everything you want to keep; download both copies if unsure.

`academical snapshot` saves a timestamped, owner-only JSON backup in `~/.local/share/academical/snapshots/`. It contains the complete signed-in user’s Academical Firestore document in typed REST format, including archived calendars, but not authentication credentials or unsynced browser data. Backups are not encrypted; keep them private. `--dry-run` previews without writing.

Run `npm run test:cli` for offline tests; no account or database required.

## Current prototype

- Defaults to the actual current date/time, with sample events seeded in July 2026 to match the provided reference capture
- Week, Month, 4-week, and GitHub-style Heatmap views; the Deadlines sidebar panel internalizes the `/deadlines` venue list with persisted tag filters
- Week view uses a Google Calendar-style per-hour timeline grid; optional hidden hours can be enabled and configured in Settings (off by default, with a default range of 00:00–08:00; overnight ranges such as 22:00–06:00 are supported); press `2` again to show all 24 hours; drag across hour boxes to create an event for that selected range
- Weeks start on Monday
- Keyboard shortcuts: `/` focus event search, `j` future, `k` past, `t` current time, `p` open Add paper modal, `o` open DBLP publication search (Enter sends the request), `a` all calendars, `q`/`w`/`e`/`r` solo calendars 1–4, `Ctrl+1`–`Ctrl+4` sidebar panels, `1` GitHub heatmap, `2` week (press again to toggle all 24 hours), `3` month, `4` four weeks, `Backspace` delete focused edit event
- Google Calendar-style top bar, configurable left/bottom/right multipanel sidebar, month grid, GitHub-style worked-hours heatmap spanning the first-to-last visible selected-calendar event or a rolling current-date-minus-one-year range with compact near-cursor clicked-day details, and an expanded bottom sidebar in heatmap mode
- Create/edit/delete events; drag all-day or timed event chips between dates in Month and 4-week views; Create event defaults to the earliest currently visible calendar; Time analysis sidebar panel summarizes all visible events in the current view and includes a color-banded working-hours-per-week scatter chart plus a weekly cumulative read/code/write/meet activity chart
- Repeating events: daily, weekly, and every weekday, with an optional end date
- Deleting a recurring event occurrence removes only that instance; `Delete recurring` removes the full series
- Search events and query DBLP publications from the `o` shortcut; DBLP requests are only sent after pressing Enter
- Paper task queue: paste paper titles, DOIs, or arXiv, ACM Digital Library, USENIX (including legacy `/system/files/conference/.../...-paper-....pdf` links), Nature, Science, Cell, and Semantic Scholar URLs; Nature, Science, and Cell metadata loads directly from Crossref using its browser CORS support, while arXiv and other DOI links use the Cloudflare Worker metadata proxy (all with static-link fallback); track queued and read papers separately; assign papers to events whose first four characters are `read`; assigned or exact-title-matched papers move to Read papers and return to the queue if the assigned event is deleted
- Toggle calendar categories, drag-and-drop reorder calendars, edit calendar name/color with an Edit calendar modal, use the 16 CSS basic colors plus `transparent` and `rebeccapurple`, open a Create calendar modal from the always-visible `+` button, create blank calendars or import `.ics` files, archive each calendar with its hover-only row-level `×` action, expand/collapse Archived calendars, select archived calendars for viewing/analysis, restore archived calendars, or permanently delete them
- Events persist in `localStorage`
- Optional Firebase Google sign-in sync for events, imported calendars, calendar names/colors/order, paper tasks, and calendar visibility

No build step is required; this is a static HTML/CSS/JS app.

## Directory structure

```text
academical/
├── .gitignore                    Ignored dependencies and generated test output
├── README.md                     Project documentation
├── index.html                    Static application shell and modal markup
├── styles.css                    Application layout and component styles
├── google-api-config.js           Optional Firebase and Worker configuration
├── deadlines.json                 Conference deadline data
├── src/
│   ├── app.js                    Application state, startup, orchestration, and persistence
│   ├── sync.js                   Firebase auth, Firestore sync, comparison, and conflicts
│   ├── calendar/                 View-specific calendar rendering and interactions
│   │   ├── heatmap.js
│   │   ├── week.js
│   │   ├── month.js
│   │   └── four-week.js
│   └── panels/                   Sidebar panel modules
│       ├── calendar.js           Calendar visibility, ordering, and archive controls
│       ├── papers.js             Paper tasks, metadata, DBLP search, and assignments
│       ├── analysis.js            Time-analysis and activity charts
│       └── deadlines.js           Conference deadline loading, filtering, and timers
├── worker/
│   ├── index.js                  Cloudflare Worker entry point and API routing
│   ├── papers.js                 arXiv and ACM/Crossref metadata proxy logic
│   └── researchr.js              Conference deadline update logic
├── tests/
│   └── academical.spec.js         Playwright regression and interaction tests
├── package.json                   Test scripts and development dependencies
├── package-lock.json              npm dependency lockfile
├── playwright.config.js           Playwright and local server configuration
└── wrangler.toml                  Cloudflare Worker deployment configuration
```

Generated or installed directories such as `node_modules/` and `test-results/` are not part of the source tree.

## Tests

```bash
npm install
npm test
```

The Playwright suite lives in `tests/academical.spec.js` and starts a local static server automatically.

## Firebase sync

This project mirrors Pinder's Firebase setup using `google-api-config.js` plus Firebase compat CDN scripts. Sign in with Google from the top bar to sync:

- events
- recurring-event exceptions
- paper tasks
- calendar visibility toggles and archived calendars

Firestore path:

```text
users/{uid}/academical/state
```

## Metadata and deadline proxy

`worker/index.js` provides a Cloudflare Worker that validates and proxies arXiv metadata, retrieves USENIX presentation metadata (including legacy technical-sessions pages), resolves DOI metadata through Crossref (with an ACM DL metadata fallback for USENIX `10.5555` papers), and checks Researchr for newly published conference deadlines. It caches successful responses and enables CORS for the static GitHub Pages client. Nature, Science, and Cell use Crossref directly because its API returns `Access-Control-Allow-Origin: *`; Cell PII identifiers are first matched against Crossref's `alternative-id` field, so these sources do not require a Worker route.

Authenticate and deploy it on the Cloudflare Workers free plan:

```bash
npx wrangler login
npx wrangler deploy
```

Wrangler prints a URL similar to:

```text
https://academical-arxiv.YOUR-SUBDOMAIN.workers.dev
```

Copy that URL into `paperMetadataUrl` and `deadlineUpdatesUrl` (or the backwards-compatible `arxivMetadataUrl`) in `google-api-config.js`. Test the deployed proxy with:

```bash
curl 'https://academical-arxiv.YOUR-SUBDOMAIN.workers.dev/?id=2505.17716'
curl 'https://academical-arxiv.YOUR-SUBDOMAIN.workers.dev/?doi=10.1145%2F3728973'
curl 'https://academical-arxiv.YOUR-SUBDOMAIN.workers.dev/?usenix=osdi25-zhang-tony'
curl 'https://academical-arxiv.YOUR-SUBDOMAIN.workers.dev/?usenix=osdi14-devecsery&legacy=1'
curl 'https://academical-arxiv.YOUR-SUBDOMAIN.workers.dev/?conference=OOPSLA&year=2027'
```
