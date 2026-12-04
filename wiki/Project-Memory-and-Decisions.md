# Project memory & decisions

Chat context does not survive a session; the repo does. So this project keeps its own memory in `docs/`, and every contributor — human or
AI — is expected to read it before changing anything and to leave it a little better after. This page explains the system and indexes the
decisions. The wiki is a summary layer: **where the wiki and the code disagree, the code wins; where it disagrees with `docs/` on "why", the decision log wins.**

## The files in `docs/`

| File | Holds | Rule of use |
|---|---|---|
| `MEMORY.md` | A short map: what the project is, where things are, what to read next | Read first. Keep it short. |
| `INTENT.md` | `INTENT-n` — what the owner **wants**, in his own words, dated | Append when he states a new want. Never rewrite his words. |
| `DECISIONS.md` | `DECISION-n` — each non-obvious choice: *Decision / Why / Rejected / Reverse if / Enforced by* | Append. Mark a replaced one `SUPERSEDED by DECISION-n`; don't delete it. |
| `INVARIANTS.md` | `INV-n` — rules a machine can check; each cites the intent/decision it protects | Mirrored by `tools/check.mjs` — see [Quality gates](Quality-Gates.md). |
| `SESSIONS.md` | A log, one entry per working session: *Asked / Did / Verified / Not done* | Append at the end of every session. |
| `MIRROR.md` | Runbook for the R2 / Internet Archive backup | Read before touching the mirror tools. |
| `archive/` | Superseded design notes | Comments in code must never require reading it. |

## The protocol

**Before writing code:** read `MEMORY.md`, `INTENT.md`, `DECISIONS.md` (DECISION-17 is the data architecture; DECISION-33 replaced its search),
and the last two or three `SESSIONS.md` entries. Then `node build.js && npm run check`. If it is red before you touched anything, say so.

**Before finishing:** append to `SESSIONS.md`; add any new want to `INTENT.md`; add an ADR for any non-obvious choice; move a gzip ceiling in
the same commit with a reason; `npm run check` must pass.

**Never silently reverse a `DECISION-n`.** Either supersede it properly (new decision, old one marked) or leave it alone. This is the single
rule that stops a long-lived project being slowly undone by well-meaning fixes.

## Why this exists (INTENT-6, INTENT-7)

Earlier, README prose claimed optimisations that the code did not have, and numbers in decisions turned out wrong (a "137 KB" saving that was really
1,078 KB once measured end to end). The answer was to make claims *checkable* (INV-6, INV-7, INV-21), date every number, and keep reasons next to
the code. A rule that is allowed to fail is a rule nobody reads, so every check fails the run.

## Intent index

| # | Want |
|---|---|
| 1 | The unit of value is the **question**, not the PDF |
| 2 | Loading speed is the product |
| 3 | Smooth on a phone as much as a laptop |
| 4 | Free, static, and (originally) nothing re-hosted — amended by 13/16/17 |
| 5 | Community submissions, never unmoderated |
| 6 | Documentation that lies is worse than none |
| 7 | The repo carries its own memory |
| 8 | Only the machinery the goals need; code the owner can read end to end |
| 9 | An Interviews tab |
| 10 | Rebrand to "Topper's Copy by Hashin"; stop crediting upsckata on the live site |
| 11 | Stay on GitHub Pages; no Netlify |
| 12 | VisionIAS copies must open again on its new links |
| 13 | Mirror PDFs in R2, serve from there only when needed, record every file |
| 14 | Word-start matching in exchange for a fast cold search |
| 15 | Mirror VisionIAS first; open an issue for every unavailable VisionIAS link |
| 16 | Internet Archive snapshots run routinely via Actions |
| 17 | Keep only VisionIAS in R2; release the rest once the Archive holds it |
| 18 | Practice, OCR and topic links for every optional subject |

## Decision index

Status as of 2026-12-05. "Active" means still in force as written.

