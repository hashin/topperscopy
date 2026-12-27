# Topper's Copy by Hashin — project map

Free static site: a searchable directory of UPSC Mains topper answer copies. Live at
**https://topperscopy.hashin.me** (GitHub Pages; `.github/workflows/deploy.yml` runs `node build.js` on
every push to `main` and deploys the result — nothing generated is committed). No backend. Everything free.

Origin: a re-skin + extension of **upsckata.com "Topper Copies"** (credited in `README.md` (INV-5) and
`dataset/README.md` — deliberately not on the live site since 2026-09-17, DECISION-20). Its `questions.csv` is the GS/Essay searchable core. We add optional
subjects, per-topper AIR/marks, link-only copies from other coaching sites, a submission workflow, dark
mode, and a dataset backup.

## Start here — the session protocol

The repo carries its own memory (`docs/`), because chat context does not survive a session.
Before writing code: read `docs/MEMORY.md`, `docs/INTENT.md`, `docs/DECISIONS.md` (DECISION-17 is the
current architecture; earlier ones it supersedes are kept as history), the last 2–3 entries of
`docs/SESSIONS.md`, then run `node build.js && npm run check`. If something is red before you touch
anything, say so. Before finishing: append to `docs/SESSIONS.md`, add any new want to `docs/INTENT.md`,
an ADR to `docs/DECISIONS.md` for any non-obvious choice, and `npm run check` must pass.
**Never silently reverse a `DECISION-n`** — supersede it properly or leave it alone.

| Command | Does |
|---|---|
| `node build.js` | Regenerates everything below (~65 s, zero deps). Precondition for the check. |
| `npm run check` | `tools/check.mjs` — every invariant + gzip budget, ~2 s, no browser. |

## Do not open these with a file reader — large, generated, gitignored

`data/copies.json`, `data/questions-*.json`, `data/topics.json`, `data/ix-head.json`, `data/ix/`, `data/cu/`, `data/interview-list.json`, `data/interview-rows.json`, `data/iv/`,
`toppers*.html`, `topper/`, `question/`, `paper/`, `optional/`, `sitemap*.xml`, `llms.txt`, `robots.txt`,
`data/pyq/`, `pyq/`, `dataset/` (all written by `build.js`), and the big source files `data/questions.csv` (9 MB), `data/pyq.json` (8.8 MB),
`data/link-copies.json` (2.4 MB), `data/optionals.json`, `data/interviews.json` (11.5 MB). Inspect them
with `node -e` / `head` / `wc`. This file is the source of truth for their shape.

## Source-of-truth files (the only things you edit for data)

