# FAQ

## For students

**Is it really free? What's the catch?**
It is free, has no ads and no accounts. It is static files on GitHub Pages; there is no server bill that would force
monetisation (DECISION-1). The only recurring cost is a small Cloudflare R2 bucket (~$1/month at most) for VisionIAS
backups, which the owner pays.

**Where do the PDFs come from? Do you host them?**
From the institutes and toppers who published them. "Open PDF" goes to the **publisher's own file**. A backup copy is
kept, and the button switches to it automatically **only if the publisher's link is dead**. See
[PDF mirror & archive](PDF-Mirror-and-Archive.md).

**Why did a search for "groundwater" find nothing when "water" has results?**
Search matches the *start* of words. `groundwater` should match itself; `water` will not match inside it. If you
type the full word and still see nothing, it may just not be in any readable question yet — the copy might be
link-only. See "Why does a copy show no questions?".

**Why does a copy show no questions?**
About 3,250 GS/Essay copies (and some optional-subject copies) are *link-only*: we know the PDF exists but its pages haven't been OCR'd yet. A nightly job reads
them with Gemini on the free tier; they gain questions as it drains the queue. Some will never be readable (dead
VisionIAS links, Google Drive folders awaiting handling, handwritten prompts with no printed question).

**A question is wrong / garbled / on the wrong page.**
Click **Report a problem** on that question — it opens a pre-filled GitHub issue. Or open the issue form directly
(see [Contributing](Contributing.md)).

**A topper's AIR or year is wrong or missing.**
Use **Submit → Fix topper data**. AIRs shown with ✓ were verified by a maintainer; others come from file names
(`AIR-12`, or a unanimous `rank_12`) or from the publisher's page.

**Two different people are shown as one topper (or one person as two).**
Name folding only collapses spelling variants (case/punctuation). Genuinely different people with the same name are
split by hand using an AIR tag, e.g. `Gaurav Kumar (AIR 377)` (DECISION-22). Report it via an issue.
There's also a list of ambiguous names awaiting a maintainer's decision in
[Roadmap & open questions](Roadmap-and-Open-Questions.md).

**Can I download the data?**
Yes — `dataset/` (CSV and JSON, CC BY 4.0), linked from the About tab. It contains links and question text, never PDFs.

**Why do some VisionIAS copies say the host no longer serves them?**
VisionIAS re-hosted its files in November 2026. Of 4,027 listed booklets only ~1,525 have a file; the rest are dead on
VisionIAS's own site. Their questions stay searchable. See [PDF mirror & archive](PDF-Mirror-and-Archive.md).

**Does it work offline?**
Pages and data you've already loaded are cached by the service worker. PDFs open from the publisher, so those need a
connection.

**What does the Interviews tab have to do with copies?**
Nothing technically; it's a separate archive of interview transcripts added at the owner's request. Candidates are not
linked to topper profiles. See [Interviews](Interviews.md).

**Is this affiliated with UPSC or coaching institutes?** No.

## For contributors and moderators

**How do I add a copy?**
Submit tab → *Add a copy*. It opens a pre-filled GitHub issue (you need a GitHub account). A moderator reviews and
approves. See [Contributing](Contributing.md).

**What exactly makes a good submission?**
A working, public (no login) PDF link of a genuine UPSC CSE Mains **topper's** answer copy; the topper's name; the paper
or optional subject; AIR/year if you know them. State where you found it.

**How long until it's live?**
After a moderator adds the `approved` label, about 1–2 minutes (the workflow commits and the deploy rebuilds).

**Can I become a moderator?**
Moderators are repo collaborators with the Triage role. Ask the owner; see `MODERATORS.md`.

## For developers

**Why vanilla JS with no framework?**
The critical path is the product. React + ReactDOM is ~40 KB gzipped before any app code; the entire app is ~30 KB. A UI
that is "a list and a dialog" gains nothing from a framework (DECISION-2). A check fails the build if framework or
module syntax reaches `app.js` (INV-8).

**Why isn't there a backend / search API?**
DECISION-1 (free, static). In December 2026 a search-only Cloudflare Worker was prototyped and measured; per-copy
static files captured most of the gain without a server, so the Worker was not shipped (DECISION-42, proposed). See
[Search & performance](Search-and-Performance.md).

**Why are the generated files not in git?**
They are ~40 MB and change on every rebuild. CI regenerates them on every deploy (DECISION-4); INV-10 fails if a
generated path is tracked.

**The README says X but the code does Y.**
Believe the code, fix the README in the same commit, and consider adding a check (this has happened twice —
INTENT-6). INV-6 already blocks the README from claiming optimisations or files that don't exist.

**Why is there so much documentation in `docs/`?**
Chat context doesn't survive a session; the repo must. See [Project memory & decisions](Project-Memory-and-Decisions.md).

**Can I use Netlify/Vercel/Cloudflare Pages for hosting?**
The owner ruled out Netlify (INTENT-11). Don't propose it again unless he raises it.
