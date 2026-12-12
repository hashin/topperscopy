# Maintainer handbook

For anyone — human or AI session — about to change this repo. Read [Project memory & decisions](Project-Memory-and-Decisions.md)
first; it defines the protocol this page assumes.

## Setup

```bash
git clone https://github.com/hashin/topperscopy && cd topperscopy
node --version            # CI uses 26; the OCR libraries need 22.13+
node build.js             # ~3 s, zero dependencies — generates everything
npm run check             # ~2 s — every invariant + gzip budget; must print "N/N passing"
python3 -m http.server 8766 --bind 127.0.0.1 --directory .    # preview at http://127.0.0.1:8766/
```

- `npm install` is **only** needed for `extract.js` (pdfjs-dist) and `update-hero.mjs` (sharp). The build and the checks need nothing.
- OCR work additionally needs `poppler-utils` (`pdftoppm`, `pdfunite`) and, for the vision pass, a `GEMINI_API_KEY` in your own shell — never committed.
- **After a local build, run `git checkout index.html`** unless you meant to change its text: `build.js` rewrites the marker blocks
  (`<!-- STATIC -->`, `<!-- LD -->`, `<!-- META -->`) and INV-21 reads this file's wording.
- Generated paths are gitignored; `git status` after a build should show nothing except `index.html`.

## The working agreement

1. **Before code:** read `docs/MEMORY.md`, `docs/INTENT.md`, `docs/DECISIONS.md`, the last 2–3 entries of `docs/SESSIONS.md`; run
   `node build.js && npm run check`. If something is red before you touch anything, **say so**.
2. **Branch first.** Never commit on `main` (every push deploys). Commit/push/merge only when the owner asks, in that turn.
3. **Never silently reverse a `DECISION-n`** — supersede it properly or leave it.
4. **Code is truth.** If prose disagrees with code, fix the prose in the same commit and add a check if one is possible.
5. **Report what you verified, with numbers.** Test on a mock or a small real sample before production.
6. **Never handle credentials.** Owner runs `gh secret set NAME`.
7. **Update public wording everywhere a claim appears** (INV-21).
8. **Long scripts go in a file** (scratchpad), not an inline heredoc; a blocked command is not to be re-worded around.
9. **Before finishing:** append to `docs/SESSIONS.md`; add new wants to `docs/INTENT.md` (in the owner's words, dated); add an ADR for any non-obvious
   choice; move a gzip ceiling in the same commit with a reason; `npm run check` must pass.

## Common tasks

### Add or fix data
| Task | Edit | Then |
|---|---|---|
| Add a link-only GS/Essay copy | `data/link-copies.json` entry `{topper,paper,url,air?,year?,source?,note?,verified}` | build, check |
| Add an optional-subject copy | `data/optionals.json` entry (`subject` spelled like existing ones) | build, check |
| Correct a topper's AIR/year/marks | `data/toppers.overrides.json` → `{"<name>":{air,year,verified:true,marks:{},sources:[…]}}` | build, check |
| Bulk-fill missing AIRs | `node tools/missing-air.mjs dump file.csv` → fill `air`/`year`/`evidence` → `apply file.csv` (never overwrites a verified override; range-checks AIR 1..1100, year 2013..2030) | build, check |
| Remove a junk question row | `data/questions.exclude.json` (`urls` incl. `#page=N`, or `keys` = `qKey()`) | build, check |
| Fix a wrong paper for a mirror row | edit `subject` in `data/questions.csv` (keep CRLF, never reflow) | build, check |
| Split two people with one name | tag one in `questions.csv`, e.g. `Gaurav Kumar (AIR 377)` + an overrides entry (DECISION-22) | build, check |
| Pin a question to a topic | `data/syllabus-overrides.json` `{"<qKey>":["gs2.federalism"]}` | build, check |
| Add a Telegram channel | `data/telegram.json` `entries` | build |
| Add a syllabus node/keywords | `data/syllabus.json` / `syllabus-optionals.json` | build — watch the coverage line, INV-25 |
| Refresh interviews | re-download `upsckata.com/data/interviews.json` whole into `data/interviews.json` | build, check |
| Add a copy with questions by hand | `node extract.js <url\|file.pdf> --topper "Name" --paper GS1 --coaching X --append` | build, check |

Always: `node build.js && npm run check`, then **commit only the source files**.

### Sweeping coaching sites for new copies (DECISION-39)
Find via the site's own listing (sitemap, WordPress REST `posts?categories=` / `media?mime_type=application/pdf`, a Drive folder's
`embeddedfolderview`, or the page rendered in a browser) — never guess a private API's headers. In scope: UPSC CSE Mains topper
copies. Skip held URLs and same-size re-uploads. Paper from file name/link text; unlabelled → `Other`. **Hold out** same-name
collisions for the owner. Verify each URL answers 200 with a PDF content type. `find-new-sources.mjs` automates the verification half.
Login-gated sites (GS SCORE, theIAShub, piyushchaubey.com) are not usable.

