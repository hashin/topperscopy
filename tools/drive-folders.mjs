#!/usr/bin/env node
// Split Google Drive *folder* copies in data/optionals.json into one entry per PDF (DECISION-43).
//
// A folder link is one row on the site but holds several test booklets, and the OCR pipeline cannot read it
// (`resolve()` in ocr-pipeline.mjs has no file to fetch). Drive lists a public folder without any login at
// https://drive.google.com/embeddedfolderview?id=<id> — plain HTML, one `flip-entry` per item with its file id,
// name and mime icon. Each PDF becomes its own entry, `https://drive.google.com/file/d/<id>/view` (one URL =
// one copy, DECISION-17), carrying the folder entry's topper/subject/air/year/marks/source/by/verified.
//
//   node tools/drive-folders.mjs                 dry run: list every folder, print what would change
//   node tools/drive-folders.mjs --hash          also download each PDF and drop byte-identical duplicates (~1 GB)
//   node tools/drive-folders.mjs --json out.json dry run, and write the proposal to a file
//   node tools/drive-folders.mjs --write         replace the folder entries in data/optionals.json
//   --file <path>                                another optionals.json (default data/optionals.json)
//   --cache <path>                               remember each file's hash between runs (a JSON file; any path)
//
// Each new entry keeps the folder's URL in `folder`, so a later run lists that folder again and appends any PDF
// Lukmaan has added since (the ones already present are "already a copy"). A folder that fails to list (private,
// deleted, rate-limited) is left exactly as it is. A folder entry is removed only when it was replaced by its PDFs,
// or when it lists fine but holds nothing at all — a logged-out student would open an empty folder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const FILE = path.resolve(opt('--file') || 'data/optionals.json');
const WRITE = flag('--write'), HASH = flag('--hash'), JSON_OUT = opt('--json'), CACHE = opt('--cache');
const cache = (() => { try { return CACHE ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {}; } catch { return {}; } })();
const UA = { 'user-agent': 'Mozilla/5.0 (topperscopy drive-folders)' };

const FOLDER = /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]+)/;
const FILE_ID = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#]*&)?id=)([A-Za-z0-9_-]+)/;
const fileUrl = (id) => `https://drive.google.com/file/d/${id}/view`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const unhtml = (s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

async function get(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: UA, redirect: 'follow' });
      if (r.ok) return r;
      if (i >= tries || (r.status !== 429 && r.status < 500)) throw new Error(`HTTP ${r.status}`);
    } catch (e) { if (i >= tries) throw e; }
    await sleep(1500 * i);
  }
}

