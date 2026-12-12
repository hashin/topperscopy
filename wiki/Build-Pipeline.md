# Build pipeline (`build.js`)

`node build.js` regenerates everything from the source files. It has **zero runtime dependencies**, takes ~3 s, and is
the only producer of generated output. CI runs it on every deploy; locally it is the precondition for
`npm run check`.

```bash
node build.js            # full build
MIRROR=off node build.js # leave original URLs in copies.json (the mirror tools need these)
```

> After a local build, `index.html` shows as modified (the build rewrites its `<!-- STATIC -->`, `<!-- LD -->` and
> `<!-- META -->` marker blocks). Run `git checkout index.html` unless you intended to change it.

## What it does, in the order it runs

The orchestration is `build()` at the bottom of `build.js`.

### 1. Parse (`loadSources()`)
Reads the three CSVs and the JSON sources listed in [Data model](Data-Model.md). Applies `questions.exclude.json`.
Applies the VisionIAS URL swap (`visionias-urls.json`, DECISION-31): the source files keep the old URL, the build
presents the new one. Drops answer fragments via `isAnswerFragment()`.

### 2. Canonicalise names (`canonicaliseNames()`)
`nameKey()` collapses case and punctuation; the best-cased then most common spelling wins. Tagged names such as
`Name (AIR n)` stay separate people.

### 3. Copies and toppers (`buildCopies()`, `buildToppers()`)
Every copy becomes `{t,c,p,u,y,r,q,prov,link,optional,note}`: topper, coaching/source, paper, URL, year, rank, questions,
provenance… AIR and year are resolved **once per topper** (first copy in source order carrying one → unanimous
`rank_N` from file names → overrides). `fromFilename()` extracts `AIR-N` / year from URLs (note its known
trailing-`\b` weakness; see [Roadmap](Roadmap-and-Open-Questions.md)). Then the **mirror swap**: a copy's URL becomes the
R2 key URL (or the Internet Archive playback URL for a released file) **only** when its mirror entry is `ok`/`archived`
**and** its `origin` is `down` (DECISION-32/37, INV-23).

### 4. Dedupe questions (`dedupe()`, `mergeNearDuplicates()`, `dedupeAll()`)
Containment merge, then near-duplicate merge, then fragments, per paper. Rules in [Data model](Data-Model.md). INV-18
guards that no answer is lost.

### 5. Syllabus mapping (`loadSyllabus()`, `mapSyllabus()`, `writeTopics()`)
Scores each question's text against every node's keywords (`kw`); a node is attached when its score reaches the
threshold (GS: 8; optionals: `min` = 3, with word-start matching). Applies `syllabus-overrides.json`. Writes
`data/topics.json`. See [Syllabus & topics](Syllabus-and-Topics.md).

### 6. Write data
- `writeShards()` — `questions-<paper>[-N].json` and `-deep.json`; `serializeShardPart()`; parts via `partOf()`.
- `writeCopies()` — `copies.json` (incl. `shardParts`, `shardV`, `shardDV`, `sylN`, `copyV`).
- `writeSearchIndex()` — `ix-head.json`, `ix/rows_<paper>.json` and `ix/<xx>.json`. Tokens come from `ixTokens()`, the same tokeniser the app uses.
- `writeCopyFiles()` — `data/c/<copyId>.json`, one copy's questions each.

### 7. Interviews (`writeInterviews()`)
Maps `interviews.json` straight through into `interview-list.json` and one `iv/<id>.json` per transcript. Facet counts
for board/year/optional/state are recomputed from the documents rather than trusted from the source's own `meta`.

### 8. Static pages
`writeTopperPages()` (`topper/<slug>/`), `writeQuestionPages()` (`question/<slug>/`), `writeQuestionAliases()`
(redirects for merged wordings), `writeHubPages()` (`paper/…`, `optional/…`), `writeToppersPages()` (`toppers*.html`),
`writeStaticIndex()` (the marker blocks in `index.html`). `dedupeSlug()` makes slugs unique and stable. A question page
with a single answer is `noindex,follow` and left out of the sitemap — multi-answer pages are the real SEO surface.

### 9. Sitemaps, robots, `llms.txt`
`writeSitemaps()`, `writeRobots()`, `writeLlms()`.

### 10. `dataset/`
`writeDataset()` — CC-BY backup: `questions.csv`, `copies.csv`, `toppers.csv`, `dataset.json`, `manifest.json`
(SHA-256 + row counts + `byProvenance`), and `README.md`. `copy_id` there is a row number (the site does not load it).

## Sample output

```
questions-*.json  essay 715+2 · gs1 x5 6888+17 · gs2 x2 2705+4 · gs3 x2 2323+3 · gs4 x4 3735+635 · optional x3 5403+4 · other 1921+4   (lead + deep)
ix/          1477 files · 23252 tokens · 24359 questions · build 86350a8a
copies.json  10392 copies · 1926 toppers · 1611 KB raw
interview-list.json  3863 interviews · 22 boards
topper/      1926 pages written
question/    18287 pages written · 9502 indexable, 8785 noindex (single answer)
dataset/     10392 copies, 95208 questions, 1926 toppers
```

## Determinism and stability (why diffs stay small)

- Sort orders are fixed so slugs and ids don't churn.
- Shard parts contain no build date (INV-16) and are keyed by content hash, so unchanged parts keep their cache entry.
- Search-index files carry a build stamp `b` because question numbers shift on every build; a stale refs/bucket mismatch
  makes the app re-fetch the head once (DECISION-33).

## Extending the build

- Adding a source file: wire it into `loadSources()`, document its shape in `CLAUDE.md` *and* [Data model](Data-Model.md), add
  it to `deploy.yml`'s exclude list if it isn't meant to ship (INV-11), and add a check if it carries an invariant.
- Adding a generated path: add it to `.gitignore` and to `GENERATED` in `tools/check.mjs` (INV-10).
- Changing public wording that `build.js` writes (FAQ text, `llms.txt`, JSON-LD): grep every place the claim appears
  (INV-21 reads `index.html`, `README.md` and `build.js`).
