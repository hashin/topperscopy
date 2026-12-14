# OCR gaps — which copies are not fully read, and why

`ocr-gaps.json` (repo root, committed) lists every copy whose question list depends on OCR and is incomplete,
with one or more **reason codes** per copy. `node ocr-pipeline.mjs gaps` writes it from `.ocr/` (the per-booklet
records and the raw per-page model text, `.ocr/graw/`) plus `data/ocr-questions.csv` and `data/optionals.json`.
`ocr-gemini.yml` regenerates and commits it after every run, so it always describes the data as published.
DECISION-48 explains the choices. Each copy is one line in the file:

```json
{"url":"…ANURAG-SINGH-…-ANTHROPOLOGY-Copy-1.pdf","topper":"Anurag Singh","source":"ForumIAS","paper":"Anthropology","optional":true,
 "shown":1,"reasons":["reply-unparsed","batch-lost","short-reply","question-paper-page","junk-text","low-yield"],
 "pages":53,"read":53,"unparsedPages":[1],"lostPages":[2,3,4,5,6],"shortPages":[30],"qpPages":[1],"junk":1,"groupMedian":9}
```

`shown` = questions the site shows for that copy. The detail fields name the pages involved (`lostPages`, `qpPages`,
…), so a later pass can re-read only those pages. To queue a class for the next nightly run:
`node ocr-pipeline.mjs redo --gaps question-paper-page` (several: `--gaps batch-lost,reply-unparsed`). A plain redo
re-reads with the same settings, though. Most classes below need a different method first; each row names the method.

To work on it locally: `git fetch origin ocr-cache && git show origin/ocr-cache:ocr-raw.tgz | tar xz -C .ocr`, then
`node ocr-pipeline.mjs plan` (offline; `validate` needs its `clusters.json`) and `node ocr-pipeline.mjs gaps`.

## Snapshot — 2026-12-08 (cache of run 47994132087)

10,098 copies depend on OCR (link-only GS/Essay + every optional copy; upsckata's typed copies are not counted).
**6,650 are incomplete**: 4,649 were read but read badly (855 of them optional copies; 928 show no question at all), and
2,001 are not read yet or cannot be fetched.

| Reason | Copies | What went wrong | Fix it wants |
|---|---:|---|---|
| `never-read` | 1,592 | No OCR record yet. Mostly VisionIAS/NextIAS members of a test cluster. Each copy is read on its own (page anchors are per copy), and 558 of them belong to a test whose other copy is already read (`sameTest`). | Wait for the queue. Every copy is read on its own now (DECISION-50), after new booklets and repairs. |
| `download-failed` | 300 | 403 / dead link / broken PDF. | Read the R2 or Wayback copy instead. |
| `in-progress` | 428 | Started, not finished. | Nothing; the nightly run continues it. |
| `pages-skipped` | 177 | Marked done, some pages never read. | Re-read the missing pages. |
| `page-cap` | 2 | Over 120 pages (400 for a Drive folder). | Raise the cap for these. |
| `reply-unparsed` | 233 | A 6-page reply was not a JSON array (279 batches). The whole reply was stored as page 1's text and pages 2–6 as empty, **marked read**. | Re-read the batch. Code fix **done 2026-12-08** (DECISION-49): a reply that does not parse is split and re-asked; its pages stay unread; old damage is repaired by the nightly run once per copy. |
| `batch-lost` | 1,352 | **16,142 pages** in 6-page batches that got no answer at all (empty or unparsed reply, HTTP error) but were marked read. The biggest single loss. | Re-read those pages. Code fix **done** (DECISION-49), as above. |
| `short-reply` | 1,251 | The model returned 5 answers for 6 images (2,379 pages; nearly always the 6th is missing). One page is unread, and that batch's page numbers may be one off. | Re-read; fewer pages per request; or ask for `{page, text}` pairs instead of a bare array. |
| `question-paper-page` | 967 | **Printed question-paper layout**: several questions printed together on a page (often page 1), with handwritten answers after and no printed question on them. The 38% top strip sees only the first few. Essay 551, GS4 247, Optional 62, Other 43, GS1 35, GS3 17, GS2 12. | Read `qpPages` whole (strip 1.0) at a higher DPI. A booklet already read whole is not flagged. |
| `cut-at-strip` | 554 | A question ran off the bottom of the strip (`<<CUT>>`). | A taller strip, or a whole-page read of those pages. |
| `junk-text` | 33 | A stored question carries model debris (`["NONE", …`, `<<CUT>>`). | Clean offline, or re-read. |
| `read-not-published` | 24 | OCR found questions (214) but none reached the site. `validate` withholds a whole test cluster when two of its reads disagree, and an **empty** read counts as disagreeing, so one failed copy blocks the good ones. | Done: `validate` skips empty reads (DECISION-49). The 23 left on 2026-12-14 were a grouping bug: NextIAS keyed on the paper number (`-gs-03`) and Vajiram's untested essay programme lumped different tests, and Essay copies differ by the topics each candidate chose. Fixed in DECISION-70 (22 → 5 held back; Sanjeev Kumar's copy is excluded on purpose). |
| `no-questions` | 904 | Read to the end and nothing came out. Includes NextIAS's 261 unlabelled "Other" booklets (many may hold no questions at all). | Whole-page read, then another model. |
| `low-yield` | 939 | Fewer questions than other copies of the same source and paper (under 60% of their median, or under 8 for GS / 3 for an optional / 1 for Essay). | Look at the copy; usually one of the reasons above is the cause. |

