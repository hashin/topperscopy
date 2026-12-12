## What and why

<!-- One or two sentences. Link the DECISION-n / INTENT-n it serves, if any. -->

## Kind of change

- [ ] Data (edited a source file: `questions.csv`, `link-copies.json`, `optionals.json`, overrides, …) — generated files are gitignored, commit only the source
- [ ] Code (`build.js`, `assets/`, `sw.js`, `tools/`, workflows)
- [ ] Docs only

## Checked

- [ ] `node build.js && npm run check` passes locally (CI runs the same)
- [ ] Public wording updated everywhere the claim appears (INV-21), if any claim changed
- [ ] `docs/SESSIONS.md` entry added; `docs/DECISIONS.md` ADR for any non-obvious choice (no `DECISION-n` silently reversed)
- [ ] If `sw.js` shell files changed: `VERSION` bumped (or deliberately not — it wipes every cache)
- [ ] If a size budget in `tools/check.mjs` was raised: the reason is in the comment beside it
