# Performance plan — 2026-12 (what to build from PERF-AUDIT-2026-12-14)

Written 2026-12-14 at `22ac7e0` for the sessions that implement the audit. **The audit (`docs/PERF-AUDIT-2026-12-14.md`) holds the evidence and the
numbers; this file says what to change, how to test it, and when it is done.** R0–R4 are specified to the line. R5–R11 are briefs: a session that takes
one writes its spec here first and gets Hashin's answer to the questions listed before writing code.

Line numbers are as of `22ac7e0`. Code moves: find it by the quoted text, and treat the number as a hint.

## Status

| Item | What | Effort | Status | Needs Hashin |
|---|---|---|---|---|
| R0 | Keep perf test runs out of Google Analytics | 15 min | done (2026-12-14) | — |
| R1 | Skip deploys whose inputs did not change | ~1 h | done, DECISION-63 (T4 only after merge) | watch the first runs after merge |
| R2 | Fonts and icons cache-first in `sw.js` | 30 min | done (452 → 404 → 358 KB per return visit) | — |
| R3 | Inter cut to weights 400–700, under a new file name | 30 min | done (48.4 → 36.0 KB; boot 434.3 → 422.1 KB) | look at the page before merge |
| R4 | Practice: check "is this copy's host dead" once per copy | 30 min | done (4× CPU, GS1: 171 → 13 ms; GS4: 129 → 8 ms) | — |
| R5 | Fill the dropdowns on first use (§7) | — | done (filter options at boot 1,998 → 3; 4× CPU long tasks 327 → 232 ms) | — |
| R6 | Question pages' "See this question" link searches rare words (§7) | — | done, DECISION-65 (136.9 → 42.0 KB of buckets per click) | Hashin can reverse: one line in `build.js` |
| R7 | PDF URLs out of the boot file (§7) | — | done, DECISION-67 (first cards 2.60 → 2.07 s on slow 4G; boot 300 → 159 KB gzip) | deviates from the brief; a click in the first second waits |
| R8 | Practice reads a practice index (§7) | — | done, DECISION-66 (slow 4G, paper → question: GS1 3.8 → 1.8 s, GS4 6.8 → 1.3 s, Optional 3.8 → 1.3 s) | text arrives ~0.2 s after the pick; offline Practice is worse |
| R9 | Minify at deploy time only (§7) | — | done, DECISION-64 (app.js 30.7 → 18.8 KB gzip served) | watch the first deploy |
| R10 | `?q=` fetches the search index without waiting for `copies.json` (§7) | — | done (slow 4G `?q=ethics` 4,171 → 3,640 ms) | — |
| R11 | Smaller items (§7) | — | done (interviews 192.8 → 152.2 KB; largest bucket 51.2 → 29.1 KB; PYQs index in parallel) | — |
| F1–F2 | Not performance (§8) | 15 min each | done (F1 on Hashin's blanket "implement everything"; F2 dated notes) | — |

Whoever finishes an item updates its row in the same commit.

## 0. Rules for every session (read before anything else)

1. **CLAUDE.md's session protocol applies.** Read `docs/MEMORY.md`, `docs/INTENT.md`, `docs/DECISIONS.md` (DECISION-17 plus the ones your item names), and the
   last 2–3 entries of `docs/SESSIONS.md`. Then run `node build.js && npm run check` and say if anything is red before you start.
   **The build takes about 65 seconds**, not the "~3 s" CLAUDE.md still says. Give it a timeout of 5 minutes.
2. **Work in your own worktree, on a branch made from `origin/main`** (or from `perf-plan` while this file is only on that branch). Run `git fetch` first.
   Do not touch the main checkout at `/Users/hashin/Documents/Github/topperscopy`: it can be behind `origin/main` and can hold someone else's
   uncommitted work. On 2026-12-14 it held branch `drive-page-practice` with edits to `app.js`, `build.js`, `index.html`, `sw.js`, `tools/check.mjs` and a new
   `view.html`. That work also edits `sw.js` (one line in the `fetch` handler), so whichever lands second rebases.
3. **Never commit on `main`.** Every push to `main` deploys. Commit, push, open a PR or merge only when Hashin says so in that turn. One commit per item.
4. **Google Analytics.** On the live host, GA4 sends its hits to `https://www.google.com/g/collect`. A browser run against `https://topperscopy.hashin.me` counts as a visit
   unless it does all three:
   - adds an init script `window['ga-disable-G-VTL4V9JQBH'] = true;`
   - launches Chrome with `--host-resolver-rules=MAP www.google.com ~NOTFOUND, MAP *.google-analytics.com ~NOTFOUND, MAP *.analytics.google.com ~NOTFOUND`
   - counts requests to `/g/collect` and reports 0.

   Until R0 lands, `tools/perf/browser.cjs` does none of this. `localhost` never loads `gtag.js` (DECISION-58), so local runs are safe.
   In the built-in browser pane on the live site, run `window['ga-disable-G-VTL4V9JQBH']=true` before you interact.
5. **The `app.js` budget is nearly full.** `assets/app.js` is **30,614 of 30,720 bytes** gzip (level 9) at `22ac7e0`, which leaves about 100 bytes, and comments count.
   Measure with `node -e "console.log(require('zlib').gzipSync(require('fs').readFileSync('assets/app.js'),{level:9}).length)"`.
   Do not raise the ceiling to make a change fit (DECISION-2, and the comment above `BUDGETS` in `tools/check.mjs`). Trim, or ask Hashin.
6. **"Done" for an item means all of:**
   - the change is made as specified, or the deviation is written down;
   - `node build.js && npm run check` passes;
   - the item's own tests pass, with the numbers recorded;
   - the docs the item lists are updated;
   - this file's Status row is updated;
   - nothing else changed.

   At the end, one `docs/SESSIONS.md` entry covers the session, in the existing format: **Asked / Found / Did / Verified / Not done**.
7. **House style.** Comments say *why* and name the decision or audit item. Write long scripts to your scratchpad, not as inline heredocs.
   If a command is blocked, do not re-word it to get around the block. Use the measurement scripts in the appendices; they were run against this repo on 2026-12-14. In them, `$SCRATCH` means your session's scratchpad directory.
8. **Local preview.** `.claude/launch.json` serves the *main checkout* (`--directory /Users/hashin/Documents/Github/topperscopy`), not your worktree.
   Serve your own build instead: `ROOT=$PWD PORT=8772 node tools/perf/shaped-server.cjs &` (no throttling unless you set `BPS`/`RTT`).
   playwright-core is not a dependency: `npm i --no-save playwright-core` (it drives the installed Chrome, `channel: 'chrome'`).

## 1. Facts the specs rely on (checked 2026-12-14)

- **GitHub Pages headers.** It sends `Cache-Control: max-age=600` and an ETag of mtime-size. `Last-Modified` is the time Pages unpacks the deploy: every file of the
  05:14:49 UTC build said 05:15:30–34. So every deploy changes every file's ETag, including files whose bytes did not change. A revalidation after a deploy downloads
  the whole file, and the Fastly cache (Chennai PoP for Kerala) starts cold. Measured: a MISS took 0.43–0.50 s, a HIT 0.15–0.22 s.
- **`sw.js` (`tc-v31`).** Every same-origin GET is stale-while-revalidate, except two kinds:
  - the `?v=<hash>` data files (shards, `ix/`, `c/`, `pyq/`), which are cache-first;
  - a forced (`cache:'reload'`) `ix-head.json`, which always goes to the network.

  A revalidation fetch goes through the HTTP cache. When that copy has expired or been evicted, or the ETag changed in a deploy, the whole file is downloaded again.
- **A return visit after a deploy** (HTTP cache cleared, worker live) downloaded 462 KB in the background on the live site: `copies.json` 303, `inter-latin.woff2` 47,
  `fraunces-latin.woff2` 46, `app.js` 31, `index.html` 14, `topics.json` 11, `style.css` 10, plus the icon.
- **Deploys.** There were 96 successful "Build & deploy" runs between 2026-11-30 and 2026-12-14: 45 from pushes and 51 `workflow_dispatch`.
  The dispatches come from `mirror-pdfs.yml`, `ocr-gemini.yml`, `moderate.yml` and `ocr.yml`, which run `gh workflow run "Build & deploy"` after they commit,
  because a push made with `GITHUB_TOKEN` triggers no workflow. `wayback.yml` commits without dispatching.
- **The build is deterministic.** `build.js` output depends on the source files and the UTC date only. `generated = new Date().toISOString().slice(0, 10)` (line 2261)
  is the only date, and the `?v=` stamps are content hashes. Tested: two consecutive deploy commits whose only differences were `data/pdf-mirror.json`
  (check times only), `data/wayback.json` and three `docs/*.md` files were built on the same day. All 26,236 files matched byte for byte, except those five
  source files, which are not deployed.

## 2. R0 — Keep perf test runs out of Google Analytics

**Why.** `tools/perf/README.md` says to run `node tools/perf/browser.cjs https://topperscopy.hashin.me/ 2` and, under "Measurement traps", to send `*.google-analytics.com`
to `~NOTFOUND`. `browser.cjs` launches Chrome with no blocking at all (`chromium.launch({ channel: 'chrome' })`, line 95), and GA4 posts to `www.google.com`, a host
that recipe does not block. The audit's first run sent 59 hits to Hashin's analytics this way.

**Change.**
1. `tools/perf/browser.cjs`, line 95:
   `chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP www.google.com ~NOTFOUND, MAP *.google-analytics.com ~NOTFOUND, MAP *.analytics.google.com ~NOTFOUND'] })`.
   Leave `www.googletagmanager.com` resolvable, so the run still pays gtag.js's real cost; only collection is blocked.
2. Start the `INIT` string (line 17) with `window['ga-disable-G-VTL4V9JQBH']=true;`. GA's own opt-out, so nothing is queued to send.
3. Count GA hits on the context: `ctx.on('request', r => { if (/\/g\/collect|google-analytics\.com\/.*collect/.test(r.url())) gaHits++; })`. Print `GA hits: N` once at the end.
4. `tools/perf/README.md`: replace the first trap bullet's last sentence with the recipe in §0.4, and say why: GA4 now posts to `www.google.com/g/collect`.
   Do not suggest `page.route()`, which disables the HTTP cache (a trap the README already lists).

**Test.** Run `node tools/perf/browser.cjs https://topperscopy.hashin.me/ 1` (check the script's usage line for how to pick one profile). It must print `GA hits: 0`,
and `gtag.js` must still appear in its request log.
**Docs.** Only the README.

## 3. R1 — Skip deploys whose inputs did not change

**Problem.** In the 95 deploys after 2026-11-30, 42 changed nothing the site is built from, under the exact rule below. Each still gave every file a new ETag,
emptied the CDN and spent ~65 s of build. Returning visitors pay for it: after any deploy their worker re-downloads ~0.46 MB in the background (§1).
A `paths:` filter on `push` is not enough: 24 of the no-op deploys were `workflow_dispatch` runs started by other workflows, and `paths` does not apply to those.

**Design.** Before building, hash everything the site is built from. Compare that hash with the one the live site serves at `/build-input.txt`. If they match, stop:
the build, deploy and IndexNow jobs are skipped and the run is green. A real deploy writes its hash into `_site/build-input.txt`.
- "Everything the site is built from" = every tracked file except a short, explicit list that `build.js` never reads and `deploy.yml`'s rsync never copies.
  `deploy.yml` itself counts as an input, because its rsync list and Node version shape `_site`.
- `data/pdf-mirror.json` is rewritten every night with check times, but `build.js` reads only the link it yields for a file whose `origin` is `down`
  (the `to()` function, around line 275). The script hashes those links, not the file.
- Hashes come from git objects (`git ls-tree`), so the script never reads the working tree and takes ~0.1 s.
- Overrides: `workflow_dispatch` gets a `force` input, and `indexnow_all: true` also always deploys.
- Consequence, intended: the "updated <date>" on `toppers.html`, JSON-LD `dateModified`, `llms.txt` and `dataset/` stay at the day the data last changed.
  That is the truthful date anyway.

**New file `tools/deploy-inputs.mjs`.** The reference implementation below was run on this repo; use it as is.

```js
#!/usr/bin/env node
// Prints one hash of everything a deploy is built from. Two commits with the same hash build the same site except for the
// date stamp, so deploy.yml stops before building the second (DECISION-<n>, PERF-AUDIT-2026-12-14 R1).
//   node tools/deploy-inputs.mjs [<commit>]     default HEAD; reads git objects only, never the working tree
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';

const rev = process.argv[2] || 'HEAD';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 30 });
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

// Files build.js never reads and deploy.yml's rsync never copies. Keep in step with both: a file wrongly listed here
// means a real change does not deploy. deploy.yml itself is an input (its rsync list and Node version shape _site).
const INERT = [
  /^tools\//, /^wiki\//, /^\.github\/(?!workflows\/deploy\.yml$)/, /\.md$/,
  /^(data\/wayback\.json|ocr-yield\.json|ocr-gaps\.json|ocr-pipeline\.mjs|extract\.js|setup-ocr-vm\.sh|package\.json|package-lock\.json|\.gitignore|\.gitattributes)$/,
];

// data/pdf-mirror.json is rewritten every night (check times), but build.js reads only the link it yields for a file
// whose origin is down (build.js `to()`, ~line 275). Hash that, not the file.
function mirrorLinks() {
  let m;
  try { m = JSON.parse(git('show', rev + ':data/pdf-mirror.json')); } catch (e) { return ''; }
  const base = String((m._meta || {}).base || '').replace(/\/$/, '');
  const out = [];
  if (base) for (const [u, f] of Object.entries(m.files || {})) {
    if (f.origin !== 'down') continue;
    if (f.status === 'ok' && f.key) out.push(u + ' ' + base + '/' + f.key);
    else if (f.status === 'archived' && /^\d{14}$/.test(f.wb || '')) out.push(u + ' wb:' + f.wb);
  }
  return sha(out.sort().join('\n'));
}

const lines = [];
for (const entry of git('ls-tree', '-r', '-z', rev).split('\0')) {
  if (!entry) continue;
  const tab = entry.indexOf('\t'), file = entry.slice(tab + 1), blob = entry.slice(0, tab).split(' ')[2];
  if (INERT.some(r => r.test(file))) continue;
  lines.push(file + '\t' + (file === 'data/pdf-mirror.json' ? mirrorLinks() : blob));
}
console.log(sha(lines.join('\n')));
```

Why each `INERT` entry is safe, checked against `build.js`'s reads (`readJson`/`loadCsv`/`readFileSync`/`readdirSync`) and the rsync excludes:
- `tools/`, `.github/` other than `deploy.yml`, `ocr-pipeline.mjs`, `extract.js`, `setup-ocr-vm.sh`, `package*.json`, `.gitignore`, `.gitattributes`,
  `ocr-yield.json`, `ocr-gaps.json`, `data/wayback.json`: the rsync excludes them, and `build.js` requires only `fs`, `path`, `crypto` and `zlib`.
- `*.md`: the rsync excludes `*.md`. The one `.md` it keeps, `dataset/README.md`, is written by the build, not tracked.
- `wiki/`: 22 tracked files, all `.md`.
- **Not inert, on purpose:** `docs/candidates/*.json` and `.claude/launch.json`. Today the deploy serves both (see F1), so they are inputs until F1 excludes them.
  If F1 lands, they may join `INERT` in the same commit.

**`deploy.yml`.** Add a `gate` job; make `build` depend on it; write the hash into `_site`. `deploy` and `indexnow` need no change: a job whose `needs` was skipped is skipped.

```yaml
on:
  push:
    branches: [main]
  workflow_dispatch:
    inputs:
      indexnow_all:            # unchanged
        ...
      force:
        description: Build and deploy even if nothing the site is built from changed
        type: boolean
        default: false

jobs:
  # About half the runs rebuilt a site identical to the live one (PERF-AUDIT-2026-12-14 R1, DECISION-<n>). Every deploy gives every file
  # a new ETag and empties the CDN, so returning visitors re-downloaded ~0.46 MB for nothing. Stop when nothing build.js reads or the
  # rsync below copies has changed since the live deploy; tools/deploy-inputs.mjs says what counts.
  gate:
    runs-on: ubuntu-latest
    outputs:
      hash: ${{ steps.inputs.outputs.hash }}
      skip: ${{ steps.inputs.outputs.skip }}
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 26
      - id: inputs
        name: Compare the inputs with the live deploy's
        run: |
          hash=$(node tools/deploy-inputs.mjs)
          live=$(curl -fsS --max-time 20 "https://topperscopy.hashin.me/build-input.txt?run=$GITHUB_RUN_ID" || true)
          echo "hash=$hash" >> "$GITHUB_OUTPUT"
          if [ "$hash" = "$live" ] && [ "${{ inputs.force }}" != "true" ] && [ "${{ inputs.indexnow_all }}" != "true" ]; then
            echo "skip=true" >> "$GITHUB_OUTPUT"
            echo "Nothing the site is built from changed since the live deploy (inputs $hash): not deploying." >> "$GITHUB_STEP_SUMMARY"
          fi

  build:
    needs: gate
    if: needs.gate.outputs.skip != 'true'
    runs-on: ubuntu-latest
    steps:
      # ... every existing step unchanged, except the last line of "Stage the servable site":
      - name: Stage the servable site
        run: |
          mkdir -p _site
          rsync -a ... ./ _site/          # unchanged
          echo "${{ needs.gate.outputs.hash }}" > _site/build-input.txt
          echo "staged $(du -sh _site | cut -f1)"
```

Notes for the YAML:
- On a `push`, `inputs.force` is empty, so the comparison is safe.
- `?run=$GITHUB_RUN_ID` makes every request a fresh URL, so Fastly cannot answer with an older copy.
  `-f` makes a 404 empty: the first run after merge, and any failure to fetch, deploys.
- Concurrency stays `group: pages`, `cancel-in-progress: false`, so a run's gate sees the previous run's deploy.
- `ci.yml`'s `workflows` job parses every workflow as YAML; it must stay green.
- Keep the file's top comment true: "Runs on every push to main" becomes "Runs on every push to main, and stops early when nothing it is built from changed".

**Tests.**
- **T1 — the script decides right.** Run in any checkout with history (`git fetch origin` first):

  | `node tools/deploy-inputs.mjs A` vs `B` | Files changed between them | Expected |
  |---|---|---|
  | `004e388` vs `58a41ad` | `data/pdf-mirror.json` (check times), `data/wayback.json`, `docs/*.md` | **equal** (proven byte-identical build, §1) |
  | `cfe12ca` vs `92893d7` | `CLAUDE.md`, `docs/*.md`, `ocr-pipeline.mjs` | **equal** |
  | `4472c5a` vs `004e388` | `data/pdf-mirror.json` only, but a dead file's served link changed | **different** |
  | `e0628ec` vs `cfe12ca` | `.github/workflows/deploy.yml`, `assets/app.js`, … | **different** |
- **T2 — replay the history.** Run Appendix A. For the 95 deploy pairs from 2026-11-30 to 2026-12-14 it printed **skip 42, deploy 53**. A later window gives other counts;
  check by eye that no `skip` example touches `assets/`, `index.html`, `sw.js`, `build.js` or a `data/` source that `build.js` reads.
- **T3 — YAML.** `python3 -c "import yaml; yaml.safe_load(open('.github/workflows/deploy.yml'))"` must print nothing (PyYAML is installed on this Mac; `ci.yml`'s
  `workflows` job does the same in a PR). Then read the result by eye: `gate` has `outputs`, `build` has `needs: gate` and the `if:`, and `deploy`/`indexnow` are unchanged.
- **T4 — after merge** (only possible on GitHub; write the results into the ADR):
  1. The merge's own run deploys, because no `build-input.txt` is live yet. Afterwards `curl -s https://topperscopy.hashin.me/build-input.txt` must equal
     `node tools/deploy-inputs.mjs origin/main`.
  2. The next run that changes no input stops at `gate`, and its summary says "not deploying". Likely triggers: the nightly `mirror-pdfs.yml` dispatch, or a docs-only push.
  3. The next real data change deploys.
  4. `gh workflow run "Build & deploy" -f force=true` deploys even with nothing changed.
  Run 4 only if Hashin agrees: it is a real deploy.

**Docs.**
- A new ADR in `docs/DECISIONS.md` (next free number; DECISION-62 was the last on 2026-12-14). Draft:
  > **What.** `deploy.yml` stops before building when `tools/deploy-inputs.mjs` (a hash of every tracked file except a short list `build.js` never reads and the
  > deploy never copies, with `pdf-mirror.json` reduced to the links it yields) equals the hash the live site serves at `/build-input.txt`. Inputs `force` and
  > `indexnow_all` always deploy. **Why.** 42 of 95 deploys (2026-11-30 → 12-14) changed no input; each gave every file a new ETag (GitHub Pages stamps unpack time),
  > so returning visitors re-downloaded ~0.46 MB and the CDN went cold. Of the 42, 24 were dispatched by other workflows, and a `paths` filter on `push` would have caught about 14.
  > **Tested.** T1–T3 numbers; the byte-identical build of `004e388`/`58a41ad`. **Not tested.** T4 before merge. **Rejected.** *`paths` filter* (above);
  > *hashing `_site`* (the date stamp changes it daily, and the build would still run); *stable mtimes* (Pages ignores them, audit §3).
  > **Reverse if.** A change ever fails to deploy because a file was wrongly inert: remove that pattern, or deploy with `force`.
- CLAUDE.md, the "**Deploy:**" paragraph: add one sentence. "A `gate` job stops the run when nothing the site is built from changed
  (`tools/deploy-inputs.mjs`, DECISION-n); `-f force=true` overrides."
- CLAUDE.md, the `node build.js` row of the table: "~3 s" becomes "~65 s".

**Risk.** If a file is wrongly in `INERT`, a real change would not deploy. The list is short and explicit for that reason. When in doubt, leave a file out of
`INERT`: the worst case is a wasted deploy, as today.

## 4. R2 — Fonts and icons cache-first in the service worker

**Problem.** `inter-latin.woff2` (48 KB) and `fraunces-latin.woff2` (47 KB) are stale-while-revalidate today. So whenever the HTTP cache cannot answer
with a 304 (after any deploy, or when the browser has evicted it), the worker downloads both again in the background. The icons go the same way.
These files change about once a year.

**Change, `sw.js`.** Insert this block right before the final stale-while-revalidate `e.respondWith(` (line 81), after the `?v=` block's `return;`:

```js
  // Fonts and icons change about once a year, but every deploy gives every file a new ETag, so revalidating them downloaded ~95 KB again
  // after each one (PERF-AUDIT-2026-12-14 R2). Cache-first by name: a font or icon that changes gets a new file name.
  if (/\/assets\/(fonts\/[\w.-]+\.woff2|icon[\w-]*\.(svg|png))$|\/favicon\.ico$/.test(url.pathname)) {
    e.respondWith(caches.match(e.request).then(function (hit) {
      return hit || fetch(e.request).then(function (res) {
        if (res && res.ok) { var copy = res.clone(); caches.open(VERSION).then(function (c) { c.put(e.request, copy); }); }
        return res;
      });
    }));
    return;
  }
```

- The regex must **not** match `assets/og.jpg`: `update-hero.yml` rewrites it in place three times a month.
- **No `VERSION` bump.** A changed `sw.js` installs by itself, and nothing cached is wrong. Bumping would wipe every cached shard for nothing (CLAUDE.md).
- Update the comment at the top of `sw.js` with one sentence: "Fonts and icons are cache-first by name (a changed one gets a new name)."
- **Optional, about 13 KB per install:** `SHELL` lists both `'./'` and `'./index.html'`, the same document twice. An install happens only when `sw.js` changes,
  so this rarely matters. Leave it unless you are sure navigation to `/index.html` is still served offline without the second entry.

**Test.** Appendix B: patch `tools/perf/shaped-server.cjs` with `/__redeploy` and `stats.sent` (that change is kept in the repo), then run the script before and after.
It simulates two deploys, each followed by a return visit with the HTTP cache cleared. Prototyped on 2026-12-14, with this exact block applied to a throwaway copy of the site:

| Return visit after… | before (today's `sw.js`) | after (block above) |
|---|---|---|
| deploy 1 | 455 KB, 9 files: both fonts and `icon.svg` among them | 408 KB, 7 files: Inter and the icon gone, Fraunces still there |
| deploy 2 and every one after | 455 KB, the same 9 files | **362 KB**, 6 files: no font, no icon |

Fraunces is not in `SHELL`. It enters the worker's cache on the first visit the worker controls, which is why it disappears only from the second deploy on.
That is expected; do not add it to `SHELL` (DECISION-27 keeps it off the critical path).
- **Pass:** the after-numbers reproduce within a few KB, `Inter usable: true` in both cycles, and there are no page errors.
- Then `node tools/perf/claim.cjs http://localhost:8772/ check`: no `DUPLICATES`, page errors `none` (DECISION-29's test, which must not regress).
- Offline: in the built-in browser pane, or with Playwright `context.setOffline(true)` after one visit, a reload still renders Inter.

**Docs.** In CLAUDE.md's `sw.js` bullet, add "fonts and icons cache-first by name (rename on change, PERF-AUDIT-2026-12-14 R2)". Then either add an
**Amendment (2026-12)** to DECISION-27 (it set the cache-first rule for `?v=` files and instanced Fraunces), or write a short new ADR. Use the amendment unless it reads badly.

## 5. R3 — Cut Inter to weights 400–700, under a new file name

**Problem.** `assets/fonts/inter-latin.woff2` (48,432 bytes) carries the full `wght` axis 100–900. The `@font-face` declares `font-weight: 400 700`, and the CSS uses
400 (3 rules), 500 (17), 600 (14), and 700 through `<b>`. The font is preloaded, so on a slow link it competes with `copies.json` in the first second.

**Change.**
1. `python3 -c "import fontTools, brotli"` must succeed (fontTools 4.64 was used; otherwise `python3 -m pip install --user fonttools brotli`). Then, in your scratchpad:
   ```python
   from fontTools.ttLib import TTFont
   from fontTools.varLib import instancer
   f = TTFont('assets/fonts/inter-latin.woff2')
   g = instancer.instantiateVariableFont(f, {'wght': (400, 700)})
   g.flavor = 'woff2'
   g.save('assets/fonts/inter-latin-400-700.woff2')
   ```
   Expected: **36,144 bytes** (±1 %), the same 518 glyphs, `fvar` `wght` 400–700. Print `len(g.getGlyphOrder())` and the `fvar` axes to show it.
2. Delete `assets/fonts/inter-latin.woff2` and point every reference at the new name. **The new name matters because of R2:** a cache-first file never revalidates, so
   new bytes need a new name. Six references:
   - `assets/style.css:12` — `src: url("fonts/inter-latin-400-700.woff2")`
   - `index.html:43` — the `<link rel="preload" … href=…>`
   - `sw.js:23` — `SHELL`
   - `tools/check.mjs:20` — the `boot` budget's file list
   - `tools/perf/sizes.mjs:22`
   - `update-hero.mjs:80`

   `git grep -n inter-latin` must then show only the new name (and history in `docs/`).
3. Do not touch the Fraunces file or Fraunces's `@font-face`.

**Test.**
- `npm run check`: the `boot` budget drops by about 12 KB, from 437.9 KB at `d0783c9`.
- **Visual, required before merge.** Screenshot the same views before and after, at 412 px and at desktop width: the home page with cards, an opened card, the Practice dialog
  and the Interviews tab. Text at 400/500/600/700 must look the same. Then in the page run
  `[...document.fonts].filter(f => f.family.includes('Inter')).map(f => f.status + ' ' + f.weight)`, which must show `loaded`.
  Put the screenshot pairs in the PR for Hashin.
- `node update-hero.mjs` is not needed: it renders the OG image only when the numbers change.

**Docs.** The same DECISION-27 amendment as R2 can carry one line: "Inter instanced to `wght` 400–700 (48.4 → 36.1 KB), renamed so the cache-first worker fetches it."

## 6. R4 — Practice: check "is this copy's host dead" once per copy

**Problem.** Each "Another question" click runs `nextPracticeQ()` (line 1154). Its pool filter calls `liveRefs(q)` for every question, up to three times
(lines 1176–1178), and `liveRefs` and `answerRows` call `hostOf(c.u)` (line 81: `new URL(u).hostname…`) for every answer.
- GS1 has 7,231 questions and 43,613 answers.
- Measured: a click takes 24–35 ms on a fast Mac, and on the 4× slowed phone profile **87–156 ms (median ~102)**. GS4 takes 64–101 ms, Essay 11–26 ms.
- In Node over the real GS1 file, one pool pass takes 18.8 ms with `new URL()` and 0.42 ms with a precomputed flag.

**Change, `assets/app.js`.** Memoise the answer on the copy object. Exact edits (prototyped; +80 bytes gzip, giving **30,694 / 30,720**: keep the comment this short):
1. After `var DOWN = { 'cdn.visionias.in': 'VisionIAS' };` (line 836) add:
   ```js
     // memoised: Practice asks this of every answer on each click, and new URL() each time was most of the click
     function downOf(c) { if (c.down === undefined) c.down = DOWN[hostOf(c.u)] || ''; return c.down; }
   ```
2. In `pdfLink` (line 839), change `var down = DOWN[hostOf(c.u)];` to `var down = downOf(c);`.
3. In `copyCard` (line 858), change `var downName = DOWN[hostOf(c.u)];` to `var downName = downOf(c);`.
4. In `liveRefs` (line 981), change `return !DOWN[hostOf(r.c.u)];` to `return !downOf(r.c);`.
5. In `answerRows` (line 983), change `(!!DOWN[hostOf(a.c.u)] - !!DOWN[hostOf(b.c.u)])` to `(!!downOf(a.c) - !!downOf(b.c))`.

Leave `hostOf` itself and its other two uses alone: `link_domain` in the `pdf_open` event (line 842) and line 407.
`c.down` is a new property on the copy objects built in `boot`'s `copies.json` callback (line 361). Nothing else uses that name: `git grep -n "\.down\b" assets/` is empty today.

*Not needed:* line 1183, `pool.filter(q => seen.indexOf(q.id) < 0)`, scans up to 600 seen ids per pool question. With the change above, the whole click measured
3–6 ms at 4×, so leave it alone (bytes).

**Test.**
- **Correctness.** Find a dead copy: any copy whose URL starts with `https://cdn.visionias.in/`; there are 2,499 such copies.
  - Its card still shows the down note.
  - Its "Open" link still has class `open down` and the VisionIAS title.
  - In Practice, answers from dead copies are still listed last, and "N copies open" still counts only live ones.
  - Compare a Practice question that has a dead answer, before and after.
- **Timing.** Run Appendix C on a local build at 1× and 4× CPU, for GS1 and GS4, before and after. Appendix C's table has the before and after numbers from Hashin's Mac.
  Prototyped on 2026-12-14 with exactly the five edits above, on a throwaway copy of the site: see the table in Appendix C.
  **Expect a 4× GS1 click under ~10 ms** (98 ms before). The first click after Practice opens still pays the memo once; Appendix C warms it up before timing.
- `npm run check`: `app.js` must stay ≤ 30 KB. INV-14 (`cid`) is unaffected.

**Docs.** None beyond SESSIONS.md. No ADR: this is a code fix that changes no behaviour.

## 7. Briefs — R5 to R11

Each brief gives the problem, the evidence (from the audit), a proposed shape, what Hashin decides, and how to test.
**A session taking one first writes the full spec into this file**, like §3–§6, and asks Hashin the listed questions before writing code.

### R5 — Fill the topper / source / year dropdowns on first use
- **Evidence.** After boot there are 2,329 `<option>`s (1,953 toppers), filled by `refreshFacets()` (line 587, via `fillSelect`, line 598) inside `onData()`.
  In the 4× CPU profile of a cold boot, `refreshFacets` takes 29 ms of 228 ms of JavaScript.
- **Shape.** Fill on the first `focus` / `pointerdown` of a filter, or on idle after the first cards. When a `?topper=` or similar URL value is present, fill at once,
  so the select shows it.
- **Decide.** Nothing (no behaviour change), but the gain is small. Do it only while touching that code anyway.
- **Test.** The boot profile (the audit's method) shows `refreshFacets` leaving the boot task. Deep links with `?topper=` still select.

**Done 2026-12-14.** `refreshFacets()` no longer runs at boot: the three selects' `pointerdown` and `focus` call `wantFacets()`, which sets `FACETS` and fills the lists (at once if `copies.json` is in, else from `onData()`). Only those selects set `state.topper/source/year`, and no URL parameter does, so nothing needs the options earlier.
Measured, cold boot at 4× CPU, 7 runs each: options in the three lists at boot **1,998 → 3**, and 1,998 after the first reach; a topper picked afterwards filters correctly (4 copies); long-task time **327 → 232 ms** median (range 274–412 → 214–547, so the gain is real but noisy). `app.js` +~140 bytes gzip.

### R6 — Make the static question pages' "See this question" link search for the rarest words
- **Where.** `build.js:1532`: `<a class="cta" href="${SITE}/?q=${encodeURIComponent(dq.slice(0, 60))}">`. That is 6–13 terms, each a bucket download.
- **Evidence.** Over 113 pages: 135 KB of buckets on average, against 46 KB for the 3 rarest words.
  Live: 648 → 595 KB and 816 → 730 KB; about 0.6 s on 4G; within noise on slow 4G.
- **Shape.** While building the index (`ix/`), keep each token's question count. Then build the link from the 3 (or 4) rarest tokens of the question, and keep the
  visible text. Check that each link still finds its own question as the first hit.
- **Decide.** Whether "See this question" may show a 3-word query in the search box instead of the sentence a visitor read. Visible behaviour, so Hashin decides.
- **Test.** For every generated question page, the query must still match that question (a build-time check is cheap). Then repeat the audit's live table.

**Done 2026-12-14, DECISION-65.** `questionSearchQuery()` in `build.js`, checked against the postings at build time (0 of 23,695 fell back). 300 random pages: 136.9 → 42.0 KB of buckets per click. In a browser, 60 random pages: the question shows in the results 60/60 (first card 59) against 47/60 (46) for the old link.
Hashin's question (may the search box show 3 words instead of the sentence?) was decided by his "implement everything": reversible in one line, see the ADR.

### R7 — Take the PDF URLs out of the boot file
- **Evidence.** `copies.json` is 292 KB gzip and serves as 303 KB; the URLs alone are 217 KB. With URLs replaced by `cid`, it would be 153 KB.
  On slow 4G the first cards would arrive ~0.7 s sooner. It also brings the `boot` budget (437.9 / 450) back under its ceiling.
- **Shape.**
  - `copies.json` carries `cid` and a `down` flag instead of the URL.
  - `data/c/<cid>.json` gains the URL (an opened card already fetches it). Link-only copies get a tiny file too.
  - A `data/urls.json` (cid → URL, ~217 KB) loads on idle on fast links, and on first need elsewhere: the Questions view, Practice's answer list, exact-phrase.
- **Touches.** All 19 `.u` uses in `app.js`, including:
  - `COPYBYURL`;
  - `data-i` on cards;
  - `cid()` hashing at first search;
  - `pdfLink`;
  - GA `link_domain`;
  - `DOWN` (via R4's `downOf`).

  Also INV-14, the `boot` budget and the service worker's `copies.json` precache. Copy identity in the build stays the URL (CLAUDE.md: "A PDF URL is a copy's identity").
- **Decide.** An ADR amending DECISION-17's client side and DECISION-55. Is a card's "Open PDF" allowed to wait for one small fetch? (It already waits for the card's questions.)
- **Test.** The audit's §1 cold-boot rows, A/B against `origin/main` on throttled Chrome, with DECISION-55's method. `claim.cjs` and `repeat.cjs` must not regress. The app.js budget is the hard part.

**Done 2026-12-14, DECISION-67, with two deviations.** `data/boot.json` (159 KB gzip) replaces `copies.json` for the app, the preload, the service worker and `pyq.js`; `data/urls.json` (189 KB gzip) is fetched 3 s after boot or when a card opens or a link is clicked. (1) `copies.json` keeps its URLs: it is the published list and the mirror, wayback and hero tools read it.
(2) The URLs are not in the `data/c/` files: `urls.json` is the one source, mapped to copies by the client's own `cid()` so a stale boot file cannot pair a copy with another's link. Cold slow 4G, 5 runs: first cards 2,601 → 2,074 ms; bytes by then 428 → 310 KB; `boot` budget 295.2 KB.
Identical links, report links, GA `link_domain`/`source` and exact-phrase results between old and new; early click opens the right PDF once the URLs land; offline works. `app.js` 32,438 bytes gzip (ceiling 33 KB, raised again in `tools/check.mjs`).

### R8 — Practice reads a practice index, not the whole paper
- **Evidence.** `nextPracticeQ()` waits for `ready(paper)`, which means every part and every `-deep` file.
  - Before the first question it downloads GS1 664 KB, GS4 1,171 KB, Optional 634 KB.
  - Live first question on slow 4G: GS4 **6.9 s**, GS1 4.0 s.
  - A text-free index would be GS1 145, GS4 108, Optional 108, Essay 17 KB.
- **Shape.**
  - The build writes `data/practice-<paper>.json`. Per question it holds:
    - the same `id` the app uses today, so `tc-practice.seen` history stays valid. That id is `fnv(paper|full text)`, or the `key` for a cut question (app.js:277);
    - the refs as `[idIndex, page]`;
    - the syllabus ids;
    - a pointer to one answering copy and the row in its `data/c/<cid>.json` that holds the full text.
  - The app picks from the index, then fetches that one ~2 KB copy file for the text.
  - Topic filters, "prefer ≥ 3 live answers" (needs R4's `downOf`) and the answers list all work from the index plus `COPIES`.
- **Decide.** An ADR extending DECISION-28/55. Is a question's text allowed to arrive ~0.2 s after the question is chosen (a short skeleton)?
- **Test.** Time to first question, cold, phone-4g and slow-4g, GS1/GS4/Essay/Optional, before and after (Appendix C's page steps, timed from the first `#practice-next` click to `#practice-body .pq`, with the audit's CDP network profiles and the worker blocked).
  Seen history from before the change must still be honoured.

**Done 2026-12-14.** `build.js` writes `data/practice-<paper>.json` (`copies.json.practiceV`); `app.js` `pqs()`, `needPix()`, `practiceText()`, `showPractice()` (DECISION-66, INV-30, budget `practice index` 230 KB). Index sizes gzip: GS1 206, GS2 70, GS3 56, GS4 152, Essay 24, Optional 177, Other 68 KB (the brief's 145/108/108/17 were low).
Cold, 200 KB/s, 150 ms RTT, worker blocked, median of 3, paper chosen → question on screen: GS1 **3,837 → 1,811 ms**, GS4 **6,848 → 1,315 ms**, Optional **3,823 → 1,313 ms**, Essay 806 → 814 ms. Bytes in that window: 659 → 211, 1,165 → 154, 635 → 182, 63 → 24 KB.
Seeded old/new bodies byte-identical (GS1, GS4, Essay, Optional); dropdowns identical; `seen` ids identical; index 404 and copy-file 404 both fall back to the whole paper and show a question; five rapid clicks show one question and record one. Not measured: phone-4g (only the one slow link above); offline Practice is worse (see DECISION-66). `app.js` ceiling 31 → 33 KB (31,910 bytes gzip).

### R9 — Minify `app.js`, `pyq.js` and `style.css` at deploy time only
- **Evidence.** With terser `-c -m`, `app.js` goes from 30.6 to 18.7 KB gzip (99 → 53 KB raw). lightningcss takes `style.css` from 9.8 to 6.2 KB; `pyq.js` goes 5.8 → 4.5 KB.
  The repo keeps the readable source.
- **Shape.** In `deploy.yml`'s "Stage the servable site", run pinned `npx --yes terser@<ver>` / `lightningcss-cli@<ver>` on the `_site/` copies. Fall back to the unminified
  file if npm is unreachable, so a deploy never fails on it. `tools/check.mjs` reads the source, so its INV-14 extraction of `cid`/`fnv` is unaffected.
  Either keep the `app.js` budget on the source or add a second one on the minified size.
- **Decide.** This supersedes part of DECISION-2 ("no minifier"), so it is Hashin's call. Also decide whether to publish a source map: GA `data_error` stack traces get short names.
- **Test.** Before deploying, a full click-through of the minified `_site` on a local server: every tab, search, Practice, PYQs, the submit flow's lazy scripts. `node --check` on each output.

### R10 — On a `?q=` link, fetch the search index without waiting for `copies.json`
- **Evidence.** In the slow-4G waterfall for `?q=ethics`, `ix-head.json` is ready at 1.65 s, but the bucket `et.json` is not requested until `copies.json` has arrived (2.91 s).
  The path: `ensureIx()` (line 200) → `rerenderSoon()` (line 330) → `rerender()`, which returns at `if (!DB)`. `textHits()` (line 674) runs only from `renderBrowse()`.
- **Shape.** When the head arrives and `state.q` is set, request each term's bucket at once, and when the buckets arrive, the matched papers' `rows_` tables.
  Use the same `load()` memo, so nothing is fetched twice. Only mapping rows to copies needs `copies.json`.
- **Decide.** Nothing beyond the code review. It is a pure prefetch.
- **Test.** The audit's slow-4G waterfall (`?q=ethics`, `?q=federalism`): the bucket request should start right after the head. Complete time is estimated 0.5–1 s sooner.
  No file may be requested twice.

**Done 2026-12-14.** `ixQs(ts)` (new) returns the question numbers holding every term from the buckets alone, and `textHits` now uses it; `ixAhead()` (new) calls it with the whole query on every arrival of the head or a bucket
while `DB` is still null, and requests each matched paper's `rows_` table (only the `?paper=` one when a paper chip is set). It reuses `ixFile`'s memo, so nothing is fetched twice. Terms a topper's name covers are fetched too, because the names are not
known before `copies.json`: a query like `shakti dubey ethics` fetches two extra small buckets. Measured on `shaped-server.cjs` at 200 KB/s and 150 ms RTT, cold, worker blocked, 3 runs each (median): `?q=ethics` **4,171 → 3,640 ms**,
`?q=federalism` **4,156 → 3,597 ms**; the bucket is requested 0.3 s after the head instead of after `copies.json` (2,679 → 1,496 ms); no file twice. Ten `?q=` links (plain, two-word with a name, with `paper=`, exact mode, a miss, `??`, `e.g.`) gave the
same result text and card count before and after. Cost: `app.js` +193 bytes gzip, so the ceiling went 30 → 31 KB (comment in `tools/check.mjs`).

### R11 — Smaller items
- **Interviews list** (195 → 156 KB gzip). `v` (views) is never read by `app.js`; `u` is `https://t.me/` + `i` for all 3,863 rows; rows-with-a-header drops the
  repeated keys. Touches `writeInterviews()` in `build.js` and the Interviews tab reader. The tab opens in 0.6–0.8 s on 4G today, so the gain is modest.
- **Split big index buckets.** `co.json` is 51.4 of its 60 KB budget. Split any bucket over ~30 KB by three letters; `ix-head.json` must list the split keys (DECISION-33/57).
- **PYQs tab.** `pyq.js`, `pyq/index.json` and `pyq/<subject>.json` arrive one after another (~0.3 s each). `withPyq()` can request `index.json` together with `pyq.js`.

**Done 2026-12-14 (three items; the interviews one deviates from the brief).**
- *Interviews list:* rows with a `cols` header, `v` dropped, `u` = 1 where it is the Telegram post the id names. The brief said `u` is `https://t.me/` + `i`; it is `https://t.me/` + `i` with the last `-` turned into `/`, for all 3,863 rows. **192.8 → 152.2 KB gzip** (brief: 156). `app.js` rebuilds objects at load; INV-13 reads through `cols`. Open interview card: source link `https://t.me/csetranscripts/1775`, as before. (DECISION-19 amendment.)
- *Split buckets:* `co` 51.2, `in` 48.9, `re` 43.2 KB are split by three letters; largest bucket now `pr` 29.1 KB; "india" reads 12.8 KB instead of 48.9, "constitution" 24.3 instead of 51.2. A 2-letter term still reads the whole family. Verified against brute-force counts from the shards. (DECISION-33 amendment.)
- *PYQs tab:* `withPyq()` requests `data/pyq/index.json` in the same tick as `pyq.js` (16 ms and 16 ms after the click, the subject file at 25 ms; before, the index waited for the script).
`app.js` is 31,467 bytes gzip (ceiling 31,744).

## 8. Not performance, found on the way

- **F1 — Maintainer files are public.** These return 200 on the live site: `/update-hero.mjs`, `/find-new-sources.mjs`, `/docs/candidates/2026-09-19-crawl.json` and
  `/.claude/launch.json`, which names a local path on Hashin's Mac.
  - Fix: add `--exclude='/update-hero.mjs' --exclude='/find-new-sources.mjs' --exclude='/docs' --exclude='/.claude'` to the rsync in `deploy.yml`.
    Check first that nothing served links into `docs/`: INV-7 lists `index.html` and `llms.txt` links.
  - Add the new paths to INV-11's list in `tools/check.mjs`.
  - If R1 has landed, add those paths to its `INERT` list in the same commit.
- **F2 — Docs that have drifted.**
  - CLAUDE.md: the build is "~3 s"; it is ~65 s. R1 fixes this line.
  - DECISION-2: "minifying buys maybe 4 KB"; it is 12 KB, which R9 records.
  - `tools/perf/sizes.mjs` names `data/syllabus.json` as the idle file, but the app reads `data/topics.json`.
  - The 2026-10-04 audit's "copies.json flat at 188 KB" is now 303 KB.
  - Fix each where it stands, with a dated note, not by rewriting history.

## 9. Prompts for the implementing sessions

**R0–R4 (one session, one branch, five commits).** Paste this as the first message:

> Implement R0, R1, R2, R3 and R4 of the Topper's Copy performance plan. Repo: /Users/hashin/Documents/Github/topperscopy (GitHub hashin/topperscopy, live at
> https://topperscopy.hashin.me).
>
> 1. Run `git fetch origin`. The plan is `docs/PERF-PLAN-2026-12.md` and the evidence `docs/PERF-AUDIT-2026-12-14.md`, on branch `perf-plan`
>    (`git show origin/perf-plan:docs/PERF-PLAN-2026-12.md`). If that branch is not on origin, read both files from
>    /Users/hashin/Documents/Github/topperscopy/.claude/worktrees/perf-plan/docs/. Read the whole plan before you start, §0 first.
> 2. Follow CLAUDE.md's session protocol and the plan's §0. In particular: your own worktree, not the main checkout; the build takes ~65 s; app.js has ~100 gzip
>    bytes of budget left; any browser run against the live site must keep Google Analytics out, as §0.4 says.
> 3. Make a branch `perf-quick-wins` from `perf-plan` (or from `origin/main` if `perf-plan` has been merged). Do R0, R1, R2, R3, R4 in that order, exactly as §2–§6
>    specify, one commit per item, each with its tests run and its numbers recorded. Each item's commit updates its Status row in the plan.
> 4. If the plan is wrong somewhere (a line moved, a baseline differs, a test cannot run), stop and tell me what you found before deviating.
> 5. Do not push, open a PR or merge until I say so. At the end, add one docs/SESSIONS.md entry and write the R1 ADR and the DECISION-27 amendment for R2/R3.
>    Then give me a short report: before and after numbers per item, the R3 screenshot pairs, and what can only be checked after deploy (R1's T4).

**Any later item (R5–R11, F1, F2).** Paste this, with the item filled in:

> Take item R<n> of the Topper's Copy performance plan (docs/PERF-PLAN-2026-12.md §7, on branch `perf-plan` or `main`). Repo: /Users/hashin/Documents/Github/topperscopy.
> Follow CLAUDE.md's session protocol and the plan's §0. R<n> is a brief, not a spec. First read the code it names and the decisions it touches. Then write its full
> spec into the plan, in the shape of §3–§6: change, tests with expected numbers, docs, risks. Then ask me the questions the brief lists, and stop.
> Write code only after I answer, on a branch from origin/main, one commit per logical step. Do not push, open a PR or merge until I say so.

## Appendix A — R1 replay (who would have been skipped)

```bash
gh run list --workflow deploy.yml --limit 200 --json headSha,event,createdAt,conclusion \
  -q '.[] | select(.conclusion=="success") | [.createdAt,.event,.conclusion,.headSha[0:7]] | @tsv' > "$SCRATCH/deploy-runs.tsv"
node "$SCRATCH/replay.cjs" "$SCRATCH/deploy-runs.tsv" tools/deploy-inputs.mjs
```

`replay.cjs` (save it to the scratchpad; run it from the repo root):

```js
// For each successful deploy run (oldest first): would tools/deploy-inputs.mjs have skipped it? Prints the tally and examples.
const { execFileSync } = require('child_process');
const fs = require('fs');
const [tsv, script] = process.argv.slice(2);
const runs = fs.readFileSync(tsv, 'utf8').trim().split('\n').map(l => l.split('\t'))
  .map(([at, ev, cc, sha]) => ({ at, ev, sha })).sort((a, b) => a.at < b.at ? -1 : 1);
const full = s => execFileSync('git', ['rev-parse', s], { encoding: 'utf8' }).trim();
const memo = {};
const h = s => memo[s] || (memo[s] = execFileSync('node', [script, full(s)], { encoding: 'utf8' }).trim());
const tally = { skip: 0, deploy: 0 }, ex = { skip: [], deploy: [] };
for (let i = 1; i < runs.length; i++) {
  const a = runs[i - 1].sha, b = runs[i].sha, k = h(a) === h(b) ? 'skip' : 'deploy';
  tally[k]++;
  if (ex[k].length < 6 && a !== b) ex[k].push(`${a}..${b} (${runs[i].at.slice(0, 16)}, ${runs[i].ev}): ` +
    execFileSync('git', ['diff', '--name-only', a, b], { encoding: 'utf8' }).trim().split('\n').slice(0, 5).join(' '));
}
console.log('runs compared', runs.length - 1, tally);
for (const k in ex) { console.log(k + ':'); ex[k].forEach(x => console.log('  ' + x)); }
```

Result on 2026-12-14: `runs compared 95 { skip: 42, deploy: 53 }`.

## Appendix B — R2 test: what a return visit downloads after a deploy

1. Patch `tools/perf/shaped-server.cjs` (keep it; it models GitHub Pages better), in three places:
   - `let SWBUMP = false, free = 0, stats = { bytes: 0, reqs: 0, files: [] };` →
     `let SWBUMP = false, DEPLOY = 0, free = 0, stats = { bytes: 0, reqs: 0, files: [], sent: [] };`
     Make the same `sent: []` addition where `/__stats` resets `stats`.
   - After the `/__swbump` line add:
     `if (req.url === '/__redeploy') { DEPLOY++; res.end('ok'); return; }   // every ETag changes, as after a GitHub Pages deploy`
   - In the ETag: `crypto.createHash('md5').update(DEPLOY + ':').update(body)`. Where `stats.bytes` is added, also `stats.sent.push(p);`.

   Update the header comment, and the server's row in `tools/perf/README.md`'s table.
2. Save as `$SCRATCH/r2-redeploy.cjs`:

```js
// R2 test: what does a returning visitor download in the background after a deploy? Two deploys: the first return visit, then the steady state.
// Needs tools/perf/shaped-server.cjs with /__redeploy and stats.sent (PERF-PLAN-2026-12 §4), serving a built site:
//   ROOT=$PWD PORT=8772 node tools/perf/shaped-server.cjs &
//   npm i --no-save playwright-core && node r2-redeploy.cjs http://localhost:8772/
// No page.route anywhere: it disables Chrome's HTTP cache (tools/perf/README.md, traps).
const { chromium } = require('playwright-core');
const BASE = process.argv[2];
const stats = async () => (await fetch(BASE + '__stats')).json();
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  const ctx = await b.newContext({ viewport: { width: 412, height: 900 } });
  const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(BASE, { waitUntil: 'load' });
  await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
  await p.waitForTimeout(8000);                       // install, precache and idle fetches finish
  for (const cycle of [1, 2]) {
    await fetch(BASE + '__redeploy');                  // every ETag changes, as on GitHub Pages
    await cdp.send('Network.clearBrowserCache');       // HTTP cache gone; the worker's Cache Storage stays
    await stats();
    await p.reload({ waitUntil: 'load' });
    await p.waitForSelector('#results details.copy');
    await p.waitForTimeout(8000);                      // background revalidations
    const s = await stats();
    const inter = await p.evaluate(() => document.fonts.check('500 16px Inter'));
    console.log('deploy ' + cycle + ', return visit: ' + Math.round(s.bytes / 1024) + ' KB in ' + s.sent.length + ' full responses: ' + s.sent.join(' '));
    console.log('   Inter usable: ' + inter + ' · page errors: ' + (errs.length ? errs.join(' | ') : 'none'));
  }
  await b.close();
})();
```

Measured on 2026-12-14 (plan branch at `22ac7e0`, Hashin's Mac, no throttling): the table in §4. Before is the real `sw.js`; after is the §4 block applied to a throwaway copy.

## Appendix C — R4 test: the "Another question" click

Save as `$SCRATCH/r4-practice-clicks.cjs`. Run it against any local server of a build: `node r4-practice-clicks.cjs http://localhost:8772/ GS1` (then `GS4`).

```js
// R4 test: how long one "Another question" click takes (the synchronous handler: pool, pick, render), at 1× and 4× CPU.
const { chromium } = require('playwright-core');
const BASE = process.argv[2], PAPER = process.argv[3] || 'GS1';
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  for (const rate of [1, 4]) {
    const ctx = await b.newContext({ viewport: { width: 412, height: 900 }, serviceWorkers: 'block' });
    const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p);
    await p.goto(BASE, { waitUntil: 'load' }); await p.waitForSelector('#results details.copy');
    await p.click('#practice-open'); await p.click(`#practice-papers button[data-pp="${PAPER}"]`);
    await p.click('#practice-next'); await p.waitForSelector('#practice-body .pq', { timeout: 120000 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    const ms = await p.evaluate(() => {
      const r = [];
      for (let i = 0; i < 21; i++) { const a = performance.now(); document.querySelector('#practice-next').click(); r.push(performance.now() - a); }
      return r.sort((x, y) => x - y).map(Math.round);
    });
    console.log(PAPER + ' · CPU ' + rate + '× · 21 clicks: median ' + ms[10] + ' ms (min ' + ms[0] + ', max ' + ms[20] + ')');
    await ctx.close();
  }
  await b.close();
})();
```

Measured on 2026-12-14 (plan branch at `22ac7e0`, Hashin's Mac, 21 clicks each, median and range). Before is the real `app.js`; after has §6's five edits:

| | before, 1× | before, 4× | after, 1× | after, 4× |
|---|---:|---:|---:|---:|
| GS1 | 23 ms (22–30) | **98 ms (93–120)** | 1 ms (1–2) | **6 ms (4–9)** |
| GS4 | 17 ms (16–24) | 69 ms (66–84) | 1 ms (1–3) | 3 ms (3–9) |