// One `flip-entry` per item. A sub-folder links to /drive/folders/<id> and is listed recursively — unless it is a copy
// of its own somewhere in our data (`ownCopy`, filled below): Lukmaan nests one topper's folder inside another's.
async function list(folderId, prefix = '', depth = 0) {
  const html = await (await get(`https://drive.google.com/embeddedfolderview?id=${folderId}`)).text();
  if (!/class="flip-entries"|class="flip-entry"/.test(html)) throw new Error('no listing (private or removed?)');
  const out = [];
  for (const block of html.split('<div class="flip-entry"').slice(1)) {
    const id = (block.match(/^ id="entry-([A-Za-z0-9_-]+)"/) || [])[1];
    const href = (block.match(/<a href="([^"]+)"/) || [])[1] || '';
    const name = unhtml((block.match(/class="flip-entry-title">([^<]*)</) || [])[1] || '');
    const mime = (block.match(/\/type\/([a-z]+\/[^"?]+)"/) || [])[1] || '';
    if (!id) continue;
    if (/\/folders\//.test(href) || mime === 'application/vnd.google-apps.folder') {
      if (ownCopy.has(id)) out.push({ id, name: prefix + name, kind: 'sub-folder that is its own copy' });
      else if (depth < 3) out.push(...await list(id, prefix + name + '/', depth + 1));
      else out.push({ id, name: prefix + name, kind: 'folder-too-deep' });
    } else {
      out.push({ id, name: prefix + name, kind: mime === 'application/pdf' || /\.pdf$/i.test(name) ? 'pdf' : (mime || 'unknown') });
    }
  }
  return out;
}

// sha256 of the file's bytes via the public download endpoint; null if Drive will not serve it as a PDF.
async function sha(id) {
  if (cache[id]) return cache[id];
  try {
    const r = await get(`https://drive.google.com/uc?export=download&id=${id}`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.subarray(0, 5).toString() !== '%PDF-') return null;
    cache[id] = { sha: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length };
    if (CACHE) fs.writeFileSync(CACHE, JSON.stringify(cache));
    return cache[id];
  } catch { return null; }
}

// Checked by eye on 2026-12-01 (pages rendered side by side; DECISION-43) — a name or a byte hash cannot tell these.
// SKIP: the same booklet uploaded twice under two names (identical pages, different bytes); the first upload stays.
const SKIP = {
  '1TpqUnVJOM9pOQ-F5N2eewqKOqP85qp-z': 'Nupur Goel Test 4 (142.5) — same pages as PUB-AD-TEST-4-142.5_NUPUR-GOEL.pdf',
  '1N5zN8SQyZaV5zUHnpVXp_p0zaLOiEBm0': 'Nupur Goel Test 5 (145.5) — same pages as PUB-AD-TEST-5-145.5_NUPUR-GOEL-TEST-5.pdf',
  '1B-7ZrkYpmlHfDaIqXl7Widi-SIi1aOSe': 'Priyanka Goel Test 2 — same pages as PRIYANKA GOEL PUB AD TEST -2 (1).pdf',
};
// NOTE: one test number sat twice (another year's series, or another date), or a file named only after the topper —
// the label read off the booklet's cover.
const NOTE = {
  '13qPjdESNqZr_8MaZ_aJn6IIlz_UTEzdy': 'Test 4 · 2019 series', '1xbUYlL2nkpfJzMPySTH65VyOFdEjQBCp': 'Test 4 · 2018 series', // Nupur Goel
  '1j5AV9-rsn21sL19vjKS2Uu50tlDaz9j2': 'Test 1 · 2023 series', '1S4EWN7tn-_CQ1UrDMqVGAAVzjIFV2yQR': 'Test 1 · 2024 series', // Anushka Jain
  '1zjjbVzpFbXGtT6nXIsSDpTw0uHbSYJG7': 'Test 2 · 2023 series', '1tXEu7irl-NaZiLmkmLK6fIHPgZve8i1L': 'Test 2 · 2024 series',
  '1FsGurUM6VKU7QqEQTldTslsJS9FuxcnN': 'Test 1 · 18 Aug 2024', '1m5UDip9JSKDyBFtcFu0yl_a36jiozFXS': 'Test 1 · 20 Aug 2024', // Satvik Sharma
  '1TGrMxVIiWI-pHi67lhlFol1dxGGRj4sQ': 'Test 3 · 2025 series', '1MAW6VwwBJpXqub3xSBogQVTIiS6TP277': 'Test 3 · 2024 series',
  '1muPfmw2VZ4Lmkh_l5HwduAYySyGVy1tE': 'Test 3', '1SdfwQtA1aZcxR1eWcKMyoV0Sj7xsgeJI': 'Test 1', // Manoj Kumar Yadav (2021)
  '16bbgb6upQhYvOOhStktPWvqRzeCHKHXK': 'Test 4', // Priyanka Goel (2022)
  '1DVivhAG4QqWkQ_y6Hex6GNkYrwVE6O0j': 'Test 2', // D Kudiarasu (2021)
  '1hu00hEfmd2-8YWwgnWD37XrOtm8SpTUa': 'Test 1', // Mohd Abuzar Ansari (2021)
  '15ik4ceU_ULXp1BVVvhRnBc0v_91bblIa': 'Test 8', // Ravi Meena (2022, Paper II)
  // Swati Arya: Lukmaan's 2024 mocks and 2025-26 tests, plus four booklets on another institute's answer sheet ("US" logo).
  '1qmLe0wnmsVCa0dinQt4N4kg3HMGzoWGS': 'Mock Test 1 · 2024 series', '1YAZxrhBOSUQoUbt1UbyNoN-H24mlSjqk': 'Mock Test 2 · 2024 series',
  '1rIcY49ZD34rdcmjaHzBeTH521Y0GDT3D': 'Mock Test 3 · 2024 series',
  '1tgJg0SEGvtljBU5GA4qRXvTDbMQFHXTS': 'Test 1 · 2025-26 series', '18ewJpTZ7u112ZDZl97D40LXuCAwxKFbV': 'Test 3 · 2025-26 series',
  '1JKkYRIh5CQWO36XBeAER0s59jythl4jc': 'Test 4 · 2025-26 series', '1WYZMtDLxK6mWOfBprWg0UuQcGAP3vqSM': 'Test 5 · 2025-26 series',
  '1dW4vofnav8MxJcD4mL83sMFfS1EsSqH_': 'Test 6 · 2025-26 series', '1Gst3uyLKuNI5LD85BOferw8BfaVi5vgb': 'Test 8 · 2025-26 series',
  '1BkCwKfk6EFJbf5mzF7jtVvCgFhPE8CEM': 'Test 1 · other series', '1uCfUKrQwSFRaOOE3vECsHWfwnKZVVgT1': 'Test 3 · other series',
  '1Ge2Q4dFQNaOfm2_1yCbDRvXJ2JznJw_-': 'Test 4 · other series', '13Sc8MpgAA0A_tCUQqtP4Ioi3F8JPb0ZK': 'Test 6 · other series',
};

// "ABHILASH-PA-TEST-11-BEST-COPY-21.pdf" → "Test 11", "…-MOCK-TEST-IV-COPY" → "Mock Test 4", "lukmaan ( PA3) 2023" /
// "Pub Ad 3 07 August 2024" / "Paper 5 khushboo" → "Test 3" / "Test 3" / "Paper 5". Anything else keeps its file name.
// `_` is a word character, so "Anupriya_test7" needs [^a-z] rather than \b before "test".
const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };
function label(name, topper) {
  const stem = name.replace(/^.*\//, '').replace(/\.pdf$/i, '');
  const s = stem.replace(/_/g, ' ');
  let m = s.match(/(?:^|[^a-z])(mock[\s.-]*)?test[\s.+-]*(?:no\.?[\s-]*)?0*(\d{1,2}|[ivx]{1,4})(?![\da-z])/i);
  if (m) { const n = /\d/.test(m[2]) ? +m[2] : ROMAN[m[2].toLowerCase()]; if (n) return `${m[1] ? 'Mock ' : ''}Test ${n}`; }
  m = s.match(/(?:^|[^a-z])(?:pa|pub[\s.-]*ad)[\s.-]*0*(\d{1,2})(?!\d)/i);
  if (m) return `Test ${+m[1]}`;
  m = s.match(/(?:^|[^a-z])paper[\s.-]*0*(\d)(?!\d)/i);
  if (m) return `Paper ${m[1]}`;
  const rest = s.replace(/\s*\(\d+\)/g, '').replace(/\s+/g, ' ').trim();
  // A file named only after the topper ("MANOJ KR YADAV (1).pdf") says nothing a card does not already show.
  const words = new Set(String(topper || '').toLowerCase().split(/[^a-z]+/));
  return rest.toLowerCase().split(/[^a-z0-9]+/).some((w) => w.length > 2 && !words.has(w) && w !== 'kr' && w !== 'copy') ? rest : 'Test copy';
}

const doc = JSON.parse(fs.readFileSync(FILE, 'utf8'));
// Every Drive file id already on the site, in either source file — a PDF that is already a copy is not added twice.
const known = new Set();
const addKnown = (u) => { const m = String(u || '').match(FILE_ID); if (m) known.add(m[1]); };
doc.entries.forEach((e) => addKnown(e.url));
try { JSON.parse(fs.readFileSync(path.resolve(path.dirname(FILE), 'link-copies.json'), 'utf8')).entries.forEach((e) => addKnown(e.url)); } catch {}

// A folder still linked as a copy (`kind` folder: replaced by its PDFs), or one already split (`split`: its entries
// carry `folder`; new PDFs go after the last of them, modelled on the first).
// Every folder id that is a copy, or the source of split copies, in either file — never folded into another folder.
const ownCopy = new Set();
const addFolder = (u) => { const m = String(u || '').match(FOLDER); if (m) ownCopy.add(m[1]); };
doc.entries.forEach((e) => { addFolder(e.url); addFolder(e.folder); });
try { JSON.parse(fs.readFileSync(path.resolve(path.dirname(FILE), 'link-copies.json'), 'utf8')).entries.forEach((e) => { addFolder(e.url); addFolder(e.folder); }); } catch {}

const folders = [], splitAt = new Map();
doc.entries.forEach((e, i) => {
  const fid = (String(e.url).match(FOLDER) || [])[1];
  if (fid) return folders.push({ e, i, fid, kind: 'folder' });
  const sid = (String(e.folder || '').match(FOLDER) || [])[1];
  if (!sid) return;
  if (!splitAt.has(sid)) folders.push(splitAt.set(sid, { e: { ...e, url: e.folder }, i, fid: sid, kind: 'split' }).get(sid));
  splitAt.get(sid).i = i;
});
for (const f of folders) if (f.kind === 'split') delete f.e.folder;
console.error(`${folders.length} folders in ${path.relative(process.cwd(), FILE)} (${splitAt.size} already split)${HASH ? ', hashing every PDF' : ''}`);

// List every folder first (one small request each), then download the PDFs six at a time — serially it is ~30 min.
const listed = new Map();
for (const { fid } of folders) { try { listed.set(fid, await list(fid)); } catch (err) { listed.set(fid, err); } await sleep(300); }
if (HASH) {
  const ids = [...listed.values()].filter(Array.isArray).flat().filter((it) => it.kind === 'pdf' && !known.has(it.id) && !SKIP[it.id]).map((it) => it.id);
  let done = 0, next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < ids.length) { await sha(ids[next++]); if (++done % 10 === 0 || done === ids.length) console.error(`hashed ${done}/${ids.length}`); }
  }));
}

