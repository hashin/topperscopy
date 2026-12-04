# Roadmap & open questions

Nothing here is a promise. It is the honest list of what is unfinished, undecided, or waiting on the owner — drawn from `CLAUDE.md` "Open items",
`docs/MIRROR.md`, and recent `docs/SESSIONS.md` entries. Check those before acting; this page can go stale faster than they do.

## Waiting on a decision

### DECISION-42 — per-copy question files (proposed)
Question: would a backend make search faster? A Cloudflare Worker search server was prototyped (`worker/`, branch `search-server-prototype`), and
GA4 traffic was consulted. Conclusion recorded 2026-12-01: **a server is not needed**; instead a card could read its own copy's questions from a
small per-copy file (`data/c/`). Not merged. Merging means: finish the build step, add the checks, measure on throttled Chrome against the
current build, then decide. Until then DECISION-33 stands.

### Same-name different-person collisions
`nameKey()` canonicalises spelling only, so two different people with one name would silently merge. These were **deliberately held out** of the
2026-12-01 sweep until the owner says "same person" or "different":

- ForumIAS: Rohit Kumar 406/2023, Siddharth Singh 650/2022, Sanket Kumar 128/2022, Mohit Gupta 195/2022, Shivam Kumar 216/2022, Sanchit Sharma 92/2022, Preeti Kumari 130/2022
- Shankar IAS: Preeti Kumari 242/2021, Prateek Jain 290/2021, Utkarsh Kumar 55/2020, Manoj Kumar 120/2023
- Lukmaan: Vishal Singh 228/2023, Nidhi 691/2023

Preeti Kumari is the sharpest case: AIR 130 (UPSC 2022, PSIR) vs the existing AIR 301 (2024, Anthropology). One is either a re-attempt or a different person.
Resolution is either a deliberate merge or a name variant per DECISION-22.

## Known gaps

| Gap | Detail |
|---|---|
| Dead VisionIAS links | ~2,537 copies sit on a host that no longer serves them (all of Psychology). Their questions stay searchable; the card shows a notice. Nothing to fetch. |
| Google Drive *folders* | 64 Lukmaan Pub Ad copies after the 2026-12-01 sweep. DECISION-41 lets OCR read a folder once its files are listed; the listing step is manual. |
| Unmirrorable files | ~991 Google Drive/Telegram links have no stable direct file, so they have no R2/Archive backup. |
| Unreadable by OCR | dead VisionIAS links; Drive folders not yet listed; the unclustered optional members and whole-page retries (DECISION-40) are still draining. |
| UnlockIAS archive | The deep year archive (~+400 PDFs) is not scraped; only featured toppers were done. |
| Login-gated sources | GS SCORE, theIAShub (confirmed unusable even logged in — it streams from its own server), piyushchaubey.com. Not re-hosted; skip. |
| No in-app backup hint | When a copy is served from R2/Archive the button switches silently. |
| No scheduled re-proof | If the Archive ever drops a capture that a release relied on, nothing re-hashes it. |
| `r2.dev` | The bucket's public URL is rate-limited and uncached. A custom domain needs DNS on Cloudflare, which `hashin.me` is not; a separate domain would be needed. |
| 30 unpaired VisionIAS groups | Booklets in the public listing with no match to our old links. |
| `ocr-pipeline.mjs audit-paper` | A maintainer diagnostic that still reads the deleted `qmeta.json` / `qtext.json`; point it at the shards before using it. |
| `fromFilename()` regexes | AIR/year patterns end in `\b` and miss `AIR_377_Sample` / `2025_Toppers`. Fix `(?!\d)` is known but dataset-wide, so deferred. |
| Near-duplicate merges | ~1,180 were sampled, not all read. A "Report a problem" about two different questions shown as one means `nearSame()` in `build.js` needs tightening. |
| Cold search for very common words | `india` spans 14 parts across 25 open cards; DECISION-33 gained little there. |

## Choices the owner has already closed

Don't reopen these without a new reason.

- **Hosting stays on GitHub Pages; no Netlify** (INTENT-11). Brotli/HTTP3 would need a nameserver migration of the whole of `hashin.me`, which carries iCloud mail risk.
- **No backend, no paid service in the request path** (DECISION-1).
- **The live site doesn't name or link upsckata.com** (DECISION-20); it is credited in `README.md` and `dataset/README.md`.
- **Interviews are not credited, not linked to toppers, not in SEO pages or `dataset/`** (DECISION-19).
- **Never `git filter-repo`** — the `.git` directory is small (~17 MiB); the old 280 MB figure was stale.

## Ideas that fit the project's spirit

These follow the existing intents; none has been asked for.

1. **Interviews in `dataset/` and as crawlable pages** — only if the owner wants them as discoverable as copies (changes DECISION-19).
2. **A "served from backup" hint** on the card (small, honest, in keeping with INV-21).
3. **A scheduled re-proof** of released files against the Archive's CDX.
4. **A `pin` override** in the mirror manifest to keep a given file in R2 regardless of the Archive.
5. **More optional-subject topic coverage** wherever INV-25 coverage is thin.
6. **Per-copy files** (DECISION-42) if measurement shows a real saving on a throttled phone.

Anything bigger — accounts, bookmarks across devices, a server — conflicts with DECISION-1 and needs the owner first.
