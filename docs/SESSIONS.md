# Session log

Append-only, newest at the bottom. One entry per working session. Keep it short — this is a trail
for the next session, not a report. Five lines is a good entry.

**Template:**

```
## YYYY-MM-DD — one-line title
**Asked.** What Hashin wanted, briefly.
**Did.** What actually changed. Commits if useful.
**Learned.** Anything surprising — especially anything that contradicted what we believed.
**Left.** What the next session should pick up, and anything deliberately not done.
```

The **Learned** line is the valuable one. "We measured X and it was actually Y" is exactly the kind
of fact that dies with a chat session and costs the next one a day.

---

## 2026-09-09 — Correctness audit (B1–B21)
**Asked.** A rigorous audit of the site for real bugs.
**Did.** Found and fixed 21 issues, `AUDIT-2026-09-09.md`. The serious one was B1: positional copy
ids meant a cache skew could show one copy's card with another copy's questions and wrong "Open PDF"
page links. Fixed with a build stamp plus a refuse-to-merge-across-builds check.
**Learned.** Appending a single submission row re-pointed 87 % of copy ids. The three data files are
cached independently, so mismatched sets are routine, not theoretical.
**Left.** The build stamp is a workaround, not a fix — the real answer is content-derived ids
(now `DECISION-5`, scheduled as audit Phase 4).

## 2026-09-14 — Performance and UX audit
**Asked.** Comprehensive performance and UI audit; speed and search usability called out as
critical; document it so a later Sonnet session can implement it in order.
**Did.** `PERF-UX-AUDIT-2026-09-14.md` — 22 items in 7 phases, each sized for one session. Built
`tools/perf/` so every number is reproducible. Corrected the stale Cloudflare estimate in `CLAUDE.md`.
**Learned.** Three things worth remembering:
1. First paint is already good (FCP 676 ms on 4G). The problem is *entirely* search — 1,994 KB gzip
   must land before the first query resolves, and during that wait the UI reads `0 copies`.
2. `README.md` documented three optimisations that **do not exist** (`content-visibility`, a
   prefetch, a Fraunces preload), and `CLAUDE.md` put the Brotli payoff at 137 KB when the measured
   figure is 1,078 KB. Both were only caught by measuring. This is why `INV-15` exists.
3. An unwarmed micro-benchmark told me to hoist an `Intl.Collator`. Warmed and interleaved, that
   change is **3× slower**. Recorded as audit P6 = NO ACTION so nobody re-discovers it wrongly.
**Left.** Nothing implemented — the audit is the deliverable. Phase 1 is ten small diffs and is most
of the felt improvement; start there, not with the search engine.

## 2026-09-14 — Project memory + invariant checks
**Asked.** "There should be a central source of truth inside the repository that learns from my
requests across various chat sessions. The testing must be aligned to the ideas shared there." Plus:
design the repo so context and reasoning survive a new chat session.
**Did.** Added `docs/` (this file, `MEMORY.md`, `INTENT.md`, `DECISIONS.md`, `INVARIANTS.md`) and
`tools/check/invariants.mjs` + `budget.json` — 20 checks, each citing the `INTENT-n`/`DECISION-n` it
protects, with an `enforced` / `tracked` split so the same file is both a regression guard and a
live to-do list. Rewrote `README.md` against measured numbers. Routed `CLAUDE.md` at `docs/MEMORY.md`.
**Learned.** Writing the checks immediately found two things the human audit had missed: `llms.txt`
carries **no upsckata credit** despite `CLAUDE.md` requiring it (now audit P11), and `llms.txt`
links to `data/questions.csv` — the 8.94 MB file audit item **D1** proposes to stop deploying, so
landing D1 alone would ship a 404 to every AI crawler. Writing an assertion is a better audit than
reading the code.
**Left.** All 23 audit items still to implement (P11 was added by this session). `npm run check`
shows **14/14 enforced passing, 0/8 tracked** — the correct starting state, with the tracked count as
the progress bar. `docs/IMPLEMENTATION-PROMPT.md` is the prompt to paste into the next session; one
phase per session, Phase 5 alone.


## 2026-09-14 — Phase 1 implemented (P1–P11)
**Asked.** Hashin started a Sonnet session on Phase 1; it came back with nothing. Cause: that
session was attached to **hashin/hashin.github.io** (the blog), not **hashin/topperscopy** — none of
the files it was told to read exist there. `docs/IMPLEMENTATION-PROMPT.md` has been fixed to make
the repo attachment explicit and to require a "prove you are in the right repo" step first.
**Did.** All of Phase 1 except P6 (which is NO ACTION by design). Measured results in
`PERF-UX-AUDIT-2026-09-14.md` under "Phase 1 landed". Highlights: CLS 0.193 → **0.0014**; the false
"0 copies" is gone; "Show more" moves the reader **0 px** (was up to 785 px); a query typed before
`app.js` boots is now adopted. `npm run check` went 14/14 enforced → **22/22**, with six tracked
invariants promoted and two new ones added (INV-18, INV-24).
**Learned.** The instruments were wrong more often than the code. Four separate false measurements,
three of them on the same item — the worst reported 4,635 px of drift on code whose real drift is
**0 px**, because `html { scroll-behavior: smooth }` means `scrollTo` animates and everything was
measured mid-animation. Two code changes were made on those false diagnoses; one was kept on its own
merits, the other (`overflow-anchor: none`) was A/B'd and **removed** once the instrument was fixed.
Also: you cannot test the pre-boot window by waiting for `#q` — deferred scripts run before
`DOMContentLoaded`, so the app has already booted; you have to hold `app.js` in flight with
`page.route`. All of this is now `DECISION-9`, with the traps written at the top of the two scripts
that fell into them.
**Left.** Phase 2 (D1–D3) next; D1 now has a second half, because `llms.txt` linked to the file it
removes. Phases 3–5 are where the payload actually shrinks. Two tracked invariants remain: INV-13
(D1) and INV-14 (R3).


## 2026-09-14 — Phase 1 merged to main; Phase 2 (D1, D3) implemented
**Asked.** Merge Phase 1 to `main`, then continue with Phase 2.
**Did.** Fast-forwarded `main` to the Phase 1 work (5 commits, `d60292c..20ac2a1`) — that is the
first production deploy of the audit fixes. Then D1 and D3. D2 is a hosting decision for Hashin,
not code, and is left open.
- **D1** — `data/questions.csv` (8.94 MB) no longer ships. It had *two* live links, not one: the
  `llms.txt` reference was removed with P11, and the **About tab in `index.html` also linked to it**
  and would have 404'd. Both now point at `/dataset/questions.csv`, the canonical download.
- **D3** — a build-skew refetch (`?b=<id>.<ts>`) is now stored under the clean url, so a visitor
  after a nightly OCR commit no longer pays 1.64 MB twice and keeps nothing. `sw.js` → `tc-v23`.
**Learned.** `INV-14b`, which I wrote last session specifically to catch exactly this class of
problem, **only scanned `llms.txt`** — it would have passed while D1 shipped a 404 in `index.html`.
A check that covers one of two surfaces is a check that gives false confidence. It now scans both,
and was verified to go red against the un-fixed link. Same discipline as DECISION-9: every check
added this session (INV-20, `tools/perf/sw-double.mjs`) was shown to FAIL against the old code
before being trusted.
**Left.** D2 (hosting) needs Hashin's call — see audit D2; nothing else blocks on it, because
Phases 3–5 are hosting-independent. Phase 3 (T1–T4) is next and is where the payload actually
starts shrinking. One tracked invariant remains: INV-14 (R3, Phase 6).

## 2026-09-14 — Phase 3 (T1–T3 landed, T4 deliberately skipped)
**Asked.** Implement exactly Phase 3 of the audit — no more, no less; T4 is optional and the audit
argues against doing it without Phase 6 profiling data, which doesn't exist yet.
**Did.** T1 (dropped `sl` from `questions.json`, −206 KB gz), T2 (`copies.json`/`questions.json`
fetch in parallel — extended in the same commit to cover the T3 split too), T3 (split
`questions.json` into `qmeta.json` (109 KB gz, meta-only) + `qtext.json` (1.26 MB gz, text +
variants), fetched together but resolved independently). Search-gating payload 1,998.8 → 1,728.2 KB
gz. `BUDGET-search` ceiling ratcheted 2050 → 1785 KB. `npm run check:all` 24/24 enforced (unchanged
count — no invariant was tied to Phase 3 specifically; the ratchet is the enforcement). See
"Phase 3 landed" in the audit doc for the full table, and `DECISION-10`.
**Learned.** This branch's local checkout was stale at session start — three individual git
commits (cc48ef2/eeef2bd/c423bc0) that origin had already squashed into "Phase 1 (P1–P11)" plus a
separate "Phase 2 (D1, D3)" commit, alongside an uncommitted local WIP diff that was an *earlier,
inferior draft* of the same P4 fix already properly landed upstream (with a `mark` param and
`LASTCOUNT`, which the local draft lacked). Stashed the draft, hard-reset to
`origin/claude/intelligent-allen-ayrpxh` to recover the true branch state, matching the session
prompt's own STATE description exactly. **Second:** splitting one file into two is not
"no behaviour change" — two places in `app.js` implicitly assumed meta and text arrived together
in one promise (`fillQuestions()` waited on the wrong one; `nextPracticeQ()`/`questionCard()` read
`.q` off a now-text-less object) and would have shipped real bugs (a card stuck on "Loading
questions…" forever; a blank Practice question) if not caught by writing three scratch Playwright
scripts that actually drive the race, not just reasoning about it. **Third:** `tools/perf/sizes.mjs`
and `tools/check/budget.json` already had `qmeta.json` pre-seeded into their file lists (evidently
by whoever scaffolded the audit) but still counted the now-dead `questions.json` and omitted
`qtext.json` — a half-updated measurement tool is worse than an unupdated one, because it *looks*
current. **Fourth:** the sandbox's CDP network throttle does not reliably bottleneck total transfer
in this environment (2.2 MB delivered in ~3.4s against a nominal 200 KB/s cap, in both the
pre-session baseline and after) — `measure.mjs`'s aggregate cold-search-wait number is not trustworthy
here regardless of what changes; `waterfall.mjs`'s direct request-timestamp measurement is, and is
what T2/T3's parallel-loading claims actually rest on.
**Left.** T4 skipped on the audit's own advice (needs Phase 6 profiling first). Phase 4 (I1 —
content-derived stable copy/question ids) is next; do that before Phase 5 (the index keys off
question ids too). `data/questions.json` compat shim should be deleted in the release *after* this
one rolls out (once no visitor can still be running the pre-T3 cached `app.js`) — remove it from
`build.js`, `.gitignore`, `sw.js`'s `DATA_HEAVY`, and the three `tools/check/invariants.mjs` spots
that still reference it as a fallback. One tracked invariant remains: INV-14 (R3, Phase 6).