const plan = []; // {index, folder, entries[], skipped[], error?}
for (const { e, i, fid, kind } of folders) {
  const p = { index: i, kind, folder: e.url, topper: e.topper, subject: e.subject, entries: [], skipped: [] };
  plan.push(p);
  const items = listed.get(fid);
  if (items instanceof Error) { p.error = items.message; continue; }
  if (!items.length) p.empty = true;
  const seen = new Map(); // sha → file name kept
  const labels = new Map();
  for (const it of items) {
    if (it.kind !== 'pdf') { p.skipped.push(`${it.name} (${it.kind})`); continue; }
    if (known.has(it.id)) { p.skipped.push(`${it.name} (already a copy)`); continue; }
    if (SKIP[it.id]) { p.skipped.push(`${it.name} (${SKIP[it.id]})`); continue; }
    if (HASH) {
      const h = await sha(it.id);
      if (!h) { p.skipped.push(`${it.name} (not downloadable as PDF)`); continue; }
      if (seen.has(h.sha)) { p.skipped.push(`${it.name} (same bytes as ${seen.get(h.sha)})`); continue; }
      seen.set(h.sha, it.name);
    }
    const lab = label(it.name, e.topper);
    labels.set(lab, (labels.get(lab) || 0) + 1);
    // Key order kept as the folder entry's; `note` names the test, `folder` records where it came from.
    const ne = {};
    // OCR output never carries over: a folder's questions (DECISION-41 reads it as one joined booklet) have page numbers
    // of that join, not of this file. The nightly OCR reads each file itself.
    for (const k of Object.keys(e)) if (k !== 'questions' && k !== 'wholePage') ne[k] = k === 'url' ? fileUrl(it.id) : k === 'note' ? lab : e[k];
    if (!('note' in ne)) ne.note = lab;
    ne.file = it.name;
    ne.folder = e.url;
    p.entries.push(ne);
    known.add(it.id);
  }
  // Two different files with one label ("Test 4" twice) are numbered so the cards differ.
  const nth = new Map();
  for (const ne of p.entries) if (labels.get(ne.note) > 1) { const k = ne.note; nth.set(k, (nth.get(k) || 0) + 1); ne.note = `${k} (${nth.get(k)})`; }
  for (const ne of p.entries) { const id = ne.url.match(FILE_ID)[1]; if (NOTE[id]) ne.note = NOTE[id]; delete ne.file; }
}

