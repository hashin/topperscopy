// Records question pages an earlier build had and this one does not, so build.js can redirect them (DECISION-79).
//   node build.js && node tools/old-urls.mjs <commit>...     builds each commit in a temp dir (~1 min each), adds to data/old-question-urls.json
// An old page is matched by the answers it listed (copy + page), which survive a change of wording or GS paper.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER = path.join(ROOT, 'data/old-question-urls.json');
const json = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const vis = json(path.join(ROOT, 'data/visionias-urls.json'), {});
const un = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// the same 48-bit hash as copyId() in build.js
function cid(u) {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < u.length; i++) { const c = u.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) ^ c) >>> 0; }
  return ((a >>> 0) * 65536 + (b >>> 16)).toString(36);
}
const refsOf = file => [...fs.readFileSync(file, 'utf8').matchAll(/<td><a href="([^"]+)" rel="nofollow/g)].map(m => {
  const [u, hash = ''] = un(m[1]).split('#');
  return cid(vis[u] || u) + ':' + (+hash.replace('page=', '') || 0);
});
// a matched answer is not enough (page numbers get corrected): the two URLs must also share wording, or a 404 beats the wrong question
const words = s => new Set(s.replace(/^(gs\d|essay|other)-|-\d+$/g, '').split('-').filter(w => w.length > 3));
const alike = (a, b) => { const A = words(a), B = words(b); return [...A].filter(w => B.has(w)).length >= 0.3 * Math.max(1, Math.min(A.size, B.size)); };
const page = (root, slug) => path.join(root, 'question', slug, 'index.html');

const commits = process.argv.slice(2);
if (!commits.length || !fs.existsSync(path.join(ROOT, 'sitemap-questions.xml'))) {
  console.error('usage: node build.js && node tools/old-urls.mjs <commit>...');
  process.exit(2);
}
const byRef = new Map();
for (const slug of fs.readdirSync(path.join(ROOT, 'question'))) {
  const refs = refsOf(page(ROOT, slug));
  // redirect pages list no answers, so they are never a target
  for (const r of refs) (byRef.get(r) || byRef.set(r, []).get(r)).push(slug);
}
const ledger = json(LEDGER, {});
for (const commit of commits) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'old-urls-'));
  try {
    execSync(`git archive ${commit} | tar -x -C "${tmp}" && cd "${tmp}" && node build.js > /dev/null`, { cwd: ROOT });
    let added = 0, none = 0;
    for (const [, slug] of fs.readFileSync(path.join(tmp, 'sitemap-questions.xml'), 'utf8').matchAll(/\/question\/([^<\/]+)\//g)) {
      if (ledger[slug] || fs.existsSync(page(ROOT, slug))) continue;   // live, or already redirected
      const score = {};
      for (const r of refsOf(page(tmp, slug))) for (const s of byRef.get(r) || []) (score[s] = score[s] || []).push(r);
      const best = Object.entries(score).filter(([s]) => alike(slug, s)).sort((a, b) => b[1].length - a[1].length)[0];
      if (best) { ledger[slug] = best[1].slice(0, 3); added++; } else none++;
    }
    console.log(`${commit}: ${added} added, ${none} with no page left to point at`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
fs.writeFileSync(LEDGER, '{\n' + Object.keys(ledger).sort().map(k => JSON.stringify(k) + ':' + JSON.stringify(ledger[k])).join(',\n') + '\n}\n');