A copy can carry several reasons, so the rows add up to more than 6,650.

By source (copies listed / with that reason):

| Source | Listed | never-read | download-failed | batch-lost | question-paper-page | no-questions | low-yield |
|---|---:|---:|---:|---:|---:|---:|---:|
| VisionIAS | 2,250 | 658 | 122 | 609 | 182 | 202 | 325 |
| NextIAS | 1,524 | 770 | 17 | 89 | 280 | 256 | 153 |
| ForumIAS | 784 | 34 | 12 | 187 | 175 | 156 | 144 |
| Lukmaan IAS | 746 | 0 | 105 | 228 | 133 | 57 | 42 |
| Shankar IAS Parliament | 385 | 0 | 20 | 96 | 66 | 24 | 74 |
| UnlockIAS | 225 | 77 | 2 | 23 | 42 | 43 | 42 |
| Shubhra Ranjan (PSIR) | 176 | 0 | 10 | 23 | 3 | 32 | 16 |
| Vajiram & Ravi | 128 | 19 | 1 | 9 | 11 | 39 | 37 |
| Sleepy Classes | 91 | 0 | 0 | 5 | 19 | 34 | 26 |

## Worked example — the case that started this (Anurag Singh, ForumIAS Anthropology, 53 pages)

Page 1 is the printed question paper: the whole paper on one page. The answers that follow are handwritten, with no
printed question on them. The site showed one half-question. What happened:

1. Pages 1–6 went to `gemma-4-26b-a4b-it` in one request. Its reply was a JSON array that never closed (`["NONE", "Q.1) Answer the
   following … a. Ethnic issues in genetic research b.`). `askModel()` could not parse it, so `gemini` stored the whole
   reply as page 1's text and `''` for pages 2–6, and marked all six read (`reply-unparsed`, `batch-lost`).
2. Even with a good reply, only the top 38% of page 1 is rendered, which shows Q1's first sub-parts at most. Q2–Q8 are lower on the
   page (`question-paper-page`).
3. `salvage` turned the broken page-1 text into one stored "question" that still starts with `["NONE", …` (`junk-text`).

## How the reasons are detected (and where they can be wrong)

- **Batches** are taken as pages 1–6, 7–12, …, the order `gemini` reads them. A run that resumed mid-booklet can shift
  that grouping, so a few `batch-lost` / `short-reply` labels may swap. The page lists are exact either way.
- **Question-paper page**: one page's reply holds ≥ 3 separate questions (the prompt joins a question-paper page's
  with ` || `; numbered `Q.3` / `3.` starts also count). Or an early page (≤ 3) shows a paper header ("Answer the following",
  "Section A", "10 × 5 = 50", "Time allowed") or ≥ 2 sub-parts, while at most one later page has a printed question. Every
  sampled hit was a real question paper. It misses a question-paper page whose strip caught only one question and whose
  answer pages the model wrongly transcribed as questions. Such a copy usually shows up as `low-yield` instead.
- **Low yield** compares with copies of the same source and paper. A source whose copies are all poor gets a low median, and
  then only the floor catches it.

## What the nightly run now does about it (DECISION-49)

1. **Done, no API cost.** `validate` ignores empty reads (`read-not-published` → 0 after the next run), and `emit` cleans `junk-text`.
2. **Done, re-reads queued automatically.** A page is marked read only when it has its own answer. A mismatched reply is split and asked again.
   Each finished booklet's lost / short / unparsed requests are re-read once (`rec.repaired`), and pages still unread get two more tries.
   No `redo` is needed. Rows carry `repaired` (the date) once a booklet has been through it.
3. **Done, first version.** `question-paper-page` and `cut-at-strip` pages are read once more as whole pages at ≥ 220 dpi with
   `WHOLE_PAGE_PROMPT`. The raw text is `graw/<sha>_w<page>.txt`; `rec.wholeRead` lists them, and `gaps` stops flagging those pages. Detection
   recall is still limited (see above): a question-paper page that the strip read as `NONE` is not found.
