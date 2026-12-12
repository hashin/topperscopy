# Interviews

A **separate corpus** from the answer copies: 3,863 UPSC Personality Test (interview) transcripts, added at the owner's
request on 2026-09-15 (INTENT-9). The Interviews tab lets an aspirant see, board by board, what candidates were asked.

## What's in it

For each interview: board (22 boards), date/year/slot, candidate name (often blank — 55 % have none), optional subject(s),
home state(s), DAF topics, hobbies, education, mock tests attended, Personality Test marks (/275, present on ~104), question
and word counts, Telegram views, and the full transcript text.

## Using the tab

- **Search** matches candidate name, board, DAF topics, hobbies and education. It does **not** search transcript text.
- **Filters:** board, year, optional subject, home state.
- **Open a card** to load that one transcript (a small file, ~2.6 KB on average) and read who asked what.

## How it's built

| Piece | Detail |
|---|---|
| Source | `data/interviews.json` (11.5 MB) — a **whole-file mirror** of upsckata's interview archive. Re-fetch by downloading the file whole; no per-transcript scraping. |
| Build | `writeInterviews()` maps the source straight through. Facet counts for board/year/optional/state are **recomputed** from the documents, not trusted from the source's own `meta`. `pt` is exposed as `marks` (confirmed by reading transcripts: "PT MARKS-209" → out of 275). |
| `data/interview-list.json` | metadata for all interviews, no transcript (189 KB gzip) — the tab's one boot file. |
| `data/iv/<id>.json` | one file per interview: the transcript as a bare JSON string (~1.3 KB gzip). Largest ≈ 23 KB. |
| Loading | **Never prefetched.** `interview-list.json` loads only when the tab is opened; a transcript only when its card opens. A visitor who never opens the tab downloads nothing extra. |
| Checks | INV-13 (every listed interview has its transcript file), budgets for the list (220 KB) and the largest transcript (60 KB). |

## Deliberate boundaries (DECISION-19)

1. **No linking to topper profiles.** 55 % of transcripts carry no candidate name; fuzzy-matching the rest would risk
   attaching one person's interview to a different person's answer copies. A wrong merge is worse than no link.
   (`dataset/` reserves an `Interview` marks column for a future deliberate linkage.)
2. **Not credited on the live site** — Hashin explicitly asked that the Interviews source *not* be credited there (unlike
   the original GS/Essay core, which the repo-level README credits). Don't "fix" this.
3. **Not in the `dataset/`.** Since 2026-12-12 (DECISION-53) every transcript has a crawlable page `interview/<id>/` with hubs by year and by board, all in `sitemap-interviews.xml`.
4. **No full-text transcript search** (it would require prefetching ~3.3 MB of text or a "still loading" qualifier).

Revisit if the owner wants interviews to be as crawlable/searchable as copies — the options are written up in
[Roadmap & open questions](Roadmap-and-Open-Questions.md).

## History note

The first design sharded transcript text by year (10 shards, the largest 625 KB gzip, fetched to read one transcript).
It was replaced by one small file per interview (DECISION-25), which is why a transcript costs ~1.3 KB to open.
