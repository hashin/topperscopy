#!/usr/bin/env node
/*
 * ocr-pipeline.mjs — maintainer tool. Turns link-only toppers' copies
 * (data/link-copies.json + data/optionals.json) into question-searchable rows,
 * the same {topper,coaching,subject,page_number,question,metadata,url} shape as
 * data/questions.csv / data/submissions.csv, so the site's question search,
 * syllabus map and Practice mode pick them up with no frontend change.
 *
 *   node ocr-pipeline.mjs plan
 *       Filename-only clustering. No network, no cost. Coaching test series
 *       reuse one printed question paper across dozens of toppers, so we OCR
 *       ONE representative per (source, test, paper) cluster and copy its
 *       questions to every other member. Writes .ocr/clusters.json + a summary.
 *
 *   node ocr-pipeline.mjs freepass [--limit N] [--source "X"]
 *       Downloads cluster representatives + singletons, tries the EXISTING
 *       free heuristic (assets/extract.js on a pdf.js text layer). Anything it
 *       reads costs $0 and is written straight to data/ocr-questions.csv.
 *       Marks the rest in .ocr/clusters.json as needing a vision call.
 *
 *   node ocr-pipeline.mjs gemini --models a,b,… [--fallback c,d] [--minutes N] [--source X] [--limit N]
 *       PRIMARY vision OCR. Renders the top strip of every page of every
 *       not-yet-searchable booklet and asks the listed models (MODEL_LIMITS:
 *       Gemini Flash/Flash-Lite, Gemma 4) for the printed English question.
 *       Free tier → $0. Page-by-page resumable; drops a model on its daily 429,
 *       stops when all are spent or --minutes runs out. Runs unattended via .github/workflows/ocr-gemini.yml
 *       (nightly, gated on the OCR_GEMINI_ENABLED repo variable).
 *       Tesseract (`ocr`) is kept as an offline fallback but yields little on
 *       this bilingual + watermarked + handwriting-over-print corpus.
 *
 *   node ocr-pipeline.mjs status
 *       Prints where things stand: free-pass hits, booklets still needing OCR,
 *       page count and estimated nightly-run days for the Gemini step.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import extractMod from './assets/extract.js';
import { checkCopy } from './tools/page-check.mjs';
import { fixNumbers, isWhite } from './tools/fix-pdf.mjs';
const { extractQuestions, toCsvRows } = extractMod;

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(ROOT, 'data');
const CACHE = path.join(ROOT, '.ocr');
const PDFDIR = path.join(CACHE, 'pdfs');
const METADIR = path.join(CACHE, 'meta');
for (const d of [CACHE, PDFDIR, METADIR]) fs.mkdirSync(d, { recursive: true });

const sha1 = s => crypto.createHash('sha1').update(s).digest('hex');
const norm = u => (u || '').trim().split('#')[0].replace(/\?.*$/, '');
const decode = u => { try { return decodeURIComponent(u); } catch { return u; } };

/* ---------- load the corpus ---------- */
function loadCorpus() {
  const lc = JSON.parse(fs.readFileSync(path.join(DATA, 'link-copies.json'), 'utf8')).entries
    .map(e => ({ ...e, kind: 'gs', paper: e.paper }));
  const op = JSON.parse(fs.readFileSync(path.join(DATA, 'optionals.json'), 'utf8')).entries
    .map(e => ({ ...e, kind: 'opt', paper: 'Optional — ' + (e.subject || 'Other') }));
  return [...lc, ...op].filter(e => e.url);
}

/* ---------- what's already searchable — never re-OCR it ---------- */
function searchableBaseUrls() {
  const set = new Set();
  for (const f of ['questions.csv', 'submissions.csv', 'ocr-questions.csv']) {
    const p = path.join(DATA, f);
    if (!fs.existsSync(p)) continue;
    const text = fs.readFileSync(p, 'utf8');
    for (const m of text.matchAll(/https?:\/\/[^\s,"]+/g)) set.add(norm(m[0]));
  }
  return set;
}

/* ---------- Stage 0: resolve a link to a fetchable PDF url ---------- */
// VisionIAS moved its booklets (DECISION-31): the source files and ocr-questions.csv keep the old cdn.visionias.in URL,
// which now 403s, and data/visionias-urls.json says where each live one went. Fetch the new URL; the old one stays the key.
const MOVES = (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'visionias-urls.json'), 'utf8')); } catch { return {}; } })();
function resolve(url) {
  const u = url.trim();
  if (MOVES[norm(u)] && norm(u) !== '_note') return { fetchUrl: MOVES[norm(u)], note: 'visionias-moved' };
  let m = u.match(/drive\.google\.com\/file\/d\/([^/?]+)/);
  if (m) return { fetchUrl: `https://drive.google.com/uc?export=download&id=${m[1]}`, note: 'drive-file' };
  m = u.match(/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders|drive\/folders)\/([^/?]+)/);
  if (m) return { fetchUrl: DRIVE_FOLDER + m[1], note: 'drive-folder' }; // getPdf() joins the folder's PDFs into one booklet
  m = u.match(/drive\.google\.com\/open\?id=([^&]+)/);
  if (m) return { fetchUrl: `https://drive.google.com/uc?export=download&id=${m[1]}`, note: 'drive-open' };
  return { fetchUrl: u, note: 'direct' };
}

/* ---------- Stage 2: per-source test key (the clustering key) ---------- */
function testKey(e) {
  // An optional-subject copy is never clustered: emit gives questions only to the copy actually read (page anchors are
  // per copy), so a clustered member got none and stayed out of Practice and the topic lists. Each one is read itself.
  if (e.kind === 'opt') return null;
  const src = e.source || '';
  const fn = decode(norm(e.url).split('/').pop() || '');
  const full = decode(norm(e.url));
  const hi = /hindi/i.test(e.note || '') || /hindi/i.test(full) ? ':hi' : '';

  if (src === 'VisionIAS' || src === 'IAS Exam Portal') {
    // <hex>-<studentId>_<testId>_<name>_rank_<N>.pdf   OR   <studentId>_<testId>_<Name>_Rank_<N>.pdf
    // studentId is per-person, testId repeats across everyone who sat that test.
    let m = fn.match(/^(?:[0-9a-f]+-)?\d+[_-](\d+)[_-]?[A-Za-z]/i)
         || fn.match(/^(?:[0-9a-f]+-)?\d+[_-](\d+)\.pdf$/i);
    if (m) return `${src}:${m[1]}${hi}`;
  }
  if (src === 'NextIAS') {
    // filenames end "<studentOrBatchCode>_<testCode>[.pdf]" (sometimes + "_<date>_<time>").
    // the last underscore-segment is the shared test code (M25GAT01, GSMAC2407, FLT2511, TC155, ...).
    // "…_tc077-test-07-gs-03.pdf": the tc code names the test; the last segment ("03", "gs4") is only the paper, and keying
    // on it put different tests in one group, so validate held back their reads as "disagreeing" (22 reads on 2026-12-14).
    const tc = fn.match(/(?:^|[_-])(tc\d{2,4})(?=[_-]|\.pdf$|$)/i);
    if (tc) return `NextIAS:${tc[1].toUpperCase()}`;
    let base = fn.replace(/\.pdf$/i, '').replace(/(_\d{6})+$/g, '').replace(/_\d{6}_\d{6}$/, '');
    const seg = base.split(/[_-]/).filter(Boolean).pop() || '';
    if (/^[A-Za-z]{1,6}\d{1,4}[A-Za-z]*\d*$/.test(seg) && seg.length <= 12 && !/^gs\d$/i.test(seg)) return `NextIAS:${seg.toUpperCase()}`;
    if (/^\d{2,4}$/.test(seg) && !/gs[_-]?\d+$/i.test(base)) return `NextIAS:${seg}`;
  }
  if (src === 'Vajiram & Ravi') {
    const gs = (full.match(/GS[_ -]?(?:PAPER[_ -]?)?(?:GS[_ -]?)?([1-4])\b/i) || [])[1];
    const es = /ESSAY/i.test(full);
    const t = (full.match(/\b(?:T|TEST|FLT|SLT|GST|FGST|FGS)[_ -]?(\d{1,2})\b/i) || [])[1];
    if (es && t) return `Vajiram:ESSAY:T${t}`;
    // "Essay Programme" with no test number: several different tests (Srishti T1/T2/T3 share it), so no group
    if (gs && t) return `Vajiram:GS${gs}:T${t}`;
  }
  if (src === 'Shubhra Ranjan (PSIR)') {
    const m = fn.match(/Test\s*(\d+)\s*,\s*(.+?)\.pdf$/i);
    if (m) return `ShubhraRanjan:${m[2].toLowerCase().replace(/\s+/g, '-')}:${m[1]}`;
  }
  if (src === 'ForumIAS') {
    if (/-QP\.pdf$/i.test(fn) || /question[_ -]?paper/i.test(fn)) {
      const p = (fn.match(/GS[_ -]?PAPER[_ -]?([1-4])/i) || [])[1] || (/ESSAY/i.test(fn) ? 'E' : 'X');
      const y = (fn.match(/20\d\d/) || [])[0] || '';
      return `ForumIAS:QP:${y}:GS${p}`;
    }
  }
  // small optional-subject sources with an explicit "test N"
  const tn = (fn.match(/test[_ -]?(?:no[_ .-]*)?(\d{1,2})/i) || [])[1];
  if (tn && ['IMS4Maths', 'Vishnu IAS', 'Sleepy Classes', 'SuccessClap', 'De Facto Law', 'LotusArise'].includes(src)) {
    return `${src}:${(e.subject || e.paper || 'x')}:T${tn}`;
  }
  return null; // singleton
}

/* ---------- fetch + parse a PDF (with small cache) ---------- */
// Ship pdf.js the bundled Standard-14 font metrics + keep it to errors only.
// Without standardFontDataUrl every Times/Helvetica/Courier PDF logs
// "Warning: UnknownErrorException: Ensure that the `standardFontDataUrl` API
// parameter is provided." (~120/run) and falls back to guessed glyph widths,
// which smears linesFromItems() row-grouping on the freepass text pass.
const _pdfReq = createRequire(import.meta.url);
const STANDARD_FONTS = path.join(path.dirname(_pdfReq.resolve('pdfjs-dist/package.json')), 'standard_fonts/');
let pdfjs;
async function loadPdfjs() {
  if (!pdfjs) pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs;
}
function linesFromItems(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const y = Math.round(it.transform[5]), x = it.transform[4];
    let row = null;
    for (let i = rows.length - 1; i >= 0 && i > rows.length - 8; i--) {
      if (Math.abs(rows[i].y - y) <= 2) { row = rows[i]; break; }
    }
    if (!row) { row = { y, parts: [] }; rows.push(row); }
    row.parts.push({ x, s: it.str });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map(r => (r.parts.sort((a, b) => a.x - b.x), r.parts.map(p => p.s).join(' ').replace(/\s+/g, ' ').trim())).filter(Boolean);
}
/* A Google Drive folder is one copy in our data (Lukmaan IAS files a topper's test copies as a folder). It has no file URL,
 * so it is read as one booklet: the folder's own PDFs (not its subfolders — those are separate copies in our data), in
 * natural name order, joined with pdfunite. Page N of the OCR is page N of that joined booklet. The listing comes from
 * Drive's public embedded folder view; each file is fetched from drive.usercontent.google.com with confirm=t, which also
 * serves files too large for Drive's virus scan without the HTML interstitial. */
const DRIVE_FOLDER = 'gdrive-folder:';
const DRIVE_FOLDER_MAX_PAGES = 400;   // a folder holds a whole test series; the 120-page booklet cap would cut it short
async function driveFolderPdf(id, outPath) {
  const UA = { 'User-Agent': 'Mozilla/5.0' };
  const html = await (await fetch(`https://drive.google.com/embeddedfolderview?id=${id}`, { headers: UA, signal: AbortSignal.timeout(45000) })).text();
  const files = [...html.matchAll(/drive\.google\.com\/file\/d\/([\w-]+)\/view[^"]*"[\s\S]*?<div class="flip-entry-title">([^<]*)</g)]
    .map(m => ({ id: m[1], name: m[2] }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));
  if (!files.length) throw new Error('empty-drive-folder');
  const tmp = fs.mkdtempSync(path.join(CACHE, 'gdf-'));
  try {
    const parts = [];
    for (const [i, f] of files.entries()) {
      const r = await fetch(`https://drive.usercontent.google.com/download?id=${f.id}&export=download&confirm=t`, { headers: UA, signal: AbortSignal.timeout(180000) });
      const buf = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
      if (!buf || buf.subarray(0, 5).toString() !== '%PDF-') continue;     // not a PDF (an image, a doc, a removed file) — skip it
      const p = path.join(tmp, `${String(i).padStart(3, '0')}.pdf`);
      fs.writeFileSync(p, buf); parts.push(p);
    }
    if (!parts.length) throw new Error('no-pdf-in-drive-folder');
    if (parts.length === 1) fs.copyFileSync(parts[0], outPath);
    else {
      const r = sh('pdfunite', [...parts, outPath]);
      if (r.status !== 0 || !fs.existsSync(outPath)) throw new Error('pdfunite failed: ' + String(r.stderr || '').slice(0, 120));
    }
    return { files: files.length, joined: parts.length };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

async function getPdf(url, opts = {}) {
  const key = sha1(url);
  const pdfPath = path.join(PDFDIR, key + '.pdf');
  const metaPath = path.join(METADIR, key + '.json');
  // Cached result is enough unless the caller needs the file itself back on disk
  // (freepass deletes PDFs after reading them; the OCR stages need to rasterise).
  if (fs.existsSync(metaPath) && !(opts.needFile && !fs.existsSync(pdfPath))) {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  }

  const meta = { url, key };
  try {
    let buf;
    if (url.startsWith(DRIVE_FOLDER)) {
      meta.folder = await driveFolderPdf(url.slice(DRIVE_FOLDER.length), pdfPath);
      buf = new Uint8Array(fs.readFileSync(pdfPath));
    } else {
      const ctrl = new AbortController();
      let t = setTimeout(() => ctrl.abort(), 45000);
      const r = await fetch(url, { signal: ctrl.signal, redirect: 'follow' });
      clearTimeout(t);
      if (!r.ok) { meta.error = `HTTP ${r.status}`; fs.writeFileSync(metaPath, JSON.stringify(meta)); return meta; }
      t = setTimeout(() => ctrl.abort(), 240000);                    // the headers' 45 s ended above; a body that stalls had no limit at all
      try { buf = new Uint8Array(await r.arrayBuffer()); } finally { clearTimeout(t); }
    }
    meta.sizeKB = Math.round(buf.length / 1024);
    if (meta.sizeKB < 4) { meta.error = 'not-a-pdf'; fs.writeFileSync(metaPath, JSON.stringify(meta)); return meta; }
    fixNumbers(Buffer.from(buf.buffer, buf.byteOffset, buf.length));   // in place: poppler draws some VisionIAS pages white without it (DECISION-77)
    fs.writeFileSync(pdfPath, buf);
    const pj = await loadPdfjs();
    const doc = await pj.getDocument({
      data: buf, isEvalSupported: false,
      standardFontDataUrl: STANDARD_FONTS, verbosity: 0,
    }).promise;
    meta.numPages = doc.numPages;
    try { meta.pageHeightPts = Math.round((await doc.getPage(1)).getViewport({ scale: 1 }).height); } catch {}
    const pages = [];
    let textChars = 0;
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i);
      const tc = await pg.getTextContent();
      const lines = linesFromItems(tc.items);
      textChars += lines.join('').length;
      pages.push({ page: i, lines });
    }
    meta.textChars = textChars;
    meta.paperV = PAPER_V;                                         // this read knew about typed question papers
    // free heuristic
    if (textChars > 200) {
      const { questions, count, method } = paperQuestions(pages) || extractQuestions(pages);   // a typed numbered paper first (DECISION-60)
      meta.freepass = { count, method, questions };
    } else {
      meta.freepass = { count: 0, method: 'none' };
    }
    if (!KEEP_PDFS) { try { fs.unlinkSync(pdfPath); } catch {} } // Phase 0 only needs the text result
  } catch (e) {
    meta.error = (e && e.message) || String(e);
    try { fs.unlinkSync(pdfPath); } catch {}
  }
  fs.writeFileSync(metaPath, JSON.stringify(meta));
  return meta;
}
let KEEP_PDFS = false;
// Bump when paperQuestions() changes what it reads: a cached free-pass read without this stamp whose questions all sit on the
// first pages (where a typed paper lives) is read again once — from the file, not from the model — see `freepass`.
const PAPER_V = 1;
const paperStale = m => !!m && !m.error && !m.paperV && m.textChars > 200 && m.freepass && m.freepass.count > 0
  && (m.freepass.questions || []).every(q => (q.page || 99) <= 8);

// sources confirmed by sampling to be pure image scans (0 text layer) — no point
// downloading them for the free text-layer pass; they go straight to "needs vision".
const KNOWN_SCAN_SOURCES = new Set(['VisionIAS', 'NextIAS', 'Vajiram & Ravi', 'Shubhra Ranjan (PSIR)', 'IAS Exam Portal',
  'Lukmaan IAS']);   // Drive folders of phone scans: 0 free-pass hits in 6 of 6 sampled (2026-12-01); skipping saves fetching each folder twice

async function pool(items, n, fn) {
  const q = items.slice();
  let i = 0;
  const workers = Array.from({ length: n }, async () => {
    while (q.length) { const idx = i++; const it = q.shift(); await fn(it, idx); }
  });
  await Promise.all(workers);
}

/* ---- shared: rasterise + OCR + question extraction (defined before the command
 * dispatch because `freepass` runs its filter during top-level await) ---- */
/* ============================================================================
 * Stage 3 — vision OCR of the printed question header
 *
 * Anatomy of an evaluated test copy: the question is machine-PRINTED across the
 * top of the page; everything below is the candidate's HANDWRITING, which we
 * never need. So we render only the top strip and OCR that. Pages 1-3 render
 * whole, because some booklets open with the full question paper as an insert.
 * ========================================================================== */

let STRIP_FRACTION = 0.38;     // top share of the page that holds the printed question; --strip overrides
const FULL_PAGE_UNTIL = 3;     // pages 1..3 render whole (question-paper inserts live here)
let RENDER_DPI = 150;          // pdftoppm raster resolution; --dpi overrides (image tokens ≈ 97% of the API bill)
// GS4 Section-B case studies are a full page of printed scenario + (a)/(b)/(c)
// sub-parts, often Hindi-above-English, so 0.38 slices the English question in
// half. Render nearly the whole page for GS4; Gemini is told to ignore the
// handwriting that this now includes.
const STRIP_BY_PAPER = p => /gs.?4|ethic/i.test(p || '') ? 0.92 : STRIP_FRACTION;
const PAGEDIR = path.join(CACHE, 'pages');
const OCRDIR = path.join(CACHE, 'ocr');
const RAWDIR = path.join(CACHE, 'raw');   // raw per-page tesseract text — lets `reclean` re-run the filter offline
for (const d of [PAGEDIR, OCRDIR, RAWDIR]) fs.mkdirSync(d, { recursive: true });

// `redo` queues booklets (by url) to be OCR'd again even though their rows are
// already committed — for copies that came back with a low question count. plan
// re-includes them, freepass forces them to vision, gemini wipes the stale
// record and re-reads, emit drops each one from the queue once re-read.
const REDO_PATH = path.join(CACHE, 'redo.json');
const readRedo = () => { try { return JSON.parse(fs.readFileSync(REDO_PATH, 'utf8')); } catch { return { entries: [] }; } };
/** Drop the queue entries whose booklet has been read again since it was queued: `gemini` notes the date in redoHistory when it wipes the old
 *  read, and that reaches the disk only with the first new answer. What a re-read yields is what it yields; if still low, queue it again.
 *  Runs in `emit` and, as `redo --sweep`, before anything is queued: the workflow saves .ocr before `emit`, so the queue came back full every
 *  night and the same booklets were read again (47 of them on 2026-12-15, ~400 requests, with some questions lost to the new read). */
function sweepRedo() {
  const doc = readRedo();
  if (!doc.entries.length) return;
  const left = doc.entries.filter(e => {
    let r; try { r = JSON.parse(fs.readFileSync(path.join(OCRDIR, sha1(norm(e.url)) + '.json'), 'utf8')); } catch { return true; }
    const last = (r.redoHistory || []).at(-1);
    if (!r.geminiDone || !last || last.at < e.added) return true;   // not reached yet (quota), or only part read
    const now = (r.questions || []).length;
    console.log(`  redo done · ${e.url.slice(-54)} · ${e.was ?? '?'} → ${now}${e.want ? ` (wanted ${e.want})` : ''}${now < (e.want || 0) ? ' — still low' : ''}`);
    return false;
  });
  fs.writeFileSync(REDO_PATH, JSON.stringify({ entries: left }, null, 2) + '\n');
  console.log(`redo queue: ${doc.entries.length - left.length} cleared, ${left.length} still pending`);
}
const redoUrlSet = () => new Set(readRedo().entries.map(e => norm(e.url)));

function sh(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.error) throw r.error;
  return r;
}

/** Render one page (or its top strip) to PNG. Returns the file path, or null. */
function renderArgv(pdfPath, pageNo, heightPts, outPrefix, dpi, frac) {
  const full = pageNo <= FULL_PAGE_UNTIL || frac >= 0.99;
  const argv = ['-png', '-r', String(dpi), '-f', String(pageNo), '-l', String(pageNo), '-aa', 'yes', '-aaVector', 'yes'];
  if (!full && heightPts) {
    const hPx = Math.round(heightPts * (dpi / 72) * frac);
    argv.push('-x', '0', '-y', '0', '-W', '20000', '-H', String(hPx));
  }
  argv.push(pdfPath, outPrefix);
  return argv;
}
// pdftoppm appends -N (zero padded to the page-count width); find whatever it wrote
function renderedFile(outPrefix) {
  const dir = path.dirname(outPrefix), base = path.basename(outPrefix);
  const hit = fs.readdirSync(dir).find(f => f.startsWith(base + '-') && f.endsWith('.png'));
  return hit ? path.join(dir, hit) : null;
}
function renderPage(pdfPath, pageNo, heightPts, outPrefix, dpi = RENDER_DPI, frac = STRIP_FRACTION) {
  const r = sh('pdftoppm', renderArgv(pdfPath, pageNo, heightPts, outPrefix, dpi, frac));
  return r.status !== 0 ? null : renderedFile(outPrefix);
}
/** Same, without freezing the process. The main OCR pass used the synchronous one above, and the 2026-12-02 run lost 233 of
 *  its 300 minutes to it: while pdftoppm ran, none of the 12 workers could send, read or time a request. At most RENDER_PAR
 *  run at once (the runner has 4 cores), and the rest queue here. */
const RENDER_PAR = Math.max(1, Math.min(4, (os.availableParallelism ? os.availableParallelism() : os.cpus().length)));
let renderBusy = 0; const renderQ = [];
const renderSlot = () => renderBusy < RENDER_PAR ? (renderBusy++, Promise.resolve()) : new Promise(r => renderQ.push(r));
const renderFree = () => { const n = renderQ.shift(); if (n) n(); else renderBusy--; };
async function renderPageAsync(pdfPath, pageNo, heightPts, outPrefix, dpi = RENDER_DPI, frac = STRIP_FRACTION) {
  await renderSlot();
  try {
    const code = await new Promise(res => {
      const c = spawn('pdftoppm', renderArgv(pdfPath, pageNo, heightPts, outPrefix, dpi, frac), { stdio: 'ignore' });
      const t = setTimeout(() => c.kill('SIGKILL'), 120000);          // a page that never renders must not hold a slot
      c.on('error', () => { clearTimeout(t); res(-1); });
      c.on('close', k => { clearTimeout(t); res(k); });
    });
    return code === 0 ? renderedFile(outPrefix) : null;
  } finally { renderFree(); }
}

/** Tesseract → plain text for one image. */
function tesseractText(imgPath) {
  const r = sh('tesseract', [imgPath, 'stdout', '--psm', '6', '-l', 'eng']);
  if (r.status !== 0) return '';
  return (r.stdout || '').replace(/\r/g, '');
}

/* ----------------------------------------------------------------------------
 * Bilingual-booklet cleanup.
 *
 * Almost every VisionIAS / NextIAS / Drishti test copy prints the question
 * TWICE at the top of the page — Hindi first, then English. Tesseract runs
 * `-l eng`, so the Devanagari half comes back as a slab of short-token garble
 * ("| der aa WH Gara ¢ wafh witaae ... 10 sia Constitution is a mere skeleton
 * whereas constitutionalism is the soul of democracy. Discuss.").
 *
 * So questionsFromOcr() first drops every OCR line that isn't mostly real
 * English words (englishishLine) — that removes the Devanagari half outright —
 * then cleanOcrQuestion() trims what's left to a proper end (a '?', a
 * "(… words)" limit, or a final sentence stop) and rejects anything that still
 * starts lowercase, ends "..., and discuss" (a lost clause), carries a run of
 * OCR garble, or isn't >=82% English. Rejects are left in residuePages for the
 * Gemini pass — "a wrong question is worse than a missing one" (runbook §9).
 * ------------------------------------------------------------------------- */
/* An English word set big enough to tell a real UPSC sentence from
 * romanised-Devanagari garble: ~1000 highest-frequency English words plus
 * civil-services vocabulary. A line/question is "Englishish" when enough of its
 * tokens land here (after light suffix stripping). */
