# Performance audit — 2026-12-14 (live site, real Chrome, and the repo)

Audited at `d0783c9`, the commit live on https://topperscopy.hashin.me since 2026-12-14 05:15 UTC. Follows
`PERF-AUDIT-2026-10-23.md`; since then DECISION-33, -55 and -57 changed how search loads, and the corpus grew from
76k to 136k questions and from ~9k to 11,157 copies. Asked by Hashin: test the repo and the live site thoroughly, read the
decisions, and suggest every change that makes the product faster in production without new features or lost function.
**Nothing in the code was changed by this audit.** Every item below is a proposal; the ones that touch a `DECISION-n` say which.
**To implement, read `docs/PERF-PLAN-2026-12.md`**: line-level specs and tests for R0–R4, briefs for R5–R11, and prompts for the sessions that do them.

## Short answer

- **The repo is healthy.** `node build.js && npm run check`: 48/48 on `origin/main`. But two budgets are close to their ceilings:
  `boot` 437.9 / 450 KB and `app.js` 29.9 / 30 KB. The next coaching re-sweep turns `boot` red.
- **First paint has stopped being flat.** `copies.json` was 188 KB gzip on 2026-10-04; it is **303 KB** served today, and 73 % of it
  is PDF URLs, which no card needs until it is opened. It is now ~75 % of everything a first visit downloads before the first cards.
- **Search is in good shape** (DECISION-33/55/57 did their job). The slow parts left are elsewhere: **Practice** downloads a whole paper
  before its first question (GS4: 1.17 MB, **6.9 s on slow 4G**) and spends ~100 ms of a phone's CPU per "Another question" tap (GS1).
  The static pages' "See this question" link starts a 10-word search, a smaller cost.
- **Almost half of all deploys could not have changed a byte** (42–45 of the last 95, since 2026-11-30; R1), yet each one resets every file's
  validator and empties the CDN cache. That costs returning visitors ~0.46 MB of background downloads per visit and everyone +250–300 ms
  per file on a cache miss.
- **The phone CPU is not the bottleneck; bytes are.** A cold boot runs 228 ms of JavaScript on a 4× slowed CPU, against 2.9 s of
  network on slow 4G. That is why both structural proposals are about bytes: R7 (a smaller boot file) and R8 (a smaller Practice download).

## How this was measured

- `node build.js && npm run check` and `node tools/perf/sizes.mjs` on a detached worktree of `origin/main` (Node 24.3, macOS).
- **Real Chrome, live site**: a copy of `tools/perf/browser.cjs` (playwright-core, installed Chrome, CDP throttling, worker blocked on
  cold runs), 2 runs per profile, medians. Profiles as before: desktop; phone-4g = 9 Mbps / 60 ms / 4× CPU; phone-slow4g = 1.6 Mbps /
  150 ms / 4× CPU. Added: "cards complete" = result line settled **and** no open card still says "Loading questions…".
- **Analytics.** The first run mapped the `*.google-analytics.com` hosts away, as `tools/perf/README.md` advises — but GA4 now sends to
  `www.google.com/g/collect`, so **that run's page loads were counted: 59 hits from 42 recorded runs (plus ~10 unrecorded warm-up loads and part
  of a second run I stopped), 2026-12-14 10:54–11:07 IST, macOS Chrome, `en-gb`, 412×900.** They can be ignored or filtered by that window.
  Every later run set GA's opt-out flag and made `www.google.com` unresolvable; the second run counted attempted collect requests: **0**,
  and the boot profile could not load gtag.js at all.
- A second run for Practice, the Interviews tab and the static-page search link (phone profiles, 2 runs each), and a CPU profile of
  the cold home page on a 4× slowed CPU (3 loads, inclusive time per `app.js` function).
