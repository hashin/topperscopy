# Troubleshooting

Symptoms first. Student-side problems, then build, then Actions, then the backups.

## For students

| Symptom | What's happening | What to do |
|---|---|---|
| "Searching inside N copies…" | The question text for those copies is still loading; the site never prints a false zero | Wait a second or two; first searches fetch a small index plus the parts your cards need |
| "Search is unavailable" | A needed file couldn't be loaded even after one self-heal | Check your connection and reload; if it persists, open an issue (`report-question-error`) |
| Search shows fewer results than expected | Matching is **word-start**: "feder" finds "federalism", but "ism" does not | Type the beginning of the word; try "All words" instead of "Exact phrase" |
| A question reads garbled | The text came from OCR | Use "Report a problem" or the `report-question-error` issue form |
| "Open PDF" shows a notice instead of opening | The publisher no longer serves it — typically VisionIAS files that VisionIAS has removed | The questions remain searchable; look for the same topper from another source |
| "Open PDF" opens a different file than expected | The button now points at a backup because the publisher link is down | That's intended — it switches back by itself when the publisher recovers |
| Old results after an update | Your browser's service worker holds the previous shell | Hard-reload once; or clear site data for `topperscopy.hashin.me` |
| Practice shows the same question | `tc-practice` records seen questions; with few answers a pool exhausts | Switch paper/topic, or clear site data to reset |
| Interviews search misses a phrase | Interview search covers name, board, DAF topics, hobbies and education — **not transcript text** | Filter by board/year, then open the card |
| Dark mode stuck | Stored in `localStorage tc-theme` | Toggle again |

## Build

| Symptom | Cause | Fix |
|---|---|---|
| `node build.js` fails on parse | A malformed JSON or a CSV row without 7 columns | The error names the file; check the last edit |
| `git status` shows `index.html` modified after a build | `build.js` rewrites the marker blocks | `git checkout index.html` unless you meant to change its text |
| `npm run check` says run the build first | `tools/check.mjs` measures real output | `node build.js && npm run check` |
| A generated path appears in `git status` | It isn't in `.gitignore` (INV-10) | Add to `.gitignore` and `GENERATED` in `check.mjs` |
| BUDGET red after OCR batch | Corpus grew | Raise the ceiling in the same commit with a reason ([Quality gates](Quality-Gates.md)) |
| Two different questions shown as one | `nearSame()` too loose (DECISION-28) | Tighten it; sample the merges it makes |
| Two people merged into one topper | Same spelled name (`nameKey()`) | Tag the colliding row in `questions.csv`, add an override (DECISION-22) |
| Topper's AIR missing | No copy carried one | `tools/missing-air.mjs dump/apply`, or an override |
| Tools complain about R2 URLs | Tools need origin URLs | `MIRROR=off node build.js` |
| macOS `sed -i` fails | BSD sed needs an argument | `sed -i '' …` — or use the editor |

## GitHub Actions

| Symptom | Cause | Fix |
|---|---|---|
| A run has **no jobs** and "Internal server error" | Often a GitHub incident | `curl -s https://www.githubstatus.com/api/v2/summary.json` before editing YAML |
| Bot commit didn't trigger a deploy | `GITHUB_TOKEN` pushes don't trigger workflows | The bot workflows dispatch "Build & deploy" explicitly (`actions: write`) |
| A new workflow won't dispatch | It must exist on the default branch first | Merge it, then `gh workflow run "<name>" --ref <branch>` to test a branch copy |
| `ocr-gemini` does nothing | Variable `OCR_GEMINI_ENABLED` isn't `true`, or the free-tier quota ran out | Check the variable and the run log; it resumes at the next of the three daily runs |
| Wayback push conflict | Two queued dispatches checked out stale commits | The workflow fetches `ref: main` at start (DECISION-36 amendment); re-run |
| Submission issue not applied | No `approved` label, or the labeller isn't a collaborator | See [Contributing](Contributing.md); moderator rights in `MODERATORS.md` |
| Moderation build fails | Submission produced invalid source data | The comment names the problem; fix the issue content and re-label |
| Deploy succeeded but live site looks stale | Pages/CDN cache or your service worker | Wait a minute, hard-reload; compare `copies.json` `generated` time |

## Backups and links

| Symptom | Cause | Fix |
|---|---|---|
| A VisionIAS link is dead | VisionIAS removed or moved the file | A `link-down` issue exists (DECISION-35); R2 serves it automatically once `down` is recorded |
| Mirror run marks many origins down | The runner's IP is blocked, or the control request failed | Check the `why` counts in the check log; if the control failed, the run changes nothing by design |
| INV-23 fails | A copy is served from backup but its origin isn't `down` | A bug in ordering — don't hand-edit the manifest to hide it |
| R2 over budget | Approaching the 100 GB cap | Upload tool refuses beyond the cap; check `mirror-usage.yml`; ensure `RELEASE_ENABLED=true` |
| A file must disappear (takedown) | A publisher asks | Delete the R2 object; set its manifest entry to `gone` and remove `key/sha256/bytes/origin/miss/checked` |
| Stop using the mirror entirely | Emergency | Set `_meta.base` to `""` in `data/pdf-mirror.json` |
| Release deleted something it shouldn't | The proof (hash + CDX SHA-1 + playback) failed to protect | The manifest is saved before deletion, so the entry still exists — set it back to `pending` and drop `wb`, `released` |

## Local preview

- The service worker registers on `localhost`; a stale worker can mask a fix. DevTools → Application → Service Workers → Unregister, or use a private window.
- If port 8766 is taken, use another: `python3 -m http.server 8777 --bind 127.0.0.1`.
- A 404 for `data/questions-gs1-3.json?v=…` means the build and the page are out of sync — rebuild; the page should self-heal once.

## Still stuck?

1. Read the relevant decision (`docs/DECISIONS.md`) — most oddities are deliberate.
2. Read the last entries of `docs/SESSIONS.md` — someone may have just hit it.
3. Open an issue with the topper, the paper, the URL, and what you expected.
