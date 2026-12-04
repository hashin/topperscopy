# Architecture

One page that explains the whole system. Details live in the pages it links to.

## The one-sentence architecture

**Hand-edited source data → `node build.js` (zero dependencies) → a pile of static JSON/HTML files → GitHub Pages →
a ~30 KB vanilla-JS app that fetches only what the user's next action needs.**

```mermaid
flowchart LR
  subgraph SRC[Source of truth — committed]
    A[questions.csv<br/>submissions.csv<br/>ocr-questions.csv]
    B[link-copies.json<br/>optionals.json]
    C[toppers.overrides.json<br/>syllabus*.json<br/>telegram.json<br/>exclude list]
    D[interviews.json]
    E[pdf-mirror.json<br/>visionias-urls.json<br/>wayback.json]
  end
  A & B & C & D & E --> BUILD[[build.js]]
  BUILD --> G1[data/copies.json<br/>boot file]
  BUILD --> G2[data/questions-paper-N.json<br/>+ -deep.json]
  BUILD --> G3[data/ix-refs.json<br/>data/ix/xx.json<br/>search index]
  BUILD --> G4[data/interview-list.json<br/>data/iv/id.json]
  BUILD --> G5[topper/ question/ paper/ optional/<br/>toppers.html sitemaps llms.txt]
  BUILD --> G6[dataset/ CC-BY backup]
  G1 & G2 & G3 & G4 & G5 --> PAGES[(GitHub Pages)]
  PAGES --> APP[index.html + assets/app.js + sw.js]
  OCR[ocr-pipeline.mjs<br/>Gemini nightly] -->|commits| A
  OCR -->|commits| B
  MOD[moderate.yml] -->|commits| A
  MOD -->|commits| B
  MOD -->|commits| C
  MIR[mirror / wayback / release<br/>nightly] -->|commits| E
```

Generated files are **never committed** (DECISION-4); the deploy workflow rebuilds everything on every push to `main`.

## Layers

### 1. Source data (what humans and bots edit)

Plain CSV/JSON in `data/`. The most important: `questions.csv` (the original GS/Essay question mirror),
`link-copies.json` (copies known only by link), `optionals.json` (optional-subject copies with optional OCR'd
questions), `ocr-questions.csv` (questions read by Gemini), `submissions.csv` (accepted submissions),
`toppers.overrides.json` (verified AIR/year/marks). Full shapes in [Data model](Data-Model.md).

### 2. The build (`build.js`, ~1,800 lines, Node, no dependencies)

Parses sources → canonicalises topper names → builds the copy table → dedupes questions per paper → maps questions to
syllabus topics → writes shards, the search index, per-copy files, interview files, static HTML, sitemaps, `llms.txt`
and the `dataset/` backup. Runs in ~3 seconds. See [Build pipeline](Build-Pipeline.md).

### 3. The browser app (`index.html`, `assets/app.js`, `assets/style.css`, `sw.js`)

Vanilla JS, no build step. It boots from **one** file (`data/copies.json`, ≈188 KB gzip) which lets it browse and
search toppers instantly. Question text is fetched on demand: a search first reads a small word index, ranks every copy
from that, and only then fetches the question files its on-screen cards need. See
[Search & performance](Search-and-Performance.md).

### 4. The service worker (`sw.js`)

Stale-while-revalidate for every same-origin GET, except content-hashed data files (`questions-*.json?v=<hash>`,
`ix/*.json?v=<build>`) which are cache-first forever and pruned when their hash changes. Shell + `copies.json` are
precached. Bump `VERSION` on shell changes — it wipes every cache.

### 5. Automation (GitHub Actions)

Deploy, moderation, OCR, PDF mirroring, Internet Archive snapshots, R2 release, a monthly usage check, and a
10-day social-image refresh. See [Workflows & deployment](Workflows-and-Deployment.md).

### 6. Maintainer tooling (`tools/`, root `.mjs` scripts)

`tools/check.mjs` (invariants + gzip budgets), `tools/mirror-pdfs.mjs` (R2 mirror, own SigV4, no deps),
`tools/wayback-save.mjs`, `tools/visionias-urls.mjs`, `tools/missing-air.mjs`, `tools/perf/*` (measurement),
`ocr-pipeline.mjs`, `extract.js`, `find-new-sources.mjs`, `update-hero.mjs`. **None of these are deployed.**

### 7. Project memory (`docs/`)

`INTENT.md`, `DECISIONS.md`, `INVARIANTS.md`, `SESSIONS.md`, `MIRROR.md`, `MEMORY.md`. See
[Project memory & decisions](Project-Memory-and-Decisions.md).

## Repository map