### Run or inspect the OCR
```bash
node ocr-pipeline.mjs status          # where things stand
node ocr-pipeline.mjs plan            # cluster (no network)
```
Normally the nightly workflow does the work. See [Question extraction & OCR](Question-Extraction-and-OCR.md).

### Operate the mirror
See [PDF mirror & archive](PDF-Mirror-and-Archive.md): `node tools/mirror-pdfs.mjs status`, kill switch, takedown, release.

### Measure performance
`node tools/perf/sizes.mjs` and the Playwright scripts — [Search & performance](Search-and-Performance.md). A change that makes the budgets
red must either be fixed or have its ceiling raised **in the same commit** with a reason.

### Refresh the social image
`update-hero.yml` does it every ~10 days. Locally: `npm install`, `node build.js`, `git checkout index.html`, `node update-hero.mjs`
(`--force` re-encodes even if the numbers are unchanged). If `og.jpg` is ever redesigned by hand the script's pixel constants must be re-measured.

### Change the app or service worker
- `app.js` is ES5-ish, one file, ~30 KB gzip ceiling — watch `BUDGET app.js`.
- Bump `sw.js` `VERSION` **only** for shell changes — it wipes every cache, including shard parts. Skip when the old shell reads the new data fine.
- If you add a data file the app fetches, decide its caching (content-hash `?v=` cache-first vs SWR) and update `sw.js` and the budgets.
- Keep the "never a false zero" behaviour (DECISION-6): one boolean in `renderBrowse()`.

### Add a decision, intent or invariant
- **INTENT** — the owner states a want: append `INTENT-n` with date, in his words.
- **DECISION** — a non-obvious choice: append `DECISION-n` using the template (Decision / Why / Rejected / Reverse if / Enforced by).
  Don't edit old ones except to mark `SUPERSEDED by DECISION-n`.
- **INVARIANT** — add a check to `tools/check.mjs`, cite its `INTENT`/`DECISION`, and list it in `docs/INVARIANTS.md`.

## Branches and PRs

Feature branches exist per topic (`mains-pyq`, `more-coaching-copies`, `ocr-*`, `search-server-prototype`, …). Work in a branch or a
worktree (`.claude/worktrees/`); another session may have uncommitted work in the main checkout — don't touch files you don't own.
After a PR merges, `deploy.yml` redeploys; then **verify on the live site** that the data changed as intended (a duplicate-copy bug was
once caught only that way). Compare against the previous build on throttled Chrome when the change affects speed.

## Pitfalls that have already cost time

- Prose claiming optimisations that don't exist (README) → INV-6.
- A stale number in a decision (137 KB vs the real 1,078 KB) → measure; date your numbers.
- Actions outage mistaken for a YAML bug → check githubstatus first.
- `fromFilename()`'s AIR/year regexes end in `\b` and miss `AIR_377_Sample` / `2025_Toppers` (proposed fix: `(?!\d)`; deliberately deferred because it's dataset-wide).
- Name collisions merged silently (Gaurav Kumar) → DECISION-22.
- Positional joins across cache generations attach text to the wrong question → key by content (`fnv`), not row position.
- A browser benchmark that can't fail is not a benchmark (DECISION-9).