## 2026-09-14 — Phase 4 (I1: content-derived stable ids)
**Asked.** Implement Phase 4 exactly — this session planned it in detail with the user first
(plan mode), since the audit itself calls it the highest-risk change in the document. User
approved the plan, then said "implement phase 4" to execute it. Two decisions were made explicit
before touching code: fix the qtext.json id-indexing bug in the same phase (rigorous testing
required, not deferred), and delete the `data/questions.json` compat shim now rather than fork a
legacy id scheme to keep it alive.
**Did.** Copy ids (`stableId(url, ...)`), question ids (`stableId(paper+'|'+text, ...)`), and
variant ids (`-stableId('variant|'+text, ...)`) are all content-derived hashes now, each with an
explicit collision guard (retry-with-suffix, fail loudly if unresolvable — both paths tested
directly). Deleted the entire buildId reconciliation machinery: `fetchAtBuild`, `loadFull`'s
drop-and-rebuild branch, T2's reconcile branches in `loadQuestionIndex`/`loadQuestionText`, `sw.js`'s
`?b=` cache-buster handling (and the `INV-20`/`sw-double.mjs` check that tested only that
mechanism — deleted, not adapted, since there's nothing left for it to test). `HEAVY_TTL_MS` 12h →
7 days. Deleted the `data/questions.json` compat shim; fixed its one real consumer
(`ocr-pipeline.mjs audit-paper`, which read it directly) to read `qmeta.json`+`qtext.json` instead
— verified by actually running that command, not just reading the diff.
**Learned.** Three things the plan session's own investigation found that the audit's I1 section
never mentioned, each would have been a real bug if shipped as literally specified:
1. T3's `qtext.json` (built the same session Phase 4 was scoped) stores question text as an array
   indexed *by* the question id. That's only safe for small sequential ids; a ~32-bit hash id
   turns `QTEXT[qq.i]=text` into an attempt to allocate a multi-GB array — an immediate crash on
   the first search, not a subtle bug. T3 and I1 were never reconciled against each other because
   they landed in the same session before I1 was implemented.
2. The variant-id scheme (`build.js`'s `variantRef()`) was *also* positional (push-order, fresh
   every build) — the exact id-drift bug I1 exists to eliminate, just relocated onto a copy's own
   divergent-wording reference instead of the main qid. The audit's I1 section doesn't mention
   variants at all. Fixed the same way as the main ids.
3. **The most important one, and the reason DECISION-9 exists:** the "obvious" fix for #1 — swap
   the array for a plain object keyed by id — is real, but *also* real: a warmed, interleaved Node
   benchmark against the actual corpus (not synthetic data) showed that plain object costing 3.6×
   the old array's per-keystroke scan time. `Object.keys()`+indexed-loop only got it to +170%. An
   ES6 `Map` got it to +1–7% (noise-level) — and only *because it was measured* did this get
   caught before shipping; the initial implementation used a plain object and passed every
   functional test cleanly. Functional correctness and performance are genuinely independent
   axes; testing one told us nothing about the other.
**Left.** The measured byte cost is real and larger than a rough guess would suggest: search-gating
payload 1,728.2 → 2,058.5 KB gz (+19.1%), `BUDGET-search` ceiling ratcheted 1,785 → 2,115 KB.
Deliberately not optimized further — Phase 5's purpose-built inverted index is where payload
compactness belongs, not a general-purpose JSON id scheme. Phase 5 is next; it can now assume
stable ids throughout, which is the whole reason this phase came first. One tracked invariant
remains: INV-14 (R3, Phase 6). `git tag pre-phase-4-i1` (pushed) marks the rollback point if
anything surfaces later that this session's verification missed.

## 2026-09-14 — Phase 5 prompt-prep (no code changes)
**Asked.** "give me a detailed prompt to continue working with the next phase on a new chat
session" — Phase 5 (E1, the inverted index) is next.
**Did.** No implementation — Phase 5 is a full-session item and wasn't started. But before writing
the prompt, ran `tools/perf/index-proto.mjs`'s logic against the *current* post-Phase-4 corpus
(patched copy, not committed — the real script reads the now-deleted `data/questions.json`) to
check whether Phase 4's id hashing affects Phase 5's own numbers. It does, badly: postings
naively delta-encoded by the new large sparse ids balloon from an estimated 256 KB gzip to a
**measured 954.8 KB** — Phase 5 could ship a search-gating total worse than what Phase 4 already
has, not the promised 751 KB. A local-dense-position + self-contained translation table design
(details in the audit doc's new addendum) recovered **327.7 KB**, within 12% of the original
estimate. Added this as an addendum to the audit's E1 section rather than silently handing it over
in a chat message only — this is exactly the class of finding this project's `docs/` exists to keep
from being re-discovered.
**Learned.** A fix landing in one phase can silently invalidate a *later* phase's own numbers even
when nothing in that later phase's spec changed — Phase 5's E1 section was written before Phase 4
existed, and nobody reconciled the two until this prep pass measured it directly. Worth checking
for on every phase boundary from now on, not just assuming downstream phases are unaffected.
**Left.** Phase 5 itself: not started. `tools/perf/index-proto.mjs` needs fixing (reads a deleted
file) before it can even run — first thing the Phase 5 session should do, per the addendum.

## 2026-09-14 — Phase 5 (E1: inverted index + relevance ranking)
**Asked.** Implement Phase 5 (E1) exactly — a full-session item per the audit's own sizing.
Fixed `index-proto.mjs` first (reproduced the addendum's 954.8 KB naive / 327.7 KB local-position
numbers exactly), wrote `tools/perf/search-parity.mjs` against the OLD engine before touching
`assets/app.js`, then built `data/qindex.bin` (`build.js`'s `writeQIndex()`) and the client-side
binary reader + query engine + BM25-lite ranking.
**Did.** Token-prefix inverted index shipped as `data/qindex.bin`: front-coded dictionary,
delta+varint postings over local positions, a translation table back to stable ids — self-
contained in one atomic file per the addendum's fix. Indexes canonical questions **and**
variants (3,103 of them) for parity with what the old substring scan matched via `QVARLC` — not
in the audit's original scope, found by asking what `search-parity.mjs` needed to actually prove.
`assets/app.js`: binary parser, prefix-range binary search, AND intersection (shortest-first),
exact-phrase candidate+verify, a once-only substring fallback labelled "no word match — showing
text matches", "Best match" as the new default sort (BM25-lite: idf per term + a 1.3x bonus for
an exact token match over a prefix-completion). A card the index confirms but whose text hasn't
loaded renders now with a "Loading question text…" placeholder instead of being hidden
(DECISION-6), backfilled by the existing render-on-qtext-arrival path (now open-card-preserving).
`qtext.json` removed from `BUDGET-search`'s definition — it no longer gates the answer.
**Learned.** Two things, both caught by measuring rather than trusting the document (DECISION-9):
1. The audit's own Verify step says the new engine must return "a superset for prefix queries."
   Provably backwards for word/AND queries — NEW is always a *subset* of OLD there (every token
   starting with a prefix also contains it as a substring; AND composes subsets into subsets).
   The first version of `search-parity.mjs` believed the audit's wording and flagged 72/210 real
   queries as regressions. All 72 were the expected subset relationship, or — for phrase queries
   — a literal substring straddling a token boundary the same way "estate" contains "state"
   ("this achievement" contains "is a" with neither word a real token there). Fixed the
   classification to check whether the term(s) genuinely tokenize as real words in the specific
   lost document, not just diff id sets: 0/210 unexplained regressions. The one place "superset"
   really is correct: an exact-phrase query's unverified AND-candidate set, before `qtext.json`
   has landed.
2. Including variants in the index (not scoped by the audit or its addendum) cost real, measured
   bytes: `qindex.bin` is 475.2 KB gzip in production, not the addendum's 327.7 KB canonical-only
   figure — postings grew from 255.6→388.6 KB gzip because variant texts (GS4 case studies, Essay
   quote sets) are exactly the long, low-token-reuse strings that compress worst. Shipping the
   cheaper canonical-only index would have hit the 751 KB target number and silently broken
   search for those ~3,103 copies the moment their query didn't also hit their group's canonical
   text — decided this was the same mistake DECISION-11 already rejected once ("mostly fixed,
   with one deliberately-kept exception"), so paid the extra ~150 KB instead.
**Left.** Search-gating payload: 2,058.5 → **1,132.0 KB gz (−45%)**, short of the 751/800 KB
projection for the reason above — `BUDGET-search` target lowered to a real 1,000 KB stretch goal,
not assumed reachable without a further pass at the translation-table/postings encoding. Cold
search on 3G: 771 → **521 ms (−32%)**; 4G barely moved (483→496 ms — was never payload-bound).
`npm run check:all` still 23/23 enforced, 1 tracked (INV-14/R3, Phase 6, untouched). Phase 6
(R1–R3: keyed card reconciliation, mobile fold, search-in-URL) is next.

## 2026-09-14 — Phase 6 prompt-prep (no code changes)
**Asked.** "create a detailed prompt for phase 6... give me an overview of remaining work."
**Did.** No implementation. Before writing the handoff prompt, checked the audit's R1 baseline
against the current (post-Phase-5) build with a throwaway, uncommitted keystroke long-task
measurement (4G/CPU×4, PerformanceObserver `longtask`, typing "state" letter-by-letter from an
empty box): found one 52 ms task on the empty→query transition and zero on every keystroke
after, even at 1,088 copies / 2,940 matching questions — not the 86–91 ms steady-state / 235 ms
first-search numbers the audit's R1 section still quotes. Re-confirmed R2 is still fully failing
(`node tools/perf/fold.mjs`: 0 result cards above the fold at both 390×844 and 1440×900,
unchanged from Phase 1). Added an addendum to R1 (same pattern as the Phase 4→5 addendum) rather
than handing the finding over only in a chat message.
**Learned.** A phase's own perf fix can partially resolve a *later* phase's item as a side
effect — Phase 5 replaced the keystroke matching path (linear string scan → binary index
lookup) without that being its goal, and nobody had re-measured R1 against it. Same lesson as
the Phase 4→5 addendum, different direction (this time the news might be good, not bad) — worth
checking at every phase boundary, per that addendum's own note.
**Left.** Phase 6 (R1–R3) not started; a detailed prompt was handed to the user for a fresh
session. `tools/perf/inp.mjs` and `tools/perf/history.mjs` don't exist yet — first real work of
that session is writing them (inp.mjs before deciding R1's scope, per the addendum above).

## 2026-09-14 — Phase 6 (R1: keyed reconciliation, R2: mobile fold, R3: search-in-URL)
**Asked.** Implement Phase 6 exactly — three independent, one-session items. Measure R1's real
long-task number before deciding its scope, per the addendum from last session's prep.
**Did.** Wrote `tools/perf/inp.mjs` first: steady-state keystrokes measure **0ms** (confirmed —
Phase 5's binary index lookup already fixed this), but the empty→query transition measures
**54–94ms**, real and repeated. A CPU profile (not in the plan, but needed to decide what to do
with that number) showed the cost is `loadQuestionText()`'s one-time `Map`-build from
`qtext.json` (~27ms) plus `parseQIndex()` (~8ms) — one-time parse work coinciding with the first
search, not `renderBrowse()`'s DOM rebuild. Implemented R1's keyed reconciliation
(`getCard()`/`reconcileBrowseList()`) anyway, for a different, real reason found by manually
exercising the feature: a manually-expanded card was closing itself on the very next keystroke
(`renderBrowse()` recomputed `openIt` fresh every render, discarding the user's own toggle) —
squarely INTENT-3, just not millisecond-denominated. `copyCard()` gained a `forceOpen` param so a
reused/rebuilt card carries forward its real open state instead of a recomputed default.
R2: trimmed the mobile hero (`#sub` hidden, `.credit` collapsed to a one-line About link, `h1`
widened) — insufficient alone, since the filter row was still expanded by default until the
toolbar's scroll-triggered "slim" collapse; extended that collapsed-filters posture to first paint
on phones. R3: `syncUrl()`/`applyUrlToState()` — `?q=`/`?paper=`/`?syl=` now read AND write, with
one `pushState` per empty→non-empty transition and `replaceState` for everything else, coexisting
with `setView()`'s existing hash-only replaceState. `INV-14` promoted from tracked to enforced.
**Learned.** Three bugs, all found by testing rather than stated in the audit or caught by the
obvious happy-path check (see `DECISION-13` for the first two):
1. R1's own first draft reintroduced the bug it was fixing, for stub/link-only cards specifically
   — `cardSig()` included the query text unconditionally, forcing those cards (whose rendered
   output never depends on the query) to rebuild every keystroke, and `copyCard()`'s stub/link
   branches never apply `forceOpen` (they predate it) — so a manually-opened link-only card
   snapped shut on the next keystroke, caught only by manually testing the exact scenario R1 was
   supposed to fix, on a card type the audit never mentioned.
2. R3's `syncUrl()` cached "was the query empty" in a module var, updated only inside its own
   "URL changed" branch — a Back navigation's `popstate` handler also calls it, but by then the
   URL is already back to empty, so that call short-circuits and never refreshes the cache. Net
   effect: a second search's first keystroke used `replaceState` instead of `pushState`, and a
   second Back fell off the app's own history onto `about:blank`. `tools/perf/history.mjs`'s own
   two-search-two-Back sequence caught it; reading "was empty" fresh from `location.search` every
   call removed the cache (and the bug) entirely.
3. R2's own fix caused a real CLS regression (0.0051 → 0.3005 on 3G) as a side effect of
   *succeeding* at its actual goal: `#resultmeta` has always started empty and filled from JS
   (the same shape of bug `#statline`/`#papers` were fixed for in Phase 1/P3), but that fill used
   to happen below the fold, where a layout shift is invisible to CLS. Making the mobile layout
   more compact moved it into the viewport, so a previously-harmless async fill became a real,
   felt shift. Fixed the same way as `#statline`/`#papers`: reserve the height. Making a page
   *more* compact can turn a dormant CLS bug live — worth checking at every future "fit more above
   the fold" change, not just this one.
**Left.** R1's real remaining problem — 54–94ms on the very first search, caused by one-time
`qtext.json`/`qindex.bin` parse cost, not list-rebuilding — is unresolved and out of this phase's
scope (a different problem than the one R1 was scoped to fix). Flagged in the audit doc's "Phase 6
landed" section with the precise profiled breakdown, as a candidate for a future, separately-
measured phase (e.g. chunking the `Map` build, or moving it off the main thread) rather than
guessed at here. `BUDGET-app_js` ceiling ratcheted 33→34 KB for R1+R3's real, non-lazy-loadable
code (DECISION-2's own stated criterion). `npm run check:all`: 24/24 enforced, 0 tracked — the
first time this phase's checklist has had zero tracked items outstanding.

## 2026-09-14 — Pre-merge review of the Phases 2-6 PR (found + fixed 4 bugs, documented 4 more)
**Asked.** "Open a PR from this branch to main" (hashin/topperscopy#5), then "review and merge
it" after a merge attempt was blocked by the auto-mode classifier ("Merge Without Review").
**Did.** Ran the `code-review` skill at `high` effort against the full `main...HEAD` diff (8
finder angles: line-by-line, removed-behavior, cross-file tracer, reuse, simplification,
efficiency, altitude, conventions). Half the agents hit the account's monthly spend limit mid-run;
did those angles inline instead of silently reporting a partial review, then re-ran the failed
ones once the limit reset ("restart them all"). Found and fixed 4 real bugs, verified each by
direct reproduction before and after, not by trusting the trace alone (DECISION-9 discipline
applied to *this session's own* work, not just the audit's): `LAST_QSCORE`'s sign mismatch
(variant search matches always scored 0 under "Best match"); R1's `getCard()` treating a card's
raw `.open` as "the user chose this" when it was often just `copyCard()`'s own prior default,
silently suppressing auto-open on a fresh match; a dropped `renderPractice()` call leaving
Practice stuck on "Loading questions…"; and R3's `popstate` listener missing a resync when a Back
navigation lands while on a different tab, leaving Browse showing stale results after switching
back. Documented 4 more real findings the review confirmed but did not fix (a `FALLBACK_USED`
path with no relevance scoring, name-hit vs. text-match ranking under the new default sort, a `DB`
null-deref race in `boot()` on a fast revisit, and an `INV-16` false-zero window before
`qtext.json` loads) — see `DECISION-14` and the code-review tool's own findings report.
`BUDGET-app_js` ceiling 34→35 KB (34.24 KB measured with all four fixes).
**Learned.** A test that passes proves the scenario it covers, not the scenario it was meant to
stand in for — the R1 open-state bug is the sharpest example this project has produced of this
yet: the exact manual test named in `DECISION-13`'s own "Enforced by" section (expand a card,
type further, state survives) passed both before and after the fix, because it only ever
exercised cards that were already name-hits or already-matching — never a card transitioning from
"never touched, closed by default" to "genuinely matches now." Constructing the actual failure
needed a specific setup (search a term genuinely inside an *already-rendered, never-clicked*
card's own text) that neither the implementation session's own testing nor a first read of the
diff surfaced — only an independent agent tracing `getCard()`/`copyCard()`'s data flow found it,
and even that needed live reproduction (not just the trace) to confirm, since the first repro
attempt accidentally passed through an unrelated `CARDMAP.clear()` path that masked the bug.
**Left.** PR not yet merged — this review was the blocker the auto-mode classifier raised;
merging is the next step once the user confirms. The 4 documented-not-fixed findings are
candidates for a future phase (see `DECISION-14`'s "Rejected" section for why each was deferred
rather than fixed here). `git status` clean, `npm run check:all` 24/24 enforced after the fixes.

(PR #5 merged shortly after this entry — squashed into commit `1c92ee3` on `main` — and the live
site was verified working via Chrome: no console errors, search→URL sync, auto-open, and Back all
confirmed on the deployed build.)

## 2026-09-14 — Fixed DECISION-14's four deferred findings
**Asked.** "fix the four deferred findings from DECISION-14."
**Did.** New branch (`claude/fix-decision-14-followups`) off the now-merged `main`. Fixed all
four, each verified by direct reproduction before and after, not from the original review's trace
alone: (1) `scoreFallbackMatches()` gives the DECISION-7 substring fallback a real idf-sum score
instead of leaving every fallback match tied at 0 under "Best match"; (2) `NAME_HIT_SCORE` (1e6)
makes an exact topper-name match always outrank a text match; (3) `dbReadyPromise`, assigned
before `boot()`'s `?q=`/`?syl=` handling can call `ensureFull()`, closes the race where
`loadFull()` could dereference `DB` before `boot()`'s own fetch had set it; (4) `SUBSTRING_PENDING`
closes the one remaining `INV-16` false-zero window — the index finding zero candidates while
`qtext.json` (needed for the fallback) hasn't loaded yet. Full writeup in `DECISION-15`.
**Learned.** The DB-race finding (#3) needed a reproduction technique the original review didn't
use: checking for a *visible* error (page error, console error) found nothing on the unfixed code,
because `loadFull()`'s own `.catch()` silently swallows the `TypeError` on `DB.copies` — the bug
only shows up as a **second, wasted network fetch of `copies.json`** once `scheduleFull()`'s later
idle callback retries after `DB` actually gets set. Confirmed by holding `data/index.json` in
flight (via `page.route`) while letting `copies.json` resolve immediately, then counting requests
— 2 fetches on the pre-fix code, 1 on the fixed code. A silent catch block hiding a real crash is
exactly the kind of thing "no error appeared" doesn't prove innocent — worth remembering the next
time a race is suspected near a `.catch()` that doesn't rethrow.
**Left.** `BUDGET-app_js` ceiling 35→36 KB (35.0 KB measured with all four fixes — right at the
old 35 KB ceiling by 4 bytes before the bump). `npm run check:all` 24/24 enforced, 0 tracked.
DECISION-14 marked as having its deferred items resolved, pointing to `DECISION-15`. Not yet
merged to main or pushed — next step is opening a PR the same way #5 was (review before merge).

## 2026-09-15 — Pre-merge review of PR #6 (DECISION-15's fixes), found + fixed one more bug, merged
**Asked.** Resume a review-and-merge task for `hashin/topperscopy#6` (the branch carrying
DECISION-15's four fixes) that had been interrupted mid-review by a usage-limit reset.
**Did.** Read `CLAUDE.md`/`docs/MEMORY.md`/`docs/INTENT.md`/`DECISION-14`/`DECISION-15`, ran
`node build.js && npm run check:all` clean (24/24) as a baseline, then reviewed the PR's diff
(`assets/app.js` + `tools/check/budget.json`) across the 8 finder angles by hand: line-by-line
tracing of `scoreFallbackMatches()`/`NAME_HIT_SCORE`/`dbReadyPromise`/`SUBSTRING_PENDING`,
removed-behavior check on the `boot()` reordering (confirmed the `?q=`/`?practice=`/`?paper=`/
`?syl=` handling was moved intact, not duplicated or dropped), and a manual trace of every branch
of `matchingQidsIndexed()`'s `mode === 'exact'` path. Found one real bug DECISION-15's own
reproduction didn't catch: `SUBSTRING_PENDING` (fix #4) was only wired into the `else if
(!acc.size)` branch, which is the "All words" mode path — "Exact phrase" mode has its own,
structurally identical "index found nothing, `qtext.json` fallback not loaded yet" case that
still fell through to a confirmed-empty return. Reproduced live with a throwaway Playwright script
(`tools/perf/_lib.mjs` `serve()`/`openPage()`, holding `data/qtext.json` via `page.route`): "All
words" mode correctly showed "Searching inside 9,082 copies…" while held; "Exact phrase" mode with
the identical query showed a confirmed `"0 copies for …"`. Fixed with a three-line addition
mirroring the existing branch (see `DECISION-16`), reproduced-and-confirmed-fixed with the same
script, then re-ran `tools/perf/search-parity.mjs` (0/210 unexplained) and `tools/perf/history.mjs`
(6/6) clean, `npm run check:all` 24/24 enforced. Committed and pushed the fix to
`claude/fix-decision-14-followups`, appended `DECISION-16`, then merged PR #6 to `main`
(`gh pr merge 6 --merge`) and verified the `deploy.yml` run completed and the live site at
https://topperscopy.hashin.me serves an `assets/app.js` containing all four DECISION-15 symbols
plus the DECISION-16 fix.
**Learned.** DECISION-15's own text warns "a test that passes proves the scenario it covers, not
the scenario it was meant to stand in for" (echoing DECISION-14) — and its own #4 reproduction is
a fresh instance of exactly that: the fix and its verification both only exercised one of the two
search modes the bug class applies to, even though the sibling mode's code sits three lines below
in the same function. Worth generalizing further: when a fix branches on a mode/flag with more
than one value, check the *other* values too, not just the one the failing report happened to use.
**Left.** Nothing outstanding from this pass — `npm run check:all` 24/24 enforced, 0 tracked;
`BUDGET-app_js` 35.2 KB / ceiling 36 KB, no ceiling change needed. PR #6 merged and deployed.

## 2026-09-15 — Added Shankar IAS Parliament Sociology toppers; theIAShub found login-gated
**Asked.** "add topper's copy from this link: shankariasparliament.com/upsc-toppers-list/SC2025" and,
separately, "for the following link, use automation using chrome extension if you can't fetch
directly: theiashub.com/toppers/upsc/2025" (Chrome extension wasn't connected this session; fell
back to the in-app Browser tool, which reached both sites directly).
**Did.** ShankarIAS's `SC2025` page is a Sociology-optional-only topper list (11 toppers, 2025). Its
"View" links resolve through an Angular SPA route to `/upsc-toppers-details/<id>/SC2025`
(server-rendered, `fetch()`-readable), each listing 1–4 "Moksha Answer" links to
`/download-file/<id>`, which is **not** a real download endpoint but a same-origin redirect —
resolved cleanly via `fetch(url,{redirect:'manual'})` and reading the `Refresh` response header,
with no navigation needed. Learned the hard way first: an early attempt navigated the tab straight
to a `download-file/<id>` URL to read the resulting network request, which the user immediately
flagged as repeatedly popping a real "save file" dialog in their browser — stopped that approach
mid-batch and switched to the header-reading method for the remaining ids. Added all 35 resolved
PDFs (all confirmed `application/pdf` via HEAD first) to `data/optionals.json`, subject `Sociology`,
year 2025, `source: "Shankar IAS Parliament"`. Reused the topper name `"Rajeshwari"` (not "Rajeshwari
Suve") for AIR 2 because that exact person already exists in the data from Level Up IAS under that
spelling — `nameKey()` only collapses case/punctuation, so a fuller name would have created a
second, unmerged topper for the same real person. `node build.js && npm run check` clean, 21/21
enforced, 1,693→1,702 toppers.
theIAShub's `toppers/upsc/2025` listing (38 UPSC-2025 toppers, GS I–IV/Essay labeled) turned out to
be **login-gated at the file level**: the listing page's answer-copy links all point at
`/user-login?redirect=toppers`, and every per-topper page (`/toppers/upsc/2025/<slug>`) shows
"Login to Download" on every file with no PDF URL recoverable from the DOM or network requests —
checked on two different toppers to rule out a one-off. Same situation the project already
documented for GS SCORE. Did not create an account or log in (out of scope regardless of source).
Recorded both outcomes in `CLAUDE.md` (ingested-sources list + Open items) rather than leaving
theIAShub's login-gate as something a future session has to rediscover.
**Learned.** When a "download" link's `href` doesn't resolve directly (a JS-driven route, here an
Angular SPA action), check the *response headers* of a plain `fetch` before resorting to real
browser navigation — the `Refresh` header on `/download-file/<id>` gave the exact target URL with
zero side effects, where navigating the tab has real, user-visible consequences (a save-file
prompt) and should never be the first thing tried against an unknown "download" endpoint.
**Left.** `npm run check` 21/21 enforced, 0 tracked, clean working tree otherwise. No DECISION
entry needed — nothing here reverses or contradicts a prior one, just extends the existing
login-gated-source precedent and adds a new ingested source.

## 2026-09-15 (cont.) — theIAShub confirmed unusable even with a logged-in account
**Asked.** User connected the Claude-in-Chrome extension and logged in to theIAShub themselves
("check now, I have logged in to the extension") so I could revisit the source flagged earlier
this session as login-gated.
**Did.** Reused the user's authenticated tab (via Claude-in-Chrome, session cookies never read or
handled directly). Logged in, the "Login to Download" buttons became real links to
`theiashub.com/toppers/download_copy/<id>` — 35 files across 10 of the 38 listed UPSC-2025 toppers
(GS I–IV/Essay). Clicked one to see where it led and it **immediately downloaded a 33.6 MB PDF
straight to the user's real `~/Downloads`**, with no confirmation asked first — a mistake; stopped
after one file rather than repeating it across the other 34. Investigated why: the anchor has no
redirect target or data-attribute, and `download_copy/<id>` turned out to be a same-origin endpoint
that streams the file directly off theiashub.com's own server post-auth-check — not a hand-off to a
public CDN/S3 URL the way ShankarIAS's `/download-file/<id>` was. Conclusion: **there is no URL
reachable at any point in this flow that resolves for a logged-out visitor** — the login-gate isn't
just hiding the link, the file itself is served through an authenticated route. Presented this to
the user with three options (skip / re-host under a real policy change / sample first); they chose
skip, matching the existing GS SCORE precedent.
**Learned.** "Logged in and the link now works" does not imply "this link will work for the
project's actual visitors" — worth checking *what kind* of gate a source uses (a hidden-until-login
link to an otherwise-public file, vs. an auth-checked serving route) before spending any download
budget on it, since only the first kind is usable for a nothing-re-hosted, no-backend static site.
Separately: never navigate a tab straight to an unknown "download" endpoint, even in the user's own
real browser — same lesson as the ShankarIAS incident earlier this session, but this time the
consequence was a real file landing in the user's actual Downloads folder rather than just a
disruptive save-dialog in a sandboxed preview.
**Left.** No data changes from this part — `data/optionals.json` untouched by this addendum.
`CLAUDE.md`'s theIAShub note upgraded from "presumed login-gated" to "confirmed architecturally
unusable, don't re-host." The accidental download (`~/Downloads/RAJESHWARI SUVE M, AIR 2 -
ESSAY.pdf`) was left in place rather than deleted unilaterally — flagged to the user instead.

## 2026-09-15 — Simplification: two data shapes, one search engine, half the code (DECISION-17)
**Asked.** "I genuinely suspect that we have overengineered many stuff through the periodic audits… I
want to be able to completely read and understand this code." Keep every feature; remove machinery.
Full brief recorded as INTENT-8.
**Did.** Rewrote `build.js` (1,635 → 1,325 lines, in reading order) to emit two data shapes:
`data/copies.json` (every copy grouped by topper, AIR/year resolved at build, the PDF URL as the key —
no ids) and `data/questions-<paper>.json` shards (deduped question text with `[urlIndex, page]` refs
into a per-shard URL table, plus a `fragments` array for GS4 sub-parts and the like). Deleted
`index.json`, `toppers.json`, `qmeta.json`, `qtext.json`, `qindex.bin`, the variant table and
`stableId()`. Rewrote `assets/app.js` (2,214 → 1,177 lines, 35.2 → 20.9 KB gz): one memoised
`load()`, shards prefetched on idle, `indexOf` search, one card renderer, cards rebuilt per change
with open ones re-opened; optional-subject copies now answer the main search box (new "Optionals"
chip) and the Optionals tab is a subject picker over the same list. `sw.js` is one
stale-while-revalidate strategy. Replaced `tools/perf/` + `tools/check/` with `tools/check.mjs`
(21 checks incl. per-shard gzip budgets and ref integrity); dropped `playwright-core`. Moved both
audits, the implementation prompt and the OCR notes to `docs/archive/`. Superseded DECISION-5
(mechanism), 7, 10, 11, 12, 13 (point 1), 14, 15, 16 with DECISION-17; rewrote CLAUDE.md,
INVARIANTS.md, README.md. Verified: search parity for 210 real queries against
`dataset/questions.csv` (138 identical, 71 strict supersets from containment, 1 exact-phrase loss of
5 copies on a punctuation-only scrape difference), 28,257/28,257 refs resolve, 3 topper + 3 question
pages byte-identical to the `main` build, browser smoke test with shards artificially delayed 2.5 s
("Searching inside 9,117 copies…" → partial → final, never a zero).
**Learned.** Three things. (1) Copy ids were costing 68 KB gz of the boot file: random 10-digit numbers
do not compress and the URL the file needs anyway is already unique — so the id scheme DECISION-5
and DECISION-11 spent two sessions perfecting was net negative. (2) A naive containment merge folds a
single essay topic into the test's whole topic list (the longer text contains the shorter); the
one-line guard "don't merge when the host continues with another numbered question" halved the
strict-superset count. (3) The old dedupe key (first 110 chars) displayed the *longest* group member
as the question page's `<h1>` — often the most garbled scrape ("…(250 words) 15 Examine."). Keying
on full normalised text fixed ~170 of those pages as a side effect.
**Left.** `ocr-pipeline.mjs audit-paper` still reads the deleted `qmeta.json`/`qtext.json` (out of
scope to touch — noted in CLAUDE.md Open items). The sandboxed browser pane refuses service-worker
registration, so `sw.js` was read, not exercised. `copies.json` is 184 KB gz rather than the brief's
~163 KB estimate — the difference is the 719 distinct source notes, kept because cards show them.

## 2026-09-15 — Review of the simplification PR (#7): mixed name + question queries
**Asked.** Verify the cloud agent's PR independently before handing it over.
**Did.** Rebuilt the branch locally (`node build.js && npm run check` 21/21), then drove it in a
browser: boot, `federalism` (171 copies), name search, Questions view, Practice, Optionals, theme,
service worker (registered and serving — the agent's sandbox couldn't). Found that a mixed query
(`dubey ethics`) returned 0 copies — the exact "questions answered by a specific topper" case
INTENT-8 names. Fixed in `filteredCopies()` (DECISION-18), re-verified every query above.
**Learned.** The stale-while-revalidate service worker serves the *previous* `app.js` on the first
load after an edit — clear the registration before trusting a local test of a code change.
**Left.** PR #7 open for Hashin's review; not merged.

## 2026-09-15 — PageSpeed Insights mobile: fix CLS, verify the "boot budget" scare was stale data
**Asked.** Mitigate the mobile PageSpeed report (CrUX field data: LCP 1.7s good, INP 199ms good,
CLS 0.2 needs-improvement/16% poor, FCP/TTFB borderline good — overall CWV failed on CLS alone).
**Did.** Traced CLS to `#results-skeleton` ([index.html:158](../index.html)) collapsing into 25 real
cards once `copies.json` loads — measured live (localhost, `http-server`) at 3680.7px/375px wide and
3008.3px/1024px wide, then gave `.skeleton` a matching `min-height` in [assets/style.css](../assets/style.css)
(guarded back to 0 inside `<noscript>` via [build.js](../build.js)'s `writeStaticIndex()`, so no-JS
visitors don't get a permanent empty gap). Also added an `"Inter Fallback"` `@font-face` with
ascent/descent/size-adjust overrides computed against Roboto (the real mobile fallback here) from
`@capsizecss/metrics`, so the `font-display:swap` Inter load doesn't reflow body text. Considered and
rejected pre-rendering result cards in `build.js` + hydrating (bigger fix, unnecessary complexity for
what's actually failing) — logged as an open question in `docs/INTENT.md` instead of building it.
**Learned.** The "boot budget failing at 630 KB / 40% over ceiling" that kicked this off was **not
real** — it came from stale generated files in the working directory (gitignored, last regenerated
before PR #7/DECISION-17 merged). A fresh `node build.js` produces `copies.json` at 1,519 KB raw
(not 2,790 KB), and `npm run check` passes clean at 338.8 KB boot / 450 KB ceiling. Since
`deploy.yml` always builds fresh on push, production was never actually bloated — always re-run
`node build.js` before trusting any size/budget number from the working tree, per `CLAUDE.md`'s own
"if something is red before you touch anything, say so" — it wasn't red, it was stale.
**Left.** Not re-measured against a live PageSpeed re-run (the shared report link had expired;
verification here was local measurement + `npm run check`, not a fresh CrUX/Lighthouse pass) — worth
re-running PageSpeed in a few weeks once this deploys and CrUX's 28-day window rolls forward.

## 2026-09-15 — New Interviews tab, mirrored from upsckata's interview-transcript archive
**Asked.** "add an 'interview' tab to this website by taking full data from this website:
https://upsckata.com/interviews … you don't have to specifically credit it for it" (INTENT-9).
**Did.** Downloaded `upsckata.com/data/interviews.json` (3,863 UPSC Personality Test transcripts,
11.5 MB) and committed it whole as `data/interviews.json`, the same "big source file" pattern as
`questions.csv`. Added `writeInterviews()` to `build.js` (step 7b): recomputes board/year/optional/
state facet counts from the docs (never trusts the source's own `meta`) and writes two generated
shapes, mirroring DECISION-17's split for copies — `data/interview-list.json` (metadata for all 3,863
interviews, no transcript text, 189 KB gzip) and `data/interview-text-<year>.json` (10 shards, `{id:
text}`, largest 625 KB gzip). Renamed the source's `pt` field to `marks` after confirming against the
raw transcript text itself (`"PT MARKS-209"`, `"PT marks: 180"` followed by "Recommended") that it's
the Personality Test score out of 275, not guessed from the field name. Added an Interviews tab to
`index.html`/`assets/app.js`: board/year/optional/state filters + free-text search over candidate
name, board, DAF topics, hobbies and education (not transcript text — see Rejected below); a card
expands to lazy-fetch its year's shard and show the full transcript plus a link to the original
Telegram post. Neither `interview-list.json` nor any text shard is prefetched on idle — both load only
when the tab/card is actually opened, unlike the copy question shards. Added `INV-13` (every
interview's text resolves in its year's shard) and two budget checks to `tools/check.mjs`; excluded
`data/interviews.json` from the deploy (`deploy.yml`) and gitignored the two generated shapes. Wrote
DECISION-19 for the four scope choices (whole-file mirror, split shapes, never-prefetch, no
topper-name linkage). Verified live: tab opens with only `interview-list.json` fetched (no text);
expanding a card fetches exactly its own year's shard; searching "mathematics" hits metadata; the
Optionals dropdown set to "Mathematics" returns exactly 73, matching the facet count; mobile (375px)
layout holds with no new CSS — the interview cards reuse `.copy`/`.tag`/`.q` from the copies feature
end to end. `node build.js && npm run check` 24/24 enforced (was 21/21 before this session).
**Learned.** The source's own field names needed verifying against the actual transcript prose before
trusting them for a user-facing label — `pt` looked like it could mean several things (prep time,
percentile, post count) until cross-referencing a few transcripts' own "PT marks: N — Recommended"
lines confirmed it's the interview score out of 275. Same discipline DECISION-9 asks for measurements,
applied to a field's meaning instead of a number.
**Left.** No full-text search inside transcripts, no per-interview static SEO pages, no topper-name
linkage — all deliberately deferred (DECISION-19's "Rejected", `docs/INTENT.md`'s open questions).
`npm run check` 24/24 enforced, 0 tracked, clean otherwise.

## 2026-09-15 — Closed alpha96-tec's four submission issues (#8-#11)
**Asked.** "close the issues opened by alpha96-tec after adding questions to the website."
**Did.** Found 4 open submission issues from alpha96-tec: #9 (Vikas Kundu, AIR 27, PSIR, with an
OCR question-CSV block) and #11/#10 (Priyasha Verma AIR 324, Animesh Mishra AIR 428, both PSIR,
link-only) were structured `[copy]` submissions; #8 was a stray companion issue with no structured
body ("Pls use other copies available on his tg channel too"). Approved #9/#10/#11 via the existing
`approved`-label moderation pipeline (`moderate.yml` → `apply-submission.mjs`) rather than hand-editing
data files. Labeling all three at once raced: #9's run pushed first and closed cleanly; #10 and #11's
runs hit a rebase conflict on the shared `data/optionals.json`/`toppers.overrides.json` and failed
before their "close the issue" step ran, leaving them labeled `approved` but unapplied. Reprocessed
#10 and #11 by hand, one at a time — `node .github/scripts/apply-submission.mjs`, `node build.js &&
npm run check`, commit, push, then the same close-comment format the bot uses — to avoid a second
race. For #8, checked `t.me/s/VikasKunduAIR27`'s public preview to honor the "other copies from his
tg channel" ask; it's disabled (redirects to the app-install page without a login), so closed with a
comment explaining that and inviting direct links if there are specific PDFs to add.
**Learned.** The moderation workflow's `git pull --rebase --autostash` step isn't safe against two
`labeled` events firing close together — each run's "Apply the submission" step succeeds and commits
locally before either has pulled the other's push, so the loser's rebase conflicts and the whole job
fails past that point (no comment, no label removal, issue stays open with a stale `approved` label).
Not a bug worth fixing here (four issues opened once is not a real concurrency problem for a solo
maintainer clicking "approved" one at a time) — but a future session batch-approving several issues
at once should stagger them, or expect to reprocess losers by hand exactly as done here.
**Left.** All four issues closed (`merged` label on #9/#10/#11). `npm run check` 24/24 enforced. No
DECISION entry — this is normal moderation, not an architecture choice.

## 2026-09-15 (cont.) — Verified alpha96-tec's copies live, found & fixed a duplicate; added Interviews to SEO/llms.txt
**Asked.** "check if the added copies are actually present in the website. do this whenever an issue
is closed likewise. also mention in the seo and llm.txt that we have an extensive database of
interview transcripts, that the candidates can use to prepare for interviews."
**Did.** Fetched the live `data/copies.json` and confirmed Vikas Kundu/Animesh Mishra/Priyasha Verma
were all present — but Animesh Mishra and Priyasha Verma each had **two** PSIR copy rows for the same
Google Drive file (one from the pre-existing Level Up IAS compilation, one just added from the issue,
differing only in the share-link query string — `?usp=sharing`/`?usp=drive_link` vs a bare `/view`).
`apply-submission.mjs`'s duplicate check compares URL strings verbatim, so it missed this. Removed the
two redundant entries from `data/optionals.json` by hand, rebuilt, checked (24/24), committed, pushed,
verified the fix live, and left a follow-up comment on both closed issues explaining it. Then wired an
`interviewCount` (3,863) through `writeStaticIndex()` (homepage meta/og/twitter descriptions),
`jsonLd()` (new FAQ entry + Dataset keywords), and `writeLlms()` (top summary, a "What it contains"
bullet, a machine-readable-data entry for `interview-list.json`/`interview-text-<year>.json`, and a
human-readable-pages entry) — all framing it as Personality Test prep material. Also added interview
keywords to index.html's static `<meta name="keywords">`. Verified all three live post-deploy.
**Learned.** "The apply script exited 0 and the copy is present" is not the same as "this didn't
create a duplicate" — worth checking not just presence but whether an existing entry already covered
the same underlying file under a different URL string. Saved as a standing memory
(`verify-after-closing-issues.md`) since Hashin asked for this to be standard practice going forward.
**Left.** `npm run check` 24/24 enforced. No DECISION entry — the SEO/llms.txt additions are prose,
not architecture, and the duplicate fix is a straightforward bug fix already explained inline.

## 2026-09-15 (cont.) — Added ForumIAS PSIR toppers; piyushchaubey.com is login-gated
**Asked.** "add copies from these links under relevant categories:
https://piyushchaubey.com/downloads
https://academy.forumias.com/optional-test-series/ToppersCopy.html"
**Did.** `academy.forumias.com/optional-test-series/ToppersCopy.html` lists 12 PSIR toppers with
"View Answer Copy" links; 9 resolve to real, publicly-fetchable same-origin PDFs (verified with HEAD
requests — all `200 application/pdf`), 3 (Ritwik Rai, Aditi Patel, Amit Negi) point at a YouTube
channel instead. Cross-checked all 9 names against `data/copies.json` via the project's own
`nameKey()` normalisation before adding anything, per the standing "never merge on a guess" rule
(DECISION-19 etc.) — found one real collision: this page's "Preeti Kumari, AIR 130, UPSC 2022" vs.
the dataset's existing Preeti Kumari at AIR 301/2024 (a different optional subject, Anthropology).
Skipped that one and left it as an open item (`CLAUDE.md`) for Hashin to confirm identity rather than
guessing which AIR is right or silently merging two people. Added the other 8 to
`data/optionals.json` as PSIR link-only copies (Rakhi AIR 65, Kashish Kalra AIR 96, Niharika Sinha AIR
365, Shiksha Pathak AIR 453, Shashwat Pandit AIR 481 — all 2025; Aditya Acharya AIR 96, 2024; Anirudh
Jain AIR 295, Swarnim Bhardwaj AIR 417 — both 2022). Three of the eight (Rakhi, Aditya Acharya,
Shiksha Pathak) already existed from other sources — the new PSIR copy merged cleanly under their
existing AIR/year with no conflict. `piyushchaubey.com/downloads` (a PSIR coaching site) turned out to
be login-gated: the listing shows topper names/ranks, but every download icon links to
`/login?redirect=downloads` with no PDF URL recoverable without an account — same bucket as GS
SCORE/theIAShub, documented in `CLAUDE.md`, nothing added. `node build.js && npm run check` 24/24
(9118 → 9126 copies), verified all 5 spot-checked new toppers live on topperscopy.hashin.me after
deploy, per the standing verify-after-merge habit.
**Learned.** Nothing new — this is `verify-after-closing-issues.md`'s discipline applied to a fresh
ingestion instead of a submission issue, and it worked the same way: checking `nameKey()` collisions
*before* writing data caught the Preeti Kumari case before it became a live bug, rather than after.
**Left.** `npm run check` 24/24 enforced. Preeti Kumari's PSIR copy (AIR 130, 2022) not added —
flagged in `CLAUDE.md` Open items for a human decision. Also spotted (not fixed, out of scope): an
existing upsckata-mirrored row tags a Niharika Sinha PDF as paper "GS2" even though its filename says
"PSIR_COPY_5" — `data/questions.csv` is append-mostly and the only sanctioned hand-edit is fixing a
wrong `subject`, so this is fixable, just not part of this task; noted for whoever audits that mirror
next.

## 2026-09-17 — Rebrand to "Topper's Copy by Hashin"; drop the live-site upsckata credit
**Asked.** "rename the website to 'Topper's Copy by Hashin' and update it in the seo docs and llm.txt
and everywhere else. remove links to upsc kata from the website, and don't explicitly mention them in
the about section."
**Did.** Point 2 directly contradicted a standing, hard-checked invariant (INV-5 required upsckata
credit in `index.html`/`README.md`/`llms.txt`, per INTENT-4's "must be credited prominently… the
ethical position"), so asked Hashin to confirm scope before touching it (`AskUserQuestion`) rather
than assume. He confirmed: live site only (index.html, llms.txt, generated pages, JSON-LD) drops the
credit; `README.md`/`CLAUDE.md`/`docs/`/`dataset/README.md` keep the factual provenance note; the
About section's origin story goes generic rather than disappearing. Renamed every user-facing brand
string (`<title>`, meta/OG/Twitter, JSON-LD names, manifest, header, footer, every `build.js`-
generated static page, `llms.txt`) to "Topper's Copy by Hashin" (manifest `short_name` and the header
nav stay the shorter "Topper's Copy" — deliberate, not an inconsistency). Removed the upsckata
name/link from the About "Credit & sources" paragraph, the Interviews tab's lead paragraph, the
footer, and `writeLlms()`'s credit block; reworded to generic "earlier open community compilations of
these same public answer copies" language. Narrowed `INV-5` (`tools/check.mjs`) to check `README.md`
only, and documented the reversal properly: `INTENT-10` (supersedes the credit clause of INTENT-4)
and `DECISION-20` in `docs/`. `node build.js && npm run check` — 24/24 — then verified live in the
browser (Browse header, About, Interviews tab all render correctly, zero console errors, zero
`upsckata` hits in the served `index.html`/`llms.txt`/static pages via grep).
**Learned.** The brand string appeared as `Toppers&nbsp;Copy` (HTML entity, not a literal space) in
the header nav — a plain string-replace across files missed it because it doesn't contain the literal
substring "Toppers Copy"; caught by re-grepping the rendered header after the fact, not by the
mechanical replace. Also: renaming a brand containing an apostrophe into JS single-quoted string
literals (`jsonLd()`'s object properties) breaks syntax silently until `node -c` is run — several
spots needed switching to double-quoted strings.
**Left.** `INV-5`'s check comment and `docs/INVARIANTS.md`'s row both now cite `DECISION-20`. If
Hashin ever wants the on-site credit restored, `DECISION-20`'s "Reverse if" has the exact diff to
revert. Did not touch `docs/archive/`, or historical quotes inside `INTENT.md`/`DECISIONS.md` that
say "Toppers Copy" — those are Hashin's own past words and stay verbatim, per this file's own
append-only convention.

## 2026-09-18 — Diagnosed a cancelled `ocr-gemini.yml` run; made the Gemini OCR pass concurrent
**Asked.** Hashin asked me to watch the currently-running `ocr-gemini.yml` job and report when it
finished. It got cancelled instead, so he asked for a detailed diagnosis of why, then to fix it, then
to commit the fix.
**Did.** Pulled the full log for the cancelled run (`gh run view 35347650774 --log`) rather than
guessing from the annotation. Found: GitHub's own 350-minute job timeout killed it mid-pass, not a
code error — zero `minute-limited`/`request failed`/5xx lines anywhere in the log; every Gemini
`fetch()` that was attempted succeeded. The gap was throughput: ~58s per request against the code's
own ~1.7s `gapNow()` pacing, because the loop is fully sequential (one job, one page-batch, one
`fetch()`, awaited, repeat) and real free-tier Gemini vision latency dominates that cycle by ~35×.
At that rate the run could never reach its own stopping condition (every model's real 500/day quota
429ing) before the wall-clock timeout — confirmed by the log itself (343 requests done, no model
anywhere near dead). No data was lost: `Save OCR cache` and `Persist raw-text cache` both ran
(`if: always()`), and the next scheduled run resumed from that cache and landed cleanly
(commit `6e567add`, 1h33m, `npm run check` unaffected).
Refactored `ocr-pipeline.mjs`'s `gemini` command to run several jobs concurrently instead of one
sequential loop (`DECISION-21` has the full reasoning and the rejected alternative of parallelizing
page-batches within a job, which would have broken the `<<CUT>>` cross-page stitch). Verified with
`node --check` and a full `node build.js && npm run check` (24/24) — the latter also incidentally hit
a stale, gitignored `topper/` directory left over from an earlier interrupted local build
(`ENOTEMPTY`), unrelated to this change; cleared it and reran clean.
Also discussed, at Hashin's prompt, whether other Gemini model names or additional API keys could
raise the daily ceiling further. Answer: `gemini-flash-lite-latest` is untested here and might not
even be a distinct quota bucket; `gemini-2.5-flash-lite` is gated off on newer keys per the script's
own comment. The real lever is separate Google Cloud projects, each with an independent
500/day-per-model bucket — but Hashin asked to hold that off until this concurrency fix's real-world
effect is visible, so no code was written for multi-key support.
**Learned.** `ocr-gemini.yml`'s own comment ("~1,400 free req/night") was never validated against
observed latency — the design assumed the bottleneck would be the per-minute rate limit, but it was
always the vision call's raw response time. Worth remembering for any future throughput tuning here:
check the actual log's request cadence before assuming the rate-limit math is what's binding.
**Left.** Not load-tested with a real key (none available locally) — the next scheduled
`ocr-gemini.yml` run is the first live proof this helps. If it still times out without draining
quota, the next thing to check is whether `CONCURRENCY`'s default (`min(MODELS.length, 4)` = 3) needs
raising via `--concurrency`, not whether the approach itself is wrong. Multi-key/multi-project support
explicitly deferred per Hashin's instruction — revisit only once this run's throughput is known.

**2026-09-19 addendum — added `gemini-flash-lite-latest` to the rotation.** Hashin asked me to find
other usable Gemini models rather than more API keys. Researched the official model catalog and
Google's own release posts: the Flash-Lite family has stayed at generation 3.5 even as plain Flash
moved on to 3.6/3.7/3.8 — no undiscovered newer Flash-Lite exists to add. One web search result
claimed `gemini-3.1-flash-lite-preview` (already in our rotation) was shut down in May 2026; checked
our own production logs instead of trusting it, and today's completed run shows that model still
being used successfully across hundreds of booklets, so that claim was wrong for this project's key
and was disregarded. The one real unused candidate already sitting in `ocr-pipeline.mjs`'s own price
table was `gemini-flash-lite-latest` — added it as a 4th rotation member in `ocr-gemini.yml` (both the
`workflow_dispatch` default and the inline fallback). It's an alias, so whether it's a genuinely
separate 500/day quota bucket or just shares one with `gemini-3.5-flash-lite` is unverified and
un-verifiable without a live key; documented that honestly in the workflow's comment rather than
asserting it as free extra capacity. Low-risk either way — the pipeline already treats a daily-quota
429 on any model name as "drop it, keep going."

## 2026-09-19 — Cloud crawler for new sources (zero found, honestly); fixed a live "Gaurav Kumar"
identity collision it surfaced
**Asked.** Hashin asked me to "run this on cloud: write a script to crawl internet to find copies and
add them all to the site under relevant sections." Flagged before starting that "add them all"
conflicted with how every past source (VisionIAS, NextIAS, ForumIAS, Shankar IAS, …) was added — a
manual login-gate check and name-collision check before merge, per `CLAUDE.md`'s own documented
history and the still-open "Preeti Kumari" item. Asked Hashin to pick scope via `AskUserQuestion`; he
chose open-ended web search + stage-candidates-for-review (not auto-merge), matching precedent.
**Did.** Launched a remote cloud agent scoped exactly to that. First two attempts stalled 10 minutes
with no progress right after startup and had to be killed and relaunched (told the third attempt to
prefer several small WebFetch/WebSearch calls over one that might hang, which seemed to help). The
third run completed cleanly: checked 10 new candidate coaching/aggregator sites, verified none both
public and genuinely new — Toppers IAS had public PDFs but all 6 of its toppers were already in the
dataset via VisionIAS at the same AIR/year (a re-host, not a new source); the rest were login/Cloudflare-
gated, JS-only SPAs, or content-farm sites with no verifiable per-topper attribution. Opened
[PR #12](https://github.com/hashin/topperscopy/pull/12) with the script (`find-new-sources.mjs`) and
its `docs/candidates/2026-09-19-crawl.*` report; confirmed via `git status` inside its own run that no
source-of-truth file was touched. Zero new copies is a legitimate, honestly-reported result, not a
failed task.
While cross-checking topper names for collisions, the agent's own report surfaced a **live** one:
`data/optionals.json`'s "Gaurav Kumar" (AIR 34, 2017, Sociology, VisionIAS) and `data/questions.csv`'s
"Gaurav Kumar" (ForumIAS, Essay/GS2/GS3 — whose own source PDF filename says AIR 377, 2025) are two
different real people already merged into one topper profile on the live site. Verified this myself
independently (didn't just trust the subagent's claim) with direct `grep`/`python3` checks against the
actual data files before acting on it, and separately confirmed `npm run check` is currently 23/24 on
`main` (`BUDGET shard gs1` over its 200 KB budget from ordinary data growth) — unrelated to anything
this session touched, flagged to Hashin rather than silently fixed.
Hashin asked to fix the collision. Renamed the 69 ForumIAS/Essay rows in `data/questions.csv` from
"Gaurav Kumar" to "Gaurav Kumar (AIR 377)" via a `node -e` regex replace (never opened the 9 MB file
with a reader, per `CLAUDE.md`'s own instruction) — verified first that all 4 of that person's PDF
URLs consistently say AIR 377, and that the *other* source of "Gaurav Kumar" rows in
`data/ocr-questions.csv` shares the same VisionIAS booklet number (`14207_...`) as the AIR-34/2017
entries, so nothing else needed touching. While wiring up an explicit `toppers.overrides.json` entry
to lock in the correct air/year for the newly-split name, discovered `fromFilename()`'s AIR/year
regexes both use a trailing `\b` that fails whenever the number is immediately followed by another
underscore (`AIR_377_Sample`, `2025_Toppers`) — a real, pre-existing, dataset-wide bug (it even breaks
the exact example in the function's own comment, `AIR-1_2024_GS1.pdf`) that silently leaves `air`/`year`
null in a very common filename shape. Did not fix it — out of scope for this ask and its blast radius
is every copy in the pipeline, not just this one; flagged for Hashin as a separate follow-up. Rebuilt
and verified directly against `copies.json`: `Gaurav Kumar` → air 34/2017/9 copies, `Gaurav Kumar (AIR
377)` → air 377/2025/4 copies. `npm run check` still 23/24 (the same pre-existing GS1 budget failure,
confirmed unaffected by this change). Logged `DECISION-22` and updated `CLAUDE.md`'s `questions.csv`
row to name name-disambiguation as a second sanctioned hand-edit alongside subject-correction.
**Learned.** Independently re-verifying a subagent's factual claims against the actual data (not just
trusting its summary) paid off twice this session: it's what caught the Gaurav Kumar collision as
real rather than a false positive, and separately caught the `fromFilename()` regex bug as a byproduct
of checking why the override was needed at all — a claim taken on faith would have stopped at "add an
override" without ever noticing the auto-detection was broken.
**Left.** `fromFilename()`'s underscore-boundary regex bug — real but out of scope, needs its own
session: fixing `\b` to `(?!\d)` (verified to work in this session's ad-hoc testing) would very likely
surface previously-silent AIR/year values across the dataset dataset-wide, which is a bigger, more
visible change than a one-name fix and deserves its own deliberate check rather than being bundled in.
`BUDGET shard gs1` still red on `main` (pre-existing, unrelated) — Hashin hasn't yet said whether to
raise the `INTENT-2` budget or split the shard further. PR #12 (candidate sources) still open, contains
zero mergeable candidates this round — fine to close or leave open per Hashin's preference.

## 2026-09-19 (cont.) — Raise-vs-split analysis, closed PR #12, implemented the GS1 shard split
**Asked.** "which is better, raising budget or splitting it? give a quantitative explanation" then
"go ahead and implement the split", plus "close the PR" for #12.
**Did.** Closed [PR #12](https://github.com/hashin/topperscopy/pull/12) (the source-crawl, zero
mergeable candidates). For the budget question: rebuilt the site at 5 past commits via `git worktree`
to get *real* historical GS1 shard sizes rather than guessing — 182.0 → 182.1 → 191.4 → 205.0 → 216.5
KB gzip, 2026-09-15 through 09-19, accelerating (~11.5 KB/day over the last 3 days). Showed raising
the ceiling the same way it was originally set (baseline+10%) buys ~1.9 days before failing again,
and INTENT-2's own reasoning ("mid-range Android phones on patchy mobile data") means every raise is
real added wait time, forever, not a one-time fix. Recommended splitting; Hashin agreed.
Implemented `DECISION-23` in full — see it for the design and rejected alternatives (fixed split
axis, splitting below the paper level, cross-part url dedup). Summary: `build.js` now measures actual
gzip size (Node's `zlib`) per paper and splits into re-computed-every-build, roughly-equal parts once
over a 150 KB/part target; `copies.json` gets a `shardParts` map; `app.js`'s `ensureShard()` fetches
all of a paper's parts in parallel and merges them below `indexShard()`, invisible to every other
line in the file; `tools/check.mjs`'s per-shard budgets and `INV-4` now discover however many part
files exist and check the largest one, not the sum.
Building this surfaced its own small side-quest: the merge code initially pushed `assets/app.js`
23.4 KB over its 23 KB budget. Spent several rounds actually simplifying it first — dropped a
redundant `parts.length===1` special case, a cross-part url-dedup map that turned out unnecessary
(a repeated url across parts' tables is harmless, since refs resolve by the url string, not table
position — `indexShard()` already worked that way), and two fields (`paper`, `syllabus_version`) the
merged object doesn't need because `indexShard()` never reads them from `d`. Got the net addition
from ~450 down to ~256 gzip bytes that way. The last ~80 bytes would have needed unreadable
single-letter golfing for no real benefit, so raised `app.js`'s own budget 23→24 KB instead, with the
same "deliberate, in the same commit, say why" discipline the budgets already ask for — this is real
feature code, not the "machinery crept back" DECISION-2's ceiling exists to catch.
Verified beyond `npm run check` (24/24): started the static preview server, searched "federalism"
with the GS1 filter (2 parts) and "integrity" with the GS4 filter (5 parts, the most of any shard),
confirmed both parts fetch in parallel via `read_network_requests`, both return real non-zero result
counts (80/85 and 216/309) with correctly-tagged, correctly-highlighted result cards and zero console
errors — not just a passing build.
**Learned.** When a byte budget is tight and the content is genuinely necessary (not accidental
bloat), the right sequence is: simplify for real first, measure again, and only raise the ceiling —
deliberately, by a measured amount, with a reason — once actual simplification is exhausted. Golfing
code into unreadability to dodge a documented budget defeats the budget's own purpose (catching real
regressions by staying legible enough that a future session can tell the difference).
**Left.** `SHARD_PART_TARGET_KB = 150` is a judgment call, not a measurement — untested at real
mobile latency whether N parallel ~150 KB requests actually behave better than one N×150 KB request
on GitHub Pages' Fastly edge under real-world conditions (see DECISION-23's "Reverse if"). The split
is re-computed fresh every build, so no other paper needs manual attention if it grows past budget
later — it'll just start splitting on its own next `node build.js`.

## 2026-09-19 (cont.) — Updated the stale hero image (twice — first attempt rejected), then
automated it every ~10 days
**Asked.** "update the hero image with latest data", then — after I regenerated it as a fresh HTML
recreation — "the original image looks better. just update the numbers by checking the homepage and
do it", then "save this process, update the hero image and readme every ten days."
**Did.** First found the problem: `assets/og.jpg` (the social-share/OG image) had 2026-09-11 figures
baked into its pixels (9,082/20,139/1,694) and the pre-rebrand "Toppers Copy" wordmark, and
`index.html`'s `og:image:alt` sits outside any of `build.js`'s marker blocks, so nothing auto-updates
it. First attempt: rebuilt the whole image as an HTML page matching the site's design tokens and
screenshotted it via Playwright (`--channel chrome`, exact 1200×630). Hashin preferred the original
artwork and asked for a numbers-only fix instead — a real, specific correction, not a style
preference to shrug off. Reverted, then did it properly: probed the *existing* `assets/og.jpg` with
Python/PIL to find the four number regions' exact pixel bounding boxes and background colours,
rendered just the replacement digits through an actual browser (so the real Fraunces/Inter files
render correctly, not a PIL font approximation), and composited them over the old numbers with the
sampled background as an eraser first. The three big stat-tile numbers patched cleanly in place;
the subtext line's number ("19,000+") turned out to collide with "questions," when patched in
isolation, because tabular-figure width assumptions were wrong for that smaller inline text — fixed
by redrawing the whole two-line sentence as one unit instead of patching just the digit, which
sidesteps any inline-reflow problem entirely. Verified with pixel-level zoom crops before and after
to confirm no visible seam, not just eyeballing the full image.
Then built `update-hero.mjs` + `.github/workflows/update-hero.yml` (cron `0 6 1,11,21 * *`, DECISION-24)
to run that exact same in-place-patch process automatically. Re-derives the replacement snippets'
bounding boxes fresh every run (since digit count can change) but keeps the erase-box coordinates and
background colours as fixed constants — they're a property of the static artwork, not the data.
Added `sharp` as a real (not dev) dependency for the compositing; `npm audit` flagged the version I
first pinned (`^0.33.5`) for a real high-severity libvips/libheif CVE, so bumped to `^0.35.4` before
committing — caught before it shipped, not after. README.md's stale stats (a second, independent
staleness problem found while scoping this — "28,000+ questions" etc., untouched since some earlier
session) got folded into the same script and schedule, since they're the same kind of drift. Tested
the full script locally end to end, confirmed the README/alt-text diffs were exactly the intended
number swaps, then reverted that specific test run's output before committing (it used slightly
older locally-cached data than what was already live from the manual pass earlier in this session,
and would have been a visible regression).
**Learned.** When a design choice gets corrected once ("the original looks better"), a downstream
automation of "the same task, but scheduled" has to encode the *corrected* approach, not the
original attempt — it's easy to build the automation around whichever version happens to be in
context rather than checking which one the human actually approved.
**Left.** Not yet observed running for real in GitHub Actions — `--channel chrome` assumes
`ubuntu-latest` ships Chrome (documented, but external to this repo); first real cron firing
(2026-09-21 or 2026-10-01, whichever the runner clock hits first) is the actual test. If og.jpg is
ever hand-redesigned, `update-hero.mjs`'s `ERASE`/`PASTE` coordinate tables need re-measuring by
hand — the script does not know how to find them itself, by design (see DECISION-24's "Reverse if").

## 2026-10-03 — Performance audit, then implemented its first four fixes
**Asked.** "do a detailed performance audit ... the number of questions have grown", then "implement items
1-3 and the URL table cut".
**Did.** Audit in `docs/PERF-AUDIT-2026-10-03.md` (growth curve from 7 historic builds, live-site timings,
Node CPU benchmark). Implemented DECISION-25: shard requests wait for `copies.json`; idle prefetch skipped on
Save-Data/2G/3G and low-priority/2-at-a-time otherwise; interview transcripts split to `data/iv/<id>.json`
(1.6 MB year shard → ~1.4 KB per open); shard url tables replaced by 48-bit `copyId` hashes (−72 KB gz).
Added INV-14, rewrote INV-13 and the interview budget, bumped `sw.js` to `tc-v28`.
Verified in a browser against a local build: `?q=ethics` → 680 copies / 1,155 questions (identical to
production), zero 404s; 3G and Save-Data fetch no shards until the box is used, then "ethics" gives the same
count; one transcript open = one 1.4 KB request.
**Learned.** The tempting shortcut (positional refs into `copies.json`) is unsafe with a stale-while-revalidate
service worker — cache skew would silently attach questions to the wrong copy. Keys that are pure functions of
the data survive skew; positions don't.
**Left.** `BUDGET shard essay` (28.5 > 25 KB) and `BUDGET shard optional` (47.5 > 20 KB) were already failing
before this session and still are — the ceilings are stale, raise them deliberately. Audit items F3 (cache
headers / hashed filenames / Cloudflare), F4 (text payload), F6 (Fraunces) are not done.

## 2026-10-03 (cont.) — Deploy verification, then the mismatch guard and the llms.txt fix
**Asked.** "commit this, wait for the deploy to finish and test to ensure that there is no new bugs", then "fix the
llms.txt link and add the mismatch guard".
**Did.** Pushed DECISION-25, watched the deploy go green, regression-tested production (counts identical to before;
old-vs-new shard mapping proven identical for all 12,648 questions). That testing found one real regression: any
app.js/data version mismatch showed a false "0 copies". Fixed with DECISION-26 (stale-shard heal in app.js,
one-time tab migration in sw.js tc-v29, search says "unavailable" instead of zero). Tightening INV-7 to "the file
must exist" immediately caught `llms.txt` **and** `index.html` linking the long-dead `questions-gs1.json`; both fixed.
**Learned.** The first heal draft let every one of 15 stale shards start its own heal (three cache wipes, three
reload requests) because the in-page flag was only set in `sessionStorage`. Server-side request counting (index
loads: 3, not 5) is what showed it; the UI looked fine either way. Also: the browser pane can't register a service
worker on localhost, so the worker logic is verified on the live site after deploy, not locally.
**Left.** Remove the `fromV27` branch in `sw.js` after a few weeks. Audit items F3, F4, F6 still open;
`BUDGET shard essay` / `optional` ceilings still stale.

## 2026-10-04 — Stale essay / optional shard budgets
**Asked.** "fix the essay and optional shard budgets".
**Did.** Both had been failing `npm run check` since before the perf work: essay measured 25.1 KB against a 25 ceiling,
optional 46.4 KB against 20 (the 20 was never realistic once the optional-subject OCR landed). Raised to 30 and 55 KB
(~20 % headroom, per the file's own rule), with the reasoning in `tools/check.mjs`. `npm run check` is 25/25.
**Learned.** Two red checks that everyone has learned to ignore are worse than a loose ceiling: they hid that the
hash-id change had actually *shrunk* essay (28.5 → 25.1 KB). A budget only works while it is green.
**Left.** Ceilings are per part; optional will auto-split at 150 KB, so this one should not need touching again until then.

## 2026-10-04 — Remaining audit items (F3, F6, F7; F4 deliberately not)
**Asked.** "do the remaining audit items".
**Did.** DECISION-27: byte-stable, hash-partitioned and `?v=`-versioned shard parts + a cache-first service worker (tc-v30);
Fraunces subset 66 → 45 KB; `gtag.js` loaded after `load` + idle; INV-15/INV-16, a `prefetch total` budget and
`tools/perf/sizes.mjs`. F4 (question text) was measured and split into what is safe (nothing further) and what changes
search semantics (needs Hashin's call). The Cloudflare step needs DNS access I don't have.
**Learned.** (1) Content-stable bytes are *not* enough on GitHub Pages: its ETag is the deploy mtime, so a revalidation
re-downloads identical files after every deploy. Stability only pays off together with a URL that changes iff the bytes do and a
cache that does not revalidate it. (2) Partitioning by a text hash looked ideal and cost +6 % gzip, because it scattered similar
questions; partitioning by the question's anchor *copy* kept most of the locality for +2 %. Measure the compression side of
any "stable split".
**Left.** Cloudflare in front (DNS); the F4 decision; `dataset/` weight.

## 2026-10-04 (cont.) — Wrap-up: F4 explained, Netlify ruled out, handoff written
**Asked.** "explain f4", "i don't want to set netlify", "push it", "document your work ... and stop".
**Did.** Explained F4 to Hashin (options A–D, now in `docs/PERF-AUDIT-2026-10-03.md` §7 with the practice-id catch on option B);
recorded INTENT-11 (stay on GitHub Pages, no Netlify; CDN option parked); pushed everything (last deploy green at `5fa0689`).
**Left.** Only F4, and only if Hashin wants it — start with the §7 handoff, ask about `q.id`/practice history before building option B.

## 2026-10-04 (later) — Second performance audit, in real Chrome with throttling
**Asked.** "do a detailed performance audit ... the number of questions have grown ... also use chrome extension to test it".
**Did.** `docs/PERF-AUDIT-2026-10-04.md`. Extension still not connected, so drove installed Chrome 154 via Playwright/CDP
(`tools/perf/browser.cjs`) with 4× CPU + 4G / slow-4G. Growth curve rebuilt with today's code over 4 OCR snapshots
(+16.5 KB gz per 1,000 OCR rows, ~19 KB/day; `copies.json` flat). Verified one fix locally (SW precache `no-cache`, −289 KB per
first visit). No site code changed.
**Learned.** CDP network throttling does not apply to the service worker's own fetches — with the worker allowed, slow-4G cold
search looked like 3.5 s instead of the real 11 s. Block the worker for cold runs. Also: CDP throttling leaves
`navigator.connection.effectiveType` at `4g`, so the Save-Data/3G prefetch gate cannot be exercised this way.
**Left.** G2/G3/G4 are small and safe to implement; G1 (near-dupe merge, F4 option B) waits on Hashin's answer about
practice-history ids. `BUDGET prefetch total` will go red in ~8 days at the current OCR pace.

## 2026-10-04 (later still) — Implemented the whole second audit (DECISION-28)
**Asked.** "Implement everything and it's okay if the … question history is reset for once now. And also do five also properly."
**Did.** DECISION-28: near-duplicate merge in `build.js` (11,983 → 10,800 questions, refs 52,306 → 52,306, 567 redirect pages
for merged wordings); long questions (>500 chars) ship their first ~250 + a key, the rest in `…-deep.json` keyed by the
question's own practice id; one smallest-first download queue in `app.js` with `-deep` only on search/card/practice; render
throttle + no re-render of a plain list; one `Intl.NumberFormat`; `sw.js` tc-v31 precache `no-cache`; `gtag.js` +3 s.
INV-17/18, budgets re-baselined (prefetch 1,100, new search total 1,500, deep part 160, app.js 26). Functional pass in Chrome
on a local build: no `-deep` on idle, "…" rows fill in when a card opens, search counts within a copy of production, Practice
and Questions view fine. A/B timing old-vs-new on throttled Chrome: see `docs/PERF-AUDIT-2026-10-04.md` §6.
**Learned.** (1) Jaccard alone is not a "same question" test: it merged the 28th and 29th COP sessions and two short GS4 case
sub-parts; the useful signal is whether *both* sides have words the other lacks, plus "a number is never a typo". Eyeballing
~60 sampled pairs found both. (2) Calling `need([name])` per shard from inside a render loop reversed the queue (each call
prepends); one batched call per render keeps smallest-first. Found only by logging request order, not by any count.
(3) Keying the long-text rests by the existing `fnv(paper|full text)` id made the practice-history reset almost unnecessary —
only merged-away wordings lose history.
Service-worker upgrade tc-v30 → v31 and `-deep` cache-first verified on one local origin with Playwright's Chrome (unlike
the built-in pane, it runs service workers on localhost). Queue concurrency measured 2/3/4: visitor jobs run 4 at a time.
**Left.** Not deployed — commit + push, then re-run `tools/perf/browser.cjs` against production. Sampled merges looked right
but ~1,180 were not all read; a "Report a problem" on a wrongly merged question is the signal to tighten `nearSame()`.

## 2026-10-04 (evening) — Returning visitors prefetch the long-question text
**Asked.** "yes, prefetch the long text on repeat visits and test fully".
**Did.** `app.js`: `RETURNING` = page already controlled by our service worker when the script starts; then the idle prefetch also
queues every `-deep` file (low priority, after the parts). Amended DECISION-28. No `sw.js` bump (same data; a bump wipes cached parts).
Tested with a new link-shaping server (all bytes, page *and* service worker, share one throttled link) over 3 builds × 2 links × 2 runs:
return-then-search on slow 4G 2.45 s (live) → ~1.0–1.4 s (orig 0.87); first visits and Save-Data unchanged; a second visit that
arrives on a `?q=` link still fetches `-deep` at that moment (4.4 s slow 4G vs orig 5.4). Request priority of the prefetched `-deep`
files confirmed `Low`; first visits fetch none even after the worker claims the page.
**Learned.** CDP network throttling does not cover service-worker fetches *and* Playwright's `page.route()` disables the HTTP cache —
so repeat-visit timing needs throttling at the server, not in the browser. Also visible in every build: parts a first visit fetched
before the worker took control are not in its cache and are re-downloaded on the second visit (orig 6–12 parts, now 2–4).
**Left.** That pre-claim re-download is a separate, older gap (DECISION-27) — a candidate follow-up.

## 2026-10-04 (night) — The pre-claim service-worker cache gap (DECISION-29)
**Asked.** "yes, fix the pre-claim cache gap and test fully".
**Did.** `app.js`: on `controllerchange`, re-request every loaded `?v=` file through the worker after its download settles — the
HTTP cache answers, the worker keeps it. Saved the test as `tools/perf/claim.cjs` + `tools/perf/shaped-server.cjs` (counting,
link-shaping, `/__swbump` for an upgrade). Live vs fixed, 3 links: return visits re-send 0 question files (was up to ~1 MB after a
first visit via a search link); worker upgrades refill from the HTTP cache; nothing ever sent twice.
**Learned.** Clearing only the HTTP cache (`Network.clearBrowserCache`) between visits is what exposes this — with a warm HTTP cache
the gap is invisible, which is why the earlier live check (8 parts "re-fetched" at 0 bytes) looked fine.
**Left.** app.js is 25.92 / 26 KB — the next feature needs a deliberate budget raise.

## 2026-10-04 (night, cont.) — app.js budget 26 → 28 KB
**Asked.** "raise the app.js budget to 28 KB". **Did.** Ceiling raised in `tools/check.mjs` (reason in the comment) and `docs/INVARIANTS.md`;
measured 25.92 KB. No code change.

## 2026-10-04 (night, cont.) — Removed the `fromV27` migration from `sw.js`
**Asked.** "remove the fromV27 branch from sw.js". **Did.** `activate` now just deletes old caches and claims; DECISION-26 and
CLAUDE.md note the removal. No `VERSION` bump (the byte change alone updates the worker; a bump would wipe cached shard parts).
**Note.** Removed one day after it shipped, not after the "few weeks" DECISION-26 planned: a visitor last seen before 2026-10-03
gets one stale view (old app.js, new data) on return, until a reload.

## 2026-10-04 (night, cont.) — README stats + hero image refresh; the scheduled refresh had never worked
**Asked.** "update the README stats, create a new updated hero image".
**Did.** Ran `update-hero.mjs` (DECISION-24's in-place number patch — the full redesign was rejected before): README 28,000+ →
52,000+ questions, 9,000+ copies, 1,700+ rank-holders; `og:image:alt` exact counts; `og.jpg` 35,798 → 52,306 questions. README
`copies.json` size ~184 → ~188 KB. Found and fixed two bugs: (1) `update-hero.yml` ran the script before `node build.js`, so
`data/copies.json` (gitignored) did not exist and both scheduled runs (09-21, 10-01) failed with ENOENT; (2) the subtext erase
colour constant was `[19,30,32]` on a `[17,28,30]` background, leaving a faint lighter rectangle — measured around all four boxes,
corrected, and re-run from the committed `og.jpg` (not on top of the patched one, to avoid a second JPEG generation).
**Learned.** A scheduled job that has never succeeded looks identical to one that has nothing to do — check its run history.
**Left.** The workflow fix is untested in Actions until its next run (11th) or a manual `workflow_dispatch`.
Ran the fixed workflow by hand: first ever green run. It still committed (`a720307`): index.html's build markers (harmless,
now current) and an `og.jpg` re-encoded with unchanged numbers. Fixed: `update-hero.mjs` re-patches the image only when the alt
text — always updated together with it — changed (`--force` to override); restored the single-encode `og.jpg`.

## 2026-10-04 (night, cont.) — dataset/README.md stats
**Asked.** "update the dataset README stats too". **Did.** The counts were already computed at build time and current, but one was
wrong: "8,063 copies came from community submissions" counted every copy not from the upsckata mirror (link-only 4,761 and OCR'd
2,251 included) — `submissions.csv` is empty. Replaced with a per-`provenance` breakdown (link 4,761 · ocr 2,251 · upsckata 1,063 ·
submission 1,051 = optional-subject copies), documented all five provenance values, and swapped `counts.submissions` for
`counts.byProvenance` in `manifest.json` / `dataset.json` (schema_version 2 → 3; nothing in the repo read the old field).
Toppers stay 1,708 there vs 1,709 on the site: the dataset leaves out the placeholder "Unknown".

## 2026-10-04/05 — Wrap-up: documentation
**Asked.** "Document your work in detail, commit and push".
**Did.** `docs/PERF-AUDIT-2026-10-04.md`: status banner + §7 handoff (commit table, how build/app/worker fit now, how to
re-measure, open items with triggers); `PERF-AUDIT-2026-10-03.md` §6/§7 point forward (F4 done). `tools/perf/README.md` indexes
the five scripts and the measurement traps; saved the repeat-visit harness as `tools/perf/repeat.cjs`. DECISION-24 amended (the
hero workflow had never succeeded; build-first, erase colour, no needless re-encode). CLAUDE.md: hero workflow, perf tools,
dataset `byProvenance`, a performance open item, and an INTENT-11 note on the old Netlify suggestion.
**State for the next session.** Everything is on `main` and deployed; `npm run check` 32/32. Start with `PERF-AUDIT-2026-10-04.md` §7.

## 2026-10-23 — Performance audit after the OCR pass
**Asked.** "do a performance audit … with relevant metrics, and also through the chrome extension, and give a detailed plan … Don't over do it."
**Did.** Measured only (no code change): `sizes.mjs`, `browser.cjs` against production, and Claude-in-Chrome on the live site.
Written up in `docs/PERF-AUDIT-2026-10-23.md`. **Found red on arrival:** `npm run check` 27/32. Five size budgets are over
because OCR took the index from 54k to 76k questions. Cold slow-4G search now completes in 10.7 → 13.4 s; `/` after idle
1.5 → 1.9 MB. Boot, CLS, input delay and repeat visits are unchanged and fine.
**Left.** Plan: (1) re-baseline the budgets so `update-hero.yml` doesn't fail on Nov 1; (2) a build-time prefix token index
(DECISION-17 option C) before the next large OCR batch. That one needs Hashin's OK, because word-start matching replaces substring matching.

## 2026-10-23 (cont.) — Budgets re-baselined
**Asked.** "Yes, re-baseline the five budgets as the audit proposes." **Did.** `tools/check.mjs` + `docs/INVARIANTS.md`: gs3 120→150,
essay 30→36, other 30→48, prefetch total 1,100→1,550, search total 1,500→2,100 KB, each with its measured value and reason.
`npm run check` 32/32. Nothing else changed. **Left.** Step 2 of `PERF-AUDIT-2026-10-23.md` (token index) — awaiting Hashin.

## 2026-10-25 — `shard other` and `shard essay` budgets → 150 KB
**Asked.** "raise the Other budget to 150 KB like GS3, commit and push". **Did.** Three OCR commits after the 10-23 re-baseline took
`questions-other.json` 43 → 78 KB; ceiling now equals `SHARD_PART_TARGET_KB` (build.js splits past it). Essay (36.1 / 36 KB after four more OCR commits) raised the same way. **Note.** The 10-23 push
went out with this check red (the push wasn't gated on the check) — fixed here. Other is the fastest-growing paper; its rows are
worth a look to see whether they belong in Other. Totals at 1,488 / 1,550 and 2,003 / 2,100 KB — when they go red, build the token index
(PERF-AUDIT-2026-10-23 step 2) rather than raising them again.

## 2026-10-27 — UI bug hunt on the live site (Claude-in-Chrome + built-in browser at 375 px)
**Asked.** "go through the chrome extension to spot any UI hiccups or bugs. test thoroughly". **Did.** Tested only, no code change.
No console errors anywhere. Search edge cases, URL sync, paper chips, filters, Practice, Optionals, Interviews, Submit, About,
static pages, dark/light, mobile all work. **Found:** (1) Questions view ignores the topper/source/year/sort filters
(`renderQuestions()` never reads them) though they stay visible and count in the Filters badge; (2) Source dropdown splits
institutes by spelling (ForumIAS 706 / Forumias 482, NextIAS/Nextias, VisionIAS/Visionias/Vision, Lukmaan×3) — the variants come
from `questions.csv`'s coaching column; (3) 4 polluted topper names split people ("Anmol Rathore UPSC IAS 2023 Topper AIR 7",
"Yogesh Dilhor UPSC IAS 2023 Topper AIR 5", "Gaurav Kumar (AIR 377)", "PRAGATI Rank"); (4) dead links: all 17 aptiplus.in (IAS Gyan)
copies 404, 9 of 40 IMS4Maths 404/redirect to an HTML page; (5) Practice paper chip text vanishes on hover when selected (CSS
specificity, style.css:627 beats :628); (6) a query in quotes ("federalism") or with punctuation ("women; empowerment") finds 0;
(7) "Report a problem" glued to question text in Questions view; (8) Submit: button says "link above", the field is below, its
own error says "below"; (9) no custom 404 page; (10) unknown `?syl=` shows "0 questions … in bogus"; (11) 277 interviews show a
"0 questions" badge; (12) mobile header logo/Browse tab flush to the left edge; (13) 35 Essay rows are OCR'd essay outlines
("1) What is winter? 2) …"). Also: CLAUDE.md still says upsckata is credited on About — DECISION (2026-09-17, d4f68b7) dropped it.

## 2026-10-29 — Fixed all 13 findings from the 10-27 UI review
**Asked.** "fix all 13", show before committing. **Did.**
- `app.js`: Questions view applies topper/source/year (a question stays if a chosen copy answered it; the card lists only those
  answers) and the sort (newest year, best AIR, A–Z, else most answers). `terms()` strips quotes and list punctuation
  (`"` `“”‘’` `;,!?()[]{}`; apostrophes and hyphens kept). An unknown `?syl=` is dropped once the syllabus loads. An interview whose
  source count is 0 (notes written as "Q) …" with no "?") shows its word count instead of "0 questions".
- `style.css`: mobile header `padding: 10px 0` zeroed `.wrap`'s gutter → top/bottom only; "Report a problem" on its own line in
  question cards; Practice chip hover rule excludes the selected chip. `index.html`: Submit says "link below". New root `404.html`.
- `build.js`: `SOURCE_ALIAS` folds the coaching spellings (Forumias, Nextias, Vision/Visionias, Lukmaan/Lukmaanias, Insights,
  Vajiram, Gsscore, Raus, "Unknown"→none) into one Source entry each. `cleanName()` cuts "… UPSC … Topper …" captions and a
  trailing " Rank" before canonicalisation (Anmol Rathore, Yogesh Dilhor, PRAGATI each now one profile). **"Gaurav Kumar (AIR 377)"
  was left alone** — it is DECISION-22's deliberate tag for a second Gaurav Kumar (AIR 34/2017 is a different person); 10-27's
  finding was wrong about it. "UnlockIAS (aggregator)", "Mgp", "Iasprepkit" left as they are (unsure they are the same institute).
- Data: re-checked the 26 dead links (17 aptiplus.in 404; IMS4Maths 5×404 + 4 redirecting to HTML pages) and removed them from
  `link-copies.json` (17) and `optionals.json` (9) — 9,126 → 9,100 copies, 1,709 → 1,701 toppers (those toppers' `/topper/`
  pages now 404 to the new page). `questions.exclude.json`: 16 essay-outline/answer-opening keys (19 rows; the essay index has 17 fewer distinct
  questions) — the 10-27 "35" was an overcount that included the essay papers' printed topic lists, which are real. One outline
  ("1 Philosophical underpinnings …") is kept: it is the only row of Kiran Kamate's Essay copy, and excluding it dropped the copy.
- CLAUDE.md: upsckata credit lines now say README + dataset/README only.
**Verified.** `node build.js && npm run check` 32/32. Local server in the built-in browser: `"federalism"` 492 copies;
"women; empowerment" 41 questions; Questions view "federalism" 101 → 20 with Source=ForumIAS, AIR sort lists AIR 7 first, only
ForumIAS answers; `?syl=bogus` → URL cleaned, 340 ethics questions; interview badge "257 words"; 404 page renders; at 375 px the logo
and Browse tab sit 16 px in, no sideways scroll; no console errors. The Practice hover fix was checked by its selector, not a real
hover (the pane's hover landed off the chip). `sw.js` VERSION not bumped — stale-while-revalidate delivers the new shell on the
next visit and the old shell reads the new data fine.

## 2026-10-29 (cont.) — Chemistry copies from DIAS India
**Asked.** "add chemistry topper's copy from https://diasindia.com/Toppers_copy". **Did.** Five link-only Chemistry test-series
copies appended to `data/optionals.json` (source "DIAS India", all five PDFs return 200 `application/pdf`): Navneet Mishra (Test 5),
Sagar Jain (Test 5), Pawan Kumar Pandey (Tests 1, 3, 4). `year: 2024` is from the filenames. **Not set:** AIR (the page gives none) and
`marks` — the number in each filename (152–161) is unlabeled on the page, so it sits in `note` only. `npm run check` 32/32.
**Open.** `nameKey()` merged the DIAS Pawan Kumar Pandey into the existing VisionIAS one (Essay/GS, URL says rank 138) — assumed the same
person (exact name), not confirmed. If not, disambiguate the name (DECISION-22). The page's other optionals (Physics, Maths) were not added — not asked.

## 2026-11-05 — Hero image refresh
**Asked.** "update the hero image with upto date numbers" (then: "we have 91000+ questions"). **Did.** `assets/og.jpg` now reads
9,111 copies · 91,744 questions · 1,703 toppers, tagline "91,500+ questions, inside 9,000+"; README headline (76,000+ → 91,500+)
and `index.html` `og:image:alt` patched to match, via `update-hero.mjs` (DECISION-24). **Trap.** This checkout was a week behind
`origin/main` (the `ocr: gemini vision pass` commits add ~8k questions): a first run here said 83,800. The numbers above come from a
scratch clone built at `origin/main` 6ee317e — they match the live site. Pull before the next local hero run. Not committed.

## 2026-11-05 — VisionIAS PDFs "Access Denied"
**Asked.** A `cdn.visionias.in/toppersanswerbooklet/…sudipa_dutta_rank_41.pdf` link shows access denied — "fix it". **Found.** Not our bug:
the CDN returns S3 `AccessDenied` (403) for every VisionIAS URL tried (13/13 incl. the one given, in curl and the built-in browser).
Could not tell why; did not spoof headers to get around it. **Did (Hashin chose "add unavailable notice").** `DOWN` map in `app.js` →
those links get class `down` + tooltip, and an expanded card starts with a `.downnote` line (`style.css`). DECISION-30. `npm run check` 32/32;
checked locally on `?q=sudipa`: note + 24 dimmed links, no console errors. **Not done:** static pages (`topper/`, `question/`, `toppers*.html`)
carry no notice; `sw.js` VERSION not bumped. **Open.** Recheck the CDN later; if it is back, empty `DOWN`. Not committed.

## 2026-11-05 (cont.) — Budgets raised after the OCR bot's pass
After rebasing onto the bot's 20 `ocr: gemini vision pass` commits, `npm run check` was 29/32 on `origin/main` alone (not my change). Raised in
`tools/check.mjs` (Hashin said yes): shard optional 55 → 150 KB (78.5 measured), prefetch total 1550 → 1950 (1,763), search total 2100 → 2550
(2,305). 32/32. The real fix for the totals is still a token index (PERF-AUDIT-2026-10-23), not more raises.

## 2026-11-09 — VisionIAS new links, restored questions
**Asked.** Use Chrome to sample VisionIAS's new links, show only those, link old↔new, restore the questions, queue leftovers for OCR
(INTENT-12). This was asked while a "low-cost PDF mirror + GitHub Actions" task was open — **that is on hold**: Hashin must choose
private Cloudflare R2 (keeps INTENT-4/INV-1; ~50 GB ≈ $0.60/month) or public Internet Archive (supersede INTENT-4). Reachable PDFs
≈ 50 GB (sampled); VisionIAS and Google Drive links can't be fetched for it.
**Found.** The "View / Download" button is a plain `<a href=visionias.in/_public/assets/<sha256>.pdf>`, and the page renders from the public
`/_public/resources/tac.json` — so no clicking per topper was needed, only one Chrome session to find the endpoint. 1,525 of its 4,027
rows have a file. **Did.** DECISION-31: `tools/visionias-urls.mjs` → `data/visionias-urls.json` (1,485 pairs; 287 unambiguous, 1,198 by
order), applied in `build.js`; `ocr-pipeline.mjs` fetches moved URLs; 19 new copies added to `link-copies.json`; INV-19; deploy excludes
the map; `DOWN` message reworded. **Result.** 9,130 copies (+19), 1,504 on the new host (947 with questions, 557 link-only → OCR list);
2,537 stay on the dead host (VisionIAS lists no file for them). `plan` now shows 155 VisionIAS test groups / 926 booklets OCR-able.
**Verified.** `npm run check` 33/33; local `?q=sudipa`: 3 copies, 48 of 67 PDF links on the new host, 19 old-host links with the notice
(that one copy has no file); no console errors; one new PDF opens (HTTP 200 `application/pdf`). Ordering rule: see DECISION-31.
**Open.** 21 files in 30 groups whose counts differ (e.g. Pakshal Secretry Ethics: 1 old, 2 new) are unpaired — `--verbose` lists them;
3 old copies with blank topper rows (e.g. Akansh Dhull `…4512…`) are unparsed; a wrong pairing would show as a question on the wrong
booklet — fix in the map. Nothing committed or pushed; the bot's next `plan` picks up the OCR work once pushed. `sw.js` VERSION not bumped.

## 2026-11-09 (cont.) — VisionIAS merged; R2 mirror built, not yet live
**Asked.** "commit", "push and merge" (PR #16, deploy green, live site checked: 9,130 copies, 1,504 on the new VisionIAS host). Then: upload the
files to R2, serve them from there, keep a record of every file name (INTENT-13). Also: confirm the extension walk — done: all 17 subject tabs
and every page matched `tac.json` card for card (GS 1,965 cards / 689 files, Ethics 1,000 / 388, Essay 632 / 240, Sociology 253 / 153).
**Did.** DECISION-32: `tools/mirror-pdfs.mjs` (plan / status / run / verify / selftest, own SigV4), `mirror-pdfs.yml`, `data/pdf-mirror.json`
(9,130 entries: 5,601 pending, 2,537 dead, 992 skip), `build.js` R2 substitution gated on `_meta.base` + `MIRROR=off`, INV-20/21, deploy excludes
the manifest. **Tested** against a local mock R2: 7 real PDFs downloaded, checked, uploaded; manifest, `x-amz-meta-src`, `was` and `verify` correct;
`build.js` switched exactly those 7 copies to a test base with their questions intact; real manifest restored. Signing matches the AWS vector.
**Not done — Hashin's to do.** Create the R2 bucket + API token, add secrets `R2_ACCOUNT_ID` `R2_ACCESS_KEY_ID` `R2_SECRET_ACCESS_KEY` `R2_BUCKET` and
variable `MIRROR_ENABLED=true`, run "Mirror PDFs to R2" once by hand, then set `_meta.base` (public bucket URL) — and rewrite the public
"nothing is re-hosted" wording first, or INV-21 fails. No real upload has happened; no credentials were used. 35/35 checks.

## 2026-11-09 (cont.) — R2 secrets set, 100 GB cap, monthly check
**Asked.** Set the R2 secrets; a monthly check; "don't store more than 100 GB at any case". **Did.** `R2_ACCOUNT_ID` and `R2_BUCKET` set as repo
secrets and `MIRROR_ENABLED=true` as a variable by me; the access key ID and secret were set by Hashin (credentials — not entered by me; the
secret had been pasted in chat, so he was told to rotate it; whether he did is unknown). Cap + `usage` + `mirror-usage.yml` + INV-22 per the
DECISION-32 amendment. **Tested** on the mock bucket: 5 MB cap with three ~2 MB files → two uploaded, third refused and left pending; `usage`
exits 1 when the cap is lowered below the contents; the cap cannot be raised above 100; an unreachable bucket aborts the run with no change.
**Not done.** No real upload or monthly run yet (needs the branch merged to `main`); the 80 %-warning and email-on-failure behaviour were not
exercised on GitHub. Cost figures are estimates from memory.

## 2026-11-10 — Public R2 address, "R2 only when the original is down", learnings written down
**Asked.** (1) Hashin sent the bucket's `r2.dev` URL. (2) "R2 should be served only when the original link is down. fuse that into github actions nightly runs."
(3) "merge, commit and push so that this changes are live … check it before doing everything." (4) "write all your learnings and future instructions into the repo."
**Did.** `_meta.base` set; public wording rewritten (a mirror is kept, credit retained, takedown via an issue) in index.html, README, build.js (footers, FAQ, llms.txt, JSON-LD,
dataset README); then the design changed to DECISION-32's second amendment: `mirror-pdfs.mjs check` probes every mirrored file's original (Range GET, `%PDF-` bytes), records
`origin up|down` + `miss` + `checked`, down after two failed nights, back up on one success, no change if the control request fails; `build.js` serves R2 only for `ok` + `down`;
the nightly workflow runs `check` first; INV-23 added; index.html/README wording changed to "publisher by default, mirror on failure". Wrote `docs/MIRROR.md` (runbook, facts,
lessons, open items), updated CLAUDE.md, MEMORY.md, INTENT-13, DECISION-32.
**Verified.** `check` against a local origin server over three simulated nights (404 and a 200-HTML "login" page → down on night 2; fixed link → up at once; control failure →
nothing changes); `build.js` with one entry marked down → exactly that copy served from R2, none otherwise; `npm run check` 37/37; the public R2 URL serves a test PDF as
application/pdf and the bucket root is 404 (no listing). Earlier today: five real files uploaded by a GitHub run and confirmed by the monthly check. GitHub Actions had a major
outage on 2026-11-09 (runs failed with "Internal server error" and no jobs, including the untouched deploy workflow).
**Open.** First full mirror pass not yet complete; `origin` is unchecked for the 5 files uploaded on 11-09 until the first nightly `check` (treated as up). No in-app hint when R2 is served.


## 2026-11-10 — Open GitHub issues
**Asked.** "go through the issues in github repo and fix them." Five were open.
**Did.** #14 (Rajeshwari Suve, AIR 2, Sociology Drive folder; folder title "AIR 02"): added to `optionals.json` as a one-entry append under the existing name "Rajeshwari" (the submit script
re-sorts the whole file — a 2,000-line diff — so it was not used as-is). #2 (missing AIRs): DECISION-34 — `rank_N` file-name hint, 603 → 221 toppers without an AIR, 0 changed; `tools/missing-air.mjs`
dump/apply for the rest (round-trip tested on a scratch copy, overrides restored).
**Not done, on purpose.** #3 (re-run OCR on papers with atypical numbering) and #4 (match PYQs to toppers — "after finishing the OCR") need the Gemini OCR run that CLAUDE.md says Hashin triggers;
#13 (link optional questions to syllabus) needs a hand-authored syllabus per optional subject (`data/syllabus.json` covers GS1–4 + Essay only) — a design decision, not a fix.
**Open.** Rajeshwari is three profiles' worth of spellings ("Rajeshwari" Sociology, "Rajeshwari Suve M" GS4) for one AIR-2 person — merge by renaming deliberately. Issues #14/#2 not closed on GitHub.

## 2026-11-10 — VisionIAS first into R2; issues for unavailable VisionIAS links
**Asked.** "use github actions to upload all vision ias copies presently available to R2 since they may change links later. when the links are unavailable at any point, open github issues with full data" (INTENT-15).
**Did.** DECISION-35: `mirror-pdfs.yml` mirrors `visionias.in` first (the 1,504 reachable booklets; the 2,537 `cdn.visionias.in` copies have no file to fetch), then the rest; new `issues` command + workflow step
opens one `link-down` issue per VisionIAS file that is down/gone/failed, with all manifest data, and closes it when the link answers again; `check` records `why` + `since`. `MIRROR.md`, `CLAUDE.md`, INTENT-14 updated.
**Verified.** Real VisionIAS sample: Range probe returns `%PDF-` for the new URLs; `run --host visionias.in --limit 3` downloaded 3 real booklets into a mock R2 (all `ok`). Mock R2 + mock GitHub API, scratch dir
(real manifest untouched): fake-hash URLs (genuine 404s from VisionIAS) → `gone` issue on the first run, `down` issues only on the second failed night, a re-run opens nothing (marker dedupe), a recovered link
gets a comment and is closed, `--dry` needs no token. `npm run check` 37/37.
**Not done.** Not committed or pushed (on branch `fix-open-issues`); nothing uploaded to the real bucket — that needs the workflow run on GitHub (dispatch "Mirror PDFs to R2", `host` = `visionias.in`). The
`issues` step has never run against the real GitHub API; the `link-down` label is created by the first run.

## 2026-11-10 — Search index (DECISION-33; built and measured 2026-11-05, rebased onto the VisionIAS + R2 work)
**Asked.** "Build the token index" (PERF-AUDIT-2026-10-23 step 2), knowing a word then matches only at its start. **Did.** `build.js`
`writeSearchIndex()` → `data/ix/`, `data/ix-refs.json`. `app.js`: parts load one by one, `textHits()` reads the index, `matchedRows()` / `copyRows()` fetch only the parts
needed, `trickle()` after the first text result; idle prefetch removed; name terms match at the start of a word. `sw.js`: rules for both files. `check.mjs`: INV-24, `search index` + `index bucket`
replace `prefetch total` + `search total`; `app.js` 28 → 29 KB. Built in a worktree (`.claude/worktrees/token-index`), because the main checkout held another session's uncommitted hero edits and each build rewrites `index.html`.
**Found by measuring.** (1) The audit's copy-level intersection would have been wrong; postings are per question. (2) Its "a copy sits in 1–4 parts" held (median 1, max 4). (3) `e-governance` went 175 → 863: the `e` is a substring of most topper names
(DECISION-18's split), so name terms now match at a word start; "e.g." is also no longer a word. (4) Practice's Optional chip was only ever enabled by the prefetch; `copies.json` decides now. (4b) Practice "Any" re-picked a random paper on every re-render while the first one downloaded, so it could fetch two or three; it remembers its pick now (found after the rebase, 2026-11-10).
(5) Network-first refs + no trickle made a return search 2.75–7.8 s, so refs went back to stale-while-revalidate and the trickle was added: 0.6–2.3 s, still slower than the old 0.26–0.5 s.
**Verified.** `npm run check` 33/33. Real Chrome against both builds behind `shaped-server.cjs`: table in DECISION-33, functional run (browse, card, modes, chips, Questions, `?syl=`, Practice, Optionals, index failure, stale stamp, offline, simulated deploy,
words only in `-deep` tails) all pass. **Not verified:** production; a real deploy. **Open.** Common-word cold search barely improved. `gs 2`-style queries now return 0: a student meaning the paper gets nothing, worth watching in GA.

## 2026-11-10 (cont.) — Search index merged and checked live
**Asked.** "Open a PR", then "Merge it". **Did.** PR #20 merged as 9cb4dec (main had not moved since the PR); `deploy.yml` succeeded.
**Verified on production.** The live `data/ix-refs.json` has the same build stamp as the local build (890927d3: 23,397 questions, 1,020 buckets),
125 KB gzip as GitHub Pages serves it (budget 150; `ix/fe.json` 3 KB, the largest `ix/co.json` 38 KB). The functional run (browse with no text download,
card open, search modes, chips, Questions view, syllabus counts, Practice incl. "Any" = one paper and the Optional chip, index failure, stale stamp, offline)
all pass against the live site. Cold, throttled in real Chrome, 2 runs each: slow 4G `?q=federalism` 8.4–8.6 s / 1,026 KB, `?q=judicial activism`
9.0–9.2 s; 4G 2.1–2.3 s and 2.5–2.6 s. **Slower than the local 6.2 s:** the live run is the real network plus the throttle. The old version was not
re-timed live; the nearest live number is the 10-23 audit's 13.4 s (slow 4G, `?q=ethics`, ~15 % fewer questions). The browse-only byte count read 0 KB,
a fault in that script, not a number. The `.claude/worktrees/token-index` worktree was removed after this entry.

## 2026-11-10 — Practice prefers copies that still open
**Asked.** "Fix the practice-a-question feature with the VisionIAS links we have updated."
**Found.** Practice's links were already the updated ones (`build.js` swaps `visionias.in/_public` URLs in), but it chose questions by raw answer count: 3,691 of the 7,279 questions it prefers
(≥3 answers) include a copy still on the dead `cdn.visionias.in`, and 742 have only dead copies — so students were handed questions whose PDFs show "Access Denied".
**Did.** `app.js`: `liveRefs(q)` (refs whose host is not in `DOWN`); Practice's "≥3 / ≥2 answers" preference counts live refs only, falling back to ≥1 live, then anything; `answerRows()` lists live copies
before dead ones (AIR order inside each group); Practice's heading says "N copies open" when some are dead. `DOWN` is still the one list to empty if the old host returns.
**Verified.** `npm run check` 38/38 (app.js within budget). Real browser, local server: 24 Practice draws over GS2, GS3, "Any" — 23 had no dead links; the one mixed question showed "29 toppers answered this · 8 copies open", live rows first.
**Not done.** Not committed or pushed (branch `fix-open-issues`). Optional-subject Practice not sampled separately (no `cdn.visionias.in` copies there beyond the same rule).

## 2026-11-10 — Internet Archive snapshots as a nightly workflow
**Asked.** "I want you to run it routinely through the github actions" (the `tools/wayback-save.mjs` pilot, merged in PR #24).
**Did.** DECISION-36 / INTENT-16. `wayback-save.mjs`: ledger moved to `data/wayback.json` (sorted, one line per URL, `at` date), failures retried only after 7 days, `--minutes` time cap, `--require-keys`,
test overrides (`WAYBACK_BASE`, `_LEDGER`, timings); the 108 local pilot results were carried over (22 saved). `.github/workflows/wayback.yml` (nightly, dispatchable with a `limit`); `deploy.yml` excludes the ledger.
**Verified.** Against a mock archive.org (scratch dir): busy → retried then saved; "same snapshot" → saved; 404 → failed, then skipped on the next run; `cdn.visionias.in` skipped; `--require-keys` exits 1;
`--minutes` stops early. YAML parses; `npm run check` 38/38. **Not verified:** the workflow on GitHub, or the retry loop against the real archive.org (the earlier real runs predate the fix).
**Needs Hashin.** `gh secret set IA_ACCESS` and `gh secret set IA_SECRET` (rotate the keys first — the old pair was visible in this session), `gh variable set WAYBACK_ENABLED --body true`, then dispatch once with `limit` 20.

## 2026-11-11 — What R2 stores, and releasing it to the Internet Archive
**Asked.** "the R2 has grown to more than 75 GB. see what it is storing and if it is actually required"; then, choosing the "keep VisionIAS only" option: "drop the mirror when internet archive ledger covers them. built it into the github actions".
**Found** (manifest on origin/main, 2026-11-11; local main was 7 commits behind): 5,508 files, 75.56 GB — NextIAS 36.7 GB, VisionIAS 14.5, ForumIAS 14.2, Vajiram 5.7, rest ~4.5; GS papers ~57 GB; median file 11 MB, 70 files over 50 MB;
103 byte-identical duplicates (1.65 GB). **All 5,508 origins up → R2 served nothing.** Wayback ledger covered 136 of them (1.7 GB). Could not list the bucket (no credentials), so objects outside the manifest are unchecked.
**Did.** DECISION-37 / INTENT-17: `mirror-pdfs.mjs release` (proof by CDX SHA-1 digest + playback; manifest saved before delete), `archived` status, `check` keeps probing archived files, `build.js` Archive fallback while the origin is down, INV-20/INV-23 updated,
`.github/workflows/release-r2.yml` (dry by default), "mirror" → "backup copy" in the public wording, docs. Branch `r2-release-to-wayback`.
**Verified.** Mock R2 + mock Archive: all ten cases in DECISION-37; one real file — the CDX digest equals the SHA-1 of the bytes we hold; `npm run check` 38/38; INV-23 fails on a deliberately wrong entry. **Not verified:** the workflow on GitHub, a real-bucket run, rate limits at scale.
**Needs Hashin.** Review/merge; dispatch "Release R2 copies the Internet Archive holds" (dry) and read the log; then `gh variable set RELEASE_ENABLED --body true`. The Archive ledger must grow first (160 of ~9,000 URLs) — little is releasable until it does.
**Not committed or pushed.**


## 2026-11-30 — R2 usage, and the release to the Internet Archive switched on
**Asked.** "See how much of R2 storage and remove data that is not required"; then "Yes, enable release".
**Found.** Bucket (read-only `mirror-usage.yml` run): 5,508 objects, 75.56 GB of the 100 GB cap (~$0.98/month), matching the manifest exactly (0 lost, 0 unrecorded objects). By release eligibility: VisionIAS 1,504 / 14.50 GB (kept for good);
Archive ledger `ok` 1,680 / 25.23 GB (releasable after proof); ledger failed 1,292 / 21.14 GB (1,045 of those are one night, 2026-11-14, "You need to be logged in to use Save Page Now" — retried after 7 days); not yet in the ledger 1,031 / 14.69 GB.
`release-r2.yml` had run nightly since ~11-22 but only dry (`RELEASE_ENABLED` never set); its 11-29 sample: 53 of 60 provable. 103 byte-identical copies under two URLs are stored twice (1.65 GB) — by design, one URL = one copy.
**Did.** `gh variable set RELEASE_ENABLED --body true`; dispatched one real run with `max` 20 (bot commit 6a52566). DECISION-37 amendment, MIRROR.md.
**Verified.** 19 released / 0.19 GB, 1 kept (different version in the Archive); bucket re-listed: 5,489 objects, 75.37 GB, 0 lost, 0 unrecorded; three released files play back `%PDF-` from the Archive and are 404 on R2. `npm run check` 38/38.
**Not verified.** A full nightly run (~1,500 files, real Archive rate limits). Expect ~22 GB freed over the next nights, then ~100+ files a night as the ledger grows. Docs change not committed (branch `r2-release-enabled`).

## 2026-11-30 — VisionIAS: no missing copies, but 409 links pointed at the wrong booklet
**Asked.** "Go through the Vision IAS toppers copy website and see if we can add more copies" (visionias.in/resources/toppers-answer-copy/, Chrome logged in).
**Found.** The page loads the same public `tac.json` as on 11-09 (4,027 rows, 1,525 with a file). 21 live files were not linked from any copy. The logged-in endpoint
(`resources.php?f=resources_data`) gives each row's original file name, on a private S3 bucket (403 — logging in does not bring back the ~2,500 "File unavailable" booklets).
Joined on `resource_id` it pairs exactly: all 21 were booklets we already hold under dead links, so **VisionIAS has nothing we lack**. It also showed DECISION-31's order-based pairing
was wrong: 262 copies opened another booklet of the same topper/paper, 147 opened a file belonging to another booklet, 185 dead links had a live file.
**Did.** DECISION-38: `tools/visionias-urls.mjs --exact` (authoritative) and 1:1-only inference otherwise; `tools/visionias-exact.js` (console snippet that saves the exact pairs);
map regenerated (1,523 pairs = every live file, 1,076 unchanged / 262 corrected / 147 removed / 185 added); `mirror-pdfs.mjs plan` refreshes `was`/topper/paper on reassigned files.
**Verified.** `node build.js && npm run check` 38/38. OCR content check: corrected pairs 12/14 match only the new file, 0 the old (2 unreadable); new pairs 10/10. Re-running the tool
without `--exact` leaves the map byte-identical. `plan` dry run against the new map: 428 owners updated, 166 old links added as `dead`, no `link-down` issues (old host is not in
`ISSUE_HOSTS`); the manifest was restored afterwards — the nightly run makes that change. No OCR text was read through a wrong pair (no VisionIAS OCR rows since the move; the 5 optional
copies OCR'd since are on confirmed pairs).
**Not done.** Not committed or pushed (branch `visionias-exact-urls`, cut from `r2-release-enabled` at 49dafec, so it carries that docs commit). Not checked on the live site.

## 2026-12-01 — Re-sweep of the other coaching sites: +1,280 copies
**Asked.** "Check other coaching sites for new copies."
**Found / did.** DECISION-39. Added (link-only): ForumIAS 499 (2015–2025 MGP copies from per-topper posts), Shankar IAS 472 (2020–24 GS/Essay/test copies + 59
Sociology), Shubhra Ranjan 168 (PSIR 2020–24, 15 Essay), Sleepy Classes 74 (Sociology, 9 toppers), Lukmaan IAS 54 (Drive folders, 42 toppers 2023–25; 19 of its
folders are empty and were skipped), Vishnu IAS 11 (2025 Anthropology), Level Up 2. Nothing new at VisionIAS, NextIAS (all 2,158 held), Vajiram (bucket renamed,
old links live), LotusArise, SuccessClap, DIAS, IAS Delhi (4 re-listed duplicates), IMS4Maths, Insights. Left out: state-PCS posts, 404s (ForumIAS 9, Shankar 23),
30 ForumIAS optional copies whose subject is not stated, 13 uncertain name collisions (CLAUDE.md open items), a Sleepy "Mains FLT-1" of unknown paper.
**Verified.** Build: 9,112 → 10,392 copies, 1,702 → 1,926 toppers; `npm run check` 38/38; every added file answered 200 + PDF (Drive folders/files not probed);
same-name-same-year AIR conflicts 13 before and after (none new). **Not verified:** the contents of individual PDFs (only names, sizes, and the publisher's own labels).
**Process note.** Another session had uncommitted work in the main checkout (app.js, build.js, optionals.json OCR questions…); my first edit landed there and was
removed exactly (my 328 appended entries, verified as the file's tail) before redoing the work in `.claude/worktrees/more-coaching-copies`. Not committed.

## 2026-12-01 — Optionals: Practice for every subject, OCR for every copy, syllabus topics (DECISION-40, INTENT-18)
**Asked.** Practice for all optionals; OCR covering them; topic links per question so a student picks a topic and compares toppers.
**Found.** Practice already took optional questions, but only by subject, and only subjects with OCR'd text. The nightly Gemini run had 0 units left
(queue drained). Gaps, from the real OCR cache (`ocr-cache` branch) against `optionals.json`: clustered optional members never get questions (emit
gives them only to the copy read) — ~200 copies; Mathematics/Statistics discarded at emit (51 records already had questions); ~70 optional booklets
read NONE on every top strip; 200+ dead VisionIAS links (Psychology: all 4) and 60 Drive folders (Lukmaan Pub Ad) — no file to read.
**Did.** DECISION-40: `data/syllabus-optionals.json` (13 subjects, Paper I/II, ~280 nodes; IFS reuses GS); `build.js` merges it, word-start matching and
`min` 3 for optionals, writes `data/topics.json`, `mathText()` for Maths; `ocr-pipeline.mjs` no clustering for optionals, `cleanNotationQuestion()`,
whole-page re-read of all-NONE optional booklets; `optionals.json` +1,390 questions (offline salvage/emit over the real cache); `app.js` Practice topic
picker + Optionals tab "Show" picker (topic → questions → toppers); INV-25, `topics` budget, `app.js` 29 → 30 KB; deploy excludes the new source file.
**Verified.** `npm run check` 40/40; INV-25 fails on a removed subject. Coverage 80–99 % per subject; hand-read samples, misfires fixed. Real browser
(local server, SW cleared): Optional → Mathematics → Complex analysis draws a question; Optionals tab Sociology → Caste system lists 100 questions, first
answered by 5 toppers with pages; its Practise button carries the topic; GS2 topics unchanged; `?syl=psir.nuclear` → 16 questions; 375 px dialog; no console errors.
**Not done / not verified.** The nightly Gemini run has not yet read the ~200 unclustered members or the whole-page retries — expect it over the next
1–2 nights after merge; not run against the real API here. Psychology and the Pub Ad Drive folders still have no questions (a folder needs listing
its files first — a separate job). Not committed or pushed (branch `optionals-practice-ocr-syllabus`). `data/syllabus.json` is still deployed for
old cached app.js; drop it from the deploy later.

## 2026-12-01 — OCR reads Google Drive folders (Lukmaan IAS)
**Asked.** "Make the OCR pipeline read Lukmaan Drive folders too" (after: will the new copies be OCR'd nightly? — yes, all but the 54 new Lukmaan folders).
**Did.** DECISION-41: `ocr-pipeline.mjs` — `resolve()` gives a folder a `gdrive-folder:<id>` fetch URL; `driveFolderPdf()` lists the folder's own PDFs, downloads each (usercontent,
`confirm=t`), joins them with `pdfunite`; folder page cap 400; Lukmaan added to known-scan sources; folders sorted after single booklets in the Gemini queue.
**Verified.** 6 real folders fetched + joined (16–344 pages), deep pages render with the printed question at the top; `plan`/`freepass`/`status`: 314 Lukmaan units now queued
for vision (were all skipped); `npm run check` 38/38; patch applies cleanly over the other session's `ocr-pipeline.mjs` changes. **Not verified:** a real Gemini call (no key locally).
**Not committed** (branch `ocr-drive-folders` in `.claude/worktrees/more-coaching-copies`).

## 2026-11-30 (cont.) — First full R2 release run
**Asked.** "Run it now" (the full release, after the nightly schedule had skipped 11-30); "check R2 usage after"; "log this in the session notes and commit".
**Did.** Dispatched `release-r2.yml` (`dry=false`, `max` 0), run 46486805866, 18:40 UTC, ~90 min; bot commit 8c0c7de (on main as ab4bffd). DECISION-37 amendment extended.
**Result.** 1,661 tried, **1,385 released (20.89 GB)**, 37 left for the next run. With the 20-file test: 1,404 archived / 21.08 GB. R2 **75.56 → 54.48 GB** (76 % → 54 % of the cap, ~$0.98 → ~$0.67/month), 4,104 objects.
Not released: 2,323 not in the Archive yet, 122 R2 read-back `fetch failed`, 46 captures did not play back, 39 different versions in the Archive, 32 no 200 capture, 1 publisher link not confirmed up. VisionIAS 1,504 / 14.5 GB kept by design.
**Verified.** `mirror-usage.yml` re-listing: 4,104 objects, 54.48 GB, 0 lost, 0 unrecorded. Four random released files: `%PDF-` from `web.archive.org/web/<wb>id_/…`, 404 on R2.
**Open.** The scheduled 11-30 release run never started (GitHub skipped it); watch that nightly runs keep coming. The 122 `fetch failed` R2 read-backs were not investigated — retried nightly; if they persist, look at the R2 read timeout.

## 2026-12-01 — Every free Gemini/Gemma model in the nightly OCR, benchmarked first (DECISION-42, INTENT-19)
**Asked.** Which Gemini models and keys the OCR uses, and every free-tier option; then "benchmark them" and, as copies were added, "integrate all models accordingly".
**Found.** One key (`GEMINI_API_KEY`, project "Topper's Copy" `gen-lang-client-0366269482`). The four-name rotation was two quotas (AI Studio → Rate limits, and
October run logs). Google's docs no longer print free limits; AI Studio does (read in Hashin's signed-in Chrome). Gemma 4's API ids: `gemma-4-26b-a4b-it`, `gemma-4-31b-it`.
**Did.** `ocr-pipeline.mjs`: `MODEL_LIMITS` + per-model pacer (rpm and tpm) + one `askModel()` shared by `gemini` and `bench` (thinking level low, thought parts
skipped, 4-minute timeout); `gemini --fallback`, `--minutes`; `bench --truth N` against typed questions, models running independently. `ocr-gemini.yml`:
`OCR_MODELS` / `OCR_FALLBACK`, `--minutes 300`, `--concurrency 12`, dropped the `requests` input.
**Verified.** Real bench (Hashin pasted the key into a hidden terminal prompt; it never reached the chat): table in DECISION-42. Mock Gemini endpoint (a
`--import` preload patching `fetch`, nothing test-only in the pipeline): per-model spacing, daily-429 drop, minute-429 back-off, thought parts filtered,
fallback only after main models are spent, time budget leaves unfinished booklets resumable. `npm run check` 40/40.
**Process note.** The first bench stalled: three models held requests silently and the bench waited for every model per batch — fixed (timeout, models
independent). That run spent part of Hydrogen's and 3.6 Flash's 20/day, which is why they answered only 7 and 9 of 15 batches.
**Not verified.** A real nightly run with the new set (first one after merge); Gemma's daily throughput is an estimate. Committed and pushed (branch
`ocr-all-models`, PR #36).

## 2026-12-01 — Optional Drive folders split into one copy per PDF
**Asked** (by the session doing DECISION-40, for Hashin): list each public Drive folder copy without credentials and, once Hashin approves the shape, replace it with one entry per PDF.
**Found.** `embeddedfolderview?id=<id>` lists a public folder with no login (file id, name, type). 67 optional folder copies on main (64 Lukmaan, 3 Sociology incl. one issue-#14
submission): 302 PDFs, 3 empty folders. No byte-identical files; rendering pages side by side found 3 re-uploads of one booklet under another name, and 5 test numbers sat twice
(other year / date / institute). Main moved during the session: DECISION-41 (PR #34) now OCRs a folder as one joined booklet — kept for the folders not split.
**Did.** DECISION-43: `tools/drive-folders.mjs` (dry by default; `--hash`, `--cache`, `--json`, `--write`); `optionals.json` 67 folder entries → 299 PDF entries, 3 skipped (SKIP),
3 empty folders removed, labels from covers (NOTE); CLAUDE.md shape row. Hashin approved: drop the re-uploads, label sittings by series year, remove empty folders, keep `folder`.
**Verified.** Every other entry byte-identical and in order (1,316); URLs unique; no folder left; a re-run adds nothing (303 already present or skipped); `node build.js && npm run check` 40/40.
The sub-folder rule caught a GS4 "ETHICS" folder that the first run had filed under Soham Shailendra.
**Not done.** Not committed or pushed (branch `claude/pensive-jennings-e688c4`, at origin/main ab4bffd). The 246 Lukmaan folder copies in `link-copies.json` (GS4/Essay/Other) are untouched.
D Kudiarasu keeps two folders (2020 AIR 676, 2021 AIR 604) whose test numbers overlap — different attempts, left as is.

## 2026-12-01 — GS/Essay Drive folders split into one copy per PDF (DECISION-44)
**Asked** (side session for Hashin): decide whether the 246 Lukmaan GS/Essay folder copies in `link-copies.json` should be split like DECISION-43's optionals; if yes, do it.
**Found.** 693 PDFs (9.0 GB, all hashed). Folders mix papers (essays in an Ethics folder, "Gs Test Copies" = GS1–4 by test, only the cover says which); Riddhima Shrivastava's
link is Chandrima Attri's folder; one Navneet Mann booklet in Pratyush Pandey's folder; "Aayush Gupta" AIR 74 and AIR 98 (2020) are two people (covers: AAYUSH / AYUSH); 11
toppers' folders linked twice with the same booklets re-uploaded (27 same-pages + 5 same-bytes); a test schedule and an essay-strategy note; 6 empty folders. No OCR rows for folders yet.
**Did.** `tools/drive-folders.mjs`: `--file data/link-copies.json` mode (per-file paper, `COVER` table of 137 cover reads, cross-folder byte dedupe, `WRONG`, `MOVE`, duplicate-only
folders removed, more label patterns, per-paper numbering). Hashin approved the dry run; `link-copies.json` 246 folders → 654 entries. CLAUDE.md shape row + folder notes; DECISION-44.
The branch also carries DECISION-43's commit 834a104 applied uncommitted (it was not on main); SESSIONS conflict resolved by keeping both entries.
**Verified.** Written file byte-identical to the reviewed dry run; every non-folder entry unchanged and in order (7,712); URLs unique; no folder URL left in any source file;
re-runs add nothing (link-copies 663 skipped, optionals 303); `node build.js && npm run check` 40/40; copies 10,624 → 11,032, toppers 1,927 (−Neeharika Tomar, +Ayush Gupta).
**Committed** as two commits (optionals split, then this) on `claude/serene-benz-be21c7`, rebased onto main after PR #36 took the number DECISION-42 — the
optionals split is DECISION-43, this DECISION-44. The OCR run that landed meanwhile (2c3790c) wrote no row for a folder URL and no question onto a folder entry.
**Not done.** Five booklets have no readable test number ("Test copy"). Pratyush Pandey's Lukmaan GS folder is gone
(its one file was Navneet Mann's).

## 2026-12-01 — Static topper pages show each copy's note
**Asked.** "Yes, add labels" — after the live check of the Drive-folder split (DECISION-43/44) showed `/topper/<slug>/` listing one topper's tests as identical rows ("Public Administration · Lukmaan IAS — Open copy" ×3).
**Did.** `build.js`: `noteLine(c)` puts the copy's `note` ("Test 4 · 2018 series", "VisionIAS answer booklet — Essay") as a muted line under the paper/subject on topper pages (GS and optional tables)
and under the topper on `optional/<subject>/` hubs; one `.note` rule in `MINI_CSS`. Question pages unchanged (a topper rarely answers one question twice). The app already showed notes.
**Verified.** `node build.js && npm run check` 40/40; `topper/abhilash-mishra/` shows Mock Test 4 / Test 11 / Test 5 / Test 7; `optional/public-administration/` shows Nupur Goel's seven tests incl. both Test 4 sittings; rendered page checked in a browser.
**Not done.** Not committed (branch `topper-page-labels`, worktree `.claude/worktrees/topper-page-labels`, off main 5caee84). Rows keep source order, not test-number order.

## 2026-12-01 — Submission issues #14 and #29 triaged; Utkarsh Dwivedi's PSIR marks added
**Asked.** Check the two "add a topper" issues, add what is missing, close them; then "add the 314 PSIR marks for Utkarsh Dwivedi".
**Found.** #14 (Rajeshwari, Sociology Drive folder) was already live, split into Tests 1/2/4/5 (DECISION-43). #29 (Utkarsh Dwivedi, PSIR Drive folder `1iuGzRTzPRo2mHKnFbraSKgzDDHaXhJ8d`):
its 3 PDFs are the same scans as the Shubhra Ranjan Crash Course Tests 2, 4, 5 already in `optionals.json`. All 52 pages match except the cover, which in the folder is
unredacted (email, mobile, roll number). Not added: duplicates, and they would publish personal details. Both issues closed with a comment.
**Did.** `toppers.overrides.json`: `"Utkarsh Dwivedi": {marks: {PSIR: 314}, sources: [issue #29]}`: the submitter's figure for his UPSC PSIR score. It goes in the override, not in
an `optionals.json` entry's `marks`, because that column means the score on that one test copy. Not marked `verified`: no marksheet seen.
**Verified.** `node build.js && npm run check` 40/40; `copies.json` has `marks: {PSIR: 314}`; `topper/utkarsh-dwivedi/` reads "marks — PSIR 314".

## 2026-12-02 — UPSC Mains previous-year questions: the PYQs tab, Practice from UPSC papers, 515 static pages (DECISION-46, INTENT-20)
**Asked.** "Take all previous year questions from [upsckata.com/pyq-mains/gs1] and add it to our website. Also include these questions in the practice a question option. Present a design to me before implementing."
After the design: "Yes, build it. Also, add IFos questions, create static seo pages as well, also optimise for load times and don't affect the overall performance of the website."
**Found.** upsckata publishes the data as `/data/mains-pyq/<subject>.json` (44 subjects, 24,607 questions, 2016–2026, each with its upsc.gov.in paper PDF) — no scraping of HTML needed. Only ~12 % of GS/Essay
PYQs already appear in our topper copies (most of our copies are test-series answers), so PYQs had to be a question bank of their own with topper answers as a bonus. Our keyword syllabus tagged only 46 % of GS1 PYQs; upsckata's section/topic tag covers ~100 %.
**Did.** `tools/pyq-fetch.mjs` → `data/pyq.json`; `build.js` 7c (`loadPyq`, `matchPyq`, `pyqTopics`, `writePyqData`, `writePyqPages`, sitemap, llms.txt, cross-links on `/question/`, `/paper/`, `/optional/`);
`assets/pyq.js` (lazy tab + Practice source) with a ~0.4 KB hook in `app.js`; `index.html` tab/toggle; `sw.js` cache-first for `data/pyq/*.json?v=`; INV-26 + two budgets; `deploy.yml` excludes the 8.8 MB source; docs.
The matcher was hand-read twice (385 → 335 pairs): wrong pairs from a swapped word ("Anger"/"Hatred"), a different formula under the same lead-in, a longer same-theme question — each closed by a rule (see DECISION-46 §5).
**Verified (2026-12-02).** `npm run check` 43/43. Against a build of `main` (`git archive` + `node build.js` in the scratchpad): all 38 `questions-*.json`, `ix/`, `ix-refs.json`, `copies.json` (ignoring the date) and `topics.json`
byte-identical; boot gzip +0.74 KB (index.html +318 B, app.js +419 B, of 433 KB). Real Chrome, phone slow-4G (1.6 Mbps/150 ms/4× CPU), 3 runs each, one build after the other: first 25 cards 2,649 → 2,651 ms, bytes 774 → 774 KB, TBT 116 → 116 ms;
`?q=ethics` complete 3,750 → 3,750 ms; repeat 702 → 731 ms. `tools/perf/pyq.cjs`: a plain visit requests no `pyq/` file and no `pyq.js`; the tab cold fetches `index.json` + `gs1.json`; a return visit with the HTTP cache cleared
reads `gs1.json` from the worker (0 network); Practice from UPSC papers draws a question; no console errors. Built-in browser: PYQs tab (filters, answers open to copies), Practice → UPSC papers → Optional → Sociology → 2023, the old `?practice=sociology` link
still opens topper-copy mode, 375 px layout (six tabs fit), static pages at 375 px.
**Not verified / known.** Not on the live site (not pushed). A first run of `perf/browser.cjs` with both builds overlapping gave noisy, non-comparable numbers — discarded; the sequential run above is the one to trust. upsckata's typing vs UPSC's
printed papers is only hand-sampled; 28 questions (of 24,607) carry a markdown table as pipe text — the paper link is the fallback. IFoS PYQs and optionals without OCR'd copies get no topper answers. An unmatched true pair is missed rather than risk a false one.
**Process note.** `main` already held DECISION-42–45 (OCR, Drive folders, AIR/year recovery), so this is DECISION-46; INTENT-20 may need renumbering if another branch took it. Built in worktree `.claude/worktrees/mains-pyq`, branch `mains-pyq`; the other session's uncommitted work in the main checkout was not touched. Not committed.

## 2026-12-01 — First nightly OCR run on the new models read; reset revival and timing lines (DECISION-42 amendment)
**Asked.** "Check the log after the next run", then "Yes, fix both" (the missed quota reset, and timing in the log).
**Found.** Run 46597017862 started 6 h late (07:16 UTC), before the Pacific reset, with all Gemini quotas spent; after the reset at 08:00 the dropped models stayed dropped.
`done. 1188 requests` (Gemma 26B 853, 31B 314, Gemini 21) · 130 units · time budget reached; job 306 of 350 min; bot commit f0b5466 (+1,570 questions, 1,458 from
Gemma-read booklets, mostly Lukmaan GS4) and a deploy. Gemma ~4 requests/min against ~10 estimated. The 08:20 run never started (GitHub skipped it).
**Did.** `ocr-pipeline.mjs gemini`: per-day 429 → `revive` at the next Pacific midnight, `dayStart` so the cap counts from the reset; "drained" logged once per model;
`timing` lines at the end. DECISION-42 amendment.
**Verified.** `nextPacificMidnight()` on PST, PDT and both 2026 DST-change nights; a mock run (fetch and `Date.now` patched: Flash-Lite spent, then the clock jumps
25 h) shows Flash-Lite dropped "until 08:02 UTC", Gemma carrying, then "Pacific day turned · back in use" and Flash-Lite taking the batches again; the timing lines count
the mock's timeout and network error. `node build.js && npm run check` 40/40.
**Not done.** No real run with these changes yet; the 16:40 UTC run (46695658857, old code) is the first with fresh Gemini quota and is still running.

## 2026-12-02 — Issue #2: 167 missing AIRs and 395 missing years recovered (DECISION-45)
**Asked.** "Look at issue #2 about missing AIRs", then "Yes, fix them".
**Found.** 226 toppers without an AIR and 462 without a year, mostly from `build.js` dropping data we hold: a link entry's AIR/year was discarded once OCR made its
PDF searchable (159 toppers, Tina Dabi among them), and `rank_N` hints were read from VisionIAS's new hash URLs instead of the old names.
**Did.** `build.js`: `loadSources()` returns `was`, and `buildCopies()` keeps the skipped entry's AIR/year (`sa`/`sy`, range-checked) and the old-name rank (`ro`). In
`buildToppers()` these fill only blanks, after DECISION-34's hint. Doc updates: DECISION-45 and one line in CLAUDE.md.
**Verified.** Diffed every topper against a build of main: AIR missing 226 → 59, year missing 462 → 67, 0 existing AIRs/years changed, 0 copy lists changed. The first
attempt changed 4 AIRs; the tier order and range check that fixed them are in DECISION-45. `npm run check` 40/40. Top new AIRs match known results.
**Not done.** The 59 left (9 conflicting names, the rest absent from our data) are for `tools/missing-air.mjs`; issue #2 stays open for them. Shipped as PR #40.

## 2026-12-01 (cont.) — Second OCR run failed at its end (exit 13); watchdog and keep-alive
**Asked.** Read the 16:40 run's log (it finished while PR #41 merged). **Found.** Gemini drained in 98 min as designed (20/day models by 17:18, Flash-Lites by 18:26), Gemma
read on; the Gemini pass then exited 13 at 21:51 with no `done.` line and "Validate, emit, commit, deploy" skipped, so nothing was committed (pages are in the cache).
Cause: `AbortSignal.timeout` timers are unref'd; with one request hung and all other workers done, the event loop emptied. 124 network errors, 29 timeouts, 17 failed batches.
**Did.** `ocr-pipeline.mjs gemini`: keep-alive interval, watchdog (+12 min after `--minutes`, `--grace`), per-worker "what am I waiting on" for its report, summary as a function;
`ocr-gemini.yml`: commit step `if: !cancelled()`. DECISION-42 amendment 2.
**Verified.** Mock with a hung request: old code exit 13 with the same "unsettled top-level await"; new code prints the watchdog report naming the stuck booklet, then the summary, exit 0.
**Not done.** Not tested on a real run. Why Gemma runs at ~4 requests/min is still open: this run's timing lines (from PR #41) will say.

## 2026-12-02 — First OCR run on the merged code read; page rendering no longer freezes the workers (DECISION-42 amendment 3)
**Asked.** "Check the log after the next run", then "Yes, fix both" (the render stall and the watchdog's stale list).
**Found.** Run 46820277935 succeeded: revival at 08:02:02, 1,414 requests, +349 booklets committed (run 2's included), deploy ran. Rendering took 233 of 300 min and
blocked every worker; Gemma had 970 HTTP 503 against 399 answers; 47 of the watchdog's 55 entries were failed downloads never removed; Gemma reads as well as Gemini.
**Did.** `ocr-pipeline.mjs`: `renderPageAsync` with a core-bound semaphore, pages of a request rendered in parallel; `busy.delete` in a `finally`; a body timeout in
`getPdf`; a `download failed` log line. DECISION-42 amendment 3.
**Verified.** Mock (24 booklets from a real 23-page PDF, 12 workers, fake 300 ms Gemini): old code 281 s, new code 80 s, both 96 requests / 24 units; median latency 10 s
→ 0 s. A mock with two 404 downloads and one hung request: the new watchdog lists only the hung job and logs both failed downloads. A stalled body (local server) is
aborted by the timer shape used. `node build.js && npm run check` 43/43.
**Not done.** Not seen on a real run. The ~47 Drive download failures have no reason yet; the new log line will give it.

## 2026-12-05 — Why R2 was not shrinking; Internet Archive queue reordered (DECISION-47)
**Asked.** "My R2 storage is not dipping despite the nightly runs — see why", then "implement all 3 fixes and verify them".
**Found.** Not a bug. The bucket equals the manifest (65.75 GB on 12-01, 0 lost, 0 unrecorded); release deletes 1.1–1.7 GB a night but only for files the ledger marks saved, and the Archive saves ~110
a night. The 12-01 re-sweep added 13.9 GB. Of 62.9 GB: 14.7 VisionIAS (kept), 2.7 releasable now, 19.8 failed on the Archive, 25.7 never tried. 46% of the queue (1,444 Drive, 1,136 VisionIAS) freed nothing.
**Did.** `tools/wayback-save.mjs`: tiered queue (R2-held first), "already captured N times today" = saved, daily-bandwidth answer stops the run unrecorded. `wayback.yml`: second run at 16:15 UTC.
DECISION-47, MIRROR.md, CLAUDE.md. Worked in a worktree off `main` (`.claude/worktrees/wayback-prioritise-r2`, branch `wayback-prioritise-r2`); the checkout on `search-server-prototype` was not touched.
**Verified.** Mock Save Page Now server, 16 checks pass; the same checks on the old script: 8 fail. Real data plan: 2,714 releasable first, 2,448 last. `node build.js && npm run check` 42/43: `BUDGET search index` (159.3 KB vs 150 KB gzip) fails identically on a clean `origin/main` build, so it was red before this work and is not touched here.
**Not done.** No real run: whether the second daily run helps or just hits the Archive's cap is for the first two days' logs. Nothing committed or pushed. Existing ledger failures keep their 7-day wait.

## 2026-12-04 — Second look at the Gemma limit: 503s no longer pay for a pacer slot (DECISION-42 amendment 4)
**Asked.** "Yes, test it" (not charging Gemma's 503s to our pacer), after the first run on PR #44 (46982580457).
**Found.** That run: 1,996 Gemma requests in 313 min (run 1: 1,167), rendering 70 min, no watchdog, commit 4cd30d1 + deploy; 20 `download failed (fetch failed)` after 3 s, all
on Shankar IAS's `iasparliament.in-maa-1.linodeobjects.com` (the host answers 200 from here: transient). Gemma ran 7.5 attempts/min per model = its 16k tokens/min pacing.
**Did.** `ocr-pipeline.mjs`: `slotCost()`, `refundSlot()` on HTTP 503. DECISION-42 amendment 4.
**Verified.** Mock (80 booklets, 12 workers, Gemma 26B+31B, 55% of attempts 503 after 1 s, 2,000 tokens each, 5 min): answers 27 → 46. Worst case (the mock counts every attempt,
503s too, against 16k tokens/min and answers 429): 18 → 31 answers, with 22 `429/min` retries; the mock starts both from the pacer's 7,000-token first guess, so the gain is partly that.
`node build.js && npm run check`: 42/43 — **BUDGET search index is red on main itself** (`data/ix-refs.json` 159.3 KB gzip against its 150 KB ceiling, 31,039 questions after the nightly OCR commits), unrelated to this change; raising the ceiling or slimming `ix-refs` is its own decision.
**Not done.** Not seen on a real run; whether Google counts 503s is the open question and the next Gemma-heavy run's `429/min` count answers it. Not committed.

## 2026-12-05 (cont.) — `BUDGET search index` red on main: ceiling 150 → 175 KB
**Asked.** "Fix BUDGET search index is failing on main (159.3 KB against a 150 KB limit)."
**Found.** Growth, not a regression: `data/ix-refs.json` 120 KB (11-05) → 159.3 KB; 116,745 answers, 31,039 questions, 7,895 copies. 57 KB is the copy-id hash table, 98 KB the rows.
**Tried.** Delta-coded rows: −5 KB (still ~155). Deduplicated rows: ~−3 KB. Both need `app.js` changes with `app.js` at 29.95/30 KB. Not worth it.
**Did.** `tools/check.mjs` ceiling 175 with the reasoning; DECISION-33 amendment (incl. when to split the file by part instead).
**Verified.** `node build.js && npm run check` 43/43 (was 42/43); INV-24 still passes, so the index itself is unchanged.
**Not done.** The 175 KB is measured + ~10%; the next re-sweep may need another look. A split by part is the real answer past ~200 KB.

## 2026-12-07 — Re-sweep: +117 copies (UnlockIAS archive, ForumIAS 2024–25 posts, SPM IAS, one Vajiram)
**Asked.** "find more copies to add to the website." / "Try again" (Vajiram had been answering 504).
**Found.** UnlockIAS: 133 pages, 822 distinct links, 668 files in its 2017–25 year folders; 610 candidates not held by URL; 213 alive and not a byte-size match. Of those, 102
turned out to be re-uploads with different bytes: 72 Vajiram files carrying hashes of URLs we hold, 13 Lukmaan ethics tests we hold by number, 29 VisionIAS / IAS Exam Portal
booklets (2018, Ashi Sharma, Vibhor Bhardwaj, Animesh Pradhan) we list already. ForumIAS posts since 2025-04: 49 unheld links, 12 dead (404), 1 byte-dup. SPM IAS Academy
(`spmiasacademy.com/upsc-topper-answer-copies/`, new source): 7 copies. Vajiram toppers page (now 200): 1 new (Shakti Dubey, Sure Shot T-12).
Nothing new: Drishti (62/62), Insights (30/30), Vajiram (276/276), LotusArise, Level Up (5 byte-dups), Shankar IAS 2025 (empty list). Gone: PW OnlyIAS, APTI PLUS / IAS Gyan
(all 404), Edukemy (404), and the IAS Exam Portal S3 bucket (403 for every file, including the ones we list).
**Did.** `data/link-copies.json` +88 (UnlockIAS 73, ForumIAS 7, SPM IAS 7, Vajiram 1), `data/optionals.json` +29 (ForumIAS 2025 optionals 25 with subject from its
2025 toppers page, UnlockIAS 4). DECISION-39 amendment (re-uploads that change bytes; a new name with an existing AIR/year is that topper).
**Held out (need Hashin).** Himanshu 209/2024 (ForumIAS; a different Himanshu is 779/2023), Rahul Shekhar 75/2025 and Hardik Garg 81/2025 (UnlockIAS full sets; ours are
46/2024 and 181/2024), Utkarsh Ujjwal's 7 Abhyaas / Forum Simulation copies (2022; may repeat his VisionIAS/ForumIAS ones), Akarsh Soni's 4 files (prelims notes, not copies).
**Verified.** Every added URL answered 200 with a PDF; none is held by URL; none shares a byte size with any held copy (sizes for all 6,742 mirrored + 1,543 held Drive files)
or with another added one. Same-year AIR clashes unchanged. `node build.js && npm run check` 43/43; 11,149 copies, 1,952 toppers (was 11,032 / 1,926).
**Not done.** Nothing committed. The new copies are link-only until the nightly OCR reads them.

## 2026-12-08 — The 2026-12-07 hold-outs, decided: +9 copies, one misspelt topper fixed
**Asked.** Hashin, on the four hold-outs from the 12-07 re-sweep: Himanshu 209/2024 and Rahul Shekhar 75/2025 are different people from ours, Hardik Garg 81/2025 is
the same person as our 181/2024, and Utkarsh Ujjwal's 7 practice tests should be compared with what we list before adding any.
**Did.** `data/link-copies.json` +9: `Himanshu (AIR 209)` (ForumIAS MGP), `Rahul Shekhar (AIR 75)` (UnlockIAS full set), Hardik Garg (UnlockIAS full set, his page),
Utkarsh Ujjwal 6. DECISION-22 tags + `data/toppers.overrides.json` entries for both tagged names.
**Found.** The AIR check showed 75/2025 already on the site as "Rahul Sehkhar" (one VisionIAS GS4 booklet, file `…rahul_shekhar_rank_75.pdf`, stored with `air: 4513`,
the booklet number, plus 17 OCR'd rows). Renamed both to `Rahul Shekhar (AIR 75)`, AIR set to 75. That page now has 2 copies; Rahul Shekhar 46/2024 keeps his 15.
Utkarsh Ujjwal: page counts + page images of all 13 PDFs. ForumIAS simulation GS1–3 (54 pp each) differ from our ForumIAS MGP copy 1 (54 pp) on every page checked.
VisionIAS Abhyaas GS1–3 are tests 2217–2219, which we don't hold. Abhyaas GS4 is test 2220, the same as our dead VisionIAS link `a2ffd-389463_2220…`, so it was left out.
**Not fixed (found in passing).** Two VisionIAS entries of Utkarsh Ujjwal, `863ea-389463_1405` (GS1) and `8c4ef-389463_1405` (GS4), map to two new-host URLs that
serve byte-identical files (52 pages, a GS paper): one copy listed twice, once under the wrong paper.
**Verified.** All 9 URLs answer 200 with a PDF, none held, none a byte-size match. `node build.js && npm run check` 43/43; 11,158 copies, 1,953 toppers; same-year
AIR clashes back to the count before this change.

## 2026-12-08 — OCR gaps: which copies are not fully read, and why (DECISION-48)
**Asked.** ForumIAS's Anurag Singh Anthropology copy (question paper printed on page 1, handwritten answers after) showed one partial question. Check whether
such copies are covered, list every copy whose questions are not fully extracted, and record it so later OCR runs and algorithms can target them.
**Found** (from the `ocr-cache` tarball of run 47994132087, 8,403 records, 378,706 raw pages). That copy: `gemma-4-26b-a4b-it` returned an unclosed JSON array for
pages 1–6; `askModel()` could not parse it, so `gemini` stored the reply as page 1 and `''` for pages 2–6, all marked read. The 38 % strip would have shown only Q1
anyway. Corpus-wide: 16,142 pages in 1,352 booklets marked read with no answer; 2,379 pages lost to 5-for-6 short replies (page anchors may be one off);
`validate` withholds 214 read questions (24 copies) because an empty sibling read "disagrees"; 967 copies with a printed question-paper page (Essay 551, GS4 247,
Optional 62); 1,592 copies never read (558 of them with a read sibling of the same test).
**Did** (branch `ocr-gaps`, worktree `.claude/worktrees/ocr-gaps`, off `main` at fb5acae). `ocr-pipeline.mjs`: `gaps` command + `GAP_REASONS`, `redo --gaps R`.
`ocr-gemini.yml` runs `gaps` after `yield` and commits `ocr-gaps.json`; `deploy.yml` excludes it. `docs/OCR-GAPS.md` (reasons, snapshot, worked example, detection
limits, suggested order). `ocr-gaps.json` generated: 10,098 OCR-dependent copies, 6,650 incomplete.
**Verified.** Hand-checked samples of every reason against the raw text. The question-paper detector was tightened twice, after numbered points in
handwritten GS4 answers produced false hits. `validate` reproduced offline (`plan` + `validate`): 34 flagged clusters, all because one member read 0.
`redo --gaps read-not-published --dry` lists the expected copies.
**Not done.** No pipeline fix (asked for the record first). Recall of the question-paper detector is limited (see the doc). Nothing committed.

## 2026-12-08 — One Utkarsh Ujjwal booklet listed twice, both times under the wrong paper

**Did.** Fixed the duplicate found in passing in the hold-outs session above. VisionIAS test 1405 (`863ea-…` and `8c4ef-389463_1405_utkarsh-ujjwal_rank-68.pdf`)
was listed twice, as GS1 and as GS4. Both new-host files have the same sha256 (`d217befc…`, 13,997,390 bytes, per `data/pdf-mirror.json`). Its questions are economy
(microcredit, power distribution, gender budgeting, corporate bonds, disinvestment, gig workers), which is GS3. Kept `863ea` (20 OCR rows), relabelled it GS3 with the
standard VisionIAS GS3 note, and set its 20 OCR rows to GS3. Dropped `8c4ef` and its 18 OCR rows (a subset of the same questions).
**Left alone.** `data/pdf-mirror.json` keeps its records of both new-host URLs. `plan` never deletes an entry, so the dropped one's R2 object (~14 MB) stays, unused.
**Verified.** `node build.js && npm run check` 43/43. 11,157 copies (−1). Utkarsh Ujjwal has 20 copies, the kept booklet shows as GS3 with 20 questions.

## 2026-12-08 — OCR pipeline repairs its own gaps (DECISION-49)
**Asked.** "start on the pipeline fixes in OCR-GAPS.md" (items 1–3 of its suggested order; item 4 is a policy call).
**Did** (branch `ocr-repair`, off `main` at d79bb15). `ocr-pipeline.mjs`: `replyStrings()` lenient reply parse; `gemini` splits a request whose reply
does not give one answer per image (halves, down to single pages) and never marks an unanswered page read; on load, a finished record is repaired once:
its lost/short/unparsed 6-page requests are re-read (new answers replace the old read of those pages), then question-paper and cut pages are read
whole (`WHOLE_PAGE_PROMPT`, ≥ 220 dpi, `graw/<sha>_w<p>.txt`), and unread pages get two retries. `<<CUT>>` stitches only onto the next page.
`readDamage()`/`rawPageKind()` moved out of `gaps` and shared. `validate` ignores empty reads. `emit` runs `cleanDebris()`. `GEMINI_API_BASE`
env overrides the endpoint (for a mock).
**Verified.** `gaps` output unchanged by the refactor (counts differ from the committed file only through data merged since). `validate` on the
2026-12-08 cache: 34 flagged clusters → 1 (a real disagreement, one question each). `cleanDebris` on today's published data: 40 broken entries →
70 clean questions, page anchors spread over the reply's pages; a GS4 "what do these quotations mean" question with an empty `" , "` is left
alone (an earlier, looser match cut it). Mock API, Anurag Singh Anthropology booklet: run 1 repaired requests 1–6 and 25–30 (a truncated
6-page reply split 3+3, a short 3-page reply split 2+1, an empty single page left unread); run 2 retried that page and read page 1 whole (3
questions); run 3 queued nothing. Dry count on the cache: first runs queue ~2,270 booklets / 27.7k pages (~4,600 requests) + ~860 / 1,710
whole pages (~570 requests). `node build.js && npm run check` 43/43.
**Not done.** No run against the real API. The whole-page prompt is untested on real question papers, so check the first night's `_w` reads.
Item 4 needs Hashin.

## 2026-12-12 — The OCR step reads every copy of a shared test (DECISION-50)
**Asked.** "read cluster members too" (the alternative to borrowing a sibling's questions, OCR-GAPS.md item 4).
**Did** (branch `ocr-members`, off `main` at 2fecd0d). `ocr-pipeline.mjs`: `plan` writes one unit per copy (`test`, `rank` keep the grouping); `gemini` sorts
rank > 0 units after repairs and Drive folders last; the record carries `test`; `validate` compares reads per test and flags the outlying *reads*, `emit` withholds those
urls only; `gaps` finds a read sibling by `test`. Docs: DECISION-50, OCR-GAPS item 4, INTENT-21, CLAUDE.md.
**Verified.** `plan` on the cache: 2,617 clusters → 4,026 units (1,482 with rank > 0: NextIAS 770, VisionIAS 694, Vajiram 18). `validate` on the cache: 0 agree · 1 disagree · 34 single ·
202 empty (the same single disagreement as before). Mock API with two copies of one test: both read (51 and 53 questions), each record has its own key and `test`.
**Not done.** No run against the real API. `freepass` will now download ~1,480 more PDFs. `validate` has not seen real agreeing pairs yet; check the first night's flags.

## 2026-12-12 — SEO and llms.txt refresh; why Google web results lag the AI answers (DECISION-52, INV-27)
**Asked.** Update SEO and llms.txt, find what else aids distribution. Mid-turn: the site is absent from incognito Google results but tops Google's AI output — keep LLM visibility, audit properly.
**Found.** Live site crawlable (all 200, no noindex, robots allows all, 12,616 question URLs in the live sitemap). `WebSearch` (US-only, not Google) found no page of the domain — weak evidence, not
proof of non-indexing. Structural: hubs had zero inbound links; 300-question hub cap; topper → question links absent; llms.txt and JSON-LD quoted GS/Essay-only counts (87,700 / 5,760 / 1,346) while the
home meta says 95,000+ / 10,000+; Dataset licence pointed at the MIT file; every sitemap URL had `lastmod` = build date.
**Did.** DECISION-52 items 1–8. Home → hub → page → question is now ≤ 3 clicks for all 9,502 indexable question pages (BFS over the generated HTML: 9,502 reachable, depth 2: 2,178, depth 3: 7,324; before: 0
from the home page). `npm run check` 41/41; INV-27 fails when a hub page is deleted (mutation tested). Home footer rendered in the browser pane; JSON-LD parses on every page type.
**Not done / not verified.** Nothing committed or pushed — the branch `wiki` also carries another session's uncommitted work (search-server prototype in `build.js`/`app.js`, `worker/`); my edits sit
beside it. Google behaviour is not measurable from here: needs Search Console (Pages report, sitemap status, URL Inspection on a topper and a question page). 15 optional-only topper pages are
still reachable only from the sitemap. Left for Hashin: Search Console + Bing Webmaster verification, IndexNow, interview pages (DECISION-19), optional topic hubs.

## 2026-12-12 (cont.) — Interview pages, optional topic pages, orphan toppers, llms.txt counts (DECISION-53, INV-27)
**Asked.** Verify llms.txt counts (and say whether correcting could cost AI-answer visibility); explain Bing Webmaster Tools and IndexNow; add interview pages to the sitemap; build optional topic pages; link the 15 orphan optional toppers.
**Found.** llms.txt matched the data except toppers: 1,927 counted the `Unknown` bucket (real: 1,926 = `toppers.csv`, topper pages); and 95,208 is question *entries* (23,690 distinct). The 15 orphans were all Sociology-only; the Sociology hub showed 400 of 522 rows.
**Did.** DECISION-53 items 1–5. Interview: 3,863 pages + 33 hubs + `sitemap-interviews.xml` (3,896 URLs). Optional: ~200 topic pages. `copies.json` stats now 1,926 / 1,345 (GS searchable). INV-27 extended (mutation-tested: hiding `interviews/` fails it).
**Verified.** `npm run check` 41/41; BFS from the home page over the generated HTML reaches all 9,502 question pages and all 1,926 topper pages (0 orphans), 0 dead links; JSON-LD parses on every new page type.
**Not done / not verified.** Nothing committed or pushed; the `wiki` branch still carries the other session's prototype. Deploy size grows ~46 MB (interviews) — `_site` size on the next real deploy not measured. Whether the engines index the new pages is only knowable from Search Console / Bing after deploy.

## 2026-12-12 (cont.) — IndexNow (DECISION-54)

**Did.** Key file at the root, `tools/indexnow.mjs` (snapshot / diff / submit), and in `deploy.yml` a snapshot step, a diff step
and an `indexnow` job after the deploy, with an `indexnow_all` dispatch input.

**Verified.** 9 cases against a mock site and endpoint (diff, batching by 10,000, dry run, 429, wrong live key, no snapshot).
Against production, read-only: 19,271 live URLs, 0 changed by a build of `main`; the deploy rsync stages the key file.

**Not verified.** No request has reached api.indexnow.org, and the workflow has not run on GitHub. After the merge, run it once
with `indexnow_all=true` and read the `indexnow` job's log for a 200 or 202.

## 2026-12-12 — PR automation: `ci.yml`, PR template, Dependabot, advisory check in the deploy
**Asked.** "See if any PRs. We have any automated checks for PRs, and if not, create everything that is required."
**Found.** No open PRs. No workflow ran on `pull_request` — `deploy.yml` fires only on push to `main`, and neither it nor the bots (`moderate`, `ocr*`) ran `npm run check`, only `node build.js`. `main` has no
branch protection or ruleset. The repo's plan rejects ruleset `enforcement: evaluate` (Enterprise only), so a required-check rule can only be created active.
**Did.** `.github/workflows/ci.yml` (PR, push to `main`, manual): `build` = `node build.js` + `npm run check` (tail in the job summary, log kept on failure); `syntax` = `node --check` on every tracked
`.js/.mjs/.cjs` + `JSON.parse` on every tracked `.json`; `workflows` = every `.github/**/*.yml` parses. `.github/pull_request_template.md` (the session protocol as a checklist). `.github/dependabot.yml`
(weekly, grouped: github-actions + npm). `deploy.yml` runs `npm run check` as an **advisory** step — a failure writes a warning annotation and a job summary and the deploy continues (Hashin chose this over no
gate and a hard gate: a bot data commit can push a shard past its gzip ceiling with nobody watching, and a hard gate would freeze the site until someone raised it; PRs are the gated path). No ADR number taken
— the rationale is here and in the step's comment.
**Verified.** On a clean checkout of `origin/main` (2fecd0d): build ok, `npm run check` 43/43, syntax / JSON / YAML steps pass, and the advisory step's shell was run for a pass and a forced failure (warning
printed, exit 0). The workflows themselves have not run on GitHub until this PR does.
**Not done.** No ruleset: required checks must exist on GitHub first, and the bots push straight to `main` (`moderate`, `ocr-gemini`, `ocr`, `mirror-pdfs`, `release-r2`, `update-hero`, `wayback`) — an active rule
could reject them, so test one bot push right after creating it (`gh api repos/hashin/topperscopy/rulesets`, delete to undo). Branch protection / required reviews are left to Hashin.

## 2026-12-12 — Per-copy question files finished on current `main` (DECISION-55, INV-28)
**Asked.** "Tell me what is left" of the uncommitted work, and finish what can be finished.
**Found.** The SEO and wiki work was already merged; only the 2026-12-01 search prototype (branch `search-server-prototype`, never committed) was left. Its draft ADR was
numbered 42, which `main` has since used.
**Did** (branch `per-copy-files`). Ported `build.js`/`app.js` changes onto `main`; added its pre-merge items — `copy file` budget, `INV-28`, `sw.js` cache-first and pruning
for `data/c/`, removed the dead `low` queue flag and the unused `SEARCH_API` hook (the Worker code is left out; it stays in the maintainer's main checkout, uncommitted).
**Verified.** `npm run check` 46/46; INV-28 fails on a tampered file. A/B against `main` in Chrome (table in DECISION-55): same results and card rows, mostly ~4–10 s faster.
With the service worker: 25 files cached, all replaced after a `copyV` change, offline search still renders, no page errors. With `data/c/` missing, cards fall back to the shards.
**Not done.** Not measured on a real phone or the live site. The Questions view, Practice and Optionals tab were not re-tested by hand (they read the shards, unchanged).

## 2026-12-12 — Home page meta description under 160 characters
**Asked.** Shorten it: Bing Webmaster Tools' URL Inspection flagged "Meta Description too long or too short" (244 characters).
**Did.** `build.js` `META` block and the matching line in `index.html`: now 143 characters, same three counts (questions, copies, transcripts). `og:` and `twitter:` descriptions unchanged.
**Verified.** `node build.js` ok, `npm run check` 46/46, the built tag measures 143. Not yet re-inspected in Bing (needs a deploy and a recrawl).

## 2026-12-12 — Node 20 → 26, with the dependency and action upgrades (DECISION-56)
**Asked.** Test Dependabot PRs 60 and 61; then "upgrade everything to the latest Node … complete the work, testing etc. so that we can deploy
it without breaking the system".
**Did** (branch `node-26`). Node 26 in all ten workflows and `setup-ocr-vm.sh`; applied PR 60 and PR 61; added the `deps` CI job and
`tools/deps-smoke.mjs`; updated four wiki lines that named Node 20.
**Verified.** `node build.js` byte-identical on Node 20 and 26; `npm run check` 46/46; old-vs-new comparison in DECISION-56. The smoke script
passes on both real stacks and fails on `pdfjs-dist` 6 + Node 20. All workflow YAML parses.
**Not tested.** Nothing ran on a GitHub runner or against a real service: the actions `upload-pages-artifact` v5, `deploy-pages` v5,
`download-artifact` v8, `upload-artifact` v7 and `cache` v6; Linux builds of `sharp` and `pdfjs-dist` (the `deps` job does this on the PR);
real R2, Internet Archive and Gemini credentials; `setup-ocr-vm.sh` (needs an Ubuntu box). `upload-pages-artifact` v4+ omits dot-files, so
`/.claude/launch.json` and `/.nojekyll` will stop being served; neither is needed.
**Mistake to remember.** `tools/mirror-pdfs.mjs` has its manifest path fixed (`MIRROR_MANIFEST` is read by `wayback-save.mjs` only). A first mock
run therefore worked from the real manifest and its `check` probed real publisher links for a few minutes (8-byte reads, written only to a
scratch copy). The harness now refuses any non-local `fetch`.
**After merge.** Watch the deploy; dispatch "R2 monthly check" (read-only, real R2 keys); read the next "OCR — Gemini vision pass" log.

## 2026-12-12 — PR 63's `build` red: `BUDGET search index`, ceiling 175 → 200 KB
**Found.** CI builds the branch merged with `main`; `main` alone is 45/46 (175.8 KB against 175) on Node 20 and on Node 26, so the Node
upgrade is not the cause. The OCR commit 3434aa6 added 338 copies and 4,598 answers (+5.1 KB).
**Did.** `tools/check.mjs` ceiling 200 with the reason; DECISION-33 amendment.
**Superseded before it merged.** PR 66 (DECISION-57) split the table and replaced that budget, so the raise and its amendment
were dropped when `main` was merged into the branch.

## 2026-12-12 — Question → copies table split by paper (DECISION-57)
**Asked.** Split `data/ix-refs.json` so a search reads only the parts it needs.
**Found.** `main` (3434aa6) was already red before any change: `BUDGET search index` 176.4 KB against 175. PR 63, which raises it to 200,
was still open, so this branch starts from `main` and replaces that budget line; merging PR 63 first leaves a small conflict there.
**Did** (branch `split-search-index`). `ix-head.json` + `ix/rows_<paper>.json`; `app.js` +117 bytes gzip (29.9 of 30 KB); `sw.js` sends a
forced re-fetch of the old name to the network; `INV-24` and budgets updated; `sizes.mjs`, README, CLAUDE.md, wiki.
**Verified.** `npm run check` 47/47. Full ranking identical to `main` on 358 queries; same cards and rows on screen; bytes, timings,
costs and the deploy transition are in DECISION-57.
**Not done.** Not measured on a phone, on HTTP/2 or on the live site.
**Seen, not touched.** `data/ix/co.json` is at 51 of its 60 KB bucket budget and grows with the corpus. In `app.js`, if the re-fetched
head still carries the old stamp, `ixStale()` leaves the bucket's load memoised and the search stays on "Searching…" (present on `main`).

## 2026-12-12 — Wiki budget list still named the old search index budget
**Did** (branch `wiki-search-budgets`). `wiki/Quality-Gates.md`: `search index 150 KB` → `index head` 12 and `index rows` 80 (missed in PR 66); added the
`copy file`, `pyq.js` and `PYQ subject` budgets the list left out. Docs only.

## 2026-12-12 (cont.) — Analytics: tag static pages, stop counting localhost (DECISION-58, INV-29)
**Asked.** Do GitHub Actions or any backend affect the Analytics numbers? Then "Yes, fix both", and check the effect on performance.
**Found.** No job adds hits. Static pages had no tag; localhost was not excluded. On the live site the first search of a visit also sends an automatic `page_view` (GA's "browser history events" setting).
**Did.** DECISION-58. Edited `index.html`, `build.js`, `tools/check.mjs` and the docs.
**Verified.** 29,699 static pages tagged, 1,459 redirect stubs untagged. Real Chrome, collection hosts blocked: `localhost`/`127.0.0.1` never request `gtag.js`; the live hostname (mapped to a local server) does.
A/B on four static pages (slow 4G, 4× CPU, median of 5, measured on the older `seo-distribution` build): load and LCP differences go both ways
(noise); tagged pages fetch +182 KB and add one 95–115 ms task, 3 s after load.
**Not done / not verified.** Built on `origin/main` (branch `analytics-static-pages`). After rebasing onto DECISION-57, `npm run check` 48/48. Hits reaching GA can only be confirmed in Realtime after a deploy. The
history-events setting is Hashin's to turn off in GA.

## 2026-12-13 — Issue #65 "[link down] Utkarsh Ujjwal — GS4 (VisionIAS)": a false alarm from the issue bot
**Asked.** "Fix this issue: [link down] Utkarsh Ujjwal — GS4 (VisionIAS) #65".
**Found.** Not a dead link. `8c4ef-389463_1405` is the duplicate dropped on 2026-12-08; on 2026-12-12 its manifest line was set to `gone` (92b16a9, per MIRROR.md). The nightly `issues` step
treated every VisionIAS `gone` line as a refused file and opened #65 (hidden marker `9425f8eef7e654c2` = sha1 of the URL, reproduced locally). Its URL is not in `copies.json`; the kept sibling is.
It was the only `gone` VisionIAS line and the only open `link-down` issue.
**Did** (branch `claude/wizardly-fermi-416jx7`). `tools/mirror-pdfs.mjs issues`: skips entries not on the site and closes an open issue for one as `not_planned` ("no longer on the site"). DECISION-35
amendment, MIRROR.md (two bullets).
**Verified.** Real manifest, dry run: old code 1 issue to open (#65's marker), new code 0, 1 skipped. Mock GitHub API, 11 assertions: live `gone`/`down` still open issues; off-site `gone` opens none;
#65-shaped issue and an off-site "up" one close as `not_planned`; a live link that is back still closes as `completed` with the old comment; no or R2-built `copies.json` falls back to the old behaviour with a
message. `node build.js && npm run check` 48/48 before and after.
**Not done / not verified.** #65 is still open: the nightly run closes it on its own once this is on `main` (or close it by hand now — nothing will reopen it after the fix). No real GitHub run of the new code.

## 2026-12-13 — Issue #64 "[fix] Sociology — Examine Max Weber's method of maintaining objectivity…": a 45-page copy shows 2 questions (DECISION-59)
**Asked.** "Fix this issue: … #64" (only 2 questions listed for Rajeshwari's Sociology copy; "some of the questions are handwritten"). Later: "Unblock drive.google.com".
**Found.** Rajeshwari, AIR 2 / 2025, Level Up IAS Sociology "Test 1"; Tests 2, 4, 5 in the same folder show 16–17 questions. The raw OCR text said `NONE` on 43 of 45 pages.
First guess (printed questions lower than the 38 % strip) was wrong: with the PDF open (it needed `drive.google.com` and `drive.usercontent.google.com`, both added to the
Default environment's allowlist), every question is handwritten at the top of its first answer page, and the prompt ignores handwriting.
**Did** (branch `claude/affectionate-edison-ceutke`). Typed in the 19 questions with their words/marks from the page images (`data/optionals.json`, `manual: true`);
`ocr-pipeline.mjs emit` keeps `manual` questions when it replaces a repaired read or runs with `--force`. DECISION-59, OCR-GAPS item 5.
**Verified.** Real `emit` on the 2026-12-13 `ocr-cache` record: old code leaves this copy with 2 questions, new code with 19. `node build.js && npm run check` 53/53.
**Withdrawn.** A whole-page re-read rule for booklets with questions on ≤ 10 % of pages (33 booklets, ~525 requests) that I wrote first: it would not have helped this copy and
nothing shows it helps the others. Its first version also listed the 422k-file `graw/` directory once per booklet and took minutes — a trap for anything that touches `graw/`.
**Not done / not verified.** Handwriting was read by eye from 110-dpi crops; a word or two (e.g. "epochs of modernity", "In what way biographies could be used…") could be off by a letter.
A handwriting-aware OCR prompt is not written (needs the Gemini key). The other 32 booklets that look alike were not looked at. No real Gemini or nightly run.

## 2026-12-13 — A queued OCR run starts from the latest `main`
**Found.** OCR run 48952150674 was queued at 08:25 behind another run, checked out the commit `main` had then, and its
`git pull --rebase` hit a conflict: the commit failed. The Gemini step and both cache saves had succeeded. Not caused by the Node upgrade (Node 20).
**Did.** `ocr-gemini.yml` checks out `ref: main`, as `wayback.yml` and `release-r2.yml` already do.
**Not done.** Only the queued-run case. A commit to the same files by another job *during* a run (an approved submission into
`optionals.json`) can still conflict. `mirror-pdfs.yml`, `ocr.yml`, `moderate.yml` and `update-hero.yml` have no `ref: main`.

## 2026-12-13 — The nightly mirror also starts from the latest `main`
**Asked.** Add the OCR fix (PR 71) to `mirror-pdfs.yml`.
**Why.** It shares the `mirror-pdfs` queue with `release-r2.yml`, so it can wait behind it and then work from a stale `data/pdf-mirror.json`.
Not seen to happen.
**Did.** `ref: main` on its checkout. `moderate.yml`, `ocr.yml` and `update-hero.yml` are unchanged.

## 2026-12-13 — The other 32 booklets of #64; typed question papers read whole
**Asked.** "Look at the other 32 booklets", then "start with the text-layer read and record the findings".
**Found.** The 33 low-yield optional booklets have six causes (table in `docs/OCR-GAPS.md`): 14 handwritten headings, 8 printed paper on photographed inserts,
4 typed paper in the text layer, 1 poppler-blank, 3 no question text, 2 already fine/false, 1 slip below the strip. Needed `drive.google.com`, `drive.usercontent.google.com`
and six publisher hosts on the Default environment's allowlist (the user approved; they persist for later sessions). Wrong data live: Sanjeev Kumar's 2 "questions" are answer lines.
**Did.** `paperQuestions()` + `cleanPaperQuestion()` + `paperStale()` + `textpaper` in `ocr-pipeline.mjs` (DECISION-60): the four ForumIAS booklets give 28/28/27/28 questions
(were 2/3/1/3 stored). `freepass` re-reads stale cached hits from the file (no API); `emit` lets a paper read replace the old short read.
**Verified.** `textpaper` on all 32 PDFs: only the four match. 12 ForumIAS scans: 0 free-pass hits. Mock cache → `freepass` re-read (13/16/17/7 → 28 each) → `emit`: the four booklets 2/3/1/3 → 28/28/27/28
(+102 questions in `data/optionals.json`). `node build.js && npm run check` 48/48; dataset 135,752 → 135,854.
**Not done / not verified.** No real nightly run; how many other cached hits are `paperStale` is unknown until it runs. Rows 1, 2, 4, 5, 7 of the OCR-GAPS table are open. Sanjeev Kumar's two wrong rows are not removed.

## 2026-12-13 — Search could stay on "Searching…" after a build mismatch (DECISION-57 amendment)
**Asked.** Fix the stuck search noted on 2026-12-12.
**Found.** Reproduced on `main` in real Chrome with one bucket or table stamped as another build: four cases hang. With the service worker a
reload did not clear it either (the wrong file stays cached under `?v=`), contrary to what the note said.
**Did** (branch `search-stale-hang`). `app.js`: `ixStale()` forgets all `data/ix` downloads, the retry is a reload fetch. `sw.js`: that reload
skips the cached `data/ix/` copy, falls back to it offline. `VERSION` not bumped.
**Verified.** Every mismatch case ends in results or "unavailable"; a reload recovers once the server is right; offline search works, also in a
session that healed a shard. `npm run check` passes. CI (Node 26, another zlib) evidently compresses `app.js` to some 40–55 bytes more than Node 24 here: a first push at 30,683 failed the budget there; comments trimmed to 30,614 (`main` 30,613).
**Not done.** Not tested on a phone or the live site.

## 2026-12-13 — Sanjeev Kumar's two wrong questions, and a denylist that sticks
**Asked.** "Fix the two wrong Sanjeev Kumar questions" (the rows DECISION-60 / `OCR-GAPS.md` row 5 named as live wrong data).
**Found.** NextIAS PSIR `…PSIR-T2-SANJEEV-KUMAR-R583…pdf` (note "Psir Test 4") stored two `salvaged` rows, p45 "7(b). The current global order is in flux. RD Kaplan noted…"
and p48 "7(c). MK Gandhi defined democracy…": the opening sentences of the candidate's answers, not questions. Deleting them from `data/optionals.json` alone would not stick: `emit` merges
the OCR record's questions back in on every run (tested on the real cached record: without a guard the two rows came straight back).
**Did.** Removed the two rows. Put `<pdf url>#page=45` / `#page=48` in `data/questions.exclude.json` `urls` (the form the file already documents), and made both readers of an optional copy's
questions honour it: `build.js` `loadSources()` and `ocr-pipeline.mjs emit` (the optional branch of `take()`). The copy keeps its entry, with no questions, as a link-only copy.
**Verified.** `emit` on the real cached record: with the denylist the rows stay out, with an empty denylist they come back. `node build.js && npm run check` 48/48; dataset 135,854 → 135,852 questions.
**Not done.** The other 2 booklets of the "no question text" group (Shruti Uttam Shrote ×2) store 0 questions, so nothing to remove. No real nightly run.

## 2026-12-13 — Handwritten-heading booklets: Sadaf's Test 1 typed in, a handwriting prompt (untested on the API)
**Asked.** "Look at the handwritten-heading booklets next", then "Do both [type in by hand and write a handwriting-aware prompt], starting with Sadaf's Test 1".
**Found.** Sadaf Choudhary's Shubhra Ranjan PSIR Test 1 has 19 legible handwritten headings (1 stored). The siblings of "Test 1" are different papers, so their text can't fill in a copy (DECISION-61).
**Did.** (1) 19 questions typed in for that booklet with marks (`manual: true`); `emit` now lets a typed-in question beat the OCR's label-prefixed twin. (2) `HEAD_PROMPT`, `redo --handwritten`, workflow input
`redo_handwritten`, `rec.hand`, `cleanHeadingQuestion()` (short titles for hand reads), `salvage` uses it too. DECISION-61, OCR-GAPS row 1 and item 7.
**Verified.** Mock Gemini endpoint (`GEMINI_API_BASE`): `HEAD_PROMPT` goes to the handwritten booklet only; 11/19 stored before the short-title cleaner, 19/19 after; `emit` leaves `optionals.json` unchanged
and the old `emit` brings the twin back. `node build.js && npm run check` 48/48; dataset 135,852 → 135,870. I once ran `freepass` without `--limit` on a fresh plan, which began downloading hundreds of
booklets; stopped it at once (my own process), nothing from that run is in the diff.
**Not done / not verified.** Whether a model can read this handwriting and tell a heading from an answer's first line (no API key here). The other 12 booklets, Sadaf's Tests 2, 3, 5 first. Headings were read by eye from 100-dpi crops.

## 2026-12-14 — Nightly OCR undid the typed-paper reads of #74; `emit` now protects them (DECISION-62)
**Asked.** After PR #76 deployed and the live total was 135,796 rather than the 135,870 I expected: "Yes, fix it and restore the three booklets".
**Found.** The nightly `ocr: gemini vision pass` (`1e2231f`, 2026-12-13 23:55 UTC) cut 74 questions from `data/optionals.json`: Niharika Sinha PSIR Copy 3 (28 → 3) and Copy 4 (27 → 1), Anurag Singh Anthropology (28 → 3).
The fourth, `NIHARIKA.pdf`, had been 28 and was left at 30 (extra rows): −74 net. My earlier "live 28/28/27/28" check was true when made and stopped being true that night. The old `emit` replaces a booklet's committed list whenever its OCR
record is `repaired`, and the nightly cache has none of the paper reads.
**Did.** `paper: true` on rows from a paper read; `emit` keeps committed paper/manual rows against any other read and lets a fresh paper read replace them (DECISION-62). Re-read the four booklets (4 downloads) and re-emitted:
28/28/28/27 restored. Ujjwal Priyank's copy (24) is not a paper read (no text layer, 0 characters) and is untouched. I first built the test cache around Ujjwal by mistake and swapped it for `NIHARIKA.pdf` after reading the #74 diff.
**Verified.** Reproduced the failure (old `emit`: 3/3/3/3) and the fix (28/28/28/27, `optionals.json` byte-identical); restore from the damaged data with junk repaired records in the cache gave the same file.
`node build.js && npm run check`: see the PR.
**Not verified.** A real nightly run. Check the four after the next one (`ocr: gemini vision pass` commit): they should still be 28/28/28/27.

## 2026-12-14 — Sadaf's PSIR Tests 2, 3 and 5 typed in (handwritten headings)
**Asked.** "Yes, type in Sadaf's Tests 2, 3 and 5" (the next step of DECISION-61).
**Did.** Read the top 20 % of every page of the three booklets (80 dpi strips, 52 pages each; taller crops for the nine headings that run past the strip) and typed in the 57 questions, 19 per booklet (`manual: true`,
`data/optionals.json`). They replace the OCR's earlier rows for those copies (Test 2: 3, Test 3: 5, Test 5: 1; all three kinds of page number agree with the old rows where the OCR had them). Test 2 writes the marks at the right of
each heading (10 / 15 / 20) and they are recorded; Tests 3 and 5 write none, so theirs stay blank. Test 4 was not touched (it was not among the four booklets downloaded for #64).
**Verified.** Strips read by eye; page numbers checked against the label of each tile; 19 questions per booklet, sorted by page, no duplicate text. `emit` against a scratch cache holding the OCR's old rows for the
three copies, plain and `repaired`: `optionals.json` unchanged both times (my first run of this test was vacuous, `emit` had crashed on a missing `pdfjs-dist` because I had already removed the symlink; I re-ran it with the
module present and the `folded questions into 3 entries` line printed).
**Not verified.** The transcription is mine, from 80–90 dpi crops of handwriting: a misread word is possible, most likely in the long Test 2 headings (p38, p41, p45) and the Test 3 p33 sentence ("a real challenge to in
conceptualizing", copied as written). No second reader. Whether a real model reads these (the `redo_handwritten` run) is still untested.

## 2026-12-14 — Performance audit of the live site, and a plan for the sessions that implement it
**Asked.** "Do a thorough testing of the project … and also the real time performance of the website … suggest me all the changes … just the performance of the website."
Then: document the suggestions for other sessions (Sonnet 5.5) to implement, R1–R4 completely, with a prompt to start one.
**Found.** Measured on the live site in real Chrome (desktop, phone-4G, phone-slow-4G):
- `copies.json` is 303 KB as served (188 KB on 2026-10-04), and 73 % of it is PDF URLs. First cards on slow 4G take 2.93 s (2.24 s in October).
- A cold search on slow 4G completes in 5.4 s (13.4 s in October).
- Practice GS4 takes 6.9 s to its first question on slow 4G (1.17 MB). An "Another question" click costs ~100 ms at 4× CPU, almost all of it `new URL()` per answer.
- 42 of the 95 deploys between 2026-11-30 and 2026-12-14 changed no input. Each gave every file a new ETag, so returning visitors re-download ~0.46 MB.
- A cold boot runs 228 ms of JavaScript at 4× CPU, so bytes, not CPU, are the limit.
- **The first browser run sent ~59 hits to Google Analytics** (2026-12-14 10:54–11:07 IST, macOS Chrome, `en-gb`, 412×900). GA4 posts to `www.google.com/g/collect`.
  `tools/perf/README.md`'s recipe does not block that host, and `browser.cjs` blocks nothing at all. Later runs used GA's opt-out flag and blocked the host (0 hits).
**Did.** Wrote `docs/PERF-AUDIT-2026-12-14.md` (evidence, R1–R11, not-worth-doing, non-performance findings) and `docs/PERF-PLAN-2026-12.md`:
R0 (stop GA leaks from perf runs) and R1–R4 specified to the line with tests and expected numbers, R5–R11 as briefs, F1–F2, and two prompts for implementing sessions.
Added a CLAUDE.md "Open items" pointer. No site code changed; R2 and R4 were prototyped only in throwaway copies outside the repo.
**Verified.**
- `node build.js && npm run check`: 48/48 at `22ac7e0`.
- R1's gate script, replayed over the 95 deploys: 42 skipped, 0.1 s per run. Two consecutive deploy commits it skips (`004e388`, `58a41ad`) built byte-identically, 26,236 files.
- R2 prototype: a return visit after a simulated deploy went 455 → 362 KB.
- R4 prototype: a GS1 click at 4× CPU went 98 → 6 ms, for +80 bytes gzip (app.js 30,694 / 30,720).
**Not done / not verified.** No recommendation is implemented. R1 can only be proven on GitHub after merge (plan T4).
The audit's return-visit timings are optimistic, because CDP throttling skips worker fetches.
F1 (public maintainer files, including `.claude/launch.json`) needs a yes from Hashin.

## 2026-12-14 — Implemented R0–R4 of the December performance plan
**Asked.** "Implement every item in docs/PERF-PLAN-2026-12.md, starting from R0." Work is on the session's branch `claude/project-thread-800c86` (the brief said `perf-plan`); not merged, no PR.
**Found.** Baseline green (48/48, build 75 s). `app.js` was 30,667 gzip at start, not the plan's 30,614, so R4's +80 bytes did not fit (30,747); I replaced the stale Google Form setup comment with one line and used a shorter `downOf`: now 30,625 / 30,720.
The repo was a shallow clone; `git fetch --unshallow` was needed for R1's replay.
**Did.** R0 (`browser.cjs` blocks GA hosts, sets the opt-out, prints `GA hits`), R1 (`tools/deploy-inputs.mjs`, `gate` job in `deploy.yml`, DECISION-63), R2 (fonts/icons cache-first in `sw.js`), R3 (Inter 400–700, `inter-latin-400-700.woff2`, 48,432 → 36,072 bytes, 518 glyphs), R4 (`downOf`). `shaped-server.cjs` got `/__redeploy` and `stats.sent`. DECISION-27 amendment; CLAUDE.md updated (65 s, gate, sw.js).
**Verified.** R1 T1: all four pairs as the plan expects; T2 replay over 99 runs: skip 45, deploy 54, no skipped example touches site inputs; T3 YAML parses. R2: return visit 404 KB after deploy 1, 358 KB after deploy 2, Inter usable, no page errors.
R3: home page at 412 and 1280 px before/after differ in 59 and 1 pixels (>24/255); Inter `loaded 400 700`; screenshots in `/mnt/project-files/perf/r3/`. R4: GS1 click at 4× CPU 188 → 8 ms (median of 21), GS4 8 ms; a VisionIAS copy still shows `open down` and its note. `npm run check` 48/48.
**Not done / not verified.** R0 not run against the live host (no Chrome channel here, and it would count in GA). R1's T4 needs GitHub after merge. R2's `claim.cjs` check and an offline reload not run. R4's Practice dead-answer ordering was not compared before/after by eye.
R5–R11, F1, F2 not started: R6–R9 and F1 need Hashin's answers first (the briefs say so), and R10 needs bytes in `app.js` that only R9 or trimming can free.


## 2026-12-14 (later) — F2 and part of R10
**Did.** F2: dated notes on DECISION-2, the 2026-10-04 audit, and `sizes.mjs` now names `topics.json`. R10 (partial): when `ix-head.json` arrives on a `?q=` link, the term buckets start at once (app.js 30,683 / 30,720). **Verified.** On a 200 KB/s, 150 ms link, `?q=ethics`: `et.json` finished at 1.79 s, `copies.json` at 2.73 s, no file requested twice, no page errors; check 48/48.
**Not done.** R10's `rows_` prefetch (needs bytes), R11, R5, R6–R9, F1.

**F1 (2026-12-14).** `deploy.yml` now also excludes /update-hero.mjs, /find-new-sources.mjs, /docs and /.claude (INV-11 lists them; deploy-inputs INERT too). Grepped index.html, assets, sw.js, build.js and every generated page: nothing served links to them.

## 2026-12-14 (R9)
**Did.** R9 per DECISION-64: `tools/minify-site.sh` + a line in `deploy.yml`. **Verified.** gzip app.js 18,798, pyq.js 4,494, style.css 6,226; walk of source vs minified site identical (cards, search, rows, Practice, every tab, no errors, tab screenshots 0 px different); fallback with npx missing keeps originals. **Not verified.** A real deploy.

## 2026-12-14 (R7)
**Did.** R7 per DECISION-65; size limit now source 36 KB + minified 21 KB (Hashin chose). In review I moved the per-copy files to `data/cu/` so an old cached app.js cannot read the new shape. **Verified.** boot.json 158.7 KB gzip vs copies.json 295.0; cold load requests only boot.json; link cards, Practice links, down cards, report links checked in Chromium; walk identical to before; check 50/50. **Not verified.** Phone-throttled timings; a real deploy.

## 2026-12-14 (R5)
**Did.** R5: `refreshFacets` fills the topper/source/year selects on idle (or at once on focus/pointerdown). **Verified.** 1,953/31/14 options present after idle; filtering by year still works; no page errors. **Not verified.** The 29 ms boot-task gain (no throttled profile run).

## 2026-12-14 (R8)
**Did.** R8 per DECISION-66 (index files, INV-31, practice-index budget, sw.js regex). **Verified.** shaped local link (200 KB/s, 150 ms): GS4 6.9 -> 1.4 s, GS1 3.9 -> 1.9 s, Essay 0.9 s; GS1/GS4/Essay/Any/Optional/GS2-topic in Chromium; walk identical; check 52/52. **Not verified.** Real deploy; Optional (unchanged).

## 2026-12-14 (R10 rest + R11)
**Did.** R10: `textHits(ts, 1)` starts the matched papers' `rows_` tables from the bucket callback, before `boot.json`. R11: interview list drops `v` and the derivable Telegram `u` (192.7 → 165.0 KB gzip; app derives the link); big search buckets split by three letters (DECISION-67; largest 51.4 → 29.1 KB); `withPyq()` starts `pyq/index.json` with `pyq.js`.
**Verified.** `npm run check` 52/52; `?q=ethics` on a 200 KB/s, 150 ms link: `rows_*` done ~2.8 s (before `boot.json` at 2.64 s; was 3.3–4.1 s); searches `constitution`, `co`, `in`, `ethics` return results, no page errors; PYQs tab requests `index.json` before `pyq.js`; the interview card shows its Telegram link.
**Not verified.** A real deploy; typing `co` fetches ~24 small files (by design, see DECISION-67).

## 2026-12-14 (R11 finish + plan status)
**Did.** The Interviews tab now reads `data/interview-rows.json` — the list packed as one header + rows (trailing nulls dropped). `interview-list.json` is unchanged for the public data link, `update-hero.mjs` and any `app.js` cached before this (so no old-cache breakage). INV-13 proves the two agree. Plan status table: R6 (skipped) and R11 rows added; R0/R1 rows updated after the live check.
**Verified.** Interview list 164,963 → 155,625 bytes gzip (192.7 KB before R11; the audit's target was 156); `npm run check` 52/52; locally the tab shows 25 cards, the year filter narrows them, an opened card shows its transcript and Telegram link, no page errors.

## 2026-12-14 — Drive page links; Practice showing unanswered questions (DECISION-68)
**Asked.** Page links into Google Drive copies open at page 1: fix. Practice shows questions no topper answered: see how to read handwriting to stop that.
**Did** (branch `drive-page-practice`, from `origin/main`). Practice skips question-paper pages; Drive page links say Drive opens at p.1.
**Not fixed.** Drive still opens at page 1: no URL form jumps, and our own viewer is blocked by Google for browsers (needs a Drive API key to retry).
**Verified.** `npm run check` 49/49. Local preview: 40 Practice draws each for Essay, GS2, GS4, Optional; every Drive later-page row carried the note (230 of 230).
Two flagged pages opened in Drive: both question papers.
**Not done.** Handwriting/blank-page reading (plan in DECISION-68). Nothing committed. Static pages still count listed refs in their answer totals.
**Lesson.** `curl` got CORS headers Google refuses to browsers. Prove a cross-origin fetch in a browser before building on it.

## 2026-12-14 — Blank answer pages no longer count in Practice (DECISION-69)
**Asked.** After a report on a prototype: "Yes, build it".
**Did.** `tools/blank-pages.mjs`, `data/blank-pages.json` (seeded with the 21 sample booklets already downloaded: 23 blank pages), `blank-pages.yml` (off by default),
`build.js` flags those refs, INV-32 and INV-14 extended, the ledger kept out of the deploy. Built on top of the uncommitted question-page change from branch
`drive-page-practice`, renumbered to DECISION-68 because `main` had already taken its number.
**Verified.** `node build.js && npm run check` 49/49. The tool's functions on the sample PDFs give the ledger again (394 pages, 23 blank); against the eye labels: 23 of 23,
no false flag. The command run in a throwaway copy with sample PDFs served locally: flags, records a 404, asks for nothing the second time. Local preview, Practice,
Public Administration: a question with 6 copies lists 5 toppers, the blank one gone; no console errors.
**Not verified.** The command against real publisher links (including Drive) and the workflow on GitHub. Essay copies. Faint scans.

Then rebased onto `main` after #80 and #81: links now arrive after the card renders, so the Drive note is added with the URL; the tool reads `data/cu/`;
my entries became DECISION-68/69 and INV-32.

Rebased again after #82–#84: Practice now picks from `data/practice-<paper>.json`, so flagged refs are left out when that file is written (not in the app,
whose `row` belongs to the first ref's file), and INV-31 compares it with the shard's answering refs. Verified: 53/53; the tool test as above; in a local preview a
GS4 question whose first copy is flagged shows its own text and its 13 answering toppers of 34, no console errors.

## 2026-12-14 — First blank-page run on GitHub; limit lowered (DECISION-69 amended)
**Did.** Ran `blank-pages.yml` with limit 25: 283 pages read, 7 flagged, 4 copies unreadable (two VisionIAS 403, two "not a PDF"). Looked at all 7: 4 blank, 2 with only
the given data copied, 1 with a started answer (all three in one Mathematics booklet). Lowered `BLANK_AT_MOST` from 0.012 to 0.001 and took those three off the ledger.

## 2026-12-14 — Blank flags checked; next page must be empty too (DECISION-69 amended)
**Did.** Ran `blank-pages.yml` on 25 and then 200 copies (30 flags, live). Looked at all 57 live flags: 52 right, 5 wrong, each because the stored question page is one
early. A page is now flagged only when the next page has no writing either; the 5 taken off the ledger.
**Verified.** The new rule on the 57: 45 kept, the 5 wrong and 7 right dropped. Command test on sample booklets: flags, records a 404, asks for nothing the second time.
**Not done.** The page numbers that are one early (separate session). Nightly run still off. The rule has not run on GitHub yet.
## 2026-12-14 — R2 breakdown; release job stuck on archive.org 429s

- R2: 45.70 GB / 3,750 files. VisionIAS 14.67 GB (kept), NextIAS 14.84, ForumIAS 13.28, the rest ~3 GB. Already released: 44.64 GB.
- `release-r2.yml` freed 0 GB on 2026-12-09..13: archive.org answered the CDX/playback proof with HTTP 429 from GitHub runners and the run quit after 6 refusals.
  1,487 NextIAS+ForumIAS files (20.7 GB) are in R2 *and* the Archive (5 sampled in CDX, all 200); 531 (7.4 GB) have no Archive copy yet (publisher timeouts on Save Page Now) and stay.
- Fix (DECISION-37 amendment): on a refusal the run pauses 5/10/20/30 min, doubles the gap between requests (3 s start, 20 s max), retries the same file;
  stops only after 4 pauses in a row or near its 100-minute budget. Concurrency 1. Logic replayed with a fake `prove()`; not yet run against the real Archive.
- Hashin asked to see the "keep only VisionIAS" route (delete un-archived files too) — not chosen; nothing is deleted without an Archive copy.
- Later the same day: GitHub dry run with the backoff still got 429 on playback after 65 min; playback works from Hashin's Mac. A local run listed no matching
  keys in the bucket (not diagnosed; the R2 key was exposed in a terminal read and needs rotating). Hashin chose DECISION-70: prove by CDX digest only.

## 2026-12-14 — OCR fixes with no API cost; syllabus topic in the OCR request (DECISION-71)
**Asked.** "Do the OCR code fixes that cost no API calls", and "ask Gemini for the syllabus node as JSON in the same OCR pass".
**Found.** OCR-GAPS's two code fixes (lost/unparsed batches marked read, empty reads blocking validate) were already done by DECISION-49; the table still said "Code fix" — updated.
The 23 `read-not-published` copies had another cause: `testKey()` grouped different tests (NextIAS keyed on "03"/"GS4", Vajiram's essay programme), and Essay copies differ by choice. The last nightly run held back 22 reads in 9 groups.
**Did** (branch `ocr-free-fixes`, from `origin/main`). `testKey()` uses NextIAS `tcNNN`; no grouping on a paper number or the untested essay programme; validate skips Essay and, with two reads, holds back only one under half the other's size.
`sylRule()` adds the paper's topic ids to every Gemini prompt; `[[id]]` tags become `q.syl`; `emit` writes `data/syllabus-gemini.json`; `build.js` falls back to it; `ocr-gemini.yml` commits it; `deploy.yml` excludes it.
**Verified.** On the real `ocr-cache` (`plan` + `validate`): 9 → 3 disagreeing groups, 22 → 5 reads held. `questionsFromOcr()` on a two-question reply: valid tag kept as `syl`, unknown id dropped, text clean.
Build fallback: a question with no keyword topic took the tagged topic. `node build.js && npm run check` 53/53.
**Not done / not verified.** No real Gemini request with the new prompt (no key here): whether the model follows the tag rule, and whether the longer prompt changes read quality, shows only after a nightly run.
The already-read questions (the 44 %) get no tag; a text-only classification pass over them is not built.

## 2026-12-14 — Text-only syllabus pass for already-read questions (DECISION-72)
**Asked.** "Build the text-only syllabus pass for already-read questions."
**Did** (branch `syllabus-text-pass`). `build.js` writes `data/syllabus-untagged.json`; `ocr-pipeline.mjs syltext`; `mergeSylGemini()` shared with `emit`; `syllabus-text.yml` (manual, `ocr-gemini` concurrency group).
**Verified.** 12,737 untagged questions listed. Against a mock Gemini (a per-minute 429, a short reply, NONE and unknown ids): 2 × 150 questions asked, short reply re-asked, 102 tagged per run, NONE/unknown stored as `[]`;
the second run took the next 150. A build then mapped 17,121 (was 16,917) and listed 12,434 untagged. `npm run check` 53/53. YAML parses.
**Not verified.** A real Gemini run: how well Flash-Lite picks topics. Spot-check some tags after the first run before running it all.

## 2026-12-14 — Questions stored a page early: cause found, fix built (DECISION-73)
**Did.** Traced the early page links to short OCR replies (and, less often, a repeated question kept at the earlier page). Added `tools/page-check.mjs`,
`page-check.yml`, `data/page-fixes.json` (797 suspect copies, 38 moves from 36 of them already on disk), the apply step in `build.js`, INV-33.
**Verified.** 61 local booklets: 38 moves, none outside the suspect pages; 12 looked at by eye, all right; the reported examples now open on their pages.
Command test on a local server: moves, records a 404, asks for nothing the second time. `npm run check` 54/54.
**Not done.** The other 761 copies (1,664 pages): run `page-check.yml` with the default 25 first, open a few of the logged pages, then limit 0. The workflow has
never run on GitHub. Prevention at OCR time (check each reply against Tesseract before saving).

## 2026-12-14 — syltext: full run, spot-check, topic per paper
**Did.** Full run on GitHub: 12,434 asked, 8,406 tagged, 4,028 no topic. Spot-checked 28 GS tags: mostly right; GS1 "no topic" is mostly questions filed under the wrong paper.
Fixed 769 lost tags (topic per paper, DECISION-72 amendment) on branch `syl-per-paper`. **Found.** `npm run check` fails: `practice-gs1.json` 202.7 / 200 KB gzip, because more questions carry topics (a topic table would give 198.3).
Hashin chose to raise the practice-index budget to 220 KB (tools/check.mjs). **Not done.** The 2,009 re-asks (after merge).

## 2026-12-14 — VisionIAS booklets moved to the paper their questions show (DECISION-74)
**Asked.** "Fix the questions filed under the wrong GS paper." **Found.** 1,018 GS copies' questions mostly fit another paper; 714 were VisionIAS booklets labelled GS1 because the import could not tell GS papers apart.
**Did** (branch `visionias-papers`). Test-level vote; 818 copies relabelled in `link-copies.json` and `ocr-questions.csv` (only the paper field). **Verified.** Diff touches 818 × 2 JSON lines and 14,124 CSV rows; 8 low-margin tests read by eye; build 33,720 distinct (349 merged), 25,781 mapped; check 54/54.
**Not done.** 103 split tests; ~378 per-copy flags in other sources (false positives among them). Re-run `syllabus-text.yml` after merge: 2,464 questions are untagged in their new paper.

## 2026-12-14 — Page fix: full run, one wrong move, stricter rule (DECISION-73 amendment)
**Did.** PR 90 merged; `page-check.yml` run on everything: 429 moves in 274 copies, 192 unreadable. Added the first-words rule to `tools/page-check.mjs` and reset the
274 moved copies so the workflow looks at them again. **Verified.** By eye: 3 moves from the 25-copy trial right; 5 doubtful ones, 4 right and 1 wrong (a bilingual case
study). With the new rule that one is dropped and the other moves on disk are unchanged. **Not checked.** 9 other long-question moves, except through the re-run.
**Found, not fixed.** The OCR stored the second half of that case study (Drive 16E244aRhBp_…, p.15) as a question of its own.

## 2026-12-15 — Single copies filed under the wrong GS paper (DECISION-74 amendment)
**Asked.** "Review the 378 single-copy suspects" (410 after the VisionIAS move). **Did** (branch `copy-papers`). 392 relabelled, 18 left; see the amendment.
**Verified.** Every label matches its rows (0 mismatches, 0 copies with rows under two papers); 1,108 rows in `questions.csv`, 5,834 in `ocr-questions.csv`, only the subject field.
Build: 31,717 distinct questions (33,720 before: twins merged), 25,420 mapped (80 %, was 77 %); check 54/54.
**Not verified.** The 207 strong ones were not read one by one; the 203 were judged from three questions each, no PDF opened.

## 2026-12-15 — Page fix: re-check done, four more moves by hand
**Did.** PR 96 merged and the 274 copies looked at again: 427 moves (the case study stays; one Insights on India link was not a PDF and waits 30 days). Added four
moves by hand (ForumIAS: Phuloria GS2, Samixa GS4, Agrawal Ethics; Shankar: Thejas GS3), each two pages early. **Verified.** All four target pages looked at by eye;
`npm run check` passes. **Not caught.** Tesseract scored those four pages 33-56 %, under the 60 % limit, so hard-to-read print stays early; how many more is unknown.

## 2026-12-15 — Split VisionIAS tests reviewed (DECISION-74 amendment)
**Asked.** "Review the 103 split VisionIAS tests" (111 with the ones the single-copy pass had left with two labels). **Did** (branch `split-tests`). Each test judged from its
question list; 375 copies relabelled in 65 tests, 46 tests kept. **Verified.** 6,269 rows changed in `ocr-questions.csv`, only the subject field; labels match rows (0 mismatches);
no reviewed test has two labels any more; build + check 54/54.
**Not verified.** No PDF opened; question starts were read, not full texts. Mixed tests keep a minority of questions in the wrong paper. Re-run `syllabus-text.yml` after merge.

## 2026-12-15 — New OCR reads: each question's page is checked before it is saved (DECISION-73 amendment)
**Asked.** Stop new questions being stored before the page that prints them, measured first, published data untouched. **Did.** `checkPages()` in `ocr-pipeline.mjs` (reuses
`checkCopy()` from `tools/page-check.mjs`); Tesseract added to `ocr-gemini.yml`. **Verified.** 60 booklets on disk: 3 of 939 questions from full-length replies moved, all right by eye.
The real `gemini` command against a mock replaying the cached replies of 4 booklets: the same 3 moved, a printed case-study copy unchanged, `salvage` did not bring the old pages back.
**Not verified.** The workflow on GitHub. **Found, not fixed.** When a sliver of the next page is returned as `<<CUT>>`, the stitched text starts with the sliver ("China v... Despite... China views …").

## 2026-12-15 — syltext skipped questions that had changed paper
**Found.** The run after the split-test merge asked 342 of 1,621: 289 tagged, 53 no topic; 1,279 were skipped on a bare `[]`, 484 of them since moved to another paper.
Spot-check of 24 tags: 18 good, 5 loose or forced (GS1 society questions in mixed tests), 1 wrong. **Did** (branch `syltext-bare`). A bare `[]` no longer counts as asked.

## 2026-12-15 — R2 releases run; fresh Archive captures for files that do not match (DECISION-75)
**Asked.** "Run the release" (twice), then "set up fresh snapshots for the 57 and 20". **Did** (branch `wayback-resave`). Releases freed 1,233 + 404 files: 45.70 → 23.01 GB.
`release` now marks a mismatch (`nomatch`), `wayback-save.mjs` captures it again first, twice at most.
**Verified.** 16 released files open on the Archive; all 91 logged-but-unreleased files are byte-identical at the publisher; both scripts run end to end against a mock R2 + Archive
(marking, order, one save per verdict, the cap, nothing deleted without a match, `--dry` writes nothing). **Not verified.** A fresh capture on the real Archive.

## 2026-12-15 — Each GS question gets its own paper (DECISION-76)
**Asked.** "Give each question its own paper." **Did** (branch `question-papers`). `movePapers()` in build.js, `qpaper` in ocr-pipeline.mjs (shares its request loop with `syltext`), card/search/filter
changes in app.js, INV-34. Twins alone move 58 questions; ~3,960 wait for the Gemini pass. Four UnlockIAS re-uploads relabelled GS1→GS3. **Verified.** Mock API answering at random (2,326 questions moved): build, 55/55, and in the browser
search, exact phrase, paper chips, Questions view. Real data without the pass: 55/55.
**Not done.** The Gemini pass itself: run `syllabus-text.yml` with a small limit first and read the moves.

## 2026-12-15 — VisionIAS booklets the OCR saw as white pages (DECISION-77)
**Asked.** Check two copies published by the last run; then why one showed a single question, how many are like it, and build the fix. **Found.** All 21 questions on the right page.
Split numbers in some re-hosted VisionIAS PDFs make poppler draw white pages. **Did** (branch `pdf-number-fix`). `tools/fix-pdf.mjs`, hooked into the OCR and the blank-page/page-check
downloads; `scan-pdfs.yml`; INV-35. **Verified.** 105 PDFs on disk (see the decision). The real `gemini` command on the faulty booklet against a mock: 51 page images sent,
none white (smallest 911 KB, a white one is 9 KB). The scan against a local server: finds the faulty file, reports a 404, passes the sound one.
**Not verified.** The scan on GitHub; how many files are faulty. **Next.** Run the scan (25 first, then 0), then `redo` the listed booklets.

## 2026-12-15 — qpaper trial: 300 questions (DECISION-76)
**Did.** 74 of 300 moved; all 74 read: ~61 right, ~8 arguable, 5 wrong (GS1 history/geography sent to GS2/GS3 by subject word). The five set to GS1 by hand in `data/question-papers.json`;
a line on what GS1 covers added to the prompt. **Next.** The other 3,663, then read a sample of GS2 and GS3 moves.

## 2026-12-15 — qpaper: full run and corrections (DECISION-76)
**Did.** All 3,683 left were asked: 1,129 moved, 2,444 kept. Read 167 moves: 2 clearly wrong. Then listed every move naming an industry, resource or 20th-century event (~95) in full and corrected 17
in `data/question-papers.json` (industry location and history back to GS1; PIO entrepreneurship GS3; the Census GS2), with their GS1 topics in `data/syllabus-gemini.json`.
**Now.** 1,236 questions are filed under another paper than their copy; 110 got no answer (two batches of 60 came back with 61 answers every time); `askTexts()` now halves such a batch. **Not verified.** The other ~870 moves were not read.

## 2026-12-15 — qpaper: the last 110 (DECISION-76)
**Did.** All 110 answered once batches were halved: 41 moved, all read; one wrong (National AYUSH Mission, GS3 → GS2), corrected by hand with its topic. None left to ask.

## 2026-12-15 — The 121 white-page booklets checked (DECISION-77 amendment)
**Asked.** "Check the 121 white-page booklets", then "Yes, fix them". **Found.** 49 invented questions in 6 booklets (Kartikeya Jaiswal GS4 16; Sandesh Jain 10, Ishan Bhatnagar 8, Harsita
Agrawal 6, Shivani Panchal 1, all Sociology; Gudelli Srujana GS1 8). 102 of the 119 booklets with questions match other copies of their test in full. Jayasimha Reddy Ravula's test 1505 is GS4, not GS1.
**Did.** The 49 deleted (Shivani's cover page also denied in `questions.exclude.json`); white pages kept from Gemini; the repair finds 70 more pages; a topic tag closed with one bracket is taken off;
Jayasimha's booklet relabelled and its broken p.48 row dropped; five blank-page ledger entries made on white pages cleared. INV-35 covers the new cases.
**Next.** After merge, run `ocr-gemini.yml` with `redo` = Kartikeya, Sandesh, Ishan, Harsita, Gudelli, Jayasimha (1505), and five re-read before the repair was complete: Siddharth Shukla (1837), Vidushi
Singh (1827), Ashutosh Kumar (1752), Krishna Joshi (2321), Kashmira Sankhe (2121). Until then the first four show no questions.

## 2026-12-15 — White-page booklets re-read; the redo queue never emptied
**Did.** PR 109 merged, 11 booklets queued (run 49514402470). Kartikeya 20 questions, Gudelli 20, Ishan 25, Sandesh 18, Harsita 18, Jayasimha 19; checked against other copies of each test and
the pages of Sandesh, Harsita, Khushboo, Krishna Joshi, Garima. **Found.** The run read 47 booklets, not 11: `ocr-gemini.yml` saves `.ocr` before `emit` sweeps the queue, so it came back full
each time. The extra read added three lines of answer text to Aayushi Bansal's test 2218 (now denied by page) and lost essay topics in two booklets (Animesh Verma 2488 p20, Aayushi Bansal
2123 `1fc21` p13). **Fixed** (branch `redo-queue`). `redo --sweep` runs first; an entry goes only once its booklet was read after it was queued. **Next.** Queue those two again and see the run take 2.
Also: Gudelli Srujana's GS1 booklet was listed twice (upsckata's data has it); our link entry and its 20 OCR rows are removed.

## 2026-12-15 — 17 booklets listed every question twice (DECISION-78)
**Did.** Queue fix confirmed: run 49522857547 cleared 47 entries and read 2 booklets with 11 requests (was 424); Animesh Verma's and Aayushi Bansal's essay topics are back. Then the 17 booklets
read by both upsckata and our OCR: one wording kept (243 rows dropped), five corrected by hand from the pages. Compared before and after: 17 booklets changed plus the 3 essay ones, no
other copy. **Open.** Name variants split one person: "Zinnia" / "Zinnia Aurora" / "Zinnia Arora", "G Srujana" / "G T Srujana" / "Srujana Gudelli". Not merged; needs Hashin's word.

## 2026-12-27 — Dead question URLs redirected (DECISION-79)
**Asked.** Search rankings and LLM recommendations are down; fix it.
**Found.** Live site crawlable (200s for Googlebot and AI crawlers, robots allows all). About 2,600 question URLs from the 12 December sitemap were 404. Search Console coverage export:
404 2,506, noindex 590, "Discovered, not indexed" 2,248; indexed 164 → 16,592 and daily impressions 2,194 → 5,685 (11–21 December). That export has no clicks, positions or queries.
**Did.** Ledger of retired slugs built from 15 past builds, `tools/old-urls.mjs`, redirects in `build.js`, deploy warning. `npm run check` 56/56.
**Performance export (data from 11 December only).** No fall: clicks 1,696 → 2,279 and impressions 24,856 → 37,684 (11–17 vs 18–24 December), average position about 7 throughout; Google's AI-features report also up. Weak spots: publisher queries ("vision ias toppers copy", "next ias toppers copy") and "psir/sociology toppers copy" (position 11–13).
**Not done / not verified.** Nothing before 11 December to compare. ChatGPT and other assistants not measured. Not deployed yet.

## 2026-12-27 (cont.) — Publisher pages (DECISION-80)
**Did.** 19 `source/<publisher>/` pages. `npm run check` 56/56. The Bing exports sent the same day were for `blog.hashin.me`, not this site: nothing changed from them.

## 2026-12-27 (cont.) — Titles (DECISION-81)
Bing for this site: about 100 impressions and 8 clicks a day, flat; AI citations 19 → 34–80 a day but only 1–5 pages cited. Neither export names pages or queries. Titles shortened and de-duplicated: repeats among question pages 1,903 → 931 (near-identical wordings), interview pages 3,010 → 0.

## 2026-12-27 (cont.) — Titles reverted (DECISION-82)
Title changes undone at Hashin's request. Bing page and keyword exports: "upsc toppers copy" 38 impressions, 0 clicks, position 8; home page 827 impressions, 32 clicks. Nothing changed for these.

## 2026-12-28 — Essay copies page (DECISION-83)
Added after Bing's grounding-query export. `npm run check` run before asking to deploy.

## 2026-12-28 (cont.) — Bing crawl exclusions (DECISION-84)
Crawl quota is set in Bing Webmaster Tools by Hashin.