4. **Decided: read them too (DECISION-50).** A never-read cluster member does not borrow its test's questions; `plan` makes every copy its own OCR unit,
   so each gets its own questions and page anchors. They queue behind new booklets and repairs, about 5,000 requests for the 558 with a read sibling. `validate` compares the reads of a test and withholds only the outliers.
5. **Handwritten questions (DECISION-59).** Some booklets have the question handwritten at the top of each answer (Level Up IAS Sociology
   Test 1 was one); every read ignores handwriting, so they read as `low-yield` or `no-questions`. That copy was typed in by hand (`manual: true`
   on its questions in `optionals.json`, kept by `emit`). A handwriting-aware read is not built; that copy is its test case.
6. **Typed question paper in the text layer (DECISION-60).** ForumIAS test papers (`Q.1) … a. … b. …`) are read whole by `paperQuestions()` in the free pass,
   no API. `node ocr-pipeline.mjs textpaper <pdf>` shows what a PDF gives.

## The 33 low-yield optional booklets, looked at (2026-12-13)

The rule: optional, ≥ 20 pages, ≥ 1 question stored, ≤ 10 % of pages with any non-`NONE` strip text. 32 of the 33 PDFs were downloaded
and 6–12 pages of each sampled at low resolution (Rajeshwari's, #64, was done in full). Six causes, not one:

| # | Cause | n | Booklets | What would fix it |
|---|---|---|---|---|
| 1 | Question **handwritten** at the head of each answer | 14 | Rajeshwari Suve (fixed by hand, #64); Shoham Teberiwal; Madhukant ×2 (NextIAS Maths; text layer is only the index table); Sadaf Choudhary ×4 (typed in 2026-12-13/14: Tests 1, 2, 3, 5); Garima Lekhwani; Catherine Saranya ×2; Ananya Rana; Krishna Joshi; Srishti Dabas | **Prompt written, untested on the API** (`redo_handwritten`, DECISION-61); Rajeshwari's copy and Sadaf's Tests 1, 2, 3, 5 are typed in (`manual: true`, 95 questions) and are the answer keys; the other 9 by hand if the first real run fails |
| 2 | Printed paper on a few **inserted pages**, photographed or small, read short or with sub-parts merged | 8 | Aradhana Chouhan (pp 2/13/24/33/44, never whole-read, 3 stored); Rekulwar ×2 (NextIAS PSIR Test-09, ~25 sub-questions on pp 2–3, 9 and 5 stored, Q1(a–e) in one string); Seshan M S (pp 2–3, 1 garbled); Jubin Mahapatra; Srushti Deshmukh ×2 (6 and 3 of ~18–20); Vishali P (clean typed paper pp 3–4, ~21 questions, 4 stored) | whole-page read of those pages + splitting sub-parts into rows |
| 3 | **Typed paper in the text layer** | 4 | Niharika Sinha ×3 (ForumIAS PSIR), Anurag Singh (ForumIAS Anthropology) | **Done** — 9 stored → 111 read (28, 28, 27, 28) |
| 4 | **Poppler cannot render** the pages | 1 | Bhavika Chopra (VisionIAS Sociology, 87 pp): a malformed number in a content stream (`-4.030629 e-05 cm`) makes `pdftoppm`/`pdftocairo` draw 86 pages blank, so Gemini saw white. `pypdf` extracts the page JPEGs and they show printed questions. How many other PDFs do this is unknown. | render with another tool (mutool / pdfium) or extract the embedded images |
| 5 | **No question text** in the booklet | 3 | Sanjeev Kumar (NextIAS PSIR) — its 2 stored "questions" were the first lines of answers (**removed 2026-12-13**, kept out by `questions.exclude.json`); Shruti Uttam Shrote ×2 (Sleepy) | nothing to read |
| 6 | Already complete / false match | 2 | Tejaswini Singh (10 of 10 stored), Ashi Tomar (9 of 10; typed text layer in a layout `paperQuestions()` does not match) | — |
| 7 | Printed slip **below** the top strip | 1 | Soham Shailendra (Lukmaan Public Administration): Hindi/English slip ~65 % down the page | a render height that reaches it |

(14 + 8 + 4 + 1 + 3 + 2 + 1 = 33.) The first version of this note said a whole-page rule would help "2 of 7"; it would help at most the 8 in row 2, and those
also need sub-part splitting, so it was not built. Sampling was by eye at low resolution: causes are firm, per-booklet question counts in rows 2 and 7 are estimates.
7. **Handwritten question headings (DECISION-61).** `redo --handwritten --urls …` (workflow input `redo_handwritten`) reads a booklet with `HEAD_PROMPT`: the handwritten text next to a
   question number, `NONE` elsewhere; short titles ("Feminist Theory of State.") are accepted for such a booklet. Tested against a mock model only.
