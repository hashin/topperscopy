# Data model

Two kinds of files live in `data/`:

- **Source of truth** — committed, edited by humans or bots. Small enough to review in a diff (except the big mirrors).
- **Generated** — written by `build.js`, **gitignored**, rebuilt by CI on every deploy. Never edit these.

> Don't open the big files with a file reader (`questions.csv` 9 MB, `interviews.json` 11.5 MB, `link-copies.json`
> 2.4 MB, `copies.json`, shards, `ix/`, `iv/`, `c/`…). Inspect them with `node -e`, `head`, `wc`.

## Identity rules (read these before touching data)

1. **A copy is its PDF URL** — without the `#page=N` fragment. One copy per URL, everywhere. The same topper may have
   many copies from several sources. INV-3 fails if a URL appears in two copies.
2. **Topper names are canonicalised** by `nameKey()` before anything else: case and punctuation are collapsed, then the
   best-cased, then most common spelling wins. `ADITYA SRIVASTAVA` and `Aditya_Srivastava` are one person. This folds
   *spelling*, not identity.
3. **Two real people with the same name** are split by hand-editing the `topper` field of one person's rows into a
   tagged form such as `Gaurav Kumar (AIR 377)` (DECISION-22), plus a `toppers.overrides.json` entry for the tagged
   name. The untouched name keeps the plain spelling; only the newer/smaller record is tagged.
4. **Same-name uncertainty is held out, not guessed.** When a new copy's name matches an existing topper but the AIR and
   year differ, and the name is common (Rohit Kumar, Preeti Kumari, …), it is *not added* until a human decides whether
   it is the same person re-attempting. The held-out list is in [Roadmap & open questions](Roadmap-and-Open-Questions.md).
5. **AIR and year resolve once per topper**: the first copy in source order that carries one wins; then a unanimous
   `rank_N` in file names fills a missing AIR (DECISION-34); then `toppers.overrides.json` overrides everything.
6. **Answer fragments are dropped.** upsckata's scrape included answer sentences mis-read as questions
   ("Why still untapped?…"). `isAnswerFragment()` removes them; anything it misses goes in `questions.exclude.json`.
7. **"Paper" for optional copies is the subject** (`Sociology`, `PSIR`…); GS/Essay papers are `GS1…GS4`, `Essay`;
   unlabelled booklets are `Other`. Distinct papers + subjects excluding `Other` = **19** (the "subjects" statistic:
   GS1–4, Essay, and 14 optionals).

## Source-of-truth files

| File | What | Shape | Who writes it |
|---|---|---|---|
| `data/questions.csv` | mirror of upsckata.com's GS/Essay question database — append-mostly. Sanctioned hand-edits: correcting a wrong `subject`, and disambiguating a colliding `topper` name. Never reflow rows; keep CRLF. | `topper,coaching,subject,page_number,question,metadata,url` (`subject` = GS1..GS4/Essay) | maintainer |
| `data/submissions.csv` | accepted GS/Essay copies **with** extracted question text (currently empty) | same 7 columns | `moderate.yml` |
| `data/ocr-questions.csv` | questions read off scanned copies by `ocr-pipeline.mjs` (Gemini) | same 7 columns | `ocr-gemini.yml` |
| `data/link-copies.json` | GS/Essay copies that are **only a link** (≈ 7,958 entries) | `{entries:[{topper,paper,url,air?,year?,source?,note?,verified}]}` | maintainer / sweeps |
| `data/optionals.json` | optional-subject copies, some with OCR'd `questions[]` (≈ 1,383 entries, 14 subjects) | `{entries:[{topper,subject,url,air?,year?,marks?,source?,note?,verified,questions?:[{page,question,marks,words}]}]}` | maintainer / `moderate.yml` / OCR |
| `data/toppers.overrides.json` | maintainer AIR / year / marks corrections | `{"<name>":{air,year,verified,marks:{},sources:[]}}` — keys starting `_` are ignored | maintainer / `missing-air.mjs apply` / `moderate.yml` |
| `data/telegram.json` | topper Telegram channels, matched by name tokens (45 entries) | `{entries:{"<informal name>": url}}` | maintainer |
| `data/visionias-urls.json` | old `cdn.visionias.in` URL → VisionIAS's new `visionias.in/_public/assets/<sha256>.pdf` | `{"<old>":"<new>"}` | `tools/visionias-urls.mjs` |
| `data/pdf-mirror.json` | record of every copy URL and its R2 mirror/state | `{_meta:{base},files:{"<origin url>":{status,key?,sha256?,bytes?,origin?,miss?,checked?,topper,paper,source,was?,wb?}}}` | `mirror-pdfs.yml` / `release-r2.yml` |
| `data/wayback.json` | Internet Archive snapshot ledger, one line per URL | `{"<url>":{ok,ts?,already?,err?,at}}` | `wayback.yml` |
| `data/syllabus.json` | hand-authored UPSC syllabus, GS1–4 + Essay, two levels; `kw` = phrases scored against each question | `{version,papers:{GS1:{name,nodes:[{id,t,kw:[]}]}}}` | maintainer |
| `data/syllabus-optionals.json` | syllabus per optional subject (Paper I/II groups `g`); IFS reuses GS via `same` | `{version,min,papers:{Sociology:{name,nodes:[{id,g,t,kw:[]}]}}}` | maintainer |
| `data/syllabus-overrides.json` | *(optional, currently absent)* pin a question to node(s); key = `qKey()` of the text | `{"<qKey>":["gs2.federalism"]}` | maintainer |
| `data/questions.exclude.json` | denylist for junk rows in the mirror, by URL (incl. `#page=N`) or `qKey()` | `{urls:[…],keys:[…]}` — `_`-prefixed ignored | maintainer |
| `data/interviews.json` | whole-file mirror of upsckata's interview transcripts (3,863) | `{meta,docs:[{i,c,u,b,d,y,s,o,st,k,h,e,n,mk,pt,q,w,v,t}]}` | re-download |

