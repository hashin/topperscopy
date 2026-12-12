# Search & performance

Speed is the product (INTENT-2). The target visitor is on a mid-range Android phone with patchy mobile data. This page
explains how search works, why the data is shaped the way it is, how the service worker behaves, and how speed is
measured and protected.

## How search works today (DECISION-33)

### Tokens
`terms()` lowercases the query and keeps runs of letters/marks/digits; punctuation is dropped. The same tokeniser
(`ixTokens()` in `build.js`, with `tokens()` in `app.js`) built the index, so query and index always agree.

### Matching rule
A term matches at the **start of a word** (`wordAt()`). A lone letter or digit is a whole word. This applies to question
text *and* to topper names.

| Mode | Meaning |
|---|---|
| **All words** | every term starts a word in **one question**, or in the topper's name |
| **Exact phrase** | the terms side by side, in order (also reads the text of its candidates) |

### Name + topic queries (DECISION-18)
`filteredCopies()` removes the terms a copy's topper name already contains and requires only the *rest* in that copy's
questions. So `dubey ethics` = Shakti Dubey's copies whose questions mention ethics; `shakti dubey` is a plain name hit.

### The two-stage read
1. **Counts and ranking come from the index alone.** `data/ix-head.json` (fetched once: which part holds each
   question number), `data/ix/rows_<paper>.json` for each paper with a match (question number → copies) and **one bucket per term** (`data/ix/<first two letters>.json`: token → gaps between
   question numbers). Intersecting the postings **per question** (not per copy — that would match a copy with each word
   in a different question) gives every matching question and, via refs, every matching copy.
2. **Cards need text.** Only for the cards on screen, the app fetches the question parts that hold the matched
   questions, then re-checks `matches()` against the real text (so a part from a different build can only change which
   rows show, never mis-attribute one). `-deep` files load only when a visible row is cut or a word matched only in a tail.

### "Best match" ranking
A topper-name hit counts as a large constant; otherwise the number of matched questions in the copy decides. (An older
+0.5 bonus for containing the whole phrase was dropped; only ties among equal counts can order differently.)

### Never a false zero (DECISION-6, 26)
If a needed file is still loading, `#resultmeta` says *"Searching inside N copies…"*. If a shard is stale or 404s, the page
heals once (re-fetching the right build) or says *"Search is unavailable"*. It never prints "0 copies" unless that's true.
`#resultmeta` is an `aria-live` region so screen readers hear counts (INV-12).

### Trade-offs accepted
Word-start only: `water` 1,639 → 1,587 questions (no "groundwater"), `ethics` 1,901 → 1,859 (no "bioethics"),
`ism` 6,205 → 33. Hyphenated queries improved (`cooperative-federalism` 0 → 175 copies). Hashin chose this explicitly
(INTENT-14).

## The download queue (`need()` / `needParts()`)

All data downloads go through one queue: whole papers smallest-first (`need()`), and the parts on screen ahead of everything
(`needParts()`), **4 at a time**; `-deep` files after parts. A result card does not use the parts: it reads its copy's
own `data/c/<copyId>.json` (DECISION-55). Shard arrivals within
150 ms share one re-render; a plain browse list isn't re-rendered by a shard at all. `load(url)` memoises one fetch per URL.

## Shard design

- Papers: `gs1 gs2 gs3 gs4 essay other optional`. Big papers split into numbered **parts** (target ≈ 150 KB gzip each).
- Part assignment = hash of each question's smallest copy URL, **not position** — so adding one question changes one part
  (DECISION-27). INV-16: a part has no build date in it.
