# Question extraction & OCR

The question-level index is the product (INTENT-1). It comes from three pipelines, from cheapest to most
expensive. Everything lands in the same 7-column CSV shape, so the site picks it up with no front-end change.

```
topper,coaching,subject,page_number,question,metadata,url      (url = copy URL + #page=N)
```

| Pipeline | Where it runs | Cost | Used for |
|---|---|---|---|
| **Text heuristic** — `assets/extract.js` on a pdf.js text layer | browser (Submit tab), Node CLI, and the OCR "freepass" | $0 | PDFs with a text layer |
| **Browser OCR** — Tesseract.js on the top strip of each page | browser, only on click | $0 | a submitter's scanned PDF |
| **Gemini vision OCR** — `ocr-pipeline.mjs gemini` | GitHub Actions, nightly, free tier | $0 | the ~thousands of link-only booklets |

## 1. The heuristic (`assets/extract.js`)

A pure, dependency-free function: `extractQuestions(pages)` where `pages = [{page, lines:[…]}]` (or `{page, text}`) →
`{questions:[{page, question, marks, words}], count, method}`. It:

- recognises question headers (`Q.4`, `Question 7`, `3.`), marks (`10 marks`, `(15)`), and word limits (`150 words`);
- keeps lines starting with a directive verb (*discuss, examine, critically, elucidate, to what extent…*);
- strips noise (page numbers, URLs, "scanned by", telegram handles, copyright lines);
- ends a question at the marks/words parenthetical, else the first `?`, else before "Answer/Introduction/Body/Conclusion".

It is a **heuristic**: printed headers extract with occasional misses; handwritten pages yield nothing. A maintainer
always reviews before anything goes live.