Interview field key: `i` id, `b` board, `d` date, `y` year, `s` slot, `o` optionals, `st` states, `k` DAF topics,
`h` hobbies, `e` education, `n` candidate name, `mk` mock tests attended, `pt` Personality Test marks (/275), `q`/`w` question/word
count, `v` Telegram views, `t` full transcript.

### Which files are deployed?

Only generated files and the app shell. `deploy.yml` excludes `link-copies.json`, `optionals.json`,
`ocr-questions.csv`, `submissions.csv`, `questions.csv`, `interviews.json`, `toppers.overrides.json`, `telegram.json`,
`questions.exclude.json`, `visionias-urls.json`, `pdf-mirror.json`, `wayback.json`, `syllabus-optionals.json`, `tools/`, `worker/`,
every `*.md` (except `dataset/README.md`) and the maintainer scripts. INV-11 fails if one slips in; INV-7 fails if
`index.html` or `llms.txt` links to a file that isn't deployed.

## Generated files

| File | Shape | Used by |
|---|---|---|
| `data/copies.json` | `{generated, attribution, stats, shardParts, shardV, shardDV, sylN, copyV?, toppers:{"<name>":{air?,year?,verified?,marks?,telegram?,sources?,copies:[[paper,source,url,nQuestions,linkOnly,note?],…]}}}` | The only file the app boots from (≈188 KB gzip). |
| `data/questions-<paper>[-N].json` | `{paper, ids:[copyId…], questions:[[text,[[idIndex,page],…],[syllabusNodeIds],marks,words,key?],…], fragments:[same]}`. Papers: `gs1 gs2 gs3 gs4 essay other optional`. | Question text; one request per part. |
| `data/questions-<paper>[-N]-deep.json` | `{paper, tails:[[key,rest],…]}` | The remainder of questions over 500 characters. |
| `data/ix-head.json` | `{b, n, parts:[[paper,part,first number]], keys:[bucket]}` | Search: which part holds each question number. |
| `data/ix/rows_<paper>.json` | `{b, first, ids:[copyId], rows:[[index into ids, once per answer]]}`, row `i` = question `first + i` | Search: question number → copies, one file per paper. |
| `data/ix/<xx>.json` | `{b, t:{token:[gaps between question numbers]}}`, key = first two letters of the token (non `a-z0-9` as `_hex`) | Search: one bucket per query term. |
| `data/topics.json` | `{version, papers:{<paper or optional subject>:{name,nodes:[{id,t,g?}]} \| {name,same:[…]}}}` | Topic pickers and tags (no keywords). |
| `data/c/<copyId>.json` | One copy's questions, full text, `[[text, page, marks, words], …]` | Cards (DECISION-55). |
| `data/interview-list.json` | `{generated,total,boards,years,optionals,states,interviews:[{i,b,n,d,y,s,o,st,k,h,e,mk,marks,q,w,v,u}]}` | Interviews tab boot file. |
| `data/iv/<id>.json` | a bare JSON string — the transcript | One fetch per opened interview. |
| `topper/<slug>/`, `question/<slug>/`, `paper/<gs1…>/`, `optional/<subject>/` | static HTML | crawlers, no-JS users, deep links |
| `toppers.html`, `toppers-N.html` | JS-free index, 200 toppers per page | crawlers, no-JS users |
| `sitemap*.xml`, `robots.txt`, `llms.txt` | SEO / AI-agent surface | |
| `dataset/*` | CC-BY consolidated backup | researchers |