| File | What | Shape |
|---|---|---|
| `data/questions.csv` | mirror of upsckata.com — append-mostly; sanctioned hand-edits are correcting a wrong `subject`, and disambiguating a `topper` name that collides two different real people (see DECISION-22) — never reflow rows, keep CRLF | `topper,coaching,subject,page_number,question,metadata,url` (subject = GS1..GS4/Essay) |
| `data/submissions.csv` | accepted GS/Essay copies **with** extracted question text | same 7 cols |
| `data/ocr-questions.csv` | questions read off scanned copies by `ocr-pipeline.mjs` (Gemini) | same 7 cols |
| `data/link-copies.json` | GS/Essay copies that are **only a link**; `folder` = the Drive folder a PDF was split out of by `tools/drive-folders.mjs --file data/link-copies.json` (DECISION-44) | `{entries:[{topper,paper,url,air?,year?,source?,note?,verified,folder?}]}` |
| `data/optionals.json` | optional-subject copies, some with OCR'd `questions[]`; `folder` = the Drive folder a PDF was split out of by `tools/drive-folders.mjs` (DECISION-43) | `{entries:[{topper,subject,url,air?,year?,marks?,source?,note?,verified,folder?,questions?:[{page,question,marks,words,manual?}]}]}` — `manual: true` = typed in by a person from the PDF (handwritten questions the OCR ignores); `emit` keeps those (DECISION-59); `paper: true` = read whole from a typed question paper in the text layer, which no other read may add to or take from (DECISION-62) |
| `data/toppers.overrides.json` | maintainer AIR/year/marks corrections | `{"<name>":{air,year,verified,marks:{},sources:[]}}` — `_`-keys ignored |
| `data/telegram.json` | topper Telegram channels, matched by name tokens | `{entries:{"<informal name>": url}}` |
| `data/visionias-urls.json` | old `cdn.visionias.in` booklet URL → VisionIAS's new `visionias.in/_public/assets/<sha256>.pdf`; written by `node tools/visionias-urls.mjs --exact <file>` from exact file-name pairs (DECISION-38; `tools/visionias-exact.js` saves them in a logged-in browser), applied by `build.js` at load (DECISION-31); sources keep the old URL | `{"<old>": "<new>"}`, `_note` ignored |
| `data/blank-pages.json` | answer pages with nothing written under the question, so Practice does not count them; written by `node tools/blank-pages.mjs` / `blank-pages.yml` (DECISION-69), read by `build.js`; not deployed | `{"<copy url>":{seen:"3,5-9", blank?:[page], err?, on?}}`, `_note` ignored |
| `data/page-fixes.json` | questions the OCR stored before the page that prints them; written by `node tools/page-check.mjs` / `page-check.yml` (DECISION-73), applied by `build.js` (the source files keep the old page); not deployed | `{"<source url>":{check:"16,22", seen?, moves?:[[stored page, printing page, qKey]], err?, on?}}`, `_note` ignored |
| `data/old-question-urls.json` | question URLs an earlier build had; `build.js` redirects each to the question now holding those answers; add with `node tools/old-urls.mjs <commit>...` after a change that re-files or rewords questions (DECISION-79); not deployed | `{"<old slug>": ["<copyId>:<page>"]}` |
| `data/pdf-mirror.json` | record of every copy URL and its R2 mirror (status, key, sha256, bytes, `was` = old VisionIAS URL); written by `tools/mirror-pdfs.mjs` / `mirror-pdfs.yml`; per mirrored file `origin` up/down — the site serves R2 **only where `origin` is `down`** (DECISION-32 amendment); `status:archived` = released from R2 because the Internet Archive holds the identical bytes (`wb` = capture time; served via web.archive.org while `origin` is `down`, DECISION-37) | `{_meta:{base}, files:{"<origin url>":{status,key?,sha256?,bytes?,origin?,miss?,checked?,topper,paper,source,was?}}}` |
| `data/syllabus.json` | hand-authored UPSC syllabus, GS1–4 + Essay, 2 levels; `nodes[].kw` = lowercase phrases scored against each question | `{version, papers:{GS1:{name, nodes:[{id,t,kw:[]}]}, …}}` |
| `data/syllabus-optionals.json` | hand-authored syllabus per optional subject (key = subject as `optionals.json` spells it), Paper I/II groups `g`; scored with `min` 3 and word-start keyword matching; IFS reuses GS via `same`; not deployed (DECISION-40) | `{version, min, papers:{Sociology:{name, nodes:[{id,g,t,kw:[]}]}, "Forest Service (IFS)":{same:[…]}}}` |
| `data/syllabus-overrides.json` | pin a question to node(s); key = `qKey()` of the text | `{"<qKey>": ["gs2.federalism"]}` |
| `data/syllabus-gemini.json` | the topic Gemini named for each OCR-read question (written by `emit`, DECISION-71, and by `ocr-pipeline.mjs syltext` from `data/syllabus-untagged.json` via the manual `syllabus-text.yml`, DECISION-72; `[]` = no topic fits); `build.js` uses it only where keyword scoring finds none; not deployed | `{"<qKey>": ["gs2.federalism"]}`, `_note` ignored |
| `data/question-papers.json` | the GS paper of a question whose copy does not settle it; written by `ocr-pipeline.mjs qpaper` (`syllabus-text.yml`), read by `movePapers()` in `build.js` (DECISION-76); a value may be corrected by hand; not deployed | `{"<qKey>": "GS2"}`, `_note` ignored |
| `data/questions.exclude.json` | denylist for junk rows in the mirror, by URL (incl. `#page=N`) or `qKey()`; `urls` also drops an optional copy's OCR'd question at `<pdf url>#page=N` (`build.js` and `emit` both read it, so the nightly OCR cannot bring it back) | `{urls:[…], keys:[…]}` — `_`-prefixed ignored |
| `data/pyq.json` | every UPSC Mains question 2016–2026 (CSE GS1–4, Essay, 26 optionals; IFoS 14 optionals), typed from UPSC's papers by upsckata.com; `tools/pyq-fetch.mjs` re-downloads it whole; DECISION-46 | `{fetched, source, subjects:[{key,exam,name,papers:[{y,n,url,pages}],stems:{<id>:text},questions:[{id,y,n,q,p?,s?,t,m?,w?,pg?,tp?,sy?,st?}]}]}` — `y`=year, `n`=paper no., `q`/`p`=question no./sub-part, `s`=section, `t`=text (LaTeX for maths), `tp`/`sy`=syllabus section/topic, `st`=stem id |
| `data/interviews.json` | mirror of upsckata's Personality Test interview transcripts — re-fetch by re-downloading `upsckata.com/data/interviews.json` whole; not credited to upsckata (Hashin, 2026-09-15 — see DECISION-19) | `{meta, docs:[{i,c,u,b,d,y,s,o,st,k,h,e,n,mk,pt,q,w,v,t}]}` — `i`=id, `b`=board, `d`=date, `y`=year, `s`=slot, `o`=optionals, `st`=states, `k`=DAF topics, `h`=hobbies, `e`=education, `n`=candidate name, `mk`=mocks attended, `pt`=personality-test marks/275, `q`/`w`=question/word count, `v`=Telegram views, `t`=full transcript text |

