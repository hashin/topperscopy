#!/usr/bin/env node
// Re-download the UPSC Mains previous-year questions (CSE GS/Essay/optionals + IFoS optionals) that upsckata.com
// transcribed from UPSC's own question papers, into data/pyq.json — the source file build.js reads (DECISION-45).
// Whole-file refresh, like data/interviews.json: run it once a year after UPSC posts the new papers, then build.
//
//   node tools/pyq-fetch.mjs            # writes data/pyq.json
//   node tools/pyq-fetch.mjs --dry      # fetch and report, write nothing
//
// Only the fields build.js uses are kept (their own syllabus tree is dropped; build.js maps to ours).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data', 'pyq.json');
const BASE = 'https://upsckata.com/data/mains-pyq/';
const dry = process.argv.includes('--dry');

async function get(name) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(BASE + name, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; pyq-fetch)' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (attempt >= 3) throw new Error(`${name}: ${e.message}`);
      await new Promise(res => setTimeout(res, 2000 * attempt));
    }
  }
}

const KEEP_PAPER = ['y', 'n', 'url', 'pages'];
const KEEP_Q = ['id', 'y', 'n', 'q', 'p', 's', 't', 'm', 'w', 'pg', 'tp', 'sy', 'st'];
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined && o[k] !== null && o[k] !== '').map(k => [k, o[k]]));

const index = await get('index.json');
const subjects = [];
let total = 0;
for (const s of index.subjects) {
  const j = await get(s.key + '.json');   // one at a time: ~44 small files, no need to hurry a free host
  const questions = (j.questions || []).filter(q => q && q.t && q.y).map(q => pick(q, KEEP_Q));
  // a stem is only kept where a question points at it (sub-parts that share an instruction or a passage)
  const used = new Set(questions.map(q => q.st).filter(Boolean));
  const stems = Object.fromEntries(Object.entries(j.stems || {}).filter(([k]) => used.has(k)));
  subjects.push({ key: s.key, exam: s.exam, name: s.name, papers: (j.papers || []).map(p => pick(p, KEEP_PAPER)), stems, questions });
  total += questions.length;
  console.log(`${s.key.padEnd(22)} ${String(questions.length).padStart(4)} questions · ${(j.papers || []).length} papers`);
}
const out = { fetched: new Date().toISOString().slice(0, 10), source: BASE, subjects };
console.log(`${subjects.length} subjects · ${total} questions (index says ${index.progress && index.progress.questions})`);
if (!dry) {
  fs.writeFileSync(OUT, JSON.stringify(out) + '\n');
  console.log(`wrote ${path.relative(ROOT, OUT)} · ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
}
