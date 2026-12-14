/* Topper's Copy by Hashin — the invariant check. `npm run check` (after `node build.js`).
 *
 * Every rule here exists because of something in docs/INTENT.md or docs/DECISIONS.md, and
 * docs/INVARIANTS.md lists them with the reason. Prints a table; exits non-zero on any failure.
 * Plain Node, no dependencies, no browser, ~2 seconds.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Gzip budgets in KB, as GitHub Pages serves them. Ceiling = measured on 2026-09-15 + ~10 %
// headroom, so nothing regresses quietly. When the corpus grows past a ceiling (OCR adds
// questions), raise it deliberately in the same commit and say why.
const BUDGETS = {
  boot: { ceiling: 450, files: ['index.html', 'assets/style.css', 'assets/app.js', 'assets/fonts/inter-latin-400-700.woff2', 'assets/fonts/fraunces-latin.woff2', 'data/boot.json'], why: 'everything before the first 25 cards paint — and every topper name is searchable (INTENT-2)' },
  // Raised 23 -> 24 KB 2026-09-19 for the shard-splitting logic (DECISION-23) — real feature
  // code, not a dependency, so it's a deliberate raise, not the "machinery crept back" DECISION-2 warns about.
  // Raised 24 -> 25 KB 2026-10-03 for the stale-shard self-heal (DECISION-26, ~0.8 KB) after trimming it to the bone —
  // a correctness guard (no false "0 copies" under cache skew), not machinery creeping back.
  // Raised 25 -> 26 KB 2026-10-04 for DECISION-28: the download queue, the -deep loader and the render throttle (~1.1 KB
  // after cutting the comments down) — feature code that took ~500 KB off the idle prefetch.
  // Raised 26 -> 28 KB 2026-10-04 at Hashin's request: DECISION-29 left it at 25.92, so any next change would have failed.
  // Headroom for planned feature code, not a licence for machinery — DECISION-2 still applies.
  // Raised 29 -> 30 KB 2026-12-01 for DECISION-40: Practice's optional-subject topic picker and the Optionals tab's topic
  // view (~0.9 KB) — feature code Hashin asked for ("choose the topic … and compare between toppers").
  // Raised 28 -> 29 KB 2026-11-05 for DECISION-33: the search index reader, per-part loading and the post-search trickle
  // (~1.3 KB net of what they replaced) — feature code that took a browse-only visit from 1,963 to 197 KB of data.
  // Raised 30 -> 31 KB 2026-12-14 for PERF-PLAN-2026-12 R10 (~0.2 KB net): a ?q= link now starts its buckets and tables before copies.json lands (-0.55 s on slow 4G).
  // R5 and R11 (lazy filter lists, split index buckets, interview rows, the PYQ index request) took ~0.55 KB more: 31,467 bytes = 30.73 KB at the end of R11.
  // Raised 31 -> 33 KB 2026-12-14 for R8 (DECISION-66): Practice's text-free index reader, the one-copy text read and their fallback to the whole paper
  // (~0.4 KB net of what they replaced; 31,848 bytes = 31.1 KB). Practice's first question on slow 4G no longer waits for 664-1,171 KB of paper text.
  // R7 (DECISION-67) took ~0.6 KB more for the URL table, the deferred link patching and the click that waits for it: 32,438 bytes = 31.7 KB; the ceiling stays 33.
  // The deployed copy is minified (DECISION-64) and is 18.8 KB, so this ceiling now bounds the readable source, not what a visitor downloads.
  'app.js': { ceiling: 33, files: ['assets/app.js'], why: 'DECISION-2: no framework, no bundler; growth here means machinery crept back' },
  topics: { ceiling: 13, files: ['data/topics.json'], why: 'every topic picker\'s titles, GS and every optional subject — fetched on idle or when a picker first needs it (DECISION-40)' },
  'shard gs1': { ceiling: 200, shard: 'gs1', why: 'the largest single download a GS1 text query waits on (INTENT-2) — split into parts once it outgrows one file, DECISION-23' },
  'shard gs2': { ceiling: 180, shard: 'gs2', why: '' },
  // gs3 120 -> 150, essay 30 -> 36, other 30 -> 48 KB 2026-10-23: the Gemini OCR pass grew the index 54k -> 76k questions
  // (gs3 137.3, essay 31.8, other 43.3 KB measured). gs3 now sits at SHARD_PART_TARGET_KB — past it, build.js splits it.
  'shard gs3': { ceiling: 150, shard: 'gs3', why: '' },
  'shard gs4': { ceiling: 690, shard: 'gs4', why: 'GS4 case studies are long — this is the one to watch' },
  // essay 25 -> 30, optional 20 -> 55 KB 2026-10-04: both were stale, failing since the OCR passes grew them (essay 25.1, optional
  // 46.4 KB measured). Optional is the one that keeps growing; a part auto-splits at SHARD_PART_TARGET_KB (150) in build.js, so
  // these ceilings are early-warning thresholds well under that, not the point where a download becomes a problem.
  // essay 36 -> 150 KB 2026-10-25: OCR commits keep nudging it over a small ceiling; like gs3/other it now equals
  // SHARD_PART_TARGET_KB. The totals below are the numbers that track what a visitor downloads.
  'shard essay': { ceiling: 150, shard: 'essay', why: '' },
  // other 48 -> 150 KB 2026-10-25: one OCR batch took it 43 -> 78 KB (the unlabelled Analytics/AIM booklets). Like gs3, the
  // ceiling is now SHARD_PART_TARGET_KB — past it build.js splits the file.
  'shard other': { ceiling: 150, shard: 'other', why: '' },
  // optional 55 -> 150 KB 2026-11-05: the OCR bot's 20-commit pass (54k -> 91.7k questions) took the biggest part to 78.5 KB (2 parts).
  // Same reasoning as essay/other: ceiling = SHARD_PART_TARGET_KB, past which build.js splits the file.
  'shard optional': { ceiling: 150, shard: 'optional', why: 'grows with the optional-subject OCR pass' },
  // DECISION-33 replaced 'prefetch total' (every part, on idle) and 'search total' (every part + -deep, per cold search): no visitor
  // pays either any more. What a search waits for before it can count and rank every copy is the head, a bucket per term,
  // and the question -> copies tables of the papers its matches are in.
  // DECISION-57 (2026-12-12) split the one table (176 KB gzip, growing with every OCR batch) by paper. Measured: head 3.8 KB,
  // largest table 43 KB (gs1). A table past its ceiling is split further, by parts of its paper; the ceiling is not raised.
  'index head': { ceiling: 12, files: ['data/ix-head.json'], why: 'part table and bucket names, fetched once when someone starts to search (DECISION-33)' },
  'index rows': { ceiling: 80, files: [], ixRows: true, why: 'largest data/ix/rows_<paper>.json — one per paper a search matches in' },
  'index bucket': { ceiling: 60, files: [], ixBucket: true, why: 'largest data/ix/<two letters>.json — one per query term' },
  // A -deep file is fetched on its own (two papers at a time), so the ceiling is per file, like the part budgets.
  // data/c/<copy>.json (DECISION-55): what one card waits for. Median ~1.7 KB; the ceiling is for the longest booklet.
  'copy file': { ceiling: 60, files: [], copyFile: true, why: 'largest data/c/<copyId>.json — one per card shown' },
  'deep part': { ceiling: 160, files: [], deepPart: true, why: 'largest single questions-*-deep.json (GS4 case studies)' },
  // DECISION-46, measured 2026-12-02: pyq.js 5.4 KB; largest subject file ~93 KB (Civil Engineering — long numericals). Neither is
  // part of boot: pyq.js loads when the PYQs tab or Practice's "UPSC papers" is first used, then one subject file at a time.
  'pyq.js': { ceiling: 8, files: ['assets/pyq.js'], why: 'the PYQs tab + Practice from UPSC papers, fetched on first use only (DECISION-46)' },
  'practice index': { ceiling: 230, files: [], practiceFile: true, why: 'largest data/practice-<paper>.json — the one file Practice\'s first question waits on (DECISION-66)' },
  'pyq subject': { ceiling: 110, files: [], pyqFile: true, why: 'largest data/pyq/<subject>.json — the one file a PYQ view or practice question waits on' },
  'interview list': { ceiling: 220, files: ['data/interview-list.json'], why: 'lazy-loaded only when the Interviews tab opens — never part of boot (INTENT-2)' }
};
// Every path build.js writes. Must be gitignored and never tracked (DECISION-4).
const GENERATED = ['/data/copies.json', '/data/boot.json', '/data/urls.json', '/data/practice-*.json', '/data/questions-*.json', '/data/topics.json', '/data/interview-list.json', '/data/iv/', '/data/ix/', '/data/ix-head.json', '/data/c/',
  '/toppers.html', '/toppers-*.html', '/sitemap.xml',
  '/sitemap-main.xml', '/sitemap-toppers.xml', '/sitemap-questions.xml', '/sitemap-hubs.xml', '/sitemap-interviews.xml', '/llms.txt', '/robots.txt',
  '/topper/', '/question/', '/paper/', '/optional/', '/interview/', '/interviews/', '/dataset/', '/data/pyq/', '/pyq/', '/sitemap-pyq.xml'];
const SHARDS = ['gs1', 'gs2', 'gs3', 'gs4', 'essay', 'other', 'optional'];
// Largest single data/iv/<id>.json transcript. Opening a card downloads exactly one of these, so the
// ceiling is on the biggest one (a normal transcript is ~1 KB gzip; the longest are a few tens of KB).
const INTERVIEW_TEXT_CEILING = 60;

// The browser's copy-id and question-id functions, lifted verbatim out of assets/app.js, so the check proves the code
// that ships (not a second copy of it) agrees with what build.js wrote into the shards.
const lift = (name, rx) => {
  const m = fs.readFileSync(path.join(ROOT, 'assets/app.js'), 'utf8').match(rx);
  if (!m) throw new Error(`function ${name} not found in assets/app.js`);
  return new Function(m[0] + '; return ' + name + ';')();
};
const cid = lift('cid', /function cid\(u\) \{[\s\S]*?\n  \}\n/);
const fnv = lift('fnv', /function fnv\(s\) \{.*\}\n/);
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const exists = f => fs.existsSync(path.join(ROOT, f));
const gzKb = f => zlib.gzipSync(fs.readFileSync(path.join(ROOT, f)), { level: 9 }).length / 1024;
// A shard is data/questions-<name>.json, or (once it outgrows one file, DECISION-23) numbered
// parts data/questions-<name>-1.json, -2.json, … — never both at once, build.js clears the old
// naming on every run. Returns paths relative to ROOT, sorted, or [] if the shard is missing.
const shardFiles = name => {
  const dir = path.join(ROOT, 'data');
  if (!fs.existsSync(dir)) return [];
  const rx = new RegExp(`^questions-${name}(-\\d+)?\\.json$`);
  return fs.readdirSync(dir).filter(f => rx.test(f)).sort().map(f => 'data/' + f);
};
// A part's long-question companion (DECISION-28): data/questions-<name>[-N]-deep.json, or null when the part has none.
const deepFile = part => (exists(part.replace(/\.json$/, '-deep.json')) ? part.replace(/\.json$/, '-deep.json') : null);
const results = [];
function check(id, cites, title, fn) {
  let ok, detail = '';
  try { const r = fn(); ok = r === true || (r && r.ok); detail = (r && r.detail) || ''; }
  catch (e) { ok = false; detail = 'threw: ' + (e && e.message || e); }
  results.push({ id, cites, title, ok, detail });
}

if (!exists('data/copies.json')) { console.error('run `node build.js` first — the checks measure real output'); process.exit(1); }
const DB = JSON.parse(read('data/copies.json'));
const copies = [];
for (const name in DB.toppers) for (const r of DB.toppers[name].copies) copies.push({ t: name, p: r[0], u: r[2] });

/* ---- data integrity ---- */
check('INV-1', 'INTENT-4', 'No answer copy is re-hosted on our own domain', () => {
  const bad = copies.filter(c => /topperscopy\.hashin\.me|(^|\/)\/?data\//i.test(String(c.u || '')));
  return { ok: !bad.length, detail: bad.length ? `${bad.length} copies point at our own domain, e.g. ${bad[0].u}` : `${copies.length} copies, all third-party` };
});
check('INV-2', 'INTENT-5', 'Every copy link is http(s) — no javascript:/data: from a submission', () => {
  const bad = copies.filter(c => !/^https?:\/\//i.test(String(c.u || '')));
  return { ok: !bad.length, detail: bad.length ? `${bad.length} non-http(s) URLs, e.g. ${String(bad[0].u).slice(0, 60)}` : 'all https/http' };
});
check('INV-3', 'DECISION-17', 'A PDF URL appears in exactly one copy', () => {
  const urls = new Set(copies.map(c => c.u));
  return { ok: urls.size === copies.length, detail: `${urls.size}/${copies.length}` };
});
check('INV-19', 'DECISION-31', 'Every VisionIAS URL move is old cdn host -> a distinct visionias.in/_public/assets/<sha256>.pdf, and no moved old URL survives in copies.json', () => {
  const m = JSON.parse(read('data/visionias-urls.json')); delete m._note;
  const to = Object.values(m), urls = new Set(copies.map(c => c.u));
  const badShape = Object.entries(m).filter(([a, b]) => !/^https:\/\/cdn\.visionias\.in\/toppersanswerbooklet\//.test(a) || !/^https:\/\/visionias\.in\/_public\/assets\/[0-9a-f]{64}\.pdf$/.test(b));
  const dup = to.length - new Set(to).size, stale = Object.keys(m).filter(a => urls.has(a));
  const applied = to.filter(b => urls.has(b)).length;   // fewer than the map when a source row was later removed — harmless
  return { ok: !badShape.length && !dup && !stale.length, detail: badShape.length ? `${badShape.length} malformed pairs, e.g. ${badShape[0][0]}` : dup ? `${dup} new URLs claimed twice` : stale.length ? `${stale.length} old URLs still in copies.json, e.g. ${stale[0]}` : `${to.length} pairs, ${applied} applied` };
});
check('INV-20', 'DECISION-32', 'The R2 manifest is well-formed: every ok file has a sha256-named key, no two origin URLs share a key', () => {
  const m = JSON.parse(read('data/pdf-mirror.json')), es = Object.entries(m.files || {});
  const ok = es.filter(([, e]) => e.status === 'ok'), keys = new Set(ok.map(([, e]) => e.key));
  const bad = ok.filter(([, e]) => !/^[0-9a-f]{64}(-[0-9a-f]{8})?\.pdf$/.test(e.key || '') || !/^[0-9a-f]{64}$/.test(e.sha256 || '') || !(e.bytes > 0) || !(e.key || '').startsWith(e.sha256 || '!'));
  const rel = es.filter(([, e]) => e.status === 'archived');   // DECISION-37: released from R2 once the Internet Archive holds the identical bytes
  const badRel = rel.filter(([, e]) => !/^\d{14}$/.test(e.wb || '') || !/^[0-9a-f]{64}$/.test(e.sha256 || '') || !(e.bytes > 0));
  const unknown = es.filter(([, e]) => !['pending', 'ok', 'failed', 'gone', 'skip', 'dead', 'archived'].includes(e.status) || (e.origin !== undefined && !['up', 'down'].includes(e.origin)));
  return { ok: !bad.length && !badRel.length && keys.size === ok.length && !unknown.length, detail: bad.length ? `${bad.length} malformed ok entries, e.g. ${bad[0][0]}` : badRel.length ? `${badRel.length} archived entries lack a capture timestamp (wb), sha256 or size, e.g. ${badRel[0][0]}` : keys.size !== ok.length ? 'two origin URLs share one key' : unknown.length ? `unknown status on ${unknown[0][0]}` : `${es.length} files recorded, ${ok.length} in R2, ${rel.length} released to the Internet Archive` };
});
check('INV-21', 'DECISION-32', 'While copies are served from R2, no public page still says nothing is re-hosted', () => {
  const m = JSON.parse(read('data/pdf-mirror.json')), serving = !!(m._meta && m._meta.base) && Object.values(m.files || {}).some(e => e.status === 'ok');
  if (!serving) return { ok: true, detail: 'not serving from R2 yet — the "nothing is re-hosted" wording is still true' };
  const stale = ['index.html', 'README.md', 'build.js'].filter(f => /nothing is re-hosted|re-hosts no PDFs|never re-hosted/i.test(read(f)));
  return { ok: !stale.length, detail: stale.length ? `still claims nothing is re-hosted: ${stale.join(', ')}` : 'wording updated' };
});
check('INV-22', 'DECISION-32', 'The manifest never records more than 100 GB in R2', () => {
  const m = JSON.parse(read('data/pdf-mirror.json')), by = new Map();
  for (const e of Object.values(m.files || {})) if (e.status === 'ok') by.set(e.key, e.bytes || 0);
  const gb = [...by.values()].reduce((a, b) => a + b, 0) / 1e9;
  return { ok: gb <= 100, detail: `${gb.toFixed(2)} GB recorded of the 100 GB cap (tools/mirror-pdfs.mjs enforces it against the bucket itself)` };
});
check('INV-23', 'DECISION-32', 'A copy is served from R2 (or an Internet Archive snapshot) only when its original link is recorded as down', () => {
  const m = JSON.parse(read('data/pdf-mirror.json')), base = String((m._meta || {}).base || '').replace(/\/$/, '');
  if (!base) return { ok: true, detail: 'no R2 base set — every copy links to its publisher' };
  const byKey = new Map(Object.values(m.files || {}).filter(e => e.status === 'ok').map(e => [e.key, e]));
  const served = copies.filter(c => String(c.u).startsWith(base + '/'));
  const bad = served.filter(c => (byKey.get(String(c.u).slice(base.length + 1)) || {}).origin !== 'down');
  const wbServed = copies.filter(c => /^https:\/\/web\.archive\.org\/web\/\d{14}id_\//.test(String(c.u)));
  const wbBad = wbServed.filter(c => { const [, ts, orig] = String(c.u).split('#')[0].match(/\/web\/(\d{14})id_\/(.*)$/) || []; const e = (m.files || {})[orig] || {}; return e.status !== 'archived' || e.wb !== ts || e.origin !== 'down'; });
  return { ok: !bad.length && !wbBad.length, detail: bad.length ? `${bad.length} copies point at R2 though their original is not down, e.g. ${bad[0].u}` : wbBad.length ? `${wbBad.length} copies point at the Internet Archive though their original is not down, e.g. ${wbBad[0].u}` : `${served.length} of ${copies.length} copies served from R2 and ${wbServed.length} from the Internet Archive (original down); the rest link to the publisher` };
});
check('INV-4', 'DECISION-17', 'Every question ref in every shard resolves to a copy in copies.json', () => {
  const ids = new Set(copies.map(c => cid(c.u)));
  let refs = 0, bad = 0, questions = 0;
  for (const s of SHARDS) {
    // A shard is one file, or (DECISION-23) several numbered parts once it outgrows one.
    const files = shardFiles(s);
    if (!files.length) return { ok: false, detail: `data/questions-${s}*.json missing` };
    for (const f of files) {
      const d = JSON.parse(read(f));
      for (const q of d.questions.concat(d.fragments)) { questions++; for (const [i] of q[1]) { refs++; if (!ids.has(d.ids[i])) bad++; } }
    }
  }
  return { ok: !bad, detail: `${refs} refs across ${questions} questions${bad ? ', ' + bad + ' point at no copy' : ', all resolve'}` };
});

// DECISION-40: Practice and the Optionals tab offer an optional subject's topics. A subject whose questions have no syllabus,
// or a syllabus whose keywords stopped matching what the OCR now reads, would quietly offer no topics or strand most questions.
check('INV-25', 'DECISION-40', 'Every optional subject with questions has a syllabus, every topic id exists, and each subject (40+ questions) gives most of them a topic', () => {
  if (!exists('data/topics.json')) return { ok: false, detail: 'data/topics.json missing' };
  const T = JSON.parse(read('data/topics.json')).papers, ids = new Set();
  const nodes = p => !T[p] ? [] : T[p].nodes || (T[p].same || []).flatMap(nodes);
  for (const p in T) for (const n of nodes(p)) ids.add(n.id);
  const paperOf = new Map(copies.map(c => [cid(c.u), c.p])), by = {};
  let unknown = 0;
  for (const f of shardFiles('optional')) {
    const d = JSON.parse(read(f));
    for (const q of d.questions) {
      const p = paperOf.get(d.ids[q[1][0][0]]), b = by[p] || (by[p] = [0, 0]);
      b[0]++; if (q[2].length) b[1]++;
      unknown += q[2].filter(id => !ids.has(id)).length;
    }
  }
  const noSyl = Object.keys(by).filter(p => !nodes(p).length);
  const low = Object.entries(by).filter(([p, b]) => b[0] >= 40 && b[1] / b[0] < 0.75).map(([p, b]) => `${p} ${Math.round(100 * b[1] / b[0])}%`);
  const cover = Object.entries(by).map(([p, b]) => `${p} ${Math.round(100 * b[1] / b[0])}%`).join(', ');
  return { ok: !noSyl.length && !unknown && !low.length, detail: noSyl.length ? 'no syllabus in data/syllabus-optionals.json for: ' + noSyl.join(', ') : unknown ? `${unknown} topic ids not in topics.json` : low.length ? 'under 75 % with a topic (add keywords): ' + low.join(', ') : cover };
});
check('INV-26', 'DECISION-46', 'Every PYQ subject file named in data/pyq/index.json exists with that hash, every question has a year and text, every paper link is UPSC\'s own, every answer resolves to a copy, and each subject has a static page per year', () => {
  if (!exists('data/pyq/index.json')) return { ok: false, detail: 'data/pyq/index.json missing' };
  const ids = new Set(copies.map(c => cid(c.u))), bad = [];
  let n = 0, answered = 0, pages = 0;
  for (const [k, , , , count, , , ans, v] of JSON.parse(read('data/pyq/index.json')).s) {
    const f = 'data/pyq/' + k + '.json';
    if (!exists(f)) { bad.push(f + ' missing'); continue; }
    const body = read(f), d = JSON.parse(body);
    if (crypto.createHash('sha1').update(body).digest('hex').slice(0, 8) !== v) bad.push(k + ' hash');
    if (d.q.length !== count) bad.push(k + ' count');
    if (d.papers.some(p => !/^https:\/\/(www\.)?upsc\.gov\.in\//.test(p[2]))) bad.push(k + ' paper link not upsc.gov.in');
    if (d.ids.some(id => !ids.has(id))) bad.push(k + ' answer to an unknown copy');
    const years = new Set();
    for (const q of d.q) { n++; years.add(q[0]); if (!(q[0] >= 2000 && String(q[3]).trim())) bad.push(k + ' row without year/text'); if (q[10].length) answered++; }
    if (d.q.filter(q => q[10].length).length !== ans) bad.push(k + ' answered count');
    for (const y of years) if (exists(`pyq/${k}/${y}/index.html`)) pages++; else bad.push(`pyq/${k}/${y}/ missing`);
  }
  return { ok: !bad.length && n > 0, detail: bad.length ? bad.slice(0, 6).join(', ') : `${n} questions, ${answered} with topper answers, ${pages} year pages` };
});
check('INV-18', 'DECISION-28', 'Merging questions never loses an answer: shard refs = question rows counted per copy in copies.json', () => {
  let rows = 0, refs = 0;
  for (const name in DB.toppers) for (const r of DB.toppers[name].copies) rows += r[3];
  for (const f of SHARDS.flatMap(shardFiles)) { const d = JSON.parse(read(f)); for (const q of d.questions.concat(d.fragments)) refs += q[1].length; }
  return { ok: rows === refs, detail: `${refs} refs in the shards, ${rows} question rows in copies.json` };
});

/* ---- credit and honesty ---- */
check('INV-14', 'DECISION-17', 'cid(url) — the browser\'s copy id — is collision-free over every copy', () => {
  const seen = new Map();
  for (const c of copies) { const id = cid(c.u); if (seen.has(id) && seen.get(id) !== c.u) return { ok: false, detail: `${id} is both ${seen.get(id)} and ${c.u}` }; seen.set(id, c.u); }
  return { ok: true, detail: `${seen.size} distinct ids over ${copies.length} copies` };
});
check('INV-15', 'DECISION-27', 'copies.json\'s shardV / shardDV name every part and -deep file and match their bytes — the ?v= the service worker caches by', () => {
  let parts = 0, deeps = 0;
  const sha = f => crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, f))).digest('hex').slice(0, 8);
  for (const s of SHARDS) {
    const files = shardFiles(s), v = (DB.shardV || {})[s], dv = (DB.shardDV || {})[s];
    if (!v || v.length !== files.length) return { ok: false, detail: `${s}: ${files.length} files but shardV has ${v ? v.length : 'none'}` };
    if (!dv || dv.length !== files.length) return { ok: false, detail: `${s}: ${files.length} parts but shardDV has ${dv ? dv.length : 'none'}` };
    for (let i = 0; i < files.length; i++) {
      if (sha(files[i]) !== v[i]) return { ok: false, detail: `${files[i]} hashes to ${sha(files[i])}, copies.json says ${v[i]}` };
      const d = deepFile(files[i]);   // '' in shardDV <=> no -deep file for that part
      if (!d !== !dv[i] || (d && sha(d) !== dv[i])) return { ok: false, detail: `${files[i]}: -deep ${d ? 'hashes to ' + sha(d) : 'missing'}, shardDV says '${dv[i]}'` };
      parts++; if (d) deeps++;
    }
  }
  return { ok: true, detail: `${parts} parts + ${deeps} -deep files, every hash matches` };
});
check('INV-17', 'DECISION-28', 'Every cut question has exactly one rest, keyed by app.js\'s own fnv(paper|full text) — its practice id', () => {
  let cut = 0;
  for (const s of SHARDS) for (const f of shardFiles(s)) {
    const d = JSON.parse(read(f)), df = deepFile(f), tails = new Map(df ? JSON.parse(read(df)).tails : []);
    const rows = d.questions.concat(d.fragments).filter(r => r[5]);
    if (rows.length !== tails.size) return { ok: false, detail: `${f}: ${rows.length} cut rows, ${tails.size} rests` };
    for (const r of rows) {
      const rest = tails.get(r[5]);
      if (rest == null) return { ok: false, detail: `${f}: no rest for key ${r[5]}` };
      // the optional shard holds every subject; build.js keys a row by its own subject, which is its first copy's paper
      const paper = s === 'optional' ? copies.find(c => cid(c.u) === d.ids[r[1][0][0]]).p : { gs1: 'GS1', gs2: 'GS2', gs3: 'GS3', gs4: 'GS4', essay: 'Essay', other: 'Other' }[s];
      if (fnv(paper + '|' + r[0] + rest).toString(36) !== r[5]) return { ok: false, detail: `${f}: key ${r[5]} is not fnv(${paper}|full text)` };
      cut++;
    }
  }
  return { ok: true, detail: `${cut} long questions cut, every rest present and keyed by its practice id` };
});
check('INV-16', 'DECISION-27', 'A shard part carries no build date — its bytes change only when one of its questions does', () => {
  const bad = SHARDS.flatMap(shardFiles).filter(f => /"generated"/.test(read(f).slice(0, 200)));
  return { ok: !bad.length, detail: bad.length ? `${bad[0]} still has a generated stamp` : 'none do' };
});
check('INV-5', 'DECISION-20', 'upsckata.com is credited in README.md (repo-level provenance record only, per DECISION-20)', () => {
  const missing = ['README.md'].filter(f => !exists(f) || !/upsckata/i.test(read(f)));
  return { ok: !missing.length, detail: missing.length ? 'missing from: ' + missing.join(', ') : 'present' };
});
check('INV-6', 'INTENT-6', 'README does not claim optimisations the code does not have', () => {
  const css = read('assets/style.css'), html = read('index.html');
  const NEGATION = /\b(not|never|no |none|absent|without|rejected|claimed|does not|do not|deliberately|instead of|would)\b/i;
  const lines = read('README.md').split('\n').filter(l => !/^\s*>/.test(l) && !NEGATION.test(l));
  const claims = rx => lines.some(l => rx.test(l));
  const lies = [];
  if (claims(/content-visibility/i) && !/content-visibility/.test(css)) lies.push('content-visibility');
  if (claims(/\bprefetch/i) && !/prefetch/.test(html)) lies.push('a prefetch');
  if (claims(/both .{0,20}preload/i) && !/fraunces/i.test(html)) lies.push('both fonts preloaded');
  if (claims(/inverted index|qindex|index\.json|toppers\.json|qmeta|qtext/i)) lies.push('a data file or engine that no longer exists');
  return { ok: !lies.length, detail: lies.length ? 'README claims ' + lies.join(', ') : 'claims match the code' };
});
check('INV-7', 'INTENT-6', 'Nothing we serve links to a file we do not deploy', () => {
  const dep = read('.github/workflows/deploy.yml');
  const excluded = p => new RegExp("--exclude='/?" + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "'").test(dep);
  const broken = [];
  // Excluded from the deploy OR simply not written by this build (a 404 — llms.txt once linked questions-gs1.json
  // for two weeks after that shard was split into parts).
  const dead = p => /^(data|dataset)\//.test(p) && (excluded(p) || !exists(p.replace(/[?#].*$/, '')));
  if (exists('llms.txt')) for (const m of read('llms.txt').matchAll(/https:\/\/topperscopy\.hashin\.me\/([^\s)]+)/g)) if (dead(m[1]) || excluded(m[1])) broken.push('llms.txt -> ' + m[1]);
  for (const m of read('index.html').matchAll(/(?:href|src|contentUrl)="\/?((?:data|dataset)\/[^"]+)"/g)) if (dead(m[1]) || excluded(m[1])) broken.push('index.html -> ' + m[1]);
  return { ok: !broken.length, detail: broken.length ? broken.join(', ') : 'every linked data path is deployed' };
});

check('INV-27', 'DECISION-52', 'No page lives on the sitemap alone: every question page is on a paper hub, every topper, interview and optional-topic page is linked from some page, and index.html links the hubs', () => {
  if (!exists('sitemap-questions.xml')) return { ok: false, detail: 'sitemap-questions.xml missing — run node build.js' };
  const linked = new Set();
  const walk = d => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    if (e.isDirectory()) walk(d + '/' + e.name);
    else if (e.name === 'index.html') for (const m of read(d + '/' + e.name).matchAll(/href="https:\/\/topperscopy\.hashin\.me(\/question\/[^"]+)"/g)) linked.add(m[1]); } };
  walk('paper');
  const loc = f => [...read(f).matchAll(/<loc>https:\/\/topperscopy\.hashin\.me([^<]+)<\/loc>/g)].map(m => m[1]);
  const orphans = loc('sitemap-questions.xml').filter(u => !linked.has(u));
  const home = read('index.html');
  const lost = ['/paper/gs1/', '/paper/essay/'].concat(fs.readdirSync(path.join(ROOT, 'optional')).map(d => '/optional/' + d + '/')).filter(u => !home.includes('href="' + u + '"'));
  const bad = [];
  // every generated page (other than the hubs themselves) must be the target of a link from another generated page
  const all = new Set(), targets = new Set();
  const walk2 = d => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    if (e.isDirectory()) walk2(d + '/' + e.name);
    else if (e.name === 'index.html') { const u = '/' + d + '/'; if (!/^(interviews|paper)\//.test(d) && !/^optional\/[^/]+$/.test(d)) all.add(u); for (const m of read(d + '/' + e.name).matchAll(/href="https:\/\/topperscopy\.hashin\.me(\/[^"#?]+)"/g)) if (m[1] !== u) targets.add(m[1]); } } };
  for (const d of ['topper', 'interview', 'interviews', 'optional', 'paper']) walk2(d);
  for (const f of fs.readdirSync(ROOT).filter(f => /^toppers(-\d+)?\.html$/.test(f))) for (const m of read(f).matchAll(/href="(\/topper\/[^"]+)"/g)) targets.add(m[1]);
  const lonely = [...all].filter(u => !targets.has(u));
  if (lonely.length) bad.push(lonely.length + ' pages no other page links to (e.g. ' + lonely[0] + ')');
  if (orphans.length) bad.push(orphans.length + ' question pages not on any paper hub (e.g. ' + orphans[0] + ')');
  if (lost.length) bad.push('index.html does not link ' + lost.join(', '));
  return { ok: !bad.length, detail: bad.length ? bad.join('; ') : `${loc('sitemap-questions.xml').length} question pages all reachable from a hub; hubs linked from index.html` };
});

check('INV-28', 'DECISION-55', 'data/c/<copy>.json holds exactly that copy\'s rows in the shards, full text, under the hash copies.json names', () => {
  const want = new Map();
  for (const f of SHARDS.flatMap(shardFiles)) {
    const d = JSON.parse(read(f)), tails = new Map(deepFile(f) ? JSON.parse(read(deepFile(f))).tails : []);
    for (const q of d.questions.concat(d.fragments)) for (const [i, page] of q[1]) {
      const id = d.ids[i];
      (want.get(id) || want.set(id, []).get(id)).push(JSON.stringify([q[0] + (tails.get(q[5]) || ''), page, q[3] || '', q[4] || '']));
    }
  }
  const files = fs.readdirSync(path.join(ROOT, 'data/c')).map(f => f.replace(/\.json$/, ''));
  if (files.length !== want.size) return { ok: false, detail: `${files.length} files in data/c/, ${want.size} copies with questions` };
  const bad = files.filter(id => !want.has(id) || JSON.parse(read(`data/c/${id}.json`)).map(r => JSON.stringify(r)).sort().join('\n') !== want.get(id).sort().join('\n'));
  return { ok: !bad.length && /^[0-9a-f]{8}$/.test(DB.copyV || ''), detail: bad.length ? `${bad.length} files differ from the shards, e.g. ${bad[0]}` : `${files.length} files match, copyV ${DB.copyV}` };
});

/* ---- architecture ---- */
check('INV-8', 'DECISION-2', 'No framework or bundler reaches the browser', () => {
  const js = read('assets/app.js');
  const hit = [/\bimport\s+[\w{*]/, /\brequire\s*\(/, /\bfrom\s+['"]react/, /webpack|rollup|esbuild|vite/i].some(r => r.test(js));
  return { ok: !hit, detail: hit ? 'app.js contains module/bundler syntax' : 'plain script' };
});
check('INV-9', 'DECISION-3', 'No blocking third-party script in <head>', () => {
  const head = read('index.html').split('</head>')[0];
  const ext = [...head.matchAll(/<script[^>]*\ssrc=["']([^"']+)["'][^>]*>/g)];
  const bad = ext.filter(m => /^https?:\/\//.test(m[1]) && !(/googletagmanager/.test(m[1]) && /\basync\b/.test(m[0])));
  // GA is injected after `load` + idle (PERF-AUDIT-2026-10-03 F7), so the head should have no external script at all.
  const lazyGa = /addEventListener\('load'[\s\S]*googletagmanager\.com\/gtag\/js/.test(head);
  return { ok: !bad.length && lazyGa, detail: bad.length ? 'blocking: ' + bad[0][1] : !lazyGa ? 'gtag.js is no longer loaded after the load event' : `${ext.length} external head script(s); gtag.js loads after load + idle` };
});
check('INV-29', 'DECISION-58', 'Static pages carry the Analytics tag and send a page view; only the live host loads gtag.js', () => {
  // one page per template: pageShell() (hubs, toppers, questions, interviews) and the toppers.html index
  const guard = "if (location.hostname === 'topperscopy.hashin.me') addEventListener('load'";
  const bad = ['index.html', 'toppers.html', 'paper/gs1/index.html', 'interviews/index.html'].filter(f => {
    const s = read(f);
    return !s.includes(guard) || (f !== 'index.html' && !s.includes("gtag('event', 'page_view')"));
  });
  return { ok: !bad.length, detail: bad.length ? 'tag or live-host guard missing: ' + bad.join(', ') : 'both templates tagged; localhost loads nothing' };
});
check('INV-10', 'DECISION-4', 'Every generated path is gitignored and untracked', () => {
  const ig = read('.gitignore');
  const notIgnored = GENERATED.filter(g => !ig.split('\n').includes(g));
  if (notIgnored.length) return { ok: false, detail: 'not in .gitignore: ' + notIgnored.join(' ') };
  let tracked = '';
  try { tracked = execFileSync('git', ['ls-files', '--', ...GENERATED.map(g => g.replace(/^\//, ''))], { cwd: ROOT, encoding: 'utf8' }).trim(); }
  catch { return { ok: true, detail: `${GENERATED.length} paths ignored (git unavailable — tracking not checked)` }; }
  return { ok: !tracked, detail: tracked ? 'TRACKED: ' + tracked.split('\n').join(' ') : `${GENERATED.length} paths ignored, none tracked` };
});
check('INV-11', 'DECISION-8', 'tools/, the maintainer scripts, docs/, .claude/ and the source-only data files are excluded from the deployed site', () => {
  const dep = read('.github/workflows/deploy.yml');
  const missing = ['/tools', '/update-hero.mjs', '/find-new-sources.mjs', '/docs', '/.claude', 'data/questions.csv', 'data/optionals.json', 'data/link-copies.json', 'data/interviews.json', 'data/syllabus-optionals.json'].filter(p => !dep.includes(`--exclude='${p}'`));
  return { ok: !missing.length, detail: missing.length ? 'deploy.yml would publish: ' + missing.join(', ') : 'excluded' };
});
check('INV-12', 'INTENT-3', '#resultmeta is a live region', () => {
  const m = read('index.html').match(/<p[^>]*id="resultmeta"[^>]*>/);
  return { ok: !!(m && /aria-live/.test(m[0])), detail: m ? m[0] : 'element not found' };
});
check('INV-13', 'DECISION-19', 'Every interview in interview-list.json has its own data/iv/<id>.json transcript', () => {
  if (!exists('data/interview-list.json')) return { ok: false, detail: 'data/interview-list.json missing' };
  const L = JSON.parse(read('data/interview-list.json'));
  const ci = L.cols.indexOf('i');   // rows, with the column names once (R11)
  L.interviews = L.interviews.map(r => ({ i: r[ci] }));
  const bad = L.interviews.filter(x => !/^[A-Za-z0-9_-]+$/.test(x.i) || !exists(`data/iv/${x.i}.json`) || typeof JSON.parse(read(`data/iv/${x.i}.json`)) !== 'string');
  return { ok: !bad.length, detail: bad.length ? `${bad.length}/${L.interviews.length} have no matching text, e.g. ${bad[0].i}` : `${L.interviews.length}/${L.interviews.length} resolve` };
});

check('INV-30', 'DECISION-66', 'data/practice-<paper>.json lists exactly the shard\'s standalone questions, each under its practice id, with the hash copies.json names', () => {
  let n = 0;
  for (const s of SHARDS) {
    const f = `data/practice-${s}.json`;
    if (!exists(f)) return { ok: false, detail: `${f} is missing` };
    const raw = read(f), ix = JSON.parse(raw);
    if (crypto.createHash('sha1').update(raw).digest('hex').slice(0, 8) !== (DB.practiceV || {})[s]) return { ok: false, detail: `${f}: hash differs from copies.json.practiceV` };
    const want = [];
    for (const pf of shardFiles(s)) {
      const d = JSON.parse(read(pf)), tails = new Map(deepFile(pf) ? JSON.parse(read(deepFile(pf))).tails : []);
      for (const r of d.questions) {
        const paper = s === 'optional' ? copies.find(c => cid(c.u) === d.ids[r[1][0][0]]).p : { gs1: 'GS1', gs2: 'GS2', gs3: 'GS3', gs4: 'GS4', essay: 'Essay', other: 'Other' }[s];
        want.push(fnv(paper + '|' + r[0] + (tails.get(r[5]) || '')).toString(36) + '|' + r[1].map(x => d.ids[x[0]] + ':' + x[1]).sort().join(',') + '|' + (r[2] || []).join(',') + '|' + (r[3] || '') + '|' + (r[4] || ''));
      }
    }
    const got = ix.q.map(r => r[0] + '|' + r[1].map(x => ix.ids[x[0]] + ':' + x[1]).sort().join(',') + '|' + r[2].join(',') + '|' + r[3] + '|' + r[4]);
    if (want.length !== got.length || want.sort().join('\n') !== got.sort().join('\n')) return { ok: false, detail: `${f}: ${got.length} rows against ${want.length} questions in the shard, or a row differs` };
    n += got.length;
  }
  return { ok: true, detail: `${n} questions in ${SHARDS.length} practice indexes, every id, ref, topic, marks and words equal the shards'` };
});
check('INV-31', 'DECISION-67', 'data/boot.json is copies.json with each URL swapped for its copy id and host, and data/urls.json holds exactly those URLs under the hash boot.json names', () => {
  const B = JSON.parse(read('data/boot.json')), urls = JSON.parse(read('data/urls.json'));
  const rest = o => JSON.stringify({ ...o, toppers: undefined, hosts: undefined, urlsV: undefined });
  if (rest(B) !== rest(DB)) return { ok: false, detail: 'boot.json differs from copies.json outside the copies (stats, hashes, part counts)' };
  if (Object.keys(B.toppers).join('\n') !== Object.keys(DB.toppers).join('\n')) return { ok: false, detail: 'the toppers differ in number or order' };
  const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return 'unknown'; } };
  let n = 0;
  for (const name in DB.toppers) {
    const a = DB.toppers[name], b = B.toppers[name];
    if (JSON.stringify({ ...a, copies: 0 }) !== JSON.stringify({ ...b, copies: 0 })) return { ok: false, detail: `${name}: topper fields differ` };
    if (a.copies.length !== b.copies.length) return { ok: false, detail: `${name}: ${a.copies.length} copies against ${b.copies.length}` };
    for (let i = 0; i < a.copies.length; i++, n++) {
      const r = a.copies[i], x = b.copies[i];
      if (/^https?:/.test(String(x[2]))) return { ok: false, detail: `${name}: boot.json still carries a URL` };
      if (x[2] !== cid(r[2]) || x[6] !== B.hosts.indexOf(host(r[2])) || x[0] !== r[0] || x[1] !== r[1] || x[3] !== r[3] || x[4] !== r[4] || x[5] !== (r[5] || '')) return { ok: false, detail: `${name}: copy ${i} (${r[2].slice(0, 60)}) differs` };
    }
  }
  const want = copies.map(c => c.u).sort();
  if (want.join('\n') !== urls.join('\n')) return { ok: false, detail: `urls.json holds ${urls.length} URLs, the copies have ${want.length} — or they differ` };
  if (crypto.createHash('sha1').update(read('data/urls.json')).digest('hex').slice(0, 8) !== B.urlsV) return { ok: false, detail: 'urls.json hash differs from boot.json.urlsV' };
  return { ok: true, detail: `${n} copies, ${urls.length} URLs, ${B.hosts.length} hosts; every row, cid and host equals copies.json's` };
});
check('INV-24', 'DECISION-33', 'the search index holds exactly the words of every question, and each number points at that question in its part', () => {
  const head = JSON.parse(read('data/ix-head.json'));
  const toks = t => t.toLowerCase().replace(/(^|[^\p{L}\p{M}\p{N}])\p{L}\.(?=\p{L}\.|\s)/gu, '$1 ').match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  const want = new Map(), tables = new Map();   // token -> number of questions, from the shard text itself; paper -> its table
  let n = 0;
  for (const [paper, i, first] of head.parts) {
    const files = shardFiles(paper), f = files[i];
    if (first !== n) return { ok: false, detail: `${f} starts at ${first}, expected ${n}` };
    const d = JSON.parse(read(f)), deep = deepFile(f);
    const tails = new Map(deep ? JSON.parse(read(deep)).tails : []);
    if (!tables.has(paper)) {
      const t = JSON.parse(read(`data/ix/rows_${paper}.json`));
      if (t.b !== head.b || t.first !== n) return { ok: false, detail: `ix/rows_${paper}.json is build ${t.b} from ${t.first}, head is ${head.b} at ${n}` };
      tables.set(paper, t);
    }
    const t = tables.get(paper);
    for (const row of d.questions.concat(d.fragments)) {
      const ids = row[1].map(r => d.ids[r[0]]).sort().join(), got = (t.rows[n - t.first] || []).map(ci => t.ids[ci]).sort().join();
      if (ids !== got) return { ok: false, detail: `question ${n} in ${f}: ix/rows_${paper}.json disagrees with the part` };
      for (const tok of new Set(toks(row[0] + (row[5] ? tails.get(row[5]) || '' : '')))) want.set(tok, (want.get(tok) || 0) + 1);
      n++;
    }
  }
  const inTables = [...tables.values()].reduce((a, t) => a + t.rows.length, 0);
  if (n !== head.n || n !== inTables) return { ok: false, detail: `${n} questions in parts, ${inTables} in the tables, ${head.n} in the head` };
  let postings = 0, nToks = 0;
  for (const key of head.keys) {
    const b = JSON.parse(read(`data/ix/${key}.json`));
    if (b.b !== head.b) return { ok: false, detail: `ix/${key}.json is build ${b.b}, head is ${head.b}` };
    for (const [t, gaps] of Object.entries(b.t)) {
      // the file the app asks for: a term of 3+ letters in a split two-letter family reads its three-letter file (R11, DECISION-33 amendment)
      const k2 = t.slice(0, 2).replace(/[^a-z0-9]/g, c => '_' + c.charCodeAt(0).toString(16)), k3 = t.slice(0, 3).replace(/[^a-z0-9]/g, c => '_' + c.charCodeAt(0).toString(16));
      const home = (head.split || []).includes(k2) && t.length > 2 ? k3 : k2;
      if (home !== key) return { ok: false, detail: `"${t}" is in ix/${key}.json, the app looks for it in ix/${home}.json` };
      if (want.get(t) !== gaps.length) return { ok: false, detail: `"${t}": ${gaps.length} in the index, ${want.get(t) || 0} in the text` };
      postings += gaps.length; nToks++;
    }
  }
  if (nToks !== want.size) return { ok: false, detail: `${nToks} tokens in the index, ${want.size} in the text` };
  return { ok: true, detail: `${n} questions, ${nToks} tokens, ${postings} postings, ${head.keys.length} buckets, ${tables.size} tables, build ${head.b}` };
});

/* ---- budgets ---- */
for (const [name, b] of Object.entries(BUDGETS)) {
  check('BUDGET ' + name, 'INTENT-2', `${name} within ${b.ceiling} KB gzip`, () => {
    if (b.shard) {
      // The client fetches all of a paper's parts together, but as separate parallel
      // requests, so the ceiling applies to the LARGEST single part, not their sum.
      const files = shardFiles(b.shard);
      if (!files.length) return { ok: false, detail: `no questions-${b.shard}*.json found` };
      const sizes = files.map(f => [f, gzKb(f)]);
      const max = sizes.reduce((m, s) => (s[1] > m[1] ? s : m), sizes[0]);
      const label = files.length > 1 ? `${files.length} parts, largest ${max[0]}` : max[0];
      return { ok: max[1] <= b.ceiling, detail: `${label} at ${max[1].toFixed(1)} KB` + (b.why ? ' — ' + b.why : '') };
    }
    if (b.deepPart) {
      const sizes = SHARDS.flatMap(shardFiles).map(deepFile).filter(Boolean).map(f => [f, gzKb(f)]);
      const max = sizes.reduce((m, x) => (x[1] > m[1] ? x : m), ['none', 0]);
      return { ok: max[1] <= b.ceiling, detail: `${sizes.length} files, largest ${max[0]} at ${max[1].toFixed(1)} KB` + (b.why ? ' — ' + b.why : '') };
    }
    if (b.practiceFile) {
      const sizes = fs.readdirSync(path.join(ROOT, 'data')).filter(f => /^practice-.*\.json$/.test(f)).map(f => [f, gzKb('data/' + f)]);
      const max = sizes.reduce((m, x) => (x[1] > m[1] ? x : m), ['none', 0]);
      return { ok: max[1] <= b.ceiling, detail: `${sizes.length} files, largest ${max[0]} at ${max[1].toFixed(1)} KB — ${b.why}` };
    }
    if (b.pyqFile) {
      const sizes = fs.readdirSync(path.join(ROOT, 'data/pyq')).map(f => [f, gzKb('data/pyq/' + f)]);
      const max = sizes.reduce((m, x) => (x[1] > m[1] ? x : m), ['none', 0]);
      return { ok: max[1] <= b.ceiling, detail: `${sizes.length} files, largest ${max[0]} at ${max[1].toFixed(1)} KB — ${b.why}` };
    }
    if (b.copyFile) {
      const sizes = fs.readdirSync(path.join(ROOT, 'data/c')).map(f => [f, gzKb('data/c/' + f)]).sort((a, z) => z[1] - a[1]);
      return { ok: sizes[0][1] <= b.ceiling, detail: `${sizes.length} files, largest ${sizes[0][0]} at ${sizes[0][1].toFixed(1)} KB — ${b.why}` };
    }
    if (b.ixBucket || b.ixRows) {
      const sizes = fs.readdirSync(path.join(ROOT, 'data/ix')).filter(f => f.startsWith('rows_') === !!b.ixRows).map(f => [f, gzKb('data/ix/' + f)]);
      const max = sizes.reduce((m, x) => (x[1] > m[1] ? x : m), ['none', 0]);
      return { ok: max[1] <= b.ceiling, detail: `${sizes.length} files, largest ${max[0]} at ${max[1].toFixed(1)} KB — ${b.why}` };
    }
    const missing = b.files.filter(f => !exists(f));
    if (missing.length) return { ok: false, detail: 'missing: ' + missing.join(', ') };
    const kb = b.files.reduce((s, f) => s + gzKb(f), 0);
    return { ok: kb <= b.ceiling, detail: `${kb.toFixed(1)} KB` + (b.why ? ' — ' + b.why : '') };
  });
}

check('BUDGET interview text', 'INTENT-2', `every data/iv/<id>.json within ${INTERVIEW_TEXT_CEILING} KB gzip`, () => {
  const dir = path.join(ROOT, 'data/iv');
  if (!fs.existsSync(dir)) return { ok: false, detail: 'no data/iv/ found' };
  const files = fs.readdirSync(dir);
  let max = ['', 0];
  for (const f of files) { const kb = gzKb('data/iv/' + f); if (kb > max[1]) max = [f, kb]; }
  return { ok: max[1] <= INTERVIEW_TEXT_CEILING, detail: `${files.length} files, largest ${max[0]} at ${max[1].toFixed(1)} KB — fetched one at a time, only when that transcript is opened` };
});

/* ---- report ---- */
const failed = results.filter(r => !r.ok);
console.log("Topper's Copy by Hashin — invariant check\n");
for (const r of results) console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.id.padEnd(16)} ${r.title}\n       ${r.cites.padEnd(12)} ${r.detail}`);
console.log(`\n${results.length - failed.length}/${results.length} passing`);
if (failed.length) { console.log('FAILED: ' + failed.map(r => r.id).join(', ')); process.exit(1); }