const EN_RAW = (
  // ~1000 most common English words
  'the of to and a in is it you that he was for on are with as i his they be at one have this from or had ' +
  'by hot but some what there we can out other were all your when up use word how said an each she which do ' +
  'their time if will way about many then them write would like so these her long make thing see him two has ' +
  'look more day could go come did number sound no most people my over know water than call first who may ' +
  'down side been now find any new work part take get place made live where after back little only round man ' +
  'year came show every good me give our under name very through just form sentence great think say help low ' +
  'line differ turn cause much mean before move right boy old too same tell does set three want air well also ' +
  'play small end put home read hand port large spell add even land here must big high such follow act why ' +
  'ask men change went light kind off need house picture try us again animal point mother world near build ' +
  'self earth father head stand own page should country found answer school grow study still learn plant ' +
  'cover food sun four thought let keep eye never last door between city tree cross since hard start might ' +
  'story saw far sea draw left late run dont while press close night real life few north open seem together ' +
  'next white children begin got walk example ease paper often always music those both mark book letter ' +
  'until mile river car feet care second group carry took rain eat room friend began idea fish mountain stop ' +
  'once base hear horse cut sure watch color face wood main enough plain girl usual young ready above ever ' +
  'red list though feel talk bird soon body dog family direct pose leave song measure state product black ' +
  'short numeral class wind question happen complete ship area half rock order fire south problem piece told ' +
  'knew pass farm top whole king size heard best hour better true during hundred am remember step early hold ' +
  'west ground interest reach fast five sing listen six table travel less morning ten simple several vowel ' +
  'toward war lay against pattern slow center love person money serve appear road map science rule govern ' +
  'pull cold notice voice fall power town fine certain fly unit lead cry dark machine note wait plan figure ' +
  'star box noun field rest correct able pound done beauty drive stood contain front teach week final gave ' +
  'green oh quick develop sleep warm free minute strong special mind behind clear tail produce fact street ' +
  'inch lot nothing course stay wheel full force blue object decide surface deep moon island foot yet busy ' +
  'test record boat common gold possible plane age dry wonder laugh thousand ago ran check game shape ' +
  'yes hot miss brought heat snow bed bring sit perhaps fill east weight language among ' +
  // civil-services / current-affairs vocabulary
  'india indian bharat government governance state states central union centre federal federalism ' +
  'constitution constitutional parliament parliamentary judiciary judicial executive legislature legislative ' +
  'supreme court courts law laws legal rights fundamental directive principle principles duties citizen ' +
  'citizens democracy democratic election elections electoral vote voting party parties politics political ' +
  'policy policies scheme schemes programme programmes mission act bill amendment amendments reform reforms ' +
  'economy economic economies growth development developmental sustainable sustainability poverty inequality ' +
  'inclusive inclusion exclusion employment unemployment livelihood labour wages agriculture agricultural ' +
  'farmer farmers farming crop crops irrigation industry industrial manufacturing infrastructure logistics ' +
  'services sector sectors market markets trade tariff export exports import imports investment finance ' +
  'financial fiscal monetary budget tax taxation revenue subsidy subsidies inflation deficit debt banking ' +
  'bank banks credit lending transport transportation railway highway aviation port ports energy renewable ' +
  'solar coal electricity grid water sanitation housing urban urbanisation rural migration urbanization ' +
  'population demographic demographics health healthcare nutrition mortality education literacy learning ' +
  'school schools college university universities skilling skill skills employment technology technological ' +
  'digital digitalisation innovation research development scientific science satellite space nuclear ' +
  'artificial intelligence data privacy cyber cybersecurity security defence military strategic border ' +
  'borders maritime terrorism extremism radicalisation insurgency naxalism diplomacy foreign relations ' +
  'bilateral multilateral plurilateral regional global international cooperation organisation organization ' +
  'treaty convention protocol summit dialogue partnership alliance neighbourhood connectivity ' +
  'china pakistan nepal bhutan bangladesh myanmar afghanistan russia america american europe european ' +
  'african quad brics asean saarc bimstec united nations world bank climate change environment ' +
  'environmental ecology ecological biodiversity ecosystem ecosystems forest forests wildlife conservation ' +
  'pollution emission emissions carbon greenhouse renewable warming disaster disasters management mitigation ' +
  'adaptation resilience vulnerability pandemic epidemic disease outbreak drought flood floods cyclone ' +
  'earthquake landslide society social societal community communities cultural culture heritage tradition ' +
  'history historical historiography ancient medieval modern colonial precolonial postcolonial ' +
  'nationalism nationalist national movement movements freedom struggle independence partition revolution ' +
  'revolt rebellion reformist renaissance gender women woman men child children marriage family caste ' +
  'tribal tribe tribes adivasi dalit backward reservation religion religious secular secularism communal ' +
  'communalism pluralism diversity identity language linguistic regionalism federal corruption transparency ' +
  'accountability ethics ethical integrity probity morality moral values conscience empathy compassion ' +
  'objectivity impartiality dedication administration administrative bureaucracy bureaucratic civil servant ' +
  'servants service services welfare beneficiary beneficiaries entitlement empowerment participation ' +
  'grievance panchayat panchayati municipality municipal local decentralisation decentralization devolution ' +
  'cooperative federalism institution institutions institutional autonomy accountability mechanism mechanisms ' +
  'framework frameworks role significance implication implications challenge challenges issue issues concern ' +
  'concerns measure measures step steps initiative initiatives strategy strategies approach need needed ' +
  'important critical crucial essential necessary vital various major minor key recent recently emerging ' +
  'context light extent perspective dimension dimensions aspect aspects feature features increasing growing ' +
  'rising declining shrinking widening changing evolving present current ongoing potential effective ' +
  'efficient inefficient adequate inadequate across towards regarding despite although though however ' +
  'therefore moreover furthermore further additionally consequently nevertheless meanwhile nature scope ' +
  'factor factors reason reasons cause causes effect effects consequence consequences outcome outcomes ' +
  'benefit benefits drawback limitation limitations problem problems prospect prospects opportunity threat ' +
  'strength weakness solution solutions recommendation recommendations way ways manner methods method ' +
  'system systems process processes structure structures function functions relationship relationships ' +
  'balance imbalance tension conflict crisis stability instability transition transformation ' +
  'evolution emergence expansion contraction shift decline revival recovery ' +
  'analyse analyze examine discuss evaluate elucidate substantiate illustrate justify explain describe ' +
  'elaborate assess highlight enumerate trace clarify comment critically account bring suggest argue ' +
  'argument statement given whether agree extent light view point terms regard respect example ' +
  'battle war victory defeat foundation empire emperor kingdom dynasty ruler rule reign conquest colonial ' +
  'nationalism drain wealth exploitation agitation education congress league viceroy governor'
);
const suffixes = ['s', 'es', 'ed', 'd', 'ing', 'ly', 'er', 'or', 'ion', 'tion', 'sion', 'ment', 'ness', 'ity', 'al', 'ial', 'ic', 'ical', 'ive', 'ation', 'isation', 'ization'];
const EN = new Set(EN_RAW.split(/\s+/).filter(Boolean));

const DIRECTIVE_RX = /\b(discuss|examine|analyse|analyze|elucidate|evaluate|comment|critically|substantiate|illustrate|justify|explain|describe|elaborate|assess|highlight|enumerate|trace|clarify|suggest|comment upon|do you agree|to what extent|account for|bring out)\b/i;
/** end of a question: a '?', a "(… words)" limit, or a bare directive verb + optional period. */
const Q_END_RX = /(\?|\([^)]*\b\d{2,4}\s*words?\b[^)]*\)|\b(?:discuss|examine|analyse|analyze|elucidate|evaluate|comment(?:\s+upon)?|explain|describe|substantiate|illustrate|justify|elaborate|assess|clarify|highlight|enumerate|trace)\b\.?)(?!\w)/gi;
/** ", and discuss" / "also examine" tails mean a clause was lost to OCR — the question is truncated. */
const TRUNC_TAIL_RX = /(?:,\s*|\b(?:and|also|further|then|additionally|hence|thereby)\s+)(discuss|examine|analyse|analyze|explain|evaluate|comment|elaborate|assess|highlight|describe|elucidate|substantiate|illustrate)\b\.?\s*$/i;

const bare = w => w.replace(/[^A-Za-z]/g, '').toLowerCase();
function isEnglishWord(w) {
  let a = bare(w);
  if (a.length < 2) return false;
  if (EN.has(a)) return true;
  for (const suf of suffixes) {
    if (a.length > suf.length + 2 && a.endsWith(suf)) {
      const stem = a.slice(0, -suf.length);
      if (EN.has(stem) || EN.has(stem + 'e') || EN.has(stem.replace(/i$/, 'y'))) return true;
    }
  }
  return false;
}

/** enough real English in a line to keep it? (drops the romanised-Hindi lines) */
function englishishLine(line) {
  const long = line.split(/\s+/).filter(w => bare(w).length >= 3);
  if (long.length < 3) return false;
  return long.filter(isEnglishWord).length / long.length >= 0.5;
}

/** true when the string has a run of >=3 back-to-back non-English lowercase tokens (OCR garble). */
function hasGarbleRun(s) {
  let run = 0;
  for (const w of s.split(/\s+/)) {
    const a = bare(w);
    if (a && a.length <= 7 && !EN.has(a) && !/^\d+$/.test(a) && !/^[A-Z]/.test(w)) { if (++run >= 3) return true; }
    else run = 0;
  }
  return false;
}

/* The rotated "Candidates must not write on this margin" watermark and the
 * handwriting under it come back from Tesseract as a handful of recurring junk
 * fragments scattered mid-line and at line ends. */
const WATERMARK_RX = /\b(?:candidat\w*|cantidet\w*|ca[ao]d\w*|caadd\w*|grusense|imag?[nt]{2,}\w*|mu[rs]t\s*n[eo]t\w*|must\s*not\w*|murtnot|mstn?et|msttst|o?asis|osis|baaiee|peabie|\bbea\b|\bace\b|gori\s+wnat\s+eck|(?:on\s+)?this\s+margin)\b/gi;

