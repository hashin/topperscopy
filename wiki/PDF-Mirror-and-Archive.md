# PDF mirror & archive

Publishers' links die. The question index is only useful if the booklet it came from can still be opened, so the project keeps
backups — but links to the **publisher by default**, and substitutes a backup **only while the publisher's link is down**.
Primary runbook: `docs/MIRROR.md` (read it before touching the tools below). Decisions: DECISION-30…38; intent: INTENT-12, 13, 15, 16, 17.

## The three layers

| Layer | What it holds | Role |
|---|---|---|
| **Publisher's file** | everything | the default link for every copy |
| **Cloudflare R2** bucket (`topperscopy-pdfs`) | all VisionIAS files permanently; other hosts until the Archive holds them | backup served only when `origin` is `down` |
| **Internet Archive** snapshots | every copy we could save (ledger `data/wayback.json`) | backup for non-VisionIAS files once proven identical to ours |

## Why VisionIAS is special

- 2026-11-05: every `cdn.visionias.in/…` link returned 403 (DECISION-30).
- VisionIAS then re-hosted its files at `visionias.in/_public/assets/<sha256>.pdf`. Its public listing (`/_public/resources/tac.json`)
  has 4,027 rows but only **~1,525 with a file**; the rest say "File unavailable" on VisionIAS's own site.
- `data/visionias-urls.json` maps our old `cdn.visionias.in` links to the new ones. `build.js` swaps them at load; the source files keep
  the old URLs so previously-OCR'd rows still follow the copy (DECISION-31).
- The first pairing guess (by booklet order) was wrong for hundreds of pairs. It was replaced by an **exact file-name join** (DECISION-38)
  using the logged-in `resources.php` listing, which `tools/visionias-exact.js` (a browser-console snippet) saves; then
  `node tools/visionias-urls.mjs --exact <file>` regenerates the map. Without `--exact` the tool only adds unambiguous 1:1 pairs.
- ~2,537 VisionIAS copies remain on the dead host with a "no longer serves this copy" notice; their questions stay searchable.
- VisionIAS files are **never released** from R2 (`KEEP_HOSTS`): they move without notice and `cdn.visionias.in` is unarchivable.

## The manifest: `data/pdf-mirror.json`

One line per copy URL — never delete a line. `_meta.base` = the bucket's public URL (empty ⇒ kill switch).

| `status` | Meaning |
|---|---|
| `pending` | to do |
| `ok` | in R2 (`key` = `<sha256>.pdf`, `sha256`, `bytes`) |
| `failed` | retried up to 3× |
| `gone` | 403/404/410 or not a PDF at the source |
| `skip` | Google Drive / Telegram / too big — no stable direct file (~992) |
| `dead` | a VisionIAS link VisionIAS no longer lists — nothing to fetch |
| `archived` | was `ok`; released from R2 because the Archive holds identical bytes (`wb` = capture timestamp) |

For mirrored files: `origin` = `up`/`down`, `miss` = consecutive failed checks, `checked` = date; `was` = the old VisionIAS URL.

On 2026-11-09 the 9,130 copies then known were: 5,601 mirrorable, 2,537 dead, 992 skip.

## Nightly sequence (UTC)

| Time | Workflow | Does |
|---|---|---|
| 02:30 | `mirror-pdfs.yml` | plan → **check originals** (Range GET must return `%PDF-` bytes) → verify/repair → mirror (**VisionIAS first**, then others) → open/close `link-down` issues → commit manifest → trigger deploy |
| 04:15 | `wayback.yml` | asks the Internet Archive to snapshot every copy; commits `data/wayback.json` |
| 07:30 | `release-r2.yml` | deletes a non-VisionIAS file from R2 once the Archive provably holds it (dry unless `RELEASE_ENABLED=true`; **on since 2026-11-30**) |
| 04:00 on the 1st | `mirror-usage.yml` | read-only monthly report: bucket size, estimated cost, lost files; fails (→ email) over the cap or on a lost file |

### Deciding a link is "down"
The nightly check probes each mirrored file's **original** URL. An origin is marked `down` after **two consecutive failed
checks**; the first success flips it back. If the control request (our own site) fails, the run changes nothing (a broken runner
network must not flip links). `build.js` then serves R2 for `ok` + `down` entries and `web.archive.org/web/<wb>id_/<url>` for
`archived` + `down` entries. INV-23 fails if any copy is substituted whose origin isn't `down`.
Known residual risk: a publisher that blocks GitHub's IP ranges but not visitors would look "down" — check the `why` counts in the check log.

### `link-down` issues (DECISION-35)
For each VisionIAS entry that is `down`, `gone`, or `failed` 3×, one GitHub issue labelled `link-down` is opened carrying every known
fact (topper, paper, links, status, hashes) plus the manifest entry as JSON; it closes itself when the link recovers. A hidden
`<!-- mirror:… -->` line identifies it — don't edit that out. At most 50 new issues per run.