### Foundations (all active)
| # | Decision |
|---|---|
| 1 | Everything stays free, static and backend-less |
| 2 | Vanilla ES5-ish JavaScript — no framework, bundler or TypeScript |
| 3 | Third-party code is lazy, never on the critical path |
| 4 | Generated output is never committed; CI regenerates it each deploy |
| 5 | Copy and question ids are stable across builds (partly superseded by the hash-based ids of 17/27) |
| 6 | Search must degrade, never lie (no false "0 copies") |
| 8 | `tools/` is repo-only and never deployed |
| 9 | A browser measurement is not trusted until it has been shown to fail |

### The first search engine (superseded)
| # | Decision | Status |
|---|---|---|
| 7 | Inverted index, not a substring scan | superseded by 17 |
| 10–16 | Split text/meta promises, id-keyed Maps, `qindex.bin`, review-driven bug fixes | superseded by 17 |

### Current data architecture and search
| # | Decision | Status |
|---|---|---|
| 17 | Two data shapes, one engine: the copy URL is the key, question text is separate | data shapes stand; its search was superseded by 33 |
| 18 | A query's terms split between the topper's name and the question text | active |
| 23 | A paper's shard splits into numbered parts fetched in parallel | active (refined by 27) |
| 25 | Fetch shards only when needed; name copies by hash; interviews one file each | active (point 2 superseded by 33) |
| 26 | A stale shard heals the page once, or says so — never a false zero | active |
| 27 | Shard parts are byte-stable and versioned; the service worker never re-fetches an unchanged one | active |
| 28 | Near-duplicate OCR wordings merge at build time; long questions ship ~250 chars, the rest on demand | active |
| 29 | When the service worker takes control, the page re-requests its shard files through it | active |
| 33 | A search reads a small word index, then only the text its cards need | active |

### Product and identity
| # | Decision | Status |
|---|---|---|
| 19 | Interviews are a separate corpus — whole-file mirror, metadata-only search, no topper linkage | active |
| 20 | Rebrand; the live site no longer names or links upsckata | active |
| 21 | `ocr-pipeline.mjs gemini` runs jobs concurrently | active |
| 22 | A name that collides two real people is disambiguated, e.g. `Name (AIR n)` | active |
| 24 | `og.jpg` stats are patched in place on a schedule, not regenerated | active |
| 34 | A unanimous `rank_N` in a file name fills a missing AIR; the rest go to a human | active |

### Backups and links
| # | Decision | Status |
|---|---|---|
| 30 | A host answering 403 keeps its link but carries an "unavailable" notice | partly overtaken by 31 |
| 31 | VisionIAS's new URLs are substituted at build time from a map | pairing method superseded by 38 |
| 32 | PDFs mirrored into Cloudflare R2, served only when origin is down, every file recorded | active |
| 35 | VisionIAS mirrored first each night; unavailable links become issues | active |
| 36 | Every copy snapshotted on the Internet Archive nightly; ledger committed | active |
| 37 | R2 keeps VisionIAS only; others released once the Archive provably holds identical bytes | active |
| 38 | VisionIAS map built from exact file names, not booklet order | active |

### Content growth
| # | Decision | Status |
|---|---|---|
| 39 | Rules for a bulk re-sweep of coaching sites | active |
| 40 | Optional subjects get their own syllabus; every optional copy OCR'd on its own, Maths included | active |
| 41 | OCR reads a Google Drive folder as one booklet | active |
| 42 | A card reads its own copy's questions from a small file; no search server | **proposed** — prototype on branch `search-server-prototype`, not merged |

## How to write a good decision

Present tense, one line. Then: **Decision** (what), **Why** (the evidence, with measured numbers and a date), **Rejected** (what else was
considered and why not — this is the part future readers need most), **Reverse if** (the condition that would change your mind), and
**Enforced by** (the `INV-n` or test). If you can't name the rejected alternative, you probably haven't made a decision yet.
