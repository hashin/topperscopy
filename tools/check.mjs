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
import { fixNumbers, isWhite } from './fix-pdf.mjs';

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
  // DECISION-64/65 (2026-12-14, Hashin): deploys minify app.js, so the limit that matters is the minified wire size. The readable source
  // gets a loose cap (30 -> 36 KB) and the minified copy a real one (21 KB; 18.8 KB when measured). Raising the 30 KB source cap to fit R7
  // is this, not a second-guess of DECISION-2: the shipped bytes still have a ceiling.
  'app.js': { ceiling: 36, files: ['assets/app.js'], why: 'DECISION-2: no framework, no bundler; growth here means machinery crept back' },
  'app.js minified': { ceiling: 21, files: ['assets/app.js'], minify: true, why: 'what visitors download (terser -c -m, as tools/minify-site.sh); skipped where terser cannot be fetched' },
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
  'index bucket': { ceiling: 36, files: [], ixBucket: true, why: 'largest data/ix/<two or three letters>.json — one per query term; build.js cuts a two-letter bucket over 30 KB (R11)' },
  // A -deep file is fetched on its own (two papers at a time), so the ceiling is per file, like the part budgets.
  // data/cu/<copy>.json (DECISION-55): what one card waits for. Median ~1.7 KB; the ceiling is for the longest booklet.
  'copy file': { ceiling: 60, files: [], copyFile: true, why: 'largest data/cu/<copyId>.json — one per card shown' },
  'deep part': { ceiling: 160, files: [], deepPart: true, why: 'largest single questions-*-deep.json (GS4 case studies)' },
  // DECISION-46, measured 2026-12-02: pyq.js 5.4 KB; largest subject file ~93 KB (Civil Engineering — long numericals). Neither is
  // part of boot: pyq.js loads when the PYQs tab or Practice's "UPSC papers" is first used, then one subject file at a time.
  'practice index': { ceiling: 220, files: [], practiceIdx: true, why: 'largest data/practice-<paper>.json — what Practice waits on for its first question (DECISION-66)' },
  'pyq.js': { ceiling: 8, files: ['assets/pyq.js'], why: 'the PYQs tab + Practice from UPSC papers, fetched on first use only (DECISION-46)' },
  'pyq subject': { ceiling: 110, files: [], pyqFile: true, why: 'largest data/pyq/<subject>.json — the one file a PYQ view or practice question waits on' },
  'interview list': { ceiling: 220, files: ['data/interview-rows.json'], why: 'lazy-loaded only when the Interviews tab opens — never part of boot (INTENT-2)' }
};
// Every path build.js writes. Must be gitignored and never tracked (DECISION-4).
const GENERATED = ['/data/copies.json', '/data/boot.json', '/data/urls.json', '/data/questions-*.json', '/data/topics.json', '/data/interview-list.json', '/data/interview-rows.json', '/data/iv/', '/data/ix/', '/data/ix-head.json', '/data/cu/',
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
  // tools/blank-pages.mjs names a copy's question file with the same id
  const tool = new Function(read('tools/blank-pages.mjs').match(/function cid\(u\) \{[\s\S]*?\n\}\n/)[0] + '; return cid;')();
  for (const c of copies) { if (tool(c.u) !== cid(c.u)) return { ok: false, detail: 'tools/blank-pages.mjs cid() disagrees on ' + c.u };
    const id = cid(c.u); if (seen.has(id) && seen.get(id) !== c.u) return { ok: false, detail: `${id} is both ${seen.get(id)} and ${c.u}` }; seen.set(id, c.u); }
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
  const unlinked = fs.readdirSync(path.join(ROOT, 'source')).map(d => '/source/' + d + '/').filter(u => !home.includes('href="' + u + '"'));
  if (unlinked.length) bad.push('index.html does not link ' + unlinked.join(', '));
  for (const f of fs.readdirSync(ROOT).filter(f => /^toppers(-\d+)?\.html$/.test(f))) for (const m of read(f).matchAll(/href="(\/topper\/[^"]+)"/g)) targets.add(m[1]);
  const lonely = [...all].filter(u => !targets.has(u));
  if (lonely.length) bad.push(lonely.length + ' pages no other page links to (e.g. ' + lonely[0] + ')');
  if (orphans.length) bad.push(orphans.length + ' question pages not on any paper hub (e.g. ' + orphans[0] + ')');
  if (lost.length) bad.push('index.html does not link ' + lost.join(', '));
  return { ok: !bad.length, detail: bad.length ? bad.join('; ') : `${loc('sitemap-questions.xml').length} question pages all reachable from a hub; hubs linked from index.html` };
});