```
index.html, 404.html, manifest.webmanifest, sw.js    the app shell
assets/        app.js · extract.js · analyse.js · style.css · fonts/ · icons · og.jpg
data/          SOURCE files (committed) + GENERATED files (gitignored)
build.js       the generator (zero deps)
tools/         check.mjs, mirror-pdfs.mjs, wayback-save.mjs, visionias-*.{mjs,js}, missing-air.mjs, perf/
ocr-pipeline.mjs, extract.js, find-new-sources.mjs, update-hero.mjs, setup-ocr-vm.sh   maintainer scripts
.github/workflows/   deploy · moderate · ocr · ocr-gemini · mirror-pdfs · mirror-usage · release-r2 · wayback · update-hero
.github/scripts/     apply-submission.mjs
.github/ISSUE_TEMPLATE/   submit-copy · fix-topper-data · report-question-error
docs/          INTENT · DECISIONS · INVARIANTS · SESSIONS · MIRROR · MEMORY · PERF audits · archive/ · candidates/
wiki/          this wiki
worker/        search-server prototype (not deployed; DECISION-42)
dataset/       GENERATED CC-BY backup
topper/ question/ paper/ optional/ toppers*.html sitemap*.xml llms.txt robots.txt   GENERATED static pages
CLAUDE.md      project map for AI sessions (kept accurate; read by every new session)
```

## Key design ideas

1. **A copy's identity is its PDF URL** (without `#page`). One copy per URL; the same topper can appear from many
   sources. In the browser a copy is referred to by `cid(url)`, a 48-bit hash of the URL, so a question file and a
   `copies.json` from different builds still agree (DECISION-25). INV-14 proves the browser's hash and the build's
   agree and are collision-free.
2. **Two data shapes, one search engine.** *Copies* (small, boot, everything browseable) and *questions* (large,
   fetched per need). Search runs on an inverted word index, not by scanning text (DECISION-33).
3. **Shard parts are byte-stable.** A paper's questions are split into parts by a hash of each question's smallest copy
   URL — never by position — and a part carries no date, so one changed question changes one part, and the browser's
   cache keeps the rest forever (DECISION-27).
4. **Long text on demand.** A question over 500 characters ships its first ~250; the rest sits in a `-deep` file fetched
   only when a cut row is on screen (DECISION-28).
5. **Never lie.** No "0 copies" while data is loading; a stale or missing shard heals the page once or says "Search is
   unavailable" (DECISION-6, DECISION-26). Merging questions never loses an answer (INV-18).
6. **Progressive enhancement.** Static HTML pages and `toppers.html` give crawlers and no-JS users everything; the app
   enhances them.
7. **The publisher's link by default.** The site links to publishers; backups only substitute while the origin is down,
   decided nightly (DECISION-32/37, INV-23).
8. **Every rule has a check.** Each invariant cites the intent that motivates it ([Quality gates](Quality-Gates.md)).

## Runtime data flow, concretely

1. **First paint.** Browser fetches `index.html`, CSS, `app.js`, the Inter font, and `data/copies.json`. First 25 cards
   render. Boot budget: 450 KB gzip total (currently ≈411 KB).
2. **Idle.** `topics.json` (syllabus titles, ~10 KB) is fetched when idle. No question text is prefetched.
3. **User searches `federalism`.** App fetches `ix-refs.json` (~125 KB gz, once) and `ix/fe.json` (one bucket per term).
   Intersecting postings gives every matching question number → every copy and a ranking, without any question text.
4. **Cards need rows.** For the cards on screen, the app fetches the question parts that hold those questions
   (`questions-gs2-1.json?v=<hash>`), re-checks the text with `matches()`, and fills in rows. Long rows pull their
   `-deep` file.
5. **Next search.** After the first text search the remaining parts trickle in at low priority (not on Save-Data/2G/3G),
   so the next query rarely waits on text.
6. **Return visit.** The service worker serves cached shell and data; unchanged parts never hit the network again.

> **On the `search-server-prototype` branch** (DECISION-42, proposed, not merged) cards read a tiny
> per-copy file `data/c/<copyId>.json` instead of fetching shard parts, and the trickle is removed. Measured, this
> takes a cold slow-4G complete search from 6.6–13.4 s to 4.6–4.8 s. A Cloudflare Worker search API was also built and
> would add ≤ ~0.5 s of gain, so it is parked in `worker/`. See [Roadmap & open questions](Roadmap-and-Open-Questions.md).

## Technology choices at a glance

| Concern | Choice | Why (decision) |
|---|---|---|
| Hosting | GitHub Pages, custom domain `topperscopy.hashin.me` (CNAME at Spaceship) | free, static; Netlify ruled out (INTENT-11) |
| Build | Node 20+, no dependencies | readable by the owner (DECISION-2, INTENT-8) |
| Front end | Vanilla ES5-ish JS, one file | the critical path is the product (DECISION-2) |
| Search | Static inverted index, word-start match | cold search stays fast as corpus grows (DECISION-33) |
| OCR | Gemini flash-lite free tier, nightly | $0, resumable (DECISION-21) |
| Backups | Cloudflare R2 (VisionIAS only) + Internet Archive | links die; free-ish; capped at 100 GB (DECISION-32/36/37) |
| Fonts | self-hosted Inter (preloaded) + Fraunces (`font-display: optional`) | no third-party fonts on the critical path |
| Analytics | GA4, injected after load + idle | never blocks render (DECISION-3, INV-9) |
