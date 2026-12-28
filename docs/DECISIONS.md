# Decisions — why the code is the way it is

Append-only architecture decision records. The point of each one is not the decision (you can read
that off the code) but **the alternatives that were rejected, and what would make us reverse it.**
Without the reversal trigger, a future session cannot tell a live constraint from a fossil.

**To supersede a decision:** do not edit it. Add a new `DECISION-n` that says
`Supersedes DECISION-m`, and edit the old one's header to `SUPERSEDED by DECISION-n` — nothing else.
The reasoning that turned out to be wrong is the most useful thing in the file.

**Template:**

```
## DECISION-n — one line, in the present tense
*Date · status · cites INTENT-n*
**Decision.** What we do.
**Why.** The reasoning at the time.
**Rejected.** What else was on the table and why it lost.
**Reverse if.** The observation that would make this wrong.
**Enforced by.** The check, or "not checkable".
```

---

## DECISION-1 — Everything stays free, static and backend-less
*2025 (origin) · active · cites INTENT-4*

**Decision.** No server, no database, no accounts, no paid service in the request path. The whole
site is files on a static host; `build.js` generates them with zero runtime dependencies.

**Why.** The project is a non-commercial gift to the aspirant community. A backend means hosting
bills, which means either Hashin subsidises it forever or the site eventually has to monetise the
students it was built to help. Static also means it cannot really go down.

**Rejected.** A small API for search (would make the search problem trivial — see DECISION-7 — but
introduces cost, uptime obligations, and a rate-limiting surface). Firebase/Supabase free tiers
(free until they are not, and they own the data).

**Reverse if.** The dataset grows past the point where a static index can be delivered to a phone —
realistically several times its current size. Not close: the measured target after
`PERF-UX-AUDIT-2026-09-14.md` Phase 5 is 751 KB gzip for a fully searchable corpus.

**Enforced by.** `INV-6` (no blocking third-party script), and the absence of any runtime dependency
in `package.json`.

---

## DECISION-2 — Vanilla ES5-ish JavaScript. No framework, no bundler, no TypeScript.
*2025 (origin) · active · cites INTENT-2, INTENT-4*

**Decision.** `assets/app.js` is one plain script. No build step for the browser.

**Why.** The critical path is the product (INTENT-2). React + ReactDOM is ~40 KB gzipped before a
line of application code, on a connection where 25 KB decides whether the first cards paint. A
bundler also adds a build step between "edit a file" and "see it work", which matters for a project
maintained in occasional sessions.

**Rejected.** React/Preact (bundle cost, no benefit — this UI is a list and a dialog). A bundler for
minification alone (`app.js` is 23.8 KB gzipped as-is; minifying buys maybe 4 KB [2026-12-14 note: measured 12 KB gzip, 30.6 → 18.7 KB with terser; see PERF-PLAN R9] and costs
readability in a file that future sessions must read to understand).

**Reverse if.** `app.js` passes ~40 KB gzipped and the complexity is genuinely structural rather
than accumulated. The September 2026 audit found the real costs were payload and data structure —
**no framework would have prevented a single measured problem.**

**Enforced by.** `INV-5`, `BUDGET-app_js`.

---

## DECISION-3 — Third-party code is lazy, never on the critical path
*2025 (origin) · active · cites INTENT-2*

**Decision.** Fonts are self-hosted and latin-subset. GA loads `async`. pdf.js and Tesseract.js load
from CDN **only when the user opens the Submit analyser** and clicks.

**Why.** Tesseract is ~13 MB. A student browsing copies must never pay for a feature only submitters
use.

**Rejected.** Google Fonts (a third-party connection on the critical path, and no longer even a
shared-cache benefit since browsers partitioned their caches). Self-hosting Tesseract (13 MB in the
repo, for a rarely-used path).

**Reverse if.** GA is dropped entirely, at which point the two `preconnect`s in `<head>` should go too.

**Enforced by.** `INV-6`, `INV-12`.

---

## DECISION-4 — Generated output is never committed; CI regenerates it every deploy
*2026-09 · active · cites INTENT-6*

**Decision.** `data/copies.json`, `data/questions.json`, `toppers.html`, `topper/`, `question/`,
`sitemap*.xml`, `llms.txt`, `dataset/` and friends are gitignored. `.github/workflows/deploy.yml`
runs `node build.js` fresh on every push and deploys the result.

**Why.** These are ~110 MB per build. Committing them grew `.git` without bound and made every diff
unreadable. `index.html` is the one exception — it is tracked *and* rewritten by `build.js`, because
its `<!-- MARKER -->` blocks carry the counts that SEO and the `<noscript>` fallback need.

**Rejected.** Committing the generated files so the repo is servable without a build (readable
diffs and repo size lost). Git LFS (cost, and a clone-time dependency).

**Reverse if.** Never, realistically. Note the trap it creates: **the generated files must exist
locally for the checks to run**, so `node build.js` is a precondition for `npm run check`.

**Enforced by.** `INV-7`, `INV-8`.

---

## DECISION-5 — Copy and question ids must be stable across builds
*2026-09-09 (partial, as a build stamp) → completed 2026-09-14 by `PERF-UX-AUDIT-2026-09-14.md`
Phase 4 / I1 — SUPERSEDED by DECISION-17 (the mechanism: hashed ids are gone, the PDF URL is the key;
the intent — a ref can never point at the wrong copy — is kept, and is now true by construction).*

**Decision.** The id on a copy is the join key between three independently-cached files
(`index.json`, `copies.json`, the question index). It must therefore not change when unrelated data
changes.

**Why.** Ids were positional (`i: i++` in row order). Appending one submission row re-pointed **87 %
of them** — and because the three files are cached separately, a visitor could hold a mismatched set
and see one copy's card with another copy's questions, with "Open PDF · p.N" links to the wrong page
of the wrong PDF. Documented and reproduced as `AUDIT-2026-09-09.md` B1.

**What was done (B1).** A build-id stamp in all three files, and the app refuses to merge across
builds. This makes wrong data impossible but leaves three costs: the two big files must load in
series, a mismatch re-downloads 1.64 MB, and nothing can be cached long.

