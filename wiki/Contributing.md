# Contributing

You do not need to know git. Almost everything a non-developer can add goes through **a GitHub issue**; a moderator
approves it with one click and automation does the rest. (You do need a free GitHub account to open an issue.)

## Ways to help

| I want to… | Do this |
|---|---|
| Add a missing topper copy (GS, Essay or optional) | Site → **Submit → Add a copy** |
| Correct or add a topper's AIR, exam year, or subject-wise marks | Site → **Submit → Fix topper data** |
| Report a garbled question, wrong paper, or link opening the wrong page | **Report a problem** on the question, or the "Report a wrong question or link" issue form |
| Help run the site | Site → **Submit → Be a volunteer** (details go to the site owner, nothing is stored on the site) |
| Code, docs or data changes | A pull request — see [Developer contributions](#developer-contributions) |
| Have your copy removed | Open an issue at <https://github.com/hashin/topperscopy/issues> |

## Submitting a copy

The **Add a copy** form collects: topper name (required), AIR, exam year, paper / subject (required), a **link to the
answer copy** (required), source / coaching, marks in this paper, subject-wise marks, a note about where you got it, and
optionally your name or handle for credit. **Open pre-filled GitHub issue** creates an issue labelled `submission` +
`copy`.

A good submission:

- is a **publicly reachable PDF link** (no login, no paywall, no "request access" on Drive);
- is a genuine UPSC Civil Services **Mains** answer copy by a **topper** (a rank-holder's own test or mock copy);
- names the right paper (GS1–4, Essay) or optional subject;
- says where it was found (the coaching site's page, the topper's channel…).

Not in scope: state PCS answer copies, model answers, notes, question papers, "how I prepared" articles.
Login-gated copies are rejected outright — a link only the submitter can open helps no one.

### Optional: let the browser estimate the questions

On the Submit tab, **Estimate the questions** reads a PDF *locally in your browser* (the file is never uploaded). It uses
pdf.js from a CDN, loaded only when you click. It extracts printed question headers and shows a count and preview,
and attaches a ready-to-merge CSV block to the issue. For scanned PDFs with no text layer an **OCR the printed
questions** button loads Tesseract.js (~13 MB, only on click) and reads the top ~42 % of each page — where the printed
question sits above the handwriting. It's a heuristic; a moderator reviews the result. See
[Question extraction & OCR](Question-Extraction-and-OCR.md).

For **GS/Essay** copies the question text is required for automatic merging (it goes into `data/submissions.csv`). If
the issue has none, the workflow will explain and hand it back to a maintainer. Optional-subject copies can be
accepted without question text (the nightly OCR can read them later).

## Fixing topper data

**Fix topper data** (`submission` + `data` labels) adds or corrects AIR, year and subject-wise marks. The values land in
`data/toppers.overrides.json` with `verified: true` once approved and show a ✓. Always include a source for the
number (the UPSC result PDF, the coaching page). Marks and ranks are crowd-sourced and may be wrong until verified.

If you want to do many at once: maintainers can run `node tools/missing-air.mjs dump` to get a CSV of toppers missing an
AIR, fill in `air`, `year`, `evidence`, and run `apply` — see the [Maintainer handbook](Maintainer-Handbook.md).

## Reporting a wrong question

"Report a wrong question or link" (`fix` + `ocr` labels) takes: the question text, what is wrong (garbled or cut off;
filed under the wrong paper; link opens the wrong page; …), and the copy link/page. Reports like "two different questions
are shown as one" are especially valuable — they tell the maintainer the near-duplicate merge rule
(`nearSame()` in `build.js`) needs tightening (DECISION-28).

## Moderating submissions

Moderators are **repo collaborators** (the *Triage* role is enough). See [`MODERATORS.md`](../MODERATORS.md).

1. Open the queue: <https://github.com/hashin/topperscopy/issues?q=is%3Aissue+is%3Aopen+label%3Asubmission>
2. Open the copy link. Check it is a **real topper copy** — right person, right paper, not a fake or a re-upload of
   paid material, link works without login.
3. Good? Add the **`approved`** label. That's all.

What the `Moderate submissions` workflow (`.github/workflows/moderate.yml`) then does:

```
issue labelled "approved"
  → confirm the labeller is a collaborator
  → .github/scripts/apply-submission.mjs parses the issue body and writes:
        optional-subject copy → data/optionals.json   (with questions[] if present)
        GS / Essay copy       → data/submissions.csv  (never questions.csv, the clean mirror)
        AIR / year / marks    → data/toppers.overrides.json
    (rejects any URL that is not http: or https: — INV-2)
  → node build.js  (validation: the build must still succeed)
  → commit only the source-file diff and push to main
  → comment a summary, label "merged", close the issue
  → push to main triggers deploy.yml → live in ~1–2 minutes
```

If it can't apply cleanly (e.g. a GS copy with no questions) it comments why and removes `approved`. You can then fix
the issue body and re-approve, or handle it by hand with the `extract.js` CLI.

**Rejecting:** close with a short comment; no label needed.

**Appointing a moderator:** repo Settings → Collaborators → add by username, role *Triage*; add a row to
`MODERATORS.md`. Remove them by removing the collaborator — they lose the ability to approve immediately.

> Security stance: submitted content reaches the live site, so it is treated as hostile until a human has looked at it
> (INTENT-5). Don't approve a link you haven't opened.

## Developer contributions

Pull requests are welcome. Read these first:

1. [Project memory & decisions](Project-Memory-and-Decisions.md) — the session protocol.
2. [Maintainer handbook](Maintainer-Handbook.md) — setup and common tasks.
3. [Quality gates](Quality-Gates.md) — `node build.js && npm run check` must pass.

House rules that will save a round-trip:

- **Branch first.** Never commit on `main`: every push to `main` deploys to production.
- **Edit only source-of-truth files** (see [Data model](Data-Model.md)). Generated files are gitignored.
- **Don't silently reverse a `DECISION-n`.** Supersede it properly or leave it alone.
- **Keep `app.js` small.** It has a 30 KB gzip ceiling that is deliberately tight. Plain ES5-ish JavaScript, no
  framework, no bundler, no TypeScript.
- **Public wording is part of a behaviour change.** If you change what the site does (e.g. what is hosted), grep every
  place that claims otherwise — README, `index.html`, `build.js` text, dataset README.
- **Never handle credentials.** Secrets are set by the owner with `gh secret set NAME`; never paste or accept them.
- **Do not re-add upsckata.com's name or link to `index.html`, `llms.txt` or any generated page** without asking the
  owner (DECISION-20 / INTENT-10). Repo-level docs keep the provenance note.

## Code of conduct, in practice

Be accurate (say what you verified, not what you meant to verify), be respectful of the publishers whose work is
linked, and prefer a visible "I don't know" to a plausible-looking wrong merge.
