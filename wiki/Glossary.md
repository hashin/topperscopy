# Glossary

Terms as this project uses them, alphabetically.

| Term | Meaning |
|---|---|
| **AIR** | All India Rank in the UPSC Civil Services Examination. A topper's AIR resolves once per person: first copy (in source order) that carries one, then `toppers.overrides.json`. |
| **Answer fragment** | A piece of an answer that upsckata scraped as if it were a question ("Why still untapped?…"). Dropped by `isAnswerFragment()`; leftovers go in `questions.exclude.json`. |
| **`aka`** | Alternate wordings of one merged question, kept for syllabus overrides and redirect pages. |
| **Archived** | Manifest status: was in R2, released because the Internet Archive holds identical bytes. |
| **Bucket (index)** | `data/ix/<two letters>.json` — a slice of the word index, keyed by a token's first two letters. |
| **Budget** | A gzip-size ceiling in `tools/check.mjs`. Going over fails the check. |
| **Card** | One copy shown in results: topper, paper, source, and its matched questions. |
| **`cid(url)`** | 48-bit base-36 hash of a PDF URL (without `#page`). The same function exists in `build.js` and `app.js`; INV-14 proves they agree. |
| **Copy** | One topper's answer booklet = one PDF URL. `{t,c,p,u,y,r,q,prov,link,optional,note}`. |
| **`copies.json`** | The boot file — every copy and topper. The only file the app needs to start. |
| **Coaching** | The institute that published a copy (VisionIAS, NextIAS, Vajiram…). |
| **CSE / Mains** | Civil Services Examination; Mains is the written stage whose answer copies are collected here. |
| **DAF** | Detailed Application Form — the candidate's profile that interviewers read; its topics are searchable in Interviews. |
| **Deep file** | `…-deep.json` — the tails of questions over 500 characters; fetched only when a cut row is on screen. |
| **Dedupe** | Merging identical or near-identical questions across copies (containment merge + `mergeNearDuplicates()`). |
| **`down` / `up` (origin)** | A mirrored file's publisher link state. R2/Archive is used only when `down` for two consecutive nightly checks. |
| **Drive folder** | A Google Drive folder link rather than a single PDF; OCR joins its PDFs into one booklet (DECISION-41). |
| **Essay** | The Essay paper; searched with GS1–4 as the "core". |
| **Exact phrase** | Search mode: terms side by side in order. Reads question text of candidates. |
| **`fnv`** | The hash used for a long question's practice id: `fnv(paper|full text)` in base 36. |
| **Fragments** | Rows that aren't standalone questions (GS4 "(a)/(b)" sub-parts, orphans). Deduped separately by containment only. |
| **GS1–GS4** | General Studies papers I–IV. |
| **Heal** | When a shard fetch is stale or 404, the page reloads its manifest once, then either recovers or says "Search is unavailable" (DECISION-26). |
| **Hold out** | Deliberately not adding a copy until the owner resolves a name collision. |
| **Hub page** | `paper/<gs1>/` and `optional/<subject>/` static pages. |
| **IFS** | Indian Forest Service; its syllabus reuses GS via `same`. |
| **Internet Archive / Wayback** | Third-party snapshots of every copy; ledger `data/wayback.json`. |
| **Invariant (INV-n)** | A rule enforced by `tools/check.mjs`. |
| **`ix-head.json`** | The index's part table and bucket names, plus the build stamp `b`. |
| **`rows_<paper>.json`** | One paper's question → copies table (DECISION-57). |
| **Kill switch** | Setting `_meta.base` to `""` in `data/pdf-mirror.json`: every copy links to its publisher again. |
| **Link-only** | A copy known only by its URL — no questions read yet. Starts every non-upsckata copy. |
| **Manifest** | `data/pdf-mirror.json`, one line per copy URL; never delete a line. |
| **Mirror (upsckata)** | `data/questions.csv`, the upsckata-derived GS/Essay core, kept append-mostly. |
| **Mirror (R2)** | The Cloudflare R2 backup of PDFs. Distinguish by context. |
| **`nameKey()`** | Collapses case and punctuation so `ADITYA SRIVASTAVA` and `Aditya_Srivastava` are one person. Spelling only — never identity. |
| **Node (syllabus)** | One syllabus topic `{id,t,kw}`; questions are scored against `kw` phrases. |
| **OCR** | Reading questions off scanned copies: heuristic first, then Gemini vision on each page's top strip. |
| **Optional** | An optional subject paper (14 of them) — Sociology, PSIR, Anthropology, Mathematics, etc. |
| **Origin** | The publisher's own URL for a file. |
| **Other** | Paper bucket for unlabelled booklets (e.g. NextIAS "Analytics/AIM"). |
| **Part (shard part)** | `questions-<paper>-N.json?v=<hash>` — a byte-stable slice of a paper, chosen by hash of the question's smallest copy URL. |
| **Practice** | The dialog that serves a random question, tracking what you've seen in `localStorage tc-practice`. |
| **Provenance** | Where a copy came from: `upsckata`, `ocr`, `submission`, `link`, or `mixed`. |
| **`qKey()`** | Normalised question key used by exclude and syllabus-override files. |
| **R2** | Cloudflare's S3-compatible object store; no egress fees; hard-capped at 100 GB by this project. |
| **Release** | Deleting a file from R2 once the Archive provably holds identical bytes (DECISION-37). |
| **Shard** | A per-paper question file; split into parts when over 150 KB gzip. |
| **`sw.js`** | The service worker (version `tc-v31`). |
| **Sweep** | A bulk pass over a coaching site's listing for new copies (DECISION-39). |
| **Telegram channel** | A topper's channel, matched by name tokens from `data/telegram.json`. |
| **Topper** | A person who ranked well and published their answer copies. |
| **Trickle** | Low-priority background download of the remaining parts after a first text search (DECISION-33). |
| **Verified** | Flag on a copy or override meaning a human confirmed AIR/year. |
| **VisionIAS** | Coaching site whose files moved in 2026-11; the largest source, always kept in R2. |
| **Word-start matching** | A term matches at the beginning of a word; a lone letter or digit is a whole word (INTENT-14). |
