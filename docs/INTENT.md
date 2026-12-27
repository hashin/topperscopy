# Intent — what this is for, and what Hashin has asked for

Append-only. Newest at the bottom of each section. Quote Hashin where possible — his words carry
nuance that a paraphrase loses. Date every entry. Never delete an entry; if intent changes, add a
new one that supersedes the old and mark the old `SUPERSEDED by INTENT-n`.

Each `INTENT-n` is citable from `docs/INVARIANTS.md` and from the checks in `tools/check.mjs`.

---

## The premise

Hashin Jithu cleared the UPSC Civil Services Examination in 2021 (AIR 553). Toppers Copy is a
non-commercial way of giving back: the answer copies that rank-holders wrote in coaching mock tests
are published as PDFs scattered across ForumIAS, Vision IAS, NextIAS, Lukmaan IAS, GS SCORE, Rau's
and others. A student who wants to see how a topper actually answered a specific question has no way
to find it. This site is that way.

> "The website is designed to give students an opportunity to improve their performance in the UPSC
> Mains examination by going through the answer sheets of toppers." — 2026-09-14

---

## INTENT-1 — The unit of value is the question, not the PDF

*Stated 2026-09-14, and implicit in the whole build.*

Anyone can host a list of PDF links. What this project has that nothing else does is
**26,621 questions mapped to the exact page of the exact copy that answered them**, across 1,694
toppers — built by reading every PDF with Gemini and extracting the questions.

> "I have basically created a repository of all those PDFs with a database of searchable questions.
> So, this is being done by using Gemini. I am reading all the PDFs and extracting questions."

**Consequence for every future decision:** the PDFs are commodity, the mapping is the moat. Ask of
any proposed feature whether it deepens the question-level mapping or dilutes it.

*Not machine-checkable. Guides prioritisation.*

---

## INTENT-2 — Loading speed is not a nice-to-have, it is the product

*Stated 2026-09-14, emphatically and more than once.*

> "Speed of loading is very crucial, so suggest excellent ways to reduce it and also make sure that
> the search option is fast and usable to the students."

The audience is UPSC aspirants in India, many on mid-range Android phones on patchy mobile data.
A site that is fast on a MacBook and slow on a ₹8,000 phone has failed the actual user.

**Enforced by:** the gzip budgets at the top of `tools/check.mjs` (boot, `app.js`, each question shard).

---

## INTENT-3 — It must feel smooth, on a phone as much as a laptop

*Stated 2026-09-14.*

> "The end user should feel absolute smoothness while using the website, both on laptop as well as
> on mobile."

"Smooth" is not a vibe; it decomposes into things that can be measured: no layout shift, no long
main-thread blocks, no lost keystrokes, no scroll jumps, no false "no results", and screen readers
that are actually told what happened.

**Enforced by:** `INV-12` (`#resultmeta` is a live region) in `tools/check.mjs`; the never-a-false-zero rule is
DECISION-6, kept as one boolean in `renderBrowse()`.

---

## INTENT-4 — Free, static, and nothing is re-hosted
*Credit clause (crediting upsckata.com on the live site) SUPERSEDED by INTENT-10, 2026-09-17. The "hosts no answer copy and
never will" clause is SUPERSEDED by INTENT-13 (2026-11-09), taking effect when the R2 mirror starts serving (`data/pdf-mirror.json`
`_meta.base` set). No backend / nothing in the request path that costs money is still active.*

*Standing, from the project's origin.*

