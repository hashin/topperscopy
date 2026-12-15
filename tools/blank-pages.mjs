#!/usr/bin/env node
// Which answer pages were left blank? The OCR reads only the printed question, so without this Practice counts them as answered (DECISION-69).
// No API: each page a question is anchored to is rendered small with poppler and the ink below the printed question is measured.
// The result goes to data/blank-pages.json, which build.js reads. Needs pdftoppm; no npm packages.
//
//   MIRROR=off node build.js            # copies.json must carry the publishers' URLs
//   node tools/blank-pages.mjs [--dry] [--limit N] [--minutes M] [--concurrency N] [--host visionias.in]
//
// Resumable: a page once looked at is not downloaded for again; a file that could not be read is retried after 30 days.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fixNumbers } from './fix-pdf.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER = path.join(ROOT, 'data', 'blank-pages.json');
const NOTE = 'Written by tools/blank-pages.mjs (DECISION-69). Per copy URL: seen = question pages looked at, blank = those with nothing written under the question; err/on = could not read.';

const DPI = 50;
// Share of dark pixels between 35 % and 93 % of the page height, ruled lines removed. Low on purpose: a wrong flag hides a real answer, a miss
// only leaves the page as it was. 0.012 flagged three Mathematics pages with a line or a small working on them (0.0014-0.0031, DECISION-69).
export const BLANK_AT_MOST = 0.001;
// A blank answer page still shows its printed question (0.011 or more over the whole page on the 23 sample blanks). Under this the page
// came out white, which is a render that failed, not a blank answer.
const RENDERED_AT_LEAST = 0.002;

// dark = clearly darker than the paper around it, so grey scans and shaded corners do not count
function binarise(w, h, px) {
  const T = 24, dark = new Uint8Array(w * h);
  for (let ty = 0; ty < h; ty += T) for (let tx = 0; tx < w; tx += T) {
    const v = [];
    for (let y = ty; y < Math.min(h, ty + T); y++) for (let x = tx; x < Math.min(w, tx + T); x++) v.push(px[y * w + x]);
    v.sort((a, b) => a - b);
    const bg = v[v.length * 0.85 | 0];
    for (let y = ty; y < Math.min(h, ty + T); y++) for (let x = tx; x < Math.min(w, tx + T); x++) {
      const p = px[y * w + x];
      if (p < bg - 45 && p < 200) dark[y * w + x] = 1;
    }
  }
  return dark;
}

// ruled lines, boxes and margin rules are long straight runs; handwriting is not
function dropRules(d, w, h) {
  const r = d.slice();
  const run = (n, at, min) => {
    for (let i = 0, s = -1; i <= n; i++) {
      if (i < n && d[at(i)]) { if (s < 0) s = i; }
      else if (s >= 0) { if (i - s >= min) for (let k = s; k < i; k++) r[at(k)] = 0; s = -1; }
    }
  };
  for (let y = 0; y < h; y++) run(w, i => y * w + i, w * 0.12 | 0);
  for (let x = 0; x < w; x++) run(h, i => i * w + x, h * 0.07 | 0);
  return r;
}

// pdftoppm's binary greyscale (P5) -> the ink share of the answer area and of the whole page, both inside the side margins
export function ink(pgm) {
  let i = 0;
  const tok = () => { while (pgm[i] <= 32) i++; let s = ''; while (pgm[i] > 32) s += String.fromCharCode(pgm[i++]); return s; };
  if (tok() !== 'P5') throw new Error('not a PGM');
  const w = +tok(), h = +tok(); tok(); i++;
  const d = dropRules(binarise(w, h, pgm.subarray(i, i + w * h)), w, h);
  const x0 = w * 0.10 | 0, x1 = w * 0.90 | 0;
  const share = (y0, y1) => {
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) n += d[y * w + x];
    return n / ((x1 - x0) * (y1 - y0));
  };
  return { answer: share(h * 0.35 | 0, h * 0.93 | 0), page: share(0, h) };
}