- The built-in browser pane on the live site for interaction timings (desktop CPU, `ga-disable` set), `curl` for headers and edge-cache
  latency (from Kerala; Fastly's Chennai PoP answers), and throwaway Node scripts over the built files for "what if" byte counts.
- The trap list in `tools/perf/README.md` applies; in particular the repeat-visit rows are optimistic (CDP throttling skips worker fetches).

## 1. What a visitor gets today (live, medians of 2)

Real Chrome on the live site, 412 px wide, worker blocked on cold runs. *Complete* = result line settled and every open card has its
rows. Times in seconds.

| | desktop | phone-4g | phone-slow4g | slow-4G on 2026-10-23 |
|---|---:|---:|---:|---:|
| Home, cold: first paint | 0.49 | 0.78 | 0.89 | 0.80 |
| Home, cold: **first cards** | 0.70 | 1.07 | **2.93** | 2.24 |
| Home, cold: bytes before the first cards (own files) | 452 KB | | | ~282 KB |
| `?q=ethics`, cold: result line / complete | 1.45 / 1.91 | 1.90 / 2.41 | 4.51 / **5.43** | 3.30 / 13.4 |
| `?q=federalism`, cold | 1.56 / 2.01 | 1.59 / 2.04 | 4.57 / 5.13 | |
| `?q=india`, cold (common word) | 2.17 / 2.64 | 1.70 / 2.36 | 4.84 / 5.60 | |
| Land, settle, type "judicial activism": focus → cards (incl. ~2.0 s of typing at 120 ms/key) | 3.28 | 3.28 | 4.28 | 11.8 |
| Return visit with the worker, HTTP cache cleared (= after a deploy): first cards | 0.12 | 0.35 | 0.30 | |
| …its background downloads (own files) | 462 KB | 462 KB | 462 KB | |
| Return visit, new word `?q=climate`: complete | 1.66 | 1.79 | 1.57 † | |
| Boot: total blocking time / longest task (ms) | 0 / 0 | 377 / 185 | 145 / 102 | 170–430 |
| Worst input delay while typing (ms) | 64 | 120 | 104 | 56–120 |
| Layout shift: home / a `?q=` page | 0 / 0.051 | 0 / 0.051 | 0 / 0.051 | 0 |
| Elements after boot | 3,031 (2,329 of them `<option>`) | | | |

† CDP throttling does not slow worker fetches, so this row is optimistic (`tools/perf/README.md`).

**Reading.** Search got much faster since October (cold slow-4G search 13.4 → 5.4 s complete). The **first cards got slower** (2.24 → 2.93 s on
slow 4G), entirely because `copies.json` grew 188 → 303 KB: on that profile it is still downloading at 2.84 s, after every other boot file.
Input stays responsive (≤ 120 ms), layout is stable. gtag.js (181 KB) arrives ~3 s after load on every page, as DECISION-27/58 intend.

## 2. Recommendations (numbered for reference; §5 gives the order)

### R1 — Do not deploy commits that change nothing served — *small, deploy.yml only*
**Evidence.** GitHub Pages stamps every file with the time the deploy is unpacked: `Last-Modified` on today's `inter-latin.woff2` (unchanged
for months) is 05:15:30, the same second as `copies.json`; the build had finished at 05:14:49, so file mtimes from the runner are not used
(I checked this before proposing stable mtimes — they would not help). ETags are mtime-size, so **every deploy invalidates every cached
file**, and the CDN starts cold: from Kerala, a Fastly MISS answered in 0.43–0.50 s, a HIT in 0.15–0.22 s.
I went through all 96 successful runs of "Build & deploy" since 2026-11-30 and diffed each run's commit against the previous run's.
**45 of 95 could not change a byte of the site** (42 under the stricter rule the plan's gate uses, which counts any `deploy.yml` change as an input):
- 30 changed only files `build.js` does not read and the deploy does not copy: `data/wayback.json`, `ocr-yield.json` / `ocr-gaps.json`,
  `*.md`, `wiki/`, `tools/`, workflows, `ocr-pipeline.mjs`;
- 14 changed only `data/pdf-mirror.json`, and in none of them did any field `build.js` reads (`status`, `key`, `wb` of a file whose `origin` is
  `down`, `_meta.base` — build.js:272–279) change: the nightly check rewrote its check times;
- 1 re-ran the same commit.
24 of the 45 were not pushes but `gh workflow run "Build & deploy"` from `mirror-pdfs.yml`, `ocr-gemini.yml` and `moderate.yml`, which dispatch
whenever they commit anything. So a `paths` filter on `push` would stop only 17 of the 45.
**Change.** A gate at the top of the build job, before the 65 s build: hash the inputs (every tracked file except the inert ones above, with
`pdf-mirror.json` reduced to the fields build.js reads), compare with a one-line `build-input.txt` that the live site serves, and stop when they are
equal (unless `indexnow_all` was asked). Write the new hash into `_site` on a real deploy. The page's "updated" date then stays at the day the
data last changed, which is the truthful date anyway (`generated` is the only date in the output, build.js:2261).
**Gain.** ~45 % fewer deploys: returning visitors stop re-downloading 462 KB of shell, fonts and `copies.json` in the background (measured, §1)
after a deploy that changed nothing, the edge cache stays warm about twice as long, and ~45 runner-minutes of builds a fortnight are saved.

### R2 — Cache fonts and icons for good in the service worker — *tiny, sw.js*
**Evidence.** `sw.js` treats `inter-latin.woff2` (48 KB) and `fraunces-latin.woff2` (47 KB) like any file: stale-while-revalidate. After any
deploy the background revalidation gets a new ETag and downloads both again. They change about once a quarter.
**Change.** Serve `assets/fonts/*` and the icons cache-first (they already have stable names; rename a file on the rare day it changes).
Also: the precache lists both `./` and `./index.html` — the same 13.7 KB document cached twice on every install.
**Gain.** 93 KB of the 462 KB a returning visitor re-downloads after every deploy, for ~10 lines. No `VERSION` bump needed. **Prototyped** on a local
server that changes every ETag per simulated deploy: a return visit went 455 → 362 KB from the second deploy on (Fraunces is cached at the first visit the worker controls).

### R3 — Instance the Inter font to the weights the CSS uses — *tiny, one file*
**Evidence.** `inter-latin.woff2` carries the full `wght` 100–900 axis; `@font-face` declares 400–700 and the CSS uses 400/500/600 (+700
for `<b>`). It is preloaded, so on a slow link it competes with `copies.json` for the first second.
**Change.** `fontTools.varLib.instancer` with `wght=(400,700)` — the same method DECISION-27 used for Fraunces. Same 518 glyphs.
**Gain.** 48.4 → 36.1 KB (−12 KB, −25 %) on the critical path. Look at 400/500/600/700 in the page before shipping.
**Related, a design call rather than a fix:** on the slow-4G cold load, Fraunces (46 KB, headings only, `font-display: optional`) is requested by the
CSS and finishes at 1.68 s, while `copies.json` is still downloading until 2.84 s. On exactly the links where `optional` will not use it for that
view, it takes ~0.2 s of bandwidth from the first cards. Applying the heading font only after the first cards render (a class set in `onData()`)
would remove that, at the price of first visits on fast links showing the fallback serif.

### R4 — Practice: stop parsing a URL per answer on every click — *tiny, app.js*
**Evidence.** `liveRefs()` and `answerRows()` call `hostOf(r.c.u)` (`new URL(...)`) for every answer of every question in the pool, on every
"Another question". On this fast Mac a click costs 24–35 ms (5 clicks, GS1). **On the 4× slowed phone profile a GS1 click costs 87–156 ms
(median ~102 ms, 20 clicks), GS4 64–101 ms, Essay 11–26 ms** — GS1 sits at the 100 ms line past which a tap starts to feel late. In Node over the
real GS1 file (7,231 questions, 43,613 answers), one pass over the pool takes 18.8 ms with `new URL()` and 0.42 ms with a precomputed flag.
**Change.** Set `c.down` once per copy at boot (a `cdn.visionias.in` prefix test needs no URL parser) and read it in `pdfLink`, `copyCard`,
`liveRefs`, `answerRows`.
**Gain.** Nearly all of the click. **Prototyped** (the plan's five edits, +80 bytes gzip): at 4× CPU a GS1 click went **98 → 6 ms**, GS4 69 → 3 ms;
at 1×, 23 → 1 ms. The first click after Practice opens still pays the check once.

### R5 — Fill the topper / source / year dropdowns on first use, not at boot — *small, app.js; smaller than I first thought*
**Evidence.** After boot the page has 3,030 elements; **2,329 are `<option>`s** (1,953 toppers alone), filled by `refreshFacets()` inside
`onData()`, in the same task that paints the first cards. On a phone the filters are folded behind a "Filters" button. The CPU profile of a
cold boot on a 4× slowed CPU (3 loads) puts **228 ms** of JavaScript in total on the page: building `COPIES` from `copies.json` ~18 ms,
`r.json()` 22 ms, evaluating app.js 50 ms, `onData()` 82 ms — of which `refreshFacets()` **29 ms**, `renderBrowse()` 41 ms (29 ms of it
`filteredCopies()` sorting all 11,157 copies to show 25).
**Change.** `refreshFacets()` on the first `focus`/`pointerdown` of a filter (or on idle after first paint), keeping the selected value for
`?`-driven state.
**Gain.** ~30 ms off the boot task on a slowed phone (I had guessed 100–200 ms before profiling; the profile says no) and ~2,300 fewer
nodes. Worth doing when app.js is touched anyway, not for its own sake.

### R6 — Make the static pages' "See this question" link search for the question's rarest words — *small, build.js; modest gain*
**Evidence.** Every `question/<slug>/` page links to `/?q=<first ~60 characters of the question>` — 6 to 13 terms, each its own index bucket
(`co.json` alone is 51 KB). Over 113 sampled question pages that is **135 KB of buckets on average (max 227 KB)**, plus the paper tables,
on top of boot. The three rarest words of the same question (build.js has every word's frequency) cost **46 KB** on average and still find it.
Live, cold, two real question pages' links against their three rarest words (same copies found: 3 and 22):

| | phone-4g | phone-slow4g | downloaded | requests |
|---|---:|---:|---:|---:|
| "If we become fussy about ethical consideration…" (as linked today) | 2.38–2.68 s | 4.98 s | 648 KB | 25 |
| `fussy ethical considerations` | 1.75–1.98 s | 4.66–4.72 s | 595 KB | 18 |
| "Ideas are the cornerstone of a strong public…" (as linked today) | 2.44–2.68 s | 5.93–5.99 s | 816 KB | 46 |
| `cornerstone ideas strong` | 1.74 s | 5.38–6.35 s | 730 KB | 39 |

**Change.** In the static template, build the link from the 3 rarest words of the question (or of its `aka` wording); keep the visible text.
**Gain.** 53–86 KB and ~7 requests less per click-through, ~0.6 s on 4G; on slow 4G the difference is inside the run-to-run noise, because
boot and the paper tables dominate there (R7, R10). Cheap, so still worth it, for visitors from Google — the people most likely to be new.

### R7 — Take the PDF URLs out of the boot file — *medium, needs an ADR (amends DECISION-17's client side, DECISION-55)*
**Evidence.** `copies.json`: 1,640 KB raw, 292 KB gzip at level 9 (303 KB as GitHub serves it). The URLs alone are 217 KB gzip — VisionIAS's
`<sha256>.pdf` names (59 KB) and Drive ids (46 KB) do not compress. A closed card shows name, paper, source, tags and a count: no URL. The URL
is used for the "Open PDF" link inside an opened card, the `DOWN` notice, and as a key (`COPYBYURL`, `byCopy`, `data-i`, and hashed by `cid()`
for the shards). Measured variants: URL → its 48-bit id: **153 KB gzip** (−48 %); prefix table: 281 KB; dropping only the dead
`cdn.visionias.in` URLs: 278 KB.
**Change (sketch).** `copies.json` carries `cid` instead of the URL (plus a `down` bit); `data/c/<cid>.json` gains the URL (a card that opens
already fetches it) and link-only copies get a tiny file too; `data/urls.json` (217 KB) loads at idle on fast links and on first need
elsewhere (Questions view, Practice answers list many copies' links). Copy identity in the build stays the URL.
**Gain.** Boot 438 → ~300 KB; on slow 4G the first cards arrive ~0.7 s sooner (139 KB at 200 KB/s), and the first search no longer hashes
11k URLs (16 ms on this Mac, ~60 ms on a slowed phone). It also puts the `boot` budget back under its ceiling with room for the next sweep.
**Cost.** The most code of anything here (app.js is at 29.9/30 KB — see R9), and one more file. Exact-phrase and Questions view need the
URL table before showing links.

### R8 — Practice reads a small practice index, not the whole paper — *medium, needs an ADR (extends DECISION-28/55)*
**Evidence.** `nextPracticeQ()` waits for `ready(paper)`: every part **and** every `-deep` file. Practice downloads, per paper, before the first
question: GS1 664 KB · GS2 298 · GS3 226 · **GS4 1,171** · Essay 64 · Other 360 · Optional 634 KB (gzip).
Live, cold page already settled, click "Practice" → first question shown (2 runs):

| | phone-4g | phone-slow4g |
|---|---:|---:|
| GS1 | 1.38–1.90 s | 3.95–3.99 s |
| **GS4** | 1.86–2.04 s | **6.90 s** |
| Essay | 0.90–0.96 s | 0.89–1.86 s |

GS4 (ethics and its case studies) is the slowest: seven seconds of waiting on slow 4G before the first question, for 1.2 MB of text the student never sees.
**Change (sketch).** Build `data/practice-<paper>.json`: per question its refs `[copy, page]`, topic ids and practice key, no text
(GS1 145 KB, GS4 108, Optional 108, Essay 17 KB; less if limited to questions with ≥ 2 live answers). Pick from it, then read the text from
one answering copy's `data/c/` file (~2 KB). The "seen" ids and topic filters keep working.
**Gain.** GS4: 1,171 → ~110 KB before the first question (~10×); GS1 664 → ~150 KB.

### R9 — Minify app.js, pyq.js and style.css at deploy time only — *small, supersedes DECISION-2 in part*
**Evidence.** DECISION-2 rejected minifying because it "buys maybe 4 KB and costs readability". Measured: terser `-c -m` takes app.js
**30.6 → 18.7 KB gzip** (99 → 53 KB raw, i.e. half the JS to parse); lightningcss takes style.css 9.8 → 6.2 KB; pyq.js 5.8 → 4.5 KB.
~16 KB off boot. Done in `deploy.yml` on the staged `_site/` copy, the repo keeps the readable source — the readability argument does not apply.
**Change.** `npx terser` / `npx lightningcss` in the "Stage the servable site" step (CI only; `build.js` stays zero-dependency). Move the
`app.js` budget to the minified size, or keep it on source and add a second one — either way the 30 KB squeeze that has been costing
comment-trimming sessions (SESSIONS 2026-12-13) goes away.
**Cost.** Stack traces in GA `data_error` events get shorter names; publish a source map if that matters. A supersede of DECISION-2's
"no minifier" clause, so it needs an ADR.

### R10 — On a `?q=` link, fetch the word index without waiting for `copies.json` — *small, app.js*
**Evidence.** Measured, phone-slow4g `?q=ethics` (request finished at): `app.js` 1.38 s → `ix-head.json` 1.65 s → `copies.json` 2.91 s → bucket `et.json`
**3.15 s** → seven paper tables 3.94–4.46 s → 25 copy files 4.92–5.42 s. The bucket waits for `copies.json` although the head was in 1.3 s
earlier: `ensureIx()` → `rerenderSoon()` → `rerender()` returns at `if (!DB)`, and `textHits()` only runs from `renderBrowse()`.
**Change.** When the head arrives and `state.q` is set, ask for each term's bucket at once, and when the buckets arrive, ask for the matched
papers' tables — none of that needs `copies.json`; only mapping rows to copies does. (A further step: have the inline head script preload the
head and buckets, with the build stamp written into `index.html` by `build.js`.)
**Gain.** Removes the idle round trips after `copies.json`; estimate 0.5–1 s on slow 4G for every `?q=` arrival (Google's SearchAction, shared
links, R6's link). The total bytes do not change, so the floor on that profile is ~4 s.

### R11 — Smaller, lower priority
- **Interviews list** 195 → 156 KB gzip: `v` (views) is not read by app.js, `u` is `https://t.me/` + `i` for all 3,863 rows, and rows-with-a-header
  saves the repeated keys. Today the tab opens in 0.59–0.79 s on 4G and 1.42–1.54 s on slow 4G (longest task 87–126 ms), so this is −20 % of
  an already acceptable wait.
- **The `co` bucket** is 51.4 of its 60 KB budget and every query with a "co…" word pays it (constitution, committee, cooperative…). Split any bucket
  over ~30 KB by three letters.
- **PYQs tab**: `pyq.js` → `pyq/index.json` → `pyq/gs1.json` are fetched one after another (~0.3 s each here); `app.js` can request
  `index.json` together with `pyq.js`.

## 3. Checked and not worth doing (or not possible)

- **Stable ETags by fixing file mtimes before upload** — not possible: Pages stamps files when it unpacks the artifact (above).
- **Versioning `app.js` / `style.css` / `copies.json` by hash** (`?v=` from index.html, cache-first): saves ~40 KB per deploy for app.js/css, but turns
  today's "stale for one visit, instant" into "fresh, blocking" on the visit after a change. R1 + R2 get most of the bytes without that.
- **Hosting / Brotli / Cloudflare** — INTENT-11. Not raised again.
- **A search server** — DECISION-55 measured ≤ 0.5 s for a second system.
- **Pre-rendering the first page of cards** (open question in INTENT.md) — CLS is 0 on the home page and 0.051 on search pages (cards filling in) — "good" is < 0.1 in every run; nothing to fix there.
- **Static pages** — already right: 3 KB gzip, inline CSS, system fonts, no app.js.

## 4. Things found that are not performance

- **Maintainer files are public**: `/update-hero.mjs`, `/find-new-sources.mjs` and `/docs/candidates/2026-09-19-crawl.json` return 200 — the
  deploy's rsync excludes list misses them (INV-11 covers `tools/` only).
- **Docs that have drifted** (MEMORY.md's rule): CLAUDE.md says `node build.js` takes ~3 s — it took 64 s here and 65 s in CI (05:13:44 → 05:14:49);
  DECISION-2's "minifying buys maybe 4 KB" (12 KB measured); `tools/perf/sizes.mjs` lists `data/syllabus.json` as the idle file, but the app reads
  `data/topics.json`; the 2026-10-04 audit's "copies.json flat at 188 KB" is now 303 KB.
- **`tools/perf/README.md` gives a recipe that no longer keeps test runs out of Analytics.** It says to send `*.google-analytics.com`
  to `~NOTFOUND`; GA4 now sends its hits to `https://www.google.com/g/collect`. Use GA's own opt-out (`window['ga-disable-G-VTL4V9JQBH'] = true`
  in an init script) and also map `www.google.com` away. I learned this the hard way — see "How this was measured".
- The built-in browser pane logs "An unknown error occurred when fetching the script" for `sw.js`: a limit of that pane, not the site — the worker
  registered and served in real Chrome.

## 5. Suggested order

| | What | Effort | Student feels | Touches a decision? |
|---|---|---|---|---|
| 1 | R1 skip no-op deploys | ~1 h, deploy.yml | returning visitors: 0.46 MB less, warm CDN | no |
| 2 | R2 fonts/icons cache-first | minutes, sw.js | 93 KB of that 0.46 MB (prototyped) | no |
| 3 | R4 `c.down` instead of `new URL` | < 1 h, app.js | GS1 Practice tap 98 → 6 ms on a slowed CPU (prototyped) | no |
| 4 | R3 Inter 400–700 | minutes, one file | −12 KB on the critical path | no |
| 5 | R8 practice index | a day + ADR + A/B | GS4 first question 6.9 s → ~1 s on slow 4G | extends DECISION-28/55 |
| 6 | R7 URLs out of `copies.json` | 1–2 days + ADR + A/B | first cards ~0.7 s sooner on slow 4G; boot budget back in the green | amends DECISION-17/55 |
| 7 | R10 index before `copies.json` | half a day | `?q=` links ~0.5–1 s sooner on slow 4G | no |
| 8 | R9 deploy-time minify | ~1 h + ADR | −16 KB boot, half the JS to parse; ends the 30 KB squeeze | supersedes part of DECISION-2 |
| 9 | R6 rarest-words link | ~1 h, build.js | ~0.6 s on 4G per click-through from Google | no |
| 10 | R5, R11 | when nearby code is touched | tens of ms / tens of KB | no |

Gains in rows 5–9 are estimates from the measured bytes and timings above; rows 1–4 are measured (R2 and R4 as prototypes in throwaway copies of the site). Each of 1–4 is measurable with the scripts in §6 before and after. 5 and 6 want their own ADR and an A/B like DECISION-55's.

## 6. Reproduce

The scripts are throwaway and live outside the repo; the method is `tools/perf/browser.cjs` with three changes: GA's opt-out flag in an init
script, `www.google.com` and the `*.google-analytics.com` hosts unresolvable via `--host-resolver-rules`, and the "cards complete" poll.
Byte "what-ifs" were plain Node over a fresh build. The deploy count in R1: `gh run list --workflow deploy.yml`, then `git diff --name-only`
between consecutive runs' commits, with `pdf-mirror.json` compared on the fields build.js reads.