Every "Open PDF" link points at the site that published the file. Toppers Copy hosts no answer copy
and never will — that is both the ethical position and the reason publishers have not objected. The
question-level database itself is mirrored from
[upsckata.com "Topper Copies"](https://toppercopies.upsckata.com/), which must be credited
prominently (README, About, footer, JSON-LD, `llms.txt`).

No backend, no accounts, no paid service in the request path. This is what makes the project cost
nothing to run and impossible to enshittify.

**Enforced by:** `INV-1` (no self-hosted copy URLs), `INV-5` (credit present), `DECISION-1`.

---

## INTENT-5 — Community submissions, but never unmoderated

*Standing.*

Students submit missing copies and topper corrections through a GitHub issue; a collaborator adds
the `approved` label and a workflow merges it. Submitted content reaches the live site, so it is
treated as hostile input until a human has looked at it.

**Enforced by:** `INV-2` (no script-capable URL schemes reach the data), plus the validation in
`.github/scripts/apply-submission.mjs`.

---

## INTENT-6 — Documentation that lies is worse than no documentation

*Stated 2026-09-14, in the request that created `docs/`.*

> "the repo should be designed in such a manner that such information is not lost, and when you are
> working on a later time with a new context, you can pick it up from there and understand the logic
> behind it."

The failure this guards against is specific and has already happened twice here: the README claimed
three optimisations that did not exist, and `CLAUDE.md` carried a stale number that led a correct
decision process to the wrong conclusion. Both were only caught by measuring.

**Enforced by:** `INV-6` (README cannot claim absent optimisations or deleted files), `INV-7` (docs cannot
link to files we do not deploy), and the session protocol in `docs/MEMORY.md`.

---

## INTENT-7 — The repo must carry its own memory across sessions

*Stated 2026-09-14. This is why `docs/` exists.*

> "when we start a repo, we work on it based on the ideas we get as we go forward in the project and
> you make the code. But over the time the context is lost when a new chat is being launched"

And, specifically, that testing must follow from intent rather than float free of it:

> "There should be a central source of truth inside the repository that learns from my requests
> across various chat sessions. The testing must be aligned to the ideas shared there."

**Enforced by:** the structure of `docs/` itself; every check in `tools/check.mjs` cites the
`INTENT-n` or `DECISION-n` it exists to protect, so a future session can always ask "why is this
rule here" and get an answer.

---

## INTENT-8 — Only the machinery the goals need, and code the owner can read end to end

*Stated 2026-09-15.*

> "I genuinely suspect that we have overengineered many stuff through the periodic audits that we
> did. I want you to go through them and see that we are only doing the absolutely necessary stuff
> to meet the goals of the website — which is an easy to load (fastest) website that is completely
> searchable. Also the searching must support both question plus name of toppers (some students
> want questions answered by a specific topper). Refactor code if required. I want to be able to
> completely read and understand this code."

Every product feature stays. What goes is machinery whose only job was to keep other machinery
honest. The test for any future change: can it be explained in two sentences, and does it make the
complete result reach the screen sooner — not merely a count?

**Enforced by:** `DECISION-17`; the `app.js` gzip budget in `tools/check.mjs` (growth there means
machinery crept back); the README-honesty check.

---

## INTENT-9 — An Interviews tab, from upsckata's own interview-transcript archive

*Stated 2026-09-15.*

> "add an 'interview' tab to this website by taking full data from this website:
> https://upsckata.com/interviews … you don't have to specifically credit it for it"

A separate corpus from the GS/Essay `questions.csv` core (INTENT-1's "credit upsckata everywhere"
does not apply here — Hashin was explicit this source needs no credit). 3,863 UPSC Personality Test
transcripts: board, candidate, DAF topics, hobbies, education, mock coachings, and the full
question-by-question transcript.

**Consequence for every future decision touching Interviews:** this is "add," not "integrate" — do
not fuzzy-match candidates to existing toppers, do not assume it should be as tightly woven into
search/SEO as the copies feature, unless Hashin asks for that explicitly. See DECISION-19.

*Not machine-checkable. Guides scope for anything touching the Interviews tab.*

---

## INTENT-10 — Rebrand to "Topper's Copy by Hashin"; stop crediting upsckata on the live site

*Stated 2026-09-17. Supersedes the credit-prominence clause of INTENT-4.*

> "rename the website to 'Topper's Copy by Hashin' and update it in the seo docs and llm.txt and
> everywhere else. remove links to upsc kata from the website, and don't explicitly mention them in
> the about section."

Two changes, both scoped to what a site visitor sees — asked and confirmed in the same session:

1. **Brand.** Every user-facing name string — `<title>`, meta/OG/Twitter tags, JSON-LD `name`
   fields, the manifest, generated static pages (`topper/`, `question/`, `paper/`, `optional/`,
   `toppers*.html`), `llms.txt`, and the About/footer copy — reads "Topper's Copy by Hashin" (the
   manifest's `short_name`, which Android truncates on the home screen, stays the shorter
   "Topper's Copy"). Source comments and `package.json` also updated for consistency, though those
   are not user-facing.
2. **Credit.** Hashin confirmed (asked directly, since this contradicts INTENT-4's own "must be
   credited prominently" and the `INV-5` check as it stood) that the *live site* — `index.html`
   (About section, Interviews tab, footer), `llms.txt`, and the generated JSON-LD — should no longer
   name or link upsckata.com, and the About section should describe the question database's origin
   in generic terms ("earlier open community compilations of these same public answer copies")
   rather than naming a specific source. He explicitly scoped this to the live site: `README.md`,
   `CLAUDE.md`, `docs/` and `dataset/README.md` (maintainer-facing, not shown to a visitor) keep the
   factual upsckata provenance note, so the repo's own history of where the data came from is not
   lost — consistent with `docs/MEMORY.md`'s rule against documentation that lies about the past.

**Consequence for every future decision:** do not re-add an upsckata name or link to `index.html`,
`llms.txt`, or any `build.js`-generated page without asking Hashin again first — this was a
deliberate, confirmed reversal of a standing ethical position (INTENT-4), not an oversight to "fix."
See DECISION-20 for the mechanics and what was rejected.

*Enforced by the (updated) `INV-5` — now checks `README.md` only.*

---

## INTENT-11 — Stay on GitHub Pages; no Netlify
*2026-10-04 · Hashin, in chat*

Hashin does not want to move hosting to Netlify ("i don't want to set netlify"). Do not propose it again. The
brotli / long-cache gap that a CDN would close (PERF-AUDIT-2026-10-03 §6) is therefore handled in-repo only:
DECISION-27's content-hashed shard URLs + cache-first service worker. The remaining CDN options — Vercel (same shape as
Netlify) and Cloudflare (whole-domain nameserver move, iCloud-mail risk) — are listed in the audit but are **not**
wanted unless Hashin raises them himself.

## INTENT-12 — VisionIAS copies must open again, on VisionIAS's new links
*2026-11-09 · Hashin, in chat*

> "what Vision IAS has done is that they have changed the old links and is now hosting them on new randomized links … I only want
> you to show the new links on the website. So these copies will become again accessible. Also I want you to look at all the copies
> that have been already indexed on Gemini … once you have a one-to-one linkage of the older links and the new links you can use
> them to restore the questions and if there are any left out PDFs you can put them on the OCR list and get them completed."

Show only the new links where a new link exists; keep every question already OCR'd; queue any VisionIAS PDF that is live but has no
questions for OCR. Done as DECISION-31. (He also asked for a low-cost PDF mirror run by GitHub Actions; that is **on hold** — see
the 2026-11-09 SESSIONS entry — until he chooses private R2 or public Internet Archive.)

## INTENT-13 — Mirror the PDFs in R2 and serve them from there; keep a record of every file
*2026-11-09 · Hashin, in chat*

> "i want you to upload the files to R2 so that they are accessed from there. Keep a record of all file names so that we can work on
> them later in case some goes missing - they all should be able to be referenced. especially since we have OCRd many files already"

Earlier the same day he had first answered "private backup", then asked for the files to be "accessed from there" — the later, explicit
instruction is what is recorded. Every copy that can be fetched is copied to Cloudflare R2, the site links to the R2 copy, and a manifest
names every file, with the old VisionIAS URL that its OCR rows still carry. Done as DECISION-32. **Consequence he accepted by asking:** the
site now distributes publishers' PDFs itself, so the wording "nothing is re-hosted" must change at the moment serving starts (INV-21 fails
until it does). Costs ~$1/month beyond R2's free 10 GB; no egress fees.