function render(pdf, page, prefix) {
  return new Promise(done => {
    const c = spawn('pdftoppm', ['-gray', '-r', String(DPI), '-f', String(page), '-l', String(page), '-singlefile', pdf, prefix], { stdio: 'ignore', timeout: 60000 });
    c.on('error', () => done(false));
    c.on('close', code => done(code === 0));
  });
}

// what ink() says of page n, null when it will not render
async function inkOf(pdf, n, tmp) {
  const prefix = path.join(tmp, 'p' + n);
  if (!await render(pdf, n, prefix)) return null;
  const found = ink(fs.readFileSync(prefix + '.pgm'));
  fs.rmSync(prefix + '.pgm');
  return found;
}

// -> the pages of `pages` that are blank; a page that will not render is not called blank. A question's stored page can be one early, so that
// the empty page measured is the one before it: nothing is called blank while the next page has writing (DECISION-69).
export async function blankPagesOf(pdf, pages, tmp) {
  const blank = [];
  for (const n of pages) {
    const here = await inkOf(pdf, n, tmp);
    if (!here || here.answer > BLANK_AT_MOST || here.page < RENDERED_AT_LEAST) continue;
    const next = await inkOf(pdf, n + 1, tmp);   // none after the last page
    if (!next || next.answer <= BLANK_AT_MOST) blank.push(n);
  }
  return blank;
}

/* ---------- ledger ---------- */
// [1,2,3,7] <-> "1-3,7": a long booklet's checked pages fit one short line
export const pack = a => a.reduce((r, n, i) => { if (n !== a[i - 1] + 1) r.push([n, n]); else r[r.length - 1][1] = n; return r; }, [])
  .map(([s, e]) => (s === e ? s : s + '-' + e)).join(',');
export const unpack = s => String(s || '').split(',').filter(Boolean).flatMap(x => { const [a, b = a] = x.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); });
export const union = (a, b) => [...new Set([...a, ...b])].sort((x, y) => x - y);

export function record(ledger, url, pages, blank) {
  const old = ledger[url] || {};
  ledger[url] = { seen: pack(union(unpack(old.seen), pages)) };
  const all = union(old.blank || [], blank);
  if (all.length) ledger[url].blank = all;
}
export const readLedger = (file = LEDGER) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } };
// one copy per line, sorted: two runs' diffs stay readable and merge
export function writeLedger(ledger, file = LEDGER, note = NOTE) {
  const lines = Object.keys(ledger).filter(k => k !== '_note').sort().map(k => JSON.stringify(k) + ':' + JSON.stringify(ledger[k]));
  fs.writeFileSync(file + '.tmp', '{\n' + ['"_note":' + JSON.stringify(note), ...lines].join(',\n') + '\n}\n');
  fs.renameSync(file + '.tmp', file);
}

/* ---------- what to check ---------- */
// the same id as copyId() in build.js and cid() in app.js: it names the copy's question file
function cid(u) {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < u.length; i++) { const c = u.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) ^ c) >>> 0; }
  return ((a >>> 0) * 65536 + (b >>> 16)).toString(36);
}

// every copy with a question page not looked at yet. Essay is left out: an essay often starts on the page after its topic (DECISION-69).
export function pending(ledger, today = Date.now()) {
  const copies = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'copies.json'), 'utf8'));
  const out = new Map();
  for (const t of Object.values(copies.toppers)) for (const [paper, , url, n] of t.copies) {
    if (!n || paper === 'Essay' || out.has(url)) continue;
    const old = ledger[url] || {};
    if (old.err && today - Date.parse(old.on) < 30 * 864e5) continue;
    let rows;
    try { rows = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'cu', cid(url) + '.json'), 'utf8'))[1]; } catch { continue; }
    const seen = new Set(unpack(old.seen));
    const pages = union(rows.map(r => +r[1]).filter(p => p > 0 && !seen.has(p)), []);
    if (pages.length) out.set(url, pages);
  }
  return out;
}

