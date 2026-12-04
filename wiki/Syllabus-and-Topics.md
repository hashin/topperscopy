# Syllabus & topics

Questions are tied to **syllabus topics** so a student can study a topic instead of a paper, and compare toppers who
answered questions on it. Topics appear in four places: the Browse **syllabus filter**, **Practice** (Optional → Subject →
Topic), the **Optionals tab** "Show" picker, and `?syl=<node id>` share links.

## Files

| File | Role | Deployed? |
|---|---|---|
| `data/syllabus.json` | hand-authored GS1–GS4 + Essay syllabus, two levels. `nodes[]` = `{id, t, kw:[…]}` — `kw` are lowercase phrases scored against each question. | read by `build.js` only (still deployed for old cached apps; to be dropped from the deploy later) |
| `data/syllabus-optionals.json` | one entry per optional subject, keyed exactly as `optionals.json` spells it; nodes grouped `g` = Paper I / Paper II; `min` = 3. IFS reuses GS via `same`. | **not deployed** (DECISION-40) |
| `data/syllabus-overrides.json` | *(optional — absent today)* pin a question to node(s); key = `qKey()` of the text (or any merged wording) | build only |
| `data/topics.json` | **generated.** ids, titles and Paper I/II groups for every paper and subject, **no keywords** (~10.5 KB gzip) — the only syllabus file the app reads | yes |

Node counts today: GS1 15, GS2 18, GS3 17, GS4 11, Essay 10; optionals — Sociology 23, PSIR 37, Anthropology 34,
Geography 21, History 25, Public Administration 22, Law 12, Economics 14, Medical Science 13, Philosophy 4, Chemistry 4,
Mathematics 13; Forest Service (IFS) reuses the GS nodes. Psychology has no syllabus yet (no readable copy).

## How a question gets its topics (`mapSyllabus()` in `build.js`)

1. If an override exists for the question's wording (or any `aka` wording merged into it), use it.
2. Otherwise score each node of the question's **own paper**: for every keyword that occurs in the lowercased text, add
   `min(keyword length, 24)` — longer phrases are stronger signals.
3. Keep the **top two** nodes scoring at least the paper's threshold: **8 for GS/Essay, 3 for optionals** (one
   subject-specific term is evidence *inside* a single subject).
4. **Optional-subject keywords must start a word** — otherwise "cultural" would fire inside "agricultural" and "sco"
   inside "Moscow". GS mapping keeps plain substring matching, byte for byte unchanged.

Question rows carry the node ids (third element). `copies.json.sylN` carries question counts per node for the filter's counts.

## Coverage (2026-12-01, DECISION-40)

Questions that received a topic: Sociology 93 %, PSIR 88, Public Administration 99, Law 93, History 89, Anthropology 94,
Mathematics 86, Geography 90, Medical Science 91, IFS 80, Economics 83, Chemistry 96, Philosophy 92. The rest are mostly
context-less sub-parts or GS questions filed under an optional in the source.

**INV-25** keeps this honest: every optional subject with questions has a syllabus, every topic id in a shard exists in
`topics.json`, and each subject with 40+ questions gives ≥ 75 % of them a topic. If it fails after an OCR batch, the new
text uses vocabulary the keywords don't cover — add keywords.

## Authoring tips

- Keywords are lowercase phrases; prefer phrases over single generic words ("demand", "management", "z =" misfired).
- After editing, run `node build.js` — the console prints per-subject coverage ("topics  optional questions with a topic: …").
- Sample 15–40 mapped questions by hand per subject; tighten a node's keywords before touching `min`.
- To fix one question, add its `qKey()` to `syllabus-overrides.json` instead of distorting keywords.
- Mathematics/Statistics question text is LaTeX in the source; the build converts it for display, and matching runs on the
  converted text.

## Not yet done

Asking Gemini for the syllabus node in the same OCR pass would cut the unmapped remainder at no extra API cost; not
green-lit by the owner. Listed in [Roadmap & open questions](Roadmap-and-Open-Questions.md).