// Report.
let nNew = 0, nFail = 0;
for (const p of plan) {
  if (p.error) { nFail++; console.log(`✗ ${p.topper} · ${p.subject} · ${p.folder} — ${p.error} (left as is)`); continue; }
  if (p.empty) { console.log(`∅ ${p.topper} · ${p.subject} · ${p.folder} — empty to a logged-out visitor${p.kind === 'folder' ? ' (removed on --write)' : ''}`); continue; }
  nNew += p.entries.length;
  console.log(`✓ ${p.topper} · ${p.subject} · ${p.entries.length} PDF${p.entries.length === 1 ? '' : 's'}`);
  for (const ne of p.entries) console.log(`    ${ne.note.padEnd(28)} ${ne.url}`);
  for (const s of p.skipped) console.log(`    skip ${s}`);
}
const empty = plan.filter((p) => p.empty).length, none = plan.filter((p) => !p.error && !p.empty && !p.entries.length).length;
const skips = plan.reduce((a, p) => a + p.skipped.length, 0);
console.log(`\n${folders.length} folders: ${folders.length - nFail} listed, ${nFail} failed, ${empty} empty, ${none} with nothing new → ${nNew} new entries, ${skips} files skipped`);
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(plan, null, 2) + '\n');

if (!WRITE) { console.log('dry run — nothing written (add --write to replace the folder entries)'); process.exit(nFail ? 1 : 0); }

// A folder entry is replaced, in place, by its PDFs (or dropped if the folder is empty); a split folder's new PDFs
// go right after its last entry. A folder that failed to list, or a folder entry with nothing new, stays.
const at = new Map();
for (const p of plan) {
  if (p.error) continue;
  if (p.kind === 'folder' && (p.entries.length || p.empty)) at.set(p.index, p.entries);
  if (p.kind === 'split' && p.entries.length) at.set(p.index, [doc.entries[p.index], ...p.entries]);
}
doc.entries = doc.entries.flatMap((e, i) => at.get(i) || [e]);
fs.writeFileSync(FILE, JSON.stringify(doc, null, 2) + '\n');
const dropped = plan.filter((p) => p.kind === 'folder' && p.empty && !p.error).length;
console.log(`wrote ${path.relative(process.cwd(), FILE)}: ${nNew} PDF entries added, ${at.size - dropped} folders replaced or extended, ${dropped} empty folder entries removed`);
