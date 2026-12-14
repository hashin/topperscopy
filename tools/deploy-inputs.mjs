#!/usr/bin/env node
// Prints one hash of everything a deploy is built from. Two commits with the same hash build the same site except for the
// date stamp, so deploy.yml stops before building the second (DECISION-63, PERF-AUDIT-2026-12-14 R1).
//   node tools/deploy-inputs.mjs [<commit>]     default HEAD; reads git objects only, never the working tree
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';

const rev = process.argv[2] || 'HEAD';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 30 });
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

// Files build.js never reads and deploy.yml's rsync never copies. Keep in step with both: a file wrongly listed here
// means a real change does not deploy. deploy.yml itself is an input (its rsync list and Node version shape _site).
// docs/ and .claude/ joined with F1 (PERF-PLAN-2026-12): the rsync no longer copies them.
const INERT = [
  /^tools\//, /^wiki\//, /^docs\//, /^\.claude\//, /^\.github\/(?!workflows\/deploy\.yml$)/, /\.md$/,
  /^(update-hero\.mjs|find-new-sources\.mjs|data\/wayback\.json|ocr-yield\.json|ocr-gaps\.json|ocr-pipeline\.mjs|extract\.js|setup-ocr-vm\.sh|package\.json|package-lock\.json|\.gitignore|\.gitattributes)$/,
];

// data/pdf-mirror.json is rewritten every night (check times), but build.js reads only the link it yields for a file
// whose origin is down (build.js `to()`, ~line 275). Hash that, not the file.
function mirrorLinks() {
  let m;
  try { m = JSON.parse(git('show', rev + ':data/pdf-mirror.json')); } catch (e) { return ''; }
  const base = String((m._meta || {}).base || '').replace(/\/$/, '');
  const out = [];
  if (base) for (const [u, f] of Object.entries(m.files || {})) {
    if (f.origin !== 'down') continue;
    if (f.status === 'ok' && f.key) out.push(u + ' ' + base + '/' + f.key);
    else if (f.status === 'archived' && /^\d{14}$/.test(f.wb || '')) out.push(u + ' wb:' + f.wb);
  }
  return sha(out.sort().join('\n'));
}

const lines = [];
for (const entry of git('ls-tree', '-r', '-z', rev).split('\0')) {
  if (!entry) continue;
  const tab = entry.indexOf('\t'), file = entry.slice(tab + 1), blob = entry.slice(0, tab).split(' ')[2];
  if (INERT.some(r => r.test(file))) continue;
  lines.push(file + '\t' + (file === 'data/pdf-mirror.json' ? mirrorLinks() : blob));
}
console.log(sha(lines.join('\n')));
