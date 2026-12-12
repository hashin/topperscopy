# Workflows & deployment

## Deployment

Hosting is **GitHub Pages**, built by Actions (Settings → Pages → Source: *GitHub Actions*), on the custom domain
`topperscopy.hashin.me` (`CNAME` file in the repo; DNS at Spaceship: `CNAME topperscopy → hashin.github.io`; "Enforce HTTPS" on).

`.github/workflows/deploy.yml` ("Build & deploy"), on every push to `main` (and manually):

1. checkout, Node 26;
2. `node build.js` — generates every data file, static page, sitemap and `dataset/`;
3. `rsync` the **servable subset** into `_site/`, excluding `.git`, `.github`, `node_modules`, `.ocr`, every `*.md` (except
   `dataset/README.md`), `package*.json`, `build.js`, `extract.js`, `ocr-pipeline.mjs`, `setup-ocr-vm.sh`, `ocr-yield.json`, `tools/`,
   `worker/`, and the source-only data files (`link-copies.json`, `ocr-questions.csv`, `optionals.json`, `telegram.json`,
   `questions.exclude.json`, `visionias-urls.json`, `pdf-mirror.json`, `wayback.json`, `submissions.csv`,
   `toppers.overrides.json`, `questions.csv`, `interviews.json`, `syllabus-optionals.json`);
4. upload the Pages artifact and deploy. Concurrency group `pages`, no cancel-in-progress.

Nothing generated is committed. Deploy takes ~1–2 minutes. INV-11 and INV-7 guard the exclusion list.

**Rule: branch first.** Every push to `main` deploys to production, so never commit directly on `main`; merge via PR when the owner says so.

## All workflows

| Workflow | Trigger | Does | Gate (variable/secret) |
|---|---|---|---|
| `deploy.yml` — Build & deploy | push to `main`; manual | build + deploy to Pages | — |
| `moderate.yml` — Moderate submissions | issue labelled `approved` | apply submission, build to validate, commit source diff, comment, label `merged`, close | collaborator check |
| `ocr-gemini.yml` — OCR, Gemini vision pass | 08:20, 16:40, 01:00 UTC; manual (`requests`, `models`, `redo`, `redo_paper`, `dpi`, `strip`) | `plan → freepass → gemini → validate → salvage → emit → yield → build`, commit `data/ocr-questions.csv`, `data/optionals.json`, `ocr-yield.json`, then dispatch deploy | variable `OCR_GEMINI_ENABLED=true`; secret `GEMINI_API_KEY` |
| `ocr.yml` — OCR, Tesseract pass | manual only | offline-fallback OCR (low yield on this corpus) | — |
| `mirror-pdfs.yml` — Mirror PDFs to R2 | 02:30 UTC; manual (`limit`, `host`) | check originals, mirror (VisionIAS first), `link-down` issues, commit manifest, trigger deploy | `MIRROR_ENABLED`; `R2_*` secrets |
| `wayback.yml` — Archive copies on the Internet Archive | 04:15 UTC; manual | save every copy, commit `data/wayback.json` | `WAYBACK_ENABLED`; `IA_ACCESS`, `IA_SECRET` |
| `release-r2.yml` — Release R2 copies the Archive holds | 07:30 UTC; manual | prove and delete non-VisionIAS R2 objects | `RELEASE_ENABLED`; `R2_*` |
| `mirror-usage.yml` — R2 monthly check | 04:00 UTC on the 1st; manual | bucket size, cost estimate, lost files; fails on cap/loss | `R2_*` |
| `update-hero.yml` — Update hero image & README stats | 06:00 UTC on the 1st/11th/21st; manual | `build.js` → `update-hero.mjs` → `npm run check`; commit if numbers changed | — |

Notes:

- **A push made with `GITHUB_TOKEN` does not trigger other workflows.** That's why the bot workflows explicitly *dispatch*
  "Build & deploy" after committing (hence `actions: write`).
- **OCR concurrency:** `ocr-gemini` has its own concurrency group and `timeout-minutes: 350`; the three daily runs queue rather than overlap.
- **OCR cache** lives in the Actions cache (`.ocr/`) with an orphan `ocr-cache` branch as a durable backstop for the raw Gemini text.
- **Mirror runs** stop at ~270–320 minutes; a full first pass spans several nights.
- **Wayback concurrency:** the checkout uses `ref: main` fetched when the run *starts* — two queued dispatches otherwise check out stale commits and
  one's push conflicts (DECISION-36 amendment).
- **Bot commits touch only source files** (`ocr-questions.csv`, `optionals.json`, `pdf-mirror.json`, `wayback.json`, `ocr-yield.json`,
  `toppers.overrides.json`, `submissions.csv`).
- **When an Actions run has no jobs and an "Internal server error":** check <https://www.githubstatus.com/api/v2/summary.json> before editing YAML.
- A workflow file can only be dispatched once it exists on the default branch; then `gh workflow run "<name>" --ref <branch> -f k=v` runs the branch's copy.

## Issue templates (`.github/ISSUE_TEMPLATE/`)

| Template | Labels | Purpose |
|---|---|---|
| `submit-copy.yml` | `submission`, `copy` | add a missing copy |
| `fix-topper-data.yml` | `submission`, `data` | add/correct AIR, year, subject-wise marks |
| `report-question-error.yml` | `fix`, `ocr` | garbled question, wrong paper, wrong page |
| `config.yml` | — | contact links, including the original data project |

Labels with meaning: `approved` (starts `moderate.yml`), `merged` (applied), `link-down` (opened/closed by the mirror run).

## Repository settings to know about

- **Variables:** `MIRROR_ENABLED`, `WAYBACK_ENABLED`, `RELEASE_ENABLED`, `OCR_GEMINI_ENABLED`.
- **Secrets:** `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `IA_ACCESS`, `IA_SECRET`, `GEMINI_API_KEY`.
- **Collaborators:** moderators (Triage role). See `MODERATORS.md`.
- **Pages:** source = GitHub Actions; custom domain `topperscopy.hashin.me`; HTTPS enforced.
- Set secrets only with `gh secret set NAME` by the owner; never paste them into chat, files or issues.

## Local preview

Any static server works; the repo's `.claude/launch.json` uses:

```bash
python3 -m http.server 8766 --bind 127.0.0.1 --directory .
```
Service workers register on `localhost`, so you can test offline behaviour. For throttled, GitHub-Pages-like serving use
`tools/perf/shaped-server.cjs` ([Search & performance](Search-and-Performance.md)).