check('INV-28', 'DECISION-55', 'data/cu/<copy>.json holds exactly that copy\'s rows in the shards, full text, under the hash copies.json names', () => {
  const want = new Map(), paperOf = new Map(copies.map(c => [cid(c.u), c.p]));
  const shardPaper = n => ({ essay: 'Essay', other: 'Other' })[n] || n.toUpperCase();
  for (const f of SHARDS.flatMap(shardFiles)) {
    const d = JSON.parse(read(f)), tails = new Map(deepFile(f) ? JSON.parse(read(deepFile(f))).tails : []);
    for (const q of d.questions.concat(d.fragments)) for (const [i, page] of q[1]) {
      const id = d.ids[i], own = paperOf.get(id);   // DECISION-76: a row names its paper when it is not the copy's
      (want.get(id) || want.set(id, []).get(id)).push(JSON.stringify([q[0] + (tails.get(q[5]) || ''), page, q[3] || '', q[4] || ''].concat(/^questions-optional/.test(f.split('/').pop()) || shardPaper(d.paper) === own ? [] : shardPaper(d.paper))));
    }
  }
  const files = fs.readdirSync(path.join(ROOT, 'data/cu')).map(f => f.replace(/\.json$/, ''));
  if (files.length !== copies.length) return { ok: false, detail: `${files.length} files in data/cu/, ${copies.length} copies` };
  const bad = files.filter(id => JSON.parse(read(`data/cu/${id}.json`))[1].map(r => JSON.stringify(r)).sort().join('\n') !== (want.get(id) || []).sort().join('\n'));
  return { ok: !bad.length && /^[0-9a-f]{8}$/.test(DB.copyV || ''), detail: bad.length ? `${bad.length} files differ from the shards, e.g. ${bad[0]}` : `${files.length} files match, copyV ${DB.copyV}` };
});

check('INV-30', 'DECISION-65', 'boot.json is copies.json with each URL replaced by its cid; urls.json and every data/cu/ file give back the same URL', () => {
  const B = JSON.parse(read('data/boot.json')), U = JSON.parse(read('data/urls.json'));
  const names = Object.keys(DB.toppers);
  if (names.length !== Object.keys(B.toppers).length) return { ok: false, detail: 'boot.json and copies.json list different toppers' };
  let n = 0;
  for (const name of names) {
    const a = DB.toppers[name], b = B.toppers[name];
    if (!b || a.copies.length !== b.copies.length) return { ok: false, detail: `${name}: copy counts differ` };
    for (let i = 0; i < a.copies.length; i++) {
      const [p, src, url, q, link, note] = a.copies[i], r = b.copies[i], id = cid(url), dead = /^https?:\/\/cdn\.visionias\.in\//.test(url) ? 1 : 0;
      if (r[0] !== p || r[1] !== src || r[2] !== id || r[3] !== q || r[4] !== link || (r[5] || '') !== (note || '') || r[6] !== dead) return { ok: false, detail: `${name} copy ${i}: boot row ${JSON.stringify(r)} does not match ${url}` };
      if (U[id] !== url) return { ok: false, detail: `urls.json[${id}] is not ${url}` };
      if (exists(`data/cu/${id}.json`) && JSON.parse(read(`data/cu/${id}.json`))[0] !== url) return { ok: false, detail: `data/cu/${id}.json names another URL` };
      n++;
    }
  }
  const ok = Object.keys(U).length === n && B.copyV === DB.copyV && /^[0-9a-f]{8}$/.test(B.urlsV || '');
  return { ok, detail: ok ? `${n} copies, urlsV ${B.urlsV}` : `${Object.keys(U).length} urls for ${n} copies, urlsV ${B.urlsV}` };
});

