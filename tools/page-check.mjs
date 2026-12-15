#!/usr/bin/env node
// Some questions the OCR read carry a page before the one that prints them: a model reply one entry short slides the later answers back
// (DECISION-73). No API: the top of each suspect page is read with Tesseract, and where the question is not there but is on one of the next
// three pages, the move goes in data/page-fixes.json, which build.js applies. The source files are left alone, so the next OCR `emit` cannot
// undo it. Needs pdftoppm and tesseract; no npm packages.
//
//   node tools/page-check.mjs [--dry] [--limit N] [--minutes M] [--concurrency N]
//
// Resumable: `check` lists a copy's suspect pages, `seen` the ones looked at; a file that could not be read is retried after 30 days.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { source, download, pack, unpack, union, readLedger, writeLedger } from './blank-pages.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER = path.join(ROOT, 'data', 'page-fixes.json');
const NOTE = 'Written by tools/page-check.mjs (DECISION-73). Per source URL (no #page): check = suspect pages, seen = looked at, moves = [stored page, page that prints it, question key]; err/on = could not read.';

const HOLDS = 0.6;       // share of the question's words a page must print to hold it
const BETTER = 0.25;     // and by this much more than the stored page
const AHEAD = 3;         // a reply can be two or three entries short
const FULL_PAGE = 150;   // recognised words: more than this and the stored page is print, where a long case study starts (seen 215+, early pages at most 61)
const OPENING = 12;      // nor if the stored page prints these first words: on a bilingual page the case study starts low and reads as few words

const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const json = f => { try { return JSON.parse(read(f)); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } };
// build.js applies these fixes, so its CSV parser and question key are the only ones there can be
const { parseCSV, qKey } = new Function(['parseCSV', 'qKey'].map(n => read('build.js').match(new RegExp('function ' + n + '\\([\\s\\S]*?\\n\\}\\n'))[0]).join('') + 'return { parseCSV, qKey };')();

const words = t => String(t).toLowerCase().match(/[a-z]{4,}/g) || [];
// "(10 marks, 150 words)" is on every question page, so it says nothing about which one this is
const wanted = q => [...new Set(words(q.replace(/[([][^()[\]]*\b(?:marks?|words?)\b[^()[\]]*[)\]]/gi, ' ')))];

const run = (cmd, args) => new Promise(done => execFile(cmd, args, { maxBuffer: 1e8, timeout: 180000, env: { ...process.env, OMP_THREAD_LIMIT: '1' } }, (e, out) => done(e ? null : out)));

// -> the words of page `n` (only its top 45 % with `top`, where a question is printed), or null when the page does not render
async function pageWords(pdf, n, top, tmp) {
  const prefix = path.join(tmp, 'p' + n + (top ? 't' : 'f')), img = prefix + '.pgm';
  if (await run('pdftoppm', ['-gray', '-scale-to-x', '1600', '-scale-to-y', '-1', '-f', String(n), '-l', String(n), '-singlefile', pdf, prefix]) === null || !fs.existsSync(img)) return null;
  if (top) {
    const b = fs.readFileSync(img), m = b.subarray(0, 40).toString('latin1').match(/^P5\s+(\d+)\s+(\d+)\s+\d+\s/);
    const w = +m[1], h = Math.round(+m[2] * 0.45);
    fs.writeFileSync(img, Buffer.concat([Buffer.from(`P5\n${w} ${h}\n255\n`), b.subarray(m[0].length, m[0].length + w * h)]));
  }
  // two layouts: 3 reads a page of text, 11 picks a question out of a form or a table
  let out = '';
  for (const psm of top ? ['3', '11'] : ['3']) out += ' ' + (await run('tesseract', [img, 'stdout', '-l', 'eng', '--psm', psm]) || '');
  fs.rmSync(img);
  return words(out);
}

// rows: [{page, question}] of one copy -> [[stored page, page that prints it, question key]]. Forward only, never back.
export async function checkCopy(pdf, rows, tmp) {
  const cache = new Map();
  const top = n => cache.get(n) || cache.set(n, pageWords(pdf, n, true, tmp).then(w => w && new Set(w))).get(n);
  const moves = [];
  for (const { page, question } of rows) {
    const want = wanted(question);
    if (want.length < 4) continue;   // nothing to know it by: Hindi, or a formula
    const score = (set, list = want) => (set ? list.filter(w => set.has(w)).length / list.length : 0);
    const here = await top(page);
    if (!here || score(here) >= HOLDS) continue;
    for (let to = page + 1; to <= page + AHEAD; to++) {
      const there = score(await top(to));
      if (there < HOLDS || there <= score(here) + BETTER) continue;
      const full = await pageWords(pdf, page, false, tmp) || [];
      if (full.length <= FULL_PAGE && score(new Set(full), want.slice(0, OPENING)) < HOLDS) moves.push([page, to, qKey(question)]);
      break;
    }
  }
  return moves;
}

