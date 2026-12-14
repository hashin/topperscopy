#!/usr/bin/env node
// Minifies the deployed copies of app.js, pyq.js and style.css, in place, inside the staged site directory only — the repo keeps the readable
// source (DECISION-64, PERF-PLAN-2026-12 R9). A deploy must never fail on this: any problem with a file leaves that file as it was.
//   node tools/minify-site.mjs <dir>        e.g. _site
// The versions are pinned so a deploy is reproducible; npx fetches them from npm.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';

const dir = process.argv[2];
if (!dir) { console.error('usage: node tools/minify-site.mjs <dir>'); process.exit(2); }
const TERSER = 'terser@5.51.4', LIGHTNING = 'lightningcss-cli@1.33.0';
const FILES = [
  ['assets/app.js', ['--yes', TERSER], ['-c', '-m'], 'js'],      // terser takes the file first: "-c -m <file>" reads the file name as an option value
  ['assets/pyq.js', ['--yes', TERSER], ['-c', '-m'], 'js'],
  ['assets/style.css', ['--yes', LIGHTNING], ['--minify'], 'css'],
];
const gz = b => zlib.gzipSync(b, { level: 9 }).length;
const rows = [];
for (const [rel, tool, flags, kind] of FILES) {
  const file = path.join(dir, rel);
  try {
    const src = fs.readFileSync(file);
    const out = execFileSync('npx', [...tool, file, ...flags], { maxBuffer: 1 << 26, timeout: 120000 });
    // Refuse anything that is empty, not smaller, or (for scripts) does not parse: the readable file then stays.
    if (!out.length || out.length >= src.length) throw new Error('output empty or not smaller');
    if (kind === 'js') new vm.Script(out.toString('utf8'), { filename: rel });
    fs.writeFileSync(file, out);
    rows.push(`${rel}: ${src.length} -> ${out.length} bytes, gzip ${gz(src)} -> ${gz(out)}`);
  } catch (e) {
    rows.push(`${rel}: left unminified (${String(e.message).split('\n')[0].slice(0, 120)})`);
    console.log(`::warning title=minify skipped::${rel}: ${String(e.message).split('\n')[0].slice(0, 120)}`);
  }
}
console.log(rows.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '### Minified deploy copies\n```\n' + rows.join('\n') + '\n```\n');
