# tools/perf — measuring what a visitor actually waits for

Repo-only (excluded from the deploy, DECISION-8). None of these are part of `npm run check`; they answer the questions a
budget cannot: *how long does it take*, and *does the service worker do what we think*. Full results and method:
`docs/PERF-AUDIT-2026-10-04.md`.

| Script | Answers | Needs |
|---|---|---|
| `sizes.mjs` | Bytes per stage (boot / idle / starting a search / question text / later), raw · gzip · brotli. `--json` for one line. | `node build.js` first. Nothing else. |
| `browser.cjs` | Timings in real Chrome under phone throttling: first cards, search complete, bytes, long tasks, TBT, input delay — cold, deep-link, type-at-load and repeat visits. | `npm i --no-save playwright-core`, Google Chrome installed. |
| `shaped-server.cjs` | A local static server that behaves like GitHub Pages (gzip, ETag/304, `max-age=600`) **and** throttles the link itself, so service-worker fetches are slowed like page fetches. `GET /__stats` = files/bytes sent since the last call (`sent` lists every path answered in full); `GET /__swbump` = serve `sw.js` with a new `VERSION`; `GET /__redeploy` = change every ETag, as a GitHub Pages deploy does. | Node only. |
| `repeat.cjs` | DECISION-28 amendment: repeat visits with the worker live — return-then-search, return via a `?q=` link, third visit, Save-Data — time to a complete result and question files sent. | `shaped-server.cjs` running; playwright-core. |
| `pyq.cjs` | DECISION-46: what the PYQs cost — a plain visit must request no `pyq/` file nor `pyq.js`; the PYQs tab cold; a return visit with the HTTP cache cleared must serve the subject file from the worker; Practice from UPSC papers. | `shaped-server.cjs` running; playwright-core. |
| `redeploy.cjs` | PERF-PLAN-2026-12 R2: what a returning visitor downloads in the background after a deploy — two simulated deploys, each followed by a return visit with the HTTP cache cleared; lists every file sent in full. | `shaped-server.cjs` running; playwright-core. |
| `claim.cjs` | DECISION-29: does the worker end up holding every shard file, with nothing sent twice — first visit via `/` and via `?q=`, return visits with the HTTP cache cleared, and a worker upgrade. | `shaped-server.cjs` running; playwright-core. |

```bash
node build.js && node tools/perf/sizes.mjs
npm i --no-save playwright-core
node tools/perf/browser.cjs https://topperscopy.hashin.me/ 2
ROOT=$PWD PORT=8772 BPS=200000 RTT=150 node tools/perf/shaped-server.cjs &
node tools/perf/claim.cjs http://localhost:8772/ slow4g
```

## Measurement traps (each one cost a wrong number before it was found)

- **`localhost` never loads `gtag.js`** (DECISION-58), so a local run is ~180 KB and one ~100 ms task lighter than the live site.
  To include it, resolve `topperscopy.hashin.me` to the local server with Chrome's `--host-resolver-rules`.
- **A browser run against the live host counts as a visit in Google Analytics, unless it does all three.** GA4 now posts to
  `https://www.google.com/g/collect`, a host the old "block `*.google-analytics.com`" recipe never covered; the audit's first run sent 59 hits that way.
  (1) add the init script `window['ga-disable-G-VTL4V9JQBH'] = true;`; (2) launch Chrome with
  `--host-resolver-rules=MAP www.google.com ~NOTFOUND, MAP *.google-analytics.com ~NOTFOUND, MAP *.analytics.google.com ~NOTFOUND`;
  (3) count requests to `/g/collect` and report 0. `browser.cjs` does all three and prints `GA hits: N` at the end (stderr). Leave
  `www.googletagmanager.com` resolvable so the run still pays gtag.js's real cost. Do not block with `page.route()` (next bullet).
  In the built-in browser pane, run `window['ga-disable-G-VTL4V9JQBH']=true` before interacting.
- **CDP network throttling does not apply to service-worker fetches.** Once the worker controls the page, slow-4G looked ~3×
  faster than reality. `browser.cjs` blocks the worker on cold runs; anything that needs the worker live must throttle at the
  server (`shaped-server.cjs`).
- **Playwright's `page.route()` disables Chrome's HTTP cache.** Any test of caching behaviour must not route requests (block
  third parties some other way, or not at all).
- **CDP throttling leaves `navigator.connection.effectiveType` at `4g`.** The Save-Data / 2G / 3G gate cannot be reached by
  throttling; fake it with an init script (`Object.defineProperty(navigator, 'connection', …)`, as `repeat.cjs` does).
- **A warm HTTP cache hides service-worker gaps.** Clear it between visits (`Network.clearBrowserCache` — leaves Cache Storage
  alone) to model a return after 10 minutes or after a deploy (GitHub Pages' ETag changes on every deploy).
- **Headless paint timings (FCP/LCP) are noisy**; the "first cards" DOM poll is the reliable boot number.
- **Log request order, not just counts.** The reversed download queue (DECISION-28) produced correct counts and was only visible
  in the order files were requested.
- The Claude-in-Chrome extension was never connected during this work; all browser numbers come from the installed Chrome driven
  over CDP. The built-in browser pane cannot throttle or register a service worker on localhost.