### In the browser (Submit tab)
`assets/analyse.js` lazy-loads pdf.js from a CDN, reads the chosen file **locally** (never uploaded), rebuilds text lines
from glyph positions, runs `extract.js`, and shows an estimated count + preview. For scanned files, the **OCR the printed
questions** button loads Tesseract.js (~13 MB, CDN, on click only), renders each page, **crops the top ~42 %** (where
the printed question sits above the handwriting), and OCRs just that strip. About 2–5 s/page in a foreground tab, in a Web
Worker, with a 30 s per-page timeout so one bad page is skipped. A pasted link only works if the host sends CORS headers
(most don't).

### Maintainer CLI (`extract.js` at the repo root)

```bash
npm install                      # once — installs pdfjs-dist (dev only; not shipped, not used in CI)
node extract.js <url|file.pdf> --topper "Shakti Dubey" --paper GS1 --coaching ForumIAS --append
node build.js
# an optional subject → emit a data/optionals.json entry with an embedded questions[] array:
node extract.js <url> --topper "X" --paper "Optional — Sociology" --json
```
`--append` writes rows to `data/submissions.csv`. Authoritative for text-layer PDFs only (no OCR).

## 2. The Gemini pipeline (`ocr-pipeline.mjs`)

Coaching sites publish most copies as **scans** (bilingual, watermarked, handwriting over print). A text layer rarely
exists, and Tesseract yields little on this corpus. So the primary path renders the **printed-question strip** at the top
of each page and asks Gemini to read the English question.

### Commands

| Command | Does |
|---|---|
| `plan` | Filename-only clustering. No network, no cost. Test series reuse one printed question paper across dozens of toppers, so one representative per `(source, test, paper)` cluster is read and its questions are copied to the members. Writes `.ocr/clusters.json`. |
| `freepass [--concurrency N]` | Downloads representatives + singletons and tries the existing free text heuristic. Whatever it reads costs $0 and is written straight to `data/ocr-questions.csv`. The rest are marked as needing vision. |
| `gemini [--models …] [--requests N] [--dpi N] [--strip F]` | **Primary vision OCR.** Renders the top strip of every page of every not-yet-searchable booklet and asks a Gemini *flash-lite* model for the printed English question. Free tier, resumable page by page, stops cleanly on HTTP 429. |
| `validate`, `salvage`, `emit` | Check raw output, recover what can be recovered from cached raw text, write rows into `data/ocr-questions.csv` and `data/optionals.json`. |
| `yield`, `redo --urls … / --paper …` | Report low-yield booklets; re-read them (e.g. sharper DPI, whole page). |
| `status` | Where things stand: free-pass hits, booklets still needing OCR, pages, estimated nights remaining. |
| `ocr` | Tesseract fallback (offline; yields little). |

`audit-paper` (a maintainer diagnostic) still reads deleted files; point it at `data/questions-*.json` before using it.

### Design points

- **Clustering by test, not by copy.** One readable booklet per test covers every topper who sat it. **Exception:**
  optional-subject copies are never clustered — page anchors are per copy, and a clustered member would get questions
  with no valid page (DECISION-40).
- **Concurrency by whole booklets** (DECISION-21). Pages of one booklet are read strictly in order because a question
  that prints past a page's bottom edge is carried as `cut` and completed from the next page. Several booklets run in
  parallel to overlap Gemini's ~1 minute/request latency, so a run can actually spend its day's quota.
- **Free-tier rotation.** Each of four flash-lite model names has its own **500 requests/day** free quota. The run
  rotates one booklet per model, drops a model when it returns its daily 429, and stops when every model is dead.
  Counters reset at midnight US-Pacific; three runs 08:20 / 16:40 / 01:00 UTC cover the day with margin.
- **Resumable.** Progress is cached in `.ocr/` (gitignored); the workflow restores it from the Actions cache, with a
  durable backstop — an orphan `ocr-cache` branch holding one force-pushed tarball of the raw Gemini text.
- **Folder copies.** A Google Drive *folder* is read as one booklet: list its own PDFs, download each, `pdfunite` them,
  read up to 400 pages (DECISION-41). Needs `poppler-utils` (installed in CI). Folders queue after single booklets.
- **Notation subjects.** For Mathematics/Statistics `cleanNotationQuestion()` keeps LaTeX and strips numbering and
  trailing "(10)" marks; `build.js` renders it to Unicode (`mathText()`).
- **Whole-page retry.** An optional booklet that read nothing on every top strip is re-read once as full pages.
- **Cost.** $0 on the free tier. Budget: ~41,000 pages ≈ 6,900 requests for the Drive folders alone — weeks of nightly quota.

### Running it on your own machine

```bash
node ocr-pipeline.mjs plan
node ocr-pipeline.mjs freepass --limit 20       # free heuristic
GEMINI_API_KEY=… node ocr-pipeline.mjs gemini --requests 50   # key from your own account; never commit it
node ocr-pipeline.mjs status
```
`setup-ocr-vm.sh` bootstraps a fresh Ubuntu box (apt packages, Node 20) for long runs under `tmux`.
**Never paste an API key into chat or commit it**; repo secrets are set by the owner with `gh secret set NAME`.

### Where the numbers stand
By late November 2026 the queue was drained: every readable link-only copy had been processed. What remains unread is
limited to dead VisionIAS links (all of Psychology), Drive folders awaiting their turn, and booklets with no printed question.
`ocr-yield.json` (committed at repo root) records per-booklet yield for audits.

## 3. After the text exists

`build.js` takes over: exclude list → name canonicalisation → dedupe/merge → syllabus mapping → shards and search index.
Errors the pipeline makes show up as garbled or mis-filed questions; users report them from the card's **Report a problem**
link; fixes go in `data/questions.exclude.json` (denylist), `data/syllabus-overrides.json` (topic pins), or a `subject`
correction in `questions.csv`.

## Finding *new* copies

Discovery is an interactive job (small, targeted web searches), not a crawl. `find-new-sources.mjs` is the verification
half: given candidate copies it checks each PDF is still fetchable unauthenticated and checks every topper name for a
collision against current source files using the same `nameKey()` fold. It writes `docs/candidates/<date>-crawl.{json,md}`
for human review and never touches a source-of-truth file. The rules for a bulk sweep (DECISION-39): find, don't guess;
in scope = UPSC CSE Mains topper copies only (no state PCS, no notes or model answers); skip URLs already held and
same-size re-uploads; paper from the file name or link text, unlabelled → `Other`; hold out uncertain name collisions for
the owner. The 2026-12-01 sweep added 1,280 copies. See [Maintainer handbook](Maintainer-Handbook.md).