**A PDF URL (without `#page`) is a copy's identity, everywhere.** One copy per URL; the same topper may
appear from several sources. **Topper names** are canonicalised before anything else (`nameKey()` collapses
case + punctuation; the best-cased, then most common spelling wins), so `ADITYA SRIVASTAVA` and
`Aditya_Srivastava` are one person. A booklet that both upsckata and our OCR have read keeps one wording of each question: the typed one, unless the OCR has much more text (DECISION-78). **Answer fragments** upsckata scraped as questions ("Why still
untapped?…") are dropped by `isAnswerFragment()`; anything it misses goes in `questions.exclude.json`.

## build.js — reads top to bottom in the order it runs

1. **Parse** the CSVs + JSONs above (exclude list applied). 2. **Canonicalise names.** 3. **Copies + toppers
table** — every copy `{t,c,p,u,y,r,q,prov,link,optional,note}`; optional-subject copies have the subject as
`p`; AIR/year resolve once per topper (first copy in source order that carries one; for a blank, a unanimous `rank_N` file-name hint, old VisionIAS names included, then the AIR a searchable copy's link entry states — DECISION-34/45; then overrides).
4. **Dedupe questions** per paper — containment merge: bucket by the first 60 normalised chars, longest text
first, a text that is a substring of a kept text merges into it (refs move over) unless the kept text
continues with another numbered question. Then `mergeNearDuplicates()` (DECISION-28) merges OCR spellings of one
question (word-set overlap ≥ 60 % counting typos, ≤ 1 word of its own, ≥ 5 words, never two from one copy, numbers
never typos); the merged wordings stay on the kept question as `aka` (syllabus overrides, redirect pages under
`question/`). Rows that are not standalone questions (GS4 "(a)/(b)" sub-parts, orphan sub-parts, stray
fragments) are deduped separately as `fragments` (containment only). **A question has its own paper** (`movePapers()`, DECISION-76): it can leave its copy's GS paper for another, so
a copy can appear in several GS shards; the copy's own label never changes. 5. **Syllabus mapping.** 6. **Write**:

- `data/boot.json` — `copies.json` with each copy row's URL replaced by its cid and a dead-host flag (`[paper, source, cid, n, linkOnly, note, dead]`) + `urlsV`: **the only file the app boots from** (DECISION-65). `data/urls.json` = `{cid: url}`, fetched `?v=<urlsV>` when a link has no URL yet. `copies.json` below stays whole for the tools and the public data link.
- `data/copies.json` — `{generated, attribution, stats, toppers:{"<name>":{air?,year?,verified?,marks?,telegram?,sources?,
  copies:[[paper, source, url, nQuestions, linkOnly, note?], …]}}}`. Every copy, with URLs.
- `data/questions-<gs1|gs2|gs3|gs4|essay|other|optional>[-N].json` — `{paper, ids:[…], questions:[[text,
  [[idIndex,page] (a third element 1 = not an answer: the page is the copy's question paper, DECISION-68, or is blank, DECISION-69),…], [syllabusNodeIds], marks, words, key?], …], fragments:[same]}`. A question over 500 chars keeps
  only its first ~250 and `key` = `fnv(paper|full text)` base36 (its practice id); the rest is in
  `…[-N]-deep.json` = `{paper, tails:[[key, rest],…]}`, fetched only on search / card / Practice (DECISION-28, INV-17). Refs index the shard's own
  `ids` table of `copyId(url)` values (48-bit hash of the PDF URL, base36; `cid()` in app.js is the same
  function, INV-14 proves they agree); a GS copy appears in every shard that holds one of its questions (DECISION-76). `optional` holds every optional subject.
  A paper is split into N parts by `partOf(anchor(question))` — a hash of the question's smallest copy URL — never by
  position, and a part carries no date, so one changed question changes one part (DECISION-27). `copies.json` carries
  `shardParts` (N per paper), `shardV` (a content hash per part), `shardDV` (per part, the `-deep` file's hash or
  `''`) and `sylN` (questions per syllabus node, for the filter's counts): the app requests `…-N.json?v=<hash>` and the service worker serves that URL cache-first for good. `node tools/perf/sizes.mjs` prints the payload by stage.
- `data/cu/<copyId>.json` — `[url, [[text, page, marks, words, paper?], …]]` (`paper` only where the question's is not the copy's; every copy has one; link-only: `[url, []]`), full text; what a card reads (DECISION-55, INV-28). `copies.json.copyV` stamps the
  whole set (`?v=`, cache-first in the service worker).
- `data/ix-head.json` — `{b, n, parts:[[paper, part, first number]], keys:[bucket]}`; question numbers run part by part in each part's file order
  (questions, then fragments). `data/ix/rows_<paper>.json` — `{b, first, ids:[copyId], rows:[[index into ids, once per answer]]}`, row `i` = question
  `first + i`; a search fetches the papers it matches in (DECISION-57). `data/ix/<key>.json` — `{b, t:{token:[gaps between question numbers]}}`,
  key = the token's first two letters (non `a-z0-9` as `_hex`); a bucket over 30 KB gzip is cut by three letters (`ix-head.json` `split:{co:[con,…]}`; tokens under 3 letters stay; DECISION-67). `b` stamps a build: numbers only mean something between files with one stamp (DECISION-33, INV-24).
- `data/practice-<paper>.json` — `{ids:[copyId], q:[[practice id, refs, syllabus ids, marks, words, row]]}` (refs = only copies that answer it; a question with none is left out, DECISION-68/69), no text: what Practice picks from (`boot.json.practiceV`); the picked question's text is `data/cu/<cid>.json` row `row` (DECISION-66, INV-31).
- `data/topics.json` — `{version, papers:{<paper or optional subject>:{name, nodes:[{id,t,g?}]} | {name, same:[…]}}}`: the syllabus without keywords,
  the only syllabus file the app reads (pickers, tags). Mathematics/Statistics question text is LaTeX in the source and `mathText()`'d at load (DECISION-40).
- `stats` = GS/Essay searchable index (JSON-LD, llms.txt, noscript); `stats.all` = the homepage headline.

7c. **UPSC PYQs** (DECISION-46) — `loadPyq()` reads `data/pyq.json`; `matchPyq()` finds the topper-copy questions that answer each PYQ (strict: `pyqSame()` + token overlap, 330 of 24,607 today);
`pyqTopics()` takes upsckata's section/topic; `writePyqData()` writes `data/pyq/<subject>.json` (+ `index.json` with each file's `?v=` hash); `writePyqPages()` writes `/pyq/`, `/pyq/<subject>/`, `/pyq/<subject>/<year>/`.
The topper-copy shards, `ix/`, `copies.json` and `topics.json` do not read any of it. Row shape: see the comment above `writePyqData()`.

7b. **Interviews** — `writeInterviews()` maps `data/interviews.json` straight through (facet counts for
board/year/optional/state recomputed from the docs, not trusted from the source file's own `meta`) into:

- `data/interview-list.json` — `{generated, total, boards, years, optionals, states, interviews:[{i,b,n,d,y,
  s,o,st,k,h,e,mk,marks,q,w,u?}]}` (`u` only when it is not `https://t.me/<channel>/<n>` for id `<channel>-<n>`; `v` dropped, PERF-PLAN R11), no transcript text — the public data link.
- `data/interview-rows.json` — the same with `interviews` packed as `cols:[…]` + `rows:[[…]]` (trailing nulls dropped; INV-13 proves they agree): the Interviews tab's one boot file.
- `data/iv/<id>.json` — one file per interview: the transcript as a bare JSON string (~1.3 KB gzip), fetched
  only when that interview card is opened. (Was one shard per year, ~640 KB gzip to read one transcript.)

7. **Static pages** — `topper/<slug>/` (one per person; `dedupeSlug()` handles same-name collisions and the
returned name→slug map is used by every other writer), `question/<slug>/` (one per deduped GS/Essay question,
answers rank-sorted; a single-answer page is `noindex,follow` and left out of the sitemap — the real SEO
surface), `source/<publisher>/` (toppers whose copies one institute published, 20+ copies, DECISION-80), `paper/<gs1…>/` (250 questions per page, `page-N/`, every indexable question linked — INV-27) and `optional/<subject>/` hubs, `toppers.html` + `toppers-N.html` (JS-free index,
200 per page), and the `<!-- STATIC -->` / `<!-- LD -->` / `<!-- META -->` marker blocks in the tracked
`index.html`. 8. **Sitemaps, robots.txt, llms.txt.** 9. **`dataset/`** — CC-BY backup (`questions.csv`,
`copies.csv`, `toppers.csv`, `dataset.json`, `manifest.json`, `README.md`); `copy_id` there is a row number.
`manifest.json`/`dataset.json` `counts.byProvenance` (schema 3) splits copies by `upsckata`/`ocr`/`submission`/`link`/`mixed`;
`submission` today means optional-subject copies (`submissions.csv` holds only four essay topics typed in by hand, DECISION-78). Interviews are not part of `dataset/`. They *are* in the SEO static pages since 2026-12-12 (DECISION-53): `interview/<id>/`, `interviews/`, `interviews/<year>/`, `interviews/board/<board>/`, `sitemap-interviews.xml`.
Optional-subject topics have `optional/<subject>/<topic>/` pages (topics with ≥ 3 questions).

## The app — `index.html` + `assets/app.js` + `assets/style.css` + `sw.js`, vanilla, no build step

- **Boot:** `load('data/boot.json')` → `COPIES` (flat, each with its topper `T` attached), `COPYBYURL`, facets,
  first 25 cards. Question text is not prefetched (only `topics.json` on idle): browsing costs no text. Parts join their paper's shard one by one. Every download goes
  through one queue (`need()` = whole papers, smallest first; `needParts()` = the parts on screen, ahead of everything), 4 at a time, `-deep` files after parts. A card reads its copy's own
  `data/cu/` file unless its whole paper is already loaded (DECISION-55); nothing trickles in after a search.
  Shard arrivals within 150 ms share one re-render, and a plain browse list is not re-rendered at all. Shard requests wait for `copies.json` (it names the parts); a stale or
  404 shard heals the page once or says "Search is unavailable" (DECISION-26). `load(url)` memoises one fetch per URL.
- **Search (DECISION-33):** `terms()` = lowercase words, punctuation dropped; the same tokens the index was built from. A topper-name hit comes from `COPIES` (always ready). A
  text hit: `textHits()` fetches `ix-head.json`, one bucket per term and the matched papers' tables, intersects per question, and maps to copies, with no question text. A term matches at the start of a word
  (`wordAt()`); a lone letter or digit is a whole word. "Exact phrase" also reads the text of its candidates. If a needed file is still loading, `#resultmeta` says "Searching inside N
  copies…" and never prints a zero. "Best match" = name hit ≫ number of matched questions. Paper chips: GS1–4, Essay, Other, **Optionals** (every optional subject).
- **Cards:** one `copyCard()` for every kind of copy; with a text match it lists only the matched questions (`matchedRows()`: reads the copy's rows, then re-checks with `matches()`),
  otherwise every question of the copy (`copyRows()`). Every change rebuilds the first
  `state.shown` cards and re-opens the ones that were open; "Show more" appends before its own button.
- **Questions view** (`#qview`) and the **syllabus filter** (`#syl`, from `data/topics.json`, GS papers then every optional subject) read whole papers via `need()`. **Practice**
  `<dialog>` (random question, prefers ≥3 answers; "Any" = a paper already here, else one at random; Optional → Subject → Topic; `localStorage tc-practice` = `{seen:{<paper> | opt:<subject>[:<topic>]:[fnv(text)]},
  s:{d,n,t}}`), **Optionals tab** (subject grid over the same `COPIES`; a subject's "Show" picker = Copies / Every question / one topic — a topic lists its
  questions, each opening to the toppers who answered it; its search box also matches question text once the `optional` shard is in), **Submit tab** (lazy `assets/extract.js` + `assets/analyse.js`; pdf.js /
  Tesseract from CDN only on click), URL sync (`?q=` `?paper=` `?syl=`; one `pushState` on empty→non-empty),
  theme toggle (`localStorage tc-theme`), GA4 `G-VTL4V9JQBH` events.
- **`sw.js`:** stale-while-revalidate for every same-origin GET, except fonts and icons (cache-first by name — rename on change, PERF-AUDIT-2026-12-14 R2) and `data/questions-*.json?v=<hash>` and `data/ix/*.json?v=<build>`, which are
  cache-first and pruned when the hash changes (DECISION-27; `-deep` files too), and a `cache:'reload'` of `ix-head.json`, which goes to the network (DECISION-33, 57); shell + `copies.json` precached with
  `cache:'no-cache'` — revalidated, so a first visit gets 304s instead of downloading them twice (DECISION-28). On
  `controllerchange` app.js re-requests its loaded `?v=` files through the worker so it keeps the ones fetched before it took
  control — served from the HTTP cache, no bytes (DECISION-29).
  Bump `VERSION` on shell changes (it wipes every cache, shard parts included — skip it when the old shell reads the new
  data fine). The one-time `fromV27` tab migration (DECISION-26) was removed 2026-10-04.
- **PYQs tab / Practice "UPSC papers"** (DECISION-46): `assets/pyq.js`, injected by `withPyq()` in app.js on first use (not boot, not precached; its CSS is inside it). `data/pyq/index.json` → one `data/pyq/<subject>.json?v=<hash>` at a time
  (cache-first in `sw.js`). Practice has a source toggle (`tc-practice.src`); the tab has subject/year/topic/"with topper answers"/text filters. `?pyq=<subject>#pyq` deep-links (from the `/pyq/` pages).
- **Interviews tab:** a wholly separate corpus (`data/interview-rows.json`), loaded only when that tab
  opens — never prefetched on idle the way copy shards are (DECISION-19). Filters: board, year, optional
  subject, state. Free-text search matches candidate name, board, DAF topics, hobbies and education —
  **not** the transcript text, which is never loaded until a specific card is opened
  (`data/iv/<id>.json`, one small file per interview). Not linked to `TOPPERS`/`COPIES` — a candidate's
  name here is never matched to a topper profile (see DECISION-19's "Rejected").

## Workflow for any data change

1. Edit a source file (table above). 2. `node build.js && npm run check`. 3. Commit only the source file(s) —
generated files are gitignored. 4. Push; `deploy.yml` rebuilds and redeploys in ~1–2 min.

**Deploy:** `.github/workflows/deploy.yml` — a `gate` job stops the run when nothing the site is built from changed (`tools/deploy-inputs.mjs`, DECISION-63); `-f force=true` overrides. `tools/minify-site.sh` minifies `app.js`/`pyq.js`/`style.css` in `_site/` only (DECISION-64; falls back to the readable file). Then checkout → `node build.js` → rsync the servable subset into
`_site/` (excludes `.git`, `.github`, `tools/`, docs, the maintainer scripts and the big source files) →
GitHub Pages (`build_type: workflow`). **Moderation:** `moderate.yml` — a collaborator adds `approved` to a
submission issue → `.github/scripts/apply-submission.mjs` writes to the source files → `node build.js`
validates → commits only the source diff. `ocr.yml` / `ocr-gemini.yml` do the same for OCR output.
**OCR gaps:** `ocr-gemini.yml` also commits `ocr-gaps.json` (`node ocr-pipeline.mjs gaps`): every copy whose OCR read is incomplete, with a
reason code and the pages involved (question-paper layout, batches marked read with no answer, …). Read `docs/OCR-GAPS.md` before changing the OCR
(DECISION-48); `redo --gaps <reason>` queues a class. A typed question paper in the text layer (`Q.1) … a. … b. …`, ForumIAS) is read whole by the free pass (`paperQuestions()`, DECISION-60; `ocr-pipeline.mjs textpaper <pdf>` shows it); `docs/OCR-GAPS.md` lists the 33 low-yield optional booklets by cause. A booklet whose questions are *handwritten* at the head of each answer is queued with `redo --handwritten` (workflow input `redo_handwritten`, `HEAD_PROMPT`, DECISION-61; untested on the real API) or typed in (`manual`). Since DECISION-49 `gemini` repairs finished reads by itself (failed requests
re-read once, question-paper/cut pages read whole) and never marks an unanswered page read.
**Blank answer pages:** `blank-pages.yml` (nightly 09:00 UTC, off until variable `BLANK_PAGES_ENABLED=true`; a manual run works without it) runs
`tools/blank-pages.mjs`: each question page is rendered at 50 dpi and the ink below the printed question is measured; a page is blank only if the next one has no writing either (stored pages can be one early). No API. Essay copies are not looked at (DECISION-69).
**Early page numbers:** `page-check.yml` (manual only) runs `tools/page-check.mjs`: Tesseract reads the top of each page listed in `data/page-fixes.json`; a question
found on one of the next three pages instead is moved there by `build.js`. No API. When hand-checking a page number, remember the source file still holds the old one (DECISION-73).
New reads are checked the same way inside `ocr-pipeline.mjs gemini` before a booklet is marked done (`checkPages()`, needs Tesseract).
**White pages:** some VisionIAS files on the new host hold a split number that makes poppler draw white pages (the OCR then reads NONE). `fixNumbers()` in `tools/fix-pdf.mjs` repairs a
PDF after download; any new tool that renders PDFs must call it (INV-35). `scan-pdfs.yml` (manual, read-only) lists the faulty files (DECISION-77).
A page that still renders white is never sent to Gemini (`isWhite()`): it invents a question for one.
**IndexNow:** after each deploy the `indexnow` job sends the URLs that build added or removed (`tools/indexnow.mjs`; the public key is the
`<32 hex>.txt` file at the root; `-f indexnow_all=true` on the workflow sends everything; DECISION-54).
**Hero image:** `update-hero.yml` — on the 1st/11th/21st (and `workflow_dispatch`) runs `node build.js` → `update-hero.mjs` →
`npm run check` (DECISION-24 + amendment) to patch the numbers baked into `assets/og.jpg` and quoted in `README.md`/`index.html`'s
`og:image:alt`, in place, without touching the hand-designed artwork. It re-encodes the image only when the numbers changed
(`--force` overrides). Run locally: `npm install`, `node build.js`, `git checkout index.html`, `node update-hero.mjs`.
**Perf tools:** `tools/perf/README.md` — byte sizes, throttled-Chrome timings, a link-shaping server, and service-worker tests,
plus the measurement traps that produced wrong numbers before.
**Maintainer CLI:** `npm install` once (pdfjs-dist, not used by CI), then
`node extract.js <url|file.pdf> --topper "Name" --paper GS1 [--append|--json]`.

## Data sources ingested so far

upsckata.com (GS/Essay searchable core — 1,063 copies / 16,947 questions), Level Up IAS
(Anthropology/Sociology/PSIR/History optionals), Vishnu IAS (Nidhi Pai), UnlockIAS (GS/Essay + a few
optionals, ~69 featured toppers), Sleepy Classes (GS/Essay + Sociology/PSIR), Vajiram & Ravi (181
GS/Essay + IFS), LotusArise (Geography), De Facto Law (Law), IMS4Maths + SuccessClap (Mathematics),
VisionIAS (all 305 optionals incl. Philosophy/Psychology/Pub-Ad + all 3,720 GS/Essay 2013–25; direct
`cdn.visionias.in` PDFs — re-fetchable via `POST /student/module/ajax/resources.php?f=resources_data`
body `type=toppers_answers` while logged in, `d.result` = 4k rows). **Since 2026-11 VisionIAS serves files only at `visionias.in/_public/assets/<sha256>.pdf`; the public listing `visionias.in/_public/resources/tac.json` (no login) names them, and `tools/visionias-urls.mjs` pairs them to our old links by exact file name — see DECISION-31/38; only 1,523 distinct files exist for its 4,027 rows, and all 1,523 are already ours (checked 2026-11-30)**),
NextIAS (`nextias.com/toppers-answers-ias`, 2,020 GS/Essay + 138 optionals incl. new **Economics** bucket,
255 toppers 2023–25; public S3/CDN PDFs, `<article>` per topper, year `<select id=yearSelect>`=all/2025/24/23;
299 unlabelled "Analytics/AIM" booklets stored as paper `Other`), Shankar IAS Parliament
(`shankariasparliament.com/upsc-toppers-list`, Sociology optional only so far — 11 toppers/2025, 35 PDFs;
SPA route, actual file server-redirects via an HTTP `Refresh` header off `/download-file/<id>`, resolved
with `fetch(url,{redirect:'manual'})` reading that header — **never navigate the tab straight to a
`download-file/<id>` or `uploads/downloads/*.pdf` URL, it triggers a real browser save-file prompt**).
**2026-12-01 re-sweep (DECISION-39):** +1,280 copies — ForumIAS per-topper blog posts 2015–2025 (WordPress REST, category 1231 "Testimonials" + 28), Shankar IAS
`upsc-toppers-list/{2020,2021,2023,2024,SC2023,SC2024}` (SC = Sociology), Shubhra Ranjan PSIR 2020–24 (page rendered in a browser), Lukmaan IAS Drive folders
CSE-2023/24/25 (linked from `blog.lukmaanias.com/toppers-best-copy/`), Sleepy Classes Sociology (`/toppers-upsc-statepcs/`), Vishnu IAS 2025 Anthropology (WP media
library), Level Up (2). Checked and nothing new: VisionIAS, NextIAS, Vajiram (its bucket was renamed `vajiramandravi.sgp1…`; our `vajiramias.sgp1…` links still work),
LotusArise, SuccessClap, DIAS, IAS Delhi, IMS4Maths, Insights. De Facto Law's Wix page renders no links even in a browser.
**2026-12-07 re-sweep:** +117 — UnlockIAS's 2017–25 year folders and per-year pages (most of its files are re-uploads of other publishers' copies, see the DECISION-39
amendment), ForumIAS posts since 2025-04, SPM IAS Academy (`spmiasacademy.com/upsc-topper-answer-copies/`, new), Vajiram (1). Dead now: APTI PLUS / IAS Gyan, Edukemy, PW OnlyIAS,
and the IAS Exam Portal S3 bucket (403 for all, our 24 links included).
All non-upsckata copies start **link-only**; the nightly Gemini OCR (`ocr-gemini.yml`) then reads them. Every copy is its own OCR unit (DECISION-50; copies of one test are grouped only for `validate`; page anchors are per copy), Mathematics/Statistics are kept (`cleanNotationQuestion()`), and an optional booklet that read NONE
on every top strip is re-read once as whole pages (DECISION-40). Still unreadable: dead VisionIAS links (all of Psychology).
Lukmaan's Drive *folders* (64 optional + 246 GS/Essay copies) were split into one copy per PDF on 2026-12-01 (DECISION-43/44), so the OCR reads each file.

ForumIAS's optional-test-series page (`academy.forumias.com/optional-test-series/ToppersCopy.html`)
added 8 PSIR toppers (2026-09-15) — 9 of its 12 listed toppers had real, publicly-fetchable PDFs
(same-origin `.pdf` links, no login); 3 pointed at a YouTube channel instead of a copy and were
skipped. One (Preeti Kumari, AIR 130, "UPSC 2022" on that page) was skipped deliberately — the
dataset already has a different Preeti Kumari at AIR 301/2024, and this project's name
canonicalisation (`nameKey()`) is spelling-only, so adding it would have silently merged two
different people. Needs a human to confirm identity before it's added — see `docs/SESSIONS.md`
2026-09-15.

**piyushchaubey.com** (`/downloads`, a PSIR coaching site) is **login-gated** — the listing page shows
topper names/ranks but every "download" link goes to `/login?redirect=downloads` with no PDF URL
recoverable without an account. Same bucket as GS SCORE/theIAShub — skip, don't re-host.

**Drive folders are split, one copy per PDF** (DECISION-43 optionals, DECISION-44 GS/Essay): `node tools/drive-folders.mjs [--file data/link-copies.json] [--hash --cache <f>] [--write]`
lists a public folder without login; dry by default; a re-run adds only PDFs Lukmaan uploaded since. No folder link is left in any source file (2026-12-01).
DECISION-41's joined-folder OCR in `ocr-pipeline.mjs` stays for any folder added by hand later.

**Interviews** (2026-09-15): `data/interviews.json` is a separate, whole-file mirror of
`upsckata.com/data/interviews.json` — 3,863 UPSC Personality Test transcripts, unrelated to the GS/Essay
`questions.csv` core above. Per Hashin's instruction this source is **not credited** (unlike the
GS/Essay core, which upsckata must be credited for everywhere). Re-fetch by re-downloading the file
whole; there is no per-transcript scraping in this repo. See DECISION-19.

## R2 mirror, VisionIAS move, and how to work here (2026-11) — read `docs/MIRROR.md`

- **Workflows:** `mirror-pdfs.yml` (nightly 02:30 UTC: plan → check originals → verify/repair → mirror, VisionIAS first → open/close `link-down` issues for unavailable VisionIAS links (DECISION-35) → commit manifest → deploy) `wayback.yml` (04:15 and 16:15 UTC, R2-held files first, DECISION-47: `tools/wayback-save.mjs` asks the Internet Archive to snapshot every copy, and again for a file release marked `nomatch` (DECISION-75); ledger `data/wayback.json`, not deployed; secrets `IA_ACCESS`/`IA_SECRET`, variable `WAYBACK_ENABLED`; DECISION-36) and `release-r2.yml` (07:30 UTC; keeps only VisionIAS in R2 and deletes the rest once the Internet Archive provably holds the identical file; dry unless variable `RELEASE_ENABLED=true`; DECISION-37) and `mirror-usage.yml`
  (monthly, read-only, fails over the 100 GB cap or on a lost file). Secrets `R2_*`, variable `MIRROR_ENABLED`. Commands: `node tools/mirror-pdfs.mjs status|plan|run|check|verify|usage|selftest`.
- **VisionIAS** re-hosted its files in 2026-11 at `visionias.in/_public/assets/<sha256>.pdf`; `data/visionias-urls.json` maps our old links (DECISION-31). Only ~1,525 of
  4,027 listed copies have a file; 2,537 of ours stay on the dead host with a notice.
- **Working agreements with Hashin:** branch first (never commit on `main`; every push to `main` deploys); commit / push / merge only when he says so, in that turn; never
  request, accept or type credentials (he runs `gh secret set NAME`; rotate anything pasted in chat); say what you verified and show numbers; test on a mock or a small real
  sample before production; update public wording everywhere a claim appears (INV-21); write long scripts to a scratchpad file, not inline heredocs; a blocked command is
  not to be re-worded around the block.
- **Before debugging a failing Actions run with no jobs:** `curl -s https://www.githubstatus.com/api/v2/summary.json` — it may be a GitHub outage.

## Open items

- **Blank-page backfill (2026-12-14, DECISION-69):** only the 21 sample booklets and a 25-copy trial are in `data/blank-pages.json` (the trial cut the limit to 0.1 %, DECISION-69). The rest (~8,200 copies, ~128,000 question pages)
  waits for `blank-pages.yml`; try another limited manual run and open some flagged pages by eye first. Essay copies need the answer's start page found first.

- **Early-page backfill (2026-12-14, DECISION-73):** every suspect copy has been looked at except ~190 unreadable ones (mostly dead VisionIAS links). The
  OCR can still produce new cases: checking each reply against Tesseract before saving it is not built.
- **Performance (2026-12-14):** audit in `docs/PERF-AUDIT-2026-12-14.md`, work plan in `docs/PERF-PLAN-2026-12.md`. R0–R4 are specified to the line,
  with tests; R5–R11 are briefs to spec before coding. Read the plan's §0 before any browser run against the live site: GA4 counts it unless blocked.
- **Performance (2026-11-05):** the search index is in (DECISION-33, with the measured before/after). A cold search for a very common word (`india`: 25 open cards span 14 parts) gained little.
  Older, still true: ~1,180 near-duplicate merges were sampled, not all read — a "Report a
  problem" about two different questions shown as one means `nearSame()` in `build.js` needs tightening; `app.js` is ~28.2 / 29 KB.

- **Preeti Kumari name collision** (2026-09-15) — ForumIAS's PSIR toppers page lists a "Preeti Kumari,
  AIR 130, UPSC 2022"; the dataset already has a different Preeti Kumari at AIR 301/2024 (Anthropology
  optional). Not added — needs Hashin to confirm whether these are the same person (re-attempted with
  a different optional) or two different people, then either merge deliberately (with a name variant if
  they're different) or add the AIR 130/2022 PSIR copy as-is if they're the same.
- **Name collisions held out of the 2026-12-01 sweep** (DECISION-39) — need Hashin to say same person or not: ForumIAS: Rohit Kumar 406/2023, Siddharth Singh
  650/2022, Sanket Kumar 128/2022, Mohit Gupta 195/2022, Shivam Kumar 216/2022, Sanchit Sharma 92/2022, Preeti Kumari 130/2022; Shankar IAS: Preeti Kumari
  242/2021, Prateek Jain 290/2021, Utkarsh Kumar 55/2020, Manoj Kumar 120/2023; Lukmaan: Vishal Singh 228/2023, Nidhi 691/2023. Re-run the sweep's
  scratch scripts or add them by hand once decided.
- ~~Questions-only OCR of all link-only copies — user will trigger later~~ — **stale, corrected 2026-12-01.** It runs:
  `ocr-gemini.yml` three times a day on the Gemini free tier (no cost), output merged into `optionals.json` / `ocr-questions.csv`;
  the queue was drained by late November. Models (DECISION-42): `OCR_MODELS` = every free model that read as well as Flash-Lite in
  `ocr-pipeline.mjs bench --truth`, then `OCR_FALLBACK` = Gemma 4 (14,400/day each, weaker on small print) once those are spent;
  limits per model in `MODEL_LIMITS`, read off AI Studio → Rate limits (the docs no longer print them). Quotas are per project, not per key. Left for it: the unclustered optional members and whole-page retries (DECISION-40).
  Not reachable by it: dead VisionIAS links. (Drive *folder* links were split into single PDFs 2026-12-01 — DECISION-43/44.)
- `ocr-pipeline.mjs audit-paper` (a maintainer-only diagnostic) still reads the deleted `qmeta.json` /
  `qtext.json`; point it at the `data/questions-*.json` shards before its next use.
- ~~UnlockIAS deep year-archive not scraped~~ — done 2026-12-07 (73 new; the rest were re-uploads).
- GS SCORE (`iasscore.in/toppers-copy`) is **login-gated** — no public URLs, can't add.
- theIAShub (`theiashub.com/toppers/upsc/2025`) is **login-gated, confirmed architecturally
  unusable even with an account** — 35 answer copies across 10 of the 38 listed UPSC-2025 toppers
  (GS I–IV/Essay labeled). Logged out, every file shows "Login to Download" with no PDF URL in the
  DOM or network. Logged in (2026-09-15, with Hashin's own account via the Claude-in-Chrome
  extension), the link (`/toppers/download_copy/<id>`) turned out to be a same-origin endpoint that
  **streams the file directly off theiashub.com's own server after an auth check** — not a redirect
  to a public CDN/S3 URL. There is no publicly-linkable URL to add at any point in this flow: a link
  to `download_copy/<id>` would hit the same login wall for every other site visitor, regardless of
  whose account fetched it. Same bucket as GS SCORE, for a slightly different mechanical reason
  (theirs never reveals a link at all; theIAShub reveals one, but it only resolves for an
  authenticated session). Decision: skip, don't re-host — see `docs/SESSIONS.md` 2026-09-15.
- ~~`.git` history is ~280 MB~~ — **stale, resolved.** `git count-objects -vH` reports **16.7 MiB** in a
  single pack, 0 loose objects, 0 garbage. Gitignoring the generated files + Actions-based deploy already
  fixed it. There is **no history rewrite to consider** — do not run `git filter-repo` here.
- ~~Cloudflare record is grey-cloud~~ — **wrong, corrected 2026-09-08.** `hashin.me` is **not on Cloudflare
  at all**: `dig NS hashin.me` returns `launch1/launch2.spaceship.net`, i.e. DNS is served by Spaceship, the
  registrar. There is no zone to orange-cloud. Getting brotli / HTTP/3 / cache rules means **moving the
  domain's nameservers to Cloudflare**, which is a whole-domain migration, not a per-site toggle:
    - 6 subdomains (`www`, `blog`, `action`, `upscnotes`, `topperscopy`, `plato`) all CNAME to
      `hashin.github.io` — trivial, Cloudflare auto-imports these.
    - **Email is the real risk.** `hashin.me` runs iCloud custom-domain mail: `MX 10 mx01/mx02.mail.icloud.com`,
      `TXT "v=spf1 include:icloud.com ~all"`, `TXT "apple-domain=oDdYk7mJzXwDmyDz"`. If those don't carry over
      exactly, mail breaks silently.
    - ~~Payoff for topperscopy alone is ~137 KB on first load~~ — **that number was wrong, corrected
      2026-09-14.** It counted only the *boot* payload. Measured end-to-end against a real brotli origin the
      saving on the old five-file search payload was **1,078 KB (2,220 KB → 1,142 KB, −49 %)**; re-measure
      against today's one-shard-per-query model before deciding anything.
    - **Also wrong (but see INTENT-11 — Hashin ruled out Netlify, 2026-10-04):** the choice is not only "move the nameservers". Netlify and Vercel both serve brotli
      on their free tiers and attach a custom domain via **a single CNAME added at Spaceship** — the zone
      stays put, every MX/SPF/apple-domain record is untouched, and the iCloud-mail risk is zero. Check
      their ~100 GB/month free-tier bandwidth caps against real traffic first.
    - Still true: GitHub Pages already serves this site from Fastly's Mumbai PoP (`x-served-by: cache-bom-*`),
      so the CDN-latency argument is largely moot for the audience. And still true that the *nameserver*
      migration is a whole-domain job to be done deliberately, never as a perf tweak.

## Conventions

- Vanilla ES5-ish in `app.js`, no frameworks, no bundler, no TypeScript. `build.js` has zero runtime deps.
- Keep it free and static. No paid services in the request path. Analyser/OCR libs load from CDN, lazily.
- Every "Open PDF/copy" link points to the **publisher's file**. A mirror lives in Cloudflare R2 (`data/pdf-mirror.json`, DECISION-32, INTENT-13) and a copy
  links to it **only while the original is down** — the nightly `mirror-pdfs.yml` checks every original (INV-23). The public wording says a mirror is kept (INV-21). Keep credit to
  upsckata.com where it is (`README.md`, `dataset/README.md`).
- Comments say *why*; a reader should never need `docs/archive/` to understand a line.