*Refined 2026-11-10, Hashin, in chat:* "R2 should be served only when the original link is down. fuse that into github actions nightly runs."
So the default link is the publisher's; the nightly run checks the originals and the site falls back to R2 only for dead ones (DECISION-32 amendment). He also asked that
all learnings and future instructions be written into the repo (`docs/MIRROR.md`, `CLAUDE.md`, `docs/MEMORY.md`) and that changes be merged and pushed so they are live.


## INTENT-14 — Search may match only at the start of a word, in exchange for a fast cold search
*Hashin, 2026-11-05: chose "Build the token index" after being told "federal" would still find "federalism" but "ism" would not.*

Search speed that stays flat as OCR adds questions outranks matching inside words. "water" not finding "groundwater" is an
accepted cost. Implemented by DECISION-33.

---

## INTENT-15 — Upload every available VisionIAS copy to R2 first; open a GitHub issue whenever a VisionIAS link is unavailable
*2026-11-10 · Hashin, in chat*

> "use github actions to upload all vision ias copies presently available to R2 since they may change links later. when the links are unavailable
> at any point, open github issues with full data of their unavailability"

VisionIAS moved its files once already (DECISION-31) and may again, so its 1,504 reachable booklets are mirrored before any other host's, and a failure is
reported where he will see it (GitHub emails issues) rather than only recorded in the manifest. Done as DECISION-34.

