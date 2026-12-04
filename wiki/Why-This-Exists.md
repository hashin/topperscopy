# Why this exists

## The problem

The UPSC Civil Services Mains is a written exam. The best way to learn what a top-scoring answer looks like is to read
one — and rank-holders' answer copies *are* public: ForumIAS, Vision IAS, NextIAS, Lukmaan IAS, Shankar IAS, Sleepy
Classes, Vajiram & Ravi, Level Up IAS, IMS4Maths and others publish them as PDFs, usually from mock tests.

But a student who wants to see **how a topper actually answered one specific question** — "What is cooperative
federalism?", or "a case study on a whistle-blower" — has no way to find it. The PDFs are scattered over a dozen sites,
named inconsistently, hundreds of pages each, mostly scans, and not searchable. To find an answer on a topic you
would have to open dozens of booklets and flip through them.

## The premise

Hashin Jithu cleared the Civil Services Examination in 2021 (AIR 553). Topper's Copy is a non-commercial way of
giving back: one place where those scattered copies become searchable, down to the page.

> "The website is designed to give students an opportunity to improve their performance in the UPSC Mains examination
> by going through the answer sheets of toppers." — Hashin, 2026-09-14 (`INTENT.md`)

## What it actually is

Not a list of PDF links — those are commodity. The valuable thing is the **question-level index**:

> "I have basically created a repository of all those PDFs with a database of searchable questions. So, this is being
> done by using Gemini. I am reading all the PDFs and extracting questions." — INTENT-1

Every PDF page where a question is printed is read (first by a free text heuristic, then by Gemini vision OCR on the
printed-question strip at the top of the page), and recorded as *question → copy → page*. That lets the site:

- search inside copies ("federalism" → every topper answer on federalism);
- search by topper *plus* topic ("Shakti Dubey ethics" → that topper's ethics answers);
- open the PDF at the exact page (`#page=N`);
- group the same question across toppers so you can **compare** how different rank-holders answered it;
- map questions to syllabus topics so you can study a topic rather than a paper;
- practise: draw a random past question, then see how toppers answered.

## Design principles (and where they came from)

These are not slogans; each is a recorded request from the owner, and most are enforced by an automated check. See
[Project memory & decisions](Project-Memory-and-Decisions.md) for how that bookkeeping works.

| # | Principle | In plain words | Enforced by |
|---|---|---|---|
| INTENT-1 | **The unit of value is the question, not the PDF** | Ask of any feature: does it deepen the question→page mapping, or dilute it? | guides prioritisation |
| INTENT-2 | **Loading speed is the product** | The audience is aspirants in India, many on ₹8,000 Android phones and patchy data. "Fast on a MacBook" is failure. | gzip budgets in `tools/check.mjs` |
| INTENT-3 | **Smooth on a phone as on a laptop** | No layout shift, no lost keystrokes, no false "no results", screen readers told what happened. | INV-12, DECISION-6 |
| INTENT-4 | **Free and static** | No backend, accounts, or paid service in the request path. Costs nothing, so it cannot be enshittified. | DECISION-1, INV-6 |
| INTENT-5 | **Community submissions, never unmoderated** | Anyone proposes; a human approves; submitted URLs are treated as hostile until then. | INV-2, `apply-submission.mjs` |
| INTENT-6/7 | **Documentation that lies is worse than none; the repo carries its own memory** | Prose goes stale silently; a failing check does not. | INV-6, INV-7, `docs/` |
| INTENT-8 | **Only the machinery the goals need** | Everything must be readable end to end by its owner. An audit-era design was torn out for being over-engineered. | DECISION-17, `app.js` size budget |

## What the site deliberately does *not* do

- **It does not host the PDFs by default.** "Open PDF" goes to the publisher's own file. A backup copy is kept (in
  Cloudflare R2 for VisionIAS, otherwise as Internet Archive snapshots) and the link switches to it **only while the
  publisher's link is down**. See [PDF mirror & archive](PDF-Mirror-and-Archive.md). Rights holders can ask for removal
  via a GitHub issue.
- **It does not paywall, track users, or have accounts.** Analytics is GA4 only (page views and the events listed in
  [SEO, analytics & dataset](SEO-Analytics-and-Dataset.md)). Practice history lives in your browser's `localStorage`.
- **It does not use login-gated sources.** GS SCORE, theIAShub and piyushchaubey.com were evaluated and rejected: their
  files only resolve for an authenticated session, so there is no public link to give. See
  [Roadmap & open questions](Roadmap-and-Open-Questions.md).
- **It does not guess identities.** Two toppers with the same name are never merged on a hunch. Interview candidates
  are never linked to topper profiles (DECISION-19). "A wrong merge is worse than no link."
- **It does not use a framework, bundler or TypeScript** (DECISION-2). One readable `app.js`.
- **It is not affiliated** with UPSC or any coaching institute.

## Trade-offs the owner has accepted, on the record

- **Word-start search.** `water` will not find "groundwater". In exchange, a cold search stays fast as the corpus
  grows (INTENT-14, DECISION-33).
- **Heuristic and OCR errors.** Questions are read by machines. The site says so and offers a one-click "Report a
  problem" per question. Always glance at the PDF page.
- **Crowd-sourced ranks and marks** may be wrong until a maintainer marks them verified (✓).
- **The site now distributes some publishers' PDFs** (only when their link is dead). Hashin accepted that
  consequence knowingly (INTENT-13); the mirror can be switched off by clearing one setting.
- **Hosting stays on GitHub Pages.** A move to Netlify was explicitly ruled out (INTENT-11).

## Who it is for

1. **Aspirants** — the primary audience. Browse by topper, search by topic, practise a question.
2. **Contributors** — students who spot a missing copy or wrong rank.
3. **Moderators** — trusted collaborators who approve submissions with a label.
4. **Maintainers** — Hashin, and any future developer or AI session continuing the work.
5. **Researchers and tool builders** — via the CC-BY `dataset/` (questions, copies, toppers as CSV/JSON).