check('INV-31', 'DECISION-66', 'Every data/practice-<paper>.json question points at a data/cu/ row whose text hashes to its practice id, and lists exactly the shard\'s answered questions and answering copies', () => {
  const byId = new Map(copies.map(c => [cid(c.u), c])), V = DB.practiceV || {};
  let n = 0;
  for (const name of SHARDS) {
    if (!exists(`data/practice-${name}.json`)) return { ok: false, detail: `data/practice-${name}.json missing` };
    const P = JSON.parse(read(`data/practice-${name}.json`));
    if (crypto.createHash('sha1').update(read(`data/practice-${name}.json`)).digest('hex').slice(0, 8) !== V[name]) return { ok: false, detail: `practiceV[${name}] is not the file's hash` };
    // flagged refs (third element 1) are not answers, so they and the questions with nothing else stay out (DECISION-68, 69)
    const want = shardFiles(name).flatMap(f => { const d = JSON.parse(read(f)); return d.questions.map(q => q[1].filter(r => r[2] !== 1).map(r => d.ids[r[0]] + '|' + r[1]).sort().join()); }).filter(Boolean).sort();
    const got = P.q.map(q => q[1].map(r => P.ids[r[0]] + '|' + r[1]).sort().join()).sort();
    if (JSON.stringify(got) !== JSON.stringify(want)) return { ok: false, detail: `${name}: ${got.length} practice rows against ${want.length} answered questions in the shard, or their copies differ` };
    const cache = new Map();
    for (const [id, refs, , , , row] of P.q) {
      const c = byId.get(P.ids[refs[0][0]]); if (!c) return { ok: false, detail: `${name}: unknown copy` };
      const rows = cache.get(c.u) || cache.set(c.u, JSON.parse(read(`data/cu/${P.ids[refs[0][0]]}.json`))[1]).get(c.u);
      const r = rows[row];
      if (!r || fnv((name === 'optional' ? c.p : name === 'other' ? 'Other' : name.replace('gs', 'GS').replace('essay', 'Essay')) + '|' + r[0]) !== id) return { ok: false, detail: `${name}: row ${row} of ${c.u} does not hash to ${id}` };
      n++;
    }
  }
  return { ok: true, detail: `${n} practice rows in ${SHARDS.length} files resolve` };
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
check('INV-32', 'DECISION-69', 'A ref on a question-paper or blank page is flagged, so Practice does not count it as an answer', () => {
  let flagged = 0, seenBlank = 0; const bad = [];
  // the pages data/blank-pages.json calls blank, under every id the copy can be served as
  const blank = new Set(), mirror = exists('data/pdf-mirror.json') ? JSON.parse(read('data/pdf-mirror.json')) : {};
  const base = String((mirror._meta || {}).base || '').replace(/\/$/, '');
  for (const [u, e] of Object.entries(exists('data/blank-pages.json') ? JSON.parse(read('data/blank-pages.json')) : {})) {
    const f = (mirror.files || {})[u] || {};
    const served = [u, f.key && base + '/' + f.key, f.wb && 'https://web.archive.org/web/' + f.wb + 'id_/' + u].filter(Boolean);
    if (u !== '_note') for (const p of e.blank || []) for (const s of served) blank.add(cid(s) + '|' + p);
  }
  const on = new Map(), per = [];   // counted over every paper: one page's questions may be filed under different ones (DECISION-76)
  for (const name of SHARDS) {
    const all = shardFiles(name).flatMap(f => { const d = JSON.parse(read(f)); return d.questions.map(q => q[1].map(r => ({ k: d.ids[r[0]] + '|' + r[1], page: r[1], flag: r[2] === 1 }))); });
    // the optional shard mixes subjects, but a copy has one subject, so (copy, page) is still unique
    for (const refs of all) for (const k of new Set(refs.map(r => r.k))) on.set(k, (on.get(k) || 0) + 1);
    per.push([name, all]);
  }
  for (const [name, all] of per) {
    const limit = name === 'essay' ? 2 : 3;
    for (const refs of all) for (const r of refs) { if (r.flag) flagged++; if (blank.has(r.k)) seenBlank++; if (r.flag !== (r.page > 0 && (on.get(r.k) >= limit || blank.has(r.k)))) bad.push(name + ' ' + r.k); }
  }
  const app = read('assets/app.js').includes('return !r.listed;');
  return { ok: !bad.length && app && flagged > 0 && (!blank.size || seenBlank > 0), detail: bad.length ? `${bad.length} refs flagged wrongly, e.g. ${bad[0]}` : !app ? 'Practice no longer skips flagged refs' : `${flagged} refs flagged, ${seenBlank} of them on blank pages` };
});
check('INV-35', 'DECISION-77', 'A downloaded PDF gets its split numbers joined before it is rendered, nothing else in it changes, and a white page never goes to Gemini', () => {
  const pdf = t => { const z = zlib.deflateSync(Buffer.from(t)); return Buffer.concat([Buffer.from(`%PDF-1.3\n1 0 obj\n<< /Length ${z.length} >>\nstream\n`), z, Buffer.from('\nendstream\nendobj\n')]); };
  const bad = pdf('q\n595 0 0 840 0 -4.324046 e-05\ncm\n/Im1 Do\nQ\n'), good = pdf('q\n595 0 0 840 0 -4.324046e-05\ncm\n/Im1 Do\nQ\n');
  const size = bad.length, before = Buffer.from(good);
  const joined = fixNumbers(bad) === 1 && bad.length === size && zlib.inflateSync(bad.subarray(bad.indexOf('stream\n') + 7)).toString() === 'q\n595 0 0 840 0 0\ncm\n/Im1 Do\nQ\n';
  const kept = fixNumbers(good) === 0 && good.equals(before);
  // packed data may itself end in a newline byte, which is not the line break before "endstream" (70 pages were missed that way)
  let odd = null;
  for (let i = 1; i < 5000 && !odd; i++) { const t = `q\n595 0 0 840 0 -4.324046 e-05\ncm\n/Im${i} Do\nQ\n${' '.repeat(i % 8)}`, z = zlib.deflateSync(Buffer.from(t)); if (z[z.length - 1] === 10 || z[z.length - 1] === 13) odd = pdf(t); }
  const tail = !!odd && fixNumbers(odd) === 1;
  const png = (w, h, bytes) => { const b = Buffer.alloc(bytes); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };   // sizes measured with pdftoppm
  const white = isWhite(png(1240, 667, 3430)) && isWhite(png(1819, 2573, 19244)) && !isWhite(png(1240, 667, 8704)) && !isWhite(png(1819, 2573, 25383)) && /isWhite\(/.test(read('ocr-pipeline.mjs').replace(/import[^\n]*/g, ''));
  const used = ['ocr-pipeline.mjs', 'tools/blank-pages.mjs'].filter(f => !/fixNumbers\(/.test(read(f).replace(/import[^\n]*/g, '')));
  return { ok: joined && kept && tail && white && !used.length, detail: !tail ? 'a stream whose packed data ends in a newline byte is not repaired' : !white ? 'a white page can reach Gemini' : !joined ? 'the split number is not repaired' : !kept ? 'a sound file was changed' : used.length ? used.join(', ') + ' renders without it' : 'repaired in place; a sound file stays byte-identical' };
});
check('INV-34', 'DECISION-76', 'Only a GS copy holds a question of another paper, that paper is a GS one, and the ledger names GS papers only', () => {
  const GS = ['GS1', 'GS2', 'GS3', 'GS4'], led = exists('data/question-papers.json') ? JSON.parse(read('data/question-papers.json')) : {};
  const bad = Object.entries(led).filter(([k, p]) => k !== '_note' && !GS.includes(p)).map(([k, p]) => `ledger: ${k} = ${p}`);
  let rows = 0; const held = new Set();
  for (const c of copies) for (const r of JSON.parse(read(`data/cu/${cid(c.u)}.json`))[1]) if (r[4]) {
    rows++; held.add(c.u);
    if (!GS.includes(c.p) || !GS.includes(r[4]) || r[4] === c.p) bad.push(`${c.p} copy ${c.u} holds a ${r[4]} question`);
  }
  return { ok: !bad.length, detail: bad.length ? `${bad.length} wrong, e.g. ${bad[0]}` : `${rows} answers in ${held.size} copies are filed under another paper than the copy` };
});
check('INV-33', 'DECISION-73', 'A page fix only moves a question forward (up to 3 pages), and the built copy shows it on the new page', () => {
  const ledger = exists('data/page-fixes.json') ? JSON.parse(read('data/page-fixes.json')) : {};
  const keyOf = new Function(read('build.js').match(/function qKey\([\s\S]*?\n\}\n/)[0] + 'return qKey;')();
  const moved = exists('data/visionias-urls.json') ? JSON.parse(read('data/visionias-urls.json')) : {}, mirror = exists('data/pdf-mirror.json') ? JSON.parse(read('data/pdf-mirror.json')) : {};
  const base = String((mirror._meta || {}).base || '').replace(/\/$/, '');
  let moves = 0, seen = 0; const bad = [];
  for (const [u, e] of Object.entries(ledger)) {
    if (u === '_note' || !e.moves) continue;
    const n = moved[u] || u, f = (mirror.files || {})[n] || {};
    const file = [n, f.key && base + '/' + f.key, f.wb && 'https://web.archive.org/web/' + f.wb + 'id_/' + n].filter(Boolean).map(s => 'data/cu/' + cid(s) + '.json').find(exists);
    const rows = file ? JSON.parse(read(file))[1] : [];
    for (const [from, to, key] of e.moves) {
      moves++;
      if (!(to > from && to <= from + 3)) bad.push(`${u} p.${from} -> ${to}`);
      // the built text is the merged wording, so not every move can be found again by its key
      const hit = rows.filter(r => keyOf(r[0]) === key);
      if (!hit.length) continue;
      seen++;
      if (!hit.some(r => r[1] === to)) bad.push(`${u} still at p.${hit[0][1]}, ledger says ${to}`);
    }
  }
  return { ok: !bad.length && (!moves || seen > 0), detail: bad.length ? `${bad.length} wrong, e.g. ${bad[0]}` : `${moves} moves in the ledger, ${seen} found in the built copies` };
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
check('INV-11', 'DECISION-8', 'tools/ and the source-only data files are excluded from the deployed site', () => {
  const dep = read('.github/workflows/deploy.yml');
  const missing = ['/tools', 'data/questions.csv', 'data/optionals.json', 'data/link-copies.json', 'data/interviews.json', 'data/syllabus-optionals.json', '/update-hero.mjs', '/find-new-sources.mjs', '/docs', '/.claude', 'data/blank-pages.json', 'data/page-fixes.json'].filter(p => !dep.includes(`--exclude='${p}'`));
  return { ok: !missing.length, detail: missing.length ? 'deploy.yml would publish: ' + missing.join(', ') : 'excluded' };
});
check('INV-12', 'INTENT-3', '#resultmeta is a live region', () => {
  const m = read('index.html').match(/<p[^>]*id="resultmeta"[^>]*>/);
  return { ok: !!(m && /aria-live/.test(m[0])), detail: m ? m[0] : 'element not found' };
});
check('INV-13', 'DECISION-19', 'Every interview in interview-list.json has its own data/iv/<id>.json transcript', () => {
  if (!exists('data/interview-list.json')) return { ok: false, detail: 'data/interview-list.json missing' };
  const L = JSON.parse(read('data/interview-list.json'));
  const bad = L.interviews.filter(x => !/^[A-Za-z0-9_-]+$/.test(x.i) || !exists(`data/iv/${x.i}.json`) || typeof JSON.parse(read(`data/iv/${x.i}.json`)) !== 'string');
  const P = JSON.parse(read('data/interview-rows.json'));   // the packed copy the app reads must say the same thing
  const same = P.rows.length === L.interviews.length && P.rows.every((r, k) => P.cols.every((c, j) => JSON.stringify(r[j] ?? null) === JSON.stringify(L.interviews[k][c] ?? null)));
  if (!same) return { ok: false, detail: 'data/interview-rows.json disagrees with interview-list.json' };
  return { ok: !bad.length, detail: bad.length ? `${bad.length}/${L.interviews.length} have no matching text, e.g. ${bad[0].i}` : `${L.interviews.length}/${L.interviews.length} resolve` };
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
  const key2 = (t, n) => t.slice(0, n || 2).replace(/[^a-z0-9]/g, ch => '_' + ch.charCodeAt(0).toString(16));
  let postings = 0, nToks = 0;
  for (const key of head.keys) {
    const b = JSON.parse(read(`data/ix/${key}.json`));
    if (b.b !== head.b) return { ok: false, detail: `ix/${key}.json is build ${b.b}, head is ${head.b}` };
    for (const [t, gaps] of Object.entries(b.t)) {
      // the rule app.js looks a word up by: its three letters if its two-letter bucket was split and it has three, else its two
      const k2 = key2(t), home = head.split[k2] && t.length > 2 ? key2(t, 3) : k2;
      if (home !== key) return { ok: false, detail: `"${t}" is in ix/${key}.json, a lookup reads ix/${home}.json` };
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
    if (b.pyqFile) {
      const sizes = fs.readdirSync(path.join(ROOT, 'data/pyq')).map(f => [f, gzKb('data/pyq/' + f)]);
      const max = sizes.reduce((m, x) => (x[1] > m[1] ? x : m), ['none', 0]);
      return { ok: max[1] <= b.ceiling, detail: `${sizes.length} files, largest ${max[0]} at ${max[1].toFixed(1)} KB — ${b.why}` };
    }
    if (b.copyFile) {
      const sizes = fs.readdirSync(path.join(ROOT, 'data/cu')).map(f => [f, gzKb('data/cu/' + f)]).sort((a, z) => z[1] - a[1]);
      return { ok: sizes[0][1] <= b.ceiling, detail: `${sizes.length} files, largest ${sizes[0][0]} at ${sizes[0][1].toFixed(1)} KB — ${b.why}` };
    }
    if (b.ixBucket || b.ixRows) {
      const sizes = fs.readdirSync(path.join(ROOT, 'data/ix')).filter(f => f.startsWith('rows_') === !!b.ixRows).map(f => [f, gzKb('data/ix/' + f)]);
      const max = sizes.reduce((m, x) => (x[1] > m[1] ? x : m), ['none', 0]);
      return { ok: max[1] <= b.ceiling, detail: `${sizes.length} files, largest ${max[0]} at ${max[1].toFixed(1)} KB — ${b.why}` };
    }
    if (b.practiceIdx) {
      const sizes = SHARDS.map(n => [n, gzKb(`data/practice-${n}.json`)]).sort((a, z) => z[1] - a[1]);
      return { ok: sizes[0][1] <= b.ceiling, detail: `${sizes.length} files, largest ${sizes[0][0]} at ${sizes[0][1].toFixed(1)} KB — ${b.why}` };
    }
    const missing = b.files.filter(f => !exists(f));
    if (missing.length) return { ok: false, detail: 'missing: ' + missing.join(', ') };
    if (b.minify) {
      let out;
      try { out = execFileSync('npx', ['--yes', 'terser@5.51.4', ...b.files.map(f => path.join(ROOT, f)), '-c', '-m'], { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'], timeout: 120000 }); }
      catch (e) { return { ok: true, detail: 'skipped: terser could not be run here' }; }
      const mk = zlib.gzipSync(out, { level: 9 }).length / 1024;
      return { ok: mk <= b.ceiling, detail: `${mk.toFixed(1)} KB minified — ${b.why}` };
    }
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
