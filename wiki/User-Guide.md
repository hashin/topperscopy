# User guide

How to use <https://topperscopy.hashin.me>. No account, nothing to install. Works on a phone, and offline once visited.

## The five tabs

| Tab | What it is for |
|---|---|
| **Browse** | The main screen. Search by topper name or by topic; filter; read cards; open PDFs; practise. |
| **Optionals** | Optional-subject copies (Sociology, Anthropology, History, PSIR, Geography, Mathematics, Law, …) with a subject grid and topic browsing. |
| **Interviews** | 3,863 UPSC Personality Test (interview) transcripts. A separate collection — see [Interviews](Interviews.md). |
| **Submit** | Add a missing copy, fix a topper's AIR/marks, or volunteer. See [Contributing](Contributing.md). |
| **About** | Credits, where the PDFs live, how moderation works, the full static index and downloadable dataset. |

The tab is in the URL hash (`#optionals`, `#submit`…), so you can bookmark or share it.

---

## Browse: searching

Type in the single search box. It understands **topper names** and **words inside questions** at the same time.

| You type | You get |
|---|---|
| `shakti dubey` | Shakti Dubey's copies (a name match). |
| `federalism` | Every copy that has a question containing a word starting with "federalism". Cards show only the matching questions, with the page each is on. |
| `dubey ethics` | **Shakti Dubey's copies whose questions mention ethics.** Words that appear in a topper's name are used to pick the topper; the rest must be found in that topper's questions. |
| `cooperative federalism` | Copies with one question containing *both* words (**All words** mode). |
| `"cooperative federalism"` mode = **Exact phrase** | Only questions where the words appear side by side, in that order. |

Rules worth knowing:

- **Case and punctuation don't matter.** `E-Governance`, `e governance` and `e-governance` all work.
- **Words match from the start of a word.** `federal` finds "federalism"; `water` does **not** find "groundwater";
  `ism` finds almost nothing. This is a deliberate speed trade-off (INTENT-14). Search for the word as it would begin.
- **A single letter or number is a whole word**, not a prefix.
- **Never a false zero.** While the app is still fetching the data it needs, the result line says
  *"Searching inside N copies…"*. A "0 copies" is only shown when it is true.

### Filters (tap **Filters** on a phone)

- **Show — Copies / Questions.** *Copies* lists one card per PDF. *Questions* lists each distinct question once, with
  the toppers who answered it underneath — the best view for **comparing** answers.
- **Paper chips** — GS1, GS2, GS3, GS4, Essay, Other, **Optionals**. "Other" holds copies whose paper is unlabelled
  (e.g. unlabelled "Test N" booklets).
- **Search mode** — *All words* or *Exact phrase*.
- **Syllabus topic** — pick a UPSC syllabus node (GS papers first, then each optional subject); the list narrows to
  questions mapped to it. See [Syllabus & topics](Syllabus-and-Topics.md).
- **Topper**, **Source** (the coaching site), **Year** — drop-downs.
- **Sort** — *Best match* (default), *Newest year, best rank first*, *Best AIR first*, *Topper A–Z*, *Most questions*.

Everything is reflected in the URL (`?q=`, `?paper=`, `?syl=`), so a search can be bookmarked or sent to a friend.

### Reading a card

- Header: topper, AIR, exam year, paper, source. A **✓** means a maintainer has verified the rank/year; without it,
  the figures are crowd-sourced or inferred from file names.
- Tags may include the topper's **Telegram channel** when one is known (45 are on record).
- **Open the card** to see the questions found in that copy. Each question has the page number and an **Open PDF**
  link that jumps to that page. Long questions show a cut-off with "…" until their remainder loads.
- A card for a copy with **no question text yet** (a *link-only* copy) still opens the PDF; its questions will appear
  once the nightly OCR has read it.
- **Report a problem** on a question opens a pre-filled GitHub issue (garbled text, wrong paper, wrong page).
- If the publisher's file is gone, the button switches to the backup copy on its own. If a host is known to refuse
  access, the button is dashed and the card says so; the questions remain searchable.
- Results show 25 cards at a time; **Show more** appends in place.

### Toppers and questions have their own pages

Every topper has a static page (`/topper/<name>/`) listing all their copies. Every question answered by two or more
toppers has a page (`/question/<slug>/`) listing each topper's answer with a page link. These pages work without
JavaScript and are what search engines index. `toppers.html` is the complete JS-free index.

---

## Practice a question

Press **Practice a question** (top of Browse).

1. Choose a scope: **Any** paper, a specific GS paper, Essay, or **Optional → Subject → Topic**.
2. You get a random past question. The picker favours questions several toppers answered (at least 3 where possible,
   counting only copies whose PDFs still open) so there is something to compare.
3. Below the question: *"N toppers answered this"*, each with AIR/year and an **Open PDF** link to the page.
4. **Another question** draws the next one. Questions you've already seen are skipped until you've been through the pool.

Your history and daily streak are stored only in your own browser (`localStorage` key `tc-practice`). Clearing site
data resets it. A subtle nudge on the button shows if you haven't practised today.

---

## Optionals tab

- A grid of optional subjects, each with copy and question counts.
- Pick a subject and use the **Show** picker: **Copies** (default) · **Every question** · or a **single topic** from
  that subject's syllabus (Paper I / Paper II groups). A topic lists its questions, most-answered first; each opens to
  the toppers who answered it, with page links — a topic-wise way to compare toppers.
- **Practise** on a subject (or a topic) jumps straight into Practice with that scope.
- The search box here also matches question text once that subject's data has loaded.
- Optional copies also appear in Browse via the **Optionals** paper chip.

Subjects currently included (14 as of 2026-12-04): Sociology, PSIR, Anthropology, Mathematics, Public Administration, Law, Geography, History, Economics, Medical Science, Philosophy, Forest Service (IFS), Chemistry and Psychology. Psychology and some Public Administration copies currently have **no question text**
because their PDFs are dead links or Drive folders awaiting OCR.

---

## Interviews tab

Search 3,863 interview transcripts by candidate name, board, DAF topic, hobby or education; filter by board, year,
optional subject and home state. Open a card to see who asked what. Only the metadata is searched — the full
transcript loads when you open a card. Details: [Interviews](Interviews.md).

---

## Small things

- **Dark mode** — the sun/moon button in the header (remembered in `tc-theme`).
- **Offline / repeat visits** — a service worker caches the app and data; revisits are mostly local.
- **Saver-friendly** — on Save-Data, 2G or 3G connections the app doesn't download extra data in the background.
- **Phone layout** — below 680 px the header drops blur effects and inputs are 16 px (so iOS Safari doesn't zoom).
- **No JavaScript?** The page includes a `<noscript>` summary; `toppers.html` lists everything.
- **Privacy** — Google Analytics 4 counts page views and the events listed in
  [SEO, analytics & dataset](SEO-Analytics-and-Dataset.md). There are no accounts or cookies for login.

## Tips for getting the most out of it

1. **Start broad, then add a topper**: `ethics` → then `ethics <name>` to see one person's approach.
2. **Use the Questions view** with a topic filter to see one question answered by five toppers side by side.
3. **Exact phrase** is best for a famous quote or a known PYQ wording.
4. **If something isn't found, try the stem** — `corrupt` (not `corruption`'s variants) or a shorter word.
5. **Check the PDF page.** OCR is good but not perfect; the page link is the ground truth.
6. **Missing a copy?** Use [Submit](Contributing.md) — it takes a minute.
