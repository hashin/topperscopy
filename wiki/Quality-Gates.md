# Quality gates (`npm run check`)

`tools/check.mjs` is plain Node, no dependencies, no browser, ~2 seconds. It measures **real build output**, so run
`node build.js` first. It prints a table and exits non-zero on any failure. As of the 2026-12-04 build: **40/40 passing**.

```bash
node build.js && npm run check
```

**Every check fails the run.** Earlier versions had a "tracked" status for known-failing rules; it was removed because a rule
that is allowed to fail is a rule nobody reads. If a rule stops being true on purpose, delete it and say why in `docs/DECISIONS.md`.
Each check cites the `INTENT-n` / `DECISION-n` it protects, so a future session can always ask "why is this here" and get an answer.

## Invariants

### Data integrity
| ID | Rule |
|---|---|
| INV-1 | No answer-copy URL points at our own domain (nothing hosted by the site itself) |
| INV-2 | Every copy link is `http(s):` — no `javascript:`/`data:` from a submission |
| INV-3 | A PDF URL appears in exactly one copy |
| INV-4 | Every `[idIndex, page]` ref in every shard resolves (via `cid(url)`) to a copy in `copies.json` |
| INV-14 | `cid(url)` is collision-free over every copy |
| INV-18 | Merging never loses an answer: refs across shards = question rows per copy in `copies.json` |
| INV-19 | VisionIAS URL map is well-formed (old `cdn.visionias.in` → distinct `visionias.in/_public/assets/<sha256>.pdf`) and no moved old URL survives in `copies.json` |
| INV-20 | R2 manifest well-formed: `ok` files have sha256-named keys, no two origins share one; `archived` entries carry `wb` |
| INV-21 | Once serving backups, no public page (`index.html`, `README.md`, `build.js`) still says nothing is re-hosted |
| INV-22 | The manifest never records more than 100 GB in R2 |
| INV-23 | A copy is served from R2/Archive only when its original is recorded `down` |

### Credit and honesty
| ID | Rule |
|---|---|
| INV-5 | upsckata.com is credited in `README.md` (repo-level provenance; not on the live site, DECISION-20) |
| INV-6 | `README.md` doesn't claim an optimisation, data file or engine the code lacks |
| INV-7 | Every `data/` or `dataset/` path that `llms.txt` or `index.html` links is written by the build and not excluded by `deploy.yml` |

### Architecture
| ID | Rule |
|---|---|
| INV-8 | No framework, module or bundler syntax in `assets/app.js` |
| INV-9 | No external `<script>` in `<head>`; `gtag.js` injected after `load` + idle |
| INV-29 | Static pages carry the Analytics tag; `gtag.js` loads only on the live host |
| INV-10 | Every path `build.js` writes is gitignored and untracked |
| INV-11 | `tools/` and source-only data files are excluded from the deploy |
| INV-12 | `#resultmeta` is an `aria-live` region |
| INV-13 | Every interview in `interview-list.json` has its own `data/iv/<id>.json` |
| INV-15 | `shardV`/`shardDV` list every shard part and `-deep` file, and each hash matches the file's bytes |
| INV-16 | A shard part carries no build date |
| INV-17 | Every cut long question has exactly one rest in `-deep`, keyed by app.js's own `fnv(paper\|full text)` |
| INV-24 | The search index holds exactly the words of every question (rebuilt from shard text and compared bucket by bucket); one build stamp; each number's copies match its part row |
| INV-25 | Every optional subject with questions has a syllabus; every topic id exists in `topics.json`; each subject with 40+ questions maps ≥ 75 % |

## Gzip budgets

Source of truth: the `BUDGETS` table at the top of `tools/check.mjs`. Values and rationale: [Search & performance](Search-and-Performance.md).
Boot 450 KB · `app.js` 30 KB · topics 13 KB · index head 12 KB · index rows 80 KB · index bucket 60 KB · copy file 60 KB · deep part 160 KB
· shard parts (gs1 200, gs2 180, gs3 150, gs4 690, essay/other/optional 150) · `pyq.js` 8 KB · PYQ subject 110 KB · interview list 220 KB
· interview transcript 60 KB.

Shard ceilings for gs3/essay/other/optional equal `SHARD_PART_TARGET_KB` (150): past it `build.js` splits the file, so those ceilings are early-warning
thresholds, not the point where a download becomes a problem.

**When a budget goes red**
1. Did the corpus grow (an OCR batch)? Raise the ceiling in the same commit and explain in the comment beside it.
2. Did you add code? For `app.js`, ask whether the feature is worth the bytes (it has been raised only for correctness guards and requested features).
3. Did you change a data shape? Re-measure with `node tools/perf/sizes.mjs`.

## Not machine-checkable but still true

- When the service worker takes control, already-loaded shard files end up in its cache without being re-downloaded (DECISION-29; verified in Chrome with a counting server).
- Search never prints "0 copies" while a needed file is loading (DECISION-6).
- Search semantics: *All words* = every term starts a word in one question or in the topper's name; a lone letter/digit is a whole word; *Exact phrase* = terms side by side in order; case-insensitive; punctuation ignored.

## Responding to a failure

| Failure | Likely cause | Fix |
|---|---|---|
| INV-10 | build writes a new path not in `.gitignore` | add it to `.gitignore` and `GENERATED` in `check.mjs` |
| INV-7 | `llms.txt`/`index.html` links a file the deploy excludes or the build doesn't write | fix the link or the exclusion |
| INV-4 / INV-18 | a dedupe change dropped or orphaned refs | revert the rule; look at the merged pair that lost one |
| INV-24 | tokeniser drift between `build.js` and `app.js`, or a shard changed without rebuilding the index | rebuild; compare `ixTokens()` and `tokens()` |
| INV-25 | new OCR vocabulary not covered by optional-subject keywords | add keywords to `syllabus-optionals.json` |
| INV-21 | wording says "nothing is re-hosted" while serving backups | grep `index.html`, `README.md`, `build.js` text |
| INV-23 | a copy served from backup whose origin isn't `down` | a manifest/ordering bug — don't edit the manifest by hand to silence it |
| BUDGET * | see above | |

If the check is red **before** you changed anything, say so rather than absorbing it into your diff.