// url -> the questions the OCR read, as the source files hold them (typed-in and text-layer ones carry exact pages)
export function sourceRows() {
  const out = new Map();
  const add = (url, page, question) => {
    const u = String(url || '').trim().split('#')[0];
    if (u && page && question) (out.get(u) || out.set(u, []).get(u)).push({ page: +page, question: question.trim() });
  };
  const [head, ...rows] = parseCSV(read('data/ocr-questions.csv'));
  const col = n => head.findIndex(h => h.trim() === n);
  for (const r of rows) add(r[col('url')], parseInt(r[col('page_number')], 10), r[col('question')]);
  for (const o of json('data/optionals.json').entries || []) for (const q of o.questions || []) if (!q.manual && !q.paper) add(o.url, q.page, q.question);
  return out;
}

export function record(ledger, url, pages, moves) {
  const { err, on, ...e } = ledger[url] || {};
  e.seen = pack(union(unpack(e.seen), pages));
  if (moves.length) e.moves = (e.moves || []).concat(moves);
  ledger[url] = e;
}

async function main(argv) {
  const opt = (name, dflt) => { const i = argv.indexOf('--' + name); return i < 0 ? dflt : argv[i + 1]; };
  if (spawnSync('pdftoppm', ['-v']).error || spawnSync('tesseract', ['-v']).error) throw new Error('needs pdftoppm (poppler) and tesseract');
  const ledger = readLedger(LEDGER), rows = sourceRows();
  const moved = json('data/visionias-urls.json'), mirror = json('data/pdf-mirror.json');
  let queue = Object.entries(ledger).flatMap(([url, e]) => {
    if (url === '_note' || (e.err && Date.now() - Date.parse(e.on) < 30 * 864e5)) return [];
    const seen = new Set(unpack(e.seen)), pages = unpack(e.check).filter(p => !seen.has(p));
    return pages.length ? [[url, pages]] : [];
  });
  const limit = +opt('limit', 0);
  if (limit) queue = queue.slice(0, limit);
  console.log(`${queue.length} copies, ${queue.reduce((s, q) => s + q[1].length, 0)} suspect pages to look at`);
  if (argv.includes('--dry') || !queue.length) return;

  const stop = Date.now() + (+opt('minutes', 0) || 1e6) * 6e4;
  let next = 0, done = 0, fixes = 0, bytes = 0;
  const failed = {};
  const worker = async () => {
    while (next < queue.length && Date.now() < stop) {
      const [url, pages] = queue[next++];
      const todo = (rows.get(url) || []).filter(r => pages.includes(r.page));
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-'));
      try {
        let moves = [];
        if (todo.length) {
          const pdf = path.join(tmp, 'copy.pdf');
          bytes += await download(source(moved[url] || url, mirror), pdf);
          moves = await checkCopy(pdf, todo, tmp);
        }
        record(ledger, url, pages, moves);
        for (const [from, to] of moves) console.log(`p.${from} -> ${to}  ${url}`);   // for spot-checking a run by eye
        fixes += moves.length;
      } catch (e) {
        const why = String(e.cause?.code || e.message).slice(0, 60);
        failed[why] = (failed[why] || 0) + 1;
        ledger[url] = { ...ledger[url], err: why, on: new Date().toISOString().slice(0, 10) };
      } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
      if (++done % 25 === 0) { writeLedger(ledger, LEDGER, NOTE); console.log(`${done}/${queue.length}  moved ${fixes}  ${(bytes / 1e9).toFixed(1)} GB`); }
    }
  };
  await Promise.all(Array.from({ length: +opt('concurrency', 4) }, worker));
  writeLedger(ledger, LEDGER, NOTE);
  console.log(`looked at ${done} copies: ${fixes} questions moved, ${(bytes / 1e9).toFixed(2)} GB; unreadable ${JSON.stringify(failed)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