// where the bytes are: the publisher's link, or our mirror / the Internet Archive while that is down (the rule build.js serves by)
export function source(url, mirror) {
  const f = (mirror.files || {})[url], base = String((mirror._meta || {}).base || '').replace(/\/$/, '');
  if (f && f.origin === 'down' && f.status === 'ok' && f.key && base) return base + '/' + f.key;
  if (f && f.origin === 'down' && f.status === 'archived' && /^\d{14}$/.test(f.wb || '')) return 'https://web.archive.org/web/' + f.wb + 'id_/' + url;
  const m = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#]*&)?id=)([\w-]+)/);
  return m ? `https://drive.usercontent.google.com/download?id=${m[1]}&export=download&confirm=t` : url;
}

export async function download(url, file) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(300000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.subarray(0, 1024).indexOf('%PDF-') < 0) throw new Error('not a PDF');
  fixNumbers(buf);   // or poppler draws some VisionIAS pages white (DECISION-77)
  fs.writeFileSync(file, buf);
  return buf.length;
}

async function main(argv) {
  const opt = (name, dflt) => { const i = argv.indexOf('--' + name); return i < 0 ? dflt : argv[i + 1]; };
  if (spawnSync('pdftoppm', ['-v']).error) throw new Error('pdftoppm not found (install poppler)');
  const ledger = readLedger();
  let mirror = {};
  try { mirror = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'pdf-mirror.json'), 'utf8')); } catch { /* no mirror yet */ }
  const base = String((mirror._meta || {}).base || '').replace(/\/$/, '');
  if (base && fs.readFileSync(path.join(ROOT, 'data', 'copies.json'), 'utf8').includes(base + '/'))
    throw new Error('data/copies.json carries mirror URLs: run `MIRROR=off node build.js` first');

  let queue = [...pending(ledger)];
  const host = opt('host', '');
  if (host) queue = queue.filter(([u]) => new URL(u).host === host);
  // take turns between publishers, so no one of them gets every request in a row
  const turn = new Map();
  queue = queue.map(q => { const h = new URL(q[0]).host, n = turn.get(h) || 0; turn.set(h, n + 1); return [n, q]; }).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const limit = +opt('limit', 0);
  if (limit) queue = queue.slice(0, limit);
  console.log(`${queue.length} copies, ${queue.reduce((s, q) => s + q[1].length, 0)} question pages to look at`);
  if (argv.includes('--dry') || !queue.length) return;

  const stop = Date.now() + (+opt('minutes', 0) || 1e6) * 6e4;
  let next = 0, done = 0, seen = 0, blank = 0, bytes = 0;
  const failed = {};
  const worker = async () => {
    while (next < queue.length && Date.now() < stop) {
      const [url, pages] = queue[next++];
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'blank-'));
      try {
        const pdf = path.join(tmp, 'copy.pdf');
        bytes += await download(source(url, mirror), pdf);
        const found = await blankPagesOf(pdf, pages, tmp);
        record(ledger, url, pages, found);
        if (found.length) console.log(`blank p.${found.join(',')}  ${url}`);   // for spot-checking a run by eye
        seen += pages.length; blank += found.length;
      } catch (e) {
        const why = String(e.cause?.code || e.message).slice(0, 60);
        failed[why] = (failed[why] || 0) + 1;
        ledger[url] = { ...ledger[url], err: why, on: new Date().toISOString().slice(0, 10) };
      } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
      if (++done % 25 === 0) { writeLedger(ledger); console.log(`${done}/${queue.length}  pages ${seen}  blank ${blank}  ${(bytes / 1e9).toFixed(1)} GB`); }
    }
  };
  await Promise.all(Array.from({ length: +opt('concurrency', 3) }, worker));
  writeLedger(ledger);
  console.log(`looked at ${done} copies: ${seen} pages, ${blank} blank, ${(bytes / 1e9).toFixed(2)} GB; unreadable ${JSON.stringify(failed)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