### Release to the Archive (DECISION-37)
A mirrored entry is released only if **all** hold: origin `up`; host not VisionIAS; ledger `ok`; and a three-part proof passes —
(a) the R2 object read back hashes to the manifest's sha256; (b) the Wayback **CDX index** lists a 200 capture whose payload SHA-1
equals the SHA-1 of those same bytes; (c) `/web/<ts>id_/<url>` plays back with `%PDF-`. The manifest is saved **before** the
object is deleted, so a crash can only leave an unneeded object, never a lost file.
First full run (2026-11-30): 1,385 released (20.9 GB); R2 went **75.56 → 54.48 GB** (4,104 objects, VisionIAS ≈ 14.5 GB kept).

## Guard rails

- **Hard cap: 100 GB**, enforced against the bucket's real size before every upload (INV-22 checks the manifest; `R2_MAX_GB` can only lower it).
  Cost ≈ $1/month at ~65 GB; Cloudflare has no spending cap — use billing alerts and a card limit. R2 has no egress fees.
- Upload tool has its **own SigV4 signer** (zero dependencies), tested against AWS's published test vector (`selftest`).
- Every R2 object carries its origin URL in `x-amz-meta-src`, so the bucket alone can rebuild the manifest.
- Two different URLs with identical bytes: the second gets a short key suffix, because one URL = one copy (INV-3).
- Public wording matters (INV-21): once serving from R2 the site must not claim "nothing is re-hosted". Current wording: "a
  backup copy is kept (our storage or the Internet Archive); the button switches to it by itself if the publisher's link stops working."

## Operating it

```bash
node tools/mirror-pdfs.mjs status                       # local, no network: counts per status
node tools/mirror-pdfs.mjs plan                         # refresh the manifest from copies.json (needs MIRROR=off build)
node tools/mirror-pdfs.mjs release --dry --max 20       # what would be released, and why the rest stay (needs R2 secrets)
node tools/mirror-pdfs.mjs issues --dry                 # what link-down issues would open
node tools/visionias-urls.mjs [--add-fresh] [--verbose] # refresh the VisionIAS map from the public tac.json
MIRROR=off node build.js                                # build with origin URLs (required by the tools)
```
Also available: `run`, `check`, `verify [--repair]`, `usage`, `selftest`; `tools/wayback-save.mjs --limit N --minutes M`.

| Task | How |
|---|---|
| Extra mirror pass | Actions → "Mirror PDFs to R2" → Run workflow (`limit`, `host` inputs allow a small trial, e.g. `host visionias.in`) |
| Repair a lost object | nightly `verify --repair` re-queues anything marked `ok` that is missing from the bucket |
| **Kill switch** | set `_meta.base` to `""` in `data/pdf-mirror.json` → every copy links to its publisher again; nothing else to undo. To stop uploads: set repo variable `MIRROR_ENABLED` to anything but `true` |
| **Takedown of one file** | delete the object in the R2 dashboard; set its manifest entry to `"status":"gone"` and remove `key/sha256/bytes/origin/miss/checked`; the site then shows the publisher's link |
| Stop releases / re-fill R2 | `gh variable set RELEASE_ENABLED --body false`; to put a released file back set its entry to `pending` and drop `wb`, `released` |
| Custom domain for the bucket | needs a domain whose DNS is on Cloudflare; `hashin.me` is **not** (Spaceship DNS, iCloud mail) and moving nameservers is unwanted (INTENT-11) — use a separate domain; `r2.dev` is rate-limited and uncached |

Secrets and variables: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `MIRROR_ENABLED`,
`WAYBACK_ENABLED`, `IA_ACCESS`, `IA_SECRET`, `RELEASE_ENABLED`. The owner sets secrets with `gh secret set NAME` (it prompts; nothing
lands in shell history). **An assistant never types or accepts credentials**; a key pasted in chat must be rotated.

## Lessons recorded in `docs/MIRROR.md §4`

1. Say what you actually did; when asked "did you check X", check X and report numbers.
2. A GitHub Actions run with no jobs and "Internal server error" is usually an incident — check `githubstatus.com` first.
3. A workflow can only be dispatched once it exists on the default branch; then `gh workflow run "<name>" --ref <branch>` tests branch copies.
4. Never handle credentials.
5. Long inline heredocs trip the command safety checker — write the script to a file and run it; never reword a blocked command.
6. Commit/push/merge only when asked; branch first (every push to `main` deploys).
7. Prove a rule on real data and a mock before it touches production.
8. macOS `sed -i` needs `''`; `index.html` marker blocks mean `git checkout index.html` after a local build.
9. Public wording is part of the change.
10. Guard the automatic flip (two failed nights, flip back on first success).

## Open items
No in-app hint when a copy is being served from a backup; no `pin` override; no scheduled re-proof of released files (if the Archive
later drops a capture, nobody re-hashes it); Google Drive links (≈ 991) can't be mirrored; 30 unpaired VisionIAS groups; a custom domain
instead of `r2.dev` before traffic grows. See [Roadmap & open questions](Roadmap-and-Open-Questions.md).