Notes on the question-shard format:

- A **question ref** is `[idIndex, page]` — an index into the part's own `ids` table (the `cid(url)` of the copy) and the
  PDF page. A copy appears in exactly one shard.
- `cid()` = 48-bit hash of the URL, base 36 (`cid()` in `app.js` and `copyId()` in `build.js` are the same
  function; INV-14 proves they agree). This replaced random per-copy ids that cost 68 KB gzip and could not compress.
- A **question over 500 characters** keeps its first ~250 characters and a `key` = `fnv(paper|full text)` in base 36 —
  its practice id; the rest is in the `-deep` file. INV-17 verifies every cut row has exactly one tail.
- A paper is split into N parts by `partOf(anchor(question))` — a hash of the question's smallest copy URL. `copies.json`
  carries `shardParts` (N per paper), `shardV` (content hash per part), `shardDV` (per `-deep` file, or `''`). The app
  requests `…-N.json?v=<hash>` and the service worker caches it for good.
- `fragments` are real parts of a copy that aren't standalone questions (GS4 "(a)/(b)" sub-parts, orphan sub-parts).
  They are searchable and shown on the copy's card, but get no question page, no Questions-view entry, and no Practice slot.
- `stats` = the GS/Essay searchable index (used in JSON-LD, `llms.txt`, `<noscript>`); `stats.all` = the homepage headline.
- Mathematics/Statistics question text is LaTeX in the source and is rendered to Unicode text by `mathText()` for display
  and search (DECISION-40).

## Provenance of question text

Each copy carries a provenance (counts for 2026-12-04, from `dataset/manifest.json`):

| Provenance | Meaning | Copies |
|---|---|---:|
| `ocr` | question text read from the PDF by `ocr-pipeline.mjs` / Gemini | 4,697 |
| `link` | link only; no question text yet | 3,249 |
| `submission` | optional-subject copies and accepted community submissions | 1,383 |
| `upsckata` | text from the upstream mirror | 1,045 |
| `mixed` | text from more than one of the above | 18 |

(The homepage's "link-only" statistic, 4,632, is `link` + optional-subject copies — 3,249 + 1,383 — because it counts every optional copy, whether or not it has OCR'd questions.)

## How a question becomes a card (the dedupe rules)

Raw rows are very repetitive: the same question is answered by many toppers and read differently by OCR. Per paper:

1. **Containment merge.** Bucket by the first 60 normalised characters; longest text first; a text that is a substring
   of a kept text merges into it (its refs move over) — *unless* the kept text continues with another numbered
   question right after it (an essay's list of topics is not a longer version of one topic).
2. **Near-duplicate merge** (`mergeNearDuplicates()`, DECISION-28). Two questions of one paper are one when their word
   sets (≥ 3 letters, minus stop-words) overlap ≥ 60 % — counting words within edit distance 1 (2 for 6+ letters) as
   shared — and the side with fewer words has ≤ 1 word of its own. Never: under 5 words, two questions answered in
   the same copy, or an unmatched word containing a digit on both sides (28th vs 29th COP). The most-answered wording
   wins; others are kept as `aka` (still match syllabus overrides; their old `question/` pages become `noindex` redirects).
3. **Fragments** are deduped separately (containment only).
4. INV-18 proves no answer is ever lost: refs across all shards equal the question rows counted per copy.

Result today: **95,208 question rows → ~24,400 distinct questions.**

## Editing data safely — checklist

1. Edit a **source** file, and only that.
2. `node build.js && npm run check` (see [Maintainer handbook](Maintainer-Handbook.md)).
3. After a local build, `git checkout index.html` unless you meant to change its wording (the build rewrites marker blocks).
4. Commit only the source file(s). Push on a branch; open a PR; merge deploys.
5. For `questions.csv`: keep CRLF and don't reflow rows.