**Done (Phase 4, I1, 2026-09-14).** Ids are now a hash of the copy URL (copies) or paper+canonical-
text (questions), each with an explicit collision guard, exactly as planned here. The build-id
stamp and every consumer of it (`fetchAtBuild`'s retry, `loadFull`'s drop-and-rebuild branch, T2's
reconcile branches, `sw.js`'s cache-buster branch) are deleted. `DECISION-11` covers what this
actually required beyond the one-line plan above.

**Reverse if.** Nothing. The stamp was a workaround; the hash is the fix, and it's done.

**Enforced by.** `INV-3` (uniqueness). Stability is verified by the repro in the audit's Phase 4
"Verify" block (id churn must be **0** — confirmed, extended to questions and question *text*, and
to a canonical-text-change scenario, not just an appended row).

---

## DECISION-6 — Search must degrade, never lie
*2026-09-14 · active · cites INTENT-3*

**Decision.** While the index is still downloading, the UI must never render a count that implies
"no such question". Topper-name search works from `index.json` alone and must keep working
throughout.

**Why.** Measured: for 2.7 s on 4G (4.5 s on slow 3G) the interface read `0 copies for "federalism"`
— for a corpus containing 162 matching copies. A student reads "0" and leaves. This was judged the
single worst bug on the site, and it is a *wording* bug sitting on top of a payload problem.

**Rejected.** A spinner with no count (loses the topper-name results that are genuinely ready).
Blocking the search box until data lands (worse — it hides a working feature).

**Reverse if.** Never. If a future change makes a partial result set possible, say what is partial.

**Enforced by.** `INV-16` (browser check: must never render "0 copies" mid-load).

---

## DECISION-7 — Search is an inverted index, not a substring scan
*2026-09-14 · SUPERSEDED by DECISION-17 · cites INTENT-1, INTENT-2*

**Decision.** Ship a token-prefix inverted index (dictionary + delta-varint postings) and fetch
question *text* separately, only to display matches.

**Why.** The current design downloads 1.64 MB gzip of question prose so the client can run
`indexOf()` over it. The index that answers the same queries is **292 KB gzip** — measured, not
estimated (`node tools/perf/index-proto.mjs`). The text is needed to *show* ~25 results, not to
*find* them.

**Rejected.** Lunr/FlexSearch/MiniSearch (all build their index at runtime from the same full text,
so they do not reduce the download at all — they add to it). A search API (DECISION-1).
Client-side brotli via WASM (a ~200 KB decoder to save ~900 KB — defensible, but strictly worse than
just shipping less data).

**Known trade-off, accept deliberately.** Today's search is substring: `eral` matches `federalism`.
A token index is prefix: `fed` matches `federalism`, `eral` matches nothing. This is what every
search box a student has used behaves like, and mid-word matching mostly produces noise — but it
**is** a behaviour change, and the audit specifies a fallback path for zero-result queries.

**Reverse if.** `tools/perf/search-parity.mjs` shows real queries losing results that students
actually wanted. Write that script **before** changing the engine.

**Enforced by.** `BUDGET-search` (ceiling ratchets 2050 → 800 KB as this lands).

---

## DECISION-8 — `tools/` is repo-only and never deployed
*2026-09-14 · active · cites INTENT-4*

**Decision.** `tools/perf/` and `tools/check/` are excluded from the site artifact in
`deploy.yml`. `playwright-core` is a **devDependency** and is not installed by CI.

**Why.** The harness measures the site; it is not part of it. CI runs `node build.js` with no
`npm install`, so a devDependency cannot slow or break the deploy.

**Reverse if.** Never. If a check ever needs to run in CI, add a separate workflow — do not publish
the tools.

**Enforced by.** `INV-9`.


## DECISION-9 — A browser measurement is not trusted until it has been shown to fail
*2026-09-14 · active · cites INTENT-2, INTENT-6*

**Decision.** Before a perf/UX measurement is used to justify or verify a change, it must be shown
to produce the FAILING result against the unfixed code. A check that has never failed proves nothing.

**Why.** Implementing Phase 1 produced four separate wrong measurements, three of them for the same
item (P4, "Show more"):

1. An unwarmed, non-interleaved micro-benchmark said to hoist an `Intl.Collator`. Warmed and
   interleaved, that change is **~3x slower**. (Already recorded as audit P6 = NO ACTION.)
2. `showmore.mjs` scrolled with `element.scrollIntoView()` on the very button it then clicked and
   removed. It reported ~785px of drift **identically before and after the fix** — a number
   produced entirely by the instrument.
3. The same test then clicked a button that was off-screen, which no user does.
4. The same test called `window.scrollTo(y)` while the page sets `html { scroll-behavior: smooth }`,
   so every measurement was taken mid-animation. This reported drift of **2,167px and 4,635px** on
   code whose real drift is **0px**.

Chasing (2) and (4) produced two code changes — preserving the Show-more button node, and
`overflow-anchor: none` on `#results` — that were made on false diagnoses. The button-preservation
was kept on its own merits; the `overflow-anchor` rule was **A/B'd and removed**, because with a
correct instrument it made no difference. Shipping it would have been dead CSS justified by a
comment citing a measurement that was wrong.

**The specific traps, all real in this codebase:**
- `html { scroll-behavior: smooth }` — always scroll with `behavior: 'instant'` and wait for
  `scrollY` to stop changing (`settle()` in `tools/perf/showmore.mjs`).
- Deferred scripts run **before** `DOMContentLoaded`, so `waitForSelector` cannot reach the
  pre-boot window. To test it, hold `app.js` in flight with `page.route` (see
  `tools/perf/lost-keystroke.mjs`).
- Node identity (`dataset` tags surviving a re-render) is a far more reliable signal than any
  geometry measurement for "was this appended or rebuilt".
- CLS only manifests where the data is slow enough to arrive — measure it on **3G**, not 4G. An
  earlier version of `INV-17` measured on 4G and passed at CLS 0, while 3G was 0.193.

**Rejected.** Trusting a single measurement because it is large and confident-looking. Every number
in this repo's audit that survived was one that could be made to flip by reverting the fix.

**Reverse if.** Never.

**Enforced by.** Not checkable — it is a rule about how checks are written. The measurement notes
are kept as comments at the top of `tools/perf/showmore.mjs` and `tools/perf/lost-keystroke.mjs`,
where the next person will actually read them.

---

## DECISION-10 — Question text and meta are two independently-loaded promises, not one split file
*2026-09-14 · SUPERSEDED by DECISION-17 · cites INTENT-2, INTENT-3, AUDIT T3*

**Decision.** `qmeta.json` and `qtext.json` (Phase 3/T3) are fetched by two separate functions
(`loadQuestionIndex()` / `loadQuestionText()`) with two separate promises (`qiPromise`/`qtPromise`)
and states (`qiState`/`qtState`), both started from the same trigger (`ensureQI()` now also calls
`ensureQText()`) but resolved independently. The variant table (a copy's own divergent wording)
moved into `qtext.json`, not `qmeta.json` — it's pure text, matched and displayed the same way as
the main question text, so it belongs with the prose it has nothing structurally in common with
meta rows. `sw.js`'s `DATA_HEAVY` regex was extended to also cache `qtext.json` (not just
`qmeta.json`, which is all the audit's own T3 section named) — leaving a ~1.26 MB file on the
default stale-while-revalidate path would re-fetch it over the network on every single visit,
defeating the entire point of the split.

**Why.** The audit's stated goal is that "qmeta.json alone unlocks the syllabus filter, the paper
filter, the question-first view's counts, and Practice question-picking" — a claim that only holds
if code reading `QI` items never assumes `.q` (text) is present just because meta arrived. Two
places did assume exactly that, and would have shipped visible bugs if untouched:
`fillQuestions()` (expanding a copy card) was waiting on `qiPromise` to decide when `qOf(c)` was
safe to call, but `qOf(c)` actually resolves through `QTEXT` — waiting on the wrong promise could
resolve while text was still empty and the card would be stuck on "Loading questions…" forever,
never retried. `nextPracticeQ()` and `questionCard()` read `q.q` directly, which no longer exists
on a qmeta row — left unfixed, Practice would show a blank question with tags and a working answer
list underneath, and the question-first view would show blank card headlines. Both are exactly the
"quiet lie" `DECISION-6` was written to prevent, just in an area `DECISION-6` didn't originally
cover (the question-first view and Practice, not the main copy search).

**Rejected.** Gating all text-dependent UI (Practice, question-first view) on `qtext.json` being
fully loaded, same as before the split, and only shipping the syllabus-filter/paper-filter win. This
was the *simpler and lower-risk* option, and defensible under "no more, no less" scope discipline
— but it silently drops the audit's explicit "Practice question-picking" claim. Chose instead to
let Practice's selection (id pick, streak bump, seen-list update) proceed off `qmeta.json` alone,
showing "Loading question text…" and backfilling that one DOM node in place
(`PENDING_PRACTICE_TXT`) once `qtext.json` resolves — verified with a scratch Playwright script
(not committed) that forces the race by polling "Another question" every 80ms from page load: the
streak bumps and a question is selected (`{"seen":{"GS2":[2517]}}`) tens of picks before `qtext.json`
could plausibly have landed, showing the placeholder, then the real text lands without re-picking.
The question-first view took the more conservative middle path: paper/syllabus filtering and the
*count* work off meta alone (verified: "8,102 questions" and a populated syllabus `<select>` before
any query and before `qtext.json` arrives), but rendering actual question cards still waits on text
— a card with no visible content is a worse failure mode there than in Practice, where tags and the
answer list underneath still give the user something real to look at while the headline backfills.

**Reverse if.** A future session finds the `PENDING_PRACTICE_TXT` single-slot backfill is
insufficient (e.g. a feature request to prefetch/preview multiple questions at once) — at that
point it should become a small queue, not a single pending slot.

**Enforced by.** Not directly checkable as a code rule; verified this session with three scratch
Playwright scripts (see `docs/SESSIONS.md`, not committed) rather than assumed from the audit's
prose, per `DECISION-9`. `INV-16`/`INV-17` (browser-based, `npm run check:all`) still cover the
original copy-search "never show a false zero" case.

---

## DECISION-11 — Question text/variants are id-keyed `Map`s in memory, id-keyed JSON objects on
the wire; variant ids are content-hashed too
*2026-09-14 · SUPERSEDED by DECISION-17 · cites DECISION-5, AUDIT Phase 4/I1*

**Decision.** `data/qtext.json`'s `text` and `variants` are JSON objects keyed by the (now-hashed)
id, not arrays indexed by it. `assets/app.js` parses them into `Map`s (`QTEXT`, `QVAR`, and their
lowercased twins `QTEXTLC`, `QVARLC`), not plain objects — `matchingQids()` scans these `Map`s and
returns `Map`s. Copy-side `variantRef()` in `build.js` now hashes the variant TEXT
(`-stableId('variant|'+text, ...)`), with the same collision guard as copy/question ids, replacing
the previous push-order `-(variants.push(t))` scheme.

**Why.** Three things, found implementing `DECISION-5`'s plan, none named in the audit's I1 section:

1. **qtext.json was still an array-by-id.** T3 (same session, landed just before this phase) built
   `qtext.json` as `text: [t0, t1, ...]`, indexed directly by question id — correct only because
   ids were `0..8101`. The audit's proposed hash id (~32-bit, up to ~4.29 billion) turns
   `QTEXT[qq.i] = text` and `new Uint8Array(QTEXTLC.length)` into an attempt to allocate a multi-GB
   structure on the first search — an immediate crash, not a subtle bug. T3 and this audit item
   were scoped in the same session before either was reconciled against the other.
2. **Variant ids had the identical id-drift problem I1 exists to remove.** `variantRef()`'s ids were
   a fresh push-order counter every build — build-local, not content-derived. A copy's own
   divergent-wording reference could resolve to the wrong text across a build skew between its
   `copies.json` and `qtext.json` (both cached independently) — the exact bug class this whole
   phase exists to eliminate, just relocated onto the variant id instead of the main qid.
3. **A plain object keyed by large sparse integers is measurably slow to scan.** A warmed,
   interleaved Node benchmark against the real corpus (8,102 entries, not synthetic data) — because
   an unmeasured assumption here is exactly what `DECISION-9` exists to prevent — showed
   `matchingQids()`'s per-keystroke scan costing **0.98 ms** on the old position-indexed
   `Uint8Array`, **3.6 ms** (+264%) on a plain object with the same ~8k entries keyed by hash id
   (`for...in`), and **1.0 ms** (+1–7%, noise-level) on a `Map` scanned with `.forEach`. `Map` was
   the only option that didn't trade the correctness fix for a real, felt regression.

**Rejected.**
- *Keep qtext.json's array shape, defer question-id hashing to a later phase.* Reintroduces a
  second id namespace (build-local array position vs. stable hash) exactly where `DECISION-5`
  wants one clean scheme, and Phase 5's index keys off question ids too — deferring only moves the
  same work later with more to reconcile by then.
- *`Object.keys()` + indexed loop instead of `for...in`.* Measured: 2.6–2.8 ms, a real improvement
  over plain `for...in` but still +170% over the array baseline — not good enough given `Map` gets
  to parity for the same amount of code change.
- *Leave variant ids build-local, accept the residual risk.* Rejected because it's the same bug
  I1 exists to fix, just smaller in blast radius (only a copy's own divergent rows) — "mostly
  fixed, with one deliberately-kept exception" is a worse design than "fixed," and the fix
  (hash the variant text) costs nothing extra once `stableId()` already exists.
- *Fork a legacy id scheme to keep `data/questions.json` alive for a stale pre-T3 `app.js`.*
  Covered separately — see `docs/SESSIONS.md`'s Phase 4 entry. Deleted instead; `ocr-pipeline.mjs`'s
  `audit-paper` (its one real internal consumer) now reads `qmeta.json`+`qtext.json` directly.

**Reverse if.** Phase 5's inverted index replaces `qtext.json`'s role entirely with a purpose-built
compact format (`qindex.bin`) — at that point this decision's `Map`-vs-object tradeoff may no
longer apply to whatever replaces it, but the *reason* (measure before trusting a data-structure
choice under load) still does.

**Enforced by.** Not a static check — verified this session (not committed): id-churn = 0 for
copies, questions, and question text across both an appended row and a canonical-text-change
scenario; the collision guard's retry-and-resolve path and its fail-loudly path both exercised
directly; 10 real copies / 89 rendered question rows cross-checked against raw `copies.json`+
`qtext.json` data with zero mismatches (the actual AUDIT-2026-09-09 B1 failure mode, checked
directly rather than inferred from id uniqueness alone); the warmed micro-benchmark above,
re-confirmed in-browser after the `Map` fix landed. `BUDGET-search`'s ceiling in
`tools/check/budget.json` carries the real, measured byte cost of id-keyed storage (+330.3 KB,
+19.1% over Phase 3) — reported honestly rather than optimized away, since Phase 5 is where
payload compactness is in scope, not here.

---

## DECISION-12 — `qindex.bin` indexes variants too; postings use local positions; qtext.json
drops out of the search-gating budget; "superset" only holds for exact-phrase pre-verification
*2026-09-14 · SUPERSEDED by DECISION-17 · cites DECISION-7, DECISION-9, PERF-UX-AUDIT-2026-09-14.md Phase 5/E1*

**Decision.** Four things not settled by the audit's E1 section or its Phase-4 addendum:

1. `writeQIndex()` indexes every variant (a copy's own wording the deduped question doesn't
   faithfully contain — 3,103 of them) alongside the 8,102 canonical questions, not canonical
   questions alone. Local positions `0..qCount-1` are canonical questions (qmeta.json's own
   order); `qCount..qCount+vCount-1` are variants, sorted by numeric id ascending for a
   deterministic build. The translation table's sign is implicit in which half a position falls
   in — no extra bit needed.
2. Postings reference the local position (per the addendum's own fix), and the translation
   table is one `uint32` per position, unsigned, in that same two-part order.
3. `data/qtext.json` is removed from `BUDGET-search`'s file list and `tools/perf/sizes.mjs`'s
   `SEARCH_GATING` — the index is what answers a query now; text only renders the snippet and
   arrives after.
4. The audit's Verify section says the new engine must return "a superset for prefix queries."
   Measured (`tools/perf/search-parity.mjs`), that's backwards for mode `'all'`: every token
   that starts with prefix P also *contains* P as a substring, so NEW is always a *subset* of
   OLD there — OLD is the noisier engine (DECISION-7 already says this: "eral matches nothing"
   is a subset relationship, not a superset one). The one place "superset" is actually correct
   is an exact-phrase query's *unverified* AND-candidate set, shown before qtext.json has landed
   (labelled "phrase not yet checked") — that candidate set is provably a superset of the final,
   text-verified answer, and collapses to exact equality once verification runs.

**Why.**

1. Today's substring scan matches against both `QTEXTLC` and `QVARLC` — dropping variants from
   the index would silently stop matching those ~3.1k copies' own divergent wording (an
   Essay quote set, a GS4 case study's specific sub-question) the moment the query didn't
   happen to also hit their group's canonical text, and the only way it would ever come back is
   the *fallback-on-zero-total-results* path, which wouldn't fire when other canonical
   questions still matched the same query. `tools/perf/search-parity.mjs` — built to catch
   exactly this class of silent loss (DECISION-9) — is what confirms this isn't happening.
2. Measured, not assumed: this costs real bytes. `qindex.bin` is 475.2 KB gzip production
   (629.9 KB raw, 14,779 tokens), not the addendum's 327.7 KB canonical-only re-measurement —
   postings grew from 255.6 KB to 388.6 KB gzip because variant texts are exactly the
   long, divergent, low-token-reuse strings (GS4 "three quotations" sets, Essay topics) that
   compress worst as postings, and the translation table grew from 31.7 to 43.8 KB gzip
   proportional to the extra ~3.1k positions.
3. With the index gating the answer instead of the text, `qtext.json`'s ~1.4 MB gzip genuinely
   no longer sits on the critical path to "how many copies, which ones" — keeping it in the
   budget would report a number nothing in the running app actually waits on, the same category
   of stale-input mistake `docs/MEMORY.md` exists to prevent.
4. Point 4 was checked by proof, not vibes: for a single term, `NEW_docs ⊆ {docs containing that
   term's completion word} ⊆ {docs containing the term as any substring} = OLD_docs`, and AND
   composes subsets into subsets. `search-parity.mjs`'s first version treated *any* OLD-only id
   as a failure and reported 72/210 queries "regressing" — all 72 turned out to be exactly this
   subset relationship (or, for phrase queries, a substring straddling a token boundary the same
   way "estate" contains "state" — "this achievement" contains the literal substring "is a"
   without either word being a real token there). Re-checked by testing whether the term(s)
   genuinely tokenize as real words/adjacent-sequences in the specific lost document, not just
   diffing id sets: 0 unexplained regressions across 210 real queries.

**Rejected.**
- *Canonical questions only, matching the addendum's one measurement.* Cheaper (327.7 KB vs
  475.2 KB) but a real, silent correctness regression for ~3,103 copies — rejected for the same
  reason DECISION-11 rejected "mostly fixed, with one deliberately-kept exception."
- *Keep qtext.json in the search budget as a conservative superset.* Defensible as "what a
  fully-rendered search needs," but the budget's own stated purpose is "everything that must
  land before a text query can be answered" — qtext.json no longer gates that answer, so
  including it reports a number that doesn't describe the running app, which is precisely what
  `docs/MEMORY.md`'s founding incidents (a stale README, a stale CLAUDE.md figure) warn against.
- *Force the audit's "superset" wording to hold by weakening the new engine's precision (e.g.
  also union in raw substring hits for short/common terms).* Would reintroduce exactly the
  noise DECISION-7 accepted removing, to make a Verify-step assertion true that measurement
  shows was never correct as stated for that case.

**Reverse if.** A future corpus makes variant text a much larger share of total content (right
now variants are a bounded, submission-shaped minority) — at that point canonical-only indexing
with variants left to the substring fallback might be worth revisiting on its own numbers, not
this session's.

**Enforced by.** `tools/perf/search-parity.mjs` (0/210 unexplained regressions, re-run any time
the engine or the corpus changes materially); `BUDGET-search` in `tools/check/budget.json`
(ceiling ratcheted to the real 1132.0 KB, not the un-measured 751/800 KB projection); the size
comment in `tools/check/budget.json`'s `"search"` bucket carries the full measured breakdown.

---

## DECISION-13 — R1's card reuse preserves real open state, not a recomputed default; R3's URL
sync reads "was empty" fresh, never caches it
*2026-09-14 · point 1 SUPERSEDED by DECISION-14, then by DECISION-17 (the keyed card reconciliation
it governed is gone); point 2 active, unchanged · cites DECISION-9, PERF-UX-AUDIT-2026-09-14.md Phase 6/R1, R3*

**Decision.** Two rules, both found necessary by testing rather than stated in the audit:

1. `getCard()` (R1) never recomputes a card's open/closed state from `copyCard()`'s own
   auto-open-on-match heuristic once that card has been rendered once. A rebuilt card (content
   changed, id unchanged) carries forward the reused element's actual current `.open` — via a new
   `forceOpen` parameter on `copyCard()` that overrides the heuristic outright, not one that only
   forces it *open* — so a user's manual close is respected exactly as much as a manual open.
   `cardSig()` (the fingerprint that decides whether a card needs rebuilding at all) returns a
   constant for stub and link-only cards specifically, because neither of `copyCard()`'s branches
   for those two shapes applies `forceOpen` — they predate it, and their rendered output never
   depends on the query anyway — so routing them through the query-dependent signature would
   force a pointless rebuild every keystroke that silently reverts them to closed.
2. `syncUrl()` (R3) determines whether the query was previously empty by reading
   `location.search` fresh on every call (`!u.searchParams.get('q')` against the URL as it
   currently stands), never from a module-level flag updated only inside the "URL actually
   changed" branch.

**Why.**

1. Manually testing R1 (not in the audit's own Verify block, which only checks long-task
   duration) found that a card the user had expanded closed itself on the very next keystroke:
   `wireBrowse()`'s input handler calls `renderBrowse()` with no `reopen` list, and every
   pre-R1 render recomputed `openIt` from scratch, discarding the user's own toggle. This is
   exactly `INTENT-3` ("no lost keystrokes… feel smooth"), just not a millisecond number — the
   kind of defect DECISION-9's discipline (measure before trusting a diagnosis, but also don't
   assume a fix's *only* value is the number in the audit) is written to surface. The first
   implementation only forced cards *open* when reused (matching `reopen`'s historical, open-only
   semantics) — verified against a link-only card specifically (which the R2 work happened to
   surface first, see "Phase 6 landed"): with `cardSig()` not yet special-casing stub/link cards,
   every keystroke rebuilt them via `copyCard()`, whose stub/link branches never read
   `forceOpen` at all, so a manually-opened link-only card silently closed on the next keystroke —
   the identical bug R1 exists to fix, reintroduced for one card shape by R1's own first draft.
2. `tools/perf/history.mjs` (built to verify R3, per DECISION-9) caught this directly: type a
   query (`pushState`, since the URL was empty), switch tabs and back (replaceState only, no
   effect on the query param), press Back (pops the one `pushState` entry — URL and app state
   both correctly revert to empty), then type a **second** query. The first implementation cached
   "was empty" in a module var, updated only when `syncUrl()`'s own "did the URL actually change"
   branch ran — but the Back navigation's `popstate` handler calls `syncUrl()` too, and at that
   point the URL is *already* back to empty, so that call takes the early-return path and never
   touches the cached flag. The flag stayed `false` from the first query, so the second query's
   first keystroke incorrectly used `replaceState` instead of `pushState` — collapsing what should
   have been a second, independent history entry into the same one the first Back had already
   consumed. A second Back on the second search then fell off the app's own history stack
   entirely, landing on `about:blank`. Reading fresh from `location.search` removes the cache
   altogether: correctness follows from the URL, which is always authoritative, instead of from
   keeping a second copy of the same fact in sync with it by hand.

**Rejected.**
- *R1: only ever force cards open, never force them closed (mirroring `reopen`'s pre-existing
  semantics).* This is what the first draft did — rejected once the manual test above showed a
  user's own close was just as important to preserve as their open, and doing so costs nothing
  extra (the reused element's `.open` is already known).
- *R1: give stub/link-only cards a real signature and just accept they rebuild every keystroke.*
  Simpler, but reintroduces the exact bug class this item exists to remove for a whole card shape
  — rejected for the same reason DECISION-11 rejected "mostly fixed, with one deliberately-kept
  exception."
- *R3: keep the cached flag but also update it inside `applyUrlToState()`/the popstate handler.*
  Works, but requires every future code path that can change the URL out from under `syncUrl()`
  to remember to keep the cache honest — a second place to get it right, for no benefit over
  reading the one authoritative source (the URL itself) directly.

**Reverse if.** Never, for either half — both are the direct fix for a reproduced bug, not a
style preference.

**Enforced by.** Not statically checkable. R1: verified manually (expand a card, type further
keystrokes, open/closed state survives; a link-only card specifically, before and after the
`cardSig()` fix; the Phase-5 placeholder-backfill interaction with `data/qtext.json` held via
`page.route` and released, confirming no duplicate card and no lost open state). R3:
`tools/perf/history.mjs` (new, committed) — 6/6 checks, including the specific two-Back sequence
that reproduced the `about:blank` bug; re-run any time `syncUrl()`/`applyUrlToState()` change.

---

## DECISION-14 — Four bugs found in a pre-merge review of the Phases 2–6 PR, fixed in the same
commit: a card's raw `.open` isn't "the user chose this"; `LAST_QSCORE`'s sign convention;
Practice's stuck loading state; Back navigation desyncing Browse from the URL across a tab switch
*2026-09-14 · SUPERSEDED by DECISION-17 · cites DECISION-9, DECISION-13, PERF-UX-AUDIT-2026-09-14.md
Phase 6*

**Decision.** Before merging the branch carrying Phases 2–6 into `main`, a genuinely independent
multi-angle review (8 finder angles, `code-review` skill at `high` effort, run against the full
`main...HEAD` diff) surfaced four real, reproducible bugs — three in this session's own R1/R3
work, one in Phase 5's already-merged-to-this-branch scoring code. All four were verified by
direct reproduction (not just source-reading) and fixed in the same commit as the review.

1. **`getCard()`'s `forceOpen` used a card's raw `.open` reading as "the user's real choice,"
   but a card that was simply rendered closed because there was no query yet is not a choice —
   it is `copyCard()`'s own prior default, indistinguishable from a manual close by inspecting
   `.open` alone.** Fixed with an explicit `tcTouched` flag, set only inside `copyCard()`'s
   summary click handler (a real user interaction), and checked by `getCard()` instead of the
   raw `.open` value: `forceOpen` is now only ever set from a *touched* element's state.
2. **`matchingQidsIndexed()` stored `LAST_QSCORE` keyed by `idxIdOf()`'s raw signed id (negative
   for a variant), but every reader (`filteredCopies()`, and `qhit.q`/`qhit.v` from the same
   function) uses a positive-normalized key** — so a query whose only match was a copy's own
   variant wording scored 0 under "Best match," indistinguishable from a non-match. Fixed by
   normalizing the write side to `Math.abs(idxIdOf(idx, p))`.
3. **`loadQuestionIndex()`'s completion handler dropped the paired `renderPractice()` call
   `loadFull()`'s analogous handler still has**, leaving the Practice dialog stuck on "Loading
   questions…" once `qmeta.json` landed, since `nextPracticeQ()`'s own early-return path never
   retries on its own. Fixed by restoring the pair.
4. **The `popstate` listener only resyncs `state.q`/`paper`/`syl` while `state.view === 'browse'`**
   (DECISION-13's own R3 work), so a Back navigation that lands while the user is on a different
   tab is silently missed — switching back to Browse then shows stale results with no visible
   connection to what the URL says. Fixed in `setView()`: compare the URL's q/paper/syl against
   in-memory state whenever arriving at Browse, and only resync (via `applyUrlToState()`) when
   they actually disagree — calling `applyUrlToState()` unconditionally on every tab switch was
   rejected (see below) because it also resets `state.shown`, which would silently discard a
   legitimate "Show more" expansion on every ordinary Browse→About→Browse click.

**Why.** All four were found by an agent-driven review specifically instructed to verify
candidates by reproduction, not by trusting a plausible-sounding trace — and #1 in particular
*looked* correct from source alone (a manual test of the exact scenario named in DECISION-13's
own "Enforced by" section — expand a card, type further, state survives — passed both before and
after this fix, because that test never exercised a card that had *never* been touched becoming a
*new* match, only cards already known to be name-hits or already-matching). This is the same
lesson DECISION-9 exists to generalize: a test that passes proves the scenario it covers, not the
scenario it was meant to stand in for. Root cause for #1 and #4 both: state (`.open`, `state.q`)
was read as if it always meant "chosen by the user," when large parts of this codebase set it
programmatically too — the fix in both cases is to track *provenance* (was this a real user
action) rather than trust the current value's shape alone.

**Rejected.**
- *#1: keep `forceOpen = existing.open` but add an extra check for `nameHit`/other heuristics to
  guess when a card "should" have auto-opened.* Fragile and gets more special-cased with every
  new match type; a real touched/untouched distinction is the general fix.
- *#4: call `applyUrlToState()` unconditionally whenever `setView('browse')` runs.* Simpler, but
  verified live to reset `state.shown` (discarding "Show more" pagination) on every ordinary tab
  switch, not just the Back-navigation-elsewhere case it needs to fix — rejected once measured,
  not assumed safe.
- *#4: make `popstate` resync regardless of `state.view`.* Would fix the specific bug but
  re-renders `#results` while the user is looking at a different tab, for no visible benefit —
  the targeted comparison in `setView()` only does the (cheap) work when it's actually needed.
- *Leave any of the four as "documented, not fixed."* Considered for all four, applied to the
  four lower-severity/pre-existing findings from the same review (see the review's own report:
  the `FALLBACK_USED` scoring gap, name-hit vs. text-match ranking, a `DB` null-deref race in
  `boot()`, and the `INV-16` false-zero window before `qtext.json` loads) — all real, but each
  either degrades gracefully, is a product judgment call, self-heals, or needs more design work
  than a pre-merge review pass should absorb without its own dedicated scrutiny. The four fixed
  here were fixed because they are contained, freshly-understood (three are this session's own
  code), and user-visibly wrong in ordinary use, not edge cases.

**Reverse if.** Never, for the four fixes. The four *deferred* findings are candidates for a
future phase; revisit them with the same review discipline (reproduce before fixing) rather than
patching from the trace alone.

**Enforced by.** Not statically checkable — all four verified by direct reproduction with
throwaway Playwright scripts (not committed) before and after each fix: #1 via console-traced
`getCard()`/`copyCard()` calls against a real content match on a never-touched card; #2 via
`tools/perf/search-parity.mjs` (still 0/210 unexplained regressions after the fix); #3 read from
source (low-risk, mirrors the already-tested `loadFull()` pattern exactly); #4 via the literal
search→About→Back→Browse sequence, plus a no-regression check that plain tab-switching leaves
"Show more" pagination untouched. `npm run check:all` (24/24 enforced) and
`tools/perf/history.mjs` (6/6) re-run clean after all four fixes landed together.

---

## DECISION-15 — The four findings DECISION-14 deferred are fixed: fallback searches now score,
name matches outrank text matches, `boot()`'s `DB` race is closed, and the last `INV-16` gap
(substring fallback before `qtext.json` loads) is covered
*2026-09-14 · SUPERSEDED by DECISION-17 · cites DECISION-6, DECISION-7, DECISION-9, DECISION-14*

**Decision.** All four findings DECISION-14 deferred are fixed, each verified by direct
reproduction before and after (not from the trace alone — the same discipline DECISION-14 itself
asked for on revisit):

1. **The substring-fallback path (`matchingQidsSubstring`, DECISION-7) never populated
   `LAST_QSCORE`, so every fallback-triggered search tied at score 0 under "Best match."** New
   `scoreFallbackMatches(hitMaps, expansions, N)` reuses the `expansions` array `matchingQidsIndexed()`
   already computed — its per-term document frequency is still meaningful even when the index
   itself found no candidates — for a flat idf-sum score applied to every fallback match. A term
   the index has never seen (`df=0`) scores maximally rare, which is the right call: the fallback
   exists precisely for text the index can't describe. Matches from one fallback query still tie
   with each other (the substring scan has no way to rank within its own results); this only stops
   them tying with "no match" too, and stops them being invisible when mixed with real name-hit
   or indexed-match scores in the same render.
2. **`filteredCopies()` never assigned a score to `nameHit` copies, so an exact topper-name match
   always ranked behind any copy with a nonzero in-text score under "Best match."** New
   `NAME_HIT_SCORE` constant (`1e6`, declared with the other module constants — far above any
   realistic idf-sum, worst case ~9.3 per term) is used as `nameHit` copies' score instead of 0.
   Name hits now always sort first under "Best match"; among themselves they still tie and fall
   through to the year/AIR order, same as before.
3. **`boot()` could call `ensureFull()` (and thus `loadFull()`, which unconditionally dereferences
   `DB.copies`) before `DB` was assigned by `boot()`'s own `index.json`/`toppers.json`/
   `optionals.json` fetch**, on a fast repeat visit where `copies.json` resolves from the
   service-worker cache before those three do. New `dbReadyPromise`, assigned synchronously at the
   top of `boot()` — before the `?q=`/`?syl=` handling that can call `ensureFull()`/`ensureQI()` —
   holds that fetch chain; `loadFull()` now does `Promise.all([dbReadyPromise, copiesJson])`
   before touching `DB`, instead of assuming it already exists.
4. **The `!acc.size` branch of `matchingQidsIndexed()` — the index found zero prefix candidates —
   returned empty maps outright when `QTEXTLC` hadn't loaded yet, instead of signalling that the
   substring fallback (which needs that same text) simply hadn't had a chance to run.** This read
   to `renderBrowse()` as a CONFIRMED zero, printing "0 copies for X" for a query the fallback
   might yet answer — the exact bug `INV-16`/DECISION-6 exist to prevent, in a window that check
   (and the earlier E1/DECISION-12 work) never covered. New `SUBSTRING_PENDING` flag (same pattern
   as `FALLBACK_USED`/`PHRASE_PENDING`, reset alongside them), read into `renderBrowse()`'s
   `loading` computation, so this specific window now shows "Searching inside N copies…" instead.

**Why.** All four were exactly as DECISION-14 described them: real, but each needing either a
scoring design (#1, #2) or a careful ordering fix (#3) or a new pending-flag (#4) rather than a
quick patch — the reason they were deferred rather than folded into the original pre-merge pass.
Fixing them properly, on their own, with room to verify each by reproduction rather than by
re-reading the same trace that found them, is exactly the "future phase, same review discipline"
DECISION-14's own "Reverse if" asked for.

**Rejected.**
- *#1: score fallback matches per-document somehow (e.g. count of matched terms actually present
  in that document's text).* The substring scan (`matchingQidsSubstring`) doesn't retain
  per-document term-match detail, only a yes/no hit — recovering it would mean re-scanning each
  matched document's text a second time, real cost for a rarely-hit path (DECISION-7's fallback is
  already the last resort). The flat idf-sum is free (the data is already in hand) and correctly
  ranks a fallback match above "no match," which is the actual bug being fixed.
- *#2: derive `NAME_HIT_SCORE` from something proportional to match quality (e.g. exact full-name
  match vs. a partial one).* `matchName()` is a simple all-terms-substring check with no notion of
  "how exact," and building one just for ranking weight is more machinery than the actual need —
  a name match should simply win, not be finely graded against other name matches.
- *#3: guard every `DB.copies` access with a null check instead of fixing the ordering.* Papers
  over the actual bug (a promise race) with defensive checks at every call site, and a null check
  can't tell "not loaded yet" from "loaded, this copy is legitimately gone" — the ordering fix
  removes the race rather than working around its symptom, in keeping with DECISION-14's own
  "track provenance" lesson.
- *#4: give `SUBSTRING_PENDING` a distinct resultmeta suffix (like `FALLBACK_USED`'s "no word
  match" label or `PHRASE_PENDING`'s "phrase not yet checked").* Unnecessary — the flag only
  needs to feed `loading`, and the existing "Searching inside N copies…" / "· still scanning
  inside the copies…" messaging already covers every case `loading` is true, including this one.
  A distinct label would explain nothing a student needs to act on differently.

**Reverse if.** Never — these are direct fixes for reproduced bugs DECISION-14 already
established were real, not style preferences up for revisiting.

**Enforced by.** Not statically checkable — verified by direct reproduction with throwaway
Playwright scripts (not committed): #1 confirmed via a temporary debug log of `LAST_QSCORE`'s
contents after a fallback query (score 9.32, matching the expected max-rarity idf for a term with
zero index document-frequency; removed before commit); #2 confirmed live (searching "ram" surfaces
name-matching toppers in the first 3 results, ahead of coincidental text matches); #3 confirmed by
reproducing the exact race — holding `data/index.json` in flight while `data/copies.json` resolves
immediately reproduces a **second, wasted fetch of `copies.json`** on the pre-fix code (the silent
crash-and-retry signature: `loadFull()`'s own `.catch()` swallows the `TypeError` on `DB.copies`,
setting `fullState='error'` and `fullPromise=null`, so `scheduleFull()`'s later idle callback
re-fetches from scratch) — and confirmed gone (single fetch) on the fixed code, same reproduction;
#4 confirmed via `data/qtext.json` held in flight (resultmeta reads "Searching inside N copies…",
not a confirmed zero) then released (resolves correctly to the fallback's real count and "no word
match" label). `tools/perf/search-parity.mjs` (0/210 unexplained regressions) and
`tools/perf/history.mjs` (6/6) re-run clean; `npm run check:all` 24/24 enforced.

---

## DECISION-16 — DECISION-15's #4 fix (`SUBSTRING_PENDING`) only covered "All words" mode; "Exact
phrase" mode had the identical false-zero window, unfixed
*2026-09-15 · SUPERSEDED by DECISION-17 · cites DECISION-6, DECISION-14, DECISION-15*

**Decision.** Pre-merge review of PR #6 (the branch carrying DECISION-15's four fixes) found one
more real, reproducible bug in `matchingQidsIndexed()`: the `mode === 'exact'` branch has its own
"index found nothing, fallback scan needs `QTEXTLC` and it hasn't loaded yet" case, and unlike the
`else if (!acc.size)` branch a few lines below it (DECISION-15's #4), it did not set
`SUBSTRING_PENDING` — it fell straight through to `return signedMapsFromPositions(idx, acc)` with
`acc` still empty, which `renderBrowse()` reads as a **confirmed** zero. Fixed by adding the same
check DECISION-15's #4 uses, guarded on `!verified.size` (true exactly when `acc.forEach` above
matched nothing — either because `acc` started empty, or because a nonempty `acc` verified against
text and came up empty; the `acc.size && !QTEXT` guard two lines above already returns early via
`PHRASE_PENDING` for the one case where `QTEXTLC` could be null with a nonempty `acc`, so by the
time execution reaches `!verified.size`, `QTEXTLC` being falsy only ever means `acc` was empty from
the start):

```js
if (!verified.size) { SUBSTRING_PENDING = true; return { q: new Map(), v: new Map() }; }
```

placed right after the existing `if (!verified.size && QTEXTLC) { … fallback … }` check, so it only
fires when that check's `QTEXTLC` condition was the reason it didn't run.

**Why.** DECISION-15's own "Enforced by" section for #4 says it was "confirmed via `data/qtext.json`
held in flight" — but that reproduction (like the fix itself) only exercised the default "All
words" mode. Verified directly with a throwaway Playwright script (`tools/perf/_lib.mjs`'s
`serve()`/`openPage()`, `page.context().route('**/data/qtext.json', …)` held via an unresolved
route, never fulfilled until the test explicitly continues it): typing a query with one term not a
prefix of any indexed token (`"zzzqxvvzyzzqx federalism"`) in "All words" mode correctly shows
"Searching inside 9,082 copies…" while `qtext.json` is held; switching to "Exact phrase" mode and
typing the same query showed **`"0 copies for "zzzqxvvzyzzqx federalism""`** — a confirmed
false zero, identical in kind to the bug DECISION-6/INV-16 exist to prevent and DECISION-15's #4
was written to close the last gap of. After the fix, the same script shows "Searching inside 9,082
copies…" in exact mode too, while held, and resolves correctly once `qtext.json` is released. This
is the same lesson DECISION-9/DECISION-14/DECISION-15 keep re-teaching: a fix verified by
reproducing *one* path (here, one of two search modes) does not prove the sibling path is also
fixed, even when the code sits three lines away and looks like it should be symmetric.

**Rejected.**
- *Make `mode === 'exact'` fall through into the shared `else if (!acc.size)` branch instead of
  duplicating the check.* The two branches compute different things before reaching this point
  (`verified` vs raw `acc`) and merging them would need restructuring the whole `if/else if`, for a
  three-line duplication that is already commented as deliberately mirroring its sibling — not
  worth the churn for a bugfix commit.
- *Broaden the condition to `else if (!verified.size && !QTEXTLC)` for explicitness.* Logically
  identical (by the time this line runs, `!verified.size` already implies `!QTEXTLC` — the `if`
  right above it would have returned otherwise) but adds a redundant check a reader has to verify
  is actually redundant; the comment explains the invariant instead.

**Reverse if.** Never — direct fix for a reproduced bug, same class as DECISION-15's #4.

**Enforced by.** Not statically checkable — verified by direct reproduction (throwaway Playwright
script, not committed): exact-mode query with `data/qtext.json` held via `page.route`, before the
fix showed a confirmed "0 copies" string, after the fix shows "Searching inside N copies…" and
resolves correctly on release. Control run in "All words" mode (unaffected by this bug) confirmed
unchanged. `tools/perf/search-parity.mjs` (0/210 unexplained regressions) and
`tools/perf/history.mjs` (6/6) re-run clean after the fix; `npm run check:all` 24/24 enforced,
`BUDGET-app_js` 35.2 KB / ceiling 36 KB (no ceiling change needed).

---

## DECISION-17 — Two data shapes, one search engine: the copy URL is the key, question text is
plain per-paper shards, and search is `indexOf` over the loaded shards
*2026-09-15 · search mechanism and idle prefetch SUPERSEDED by DECISION-33; the two data shapes stand · supersedes DECISION-5 (mechanism), DECISION-7, DECISION-10, DECISION-11,
DECISION-12, DECISION-13 (point 1), DECISION-14, DECISION-15, DECISION-16 · cites INTENT-1, INTENT-2,
INTENT-3, INTENT-6, INTENT-8*

**Decision.** The site serves two kinds of data file and nothing else:

1. `data/copies.json` — every copy (searchable GS/Essay, link-only, and optional-subject with the
   subject as its paper), grouped by topper, with AIR / year / marks resolved at build time. A copy
   row is `[paper, source, url, questions, linkOnly, note?]`. **The PDF URL is the copy's key.**
   There is no id: nothing to mint, hash, guard or reconcile.
2. `data/questions-<paper>.json`, one per paper (`gs1 gs2 gs3 gs4 essay other optional`) — deduped
   question text, each with the copies and pages that answer it as `[urlIndex, page]` into the
   shard's own URL table, plus syllabus node ids, marks and words. A second array, `fragments`,
   holds rows that are real parts of a copy but not questions in their own right (GS4 case-study
   sub-parts, orphan "(b)" rows) — searchable and shown on the copy's card, but no question page,
   Questions-view entry or Practice slot, exactly the rule `writeQuestions()` always applied.

Dedupe is a containment merge: bucket by paper + the first 60 normalised characters; inside a
bucket, longest text first, a text that is a substring of an already-kept text merges into it
and its refs move over — unless the longer text carries on with another numbered question right
after it (an essay test's topic list is not a longer version of one topic). Every ref survives:
28,257 in, 28,257 out. There is no variant table; a distinct wording is a distinct question.

The client boots from `copies.json` alone (browse + topper-name search work immediately), then
prefetches every shard on idle (later on a 2G / Save-Data connection, but never skipped) and at
once on search focus, first keystroke, card expand, Questions view or Practice. A text query is
`indexOf` per term over every question in every loaded shard the paper filter allows; "Exact
phrase" tests the joined query. A shard ref whose URL is not in `copies.json` is dropped when the
shard is indexed. While a needed shard is still downloading, `#resultmeta` says "Searching inside
N copies…" and never prints a zero — DECISION-6 is now one boolean, not three flags. "Best match"
scores a name hit as a large constant, otherwise the number of matched questions in the copy,
plus 0.5 when one of them contains the whole phrase. Rendering rebuilds the first `state.shown`
cards on every change and re-opens the ones that were open. `sw.js` is one stale-while-revalidate
strategy for every same-origin GET, with the shell and `copies.json` precached.

Deleted: `index.json`, `toppers.json`, `qmeta.json`, `qtext.json`, `qindex.bin`, the variant
table, `stableId()` and its collision guard, the five per-file load state machines, the
inverted-index reader and its prefix expansion, idf/BM25-lite scoring, the substring fallback and
its three pending flags, stubs, `CARDMAP`/`cardSig`/`getCard`/`tcTouched`/`reconcileBrowseList`,
`tools/perf/`, `tools/check/` and the `playwright-core` devDependency. `optionals.json` is no longer
served — the app reads copies.json.

**Why.** Hashin, 2026-09-15 (INTENT-8): "I genuinely suspect that we have overengineered many
stuff through the periodic audits… I want to be able to completely read and understand this
code." The audit had optimised the wrong number. It minimised *bytes before a count can be shown*
and shipped five independently-cached files — plus DECISION-13 through DECISION-16, all bug-fixes
to the machinery that kept those five files from lying to each other. The number a student feels
is *bytes before a complete result is on screen*, and there the old design was worse:

| | before (gzip) | after (gzip) |
|---|---:|---:|
| boot data | 89 KB, but only 1,063 of 9,117 copies; the rest arrived later as stubs | 184 KB, every copy, every topper name searchable |
| full result for a text query | 487 + 171 + 491 + 1,449 = 2,598 KB across four files | one shard: GS1 177 · GS2 162 · GS3 107 · GS4 601 · Essay 23 · Other 26 · Optional 7; all seven 1,102 KB |
| search engine | inverted index + prefix expansion + BM25-lite + substring fallback, ~400 lines | `indexOf` over ~9.3k strings, ~1 ms per keystroke (the audit's own measurement) |
| variants | 3,135 negative-id texts | 0 |
| `app.js` | 2,214 lines, 35.2 KB | 1,177 lines, 20.9 KB |
| `build.js` | 1,635 lines | 1,325 lines |

`qindex.bin` never made search faster — it made the count appear earlier while *increasing*
total bytes. Copy ids cost 68 KB gz of the boot file on their own: random 10-digit numbers do not
compress, URLs (which the file needs anyway) do, and a URL is already unique per copy.

**Rejected.**
- *Keep the inverted index.* It answered "how many" ~1 s sooner on 3G and cost 479 KB more to get
  to a result on screen, plus the reader, the fallback, and three pending flags. The 1 ms scan is
  not the bottleneck; the download is.
- *Keep the variant table.* It existed because dedupe keyed on the first 110 chars and then had to
  paper over the texts that key lumped together. Merging on full normalised text with containment
  needs no variants; a distinct wording becomes its own question (8,183 → 8,654 questions, 3,835 →
  3,847 indexable pages).
- *Keep content-hash copy ids (DECISION-5's mechanism).* Measured: −68 KB gz at boot for nothing —
  a ref keyed by URL cannot point at the wrong copy either, and needs no collision guard.
- *A search API.* Still DECISION-1: no backend.
- *Split the Browse tab from the Optionals tab at the data level.* One copies file, one card
  renderer; the Optionals tab is a subject picker over the same list. Optional-subject copies now
  also answer the main search box (an "Optionals" paper chip filters to them) — a product-visible
  change, made because the owner's stated goal is a completely searchable site.

**Reverse if.** The corpus grows past roughly 3× — a per-paper shard no longer fits a phone budget
(GS4 is already 601 KB gz; past ~1.5 MB split it by year or by syllabus node, still plain text,
still `indexOf`). Or the `indexOf` scan measurably exceeds ~10 ms per keystroke on a mid-range
phone. Neither is close.

**Enforced by.** `tools/check.mjs`: INV-3 (a URL appears in exactly one copy), INV-4 (every
shard ref resolves to a copy — 28,257 refs), the per-shard and boot gzip budgets, and the
README-honesty check that fails if the README ever names a deleted file or engine again.
Verified this session (throwaway scripts, not committed): search parity against
`dataset/questions.csv` for 210 real queries — 138 identical, 71 strict supersets (containment
recovered a fuller text), 1 exact-phrase query lost 5 copies where the phrase only ever matched a
missing ")" in one scrape of an otherwise identical question; static pages — the sampled topper
and question pages byte-identical to the `main` build apart from the timestamp.

---

## DECISION-18 — A query's terms are split between the topper's name and the question text
*2026-09-15 · active; a name term now matches at the start of a word, DECISION-33 · cites INTENT-8, DECISION-17*

**Decision.** In `filteredCopies()`, the terms a copy's topper name already contains are removed
from the query and only the *rest* has to be found inside that copy's questions. So `shakti dubey`
is a plain name hit, `dubey ethics` is Shakti Dubey's copies whose questions mention ethics, and
`federalism` is every copy with such a question. Text hits are scanned once per distinct "rest"
(`hitsFor()`), which in practice is one or two scans per keystroke.

**Why.** Hashin's stated need is "questions answered by a specific topper". Before this, every
term had to match *either* the whole name *or* the text — `dubey ethics` returned **0 copies**
(verified live on the PR branch, and the same on `main`). The topper `<select>` covered the case,
but no student discovers a dropdown when the search box says no.

**Rejected.** Leaving it to the topper dropdown (invisible to the user who needs it). A separate
"topper:" query syntax (nobody would type it). Fuzzy name matching (a different, larger problem).

**Reverse if.** Common-word names cause visible false positives — e.g. a topper called "Ram" making
`ram temple` rank their copies first. If that happens, require a name-term to match a whole word of
the name, not a substring.

**Enforced by.** Not statically checkable; verified live: `federalism` 171 copies (unchanged),
`shakti dubey` 29 by name (unchanged), `dubey ethics` 1 copy · 2 questions, `nehara federalism`
1 copy · 2 questions, `aditya srivastava federalism` 0 (correct — none of his 25 copies has one).

---

## DECISION-19 — Interviews are a separate corpus: a whole-file mirror, metadata-only search, no
topper linkage, and never prefetched
*2026-09-15 · active · cites INTENT-9, DECISION-17*

**Decision.** Hashin asked for an Interviews tab built from `upsckata.com/data/interviews.json` (3,863
UPSC Personality Test transcripts) — "you don't have to specifically credit it for it," unlike the
GS/Essay `questions.csv` core, which upsckata must be credited for everywhere. Four choices, each made
because the obvious alternative either cost real bytes on the boot path or risked a wrong data merge:

1. **The source is committed whole, as `data/interviews.json` (11.5 MB)** — the same "big source file"
   pattern as `questions.csv` (9 MB), not per-transcript scraping. `build.js`'s `writeInterviews()`
   recomputes board/year/optional/state facet counts from the docs rather than trusting the source
   file's own `meta` block — same reason as everywhere else in this project (`docs/MEMORY.md`: "anything
   a script can verify, a script must verify").
2. **Two generated shapes, split the same way DECISION-17 split copies from question text**:
   `data/interview-list.json` (189 KB gzip — metadata for all 3,863 interviews, no transcript text) and
   `data/interview-text-<year>.json` (10 shards, largest 625 KB gzip) — one shard per year, `{id: text}`,
   fetched only when a specific card is opened.
3. **Neither file is ever prefetched on idle.** Unlike the copy question shards (DECISION-17), which
   are fetched for every visitor a few seconds after boot because search is the whole product,
   `interview-list.json` is fetched only when the Interviews tab is actually clicked, and a year's text
   shard only when a card from that year is expanded. A visitor who never opens the tab downloads
   nothing extra — INTENT-2 ("a site that is fast on a MacBook and slow on a ₹8,000 phone has failed
   the actual user") applies to a brand-new, opt-in feature at least as much as to the existing one.
4. **Interview candidates are never matched to `TOPPERS`/`COPIES`.** 2,145 of 3,863 transcripts (55%)
   have no candidate name at all, and matching the rest by free-text name would risk exactly the
   "quiet lie" bug class this project's memory exists to prevent — a wrong merge would attach one
   person's interview transcript to a different person's answer copies, with no way for a reader to
   tell. `data/dataset.json`'s per-topper CSV export already reserves an `Interview` marks column
   (`MK` in `writeDataset()`) for a future, deliberate linkage; this feature does not populate it.

**Why.** Four separate small decisions, but one reasoning: treat a big, brand-new corpus with the same
discipline DECISION-17 already established for the existing one — split boot-critical metadata from
large text, never make a visitor pay for a feature they did not ask for, and never let two records
merge on a guess. `pt` (present on 104/3,863 interviews) is renamed `marks` in the generated shape —
confirmed against the transcript text itself (`"PT MARKS-209"`, `"PT marks: 180"` immediately followed
by "Recommended") to be the Personality Test score out of 275, not guessed from the field name alone.

**Rejected.**
- *One `data/interviews.json` output, text and metadata together.* Simplest, but the full corpus is
  4.0 MB gzip — the same shape of problem DECISION-17 fixed for copies, reintroduced for a feature
  nobody asked to pay for by default.
- *Shard text by board instead of year.* 22 boards vs. 10 years — more, smaller files, no material
  benefit; year already matches the dropdown a student reaches for ("interviews from this year's
  batch"), and matches the copy side's own year facet.
- *Prefetch `interview-list.json` on idle, like the copy shards.* It is small enough (189 KB) that this
  was tempting, but every visitor arrives for copies, not interviews — DECISION-17's own boot-budget
  table shows the project already treats "bytes nobody asked for" as a real cost, not a rounding error.
- *Full-text search across all loaded transcript shards, mirroring copies' `indexOf` search.* Would
  require prefetching all 10 shards (3.3 MB) to be honest about coverage, or reintroducing a
  DECISION-6-style "still loading" qualifier for partial coverage — both add real weight for a v1 the
  brief didn't ask to be exhaustively searchable, only added. Metadata (name, board, DAF topics,
  hobbies, education) already covers the search a student is likely to run ("who did PSIR", "what was
  asked about bird census"); revisit if that proves insufficient.
- *Fuzzy-match candidate names to `TOPPERS` for a future "see this person's answer copies too" link.*
  Same reason DECISION-18's own "Reject" list gives for not fuzzy-matching names generally — a wrong
  merge is worse than no link, and more than half the records have no name to match on at all.
- *Per-interview static SEO pages (`interview/<slug>/`), mirroring `topper/`/`question/`.* **[Superseded by DECISION-53, 2026-12-12 — Hashin asked for them.]** Real future
  value (interview transcripts are exactly the kind of long-tail content search engines reward), but a
  second static-page generator, sitemap entries and `dataset/` export is more than "add a tab" asked
  for. Left as an open item, not built speculatively.

**Reverse if.** A student-facing need for full-text search inside transcripts is confirmed (not
assumed) — at that point, prefetch all year shards behind the same 2G/Save-Data-aware scheduler
`scheduleShards()` already uses, and reuse `indexOf` search exactly as DECISION-17 does for copies.
Or: Hashin asks for interview transcripts to appear on a topper's own page — at that point build a
real, reviewed name-matching pass (not a guess), the same rigor DECISION-17/18's name canonicalisation
already gets for copies.

**Enforced by.** `INV-13` (every interview's text resolves in its year's shard — 3,863/3,863),
`BUDGET interview list` (189.2 KB / 220 KB ceiling), `BUDGET interview shards` (largest shard 625.3 KB /
700 KB ceiling, one file at a time). Verified live: Interviews tab loads only `interview-list.json` on
open (no text shard) until a card is expanded, at which point exactly one year's shard loads; search
"mathematics" returns metadata hits, the `Optionals` dropdown set to "Mathematics" returns exactly the
73 interviews `interview-list.json`'s own facet count says it should.

---

## DECISION-20 — Rebrand to "Topper's Copy by Hashin"; the live site no longer names or links
upsckata.com, `INV-5` narrows to `README.md`
*2026-09-17 · active · supersedes the credit-prominence clause of DECISION-1 (INTENT-4) · cites INTENT-10*

**Decision.** Two independent changes, both requested and scoped in the same session:

1. Every user-facing brand string becomes "Topper's Copy by Hashin": `<title>`, `<meta
   name=author/og:site_name/og:title/twitter:title>`, the `<link rel=alternate>` title, JSON-LD
   `WebSite`/`Organization`/`Person`/`FAQPage` names in `jsonLd()`, `manifest.webmanifest`'s `name`
   (its `short_name` stays "Topper's Copy" — Android truncates long home-screen labels), every
   generated static page's `<title>`/breadcrumb/CTA text (`topper/`, `question/`, `paper/`,
   `optional/`, `toppers*.html`), `llms.txt`'s header and body, and the About/footer copy in
   `index.html`. Source comment headers (`app.js`, `analyse.js`, `extract.js`, `style.css`,
   `check.mjs`) and `README.md`/`CLAUDE.md`'s own titles were renamed too for consistency, though
   they are not user-facing.
2. `index.html` (About section's "Credit & sources", the Interviews tab's lead paragraph, the footer
   CC BY line) and `writeLlms()`'s credit paragraph no longer name or link upsckata.com. The About
   section's origin story is now generic: "part of the older GS & Essay text derives from earlier
   open community compilations of these same public answer copies" — a sentence that was already
   there, with the specific-source sentence removed rather than reworded, since it was redundant
   once the named source was gone. `INV-5` (`tools/check.mjs`) now checks only `README.md` for the
   word "upsckata" — `index.html` and `llms.txt` were dropped from its file list, since requiring
   them to contain a string this decision just removed would make the check fail by design.

**Why.** Hashin asked directly, in a message that explicitly named both changes together. Point 2 is
the one worth explaining, because it reverses a standing position: INTENT-4 states the upsckata
credit "must be credited prominently… that is both the ethical position and the reason publishers
have not objected," and `INV-5` was a hard-failing check enforcing exactly that. Asked to confirm
scope before touching a decision with that much weight behind it (per this repo's own rule: never
silently reverse a `DECISION-n`), Hashin scoped it narrowly: the *live site* drops the credit, but
`README.md` (and, by the same logic, `CLAUDE.md`/`docs/`/`dataset/README.md`) keep the factual
provenance note, because those are maintainer-facing repo documentation, not something a site visitor
sees, and `docs/MEMORY.md`'s own founding rule is that documentation must not lie about how the code
came to be. The credit is therefore not deleted, only moved off the pages a visitor reaches.

**Rejected.**
- *Scrub upsckata from every file, including `README.md`, `CLAUDE.md`, `docs/` and
  `dataset/README.md`.* Offered as the other option; Hashin picked the narrower one. Rejected because
  it would leave no written record anywhere in the repo of where the GS/Essay question database
  actually came from — the exact "lost context" failure `docs/MEMORY.md` exists to prevent, for a
  fact a future session (or a rights-holder inquiry) may need.
- *Drop the origin story from the About section entirely, rather than reword it generically.*
  Offered as the other wording option; Hashin picked generic sourcing language instead, so the
  paragraph still tells a reader the question database wasn't built from nothing.
- *Leave `INV-5` checking `index.html`/`llms.txt` and let it fail.* This repo's own rule
  (`docs/MEMORY.md`) is that every check in `tools/check.mjs` must pass — a permanently-red check is
  worse than no check, because nobody trusts `npm run check`'s output once one line is known-broken.
  Narrowing the check to what's actually still true is the correct fix, not disabling it.
- *Give the manifest's `short_name` the full "Topper's Copy by Hashin".* Untested but likely to
  truncate ungracefully on an Android home screen; "Topper's Copy" is the same brand, shorter.

**Reverse if.** Hashin asks to restore the on-site credit (e.g. if upsckata objects, or if he decides
the ethical case for crediting outweighs the rebrand). At that point, restore the removed sentences
in `index.html` and `writeLlms()` verbatim from this diff and put `index.html`/`llms.txt` back in
`INV-5`'s file list — do not re-derive the wording from scratch, since the original phrasing was
itself the product of earlier sessions' care (DECISION-1, INTENT-4).

**Enforced by.** `INV-5` (updated — checks `README.md` only). Not otherwise checkable that the brand
string is consistent everywhere; verified by `grep -rn "Toppers Copy"` returning zero hits outside
`docs/` history (INTENT/DECISIONS entries quote Hashin verbatim and are never retroactively renamed)
and `.claude/worktrees/` (an unrelated stale agent worktree, not part of this repo's own content).

---

## DECISION-21 — `ocr-pipeline.mjs gemini` runs jobs concurrently, not page-batches within a job
*2026-09-18 · active*

**Decision.** The `gemini` command's request loop (`ocr-pipeline.mjs`) now runs `CONCURRENCY`
(default `min(MODELS.length, 4)`, override `--concurrency`) workers pulling from a shared job
queue, instead of one fully sequential `for (const job of jobs)` loop. Concurrency is scoped to
whole jobs (booklets) — each job is still owned by exactly one worker for its whole lifetime, and
that worker still processes its own pages strictly in order.

**Why.** Diagnosed run `35347650774` (2026-09-18 12:59–18:50 UTC): GitHub cancelled it for hitting
`ocr-gemini.yml`'s 350-minute job timeout, mid-pass, with zero errors in the log — no `minute-limited`
or `request failed` lines anywhere. Every `fetch()` that was made succeeded; there just weren't
enough of them. Observed throughput was ~58s/request against a designed `gapNow()` pacing gap of only
~1.7s — the real bottleneck is free-tier Gemini response latency for a 6-image vision request, not
the code's own rate-limiting sleep. At that pace, draining one model's real 500/day cap would take
~8 hours per model — the job can never reach its own stopping condition
(`every model 429'd`) before the wall-clock timeout kills it first, so most of the day's actual free
quota goes unspent. Running several jobs' requests concurrently overlaps that idle-on-`fetch()` time
instead of paying it serially.

**Rejected.** *Parallelizing page-batches within a single job.* A job's pages must be visited in
increasing order because of the `<<CUT>>` stitch (`ocr-pipeline.mjs`'s per-page loop): a question
that prints past a page's bottom edge is carried as `cut` and completed from the next page's text.
Two workers racing ahead on the same job's later pages before an earlier page's `cut` resolves would
silently corrupt that stitch. Scoping concurrency to whole jobs sidesteps this entirely — only one
worker ever touches a given job's `cut`/`geminiPages`/`questions` state.

**Reverse if.** A future run shows real `minute-limited` 429s appearing where none did before —
that would mean concurrency pushed the effective per-model request rate high enough to hit the
free tier's per-minute cap, and `CONCURRENCY`'s default should come down (or `gapNow()`'s divisor
needs to account for concurrent workers, not just live model count).

**Enforced by.** Not statically checkable — `node --check` only. First real-world validation is
the next scheduled `ocr-gemini.yml` run; no local `GEMINI_API_KEY` was available to load-test it in
this session.

---

## DECISION-22 — A `topper` name that collides two different real people is disambiguated by
hand-editing `questions.csv`, using their AIR as the tag
*2026-09-19 · active · cites DECISION-17*

**Decision.** `nameKey()`'s canonicalisation only folds *spelling* variants of one name — it can't
tell two people with the byte-identical name apart, and the toppers table merges every copy with the
same post-canonicalisation `topper` string into one profile (`buildToppers()`). When two real people
turn out to share an exact name, the fix is to hand-edit the `topper` field of the source rows for
*one* of them into a disambiguated string — e.g. `Gaurav Kumar (AIR 377)` — so they naturally become
two separate topper entries. AIR is the tag because it's already the fact every topper page leads
with, it's guaranteed unique per person per year, and there was no natural fuller name (middle name,
surname) printed on the source material to promote instead. The untouched name keeps the plain
spelling; only the newer/smaller record gets tagged, to disturb as few existing links/pages as
possible. Pair the rename with an explicit `data/toppers.overrides.json` entry for the new tagged
name — `fromFilename()`'s AIR/year regexes need a true word boundary after the digits and fail
whenever a filename immediately follows the number with another underscore (e.g. `AIR_377_Sample`,
`2025_Toppers`), which is common enough that auto-detection can't be trusted for a freshly split name.

**Why.** Found while independently verifying a background crawler agent's report: `data/optionals.json`
already had "Gaurav Kumar" AIR 34/2017 (Sociology, VisionIAS), and `data/questions.csv` already had
"Gaurav Kumar" from ForumIAS (Essay/GS2/GS3) whose own source PDF filename says AIR 377, 2025 — two
different real people, already merged live on the site under one profile, silently misattributing
one person's copies to whichever AIR happened to resolve first in source order. This is the same
failure shape as the still-open "Preeti Kumari" item in `CLAUDE.md`'s Open items, except that one was
caught *before* merging (so nothing shipped); this one had already shipped.

**Rejected.**
- *Leave it and just add a `CLAUDE.md` Open item, like Preeti Kumari.* Preeti Kumari was never added,
  so leaving it unresolved cost nothing. This one was already live and wrong — leaving it merged
  keeps misattributing a real person's answer copies to a stranger's identity every time the page
  loads, which is worse than doing nothing.
- *Extend `nameKey()`/`canonicaliseNames()` to detect and split collisions automatically*, e.g. by
  AIR mismatch. Rejected: the auto-canonicalisation step runs before AIR is even resolved (AIR comes
  from `buildCopies()`, which runs after), and teaching it to guess when two same-spelled records are
  actually different people is exactly the kind of judgment call `CLAUDE.md`'s Open items already
  says needs a human (see Preeti Kumari) — automating it risks the opposite failure, wrongly
  splitting one real person into two because of a filename/OCR quirk.
- *Invent an arbitrary disambiguator instead of AIR* (e.g. append the source name, "Gaurav Kumar
  (ForumIAS)"). Rejected: two different sources can legitimately host the same real person's copies
  (this dataset explicitly expects that — "the same topper may appear from several sources"), so a
  source-based tag would misdescribe the general case even though it happens to be true here. AIR is
  the one fact this dataset already treats as a stable per-person identifier.

**Reverse if.** Hashin determines these are actually the same person after all (unlikely, given the
8-year gap and different optional/paper). At that point, revert `questions.csv`'s rename and delete
the `toppers.overrides.json` entry — do not try to merge them by any other means, since the plain
"Gaurav Kumar" name already carries the AIR 34/2017 identity.

**Enforced by.** Not statically checkable — verified by rebuilding and reading `copies.json` directly:
`Gaurav Kumar` → air 34/year 2017/9 copies, `Gaurav Kumar (AIR 377)` → air 377/year 2025/4 copies,
`node build.js && npm run check` (23/24 — the one failure, `BUDGET shard gs1`, is a pre-existing,
unrelated regression from ordinary data growth, confirmed present before this change too).

---

## DECISION-23 — A paper's shard splits into numbered parts, fetched in parallel, once it
outgrows one file
*2026-09-19 · active · cites DECISION-17, INTENT-2*

**Decision.** `build.js`'s `writeShards()` now measures each paper's actual gzip size (Node's
built-in `zlib`, no dependency) and, if it clears a 150 KB per-part target, writes it as before —
`data/questions-<paper>.json`. If not, it splits that paper's deduped questions/fragments into `N`
roughly-equal contiguous chunks (re-measuring and bumping `N` until every part clears the target, capped
at 8), each with its own local `urls` table, written as `data/questions-<paper>-1.json`,
`…-2.json`, etc. `copies.json` gets a new `shardParts` field (`{gs1: 2, gs4: 5}` — a paper with one
part is omitted, so the common case is byte-for-byte unaffected) so the client knows how many files
to ask for. `assets/app.js`'s `ensureShard()` fetches all of a paper's parts together with
`Promise.all` (parallel requests, not sequential) and merges them into one raw `{urls, questions,
fragments}` object — shifting each part's ref indices by a running url-count, and letting the same
url string legitimately appear more than once across parts' tables, since `indexShard()` resolves
every ref by url string, not table position — before `indexShard()` ever sees it. Every other line
in `app.js` still treats `SHARDS[name]` exactly as before: one shard, fully loaded or not yet.
`tools/check.mjs`'s per-shard `BUDGET` checks and `INV-4` now discover whichever files exist for a
shard (one, or `-1.json`.. `-N.json`) via a shared `shardFiles()` helper, and the budget checks the
*largest single part*, not the sum — matching the literal wording of what these budgets have always
claimed to bound ("the largest download a … text query waits on"), now actually true even as the
underlying paper keeps growing. `assets/app.js`'s own budget was raised 23 → 24 KB in the same
commit for the real, deliberate feature code this added (not the "machinery crept back" DECISION-2's
ceiling exists to catch).

**Why.** `BUDGET shard gs1` started failing 2026-09-19 from ordinary OCR-driven data growth (182 KB
→ 216.5 KB gzip over 4 days, accelerating — see `docs/SESSIONS.md`). Measured what raising the
ceiling the same way it was originally set (baseline + 10%) would buy: about 1.9 days of runway
before failing again, and even a generous 2x raise only ~16 days — because growth is ongoing (the
OCR backlog is weeks from draining, and new sources keep getting added independently of that). The
budget's own stated purpose is bounding real load time for "UPSC aspirants... on mid-range Android
phones on patchy mobile data" (INTENT-2) — raising it repeatedly just keeps adding real seconds to
every search, forever. Splitting bounds the largest *single* download regardless of how large the
total corpus grows, which is the actual quantity INTENT-2 cares about, and reuses infrastructure the
app already has: it already loads shards progressively and shows "Searching inside N copies…"
instead of a false zero while a shard is still in flight — the same mechanism, unmodified, now also
covers "this shard is two files, both still in flight."

**Rejected.**
- *A fixed split axis (by year, by source, by syllabus node).* Would need re-balancing logic of its
  own as one bucket outgrows another, and gains nothing a plain re-computed-every-build chunk count
  doesn't already provide — the goal is bounding a download's size, not organizing it for a human.
- *Splitting page-batches within a request, or any unit smaller than "whole paper's shard."* The
  paper is already the unit the client fetches and searches per (DECISION-17); splitting *inside*
  that would mean the search code itself needs to know about parts, not just the fetch layer. Keeping
  the split invisible below `ensureShard()` means every line downstream — search, cards, Practice,
  the syllabus filter — needed zero changes.
- *Deduping urls across parts during the client-side merge* (build a cross-part `url -> index` map
  like `canonicaliseNames()` does for names). Correct but costs real code size for zero behavioural
  benefit, since a repeated url string across parts' tables is harmless — `indexShard()` was already
  resolving every ref by the url it points to, never by its position in the table. Simpler and
  smaller to just let the tables overlap.
- *Leaving `app.js`'s budget at 23 KB and golfing the new code further.* Tried first — got the net
  addition down from ~450 to ~256 gzip bytes through several rounds of real simplification (removing
  a redundant special-case, an unused cross-part dedup map, and two dead fields `indexShard()` never
  reads). The remaining ~80 bytes needed cutting variable names into unreadable single letters for a
  savings the check's own methodology already has a deliberate escape hatch for. Not worth it.

**Reverse if.** A paper's content becomes so unevenly distributed that no `N` up to 8 gets every
part under the per-part target — `writeShards()` accepts the best split it found rather than looping
forever, so this fails open (a slightly-over-target part) rather than crashing the build; if it ever
happens, look at *why* one region of a paper's questions is so much larger before just raising `N`'s
cap. Also reverse (or at least revisit) `SHARD_PART_TARGET_KB = 150` if a future measurement shows
parallel HTTP/2 requests on the actual audience's networks don't overlap the way assumed here (e.g.
if GitHub Pages' Fastly edge throttles concurrent same-origin requests in a way that makes N parallel
150 KB fetches slower than one N×150 KB fetch — not observed, but untested at real mobile latency).

**Enforced by.** The `BUDGET shard <paper>` checks (now per-part) and `INV-4` (ref resolution across
however many part files exist) in `tools/check.mjs`. Verified live in a browser against the actual
built site: GS1 (2 parts) and GS4 (5 parts) both fetch every part in parallel
(`read_network_requests` confirmed 200 OK on each) and return correct, non-zero, correctly-tagged
search results (GS1 "federalism" → 80 copies/85 questions; GS4 "integrity" → 216 copies/309
questions) with zero console errors — not just a passing `npm run check`.

---

## DECISION-24 — `assets/og.jpg`'s stats are patched in place on a schedule, not regenerated
*2026-09-19 · active*

**Decision.** `update-hero.mjs` (run by `.github/workflows/update-hero.yml`, cron `0 6 1,11,21 * *`
— roughly every 10 days, the closest calendar-cron approximation of a 10-day interval) refreshes
only the four number spots baked into `assets/og.jpg`'s pixels (answer copies, questions, toppers,
and the rounded subtext line) plus the matching numbers quoted in `README.md` and `index.html`'s
`og:image:alt`. It does this by re-running the exact manual process from earlier today: render the
new digits with an actual browser (`npx playwright screenshot --channel chrome`, so the real
Fraunces/Inter files are used, not an approximation), measure each rendered snippet's tight pixel
bounding box, and composite it over the old text with `sharp` — erasing each number's fixed,
pre-measured region with a matching solid background colour first. The hand-designed artwork,
brand mark and illustration are untouched; only those four spots change.

**Why.** Hashin asked to "save this process" after watching it done by hand, and to run it "every
ten days" — the natural cadence for the OCR pipeline's ongoing growth to be worth a refresh without
being noisy. Earlier the same session, a first attempt regenerated the whole image from scratch with
fresh artwork and was rejected — "the original image looks better, just update the numbers" (see
`docs/SESSIONS.md` 2026-09-19). A scheduled job has to reproduce that *narrower* in-place-patch
approach exactly, not the earlier full regeneration, or every automated run would silently redo the
same rejected mistake unattended.

**Rejected.**
- *Regenerate the whole hero image from an HTML template every run.* This is exactly what Hashin
  rejected by hand a few hours earlier in this same session ("the original image looks better") —
  automating the rejected approach would just make the same mistake on a schedule instead of once.
- *A daily cron with a "has it been 10 days" check.* Cron has no native interval-from-arbitrary-start
  primitive; simulating one means persisting last-run state somewhere (a committed timestamp file, or
  reading git log for the last `update-hero.yml` commit) for a cosmetic job that doesn't need that
  precision. Fixed days-of-month (1st/11th/21st) gets within a day or two of "every 10 days" with no
  state to maintain or drift.
- *Re-deriving the erase-box coordinates and background colours fresh each run* (e.g. by diffing
  against a stored "blank template" image). Unnecessary: the artwork itself is static between runs —
  only the text changes — so the coordinates measured once (this session, via the Python/PIL probe in
  `docs/SESSIONS.md`) stay valid indefinitely, and re-deriving them adds a failure mode (probe finds
  the wrong region) for no benefit. They only need re-measuring if the artwork is ever hand-redesigned,
  which `update-hero.mjs`'s own top comment says explicitly.
- *Committing `sharp` as a devDependency instead of a real dependency.* The GitHub Actions job installs
  with `--omit=dev` (matching `ocr-gemini.yml`'s pattern) to keep CI installs fast; `sharp` has to be a
  real dependency to be present when the workflow actually runs.

**Reverse if.** `og.jpg` is ever hand-redesigned (new layout, different illustration, moved text) —
at that point every coordinate/colour constant in `update-hero.mjs`'s `ERASE`/`PASTE` tables is stale
and needs re-measuring against the new artwork before the next scheduled run, or it will patch numbers
into the wrong place. Also reverse the `--channel chrome` assumption if a run ever fails with "chrome
not found" — GitHub's `ubuntu-latest` image is documented to ship Chrome, but that's an external
assumption, not something this repo controls.

**Enforced by.** Not statically checkable by `tools/check.mjs` (it's a scheduled job, not part of the
build). `update-hero.mjs` runs `node build.js && npm run check` itself after patching, so a broken
run fails loudly in the workflow rather than silently committing bad output. Verified locally end to
end before scheduling: ran `node update-hero.mjs` against real (slightly older, locally-cached) data,
confirmed `README.md`/`index.html` diffs were exactly the intended number swaps and `assets/og.jpg`
rendered correctly with no visible seams — then reverted that specific test run's output (it would
have regressed the numbers already live from the manual pass earlier the same session) before
committing only the new script, workflow and dependency.

**Amended 2026-10-04** (Hashin: "update the README stats, create a new updated hero image", then "commit, push and run the
workflow"). The scheduled job had **never succeeded**: it ran `update-hero.mjs` before `node build.js`, and the stats come from
`data/copies.json`, which is generated and gitignored — ENOENT on 2026-09-21 and 2026-10-01. The workflow now builds first, then
patches, then runs `npm run check`. Two further fixes from the first green run: (1) the subtext erase colour was `[19,30,32]` on a
`[17,28,30]` background — a faint lighter rectangle; re-sampled around all four boxes (all flat `17,28,30`) and corrected;
(2) the job re-patched — i.e. re-encoded — `og.jpg` even when no number had changed, losing a little JPEG quality and committing
on every run. It now patches the image only when `og:image:alt` changed, because the script always updates the two together
(`--force` overrides). A JPEG is still re-encoded once per real change; if that ever shows, keep a pristine base image and patch
from it instead. Side effect, accepted: the bot's commit also carries `index.html`'s refreshed build markers (the deploy rebuilds
them anyway). Verified with two manual `workflow_dispatch` runs: the first committed the refresh, the second found nothing to do.

---

## DECISION-25 — Shards are fetched only when needed, name copies by hash, and interviews are one file each
*2026-10-03 · point 2 (idle prefetch) SUPERSEDED by DECISION-33; the rest active · cites INTENT-2, DECISION-17, DECISION-19, DECISION-23, `docs/PERF-AUDIT-2026-10-03.md`*

**Decision.** Four changes from the 2026-10-03 performance audit (findings F1, F2, F5 and the URL-table cut):

1. **No shard request before `copies.json` has loaded.** The part count (`shardParts`) lives in `copies.json`,
   so `ensureShard()` parks early requests (`?q=`, `?syl=`, typing before boot) in `SHARD_WAIT` and replays
   them once it is known. Before, those requests guessed the unsplit names and 404'd (`questions-gs1.json`,
   `-gs2`, `-gs4`: 3 × 9 KB), set `SHARD_ERR`, and fired `data_error` GA events.
2. **Idle prefetch only for visitors who can afford it.** `scheduleShards()` does nothing on Save-Data, 2G or
   3G (`navigator.connection`); search then starts the download it needs on focus/typing, limited to the papers
   the filter allows. Everyone else gets a `priority:'low'` trickle, two shards at a time, instead of 21
   parallel requests at +100 ms. Browsers without `navigator.connection` (Safari, Firefox) are treated as able.
3. **Interview transcripts are `data/iv/<id>.json`**, one bare JSON string per interview (avg 1.3 KB gzip),
   replacing `interview-text-<year>.json` (up to 651 KB gzip to read a ~1 KB transcript).
4. **Shards name copies by `copyId(url)`**, a 48-bit hash (base36, ~10 chars), instead of carrying a table of
   full PDF URLs. `build.js` `copyId()` and `assets/app.js` `cid()` are the same function; the browser builds the
   `cid → copy` map lazily on the first shard, so visitors who never search never hash 9k URLs.
   Shards 1,530 → 1,458 KB gzip (−72 KB).

**Rejected.**
- *Positional refs (index into `copies.json`'s order)* — would have saved ~109 KB, but the service worker serves
  stale-while-revalidate, so a visitor can hold a new shard with an old `copies.json` (a never-cached part is
  fetched fresh while `copies.json` is served from cache). Positions would then point at the *wrong copy*,
  silently. A hash of the URL is a pure function of the key, so skew can only drop a ref (the existing,
  harmless behaviour), never misattribute one.
- *32-bit hash* — ~1 % chance of a collision per build over 9k copies. 48 bits is ~10⁻⁷, and `build.js` also
  throws on a collision and INV-14 re-checks it.
- *Year-chunked or hash-bucketed interview shards (~64 files)* — fewer files, but still ~30 KB per open and a
  second copy of the bucketing function in the client. One file per id needs no client logic and the repo already
  deploys ~12k small pages.
- *Prefetch on 3G too.* The audience is explicitly phones on patchy data (INTENT-2); 1.5 MB is ~8 s on slow 3G,
  and a first keystroke now costs only the shards that paper filter needs.

**Reverse if.** A browser reports `effectiveType` `3g` for connections that are in fact fast enough (then
searches there pay a cold-start wait they didn't before — measure, then widen the allow-list), or the corpus grows
so a hash collision becomes plausible (INV-14 fails: change the seed in `copyId()` and `cid()` together).

**Enforced by.** `INV-4` (every shard ref resolves through the browser's own `cid`, lifted from `app.js`),
`INV-14` (no collisions), `INV-13` (every interview has its `iv/` file), `BUDGET interview text` (largest single
transcript ≤ 60 KB gzip). The fetch-timing behaviour (no pre-`copies.json` shard request, nothing prefetched on
3G/Save-Data, one `iv/` request per opened card) was verified in a browser, not by `check.mjs`.

---

## DECISION-26 — A stale shard heals the page once, or says so; it never shows a false "0 copies"
*2026-10-03 · active · cites INTENT-2, DECISION-25, `docs/PERF-AUDIT-2026-10-03.md`*

**Decision.** DECISION-25 changed the shard format (`urls` → `ids`) and the interview text location. Testing the
live deploy showed that any app.js/data mismatch — old app + new data, or new app + old data — rendered
"0 copies for “ethics”" and "Transcript unavailable": a confident wrong answer. Three layers now:

1. **`assets/app.js` detects a stale shard** — a part without `ids` (wrong format), a shard where fewer than half
   the rows resolve to a copy in `copies.json`, or a shard part that 404s (copies.json names parts that no
   longer exist). It calls `healStale()`, which — once per session, remembered in `sessionStorage` — drops
   Cache Storage, re-reads `./`, `style.css`, `app.js` and `copies.json` with `cache:'reload'`, and reloads.
   After a heal every data fetch also bypasses the HTTP cache (`max-age=600`). If the heal was already tried, or
   `sessionStorage` is unavailable (so a loop could not be prevented), nothing reloads and the UI says
   "Search is unavailable — reload to retry" instead of a zero. Only an HTTP 404 triggers it: a network failure
   must never wipe the offline cache.
2. **`sw.js` (tc-v29) migrates the old-app population.** The old `app.js` cannot be patched, but it registers
   `sw.js` on load, and the browser fetches the *current* one. If the activating worker finds a `tc-v27` cache it
   is replacing the worker that served the pre-DECISION-25 app, so it `navigate()`s the open tabs once to load the
   new app. It also precaches the shell with `cache:'reload'` so the precache is never older than the deploy.
   *(Mechanism superseded by DECISION-28: `cache:'no-cache'` keeps "never older than the deploy" — it always asks the
   server — but accepts a 304, so a first visit no longer downloads the shell and `copies.json` twice.)*
3. **`tools/check.mjs` INV-7** now fails on any linked data file the build did not write. This is what caught
   `llms.txt` and `index.html` pointing at `data/questions-gs1.json`, which had returned 404 since the GS1 split
   (DECISION-23). `llms.txt` now lists the shard files actually on disk, and `index.html` points at `llms.txt`.

**Rejected.**
- *Compare `generated` stamps between `copies.json` and each shard.* It is a date, not a build id, so two deploys
  on one day look identical; a real build id would make every file change on every deploy and defeat caching.
- *Heal on every failed fetch.* An offline visitor would have their cache wiped and then reload into nothing.
- *Keep serving the old-format files for a few days.* Fixes old-app tabs but doubles the shard payload in the
  repo and deploy for a ≤10-minute / one-pageview exposure; the worker migration covers the same people.
- *Navigating tabs on every SW update.* Only the one-time `tc-v27` case is a known-broken page; reloading
  tabs routinely would lose a student's half-typed query. *(Removed 2026-10-04 at Hashin's request, one day after it shipped
  rather than after the planned few weeks: a visitor whose last visit predates 2026-10-03 now gets one stale page view —
  the old app.js against new data — until they reload.)* Delete the `fromV27` branch once `tc-v27` caches are gone
  (a few weeks).

**Reverse if.** The `fromV27` navigate surprises users (it should fire once per visitor, ever), or a heal ever loops
(the `sessionStorage` guard and `HEALED` flag are what prevent it; both were exercised against a server that is never
fixed). The `app.js` ceiling was raised 24 → 25 KB for this (~0.8 KB after trimming).

**Enforced by.** INV-7 for the link class. The runtime behaviour was verified in a browser against a purpose-built
server that serves old-format shards and switches to new ones when the heal's cache-bypassing request arrives:
healthy deploy → 0 reloads; self-fixing → exactly 1 reload, correct 680 / 1,155 result; never fixed → exactly
1 reload (three index loads: page, heal fetch, reload), then "Search is unavailable — reload to retry".

---

## DECISION-27 — Shard parts are byte-stable and versioned; the service worker never re-fetches an unchanged one
*2026-10-04 · active · cites INTENT-2, DECISION-23, DECISION-25, DECISION-26, `docs/PERF-AUDIT-2026-10-03.md` F3/F6/F7*

**Decision.**
1. **Stable parts.** `writeShards()` assigns a question to part `hash(anchor) % N`, where `anchor` is its smallest copy URL
   (`partOf` / `anchor` in `build.js`), replacing "N consecutive chunks of a sorted list". Parts carry no `generated`/
   `syllabus_version`, rows are sorted by text, ids by URL. Measured: dropping any single OCR row changes **1 of 15** parts
   (before: every part of that paper, plus the date stamp changed all 15 daily).
2. **Versioned URLs.** `copies.json` gains `shardV` (sha1[:8] of each part). `app.js` requests `questions-<p>-<n>.json?v=<hash>`.
   Plain names remain valid files, so a cached DECISION-25/26 `app.js` keeps working through the deploy.
3. **Cache-first in `sw.js` (tc-v30)** for exactly those `?v=` URLs, deleting the superseded version of the same path.
   Why this and not "stable bytes + ETag": GitHub Pages' ETag is the deploy mtime-size (`W/"6ac114b8-acbf"`), so it changes
   on every deploy even for identical bytes; a revalidation after the 10-minute `max-age` re-downloads the whole file, and
   the old stale-while-revalidate worker did exactly that for all 15 parts on every visit after a deploy.
4. **Fraunces** (66 → 45 KB): `fontTools.varLib.instancer` limited `wght` to 400–600 and `opsz` to 9–48 (the CSS maximum
   is 48 px at `font-optical-sizing:auto`), then subset to the glyphs in `unicode-range`. Not preloaded: it is
   `font-display:optional`, and a preload would put 45 KB ahead of `copies.json` on exactly the slow links where optional
   skips it anyway. It still downloads at ~1.7 s and caches for the next view.
5. **`gtag.js`** is injected after `load` + idle instead of an `async` tag in `<head>` (and the two preconnects are gone), so
   ~90 KB of third-party script no longer races `copies.json`/`app.js`. Events queue in `dataLayer` and replay.
6. **Budget + tool.** `BUDGET prefetch total` (1,650 KB) puts the corpus-growth number under a ceiling; `tools/perf/sizes.mjs`
   prints boot / prefetch / lazy bytes (raw, gzip, brotli).

**Cost, measured.** Partitioning by anchor instead of position: shards 1,458 → 1,487 KB gzip (+2 %), because similar
questions are no longer adjacent. A plain text-hash partition cost +6 % (1,548 KB) and was rejected; anchoring on the copy
keeps a copy's questions and its id entries together (5,109 id entries vs 5,609 originally).

**Rejected / not done.**
- *Cloudflare (or any CDN) in front.* The real fix for non-service-worker visitors (brotli: shards 1,498 → 1,085 KB, copies.json
  188 → 136 KB; `immutable` caching of `?v=` URLs; ETags that survive deploys) but it is a DNS change only Hashin can make.
  Options (and the iCloud-mail risk of moving nameservers, which an earlier draft of this note missed) are in `docs/PERF-AUDIT-2026-10-03.md` §6.
- *SUPERSEDED by DECISION-28 (Hashin, 2026-10-04: build both; a one-time practice-history reset is acceptable).*
  *Lazy long case-study bodies (F4.1).* Saves ~480 KB gzip but silently stops matching words deep inside a case study; a
  "deep text" companion file would keep semantics but must change `q.id` or truncate display (ids key localStorage practice
  history). Needs a product decision, not an optimisation.
- *SUPERSEDED by DECISION-28.* *Near-duplicate OCR cleanup (F4.4).* Measured: 476 groups / 1,234 rows share a 70-char prefix with a longer sibling, ~496 KB
  raw text, but most is already cheap under gzip and merging them rewrites question identity. Not worth the data risk.
- *Moving `dataset/` (46 MB) to a release asset.* `index.html` links `/dataset/questions.csv`; changing where the backup lives
  is a product decision. It costs deploy time only, not visitors.
- *Preloading Fraunces; dropping the `<noscript>` SEO block from `index.html`.* See point 4; the block is 12 KB gzip in a file
  every crawler wants.

**Reverse if.** A returning visitor is ever seen holding a stale shard under a fresh `?v=` (the cache key is the hash, so only a
server serving different bytes under the same hash could do it — INV-15 guards the build side), or part sizes become so uneven
that the largest part trips `SHARD_PART_TARGET_KB` while the others are tiny (look at how a few anchor copies dominate before
raising N).

**Enforced by.** INV-15 (`shardV` matches bytes), INV-16 (no date stamp), INV-9 (GA lazy), BUDGET prefetch total. The service
worker's cache-first/prune logic was unit-tested against a mock `caches`/`fetch` (hit → no network; new version → fetch + prune
old; copies.json still revalidates). Single-row stability was measured by deleting rows from `ocr-questions.csv` and diffing `shardV`.

**Amendment (2026-12-14, PERF-AUDIT-2026-12-14 R2/R3).** Fonts and icons (`assets/fonts/*.woff2`, `assets/icon*.svg|png`, `favicon.ico`) are cache-first by name in `sw.js`: a changed one gets a new file name (`og.jpg` is excluded, `update-hero.yml` rewrites it in place).
Inter was instanced to `wght` 400–700 (48.4 → 36.1 KB, same 518 glyphs) and renamed `inter-latin-400-700.woff2` so the cache-first worker fetches it. **Tested.** A return visit after a simulated deploy (HTTP cache cleared) went 455 KB → 404 KB (deploy 1) and 358 KB (deploy 2 onward);
no font or icon in the list, Inter usable, no page errors. Home page at 412 and 1280 px, Inter vs the cut: 59 and 1 pixels differ by more than 24/255; `document.fonts` shows Inter `loaded 400 700`. No `VERSION` bump.

## DECISION-28 — Near-duplicate OCR wordings merge at build time; long questions ship their first 250 characters, the rest on demand
*2026-10-04 · active · supersedes DECISION-27's "Rejected" bullets on F4.1 / F4.4 and DECISION-26's `cache:'reload'` precache ·
cites INTENT-2, INTENT-3, DECISION-17, DECISION-23, DECISION-27, `docs/PERF-AUDIT-2026-10-04.md` G1–G5*

**Asked.** Hashin, 2026-10-04, after the second audit: "Implement everything and it's okay if the question for the student the
… question history is reset for once now. And also do five also properly." — five being F4 option B (long bodies on demand).

**Decision.**
1. **Merge near-duplicates** (`mergeNearDuplicates()` in `build.js`, after the containment dedupe, questions only). Two questions
   of one paper are one question when their word sets (normalised, ≥ 3 letters, minus a short stop list) overlap ≥ 60 % —
   a word that matches the other side's within edit distance 1 (2 for 6+ letters) counts as shared — and the side with fewer
   words of its own has none (or one, if both have ≥ 15 words). Never: under 5 words on either side, two questions answered
   in the same copy, or an unmatched word containing a digit on both sides ("28th"/"29th" COP). Most-answered wording wins;
   the others are kept as `aka` — they still match `syllabus-overrides.json`, and their old `question/<slug>/` pages become
   noindex redirect pages. 11,983 → 10,800 questions; 52,306 refs in, 52,306 out (INV-18).
2. **Split long questions.** A row longer than 500 characters keeps its first ~250 (cut at a space) plus a key; the rest goes to
   the part's `-deep.json`. The key is `fnv(paper|full text)` in base 36 — exactly the `q.id` the app always computed — so the
   practice history of long questions survives (INV-17 proves it with app.js's own `fnv`), and a rest can only attach to its
   own question even under service-worker cache skew (the DECISION-25 lesson: positional joins are unsafe). `copies.json`
   gains `shardDV`; `-deep` files are `?v=`-versioned and cache-first like the parts.
3. **One download queue** in `app.js` (`need()`): smallest first, 4 papers at a time for a visitor's request (measured
   against 2 and 3), 2 for the idle prefetch; a visitor's request jumps the idle
   prefetch and adds `-deep` files after every paper's parts; the idle prefetch never fetches `-deep`. Search runs over what
   is loaded and says "still scanning…" until every needed part *and* `-deep` file is in; cards show "…" until then.
4. **Render less.** Shard arrivals within 150 ms share one re-render; a plain browse list (no query, topic or open card) is
   not re-rendered by a shard at all. `fmt()` uses one `Intl.NumberFormat`.
5. **`sw.js` (tc-v31)** precaches with `cache:'no-cache'` instead of `'reload'`; **`gtag.js`** loads 3 s after `load` + idle.

**Measured** (2026-10-04, `node tools/perf/sizes.mjs` / `npm run check`): idle prefetch 1,498 → 975 KB gzip; everything a cold
all-papers search waits for 1,498 → 1,358 KB; GS4 6 → 3 parts; first visit −~290 KB of duplicate precache. Browser A/B on
throttled Chrome is in `docs/PERF-AUDIT-2026-10-04.md` §6.

**Cost.** Practice history resets once for the ~1,180 merged-away wordings (their id was the hash of a text that no longer
exists). Splitting costs ~2 % gzip overall (rests compress without their leads). Search counts move by a copy or two on some
queries, both ways: a copy now matches through its question's kept wording rather than its own OCR spelling ("federalism"
316 → 317). A merged wording's old question page redirects only if its slug had no "-2"-style suffix.

**Rejected.**
- *Truncate long questions with no `-deep` file (F4 option A).* Search would silently stop matching inside case studies.
- *Key rests by row position.* Smaller, but a cached `copies.json` with a fresh part would attach text to the wrong question.
- *Merge by prefix or by Jaccard alone.* Prefix matching found little (DECISION-27); Jaccard alone merged "role of women in the
  freedom struggle" with "…tribals…" and the 28th and 29th COP sessions. The own-words, digit and minimum-length rules exist for those.
- *Fetch `-deep` on idle too.* Then nobody who only browses saves anything; it is ~390 KB.

**Reverse if.** A merged pair is reported as two different questions — look at which rule let it through before loosening or
tightening thresholds (`docs/PERF-AUDIT-2026-10-04.md` has sampled pairs). Raise `LONG_Q`/`LEAD_Q` if students say the "…"
state is visible long enough to matter. If GitHub Pages ever gets brotli or a CDN, the split still pays off for browse-only visitors.

**Enforced by.** INV-15 (shardDV matches bytes), INV-17 (every cut row has its rest, key = app.js `fnv`), INV-18 (no ref lost),
BUDGET prefetch total (1,100) / search total (1,500) / deep part (160) / app.js (26).

**Amended 2026-10-04 (same day, Hashin: "prefetch the long text on repeat visits").** Measured live after the deploy
(`PERF-AUDIT-2026-10-04` §6b): a 4G visitor who browsed once and searched on a later visit waited 1.1 → 1.8 s for a complete
result, because the `-deep` files were fetched only at search time. Now the idle prefetch *also* queues every `-deep` file, at low
priority after the parts, when the page was already controlled by our service worker as it started (`RETURNING` in `app.js`,
read before this visit registers anything) — an earlier visit happened. First visits, Save-Data, 2G and 3G are unchanged.
Rejected: a `localStorage` "seen" flag (another stored key for the same fact, and true even where no cache survives); prefetching
`-deep` once a first visit has lasted N seconds (a guess at intent, and it spends bytes on exactly the browse-only visitors the split
exists for). Not fixed by this and not fixable without spending those bytes: a *second* visit that arrives straight on a `?q=` link
still downloads `-deep` at that moment. `sw.js` is not bumped: the new `app.js` reads the same data, and a bump would wipe every
returning visitor's cached parts.

## DECISION-29 — When the service worker takes control, the page re-requests its shard files through it
*2026-10-04 · active · completes DECISION-27 · cites INTENT-2, DECISION-28*

**Asked.** Hashin, 2026-10-04: "yes, fix the pre-claim cache gap and test fully".

**Decision.** `app.js` listens for `controllerchange`. When the worker takes control (end of a first visit's install, or a new
worker after a `VERSION` bump), every `?v=` URL in `LOADS` is fetched once more — after its own download has settled, at low
priority. The request now goes through the worker's cache-first branch, misses, and is answered by the HTTP cache (downloaded
seconds ago, `max-age=600`), and the worker keeps it. No `sw.js` change.

**Why.** DECISION-27's cache-first only ever stored what passed *through* the worker. On a first visit most shard files are
fetched before it controls the page, so it kept 0–8 of 11 parts (a first visit via a `?q=` link: 0 parts, 8 of 11 `-deep`). Once
the HTTP cache had expired — 10 minutes, or any deploy, since GitHub Pages' ETag changes on every deploy — the next visit downloaded
them all again: ~1 MB for a visitor who first came via a search link. Measured (link-shaping server, Chrome, HTTP cache cleared
between visits; `docs/PERF-AUDIT-2026-10-04.md` §6d): worker keeps 11/11 parts (+ 11/11 `-deep` when fetched); the return visit
sends 0 question files in every scenario, on unthrottled, 4G and slow-4G links; no file is ever sent twice; after a worker upgrade
the new cache is refilled from the HTTP cache too.

**Rejected.**
- *Worker-side: precache every part on install.* Downloads ~1 MB the visitor may never need — the opposite of DECISION-25.
- *Page posts its URL list to the worker (`postMessage`), worker fetches them.* Same effect, more code on both sides.
- *Bump `VERSION` / `clients.claim()` earlier.* Claiming earlier still leaves the parts fetched before the claim.

**Reverse if.** GitHub Pages ever serves shard files without a usable `max-age` (then the re-request would go to the network:
bytes, though still no more than the next visit would have spent), or the browser's HTTP cache stops being shared between a page
and its worker.

**Enforced by.** A browser test, not `npm run check`: `tools/perf/claim.cjs` against `tools/perf/shaped-server.cjs` (counts every
file the server sends, clears the HTTP cache between visits, covers a first visit via `/` and via `?q=`, and a worker upgrade) —
listed under "Not checkable, still true" in `docs/INVARIANTS.md`.


## DECISION-30 — Copies on a host that answers 403 keep their link but carry an "unavailable" notice
**Context.** 2026-11-05: every `cdn.visionias.in/toppersanswerbooklet/*.pdf` returns S3 `AccessDenied` (HTTP 403 via CloudFront) — to
curl and to a real browser, 13 of 13 URLs tried across the dataset (~3,800 link-only copies plus every VisionIAS-sourced row in
`questions.csv`). Cause on VisionIAS's side (files removed, bucket made private, or referrer/signature gating) is unknown.
**Decision.** `DOWN` in `app.js` lists such hosts. For those copies the "Open PDF" button stays (dashed, muted, with a tooltip) and the
expanded card opens with one line saying the host is refusing access and the questions are still searchable. No data is removed.
**Rejected.** *Hiding the links / the copies* — the question text is still the useful part and the links may come back. *Spoofing a
Referer or User-Agent to get past the block* — circumvents the publisher's access control; and nothing is re-hosted (README).
*Showing the notice on the JS-free static pages* — not done; they are SEO surface and the outage may be temporary.
**Reverse if.** VisionIAS PDFs open again (empty `DOWN`), or VisionIAS confirms the files are gone for good (then drop the link and
mark the copy question-only).


## DECISION-31 — VisionIAS's new URLs are substituted at build time from a map; the source files keep the old ones
> **Pairing rule superseded by DECISION-38 (2026-11-30):** the order-based pairing in point 1 was wrong for 409 of 1,485 pairs; the map is now built from exact file names.
**Context.** 2026-11-09: VisionIAS re-hosted its answer booklets (DECISION-30's 403s were this). Each file now lives at
`visionias.in/_public/assets/<sha256>.pdf` (content-hashed, `cache-control: immutable`, public, no login). The listing its own page
loads is `https://visionias.in/_public/resources/tac.json` — 4,027 rows `{name, rank, year, subject_name, resource_id, download_available,
public_url}`; only **1,525** have a file, the other 2,502 show "File unavailable" on VisionIAS's own page. The listing carries no old
URL, and `resource_id` is a new id space (it does not equal the old filename's test number). We hold 4,022 VisionIAS copies, and the
OCR bot has already read questions for most of them, keyed on the old URL.
**Decision.**
1. `tools/visionias-urls.mjs` pairs old to new by **(name, rank, subject)** — `PSIR I/II`, `History II`, `Mathematics II` fold into one
   optional — and inside a group sorts the old links by the test number in the filename (`…-<student>_<TEST>_…`) and the new rows by
   `resource_id`, pairing the i-th with the i-th. Only when the counts are equal and the years agree; every other group is reported,
   not guessed. It writes `data/visionias-urls.json` (`{old: new}`, 1,485 pairs on 2026-11-09). Repeatable, no browser needed.
2. `build.js` substitutes the new URL for the old one in every source (`questions.csv`, `ocr-questions.csv`, `link-copies.json`,
   `optionals.json`) at load, after the exclude list. The sources — including everything the OCR bot writes — are not touched, so
   there is nothing to merge with a bot commit and nothing to undo. A copy's questions follow its URL, so ~950 copies are searchable
   again with a working PDF immediately.
3. A copy with no live file keeps its old URL; `DOWN` in `app.js` already flags the old host, so only those get the notice (wording
   now "no longer serves this copy").
4. `ocr-pipeline.mjs` fetches the moved URL (`resolve()`) and prefers a member with one as the cluster's representative, so the
   ~155 test groups (926 booklets) that were unreachable can be OCR'd; the old URL stays the key so nothing already done repeats.
5. `--add-fresh` files live PDFs that match nothing we hold (19, e.g. 2015 toppers) as new link-only copies so they join the OCR list.
**Evidence for the ordering rule.** One group checked by eye (old test 2931 "The end cannot justify the means" ↔ new 3957; 4513
"Compassion" ↔ 3958), then 25 multi-booklet groups OCR'd with tesseract at the page where each old question starts: 69 decisive
matches, **0 swapped**, 77 too faint to judge. It is an inference, not a proof.
**Rejected.** *Rewriting URLs inside the source files* — the bot commits `optionals.json` daily and the mirror CSV is "never reflow";
a map is one reviewable file. *Matching by content hash* — the old files are unreachable. *Clicking each topper in Chrome* — the page
renders from one JSON, and it is public. *Dropping copies VisionIAS has withdrawn* — their questions are still valid and searchable.
**Reverse if.** VisionIAS publishes the old URL in the listing (then pair exactly), a wrong pairing is reported (find it with the
page/question in the card, fix the map), or the old host answers again (`DOWN`).


## DECISION-32 — PDFs are mirrored into Cloudflare R2, served from there, and every file is recorded in a manifest
*2026-11-09 · active · supersedes the "nothing is re-hosted" clause of DECISION-1 / INTENT-4 (from the moment `_meta.base` is set) · cites INTENT-13*
**Context.** Publishers' links die (DECISION-30: ~4,000 VisionIAS files; DECISION-31: only 1,525 of 4,027 survived the re-host), and the
OCR bot has already read ~47,000 questions that are only useful if the booklet they came from can still be opened. Hashin asked for the
files to be copied to R2 and served from there, with a record of every file name.
**Decision.**
1. `tools/mirror-pdfs.mjs` + `.github/workflows/mirror-pdfs.yml` (daily, resumable, 320-minute budget) download each PDF, check it starts
   with `%PDF-`, and PUT it to R2 as `<sha256>.pdf` (a short suffix if two different URLs hold identical bytes — one URL is one copy,
   INV-3). Plain S3 API with a hand-written SigV4 (zero dependencies, verified against AWS's published test vector; `selftest`).
2. `data/pdf-mirror.json` is the record: one line per copy URL — status (`pending ok failed gone skip dead`), key, sha256, bytes, topper,
   paper, source, and `was` = the old `cdn.visionias.in` URL the OCR rows in `data/*.csv` still carry. Never deleted from; sorted so a diff
   shows only what changed. Every R2 object also carries its origin URL in `x-amz-meta-src`, so the bucket alone can rebuild it.
   `verify --repair` lists the bucket and re-queues anything the manifest calls `ok` that is not there.
3. `build.js` substitutes `_meta.base + '/' + key` for a copy's URL **only** when `base` is set and that entry is `ok`, after DECISION-31's
   move. Source files keep their URLs, so OCR rows follow the copy. `MIRROR=off` disables it (the mirror tool needs origin URLs).
4. Not mirrored, by design: **992** Google Drive / Telegram links (no stable direct file; Drive's download needs an interstitial), and
   **2,537** VisionIAS copies VisionIAS no longer serves (nothing to fetch — they stay as DECISION-31 left them). So at most 5,601 of
   9,130 copies can be in R2 (~65 GB estimated).
5. INV-20 (manifest well-formed) and INV-21 (once serving, `index.html`/`README.md`/`build.js` may not still say nothing is re-hosted).
**Not done here — needed to go live:** the bucket, its API token (repo secrets `R2_*`, variable `MIRROR_ENABLED=true`), its public URL in
`_meta.base`, and rewriting the "nothing is re-hosted" copy (INV-21 lists the files).
**Rejected.** *Private bucket* — Hashin's explicit later instruction. *Internet Archive* — free but he chose R2 over it, and it gives no
per-file control. *Content-addressed key only* — two different copies with identical bytes would collapse into one copy. *Spoofing a
browser User-Agent for blocked hosts* — the tool identifies itself and records `gone`. *Committing the PDFs to git* — ~65 GB.
**Risk accepted, stated once.** This publishes coaching institutes' paid-course material from our own bucket. The earlier posture ("we only
link", INTENT-4) was why publishers had not objected; a takedown request now lands on Hashin and on the bucket. Removing a file = delete the
object and set its manifest entry to `gone`.
**Reverse if.** A publisher objects, Cloudflare flags the bucket, or R2 costs exceed what he will pay — set `_meta.base` back to `""` and
the site links to the publishers again with nothing else to undo.

**Amendment 2026-11-09 — a hard 100 GB cap and a monthly check** (Hashin: "add a monthly check, also don't store more than 100 GB at any case").
`mirror-pdfs.mjs run` lists the bucket first and starts from the larger of its real size and the manifest's; before each upload it refuses
the file if stored + file > 100 GB (decimal, the stricter reading), stops the whole run, leaves the rest `pending` and prints a workflow
warning. If the bucket cannot be listed the run aborts without uploading. `R2_MAX_GB` can lower the cap, never raise it. `mirror-usage.yml`
(1st of each month, read-only) writes bucket size, object count, an estimated storage cost (about $0.015 per GB over the free 10 GB — an
estimate from memory, operations not included) and any lost / unrecorded files to the run summary, warns at 80 %, and fails — which makes
GitHub email — if the bucket is over the cap or a file the manifest calls `ok` is missing. INV-22 checks the manifest's own total. This caps
**storage only**; read/operation charges and the credit card limit are Cloudflare- and bank-side and are not controlled from this repo.

**Amendment 2026-11-10 — the publisher's link by default, R2 only while it is down** (Hashin: "R2 should be served only when the original link is down.
fuse that into github actions nightly runs."). Supersedes point 3 above (build.js used to switch every `ok` file to R2 once `_meta.base` was set).
Now: the nightly `mirror-pdfs.mjs check` probes each mirrored file's **original** URL (a Range GET that must return `%PDF-` bytes), records `origin`
(`up`/`down`), `miss` and `checked` in the manifest, and marks an origin `down` after **two consecutive failed checks**; one success flips it back.
`build.js` serves R2 only for `status:ok` + `origin:down`; everything else links to the publisher. Guards: if the control request (our own site) fails the
run changes nothing; INV-23 fails if a copy is served from R2 whose origin is not `down`. A successful mirror download counts as `origin: up`. This also
narrows the public footprint (the bucket is reached only for dead links) and keeps INTENT-4's "we link to the publisher" true by default.
**Rejected.** *Serve R2 for everything* (the first implementation) — contradicts what Hashin asked and maximises the exposure. *Flip on one failure* — a bad
night would swap links. *HEAD requests* — some hosts refuse HEAD and a dead link can still answer 200 with an HTML page; the first bytes are the proof.
**Known risk.** A host that blocks GitHub's IP ranges but not visitors would be marked down and served from R2 unnecessarily; the check logs the failure reasons.
Full runbook and lessons: `docs/MIRROR.md`.

---

## DECISION-33 — A search reads a small word index, then only the text its cards need
*2026-11-05 · active, amended by DECISION-55 (cards read per-copy files; the trickle is gone) and DECISION-57 (the table is split by paper) · supersedes DECISION-17 (search mechanism, idle prefetch), DECISION-25 point 2 · cites INTENT-2, INTENT-8, INTENT-14, `docs/PERF-AUDIT-2026-10-23.md`*

**Decision.** `build.js` writes `data/ix/<first two letters>.json` (word → the numbers of the questions holding it, as gaps) and
`data/ix-refs.json` (question number → copies, and which part holds each number). A query fetches the refs once and one bucket per
term, and from those alone gets every count and the full ranking. It then fetches only the parts holding the open cards' questions.
- **Postings are per question, not per copy.** "All words" means all in one question; intersecting at copy level (the audit's sketch)
  would have matched a copy with each word in a different question.
- **A term matches at the start of a word**, in the question text and in topper names. "Exact phrase" reads the text of its candidates.
- **The cards re-check the text** with `matches()` instead of carrying question numbers into the part files, so a part from another build
  can only change which rows show, never attribute a row to the wrong copy.
- **Question numbers shift on every build**, so the index files carry a stamp `b`, sent as `?v=b`. Old refs + old buckets in the worker
  still agree. A bucket from a newer build makes the app re-fetch the refs (`cache:'reload'`, which `sw.js` sends to the network), once.
- **No idle text prefetch.** After someone's first search with a text match, the remaining parts trickle in at low priority (not on
  Save-Data/2G/3G), because the next search should not wait on text. A browse-only visitor downloads none of it.
- `-deep` files load per part and only when a visible row is cut, or a word matched only in a tail. Practice "Any" loads one random paper.

**Why.** The OCR passes took the corpus from 28k to 92k answers: DECISION-17's own "reverse if" (past ~3×). Every cold search downloaded all
question text, and the budget check went red on each OCR batch. Measured on the same data, real Chrome, 1.6 Mbps / 150 ms / 4× CPU, 3 runs each,
"complete" = result line settled and no card still loading:

| | before | after |
|---|---:|---:|
| `?q=federalism` complete / data until then | 15.1 s / 2,511 KB | **6.2 s / 801 KB** |
| `?q=ethics` | 15.2 s | **9.2 s** / 1,353 KB |
| `?q=judicial activism` | 15.1 s | **9.1 s** / 1,181 KB |
| `?q=india` (common word: 25 cards span 14 parts) | 15.2 s | 13.4 s / 2,274 KB |
| land, settle, type "judicial activism" | 10.5 s | **6.0 s** |
| 4G `?q=federalism` / `?q=india` | 2.9 s / 3.05 s | **1.6 s** / 3.0 s |
| `/`, browsing only: data | 1,963 KB | **197 KB** |
| Return visit, link-shaped, HTTP cache cleared: same word again | 0.26 s | 0.6–0.8 s |
| Return visit: a new word after the trickle | 0.5 s | 2.0–2.3 s |

The return-visit rows are the honest cost: before, a return visitor had everything. The audit's estimate of 3–4 s for a cold slow-4G search was
optimistic, because boot alone takes ~2.2 s of it. DECISION-17 rejected an inverted index because `qindex.bin` cost more bytes overall and only made
the count appear sooner; here the index replaces the text download, it does not sit on top of it.

**What search gives up** (Hashin chose this, INTENT-14). A word inside a word no longer matches: `water` 1,639 → 1,587 questions (no "groundwater",
"rainwater"), `ethics` 1,901 → 1,859 (no "bioethics"), `ism` 6,205 → 33. "Best match" no longer adds +0.5 for a copy containing the whole phrase: that needs text
the index does not have, so only ties among equal counts can order differently. Identical counts on 16 of 22 sampled queries; hyphenated queries are broader or better
(`cooperative-federalism` 0 → 175 copies, `self-help` 103 → 283, `e-commerce` 59 → 96, `e-governance` 175 → 176). `gs 2` 1,144 → 0: its old hits were "gs" inside words.

**Rejected.**
- *Copy-level postings* — wrong results, above.
- *Hashed, build-stable question ids in the postings* — survive skew without a stamp, but cost roughly 2× the bytes, and an OCR batch touches most buckets anyway.
- *Network-first refs* — simple, but a repeated search took 2.75 s against 0.26 s. Measured, then replaced.
- *Dropping the text entirely after the first search (no trickle)* — a new word on return took 7.8 s.
- *Keeping the idle prefetch for everyone* — 1.7 MB nobody who only browses asked for, growing with each OCR batch.
- *Raising the budgets again* — the audit's warning; search would have kept slowing with the corpus.

**Reverse if.** The word-start rule costs real searches (Search Console / GA `search` events with 0 results for parts of words): add a suffix index for
the long tokens, or fall back to scanning once the text has trickled in. If most searches are single very common words, the first 25 cards should stay closed
until tapped, since those are the queries with no gain.

**Enforced by.** `INV-24` rebuilds the expected word → question counts from the shard text and compares every bucket, and checks each number's refs against its row in its
part. `BUDGET search index`, `BUDGET index bucket`, `BUDGET app.js` (raised to 29 KB). Browser behaviour (no text on browse, recovery from a stale stamp, offline, simulated deploy)
was verified in real Chrome with throwaway scripts, not by `check.mjs`.

**Amendment (2026-12-05) — the `search index` budget goes 150 → 175 KB.** `BUDGET search index` was red on `main` at 159.3 KB (it was 120 KB on 2026-11-05). The cause is growth, not
a regression: 116,745 answers over 31,039 questions and 7,895 copies after the 2026-12-01 re-sweep (+1,280 copies) and the nightly OCR. Measured on that build: copy-id table 57 KB gzip (48-bit
hashes, incompressible, and must equal `cid()`, INV-14), question → copies rows 98 KB, the rest 4 KB. *Delta-coding each row* saves ~5 KB (→ ~155 KB: still over); *deduplicating
identical rows* saves ~3 KB of 98 (31,039 rows have 7,053 distinct values, but the pointer per question costs as much as the row it replaces). Either would also change what `app.js` reads while
it sits at 29.95 of its 30 KB. So the ceiling was raised, which is what `check.mjs` asks for when the corpus outgrows one. Cost to a visitor: ~9 KB more on the first search (once, then cached).
**Revisit if** the file passes ~200 KB: then split the rows by paper part (the client already fetches parts separately), so a query reads only the parts it needs.

## DECISION-34 — A unanimous `rank_N` in a file name fills a missing AIR; the rest are dumped for a human
*2026-11-10, GitHub issue #2 ("Missing AIRs for certain toppers … create a dump of missing data points and get it rectified via a script").*

603 of 1,705 toppers had no AIR because `fromFilename()` only read `AIR-N`, while VisionIAS/ForumIAS/NextIAS name files `…_aakash_om_trivedi_rank_73.pdf`.
Measured on the 534 toppers who have both: the `rank_N` number equals the known AIR for 519 (97 %). So `fromFilename()` also returns `rank`, kept on the copy
as `rk`, and `buildToppers()` uses it **only if no copy stated an AIR and every one of the person's copies gives the same number**. Result: 603 → 221 missing,
0 existing AIRs changed. Overrides still win. The remaining 221 are listed by `node tools/missing-air.mjs dump`; a maintainer fills `air`/`year`/`evidence` and
`apply` writes `verified: true` overrides (range-checked, never over an already-verified one).
**Rejected.** *Treat `rank_N` as `AIR-N` outright* — a first-copy-wins rank could override a correct AIR stated by a later copy. *Write the ~380 inferred numbers into
`toppers.overrides.json`* — churn in a hand-curated file, and they would be marked verified when they are not.
**Known risk / reverse if.** Two different people with one name whose copies each carry the same rank_N, or a coaching site whose "rank" is a test rank, would show a wrong
AIR (the 3 % of disagreements are not diagnosed). If a "Report a problem" shows that, add an override for the person; if it recurs, restrict the hint to VisionIAS.

## DECISION-35 — VisionIAS is mirrored first each night, and every unavailable VisionIAS link becomes a GitHub issue
*2026-11-10, INTENT-15. Extends DECISION-32; supersedes nothing.*

`mirror-pdfs.yml` now runs the mirror twice when it is a plain nightly (no `limit`, no `host`): VisionIAS (`--host visionias.in`, up to 150 min) and then everything
else (115 min), so VisionIAS never queues behind NextIAS/ForumIAS. A new step runs `tools/mirror-pdfs.mjs issues` (needs `issues: write`): for each VisionIAS entry that is
`ok` with `origin: down` (two failed nights), `gone`, or `failed` three times, it opens one issue labelled `link-down` carrying every fact held (topper, paper, current and
earlier link, what the publisher answered, first failure, our R2 copy with sha256/bytes — or "never mirrored") plus the manifest entry as JSON; when the link answers again the
next run comments and closes it. `check` now stores `why` and `since` per failing file for this. **State is in GitHub**, not the manifest: each issue carries a hidden hash of the
origin URL, and a run lists open `link-down` issues first, so a lost commit cannot duplicate issues. At most 50 new issues a run (`--max-new`); the rest wait for the next night.
**Rejected.** *One issue per night listing everything* — cannot be closed per file, and "full data" per file would hit the issue size limit. *All hosts* — one flaky publisher
could flood the tracker; `ISSUE_HOSTS` in the tool is a one-line list to widen. *Issues for the 2,537 `dead` `cdn.visionias.in` copies* — already known and permanent; they have
no file to lose.
**Known risk / reverse if.** A VisionIAS-wide outage or an IP block of GitHub's runners would open up to 50 issues a night until it ends; remove the `issues` step or empty
`ISSUE_HOSTS` to stop. A one-off 403 while *first* mirroring marks a file `gone` and opens an issue — it closes itself if a later `--retry-gone` run succeeds.
**Amendment (2026-12-13, issue #65).** Only a link the site shows can open an issue. The 2026-12-08 duplicate (VisionIAS test 1405 listed as GS1 and GS4) was dropped from the data, and on 2026-12-12 its manifest
line was set to `gone` as the runbook's takedown step says; that night `issues` read `gone` as "the publisher refused it" and opened #65 for a link nobody can reach. `issues` now reads `data/copies.json` (built with
`MIRROR=off` by the step before it) and skips any entry whose URL is not in it; an open issue for such an entry is closed as `not_planned` with "no longer on the site", never with "the link answered again".
If `copies.json` is missing or holds R2 URLs the live set is unknown and the old behaviour applies, with a message. **Rejected.** *Deleting the manifest line* — MIRROR.md §1 says never delete lines; the `gone` line is the record
that this file was taken down on purpose, and the takedown step depends on it. *A new `retired` status* — a second way to say "nobody links to this" that `build.js`, `status` and INV-20 would all have to learn;
the build's own copy list already is the truth. **Reverse if** a copy can be on the site under a URL other than the one its manifest line is keyed by (today they are the same string, `#page` stripped).

## DECISION-36 — Every copy is snapshotted on the Internet Archive by a nightly workflow, with the ledger committed to `data/wayback.json`
*2026-11-10, INTENT-16. Extends DECISION-32 (a second line of defence beside the R2 mirror); supersedes nothing.*

`wayback.yml` (04:15 UTC, gated by variable `WAYBACK_ENABLED`, secrets `IA_ACCESS` / `IA_SECRET`) builds with `MIRROR=off` (so `copies.json` lists the original URLs) and runs
`tools/wayback-save.mjs --require-keys --minutes 120`, then commits `data/wayback.json` — one sorted line per URL, `{ok, ts|already|err, at}` — so each night resumes where the last
stopped and shows a small diff. The authenticated Save Page Now API is required in CI (the anonymous endpoint allows almost no parallel sessions). Two answers are not failures:
"too many active sessions" waits 60 s and retries (up to 5), and "the same snapshot had been made N hours ago" counts as saved. A failure is retried only after 7 days, so a file
that is dead at the publisher is not hit every night for ever; `cdn.visionias.in` is skipped (403 to everyone). The ledger is excluded from the deploy and committing it triggers
nothing. The site does not link to the archived copies yet — this only builds the record.
**Found by measuring.** A 100-URL anonymous pilot saved 11; ~85 were session-limit answers recorded as failures. After the fix, against a mock archive.org: busy → retried then saved,
"already made" → saved, 404 → failed and skipped on the next run, `--require-keys` exits 1 without keys, `--minutes` stops starting new URLs.
**Rejected.** *Ledger in `.ocr/` (gitignored)* — a runner starts empty each night. *Ledger as a workflow cache or artifact* — evicted or expired silently; the repo already holds `pdf-mirror.json` the same way.
*Re-snapshotting yearly* — Internet Archive refuses a new capture within a year (`if_not_archived_within`), so there is nothing to gain from nightly re-asks.
**Known risk / reverse if.** If Internet Archive rate-limits GitHub's runner IPs, the busy-retry loop burns the 120 minutes with few saves; set `WAYBACK_ENABLED` to anything but `true` to stop. Keys that were ever pasted in chat must be rotated.
**Amendment (2026-11-10, same day).** Two manual dispatches queued behind a running one both checked out the commit that was `main` when they were *queued*, not when they started; the second's ledger
lacked the first's results and its push hit a merge conflict (run 42771506417: archived fine, commit failed, results lost — IA answers "same snapshot" next time, which counts as saved). Fix: the
checkout uses `ref: main`, fetched when the run starts. Also: a dropped connection (`fetch failed`, 8 of 20 in the first real run) is retried up to 3 times after 30 s and the cause (`network: ECONNREFUSED`) is recorded.

## DECISION-37 — R2 keeps VisionIAS only; every other file is deleted from R2 once the Internet Archive provably holds the identical bytes
*2026-11-11, INTENT-17. Extends DECISION-32 and DECISION-36; supersedes neither.*

**Context.** The first full pass left 5,508 files / 75.56 GB in R2 (`data/pdf-mirror.json`, origin/main 2026-11-11): NextIAS 36.7 GB, VisionIAS 14.5, ForumIAS 14.2, Vajiram 5.7, the rest ~4.5.
All 5,508 originals were up, so R2 served nothing. Only VisionIAS has shown that its links die (DECISION-30/31). Cost was ~$1/month; the reasons to shrink were the 100 GB cap and the exposure of
hosting paid material. The Internet Archive ledger (`data/wayback.json`) is the second line of defence (DECISION-36) but a ledger `ok` only means Save Page Now answered.
**Decision.**
1. `node tools/mirror-pdfs.mjs release` (new). A mirrored entry is released only when **all** hold: its origin is `up`; its host is not in `KEEP_HOSTS` (`visionias.in`); the ledger has it `ok`; and a proof passes —
   (a) the R2 object is read back and hashes to the manifest's `sha256`; (b) the Wayback **CDX index** lists a 200 capture of that URL whose payload SHA-1 (base32) equals the SHA-1 of those same bytes, so the Archive
   holds the identical file, not a login page or an older edition; (c) `/web/<timestamp>id_/<url>` plays back with `%PDF-`. Checked by hand on one real file: the CDX digest of the 2024-09-25 capture equalled the SHA-1 of the file
   we hold (its CDX `length` was 4.6 MB against 5.5 MB — compressed, so size is *not* a usable proof).
2. The entry becomes `status: "archived"` (`key`, `sha256`, `bytes` kept, `wb` = capture timestamp, `released` = date); the manifest is **saved before** the object is deleted, so a crash can only leave an unneeded
   object, never a lost file. The next run deletes any object an `archived` entry still has in the bucket — unless an `ok` entry now owns that key (identical bytes under another URL).
3. `check` keeps probing archived entries. `build.js`: an `archived` entry whose origin is `down` serves `https://web.archive.org/web/<wb>id_/<url>` (same kill switch as R2: `_meta.base = ""` turns it off).
   INV-23 covers both kinds of substitution; INV-20 validates archived entries. Without this, releasing a file would leave a dead button where the FAQ promises a backup.
4. `.github/workflows/release-r2.yml`, 07:30 UTC (after `wayback.yml`), 90 minutes, shares the `mirror-pdfs` concurrency group. **Dry by default**: it deletes only when repository variable `RELEASE_ENABLED=true`; otherwise it proves
   a sample of 60 and reports. Paced 1.5 s per Archive request (~3 s a file, ~1,500 files a night); six busy answers in a row stop the run early.
5. Wording (INV-21's rule: update every claim): "a mirror is kept" → "a backup copy is kept" (R2 or Internet Archive) in `index.html` FAQ, `README.md`, `build.js` (FAQ, llms/about text, dataset README, JSON-LD attribution).
**Expected effect.** Of 75.56 GB, ~61 GB is on non-kept hosts and becomes releasable as the ledger fills; ~14.5 GB (VisionIAS) stays. The ledger covered 160 URLs when this was written, so it takes weeks, and every file whose
bytes the Archive does not hold stays in R2.
**Rejected.** *Trust the ledger alone* — SPN `already` can mean any 200 capture, possibly another edition. *Compare sizes* — CDX length is compressed. *Download from the publisher to hash* — dead links are the case this is for.
*Delete from R2 when the ledger covers it, then link the Archive for everything* — the Archive is not a CDN; the publisher stays the default. *Include VisionIAS* — its files move without notice, and `cdn.visionias.in` is unarchivable.
**Known risk / reverse if.** The Archive can exclude or remove a capture later (robots exclusion, takedown); a released file would then exist nowhere. `check` still warns when an archived original goes down, and the
Archive copy can be re-verified by `release --dry`-style proof, but there is no scheduled re-proof of already-released files. Reverse: set `RELEASE_ENABLED` to anything but `true`; to refill R2, reset an entry to `pending`.
**Verified.** Against a mock R2 + mock Archive (scratchpad): release; a different-version capture, no capture, not in ledger, origin down, HTML playback, corrupted R2 object, kept host → all stay; a leftover object from an
interrupted run is deleted; a key owned by an `ok` entry is not; second run deletes nothing; `--dry` changes nothing. `npm run check` 38/38, and INV-23 fails when an Archive-served copy's origin is not down. **Not verified:**
the workflow on GitHub, `release` against the real bucket, or the CDX proof at scale against real Archive rate limits.
**Amendment 2026-11-30 — switched on.** `RELEASE_ENABLED=true`. First real run (dispatched, `max` 20): 19 released (0.19 GB), 1 kept (the Archive holds a different version); the bucket listing then read 5,489 objects / 75.37 GB with 0 lost and 0 unrecorded; three released files play back `%PDF-` from `web.archive.org/web/<wb>id_/…` and are 404 on R2. First full run (dispatched 2026-11-30, ~90 min): 1,661 tried, 1,385 released (20.89 GB), 37 left by the time cap; bucket 4,104 objects / 54.48 GB, 0 lost, 0 unrecorded; four random released files play back `%PDF-` from the Archive and are 404 on R2. Kept: 122 R2 read-backs failed (`fetch failed`), 46 captures did not play back, 39 different versions, 32 no 200 capture — all retried nightly. No Archive rate-limit stop at this scale.

**Amendment (2026-12-14):** archive.org rate-limits the proof requests (HTTP 429) from GitHub runners; quitting after 6 refusals released nothing for five nights. `release` now pauses the run on a refusal (5, 10, 20, 30 min; env `IA_BACKOFF_MS`, `IA_BACKOFFS`=4), doubles the request gap (`IA_GAP_MS`, default 3 s, max 20 s) and retries the same file, one file at a time. The rule is unchanged: a file leaves R2 only when the Archive provably holds the identical bytes.

## DECISION-38 — The VisionIAS URL map is built from exact file names, not from booklet order
*2026-11-30. Supersedes DECISION-31's pairing rule (points 1 and 5); its build-time substitution (points 2–4) stands.*
**Context.** Asked to look for copies VisionIAS has that we lack, the public `tac.json` showed 21 live files no copy pointed at. A logged-in VisionIAS
account (Hashin's, in Chrome) sees one more field: `POST /student/module/ajax/resources.php?f=resources_data` (body `type=toppers_answers`) returns every
row's original `location` (`visionresources.s3.amazonaws.com/toppersanswerbooklet/<file>` — a private bucket, 403 to everyone), and `<file>` is exactly
the file name of our old `cdn.visionias.in` link. Joined with `tac.json` on `resource_id`, that is an exact old → new pairing. It showed DECISION-31's
inference was wrong: in **407 of 1,107** multi-booklet (name, rank, subject) groups the test-number order and the `resource_id` order disagree. Of the
1,485 pairs in the map, 1,076 were right, **262 opened another booklet** of the same topper and paper, and **147 opened a file that belongs to another
booklet** while VisionIAS has no file for theirs. The 21 "new" files were all booklets we hold under dead links. VisionIAS serves no copy we lack.
**Decision.**
1. `tools/visionias-urls.mjs --exact <file>` rebuilds the map from exact pairs (`{"<old file name>": "<new url>"}`), authoritative: an old link it does not
   name is left unpaired. `tools/visionias-exact.js`, pasted into the browser console on visionias.in while logged in, saves that file. Only the pairs are
   saved — no cookie or token. The map now holds **1,523 pairs = every distinct live VisionIAS file**, each claimed once.
2. Without `--exact` the tool keeps the map and infers only a pair that cannot be wrong: a group with exactly one old copy and one listing row. The
   order-based rule is deleted. A re-run without the file leaves today's map byte-identical (checked).
3. `mirror-pdfs.mjs plan` refreshes `was`, `topper` and `paper` on an existing manifest entry when the map gives its file a different owner, so the
   nightly run corrects the 428 stale entries itself (the manifest is the bot's file; it is not edited by hand).
**Evidence.** Content check by OCR (tesseract) of the page holding each copy's first stored question: of 14 random corrected pairs, 12 match only the new
file, 0 match the old one, 2 unreadable on both; of 10 random newly paired copies, 10 match (3 a page off from the stored page). Spot check: Aayushi
Bansal's three 2024 Essay booklets were reversed. OCR text was not affected: no VisionIAS row in `ocr-questions.csv` was added after the move, and the 5
optional copies OCR'd since went through pairs the exact data confirms — every question was read from the right booklet; only links were wrong.
**Effect.** 262 copies now open the right PDF, 185 dead copies open again, 147 go back to "no longer serves this copy" — honest, where they used to open
someone else's test.
**Rejected.** *Keep inferring multi-booklet groups by another order (year, page count)* — the exact data exists; any heuristic re-creates silent swaps.
*Commit the logged-in response* — it is VisionIAS's private data; the map already is the useful part of it. *Hand-edit `pdf-mirror.json`* — the nightly
bot commits it; the `plan` fix converges without a merge conflict.
**Reverse if.** VisionIAS publishes the old URL in `tac.json` (then read it from there), or the endpoint stops returning `location` (then the map stands
as it is and new booklets are paired 1:1 only).


## DECISION-39 — Rules for a bulk re-sweep of coaching sites
*2026-12-01. Extends DECISION-22 (name collisions); supersedes nothing.*
**Context.** A sweep of every ingested coaching site found 1,280 copies we did not hold (ForumIAS's per-topper blog posts, Shankar IAS's 2020–24 lists, Shubhra
Ranjan's 2020–24 PSIR copies, Lukmaan's 2023–25 Drive folders, Sleepy Classes, Vishnu IAS, Level Up). At that volume each copy cannot be opened by hand.
**Decision.**
1. **Find, don't guess:** the site's own listing (sitemap toppers page, WordPress REST `posts?categories=` / `media?mime_type=application/pdf`, a Drive folder's
   `embeddedfolderview`, a server-rendered list), or the page as the browser renders it. Never call a private API by guessing its headers.
2. **In scope:** UPSC CSE Mains answer copies (topper's own test-series or mock copies). Out: state PCS (UPPSC, TGPSC…), IFoS posts, notes, model answers,
   question papers, schedules, and "how I prepared" articles.
3. **Duplicates:** a URL we hold (decoded, case-folded; Drive by file id, a Lukmaan topper folder also by its subfolders and files) is skipped; a file of
   the same topper with the same byte size as a held or another new file is a re-upload and skipped. A file must answer 200 with a PDF content type.
4. **Paper:** from the file name or link text (GS I–IV, Essay, the optional's name); an unlabelled "Test N" / "MGP Copy N" is `Other` (as NextIAS's
   unlabelled booklets). An optional copy whose subject neither the page nor our own data for that topper names is left out.
5. **Names:** a match to an existing topper with a different AIR in a different year is the same person re-attempting when the name is distinctive;
   for a common name (Rohit Kumar, Manoj Kumar, Preeti Kumari…) it is **held out** for Hashin, not tagged and not merged. The batch adds no new same-year
   AIR conflict (13 before, the same 13 after).
**Rejected.** *Tagging every uncertain name `(AIR n)`* — splits re-attempters into two profiles on a guess. *Downloading every file to hash it* — ~20 GB;
size plus the publisher's own page is enough to catch re-uploads.
**Amendment (2026-12-07): a re-upload can change the bytes.** UnlockIAS's year folders re-share other publishers' files under the publisher's own file name
(`VajiramRavi_<Vajiram's file name incl. its hash>`, `LukmaanIAS_<topper>_Ethics/TEST -N`, `VisionIAS Toppers Answer Booklet <name> (N)`), often re-saved
("Redacted", "compressed"), so the size differs from the file we hold. Rule 3 adds: a file is also a re-upload when its name carries a held URL's file hash, or the same
publisher + topper + test number as a held copy, or it is a publisher's numbered booklet set we already list for that topper (even when our links to it are dead). Same-AIR
check: a new name with the AIR/year of an existing topper is that topper (UnlockIAS's "Jayant", "Yashvi", "Vasant Dabholkar" = our "Jayant Garg", "Yashvi Jain",
"Dabholkar Vasant Prasad"), so the batch keeps the existing spelling. *Rejected:* adding the live re-uploads of dead VisionIAS booklets as copies — each would show
twice on the topper's page; reviving a dead link is a separate question for Hashin.

## DECISION-40 — Optional subjects get their own syllabus topics; every optional copy is OCR'd on its own, Maths included
*2026-12-01 · active · cites INTENT-1, INTENT-18 · amends DECISION-17's "Optional chip = subject list" Practice shape*
**Asked.** Hashin: Practice for all optionals, OCR that covers them, and "the topic linkages of individual questions so that the student can choose
the topic from which they see the questions and compare between toppers" (INTENT-18). Before this: optional questions had no topic at all
(`data/syllabus.json` is GS1–4 + Essay; issue #13), Practice could pick a subject only, and Mathematics/Statistics were thrown away at `emit`.
**Decision.**
1. **Topics.** `data/syllabus-optionals.json` (hand-authored, source-only, not deployed) holds one paper per optional subject, keyed exactly as
   `optionals.json` spells it: the official UPSC syllabus as nodes grouped `g` = Paper I / Paper II, each with lowercase keywords, scored by the same
   `mapSyllabus()` as GS. Two differences, both only for optional subjects: the threshold is `min` = 3 (one subject term is evidence inside one subject;
   GS keeps 8), and a keyword must start a word (one hit now suffices, so "cultural" must not fire inside "agricultural", "sco" inside "Moscow"). GS mapping
   is unchanged byte for byte. Forest Service (IFS) Mains questions are GS-style, so it reuses the GS nodes (`same`). Psychology has no readable copy yet, so no syllabus.
2. **What the app reads.** `build.js` writes `data/topics.json` — ids, titles, Paper I/II groups for GS and every optional subject, no keywords —
   and the app loads it instead of `syllabus.json`: 10.8 KB gzip, *less* than the 11.4 KB `syllabus.json` it replaces while covering 13 more subjects.
3. **The app.** Practice → Optional → Subject → **Topic** (a third picker, Paper I/II groups, counts); the seen-list key includes the topic. The Optionals
   tab's subject view gets a "Show" picker: Copies (default), Every question, or one topic — a topic lists its questions most-answered first, each opening
   to the toppers who answered it (the same `questionCard()` as the Questions view), and its Practise button carries the topic. Optional topics also appear
   in Browse's syllabus filter and `?syl=` links.
4. **OCR.** `ocr-pipeline.mjs`: an optional-subject copy is never clustered (`testKey()` returns null). `emit` gives questions only to the copy actually read
   (page anchors are per copy), so a clustered member — 102 VisionIAS Sociology, 79 Shubhra Ranjan PSIR, 10 Vishnu IAS Anthropology… — got none, ever.
   Each is now read itself by the nightly Gemini run (~2,000 requests, about a night of the free quota, which has sat idle at 0 units since late November).
   Mathematics/Statistics are kept: `cleanNotationQuestion()` replaces the prose filters for them (keeps the LaTeX, strips numbering and the trailing "(10)"
   marks), and `build.js` `mathText()` renders LaTeX as Unicode text ("(dy)/(dx)", "∫₀¹", "λ₁") for display and search; the source keeps the LaTeX.
   An optional booklet whose every top strip came back NONE is re-read once as whole pages (`wholePage` on its record).
**Measured.** Offline `plan → salvage → emit` over the real nightly cache (no API calls): Mathematics 0 → 76 copies / 1,319 questions (937 distinct after
dedupe), Sociology +5 copies; committed in `optionals.json` (1,390 questions added, nothing else changed — compared field by field). Topic coverage of
distinct optional questions: Sociology 93 %, PSIR 88, Public Administration 99, Law 93, History 89, Anthropology 94, Mathematics 86, Geography 90,
Medical Science 91, IFS 80, Economics 83, Chemistry 96, Philosophy 92. Samples of 15–40 per subject read by hand; the misfires found (substring hits,
over-generic words like "demand", "management", "z =") were fixed. Most of what stays unmapped is a context-less sub-part ("What is the gold standard
test?") or a GS question filed under an optional in the source data.
**Rejected.**
- *Topics in the optional shard rows only, no titles file* — the pickers need titles before any shard arrives; `topics.json` is smaller than what it replaced.
- *Keep the keywords in `syllabus.json` and serve it* — 4× the bytes, read only by `build.js`.
- *Copy a cluster representative's questions to every member with no page* — the copy's own PDF is a click away; a question with no page, possibly from a
  different printing, is worse than reading the copy. The quota was idle.
- *Typeset Maths with KaTeX from a CDN* — another lazy dependency for 4 % of questions; the Unicode text reads fine on a phone and stays searchable.
- *Ask Gemini for the topic in the OCR pass* — the open question in INTENT.md; still not green-lit, and keywords got 80–99 % for free.
**Reverse if.** A subject's coverage falls under 75 % (INV-25 fails: add keywords, it means the OCR now reads a new vocabulary), or students report a
topic holding questions that do not belong — tighten that node's keywords before touching `min`. If a whole-page re-read still yields nothing, the booklet
has no printed question (handwritten prompt) — leave it.
**Enforced by.** INV-25 (every optional subject with questions has a syllabus, every topic id exists, ≥ 75 % coverage per subject with 40+ questions);
BUDGET `topics` (13 KB); BUDGET `app.js` raised 29 → 30 KB for the pickers (~0.9 KB); INV-10/INV-11 cover `topics.json` (generated) and
`syllabus-optionals.json` (not deployed).


## DECISION-41 — The OCR pipeline reads a Google Drive folder as one booklet
*2026-12-01. Extends DECISION-31's `resolve()` and the nightly Gemini OCR; supersedes nothing. (DECISION-40 is taken on the `optionals-practice-ocr-syllabus` branch.)*
**Context.** Lukmaan IAS files a topper's test copies as a Drive *folder*, and each folder is one copy in our data (~310 copies after DECISION-39). The pipeline
only read single PDFs, so `resolve()` returned no URL for a folder and every Lukmaan copy stayed out of search. Hashin: "make the OCR pipeline read Lukmaan Drive folders too".
**Decision.**
1. `resolve()` maps a folder link to `gdrive-folder:<id>`; `getPdf()` lists the folder's **own** files from Drive's public `embeddedfolderview` (not its
   subfolders — a Lukmaan topper folder's subfolders are separate copies in our data), keeps those that start `%PDF-`, in natural name order, fetches each
   from `drive.usercontent.google.com/download?…&confirm=t` (no virus-scan interstitial on large files), and joins them with `pdfunite` (poppler, already
   installed in CI). Everything downstream — caching by URL hash, page rendering, Gemini, emit — works on that one booklet unchanged; page N is page N of the join.
2. A folder may be read up to 400 pages (a single booklet stays at 120): one folder is a whole test series.
3. Lukmaan joins the known-scan sources (free-pass download skipped): 6 of 6 sampled folders had no usable text layer, and skipping it saves fetching each folder twice.
4. In the Gemini queue, folders come after single booklets (after the re-OCR queue), so a quota-limited run spends itself on booklets first.
**Evidence.** Six real Lukmaan folders: all files fetched and joined (2–6 PDFs each, 16–344 pages, 7–133 MB); pages 1, 200 and 344 of the largest render, and page 200 carries the
printed question at the top as the strip OCR expects. `plan` → `freepass` → `status` puts all 314 Lukmaan units in the vision queue. The patch also applies cleanly on top of
the `optionals-practice-ocr-syllabus` branch's `ocr-pipeline.mjs`.
**Not verified.** A Gemini call on a joined folder (no API key locally) — the first nightly run is the test. A question's `#page=N` anchor on a folder link opens the folder,
not the page (Drive has no page anchor for a folder); harmless.
**Cost.** Measured folders average ~130 pages, so ~41,000 pages ≈ 6,900 Gemini requests on the free tier — weeks of nightly quota, queued behind single booklets.

## DECISION-42 — The nightly OCR uses every free model that reads as well as Flash-Lite, with Gemma 4 as overflow
*2026-12-01. Changes `ocr-pipeline.mjs gemini` / `bench` and `ocr-gemini.yml`; supersedes the flash-lite-only rotation (2026-09-19 addendum to DECISION-21's
concurrency fix) and its 550-request cap. (DECISION-40 is taken on the `optionals-practice-ocr-syllabus` branch.)*
**Context.** The OCR queue is growing again (DECISION-39's +1,280 copies; DECISION-41's Lukmaan folders alone ~6,900 requests). AI Studio → Rate limits for the
project (read 2026-12-01) showed the old four-name rotation was really **two** quotas: `gemini-flash-lite-latest` and the retired `gemini-3.1-flash-lite-preview`
(shut down 2026-05-25, still answering) draw on the 3.5 and 3.1 Flash-Lite counters — 40+ October run logs agree (each pair summed to ~500/day; best day 961).
The same page lists every free model: 3.x Flash-Lite 15/min · 250K tokens/min · 500/day; Gemini 4 Hydrogen, 3.8 / 3.6 / 3 Flash 5/min · 20/day;
**Gemma 4 26B and 31B 30/min · 16K tokens/min · 14,400/day**; the rest are zero, audio, embedding or yes/no-only (Decision 1).
**Evidence — `bench --truth 5 --pages 18`.** Five upsckata booklets (Essay, GS1–4), 15 six-page batches per model, scored against the 32 questions upsckata typed
for those pages. Three of the 32 are upsckata noise (a line of handwritten answer, an answer outline, a sub-part list) that no model returns, so 29 is the
ceiling; a GS4 case study read as separate A/B parts counts as a miss plus extras. Recall below is on the batches each model answered.

| model | answered | recall | s/request | input tokens | note |
|---|---|---|---|---|---|
| `gemini-3.1-flash-lite` | 15/15 | 91 % (29/32 — every real one) | 13 | 6,797 | best |
| `gemini-3.5-flash-lite` | 15/15 | 84 % (27/32) | 6 | 6,797 | gap is A/B splitting, not misses |
| `gemini-3-flash-preview` | 15/15 | 84 % | 7 | 6,797 | same reads as 3.5 |
| `gemini-4-hydrogen` | 7/15 | 67 % (6/9) | 14 | 6,836 | 20/day spent (part of it by a stalled first run) |
| `gemini-3.6-flash` | 9/15 | 80 % (12/15) | 105 | 6,783 | 20/day spent; slow |
| `gemini-3.8-flash` | 0/15 | — | — | — | 503 "high demand" on every request |
| `gemma-4-26b-a4b-it` | 15/15 | 78 % (25/32) | 73 | 1,820 | missed GS4 sub-parts on pp. 7–13 |
| `gemma-4-31b-it` | 10/15 | 81 % (17/21) | 68 | 1,820 | 5 batches lost to 503s |

Gemma downsizes each page to ~300 tokens (Gemini: ~1,130), and on the dense whole-page GS4 strips it returned nothing where 3.1 Flash-Lite read
"Gandhi…", "Kant's categorical imperative…", "Emotional intelligence…". Everywhere else it read the same questions, worded the same (fidelity 0.86–0.89 for all).
**Decision.**
1. `MODEL_LIMITS` in `ocr-pipeline.mjs` holds each model's free limits; every model is paced by its own requests/min **and** input tokens/min (at the tokens
   its requests have actually cost), replacing the single global gap. Each batch goes to the main model free soonest, ties to the earlier name.
2. `OCR_MODELS` (strongest first): 3.1 Flash-Lite, 3.5 Flash-Lite, 3 Flash Preview, Hydrogen, 3.6 Flash. Left out: 3.8 Flash (503s), the two aliases (no quota of their own).
3. `OCR_FALLBACK`: Gemma 4 26B, then 31B — used **only after every main model has spent its day**, so Gemma never reads a batch a better model could;
   it still finds ~86 % of the real questions, against 0 % for a booklet left in the queue.
4. Gemma's quota outlasts any run, so "every model 429'd" no longer ends one: `--minutes 300` stops new requests in time to commit inside the 350-minute
   job timeout (a run was already killed by it once, 2026-09-18). Booklets not finished are left un-done and resumed next run. `--concurrency 12`.
5. Every request has a 4-minute limit (`AbortSignal.timeout`): an overloaded model can hold a request silently, and Node waits 5 minutes per attempt otherwise.
6. `bench --truth N` scores models against `questions.csv`'s typed questions; models run side by side, each at its own pace.
**Not verified.** A real nightly run: Gemma throughput is an estimate — ~70 s a request and 12 workers ≈ 10 requests/min once Flash-Lite is spent, so roughly
1,000 + ~60 + ~7,000 requests a day against ~1,000 before. Whether Gemma's thinking can be switched off (it spent ~2,300 thinking tokens a request). Optional
subjects and Drive folders were not in the bench sample.
**Revisit when** a Flash-Lite successor appears, 3.8 Flash stops returning 503, or the nightly yield report shows Gemma-read GS4 booklets running low — each
question records its `model`, so those can be re-queued for Flash-Lite with `redo`.
**Amendment (2026-12-01, first real run).** Run 46597017862 (the 01:00 UTC cron, started by GitHub at 07:16) began before the 08:00 UTC Pacific
reset with every Gemini quota already spent, and a model dropped for its day stayed dropped for the whole run: ~1,060 Gemini requests went unused for 4 h.
Gemma carried it (26B 853, 31B 314, Gemini 21) at ~4 requests/min, not the ~10 estimated above; 25 timeouts, 31 network errors, 15 batches left for the next
run. Its GS4 yield matched Gemini's (102 booklets, 13.9 questions against a median of 15.0; Gemini 14.1 / 14.8); its 18 handwritten Lukmaan Essay booklets read poorly.
Two changes: (1) a per-day 429 drops a model **until the next Pacific midnight** (`nextPacificMidnight()`, +2 min), after which it is used again with a fresh
cap; (2) the run ends with `timing` lines per model (answered, median / p90 latency, slot waits, failures by kind) and the workers' download and render time,
since `pdftoppm` is synchronous and stalls every worker. Concurrency is unchanged until a run's timing lines say what limits Gemma.
**Amendment 2 (2026-12-01, second run).** Run 46695658857 (16:40 cron, first with a full day of Gemini quota) used all of it as designed: the three 20/day models were
spent by 17:18, both Flash-Lites by 18:26 (~1,060 requests in 98 min), Gemma read the rest, 1,535 requests in all. It then **failed with exit code 13** (unsettled top-level await)
at the end of the time budget, printed no summary, and the commit step was skipped: a request's 4-minute limit is `AbortSignal.timeout`, an unref'd timer, so when the other
workers had finished and one request was still hung, Node exited instead of waiting for the abort. Reproduced on a mock (a request answered only by its abort signal: old code
exits 13). Fixes: a ref'd `setInterval` keeps the process alive while workers run; a **watchdog** ends the run 12 min after `--minutes` (`--grace` for tests), logging what each
stuck worker was waiting on; the commit step now runs `if: !cancelled()`, so a failed Gemini pass still commits what is in `.ocr`. The 1,535 requests' pages were saved to
the cache; the next run's emit commits them.

**Amendment 3 (2026-12-02, first run on the merged code).** Run 46820277935 (05:52–11:07 UTC) ended on its own with a bot commit (+349 booklets, all Lukmaan IAS; it
included run 2's saved pages) and a deploy: the reset revival fired at 08:02:02, the watchdog fired once, 1,414 requests. The timing lines then showed why it was slow:
**233 of its 300 minutes were `pdftoppm`**, run with `spawnSync`, which froze all 12 workers (no request sent, read or timed while a page rendered), so Flash-Lite ran at
~5 requests/min against its 15 and every latency read ~10× too long. Gemma's other limit is Google's: 970 HTTP 503 against 399 answers (median 75–84 s), which
more concurrency cannot fix. Quality is unchanged by the model: 27.0 / 27.9 questions per 100 pages for Gemma 26B / 31B against 26.6–28.2 for the Flash-Lites.
Also found: the watchdog listed 55 "busy" workers, 47 of them stale (a job whose download failed returned before its `busy.delete`); ~47 Lukmaan Drive files failed to
download without a log line; and `getPdf` cleared its 45 s timer once the headers arrived, so a stalled body had no limit. Fixes: `renderPageAsync` (spawn, at most
`RENDER_PAR` = min(4, cores) at once, a 120 s kill) renders a request's pages in parallel and in page order (the <<CUT>> stitch needs the order); the busy entry is
dropped in a `finally`; a 240 s timer covers the body; a failed download logs `download failed (<why>) after Ns: <url>`. The `timing workers` line now reads "summed over workers".

**Amendment 4 (2026-12-04, run 46982580457, the first with async rendering).** Gemma-only (all Gemini quota was spent), it made 1,996 requests (26B 1,416, 31B 580),
243 units, +352 booklets, rendering down to 70 summed minutes. It was then limited by Gemma's 503s (2,540 failed attempts against 1,996 answers) and by our own pacer:
each Gemma model ran ~7.5 attempts/min, which is its 16k tokens/min at ~2k tokens a request (`slotCost`), with the 503s paying for slots like answers did. A 503 is now
refunded (`refundSlot`) — the room it reserved goes back, because a request refused as overloaded was probably never counted. **Unverified against Google:** if it does
count them, the next answer is a per-minute 429, which already waits and retries; the `429/min` figure in the `timing` line is the signal to read (a few is fine; a run of them
means revert). Rejected for now: raising `--concurrency` (the 503s would just fail faster) and a longer 503 back-off.

## DECISION-43 — An optional copy that is a Google Drive folder is split into one entry per PDF
*2026-12-01 · active · cites DECISION-17, DECISION-22, DECISION-40 · narrows where DECISION-41 applies (its folder reader stays for every folder not split)*
**Context.** 67 optional copies (64 Lukmaan IAS Public Administration and Sociology, after DECISION-39's re-sweep added 8) were Drive *folder* links. A folder
is one row on the site but holds a topper's whole test series. DECISION-41 lets the OCR read a folder as one joined booklet, but a joined booklet is still one card
with no test named, its `#page=N` anchors open the folder rather than the page, and one folder is ~130 pages of Gemini quota in a single unit. Drive lists a
public folder to anyone at `drive.google.com/embeddedfolderview?id=<id>` (plain HTML: file id, name and type per item; no login, no key).
**Decision.** `tools/drive-folders.mjs` (dry by default, `--write`) replaces each optional folder entry with one entry per PDF in it:
`https://drive.google.com/file/d/<id>/view`, the folder entry's topper/subject/air/year/marks/source/by/verified unchanged, `note` = the test ("Test 11",
"Mock Test 4", "Test 4 · 2018 series"), `folder` = the folder's URL (build.js ignores it; a re-run lists the folder again and appends only new PDFs). Each URL is
one copy (DECISION-17); the topper is the folder's, so no name is matched to anyone (DECISION-22). Result: 67 folders → **299 entries** (290 Public
Administration, 9 Sociology). A folder's `questions` are never copied to its files (their pages would be the join's); there were none yet.
Hashin chose, on the dry run:
1. **The same booklet uploaded twice is skipped.** No two files were byte-identical, but pages rendered side by side found 3 re-uploads (Nupur Goel Tests 4
   and 5, Priyanka Goel Test 2): identical pages, different bytes. They are in the tool's `SKIP`, with the reason.
2. **A test sat twice is labelled by its sitting**, read off the cover (`NOTE`): another year's series or another date — Nupur Goel, Anushka Jain, Satvik
   Sharma, and Swati Arya (2024 mocks, 2025-26 tests, and four booklets on another institute's answer sheet, "other series"). Files named only after the
   topper get their test number from the cover. Anything else that repeats is numbered "(1)", "(2)".
3. **An empty folder is removed.** Rohit Singhal, Jayant Puri and Avnish Tripathi's folders list fine but hold nothing for a logged-out visitor.
A sub-folder is listed too, unless it is a copy of its own in either source file: one Lukmaan PA folder contains an "ETHICS" folder that is a separate GS4 copy
in `link-copies.json`, and without that rule its two files were filed as Soham Shailendra's Public Administration tests.
**Rejected.** *Leave optional folders to DECISION-41's joined read* — works, but one card per series with no test named and no page anchors. *One entry per
folder pointing at its first PDF* — hides every other test. *Byte hash alone for duplicates* — missed all three re-uploads. *The Drive API* — needs a key.
**Not done.** The 246 folder copies in `link-copies.json` (Lukmaan GS4/Essay/Other) are untouched; DECISION-41 reads them. The tool is written for `optionals.json`'s
shape; splitting those is a separate choice (GS copies are question-searchable, so it touches more of the site).
**Reverse if.** Drive stops serving `embeddedfolderview` without login (the split entries stand; new files need adding by hand), or Lukmaan replaces files in place
(a removed file id 404s and the nightly `mirror-pdfs.yml` check reports it like any dead link).

## DECISION-44 — A GS/Essay copy that is a Google Drive folder is split into one entry per PDF, its paper read per file
*2026-12-01 · active · extends DECISION-43 to `link-copies.json` · cites DECISION-17, DECISION-22 · leaves DECISION-41's folder reader with no folder to read (kept for any added later)*
**Context.** DECISION-43 split the optional folders and left the 246 Lukmaan GS/Essay folder copies in `link-copies.json` (GS4 152, Essay 59, Other 34, GS2 1) to
DECISION-41's joined read. Listing them (`embeddedfolderview`, 693 PDFs, 9.0 GB hashed) showed a folder's paper is not its files' paper, and a folder is not always its topper's:
- Riddhima Shrivastava's "Ethics" folder holds four essay tests; Nelli Harika's Essay folder has an ETHICS sub-folder; the "Other" folders ("Gs Test Copies") are 1 each of
  GS1–4 by test, and only the cover says which ("GS TEST 12" is printed "TEST XII (MOCK TEST IV) · PAPER I"). A joined read files them all under one paper.
- Riddhima Shrivastava's link opens Chandrima Attri's folder (5 files byte-identical to hers, her name on the covers); Pratyush Pandey's GS folder holds one Navneet Mann booklet.
- Lukmaan linked 11 toppers' folders twice, a year apart (one per year's post): the same booklets re-uploaded, which a joined read would OCR and show twice.
**Decision.** `tools/drive-folders.mjs --file data/link-copies.json` (dry by default) replaces each folder entry with one entry per PDF, as DECISION-43 does, plus:
1. **Paper per file**: a file whose name (sub-folder included) says Essay / Ethics / case study / Polity / GS 2 takes that paper; otherwise the folder's. `COVER` (file id →
   [paper, label]) holds 137 covers read by eye (rendered with `pdftoppm`), mostly the "Other" folders. Result: GS4 464, Essay 145, GS2 22, GS3 12, GS1 9, Other 2 (a Paper II & III
   booklet, and one with no cover).
2. **Duplicates across folders**: byte hash across every folder (`--hash`), and same page count + identical renders for re-uploads with other bytes (27, in `SKIP`). A folder entry
   whose every PDF is already a copy is removed (11). The first-listed folder's copy stays.
3. **Labels** from the file name ("Test N", "Mock Test N", "Ethics SURE Day N", "Case Study Day N", Lukmaan's spellings "tets -3", "Ethics T3", "lkm 1", "( E4)"), else the cover;
   one test number sat in two series is labelled by the series printed on the cover ("Test 3 · 2024 series"). Numbering "(1)/(2)" counts per paper.
4. **Wrong topper**, only where the cover name agrees with our record (DECISION-22): `WRONG` removes Riddhima Shrivastava's Lukmaan folder entry (its files are Chandrima Attri's,
   already copies); `MOVE` files the Navneet Mann booklet under Navneet Mann (AIR 33, 2019 = our record) and the "Aayush Gupta" AIR 98/2020 folder's two booklets under
   **Ayush Gupta** — the covers say AYUSH, and they are other answer books than AIR 74 Aayush Gupta's for the same tests (marked 116.5 vs 106).
5. Not answer copies are skipped (a printed test schedule; Manuj Jindal's typed essay-strategy note). Empty folders are removed as in DECISION-43 (6; Neeharika Tomar leaves the site).
Hashin approved the dry run as proposed (2026-12-01). Result: 246 folders → **654 entries**; site 10,624 → 11,032 copies, toppers 1,927 (−Neeharika Tomar, +Ayush Gupta).
`ocr-questions.csv` held no row for any folder URL (the folder reader had merged hours earlier and no OCR run had followed), so nothing was orphaned.
**Rejected.** *Keep the joined read for GS* — wrong paper for mixed folders, re-uploads read twice, one card per series. *Paper from the folder only* — the "Other" folders are mostly
GS4/GS2. *Merge the two Gupta folders by name* — two people (DECISION-22).
**Reverse if.** As DECISION-43. A cover read wrong is a one-line `COVER` fix and a re-run of `--write` does not re-add skipped files (they are pinned in `SKIP`).


## DECISION-46 — UPSC's own Mains questions are a separate, lazily-loaded question bank; the topper-copy shards stay byte-identical
*2026-12-02 · active · cites INTENT-2, INTENT-20 · extends DECISION-17's Practice, adds a source file; supersedes nothing*
**Asked.** Hashin, with `upsckata.com/pyq-mains/gs1`: "Take all previous year questions from this and add it to our website. Also include these questions in the
practice a question option." Then, after a design was shown: also IFoS, static SEO pages, "optimise for load times and don't affect the overall performance".
**What the source is.** upsckata transcribes UPSC's question papers into `/data/mains-pyq/<subject>.json` — 44 subjects, 24,607 questions 2016–2026: CSE GS1–4 (956 with
Essay), 26 CSE optionals, 14 IFoS optionals; each row has year, paper, question number and sub-part, marks, words, page, a two-level syllabus tag, and the paper's `upsc.gov.in` PDF.
**Decision.**
1. **Source file.** `data/pyq.json` (8.8 MB, tracked, not deployed) is a whole-file refresh by `tools/pyq-fetch.mjs`, like `interviews.json`; their syllabus tree is dropped.
   Credit stays where DECISION-20 puts it: `README.md`, not the live site; every question links to UPSC's own PDF (`#page=N`).
2. **A separate bank, not extra rows in the shards.** The PYQs are `data/pyq/<subject>.json` (+ `index.json`, one row per subject with the file's content hash → `?v=`),
   fetched only when the PYQs tab or Practice's "UPSC papers" source is used, one subject at a time (GS1 11.8 KB gzip … Civil Engineering 91 KB; nothing else at boot).
   The existing `questions-*.json`, `ix/`, `ix-refs.json`, `copies.json` and `topics.json` are **byte-identical** to a build of `main` (compared file by file, 2026-12-02), so no returning visitor's
   cached shard is invalidated and boot grows only by the tab button, a dialog toggle and ~0.4 KB of `app.js` (+0.74 KB gzip of 433 KB).
3. **App code is lazy.** `assets/pyq.js` (5.6 KB gzip, injected on first use, not precached) holds the PYQs tab and the Practice source; `app.js` keeps a ~0.4 KB hook (`withPyq`, `setPSrc`). Its CSS lives
   in the script, so `style.css` (boot) is unchanged. `sw.js` serves `data/pyq/*.json?v=` cache-first like the shards; `VERSION` is not bumped (the old shell reads the new data fine).
4. **Topics are upsckata's own two levels** (syllabus section → topic), ~100 % coverage. Our keyword mapping left about half of the GS PYQs untagged (GS1 only 46 % tagged; it was tuned on coaching-test wording). Essay has no tag, so it takes our Essay themes.
5. **Which topper answered a PYQ** (`matchPyq()`): a deduped topper question of the same paper counts when it passes the near-duplicate rule (DECISION-28) **plus** `pyqSame()`
   (a PYQ is clean text, so a word only each side has is a different question — "Anger…" ≠ "Hatred…"; at most max(2, a third) extra words) and shares ≥ 50 % of all tokens (≥ 80 % for a formula,
   where `nearWords()` drops everything a formula is made of); a copy question that reads like two PYQs counts for the closer one. Result: 330 of 24,607 PYQs (GS1 29, GS2 12, GS3 18, GS4 35, Essay 9,
   Sociology 88, Mathematics 27, …); optionals without OCR'd copies and all IFoS get none. About 12 % of GS PYQs match because most of our copies are test-series answers, not real exam copies.
   A hand-read of the ~335 first-pass pairs found false matches (different formula, one-word swap, a longer question on the same theme) — each fixed by the rules above; a few true ones are now missed ("ten" vs "10" plus a spelling), on purpose.
6. **Static pages** (`/pyq/`, `/pyq/<subject>/`, `/pyq/<subject>/<year>/` — 515 pages, own `sitemap-pyq.xml`): a year page is the whole paper in printed order with marks, words, topic, the official PDF and, where matched, the
   topper answers (`/question/<slug>/` for GS/Essay, topper pages for optionals); a subject page is year links + every question by section/topic with the text cut at ~160 characters (Civil Engineering in full was 400 KB).
   Matched topper questions get "A UPSC previous year question: UPSC CSE Mains 2021, Q1b" on their `/question/` page; the paper and optional hubs link to `/pyq/`. LaTeX is rendered with `mathText()` (DECISION-40).
7. **Practice.** A source toggle: *From topper copies* (unchanged, default) | *UPSC papers (PYQ)*: GS1–4 / Essay / Optional / IFoS, Subject, Year, Topic; uniform random with the same seen-list (`pyq:<subject>[:year][:topic]`); no
   "prefer answered" bias — a PYQ session should cover the paper. The choice is remembered (`tc-practice.src`). The PYQs tab's own filters (subject, year, topic, "with topper answers", text) end in a Practise button.
**Rejected.**
- *Fold PYQs into the existing shards and search index* — changes every shard's hash (a re-download for every returning visitor) and adds ~25,000 questions to a search that today reads 130 KB of refs; PYQ text would also turn up as fake "answers" in Browse.
- *Tag matched topper questions with their PYQ year in the shard rows* — same cost as above for a label; the static pages and the PYQ list already show the link.
- *All PYQs in one file* — 5.7 MB raw, ~1.5 MB gzip, for a visitor who wants GS1.
- *Our keyword syllabus for PYQ topics* — half the GS PYQs untagged. *Client-side KaTeX* — a CDN dependency; the Unicode text is what the site already does for optionals.
- *Static pages per question* — 24,607 near-empty pages; the year page is the unit UPSC itself uses and what people search ("UPSC Mains 2023 GS1 question paper").
**Reverse if.** A student reports a PYQ shown with the wrong topper answers (tighten `pyqSame()`/`pyqClose()` first), upsckata's transcription proves unreliable (diff `pyq.json` against UPSC's PDFs for a sample), or `/pyq/`
pages hurt crawl budget for the main pages (drop optional/IFoS year pages from the sitemap, keep them linked).
**Enforced by.** INV-26 (every subject file exists with its index hash and row count, every row has a year and text, every paper link is `upsc.gov.in`, every answer resolves to a copy, a static page exists for every year);
BUDGETs `pyq.js` (8 KB) and `pyq subject` (110 KB, the largest single file); INV-4/INV-17/INV-24 and the unchanged shard hashes prove the existing data did not move; `app.js` stays within 30 KB (30.0 measured).
**Not covered.** Whether upsckata's typing matches UPSC's printed paper beyond a hand-read sample; figures and tables in questions (the paper link is the fallback); matched answers for IFoS and for optionals with no OCR'd copies.

## DECISION-45 — A missing AIR/year is also read from a searchable copy's link entry and from VisionIAS's old file names
*2026-12-02 · active · GitHub issue #2 · extends DECISION-34 (its tier comes first, unchanged) · cites DECISION-31, DECISION-32*
**Context.** After DECISION-34, 226 of 1,927 toppers had no AIR and 462 no year, Tina Dabi (AIR 1, 2015) among them. Two causes, both in `build.js`, neither missing data:
1. When the nightly OCR reads a `link-copies.json` copy, its PDF becomes searchable and `buildCopies()` skipped the link entry, and that entry's `air`/`year`
   with it. The OCR rows carry neither. Tina Dabi's 10 entries all say `air: 1`, but all 13 of her copies came from the searchable set. As the OCR reads more copies,
   the number of toppers losing an AIR keeps growing.
2. `fromFilename()` read the URL after `loadSources()` rewrote it. VisionIAS's new names are hashes (DECISION-31) and an R2 key is ours (DECISION-32), so the
   `…_rank_73.pdf` hint DECISION-34 relies on was gone for every moved copy.
**Decision.** `loadSources()` returns `was` (served URL → recorded URLs). A searchable copy reads AIR/year from its recorded names when the served one has none, and
keeps a rank hint `ro` that counts both. A skipped link entry for the same topper leaves its AIR/year on the copy as `sa`/`sy`; an AIR outside 1..1100 or a year outside
2013..2030 is ignored, because a few VisionIAS entries carry the file number (4513) as the AIR. `buildToppers()` fills a *blank* AIR in order: the served-name hint
(DECISION-34), the hint including recorded names, then the stated AIR. Each tier applies only when all of the person's copies agree. The year is filled the same way from `sy`.
A copy's own AIR/year (question pages, `dataset/`) take `sa`/`sy` after the people are resolved.
**Result** (diffed against the main build, every topper): AIR missing 226 → **59** (+167), year missing 462 → **67** (+395), **0** existing AIRs or years changed, 0 copy lists changed.
Spot-checked: Tina Dabi 1/2015, Anudeep Durishetty 1/2017, Gaurav Agrawal 1/2013, Artika Shukla 4/2015, Nidhi Gupta 3/2014.
**Rejected.** *Stated AIR before the rank hint* — changed 2 AIRs that DECISION-34 had filled: Nirmal Kumar 82 → 92, and Rahul Sehkhar 75 → 4513, a file number. *Recorded-name hints
in the first tier* — Bhanu Pratap Singh (372 and 619) and Bharti Meena (483 and 669; one VisionIAS student id, so probably two attempts) would have lost their AIR to the
disagreement. *Set the copy's `r` from the entry directly* — it would join "first copy wins" and could replace an AIR the person already had.
**Left.** 59 without an AIR: 9 whose sources disagree (Ravi Kumar 84/337, Vivek Yadav 272/361/487, Rajnish Patel, …, probably two people under one name: DECISION-22),
the rest are in no data we hold: `node tools/missing-air.mjs dump`. Many are first names only ("Aakriti", 21 copies), a separate name-quality problem.
**Reverse if.** A "Report a problem" shows a wrong AIR from a link entry: fix the entry, or add an override for the person.

## DECISION-47 — The Internet Archive queue is ordered by what a save frees from R2; "already captured today" counts as saved; the bandwidth cap ends a run without blame; the job runs twice a day
*2026-12-05. Amends DECISION-36 (queue order, two answers, schedule); supersedes nothing. Motivation is DECISION-37: R2 only shrinks as fast as the Archive saves files.*

**Found.** R2 stopped falling after the first full release (75.56 → 54.48 GB on 2026-11-30) and went up to 65.75 GB when the 2026-12-01 re-sweep added 1,221 copies (13.94 GB). Release was
healthy (83–153 files, 1.1–1.7 GB a night) but `release` only touches files whose ledger entry is `ok`, and the ledger gained ~110 saves a night. Of the 62.91 GB in R2 then: 14.7 GB
VisionIAS (kept for good), 2.7 GB saved and about to go, 19.8 GB tried and failed on the Archive, 25.7 GB never tried. The queue was round-robin over hosts, so slots went to files that free
nothing: of 5,162 queued URLs, 1,444 were Google Drive links (`skip`; the Archive stores Drive's viewer page, not the file) and 1,136 VisionIAS. Failures were wasted too: ~22 a night were
"already captured 1 times today" (the Archive *has* a capture — usually our attempt that timed out and went through), and on 2026-11-30 the account's "daily bandwidth limit" answer was recorded
against 285 URLs, each then barred for 7 days.

**Chose.** (1) `wayback-save.mjs` builds the queue in tiers: 0 = manifest `ok` and not VisionIAS (a save lets `release` delete it), 1 = anything else fetchable, 2 = VisionIAS, `skip`, `gone`,
`dead` (still tried, but only after 0 and 1 are empty, so DECISION-36's "every copy" still holds in the end). Round-robin over hosts inside a tier. (2) "already captured N times today" is handled
like "the same snapshot had been made": `ok`, `already:true`. (3) The daily-bandwidth answer stops the run and writes nothing for that URL, so the next run retries it at once. (4) `wayback.yml`
also runs at 16:15 UTC (the `wayback` concurrency group serialises it with manual runs; the ledger has one writer at a time). `release-r2.yml` is unchanged: it already picks up whatever the ledger holds.
**Safe because** release never trusts the ledger: it finds a 200 capture in the CDX index whose SHA-1 equals the R2 object's and checks it plays back (DECISION-37). A wrong `ok` costs a skipped
release, not a lost file.

**Verified** against a mock Save Page Now server (11 URLs in 3 tiers; 16 checks): attempts run tier 0 → 1 → 2 with hosts rotated; `--limit 3` touches only releasable files; "already captured" → ok;
a 403 still fails; the cap stops the run after 4 attempts, leaves the ledger without the capped URL, and the next run retries it; a missing manifest still runs; saved and recently-failed URLs
stay skipped. The same 16 checks against the previous script: 8 fail. On the real ledger and manifest the queue is now 2,714 releasable first, 0 in the middle, 2,448 that free nothing last.
**Not verified.** No real run yet: whether a second daily run gets a fresh share of the Archive's limits, or hits "daily bandwidth limit" sooner, is for the first two days' logs to say.
**Rejected.** *Biggest files first* — more GB per save, but also more Archive bandwidth per save and the cap was already hit once. *Dropping Drive and VisionIAS from the queue* — they still protect
those copies if the publisher dies; they are only moved to the back. *A third daily run* — wait and see what two give.
**Reverse if.** The second run only produces cap/timeout failures: delete its cron line. Estimate, not measured: useful saves a day ~65 → up to ~200, so the ~3,200 R2 files still unsaved take 2–3 weeks instead of 6–8, if the Archive's limits allow it.

## DECISION-48 — Incomplete OCR reads are recorded per copy, with a reason, in a committed `ocr-gaps.json`
*2026-12-08 · accepted · cites INTENT-21, extends DECISION-40/41/42; supersedes nothing*
**Decision.** `node ocr-pipeline.mjs gaps` reads the per-booklet records and the raw per-page model text in `.ocr/`, and the published questions.
It writes `ocr-gaps.json` at the repo root: every OCR-dependent copy that is incomplete, one line each, with reason codes (`GAP_REASONS` in
`ocr-pipeline.mjs`) and the pages involved. `ocr-gemini.yml` regenerates and commits it after every run; `deploy.yml` does not serve it.
`redo --gaps <reason>` queues a class. Reasons and the fix each wants: `docs/OCR-GAPS.md`.
**Why.** Hashin found a question-paper-layout copy (all questions printed on page 1, handwritten answers after) showing one half-question and
wants every such copy recorded, so that later iterations can try other methods on exactly those copies. `yield` only ranks counts. The raw text
says *why*, and the why differs: 16,142 pages were marked read without an answer (`batch-lost`), 214 read questions were withheld by `validate`,
967 copies have a printed question paper the top strip cannot see. Each needs a different fix. The raw text lives only in the `ocr-cache` branch
tarball and the Actions cache, so the audit has to run where that cache is, which is inside the OCR job.
**Rejected.** Fixing the pipeline in the same change: Hashin asked for the record first and the algorithms later. A hand-kept list: it goes stale
after one nightly run. Folding it into `ocr-yield.json`: different consumers, and a count cannot carry page lists.
**Reverse if.** The pipeline itself stops leaving gaps (pages are never marked read without an answer, question papers are read whole), and the
file shrinks to the pending reasons only. At that point `yield` alone is enough.
**Enforced by.** Not checkable in `npm run check` (needs `.ocr/`). Its heuristics (batch grouping, question-paper detection) are described in
`docs/OCR-GAPS.md` with their known misses.

## DECISION-49 — The OCR step repairs its own incomplete reads: failed requests are split and never marked read, damaged batches and question-paper pages are read again
*2026-12-08 · accepted · cites INTENT-21, acts on DECISION-48; amends DECISION-40 (whole-page reads are no longer optional-only)*
**Decision.** Four changes in `ocr-pipeline.mjs`, all inside the nightly job, with no new workflow step:
1. *A page is marked read only when it has its own answer.* A reply is parsed leniently (`replyStrings()`: every complete string literal, so a
   reply cut off mid-array keeps its first answers). A reply that does not give exactly one answer per image is split in half and asked again,
   down to single pages. A single page's plain-text reply is its answer. An empty one, or an HTTP error, leaves the page unread.
2. *Finished reads are repaired once, from the raw text.* When `gemini` loads a finished record, `readDamage()` (shared with `gaps`) finds the
   6-page requests that came back lost, short or unparsable. Those whole requests are re-read once (`rec.repaired`), and their new answers
   replace the old read of those pages (`rec.rereading`). A short reply's page numbers may be one off, so the whole request is re-read, not
   only the blank page. Then pages printed as a question paper, or cut at the strip, are read once more as whole pages: sharper (≥ 220 dpi),
   3 to a request, with `WHOLE_PAGE_PROMPT`. Their raw text is kept as `graw/<sha>_w<page>.txt` and they are listed in `rec.wholeRead`. A
   whole-page question replaces a strip question on that page that it extends. Pages still unread get up to two more tries (`rec.resumes`).
   Repairs queue after new booklets and before Drive folders. A repair decision is saved at once, because it deletes the raw pages it re-reads.
3. *`validate` ignores empty reads.* A copy that read nothing is no evidence against one that did. On the 2026-12-08 cache, flagged clusters fell from 34 to 1.
4. *`emit` cleans model debris* (`cleanDebris()`). A stored raw reply is split back into its entries, each placed on its own page. Stray
   `<<CUT>>` markers and `[ SECTION A ]` banners are removed. This runs on committed optional questions too. In the current data, 40 broken entries
   become 70 clean questions. An optional copy whose record was repaired has its questions replaced, not merged, because the old ones may sit one page off.
**Why.** DECISION-48's record showed the losses were the pipeline's own doing: 16,142 pages were marked read with no answer, 214 good questions
were withheld, and 967 copies had question papers that the top strip cannot see. Re-reading failed requests by hand (`redo --gaps`) would have
wiped and re-read whole booklets, about 5× the requests. It also needs `.ocr/redo.json`, which lives only in the Actions cache.
**Rejected.** Dropping to fewer pages per request for everything: it costs every booklet to save the ~10 % that fail. Re-reading only the blank
page of a short reply: its neighbours' anchors may be wrong. Running the whole-page pass on every booklet: about 30× the image tokens, for pages
whose strip already reads fine. Letting a never-read cluster member borrow its test's questions (OCR-GAPS.md item 4): a policy call, left to Hashin.
**Cost.** The first runs queue ~2,270 booklets / 27.7k pages of failed requests (~4,600 requests) and ~860 booklets / 1,710 whole pages (~570 requests),
behind new booklets. That is a few nights of the free tier.
**Reverse if.** The whole-page pass makes worse questions than the strip on a sample: drop step 2's second half and keep the rest.
**Enforced by.** Not in `npm run check` (needs `.ocr/`). Tested against a scripted mock of the API (`GEMINI_API_BASE`) on the Anurag Singh
Anthropology booklet (SESSIONS 2026-12-08). `ocr-gaps.json` shows the effect after each nightly run.

## DECISION-50 — Every copy of a shared test is read, not one representative per test

**Decided.** 2026-12-12, Hashin ("read cluster members too"), after the pros and cons of letting a never-read member borrow its test's questions (OCR-GAPS.md item 4).
1. `plan` makes **one OCR unit per copy**. `testKey()` still groups copies of a test, but only as the unit's `test` field (and a `rank` within it), for `validate`.
   A unit's `key` is `<test>#<6 hex of its url>`; `rank` 0 is the copy that used to represent the test (a moved VisionIAS URL first, then the shortest).
2. `gemini` queues new booklets, then repairs (DECISION-49), then the other copies of a shared test (`rank` > 0), then Drive folders last as before.
3. `validate` compares the reads of a test that are still on the work list (a published copy has left it, so an old partial read is never judged against
   a new one). Reads that found nothing are left out. With two reads that disagree both are withheld; with three or more only the ones that match no other
   (overlap < 0.6) are. `emit` withholds the flagged *reads* (by url), not the whole cluster.
4. `gaps` points `sameTest` at any read sibling of the test; the `never-read` reason stays, it now just clears itself.
**Why.** `emit` gives questions only to the copy actually read (page anchors are per copy), so a member behind its representative got none, ever: 1,482 copies
(770 NextIAS, 694 VisionIAS, 18 Vajiram) at the 2026-12-12 plan, of which 558 had a read sibling. Borrowing the sibling's text would have shown a topper
questions that may not be on her copy, with no page to open. Reading them costs ~5,000 requests (a few nights of the free tier) and also gives `validate` real
agreement checks.
**Rejected.** Borrowing the representative's questions without anchors: a question the topper's copy may not hold, listed under her name. Reading only members whose
sibling read badly: a member's own read is the evidence.
**Cost.** About 1,480 more PDF downloads in `freepass`, and ~7–12 Gemini requests per copy, last in the queue. Nothing changes on the site until their reads are published.
**Reverse if.** Members of one test turn out to be the same file under different URLs: dedupe by sha256 in `plan` rather than go back to one per test.
**Enforced by.** Not in `npm run check` (needs `.ocr/`). Mock run on two copies of one test (SESSIONS 2026-12-12); `ocr-gaps.json` shows the effect.

## DECISION-52 — Hubs link every indexable question; no per-URL `lastmod`; llms.txt follows llmstxt.org (2026-12-12)
**Context.** Hashin: the site does not show in ordinary Google results (incognito) but is the top source in Google's AI answers. Audit of the generated site found that
`paper/` and `optional/` hubs had **no inbound link from any page** (only the sitemap), a paper hub listed 300 questions, so ~7,700 of the 9,502 indexable question
pages were reachable from nowhere but the sitemap, and topper pages never linked to question pages. Live site is otherwise crawlable (200s, no noindex, correct canonicals).
**Decision.** (1) `setSiteNav()` prints links to every paper and optional hub in the footer of every static page, in `index.html`'s footer and in its `<noscript>`.
(2) Paper hubs list only indexable questions, 250 per page (`paper/<p>/page-N/`, in `sitemap-hubs.xml`). (3) Topper sample questions link to their question page. (4) The sitemaps
carry no `<lastmod>`/`changefreq` (every build stamped every URL with today). (5) Dataset JSON-LD licence is CC BY 4.0 (was the MIT file), and its description and the FAQ use the
whole-index counts, as the home meta already did. (6) `BreadcrumbList` on topper, paper and optional pages; og:site_name/locale/image size and twitter:title on every static page.
(7) `llms.txt`: whole-index counts, `[name](url): note` links, every hub and one example topper/question URL, deep shards folded into one sentence; every earlier fact and URL kept.
(8) `robots.txt` names the current AI crawlers (Claude-SearchBot, Claude-User, Perplexity-User, Applebot, Amazonbot, meta-externalagent, DuckAssistBot…); `opensearch.xml`.
INV-27 enforces (1)+(2).
**Rejected.** Keeping `lastmod` = build date (a never-true signal); blocking `/data/ix`, `/data/iv` in robots (would also stop JS-rendering crawlers and the AI agents llms.txt points at);
per-interview and per-optional-topic pages (DECISION-19 / not asked).
**Reverse if.** Search Console shows the hubs' deep pages as "Crawled – not indexed" for thinness (then merge pages, not add more).

## DECISION-53 — Interview pages, optional-topic pages, the "Unknown" bucket is not a topper (2026-12-12)
*active · supersedes the "per-interview static SEO pages" rejection in DECISION-19 · cites INTENT-9, DECISION-52*
**Context.** Hashin, after DECISION-52: add the interview pages to the sitemap; build the optional-subject topic pages; link the 15 topper pages that were reachable only from the sitemap.
**Decision.** (1) `writeInterviewPages()`: `interview/<id>/` per transcript (metadata table + full transcript text — 3,863 pages, ~46 MB, no page under 400 chars so none is thin enough to noindex),
`interviews/` (years, boards, latest 60), `interviews/<year>/` (10), `interviews/board/<board>/` (22); all in the new `sitemap-interviews.xml`; linked from the footer nav of every static page, `index.html`
and its `<noscript>`. Titles carry board, year, slot and optional — not the candidate's name (the name is in the body where the transcript gives one). Candidates are still never matched to toppers
(DECISION-19 point 4). The Interviews tab and `data/iv/` are unchanged. (2) `optional/<subject>/<topic>/` for each syllabus topic with ≥ 3 questions (≈ 200 pages): the questions with marks/words, and the
toppers who answered each with the PDF page; listed on the subject hub; in `sitemap-hubs.xml`. IFS (reuses GS topics) gets none. (3) The optional subject hub lists every copy — the 400-row cap hid 15
Sociology-only toppers' pages. (4) `stats` no longer counts the `Unknown` bucket (55 copies with no named topper) as a topper: 1,927 → 1,926 everywhere, matching `toppers.csv` and the topper pages.
(5) `llms.txt` says "95,208 question entries (23,690 distinct questions)" — the 95,208 is one row per question per copy. INV-27 now covers all of it.
**Rejected.** Candidate names in interview titles (privacy, and the long-tail query is the board, not the person); noindex for interview pages (none are thin); one page per question for optionals
(~5,400 thin pages; the topic page is the useful unit); changing the home headline to "23,690 questions" (the app and the hero image use the 95,208 entries; left alone, wording in llms.txt carries the distinction).
**Reverse if.** Search Console reports the interview or topic pages as "Crawled – not indexed" in bulk — then merge (one page per board-year) rather than add more. Or if the source channel objects to
re-publication of transcripts: delete `writeInterviewPages()` and the sitemap line.

## DECISION-54 — Changed URLs are sent to IndexNow after each deploy (2026-12-12)
*active · cites INTENT-23, DECISION-52*

**Context.** ~19,000 pages, and Hashin wants them found. IndexNow lets a site tell Bing, Yandex, Seznam and Naver which URLs
changed. Google does not take part.

**Decision.**
1. The key is a public file at the site root, `<32 hex>.txt`. It is not a secret: anyone holding it can only tell search
   engines to re-crawl this site's own URLs.
2. `deploy.yml` snapshots the live sitemap URLs, builds, and sends only the URLs added or removed (`tools/indexnow.mjs`), from
   a separate job after the deploy. A first or repair push of everything is manual: `gh workflow run deploy.yml -f indexnow_all=true`.
3. The difference is taken from the built sitemaps, not the deployed site, which can serve the old ones from cache for minutes.
4. A failure only warns. No snapshot means nothing is sent.

**Rejected.** Sending every URL on every deploy (OCR passes deploy several times a day). A committed list of past URLs (the live
sitemaps already are that list).

**Limits.** A page whose text changes under the same URL is not re-sent. URLs in a failed batch are not retried.

## DECISION-55 — A card reads its own copy's questions from a small file; no search server
*2026-12-12 · active once merged · amends DECISION-33 (supersedes its trickle and "fetch the parts holding the open cards' questions") · cites INTENT-2, INTENT-8, DECISION-1*

**Decision.** `build.js` writes `data/c/<copyId>.json` — one copy's questions, full text (no `-deep` split), `[[text, page, marks, words], …]` — and `copies.json.copyV`
stamps the set. `copyRows()` uses the paper's shard when the whole paper is already loaded, else that file; if the file fails it falls back to the whole paper. Counts and
ranking still come from the index (DECISION-33). The trickle is removed. `sw.js` serves these files cache-first and drops the whole old set when the stamp changes.

**Why.** Cards waited for ~100 KB parts to show a few rows each. Measured 2026-12-12, this branch against `main`, real Chrome with 4× CPU, a server-shaped link
(200 KB/s, 150 ms), cold, one run each — time until every open card has its rows / total bytes including 12 s after:

| `?q=` | main | this |
|---|---:|---:|
| federalism | 9.0 s / 3,257 KB | 5.1 s / 677 KB |
| ethics | 8.3 s / 3,719 KB | 5.2 s / 733 KB |
| india | 14.7 s / 3,776 KB | 5.5 s / 739 KB |
| climate change | 11.5 s / 3,505 KB | 5.0 s / 692 KB |
| judicial activism | 8.7 s / 3,269 KB | 5.1 s / 684 KB |
| anudeep ethics | 5.6 s / 3,393 KB | 4.5 s / 657 KB |
| "judicial activism" (exact) | 15.7 s / 3,494 KB | 14.8 s / 2,643 KB |

Result line, card order and every card's rows were identical to `main` on those queries, `anudeep` and "cooperative federalism" (exact). Exact phrase barely moves: it has
to read its candidates' text.

**Rejected.**
- *A search server* (Cloudflare Worker over the same index). Prototyped on 2026-12-01 and measured at ≤ ~0.5 s better than this, for a second system, a partial reversal of
  DECISION-1 and an account in the request path. The prototype is not in the repo.
- *A content hash per copy* instead of one `copyV`. ~8,400 hashes would sit in `copies.json`, which every visitor downloads at boot (INTENT-2). The cost of one stamp: any
  data change re-fetches ~2 KB per card shown.
- *Keeping the trickle* — it existed so the next search had no text to wait for; that wait is now ~2 KB per card.

**Costs.** ~8,400 more files (~33 MB) in each deploy. `app.js` is 29.8 of its 30 KB budget.

**Reverse if.** `ix-refs.json` grows past ~300 KB gzip (reconsider the search server), or deploys slow down noticeably.

**Enforced by.** `INV-28` (each file equals its copy's rows in the shards, under the stamp in `copies.json`) and the `copy file` budget.

## DECISION-56 — CI runs the latest LTS Node (26), and CI itself installs and exercises the npm libraries
*2026-12-12 · active · cites INTENT-24*
**Decision.** Every workflow and `setup-ocr-vm.sh` use Node 26. With it go `pdfjs-dist` 6 and `sharp` 0.35.6 (Dependabot PR 60) and the
major action versions (PR 61). A `deps` job in `ci.yml` runs `npm ci` and `tools/deps-smoke.mjs`, which reads a generated PDF and writes a JPEG.
**Why.** Node 20 reached end-of-life on 2026-04-30. 26 is the newest released line (LTS since 2026-10-28, to 2029-04-30). PR 60 could not go
in alone: `pdfjs-dist` 6 needs Node 22.13+, and on Node 20 it imports, then fails every PDF with `Promise.withResolvers is not a function`.
`ocr-pipeline.mjs` caches that error in `.ocr/meta`, so reverting would not have brought those copies back. PR 60 passed CI because nothing
in CI loaded either library.
**Measured** (old stack = Node 20.20.2 + current libraries, new = Node 26.15.0 + upgraded). `node build.js`: 45,556 files byte-identical.
Text of 63 copies (up to 3 per host, 72 links on 25 hosts, those that returned a PDF):
the same 198,799 characters and the same 110 questions; 59 copies give identical question strings, 4 differ in how one line is assembled. `extract.js` on two further text copies: same question counts, wording differs; on the maths booklet the new reading keeps
more of each question and adds some stray symbols at line ends.
Every command the workflows run, against a local mock of
R2, the Internet Archive, Gemini, GitHub and IndexNow: same requests, same page images sent to the model, same files (bar timings).
**Rejected.**
- *Node 24.* Works, but ends 2028-04-30 and is another migration sooner; 22 ends 2027-04-30.
- *Merging PR 60 alone, or PR 60 without the Node change.* Breaks OCR, see above.
- *`engines` in `package.json`.* The maintainer's machine runs Node 24, which the libraries accept; it would only add a warning.
**Note.** A Homebrew Node links the system `zlib`, so its build can split a paper into a different number of parts than the official
binaries CI uses (seen with 24.3: GS4 in 5 parts, not 4). Harmless, and true before this change.
**Reverse if.** A runner-only failure after merge: revert the merge commit (the previous site stays up if the deploy itself fails).
**Enforced by.** The `deps` job; `build`, `syntax`, `workflows`.

## DECISION-58 — Analytics on every page, from one block, only on the live host (2026-12-12)
**Context.** Hashin asked whether the Actions jobs or any backend skew the Analytics numbers. They don't (no job runs a page's script), but the ~24,000 static pages had no tag, so a visit from a search
engine to a topper or question page was never counted, and any local preview or perf run was.
**Decision.** `index.html` holds the only copy of the tag, between `GA:START`/`GA:END`; `build.js` copies it (comments stripped) into both static templates and adds `gtag('event', 'page_view')`, since
`send_page_view` is off for the app's sake. `gtag.js` is fetched only when `location.hostname === 'topperscopy.hashin.me'`; elsewhere events queue in `dataLayer` and go nowhere. Redirect stubs under
`question/` stay untagged. Same load timing as the app (DECISION-27). Guard: INV-29.
**Cost.** ~0.7 KB raw (~0.4 KB gzip) per static page, ~17 MB more to deploy. A static page now also fetches ~180 KB of `gtag.js` 3 s after load and runs one ~100 ms task (4× CPU throttle).
**Rejected.** An `assets/ga.js` file (a second request on pages that have none); shorter delay for static pages (two tags to keep in step); `pdf_open` events on static pages (GA's own outbound `click`
covers them if Enhanced measurement is on).
**Reverse if.** The domain changes (the guard names it), or the static pages' data cost matters more than counting them.

## DECISION-57 — The question → copies table is one file per paper; a search reads only the papers it matches in
*2026-12-12 · active once merged · amends DECISION-33 (supersedes `ix-refs.json`; its 2026-12-05 amendment named this split) · cites INTENT-2, DECISION-55*

**Decision.** `build.js` writes `data/ix-head.json` (`{b, n, parts, keys}`, 3.8 KB gzip) and `data/ix/rows_<paper>.json`
(`{b, first, ids, rows}`, seven files, each with its own copy-id list; row `i` is question `first + i`). Postings and question
numbers are unchanged. The app fetches the head, one bucket per term, then the table of each paper that holds a match; with a paper
chip selected, only that paper's. `sw.js` serves the tables cache-first under the existing `data/ix/` rule. Budgets: head 12 KB,
each table 80 KB.

**Why.** The single table was 176.4 KB gzip (red against its 175 KB ceiling on `main`) and grows with every OCR batch. Now the
largest download of the three kinds is a bucket (51 KB); the largest table is gs1 at 43 KB. Measured 2026-12-12 on the same data,
real Chrome, 4× CPU, a server-shaped link (200 KB/s, 150 ms, HTTP/1.1), cold, median of 3 — time until every open card has its rows
/ total bytes:

| `?q=` | main | this | tables read |
|---|---:|---:|---:|
| federalism | 4.95 s / 683 KB | 5.26 s / 679 KB | 7 |
| india | 5.48 s / 744 KB | 5.74 s / 740 KB | 7 |
| climate change | 4.95 s / 696 KB | 5.31 s / 693 KB | 7 |
| judicial activism | 4.90 s / 688 KB | 5.20 s / 673 KB | 6 |
| durkheim | 5.02 s / 661 KB | 4.64 s / 534 KB | 2 |
| anudeep (a name) | 4.10 s / 652 KB | 3.21 s / 478 KB | 0 |
| federalism, GS2 chip | 4.89 s / 685 KB | 4.38 s / 526 KB | 1 |

**Costs.**
- A common word still needs every table (174 KB with the head, against 178 before) and takes ~0.25 s longer: the tables can
  only be asked for once the buckets say which papers match, one more round trip than before.
- Going from a paper-filtered search to "All" now downloads the other tables (787 ms → 1.9 s for `cyclone` from GS3); before,
  the whole table was already there.
- For one deploy, a visitor whose `app.js` is still cached asks for `ix-refs.json`. A search whose files are cached works; one
  that needs a new file says "Search is unavailable — reload to retry", and the next load has the new app. `sw.js` sends a
  forced re-fetch of that old name to the network so the old app gets the 404 instead of hanging on "Searching…". No
  `VERSION` bump: the changed `sw.js` re-installs and re-precaches the shell without wiping the shard parts.

**Rejected.**
- *Rows split by paper part, copy ids kept in the head* (what the amendment sketched): the head is then 67 KB, read by every
  search and growing with every copy, and a common word needs 23 small files (182 KB).
- *Rows split by part, each with its own ids* — 207 KB for a common word: copies repeat across a paper's parts.
- *Asking for every table alongside the buckets* — would win back the round trip and lose the point: a narrow search would
  download the whole table again.

**Reverse if.** A table passes 80 KB: split that paper's table by groups of its parts. If most searches are common words on the
"All" chip, the split saves them nothing.

**Enforced by.** `INV-24` (now reads the head and the tables), budgets `index head` and `index rows`. Full ranking compared with
`main` in Chrome on 358 queries (all sorts, paper chips, exact phrase, names, unknown words): identical. Deploy transition,
later-build recovery and offline search checked with the worker live, by throwaway scripts.

**Amendment (2026-12-13) — a file from another build no longer leaves search stuck.** `ixStale()` cleared the files it held but not
`load()`'s record of them, so if the re-fetched head named the same build (one of the two files served stale) nothing asked for them again:
"Searching…" for good. It now forgets every `data/ix` download, and the retry asks with `cache: 'reload'`; `sw.js` answers that from the
network for `data/ix/` (its cache-first copy may be the wrong file, which a page reload alone could not get rid of), falling back to the
copy when offline. A build mismatch that persists ends in "Search is unavailable — reload to retry".

## DECISION-59 — A person can type in a copy's questions when they are handwritten; `emit` never overwrites them (issue #64)
*2026-12-13 · accepted · extends DECISION-49 (`emit` replaces a repaired read's questions); cites INTENT-21*
**Decision.** A question in `data/optionals.json` may carry `manual: true`: typed in from the PDF by a person. `emit` keeps those when it
replaces a repaired record's OCR list and under `--force`; the OCR's own questions are still merged around them (de-duplicated by the first 64
letters of the text, manual first). Nothing else about the OCR changed.
**Why.** Issue #64: Rajeshwari's Sociology Test 1 (Level Up IAS, AIR 2 / 2025, 45 pages) showed 2 questions; her Tests 2, 4 and 5 show 16–17.
The raw text said `NONE` on 43 of 45 pages. With the PDF open (drive.google.com allowed on 2026-12-13): page 1 is the printed question paper's cover
(instructions and an empty marks table, no questions) and **every question is handwritten at the top of its first answer page**
("1) a) Illustrate the limitations of positivist methodology…", marks in the margin). The OCR prompt says "everything handwritten is the answer — ignore
it completely" (right for the corpus: answers are handwritten), so it saw only pages 13 and 16, where the handwriting is neat. 19 questions
were typed in from the page images (1a–e, 2a–c, 3a–c, 5a–e, 7a–c) with the words/marks written beside them; the 2 OCR ones are among them.
A `repaired` optional record has its questions replaced by the OCR list on every `emit` (DECISION-49), so without the flag the next nightly
run would have put the 2 back. Checked on the real cached record: old `emit` → 2 questions, new `emit` → 19.
**Rejected.**
- *A whole-page re-read for booklets with questions on ≤ 10 % of pages* (first version of this change, dropped before merge). 33 optional booklets
  (1,574 pages, ~525 requests) fit that shape, but the only one anyone could look at was handwritten, and `WHOLE_PAGE_PROMPT` ignores handwriting too.
  No evidence it helps any of the other 32.
- *A prompt that also transcribes handwritten question headings.* Needs a real run against the API (no key here) and a way to tell a handwritten
  question from the first line of the candidate's own answer. Worth trying on this booklet: it is now a test case with a known answer (the 19 above).
- *A separate `manual-questions.json`.* One more source file, one more place to look; the flag on the row is where `emit` already merges.
**Reverse if.** A handwriting-aware read reads these booklets as well as a person does: then drop the flag for them and let the OCR own them.
**Open.** 33 optional booklets read ≤ 10 % of their pages as questions (list: pages with any non-`NONE` strip text, in the `ocr-cache` raw text);
how many are handwritten-question booklets is unknown. *(Answered the same day, DECISION-60: 14 of the 33.)*
**Enforced by.** Not in `npm run check` (needs `.ocr/`). Tested by running `emit` on the 2026-12-13 cache with and without the change (see `docs/SESSIONS.md`).

## DECISION-60 — A typed question paper in the text layer is read whole, by its numbering (the other 32 booklets of #64)
*2026-12-13 · accepted · extends DECISION-59; touches the free pass (`freepass`/`getPdf`) and `emit`*
**Decision.** `paperQuestions()` in `ocr-pipeline.mjs` reads a question *paper* that sits in the PDF text layer: it joins the paper's pages,
splits at `Q.1) Q.2) …` taken in sequence, then at `a. b. c.` in sequence, puts a part's own `(15 marks)` on the row and turns the items of a
"short notes" stem into "Short note on …". It returns nothing unless ≥ 4 numbered questions and ≥ 8 parts are there. `getPdf` tries it before the old
line-start `extractQuestions()`; rows it makes carry `paper: true` and get a light gate (`cleanPaperQuestion`: 20–1,500 chars, ≥ 70 % letters, no
Devanagari, no garble run, no instruction text) instead of the line-start gate. `meta.paperV` stamps the read. A paper read **replaces** the
booklet's earlier read in `emit` (`take(…, replace)`), because the earlier one is the same text read short. Maintainer check, writes nothing:
`node ocr-pipeline.mjs textpaper <pdf|url> [--raw]`.
**Why.** "Look at the other 32 booklets" (after #64) found the 33 low-yield optional booklets have six different causes (table in `docs/OCR-GAPS.md`),
and one of them costs nothing to fix. Four ForumIAS booklets (Niharika Sinha ×3 PSIR, Anurag Singh Anthropology) carry the whole typed paper on pages 2–5:
8 questions with a/b/c parts, ~28 questions each. `extractQuestions()` reads one line-start question at a time, so it kept each question's first
part only ("A. Critically examine … (20 marks)") — and the free pass counted that a hit, so the booklet never reached Gemini. Stored: 2, 3, 1 and 3 questions.
With the new read, on the real PDFs: **28, 28, 27, 28**. The one missing is dropped by the garble filter (a text-layer split, "th e least Gandhian").
**Reaching booklets already in the cache.** A cached free-pass read has no `paperV`. `freepass` re-reads (download + text layer, **no API**) the cached hits
that have no stamp, are not scans, and whose questions all sit on pages ≤ 8 (`paperStale`); if the download fails the old read is kept. A booklet whose
read comes out the same is stamped and not fetched again. Bump `PAPER_V` after changing `paperQuestions()`.
**Verified.** (1) `textpaper` on all 32 downloaded booklets: only these four match; the other 28 say "no paper" (no false positive on the 12 handwritten,
8 photographed-paper, 3 no-text and 1 poppler-blank booklets). (2) 12 ForumIAS GS/Essay scans through `freepass`: 0 hits, as before. (3) Mock cache holding
the four booklets with their old cached reads and no stamp → `freepass` re-read them from the live URLs (13, 16, 17, 7 → 28 each) → `emit` replaced
2 / 3 / 1 / 3 stored questions with 28, 28, 27, 28 in `data/optionals.json` (+102). (4) `node build.js && npm run check`: 48/48; dataset 135,752 → 135,854 questions.
**Rejected.**
- *Teaching `extractQuestions()` in `assets/extract.js` to do this.* That file ships to the browser (INV budget) and serves the Submit tab; a paper parser
  with a header/footer heuristic belongs on the maintainer side.
- *Sending these booklets to Gemini instead (`redo`).* The strip prompt reads the top 38 % of pages 1–3 whole and would split sub-parts badly; the text is already exact.
- *Repairing text-layer word splits ("I ndia", "Maldive s").* They are rare (~1 in 28) and "a" / "s" / "I" are real words; a repair would make correct text wrong. The garble filter drops the worst.
**Reverse if.** A real run shows `paper-v1` rows with answer text in them (the paper pages end at the first page with < 4 body lines, so a typed *answer* directly after
the paper could leak in).
**Open.** Not covered, left in `docs/OCR-GAPS.md`: 14 handwritten-heading booklets (needs a handwriting-aware prompt or typing in), 8 printed papers on photographed inserts
(whole-page read plus splitting sub-parts), Bhavika Chopra (poppler renders 86 of 87 pages blank; `pypdf` extracts the images), Sanjeev Kumar's two stored "questions" were the first
lines of answers (removed the same day, see `docs/SESSIONS.md`), and Ashi Tomar's typed paper (a different layout from "Q.n)"; 9 of 10 stored). How many other cached hits are `paperStale` is unknown until the first nightly `freepass`.
**Enforced by.** Not in `npm run check` (needs PDFs). `textpaper` is the test: it prints the rows for one PDF.

## DECISION-61 — Handwritten question headings: a prompt that reads them, opt-in; short titles accepted for those booklets (the 13 booklets after #64)
*2026-12-13 · accepted · extends DECISION-59 (typed-in questions) and DECISION-49 (repairs); cites `docs/OCR-GAPS.md` row 1*
**Decision.** (1) `HEAD_PROMPT` in `ocr-pipeline.mjs`: for a booklet where the candidate wrote the question at the head of each answer, the model is asked for
the handwritten text next to a question number in the left margin ("Q-1(a)", marks "(10)" at the right) and `NONE` for a page without one. It is used **only** for a
booklet queued with `redo --handwritten` (workflow input `redo_handwritten`); the record keeps `rec.hand`, so repairs of that booklet use it too and skip the whole-page
read (`WHOLE_PAGE_PROMPT` ignores handwriting). Every other booklet is read exactly as before. (2) For `rec.hand` reads, `cleanHeadingQuestion()` accepts ≥ 2 words
that read as English (rows carry `salvaged: true`); the printed-question cleaners demand ≥ 6 words / ≥ 30 characters. (3) `emit`: a typed-in (`manual`) question wins over the OCR's
twin of it even when the OCR kept the printed label ("Q-1(a) Normative …"); applied against `manual` rows only.
**Why.** Sadaf Choudhary's PSIR crash-course Test 1 (Shubhra Ranjan, 52 pages) stored 1 question; the booklet has 19 handwritten headings (Q-1(a)–(e), 2(a)–(c), 4(a)–(c), 5(a)–(e),
6(a)–(c); she skipped Q-3), all legible at 75 dpi in the top 17 % of the page. Typed in from the page images (`manual: true`, `data/optionals.json`): 19 questions with their marks.
**Tested (offline, mock model — no API key here).** `GEMINI_API_BASE` pointed at a local stand-in that answers a `HEAD_PROMPT` request like a perfect reader of that booklet: the
real `redo --handwritten` → `gemini` → record path sent `HEAD_PROMPT` for 9 requests (pages 1–52) and the ordinary prompt for a control booklet. Parsing: **11 of 19** headings were stored
before `cleanHeadingQuestion` (all 8 missing were short-note titles of 2–4 words), **19 of 19** after, identical to the typed-in text. `emit` over that read plus the typed-in questions left
`optionals.json` unchanged; the old `emit` brought a "Q-1(a) …" twin back (20 questions). `node build.js && npm run check` 48/48; dataset 135,852 → 135,870.
**Not tested.** Whether a model can actually *read* this handwriting, and whether it can tell a heading from the first line of an answer: that needs a real run. The mock proves the plumbing and
the parser, nothing about the model. Test cases with known answers: Rajeshwari Suve's Sociology Test 1 (19), Sadaf Choudhary's PSIR Test 1 (19).
**Rejected.**
- *Letting the siblings' typed text fill in these copies.* "Test 1" of the PSIR crash course is not one paper: `Que.1(a)` is "Normative Approach in Political **Philosophy**" for four copies and "…**Theory**" on Sadaf's page; the
  Q-4 sets differ entirely. Page anchors must come from the copy itself (DECISION-50).
- *A label-blind dedupe key for all optional questions.* It would merge 24 more rows in 21 entries today, some of them distinct questions that share a stem ("Q.1 / Q.4 Write short notes on the following …").
- *Using `HEAD_PROMPT` for every optional booklet.* A printed-question booklet's answers would be read as headings; the opt-in list is the guard.
**Reverse if.** A real run of `redo_handwritten` on the two test booklets returns answer text as questions (then tighten the prompt, or drop the mode and type these in).
**Open.** 12 more handwritten-heading booklets (list in `docs/OCR-GAPS.md`); Sadaf's Tests 2, 3, 5 are next by hand. The first real run decides whether the others need typing at all.
**Amendment 2026-12-14.** Sadaf's Tests 2, 3 and 5 were typed in as well (19 questions each, `manual: true`); Test 2 writes the marks at the right of each heading and they are recorded, Tests 3 and 5 write none, so
theirs are left blank rather than inferred from the exam's format. 9 handwritten-heading booklets remain (OCR-GAPS row 1).

## DECISION-62 — A typed-paper read is protected: `emit` keeps committed `paper` rows against any other read (after the 2026-12-13 nightly)
**What.** A question that DECISION-60's paper read (`paper-v1`) produced is written to `data/optionals.json` with `paper: true`. In `emit`, for an entry that has such rows:
(1) a fresh `paper-v1` read replaces them and drops every non-paper row of the booklet (an older or newer paper read is the whole paper); (2) with no fresh paper read, the committed `paper`/`manual` rows are
kept and **every other OCR row is ignored**, a `repaired` record included; (3) `emit --force` still starts over (manual rows survive it). Entries with no `paper` row behave as before.
**Why.** PR #74 restored four ForumIAS booklets to 28/28/28/27 questions (+102). The nightly `ocr-gemini.yml` run of 2026-12-13 23:55 UTC (`1e2231f`) took three of them back to 3, 3 and 1 questions (**−25, −25, −26**) and left the fourth, `NIHARIKA.pdf`, at 30 (**+2**): **−74 net**
(site total 135,852 → 135,778 before PR #76 added 18). The nightly `.ocr` cache (Actions cache / `ocr-cache` branch) had never seen the paper read, which had been made in a session's sandbox; the
booklets sat in it as old reads, and a Gemini repair record marked `repaired` made `emit` replace the committed list with its own 3. The cache is not reproducible from here, so the exact record is a
reading of the symptom, not a fact; the failure itself is reproduced (below).
**Tested.** A scratch `.ocr` with the four booklets as non-hits plus a `repaired` Gemini record of three old-style questions each (the nightly's state): the previous `emit` gave **3/3/3/3**; the new one
leaves **28/28/28/27** and `optionals.json` byte-identical to the restored file. Starting from the damaged data with the same junk records still in the cache, a real `freepass` (4 downloads from
forumias.com) + `emit` restored 28/28/28/27 with none of the junk rows. Restored: Niharika Sinha `NIHARIKA.pdf` (30 → 28), Anurag Singh (3 → 28), Niharika Sinha Copies 3 and 4 (3 → 28, 1 → 27). Net +74: 135,796 → 135,870.
**Not tested.** A real nightly run: it only happens on GitHub. The first one after this merges should leave the four at 28/28/28/27; if it does not, the cause is somewhere other than `emit`'s merge.
**Rejected.**
- *Re-running `freepass` for old misses in the nightly (widening `paperStale`).* The nightly cache is the thing we can't see; the guard has to hold whatever it contains. It is also still wanted for
  new booklets and is unchanged.
- *Skipping Gemini for any booklet that has a paper read.* A paper read has a different failure mode (it only exists where the PDF carries a text layer); the protection belongs where the old list is replaced.
- *Keying on the booklet's URL in a list.* The flag travels with the data, so a new typed-paper booklet is protected without a code change.
**Reverse if.** A booklet's paper read is wrong (a PDF re-uploaded with another paper): remove its rows' `paper` flag, or run `emit --force` for it.

## DECISION-63 — `deploy.yml` stops before building when nothing the site is built from changed (PERF-AUDIT-2026-12-14 R1)
**What.** `deploy.yml` stops before building when `tools/deploy-inputs.mjs` (a hash of every tracked file except a short list `build.js` never reads and the deploy never copies, with `pdf-mirror.json` reduced to the links it yields)
equals the hash the live site serves at `/build-input.txt`. Inputs `force` and `indexnow_all` always deploy. **Why.** 42 of 95 deploys (2026-11-30 → 12-14) changed no input; each gave every file a new ETag (GitHub Pages stamps unpack time),
so returning visitors re-downloaded ~0.46 MB and the CDN went cold. Of the 42, 24 were dispatched by other workflows, and a `paths` filter on `push` would have caught about 14.
**Tested.** T1: `004e388`/`58a41ad` and `cfe12ca`/`92893d7` hash equal, `4472c5a`/`004e388` and `e0628ec`/`cfe12ca` differ. T2: replay over the 99 successful runs listed on 2026-12-14 (history unshallowed): **skip 45, deploy 54**;
no skipped example touches `assets/`, `index.html`, `sw.js`, `build.js` or a source `data/` file. T3: the YAML parses. **Not tested.** T4 (needs GitHub, after merge): the merge's own run must deploy (no `build-input.txt` live yet), the live file must then equal
`node tools/deploy-inputs.mjs origin/main`, the next no-input run must stop at `gate` with "not deploying", and `-f force=true` must deploy. **Rejected.** *`paths` filter* (above); *hashing `_site`* (the date stamp changes it daily, and the build would still run);
*stable mtimes* (Pages ignores them, audit §3). **Reverse if.** A change ever fails to deploy because a file was wrongly inert: remove that pattern, or deploy with `force`.
Consequence, intended: "updated <date>" on `toppers.html`, JSON-LD `dateModified`, `llms.txt` and `dataset/` stay at the day the data last changed.

## DECISION-64 — `app.js`, `pyq.js` and `style.css` are minified at deploy time only (PERF-AUDIT-2026-12-14 R9; supersedes DECISION-2's "no minifier" for the deployed copy)
**What.** `tools/minify-site.sh`, run by `deploy.yml`'s "Stage the servable site" step on the `_site/` copies, minifies `assets/app.js` and `assets/pyq.js` with `terser@5.51.4 -c -m` and `assets/style.css` with `lightningcss-cli@1.33.0 --minify`. The repository keeps the readable source; `tools/check.mjs` (INV-14's `cid`/`fnv` extraction, the 30 KB `app.js` ceiling) still reads it.
A file is replaced only if the tool succeeded, the output is smaller and (for JS) passes `node --check`; otherwise the original ships and the run prints a warning, so npm being down never fails a deploy. No source map (Hashin, 2026-12-14): GA `data_error` stack traces get short names.
**Why.** Measured: `app.js` 99,064 → 53,394 bytes (gzip 30.6 → 18.8 KB), `pyq.js` 4.5 KB gzip, `style.css` 37,183 → 26,128 (gzip 9.8 → 6.2 KB): ~12 KB less gzip on a first visit, and byte room for R7/R8/R10. DECISION-2 had estimated "maybe 4 KB".
**Tested.** A walk of the minified site on a local shaped server against the source site (service worker allowed): same 25 cards, same search result ("750 copies for “federalism” · 848 matching questions", 62 rows in an opened card), Practice GS1, and PYQs, Optionals, Interviews, Submit, About with identical page-text lengths; no page or console errors in either; tab screenshots pixel-identical (0 px over 24/255). The fallback was exercised with `npx` missing: all three files kept, three warnings.
**Not tested.** A real deploy (GitHub only); the minified site on a phone-class browser other than Chromium.
**Not done.** The `app.js` ceiling still counts the readable source (30,720); the wire size is ~18.8 KB. **Rejected.** *A source map* (publishes the readable source and adds a file); *a bundler* (DECISION-2's other half stands).
**Reverse if.** A bug appears only in the minified build and cannot be fixed in source: delete the `tools/minify-site.sh` line in `deploy.yml`.

## DECISION-65 — The app boots from `boot.json` (no URLs); links come from `data/cu/` or `data/urls.json` (PERF-AUDIT-2026-12-14 R7; amends DECISION-17's client side and DECISION-55)
**What.** `build.js` writes `data/boot.json` = `copies.json` with each copy row `[paper, source, cid, questions, linkOnly, note, dead]`: the URL is replaced by the copy's id (`copyId(url)`) and a dead-host flag (VisionIAS). `copies.json` stays whole and unchanged for the tools, the dataset links and readers.
`data/urls.json` = `{cid: url}`, fetched as `?v=<urlsV>` (cache-first in `sw.js`). Every copy now has a `data/cu/<cid>.json` = `[url, rows]` (a link-only copy's is `[url, []]`). It replaced `data/c/` under a new name because an old cached `app.js` reads `data/c/` as a bare row list: a changed shape under the same name
would show it garbage, whereas with the directory gone it takes DECISION-55's documented 404 fallback (the whole paper) for that one visit. The app keys copies by `c.id` everywhere (was the URL); a PDF link renders as `#` until its URL is known and `fixLinks()` fills it in — from the card's own `cu/` file (a card open, a link-only card's toggle) or, for Practice answers and anything else, from `urls.json`.
`app.js` loads `boot.json`; `pyq.js` and `sw.js`'s precache follow. Copy identity in the build stays the URL.
**Why.** URLs were 73 % of the boot file. Measured gzip: `copies.json` 295.0 KB → `boot.json` 158.7 KB (−136 KB on every cold visit); `urls.json` is 311 KB gzip but a plain visit, an opened card and a link-only card do not fetch it.
**Tested.** Cold local load requests only `boot.json`. A link-only card gets its link from its `cu/` file (no `urls.json`); Practice answers fetch `urls.json` and their links fill in; a VisionIAS card still shows `open down` and its note; report links carry `copy=<url>#page=N`. The site walk (search "federalism" = 750 copies / 848 questions, 62 rows, Practice, every tab) matches before the change; no page errors.
INV-28 now covers every copy (11,157 files); new INV-30 proves `boot.json` rows, `urls.json` and each `cu/` file agree with `copies.json`.
**Size limit.** With R9 shipping minified code, `tools/check.mjs` caps the readable `app.js` at 36 KB (was 30) and the minified size at 21 KB gzip (18.8 KB before this change), as Hashin chose on 2026-12-14. The minified check is skipped where terser cannot be fetched.
**Not tested.** Phone-throttled timings of the first cards (bytes are measured, not time); a real deploy; an old cached `app.js` against the new data (reasoned, not run). **Rejected.** *Editing `copies.json` in place* (the mirror, wayback and drive tools, INV-19 and the public JSON link read its URLs); *`urls.json` on idle for everyone* (311 KB gzip on slow links for no reader); *keeping `data/c/` with a new shape* (garbage for an old cached app.js, above).
**Reverse if.** A card's PDF link is ever missing or `#` after the card has been open a few seconds: fall back to loading `urls.json` at idle.

## DECISION-66 — Practice picks a question from a text-free index, not from the whole paper (PERF-AUDIT-2026-12-14 R8; extends DECISION-28 and DECISION-55)
**What.** `build.js` writes `data/practice-<paper>.json` = `{ids:[copyId], q:[[practice id, [[idIndex, page]], syllabus ids, marks, words, row]]}` for every shard (`practiceV` in `boot.json` names each file's hash; `?v=` cache-first in `sw.js`). The practice id is the one `tc-practice.seen` has always held, `fnv(paper|full text)`; `row` is where the full text sits in the first answering copy's `data/cu/` file.
For GS1–4, Essay, Other and "Any", Practice loads that index and the one question's `data/cu/` file; it no longer waits for the paper's shard and `-deep` files, and a paper chip no longer starts that download. The GS/Essay topic list counts from `boot.json`'s `sylN`. A Practice question's answer links take their URLs from the answering copies' own `cu/` files (`urlOf`, ≤ 15 answers; `urls.json` beyond that).
**Optional keeps the shard** (its subject list and topic counts are built from it); a failed index or `cu/` file falls back to the shard for that paper. A paper already loaded in full is used as before.
**Why / measured.** Gzip: first question needs GS1 196 KB (was 664 KB), GS4 145 KB (1,171), Essay 24 KB. On a 200 KB/s, 150 ms link (the audit's slow-4G shape, local server): GS4 6.9 → 1.4 s, GS1 3.9 → 1.9 s, Essay 0.9 → 0.9 s to the first question. The brief's estimate for GS1 was 145 KB; the real index is 196 KB, because every answer is listed.
**Tested.** INV-31: every row of every index points at a `cu/` row whose text hashes to its id, counts equal the shards' questions, `practiceV` equals the file hash — so history in `tc-practice.seen` stays valid. Browser: GS1, GS4, Essay, Any, Optional and a GS2 topic filter each show a question with its answers, tags and links; no shard request for GS/Essay/Any; no page errors; the site walk matches.
**Not tested.** Optional (unchanged path); a real deploy; the question text arriving after the question is picked (about one small request; not separately timed). **Rejected.** *A single index for every paper* (a visitor pays for papers they do not practise); *dropping the shard path* (Optional and failures need it).
**Reverse if.** Practice ever shows a question whose answers do not match it: delete `practiceV` from `boot.json` and the app uses the shards again.

## DECISION-67 — Search-index buckets over 30 KB gzip are cut by three letters (R11)
**Context.** One bucket per two-letter prefix: `co.json` was 51 KB gzip for a search of one word, against a 60 KB budget.
**Decided.** `build.js` `writeSearchIndex` splits any bucket over `IX_SPLIT_KB` (30) by three letters; a token under three letters stays in the two-letter file. `ix-head.json` gets `split:{<two>:[<three>,…]}`, `keys` lists every file. `app.js` `ixKeys(t)` names the files a term reads: its three-letter file if it has three letters and its bucket is split, else the two-letter file plus all its parts (a two-letter prefix matches them all). The `index bucket` budget drops 60 → 36 KB (largest now `pr.json`, 29.1 KB). INV-24 checks each token sits in the file the lookup rule names.
**Cost.** Typing a two-letter prefix of a split bucket (`co`, `in`, `re`) fetches 1 + ~23 small files; a three-letter word reads one. About +250 bytes of `app.js`.
**Rejected.** Splitting every bucket (many more files for no gain); cutting by size inside a prefix (the lookup rule would need a table).
**Reverse if.** Two-letter searches feel slow: raise `IX_SPLIT_KB` — `split` is read from the head, so no app change.

## DECISION-68 — Practice does not count a question-paper page as an answer; a Drive page link says Drive opens at page 1
*2026-12-14 · accepted · cites INTENT-26*
**Decision.** (1) `markListed()` in `build.js`: when one page holds several of one copy's questions (≥ 2 for Essay, ≥ 3 otherwise) those refs get a third
element, `1`, in the shard. Practice (`nextPracticeQ`) drops flagged refs, and a question with none left is not offered; `writePyqData()` leaves them out of the
PYQ answers too. Search, the Questions view, cards and the static pages are unchanged. (2) A link to page > 1 of a `drive.google.com` copy reads
"… (Drive opens at p.1)" in the app and on `question/` pages. In the app the note is added when the link gets its URL (DECISION-65).
**Why.** The OCR reads only the printed question, never whether anything was written under it, so a booklet's question paper counted as answered. Seen on real
pages: Lukmaan essay test p.3 (8 topics, "write TWO"), a Vajiram Ethics paper on p.51. 7,049 refs flagged; Practice stops offering 635 of 1,142 essay topics
and 538 other questions. Drive: `#page=`, `?page=`, `/preview#page=`, `/view#:0.page.8`, `viewerng`, `docs.google.com/viewer` all open page 1 (or nothing).
**Rejected.**
- *Our own pdf.js viewer reading Drive's download URL.* Built and removed. `drive.usercontent.google.com/download` answers `curl` with `access-control-allow-origin: *`
  and ranges, but a request carrying `Sec-Fetch-Site: cross-site` — every browser adds it — gets 403. Test from a browser, never `curl`, for this.
- *The same viewer on the Drive API* (`files/<id>?alt=media&key=…`). Official and CORS-enabled, but needs an API key Hashin would create; not tested.
- *A Cloudflare Worker proxying Drive.* A backend in the request path, and the publisher's file would flow through us.
- *Removing flagged refs from the data.* They are still true as "this booklet lists the question", which search should find.
**Cost.** A booklet whose typed paper is read whole (DECISION-60) has every ref flagged though the candidate answered most; those answers are hidden from Practice.
**Not caught.** A booklet that prints one question per answer page and was left blank: one ref per page looks like an answer. Only looking at the page tells.
**Open — the handwriting step (not built).** Detect *presence*, not transcribe: 126,370 (copy, page) pairs to check. (a) Blank pages: render below the question at
low dpi and measure ink — no API; threshold untested. (b) Essays and typed papers: find the page each answer starts on by its handwritten number/title
(a `HEAD_PROMPT`-like read), and move the ref there — 669 of 985 essay copies have a flagged page. Start with a sample checked by eye.
**Reverse if.** A page-level presence read exists: then flag from what was seen on the page and drop the count rule.
**Enforced by.** INV-32.

**With DECISION-66.** Practice now picks from `data/practice-<paper>.json`, so `writePracticeIndex()` leaves flagged refs out there, and drops a question with none left. It cannot be done in the app: `row` points into the first ref's own `data/cu/` file. The app's own filter stays for the shard paths (Optional, and the fallback when the index or a text file fails).

## DECISION-69 — A blank answer page is found by its ink, and Practice does not count it
*2026-12-14 · accepted · cites INTENT-26; closes the gap DECISION-68 left*
**Decision.** `tools/blank-pages.mjs` renders each page a question is anchored to at 50 dpi, binarises it against the local paper shade, removes long ruled lines,
and measures dark pixels between 35 % and 93 % of the height. At most 0.1 % is blank (1.2 % until the first run on GitHub, see **Amended**). Results go to `data/blank-pages.json` (committed; one line per copy);
`build.js` gives those refs the same third element `1` as question-paper refs, so Practice and the PYQ answers skip them and `app.js` does not change.
DECISION-68's count rule stays: a printed question paper is full of ink, so this measure cannot replace it. `blank-pages.yml` runs the tool, off until a variable is set.
**Measured.** 21 GS and optional booklets, labelled by eye before looking at the numbers: 394 question pages. All 23 with no answer at all were flagged, none of the
others. Highest flagged ink 0.008, lowest written 0.022. 12 pages that are a full printed case study, answered on a later page, read as written (right for that question).
The threshold was chosen on the same sample, so these numbers are optimistic.
**Amended 2026-12-14, after a 25-copy run on GitHub.** It flagged 7 pages; by eye, 4 are blank, 2 only copy out the question's given data (0.0014, 0.0025) and 1
holds a started answer, a diagram and two equations (0.0031). The last three are one Mathematics booklet, a subject the sample did not have. The limit went from
1.2 % to 0.1 % and those three were taken off the ledger. At 0.1 % no page seen with writing on it is flagged, and 22 of the 27 pages seen truly blank are: the other
5 (ink or show-through, up to 0.8 %) would now be missed. Ledger entries already made for them stay, having been checked by eye. Skipping Mathematics was
rejected: a short answer in any subject would still have been called blank. The new limit is fitted to few pages.
**Amended again 2026-12-14, after a 200-copy run.** All 57 flags then live were looked at: 52 blank, 5 not. In all 5 the question's stored page is one early, so the
empty page before it was measured and the answer on the next page missed (four in Abhisheel Jaiswal's Shankar booklets, one in Aakash Shrishrimol's). A page is now
blank only if the next page has no writing either, and the 5 are off the ledger. On the same 57 the rule drops all 5 and also 7 correct flags (answer on the next
question's page, or ink there from a cross or a watermark), keeping 45; a miss only leaves the page as it was. Requiring a printed question on the page itself was
not tried: ink does not tell print from a letterhead. The page numbers themselves are a separate fix.
**Guards.** A page almost white all over (< 0.2 % of the whole page; a sample blank shows ≥ 1.1 %, its printed question) is a failed render, not a blank answer.
A page that will not render is never flagged.
**Not caught / limits.** An unanswered printed case-study page always reads written. A blank page struck through with a diagonal line or carrying a heavy watermark can read
written. Very faint handwriting could read blank; none seen. **Essay copies are left out**: an essay often starts on the page after its topic, and only 4 question pages
in the sample could test it.
**Rejected.**
- *Asking Gemini whether a page is answered.* About 128,000 pages against ~1,060 free requests a day, for a question ink answers.
- *Removing the booklet's printed template first.* Made no difference on the sample and needs every page rendered, not only the question pages.
- *Running it inside the OCR pipeline.* It must also cover upsckata's and already-read copies, which the OCR never downloads again.
**Cost.** The first pass downloads each copy once: about 120 GB on GitHub's runners and the publishers' servers (estimate).
**Reverse if.** Spot-checks of a real run find written pages flagged: raise nothing, lower `BLANK_AT_MOST`, delete the ledger entries and let the run redo them.
**Enforced by.** INV-32, INV-14 (the tool's copy id), INV-11.
## DECISION-70 — R2 release proves an Archive copy by its fingerprint alone (amends DECISION-37)

**Context.** DECISION-37 deletes a non-VisionIAS file from R2 only after (1) the Internet Archive's CDX index lists a 200 capture whose digest equals our
file's SHA-1 and (2) that capture plays back. From 2026-12-09 archive.org answered step 2 with HTTP 429 from GitHub's runners every night; a dry run on
2026-12-14 paused 5+10+20+30 min and was still refused. 1,653 files (23 GB) that the Archive already holds were stuck in R2.

**Decision (Hashin, 2026-12-14).** Step 1 is enough: the CDX digest is the SHA-1 of the bytes the Archive stored, so a match proves it holds this exact
file. Playback is skipped unless `IA_PLAYBACK=1`. Everything else stands: VisionIAS stays in R2; a file with no matching capture stays; the R2 object's
sha256 is re-checked before the proof.

**Risk accepted.** A capture that is indexed but cannot be served. Rare; the copy still links to the publisher while its link is up, and that is when release runs.

**Rejected.** Running release from Hashin's Mac (works, but needs R2 keys on a laptop and a manual run); a cloud session (same datacenter block, and keys).

## DECISION-71 — The OCR request also names each question's syllabus topic; validate groups only real tests

*2026-12-14 · accepted · settles INTENT's "How far to push Gemini" open question*

**Syllabus.** 44 % of questions had no syllabus topic: `mapSyllabus()` keyword scoring finds none. Hashin chose to have Gemini name the topic in
the same request that reads the question, so it costs no extra call. Each prompt (strip, whole-page, handwritten-heading) gets `sylRule()`: the copy's paper's
topic ids and titles (GS1–4 and Essay from `syllabus.json`, an optional by its subject from `syllabus-optionals.json`), and the model ends each question with `[[id]]`.
`questionsFromOcr()` takes the tag off the text and keeps it as `q.syl` only if the id is in that paper's list. `emit` writes `data/syllabus-gemini.json`
(`build.js` `qKey()` → `[id]`, union with the committed file). `build.js` uses it **only when keyword scoring returns nothing**, so no existing mapping changes;
`syllabus-overrides.json` still wins over both. Tags reach only questions read from now on. The 44 % already read would need a re-read or a separate text-only
classification pass (questions only, no images, many per request); that pass is not built.
*Rejected:* a JSON object per image (`{q, topic}`). It would change the reply contract that the split-and-retry, `<<CUT>>` stitching, salvage and raw cache all rely on.
A tag inside each string leaves all of that working.

**Validate.** `read-not-published` (23) came from `testKey()`, not from empty reads. NextIAS's last file-name segment is often the paper (`…_tc077-test-07-gs-03`
→ `NextIAS:03`, `air-13-…_test-4_gs4` → `NextIAS:GS4`), which put different tests in one group. The `tcNNN` code is used when present, and a bare paper
number or `gsN` no longer keys a group. Vajiram's essay programme without a test number is no longer one group. Essay groups are not compared at all, because
each candidate writes on topics they chose. With two disagreeing reads, a read under half the other's size is a partial read, and only it is held back.
Measured on the 2026-12-14 cache: 9 disagreeing groups (22 reads held) → 3 groups (5 reads).

## DECISION-72 — A text-only Gemini pass names the topic of questions read before DECISION-71

*2026-12-14 · accepted · completes DECISION-71*

DECISION-71's tag reaches only questions read from now on. 12,737 of 34,069 questions had no topic on 2026-12-14 (GS1 5,387, GS4 2,477, GS2 1,556,
GS3 1,453, Essay 749, optionals 1,115; "Other" has no syllabus and is left out). `build.js` now writes them to `data/syllabus-untagged.json`
(`[paper, qKey, text]`; gitignored, not deployed), and `ocr-pipeline.mjs syltext` asks Gemini for their topic by text alone, 60 questions of one
paper per request, with the paper's topic list. It accepts an answer only when there is one id per question; an id outside the list, or NONE,
is stored as `[]`, so it is not asked again. Answers merge into `data/syllabus-gemini.json` after every request (`mergeSylGemini()`, shared with `emit`),
so a run stopped by quota resumes. About 215 requests, one day of Flash-Lite.
`syllabus-text.yml` runs it **by hand only**, in the `ocr-gemini` concurrency group: it spends the same free quota as the nightly OCR.
*Rejected:* re-reading the booklets with the DECISION-71 prompt (thousands of image requests for a tag the text alone gives); putting the topic into
`syllabus-overrides.json` (that file is for hand pins and wins over keywords; a model's guess should not).

## DECISION-73 — A question stored before its page is moved by reading the page, in a ledger build.js applies
*2026-12-14 · accepted · cites INTENT-26*
**Problem.** Page links opened the page before the question. The OCR sends 6 page images per request and matches the reply's entries to pages by position. When the
model drops the entry for a page with no question, every later answer slides back; before DECISION-49 a short reply was saved as it came, and copies already read were
never re-read. A second, smaller path: a full-length reply repeats the next page's question (or a `<<CUT>>` sliver) on the page before, and the duplicate check keeps the
earlier page.
**Decision.** `tools/page-check.mjs` reads the top 45 % of each suspect page with Tesseract. If fewer than 60 % of the question's words are there and one of the next three
pages has them (and clearly more), the move is recorded in `data/page-fixes.json` as `[stored page, printing page, qKey]` per source URL; `build.js` applies it after the
exclude list. Forward only. A stored page with more than 150 recognised words is left alone: it is a printed case study that starts there. `page-check.yml` runs it, by hand.
**Suspects.** 1,760 pages in 797 copies, listed once in the ledger's `check`: published pages that came from a short reply, or whose question also appears in the next
page's reply, or that other copies of the same test place one page later. Built from the OCR cache on 2026-12-14; `<<CUT>>` alone (280 pages) is left out.
**Measured.** 61 booklets already on disk, 1,043 questions: 38 moves, all on suspect pages, none outside them. The same method had agreed with the pages checked by eye
(12 of the moves looked at again: all right; all five reported examples are among the 38). Its one wrong move without the 150-word rule, a case study, is kept in place
with it. Thresholds were chosen on part of this sample.
**Not caught.** A question in Hindi or mostly formulas (fewer than 4 English words) is skipped; a print Tesseract cannot read stays where it is; a page one *late* (two
ForumIAS case studies seen) is not moved back. New reads could still slip through the second path until the 2026-12-15 amendment.
**Rejected.**
- *Editing `ocr-questions.csv` / `optionals.json`.* `emit` merges from the CI cache, which still holds the early page, and the optionals union keeps the smaller page.
- *Re-reading the suspect copies with Gemini.* Costs requests and can slip the same way.
- *Shifting every later page of a short batch.* Only 44 % of those pages were early.
**Cost.** The first run downloads about 13 GB (estimate).
**Reverse if.** Spot-checks of a run find a move onto the wrong page: delete those `moves` entries; nothing else changes.
**Enforced by.** INV-33, INV-18, INV-11.

*Amendment 2026-12-14 (the question's first words).* The full run made 429 moves; an eye check of five doubtful ones found one wrong: a Hindi-and-English GS4
case study whose English starts low on the stored page, where the whole page read as 145 words, under the 150 limit. A question is now also left alone when the
stored page prints 60 % of its first 12 words. On the booklets on disk this drops only that move (38 of the first run and 9 later ones unchanged). The 274 moved
copies were reset in the ledger and looked at again.

*Amendment 2026-12-15 (checked when read).* The `gemini` command now runs the same `checkCopy()` on every question it has just read, before a booklet is marked done, and
stores the page that prints it. This covers the second cause, a reply with one answer per image that gives the next page's question on the page before. No API request.
Measured on the OCR cache and 60 booklets on disk: of 939 questions from full-length replies it moved 3, all right by eye; no wrong move found, and a question it leaves
early would not show in this count. In the ledger's full run, full-length replies gave 23 of the 407 moves that could be traced to a cached reply. About 2 s of CPU per question.
Only questions read from now on are checked (`unchecked` in the `.ocr` record until then); published pages stay the ledger's job. Not checked: handwritten headings, and
questions `salvage` adds later (it has no PDF). `ocr-gemini.yml` installs Tesseract; without it the read goes on and says the pages are unchecked.

*Amendment 2026-12-14 (topic per paper).* The first full run (8,406 tagged, 4,028 no topic) lost 769 tags: one question text sits under two papers, and
the later answer replaced the earlier one, so build.js dropped it as another paper's id. `mergeSylGemini()` now replaces only the entry of the tag's own
paper, and "no topic" is `"none:<paper>"`. `syltext` counts a question as asked for a paper when it holds that paper's id or marker; an old bare `[]`
counts only for a text filed under one paper. Re-asks 2,009 questions. Mock test: 1,188 keys now hold two papers' topics, 0 old tags dropped.
With the full run in, 24,787 of 34,069 questions have a topic (16,917 before DECISION-72), and `practice-gs1.json` is 202.7 KB gzip, over its 200 KB budget.
The practice-index budget is now 220 KB (Hashin, 2026-12-14).

## DECISION-74 — VisionIAS "GS papers not separated" booklets take the paper their test's questions show

*2026-12-14 · accepted · Hashin: "fix the questions filed under the wrong GS paper"*

1,890 VisionIAS booklets were imported as "General Studies (GS papers not separated…)" and stored as GS1 by default, so their GS2/GS3/GS4 questions sat
in GS1 with no GS1 topic. A VisionIAS test id is one paper. For each test, every read question of every copy votes for the GS paper whose syllabus keywords
score it highest (score ≥ 8), else the paper of its Gemini topic (DECISION-72). A test whose ≥ 5 votes go ≥ 70 % to one paper takes it, for **all** its copies,
read or not. 169 tests were clear: 818 copies moved (GS2 528, GS3 281, GS4 9), 464 stayed GS1. Edited in place: `paper` in `link-copies.json` (note gets
"paper read off its questions (2026-12-14)") and the subject field of their 14,124 rows in `ocr-questions.csv`; the nightly `plan` re-reads the labels.
44 tests with margin < 85 % or going to GS4 were read by eye (sample of 8): all right. Result: 349 questions merged with their twins in the right paper;
syllabus-mapped 25,577 → 25,781.
**Left as they are.** 103 tests whose votes split (mostly GS1/GS3, where geography and environment keywords overlap), 8 tests with < 5 votes, and per-copy
mislabels in other sources (the detector flags 378 copies, but it also flags real Ethics copies as GS2), which need a person to read them.

*Amendment to DECISION-74, 2026-12-15 (single copies).* The same vote, per copy (≥ 3 questions, ≥ 60 % to another paper, ≤ 20 % to its own), flagged 410 copies.
207 were strong (≥ 8 votes, ≥ 75 %, ≤ 10 % own, no "ethics" in the file name) and were taken as a class; the other 203 were judged one by one from
file name, votes and first three questions. 392 relabelled: 335 in `link-copies.json`, 57 upsckata copies in `questions.csv` (the sanctioned subject edit), and
their rows in `ocr-questions.csv`. Most are ForumIAS MGP 2023 copies whose file name says "GS-Paper-2" while the test is GS1 or GS3: the publisher's
number is the test's number, not the paper. Three votes were overridden (one GS2→GS4, two GS3→GS2). 18 left alone: three real Ethics copies, two
mixed ones, and 13 that share VisionIAS tests 1436/1326, which mix GS2 international relations with GS3. A re-fetch of `questions.csv` from upsckata would undo the 57.

*Amendment to DECISION-74, 2026-12-15 (split tests).* The VisionIAS tests whose votes split, plus those left with two labels by the single-copy pass: 111 tests, 655 copies.
Judged test by test from their question lists. **Rule: every copy of a test takes the paper most of its questions belong to**, counted by hand, not by keyword score.
65 tests settled on a new or single label, 375 copies relabelled (GS1→GS3 286, GS1→GS2 84, GS1→GS4 3, GS2→GS3 2); 46 tests kept theirs. Some tests really do cover two papers,
so part of their questions still sits in the wrong one:
- international relations + security + science (1436, 1326, 1025, 1065, 1751, 2902, 2210, 1991, 1698, 756, 844, 1150, 1103) → GS3; about a third to a half is GS2. 1150 and 1103 are an even split and follow the others.
  This replaces the "left alone" for 1436/1326 above.
- society + governance (1397, 1818, 2069 and similar) → GS2; society + social justice (1237, 1504, 1989, 2080) stay GS1.
- geography + environment + disaster management: GS1 where geography leads or is level (845, 1022, 1330, 1403, 1986 and similar), GS3 where environment or disaster does (1396, 1404, 1693, 1701, 1817, 2068).
Filing each question on its own, rather than the whole copy, would fix the rest; it is not built: a copy has one paper everywhere on the site.

*Amendment to DECISION-72, 2026-12-15 (old "no topic" answers).* `syltext` no longer counts a bare `[]` as asked. Those answers do not name a paper, and 484 of the 1,279
still in use belonged to questions that have since moved to another GS paper (DECISION-74). All 1,279 are asked once more and get a `none:<paper>` marker or a topic.

## DECISION-75 — A file the Archive holds wrongly gets up to two fresh captures (extends DECISION-36, 47 and 70)

**Context.** After two releases on 2026-12-15, 77 files stayed in R2 although the ledger called them saved: 57 whose Archive captures have other bytes, 20 with
no capture in the index. All the publishers' live files were downloaded and hashed: each is byte-identical to ours. 40 of the 77 have only captures from before
November, 32 of those cut off near 5 MB; Save Page Now answered "already saved" because we send `if_not_archived_within` = one year, so it never captured them again.

**Decision.** `release` writes `nomatch` (the number of fresh saves it has judged) on a manifest entry that fails the hash match. `wayback-save.mjs` puts those files first
and asks without `if_not_archived_within`; a success adds 1 to the ledger's `fresh`. One verdict asks for one capture, two at most per file. A capture we made
ourselves is judged only after 3 days, because the index lags. Deletion is unchanged: only identical bytes release a file.

**Known limit.** Some files already have a capture from November or December that differs (mostly vishnuias.com); a fresh one may differ again, and after two they stay in R2.

**Rejected.** Dropping `if_not_archived_within` for everything: it would spend the Archive's daily bandwidth on files it already holds correctly.

## DECISION-76 — A GS question is filed by what it asks, not by its copy

*2026-12-15 · accepted · Hashin: "give each question its own paper" · completes DECISION-74*

Some booklets mix GS papers, and VisionIAS does not say which paper 1,890 of its booklets are, so one label per copy left questions in the wrong paper (a BRICS question under GS3,
"joint family" under GS2) and Gemini was forced to the nearest topic there. Now `movePapers()` in `build.js` may file a question under another GS paper than its copy's. The copy keeps
one label (chips, cards and marks read it), and the source files are untouched. A question moves only on evidence about that question:
1. **Gemini.** `data/question-papers.json`, written by `ocr-pipeline.mjs qpaper`: the model sees the topics of all four GS papers and the paper the question is filed under, and
   picks one topic. Asked only about questions found solely in booklets without a stated paper, and questions marked `none:<paper>`. NONE keeps the copy's paper. `syllabus-text.yml` runs it before `syltext`.
2. **Twin**, until Gemini is asked. Every copy holding it names no paper, and the same question (`qKey()`) sits under exactly one other paper in copies that do name one. 56 questions
   today, all read by eye: about 50 right; the wrong ones ("volcanic winter" to GS3) come from named tests that mix papers themselves, which is why Gemini outranks a twin.

Found on the way: four UnlockIAS copies labelled GS1 are re-uploads of VisionIAS tests 1326, 1068, 1524 and 876 (every question matches); relabelled GS3 as DECISION-74 does.

Moved questions are deduped again in their new paper, so they merge with their twins. Their old page URL redirects. A row in `data/cu/` names the question's paper when it is not the
copy's, and the card says "a GS2 question". A paper chip filters a text search by the question's paper, and a name search by the copy's.
**Rejected.** *Keywords as the judge*: on copies whose publisher names the paper, the plain rule (another paper scores twice as high) would have moved 707 of 10,967 questions, and even
the strict one (no topic fits + another paper's keywords) sent "Vienna Convention" to GS4. *Asking about every question*: a publisher's own label beats a model's guess.
**Limits.** Fragments stay with their copy. Essay, Other and optional questions never move. The dataset export still lists a question under its copy's paper.
**Enforced by.** INV-34; INV-28 (the `data/cu/` rows), INV-32 (a question-paper page is counted over all papers).

## DECISION-77 — A downloaded PDF's split numbers are joined before poppler renders it

*2026-12-15 · accepted · Hashin: "Yes, build it"*

**Why.** Kowsalya Murugasamy's GS4 booklet (VisionIAS, 51 pages) showed one question. VisionIAS's re-hosting tool (producer "VisionIAS verified topper recovery") wrote
`-4.324046 e-05` for `-4.324046e-05`, so poppler drops the instruction that places the page's scan and draws it white; browsers show it. The OCR got white pages and
answered NONE. Re-reading could not help.
**Decision.** `fixNumbers()` in `tools/fix-pdf.mjs` joins the number inside the small stream, in memory, without moving an offset. Called after the download in
`ocr-pipeline.mjs` (`getPdf()`) and `tools/blank-pages.mjs` (`download()`, which `page-check.mjs` uses too). Links, the mirror and the published file are untouched.
`scan-pdfs.yml` (manual, read-only) lists the faulty files among the ~1,520 on VisionIAS's new host.
**Measured.** 105 PDFs on disk: the 3 faulty ones (50, 58 and 52 white pages) render in full, the other 102 stay byte-identical. 2 of 6 sampled VisionIAS booklets that had read
NONE throughout have the fault. The other 4, and 6 from other publishers, are answers on plain sheets with no printed question: NONE was right.
**Not done.** The scan over every file, and re-reading the faulty booklets. In the blank-page ledger their pages may be listed in `seen` although they rendered white (never
flagged blank: `RENDERED_AT_LEAST`); clear those entries when the list is known.
**Rejected.** *Another renderer (mupdf, pdf.js)*: a second dependency and slower, for one publisher's fault. *Reading the cache for the list*: NONE throughout has two causes, and a
partly white booklet does not show.
**Enforced by.** INV-35.

**Amendment, 2026-12-15 (the 121 faulty files checked; Hashin: "Yes, fix them").** The first re-read took 41 booklets from 41 to 464 questions. Two faults were left:
- *Invented questions.* Asked for the question on a white page, Gemini wrote one from memory ("What do you understand by 'probity' in governance?"): 49 in 6 booklets read before the
  repair existed. Found by comparing each question with the other copies of the same test, confirmed on the pages. They are deleted, and a white page is no longer sent: `isWhite()`
  in `tools/fix-pdf.mjs` goes by the PNG's packed size (white 4.1-4.2 bytes per 1,000 pixels at any size, one short printed line 5.4 or more).
- *Pages missed by the repair.* It cut newline bytes off the end of a stream, but packed data can itself end in byte 10 or 13 (about 1 page in 128). 70 pages of the 121 files stayed white; now 0.

An optional's questions are only ever added to by `emit`, so a wrong one must be deleted from `data/optionals.json` by hand as well as re-read.

## DECISION-78 — A booklet read by both upsckata and our OCR keeps one wording of each question

*2026-12-15 · accepted · Hashin: "Yes, fix them"*

**Why.** 17 VisionIAS booklets are in `questions.csv` under the old URL and in `ocr-questions.csv` under the new one. `visionias-urls.json` makes them one copy, so each listed its
questions twice ("1. (a) Persuasion…" and "Persuasion…"): the near-duplicate merge never joins two questions of one copy.
**Decision.** `loadSources()` in `build.js` compares the two sets per booklet (words over 3 letters, 60 % of the smaller set shared). The typed question stays, unless at least 15 %
of the OCR's words (and 4) are nowhere in the typed set: then the OCR's stays and the typed one goes. upsckata often holds only the (a)/(b) of a GS4 case study.
**By hand.** Read off the pages: Zinnia Arora's and Simrandeep Kaur's essay booklets list the two topics each wrote on (`submissions.csv`; the other reads denied in `questions.exclude.json`).
Rupal Jaiswal's keeps the OCR's two. Mansi Singh's GS4 test 2359 prints no question, and both sources had answer text or guesses: link-only. Hrishikesh Alase's test 1512 is GS4, not GS2.
**Rejected.** *Deleting the OCR rows*: `emit` can write them again. *Always preferring the typed set*: it dropped the text of about ten case studies.
**Enforced by.** Nothing automatic; the build prints "read twice: N row(s) dropped".

## DECISION-79 — A question URL that goes away redirects (2026-12-27)

*accepted · INTENT-23*

**Context.** A question page's URL is made from its paper and wording. DECISION-74/76/78 re-filed thousands, and only wordings the build still knew were redirected:
about 2,600 URLs that were in the 12 December sitemap returned 404. Search Console (27 December) counted 2,506 "Not found (404)".
**Decision.** `data/old-question-urls.json` holds, per retired slug, up to three answers its page listed (`<copyId>:<page>`, taken from past builds). `build.js` writes a redirect page
to the question that now holds most of them. A match must also share wording with the old URL. `tools/old-urls.mjs <commit>...` adds to the ledger; the deploy's IndexNow diff
warns when a question URL disappears with no page. Redirect pages no longer carry `noindex`, which told Google to drop the old URL instead of following it.
**Rejected.** *URLs that never change* (an id in the slug): changes every live URL once, the thing being repaired. *Recording retirements automatically*: deploy cannot commit.
**Not covered.** A handful have no question left to point at (deleted invented questions) and stay 404.

## DECISION-80 — One page per publisher (2026-12-27)

*accepted · INTENT-23 · Hashin: "Yes, build them"*

**Context.** Searches such as "vision ias toppers copy" and "next ias toppers copy" showed the site and got no clicks: no page was about one publisher.
**Decision.** `source/<publisher>/` for each publisher with 20 or more copies: its toppers by rank, linking to their topper pages. Linked from every static footer and `index.html`, in `sitemap-hubs.xml` and `llms.txt`.
Each page says it is not affiliated with the publisher.
**Rejected.** *Listing every file* (4,096 rows for Vision IAS; the topper pages already do). *Pages for tiny sources*: thin.
**Reverse if.** Search Console shows them "Crawled – not indexed", or a publisher objects.

## DECISION-81 — Shorter, less repeated page titles (2026-12-27)

*superseded by DECISION-82 the same day · INTENT-23*

**Context.** Most titles passed 70 characters, where results cut them, and 4,913 pages shared a title (interview board sittings; quotation and case-study preambles).
**Decision.** A title over 70 characters drops " | Topper's Copy by Hashin". A question whose first words are shared is titled by its last words. Interview titles end in the transcript's number.
**Rejected.** *Rewriting descriptions*: none was too short, the fault Bing names.
**Reverse if.** Clicks on question pages fall against the weeks before 28 December.

## DECISION-82 — Page titles go back; DECISION-81 is reversed (2026-12-27)

*accepted · INTENT-23 · Hashin: "is there a risk to google traffic with the changes you made? if so, please reverse it"*

**Context.** DECISION-81 retitled thousands of pages while Google clicks were rising (1,696 → 2,279 week on week). Google may re-evaluate a retitled page, in either direction.
**Decision.** Titles as before. The redirects (DECISION-79) and publisher pages (DECISION-80) stay: one repairs 404s, the other only adds pages.
**Reverse if.** Traffic is steady for some weeks and long or repeated titles are worth a trial on one section first.

## DECISION-83 — A page listing every essay copy (2026-12-28)

*accepted · INTENT-23 · Hashin: "Yes, add it"*

**Context.** Bing's AI report: 88 of 135 citations came from "essay topper copy" queries. The essay hub lists questions, not copies.
**Decision.** `paper/essay/copies/`, linked from the first essay hub page, the hub sitemap and `llms.txt`. No existing title or text changes (DECISION-82). Links on VisionIAS's closed host are left out.
**Reverse if.** It takes Google traffic from the essay hub.

## DECISION-84 — Bing is told to skip filtered and fragment URLs (2026-12-28)

*accepted · INTENT-23 · Hashin: "fix this for bing" (Bing asked for useless URLs to be excluded)*

**Decision.** A `bingbot` group in `robots.txt` disallows the home page's parameter views and `data/cu|ix|iv/`. Other bots are untouched (Google must fetch what the app loads).
**Rejected.** *The same rules for every bot*: a risk to Google for a Bing complaint. *Blocking all of `/data/`*: the app boots from it.
**Reverse if.** Bing reports the home page as not rendering, or its crawling of real pages does not improve.