- Each part is requested as `…-N.json?v=<content hash>` (hash from `copies.json`'s `shardV`); the service worker serves
  it **cache-first forever** — GitHub Pages' ETags change on every deploy, so revalidating would re-download.
- Questions >500 chars: first ~250 in the part, rest in `…-deep.json` (`shardDV`), keyed by `fnv(paper|full text)`.
- Near-duplicate OCR wordings are merged at build time (DECISION-28): 11,983 → 10,800 questions at the time; the
  idle prefetch fell from 1,498 → 975 KB gzip.

## The service worker (`sw.js`, cache `tc-v31`)

| Request | Strategy |
|---|---|
| shell + `data/copies.json` | precached on install with `cache:'no-cache'` (revalidate; first visit gets 304s, not double downloads) |
| any same-origin GET | stale-while-revalidate |
| `data/questions-*.json?v=…` (incl. `-deep`) | cache-first; superseded hashes pruned |
| `data/ix/*.json?v=<build>` | cache-first |
| `data/ix-head.json` | SWR; a `cache:'reload'` request goes to the network |

On `controllerchange`, `app.js` re-requests the `?v=` files it already loaded **through** the worker so they are cached
without re-downloading (DECISION-29). **Bump `VERSION` only for shell changes** — it wipes every cache, including shard
parts; skip it when the old shell can read the new data.

## Budgets (what CI enforces)

From `tools/check.mjs` (gzip, as GitHub Pages serves it). Ceiling = measurement + ~10 % headroom. Values from the
2026-12-04 build:

| Budget | Ceiling | Measured |
|---|---:|---:|
| `boot` (index.html + CSS + app.js + both fonts + `copies.json`) | 450 KB | 411.3 KB |
| `app.js` | 30 KB | 29.9 KB |
| `topics.json` | 13 KB | 10.5 KB |
| index head (`ix-head.json`) | 12 KB | 3.8 KB |
| largest index table (`ix/rows_gs1.json`) | 80 KB | 42.8 KB |
| largest index bucket (`ix/co.json`) | 60 KB | 38.1 KB |
| largest `-deep` part | 160 KB | 120.9 KB |
| shard parts: gs1 / gs2 / gs3 / gs4 / essay / other / optional | 200 / 180 / 150 / 690 / 150 / 150 / 150 KB | largest parts 142 / 116 / 97 / 122 / 40 / 134 / 109 KB |
| interview list | 220 KB | 189.2 KB |
| any one interview transcript | 60 KB | 23.2 KB |

`app.js` is intentionally at its ceiling: growth there means machinery crept back (DECISION-2). Raising a ceiling is
allowed only in the same commit, with a stated reason — the comments in `tools/check.mjs` are a ledger of every raise.

## Measured results (reference points)

All on real Chrome, phone slow-4G (1.6 Mbps / 150 ms / 4× CPU), cold unless noted.

| Query | Before DECISION-33 | After DECISION-33 | With per-copy files (DECISION-55, measured 2026-12-01) |
|---|---:|---:|---:|
| `?q=federalism` complete | 15.1 s / 2,511 KB | 6.2 s / 801 KB | 4.6 s / 613 KB |
| `?q=ethics` | 15.2 s | 9.2 s | 4.8 s |
| `?q=india` (common word) | 15.2 s | 13.4 s | 4.8 s |
| browse only (data) | 1,963 KB | 197 KB | — |

"Complete" = result line settled and no card still loading. The honest cost of DECISION-33: a *returning* visitor who
used to have everything cached now waits 0.6–2.3 s for a brand-new word.

First cards on slow-4G land at ~2.7 s (616 KB).

## Measuring (repo tools — not deployed)

```bash
node build.js && node tools/perf/sizes.mjs            # bytes per stage (raw, gzip, brotli)
npm i --no-save playwright-core
node tools/perf/browser.cjs https://topperscopy.hashin.me/ 2     # real-Chrome timings under throttling
ROOT=$PWD PORT=8772 BPS=200000 RTT=150 node tools/perf/shaped-server.cjs &   # GitHub-Pages-like, throttled server
node tools/perf/claim.cjs http://localhost:8772/ slow4g          # does the SW end up holding every shard?
```

`tools/perf/README.md` lists the measurement traps that each produced a wrong number once: CDP throttling does not
apply to service-worker fetches; Playwright's `page.route()` disables the HTTP cache; CDP leaves
`navigator.connection.effectiveType` at `4g`; a warm HTTP cache hides SW gaps; headless FCP/LCP is noisy; and "log
request order, not just counts". **A browser measurement isn't trusted until it has been shown to fail** (DECISION-9).

## Other front-end performance choices

- Self-hosted latin-subset fonts: **Inter** `swap` + preload; **Fraunces** `optional`, no preload (headings only — never
  blocks or reflows).
- Results paginate 25 at a time. Results `min-height` skeleton reserves space to avoid layout shift (CLS).
- Phones ≤ 680 px: header/toolbar drop `backdrop-filter`; inputs are 16 px.
- GA4's `gtag.js` is injected after `load` + idle (3 s), never in `<head>` (INV-9).
- Interview data is never prefetched (DECISION-19).

## When would this design change?

- The index tables together pass ~300 KB gzip, or GA shows searches dominating visits on slow networks → deploy the Cloudflare Worker in
  `worker/` and measure on the real network first (DECISION-42 "Reverse if").
- Word-start search costs real users (zero-result searches for parts of words) → add a suffix index (DECISION-33).
- Corpus grows ~3× → split shards by year or syllabus node (DECISION-17).
- Hosting: GitHub Pages serves gzip only. Brotli saved 49 % on the old five-file payload when measured against a real brotli origin (2026-09-14; to be re-measured against today's model) but needs a host move; Netlify is ruled
  out (INTENT-11), and a nameserver move is a whole-domain migration with iCloud-mail risk. See
  [Roadmap & open questions](Roadmap-and-Open-Questions.md).