## INTENT-16 — Run the Internet Archive snapshots routinely through GitHub Actions
*2026-11-10 · Hashin, in chat*

> "i want you to run it routinely through the github actions"

The `tools/wayback-save.mjs` pilot (so the site can later offer an archived copy when a publisher's file disappears) should run on a schedule, not by hand. Done as DECISION-36.

## INTENT-17 — Keep only VisionIAS in R2; drop the rest once the Internet Archive holds it, automatically
*2026-11-11 · Hashin, in chat*

> "3 and drop the mirror when internet archive ledger covers them. built it into the github actions"

R2 had grown to 75.56 GB (5,508 files, none served — every original was up). He chose to keep the VisionIAS copies in R2 permanently and to release every other mirrored file as the Internet Archive ledger covers it, as a step of the nightly Actions rather than by hand. Done as DECISION-37.

## INTENT-18 — Practice, OCR and topic links for every optional subject
*2026-12-01 · Hashin, in chat*

> "Ensure that the "practice a question" feature is implemented for all optionals, Also, ensure that the O C R covers through them. Also find out
> the topic linkages of individual questions so that the student can choose the topic from which they see the questions and compare between toppers."

Three wants: every optional subject practisable; the OCR reaching every optional copy (it skipped clustered members and all of Mathematics); and each
optional question tied to its syllabus topic, so a student picks a topic, sees its questions, and compares the toppers who answered each. Done as
DECISION-40. Not reachable yet: Psychology (all four copies are dead VisionIAS links) and the Public Administration copies that are Drive folders (64 after the re-sweep).

## INTENT-19 — Use every free Gemini model that can do the OCR, benchmarked first
*2026-12-01 · Hashin, in chat*

> "check the gemini to see if any better Models are available for the daily OCR runs … give me a detailed list of all available options that I can use
> in free tier." Then: "Yes, benchmark them" and "also i have added some copies now, so volume will pick up. integrate all models accordingly".

Two wants: more free capacity for the nightly OCR, because the queue is growing again (DECISION-39's +1,280 copies, DECISION-41's Lukmaan folders
at ~6,900 requests), and no drop in reading quality to get it — a model joins the nightly set only after `bench` scores it against typed questions.
Done as DECISION-42. Still free: no paid tier, no billing on the project.

## INTENT-22 — Interview pages, optional topic pages and no sitemap-only pages (2026-12-12)
Hashin, after the SEO audit: "Add the interview pages to the sitemap. … the optional subjected topic pages, use it. Also fix … add the 15 optional topper pages." Also: check llms.txt carries
the right counts, and do not lose the site's presence in Google's AI answers. Built as DECISION-53 (guard: INV-27).


## INTENT-23 — New and removed pages are announced to search engines (2026-12-12)
Hashin, after the SEO release: "set up IndexNow". Free and static like the rest; a search engine's outage must never break a
deploy. DECISION-54.

## INTENT-24 — Run on the latest Node, proven before it ships (2026-12-12)
Hashin: "upgrade everything to the latest Node and see how much the migration can take", tested so that it can be deployed without
breaking the system. It may wait for running jobs. DECISION-56.

## INTENT-25 — Analytics should count real visits, static pages included (2026-12-12)
Hashin asked whether any Actions job or backend affects the Google Analytics numbers, and on hearing that static pages were untracked and local runs counted: "Yes, fix both", and "see if it will
affect the performance of the site". Done as DECISION-58 (guard: INV-29).

## Open questions Hashin has not settled

Record them here rather than guessing. Move them into an `INTENT-n` once he decides.

- **Hosting.** Whether to leave GitHub Pages (gzip only) or move to a Brotli-serving host. The
  1,078 KB saving measured in `docs/archive/PERF-UX-AUDIT-2026-09-14.md` D2 was against the old
  five-file search payload; re-measure against today's one-shard-per-query model first.
- **Question-first as the default view.** The per-question pages are probably the strongest SEO
  surface, and a student's real query is "how did toppers answer this", not "show me X's GS2 copy".
  Needs Search Console data before deciding (`docs/archive/PERF-UX-AUDIT-2026-09-14.md` Phase 7).
- **How far to push Gemini.** *Settled 2026-12-14: Hashin said do it — DECISION-71 asks for the syllabus node in the same OCR request.* Asking for structured JSON (including the syllabus node) in the same
  OCR pass would close the 44 % syllabus-mapping gap at no extra API cost. Not yet green-lit.
- **Pre-rendering the first page of result cards.** PageSpeed's mobile CrUX field data (2026-09-15)
  showed CLS failing (0.2) but LCP/INP already "Good" — traced to the `#results-skeleton` collapsing
  into 25 real cards once `copies.json` loads. Fixed for now with a reserved `min-height` on the
  skeleton (measured live: ~3000px desktop / ~3680px at 375px). Considered instead: have `build.js`
  render the first page of cards as real HTML (it already computes default sort order and writes a
  similar block for the `<noscript>` fallback) and have `app.js` hydrate rather than rebuild —
  would fix LCP/CLS/INP together but needs a second card-summary renderer kept in sync with
  `copyCard()` in `assets/app.js`. Rejected for this pass: not necessary to fix what's actually
  failing, and adds ongoing complexity the day after DECISION-17/PR #7 deliberately removed some.
  Revisit only if CLS is still bad after the skeleton fix, or if Search Console ever shows Core Web
  Vitals costing rankings.
- **Full-text search inside interview transcripts, and per-interview static SEO pages.** Both deferred
  in DECISION-19's v1 (metadata-only search; no `interview/<slug>/` pages) — real future value, but
  each is a second data-loading path or a second static-page generator, more than "add a tab" asked
  for. Revisit if Hashin wants the Interviews tab to be as searchable/crawlable as the copies feature.
- **`fromFilename()`'s AIR/year regexes silently fail on a very common filename shape.** Both
  `build.js`'s AIR and year patterns end in a trailing `\b`, which requires a non-word character
  after the digits — but fails whenever the number is immediately followed by another underscore
  (`AIR_377_Sample`, `2025_Toppers`), which is common. It even breaks the function's own doc-comment
  example, `Shakti_Dubey_AIR-1_2024_GS1.pdf`. Found 2026-09-19 while fixing the "Gaurav Kumar"
  collision (DECISION-22). Likely fix: replace `\b` with `(?!\d)` in both regexes (verified to work
  ad-hoc, not yet applied). Deferred because it's dataset-wide — fixing it will very likely surface
  previously-null AIR/year on other existing copies, a bigger and more visible change than the
  one-name fix it was found alongside, and deserves its own deliberate look rather than a drive-by.
- **Multiple `GEMINI_API_KEY`s / Google Cloud projects for `ocr-gemini.yml`.** The free daily quota
  is per (project × model), so a second key from a separate project would get its own independent
  500/day-per-model bucket — a real multiplier on top of DECISION-21's concurrency fix. Hashin asked
  to hold off until the concurrency fix's real-world effect on a single key is known (2026-09-18).
  If he gets extra keys, `ocr-pipeline.mjs gemini` needs to accept a pool of keys, not just one.

## INTENT-20 — Every UPSC Mains previous-year question, on the site and in Practice
*2026-12-02 · Hashin, in chat*

> "Take all previous year questions from this [upsckata.com/pyq-mains/gs1] and add it to our website. Also include these questions in the practice a question option." Then: "Yes, build it. Also, add IFos questions,
> create static seo pages as well, also optimise for load times and don't affect the overall performance of the website."

Wants: the PYQs themselves (not just the ones toppers happened to answer) browsable and practisable; IFoS included; static pages people can find by search; no cost to a visitor who never opens them. Done as DECISION-46.

## INTENT-21 — Know exactly which copies OCR has not read fully, so later passes can fix them
*2026-12-08 · Hashin, in chat*

> "In papers like the one linked, they have given one page full of questions printed and other as handwriting notes … See if they are covered in the OCR …
> I want it to be clearly recorded with the OCR on which all papers are not properly done. And I want a list of papers for which the entire questions are
> not abstracted properly … so that on a later iteration, I can work through different algorithms … taken care in future runs of OCRs, GitHub Actions."

Wants: a durable, current list of under-read copies, and the reason for each (question-paper layout in particular), to drive later OCR methods. Done as DECISION-48;
the fixes followed the same day ("start on the pipeline fixes in OCR-GAPS.md"): DECISION-49. Item 4 (cluster members borrowing a
sibling's questions): Hashin chose "read cluster members too" — DECISION-50.

- **A search-only backend (2026-12-01).** Hashin asked whether "a server backed model is better for us" and to prototype it, checking first whether it is
  necessary. It is not: per-copy question files, static, gave nearly all the gain (DECISION-55).

## INTENT-26 — Page links must land on the page, and Practice must only show questions a topper answered
*2026-12-14 · Hashin, in chat*

> "when you are directly linking … to a certain page, it is not loading properly in the Google Drive files … Fix it. Also, in certain questions, the practice
> [a] question is showing questions for which no answer has been written by the topper. So, in the next step, we are thinking about adding the reading of the
> handwriting answers … So please see how we can include it so that the questions without no answers written are [not] showing up in the practice a question segment."

Wants: a page link that opens that page; Practice limited to questions with a written answer, with handwriting reading as the next step. Partly done as
DECISION-68: Drive cannot be made to jump from a URL; question-paper pages no longer count. DECISION-69: blank answer pages are found by their ink and no
longer count either (built; the pass over all copies has not run). Still open: essay copies, and reading what was written. DECISION-73: page links that
opened the page before the question are being corrected from a ledger (the pass over the suspect copies has not run).

## INTENT-23 — Keep search rankings and AI recommendations (2026-12-27)
Hashin: "we have gone down in both search rankings and llm recommendation. fix it." A URL that search engines hold must keep working.