/** Strip watermark fragments and page cruft that bleed into a scanned line. */
function stripLineJunk(l) {
  l = l
    .replace(/\s*\([^)]*$/, '')                                  // an unclosed trailing "(" = watermark bleed
    .replace(WATERMARK_RX, ' ')
    .replace(/\s+\d{1,2}\s*[|)\]]+\s*$/, '')                     // trailing "10 |", "15]"
    .replace(/^[\s|~=—–<>*.'"‘’]+/, '')                          // leading OCR speckle
    .replace(/\s*[|~=—–<>*]+\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  // chop a trailing run of >=2 obvious-garble tokens (no vowel, triple letter, or mid-word caps)
  const t = l.split(' ');
  const garbly = w => { const a = bare(w); return a.length >= 2 && a.length <= 7 && !EN.has(a) && (!/[aeiou]/i.test(a) || /(.)\1\1/i.test(a) || /[a-z][A-Z]/.test(w) || a.length <= 3); };
  while (t.length > 6 && garbly(t[t.length - 1]) && garbly(t[t.length - 2])) t.pop();
  return t.join(' ').trim();
}

/** A span that opens with a bare directive + "in the context/light of…" is
 *  sentence 2 of a two-sentence question — sentence 1 was lost to OCR. */
const TRUNC_LEAD_RX = /^(?:discuss|examine|analyse|analyze|evaluate|comment|elucidate|explain|elaborate|assess|substantiate|illustrate|critically)\b\s+(?:in |with (?:reference|regard)|critically|it |this |the (?:above|statement|context|light|backdrop))/i;

/** rubric / instruction lines that sit on an essay question-paper page but aren't topics */
const RUBRIC_RX = /^\s*(?:write|answer|attempt|section|instructions?|note|choose|candidates?|time allowed|maximum marks|word limit|marks?\b|q\.?\s*no\b|\d+\s*[x×]\s*\d+)/i;

/** Backstop maths detector for a mislabelled subject — the real guard is the
 *  Mathematics/Statistics subject exclusion in `emit`. Only unambiguous maths
 *  terms here: common English words ("integral part", "policy convergence",
 *  "decision matrix", "derivative of") must NOT trigger it. */
const MATHS_RX = /\b(polynomial|eigen(?:value|vector)s?|homomorphism|isomorphism|abelian|coset|maclaurin|riemann integral|contour integral|residue theorem|cauchy'?s? (?:integral|theorem|residue)|fourier (?:series|transform)|laplace transform|characteristic (?:root|equation)|simplex method|transportation problem|assignment problem|null space of|cyclic group|normal subgroup|prove that (?:every|the group|G is)|show that (?:the (?:set|group|ring|map)|G|H is))\b|\bf\s*\(\s*x\s*\)\s*=|\b(?:∫|∑|√|∂)/i;

/** Validate + tidy one candidate question span. Returns the clean string or null.
 *  `essay` mode relaxes the "must contain a directive verb or ?" rule — essay
 *  topics are bare declarative statements — but keeps every noise guard. */
function validateQ(q, essay) {
  q = q.replace(/^[^A-Za-z"“]+/, '').replace(/\s+[''‘’|-]+\s*$/, '').replace(/\s*[-—–|]\s*$/, '').trim();
  // drop up to two leading non-English tokens ("Fifa The recently concluded…")
  let lead = q.split(' ');
  let dropped = 0;
  while (lead.length > 10 && dropped < 2 && !isEnglishWord(lead[0]) && !/^["“]/.test(lead[0]) &&
         (isEnglishWord(lead[1]) || /^[A-Z]/.test(lead[1]))) { lead.shift(); dropped++; }
  q = lead.join(' ').replace(/^[^A-Za-z"“]+/, '');
  q = q.replace(/\s+([,.;:?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  if (q.length < (essay ? 25 : 45) || q.length > 550) return null;
  if (!/^[A-Z"“]/.test(q)) return null;                          // real questions open with a capital
  if (/^[A-Za-z][A-Za-z-]*[),]/.test(q)) return null;            // "EAC-PM), there is…" — mid-sentence fragment
  if (/^[^("]{0,35}\)/.test(q)) return null;                     // an early ")" with no "(" — spillover from a garbled clause
  if (/\d\s+[A-Za-z]\s+[A-Za-z]{1,3}\s+[A-Za-z]{1,4}\)/.test(q.slice(0, 40))) return null;
  if (RUBRIC_RX.test(q)) return null;                            // "Write two essays…", "Section A", "Maximum Marks"
  if (TRUNC_LEAD_RX.test(q)) return null;                        // "Discuss in the context of…" — a clause was lost
  if (!essay && !DIRECTIVE_RX.test(q) && !/\?/.test(q)) return null;
  if (TRUNC_TAIL_RX.test(q)) return null;                        // "..., and discuss" → a clause was lost
  if (hasGarbleRun(q)) return null;                              // mid-sentence OCR garble
  const toks = q.split(/\s+/).filter(w => /[A-Za-z]/.test(w));
  if (toks.length < (essay ? 5 : 9)) return null;
  // proper nouns (Capitalised, not sentence-initial) count as good — Plassey, Bengal, MGNREGA…
  const good = toks.filter((w, i) => bare(w).length < 3 || isEnglishWord(w) || (i > 0 && /^[A-Z]/.test(w)));
  if (good.length / toks.length < (essay ? 0.88 : 0.84)) return null;
  return q;
}

/** Pull the best-formed English question out of a (de-junked) blob of OCR text. */
function cleanOcrQuestion(blob, essay) {
  const s = String(blob || '').replace(WATERMARK_RX, ' ')
    // drop parentheticals that are not real English (romanised-Hindi "(iso weal F oer aifery)"),
    // but keep "(Answer in 150 words)", "(IMF)", "(150 words)", "(1757)"
    .replace(/\(([^)]{2,40})\)/g, (mm, inner) => {
      if (/^\s*(?:answer\s+in\s+)?\d{2,4}\s*(?:words?|marks?)\s*$/i.test(inner)) return mm; // "(150 words)"
      if (/^\s*(?:1[6-9]|20)\d\d\s*$/.test(inner)) return mm;                               // a year "(1757)"
      if (/^[A-Za-z][A-Za-z.&-]{1,7}$/.test(inner.trim())) return mm;                       // acronym "(IMF)"
      const w = inner.split(/\s+/).filter(x => bare(x).length >= 2);
      if (w.length >= 2 && w.filter(isEnglishWord).length / w.length >= 0.6) return mm;
      return ' ';
    })
    .replace(/\s+/g, ' ').replace(/\s[''‘’;]\s/g, ' ').replace(/\s{2,}/g, ' ').trim();
  Q_END_RX.lastIndex = 0;
  const ends = [];
  let m;
  while ((m = Q_END_RX.exec(s))) ends.push(m.index + m[0].length);
  ends.sort((a, b) => b - a);                        // try the longest anchored span first
  ends.push(s.length);                               // …then the whole blob (clean Gemini output with no anchor)
  // sentence starts: string start, or a capital following ". " / "? " / a quote
  const starts = [0];
  for (const sm of s.matchAll(/(?:[.?!]\s+|["“]\s*)([A-Z])/g)) starts.push(sm.index + sm[0].length - 1);
  for (const end of ends) {
    let st = 0;
    for (const cand of starts) if (cand < end && end - cand >= 40) st = cand;
    const q = validateQ(s.slice(st, end), essay);
    if (q) return q;
  }
  return null;
}

/** A GS4 Section-B case study: a printed scenario (often ½–1 page) that ends in
 *  lettered sub-parts. These legitimately run long, so the length gates give
 *  them more room — but only when the shape is unmistakably a case study, not
 *  just any wall of text. */
function isCaseStudy(s) {
  s = String(s || '');
  if (s.length < 320) return false;
  const sub = new Set((s.match(/\(\s*([a-e])\s*\)/g) || []).map(x => x.replace(/[()\s]/g, '').toLowerCase()));
  const hasAB = sub.has('a') && sub.has('b');
  const followUp = /\b(answer the following|following questions?|in (?:the|this) (?:given\s+)?(?:context|scenario|situation|case)|in the light of (?:the )?(?:above|situation|case)|given (?:the|this) (?:situation|scenario|case|circumstances)|questions? that arise|course of action|what (?:will|would) you do|examine the (?:ethical|options)|options (?:available|do you have)|merits and demerits)\b/i.test(s);
  const secondPerson = /\byou are (?:a|an|the|now|currently|working|posted|serving|heading|the head|in[- ]charge)|you have (?:been|recently|just)\b|as (?:the|a|an) (?:district magistrate|dm\b|collector|sp\b|superintendent|commissioner|municipal commissioner|secretary|chief secretary|ceo|managing director|chief executive|officer[- ]in[- ]charge|administrator|head of|chairman|chairperson|team lead|district education officer|deo\b)/i.test(s);
  // third-person protagonist: "Mr X is …", "Utkarsh is a dedicated …", "Rakesh, a young IAS officer, …"
  const thirdPerson = /^(?:["“']?(?:Mr\.?|Mrs\.?|Ms\.?|Dr\.?|Shri|Smt\.?)\s+[A-Z]|["“']?[A-Z][a-z]{2,}\s+(?:is|was|has been|had been|works|worked|joined|serves|served|holds|held|recently|,\s+a[n]?\s))/.test(s.trim());
  const scenario = secondPerson || thirdPerson;
  return (hasAB && (followUp || scenario)) || (followUp && scenario) || (scenario && s.length > 700 && /\?/.test(s));
}

/** Gemini already did the OCR *and* the cleanup — its output is clean English
 *  prose. So we trust it: split on " || ", strip any leaked Devanagari and a
 *  trailing marks number, sanity-check, keep. No span surgery. */
function cleanGeminiQuestion(s, essay, gs4) {
  s = String(s || '')
    .replace(/\s*<{1,3}\s*CUT\s*>{1,3}\s*$/i, '')            // truncation marker (stitching happens upstream)
    .replace(/\\n/g, ' ')                                    // literal escaped newline that slipped through JSON
    .replace(/[ऀ-ॿ]+/g, ' ')                                // any leaked Devanagari
    .replace(/```(?:json)?/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^Q\.?\s*\d{1,2}[.)]?\s*/i, '')                 // leading "Q.15 "
    .replace(/^\s*\d{1,2}[.)]\s*/, '')                       // leading "15. "
    .replace(/^\s*\(?\s*(?:[a-e]|[ivx]{1,3})\s*\)\s*/i, '')  // leading "(a) " / "b) " / "(ii) " sub-part marker
    .replace(/\(([^)]*)\)/g, (m, inr) =>                     // drop empty / "(250 )" parens, keep "(150 words)" & years
      /[A-Za-z]/.test(inr) || /^\s*(?:1[6-9]|20)\d\d\s*$/.test(inr) ? m : ' ')
    .replace(/^\s*[-–—?]+\s*/, '')
    .replace(/^\s*\d{1,2}\s+(?=["“'A-Z])/, '')               // leading stray "15 " before the real start
    .replace(/[\s(]*\d{1,2}\s*marks?\.?\)?\s*$/i, '')        // trailing "10 marks." / "(15 marks)"
    .replace(/\s*\|\s*\d{1,2}\s*$/, '')                      // trailing "| 15"
    .replace(/\s+\d{1,2}\s*$/, '')                           // trailing " 10"
    .replace(/\s{2,}/g, ' ')
    .trim();
  // A GS4 Section-B case study is one long printed scenario ending in lettered
  // sub-parts — legitimately 800–2500 chars. GS4 theory questions also run
  // longer than GS1-3. Everything else caps at 900.
  const caseStudy = isCaseStudy(s);
  const cap = caseStudy ? 2600 : gs4 ? 1400 : 900;
  if (/^none\b/i.test(s) || s.length < 20 || s.length > cap) return null;
  if (RUBRIC_RX.test(s)) return null;                        // "Write two essays…", "Section A", "Maximum Marks"
  if (!/^["“'']?[A-Z]/.test(s)) return null;
  if ((s.match(/[A-Za-z]/g) || []).length / s.length < 0.55) return null;
  const words = s.split(/\s+/).filter(w => /[A-Za-z]/.test(w));
  if (words.length < (essay ? 5 : 6)) return null;
  // GS4/Essay quote prompts — «"…quote…" — Thinker» — carry their directive
  // ("what does it mean to you") on a preceding line we don't see. Keep them.
  const quotePrompt = /^["“].{15,}["”]\s*[-–—~:]\s*[A-Z]/.test(s) || /^["“].{25,}["”]\.?\s*$/.test(s);
  if (!essay && !caseStudy && !quotePrompt && !DIRECTIVE_RX.test(s) && !/\?/.test(s) &&
      !/^["“'']?(?:how|why|what|which|do you|to what extent|should|can|is|are|in what)\b/i.test(s)) return null;
  return s;
}

/** Mathematics / Statistics questions are notation, not prose. Gemini returns them with LaTeX, which every prose filter
 *  here (letter ratio, directive verb, MATHS_RX) throws away — so those subjects get this cleaner instead: strip the
 *  numbering and the trailing "(10)" marks, drop rubric lines, keep the LaTeX. build.js renders it as readable text. */
const NOTATION_RX = /mathematics|statistics/i;
function cleanNotationQuestion(chunk) {
  let s = String(chunk || '')
    .replace(/\s*<{1,3}\s*CUT\s*>{1,3}\s*$/i, '')
    .replace(/\\n(?![a-zA-Z])/g, ' ')                         // literal "\n" — but not \nabla, \neq, \nu
    .replace(/[ऀ-ॿ]+/g, ' ').replace(/```(?:json|latex)?/gi, '')
    .replace(/\s+/g, ' ').trim()
    .replace(/^(?:Q\.?\s*)?\d{1,2}\s*[.)]?\s*(?=\(?[a-e]\)|[A-Z(])/i, '')   // "Q.2 ", "4.", "8"
    .replace(/^\(?\s*(?:[a-e]|[ivx]{1,3})\s*\)\s*/i, '')        // "(c) ", "a) ", "(ii) "
    .trim();
  const marks = (s.match(/[[(]\s*(\d{1,2})\s*(?:marks?)?\s*[\])]\s*\.?$/i) || s.match(/\b(\d{1,2})\s*marks?\s*\.?$/i) || [])[1] || '';
  s = s.replace(/\s*[[(]\s*\d{1,2}\s*(?:marks?)?\s*[\])]\s*\.?$/i, '').replace(/\s*\b\d{1,2}\s*marks?\s*\.?$/i, '').trim();
  if (/^none\b/i.test(s) || s.length < 15 || s.length > 1500) return null;
  if (RUBRIC_RX.test(s) || (INSTRUCTION_RX.test(s) && !/^(?:evaluate|find)\b/i.test(s))) return null;
  const prose = s.replace(/\$[^$]*\$|\\\(.*?\\\)|\\\[.*?\\\]/g, ' ');          // the words outside the formulae
  if (!/[A-Za-z]{3,}/.test(prose)) return null;                             // a bare formula is not a question
  return { question: s.charAt(0).toUpperCase() + s.slice(1), marks };
}

/** Second-chance pass for a Gemini chunk that `cleanGeminiQuestion` threw out.
 *  Gemini was told to return ONLY printed question text (or "NONE"), so a
 *  non-NONE chunk is its judgement that this IS a question — most rejects are a
 *  light OCR wound we can dress, not garbage. Repair the recoverable ones,
 *  still hard-drop instructions / rubric / notation / true letter-soup.
 *  Anything this returns is tagged `salvaged` downstream. */
function salvageGeminiQuestion(raw, essay) {
  let s = String(raw || '')
    .replace(/\s*<{1,3}\s*CUT\s*>{1,3}\s*$/i, '')
    .replace(/\\n/g, ' ').replace(/[ऀ-ॿ]+/g, ' ').replace(/```(?:json)?/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^\s*(?:Q\.?\s*)?\d{1,2}\s*[.)]\s*/i, '')          // "Q.15 " / "12. "
    .replace(/^\s*\(\s*[a-e]\s*\)\s*/i, '').replace(/^\s*[a-e]\)\s*/i, '')   // "(a) " / "b) "
    .replace(/^\s*\(\s*[ivx]{1,3}\s*\)\s*/i, '')                // "(ii) "
    .replace(/\(([^)]*)\)/g, (m, inr) =>                        // drop non-English parens, keep "(150 words)"/years/acronyms
      /[A-Za-z]/.test(inr) || /^\s*(?:1[6-9]|20)\d\d\s*$/.test(inr) ? m : ' ')
    .replace(/[\s(]*\d{1,3}\s*marks?\.?\)?\s*$/i, '')           // trailing "10 marks."
    .replace(/\s*\|\s*\d{1,3}\s*$/, '').replace(/\s+\d{1,2}\s*$/, '')
    .replace(/^["“'\s.,;:–—\-*)\]]+/, '')                       // strip leading speckle / stray bracket
    .replace(/\s+([,.;:?])/g, '$1').replace(/\s{2,}/g, ' ').trim();

  if (/^[a-z]/.test(s)) s = s[0].toUpperCase() + s.slice(1);   // OCR ate the opening capital
  s = s.replace(/[\s,;:–—-]+(?:and|or|but|the|a|an|of|in|to|with|for|which|that|as|by|on|from)\s*$/i, '').trim();

  const caseStudy = isCaseStudy(s);
  if (!s || s.length < 30 || s.length > (caseStudy ? 2600 : 700)) return null;
  if (/^none\b/i.test(s)) return null;
  if (RUBRIC_RX.test(s) || INSTRUCTION_RX.test(s) || TRUNC_LEAD_RX.test(s)) return null;
  if (MATHS_RX.test(s)) return null;
  if (/[ऀ-ॿ]/.test(String(raw))) return null;                  // a still-bilingual line → preamble, not the question
  const letters = (s.match(/[A-Za-z]/g) || []).length;
  if (letters / s.length < 0.6) return null;                   // digit / symbol soup
  if (/[\\{}^|]|∫|∑|√|\bdxdy\b/.test(s)) return null;           // notation
  const toks = s.split(/\s+/).filter(w => /[A-Za-z]/.test(w));
  if (toks.length < (essay ? 4 : 6)) return null;
  if (hasGarbleRun(s)) return null;                            // 3+ consecutive non-word tokens
  if (toks.filter(w => /[bcdfghjklmnpqrstvwxz]{5}/i.test(w)).length >= 1) return null;   // "itreducible", "cnd"
  if (toks.filter(w => /[a-z][A-Z]/.test(w) && !/^["“'']?[A-Z]/.test(w)).length >= 1) return null;   // "prOVIded" intercaps
  if (toks.filter(w => /^[b-df-hj-np-tv-wyz]$/i.test(w)).length >= 2) return null;       // split-word fragments
  // real-English density — proper nouns (Capitalised, not sentence-initial) and short words count as good
  const good = toks.filter((w, i) => bare(w).length < 3 || isEnglishWord(w) || (i > 0 && /^[A-Z0-9]/.test(w)));
  if (good.length / toks.length < 0.82) return null;
  // it has to read like a prompt: a directive verb, a question mark, an interrogative opener,
  // or a self-contained statement that ends in a full stop (essay topic / "The role of X ..." stem)
  const prompt = essay || DIRECTIVE_RX.test(s) || /\?/.test(s)
    || /^["“'']?(?:how|why|what|which|whether|do you|to what extent|should|could|can|is|are|in what|in the light of|in the context of|given that)\b/i.test(s)
    || /[.?]["'’”]?$/.test(s);
  if (!prompt) return null;
  if (/\b(?:i think|in my opinion|firstly,|secondly,|to conclude|as per me|according to me|the candidate (?:has|should|must|needs)|good attempt|well written)\b/i.test(s)) return null;
  return s;
}

/** A question read from the HANDWRITTEN heading of an answer (`rec.hand`, HEAD_PROMPT, DECISION-61). The two cleaners above demand ≥ 6 words
 *  (or ≥ 30 characters) because a printed-question read can also return a stray line of the answer; a heading read cannot, the model was told
 *  to return only the text next to a question number — and a Short Note title ("Feminist Theory of State.", "Affirmative Action.") is 2–5 words.
 *  So: strip a label and trailing marks the model kept, and accept ≥ 2 words that read as English. Rows from here carry `salvaged: true`. */
function cleanHeadingQuestion(raw) {
  let s = String(raw || '').replace(/\s*<{1,3}\s*CUT\s*>{1,3}\s*$/i, '').replace(/\\n/g, ' ').replace(/[ऀ-ॿ]+/g, ' ').replace(/```(?:json)?/gi, '').replace(/\s+/g, ' ').trim()
    .replace(/^(?:Q(?:ue(?:stion)?)?[\s.\-]*\d{1,2}|\d{1,2})\s*[.)]?\s*(?:\(\s*[a-e]\s*\))?[\s.:)\-]+(?=["“'‘A-Za-z])/i, '')   // "Q-1(a) " / "2) " the model kept
    .replace(/\s*\(\s*\d{1,3}\s*(?:marks?)?\s*\)\s*$/i, '').trim();                                   // trailing "(10)" — a "(150 words)" limit stays
  if (/^[a-z]/.test(s)) s = s[0].toUpperCase() + s.slice(1);
  if (s.length < 8 || s.length > 900 || /^none\b/i.test(s)) return null;
  if (RUBRIC_RX.test(s) || INSTRUCTION_RX.test(s) || MATHS_RX.test(s)) return null;
  if ((s.match(/[A-Za-z]/g) || []).length / s.length < 0.6) return null;
  const toks = s.split(/\s+/).filter(w => /[A-Za-z]/.test(w));
  if (toks.length < 2 || hasGarbleRun(s)) return null;
  if (/\b(?:i think|in my opinion|firstly,|secondly,|to conclude|as per me|according to me)\b/i.test(s)) return null;
  return s;
}

/** `freepass` reads whatever pdf.js finds in a PDF text layer and runs the old
 *  extractQuestions() heuristic — no quality gate. That is fine for GS/Essay
 *  booklets but on optional-subject copies (Mathematics especially) and on
 *  evaluation-rubric pages it emits notation dumps and score grids. This gate
 *  drops those before they reach data/ocr-questions.csv. */
/** standard UPSC question-paper preamble / portal chrome that pdf.js hands back as "questions" */
const INSTRUCTION_RX = /^(?:there (?:are|is)\b|candidates?\s*(?:has|have|should|must|are|will|may)\b|questions?\s+no|the number of marks|word li?\s?mit in|any page or portion|answers?\s+must be wr|please\s+(?:do\s+)?furnish|do furnish|write your name|write the appropriate|write \w+ essays?\b|choosing one topic|note\s*:|the (?:above\s+)?question[_ -]?paper|this (?:question[_ -]?)?paper|.{0,20}\bmust be returned\b|the medium (?:specified|authorized)|the candidate should|all questions carry|symbols?\s+\w+\s+carry|attempt (?:any |only )?\w+ questions?|one question in|maximum marks|time allowed|a consolidated question|question[_ -]?paper[_ -]?cum|legible scanning|please write|upload your|support\s*:|call \d{6}|evaluator code|s\s*&\s*f\s*=|marks? ?obtained|do not write|for office use|evaluation indicator|content competence|structure competence|language competence|immediately on receipt|evaluate the following integral|find the (?:unique )?polynomial)/i;

const TYPOGRAPHIC_OK = /[‘’“”–—… °•é−×]/g;  // curly quotes, dashes, ellipsis, °, é…

function cleanTextLayerQuestion(text, essay) {
  let s = String(text || '').replace(/\s+/g, ' ')
    .replace(/^\s*[IVX]{1,4}\s*[.)]?\s+(?=\(?[a-e]\)|\(?[ivx]+\)|\d|[A-Z])/, '')  // "I (d) …", "II. …", "IV a) …"
    .replace(/^\s*(?:Q\.?\s*)?\d{1,2}\s*[.)]\s*/i, '')       // "Q.5 " / "12. " / "5 ) "
    .replace(/^\s*\(\s*[a-e]\s*\)\s*/i, '')                  // "(a) " / "( a ) " sub-part marker
    .replace(/^\s*[a-e]\)\s*/i, '')                          // "a) "
    .replace(/^\s*\(\s*[ivx]{1,3}\s*\)\s*/i, '')             // "(i) " roman sub-part
    .replace(/^(short note)s?\s*[:-]\s*/i, '$1 on ')         // "Short Note: X" → "Short note on X"
    .replace(/\b([A-Za-z]{2,})\s+['’]\s+s\b/g, "$1's")       // "India ' s" → "India's" (OCR split the apostrophe)
    .replace(/\s+[^\x00-\x7F][^\x00-\x7F\s]*(?:\s+[^\x00-\x7F][^\x00-\x7F\s]*)*\s*$/, '')  // trailing romanised-Hindi garble
    .replace(/\s{2,}/g, ' ').trim();
  if (s.length < 35 || s.length > 900) return null;
  if (!/^["“'']?[A-Z]/.test(s)) return null;
  if (INSTRUCTION_RX.test(s)) return null;
  if (MATHS_RX.test(s)) return null;                                        // Maths / Statistics — notation, not searchable text
  // examiner feedback written in the margin, not a question
  if (/^(?:points?\b|you (?:need|should|could|can|must|have)|good (?:attempt|effort|answer|point)|well (?:done|attempted|written|structured)|nice\b|try to\b|kindly\b|please (?:elaborate|add|include|improve|write|structure|mention|explain|note)|more (?:examples?|content|analysis|data|dimensions?)|introduction (?:is|needs|can|should)|conclusion (?:is|needs|can|should)|body (?:is|needs|can|should)|(?:add|use|draw) (?:a |more |diagram|fl?ow ?chart|map)|underline\b|handwriting\b|refer\b|see (?:the |above)|as (?:discussed|per (?:the )?(?:demand|rubric|guideline)))/i.test(s)) return null;
  if (/\bmarker\b|\bmerit\s*\d\b|destinations?\s+d\d|switching circuit|newton'?s?\s+(?:forward|backward) formula|orthogonal trajector/i.test(s)) return null;
  if (/^\W*\d[\d.\s<>+×x/-]{6,}/.test(s)) return null;                       // "0- 3.5 < 3.0 10 Marker …" score grid
  if (/[ऀ-ॿ]/.test(String(text))) return null;                              // bilingual line — usually preamble
  if (s.replace(TYPOGRAPHIC_OK, '').match(/[^\x00-\x7F]/)) return null;      // leftover non-Latin → transliteration junk
  const letters = (s.match(/[A-Za-z]/g) || []).length;
  if (letters / s.length < 0.62) return null;                                // digit / symbol soup
  if (/[\\{}^|]|T\([a-z],|\bmod\s+\d\b|=\s*[a-z(]|∫|∑|√|\[1[0-9]\]|\bdxdy\b|\bflow chart\b/i.test(s)) return null;   // maths notation
  const toks = s.split(/\s+/).filter(w => /[A-Za-z]/.test(w));
  if (toks.length < 7) return null;
  if (toks.filter(w => w.replace(/[^A-Za-z]/g, '').length <= 2).length / toks.length > 0.4) return null;   // garble = many tiny tokens
  if (toks.filter(w => /[bcdfghjklmnpqrstvwxz]{5}/i.test(w)).length >= 1) return null;   // "srn.r", "itreducible", "cnd", "Hunman"
  var lone = toks.filter(w => /^[b-df-hj-np-tv-wyz]$/.test(w)).length;       // split-word fragments ("rul g", "Block s", "w as")
  if (lone >= 2 || (lone >= 1 && s.length <= 130)) return null;
  if (toks.filter(w => /[a-z][A-Z]/.test(w) && !/^["“'']?[A-Z]/.test(w)).length >= 1) return null;  // "prOVIded", "cJusess" intercaps garble
  if (/[a-z]\([a-z]/i.test(s)) return null;                                  // "a(vook" — a paren jammed inside a word
  if (/[A-Za-z]_|_[A-Za-z]/.test(s)) return null;                            // "the_ international" — underscores aren't in real questions
  if (/[a-z][.,][a-z]{2,}/.test(s.replace(/\b(?:e\.g|i\.e|etc|viz|vs|govt|dept)\./gi, ''))) return null;  // "Ad.yham" — punctuation jammed inside a word
  // text-layer questions get no benefit of the doubt: needs a directive verb, a '?', or the essay/short-note shape
  if (!essay && !DIRECTIVE_RX.test(s) && !/\?/.test(s) && !/^short note on\b/i.test(s)) return null;
  if (essay && !/[.?][""'']?$/.test(s)) return null;                         // essay topic must be a complete sentence
  return s;
}
/** A typed question PAPER in the text layer (ForumIAS "ATS"/"Answer Writing Focus Group" test papers, some Sleepy / Shankar
 *  inserts): "Q.1) Answer the following in 150 words. (10*5 = 50 Marks) a. … b. …" then "Q.2) a. … (20 marks) b. … (15 marks)".
 *  extractQuestions() reads one line-start question at a time, so on such a paper it keeps only each question's FIRST part
 *  ("a. Elaborate …") — 3 of ~23 for #64-class booklets — and the old free-pass accepted that as a hit, so the booklet never
 *  reached Gemini. This reads the paper whole: joins the paper pages, splits at "Q.n)" in sequence (1, 2, 3 … — a stray "Q.7"
 *  in running text does not count), then at "a." "b." "c." in sequence, and puts a part's own "(15 marks)" on the row. A
 *  "short notes" stem turns each item into "Short note on …". Returns null unless the whole shape is there (≥ 4 numbered
 *  questions, ≥ 8 parts), so a booklet whose text layer is only answers, or a garbled one, still goes to vision. */
function paperQuestions(pages) {
  const start = pages.findIndex(p => p.lines.some(l => /^Q\.?\s*1\s*[.)]\s/i.test(l)));
  if (start < 0) return null;
  const seen = new Map();                                              // a line on 2+ pages is a running header/footer
  for (const p of pages.slice(start, start + 8)) for (const l of new Set(p.lines)) seen.set(l, (seen.get(l) || 0) + 1);
  const chunks = []; let text = '';
  for (const p of pages.slice(start, start + 8)) {
    const keep = p.lines.filter(l => (seen.get(l) < 2 || /^\(\s*\d{1,3}\s*marks?\s*\)$/i.test(l)) && !/^(?:section\s+[a-d]|page\s+\d+(?:\s+of\s+\d+)?|\[\d+\])$/i.test(l)
      && !/learning centre|@\w+\.\w+|https?:\/\//i.test(l));
    if (keep.length < 4) break;                                        // a scanned answer page ("CamScanner") ends the paper
    chunks.push({ at: text.length, page: p.page });
    text += keep.join(' ') + ' ';
  }
  const pageAt = i => { let pg = chunks[0].page; for (const c of chunks) if (c.at <= i) pg = c.page; return pg; };
  // "Q.n)" markers, in sequence
  const marks = []; let want = 1;
  for (const m of text.matchAll(/(?:^|\s)Q\.?\s*(\d{1,2})\s*[.)]\s+/gi)) if (+m[1] === want) { marks.push({ at: m.index, end: m.index + m[0].length }); want++; }
  if (marks.length < 4) return null;
  const out = [];
  marks.forEach((mk, bi) => {
    const block = text.slice(mk.end, bi + 1 < marks.length ? marks[bi + 1].at : text.length).replace(/\s+/g, ' ').trim();
    // sub-parts "a." "b." … in sequence
    const subs = []; let L = 0, from = 0;
    for (;;) {
      const rx = new RegExp('(?:^|\\s)\\(?' + 'abcde'[L] + '[.)]\\s+(?=[A-Z“"‘\'(])', 'g'); rx.lastIndex = from;
      const m = rx.exec(block); if (!m) break;
      subs.push({ at: m.index, end: m.index + m[0].length }); from = m.index + m[0].length; if (++L > 4) break;
    }
    const stem = subs.length ? block.slice(0, subs[0].at).trim() : '';
    const items = subs.length ? subs.map((s, i) => ({ t: block.slice(s.end, i + 1 < subs.length ? subs[i + 1].at : block.length).trim(), at: mk.end + s.end }))
      : [{ t: block, at: mk.end }];
    const stemMarks = (stem.match(/\((\d{1,3})\s*[*×x]\s*\d+/) || [])[1] || '';
    const shortNotes = /\bshort\s+notes?\b/i.test(stem);
    for (const it of items) {
      let t = it.t, marks2 = '';
      const mm = t.match(/\(\s*(\d{1,3})\s*marks?\s*\)\s*\.?$/i) || t.match(/\s(\d{1,3})\s*marks?\s*\.?$/i);
      if (mm) { marks2 = mm[1]; t = t.slice(0, mm.index).trim(); }
      t = t.replace(/\s*[|]\s*$/, '').trim();
      if (shortNotes) t = 'Short note on ' + t.replace(/[.\s]+$/, '');
      else if (!subs.length && stem === '' && /^answer the following\b/i.test(t)) continue;
      out.push({ page: pageAt(it.at), question: t, marks: marks2 || stemMarks, words: ((t + ' ' + stem).match(/\b(\d{2,3})\s*words?\b/i) || [])[1] || '', paper: true });
    }
  });
  return out.length >= 8 ? { count: out.length, method: 'paper-v1', questions: out } : null;
}
// A paper-parsed question comes from a typed, numbered paper (INV: only paperQuestions() sets `paper`), so it gets a light
// gate — length, mostly English letters, no Devanagari, no garble run — instead of the line-start heuristics above.
function cleanPaperQuestion(q) {
  const s = String(q.question || '').replace(/\s+/g, ' ').trim();
  if (s.length < 20 || s.length > 1500 || /[ऀ-ॿ]/.test(s)) return null;
  if ((s.match(/[A-Za-z]/g) || []).length / s.length < 0.7) return null;
  if (hasGarbleRun(s) || MATHS_RX.test(s) || INSTRUCTION_RX.test(s)) return null;
  return s;
}
function filterFreepassQuestions(qs, paper) {
  const essay = /essay/i.test(paper || '');
  const out = [];
  for (const q of qs || []) {
    const clean = q.paper && !NOTATION_RX.test(paper || '') ? cleanPaperQuestion(q) : cleanTextLayerQuestion(q.question, essay);
    if (clean) out.push({ ...q, question: clean });
  }
  return out;
}

/** Turn one page's OCR text (tesseract raw, or one Gemini response entry) into
 *  question rows. Tesseract path: bilingual booklets wrap the English question
 *  over 2–3 lines with the Hindi version and a margin watermark around it, so we
 *  de-junk each line, keep the English, glue it back, split multi-question
 *  pages, and extract each span. Gemini path: trust it, light cleanup only.
 *  `opts.paper` drives essay-mode leniency; `opts.engine` picks the path. */
function questionsFromOcr(text, pageNo, opts = {}) {
  const essay = /essay/i.test(opts.paper || '');
  const gs4 = /gs.?4|ethic/i.test(opts.paper || '');
  if (opts.engine === 'gemini') {
    const out = [];
    for (let chunk of String(text || '').split(/\s*\|\|\s*|\n(?=\s*\d{1,2}[.)]\s)/)) {
      // "… question. [[gs2.federalism]]": the syllabus topic the model picked (SYL_RULE); off the text, onto the question
      const tagged = chunk.match(SYL_TAG) || [], tag = tagged[1] || tagged[2];
      chunk = chunk.replace(SYL_TAG_ALL, ' ').trim();
      if (NOTATION_RX.test(opts.paper || '')) {
        const n = cleanNotationQuestion(chunk);
        if (n) out.push({ page: pageNo, question: n.question, salvaged: false, marks: n.marks, words: '', ...(tag && opts.topics && opts.topics.has(tag) ? { syl: tag } : {}) });
        continue;
      }
      let q = cleanGeminiQuestion(chunk, essay, gs4), salvaged = false;
      if (!q && opts.salvage !== false) { q = salvageGeminiQuestion(chunk, essay); salvaged = !!q; }
      if (!q && opts.hand) { q = cleanHeadingQuestion(chunk); salvaged = !!q; }                // a handwritten-heading read: short titles are real (DECISION-61)
      if (q) out.push({ page: pageNo, question: q, salvaged, ...(tag && opts.topics && opts.topics.has(tag) ? { syl: tag } : {}), marks: (chunk.match(/\b(\d{1,3})\s*marks?\b/i) || [])[1] || '', words: (chunk.match(/\b(\d{2,3})\s*words?\b/i) || [])[1] || '' });
    }
    return out;
  }
  const chunks = String(text || '').split(/\s*\|\|\s*|\n(?=\s*\d{1,2}[.)]\s)/);  // tesseract path below
  const out = [];
  for (const chunk of chunks) {
    let lines = chunk.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    lines = lines.map(stripLineJunk).filter(Boolean).filter(englishishLine);
    if (!lines.length) continue;
    const blob = lines.join(' ');
    // still a multi-question blob? split on the numbering
    const pieces = (blob.match(/\b\d{1,2}[.)]\s+["“A-Z]/g) || []).length >= 2
      ? blob.split(/\s(?=\d{1,2}[.)]\s+["“A-Z])/)
      : [blob];
    for (const piece of pieces) {
      const q = cleanOcrQuestion(piece, essay);
      if (q) out.push({ page: pageNo, question: q, marks: (piece.match(/\b(\d{1,3})\s*marks?\b/i) || [])[1] || '', words: (piece.match(/\b(\d{2,3})\s*words?\b/i) || [])[1] || '' });
    }
  }
  return out;
}

/** Cheap confidence signal: does this look like a real UPSC question? */
function questionConfidence(q) {
  const t = String(q.question || '');
  let c = 0;
  if (t.length >= 40) c += 1;
  if (/\?/.test(t)) c += 1;
  if (/\b(discuss|examine|analyse|analyze|elucidate|evaluate|comment|critically|substantiate|illustrate|justify|explain|describe|suggest|highlight|enumerate|do you agree|to what extent|account for|bring out)\b/i.test(t)) c += 2;
  if (q.marks || q.words) c += 1;
  const alpha = (t.match(/[A-Za-z]/g) || []).length / Math.max(1, t.length);
  if (alpha < 0.6) c -= 2;                       // OCR noise is punctuation-heavy
  if (/(.)\1{4,}/.test(t)) c -= 2;               // "aaaaa" garbage
  return c;
}

// a booklet's cached Gemini pages: wipe them before a re-read; allNone = it was read and no page had a printed question
const rawPages = sha => { try { return fs.readdirSync(path.join(CACHE, 'graw')).filter(f => f.startsWith(sha + '_p')); } catch { return []; } };
const wipeRaw = sha => { try { for (const f of fs.readdirSync(path.join(CACHE, 'graw'))) if (f.startsWith(sha + '_')) fs.unlinkSync(path.join(CACHE, 'graw', f)); } catch {} };   // _p strip reads and _w whole-page reads
const allNone = sha => { const f = rawPages(sha); return f.length > 0 && f.every(x => /^\s*none\s*$/i.test(fs.readFileSync(path.join(CACHE, 'graw', x), 'utf8'))); };

// A model reply → one string per image. A reply that is not a clean JSON array is read leniently: every complete string
// literal in it, in order (flattening nested arrays), so a reply cut off mid-array still gives its first answers. Returns
// [] when nothing is recoverable. Plain text with no string literal is not an array at all and gives [].
function replyStrings(out) {
  const s = String(out || '');
  const mm = s.match(/\[[\s\S]*\]/);
  if (mm) { try { const a = JSON.parse(mm[0]); if (Array.isArray(a)) return a.flat(3).map(x => typeof x === 'string' ? x : x == null ? '' : JSON.stringify(x)); } catch {} }
  const at = s.indexOf('[');
  if (at < 0) return [];
  const got = [];
  for (const m of s.slice(at).matchAll(/"((?:[^"\\]|\\.)*)"/g)) { try { got.push(JSON.parse('"' + m[1] + '"')); } catch { got.push(m[1]); } }
  return got.filter(x => x !== 'json');
}

// Model debris in a stored question: a whole unparsed reply ('[ "NONE", "Q.18) …", "NONE",') or a reply's tail
// ('… lie?", "NONE"]'), a <<CUT>> marker that ended up mid-text, a "[ SECTION A ]" banner. Returns the cleaned
// question(s): a reply fragment is split back into its entries (NONE dropped) and each is cleaned again; an entry
// k places after the start of a reply belongs to the k-th page after the one the reply was stored on.
// A reply fragment is told by its brackets or a quoted NONE — not by '", "' alone, which is also what a dropped Hindi
// quotation leaves in a GS4 "what do these quotations mean" question.
const REPLY_FRAGMENT = /^\s*\[\s*(?:"|json\b|\[)|"\s*NONE\s*"|"\s*\]\s*$/i;
const DEBRIS = new RegExp(REPLY_FRAGMENT.source + '|<{1,3}\\s*CUT\\s*>{1,3}|^\\s*\\[\\s*SECTION\\s+[A-Z]\\s*\\]', 'i');
function cleanDebris(questions, paper) {
  const essay = /essay/i.test(paper || ''), gs4 = /gs.?4|ethic/i.test(paper || '');
  const out = [];
  for (const q of questions || []) {
    const t = String(q.question || '');
    if (!DEBRIS.test(t)) { out.push(q); continue; }
    const startsReply = /^\s*\[/.test(t) && !/^\s*\[\s*SECTION/i.test(t);
    const pieces = REPLY_FRAGMENT.test(t)
      ? (startsReply ? replyStrings(t + '"]') : replyStrings('["' + t.replace(/^\s*"/, '') + (/"\s*\]?\s*,?\s*$/.test(t) ? '' : '"') + ']'))
      : [t];
    pieces.forEach((piece, k) => {
      const raw = String(piece).replace(/\s*<{1,3}\s*CUT\s*>{1,3}\s*/gi, ' ').replace(/^\s*\[\s*SECTION\s+[A-Z]\s*\]\s*/i, '').trim();
      if (!raw || /^none$/i.test(raw)) return;
      const page = q.page && startsReply ? q.page + k : q.page;
      for (const n of questionsFromOcr(raw, page, { paper, engine: 'gemini' })) out.push({ ...q, ...n, salvaged: q.salvaged || n.salvaged });
    });
  }
  const seen = new Set();
  return out.filter(q => { const k = String(q.question).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 64); if (!k || seen.has(k)) return false; seen.add(k); return true; });
}

/* How each page of a read booklet came back, from its raw reply in .ocr/graw — shared by `gaps` (to report) and `gemini`
 * (to re-read what went wrong). "qs" = separate questions on the page (the prompt joins a question-paper page's with " || ").
 * A question number: "Q.3", "Q3)", or "3." at the start of a line or after a sentence. Not "3)" mid-text — that is a point
 * in a handwritten answer the model transcribed by mistake. */
const QMARK = /(?:^|[\n.?!"”|]\s*)(?:Q\.?\s*\d{1,2}\s*[.):-]?|\d{1,2}\s*\.)\s+(?=[A-Z(“"'])/g;
function rawPageKind(sha, p) {
  let t; try { t = fs.readFileSync(path.join(CACHE, 'graw', `${sha}_p${p}.txt`), 'utf8').trim(); } catch { return null; }
  if (!t) return { kind: 'blank' };
  if (/^none$/i.test(t)) return { kind: 'none' };
  if (/^[\[{]/.test(t)) return { kind: 'unparsed' };
  const qs = Math.max(t.split(/\s*\|\|\s*/).filter(s => s && !/^none$/i.test(s)).length, (t.match(QMARK) || []).length);
  const subs = (t.match(/(?:^|\s)\(?[a-e]\s*[.)]\s+(?=[A-Z“"'])/g) || []).length;    // "(a) …", "b. …" sub-parts
  const head = /answer the following|short notes|attempt any|question paper|time allowed|maximum marks|section\s*[-–:]?\s*a\b|\b\d+\s*[x×*]\s*\d+\s*=\s*\d+/i.test(t);
  return { kind: 'text', qs, subs, head, cut: /<{1,3}\s*CUT\s*>{1,3}\s*$/i.test(t) };
}
// What went wrong in a booklet's read. lost = pages of a 6-page request that got no answer at all; short = the empty
// pages of a request answered for fewer pages than it sent; unparsed = a reply that was not an array, stored whole on
// the request's first page; qp = pages printed as a question paper (several questions on one page) that a top-strip
// read cannot see whole; cut = a question that ran off the strip. `batches` = the 6-page requests (by their first page)
// with any of lost/short/unparsed: those are re-read whole, because the page numbers of a short reply may be one off.
function readDamage(rec, sha) {
  const read = [...new Set(rec.geminiPages || [])].sort((a, b) => a - b), pagesTotal = rec.numPages || 0;
  const d = { lost: [], short: [], unparsed: [], qp: [], cut: [], text: [], batches: [] };
  const kinds = new Map(read.map(p => [p, rawPageKind(sha, p)]));
  for (const [p, r] of kinds) {
    if (!r) continue;
    if (r.kind === 'unparsed') d.unparsed.push(p);
    else if (r.kind === 'text') { d.text.push(p); if (r.qs >= 3) d.qp.push(p); if (r.cut) d.cut.push(p); }
  }
  // A request carries 6 pages, read in order from page 1. An empty reply for a page is either a lost batch (no page of
  // its 6 got an answer: an empty or unparsable reply, or an HTTP error, still marked read) or a short reply (the model
  // returned fewer entries than images — almost always the 6th is missing).
  for (let b = 1; b <= (read[read.length - 1] || 0); b += 6) {
    const ch = read.filter(p => p >= b && p < b + 6).map(p => [p, (kinds.get(p) || {}).kind]);
    const blanks = ch.filter(([, k]) => k === 'blank').map(([p]) => p);
    if (ch.some(([, k]) => k === 'unparsed')) d.batches.push(b);
    if (!blanks.length) continue;
    if (ch.every(([, k]) => k === 'blank' || k === 'unparsed' || !k)) d.lost.push(...blanks); else d.short.push(...blanks);
    if (!d.batches.includes(b)) d.batches.push(b);
  }
  // Question-paper layout, second form: the strip of an early page shows the paper's header or one question with its
  // (a)…(e) sub-parts, and almost no later page has a printed question — the rest of the paper is lower on that page.
  const later = d.text.filter(p => p > 3).length;
  const early = read.filter(p => p <= 3 && kinds.get(p) && (kinds.get(p).kind === 'unparsed' || (kinds.get(p).kind === 'text' && (kinds.get(p).subs >= 2 || kinds.get(p).head))));
  if (early.length && later <= 1 && pagesTotal > 4) d.qp = [...new Set([...d.qp, ...early])].sort((a, b) => a - b);
  return d;
}

function unitsNeedingOcr(clusters) {
  return clusters.filter(c => (c.redo || (c.freepassDone && !c.freepassHit)) && !c.error && !c.needsManual);
}

/* The syllabus topic of each question, asked in the same request as its text (no extra call). The model ends each question
 * with "[[<id>]]" from its paper's topic list; questionsFromOcr() takes it off the text into q.syl, `emit` writes
 * data/syllabus-gemini.json, and build.js uses it only where keyword scoring found no topic. Essay/Other have no list. */
// build.js's qKey(), the key data/syllabus-*.json files address a question by. Keep the two identical.
function buildQKey(text) {
  return String(text || '')
    .replace(/^\s*(?:Q(?:uestion)?\.?\s*)?\d{1,3}\s*[.\):\-]*\s+/i, '')
    .replace(/^\s*\(?[a-e]\)?[\).:]\s+/i, '')
    .replace(/\s*\(\s*(?:answer\s+in\s+)?\d{1,4}\s*(?:words?|marks?)\s*\)\s*$/i, '')
    .replace(/\s*\(\s*\d{1,3}\s*\)\s*$/, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .slice(0, 110);
}
// the model sometimes closes the tag with one bracket; that form must look like an id ("gs1.society"), or a matrix "[[1,2],[3,4]]" would lose its first row
const SYL_TAG = /\[\[\s*([a-z0-9._-]+)\s*\]\]|\[\[\s*([a-z][a-z0-9]*\.[a-z0-9._-]+)\s*\]/i, SYL_TAG_ALL = /\[\[[^\]]{0,60}\]\]|\[\[\s*[a-z][a-z0-9]*\.[a-z0-9._-]+\s*\]/gi;
const SYLLABUS = (() => {
  const read = f => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')).papers || {}; } catch { return {}; } };
  const all = { ...read('syllabus.json'), ...read('syllabus-optionals.json') };
  const nodes = p => !all[p] ? [] : (all[p].same || []).reduce((a, q) => a.concat(nodes(q)), all[p].nodes || []);
  return Object.fromEntries(Object.keys(all).map(p => [p, nodes(p)]));
})();
// the syllabus key of a copy: GS1..GS4 as they are, an optional by its subject
const sylPaper = c => (c.subject && SYLLABUS[c.subject]) ? c.subject : (SYLLABUS[c.paper] ? c.paper : null);
const topicIds = c => { const p = sylPaper(c); return p ? new Set(SYLLABUS[p].map(n => n.id)) : null; };
function sylRule(c) {
  const p = sylPaper(c);
  if (!p || !SYLLABUS[p].length) return '';
  return ' After each question (before any <<CUT>> marker, and inside the string), append the id of the ONE syllabus topic below that it fits best, as [[id]], e.g. "… (250 words) [[' + SYLLABUS[p][0].id + ']]". Use only these ids: ' +
    SYLLABUS[p].map(n => n.id + ' = ' + n.t).join('; ') + '.';
}

// data/syllabus-gemini.json: union with what is committed, so a partial run never drops a tag; the new tag wins.
// [] = asked, and the model placed it in no topic (`syltext` does not ask again). Returns the number of keys.
// One question text can sit under two papers (filed as GS3 by one copy, GS4 by another), so a key holds a topic per paper:
// a new tag replaces only the entry of its own paper ("none:<paper>" = asked, no topic fits). build.js keeps the ids of
// the paper it is mapping. Before 2026-12-14 a new tag replaced the whole value, which lost 769 tags; a bare [] is from then.
const sylPaperOf = x => x.startsWith('none:') ? x.slice(5) : (Object.keys(SYLLABUS).find(p => SYLLABUS[p].some(n => n.id === x)) || '');
function mergeSylGemini(tags) {
  const sp = path.join(DATA, 'syllabus-gemini.json');
  let had = {}; try { had = JSON.parse(fs.readFileSync(sp, 'utf8')); } catch {}
  delete had._note;
  const all = had;
  for (const [k, v] of Object.entries(tags)) {
    const papers = new Set(v.map(sylPaperOf));
    all[k] = (all[k] || []).filter(x => !papers.has(sylPaperOf(x))).concat(v);
  }
  const keys = Object.keys(all).sort();
  const note = 'Written by ocr-pipeline.mjs (emit: the topic named in the OCR request; syltext: a text-only pass over untagged questions), keyed by build.js qKey(); a topic id per paper, "none:<paper>" = no topic fits that paper, a bare [] (before 2026-12-14) = no topic fits. build.js uses it only where keyword scoring finds no topic. Hand pins go in syllabus-overrides.json. DECISION-71/72.';
  fs.writeFileSync(sp, JSON.stringify(Object.fromEntries([['_note', note], ...keys.map(k => [k, all[k]])])).replace(/\],"/g, '],\n"') + '\n');
  return keys.length;
}

/* The instruction sent with every batch of page images — shared by `gemini`
 * (production) and `bench` (model A/B) so the comparison is honest. */
const GEMINI_PROMPT = [
  'Each image is a page (or the top of a page) from a UPSC Mains answer booklet.',
  'The printed/typed text is the exam QUESTION. Everything handwritten is the candidate\'s answer — ignore it completely.',
  'The question is usually printed in BOTH Hindi (Devanagari) and English. Return ONLY the English text. Do NOT include any Hindi/Devanagari characters. Keep any "(Answer in 150/250 words)" part.',
  'Transcribe the COMPLETE printed question. A GS Paper 4 (Ethics) question is often a long case-study: a full paragraph of scenario followed by sub-parts "(a) …", "(b) …", "(c) …" — include the entire scenario AND every sub-part in that one string.',
  'If the image shows several separate numbered questions (a question-paper page), join them with " || ".',
  'If the printed question clearly runs off the bottom edge of the image and is cut mid-sentence, end that string with the marker <<CUT>>.',
  'If the image has no printed question (pure handwriting, a cover page, an instructions or marks page, evaluation indicators, or only a header/logo), use exactly: NONE',
  'Output ONLY a raw JSON array of strings — one entry per image, in order. No markdown, no code fence, no commentary.'
].join(' ');

/* For the second, whole-page read of a page the strip read showed to be a printed question paper (several questions on
 * one page) or a question cut at the strip's edge (DECISION-49). Same output contract as GEMINI_PROMPT. */
const WHOLE_PAGE_PROMPT = [
  'Each image is a WHOLE page from a UPSC Mains answer booklet. It may be a printed question paper with several questions on it, or an answer page with a printed question at the top.',
  'Transcribe EVERY printed/typed exam question on the page, completely, in English only (no Hindi/Devanagari). Ignore all handwriting.',
  'Keep each question\'s own number, every sub-part "(a) …", "(b) …" inside that question\'s string, and its marks / word limit.',
  'Join separate numbered questions with " || ". Instructions, headers and marks tables are not questions.',
  'If the page has no printed question, use exactly: NONE',
  'Output ONLY a raw JSON array of strings — one entry per image, in order. No markdown, no code fence, no commentary.'
].join(' ');

/* For booklets whose question is HANDWRITTEN at the head of each answer (DECISION-61): Level Up IAS Sociology Test 1, Shubhra Ranjan's
 * PSIR crash-course copies by some candidates, some NextIAS Maths copies. GEMINI_PROMPT tells the model to ignore every handwritten
 * word, which is right for the other 99 % of booklets and blind for these. Used only for booklets queued with `redo --handwritten`.
 * What tells a heading from the answer under it is the question number in the left margin ("Q-1(a)", "Q.2(b)", "3)") and the marks in
 * brackets at the right edge of the same line; an answer page has neither. Not run against the API when written (no key in the session):
 * the test cases are the typed-in copies (Rajeshwari Suve's Sociology Test 1, 19 questions; Sadaf Choudhary's PSIR Test 1, 19). */
const HEAD_PROMPT = [
  'Each image is the top of a page from a UPSC Mains answer booklet. The candidate has HANDWRITTEN the exam question at the head of the first page of each answer, and then written the answer below it.',
  'A page that STARTS an answer has a question number in the left margin of its first line (for example "Q-1(a)", "Q.2(b)", "Q 3", "4)"), usually with the marks in brackets ("(10)", "(15)") at the right edge of that same line. The question is the handwritten text next to that number; it may run over several lines, and it ends where the answer begins (a new paragraph, often after a small gap).',
  'For such a page return the question exactly as written: do NOT include its number or its marks, keep a word limit such as "(150 words)" and any quotation with its author, and correct nothing. Write short-note titles ("Feminist Theory of State.") as they stand.',
  'A page with NO question number in the left margin is the continuation of an answer, a cover, a marks table or an instructions page: use exactly NONE. Never return a sentence of the answer as the question.',
  'If the question runs off the bottom of the image, end that string with the marker <<CUT>>. If a printed (typed) question is present instead, transcribe that.',
  'Output ONLY a raw JSON array of strings — one entry per image, in order. No markdown, no code fence, no commentary.'
].join(' ');

/* Free-tier limits of every model that reads images, per project per model, as AI Studio → Rate limits showed them for
 * this project on 2026-12-01: rpm = requests/min, tpm = input tokens/min, rpd = requests/day (resets midnight Pacific).
 * Each model is paced by both its rpm and its tpm, so Gemma (16K tokens/min) gets ~2 six-page requests a minute.
 * Not listed on purpose: `gemini-flash-lite-latest` and the retired `gemini-3.1-flash-lite-preview` answer but draw on
 * the 3.5 / 3.1 Flash-Lite quota (seen in our own run logs), so they add nothing; `gemini-2.5-flash` now routes to
 * 3.5 Flash-Lite; `gemini-2.5-flash-lite` is 404 for this key. `think` = the thinking level asked of a thinking model,
 * kept low because reading printed text needs no reasoning and thinking tokens slow every request. */
const MODEL_LIMITS = {
  'gemini-4-hydrogen':      { rpm: 5,  tpm: 250e3, rpd: 20,    think: 'low' },
  'gemini-3.8-flash':       { rpm: 5,  tpm: 250e3, rpd: 20,    think: 'low' },
  'gemini-3.6-flash':       { rpm: 5,  tpm: 250e3, rpd: 20,    think: 'low' },
  'gemini-3-flash-preview': { rpm: 5,  tpm: 250e3, rpd: 20,    think: 'low' },
  'gemini-3.5-flash-lite':  { rpm: 15, tpm: 250e3, rpd: 500 },
  'gemini-3.1-flash-lite':  { rpm: 15, tpm: 250e3, rpd: 500 },
  'gemma-4-31b-it':         { rpm: 30, tpm: 16e3,  rpd: 14400 },
  'gemma-4-26b-a4b-it':     { rpm: 30, tpm: 16e3,  rpd: 14400 },
};
const PAID_LIMITS = { rpm: 1000, tpm: 1e9, rpd: 1e6 };

// One pacer per model. reserve() books the model's next free slot and says how long to wait for it; the spacing is
// whichever is tighter, its rpm or its tpm at the tokens a request has been costing (first guess: 7,000).
function modelPacer(name, paid = false) {
  const L = paid ? PAID_LIMITS : (MODEL_LIMITS[name] || { rpm: 15, tpm: 250e3, rpd: 500 });
  return { name, L, think: paid ? null : (MODEL_LIMITS[name] || {}).think || null, used: 0, dead: false, next: 0, tok: 7000,
    dayStart: 0, revive: 0, ms: [], waitMs: 0, fails: {} };
}
// The free per-day counters reset at midnight US-Pacific. A run can span that moment (GitHub starts scheduled runs hours
// late, 2026-12-01), so a model dropped for its day is taken back once the Pacific date has turned. Twice a year the day
// is 23 or 25 hours and this lands an hour off; too early only earns another per-day 429, which sets a correct time.
function nextPacificMidnight(now = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23',
    hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(now)).map(x => [x.type, x.value]));
  return now - ((+p.hour * 60 + +p.minute) * 60 + +p.second) * 1000 - now % 1000 + 86400000 + 120000;  // +2 min margin
}
const slotCost = m => 1.05 * Math.max(60000 / m.L.rpm, 60000 * m.tok / m.L.tpm);
function reserveSlot(m) {
  const now = Date.now(), at = Math.max(now, m.next);
  m.next = at + slotCost(m);
  return at - now;
}
// A 503 ("high demand") was refused before it was read, so it should cost no rate-limit room: hand the slot back. Gemma 26B and
// 31B each ran ~7.5 attempts a minute in the 2026-12-03 run, which is exactly their 16k tokens/min at ~2k tokens a request, while
// 55% of those attempts were 503s that Google probably never counted. If it does count them, the next answer is a per-minute 429,
// which already waits and retries — the refund then costs nothing but that one retry.
function refundSlot(m) { m.next = Math.max(Date.now(), m.next - slotCost(m)); }

// One request. Returns { arr, usage } on success, else { status, perDay, wait, msg }. A model that rejects the thinking
// setting has it dropped and is asked again, once. A request that has not answered in 4 minutes throws (TimeoutError):
// an overloaded free-tier model can hold a request silently, and without a limit Node waits 5 minutes per attempt.
async function askModel(m, parts, KEY, timeoutMs = 240000) {
  const gen = { temperature: 0, maxOutputTokens: m.think ? 16384 : 8192 };
  if (m.think) gen.thinkingConfig = { thinkingLevel: m.think };
  const res = await fetch(`${process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com'}/v1beta/models/${m.name}:generateContent?key=${KEY}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contents: [{ parts }], generationConfig: gen }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 400 && m.think && /think/i.test(body)) { m.think = null; return askModel(m, parts, KEY); }
    return { status: res.status, perDay: res.status === 429 && /PerDay|per day/i.test(body),
      wait: Math.min(70, (+(body.match(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/) || [])[1] || 20) + 2), msg: body.slice(0, 160) };
  }
  const j = await res.json().catch(() => ({}));
  const usage = j.usageMetadata || {};
  if (usage.promptTokenCount) m.tok = Math.round(0.7 * m.tok + 0.3 * usage.promptTokenCount);
  // thinking models may return thought parts first: read only the answer
  const out = (j?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('').replace(/```(?:json)?/gi, '').trim();
  return { arr: replyStrings(out), out, usage };
}

/* ================= commands ================= */
const cmd = process.argv[2];
const args = process.argv.slice(3);
const getArg = k => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : undefined; };

// Many question texts to a request, one short answer each (syltext, qpaper). batches: [{ p, xs:[[paper, qKey, text]] }]; onAnswer gets a
// batch and its answers after every request, so a run stopped by quota keeps what it has.
async function askTexts(batches, promptOf, onAnswer) {
  const KEY = process.env.GEMINI_API_KEY;
  if (!KEY) { console.error('GEMINI_API_KEY not set'); process.exit(1); }
  const until = Date.now() + 60000 * +(getArg('minutes') || 300);
  const models = (getArg('models') || 'gemini-3.1-flash-lite,gemini-3.5-flash-lite').split(',').map(n => modelPacer(n.trim()));
  let failed = 0, asked = 0;
  const queue = batches.slice();
  while (queue.length) {
    const b = queue.shift();
    if (Date.now() > until) { console.log('out of time — the rest next run'); break; }
    const prompt = promptOf(b) + 'Output ONLY a raw JSON array of strings, one id per question, in order (' + b.xs.length + ' entries). No markdown, no commentary.\n\n' +
      b.xs.map((x, i) => (i + 1) + '. ' + x[2].replace(/\s+/g, ' ').slice(0, 600)).join('\n');
    let res = null, off = 0;   // off = replies with the wrong number of answers
    for (let attempt = 0; attempt < 8 && !res && off < 2; attempt++) {
      const m = models.filter(m => !m.dead).sort((a, c) => a.next - c.next)[0];
      if (!m) break;
      const wait = reserveSlot(m); if (wait) await new Promise(r => setTimeout(r, wait));
      try {
        const r = await askModel(m, [{ text: prompt }], KEY, 120000);
        if (r.status === 429 && r.perDay) { m.dead = true; console.log(`  ${m.name}: daily quota spent`); continue; }
        if (r.status === 429) { m.next = Date.now() + r.wait * 1000; continue; }
        if (r.status) { console.log(`  ${m.name} HTTP ${r.status}`); await new Promise(x => setTimeout(x, 3000)); continue; }
        if (r.arr.length !== b.xs.length) { console.log(`  ${m.name}: ${r.arr.length} answers for ${b.xs.length}, asking again`); off++; continue; }
        res = r.arr; m.used++;
      } catch (e) { console.log('  request failed: ' + e.message); }
    }
    if (!models.some(m => !m.dead)) { console.log('every model\'s daily quota is spent — the rest next run'); break; }
    // the same text gets the same miscount again (a line holding two questions reads as two), so ask it in halves
    if (!res && off >= 2 && b.xs.length > 1) { const h = b.xs.length >> 1; queue.unshift({ ...b, xs: b.xs.slice(0, h) }, { ...b, xs: b.xs.slice(h) }); continue; }
    if (!res) { failed += b.xs.length; continue; }
    onAnswer(b, res.map(x => String(x || '').trim())); asked++;
    if (asked % 20 === 0) console.log(`  ${asked} requests answered, ${queue.length} to go`);
  }
  return failed;
}
const batchesOf = (list, per) => {
  const byP = new Map(), out = [];
  for (const x of list) (byP.get(x[0]) || byP.set(x[0], []).get(x[0])).push(x);
  for (const [p, xs] of byP) for (let i = 0; i < xs.length; i += per) out.push({ p, xs: xs.slice(i, i + per) });
  return out;
};
const topicList = p => SYLLABUS[p].map(n => n.id + ' = ' + n.t).join('; ');
function readAskList(f) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { console.error('run node build.js first (it writes data/' + f + ')'); process.exit(1); }
}

if (cmd === 'syltext') {
  // DECISION-72: the questions read before DECISION-71 carry no topic tag. build.js lists those keyword scoring could not place
  // (data/syllabus-untagged.json, [[paper, qKey, text]]); this asks Gemini for their topic by text alone, many to a request,
  // no images, and merges the answers into data/syllabus-gemini.json after every request (a run stopped by quota resumes).
  const per = +(getArg('batch') || 60), limit = +(getArg('limit') || Infinity), list = readAskList('syllabus-untagged.json');
  let had = {}; try { had = JSON.parse(fs.readFileSync(path.join(DATA, 'syllabus-gemini.json'), 'utf8')); } catch {}
  // asked for this paper: an id of its list, or its none marker. A bare [] (before 2026-12-14) does not say which paper it was
  // asked for, and the copy may have moved since (DECISION-74), so it does not count.
  const wasAsked = (p, k) => (had[k] || []).some(x => x === 'none:' + p || SYLLABUS[p].some(n => n.id === x));
  const left = list.filter(([p, k]) => SYLLABUS[p] && SYLLABUS[p].length && !wasAsked(p, k)), batches = batchesOf(left.slice(0, limit), per);
  console.log(`syltext: ${left.length} untagged question(s) left; asking ${Math.min(left.length, limit)} in ${batches.length} request(s)`);
  let tagged = 0, none = 0;
  const failed = await askTexts(batches, b => 'Each numbered line below is a UPSC Mains ' + b.p + ' question. For each, give the id of the ONE syllabus topic it fits best, from this list: ' +
    topicList(b.p) + '. If none fits, use exactly NONE. ', (b, res) => {
    const ids = new Set(SYLLABUS[b.p].map(n => n.id)), tags = {};
    b.xs.forEach((x, i) => { if (ids.has(res[i])) { tags[x[1]] = [res[i]]; tagged++; } else { tags[x[1]] = ['none:' + b.p]; none++; } });
    mergeSylGemini(tags);
  });
  console.log(`syltext done: ${tagged} tagged, ${none} no topic, ${failed} not answered (asked again next run)`);
  process.exit(0);
}

if (cmd === 'qpaper') {
  // DECISION-76: which GS paper a question belongs to, for the questions build.js cannot tell (data/question-papers-ask.json): those only
  // in booklets whose publisher names no paper, and those no topic of their copy's paper fits. The answer is a topic of any GS paper;
  // its paper goes to data/question-papers.json, the topic to data/syllabus-gemini.json. NONE keeps the copy's paper.
  const GS = ['GS1', 'GS2', 'GS3', 'GS4'], file = path.join(DATA, 'question-papers.json');
  const per = +(getArg('batch') || 60), limit = +(getArg('limit') || Infinity), list = readAskList('question-papers-ask.json');
  const batches = batchesOf(list.slice(0, limit), per);
  console.log(`qpaper: ${list.length} question(s) to place; asking ${Math.min(list.length, limit)} in ${batches.length} request(s)`);
  let same = 0, moved = 0, none = 0;
  const failed = await askTexts(batches, b => 'Each numbered line below is a question from a UPSC Mains General Studies test. Decide which GS paper UPSC would set it in, then give the id of the ONE topic of that paper it fits best. The topics: ' +
    GS.map(p => p + ': ' + topicList(p)).join('. ') + '. These questions are filed under ' + b.p + ' now, which may be wrong: keep a ' + b.p + ' topic when one covers the question squarely, and do not force one when a topic of another paper fits better. ' +
    'Go by what is asked, not by the subject named: GS1 covers history (the freedom struggle and India after 1947 too), art and culture, Indian society, physical and world geography, and where industries, minerals, crops and fishing grounds are found and why; a question on the policy, economics or management of the same subject is GS2 or GS3. ' +
    'GS4 is only for ethics, values and ethical case studies. If it is not a question or fits no topic, use exactly NONE. ', (b, res) => {
    const tags = {}; let all = {}; try { all = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    delete all._note;
    b.xs.forEach((x, i) => {
      const to = GS.find(p => SYLLABUS[p].some(n => n.id === res[i]));
      all[x[1]] = to || b.p;
      if (to) { tags[x[1]] = [res[i]]; to === b.p ? same++ : moved++; } else none++;
    });
    const note = 'The GS paper of a question whose copy does not settle it, keyed by build.js qKey(); written by ocr-pipeline.mjs qpaper, read by build.js movePapers() (DECISION-76). A value may be corrected by hand: a question with an entry is not asked again.';
    fs.writeFileSync(file, JSON.stringify(Object.fromEntries([['_note', note], ...Object.keys(all).sort().map(k => [k, all[k]])]), null, 0).replace(/","/g, '",\n"') + '\n');
    mergeSylGemini(tags);
  });
  console.log(`qpaper done: ${same} keep their paper, ${moved} move, ${none} fit no topic (kept), ${failed} not answered (asked again next run)`);
  process.exit(0);
}

if (cmd === 'plan') {
  const corpus = loadCorpus();
  const already = searchableBaseUrls();
  const redo = redoUrlSet();                       // queued for a re-OCR — keep them in the work list
  const todo = corpus.filter(e => !already.has(norm(e.url)) || redo.has(norm(e.url)));

  const clusters = new Map(); // test key -> {key, source, paper, members:[]}; regrouped into one unit per copy below
  for (const e of todo) {
    const k = testKey(e);
    const ck = k || `SINGLETON:${sha1(norm(e.url)).slice(0, 12)}`;
    if (!clusters.has(ck)) clusters.set(ck, { key: ck, real: !!k, source: e.source, paper: e.paper, subject: e.subject || null, members: [] });
    clusters.get(ck).members.push({ url: norm(e.url), topper: e.topper, air: e.air || null, year: e.year || null, paper: e.paper, subject: e.subject || null, note: e.note || '', source: e.source, kind: e.kind });
  }

  // Every copy is its own OCR unit (DECISION-50). Page anchors are per copy and `emit` gives questions only to the copy
  // actually read, so a copy that stood behind its test's representative never got any. Copies of one test stay grouped, as
  // `test`, only so `validate` can compare their reads. Within a test the copies whose PDF still exists (VisionIAS: a moved
  // URL) sort first; `rank` 0 is the one that used to represent the test, and `gemini` reads the rest after everything else.
  const list = [];
  for (const c of [...clusters.values()].sort((a, b) => b.members.length - a.members.length)) {
    c.members.sort((a, b) => !!MOVES[b.url] - !!MOVES[a.url] || decode(a.url).length - decode(b.url).length);
    c.members.forEach((m, rank) => {
      const url = m.url, driveFolder = /drive\.google\.com\/(?:drive\/)?(?:u\/\d+\/)?folders\//.test(url);
      list.push({ key: c.real ? `${c.key}#${sha1(url).slice(0, 6)}` : c.key, test: c.real ? c.key : null, rank, real: c.real, source: c.source,
        paper: m.paper || c.paper, subject: m.subject || c.subject, members: [m], representative: url, driveFolder, ...(redo.has(norm(url)) ? { redo: true } : {}) });
    });
  }
  if (redo.size) console.log(`redo queue: ${redo.size} url(s) → ${list.filter(c => c.redo).length} unit(s) forced back into the OCR work list`);

  fs.writeFileSync(path.join(CACHE, 'clusters.json'), JSON.stringify(list, null, 2));

  // summary
  const bySource = {};
  for (const c of list) {
    const s = bySource[c.source] ||= { docs: 0, clusters: 0, realClusters: 0, singletons: 0, driveFolders: 0 };
    s.docs += c.members.length;
    s.clusters += 1;
    if (c.real) s.realClusters += 1; else s.singletons += 1;
    if (c.driveFolder) s.driveFolders += c.members.length;
  }
  console.log('corpus not yet searchable:', todo.length, 'docs');
  console.log('distinct OCR units (clusters + singletons):', list.length);
  console.log('\nsource'.padEnd(26), 'docs'.padStart(6), 'units'.padStart(7), 'real-clu'.padStart(9), 'singles'.padStart(8), 'drivefldr'.padStart(10));
  for (const [s, v] of Object.entries(bySource).sort((a, b) => b[1].docs - a[1].docs)) {
    console.log(s.padEnd(26), String(v.docs).padStart(6), String(v.clusters).padStart(7), String(v.realClusters).padStart(9), String(v.singletons).padStart(8), String(v.driveFolders).padStart(10));
  }
  console.log(`\n→ ${list.length} OCR units, one per copy (${list.filter(c => c.test).length} of them copies of a test shared with another, grouped for validate). Wrote .ocr/clusters.json`);
  console.log('  next: node ocr-pipeline.mjs freepass');
  process.exit(0);
}

if (cmd === 'freepass') {
  const clPath = path.join(CACHE, 'clusters.json');
  if (!fs.existsSync(clPath)) { console.error('run `node ocr-pipeline.mjs plan` first'); process.exit(1); }
  const clusters = JSON.parse(fs.readFileSync(clPath, 'utf8'));
  const only = getArg('source');
  const limit = getArg('limit') ? +getArg('limit') : Infinity;
  const conc = getArg('concurrency') ? +getArg('concurrency') : 6;
  KEEP_PDFS = args.includes('--keep-pdfs');
  const allScans = args.includes('--all'); // also download known-scan sources (for page counts)

  // decide the work list
  const redo = redoUrlSet();
  const work = [];
  for (const c of clusters) {
    if (only && c.source !== only) continue;
    if (c.redo || redo.has(norm(c.representative))) {   // queued re-OCR — skip the text layer, force vision
      c.redo = true; c.freepassDone = true; c.freepassHit = false; c.error = null; c.knownScan = true;
      continue;
    }
    if (c.freepassDone && c.freepassHit && !c.error && !c.needsManual && !allScans) {   // an old free-pass hit that may be a typed paper read short
      const mp = path.join(METADIR, sha1(resolve(c.representative).fetchUrl || c.representative) + '.json');
      let old = null; try { old = JSON.parse(fs.readFileSync(mp, 'utf8')); } catch {}
      if (paperStale(old)) { const { fetchUrl } = resolve(c.representative); if (fetchUrl) work.push({ c, fetchUrl, reparse: mp, before: old.freepass.count }); }
      continue;
    }
    if (c.freepassDone || c.error || c.needsManual) continue;
    const { fetchUrl, note } = resolve(c.representative);
    if (!fetchUrl) { c.resolveNote = note; c.needsManual = true; continue; }
    if (!allScans && KNOWN_SCAN_SOURCES.has(c.source)) {
      c.freepassDone = true; c.freepassHit = false; c.knownScan = true; // no download, straight to vision
      continue;
    }
    work.push({ c, fetchUrl });
  }
  fs.writeFileSync(clPath, JSON.stringify(clusters, null, 2));
  console.log(`${work.length} units to download & test (concurrency ${conc}); ${clusters.filter(c => c.knownScan).length} known-scan units skipped straight to vision.`);

  let done = 0, hits = 0, errs = 0;
  const t0 = Date.now();
  await pool(work.slice(0, limit === Infinity ? work.length : limit), conc, async ({ c, fetchUrl, reparse, before }) => {
    let oldText = null;
    if (reparse) { oldText = fs.readFileSync(reparse, 'utf8'); fs.unlinkSync(reparse); }
    const meta = await getPdf(fetchUrl);
    if (reparse && meta.error) { fs.writeFileSync(reparse, oldText); return; }       // the file is gone today: keep the read we have
    if (reparse && meta.freepass && meta.freepass.method === 'paper-v1') console.log(`  paper read ${c.representative.slice(-60)}: ${before} → ${meta.freepass.count} questions`);
    c.freepassDone = true;
    c.numPages = meta.numPages || null;
    c.sizeKB = meta.sizeKB || null;
    if (meta.error) { c.error = meta.error; errs++; }
    else {
      // Only count it a free-pass hit if the text layer yields *clean* questions.
      // A garbled text layer (scanned ForumIAS etc.) must fall through to the
      // Gemini vision pass, not lock the booklet in with junk.
      const fp = meta.freepass || { count: 0 };
      const clean = filterFreepassQuestions(fp.questions, c.paper);
      c.freepassHit = clean.length > 0;
      c.freepassClean = clean.length;
      if (c.freepassHit) hits++;
    }
    done++;
    if (done % 25 === 0 || done === work.length) {
      const rate = done / ((Date.now() - t0) / 1000);
      console.log(`  ${done}/${work.length}  hits ${hits}  errs ${errs}  (${rate.toFixed(1)}/s)`);
      fs.writeFileSync(clPath, JSON.stringify(clusters, null, 2));
    }
  });
  fs.writeFileSync(clPath, JSON.stringify(clusters, null, 2));

  // NOTE: freepass only records hits in the .ocr cache — it does NOT write
  // data/ocr-questions.csv. `emit` is the single writer of that file (it
  // re-derives the free-pass rows from the same cache, attaches them to the
  // cluster representative only, and merges with what's already committed).
  // A direct write here would hand `emit` a near-empty merge baseline and
  // silently drop every row from a copy not touched this run.
  const fresh = JSON.parse(fs.readFileSync(clPath, 'utf8'));
  const hitDocs = fresh.filter(c => c.freepassHit).reduce((a, c) => a + c.members.length, 0);
  const needVision = fresh.filter(c => c.freepassDone && !c.freepassHit && !c.error).length;
  console.log(`\nprocessed ${done} downloads · free-pass hits ${hits} (covering ${hitDocs} docs) · units needing vision ${needVision} · errors ${errs}`);
  console.log(`cache updated. next: node ocr-pipeline.mjs gemini → validate → emit`);
  process.exit(0);
}

if (cmd === 'textpaper') {
  // Dry diagnostic: what the free text-layer read gives for ONE pdf (local file or url) — the old line-start read next to the
  // paper read — after the same filter `freepass`/`emit` apply. Writes nothing.   node ocr-pipeline.mjs textpaper <pdf|url> [--paper "Optional …"]
  const src = args[0];
  if (!src) { console.error('usage: textpaper <pdf|url> [--paper "<paper>"]'); process.exit(1); }
  const buf = new Uint8Array(fs.existsSync(src) ? fs.readFileSync(src) : Buffer.from(await (await fetch(src)).arrayBuffer()));
  const doc = await (await loadPdfjs()).getDocument({ data: buf, isEvalSupported: false, standardFontDataUrl: STANDARD_FONTS, verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) pages.push({ page: i, lines: linesFromItems((await (await doc.getPage(i)).getTextContent()).items) });
  const paper = getArg('paper') || 'Optional';
  const old = extractQuestions(pages), pq = paperQuestions(pages);
  if (args.includes("--raw")) console.log(pq && pq.questions.map(q => JSON.stringify(q)).join("\n"));
  const oldClean = filterFreepassQuestions(old.questions, paper), newClean = filterFreepassQuestions(pq ? pq.questions : [], paper);
  console.log(`${doc.numPages} pages · line-start read ${old.count} → ${oldClean.length} kept · paper read ${pq ? pq.count : 'no paper'} → ${newClean.length} kept`);
  for (const q of newClean) console.log(`  p${q.page}  ${q.marks ? '[' + q.marks + '] ' : ''}${q.question.slice(0, 150)}`);
  process.exit(0);
}

if (cmd === 'status') {
  const clPath = path.join(CACHE, 'clusters.json');
  if (!fs.existsSync(clPath)) { console.error('run `node ocr-pipeline.mjs plan` first'); process.exit(1); }
  const clusters = JSON.parse(fs.readFileSync(clPath, 'utf8'));
  const need = clusters.filter(c => c.freepassDone && !c.freepassHit && !c.error);
  const pages = need.reduce((a, c) => a + (c.numPages || 40), 0);
  const bySource = {};
  for (const c of clusters) {
    const s = bySource[c.source] ||= { units: 0, freeHit: 0, needVision: 0, err: 0, pending: 0, visionPages: 0 };
    s.units++;
    if (c.error) s.err++;
    else if (!c.freepassDone) s.pending++;
    else if (c.freepassHit) s.freeHit++;
    else { s.needVision++; s.visionPages += c.numPages || 40; }
  }
  console.log('source'.padEnd(26), 'units'.padStart(6), 'free'.padStart(6), 'vision'.padStart(7), 'vpages'.padStart(8), 'pend'.padStart(6), 'err'.padStart(5));
  for (const [s, v] of Object.entries(bySource).sort((a, b) => b[1].visionPages - a[1].visionPages)) {
    console.log(s.padEnd(26), String(v.units).padStart(6), String(v.freeHit).padStart(6), String(v.needVision).padStart(7), String(v.visionPages).padStart(8), String(v.pending).padStart(6), String(v.err).padStart(5));
  }
  const reqs = Math.ceil(pages / 6);
  console.log(`\nvision step: ~${pages.toLocaleString()} pages · ~${reqs.toLocaleString()} Gemini requests (6 pages/request)`);
  console.log(`  gemini-3.5-flash-lite, free tier — $0. At ~800 requests/day that is ~${Math.ceil(reqs / 800)} days of the nightly ocr-gemini.yml run.`);
  process.exit(0);
}

if (cmd === 'probe') {
  // Is a given model reachable with this key, and what would the backlog cost?
  //   node ocr-pipeline.mjs probe --model gemini-2.5-flash-lite
  const KEY = process.env.GEMINI_API_KEY;
  if (!KEY) { console.error('set GEMINI_API_KEY'); process.exit(1); }
  const MODEL = getArg('model') || 'gemini-3.5-flash-lite';
  // published paid-tier rates, USD per 1M tokens (verify at ai.google.dev/gemini-api/docs/pricing).
  // 2.x-lite/flash are 404 "no longer available to new users" on keys made after ~2025 — the
  // cheapest lite model this key can call is gemini-3.1-flash-lite.
  const PRICE = {
    'gemini-3.5-flash-lite':    { in: 0.30,  out: 2.50 },
    'gemini-3.1-flash-lite':    { in: 0.25,  out: 1.50 },
    'gemini-flash-lite-latest': { in: 0.30,  out: 2.50 },
    'gemini-2.5-flash-lite':    { in: 0.10,  out: 0.40 },   // gated — kept for reference
    'gemini-3.5-flash':         { in: 0.75,  out: 3.75 },
  };
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${KEY}`;

  // 1) text call — settles model access (the 404 is model-level, not modality-level)
  const t = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts: [{ text: 'Reply with OK.' }] }], generationConfig: { maxOutputTokens: 5 } }) });
  const tj = await t.json().catch(() => ({}));
  console.log(`\nmodel:  ${MODEL}`);
  console.log(`text call:  HTTP ${t.status}` + (t.ok ? '  → reachable ✓' : `  → ${(tj.error?.status || 'error')}: ${(tj.error?.message || '').slice(0, 120)}`));
  if (!t.ok && t.status === 404) { console.log('\n→ not available to this key. Keep gemini-3.5-flash-lite, or try another model.'); process.exit(2); }
  if (!t.ok && t.status === 429) console.log('  (429 = quota, not access — the model itself is fine)');

  // 2) image call — real token counts, if we have cached page renders
  let inTok = 6600, outTok = 200, measured = false;
  const pagesDir = path.join(CACHE, 'pages');
  const imgs = fs.existsSync(pagesDir) ? fs.readdirSync(pagesDir).filter(f => f.endsWith('.png')).slice(0, 6) : [];
  if (imgs.length === 6 && t.status !== 429) {
    const parts = [{ text: 'For each image return the printed English question or "NONE", as a JSON array.' }];
    for (const f of imgs) parts.push({ inline_data: { mime_type: 'image/png', data: fs.readFileSync(path.join(pagesDir, f)).toString('base64') } });
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0, maxOutputTokens: 4096 } }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.usageMetadata) {
      inTok = j.usageMetadata.promptTokenCount;
      outTok = j.usageMetadata.candidatesTokenCount || 200;
      measured = true;
      console.log(`image call: HTTP ${r.status}  → ${inTok} input tokens (6 images + prompt), ${outTok} output`);
    } else {
      console.log(`image call: HTTP ${r.status}` + (j.error ? `  ${j.error.message?.slice(0, 100)}` : '') + `  — using fallback estimate`);
    }
  } else {
    console.log(`image call: skipped (no cached renders / quota) — using fallback estimate ${inTok} in / ${outTok} out`);
  }

  // 3) extrapolate to the backlog
  const clp = path.join(CACHE, 'clusters.json');
  let units = 0;
  if (fs.existsSync(clp)) {
    const cl = JSON.parse(fs.readFileSync(clp, 'utf8'));
    units = (cl.filter(c => c.freepassDone ? (!c.freepassHit && !c.error) : true)).length || cl.length;
  }
  const reqPerUnit = 5.3;                       // weighted from run-2 CI logs
  const reqs = Math.round((units || 3700) * reqPerUnit);
  const inM = reqs * inTok / 1e6, outM = reqs * outTok / 1e6;
  const p = PRICE[MODEL] || PRICE['gemini-3.5-flash-lite'];
  const sync = inM * p.in + outM * p.out;
  const batch = sync / 2;
  console.log(`\nbacklog estimate  (${units || '~3700'} units × ${reqPerUnit} req ≈ ${reqs.toLocaleString()} requests${measured ? ', measured tokens' : ', estimated tokens'})`);
  console.log(`  input   ${inM.toFixed(1)}M tok × $${p.in}/M   = $${(inM * p.in).toFixed(2)}`);
  console.log(`  output  ${outM.toFixed(1)}M tok × $${p.out}/M  = $${(outM * p.out).toFixed(2)}`);
  console.log(`  ─────────────────────────────────────`);
  console.log(`  paid synchronous : ~$${sync.toFixed(0)}   (+18% GST ≈ $${(sync * 1.18).toFixed(0)})`);
  console.log(`  batch (−50%)     : ~$${batch.toFixed(0)}`);
  console.log(`\n  rates are the published paid-tier prices — confirm in your billing console before running.`);
  process.exit(0);
}

if (cmd === 'bench') {
  // Run several models (× render DPIs) over the SAME booklets, with the same prompt, strips and pacing as `gemini`.
  //   --truth N   N booklets from data/questions.csv, whose questions were typed with page numbers: scores each model
  //               against them — recall (typed questions found), fidelity (word overlap of what it found), extra
  //               (questions it gave that are not typed there: a real catch upsckata skipped, or garble).
  //   otherwise   N link-only booklets from the OCR queue, scored against the first model listed.
  //   node ocr-pipeline.mjs bench --models gemini-3.5-flash-lite,gemma-4-31b-it --truth 4 --pages 18
  // Mind the quota: a booklet costs ceil(pages / 6) requests per model, and the strong models have 20 a day.
  const KEY = process.env.GEMINI_API_KEY;
  if (!KEY) { console.error('set GEMINI_API_KEY'); process.exit(1); }
  const models = (getArg('models') || 'gemini-3.5-flash-lite').split(',').map(s => s.trim()).filter(Boolean);
  const dpis = (getArg('dpis') || '150').split(',').map(s => +s.trim()).filter(Boolean);
  const truthN = getArg('truth') ? +getArg('truth') : 0;
  const limit = truthN || (getArg('limit') ? +getArg('limit') : 5);
  const pageCap = getArg('pages') ? +getArg('pages') : 18;
  const only = getArg('source');

  // token-set signature so a reworded transcription still matches
  const sig = t => new Set(String(t).toLowerCase().match(/[a-z]{4,}/g) || []);
  const jac = (a, b) => { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };
  const best = (q, list) => list.reduce((m, o) => Math.max(m, o.page === q.page ? jac(q.s, o.s) / 0.6 : jac(q.s, o.s) / 0.72), 0);
  const matched = (q, list) => best(q, list) >= 1;

  let units;
  if (truthN) {
    // a full CSV read: question text may hold quoted commas and newlines
    const rows = [], t = fs.readFileSync(path.join(DATA, 'questions.csv'), 'utf8');
    let row = [], f = '', q = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(f); f = ''; }
      else if (ch === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; }
      else f += ch;
    }
    const by = new Map();
    for (const r of rows.slice(1)) {
      const [, , subject, page, question, , url] = r;
      if (!url || !question || !+page || +page > pageCap) continue;
      const u = norm(url);
      if (!by.has(u)) by.set(u, { representative: u, paper: subject || '', truth: [] });
      by.get(u).truth.push({ page: +page, text: question, s: sig(question) });
    }
    const pool = [...by.values()].filter(c => c.truth.length >= 3 && c.paper && (resolve(c.representative).fetchUrl || '').startsWith('http')
      && !/visionias/.test(c.representative) && (!only || c.representative.includes(only)))   // VisionIAS: mostly dead links
      .sort((a, b) => sha1(a.representative).localeCompare(sha1(b.representative)));
    // spread across papers: one GS1, one GS2, … in turn
    const papers = [...new Set(pool.map(c => c.paper))].sort();
    units = [];
    for (let k = 0; units.length < limit && k < pool.length; k++)
      for (const p of papers) { const c = pool.filter(x => x.paper === p)[k]; if (c && units.length < limit) units.push({ ...c, key: `${p}:${sha1(c.representative).slice(0, 6)}` }); }
  } else {
    const clusters = JSON.parse(fs.readFileSync(path.join(CACHE, 'clusters.json'), 'utf8'));
    units = unitsNeedingOcr(clusters);
    if (!units.length) units = clusters.slice();      // freepass hasn't marked residue (e.g. a fresh local plan) → use any
    if (only) units = units.filter(c => c.source === only);
    units = units.filter(c => (resolve(c.representative).fetchUrl || '').startsWith('http')).slice(0, limit);
  }
  KEEP_PDFS = true;

  const variants = [];
  for (const m of models) for (const d of dpis)
    variants.push({ m, d, key: dpis.length > 1 ? `${m}@${d}` : m, P: modelPacer(m), q: [], inTok: 0, outTok: 0, thinkTok: 0, reqs: 0, ms: 0, err: null });

  const ask = async (v, parts) => {
    let last = '', silent = 0;
    for (let a = 0; a < 6; a++) {
      const wait = reserveSlot(v.P);
      if (wait) await new Promise(x => setTimeout(x, wait));
      const t0 = Date.now();
      let r;
      try { r = await askModel(v.P, parts, KEY); } catch (e) {
        last = `${e.name}: ${e.message} ${e.cause?.code || ''} after ${((Date.now() - t0) / 1000).toFixed(0)}s`;
        if (++silent >= 2) break;                                     // two silent 4-minute waits: give up on this batch
        await new Promise(x => setTimeout(x, 4000)); continue;
      }
      if (r.status) last = `HTTP ${r.status} ${r.msg.replace(/\s+/g, ' ').slice(0, 140)}`;
      if (r.status === 429 && r.perDay) return { err: 'daily quota used up' };
      if (r.status === 429) { v.P.next = Date.now() + r.wait * 1000; continue; }
      if (r.status >= 500) { await new Promise(x => setTimeout(x, 5000 + a * 5000)); continue; }   // 503 "high demand" — retry
      if (r.status) return { err: last };
      return { ...r, ms: Date.now() - t0 };
    }
    return { err: `unavailable after retries — last: ${last}` };
  };

  // Render every batch once, then let each model work through them on its own: a model that is slow or silent holds
  // up only itself, and every model reads exactly the same images.
  const truthOf = new Map(), batches = [];
  for (const c of units) {
    const { fetchUrl } = resolve(c.representative);
    const meta = await getPdf(fetchUrl, { needFile: true });
    const pdfPath = path.join(PDFDIR, sha1(fetchUrl) + '.pdf');
    if (meta.error || !fs.existsSync(pdfPath)) { console.log(`skip ${c.key || c.source}: ${meta.error || 'no pdf'}`); continue; }
    const H = meta.pageHeightPts || 842;
    const nPages = Math.min(meta.numPages || 0, pageCap);
    const frac = getArg('strip') ? +getArg('strip') : STRIP_BY_PAPER(c.paper);
    const unit = c.key || fetchUrl;
    if (c.truth) truthOf.set(unit, c.truth.filter(t => t.page <= nPages));
    console.log(`■ ${unit} · ${nPages}p${c.truth ? ` · ${truthOf.get(unit).length} typed questions` : ''}`);
    for (let i = 1; i <= nPages; i += 6) {
      const slice = []; for (let p = i; p < i + 6 && p <= nPages; p++) slice.push(p);
      for (const dpi of dpis) {
        const rendered = [];
        for (const p of slice) { try { const img = renderPage(pdfPath, p, H, path.join(PAGEDIR, `b_${dpi}_${sha1(fetchUrl)}_p${p}`), dpi, frac); if (img) rendered.push({ p, img }); } catch {} }
        if (!rendered.length) continue;
        const parts = [{ text: GEMINI_PROMPT }, ...rendered.map(r => ({ inline_data: { mime_type: 'image/png', data: fs.readFileSync(r.img).toString('base64') } }))];
        batches.push({ unit, paper: c.paper, dpi, pages: rendered.map(r => r.p), parts });
        for (const r of rendered) { try { fs.unlinkSync(r.img); } catch {} }
      }
    }
    try { fs.unlinkSync(pdfPath); } catch {}
  }
  console.log(`${batches.length} batches per model — running ${variants.length} models side by side\n`);
  await Promise.all(variants.map(async v => {
    let fails = 0;
    for (const [bi, b] of batches.filter(b => b.dpi === v.d).entries()) {
      const res = await ask(v, b.parts);
      v.reqs++;
      if (res.err) {
        v.failed = (v.failed || 0) + 1;
        console.log(`   ${v.key} batch ${bi + 1}: ${res.err}`);
        // a refusal or a spent daily quota ends it; two silent batches in a row too (it would only burn time)
        if (!/unavailable|TimeoutError|aborted/.test(res.err) || ++fails >= 2) { v.err = res.err; return; }
        continue;
      }
      fails = 0;
      v.ms += res.ms;
      v.inTok += res.usage.promptTokenCount || 0;
      v.outTok += res.usage.candidatesTokenCount || 0;
      v.thinkTok += res.usage.thoughtsTokenCount || 0;
      const arr = res.arr.length ? res.arr : [res.out];
      let n = 0;
      b.pages.forEach((p, idx) => {
        for (const qq of questionsFromOcr(String(arr[idx] || '').replace(/\s*<{1,3}\s*CUT\s*>{1,3}\s*$/i, ''), p, { paper: b.paper, engine: 'gemini' })) {
          v.q.push({ page: p, text: qq.question, unit: b.unit, s: sig(qq.question) }); n++;
        }
      });
      console.log(`   ${v.key.padEnd(24)} batch ${bi + 1} · ${(res.ms / 1000).toFixed(0)}s · ${res.usage.promptTokenCount || '?'} tok in · ${n} q`);
    }
  }));
  // the per-request numbers below count answered requests only
  for (const v of variants) v.reqs -= v.failed || 0;

  const pad = (s, n) => String(s).padEnd(n);
  const pct = x => (x * 100).toFixed(0) + '%';
  const ok = variants.filter(v => v.reqs > 0);                    // one that stopped part-way is scored on what it read
  const unitsSeen = [...new Set(variants.flatMap(v => v.q.map(q => q.unit)).concat([...truthOf.keys()]))];
  const qOf = (v, u) => v.q.filter(q => q.unit === u);
  // reference per booklet: the typed questions, else the first model that ran
  const base = ok[0];
  const refOf = u => truthOf.get(u) || (base ? qOf(base, u) : []);
  const refName = truthN ? 'typed questions (data/questions.csv)' : base ? base.key : 'none';
  console.log(`\n════════ BENCH · ${unitsSeen.length} booklets · ${pageCap} pages max · reference = ${refName} ════════\n`);
  for (const v of variants) if (v.err || v.failed) console.log(`  ${pad(v.key, 24)} ${v.err ? `STOPPED after ${v.reqs} answered requests` : `${v.failed} batch(es) unanswered`}: ${v.err || "see log above"}`);
  if (!ok.length) { console.log('no model ran — rerun when quota is available'); process.exit(1); }

  const others = k => ok.filter(v => v.key !== k);
  console.log(pad('model', 24), pad('Q', 5), pad('recall', 8), pad('fidelity', 9), pad('lost', 6), pad('extra', 7), pad('agree', 7), pad('s/req', 7), pad('in tok', 8), 'think tok');
  const report = [];
  for (const v of ok) {
    let refN = 0, found = 0, fid = 0, extra = 0; const lostEx = [], extraEx = [];
    for (const u of unitsSeen) {
      const ref = refOf(u), mine = qOf(v, u);
      if (!truthN && v === base) continue;
      for (const r of ref) {
        refN++;
        const hit = mine.filter(o => matched(r, [o])).sort((a, b) => jac(r.s, b.s) - jac(r.s, a.s))[0];
        if (hit) { found++; fid += jac(r.s, hit.s); } else if (lostEx.length < 15) lostEx.push(r);
      }
      for (const q of mine) if (!matched(q, ref)) { extra++; if (extraEx.length < 15) extraEx.push(q); }
    }
    const agree = v.q.length ? v.q.filter(q => others(v.key).some(o => matched(q, qOf(o, q.unit)))).length / v.q.length : 0;
    const self = !truthN && v === base;
    report.push({ v, lostEx, extraEx, recall: refN ? found / refN : 0 });
    console.log(pad(v.key + (self ? ' *' : ''), 24), pad(v.q.length, 5), pad(self ? '—' : pct(refN ? found / refN : 0), 8), pad(self ? '—' : found ? (fid / found).toFixed(2) : '-', 9),
      pad(self ? '—' : refN - found, 6), pad(self ? '—' : extra, 7), pad(pct(agree), 7), pad((v.ms / v.reqs / 1000).toFixed(1), 7), pad(Math.round(v.inTok / v.reqs), 8), Math.round(v.thinkTok / v.reqs));
  }
  console.log(`\nrecall = share of the reference questions it found · fidelity = word overlap with them (1.00 = same words) · extra = questions it gave`);
  console.log(`that the reference lacks · agree = share of its questions another model also gave (low = inventing or garbling) · per request.`);

  for (const r of report) {
    if (!truthN && r.v === base) continue;
    if (r.lostEx.length) { console.log(`\n── ${r.v.key} missed:`); r.lostEx.forEach(q => console.log(`    p${q.page}  ${q.text.slice(0, 120)}`)); }
    if (r.extraEx.length) { console.log(`── ${r.v.key} extra:`); r.extraEx.forEach(q => console.log(`    p${q.page}  ${q.text.slice(0, 120)}`)); }
  }

  // full dumps for eyeballing
  const dump = path.join(CACHE, `bench-${Date.now()}.txt`);
  let txt = `BENCH ${new Date().toISOString()} · ${unitsSeen.length} booklets · reference ${refName}\n`;
  for (const [u, tr] of truthOf) txt += `\n── typed: ${u}\n` + tr.map(q => `  p${q.page}  ${q.text}`).join('\n') + '\n';
  for (const v of ok) {
    txt += `\n\n════ ${v.key} · ${v.q.length} questions · ${v.reqs} reqs ════\n`;
    for (const q of v.q.slice().sort((a, b) => String(a.unit).localeCompare(String(b.unit)) || a.page - b.page))
      txt += `  [${String(q.unit).slice(0, 24)}] p${q.page}  ${q.text}\n`;
  }
  fs.writeFileSync(dump, txt);
  console.log(`\nfull per-model question lists → ${dump}`);
  process.exit(0);
}


if (cmd === 'ocr') {
  const clPath = path.join(CACHE, 'clusters.json');
  if (!fs.existsSync(clPath)) { console.error('run `plan` then `freepass` first'); process.exit(1); }
  const clusters = JSON.parse(fs.readFileSync(clPath, 'utf8'));
  const chunk = getArg('chunk') ? +getArg('chunk') : 0;
  const of = getArg('of') ? +getArg('of') : 1;
  const limit = getArg('limit') ? +getArg('limit') : Infinity;
  const only = getArg('source');

  let units = unitsNeedingOcr(clusters);
  if (only) units = units.filter(c => c.source === only);
  units = units.filter((_, i) => i % of === chunk);            // deterministic shard for the Actions matrix
  units = units.filter(c => !fs.existsSync(path.join(OCRDIR, sha1(c.representative) + '.json')));
  units = units.slice(0, limit === Infinity ? units.length : limit);

  console.log(`shard ${chunk + 1}/${of}: ${units.length} units to OCR`);
  let ok = 0, empty = 0, failed = 0, pagesDone = 0;

  for (const [n, c] of units.entries()) {
    const outPath = path.join(OCRDIR, sha1(c.representative) + '.json');
    const { fetchUrl } = resolve(c.representative);
    if (!fetchUrl) { failed++; continue; }
    KEEP_PDFS = true;                                          // we need the file on disk to rasterise
    const meta = await getPdf(fetchUrl, { needFile: true });
    const pdfPath = path.join(PDFDIR, sha1(fetchUrl) + '.pdf');
    if (meta.error || !fs.existsSync(pdfPath)) {
      fs.writeFileSync(outPath, JSON.stringify({ url: c.representative, error: meta.error || 'no-pdf' }));
      failed++; continue;
    }

    const heightPts = meta.pageHeightPts || 842;               // A4 default
    const found = [];
    const residue = [];
    const nPages = Math.min(meta.numPages || 0, 120);          // sanity cap
    for (let p = 1; p <= nPages; p++) {
      const prefix = path.join(PAGEDIR, `${sha1(c.representative)}_p${p}`);
      let img = null;
      try { img = renderPage(pdfPath, p, heightPts, prefix); } catch { img = null; }
      if (!img) continue;
      let raw = '';
      try { raw = tesseractText(img); } catch { raw = ''; }
      try { fs.writeFileSync(path.join(RAWDIR, `${sha1(c.representative)}_p${p}.txt`), raw); } catch {}
      let qs = [];
      try { qs = questionsFromOcr(raw, p, { paper: c.paper }); } catch { qs = []; }
      try { fs.unlinkSync(img); } catch {}
      pagesDone++;
      const good = qs.filter(q => questionConfidence(q) >= 3);
      if (good.length) found.push(...good.map(q => ({ ...q, page: p, via: 'tesseract' })));
      else residue.push(p);                                    // nothing convincing — Gemini pass may retry
    }
    try { fs.unlinkSync(pdfPath); } catch {}

    fs.writeFileSync(outPath, JSON.stringify({
      url: c.representative, key: c.key, source: c.source, numPages: meta.numPages || null,
      questions: found, residuePages: residue, engine: 'tesseract'
    }));
    if (found.length) ok++; else empty++;
    if ((n + 1) % 10 === 0 || n === units.length - 1) {
      console.log(`  ${n + 1}/${units.length} · ${ok} with questions · ${empty} empty · ${failed} failed · ${pagesDone} pages`);
    }
  }
  console.log(`\ndone. ${ok} units yielded questions, ${empty} empty, ${failed} failed. Results in .ocr/ocr/`);
  process.exit(0);
}

if (cmd === 'reclean') {
  // Re-run questionsFromOcr()/questionConfidence() over cached raw OCR text
  // (.ocr/raw/ from tesseract, or .ocr/graw/ from gemini with --gemini) without
  // any download or rasterisation — so the extraction filter can be tuned in
  // seconds instead of a full OCR cycle. Rewrites .ocr/ocr/*.json.
  const dir = args.includes('--gemini') ? path.join(CACHE, 'graw') : RAWDIR;
  const engine = args.includes('--gemini') ? 'gemini' : 'tesseract';
  const clusters = JSON.parse(fs.readFileSync(path.join(CACHE, 'clusters.json'), 'utf8'));
  const bySha = new Map(clusters.map(c => [sha1(c.representative), c]));
  const byUnit = new Map();
  for (const f of fs.readdirSync(dir)) {
    const m = f.match(/^([0-9a-f]{40})_p(\d+)\.txt$/);
    if (!m) continue;
    if (!byUnit.has(m[1])) byUnit.set(m[1], []);
    byUnit.get(m[1]).push({ page: +m[2], file: f });
  }
  const verbose = args.includes('--verbose');
  let units = 0, totalQ = 0, totalRej = 0;
  for (const [sha, pages] of byUnit) {
    const c = bySha.get(sha);
    if (!c) continue;
    if (getArg('source') && c.source !== getArg('source')) continue;
    pages.sort((a, b) => a.page - b.page);
    const found = [], residue = [];
    const essay = /essay/i.test(c.paper || '');
    for (const { page, file } of pages) {
      const raw = fs.readFileSync(path.join(dir, file), 'utf8');
      let qs = questionsFromOcr(raw, page, { paper: c.paper, engine, topics: topicIds(c) });
      if (engine !== 'gemini') qs = qs.filter(q => questionConfidence(q) >= 3 || essay);
      if (qs.length) { found.push(...qs.map(q => ({ ...q, page, via: engine }))); totalQ += qs.length; }
      else residue.push(page);
    }
    fs.writeFileSync(path.join(OCRDIR, sha + '.json'), JSON.stringify({
      url: c.representative, key: c.key, source: c.source, numPages: c.numPages || null,
      questions: found, residuePages: residue, engine
    }));
    units++;
    if (verbose) {
      console.log(`\n${c.source} · ${c.representative.slice(-48)} · ${found.length}q / ${residue.length} residue`);
      for (const q of found) console.log(`   p${q.page} [${q.marks || '-'}/${q.words || '-'}] ${JSON.stringify(q.question)}`);
    }
  }
  console.log(`\nreclean: ${units} units · ${totalQ} questions kept`);
  process.exit(0);
}

if (cmd === 'gemini') {
  const KEY = process.env.GEMINI_API_KEY;
  if (!KEY) { console.error('set GEMINI_API_KEY'); process.exit(1); }
  // --paid: billing is enabled on the project → the daily 500-request cap and
  // the 15 RPM free-tier limit no longer apply. Drop the throttle and let one
  // run clear the whole backlog. Costs real money — see `probe` for an estimate.
  const PAID = args.includes('--paid');
  if (getArg('dpi')) RENDER_DPI = +getArg('dpi');                    // lower = fewer image tokens = cheaper; `bench --dpis` measures the accuracy cost
  // The free daily quota is per model per project (MODEL_LIMITS). --models lists them in priority order: each BATCH goes
  // to the model whose next slot comes soonest, ties to the earlier one, so the scarce strong models read whenever they
  // have quota and the rest share the remainder. Mixing models within a booklet is safe only for models `bench` showed
  // to read like the others. A per-day 429 drops that model; the batch is retried on another with no wasted wait.
  const MODELS = (getArg('models') || getArg('model') || 'gemini-3.5-flash-lite').split(',').map(s => s.trim()).filter(Boolean);
  // --fallback: models that read worse (Gemma 4 misses small print on dense pages, DECISION-42) but have quota to spare —
  // used only once every --models model has spent its day, so they never take a batch a better model could read
  const FALLBACK = (getArg('fallback') || '').split(',').map(s => s.trim()).filter(Boolean);
  const M = [...MODELS.map(name => modelPacer(name, PAID)), ...FALLBACK.map(name => ({ ...modelPacer(name, PAID), fb: true }))];
  // cap is a paranoia limit only — 10 % above each model's quota, so the API's own per-day 429 is what stops it
  const capOf = m => getArg('requests') ? +getArg('requests') : Math.ceil(m.L.rpd * 1.1);
  const live = () => {
    for (const m of M) if (m.dead && m.revive && Date.now() >= m.revive) {
      Object.assign(m, { dead: false, revive: 0, dayStart: m.used, next: 0 });
      console.log(`  ${m.name}: Pacific day turned · back in use`);
    }
    const ok = M.filter(m => !m.dead && m.used - m.dayStart < capOf(m)), main = ok.filter(m => !m.fb);
    return main.length ? main : ok;
  };
  const perReq = 6;                                                  // page images per request
  // Requests are latency-bound (each fetch() to the free-tier endpoint can take 30-60s+) far more than rate-limited —
  // running several jobs concurrently overlaps that latency instead of idling on it.
  const CONCURRENCY = getArg('concurrency') ? +getArg('concurrency') : 8;
  // Gemma's 14,400/day is never drained in one run, so "every model 429'd" no longer ends it: stop starting requests
  // after --minutes, early enough for the workflow to save the cache and commit before its job timeout.
  const deadline = getArg('minutes') ? Date.now() + +getArg('minutes') * 60000 : Infinity;
  const timeUp = () => Date.now() > deadline;
  const only = getArg('source');
  const unitLimit = getArg('limit') ? +getArg('limit') : Infinity;
  const chunk = getArg('chunk') ? +getArg('chunk') : 0;
  const of = getArg('of') ? +getArg('of') : 1;
  const clPath = path.join(CACHE, 'clusters.json');
  const clusters = JSON.parse(fs.readFileSync(clPath, 'utf8'));

  /* Gemini is the PRIMARY OCR engine for this corpus — Tesseract can't cope with
   * the bilingual two-column header + rotated margin watermark + handwriting.
   * A unit's page list is: the residue from a prior `ocr` (tesseract) pass if
   * one ran, otherwise every page. Progress is recorded page-by-page so a killed
   * run resumes where it stopped and never re-charges a page against the quota. */
  // A finished read gets a second look (DECISION-49), each kind at most once, so a page that reads badly again is not
  // re-asked every night: (1) the 6-page requests that came back lost, short or unparsable are read again, and their new
  // answers replace the old read of those pages; (2) then, pages printed as a question paper or cut at the strip are read
  // again as whole pages, and pages never read at all (a request that failed every retry) get up to two more tries.
  const repairs = { batches: 0, whole: 0, resume: 0 }, repairing = new Set();
  const repairPlan = (rec, sha, c) => {
    const cap = (resolve(c.representative).fetchUrl || '').startsWith(DRIVE_FOLDER) ? DRIVE_FOLDER_MAX_PAGES : 120;
    const d = readDamage(rec, sha);
    if (d.batches.length && !rec.repaired) {
      const again = d.batches.flatMap(b => [0, 1, 2, 3, 4, 5].map(k => b + k)).filter(p => rec.geminiPages.includes(p));
      rec.geminiPages = rec.geminiPages.filter(p => !again.includes(p));
      for (const p of again) try { fs.unlinkSync(path.join(CACHE, 'graw', `${sha}_p${p}.txt`)); } catch {}
      rec.rereading = again; rec.repaired = { at: new Date().toISOString().slice(0, 10), pages: again.length };
      repairs.batches++;
      return 'batches';
    }
    // whole-page reads and retries of unread pages go in one job; a page found later to be a question paper joins the list
    let why = null;
    const whole = [...new Set([...d.qp, ...d.cut])].filter(p => !(rec.wholePages || []).includes(p));
    // (not for a handwritten-heading booklet: WHOLE_PAGE_PROMPT ignores handwriting and would read its headings as nothing)
    if (whole.length && !rec.wholePage && !rec.hand) { rec.wholePages = [...(rec.wholePages || []), ...whole].sort((a, b) => a - b); rec.wholeDone = false; repairs.whole++; why = 'whole'; }
    const want = Math.min(rec.numPages || 0, cap), have = new Set(rec.geminiPages);
    if ((rec.resumes || 0) < 2 && Array.from({ length: want }, (_, i) => i + 1).some(p => !have.has(p))) { rec.resumes = (rec.resumes || 0) + 1; repairs.resume++; why = why || 'resume'; }
    return why;
  };
  let units = unitsNeedingOcr(clusters);
  if (only) units = units.filter(c => c.source === only);
  units = units.filter((_, i) => i % of === chunk);
  const jobs = [];
  const handSet = new Set(readRedo().entries.filter(e => e.hand).map(e => norm(e.url)));
  for (const c of units) {
    const sha = sha1(c.representative);
    const outPath = path.join(OCRDIR, sha + '.json');
    let rec = { url: c.representative, key: c.key, test: c.test || null, source: c.source, paper: c.paper || null, numPages: c.numPages || null, questions: [], residuePages: [], geminiPages: [], engine: "gemini" };
    let pages = null;                                              // null → decide from numPages after download
    if (fs.existsSync(outPath)) {
      rec = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      if (c.redo && (rec.geminiDone || (rec.questions && rec.questions.length))) {
        // queued re-OCR: wipe the stale read, keep a breadcrumb of what it was
        rec.redoHistory = (rec.redoHistory || []).concat([{ was: (rec.questions || []).length, model: rec.geminiModel || null, at: new Date().toISOString().slice(0, 10) }]);
        rec.questions = []; rec.geminiPages = []; rec.geminiDone = false; rec.error = null; rec.engine = 'gemini';
        wipeRaw(sha);
      }
      // An optional-subject booklet whose every top strip came back NONE prints its questions lower on the page
      // (Shubhra Ranjan's PSIR tests, some NextIAS and Level Up booklets): read it once more as whole pages.
      if (!c.redo && rec.geminiDone && !(rec.questions || []).length && !rec.wholePage && /^Optional/.test(c.paper || '') && allNone(sha)) {
        rec.redoHistory = (rec.redoHistory || []).concat([{ was: 0, model: rec.geminiModel || null, at: new Date().toISOString().slice(0, 10), why: 'every strip NONE → whole page' }]);
        rec.geminiPages = []; rec.geminiDone = false; rec.wholePage = true;
        wipeRaw(sha);
      }
      if (!c.redo && rec.geminiDone && !rec.error && rec.engine === 'gemini' && !(rec.residuePages || []).length) {
        const why = repairPlan(rec, sha, c);
        if (why) { rec.geminiDone = false; repairing.add(sha); fs.writeFileSync(outPath, JSON.stringify(rec)); }   // saved now: its raw pages are gone, and this run may not reach it
      }
      if (rec.geminiDone || rec.error) continue;
      if (rec.engine === 'tesseract' && rec.residuePages && rec.residuePages.length) pages = rec.residuePages.slice();
      else if (rec.engine === 'tesseract') { pages = null; }       // tesseract found everything? still let gemini sweep
    }
    rec.geminiPages = rec.geminiPages || [];
    if (c.redo && handSet.has(norm(c.representative))) rec.hand = true;             // `redo --handwritten`: read with HEAD_PROMPT (DECISION-61)
    jobs.push({ sha, c, rec, outPath, pages, repair: repairing.has(sha), member: (c.rank || 0) > 0 });
    if (jobs.length >= unitLimit) break;
  }
  // re-OCR queue first — a quota-short run still clears it; Drive folders last (before them: new, repairs, other copies of a shared test): one folder is a whole test series (~150 pages,
  // ~25 requests), so a run spends its quota on single booklets before them
  const isFolder = j => (resolve(j.c.representative).fetchUrl || '').startsWith(DRIVE_FOLDER);
  const tier = j => j.repair ? 1 : j.member ? 2 : 0;                  // new booklets, then repairs of finished reads, then the other copies of a shared test
  jobs.sort((a, b) => ((b.c.redo ? 1 : 0) - (a.c.redo ? 1 : 0)) || ((isFolder(a) ? 1 : 0) - (isFolder(b) ? 1 : 0)) || (tier(a) - tier(b)));
  // the live model free soonest; M is in priority order and sort is stable, so ties go to the earlier one
  const pickModel = () => live().sort((a, b) => Math.max(a.next, Date.now()) - Math.max(b.next, Date.now()))[0] || null;
  const redoCount = jobs.filter(j => j.c.redo).length;
  if (repairs.batches + repairs.whole + repairs.resume) console.log(`repairs queued: ${repairs.batches} booklets re-read their failed requests · ${repairs.whole} read their question-paper / cut pages whole · ${repairs.resume} retry unread pages`);
  console.log(`gemini [${M.map(m => `${m.fb ? 'then ' : ''}${m.name} ${m.L.rpm}/min ${m.L.rpd}/day`).join(', ')}]${PAID ? ' PAID' : ''} · ${jobs.length} units${redoCount ? ` (${redoCount} redo)` : ''} · concurrency ${CONCURRENCY}${deadline < Infinity ? ` · ${getArg('minutes')} min budget` : ''} · ${RENDER_DPI}dpi · shard ${chunk + 1}/${of}`);

  const PROMPT = GEMINI_PROMPT;

  const GRAW = path.join(CACHE, 'graw');
  fs.mkdirSync(GRAW, { recursive: true });
  const totalUsed = () => M.reduce((a, m) => a + m.used, 0);
  let unitsDone = 0, allDead = false;
  // where the run's time went, printed at the end: the log is the only window into a scheduled run
  const stage = { download: 0, render: 0 };
  const busy = new Map();                                            // job → {what, since}: what each worker is waiting on
  const at = (job, what) => busy.set(job, { what, since: Date.now() });
  const fail = (m, why) => { m.fails[why] = (m.fails[why] || 0) + 1; };

  // Concurrency is across JOBS, not page-batches within one job, so a job's
  // own pages stay strictly in order — the <<CUT>> stitch across a page
  // boundary (below) depends on that.
  let cursor = 0;
  const nextJob = () => (allDead || timeUp() || !live().length || cursor >= jobs.length) ? null : jobs[cursor++];

  // A reply with one answer per image can still give the next page's question on the page before (seen through the paper, or past the
  // edge of the photo), and addQ() keeps the first page. So each question read since the last check is looked for with Tesseract
  // before the booklet is done, and moved forward to the page that prints it (DECISION-73 amendment). Not a handwritten heading: Tesseract cannot read it.
  const canCheck = !spawnSync('tesseract', ['-v']).error;
  if (!canCheck) console.log('tesseract not found: question pages are saved unchecked');
  let pagesMoved = 0;
  async function checkPages(job, pdfPath) {
    const todo = job.rec.questions.filter(q => q.unchecked);
    if (!todo.length || !canCheck) return;
    at(job, 'checking question pages');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-'));
    try {
      const moves = job.rec.hand ? [] : await checkCopy(pdfPath, todo, tmp);
      for (const q of todo) {
        const m = moves.find(([from, , key]) => from === q.page && key === buildQKey(q.question));
        if (m) { console.log(`  page ${q.page} -> ${m[1]}  ${job.c.representative}`); q.page = m[1]; pagesMoved++; }
        delete q.unchecked;
      }
    } catch (e) { console.log(`  page check failed: ${e.message}`); }   // still marked unchecked; the read itself is kept
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  async function runJob(job) {
    const { fetchUrl } = resolve(job.c.representative);
    if (!fetchUrl) return;
    KEEP_PDFS = true;
    let t0 = Date.now();
    at(job, 'downloading ' + fetchUrl);
    const meta = await getPdf(fetchUrl, { needFile: true });
    stage.download += Date.now() - t0;
    const pdfPath = path.join(PDFDIR, sha1(fetchUrl) + '.pdf');
    if (meta.error || !fs.existsSync(pdfPath)) {
      console.log(`  download failed (${meta.error || "no-pdf"}) after ${((Date.now() - t0) / 1000).toFixed(0)}s: ${fetchUrl.slice(-60)}`);   // the 2026-12-02 run lost ~47 booklets here without saying why
      fs.writeFileSync(job.outPath, JSON.stringify({ ...job.rec, error: meta.error || 'no-pdf' }));
      return;
    }
    const heightPts = meta.pageHeightPts || 842;
    const frac = getArg('strip') ? +getArg('strip') : job.rec.wholePage ? 1 : STRIP_BY_PAPER(job.c.paper || job.rec.paper);
    job.rec.numPages = meta.numPages || job.rec.numPages;
    const cap = fetchUrl.startsWith(DRIVE_FOLDER) ? DRIVE_FOLDER_MAX_PAGES : 120;
    let pages = job.pages || Array.from({ length: Math.min(meta.numPages || 0, cap) }, (_, i) => i + 1);
    const doneSet = new Set(job.rec.geminiPages);
    pages = pages.filter(p => !doneSet.has(p));
    const qKey = t => t.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 64);
    let seenQ = new Set((job.rec.questions || []).map(q => qKey(q.question)));
    const addQ = (text, page, via) => {
      for (const q of questionsFromOcr(text, page, { paper: job.c.paper, engine: 'gemini', hand: !!job.rec.hand, topics: topicIds(job.c) })) {
        const k = qKey(q.question);
        if (seenQ.has(k)) continue;                                  // same topic already caught on an earlier page
        if (via === 'whole') {                                       // the whole page supersedes a strip read cut short on it
          const n = q.question.toLowerCase().replace(/[^a-z0-9]/g, '');
          job.rec.questions = job.rec.questions.filter(o => { const on = o.question.toLowerCase().replace(/[^a-z0-9]/g, ''); return !(o.page === page && on.length >= 20 && on.length < n.length && n.startsWith(on.slice(0, 40))); });
        }
        seenQ.add(k);
        job.rec.questions.push({ ...q, page, via, model: jm.name, unchecked: true });
      }
    };
    let cut = '', cutPage = 0;                                       // a question that ran off the bottom of the page before
    const flushCut = () => { if (cut) addQ(cut.replace(/\s*<{1,3}\s*CUT\s*>{1,3}\s*$/i, ''), cutPage, 'gemini'); cut = ''; };

    // Strip reads in requests of 6 pages; then, once, whole-page reads of the pages readDamage() found printed as a
    // question paper or cut at the strip (DECISION-49), 3 to a request and sharper. A request whose reply does not give
    // exactly one answer per image is split in half and asked again, down to single pages: its pages are marked read only
    // when they have their own answer (before 2026-12-08 every page of a failed request was marked read, empty).
    const wholeTodo = job.rec.wholePages && !job.rec.wholeDone ? job.rec.wholePages.filter(p => !(job.rec.wholeRead || []).includes(p)) : [];
    const queue = [];
    for (let i = 0; i < pages.length; i += perReq) queue.push({ pages: pages.slice(i, i + perReq) });
    for (let i = 0; i < wholeTodo.length; i += 3) queue.push({ pages: wholeTodo.slice(i, i + 3), whole: true });
    let stopped = false, jm = null;                                  // out of time: leave the rest for the next run
    let unanswered = 0;
    const white = [];
    while (queue.length && !allDead) {
      if (timeUp()) { stopped = true; break; }
      const sl = queue.shift(), whole = !!sl.whole;
      const parts = [{ text: (whole ? WHOLE_PAGE_PROMPT : job.rec.hand ? HEAD_PROMPT : PROMPT) + sylRule(job.c) }];
      const rendered = [];
      t0 = Date.now();
      const imgs = await Promise.all(sl.pages.map(p =>
        renderPageAsync(pdfPath, p, heightPts, path.join(PAGEDIR, `g_${job.sha}_${whole ? 'w' : 'p'}${p}`), whole ? Math.max(RENDER_DPI, 220) : RENDER_DPI, whole ? 1 : frac).catch(() => null)));
      sl.pages.forEach((p, k) => {                                   // in page order: the <<CUT>> stitch depends on it
        if (!imgs[k]) return;
        const png = fs.readFileSync(imgs[k]);
        if (isWhite(png)) {                                          // read, and nothing on it
          try { fs.unlinkSync(imgs[k]); fs.writeFileSync(path.join(GRAW, `${job.sha}_${whole ? 'w' : 'p'}${p}.txt`), 'NONE'); } catch {}
          if (whole) (job.rec.wholeRead = job.rec.wholeRead || []).push(p); else { job.rec.geminiPages.push(p); white.push(p); }
          return;
        }
        parts.push({ inline_data: { mime_type: 'image/png', data: png.toString('base64') } });
        rendered.push({ p, img: imgs[k] });
      });
      stage.render += Date.now() - t0;
      if (!rendered.length) continue;

      let res = null;
      for (let attempt = 0; attempt < 12 && res === null && !allDead; attempt++) {
        jm = pickModel();                                            // fresh model each attempt: the live one free soonest
        if (!jm) { allDead = true; break; }
        const wait = reserveSlot(jm);
        jm.waitMs += wait;
        if (wait) await new Promise(r => setTimeout(r, wait));
        const tq = Date.now();
        at(job, 'waiting on ' + jm.name + ' for ' + (job.c.key || job.c.representative.slice(-42)));
        try {
          const r = await askModel(jm, parts, KEY);
          if (r.status) fail(jm, r.status === 429 && !r.perDay ? '429/min' : 'HTTP ' + r.status);
          if (r.status === 429) {
            if (r.perDay) {                                          // next attempt picks another model, no wait
              const first = !jm.dead;                                // requests already in flight 429 too: say it once
              Object.assign(jm, { dead: true, revive: nextPacificMidnight() });
              if (first) console.log(`  ${jm.name}: daily quota drained until ${new Date(jm.revive).toISOString().slice(11, 16)} UTC · ${live().length} model(s) left`);
              continue;
            }
            console.log(`  ${jm.name} minute-limited, ${r.wait}s (${attempt + 1}/12)`);
            jm.next = Math.max(jm.next, Date.now() + r.wait * 1000);   // other jobs skip it meanwhile
            continue;
          }
          if (r.status === 404) { jm.dead = true; console.log(`  ${jm.name}: 404 — dropped`); continue; }
          if (r.status === 503) refundSlot(jm);
          if (r.status >= 500) { await new Promise(x => setTimeout(x, 4000 + attempt * 4000)); continue; }
          if (r.status) { console.log(`  ${jm.name} HTTP ${r.status}: ${r.msg}`); res = { arr: [], out: '' }; break; }
          res = r;
          jm.ms.push(Date.now() - tq);
        } catch (e) { fail(jm, e.name === 'TimeoutError' ? 'timeout' : 'network'); console.log(`  request failed (${attempt + 1}/12): ${e.message}`); await new Promise(x => setTimeout(x, 3000)); }
      }
      if (allDead) { console.log('  every model 429\'d — daily quota fully drained, stopping'); break; }
      for (const r of rendered) try { fs.unlinkSync(r.img); } catch {}
      if (res === null) { console.log('  batch failed after retries, will retry next run'); unanswered += rendered.length; continue; }   // pages stay unmarked
      jm.used++;
      job.rec.geminiModel = jm.name;

      // One answer per image, or the reply can't be matched to its pages
      let texts = res.arr;
      if (texts.length !== rendered.length) {
        if (rendered.length > 1) {                                   // halves go back to the front of the queue, in page order
          const h = Math.ceil(rendered.length / 2), ps = rendered.map(r => r.p);
          queue.unshift({ pages: ps.slice(0, h), whole }, { pages: ps.slice(h), whole });
          fail(jm, `reply ${texts.length}/${rendered.length}`);
          continue;
        }
        // one image: every entry is its own; a plain-text reply is its answer
        texts = [texts.length ? texts.join(' || ') : (res.out && !/^\s*[\[{]/.test(res.out) ? res.out : '')];
        if (!texts[0].trim()) { fail(jm, 'empty reply'); unanswered++; continue; }
      }

      if (job.rec.rereading && !whole) {                             // a repaired batch: its new answers replace the old read of those pages
        const again = new Set(rendered.map(r => r.p).filter(p => job.rec.rereading.includes(p)));
        if (again.size) {
          job.rec.questions = job.rec.questions.filter(q => !again.has(q.page));
          seenQ = new Set(job.rec.questions.map(q => qKey(q.question)));
          job.rec.rereading = job.rec.rereading.filter(p => !again.has(p));
          if (!job.rec.rereading.length) delete job.rec.rereading;
        }
      }
      rendered.forEach((r, idx) => {
        const t = String(texts[idx] || '').trim();
        try { fs.writeFileSync(path.join(GRAW, `${job.sha}_${whole ? 'w' : 'p'}${r.p}.txt`), t); } catch {}   // raw, marker and all — salvage stitches later
        if (whole) { (job.rec.wholeRead = job.rec.wholeRead || []).push(r.p); if (t && !/^none$/i.test(t)) addQ(t.replace(/\s*<{1,3}\s*CUT\s*>{1,3}\s*$/i, ''), r.p, 'whole'); return; }
        job.rec.geminiPages.push(r.p);
        if (cut && r.p !== cutPage + 1) flushCut();                  // a cut question continues only on the very next page
        if (!t || /^none$/i.test(t)) { flushCut(); return; }
        // stitch a printed question that ran off the previous page's bottom edge
        let text = t, page = r.p;
        if (cut) { text = cut.replace(/\s*<{1,3}\s*CUT\s*>{1,3}\s*$/i, '') + ' ' + t.replace(/^\s*\(?\s*(?:[a-e]|[ivx]{1,3})\s*\)\s*/i, ''); page = cutPage; cut = ''; }
        if (/<{1,3}\s*CUT\s*>{1,3}\s*$/i.test(text)) { cut = text; cutPage = page; return; }   // hold for the next page
        addQ(text, page, 'gemini');
      });
      job.rec.engine = 'gemini';
      fs.writeFileSync(job.outPath, JSON.stringify(job.rec));       // checkpoint after every request
    }
    flushCut();
    await checkPages(job, pdfPath);
    if (job.rec.wholePages && !job.rec.wholeDone && job.rec.wholePages.every(p => (job.rec.wholeRead || []).includes(p))) job.rec.wholeDone = true;
    if (white.length) console.log(`  ${white.length} white page(s), not sent: ${white.join(',')} ${fetchUrl}`);
    if (unanswered) console.log(`  ${unanswered} page(s) got no answer — left unread for a later run`);
    busy.delete(job);
    try { fs.unlinkSync(pdfPath); } catch {}
    if ((!pages.length && !wholeTodo.length) || (!allDead && !stopped)) { job.rec.geminiDone = true; unitsDone++; }
    fs.writeFileSync(job.outPath, JSON.stringify(job.rec));
    console.log(`  ${(job.c.key || job.c.representative.slice(-42))} · ${job.rec.questions.length} q · ${totalUsed()} req total`);
  }

  // A request's 4-minute limit is an AbortSignal.timeout, and Node does not keep itself alive for that timer: if everything else
  // has finished it exits with code 13 (unsettled await) instead of waiting for the abort — run 46695658857 did, after the
  // time budget, and lost its commit step. A held handle prevents that; the watchdog ends a run whose workers are stuck.
  const keepAlive = setInterval(() => {}, 30000);
  const summary = () => {
    const leftover = M.filter(m => !m.dead && m.used - m.dayStart < m.L.rpd).map(m => `${m.name.replace('gemini-', '')} had ~${m.L.rpd - m.used + m.dayStart} left`);
    console.log(`\ndone. ${totalUsed()} requests${M.length > 1 ? ' (' + M.map(m => m.name.replace('gemini-', '') + ':' + m.used + (m.dead ? '✓' : '')).join(' ') + ')' : ''} · ${unitsDone} units${timeUp() ? ' · time budget reached' : ''}`);
    const sec = ms => (ms / 1000).toFixed(0) + 's', min = ms => (ms / 60000).toFixed(0) + ' min';
    for (const m of M.filter(m => m.ms.length || Object.keys(m.fails).length)) {
      const t = [...m.ms].sort((a, b) => a - b), q = f => t.length ? sec(t[Math.min(t.length - 1, Math.floor(f * t.length))]) : '-';
      console.log(`  timing ${m.name}: ${t.length} answered · median ${q(0.5)} · p90 ${q(0.9)} · slot waits ${min(m.waitMs)} (all workers)` +
        (Object.keys(m.fails).length ? ' · failed ' + Object.entries(m.fails).map(([k, v]) => k + ' ' + v).join(', ') : ''));
    }
    if (pagesMoved) console.log(`  page check: ${pagesMoved} question(s) moved to the page that prints them`);
    console.log(`  timing workers (${CONCURRENCY}): downloading ${min(stage.download)} · rendering ${min(stage.render)} (summed over workers)`);
    if (leftover.length && cursor < jobs.length) console.log(`NOTE: stopped with work and quota left — ${leftover.join(', ')}. The next run picks it up.`);
  };
  const GRACE = (getArg('grace') ? +getArg('grace') : 12) * 60000;                                          // after --minutes, for jobs to finish their last batch
  const watchdog = setInterval(() => {
    if (Date.now() < deadline + GRACE) return;
    console.log(`\nwatchdog: ${busy.size} worker(s) still busy ${GRACE / 60000} min after the time budget — ending the run; their finished pages are saved:`);
    for (const [, w] of busy) console.log(`  ${((Date.now() - w.since) / 60000).toFixed(0)} min: ${w.what}`);
    summary(); process.exit(0);
  }, 15000);

  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    let job;
    while ((job = nextJob())) { try { await runJob(job); } finally { busy.delete(job); } }   // early returns (failed download) used to leave a stale entry
  }));

  clearInterval(keepAlive); clearInterval(watchdog);
  summary();
  process.exit(0);
}

if (cmd === 'validate') {
  // Copies of the same test should yield the same questions. Compare the reads of a test that are not published yet (the
  // work list, .ocr/clusters.json: a read leaves it once emit has published it, so an old partial read is never judged
  // against a new one); agreement raises confidence, a read that matches no other is held back. With two reads that disagree
  // there is no telling which is wrong, so both are held back; with three or more only the outliers are (DECISION-50: every
  // copy of a test is read now, so one bad read must not unpublish the others).
  const clusters = JSON.parse(fs.readFileSync(path.join(CACHE, 'clusters.json'), 'utf8'));
  const results = new Map(), byTest = new Map();
  for (const f of fs.readdirSync(OCRDIR)) {
    const r = JSON.parse(fs.readFileSync(path.join(OCRDIR, f), 'utf8'));
    if (r.url) results.set(r.url, r);
  }
  for (const c of clusters) {
    const test = c.test || (c.real ? c.key : null), r = test && results.get(c.representative);
    if (r) (byTest.get(test) || byTest.set(test, []).get(test)).push(r);
  }
  const key = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 60);
  let agree = 0, disagree = 0, single = 0, empty = 0;
  const flags = [];
  for (const [test, all] of byTest) {
    // A copy that read nothing (lost batches, a dead page range) says nothing about what the test asked: compare only
    // reads that found questions. Counting it as "disagree" held back 214 good questions in 24 copies (DECISION-49).
    const got = all.filter(g => (g.questions || []).length);
    // Essay: each candidate writes on topics they chose from the paper, so two copies of one test rightly differ.
    if (got.some(g => /essay/i.test(g.paper || ''))) { single++; continue; }
    empty += all.length - got.length;
    if (got.length < 2) { if (got.length === 1) single++; continue; }
    const sets = got.map(g => new Set(g.questions.map(q => key(q.question))));
    const ov = (a, b) => [...sets[a]].filter(x => sets[b].has(x)).length / Math.max(1, Math.min(sets[a].size, sets[b].size));
    const best = sets.map((_, i) => Math.max(...sets.map((__, j) => j === i ? -1 : ov(i, j))));
    let out = got.filter((_, i) => best[i] < 0.6);
    // Two reads that disagree, one under half the other's size: the small one is a partial read (lost pages, a cut strip),
    // which cannot disprove the fuller one. Hold back only it.
    if (got.length === 2 && out.length === 2) {
      const [a, b] = got.map(g => g.questions.length);
      if (a * 2 < b) out = [got[0]]; else if (b * 2 < a) out = [got[1]];
    }
    if (!out.length) { agree++; continue; }
    disagree++;
    flags.push({ key: test, source: got[0].source, overlap: +Math.min(...best).toFixed(2), urls: out.map(g => g.url) });
  }
  fs.writeFileSync(path.join(CACHE, 'validation.json'), JSON.stringify({ agree, disagree, single, empty, flags }, null, 2));
  console.log(`tests cross-checked: ${agree} agree · ${disagree} disagree · ${single} had only one read · ${empty} empty read(s) left out of the comparison`);
  if (disagree) console.log(`review .ocr/validation.json — the reads listed there are NOT published`);
  process.exit(0);
}

if (cmd === 'salvage') {
  // Re-derive questions from every cached .ocr/graw/*.txt and merge anything the
  // committed record is missing into .ocr/ocr/<sha>.json — WITHOUT re-calling
  // Gemini (geminiPages / geminiDone / geminiModel are left intact), so it is
  // idempotent and safe to run every night before `emit`. Two ways a page can
  // now yield a question it didn't before:
  //   1. cleanGeminiQuestion() was tightened/loosened since the OCR pass — e.g.
  //      the GS4 case-study length cap. A now-accepted chunk missing from the
  //      record is added as `via: reextract`.
  //   2. cleanGeminiQuestion() still rejects it but salvageGeminiQuestion() can
  //      dress the OCR wound — added as `salvaged`.
  //   --dry      print what would change, write nothing
  //   --verbose  also print the still-rejected chunks
  const dry = args.includes('--dry'), verbose = args.includes('--verbose');
  const GRAW = path.join(CACHE, 'graw');
  if (!fs.existsSync(GRAW)) { console.log('no .ocr/graw cache — run `gemini` first'); process.exit(0); }
  const clusters = JSON.parse(fs.readFileSync(path.join(CACHE, 'clusters.json'), 'utf8'));
  const bySha = new Map(clusters.map(c => [sha1(c.representative), c]));
  const qKey = t => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 64);

  const byUnit = new Map();
  for (const f of fs.readdirSync(GRAW)) {
    const m = f.match(/^([0-9a-f]{40})_p(\d+)\.txt$/);
    if (!m) continue;
    if (!byUnit.has(m[1])) byUnit.set(m[1], []);
    byUnit.get(m[1]).push({ page: +m[2], file: f });
  }

  let units = 0, salvagedTotal = 0, stillRejected = 0;
  for (const [sha, pages] of byUnit) {
    const c = bySha.get(sha);
    if (!c) continue;
    if (getArg('source') && c.source !== getArg('source')) continue;
    const outPath = path.join(OCRDIR, sha + '.json');
    if (!fs.existsSync(outPath)) continue;
    const rec = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    const essay = /essay/i.test(c.paper || rec.paper || '');
    const gs4 = /gs.?4|ethic/i.test(c.paper || rec.paper || '');
    const seen = new Set((rec.questions || []).map(q => qKey(q.question)));
    const added = [];
    pages.sort((a, b) => a.page - b.page);
    const harvest = (text, page) => {
      for (const chunk of String(text).replace(SYL_TAG_ALL, ' ').split(/\s*\|\|\s*|\n(?=\s*\d{1,2}[.)]\s)/)) {
        if (NOTATION_RX.test(c.paper || rec.paper || '')) {
          const n = cleanNotationQuestion(chunk), k = n && qKey(n.question);
          if (k && !seen.has(k)) { seen.add(k); added.push({ page, question: n.question, via: 'reextract', marks: n.marks, words: '' }); }
          continue;
        }
        const clean = cleanGeminiQuestion(chunk, essay, gs4);
        const marks = (chunk.match(/\b(\d{1,3})\s*marks?\b/i) || [])[1] || '';
        const words = (chunk.match(/\b(\d{2,3})\s*words?\b/i) || [])[1] || '';
        if (clean) {
          const k = qKey(clean);
          if (k && !seen.has(k)) { seen.add(k); added.push({ page, question: clean, via: 'reextract', marks, words }); }
          continue;
        }
        const q = salvageGeminiQuestion(chunk, essay) || (rec.hand ? cleanHeadingQuestion(chunk) : null);
        if (q) {
          const k = qKey(q);
          if (k && !seen.has(k)) { seen.add(k); added.push({ page, question: q, salvaged: true, via: 'salvage', marks, words }); }
        } else if (chunk.trim().length > 25) {
          stillRejected++;
          if (verbose) console.log(`  ✗ ${c.source} p${page}: ${JSON.stringify(chunk.trim().slice(0, 140))}`);
        }
      }
    };
    let carry = '', carryPage = 0;                                   // a <<CUT>> tail waiting for its continuation
    for (const { page, file } of pages) {
      let raw = fs.readFileSync(path.join(GRAW, file), 'utf8').trim();
      if (carry) {                                                   // previous page ran off the edge — glue this one on
        if (raw && !/^none$/i.test(raw)) {
          raw = carry.replace(/\s*<{1,3}\s*CUT\s*>{1,3}\s*$/i, '') + ' ' +
                raw.replace(/^\s*\(?\s*(?:[a-e]|[ivx]{1,3})\s*\)\s*/i, '');
        } else { harvest(carry, carryPage); raw = ''; }
        carry = '';
      }
      if (!raw || /^none$/i.test(raw)) continue;
      if (/<{1,3}\s*CUT\s*>{1,3}\s*$/i.test(raw)) { carry = raw; carryPage = page; continue; }
      harvest(raw, page);
    }
    if (carry) harvest(carry, carryPage);                            // last page was cut, nothing followed
    if (added.length) {
      salvagedTotal += added.length;
      units++;
      if (dry || verbose) {
        const re = added.filter(q => q.via === 'reextract').length, sv = added.length - re;
        console.log(`\n${c.source} · ${(c.key || c.representative.slice(-46))} · +${added.length} (${re} re-extract, ${sv} salvage)`);
        for (const q of added) console.log(`   p${q.page} [${q.via}] ${JSON.stringify(q.question.slice(0, 200))}`);
      }
      if (!dry) {
        rec.questions = (rec.questions || []).concat(added);
        fs.writeFileSync(outPath, JSON.stringify(rec));
      }
    }
  }
  console.log(`\nsalvage${dry ? ' (dry)' : ''}: +${salvagedTotal} questions across ${units} units · ${stillRejected} chunks still rejected`);
  process.exit(0);
}

if (cmd === 'emit') {
  // GS/Essay questions → data/ocr-questions.csv. Optional-subject questions are folded
  // into their entry's `questions[]` in data/optionals.json instead, so an optional copy
  // shows once (in the Optionals section + Practice) and never as a parallel bare copy.
  // Page anchors come ONLY from the document actually read — never copied to another topper.
  const clPath = path.join(CACHE, 'clusters.json');
  const clusters = JSON.parse(fs.readFileSync(clPath, 'utf8'));
  const flagged = new Set();                                         // urls of reads validate held back
  const vPath = path.join(CACHE, 'validation.json');
  if (fs.existsSync(vPath)) for (const f of JSON.parse(fs.readFileSync(vPath, 'utf8')).flags || []) for (const u of f.urls || []) flagged.add(u);

  const memberOf = new Map();
  for (const c of clusters) for (const m of c.members) memberOf.set(m.url, { c, m });

  const opDoc = JSON.parse(fs.readFileSync(path.join(DATA, 'optionals.json'), 'utf8'));
  const opByBase = new Map(opDoc.entries.map(e => [norm(e.url), e]));
  const optQ = new Map();                          // base url -> [{page,question,marks,words}]
  const rows = [];
  let units = 0, skippedFlagged = 0, optUnits = 0, optOrphans = 0, salvagedRows = 0;
  let optExcluded = 0;
  const exUrls = new Set(((() => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'questions.exclude.json'), 'utf8')); } catch { return {}; } })().urls || []).filter(u => u && !u.startsWith('_')));

  // Mathematics / Statistics were skipped here until 2026-12-01 ("pure notation"); they are kept now —
  // cleanNotationQuestion() reads them and build.js renders the LaTeX — so Practice covers every optional.
  let debris = 0;
  const clean = (questions, paper) => { const n = cleanDebris(questions, paper); if (n.length !== questions.length || n.some((q, i) => q !== questions[i])) debris++; return n; };
  const sylTags = {};                                               // build.js qKey -> [topic id], from the OCR reply (SYL_RULE)
  const take = (m, questions, replace) => {
    questions = clean(questions, m.kind === 'opt' ? m.subject : m.paper);
    for (const q of questions) if (q.syl) sylTags[buildQKey(q.question)] = [q.syl];
    if (m.kind === 'opt') {
      const base = norm(m.url);
      if (!opByBase.has(base)) { optOrphans++; }   // not in optionals.json — fall through to CSV
      else {
        const arr = optQ.get(base) || [];
        if (replace) arr.replace = true;
        for (const q of questions) {
          if (exUrls.has(m.url.split('#')[0] + '#page=' + q.page)) { optExcluded++; continue; }   // data/questions.exclude.json: not a question (answer text), would come back every run otherwise
          arr.push({ page: q.page || null, question: q.question, marks: q.marks || '', words: q.words || '', salvaged: !!q.salvaged, ...(q.paper ? { paper: true } : {}) });
        }
        optQ.set(base, arr);
        optUnits++;
        return;
      }
    }
    const meta = { topper: m.topper, coaching: m.source, subject: m.kind === 'opt' ? (m.subject || 'Other') : m.paper, url: m.url };
    for (const q of questions) if (q.salvaged) salvagedRows++;
    for (const row of toCsvRows(questions, meta)) rows.push(row);
  };

  for (const f of fs.readdirSync(OCRDIR)) {
    const r = JSON.parse(fs.readFileSync(path.join(OCRDIR, f), 'utf8'));
    if (!r.questions || !r.questions.length) continue;
    const hit = memberOf.get(r.url);
    if (!hit) continue;
    if (flagged.has(r.url)) { skippedFlagged++; continue; }
    take(hit.m, r.questions, !!r.repaired);                      // a repaired read is whole again: its pages' old questions may sit one page off
    units++;
  }
  for (const c of clusters) {
    if (!c.freepassHit) continue;
    const mp = path.join(METADIR, sha1(resolve(c.representative).fetchUrl || c.representative) + '.json');
    if (!fs.existsSync(mp)) continue;
    const qs = filterFreepassQuestions(JSON.parse(fs.readFileSync(mp, 'utf8')).freepass?.questions, c.paper);
    if (!qs || !qs.length) continue;
    // a paper read (paper-v1) replaces the earlier line-start read of the same booklet ("A. Critically examine … (20 marks)" ≠ the clean text)
    take(c.members.find(x => x.url === c.representative) || c.members[0], qs, JSON.parse(fs.readFileSync(mp, 'utf8')).freepass?.method === 'paper-v1');
  }

  // merge optional questions into optionals.json — UNION with what's already
  // committed (dedupe by text, sort by page), so a cold or partial .ocr cache
  // can only add optional questions, never drop a previously-published set.
  // `emit --force` replaces instead.
  const qk = t => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 64);
  let optMerged = 0;
  for (const [base, list] of optQ) {
    const entry = opByBase.get(base);
    if (!entry) continue;
    // `manual: true` = typed in from the PDF by a person (a booklet whose questions are handwritten, which the printed-text prompt
    // ignores, issue #64). A replace or `--force` drops the OCR's earlier read, never those.
    const had = Array.isArray(entry.questions) ? cleanDebris(entry.questions, entry.subject) : [];
    // `paper: true` = read whole from a typed question paper in the PDF's text layer (paper-v1, DECISION-60). That read is complete and
    // exact, so no other read of the same booklet may add to it or take from it: the nightly Gemini pass (a repair of its question-paper
    // pages, DECISION-49) once replaced 28 such questions with the 3 of an older read (2026-12-13, DECISION-62). A newer paper read still
    // replaces an older one, and `emit --force` still starts over.
    const force = args.includes('--force');
    const freshPaper = list.some(q => q.paper);
    const keepPaper = !force && !freshPaper && had.some(q => q.paper);
    const prior = keepPaper ? had.filter(q => q.manual || q.paper)
      : (!force && !list.replace) ? had : had.filter(q => q.manual);
    const incoming = freshPaper ? list.filter(q => q.paper) : keepPaper ? [] : list;
    // A typed-in question wins over the OCR's own row of the same question even when the OCR kept the printed label ("Q-1(a) Normative …"
    // from a salvaged read): without this the twin comes back every run. Only against `manual` rows — across the whole corpus a label-blind
    // key would merge distinct questions that share a stem ("Q.1 / Q.4 Write short notes on the following …").
    const unlabel = t => qk(String(t).replace(/^\s*(?:q(?:ue(?:stion)?)?[\s.\-]*\d{1,2}\s*\(?[a-e]?\)?|\d{1,2}\s*\(\s*[a-e]\s*\))[\s.:)\-]+/i, ''));
    const manualKeys = new Set(prior.filter(q => q.manual).map(q => unlabel(q.question)));
    const seen = new Set();
    entry.questions = prior.concat(incoming)
      .filter(q => q.manual || !manualKeys.has(unlabel(q.question)))
      .sort((a, b) => (a.page || 0) - (b.page || 0))
      .filter(q => { const k = qk(q.question); if (!k || seen.has(k)) return false; seen.add(k); return true; });
    optMerged++;
  }
  const HEADER = 'topper,coaching,subject,page_number,question,metadata,url\n';
  const csvPath = path.join(DATA, 'ocr-questions.csv');
  // Read the 7th (url) field of a CSV row properly — a quoted question or a url that itself
  // contains a comma makes line.lastIndexOf(',') point at the wrong place (AUDIT B8).
  const lastField = line => {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out[out.length - 1];
  };
  const rowBase = line => norm(lastField(line));

  // Merge, never replace. The GH Actions .ocr cache can come back cold
  // (eviction / key miss) and re-OCR only a slice of the corpus that night —
  // a straight overwrite would drop every copy not in this run's cache. So:
  // this run's rows win for the copies it actually read; every other copy
  // keeps the rows already committed. `emit --force` writes only the fresh set
  // (use it after a genuine corpus prune).
  let finalRows = rows;
  if (!args.includes('--force') && fs.existsSync(csvPath)) {
    const freshBases = new Set(rows.map(rowBase));
    const prev = fs.readFileSync(csvPath, 'utf8').trim().split('\n').slice(1).filter(Boolean);
    // keep a committed row only if this run didn't re-read that copy AND the
    // copy isn't tracked in optionals.json (those are owned by optionals.json —
    // a stale optional row here would show the copy twice).
    let droppedOpt = 0;
    const kept = prev.filter(l => {
      const b = rowBase(l);
      if (freshBases.has(b)) return false;
      if (opByBase.has(b)) { droppedOpt++; return false; }
      return true;
    });
    const keptUnits = new Set(kept.map(rowBase)).size;
    finalRows = rows.concat(kept);
    if (kept.length) console.log(`merge: kept ${kept.length} committed rows from ${keptUnits} copies not re-read this run` + (droppedOpt ? ` · dropped ${droppedOpt} stale optional-subject rows` : ''));
  }

  fs.writeFileSync(path.join(DATA, 'optionals.json'), JSON.stringify(opDoc, null, 2) + '\n');
  fs.writeFileSync(csvPath, HEADER + finalRows.join('\n') + (finalRows.length ? '\n' : ''));
  console.log(`wrote data/ocr-questions.csv · ${finalRows.length} rows (${rows.length} fresh from ${units} units, ${skippedFlagged} held back` + (salvagedRows ? `, ${salvagedRows} salvaged` : '') + `)`);
  if (debris) console.log(`cleaned model debris (a raw reply, NONE, <<CUT>>) out of ${debris} copies' questions`);
  // data/syllabus-gemini.json: union with what is committed, so a partial cache never drops a tag; a new read wins
  console.log(`syllabus-gemini.json · ${Object.keys(sylTags).length} tags from this cache, ${mergeSylGemini(sylTags)} in all`);
  console.log(`optionals.json · folded questions into ${optMerged} entries from ${optUnits} OCR'd units` + (optOrphans ? ` (${optOrphans} not in optionals.json → CSV)` : ''));

  sweepRedo();
  console.log('next: node build.js');
  process.exit(0);
}

if (cmd === 'audit-paper') {
  // Cross-check that each question sits in the right paper (GS1-4 / Essay).
  // Four independent signals; a question is flagged only when they agree it's wrong.
  // Phase 4 (I1) split questions.json into qmeta.json (meta) + qtext.json (text, id-keyed
  // object — ids are a content hash, not a row position, so qtext.text[id] not qtext.text[k]).
  // Both always come from the same just-completed local `node build.js`, so there's no
  // cross-build staleness risk zipping them here, unlike a browser holding two independently
  // cached files.
  const qmeta = JSON.parse(fs.readFileSync(path.join(DATA, 'qmeta.json'), 'utf8')).questions;
  const qtext = JSON.parse(fs.readFileSync(path.join(DATA, 'qtext.json'), 'utf8')).text;
  const qs = qmeta.map(q => ({ i: q.i, p: q.p, a: q.a, q: qtext[q.i] || '' }));
  const syl = JSON.parse(fs.readFileSync(path.join(DATA, 'syllabus.json'), 'utf8'));
  const nodesByPaper = {};
  for (const [p, def] of Object.entries(syl.papers || {})) nodesByPaper[p] = (def.nodes || []).map(n => ({ id: n.id, kw: (n.kw || []).map(k => k.toLowerCase()) }));

  const scoreAgainst = (text, paper) => {
    const t = String(text).toLowerCase();
    let best = 0;
    for (const n of nodesByPaper[paper] || []) {
      let s = 0;
      for (const kw of n.kw) if (t.indexOf(kw) >= 0) s += Math.min(kw.length, 24);
      best = Math.max(best, s);
    }
    return best;
  };
  const GS4 = /\b(ethic|ethical|integrity|probity|conscience|moral|dilemma|whistle ?blow|corrupt|values?|emotional intelligence|case study|civil servant)\b/i;
  const ESSAY = t => !/\?/.test(t) && t.length < 160 && !/\b(discuss|examine|analyse|analyze|elucidate|comment|evaluate)\b/i.test(t);

  const papers = ['GS1', 'GS2', 'GS3', 'GS4'];
  const flags = [];
  for (const q of qs) {
    if (!q.p || q.p === 'Other') continue;
    const t = q.q || '';
    const votes = {};
    // 1 — syllabus keyword score across every paper, not just its own
    if (papers.includes(q.p)) {
      const scores = papers.map(p => [p, scoreAgainst(t, p)]).sort((a, b) => b[1] - a[1]);
      const [topP, topS] = scores[0];
      const own = scores.find(s => s[0] === q.p)[1];
      if (topS >= 16 && topS > own * 2) votes.syllabus = topP;
    }
    // 2 — ethics vocabulary is a strong GS4 tell
    if (GS4.test(t) && q.p !== 'GS4' && q.p !== 'Essay') votes.ethics = 'GS4';
    if (!GS4.test(t) && q.p === 'GS4' && t.length > 120) votes.ethics = 'not-GS4';
    // 3 — essay topics are short, declarative, no directive verb
    if (ESSAY(t) && q.p !== 'Essay' && t.length > 20) votes.shape = 'Essay';
    const agreeing = Object.values(votes).filter(v => v && v !== 'not-GS4');
    const suggestion = agreeing.length >= 2 ? agreeing[0] : null;
    if (Object.keys(votes).length) flags.push({ i: q.i, paper: q.p, suggest: suggestion, votes, answers: (q.a || []).length, q: t.slice(0, 160) });
  }
  flags.sort((a, b) => (b.suggest ? 1 : 0) - (a.suggest ? 1 : 0) || b.answers - a.answers);
  fs.writeFileSync(path.join(CACHE, 'paper-audit.json'), JSON.stringify(flags, null, 2));
  const strong = flags.filter(f => f.suggest).length;
  console.log(`${flags.length} questions raised at least one signal · ${strong} where two or more signals agree`);
  console.log('wrote .ocr/paper-audit.json — review the `suggest` ones first');
  process.exit(0);
}

/* ---- shared: how many questions each OCR'd booklet yielded ---- */
function splitCsvLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}
function yieldByBooklet() {
  // base url -> { url, topper, coaching, subject, count, optional, pages, model, geminiPages, salvaged, redoHistory }
  const by = new Map();
  const bump = (url, patch) => {
    const b = norm(url); if (!b) return;
    const e = by.get(b) || { url: b, topper: '', coaching: '', subject: '', count: 0, optional: false };
    by.set(b, Object.assign(e, patch, { count: e.count + (patch.count || 0) }));
  };
  const csvPath = path.join(DATA, 'ocr-questions.csv');
  if (fs.existsSync(csvPath)) {
    const lines = fs.readFileSync(csvPath, 'utf8').trim().split('\n').slice(1).filter(Boolean);
    for (const l of lines) {
      const f = splitCsvLine(l);                                   // topper,coaching,subject,page,question,metadata,url
      bump(f[6], { topper: f[0] || '', coaching: f[1] || '', subject: f[2] || '', count: 1 });
    }
  }
  const opPath = path.join(DATA, 'optionals.json');
  if (fs.existsSync(opPath)) {
    for (const e of JSON.parse(fs.readFileSync(opPath, 'utf8')).entries || []) {
      if (Array.isArray(e.questions) && e.questions.length)
        bump(e.url, { topper: e.topper || '', coaching: e.source || '', subject: e.subject || 'Optional', optional: true, count: e.questions.length });
    }
  }
  // enrich from the .ocr record (page count, which model, salvage split, prior redo reads)
  for (const e of by.values()) {
    const rp = path.join(OCRDIR, sha1(e.url) + '.json');
    if (!fs.existsSync(rp)) continue;
    try {
      const r = JSON.parse(fs.readFileSync(rp, 'utf8'));
      e.pages = r.numPages || null;
      e.model = r.geminiModel || (r.engine === 'tesseract' ? 'tesseract' : null);
      e.geminiPages = (r.geminiPages || []).length || null;
      e.salvaged = (r.questions || []).filter(q => q.salvaged || q.via === 'salvage').length || 0;
      if (r.redoHistory) e.redoHistory = r.redoHistory;
    } catch {}
  }
  return [...by.values()];
}
// `gaps` reason codes, most fundamental first. Each says what went wrong and what would fix it (docs/OCR-GAPS.md).
const GAP_REASONS = {
  'never-read':          'No OCR record: not reached yet, or the link was never fetchable. Fix: check the link, then let the nightly run take it.',
  'drive-folder':        'A Google Drive folder link with no record: its files must be listed first (DECISION-41).',
  'download-failed':     'The PDF could not be fetched (dead link, 403, broken PDF). Fix: a live link or the R2/Wayback copy.',
  'in-progress':         'Read has started but not finished; the nightly run continues it. Not a defect yet.',
  'pages-skipped':       'Marked done but some pages were never read. Fix: re-read the missing pages.',
  'page-cap':            'Longer than the page cap (120, or 400 for a Drive folder); later pages unread.',
  'reply-unparsed':      'The model reply for a 6-page batch was not a JSON array: the whole reply landed on its first page and the other pages were saved empty. The nightly run re-reads those requests once (DECISION-49).',
  'batch-lost':          'Whole 6-page batches saved as read with no answer for any page (empty reply, unparsable reply or HTTP error). Those pages were never read. The nightly run re-reads them once (DECISION-49).',
  'short-reply':         'The model returned fewer answers than page images (usually the 6th is missing): one page unread, and the page numbers of that batch may be one off. The nightly run re-reads the whole request once (DECISION-49).',
  'question-paper-page': 'Printed question-paper layout: several questions printed together on a page (often page 1) and handwritten answers with no printed question after. The top-strip read sees only the first few. The nightly run reads those pages once more whole (DECISION-49); still flagged = not yet.',
  'cut-at-strip':        'A question ran off the bottom of the top strip (<<CUT>>). The nightly run reads those pages once more whole (DECISION-49).',
  'junk-text':           'A stored question carries model debris ("NONE", a JSON bracket, <<CUT>>). Fix: clean or re-read.',
  'read-not-published':  'OCR found questions but the site shows none. Usually `validate` withheld the whole test cluster because another copy of it read 0 questions (an empty read "disagrees"). Since DECISION-49 validate ignores empty reads, so this should not recur.',
  'no-questions':        'Read to the end and nothing came out. Fix: whole-page read, then a different model.',
  'low-yield':           'Fewer questions than copies of the same source and paper usually give (under 60% of their median, or under a per-paper floor).'
};
const median = xs => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

if (cmd === 'yield') {
  // Per-booklet question count, with the low-yield outliers called out so `redo`
  // can re-OCR them. A booklet is "low" when it landed well under the median for
  // its own (coaching, subject) group, or under an absolute floor.
  //   --floor N   absolute floor (default 8)     --frac F   share of the group median (default 0.6)
  //   --source X  limit the report               --json     print the full json to stdout
  const FLOOR = getArg('floor') ? +getArg('floor') : 8;
  const FRAC = getArg('frac') ? +getArg('frac') : 0.6;
  const src = getArg('source');
  let booklets = yieldByBooklet().filter(b => b.count > 0);
  if (src) booklets = booklets.filter(b => b.coaching === src);
  if (!booklets.length) { console.log('nothing OCR\'d yet — run the pipeline first'); process.exit(0); }

  const groups = new Map();                                        // "coaching ∥ subject" -> counts[]
  for (const b of booklets) {
    const k = `${b.coaching || '?'} ∥ ${b.subject || '?'}`;
    (groups.get(k) || groups.set(k, []).get(k)).push(b.count);
  }
  const groupMed = new Map([...groups].map(([k, v]) => [k, median(v)]));
  for (const b of booklets) {
    const k = `${b.coaching || '?'} ∥ ${b.subject || '?'}`;
    b.groupMedian = groupMed.get(k);
    b.low = b.count < Math.max(FLOOR, b.groupMedian * FRAC);
  }

  console.log('group'.padEnd(42), 'n'.padStart(4), 'med'.padStart(5), 'min'.padStart(5), 'low'.padStart(5));
  for (const [k, v] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    const lows = booklets.filter(b => `${b.coaching || '?'} ∥ ${b.subject || '?'}` === k && b.low).length;
    console.log(k.slice(0, 42).padEnd(42), String(v.length).padStart(4), String(groupMed.get(k)).padStart(5), String(Math.min(...v)).padStart(5), String(lows).padStart(5));
  }
  const low = booklets.filter(b => b.low).sort((a, b) => a.count - b.count);
  console.log(`\n${booklets.length} booklets · ${low.length} low-yield:\n`);
  for (const b of low)
    console.log(`  ${String(b.count).padStart(3)} (med ${b.groupMedian}, ${b.pages || '?'}p${b.model ? ', ' + b.model.replace('gemini-', '') : ''}${b.redoHistory ? ', redone ' + b.redoHistory.length + '×' : ''})  ${b.coaching}/${b.subject}  ${b.url}`);
  const outObj = { generated: new Date().toISOString(), floor: FLOOR, frac: FRAC, booklets: booklets.sort((a, b) => a.count - b.count) };
  fs.writeFileSync(path.join(CACHE, 'yield.json'), JSON.stringify(outObj, null, 2) + '\n');
  if (args.includes('--json')) console.log(JSON.stringify(outObj, null, 2));
  console.log(`\nwrote .ocr/yield.json · next: node ocr-pipeline.mjs redo --below <N> [--source X]`);
  process.exit(0);
}

if (cmd === 'gaps') {
  // Every copy whose questions depend on OCR, and why its read is incomplete — so a later pass (another model,
  // whole-page reads, a question-paper reader) can target exactly those. `yield` only ranks counts; this reads the
  // raw per-page model text (.ocr/graw) to say WHAT went wrong. Writes ocr-gaps.json at the repo root (committed).
  //   --out FILE   (default ocr-gaps.json)        reason codes and the fix each wants: GAP_REASONS below / docs/OCR-GAPS.md
  const GRAW = path.join(CACHE, 'graw');
  const recs = new Map(), recByKey = new Map();
  for (const f of fs.readdirSync(OCRDIR)) {
    try { const r = JSON.parse(fs.readFileSync(path.join(OCRDIR, f), 'utf8')); recs.set(f.replace(/\.json$/, ''), r); const t = r.test || r.key; if (t && ((r.questions || []).length || !recByKey.has(t))) recByKey.set(t, r); } catch {}   // a read with questions is the sibling to point at
  }
  // upsckata / submission copies have typed questions: no OCR involved
  const typed = new Set();
  for (const f of ['questions.csv', 'submissions.csv']) {
    const p = path.join(DATA, f); if (!fs.existsSync(p)) continue;
    for (const m of fs.readFileSync(p, 'utf8').matchAll(/https?:\/\/[^\s,"]+/g)) typed.add(norm(m[0]));
  }
  const shown = new Map(), junkQ = new Map();                      // url -> questions the site shows / of them, junk text
  const JUNK = /^\s*\[|"NONE"|^\s*NONE\b|<<\s*CUT/i;
  const see = (url, q) => { const u = norm(url); shown.set(u, (shown.get(u) || 0) + 1); if (JUNK.test(q || '')) junkQ.set(u, (junkQ.get(u) || 0) + 1); };
  for (const l of fs.readFileSync(path.join(DATA, 'ocr-questions.csv'), 'utf8').trim().split('\n').slice(1)) { const f = splitCsvLine(l); see(f[6], f[4]); }
  const opt = JSON.parse(fs.readFileSync(path.join(DATA, 'optionals.json'), 'utf8')).entries;
  for (const e of opt) for (const q of e.questions || []) see(e.url, q.question);


  const corpus = loadCorpus().filter(e => !typed.has(norm(e.url)));
  const rows = [];
  for (const e of corpus) {
    const url = norm(e.url);
    const isOpt = e.kind === 'opt';
    const paper = isOpt ? e.subject || 'Optional' : e.paper || '?';
    const rec = recs.get(sha1(url));
    const row = { url, topper: e.topper || '', source: e.source || '', paper, optional: isOpt, shown: shown.get(url) || 0, reasons: [] };
    if (!rec && row.shown) { rows.push(row); continue; }             // read before the cache began (or by the free text-layer pass): only yield can judge it
    if (!rec) {
      // emit gives questions only to the copy actually read (page anchors are per copy), so a member of a test
      // cluster stays question-less until it is read itself; `sameTest` names a read copy of the same test paper.
      row.reasons.push(/drive\.google\.com\/drive\/folders/.test(url) ? 'drive-folder' : 'never-read');
      const k = !isOpt && testKey(e), sib = k && recByKey.get(k);
      if (sib && (sib.questions || []).length) row.sameTest = sib.url;
      rows.push(row); continue;
    }
    if (rec.error) { row.reasons.push('download-failed'); row.error = rec.error; rows.push(row); continue; }
    const sha = sha1(norm(rec.url));
    const pagesTotal = rec.numPages || 0, read = [...new Set(rec.geminiPages || [])].sort((a, b) => a - b);
    row.pages = pagesTotal; row.read = read.length;
    if (rec.wholePage) row.wholePage = true;
    if (rec.redoHistory) row.redone = rec.redoHistory.length;
    if (!rec.geminiDone) row.reasons.push('in-progress');
    else if (pagesTotal && read.length < Math.min(pagesTotal, url.startsWith(DRIVE_FOLDER) ? DRIVE_FOLDER_MAX_PAGES : 120)) row.reasons.push('pages-skipped');
    if (rec.geminiDone && pagesTotal > (url.startsWith(DRIVE_FOLDER) ? DRIVE_FOLDER_MAX_PAGES : 120)) row.reasons.push('page-cap');

    // what went wrong in the strip read (readDamage); a page read again as a whole page (DECISION-49) is no longer cut
    // or a question paper seen only in part
    const d = readDamage(rec, sha), wholeRead = new Set(rec.wholeRead || []);
    if (d.unparsed.length) { row.reasons.push('reply-unparsed'); row.unparsedPages = d.unparsed; }
    if (d.lost.length) { row.reasons.push('batch-lost'); row.lostPages = d.lost; }
    if (d.short.length) { row.reasons.push('short-reply'); row.shortPages = d.short; }
    const qp = d.qp.filter(p => !wholeRead.has(p)), cutLeft = d.cut.filter(p => !wholeRead.has(p));
    if (!rec.wholePage && qp.length) { row.reasons.push('question-paper-page'); row.qpPages = qp; }
    if (cutLeft.length) { row.reasons.push('cut-at-strip'); row.cutPages = cutLeft.length; }
    if (rec.repaired) row.repaired = rec.repaired.at;
    if (junkQ.get(url)) { row.reasons.push('junk-text'); row.junk = junkQ.get(url); }
    if ((rec.questions || []).length && !row.shown) { row.reasons.push('read-not-published'); row.readQuestions = rec.questions.length; }
    else if (rec.geminiDone && !row.shown) row.reasons.push('no-questions');
    rows.push(row);
  }

  // Low yield: under 60 % of the median of copies of the same (source, paper) that did read, or under a per-paper floor
  // (a UPSC GS paper has 20 questions, an optional paper 8 with sub-parts, Essay 8 topics of which 2 are written).
  const FLOOR = p => /^GS/i.test(p) ? 8 : /essay/i.test(p) ? 1 : 3;
  const grp = new Map();
  for (const r of rows) if (r.shown) { const k = r.source + '∥' + r.paper; (grp.get(k) || grp.set(k, []).get(k)).push(r.shown); }
  for (const r of rows) {
    const med = median(grp.get(r.source + '∥' + r.paper) || []);
    r.groupMedian = med;
    if (r.shown && r.shown < Math.max(FLOOR(r.paper), Math.floor(med * 0.6))) r.reasons.push('low-yield');
  }

  const bad = rows.filter(r => r.reasons.length);
  const count = k => bad.filter(r => r.reasons.includes(k)).length;
  const order = Object.keys(GAP_REASONS);
  const out = {
    note: 'No timestamp on purpose: an unchanged audit must leave the file unchanged, or every OCR run would commit and redeploy (git log dates it). Copies whose question list depends on OCR and is incomplete. Written by `node ocr-pipeline.mjs gaps`; reasons and the fix each wants are in docs/OCR-GAPS.md. A copy can have several reasons.',
    reasons: GAP_REASONS,
    counts: { ocrCopies: rows.length, incomplete: bad.length, noQuestions: bad.filter(r => !r.shown).length, ...Object.fromEntries(order.map(k => [k, count(k)])) },
    copies: bad.sort((a, b) => a.shown - b.shown || order.indexOf(a.reasons[0]) - order.indexOf(b.reasons[0]) || a.url.localeCompare(b.url))
  };
  const outPath = path.resolve(ROOT, getArg('out') || 'ocr-gaps.json');
  // one copy per line: the nightly commit's diff then shows exactly which copies changed
  const { copies, ...head } = out;
  fs.writeFileSync(outPath, JSON.stringify(head, null, 2).replace(/\n}$/, ',\n  "copies": [\n') + copies.map(c => '    ' + JSON.stringify(c)).join(',\n') + '\n  ]\n}\n');
  console.log(`${rows.length} copies depend on OCR · ${bad.length} incomplete (${out.counts.noQuestions} with no question at all)\n`);
  for (const k of order) console.log(`  ${String(count(k)).padStart(5)}  ${k.padEnd(20)} ${GAP_REASONS[k].slice(0, 90)}`);
  console.log(`\nwrote ${path.relative(ROOT, outPath)} · queue a class for re-reading: node ocr-pipeline.mjs redo --gaps <reason>`);
  process.exit(0);
}

if (cmd === 'redo') {
  // Queue booklets to be OCR'd again on the next `gemini` run, even though their
  // rows are already committed. plan re-includes them, freepass forces them to
  // vision, gemini wipes the stale read, emit clears each from the queue once
  // it has been re-read.
  //   --below N [--source X] [--paper GS4] [--min-pages P]   queue matching booklets
  //   --paper GS4       queue every booklet of a paper (with or without --below)
  //   --urls "u1,u2"   |   --list FILE          queue specific urls
  //   --gaps R1,R2      every copy ocr-gaps.json lists with one of those reasons (see `gaps`)
  //   --want N          annotate the target count (shown in emit's sweep log)
  //   --sweep          drop what has been read again already
  //   --clear          empty the queue          --dry   show, write nothing
  if (args.includes('--sweep')) { sweepRedo(); process.exit(0); }
  const doc = readRedo();
  const have = new Set(doc.entries.map(e => norm(e.url)));
  const want = getArg('want') ? +getArg('want') : null;
  const ycount = new Map(yieldByBooklet().map(b => [b.url, b.count]));

  if (args.includes('--clear')) {
    if (!args.includes('--dry')) fs.writeFileSync(REDO_PATH, JSON.stringify({ entries: [] }, null, 2) + '\n');
    console.log('redo queue cleared'); process.exit(0);
  }

  let picked = [];
  if (getArg('below') || getArg('paper')) {
    const N = getArg('below') ? +getArg('below') : Infinity, src = getArg('source');
    const paper = getArg('paper'), minP = getArg('min-pages') ? +getArg('min-pages') : 0;
    let booklets = yieldByBooklet().filter(b => b.count > 0 && b.count < N);
    if (src) booklets = booklets.filter(b => b.coaching === src);
    if (paper) booklets = booklets.filter(b => new RegExp(paper, 'i').test(b.subject || ''));
    if (minP) booklets = booklets.filter(b => b.pages == null || b.pages >= minP);
    picked = booklets.map(b => b.url);
  }
  if (getArg('gaps')) {                                            // --gaps question-paper-page[,batch-lost…]: copies ocr-gaps.json lists for a reason
    const want = new Set(getArg('gaps').split(','));
    const g = JSON.parse(fs.readFileSync(path.join(ROOT, 'ocr-gaps.json'), 'utf8'));
    picked = picked.concat(g.copies.filter(c => c.reasons.some(r => want.has(r))).map(c => c.url));
  }
  const listFile = getArg('list');
  if (listFile) picked = picked.concat(fs.readFileSync(listFile, 'utf8').split('\n').map(s => s.trim()).filter(Boolean));
  if (getArg('urls')) picked = picked.concat(getArg('urls').split(',').map(s => s.trim()).filter(Boolean));

  // A url is its own OCR unit since DECISION-50, so this is the identity for every copy `plan` listed; it only normalises.
  const clP = path.join(CACHE, 'clusters.json');
  const repOf = new Map();
  if (fs.existsSync(clP)) for (const c of JSON.parse(fs.readFileSync(clP, 'utf8'))) for (const m of c.members || []) repOf.set(norm(m.url), norm(c.representative));
  picked = [...new Set(picked.map(u => repOf.get(norm(u)) || norm(u)))];
  // --handwritten: the question is handwritten at the head of each answer, so `gemini` reads these with HEAD_PROMPT (DECISION-61).
  // It also marks a booklet that is already queued.
  const hand = args.includes('--handwritten');
  if (hand) for (const e of doc.entries) if (picked.includes(norm(e.url)) && !e.hand) { e.hand = true; if (!args.includes('--dry')) fs.writeFileSync(REDO_PATH, JSON.stringify(doc, null, 2) + '\n'); console.log(`already queued, now handwritten: ${e.url}`); }
  picked = picked.filter(u => u && !have.has(u));

  if (!picked.length) { console.log('nothing new to queue' + (doc.entries.length ? ` (${doc.entries.length} already queued)` : '')); process.exit(0); }
  for (const u of picked) doc.entries.push({ url: u, was: ycount.get(u) ?? null, want, added: new Date().toISOString().slice(0, 10), ...(hand ? { hand: true } : {}) });
  console.log(`queued ${picked.length} booklet(s) for re-OCR${want ? ` (target ${want})` : ''}:`);
  for (const u of picked) console.log(`  ${ycount.get(u) ?? '?'}q  ${u}`);
  if (args.includes('--dry')) { console.log('\n--dry: not written'); process.exit(0); }
  fs.writeFileSync(REDO_PATH, JSON.stringify(doc, null, 2) + '\n');
  console.log(`\nredo queue: ${doc.entries.length} total → picked up by the next \`plan → freepass → gemini → emit\` cycle`);
  process.exit(0);
}

console.error(`usage: node ocr-pipeline.mjs <command> [options]

  plan                          cluster the corpus by test paper           (free, offline)
  freepass [--all]              download reps, harvest existing text layers (free)
  gemini --models a,b,…         PRIMARY vision OCR — every page, needs GEMINI_API_KEY (free tier); also repairs finished reads (DECISION-49)
         [--fallback a,b --minutes N --concurrency N --requests N --source X --limit N --chunk N --of M --dpi N --strip 0..1]
  bench --models a,b,… [--truth N | --limit N] [--pages N]   compare models on the same booklets
  ocr [--chunk N --of M]        optional tesseract pass on the printed strip (free, low yield here)
  reclean [--gemini] [--verbose] re-run the extraction filter over cached OCR text, no network
  salvage [--dry --verbose]     re-derive questions from cached Gemini text (no API calls) — runs nightly
  validate                      cross-check clusters, flag disagreements
  emit                          write data/ocr-questions.csv
  audit-paper                   check GS1-4/Essay classification
  yield [--floor N --frac F]    per-booklet question count + low-yield outliers → .ocr/yield.json
  gaps  [--out FILE]            every OCR-dependent copy whose read is incomplete, and why → ocr-gaps.json (docs/OCR-GAPS.md)
  redo  --below N [--paper GS4] queue low-yield booklets for a re-OCR (or --source X / --urls / --list / --gaps R / --clear)
  status                        progress + remaining work
  syltext [--batch 60 --limit N --minutes N --models a,b]   syllabus topic for untagged questions, text only (needs build.js first)
  qpaper  [--batch 60 --limit N --minutes N --models a,b]   the GS paper of questions their copy does not settle, text only (needs build.js first)`);
process.exit(1);
