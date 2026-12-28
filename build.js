#!/usr/bin/env node
/*
 * build.js — turns the source data into everything the site serves. Zero dependencies.
 *
 *   data/questions.csv, submissions.csv, ocr-questions.csv   GS/Essay copies with question text
 *   data/link-copies.json                                    GS/Essay copies that are only a link
 *   data/optionals.json                                      optional-subject copies (some with OCR'd questions)
 *   data/toppers.overrides.json, telegram.json               maintainer corrections
 *   data/syllabus.json, syllabus-overrides.json, questions.exclude.json
 *   data/interviews.json                                     mirror of upsckata's interview transcripts
 *        |
 *        v
 *   data/copies.json                     every copy, grouped by topper — the only file the app needs to boot
 *   data/questions-<paper>.json          one shard per paper: deduped question text + which copy/page answers it
 *   data/interview-list.json             every interview transcript's metadata (no text) — public data link
 *   data/interview-rows.json             the same, packed as one header + rows — the Interviews tab boots from this
 *   data/iv/<id>.json                    one file per interview: the transcript as a JSON string, fetched only when that transcript is opened
 *   topper/, question/, paper/, optional/, toppers*.html, sitemap*.xml, robots.txt, llms.txt   (SEO)
 *   index.html                           the <!-- STATIC --> / <!-- LD --> / <!-- META --> markers are refilled
 *   dataset/                             CC-BY backup of everything (not loaded by the site)
 *
 * The file reads top to bottom in the order the build runs:
 *   1. helpers   2. parse sources   3. canonicalise topper names   4. copies + toppers table
 *   5. dedupe questions   6. syllabus mapping   7. write copies.json + shards   7b. interviews
 *   8. static pages   9. sitemaps / robots / llms   10. dataset
 *
 * Run:  node build.js
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const SITE = 'https://topperscopy.hashin.me';
const PAPERS = ['GS1', 'GS2', 'GS3', 'GS4', 'Essay', 'Other'];   // everything else is an optional subject
const ATTRIBUTION = 'Community compilation of public UPSC Mains answer copies. PDFs belong to their publishers and are mirrored here so they stay available. Some older GS/Essay text derives from earlier open community compilations.';

// The Analytics tag, taken from index.html so there is one copy of it (DECISION-58). index.html's app sends its own page
// views (send_page_view: false); a static page has no app, so it sends one here.
const GA = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/<!-- GA:START -->([\s\S]*?)<!-- GA:END -->/)[1]
  .replace(/\/\*[\s\S]*?\*\/\s*/g, '').trim() + "\n<script>gtag('event', 'page_view');</script>";

/* ======================================================================
 * 1. Helpers
 * ====================================================================== */

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Every "Open PDF" href comes from data. Anything that is not http(s) must never reach an href —
// a javascript:/data: URL from a submission would run on our origin.
const safeHref = u => (/^https?:\/\//i.test(String(u || '')) ? esc(u) : '#');
// "</script>" inside question text would close a JSON-LD block; JSON.stringify leaves "<" alone.
const ldJson = o => JSON.stringify(o).replace(/</g, '\\u003c');
// BreadcrumbList for every static page (question pages already had one) — items are [name, url?], last one has no url.
const crumbLd = items => ({ '@type': 'BreadcrumbList', itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, ...(url ? { item: url } : {}) })) });
// Links to every paper and optional-subject hub. Set once per build (setSiteNav) and printed in the footer of every static
// page and in index.html — before this, no page linked to a hub, so the hubs and the ~9,500 question pages under them were
// reachable only from the sitemap.
let SITE_NAV = '';
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const fmt = n => Number(n || 0).toLocaleString('en-IN');
const readJson = (f, fallback) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fallback);
const paperSlug = p => slug(p) || 'other';
// Every paper's questions live in their own shard; all optional subjects share one.
const shardOf = p => (PAPERS.indexOf(p) >= 0 ? p.toLowerCase() : 'optional');

// strip a leading "Q.3)" / "12." for display — mirrors dispQ() in assets/app.js
const dispQ = t => String(t || '').replace(/^\s*(?:Q(?:uestion)?\.?\s*)?\d{1,3}[.\):\-]?\s+/i, '');

// Canonical form of a question for dedupe: drop the question number and a leading "(b)",
// lowercase, collapse every non-letter/digit run to one space (Unicode-aware, so Devanagari survives).
const norm = t => String(t || '')
  .replace(/^\s*(?:Q(?:uestion)?\.?\s*)?\d{1,3}\s*[.\):\-]*\s+/i, '')
  .replace(/^\s*\(?[a-e]\)?[\).:]\s+/i, '')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// The key that data/questions.exclude.json and data/syllabus-overrides.json address a question by.
// Kept exactly as it always was so those hand-written files keep matching.
function qKey(text) {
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

// stable, unique URL slug — appends -2, -3… on collision (deterministic given insertion order)
function dedupeSlug(base, used) {
  let s = slug(base) || 'x';
  if (!used.has(s)) { used.add(s); return s; }
  let n = 2;
  while (used.has(s + '-' + n)) n++;
  s = s + '-' + n;
  used.add(s);
  return s;
}

function parseCSV(str) {
  const rows = [];
  let row = [], cur = '', q = false;
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (q) {
      if (c === '"') { if (str[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else {
      if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n') { if (cur.endsWith('\r')) cur = cur.slice(0, -1); row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

// "Word limit: 150 words, Marks: 10" -> ["10", "150"]
function parseMeta(meta) {
  const words = (meta.match(/Word limit:\s*([^,]*)/i) || [])[1] || '';
  const marks = (meta.match(/Marks:\s*(.*)$/i) || [])[1] || '';
  const clean = s => s.trim().replace(/^[\[(]|[\])]$/g, '').replace(/\s*(marks|words)\s*$/i, '').trim();
  return [clean(marks), clean(words)];
}

// upsckata.com sometimes scrapes a heading the topper wrote INSIDE an answer as a question
// ("Why still untapped industry? Due to inherent challenges"). Real exam questions carry marks or
// a word limit or a leading "15."; these carry none of that and either open with a mid-answer
// discourse marker or are simply too short to be a Mains question.
const ANSWER_FRAGMENT_RX = /^\s*(so|now|then|thus|hence|however|moreover|furthermore|therefore|also|having discussed|now having|as discussed|from the above|in conclusion|to conclude|why (?:still|is it still)|what (?:is|was) the result|how did it|how can we|can it be said|is there a way)\b/i;
function isAnswerFragment(question, marks, words, paper) {
  const q = String(question || '').trim();
  if (!q) return true;
  if (marks || words) return false;
  if (/^\s*(?:Q\.?\s*)?\d+\s*[).:\-]/i.test(q)) return false;
  const letters = q.replace(/[^\p{L}\p{N}]+/gu, '').length;
  if (paper !== 'Essay' && letters < 22) return true;                              // "What is Needed?"
  if (paper !== 'Essay' && letters < 60 && /\b(you|your)\b/i.test(q)) return true;  // institute marketing prompts
  return ANSWER_FRAGMENT_RX.test(q) && letters < 130;
}

// Mathematics / Statistics questions arrive from the OCR as LaTeX ("$\frac{dy}{dx}$"). A student reads them on a phone
// and searches them by word, so they are rewritten once, here, as plain Unicode text ("(dy)/(dx)", "∫₀¹", "α"). Not a
// typesetter: an unknown command keeps its name, a matrix stays a row of numbers. Source files keep the LaTeX.
const TEX_SYM = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'θ',
  iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ',
  varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ',
  Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', infty: '∞', int: '∫', iint: '∬', iiint: '∭', oint: '∮', sum: '∑', prod: '∏', partial: '∂',
  nabla: '∇', to: '→', rightarrow: '→', Rightarrow: '⇒', leftarrow: '←', Leftrightarrow: '⇔', iff: '⇔', implies: '⇒', mapsto: '↦',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡', sim: '∼', times: '×', cdot: '·', div: '÷',
  pm: '±', mp: '∓', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', supset: '⊃', cup: '∪', cap: '∩', emptyset: '∅',
  forall: '∀', exists: '∃', neg: '¬', wedge: '∧', vee: '∨', circ: '∘', degree: '°', ldots: '…', cdots: '⋯', dots: '…',
  mid: '|', vert: '|', lvert: '|', rvert: '|', langle: '⟨', rangle: '⟩', perp: '⊥', angle: '∠', star: '*', prime: '′' };
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ', x: 'ˣ', T: 'ᵀ', t: 'ᵗ', '′': '′' };
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎', n: 'ₙ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', x: 'ₓ', r: 'ᵣ' };
function mathText(s) {
  s = String(s || '').replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));   // "ℝ" Gemini left escaped
  // innermost {…} first, so \frac{\sqrt{x}}{2} resolves from the inside out
  const group = '\\{([^{}]*)\\}';
  const script = (txt, map, mark) => [...txt].every(ch => map[ch]) ? [...txt].map(ch => map[ch]).join('') : mark + (txt.length > 1 ? '(' + txt + ')' : txt);
  for (let i = 0; i < 8; i++) {
    const before = s;
    s = s.replace(new RegExp('\\\\[dt]?frac\\s*' + group + '\\s*' + group, 'g'), (m, a, b) => (/^\w+$/.test(a) ? a : '(' + a + ')') + '/' + (/^\w+$/.test(b) ? b : '(' + b + ')'))
      .replace(new RegExp('\\\\sqrt\\s*\\[([^\\]]*)\\]\\s*' + group, 'g'), (m, n, a) => script(n, SUP, '^') + '√(' + a + ')')
      .replace(new RegExp('\\\\sqrt\\s*' + group, 'g'), (m, a) => '√' + (/^\w$/.test(a) ? a : '(' + a + ')'))
      .replace(new RegExp('\\\\(?:vec|overrightarrow)\\s*' + group, 'g'), '$1⃗').replace(new RegExp('\\\\hat\\s*' + group, 'g'), '$1̂')
      .replace(new RegExp('\\\\(?:bar|overline)\\s*' + group, 'g'), '$1̄').replace(new RegExp('\\\\dot\\s*' + group, 'g'), '$1̇')
      .replace(new RegExp('\\\\(?:text|mathrm|mathbf|mathit|mathbb|mathcal|operatorname|textbf|boldsymbol)\\s*' + group, 'g'), (m, a) => a === 'R' ? 'ℝ' : a === 'C' ? 'ℂ' : a === 'N' ? 'ℕ' : a === 'Z' ? 'ℤ' : a === 'Q' ? 'ℚ' : a)
      .replace(new RegExp('\\^\\s*' + group, 'g'), (m, a) => script(a.trim(), SUP, '^'))
      .replace(new RegExp('_\\s*' + group, 'g'), (m, a) => script(a.trim(), SUB, '_'));
    if (s === before) break;
  }
  return s
    .replace(/\\begin\{[a-z*]+\}|\\end\{[a-z*]+\}/g, ' ').replace(/\\\\/g, '; ').replace(/&/g, ' ')
    .replace(/\\(?:left|right|big|Big|bigg|Bigg)\b\s*/g, '').replace(/\\[,;:! ]|\\q?quad\b/g, ' ')
    .replace(/\\([{}|%$#_])/g, '$1').replace(/\\[()[\]]/g, '').replace(/\$+/g, '')
    .replace(/(\w?)\\([A-Za-z]+)/g, (m, b, c) => b + (TEX_SYM[c] || (b ? ' ' : '') + c))   // \sin, \log, \lim … keep their name ("z\cos z" → "z cos z")
    .replace(/\^\s*([0-9a-zA-Z+\-′])/g, (m, c) => SUP[c] || '^' + c).replace(/_\s*([0-9a-zA-Z])/g, (m, c) => SUB[c] || '_' + c)
    .replace(/\(([^\s()/]{1,2})\)(?=\/)|(?<=\/)\(([^\s()/]{1,2})\)/g, '$1$2')          // "(π)/4" → "π/4"
    .replace(/[{}]/g, '').replace(/\s+([,.;:)\]])/g, '$1').replace(/([(\[])\s+/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

// a Maths question's trailing "[10]" / "(15)" is its marks, not part of the question
const MATH_MARKS_RX = /\s*[[(]\s*(\d{1,2})\s*(?:marks?)?\s*[\])]\s*\.?\s*$/i;
function mathRow(x) {
  const t = mathText(x.question), mk = t.match(MATH_MARKS_RX);
  return [x.page || 0, mk ? t.replace(MATH_MARKS_RX, '') : t, x.marks || (mk ? mk[1] : ''), x.words || ''];
}

// A row that is a real part of its copy but not a question in its own right: a GS4 case-study
// sub-part ("(a) ethical issues (b) options" is meaningless without its case), an orphan "(b)"
// elsewhere, a stray fragment, or scraped answer notes with "->" structure. These still show on
// the copy's card and are searchable, but get no question page / Questions-view entry / Practice slot.
function isStandalone(text, paper) {
  if (paper === 'GS4' && /^\s*\(?[a-e][\).]/i.test(text)) return false;
  if (/^\s*\(?[a-e][\).]/i.test(text) && text.length < 90) return false;
  if (text.replace(/[^\p{L}\p{N}]+/gu, '').length < 12) return false;
  if (/\n/.test(text) && /--?>|→/.test(text)) return false;
  return true;
}

// "Shakti_Dubey_AIR-1_2024_GS1.pdf" -> { air: 1, year: 2024 }
// "…_aakash_om_trivedi_rank_73.pdf" (VisionIAS, ForumIAS…) -> rank: 73. A "rank_N" name is weaker evidence than "AIR-N" —
// it matched the known AIR for 519 of 534 toppers who have both (2026-11-10) — so it is only a hint, used by buildToppers()
// when no copy states an AIR and every copy of the person agrees.
function fromFilename(url) {
  const fn = decodeURIComponent(url.split('/').pop() || '');
  const air = (fn.match(/AIR[-_ ]?(\d{1,3})\b/i) || [])[1];
  const rank = (fn.match(/(?:^|[-_ .])rank[-_ ]?(\d{1,3})\b/i) || [])[1];
  const year = (fn.match(/\b(20(?:1[5-9]|2[0-6]))\b/) || [])[1];
  return { air: air ? +air : null, rank: rank ? +rank : null, year: year ? +year : null };
}

/* ======================================================================
 * 2. Parse the source files
 * ====================================================================== */

function loadCsv(file, prov) {
  if (!fs.existsSync(file)) return [];
  const rows = parseCSV(fs.readFileSync(file, 'utf8'));
  if (!rows.length) return [];
  const h = rows[0].map(x => x.trim());
  const ix = { topper: h.indexOf('topper'), coaching: h.indexOf('coaching'), subject: h.indexOf('subject'), page: h.indexOf('page_number'), question: h.indexOf('question'), metadata: h.indexOf('metadata'), url: h.indexOf('url') };
  // >7 fields = an unquoted comma inside one, which would silently truncate the URL. Be loud.
  const malformed = rows.slice(1).filter(r => r.length > 7 && r.some(x => x !== ''));
  if (malformed.length) console.warn(`⚠  ${path.basename(file)}: ${malformed.length} row(s) have >7 columns — an unquoted comma in a field. First: ${malformed[0].slice(0, 3).join(',')}…`);
  return rows.slice(1)
    .filter(r => r.length >= 7 && r.some(x => x !== ''))
    .map(r => ({
      topper: (r[ix.topper] || '').trim(),
      coaching: (r[ix.coaching] || '').trim(),
      subject: (r[ix.subject] || '').trim(),
      page: parseInt(r[ix.page], 10) || null,
      question: (r[ix.question] || '').trim(),
      metadata: r[ix.metadata] || '',
      url: (r[ix.url] || '').trim(),
      prov
    }));
}

function loadSources() {
  let rows = [
    ...loadCsv(path.join(DATA, 'questions.csv'), 'upsckata'),
    ...loadCsv(path.join(DATA, 'submissions.csv'), 'submission'),
    ...loadCsv(path.join(DATA, 'ocr-questions.csv'), 'ocr')   // own file so a bad OCR batch is one `git rm`
  ];
  // questions.csv is a re-syncable mirror we never hand-edit, so junk rows are dropped here instead.
  const ex = readJson(path.join(DATA, 'questions.exclude.json'), {});
  const exUrls = new Set((ex.urls || []).filter(u => u && !u.startsWith('_')));
  const exKeys = new Set((ex.keys || []).filter(k => k && !k.startsWith('_')));
  const before = rows.length;
  rows = rows.filter(r => !exUrls.has(r.url) && !exKeys.has(qKey(r.question)));
  if (before - rows.length) console.log(`questions.exclude.json dropped ${before - rows.length} row(s)`);

  const optionals = readJson(path.join(DATA, 'optionals.json'), { entries: [] }).entries || [];
  // the same denylist for an optional copy's OCR'd questions (by `<pdf url>#page=N`): the CSV rows above are not where they live
  for (const o of optionals) if (Array.isArray(o.questions)) o.questions = o.questions.filter(q => !exUrls.has((o.url || '').split('#')[0] + '#page=' + q.page));
  const links = readJson(path.join(DATA, 'link-copies.json'), { entries: [] }).entries || [];

  // Questions the OCR stored before the page that prints them (tools/page-check.mjs, DECISION-73), found by source URL, stored page and
  // qKey. After the exclude list, which names the stored page; a later re-read that changes the page leaves the entry matching nothing.
  const fixes = new Map();
  for (const [u, e] of Object.entries(readJson(path.join(DATA, 'page-fixes.json'), {})))
    if (u !== '_note') for (const [from, to, key] of e.moves || []) fixes.set(u + '|' + from + '|' + key, to);
  const fixedPage = (url, page, text) => fixes.get((url || '').split('#')[0] + '|' + page + '|' + qKey(text));
  for (const r of rows) {
    const p = fixedPage(r.url, r.page, r.question);
    if (p) { r.page = p; r.url = r.url.split('#')[0] + '#page=' + p; }
  }
  for (const o of optionals) for (const q of o.questions || []) q.page = fixedPage(o.url, q.page, q.question) || q.page;

  // VisionIAS re-hosted its booklets under new URLs (DECISION-31). Every source file keeps the old URL —
  // the OCR bot and the mirror stay untouched — and the new one is substituted here, once, so a copy's
  // questions follow it. Applied after the exclude list above, which is written in old URLs.
  const moves = readJson(path.join(DATA, 'visionias-urls.json'), {});
  // Then, for a PDF whose original link is DOWN and that we hold a verified copy of in R2, point at the copy (DECISION-32, as amended:
  // the nightly `mirror-pdfs.mjs check` records origin up|down; a link that is alive keeps pointing at its publisher). Keyed by the URL as it stands after the
  // move above; applies only once data/pdf-mirror.json names a public base, and `MIRROR=off` skips it so tools/mirror-pdfs.mjs
  // can read the origin URLs back out of copies.json.
  const mirror = readJson(path.join(DATA, 'pdf-mirror.json'), {});
  const mbase = process.env.MIRROR === 'off' ? '' : String((mirror._meta || {}).base || '').replace(/\/$/, '');
  const mfiles = mirror.files || {};
  const to = (b, n) => {
    const f = mbase && mfiles[n];
    if (f && f.status === 'ok' && f.key && f.origin === 'down') return mbase + '/' + f.key;           // the publisher's link by default; R2 only while it is dead
    // A copy whose R2 object was released because the Internet Archive provably holds the identical file (DECISION-37) falls back to that snapshot instead.
    if (f && f.status === 'archived' && /^\d{14}$/.test(f.wb || '') && f.origin === 'down') return 'https://web.archive.org/web/' + f.wb + 'id_/' + n;
    return n;
  };
  // The URL a copy is served at may not be the one we recorded: VisionIAS's new names are hashes and an R2 key is ours, so the
  // file name that says "rank_73" (fromFilename) is only in the old URL. `was` keeps it, served URL -> recorded URLs (DECISION-45).
  const was = new Map();
  const mv = u => {
    const i = (u || '').indexOf('#'), b = i < 0 ? u : u.slice(0, i), tail = i < 0 ? '' : u.slice(i);
    const out = to(b, moves[b] && b !== '_note' ? moves[b] : b);
    if (out !== b) { const w = was.get(out) || was.set(out, new Set()).get(out); w.add(b); }
    return out + tail;
  };
  rows.forEach(r => { r.url = mv(r.url); });
  optionals.forEach(o => { o.url = mv(o.url); });
  links.forEach(e => { e.url = mv(e.url); });

  // upsckata and our OCR can both have read one booklet (17 VisionIAS files, listed there by old URL and here by new one). Their wordings differ by a
  // question number or a word count, so nothing further on merges them. One is kept here (DECISION-78): the typed one, unless the OCR has a good deal of
  // text the typed source lacks — it often holds only the (a)/(b) of a GS4 case study, not the case.
  const wordSet = t => new Set(t.toLowerCase().replace(/[^\p{L}\p{M} ]/gu, ' ').split(/\s+/).filter(w => w.length > 3));
  const shared = (a, b) => [...a].filter(w => b.has(w)).length;
  const read = new Map();
  for (const r of rows) { const b = r.url.split('#')[0]; if (!read.has(b)) read.set(b, { ocr: [], typed: [] }); read.get(b)[r.prov === 'ocr' ? 'ocr' : 'typed'].push({ r, w: wordSet(r.question) }); }
  const drop = new Set();
  for (const { ocr, typed } of read.values()) {
    if (!ocr.length || !typed.length) continue;
    const all = new Set(typed.flatMap(t => [...t.w]));
    for (const o of ocr) {
      const same = typed.filter(t => shared(o.w, t.w) >= 0.6 * Math.max(1, Math.min(o.w.size, t.w.size)));
      if (!same.length) continue;
      if (o.w.size - shared(o.w, all) < Math.max(4, 0.15 * o.w.size)) drop.add(o.r);
      else for (const t of same) if (t.w.size < o.w.size) drop.add(t.r);
    }
  }
  if (drop.size) console.log(`read twice: ${drop.size} row(s) dropped, the other source has them`);
  rows = rows.filter(r => !drop.has(r));

  // Answer pages with nothing written under the question (tools/blank-pages.mjs, DECISION-69), as "<url served>|<page>".
  const blank = new Set();
  for (const [u, e] of Object.entries(readJson(path.join(DATA, 'blank-pages.json'), {})))
    if (u !== '_note') for (const p of e.blank || []) blank.add(mv(u) + '|' + p);
  return { rows, optionals, links, was, blank };
}

/* ======================================================================
 * 3. Canonicalise topper names
 * ====================================================================== */

// The sources spell one person many ways — "ADITYA SRIVASTAVA" / "Aditya Srivastava" /
// "Muskan_Srivastava" (straight off a PDF file name). nameKey() collapses case and punctuation;
// one display spelling per person is chosen — the best-cased variant, then the most common —
// and every source row is rewritten to it before anything else runs.
const nameKey = s => String(s || '').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Some sources put a caption in the name field ("Anmol Rathore UPSC IAS 2023 Topper AIR 7",
// "PRAGATI Rank"), which split one person into two profiles. Only those caption shapes are cut:
// a bare "(AIR 377)" tag is a deliberate disambiguation of two people (DECISION-22) and stays.
const cleanName = s => String(s || '').replace(/\s+UPSC\b.*\bTopper\b.*$/i, '').replace(/\s+Rank$/i, '').trim();

function canonicaliseNames({ rows, optionals, links }) {
  rows.forEach(r => { r.topper = cleanName(r.topper); });
  optionals.forEach(o => { if (o && o.topper) o.topper = cleanName(o.topper); });
  links.forEach(e => { if (e && e.topper) e.topper = cleanName(e.topper); });
  const counts = new Map();
  const bump = s => { const t = String(s || '').trim(); if (t) counts.set(t, (counts.get(t) || 0) + 1); };
  rows.forEach(r => bump(r.topper)); optionals.forEach(o => bump(o.topper)); links.forEach(e => bump(e.topper));
  const variants = new Map();
  for (const [name, n] of counts) {
    const k = nameKey(name);
    if (!variants.has(k)) variants.set(k, []);
    variants.get(k).push([name, n]);
  }
  const shouty = s => !/[a-z]/.test(s) || !/[A-Z]/.test(s);            // ALL CAPS or all lower
  const capWords = s => s.split(/\s+/).filter(w => /^[^a-z]/.test(w)).length;
  const canonMap = new Map();
  for (const [k, vs] of variants) {
    vs.sort((a, b) =>
      (shouty(a[0]) - shouty(b[0])) ||        // prefer a mixed-case spelling
      (capWords(b[0]) - capWords(a[0])) ||    // then the one with more capitalised words
      (b[1] - a[1]) ||                        // then the most common
      a[0].localeCompare(b[0]));              // then stable
    canonMap.set(k, vs[0][0]);
  }
  const canon = s => canonMap.get(nameKey(s)) || String(s || '').trim();
  rows.forEach(r => { r.topper = canon(r.topper); });
  optionals.forEach(o => { if (o && o.topper) o.topper = canon(o.topper); });
  links.forEach(e => { if (e && e.topper) e.topper = canon(e.topper); });
  return canon;
}

/* ======================================================================
 * 4. Copies + the toppers table
 * ====================================================================== */

// In memory a copy is { t, c, p, u, y, r, q:[[page, text, marks, words]], prov, link, optional, note, marks }.
// A PDF lives in exactly ONE copy, and its URL (without the #page fragment) IS the copy's key —
// everywhere: copies.json, the question shards, the dataset. No id to mint, drift or collide.
function buildCopies({ rows, optionals, links, was = new Map() }) {
  const groups = new Map();
  for (const r of rows) {
    if (!r.url) continue;
    const base = r.url.split('#')[0];
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base).push(r);
  }

  const copies = [];
  for (const [base, rs] of groups) {
    const paper = rs.map(r => r.subject).find(Boolean) || 'Other';
    const provs = [...new Set(rs.map(r => r.prov))];
    const qs = rs.map(r => {
      const [marks, words] = parseMeta(r.metadata || '');
      return [r.page || 0, r.question, marks, words];
    }).filter(([, q, m, w]) => !isAnswerFragment(q, m, w, paper))
      .sort((a, b) => a[0] - b[0]);
    const { air, rank, year } = fromFilename(base);
    const old = [...(was.get(base) || [])].map(fromFilename);
    const first = k => (old.find(h => h[k]) || {})[k] || null;
    copies.push({
      t: rs.map(r => r.topper).find(Boolean) || 'Unknown',
      c: rs.map(r => r.coaching).find(Boolean) || '',
      p: paper, u: base, y: year || first('year'), r: air || first('air'), rk: rank, ro: rank || first('rank'),
      q: qs, prov: provs.length > 1 ? 'mixed' : provs[0], link: false, optional: false, note: ''
    });
  }

  // Link-only GS/Essay copies. Skipped when the same PDF is already searchable, already in
  // optionals.json, or is an IFoS paper mis-filed as CSE — a wrong dedupe here once deleted the
  // whole IFS bucket, so conflicts are reported for a human, never resolved by deleting a side.
  const optUrls = new Set(optionals.map(o => (o.url || '').split('#')[0]).filter(Boolean));
  const IFOS_RX = /UPSC[_ -]?IF(?:o?S)[_ -]?20\d\d|\bIFoS\b|indian forest service/i;
  const conflicts = [];
  const searchable = new Map(copies.map(c => [c.u, c]));
  for (const e of links) {
    if (!e.url || !e.topper || !e.paper) continue;
    const base = e.url.split('#')[0];
    // Already searchable (the nightly OCR read it): the entry adds no copy, but its AIR/year describe this very PDF, and the
    // OCR rows carry none. Kept as `sa`/`sy`, a fallback only — they never replace an AIR the person already has (DECISION-45).
    const s = searchable.get(base);
    if (s) {
      s.unsep = /not separated/.test(e.note || '');           // the publisher does not say which GS paper this is (DECISION-76)
      if (s.t === e.topper) {
        if (e.air >= 1 && e.air <= 1100) s.sa = e.air;          // a few VisionIAS entries carry the file number (4513) as the AIR
        if (e.year >= 2013 && e.year <= 2030) s.sy = e.year;
      }
      continue;
    }
    if (optUrls.has(base)) { conflicts.push(['also in optionals.json', e.paper, base]); continue; }
    if (IFOS_RX.test(base) && /^(?:GS[1-4]|Essay)$/i.test(e.paper)) { conflicts.push(['IFoS paper mis-filed as CSE ' + e.paper + ' — belongs in optionals.json as "Forest Service (IFS)"', e.paper, base]); continue; }
    copies.push({ t: e.topper, c: e.source || '', p: e.paper, u: base, y: e.year || null, r: e.air || null, q: [], prov: 'link', link: true, optional: false, note: e.note || '' });
  }

  // Optional-subject copies: the subject is the paper. Those with OCR'd questions are searchable
  // like any other copy; the rest are link-only.
  const seenOpt = new Set();
  let optNowSearchable = 0;
  for (const o of optionals) {
    const base = (o.url || '').split('#')[0];
    if (!base || !o.subject) continue;
    if (seenOpt.has(base)) { conflicts.push(['duplicated inside optionals.json', o.subject, base]); continue; }
    seenOpt.add(base);
    if (groups.has(base)) optNowSearchable++;
    const notation = /^(?:mathematics|statistics)$/i.test(o.subject);
    const qs = (Array.isArray(o.questions) ? o.questions : [])
      .map(x => notation ? mathRow(x) : [x.page || 0, String(x.question || '').trim(), x.marks || '', x.words || ''])
      .filter(([, q]) => q)
      .sort((a, b) => a[0] - b[0]);
    copies.push({ t: o.topper || 'Unknown', c: o.source || '', p: o.subject, u: base, y: o.year || null, r: o.air || null, q: qs, prov: 'submission', link: qs.length === 0, optional: true, note: o.note || '', marks: o.marks || null });
  }
  if (conflicts.length) {
    console.warn(`\n⚠  ${conflicts.length} DATA CONFLICT${conflicts.length === 1 ? '' : 'S'} — a PDF classified two different ways. Resolve by hand; do NOT just delete one side. Build kept the safer copy:`);
    for (const [why, paper, url] of conflicts) console.warn(`   [${paper}] ${why}\n       ${url}`);
    console.warn('');
  }
  if (optNowSearchable) console.log(`info: ${optNowSearchable} optionals.json PDFs are also question-searchable via OCR — fine, but the OCR pipeline should fold their questions into optionals.json.`);

  // One institute, one Source filter entry: the mirror's coaching column spells some institutes
  // several ways, and picking "ForumIAS" silently hid the 482 copies filed as "Forumias".
  for (const c of copies) c.c = SOURCE_ALIAS[c.c.toLowerCase()] ?? c.c;
  copies.forEach((c, i) => { c.idx = i; });   // source order — the toppers table and the hub pages read it
  return copies;
}

const SOURCE_ALIAS = {
  forumias: 'ForumIAS', nextias: 'NextIAS', vision: 'VisionIAS', visionias: 'VisionIAS',
  lukmaan: 'Lukmaan IAS', lukmaanias: 'Lukmaan IAS', insights: 'Insights IAS', vajiram: 'Vajiram & Ravi',
  gsscore: 'GS SCORE', raus: "Rau's IAS", unknown: ''
};

// One entry per display name. AIR / year resolve here, once: the first copy in source order that
// carries one (file-name parse, then the link/optional entry's own value), then maintainer
// overrides on top. The client never looks anything up — a card reads its topper's resolved values.
function buildToppers(copies, canon) {
  const toppers = {};
  const T = name => toppers[name] || (toppers[name] = { air: null, year: null, verified: false, marks: {}, sources: [], copies: [] });
  // name -> Set: "rank_N" file-name hints (see fromFilename) in the served URL (rk) and in the served or recorded one (ro); sa/sy (see buildCopies)
  const hints = {}, oldHints = {}, statedAir = {}, statedYear = {};
  const add = (m, k, v) => { if (v) (m[k] || (m[k] = new Set())).add(v); };
  for (const c of copies) {
    const t = T(c.t);
    t.copies.push(c);
    add(hints, c.t, c.rk); add(oldHints, c.t, c.ro); add(statedAir, c.t, c.sa); add(statedYear, c.t, c.sy);
    if (c.r && !t.air) t.air = c.r;
    if (c.y && !t.year) t.year = c.y;
    if (c.marks && t.marks[c.p] == null) t.marks[c.p] = c.marks;
  }
  // No copy states an AIR: take, in order, the rank_N hint in the served file names (DECISION-34), the same counting the recorded names
  // (VisionIAS's old ones), then the AIR stated by a searchable copy's link entry (DECISION-45) — each only when all of the person's copies give
  // the same number. Two different people sharing a name give two numbers, and then we show none rather than the wrong one. The order keeps
  // every AIR that DECISION-34 already filled: a later tier only fills a blank.
  const only = s => (s && s.size === 1 ? [...s][0] : null);
  for (const [name, t] of Object.entries(toppers)) {
    if (!t.air) t.air = only(hints[name]) || only(oldHints[name]) || only(statedAir[name]);
    if (!t.year) t.year = only(statedYear[name]);
  }
  // The copy's own AIR/year (question pages, dataset/) also take the entry's: it describes that PDF. Set after the person's are resolved,
  // so a stated value never outranks an AIR another copy gave first.
  for (const c of copies) { if (!c.r && c.sa) c.r = c.sa; if (!c.y && c.sy) c.y = c.sy; }
  const ov = readJson(path.join(DATA, 'toppers.overrides.json'), {});
  for (const [name, patch] of Object.entries(ov)) {
    if (name.startsWith('_')) continue;
    const t = T(canon(name));
    Object.assign(t, patch, { marks: { ...t.marks, ...(patch.marks || {}) }, copies: t.copies });
  }
  // Telegram channels, keyed by an informal name — matched when exactly one topper's name
  // contains every token of the raw name.
  const tg = readJson(path.join(DATA, 'telegram.json'), {}).entries || {};
  const normTok = s => String(s).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  const names = Object.keys(toppers);
  const withToks = names.map(n => ({ n, toks: new Set(normTok(n)) }));
  for (const [rawName, url] of Object.entries(tg)) {
    const exact = names.find(n => n.toLowerCase() === rawName.toLowerCase());
    if (exact) { toppers[exact].telegram = url; continue; }
    const rawToks = normTok(rawName).filter(t => t.length >= 3);
    if (!rawToks.length) continue;
    const cands = withToks.filter(({ toks }) => rawToks.every(t => toks.has(t)));
    if (cands.length === 1) toppers[cands[0].n].telegram = url;
  }
  return toppers;
}

/* ======================================================================
 * 5. Dedupe questions — containment merge
 * ====================================================================== */

// rows: [{ text, url, page, m, w, year }] for ONE paper. Returns [{ text, refs:[[url,page]], m, w, yrs }].
// Bucket by the first 60 normalised chars; inside a bucket, longest text first, and a text that
// is a substring of an already-kept text merges into it (its answer refs move over). A truncated
// scrape therefore folds into the full question, but two questions that share only a preamble
// (the GS4 "three quotations" sets) stay separate — a copy never shows another copy's question.
// One exception: when the longer text carries on with ANOTHER numbered question right after the
// shorter one ends ("…it became a butterfly. 2. It is easier to…" — an essay test's whole topic
// list), it is a list, not a fuller version of the same question, so no merge.
const continuesWithAnotherQuestion = rest => /^\s*(?:q\s*)?\d{1,2}\s/.test(rest);
function dedupe(rows) {
  const buckets = new Map();
  for (const r of rows) {
    const n = norm(r.text); if (!n) continue;
    const bk = n.slice(0, 60);
    let b = buckets.get(bk); if (!b) buckets.set(bk, b = new Map());
    let e = b.get(n);
    if (!e) b.set(n, e = { n, text: r.text, refs: [], m: '', w: '', yrs: new Set(), rows: [] });
    if (r.text.length > e.text.length) e.text = r.text;   // longest raw spelling of the same normalised text
    if (r.m && !e.m) e.m = r.m;
    if (r.w && !e.w) e.w = r.w;
    if (r.year) e.yrs.add(r.year);
    e.refs.push([r.url, r.page || 0]);
    e.rows.push(r);
  }
  const out = [];
  for (const b of buckets.values()) {
    const kept = [];
    for (const e of [...b.values()].sort((x, y) => y.n.length - x.n.length)) {
      const host = kept.find(k => { const at = k.n.indexOf(e.n); return at >= 0 && !continuesWithAnotherQuestion(k.n.slice(at + e.n.length)); });
      if (!host) { kept.push(e); continue; }
      host.refs.push(...e.refs);
      host.rows.push(...e.rows);
      if (e.m && !host.m) host.m = e.m;
      if (e.w && !host.w) host.w = e.w;
      e.yrs.forEach(y => host.yrs.add(y));
    }
    out.push(...kept);
  }
  for (const e of out) { e.refs.sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]); delete e.n; }
  out.sort((a, b) => b.refs.length - a.refs.length || a.text.localeCompare(b.text));
  return out;
}

// Second pass, questions only (DECISION-28): OCR spells one question many ways — "earthquack", "Q.10)" vs "a10",
// "NEP" vs "National Education Policy (NEP)" — and containment cannot see that. Two questions of one paper merge when
// their word sets overlap by ≥ 60 % (a word matching the other side's up to an OCR typo still counts) and one of the
// two has no word of its own (at most one if both have 15+ words), so "role of women in the freedom struggle" never
// swallows "role of tribals in the freedom struggle". Never under 5 words, never two questions answered in the same
// copy (a copy does not answer one question twice). The most-answered spelling is kept; the others survive as `aka`
// (their syllabus overrides still apply, and their old question pages redirect to the kept one).
const NEAR_STOP = new Set(('the and for are its with from that this which what how why does has have their your you into upon ' +
  'discuss examine explain analyse analyze critically comment words marks elucidate evaluate').split(' '));
const nearWords = t => [...new Set(norm(t).split(' ').filter(w => w.length > 2 && !NEAR_STOP.has(w) && !/^\d+$/.test(w)))];
function typoClose(a, b) {   // edit distance ≤ 1 (≤ 2 for words of 6+ letters), banded so it stays cheap
  const k = Math.min(a.length, b.length) >= 6 ? 2 : 1;
  if (Math.abs(a.length - b.length) > k) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...cur) > k) return false;
    prev = cur;
  }
  return prev[b.length] <= k;
}
function nearSame(A, B) {   // A, B: word arrays -> true if they read as one question
  if (Math.min(A.length, B.length) < 5) return false;   // too short to tell a rewording from a different question
  const setB = new Set(B), onlyA = A.filter(w => !setB.has(w));
  const setA = new Set(A), onlyB = B.filter(w => !setA.has(w));
  let paired = 0;
  const left = onlyB.slice();
  const ownA = [];
  for (const w of onlyA) {   // a number is never a typo: "28th session of the COP" is not "29th"
    const i = /\d/.test(w) ? -1 : left.findIndex(x => !/\d/.test(x) && typoClose(w, x));
    if (i >= 0) { left.splice(i, 1); paired++; } else ownA.push(w);
  }
  if (ownA.some(w => /\d/.test(w)) && left.some(w => /\d/.test(w))) return false;
  const inter = A.length - onlyA.length + paired;
  if (inter / (A.length + B.length - inter) < 0.6) return false;
  return Math.min(ownA.length, left.length) <= (Math.min(A.length, B.length) >= 15 ? 1 : 0);
}
function mergeNearDuplicates(list) {   // list: dedupe() output, most-answered first
  const kept = [], byWord = new Map();
  for (const e of list) {
    const words = nearWords(e.text);
    let host = null;
    if (words.length >= 5) {
      const shared = new Map();
      for (const w of words) for (const k of byWord.get(w) || []) shared.set(k, (shared.get(k) || 0) + 1);
      const urls = new Set(e.refs.map(r => r[0]));
      for (const [k, n] of [...shared].sort((a, b) => b[1] - a[1] || a[0] - b[0])) {
        if (n < words.length * 0.3) break;   // too few exact words in common to reach 60 % even if the rest are typos
        const h = kept[k];
        if (h.refs.some(r => urls.has(r[0])) || !nearSame(words, h.words)) continue;
        host = h; break;
      }
    }
    if (!host) {
      for (const w of words) { if (!byWord.has(w)) byWord.set(w, []); byWord.get(w).push(kept.length); }
      kept.push(Object.assign(e, { words, aka: [] }));
      continue;
    }
    host.refs.push(...e.refs);
    host.rows.push(...e.rows);
    host.aka.push(e.text);
    if (e.m && !host.m) host.m = e.m;
    if (e.w && !host.w) host.w = e.w;
    e.yrs.forEach(y => host.yrs.add(y));
  }
  for (const e of kept) { e.refs.sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]); delete e.words; }
  return kept.sort((a, b) => b.refs.length - a.refs.length || a.text.localeCompare(b.text));
}

// -> { <paper>: { questions: [...], fragments: [...] } } for every paper/subject with text
function dedupeAll(copies, blank, paperTags) {
  const byPaper = {}, merge = P => mergeNearDuplicates(dedupe(P.questions));
  for (const c of copies) {
    if (!c.q.length) continue;
    const P = byPaper[c.p] || (byPaper[c.p] = { questions: [], fragments: [] });
    for (const [page, text, m, w] of c.q) {
      (isStandalone(text, c.p) ? P.questions : P.fragments).push({ text, url: c.u, page, m, w, year: c.y });
    }
  }
  const out = {};
  for (const p of Object.keys(byPaper)) out[p] = { questions: merge(byPaper[p]), fragments: dedupe(byPaper[p].fragments) };
  for (const p of movePapers(copies, byPaper, out, paperTags)) out[p].questions = merge(byPaper[p]);
  for (const P of Object.values(out)) for (const q of P.questions.concat(P.fragments)) {
    const was = new Map(q.rows.filter(r => r.was).map(r => [r.was.join('|'), r.was]));
    if (was.size) q.was = [...was.values()];   // [old paper, old wording]: its page there redirects (writeQuestionAliases)
    delete q.rows;
  }
  markUnanswered(out, blank);
  return out;
}

// A question is filed by what it asks, not by its copy (DECISION-76): one booklet can mix GS papers, and VisionIAS does not say which paper
// 1,890 of its booklets are. A copy keeps one label; a question leaves its copy's paper only on evidence about that question:
// 1. the paper Gemini chose for it (data/question-papers.json, `ocr-pipeline.mjs qpaper`), asked only about the questions in `ask` below;
// 2. until it is asked: every copy holding it is one whose publisher names no paper, and a copy that names one has it under one other paper.
// Keywords do not decide: on copies with a known paper they would have moved 1 question in 15. Fragments stay with their copy.
const GS_PAPERS = ['GS1', 'GS2', 'GS3', 'GS4'];
function movePapers(copies, rowsOf, merged, { chosen, gemini }) {
  const unsep = new Set(copies.filter(c => c.unsep).map(c => c.u)), changed = new Set(), ask = [];
  const keysOf = q => [q.text].concat(q.aka).map(qKey), n = { twin: 0, chosen: 0 };
  const named = new Map();   // qKey -> the papers it has in copies whose publisher names the paper
  for (const p of GS_PAPERS) for (const q of (merged[p] || { questions: [] }).questions)
    if (q.refs.some(r => !unsep.has(r[0]))) for (const k of keysOf(q)) (named.get(k) || named.set(k, new Set()).get(k)).add(p);
  for (const p of GS_PAPERS) for (const q of (merged[p] || { questions: [] }).questions) {
    const keys = keysOf(q), only = q.refs.every(r => unsep.has(r[0]));
    const key = keys.find(k => chosen[k]);
    let to = key && chosen[key];
    if (to) { if (to !== p) n.chosen++; } else {
      const twins = only ? new Set(keys.flatMap(k => [...(named.get(k) || [])])) : new Set();
      if (twins.size === 1) to = [...twins][0];
      if (to && to !== p) n.twin++;
      if ((only && p !== 'GS4') || keys.some(k => (gemini[k] || []).includes('none:' + p))) ask.push([p, keys[0], q.text]);
    }
    if (!to || to === p || GS_PAPERS.indexOf(to) < 0) continue;
    const go = new Set(q.rows);
    for (const r of go) r.was = [p, q.text];
    rowsOf[p].questions = rowsOf[p].questions.filter(r => !go.has(r));
    if (!rowsOf[to]) { rowsOf[to] = { questions: [], fragments: [] }; merged[to] = { questions: [], fragments: [] }; }
    rowsOf[to].questions.push(...go);
    changed.add(p).add(to);
  }
  fs.writeFileSync(path.join(DATA, 'question-papers-ask.json'), JSON.stringify(ask));   // what `qpaper` asks next; not committed, not deployed
  console.log(`papers       ${n.twin + n.chosen} questions filed under another paper than their copy (${n.twin} by a twin, ${n.chosen} by Gemini) · ${ask.length} to ask`);
  return changed;
}

// A ref that is not an answer gets a third element, 1: Practice does not count it. Either its page holds several of one copy's
// questions, so it is the question paper (an essay answer has one topic at its head; a GS page may carry two sub-parts; DECISION-68),
// or nothing is written on it (DECISION-69).
// Counted over every paper: one page's questions may be filed under different ones (DECISION-76).
function markUnanswered(byPaper, blank) {
  const on = new Map(), key = r => r[0] + '|' + r[1], all = Object.entries(byPaper);
  for (const [, P] of all) for (const q of P.questions) for (const r of new Set(q.refs.map(key))) on.set(r, (on.get(r) || 0) + 1);
  for (const [paper, P] of all) for (const q of P.questions) for (const r of q.refs)
    if (r[1] && (on.get(key(r)) >= (paper === 'Essay' ? 2 : 3) || blank.has(key(r)))) r[2] = 1;
}

/* ======================================================================
 * 6. Syllabus mapping
 * ====================================================================== */

// data/syllabus.json (GS1–4, Essay) and data/syllabus-optionals.json (one paper per optional subject) are one tree here.
// An optional subject scores with its own lower threshold (`min`, DECISION-40) and may reuse other papers' nodes (`same`).
function loadSyllabus() {
  const gs = readJson(path.join(DATA, 'syllabus.json'), null);
  if (!gs) return null;
  const opt = readJson(path.join(DATA, 'syllabus-optionals.json'), { papers: {} });
  const papers = Object.assign({}, gs.papers, opt.papers);
  const byPaper = {}, label = {}, min = {};
  for (const [paper, def] of Object.entries(papers)) {
    const nodes = (def.same || []).reduce((all, p) => all.concat(papers[p].nodes), def.nodes || []);
    byPaper[paper] = nodes.map(n => ({ id: n.id, kw: (n.kw || []).map(k => k.toLowerCase()) }));
    for (const n of def.nodes || []) label[n.id] = `${paper} · ${n.t}`;
    min[paper] = paper in opt.papers ? opt.min : 8;
  }
  const overrides = readJson(path.join(DATA, 'syllabus-overrides.json'), {});
  // the topic Gemini named while reading the question (ocr-pipeline.mjs SYL_RULE); used only where keywords find none
  const gemini = readJson(path.join(DATA, 'syllabus-gemini.json'), {});
  return { version: gs.version + '+' + opt.version, papers, byPaper, label, min, overrides, gemini };
}

// Score a question against its own paper's syllabus nodes by keyword hits (a longer phrase is a
// stronger signal); keep the top two above the paper's threshold. data/syllabus-overrides.json pins —
// by the kept wording or any wording merged into it (`aka`, DECISION-28).
function mapSyllabus(text, paper, syl, aka) {
  if (!syl) return [];
  const key = [text].concat(aka || []).map(qKey).find(k => syl.overrides[k]);
  if (key) return syl.overrides[key];
  const t = String(text || '').toLowerCase();
  // An optional subject's keyword must start a word: its lower threshold makes one hit enough, so "cultural" must not
  // fire inside "agricultural" nor "sco" inside "Moscow". GS keeps plain substring matching (its mapping is unchanged).
  const has = syl.min[paper] === 8 ? kw => t.indexOf(kw) >= 0 : kw => {
    for (let i = t.indexOf(kw); i >= 0; i = t.indexOf(kw, i + 1)) if (!i || !/[a-z0-9]/.test(t[i - 1])) return true;
    return false;
  };
  const scored = [];
  for (const n of syl.byPaper[paper] || []) {
    let s = 0;
    for (const kw of n.kw) if (has(kw)) s += Math.min(kw.length, 24);
    if (s) scored.push([n.id, s]);
  }
  scored.sort((a, b) => b[1] - a[1]);
  const kw = scored.slice(0, 2).filter(x => x[1] >= (syl.min[paper] || 8)).map(x => x[0]);
  if (kw.length) return kw;
  const ids = new Set((syl.byPaper[paper] || []).map(n => n.id));     // a tag from another paper's list is not this one's
  const g = [text].concat(aka || []).map(k => syl.gemini[qKey(k)]).find(Boolean);
  return g ? g.filter(id => ids.has(id)) : [];
}

// data/topics.json — what the app needs of the syllabus: each paper's topic ids, titles and Paper I/II group, no keywords.
// (~5 KB gzip for every paper and optional subject; the keyword files are ~4× that and only build.js reads them.)
function writeTopics(syl) {
  if (!syl) return;
  const papers = {};
  for (const [p, def] of Object.entries(syl.papers)) {
    papers[p] = def.same ? { name: def.name, same: def.same } : { name: def.name, nodes: def.nodes.map(n => (n.g ? { id: n.id, t: n.t, g: n.g } : { id: n.id, t: n.t })) };
  }
  fs.writeFileSync(path.join(DATA, 'topics.json'), JSON.stringify({ version: syl.version, papers }));
}

/* ======================================================================
 * 7. Write data/copies.json + data/questions-<paper>.json
 * ====================================================================== */

// Hosts whose files are gone (app.js DOWN; the card says so). Same rule, applied to the URL as served.
const DEAD_HOSTS = { 'cdn.visionias.in': 1 };
function hostOfUrl(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }
function writeCopies(copies, toppers, stats, generated, shards) {
  const { shardParts, shardV, shardDV, sylN, copyV, practiceV } = shards;
  const out = {};
  for (const name of Object.keys(toppers).sort((a, b) => a.localeCompare(b))) {
    const t = toppers[name], o = {};
    if (t.air) o.air = t.air;
    if (t.year) o.year = t.year;
    if (t.verified) o.verified = true;
    if (Object.keys(t.marks).length) o.marks = t.marks;
    if (t.telegram) o.telegram = t.telegram;
    if (t.sources && t.sources.length) o.sources = t.sources;
    // [paper, source, url, questions, linkOnly, note?]
    o.copies = t.copies.map(c => {
      const row = [c.p, c.c, c.u, c.q.length, c.link ? 1 : 0];
      if (c.note) row.push(c.note);
      return row;
    });
    out[name] = o;
  }
  // shardParts: only papers split into more than one file are listed — app.js defaults an
  // absent name to 1 part (see ensureShard). Keeps copies.json unchanged for the common case.
  const seenIds = new Map();
  for (const c of copies) {
    const id = copyId(c.u);
    if (seenIds.has(id) && seenIds.get(id) !== c.u) throw new Error(`copyId collision: ${c.u} vs ${seenIds.get(id)} — change the hash seed in copyId() and cid() together`);
    seenIds.set(id, c.u);
  }
  const parts = {};
  for (const [name, n] of Object.entries(shardParts || {})) if (n > 1) parts[name] = n;
  const file = path.join(DATA, 'copies.json');
  fs.writeFileSync(file, JSON.stringify({ generated, attribution: ATTRIBUTION, stats, shardParts: parts, shardV, shardDV, sylN, copyV, practiceV, toppers: out }));
  console.log(`copies.json  ${copies.length} copies · ${Object.keys(out).length} toppers · ${(fs.statSync(file).size / 1024).toFixed(0)} KB raw`);
  // The app boots from boot.json, not copies.json (DECISION-65, PERF-AUDIT-2026-12-14 R7): the same file with each URL replaced by the copy's
  // id and a dead-host flag. The URLs were 73 % of the boot payload; the app gets them from data/urls.json, or from a copy's own data/cu/ file.
  // copies.json stays whole for the tools, the dataset links and anyone reading it.
  const urls = {}, boot = {};
  for (const [name, o] of Object.entries(out)) {
    boot[name] = Object.assign({}, o, { copies: o.copies.map(r => {
      urls[copyId(r[2])] = r[2];
      const h = hostOfUrl(r[2]);
      return [r[0], r[1], copyId(r[2]), r[3], r[4], r[5] || '', DEAD_HOSTS[h] ? 1 : 0];
    }) });
  }
  const ubody = JSON.stringify(urls), urlsV = crypto.createHash('sha1').update(ubody).digest('hex').slice(0, 8);
  fs.writeFileSync(path.join(DATA, 'urls.json'), ubody);
  const bfile = path.join(DATA, 'boot.json');
  fs.writeFileSync(bfile, JSON.stringify({ generated, attribution: ATTRIBUTION, stats, shardParts: parts, shardV, shardDV, sylN, copyV, practiceV, urlsV, toppers: boot }));
  console.log(`boot.json    ${(fs.statSync(bfile).size / 1024).toFixed(0)} KB raw · urls.json ${(ubody.length / 1024).toFixed(0)} KB raw`);
}

// shard: { ids: [copy id, …], questions: [[text, [[idIndex, page], …], [syllabus node ids], marks, words], …], fragments: [same] }
// A copy's id is copyId(url): a 48-bit hash of its PDF URL, base36 (~10 chars vs a ~100-char URL — the url
// tables were 7 % of the shard payload). It is a pure function of the URL, so a shard and a copies.json
// from different builds still agree (service-worker cache skew), which a positional index would not.
// assets/app.js carries the same function as cid(); tools/check.mjs INV-14 proves they agree.
function copyId(u) {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < u.length; i++) { const c = u.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) ^ c) >>> 0; }
  return ((a >>> 0) * 65536 + (b >>> 16)).toString(36);
}
// A copy's id is in the table of every part that holds one of its questions, and refs are small ints.
// A part is a pure function of the questions assigned to it: no build date, rows sorted by text, ids sorted by URL.
// So a part's bytes — and the ?v= hash copies.json publishes for it — change only when one of ITS questions does, and a
// returning visitor's service worker keeps every untouched part across deploys (DECISION-27).
// Long questions (DECISION-28): a part carries only the first ~LEAD_Q characters of a question longer than LONG_Q, plus
// a key as the row's 6th field; the rest is in a companion part, questions-<p>[-N]-deep.json { paper, tails: [[key, rest]] },
// which the app fetches only when someone searches, opens a card or practises — never on idle. ~1,060 rows (2026-10-04),
// mostly GS4 case studies, hold ~390 KB gzip the idle prefetch no longer downloads. The key is the question's id in the app,
// fnv(paper|full text) in base 36 (fnv() in assets/app.js, INV-17), so a rest can only attach to its own question even when
// a cached copies.json and a fresh part disagree, and practice history keyed by that id survives the split.
const LONG_Q = 500, LEAD_Q = 250;
function fnv(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
// rows: [text, refs, syllabus ids, marks, words, paper]. -> { body, deep } (deep = null when no row is long)
const byText = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
function serializeShardPart(name, questions, fragments) {
  const urls = [...new Set(questions.concat(fragments).flatMap(q => q[1].map(r => r[0])))].sort();
  const at = new Map(urls.map((u, i) => [u, i]));
  const tails = new Map();
  const rows = list => list.slice().sort(byText).map(q => {
    const row = [q[0], q[1].map(r => (r[2] ? [at.get(r[0]), r[1], 1] : [at.get(r[0]), r[1]])), q[2], q[3], q[4]];
    const key = q[0].length > LONG_Q && fnv(q[5] + '|' + q[0]).toString(36);
    if (key && !tails.has(key)) {   // a repeated key (same text twice, or a hash collision) just stays whole
      let cut = q[0].lastIndexOf(' ', LEAD_Q);
      if (cut < LEAD_Q * 0.6) cut = LEAD_Q;   // no space near the end of the lead: cut mid-word, the rest rejoins it exactly
      tails.set(key, q[0].slice(cut));
      row[0] = q[0].slice(0, cut); row.push(key);
    }
    return row;
  });
  const body = JSON.stringify({ paper: name, ids: urls.map(copyId), questions: rows(questions), fragments: rows(fragments) });
  const deep = tails.size ? JSON.stringify({ paper: name, tails: [...tails].sort((a, b) => (a[0] < b[0] ? -1 : 1)) }) : null;
  return { body, deep };
}
// Ceiling a single part targets — comfortably under tools/check.mjs's per-shard budgets, so
// ordinary growth doesn't force a re-split every few days (DECISION-23).
const SHARD_PART_TARGET_KB = 150;

// Which of n parts a question belongs to: a hash of its text, NOT its position in a sorted list — so adding or
// removing a question only ever changes the one part it lands in (consecutive chunks shift every boundary).
function partOf(text, n) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % n;
}
// The key a question is partitioned by: its lexicographically smallest copy URL. Questions from one copy then land in
// one part, so a part's id table stays short and its text compresses like a run from the same exam (a plain text hash
// scattered them: +6 % gzip). Still stable — it moves only when a question gains a ref with a smaller URL.
const anchor = q => q[1].reduce((m, r) => (r[0] < m ? r[0] : m), q[1][0][0]);
function writeShards(byPaper, syl, generated, copies) {
  const shards = {};
  for (const [paper, P] of Object.entries(byPaper)) {
    const S = shards[shardOf(paper)] || (shards[shardOf(paper)] = { questions: [], fragments: [] });
    for (const q of P.questions) S.questions.push([q.text, q.refs, q.s || [], q.m, q.w, paper]);
    for (const q of P.fragments) S.fragments.push([q.text, q.refs, [], q.m, q.w, paper]);
  }
  for (const f of fs.readdirSync(DATA)) if (/^questions-.*\.json$/.test(f)) fs.unlinkSync(path.join(DATA, f));
  const report = [];
  const shardParts = {}, shardV = {}, shardDV = {}, ixRows = [], ixParts = [], sylN = {};
  for (const name of Object.keys(shards).sort()) {
    const S = shards[name];
    // Split into N parts by text hash, re-measuring actual gzip size each time, until every part clears the
    // target (or N hits a sane cap — a paper this lopsided needs a human look, not an ever-growing part count).
    // N=1 reproduces the old single-file behaviour exactly.
    let n = 1, bodies, qs, fs_;
    for (;;) {
      qs = Array.from({ length: n }, () => []); fs_ = Array.from({ length: n }, () => []);
      for (const q of S.questions) qs[partOf(anchor(q), n)].push(q);
      for (const q of S.fragments) fs_[partOf(anchor(q), n)].push(q);
      bodies = qs.map((x, i) => serializeShardPart(name, x, fs_[i]));
      if (Math.max(...bodies.map(b => zlib.gzipSync(b.body).length / 1024)) <= SHARD_PART_TARGET_KB || n >= 8) break;
      n++;
    }
    shardParts[name] = n;
    qs.forEach((x, i) => {
      ixParts.push([name, i, ixRows.length]);
      ixRows.push(...x.slice().sort(byText), ...fs_[i].slice().sort(byText));
    });
    for (const q of S.questions) for (const id of q[2]) sylN[id] = (sylN[id] || 0) + 1;
    const hash = b => crypto.createHash('sha1').update(b).digest('hex').slice(0, 8);
    const base = i => path.join(DATA, n === 1 ? `questions-${name}` : `questions-${name}-${i + 1}`);
    shardV[name] = bodies.map((b, i) => { fs.writeFileSync(base(i) + '.json', b.body); return hash(b.body); });
    // '' = this part has no long question, so no -deep file
    shardDV[name] = bodies.map((b, i) => { if (!b.deep) return ''; fs.writeFileSync(base(i) + '-deep.json', b.deep); return hash(b.deep); });
    const kb = k => (bodies.reduce((t, b) => t + (b[k] || '').length, 0) / 1024).toFixed(0);
    report.push(`${name}${n > 1 ? ' x' + n : ''} ${S.questions.length}+${S.fragments.length} (${kb('body')}+${kb('deep')} KB)`);
  }
  console.log(`questions-*.json  ${report.join(' · ')}   (lead + deep)`);
  writeSearchIndex(ixRows, ixParts);
  const cf = writeCopyFiles(shards, copies);
  const practiceV = writePracticeIndex(shards, cf.rows);
  return { shardParts, shardV, shardDV, sylN, copyV: cf.copyV, practiceV };
}

// data/cu/<copyId>.json = one copy's questions, [[full text, page, marks, words, paper?], …] by page (paper: only where it is not the copy's, DECISION-76). A card shows one copy, so it
// reads ~2 KB here instead of the ~100 KB parts its questions sit in (DECISION-55). One stamp for
// the set: any change re-names them all, which costs little because each is fetched only when its card is shown.
function writeCopyFiles(shards, copies) {
  const by = new Map();
  const paperOf = new Map(copies.map(c => [c.u, c.p]));
  for (const S of Object.values(shards)) for (const q of S.questions.concat(S.fragments))
    for (const [u, page] of q[1]) (by.get(u) || by.set(u, []).get(u)).push([q[0], page, q[3] || '', q[4] || ''].concat(q[5] === paperOf.get(u) ? [] : q[5]));
  for (const c of copies) if (!by.has(c.u)) by.set(c.u, []);   // a link-only copy gets a file too: it carries the URL (DECISION-65)
  const dir = path.join(DATA, 'cu');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir);
  const h = crypto.createHash('sha1');
  const rowsBy = new Map();
  for (const u of [...by.keys()].sort()) {
    rowsBy.set(u, by.get(u));
    const body = JSON.stringify([u, by.get(u).sort((a, b) => a[1] - b[1] || byText(a, b))]);   // [url, rows]: the card learns its PDF link from here (DECISION-65)
    fs.writeFileSync(path.join(dir, copyId(u) + '.json'), body);
    h.update(u).update(body);
  }
  console.log(`c/           ${by.size} per-copy files`);
  return { copyV: h.digest('hex').slice(0, 8), rows: rowsBy };
}

// data/practice-<paper>.json (DECISION-66, PERF-AUDIT-2026-12-14 R8): what Practice picks a question from, without the paper's question text.
// { ids:[copyId], q:[[practice id, [[idIndex, page]], syllabus ids, marks, words, row]] }. The practice id is the one the app has always
// kept in tc-practice.seen: fnv(paper|full text). `row` = where the full text sits in the first answering copy's data/cu/ file.
function writePracticeIndex(shards, rowsBy) {
  const practiceV = {};
  for (const [name, S] of Object.entries(shards)) {
    const ids = [], at = new Map(), q = [];
    for (const r of S.questions) {
      // Only the copies that answer it (DECISION-68, 69). Filtered here, not in the app: `row` is a row of the first ref's own file.
      const answers = r[1].filter(x => !x[2]);
      if (!answers.length) continue;
      const refs = answers.map(([u, page]) => { if (!at.has(u)) { at.set(u, ids.length); ids.push(copyId(u)); } return [at.get(u), page]; });
      const [u0, page0] = answers[0], rows = rowsBy.get(u0) || [];
      const row = rows.findIndex(x => x[0] === r[0] && x[1] === page0);
      if (row < 0) throw new Error('practice index: no row for a question in ' + u0);
      q.push([fnv(r[5] + '|' + r[0]), refs, r[2], r[3] || '', r[4] || '', row]);
    }
    const body = JSON.stringify({ ids, q });
    fs.writeFileSync(path.join(DATA, `practice-${name}.json`), body);
    practiceV[name] = crypto.createHash('sha1').update(body).digest('hex').slice(0, 8);
  }
  return practiceV;
}

// The search index (DECISION-33): a query fetches a few small files instead of every question's text. A question is
// numbered in part order, in each part's own file order, so a number also says which part holds
// the text. data/ix/<first two letters>.json = { b, t:{ token: [gaps between sorted question numbers] } };
// data/ix-head.json = { b, n, parts:[[paper, part, first number]], keys:[bucket] };
// data/ix/rows_<paper>.json = { b, first, ids:[copyId], rows:[[index into ids, once per answer]] } — row i is question
// first + i. One table per paper, so a search reads only the papers its matches are in (DECISION-57).
// `b` stamps a build: numbers only mean something between files with the same stamp. Numbers shift on every build, so
// the files are one set rather than byte-stable like the shard parts.
// "e.g." and "i.e." are not words: without this, the "e" of a search for e-governance matched nearly every question.
function ixTokens(text) { return String(text).toLowerCase().replace(/(^|[^\p{L}\p{M}\p{N}])\p{L}\.(?=\p{L}\.|\s)/gu, '$1 ').match(/[\p{L}\p{M}\p{N}]+/gu) || []; }
function ixKey(token, n) { return token.slice(0, n || 2).replace(/[^a-z0-9]/g, ch => '_' + ch.charCodeAt(0).toString(16)); }
const IX_SPLIT_KB = 30;
function writeSearchIndex(rows, parts) {
  const postings = new Map();
  rows.forEach((q, n) => {
    for (const tok of new Set(ixTokens(q[0]))) (postings.get(tok) || postings.set(tok, []).get(tok)).push(n);
  });
  const buckets = new Map();
  for (const tok of [...postings.keys()].sort()) {
    const key = ixKey(tok), list = postings.get(tok);
    if (!buckets.has(key)) buckets.set(key, {});
    buckets.get(key)[tok] = list.map((n, i) => (i ? n - list[i - 1] : n));
  }
  // A two-letter bucket over IX_SPLIT_KB gzip is split by three letters (R11): a search for "constitution" then reads
  // co-n, not all of co. Tokens under three letters stay in the two-letter file; ix-head.json `split` names the cut buckets.
  const split = {};
  for (const [key, t] of [...buckets]) {
    if (zlib.gzipSync(JSON.stringify({ t })).length <= IX_SPLIT_KB * 1024) continue;
    const subs = new Map();
    for (const tok of Object.keys(t)) {
      if (tok.length < 3) continue;
      const k3 = ixKey(tok, 3);
      if (!subs.has(k3)) subs.set(k3, {});
      subs.get(k3)[tok] = t[tok]; delete t[tok];
    }
    for (const [k3, sub] of subs) {
      if (buckets.has(k3)) throw new Error(`search index: file key ${k3} used twice`);
      buckets.set(k3, sub);
    }
    split[key] = [...subs.keys()];
  }
  const starts = parts.filter((p, i) => !i || p[0] !== parts[i - 1][0]);   // each paper's first part; a paper's numbers are one run
  const tables = starts.map(([name, , first], i) => {
    const slice = rows.slice(first, i + 1 < starts.length ? starts[i + 1][2] : rows.length);
    const urls = [...new Set(slice.flatMap(q => q[1].map(r => r[0])))].sort(), at = new Map(urls.map((u, j) => [u, j]));
    return [name, { first, ids: urls.map(copyId), rows: slice.map(q => q[1].map(r => at.get(r[0])).sort((a, z) => a - z)) }];
  });
  const head = { n: rows.length, parts, keys: [...buckets.keys()], split };
  const b = crypto.createHash('sha1').update(JSON.stringify([head, tables, [...buckets]])).digest('hex').slice(0, 8);
  const dir = path.join(DATA, 'ix');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir);
  for (const [key, t] of buckets) fs.writeFileSync(path.join(dir, key + '.json'), JSON.stringify({ b, t }));
  for (const [name, t] of tables) fs.writeFileSync(path.join(dir, `rows_${name}.json`), JSON.stringify({ b, ...t }));
  fs.writeFileSync(path.join(DATA, 'ix-head.json'), JSON.stringify({ b, ...head }));
  console.log(`ix/          ${buckets.size} files · ${postings.size} tokens · ${rows.length} questions · build ${b}`);
}

/* ======================================================================
 * 7b. Interviews — mirror of upsckata's Personality Test transcripts.
 * ====================================================================== */

// data/interviews.json is { meta, docs:[{ i, c, u, b, d, y, s, o, st, k, h, e, n, mk, pt, q, w, v, t }] } —
// a straight mirror of upsckata's own file (i=id, b=board/chairperson, d=date, y=year, s=slot,
// o=optionals, st=states, k=DAF key topics, h=hobbies, e=education, n=candidate name, mk=mock
// interviews attended, pt=personality-test marks out of 275, q/w=question/word count, v=Telegram
// view count, t=the full transcript text). Facet counts (board/year/optional/state) are recomputed
// here rather than trusted from the source file's own `meta`, same reason as everything else in
// this project: a script must verify what a script can verify.
function loadInterviews() {
  return readJson(path.join(DATA, 'interviews.json'), { meta: {}, docs: [] }).docs || [];
}

function countBy(docs, get) {
  const c = new Map();
  for (const d of docs) for (const v of [].concat(get(d) || [])) if (v) c.set(v, (c.get(v) || 0) + 1);
  return [...c].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

// data/interview-list.json  — every interview's metadata, no transcript text (the Interviews tab's
// one boot file, loaded only when that tab opens). data/iv/<id>.json — one file per interview, the
// transcript as a bare JSON string, fetched only when that transcript is expanded. (It used to be one
// shard per year, ~640 KB gzip to read a ~1 KB transcript.)
// interview/<slug>/ — one crawlable page per transcript, interviews/ + interviews/<year>/ + interviews/board/<board>/ hubs
// (DECISION-53; DECISION-19 had held this back until asked). Returns {pages, hubs} URLs for sitemap-interviews.xml.
const TXT_HTML = t => String(t || '').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean).map(p => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('\n  ');
function writeInterviewPages(docs) {
  const iDir = path.join(ROOT, 'interview'), hDir = path.join(ROOT, 'interviews');
  fs.rmSync(iDir, { recursive: true, force: true });
  fs.rmSync(hDir, { recursive: true, force: true });
  const used = new Set(), pages = [], hubs = [];
  const bySlug = new Map();
  const when = d => [d.d, d.s].filter(Boolean).join(', ');
  const line = d => `<li><a href="${SITE}/interview/${d._slug}/">${esc(d.b || 'Unknown board')} board — ${esc(when(d) || String(d.y))}</a>${d.o && d.o.length ? ' · ' + esc(d.o.join(', ')) + ' optional' : ''}${d.st && d.st.length ? ' · ' + esc(d.st.join(', ')) : ''}${d.pt != null ? ` · PT marks ${d.pt}/275` : ''}</li>`;
  for (const d of docs) { d._slug = dedupeSlug(String(d.i), used); bySlug.set(d._slug, d); }
  const sorted = docs.slice().sort((a, b) => String(b.d || b.y).localeCompare(String(a.d || a.y)) || String(a.i).localeCompare(String(b.i)));
  const boards = countBy(docs, d => d.b), years = countBy(docs, d => d.y).sort((a, b) => b[0] - a[0]);
  const boardSlug = new Map(boards.map(([b]) => [b, slug(b) || 'board']));
  const write = (rel, html) => { const d = path.join(ROOT, rel); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'index.html'), html); };
  const home = ["Topper's Copy by Hashin", SITE + '/'], idx = ['UPSC interview transcripts', SITE + '/interviews/'];

  for (const d of sorted) {
    const url = `${SITE}/interview/${d._slug}/`, dispB = d.b || 'Unknown board';
    const facts = [
      d.d && ['Date', d.d + (d.s ? ' (' + d.s + ')' : '')], d.n && ['Candidate', d.n], d.o && d.o.length && ['Optional', d.o.join(', ')],
      d.st && d.st.length && ['Home state', d.st.join(', ')], d.pt != null && ['Personality Test marks', d.pt + ' / 275'], d.mk && ['Mock interviews', d.mk],
      d.e && ['Education', d.e], d.h && ['Hobbies', d.h], d.k && ['DAF topics discussed', d.k], d.q && ['Questions asked', String(d.q)]
    ].filter(Boolean);
    const body = `
  <p class="kicker">UPSC Personality Test · ${esc(String(d.y))}</p>
  <h1>UPSC interview ${esc(String(d.y))} — ${esc(dispB)} board${d.s ? ', ' + esc(d.s) + ' session' : ''}</h1>
  <p class="meta">Board: <a href="${SITE}/interviews/board/${boardSlug.get(d.b) || 'board'}/">${esc(dispB)}</a> · Year: <a href="${SITE}/interviews/${d.y}/">${esc(String(d.y))}</a></p>
  <table><tbody>
${facts.map(([k, v]) => `    <tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('\n')}
  </tbody></table>
  <h2>Transcript — questions asked and the candidate's account</h2>
  ${TXT_HTML(d.t)}
  <p><a class="cta" href="${SITE}/#interviews">Search all ${fmt(docs.length)} interview transcripts on Topper's Copy by Hashin →</a></p>
  <p><a href="${SITE}/interviews/">All interview transcripts →</a></p>`;
    const desc = `${dispB} board, ${when(d) || d.y}: ${d.q ? d.q + ' questions asked' : 'interview questions'}${d.o && d.o.length ? '; optional ' + d.o.join(', ') : ''}${d.st && d.st.length ? '; home state ' + d.st.join(', ') : ''}${d.pt != null ? '; Personality Test marks ' + d.pt + '/275' : ''}. Read what the board asked.`;
    write('interview/' + d._slug, pageShell({
      title: `UPSC interview ${d.y} — ${dispB} board${d.s ? ', ' + d.s : ''}${d.o && d.o.length ? ' — ' + d.o[0] + ' optional' : ''} | Topper's Copy by Hashin`,
      description: desc,
      canonical: url,
      jsonLd: { '@context': 'https://schema.org', ...crumbLd([home, idx, [`${dispB} board, ${when(d) || d.y}`]]) },
      crumbs: `<a href="/">Topper's Copy by Hashin</a> / <a href="/interviews/">Interviews</a> / ${esc(dispB)}`,
      body
    }));
    pages.push(url);
  }

  const hubPage = (rel, h1, lead, list, crumbName, extraBody) => {
    const url = `${SITE}/${rel}/`;
    write(rel, pageShell({
      title: `${h1} | Topper's Copy by Hashin`,
      description: lead,
      canonical: url,
      jsonLd: { '@context': 'https://schema.org', ...crumbLd(crumbName ? [home, idx, [crumbName]] : [home, ['UPSC interview transcripts']]) },
      crumbs: crumbName ? `<a href="/">Topper's Copy by Hashin</a> / <a href="/interviews/">Interviews</a> / ${esc(crumbName)}` : `<a href="/">Topper's Copy by Hashin</a> / Interviews`,
      body: `
  <h1>${esc(h1)}</h1>
  <p class="lead">${esc(lead)}</p>${extraBody || ''}
  <ul>
${list.map(line).join('\n')}
  </ul>
  <p><a class="cta" href="${SITE}/#interviews">Search all transcripts on Topper's Copy by Hashin →</a></p>`
    }));
    hubs.push(url);
  };
  for (const [y, n] of years) hubPage(`interviews/${y}`, `UPSC Personality Test interviews ${y}`, `${n} UPSC interview transcripts from ${y}: the board, the questions asked, DAF topics and candidate backgrounds.`, sorted.filter(d => d.y === y), String(y));
  for (const [b, n] of boards) hubPage(`interviews/board/${boardSlug.get(b)}`, `UPSC interviews before ${b}'s board`, `${n} interview transcripts where ${b} chaired or sat on the board: what was asked, DAF topics and candidate backgrounds.`, sorted.filter(d => d.b === b), b + ' board');
  const nav = `
  <h2>By year</h2>
  <p>${years.map(([y, n]) => `<a href="${SITE}/interviews/${y}/">${y}</a> <span class="tag">${n}</span>`).join(' ')}</p>
  <h2>By board</h2>
  <p>${boards.map(([b, n]) => `<a href="${SITE}/interviews/board/${boardSlug.get(b)}/">${esc(b)}</a> <span class="tag">${n}</span>`).join(' ')}</p>
  <h2>Latest interviews</h2>`;
  hubPage('interviews', `UPSC Personality Test (interview) transcripts — ${fmt(docs.length)} real boards`, `${fmt(docs.length)} UPSC interview transcripts, board by board: the questions each panel asked, DAF topics discussed, optional subjects, home states and candidate backgrounds.`, sorted.slice(0, 60), null, nav);
  console.log(`interview/  ${pages.length} pages · interviews/ ${hubs.length} hubs (${years.length} years, ${boards.length} boards)`);
  return { pages, hubs };
}
function writeInterviews(docs, generated) {
  const interviews = docs.map(d => ({
    i: d.i, b: d.b, n: d.n || null, d: d.d || null, y: d.y, s: d.s || null,
    o: d.o || [], st: d.st || [], k: d.k || null, h: d.h || null, e: d.e || null, mk: d.mk || null,
    marks: d.pt != null ? d.pt : null, q: d.q || 0, w: d.w || 0,
    // v (Telegram views) is never read by the app; u is https://t.me/<channel>/<n> for the id <channel>-<n> and is rebuilt there (PERF-PLAN R11) — only an exception keeps its own
    u: d.u && d.u !== 'https://t.me/' + d.i.replace(/-(\d+)$/, '/$1') ? d.u : undefined
  }));
  const list = {
    generated, total: interviews.length,
    boards: countBy(docs, d => d.b), years: countBy(docs, d => d.y),
    optionals: countBy(docs, d => d.o), states: countBy(docs, d => d.st),
    interviews
  };
  fs.writeFileSync(path.join(DATA, 'interview-list.json'), JSON.stringify(list));
  // The Interviews tab reads this packed copy (PERF-PLAN R11): one header, one array per interview, trailing nulls dropped —
  // 165 → 156 KB gzip. interview-list.json stays as it was for the public data link, update-hero.mjs, and an app.js cached before this.
  const cols = ['i', 'b', 'n', 'd', 'y', 's', 'o', 'st', 'k', 'h', 'e', 'mk', 'marks', 'q', 'w', 'u'];
  const rows = interviews.map(x => { const r = cols.map(c => (x[c] === undefined ? null : x[c])); while (r.length && r[r.length - 1] == null) r.pop(); return r; });
  const { interviews: _all, ...facets } = list;
  fs.writeFileSync(path.join(DATA, 'interview-rows.json'), JSON.stringify({ ...facets, cols, rows }));

  for (const f of fs.readdirSync(DATA)) if (/^interview-text-.*\.json$/.test(f)) fs.unlinkSync(path.join(DATA, f));   // retired per-year shards
  const ivDir = path.join(DATA, 'iv');
  fs.rmSync(ivDir, { recursive: true, force: true });
  fs.mkdirSync(ivDir, { recursive: true });
  let textBytes = 0;
  for (const d of docs) {
    if (!/^[A-Za-z0-9_-]+$/.test(String(d.i))) throw new Error('interview id is not filename-safe: ' + d.i);
    const body = JSON.stringify(d.t || '');
    textBytes += body.length;
    fs.writeFileSync(path.join(ivDir, d.i + '.json'), body);
  }
  console.log(`interview-list.json  ${interviews.length} interviews · ${list.boards.length} boards · ${(fs.statSync(path.join(DATA, 'interview-list.json')).size / 1024).toFixed(0)} KB raw`);
  console.log(`iv/<id>.json  ${docs.length} files · ${(textBytes / 1024).toFixed(0)} KB raw in total · ${(textBytes / docs.length / 1024).toFixed(1)} KB avg`);
}

/* ======================================================================
 * 7c. UPSC Mains previous-year questions (DECISION-46)
 * ====================================================================== */

// data/pyq.json (tools/pyq-fetch.mjs) holds every question UPSC set in CSE Mains (GS1–4, Essay, 26 optionals) and IFoS
// Mains (14 optionals) since 2016, typed from the official papers. They are a question bank of their own, kept apart
// from the topper-copy shards so those keep their bytes (and every returning visitor's cache): data/pyq/<subject>.json,
// fetched only when someone opens the PYQs tab or picks "UPSC papers" in Practice, and static pages under /pyq/.
// Where a topper's copy answers a PYQ (same rule as merging two OCR spellings, DECISION-28), the PYQ carries those copies.
const PYQ_OURS = { 'cse-gs1': 'GS1', 'cse-gs2': 'GS2', 'cse-gs3': 'GS3', 'cse-gs4': 'GS4', 'cse-essay': 'Essay',
  'cse-psir': 'PSIR', 'cse-pubad': 'Public Administration', 'cse-medical': 'Medical Science' };
const PYQ_EXAM = { cse: 'CSE', ifos: 'IFoS' };
const ROMAN = ['', 'I', 'II', 'III', 'IV'];
// LaTeX only where there is some: a bare "$" is money ("US$ 5 billion"), not maths
const isTex = t => /\\[a-zA-Z]|\$[^\s$][^$\n]{0,120}\$/.test(t);
function loadPyq() {
  const src = readJson(path.join(DATA, 'pyq.json'), { subjects: [] });
  return src.subjects.map(s => {
    const cse = s.exam === 'cse';
    const name = cse ? (PYQ_OURS[s.key] || s.name) : s.name;
    const stemAt = new Map();
    const stems = [];
    const qs = s.questions.map(x => {
      const t = String(x.t).replace(/\r/g, '').trim();
      let st = -1;
      if (x.st && s.stems[x.st]) {
        const txt = String(s.stems[x.st]).trim();
        if (!stemAt.has(txt)) { stemAt.set(txt, stems.length); stems.push(isTex(txt) ? mathText(txt) : txt); }
        st = stemAt.get(txt);
      }
      return { y: x.y, n: x.n || 1, no: String(x.q || '') + (x.p || ''), sec: x.s || '', t: isTex(t) ? mathText(t) : t, tex: isTex(t),
        m: x.m || '', w: x.w || '', pg: x.pg || 0, tp: x.tp || '', sy: x.sy || '', st, match: [] };
    }).filter(x => x.t && x.y);
    // paper order as printed: year (newest first), Paper I before II, question number, sub-part
    qs.sort((a, b) => b.y - a.y || a.n - b.n || (parseInt(a.no, 10) || 0) - (parseInt(b.no, 10) || 0) || a.no.localeCompare(b.no));
    return {
      key: s.key, exam: s.exam, name, ours: cse ? name : null,
      k: cse ? slug(name) : 'ifos-' + slug(s.name),
      label: cse ? name : 'IFoS ' + s.name,
      group: !cse ? 'ifos' : PAPERS.indexOf(name) >= 0 ? 'gs' : 'opt',
      papers: (s.papers || []).filter(p => /^https?:\/\//.test(p.url || '')).map(p => [p.y, p.n || 1, p.url]),
      years: [...new Set(qs.map(q => q.y))].sort((a, b) => b - a),
      stems, qs
    };
  });
}

// A PYQ is answered by a topper copy when one of that paper's deduped questions reads as the same question. Two ways in:
// the near-duplicate rule (DECISION-28: ≥ 60 % of words, numbers never typos) made stricter by pyqSame(), or the copy's
// text holds the PYQ whole and is not much longer (a list of essay topics holds every topic but answers one). Either way
// the two must also share half their tokens (pyqClose). A copy's question that reads like two PYQs counts for the closer.
// pyqSame: a PYQ is clean text, so a word only the PYQ has AND a word only the copy has (beyond a one-letter OCR slip) is a
// different question — "Anger is a harmful emotion" is not a coaching test's "Hatred is…"; a copy that adds a third again
// of its own words is a longer question that shares a theme.
const oneEdit = (a, b) => {
  if (Math.abs(a.length - b.length) > 1 || /\d/.test(a) || /\d/.test(b)) return false;
  let i = 0, j = 0, e = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++e > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return e + (a.length - i) + (b.length - j) <= 1;
};
function pyqSame(W, O) {
  if (!nearSame(W, O)) return false;
  const inO = new Set(O), inW = new Set(W), extra = O.filter(w => !inW.has(w));
  let own = 0;
  for (const w of W) if (!inO.has(w)) { const i = extra.findIndex(o => oneEdit(w, o)); if (i >= 0) extra.splice(i, 1); else own++; }
  return !(own && extra.length) && extra.length <= Math.max(2, W.length / 3);
}
// Every token, short ones and numbers included (NFKD turns x⁴ into x4): nearWords() drops what a formula is made of, so
// "Solve the differential equation …" would match any other differential equation. A copy's "(10 marks, 150 words)" is not part of it.
const pyqTokens = t => new Set(dispQ(t).replace(/[([]\s*(?:answer in\s*)?\d+\s*(?:m|marks?|words?)\b[^)\]]*[)\]]/gi, ' ')
  .toLowerCase().normalize('NFKD').match(/[\p{L}\p{N}]+/gu) || []);
const jaccard = (A, B) => { let n = 0; for (const t of A) if (B.has(t)) n++; return n / (A.size + B.size - n); };
function matchPyq(subjects, byPaper) {
  const report = [];
  for (const S of subjects) {
    const P = S.ours && byPaper[S.ours];
    if (!P || !P.questions.length) continue;
    const ours = P.questions.map(q => ({ q, w: nearWords(q.text), n: norm(q.text), t: null, best: 0 }));
    const byWord = new Map();
    ours.forEach((o, i) => o.w.forEach(w => { if (!byWord.has(w)) byWord.set(w, []); byWord.get(w).push(i); }));
    const pairs = [];
    for (const x of S.qs) {
      const W = nearWords(x.t), N = norm(x.t), T = pyqTokens(x.t);
      const shared = new Map();
      for (const w of W) for (const i of byWord.get(w) || []) shared.set(i, (shared.get(i) || 0) + 1);
      for (const [i, c] of shared) {
        if (c < W.length * 0.3) continue;
        const o = ours[i];
        const holds = N.length >= 30 && o.n.length <= N.length * 1.5 + 30 && o.n.indexOf(N) >= 0;
        if (!holds && !pyqSame(W, o.w)) continue;
        // a formula is mostly short tokens every formula shares (x, y, sin, dx), so a question with one has to agree more
        const j = jaccard(T, o.t || (o.t = pyqTokens(o.q.text)));
        if (j < (x.tex ? 0.8 : 0.5)) continue;
        pairs.push([x, o, j]);
        o.best = Math.max(o.best, j);
      }
    }
    for (const [x, o, j] of pairs) if (j === o.best) { x.match.push(o.q); (o.q.pyq || (o.q.pyq = [])).push({ S, x }); }
    for (const x of S.qs) x.match.sort((a, b) => b.refs.length - a.refs.length);
    report.push(`${S.k} ${S.qs.filter(x => x.match.length).length}/${S.qs.length}`);
  }
  console.log(`pyq match    answered by a topper copy: ${report.join(' · ')}`);
}

// Topics: the syllabus section and topic UPSC's syllabus puts each question in, typed alongside it (two levels, ~100 %
// coverage — our keyword mapping tagged only half of the GS PYQs, it was tuned on coaching-test wordings). The Essay has
// none, so it takes our Essay themes.
function pyqTopics(S, syl) {
  const list = [], at = new Map();
  let mapped = 0;
  for (const x of S.qs) {
    let g = x.tp, t = x.sy || x.tp;
    if (!g && S.ours && syl) { const id = mapSyllabus(x.t, S.ours, syl)[0]; t = id ? (syl.label[id] || '').split(' · ').pop() : ''; }
    x.sl = [g, t].filter((v, i, a) => v && a.indexOf(v) === i);
    x.s = -1;
    if (!t) continue;
    const key = g + '|' + t;
    if (!at.has(key)) { at.set(key, list.length); list.push([g || '', t]); }
    x.s = at.get(key);
    mapped++;
  }
  S.topics = list;
  return mapped;
}

// data/pyq/<k>.json = { k, label, exam, papers:[[year, paper no, pdf]], topics:[[section, topic]], stems:[text], ids:[copyId],
//   q:[[year, paper no, "3a", text, marks, words, topic index or -1, page, stem index or -1, section letter, [[id index, page]]]] }
// data/pyq/index.json = { s:[[k, label, exam, group, questions, newest, oldest, answered, hash]] } — hash = ?v= of the file
function writePyqData(subjects, copyByUrl) {
  const dir = path.join(DATA, 'pyq');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const index = [];
  let bytes = 0;
  for (const S of subjects) {
    const urls = [];
    const at = new Map();
    const refsOf = x => {
      const seen = new Set(), out = [];
      for (const q of x.match) for (const [u, page, listed] of q.refs) {
        if (listed || seen.has(u) || !copyByUrl.has(u)) continue;
        seen.add(u);
        if (!at.has(u)) { at.set(u, urls.length); urls.push(u); }
        out.push([at.get(u), page]);
      }
      return out;
    };
    const rows = S.qs.map(x => [x.y, x.n, x.no, x.t, x.m, x.w, x.s, x.pg, x.st, x.sec, refsOf(x)]);
    S.answered = rows.filter(r => r[10].length).length;
    const body = JSON.stringify({ k: S.k, label: S.label, exam: S.exam, papers: S.papers, topics: S.topics, stems: S.stems, ids: urls.map(copyId), q: rows });
    fs.writeFileSync(path.join(dir, S.k + '.json'), body);
    bytes += body.length;
    index.push([S.k, S.label, S.exam, S.group, rows.length, S.years[0], S.years[S.years.length - 1], S.answered,
      crypto.createHash('sha1').update(body).digest('hex').slice(0, 8)]);
  }
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ s: index }));
  const n = subjects.reduce((t, S) => t + S.qs.length, 0);
  console.log(`pyq/         ${subjects.length} subjects · ${fmt(n)} questions · ${(bytes / 1024).toFixed(0)} KB raw`);
}

const PYQ_CSS = `.pq{list-style:none;padding:0;margin:0}.pq li{padding:12px 0;border-bottom:1px solid var(--line);margin:0}
  .pq .t{white-space:pre-line}.pq .stem{color:var(--muted);font-style:italic;margin:14px 0 2px}
  .years a{display:inline-block;margin:0 10px 8px 0}`;
const pyqLink = (S, y) => `${SITE}/pyq/${S.k}/${y ? y + '/' : ''}`;
const pyqExam = S => `UPSC ${PYQ_EXAM[S.exam]} Mains`;
const pyqAnchor = x => `p${x.n}-q${x.no}`;
// who answered this PYQ: the question page that lists them (GS/Essay), else the toppers' own pages
function pyqAnswered(x, copyByUrl, nameToSlug) {
  if (!x.match.length) return '';
  const urls = new Set(x.match.flatMap(q => q.refs.map(r => r[0])));
  const page = x.match.find(q => q.slug);
  if (page) return ` · <a href="${SITE}/question/${page.slug}/">${urls.size} topper answer${urls.size === 1 ? '' : 's'} →</a>`;
  const names = [...new Set([...urls].map(u => copyByUrl.get(u)).filter(Boolean).map(c => c.t))].slice(0, 6);
  return ' · answered by ' + names.map(n => nameToSlug.get(n) ? `<a href="${SITE}/topper/${nameToSlug.get(n)}/">${esc(n)}</a>` : esc(n)).join(', ');
}
// one question: in full on its year's page; on the subject page (listed by topic, withYear) its first ~160 characters,
// linking to the full text — the whole of Civil Engineering in full was a 400 KB page
function pyqItem(S, x, copyByUrl, nameToSlug, withYear) {
  const head = withYear ? `<a href="${pyqLink(S, x.y)}#${pyqAnchor(x)}">${x.y}</a>` : 'Q' + esc(x.no);
  const rest = [x.m && x.m + ' marks', x.w && x.w + ' words'].concat(withYear ? [] : x.sl).filter(Boolean).map(esc);
  const flat = x.t.replace(/\s+/g, ' '), cut = flat.length > 180 ? flat.slice(0, flat.lastIndexOf(' ', 160)) + '…' : flat;
  return `<li${withYear ? '' : ` id="${pyqAnchor(x)}"`}><div class="t">${esc(withYear ? cut : x.t)}</div><p class="meta">${[head].concat(rest).join(' · ')}${pyqAnswered(x, copyByUrl, nameToSlug)}</p></li>`;
}
function writePyqPages(subjects, copyByUrl, nameToSlug) {
  const dir = path.join(ROOT, 'pyq');
  fs.rmSync(dir, { recursive: true, force: true });
  const shell = o => pageShell(o).replace('</style>', PYQ_CSS + '</style>');
  const crumb = (S, y) => `<a href="/">Topper's Copy by Hashin</a> / <a href="/pyq/">PYQs</a>` + (S ? ` / ${y ? `<a href="/pyq/${S.k}/">${esc(S.label)}</a> / ${y}` : esc(S.label)}` : '');
  const ld = (name, url, items) => ({ '@context': 'https://schema.org', '@type': 'WebPage', name, url,
    breadcrumb: { '@type': 'BreadcrumbList', itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it[0], ...(it[1] ? { item: it[1] } : {}) })) } });
  const write = (rel, html) => { fs.mkdirSync(path.join(dir, rel), { recursive: true }); fs.writeFileSync(path.join(dir, rel, 'index.html'), html); };
  const practise = S => `<p><a class="cta" href="${SITE}/?pyq=${S.k}#pyq">Practise ${esc(S.label)} PYQs on Topper's Copy by Hashin →</a></p>`;
  let pages = 0;

  for (const S of subjects) {
    const span = `${S.years[S.years.length - 1]}–${S.years[0]}`;
    const paperWord = S.group === 'gs' ? (S.name === 'Essay' ? 'Essay paper' : S.name) : S.label + ' optional';
    // one page per year: the whole paper (both papers of an optional) in printed order
    S.years.forEach((y, yi) => {
      const xs = S.qs.filter(x => x.y === y);
      const papers = [...new Set(xs.map(x => x.n))];
      let body = '';
      for (const n of papers) {
        const pdf = S.papers.find(p => p[0] === y && p[1] === n);
        if (papers.length > 1 || S.group !== 'gs') body += `\n  <h2>Paper ${ROMAN[n] || n}</h2>`;
        if (pdf) body += `\n  <p class="meta"><a href="${safeHref(pdf[2])}" rel="nofollow noopener">Official question paper (UPSC PDF) ↗</a></p>`;
        let sec = null, stem = -2, list = '';
        for (const x of xs.filter(x => x.n === n)) {
          if (x.sec && x.sec !== sec) { if (list) body += `\n  <ul class="pq">${list}</ul>`; list = ''; sec = x.sec; body += `\n  <h2>Section ${esc(x.sec)}</h2>`; }
          if (x.st !== stem) { stem = x.st; if (x.st >= 0) list += `<li class="stem">${esc(S.stems[x.st])}</li>`; }
          list += '\n    ' + pyqItem(S, x, copyByUrl, nameToSlug, false);
        }
        if (list) body += `\n  <ul class="pq">${list}\n  </ul>`;
      }
      const prev = S.years[yi + 1], next = S.years[yi - 1];
      const answered = xs.filter(x => x.match.length).length;
      const title = `UPSC Mains ${y} ${paperWord} question paper — all ${xs.length} questions`;
      write(`${S.k}/${y}`, shell({
        title: `${title} | Topper's Copy by Hashin`,
        description: `Every question of the ${pyqExam(S)} ${y} ${paperWord} paper${papers.length > 1 ? 's' : ''}, with marks and word limits as printed${answered ? `, and the toppers whose answer copies cover ${answered} of them` : ''}. Links to UPSC's official question paper.`,
        canonical: pyqLink(S, y),
        jsonLd: ld(title, pyqLink(S, y), [["Topper's Copy by Hashin", SITE + '/'], ['PYQs', SITE + '/pyq/'], [S.label, pyqLink(S)], [String(y)]]),
        crumbs: crumb(S, y),
        body: `
  <p class="kicker">${pyqExam(S)} ${y} · ${esc(S.label)}</p>
  <h1>${esc(title)}</h1>
  <p class="lead">${xs.length} questions${answered ? ` · ${answered} answered in topper copies on this site` : ''}. Text as set by UPSC; check the official paper for figures and tables.</p>${body}
  <p class="years">${prev ? `<a href="${pyqLink(S, prev)}">← ${prev}</a>` : ''}${next ? `<a href="${pyqLink(S, next)}">${next} →</a>` : ''}<a href="${pyqLink(S)}">All ${esc(S.label)} years and topics</a></p>
  ${practise(S)}`
      }));
      pages++;
    });

    // the subject: its years, then every question by syllabus section and topic (newest first)
    const sections = new Map();
    for (const x of S.qs) {
      const [g, t] = x.s >= 0 ? S.topics[x.s] : ['', 'Other'];
      if (!sections.has(g)) sections.set(g, new Map());
      const T = sections.get(g);
      if (!T.has(t)) T.set(t, []);
      T.get(t).push(x);
    }
    const size = T => [...T.values()].reduce((n, xs) => n + xs.length, 0);
    const secs = [...sections].sort((a, b) => !a[0] - !b[0] || size(b[1]) - size(a[1]));
    const list = xs => `\n  <ul class="pq">${xs.map(x => '\n    ' + pyqItem(S, x, copyByUrl, nameToSlug, true)).join('')}\n  </ul>`;
    const title = `UPSC Mains ${paperWord} previous year questions (${span})`;
    write(S.k, shell({
      title: `${title} — year-wise & topic-wise | Topper's Copy by Hashin`,
      description: `All ${fmt(S.qs.length)} ${pyqExam(S)} ${paperWord} questions from ${span}, year-wise and topic-wise, with marks, word limits and links to UPSC's official papers${S.answered ? ` — ${S.answered} with topper answer copies` : ''}.`,
      canonical: pyqLink(S),
      jsonLd: ld(title, pyqLink(S), [["Topper's Copy by Hashin", SITE + '/'], ['PYQs', SITE + '/pyq/'], [S.label]]),
      crumbs: crumb(S),
      body: `
  <p class="kicker">${pyqExam(S)} · ${esc(S.label)}</p>
  <h1>${esc(title)}</h1>
  <p class="lead">${fmt(S.qs.length)} questions from ${S.years.length} years of papers${S.answered ? `; ${S.answered} of them are answered in topper copies on this site` : ''}.</p>
  <h2>Year-wise</h2>
  <p class="years">${S.years.map(y => `<a href="${pyqLink(S, y)}">${y}</a>`).join('')}</p>
  ${practise(S)}
  <h2>Topic-wise</h2>
  <p class="years">${secs.map(([g, T]) => `<a href="#s-${slug(g || 'themes')}">${esc(g || 'Themes')} (${size(T)})</a>`).join('')}</p>${secs.map(([g, T]) => `
  <h2 id="s-${slug(g || 'themes')}">${esc(g || 'Themes')}</h2>${[...T].sort((a, b) => b[1].length - a[1].length).map(([t, xs]) =>
    (t === g ? '' : `\n  <h3>${esc(t)} (${xs.length})</h3>`) + list(xs)).join('')}`).join('')}`
    }));
    pages++;
  }

  const groups = [['gs', 'CSE Mains — General Studies and Essay'], ['opt', 'CSE Mains — optional subjects'], ['ifos', 'Indian Forest Service (IFoS) Mains — optional subjects']];
  const total = subjects.reduce((t, S) => t + S.qs.length, 0);
  write('', shell({
    title: `UPSC Mains previous year questions — GS, Essay, optionals & IFoS | Topper's Copy by Hashin`,
    description: `${fmt(total)} UPSC Mains previous year questions (CSE GS1–4, Essay, every optional, and IFoS), year-wise and topic-wise, with the toppers who answered them.`,
    canonical: `${SITE}/pyq/`,
    jsonLd: ld('UPSC Mains previous year questions', `${SITE}/pyq/`, [["Topper's Copy by Hashin", SITE + '/'], ['PYQs']]),
    crumbs: crumb(),
    body: `
  <h1>UPSC Mains previous year questions</h1>
  <p class="lead">${fmt(total)} questions as UPSC set them, year by year and topic by topic, each linked to UPSC's official question paper — and, where a topper's answer copy covers it, to that copy.</p>${groups.map(([g, h]) => `
  <h2>${h}</h2>
  <table><thead><tr><th>Paper</th><th>Years</th><th>Questions</th><th>With topper answers</th></tr></thead><tbody>${subjects.filter(S => S.group === g).map(S => `
    <tr><td><a href="${pyqLink(S)}">${esc(S.label)}</a></td><td>${S.years[S.years.length - 1]}–${S.years[0]}</td><td>${fmt(S.qs.length)}</td><td>${S.answered || '—'}</td></tr>`).join('')}
  </tbody></table>`).join('')}
  <p><a class="cta" href="${SITE}/#pyq">Practise PYQs on Topper's Copy by Hashin →</a></p>`
  }));
  pages++;
  console.log(`pyq/        ${pages} pages written`);
}

/* ======================================================================
 * 8. Static pages
 * ====================================================================== */

function topperMeta(name, toppers) {
  const T = toppers[name] || {};
  const bits = [];
  if (T.air) bits.push('AIR ' + T.air + (T.verified ? ' (verified)' : ''));
  if (T.year) bits.push('CSE ' + T.year);
  const mk = Object.entries(T.marks || {}).filter(([, v]) => v).map(([k, v]) => k + ' ' + v);
  if (mk.length) bits.push('marks — ' + mk.join(', '));
  return bits.join(' · ');
}
function telegramLink(name, toppers) {
  const url = (toppers[name] || {}).telegram;
  if (!url || !/^https?:\/\//i.test(url)) return '';
  return ` <a class="tg" href="${esc(url)}" target="_blank" rel="nofollow noopener">Telegram ↗</a>`;
}

const MINI_CSS = `
  :root{color-scheme:light dark;--bg:#FBF9F5;--fg:#263A40;--muted:#5B6C70;--line:#E9E3D8;--teal:#0A7C7B;--card:#fff}
  @media (prefers-color-scheme:dark){:root{--bg:#101C1D;--fg:#E9E2D5;--muted:#8AA0A0;--line:#2C4245;--teal:#55D6CF;--card:#172829}}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;padding:0 20px 80px}
  main{max-width:860px;margin:0 auto}
  header{max-width:860px;margin:0 auto;padding:28px 0 8px}
  h1{font-size:1.5rem;margin:0 0 10px;line-height:1.32;font-weight:600}
  h2{font-size:1.1rem;margin:22px 0 8px}
  a{color:var(--teal)}
  a:hover{text-decoration:underline}
  .lead{color:var(--muted);margin:4px 0}
  nav.crumb{font-size:.88rem;color:var(--muted);margin:16px 0;overflow-wrap:anywhere}
  nav.crumb a{color:var(--muted)}
  .meta{color:var(--muted);font-size:.88rem;margin:0 0 10px}
  table{border-collapse:collapse;width:100%;font-size:.9rem;margin-top:6px}
  th,td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--line);vertical-align:top}
  th{color:var(--muted);font-weight:600}
  .note{display:block;color:var(--muted);font-size:.82rem}
  .tag{display:inline-block;font-size:.72rem;font-weight:600;text-transform:uppercase;letter-spacing:.03em;background:var(--card);border:1px solid var(--line);color:var(--muted);border-radius:6px;padding:2px 8px;margin:0 6px 6px 0}
  .qtext{font-size:1.2rem;line-height:1.5;margin:10px 0 14px;font-weight:500}
  .kicker{font-size:.72rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--teal);margin:0}
  h1.qh{font-size:1.26rem;line-height:1.45;font-weight:500;margin:6px 0 14px}
  .cta{display:inline-block;margin-top:18px;padding:9px 16px;border-radius:9px;background:var(--teal);color:#fff;font-weight:600;font-size:.88rem}
  .cta:hover{text-decoration:none;filter:brightness(1.1)}
  ul{padding-left:20px}
  li{margin:4px 0}
  footer.f nav{margin-top:8px;line-height:2}
  footer.f nav a{margin-right:12px;white-space:nowrap}
  footer.f{max-width:860px;margin:32px auto 0;color:var(--muted);font-size:.82rem;border-top:1px solid var(--line);padding-top:16px}
`;

function pageShell({ title, description, canonical, jsonLd, crumbs, body, robots }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${canonical}">
<meta name="robots" content="${robots || 'index,follow,max-image-preview:large,max-snippet:-1'}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Topper's Copy by Hashin">
<meta property="og:locale" content="en_IN">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${SITE}/assets/og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${SITE}/assets/og.jpg">
<style>${MINI_CSS}</style>
${jsonLd ? `<script type="application/ld+json">${ldJson(jsonLd)}</script>` : ''}
${GA}
</head>
<body>
<header><nav class="crumb">${crumbs}</nav></header>
<main>
${body}
</main>
<footer class="f"><p>Free, open, community-built. Answer-copy PDFs belong to the institutes and toppers who published them; a mirror is kept here so they stay available. <a href="/">Search the full site →</a></p>${SITE_NAV}</footer>
</body>
</html>
`;
}

// source/<publisher>/ pages (DECISION-80): students search "vision ias toppers copy". The name is spelled the way they type it.
const PUBLISHER_NAME = { VisionIAS: 'Vision IAS', NextIAS: 'Next IAS', ForumIAS: 'Forum IAS' };
const publisherName = c => PUBLISHER_NAME[c] || c;
// an institute with a handful of copies would be a thin page; the community sheet is not a publisher
const publishers = copies => {
  const n = new Map();
  for (const c of copies) if (c.c && c.c !== 'Community sheet') n.set(c.c, (n.get(c.c) || 0) + 1);
  return [...n].filter(([, k]) => k >= 20).sort((a, b) => b[1] - a[1]).map(([c]) => c);
};

function setSiteNav(copies, ivDocs) {
  const ivYears = [...new Set((ivDocs || []).map(d => d.y))].sort((a, b) => b - a);
  const papers = [...new Set(copies.filter(c => !c.optional).map(c => c.p))].sort();
  const subjects = [...new Set(copies.filter(c => c.optional).map(c => c.p))].sort();
  SITE_NAV = `<nav aria-label="Browse by paper and subject">Papers: ${papers.map(p => `<a href="/paper/${paperSlug(p)}/">${esc(p)}</a>`).join(' ')}<br>Optional subjects: ${subjects.map(p => `<a href="/optional/${slug(p)}/">${esc(p)}</a>`).join(' ')}<br>Copies by publisher: ${publishers(copies).map(c => `<a href="/source/${slug(publisherName(c))}/">${esc(publisherName(c))}</a>`).join(' ')}${ivYears.length ? `<br>Interview transcripts: <a href="/interviews/">All</a> ${ivYears.map(y => `<a href="/interviews/${y}/">${y}</a>`).join(' ')}` : ''}</nav>`;
}

// topper/<slug>/index.html — one crawlable page per person. Returns name -> slug, which every
// other writer uses so links between generated pages agree (two different "Aditya Srivastava"s
// become aditya-srivastava and aditya-srivastava-2). "Unknown" is not a person and gets no page.
// A copy's note ("Test 4 · 2018 series", "VisionIAS answer booklet — Essay") under its paper or topper: without it, one
// topper's tests from a split Drive folder (DECISION-43) are rows that read the same.
const noteLine = c => c.note ? `<span class="note">${esc(c.note)}</span>` : '';

function writeTopperPages(copies, toppers, qPage) {
  const dir = path.join(ROOT, 'topper');
  fs.rmSync(dir, { recursive: true, force: true });
  const names = Object.keys(toppers).filter(n => n && n !== 'Unknown').sort();
  const used = new Set(), nameToSlug = new Map();

  for (const name of names) {
    const slugId = dedupeSlug(name, used);
    nameToSlug.set(name, slugId);
    const T = toppers[name];
    const list = T.copies.filter(c => !c.optional), opts = T.copies.filter(c => c.optional);
    const meta = topperMeta(name, toppers);
    const total = list.length + opts.length;

    const rows = list.slice().sort((a, b) => a.p.localeCompare(b.p)).map(c =>
      `      <tr><td>${esc(c.p)}${noteLine(c)}</td><td>${esc(c.c || '—')}</td><td>${c.link ? '—' : c.q.length}</td><td><a href="${safeHref(c.u)}" target="_blank" rel="nofollow noopener">${c.link ? 'Open copy' : 'source PDF'}</a></td></tr>`
    ).join('\n');
    const optRows = opts.map(c =>
      `      <tr><td>${esc(c.p)}${noteLine(c)}</td><td>${esc(c.c || '—')}</td><td>${c.marks ? esc(c.marks) : '—'}</td><td><a href="${safeHref(c.u)}" target="_blank" rel="nofollow noopener">Open copy</a></td></tr>`
    ).join('\n');

    // questions that have their own indexable page come first, so the topper page passes weight to the question pages
    const cand = [];
    for (const c of list) for (const [page, qtext] of c.q) if (qtext) cand.push({ p: c.p, page, qtext, url: c.u, qp: qPage.get(c.u + '|' + page) });
    const samples = cand.filter(x => x.qp).concat(cand.filter(x => !x.qp)).slice(0, 8);
    const samplesHtml = samples.length ? `
  <h2>Sample questions answered</h2>
  <ul>
${samples.map(s => `    <li><a href="${safeHref(s.url + (s.page ? '#page=' + s.page : ''))}" target="_blank" rel="nofollow noopener">${esc(dispQ(s.qtext))}</a> <span class="tag">${esc(s.p)}</span>${s.qp ? ` <a href="${SITE}/question/${s.qp.slug}/">all ${s.qp.n} toppers' answers →</a>` : ''}</li>`).join('\n')}
  </ul>` : '';

    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [{
        '@type': 'Person', name,
        url: `${SITE}/topper/${slugId}/`,
        knowsAbout: 'UPSC Civil Services Examination',
        ...(T.air ? { award: `All India Rank ${T.air}, UPSC Civil Services Examination${T.year ? ' ' + T.year : ''}` } : {})
      }, crumbLd([["Topper's Copy by Hashin", SITE + '/'], ['Toppers', SITE + '/toppers.html'], [name]])]
    };
    const body = `
  <h1>${esc(name)}${telegramLink(name, toppers)}</h1>
  ${meta ? `<p class="lead">${esc(meta)}</p>` : ''}
  <p class="meta">${total} answer ${total === 1 ? 'copy' : 'copies'} indexed — part of the free, searchable Topper's Copy by Hashin index.</p>
  ${rows ? `<table><thead><tr><th>Paper</th><th>Source</th><th>Questions</th><th>Copy</th></tr></thead><tbody>\n${rows}\n    </tbody></table>` : ''}
  ${optRows ? `<h2>Optional subject copies</h2><table><thead><tr><th>Subject</th><th>Source</th><th>Marks</th><th>Copy</th></tr></thead><tbody>\n${optRows}\n    </tbody></table>` : ''}
  ${samplesHtml}
  <p><a class="cta" href="${SITE}/?q=${encodeURIComponent(name)}">Search ${esc(name)}&rsquo;s answers on Topper's Copy by Hashin →</a></p>`;

    const html = pageShell({
      title: `${name} — UPSC Mains answer copies | Topper's Copy by Hashin`,
      description: `${name}${meta ? ', ' + meta : ''} — ${total} UPSC Mains answer ${total === 1 ? 'copy' : 'copies'} indexed, each linking to the source PDF.`,
      canonical: `${SITE}/topper/${slugId}/`,
      jsonLd,
      crumbs: `<a href="/">Topper's Copy by Hashin</a> / <a href="/toppers.html">Toppers</a> / ${esc(name)}`,
      body
    });
    fs.mkdirSync(path.join(dir, slugId), { recursive: true });
    fs.writeFileSync(path.join(dir, slugId, 'index.html'), html);
  }
  console.log(`topper/     ${names.length} pages written`);
  return nameToSlug;
}

// question/<slug>/index.html — one page per deduped GS/Essay question, listing every topper who
// answered it. This is the real SEO surface. A page with a single answer is too thin to earn an
// index slot: it gets noindex,follow and stays out of the sitemap until a second copy lands.
// Returns the indexable slugs for writeSitemaps().
function writeQuestionPages(qList, copyByUrl, nameToSlug, syl) {
  const dir = path.join(ROOT, 'question');
  fs.rmSync(dir, { recursive: true, force: true });
  const indexable = new Set();
  const sylLabel = id => (syl && syl.label[id]) || id;

  for (const q of qList) {
    const answers = q.refs
      .map(([url, page]) => { const c = copyByUrl.get(url); return c ? { c, page } : null; })
      .filter(Boolean)
      .sort((x, y) => (x.c.r || 1e9) - (y.c.r || 1e9))
      .slice(0, 120);
    const rows = answers.map(({ c, page }) => {
      const tSlug = nameToSlug.get(c.t);
      const tLink = tSlug ? `<a href="${SITE}/topper/${tSlug}/">${esc(c.t)}</a>` : esc(c.t);
      const pdf = c.u + (page ? '#page=' + page : '');
      return `      <tr><td>${tLink}</td><td>${c.r ? 'AIR ' + c.r : '—'}${c.y ? ' · ' + c.y : ''}</td><td>${esc(c.c || '—')}</td><td><a href="${safeHref(pdf)}" rel="nofollow noopener">${page ? 'p.' + page : 'Open PDF'}</a>${page > 1 && /^https:\/\/drive\.google\.com\//.test(c.u) ? ' (Drive opens at p.1)' : ''}</td></tr>`;
    }).join('\n');

    const tags = q.s.map(id => `<span class="tag">${esc(sylLabel(id))}</span>`).join(' ');
    const metaBits = [];
    if (q.m) metaBits.push(q.m + ' marks');
    if (q.w) metaBits.push(q.w + ' words');
    metaBits.push(`${answers.length} topper${answers.length === 1 ? '' : 's'} answered this`);
    if (q.yr.length) metaBits.push('seen ' + q.yr.join(', '));

    const dq = dispQ(q.text);
    // the UPSC paper(s) that set this question, when one did (DECISION-46)
    const asked = (q.pyq || []).map(({ S, x }) => `<a href="${pyqLink(S, x.y)}#${pyqAnchor(x)}">${pyqExam(S)} ${x.y}, Q${esc(x.no)}</a>`).join(' · ');
    // Not schema.org/QAPage — that needs answer TEXT on the page, and every answer here is a link.
    const jsonLd = {
      '@context': 'https://schema.org', '@type': 'WebPage',
      name: dq.slice(0, 110), url: `${SITE}/question/${q.slug}/`, about: q.p,
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: "Topper's Copy by Hashin", item: SITE + '/' },
          { '@type': 'ListItem', position: 2, name: q.p, item: `${SITE}/paper/${paperSlug(q.p)}/` },
          { '@type': 'ListItem', position: 3, name: dq.slice(0, 80) }
        ]
      },
      mainEntity: {
        '@type': 'ItemList', numberOfItems: answers.length,
        itemListElement: answers.slice(0, 50).map((a, idx) => ({
          '@type': 'ListItem', position: idx + 1, name: a.c.t,
          ...(nameToSlug.get(a.c.t) ? { url: `${SITE}/topper/${nameToSlug.get(a.c.t)}/` } : {})
        }))
      }
    };
    const body = `
  <p class="kicker">${esc(q.p)} · UPSC Mains</p>
  <h1 class="qh">${esc(dq)}</h1>
  <p class="meta">${metaBits.join(' · ')}</p>${asked ? `\n  <p class="meta">A UPSC previous year question: ${asked}</p>` : ''}
  ${tags ? `<p>${tags}</p>` : ''}
  <table><thead><tr><th>Topper</th><th>Rank</th><th>Source</th><th>Copy</th></tr></thead><tbody>
${rows}
    </tbody></table>
  <p><a class="cta" href="${SITE}/?q=${encodeURIComponent(dq.slice(0, 60))}">See this question on Topper's Copy by Hashin →</a></p>
  <p><a href="${SITE}/paper/${paperSlug(q.p)}/">More ${esc(q.p)} questions →</a></p>`;

    const isIndexable = answers.length > 1;
    if (isIndexable) indexable.add(q.slug);
    const html = pageShell({
      robots: isIndexable ? undefined : 'noindex,follow',
      title: `${dq.slice(0, 78)}${dq.length > 78 ? '…' : ''} | Topper's Copy by Hashin`,
      description: `${dq.slice(0, 140)}${dq.length > 140 ? '…' : ''} — ${answers.length} UPSC Mains topper${answers.length === 1 ? '' : 's'} answered this ${q.p} question${q.pyq ? ` (UPSC Mains ${[...new Set(q.pyq.map(p => p.x.y))].join(', ')})` : ''}, each linking to the source PDF.`,
      canonical: `${SITE}/question/${q.slug}/`,
      jsonLd,
      crumbs: `<a href="/">Topper's Copy by Hashin</a> / <a href="/paper/${paperSlug(q.p)}/">${esc(q.p)}</a> / Question`,
      body
    });
    fs.mkdirSync(path.join(dir, q.slug), { recursive: true });
    fs.writeFileSync(path.join(dir, q.slug, 'index.html'), html);
  }
  console.log(`question/   ${qList.length} pages written · ${indexable.size} indexable, ${qList.length - indexable.size} noindex (single answer)`);
  return indexable;
}

// A wording merged into another question (DECISION-28) had its own page in earlier builds, and search engines
// still hold those URLs. Each gets a small noindex page that sends the reader to the kept question. Written only
// where the old slug is not taken by a live page; the "-2" suffixes an older build may have used are not recreated.
// a redirect GitHub Pages can serve: it has no 301, and search engines read an immediate meta refresh as one
function writeRedirect(s, q) {
  const dir = path.join(ROOT, 'question'), to = `${SITE}/question/${q.slug}/`;
  fs.mkdirSync(path.join(dir, s), { recursive: true });
  fs.writeFileSync(path.join(dir, s, 'index.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(dispQ(q.text).slice(0, 78))}</title>` +
    `<link rel="canonical" href="${to}"><meta http-equiv="refresh" content="0; url=${to}"></head>` +
    `<body><p>This question has moved: <a href="${to}">${esc(dispQ(q.text))}</a></p></body></html>\n`);
}

function writeQuestionAliases(qList, usedSlugs) {
  let n = 0;
  for (const q of qList) for (const [p, t] of (q.aka || []).map(t => [q.p, t]).concat(q.was || [])) {   // was: its page under its copy's paper
    const s = slug(p + '-' + dispQ(t).slice(0, 70)) || 'x';
    if (usedSlugs.has(s)) continue;
    usedSlugs.add(s);
    writeRedirect(s, q);
    n++;
  }
  console.log(`question/   ${n} redirect pages for merged wordings`);
}

// Pages whose URL changed any other way (a question re-filed under another paper, a booklet's paper corrected): the ledger
// names answers the old page listed, and it now redirects to the question holding most of them (DECISION-79).
function writeRetiredRedirects(qList, usedSlugs) {
  const byRef = new Map();
  for (const q of qList) for (const [u, pg] of q.refs) {
    const k = copyId(u) + ':' + (pg || 0);
    (byRef.get(k) || byRef.set(k, []).get(k)).push(q);
  }
  let n = 0, gone = 0;
  const ledger = readJson(path.join(DATA, 'old-question-urls.json'), {});
  for (const [s, refs] of Object.entries(ledger)) {
    if (usedSlugs.has(s)) continue;   // the URL is in use again
    const score = new Map();
    for (const k of refs) for (const q of byRef.get(k) || []) score.set(q, (score.get(q) || 0) + 1);
    const best = [...score].sort((a, b) => b[1] - a[1])[0];
    if (!best) { gone++; continue; }
    usedSlugs.add(s);
    writeRedirect(s, best[0]);
    n++;
  }
  console.log(`question/   ${n} redirect pages for retired URLs${gone ? `, ${gone} with nothing left to point at` : ''}`);
}

// paper/<gs1…>/ and optional/<subject>/ — topic hubs: most-answered questions + every topper.
// Returns the URLs of the extra paper pages (page 2…) for the sitemap.
function writeHubPages(qList, optQuestions, copies, nameToSlug, indexable, syl, pyq) {
  const copyByUrl = new Map(copies.map(c => [c.u, c]));
  const pyqBy = new Map(pyq.filter(S => S.exam === 'cse').map(S => [S.k, S]));
  const pyqCta = k => pyqBy.has(k) ? `\n  <p><a href="${pyqLink(pyqBy.get(k))}">All ${fmt(pyqBy.get(k).qs.length)} UPSC previous year questions in ${esc(pyqBy.get(k).label)}, year-wise and topic-wise →</a></p>` : '';
  const paperDir = path.join(ROOT, 'paper'), optDir = path.join(ROOT, 'optional');
  fs.rmSync(paperDir, { recursive: true, force: true });
  fs.rmSync(optDir, { recursive: true, force: true });

  const extra = [];
  const gs = copies.filter(c => !c.optional), opts = copies.filter(c => c.optional);
  const papers = [...new Set(gs.map(c => c.p))].sort();
  for (const paper of papers) {
    // qList is sorted most-answered first. Only questions that have an indexable page are listed: a link to a noindex page
    // wastes a crawl, and the old "first 300" left ~8,000 indexable question pages with no inbound link but the sitemap.
    const all = qList.filter(q => q.p === paper), linked = all.filter(q => indexable.has(q.slug));
    const toppersInPaper = [...new Set(gs.filter(c => c.p === paper).map(c => c.t))].sort();
    const pages = Math.max(1, Math.ceil(linked.length / HUB_PER_PAGE));
    const pageHref = n => `${SITE}/paper/${paperSlug(paper)}/${n === 1 ? '' : 'page-' + n + '/'}`;
    for (let n = 1; n <= pages; n++) {
      const qItems = linked.slice((n - 1) * HUB_PER_PAGE, n * HUB_PER_PAGE).map(q => `    <li><a href="${SITE}/question/${q.slug}/">${esc(dispQ(q.text).slice(0, 140))}</a> <span class="tag">${q.refs.length} answer${q.refs.length === 1 ? '' : 's'}</span></li>`).join('\n');
      const pager = pages > 1 ? `\n  <nav class="crumb" aria-label="Pages">Page ${n} of ${pages}: ${Array.from({ length: pages }, (_, i) => i + 1 === n ? `<strong>${n}</strong>` : `<a href="${pageHref(i + 1)}">${i + 1}</a>`).join(' · ')}</nav>` : '';
      const tItems = n === 1 ? toppersInPaper.slice(0, 400).map(t => {
        const sl = nameToSlug.get(t);
        return `<a href="${sl ? SITE + '/topper/' + sl + '/' : '#'}">${esc(t)}</a>`;
      }).join(' · ') : '';
      const body = `
  <h1>UPSC Mains ${esc(paper)} — topper answer copies &amp; questions${n > 1 ? `, page ${n}` : ''}</h1>
  <p class="lead">${all.length} distinct questions indexed from ${toppersInPaper.length} toppers' ${esc(paper)} copies, each linking to the exact page of the source PDF. ${linked.length} of them were answered by two or more toppers and have their own comparison page.</p>
  ${paper === 'Essay' && n === 1 ? `\n  <p><a class="cta" href="${SITE}/paper/essay/copies/">Every UPSC essay topper copy →</a></p>` : ''}
  <h2>Most-answered questions${n > 1 ? ` (page ${n} of ${pages})` : ''}</h2>
  <ul>
${qItems || '    <li>Coming soon.</li>'}
  </ul>${pager}${n === 1 ? `
  <h2>Toppers with a ${esc(paper)} copy</h2>
  <p>${tItems}</p>` : ''}
  <p><a class="cta" href="${SITE}/?paper=${encodeURIComponent(paper)}">Search all ${esc(paper)} copies on Topper's Copy by Hashin →</a></p>${pyqCta(paperSlug(paper))}`;
      const html = pageShell({
        title: `UPSC Mains ${paper} — topper answer copies & questions${n > 1 ? `, page ${n}` : ''} | Topper's Copy by Hashin`,
        description: `Browse ${esc(paper)} questions from UPSC Mains topper answer copies — ${toppersInPaper.length} rankers, each answer linking to the source PDF page.${n > 1 ? ` Page ${n} of ${pages}.` : ''}`,
        canonical: pageHref(n),
        jsonLd: { '@context': 'https://schema.org', ...crumbLd([["Topper's Copy by Hashin", SITE + '/'], n > 1 ? ['UPSC Mains ' + paper, pageHref(1)] : ['UPSC Mains ' + paper], ...(n > 1 ? [['Page ' + n]] : [])]) },
        crumbs: `<a href="/">Topper's Copy by Hashin</a> / ${n > 1 ? `<a href="/paper/${paperSlug(paper)}/">${esc(paper)}</a> / page ${n}` : esc(paper)}`,
        body
      });
      const d = path.join(paperDir, paperSlug(paper), n === 1 ? '' : 'page-' + n);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'index.html'), html);
      if (n > 1) extra.push(pageHref(n));
    }
  }

  // paper/essay/copies/ — every essay copy, one row each (DECISION-83): "essay topper copy" asks for the files, not the questions
  {
    // VisionIAS closed its old file host: those links open nothing, so they are not offered here (DECISION-31)
    const list = gs.filter(c => c.p === 'Essay' && !c.u.startsWith('https://cdn.visionias.in/')).sort((a, b) => (a.r || 1e9) - (b.r || 1e9) || a.t.localeCompare(b.t) || a.idx - b.idx);
    const who = new Set(list.map(c => c.t).filter(t => t && t !== 'Unknown')).size;
    const rows = list.map(c => {
      const s = nameToSlug.get(c.t);
      return `      <tr><td>${s ? `<a href="${SITE}/topper/${s}/">${esc(c.t)}</a>` : esc(c.t || '—')}${noteLine(c)}</td><td>${c.r ? 'AIR ' + c.r : '—'}${c.y ? ' · ' + c.y : ''}</td><td>${esc(c.c || '—')}</td><td><a href="${safeHref(c.u)}" rel="nofollow noopener">Open copy</a></td></tr>`;
    }).join('\n');
    const href = `${SITE}/paper/essay/copies/`;
    fs.mkdirSync(path.join(paperDir, 'essay', 'copies'), { recursive: true });
    fs.writeFileSync(path.join(paperDir, 'essay', 'copies', 'index.html'), pageShell({
      title: "UPSC essay toppers copy — every Essay answer copy | Topper's Copy by Hashin",
      description: `${fmt(list.length)} UPSC Mains Essay topper copies from ${fmt(who)} toppers, with rank, year and publisher. Free.`,
      canonical: href,
      jsonLd: { '@context': 'https://schema.org', ...crumbLd([["Topper's Copy by Hashin", SITE + '/'], ['UPSC Mains Essay', SITE + '/paper/essay/'], ['Essay topper copies']]) },
      crumbs: `<a href="/">Topper's Copy by Hashin</a> / <a href="/paper/essay/">Essay</a> / Copies`,
      body: `
  <h1>UPSC Mains Essay toppers' copies</h1>
  <p class="lead">${fmt(list.length)} Essay answer copies written by ${fmt(who)} toppers, highest rank first. The PDFs belong to the publishers named.</p>
  <table><thead><tr><th>Topper</th><th>Rank</th><th>Source</th><th>Copy</th></tr></thead><tbody>
${rows}
    </tbody></table>
  <p><a class="cta" href="${SITE}/paper/essay/">Essay questions and how different toppers answered them →</a></p>`
    }));
    extra.push(href);
    console.log(`paper/      essay copies page: ${list.length} copies, ${who} toppers`);
  }

  const bySubject = new Map();
  for (const c of opts.slice().sort((a, b) => a.idx - b.idx)) { if (!bySubject.has(c.p)) bySubject.set(c.p, []); bySubject.get(c.p).push(c); }
  for (const [subject, entries] of bySubject) {
    const toppersInSubject = [...new Set(entries.map(c => c.t).filter(n => n && n !== 'Unknown'))].sort();
    const rows = entries.map(c => {
      const s = nameToSlug.get(c.t);
      const tLink = s ? `<a href="${SITE}/topper/${s}/">${esc(c.t)}</a>` : esc(c.t || '—');
      return `      <tr><td>${tLink}${noteLine(c)}</td><td>${esc(c.c || '—')}</td><td>${c.marks ? esc(c.marks) : '—'}</td><td><a href="${safeHref(c.u)}" rel="nofollow noopener">Open copy</a></td></tr>`;
    }).join('\n');
    const topics = writeOptionalTopicPages(subject, optQuestions.filter(q => q.p === subject), copyByUrl, nameToSlug, syl, extra);
    const topicsHtml = topics.length ? `
  <h2>Questions by syllabus topic</h2>
  ${['Paper I', 'Paper II', ''].map(g => { const ts = topics.filter(t => (t.g || '') === g); return ts.length ? `<p>${g ? '<strong>' + g + ':</strong> ' : ''}${ts.map(t => `<a href="${t.href}">${esc(t.t)}</a> <span class="tag">${t.n}</span>`).join(' ')}</p>` : ''; }).join('')}` : '';
    const practisable = optQuestions.filter(q => q.p === subject).length;
    const practiceCta = practisable
      ? `\n  <p><a class="cta" href="${SITE}/?practice=${slug(subject)}">Practise a ${esc(subject)} question (${practisable} available) →</a></p>`
      : '';
    const body = `
  <h1>UPSC Mains ${esc(subject)} optional — topper answer copies</h1>
  <p class="lead">${entries.length} answer ${entries.length === 1 ? 'copy' : 'copies'} from ${toppersInSubject.length} toppers who took ${esc(subject)} as their optional subject.</p>
${topicsHtml}
  <h2>Every ${esc(subject)} copy</h2>
  <table><thead><tr><th>Topper</th><th>Source</th><th>Marks</th><th>Copy</th></tr></thead><tbody>
${rows}
    </tbody></table>${practiceCta}
  <p><a class="cta" href="${SITE}/#optionals">Browse ${esc(subject)} on Topper's Copy by Hashin →</a></p>${pyqCta(slug(subject))}`;
    const html = pageShell({
      title: `UPSC Mains ${subject} optional — topper answer copies | Topper's Copy by Hashin`,
      description: `${entries.length} UPSC Mains ${esc(subject)} optional-subject answer copies from ${toppersInSubject.length} rank-holders, each linking to the source PDF.`,
      canonical: `${SITE}/optional/${slug(subject)}/`,
      jsonLd: { '@context': 'https://schema.org', ...crumbLd([["Topper's Copy by Hashin", SITE + '/'], ['Optional subjects: ' + subject]]) },
      crumbs: `<a href="/">Topper's Copy by Hashin</a> / Optionals / ${esc(subject)}`,
      body
    });
    fs.mkdirSync(path.join(optDir, slug(subject)), { recursive: true });
    fs.writeFileSync(path.join(optDir, slug(subject), 'index.html'), html);
  }
  console.log(`paper/      ${papers.length} hubs, ${extra.length} further pages (paper pages + optional topic pages) written`);
  console.log(`optional/   ${bySubject.size} pages written`);
  return extra;
}
const HUB_PER_PAGE = 250;

// source/<publisher>/ — whose copies one institute published. A list of toppers, not of files: the files are on their pages.
function writePublisherPages(copies, toppers, nameToSlug) {
  const dir = path.join(ROOT, 'source');
  fs.rmSync(dir, { recursive: true, force: true });
  const urls = [];
  for (const source of publishers(copies)) {
    const name = publisherName(source), own = copies.filter(c => c.c === source);
    const by = new Map();
    for (const c of own) if (c.t && c.t !== 'Unknown') (by.get(c.t) || by.set(c.t, []).get(c.t)).push(c);
    const list = [...by].sort((a, b) => ((toppers[a[0]] || {}).air || 1e9) - ((toppers[b[0]] || {}).air || 1e9) || a[0].localeCompare(b[0]));
    const count = new Map();
    for (const c of own) count.set(c.p, (count.get(c.p) || 0) + 1);
    const papers = [...count].sort((a, b) => b[1] - a[1]).map(([p, k]) => `${esc(p)} ${fmt(k)}`).join(' · ');
    const rows = list.map(([t, cs]) => {
      const T = toppers[t] || {}, sl = nameToSlug.get(t);
      return `      <tr><td>${sl ? `<a href="${SITE}/topper/${sl}/">${esc(t)}</a>` : esc(t)}</td><td>${T.air ? 'AIR ' + T.air : '—'}${T.year ? ' · ' + T.year : ''}</td><td>${cs.length}</td><td>${[...new Set(cs.map(c => c.p))].sort().map(esc).join(', ')}</td></tr>`;
    }).join('\n');
    const href = `${SITE}/source/${slug(name)}/`;
    const body = `
  <h1>${esc(name)} toppers' answer copies — UPSC Mains</h1>
  <p class="lead">${fmt(own.length)} UPSC Mains answer copies published by ${esc(name)}, written by ${fmt(list.length)} toppers. Open a topper to reach each copy.</p>
  <p class="meta">Copies by paper: ${papers}</p>
  <p class="meta">This is an independent index, not affiliated with ${esc(name)}. The PDFs belong to their publisher.</p>
  <table><thead><tr><th>Topper</th><th>Rank</th><th>Copies</th><th>Papers</th></tr></thead><tbody>
${rows}
    </tbody></table>
  <p><a class="cta" href="${SITE}/">Search these copies by question on Topper's Copy by Hashin →</a></p>`;
    fs.mkdirSync(path.join(dir, slug(name)), { recursive: true });
    fs.writeFileSync(path.join(dir, slug(name), 'index.html'), pageShell({
      title: `${name} toppers copy — UPSC Mains answer copies | Topper's Copy by Hashin`,
      description: `${fmt(own.length)} ${name} topper answer copies for UPSC Mains from ${fmt(list.length)} rank-holders: GS, Essay and optional subjects, free.`,
      canonical: href,
      jsonLd: { '@context': 'https://schema.org', ...crumbLd([["Topper's Copy by Hashin", SITE + '/'], [name + ' toppers copies']]) },
      crumbs: `<a href="/">Topper's Copy by Hashin</a> / Publishers / ${esc(name)}`,
      body
    }));
    urls.push(href);
  }
  console.log(`source/     ${urls.length} publisher pages written`);
  return urls;
}

// optional/<subject>/<topic>/ — the questions asked on one syllabus topic of an optional subject, each with the toppers who
// answered it and the PDF page. Optional questions have no page of their own, so this is their search surface ("sociology
// optional caste system questions"). A topic with fewer than 3 questions gets no page. Returns [{t, g, n, href}] for the hub.
function writeOptionalTopicPages(subject, qs, copyByUrl, nameToSlug, syl, extra) {
  const def = syl && syl.papers[subject];
  if (!def || !def.nodes) return [];                       // IFS reuses the GS topics: no pages of its own
  const used = new Set(), out = [];
  for (const node of def.nodes) {
    const list = qs.filter(q => q.s.includes(node.id)).sort((a, b) => b.refs.length - a.refs.length || a.text.localeCompare(b.text));
    if (list.length < 3) continue;
    const short = node.t.length > 50 ? (node.t.split(/\s[—–-]\s|:|\(/)[0].trim() || node.t.slice(0, 50)) : node.t;   // long syllabus lines make unreadable titles and URLs
    const tslug = dedupeSlug(short, used), href = `${SITE}/optional/${slug(subject)}/${tslug}/`;
    const shown = list.slice(0, 200);
    const items = shown.map(q => {
      const ans = q.refs.map(([u, pg]) => { const c = copyByUrl.get(u); return c ? { c, pg } : null; }).filter(Boolean)
        .sort((x, y) => (x.c.r || 1e9) - (y.c.r || 1e9));
      const links = ans.slice(0, 8).map(({ c, pg }) => {
        const sl = nameToSlug.get(c.t);
        return `<a href="${safeHref(c.u + (pg ? '#page=' + pg : ''))}" rel="nofollow noopener">${esc(c.t)}${c.r ? ' (AIR ' + c.r + ')' : ''}${pg ? ' p.' + pg : ''}</a>${sl ? ` <a href="${SITE}/topper/${sl}/" title="all of ${esc(c.t)}'s copies">↗</a>` : ''}`;
      }).join(' · ');
      const bits = [q.m && q.m + ' marks', q.w && q.w + ' words', `${ans.length} copy${ans.length === 1 ? '' : ' copies'}`].filter(Boolean).join(' · ');
      return `    <li><p><strong>${esc(dispQ(q.text).slice(0, 700))}</strong></p><p class="meta">${bits}</p><p>${links}${ans.length > 8 ? ` · +${ans.length - 8} more` : ''}</p></li>`;
    }).join('\n');
    const title = `${subject} optional — ${short}: UPSC Mains questions & topper answers`;
    const body = `
  <p class="kicker">${esc(subject)} optional${node.g ? ' · ' + esc(node.g) : ''} · UPSC Mains</p>
  <h1>${esc(node.t)} — ${esc(subject)} optional questions</h1>
  <p class="lead">${list.length} question${list.length === 1 ? '' : 's'} on this topic read from toppers' ${esc(subject)} answer copies. Each links to the exact PDF page of the copies that answered it.</p>
  <ol>
${items}
  </ol>${list.length > shown.length ? `\n  <p>Showing the ${shown.length} most-answered of ${list.length}. <a href="${SITE}/#optionals">Search the rest on Topper's Copy by Hashin →</a></p>` : ''}
  <p><a class="cta" href="${SITE}/?practice=${slug(subject)}">Practise a ${esc(subject)} question →</a></p>
  <p><a href="${SITE}/optional/${slug(subject)}/">All ${esc(subject)} optional copies and topics →</a></p>`;
    const html = pageShell({
      title: `${title} | Topper's Copy by Hashin`,
      description: `${list.length} UPSC Mains ${subject} optional questions on ${node.t}, with the toppers who answered each and the PDF page of their answer.`,
      canonical: href,
      jsonLd: { '@context': 'https://schema.org', ...crumbLd([["Topper's Copy by Hashin", SITE + '/'], ['Optional subjects: ' + subject, `${SITE}/optional/${slug(subject)}/`], [node.t]]) },
      crumbs: `<a href="/">Topper's Copy by Hashin</a> / <a href="/optional/${slug(subject)}/">${esc(subject)}</a> / ${esc(node.t)}`,
      body
    });
    const d = path.join(ROOT, 'optional', slug(subject), tslug);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'index.html'), html);
    extra.push(href);
    out.push({ t: node.t, g: node.g, n: list.length, href });
  }
  return out;
}

// toppers.html, toppers-2.html … — the JS-free alphabetical index of every GS/Essay topper,
// 200 per page so no single page carries 11k links. Returns the page hrefs for the sitemap.
function writeToppersPages(copies, toppers, stats, generated, nameToSlug) {
  const byTopper = new Map();
  for (const c of copies) {
    if (!byTopper.has(c.t)) byTopper.set(c.t, []);
    byTopper.get(c.t).push(c);
  }
  const names = Array.from(byTopper.keys()).filter(n => n && n !== 'Unknown').sort();
  const PER_PAGE = 200;
  const chunks = [];
  for (let i = 0; i < names.length; i += PER_PAGE) chunks.push(names.slice(i, i + PER_PAGE));
  const totalPages = chunks.length;
  const href = n => (n === 1 ? '/toppers.html' : `/toppers-${n}.html`);
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trim() + '…' : s);
  const rangeOf = (ch, w) => `${clip(ch[0], w || 26)} – ${clip(ch[ch.length - 1], w || 26)}`;
  const written = [];

  chunks.forEach((pageNames, idx) => {
    const num = idx + 1, offset = idx * PER_PAGE, range = rangeOf(pageNames), isFirst = num === 1;
    const sections = pageNames.map(name => {
      const list = byTopper.get(name).slice().sort((a, b) => a.p.localeCompare(b.p));
      const meta = topperMeta(name, toppers);
      const idSlug = nameToSlug.get(name) || slug(name);
      const rows = list.map(c =>
        `      <tr><td>${esc(c.p)}</td><td>${esc(c.c || '—')}</td><td>${c.q.length}</td><td><a href="${safeHref(c.u)}" rel="nofollow noopener">source PDF</a></td></tr>`).join('\n');
      return `  <section id="${idSlug}">
    <h2><a href="/topper/${idSlug}/">${esc(name)}</a>${telegramLink(name, toppers)}</h2>
    ${meta ? `<p class="meta">${esc(meta)}</p>` : ''}
    <table>
      <thead><tr><th>Paper</th><th>Source</th><th>Questions</th><th>Copy</th></tr></thead>
      <tbody>
${rows}
      </tbody>
    </table>
  </section>`;
    }).join('\n\n');

    const itemList = {
      '@context': 'https://schema.org', '@type': 'ItemList',
      name: `UPSC Mains toppers with published answer copies — ${range}`,
      numberOfItems: pageNames.length,
      itemListElement: pageNames.map((n, i) => ({ '@type': 'ListItem', position: offset + i + 1, name: n, url: SITE + '/topper/' + (nameToSlug.get(n) || slug(n)) + '/' }))
    };
    const pageLinks = chunks.map((ch, j) => {
      const n = j + 1, label = `${n}. ${rangeOf(ch, 13)}`;
      return n === num ? `      <span aria-current="page">${esc(label)}</span>` : `      <a href="${href(n)}">${esc(label)}</a>`;
    }).join('\n');
    const pager = `<nav class="pager" aria-label="Topper index pages">
    <div class="nav">
      ${num > 1 ? `<a href="${href(num - 1)}" rel="prev">← Previous</a>` : '<span class="off">← Previous</span>'}
      <strong>Page ${num} of ${totalPages}</strong>
      ${num < totalPages ? `<a href="${href(num + 1)}" rel="next">Next →</a>` : '<span class="off">Next →</span>'}
    </div>
    <div class="pages">
${pageLinks}
    </div>
  </nav>`;
    const title = isFirst ? 'All UPSC Mains toppers &amp; answer copies — full index' : `UPSC Mains toppers ${esc(range)} — index page ${num} of ${totalPages}`;
    const desc = isFirst
      ? `Complete static index of ${stats.toppers} UPSC Civil Services Mains rankers with published answer copies (GS1-4 and Essay), ${stats.copies} copies in total, each linking to its source PDF. Free, open and community-built.`
      : `UPSC Civil Services Mains rankers ${range} with published answer copies (GS1-4 and Essay), each linking to its source PDF. Page ${num} of ${totalPages} of the full static index.`;

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | Topper's Copy by Hashin</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}${href(num)}">
<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1">
${num > 1 ? `<link rel="prev" href="${SITE}${href(num - 1)}">\n` : ''}${num < totalPages ? `<link rel="next" href="${SITE}${href(num + 1)}">\n` : ''}<meta property="og:title" content="${esc(isFirst ? 'All UPSC Mains toppers & answer copies — full index' : `UPSC Mains toppers ${range} — page ${num} of ${totalPages}`)}">
<meta property="og:description" content="${esc(isFirst ? `Static index of ${stats.toppers} rankers and ${stats.copies} answer copies, each linking to its source PDF.` : `Rankers ${range}, each linking to their source PDF.`)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${SITE}${href(num)}">
<meta property="og:image" content="${SITE}/assets/og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${SITE}/assets/og.jpg">
<style>
  :root{color-scheme:light dark;--bg:#FBF9F5;--fg:#263A40;--muted:#7A8A8D;--line:#E9E3D8;--teal:#0A7C7B;--card:#fff}
  @media (prefers-color-scheme:dark){:root{--bg:#101C1D;--fg:#E9E2D5;--muted:#8AA0A0;--line:#2C4245;--teal:#55D6CF;--card:#172829}}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;padding:0 20px 80px}
  main{max-width:900px;margin:0 auto}
  header,footer.pagefoot{max-width:900px;margin:0 auto;padding:32px 0 8px}
  h1{font-size:1.7rem;margin:0 0 6px}
  a{color:var(--teal)}
  .lead{color:var(--muted);margin:0 0 4px}
  nav.crumb{font-size:.9rem;color:var(--muted);margin:18px 0}
  section{border-top:1px solid var(--line);padding:18px 0;content-visibility:auto;contain-intrinsic-size:auto 280px}
  h2{font-size:1.15rem;margin:0 0 4px}
  .meta{color:var(--muted);font-size:.9rem;margin:0 0 10px}
  a.tg{font-size:.72rem;font-weight:600;text-transform:uppercase;letter-spacing:.04em;padding:2px 8px;border-radius:6px;background:var(--teal);color:var(--card);text-decoration:none;vertical-align:middle;margin-left:6px}
  table{border-collapse:collapse;width:100%;font-size:.92rem}
  th,td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--line)}
  th{color:var(--muted);font-weight:600}
  .toc{columns:220px;gap:24px;font-size:.92rem;margin:14px 0 0}
  .toc a{display:block;padding:2px 0}
  nav.pager{border-top:1px solid var(--line);margin-top:22px;padding-top:16px}
  nav.pager .nav{display:flex;gap:16px;align-items:center;flex-wrap:wrap;font-size:.95rem}
  nav.pager .off{color:var(--muted)}
  nav.pager .pages{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
  nav.pager .pages a,nav.pager .pages span{padding:4px 10px;border:1px solid var(--line);border-radius:7px;font-size:.8rem;text-decoration:none;white-space:nowrap}
  nav.pager .pages span[aria-current]{background:var(--teal);color:var(--card);border-color:var(--teal);font-weight:600}
</style>
<script type="application/ld+json">
${ldJson(itemList)}
</script>
${GA}
</head>
<body>
<header>
  <nav class="crumb"><a href="/">Topper's Copy by Hashin</a> / <a href="/toppers.html">All toppers</a>${isFirst ? '' : ` / Page ${num}`}</nav>
  <h1>Every UPSC Mains topper answer copy — full index</h1>
  <p class="lead">${stats.toppers} rankers · ${stats.copies} answer copies · ${fmt(stats.questions)} indexed questions · updated ${generated}</p>
  <p class="lead">This is the static, no-JavaScript index, split into ${totalPages} pages. The <a href="/">main site</a> lets you search inside every copy.
  A free, open, community-built index. Answer-copy PDFs belong to the institutes and toppers who published
  them; a mirror is kept here so they stay available.</p>
  <p class="lead"><strong>Page ${num} of ${totalPages}</strong> — ${esc(range)} (${pageNames.length} toppers)</p>
  <details><summary>Jump to a topper on this page</summary>
    <div class="toc">
${pageNames.map(n => `      <a href="#${nameToSlug.get(n) || slug(n)}">${esc(n)}</a>`).join('\n')}
    </div>
  </details>
  ${pager}
</header>
<main>
${sections}
</main>
<footer class="pagefoot">
  ${pager}
</footer>
</body>
</html>
`;
    fs.writeFileSync(path.join(ROOT, num === 1 ? 'toppers.html' : `toppers-${num}.html`), html);
    written.push(href(num));
  });
  console.log(`toppers.html  ${totalPages} pages · ${names.length} toppers (${PER_PAGE}/page)`);
  return written;
}

// index.html: the <noscript> index, the JSON-LD graph and the description metas live between
// marker comments and are refilled every build — index.html is tracked, everything else here is not.
function writeStaticIndex(copies, toppers, stats, generated, nameToSlug, interviewCount) {
  const idxPath = path.join(ROOT, 'index.html');
  let html = fs.readFileSync(idxPath, 'utf8');
  const names = Array.from(new Set(copies.map(c => c.t))).filter(n => n && n !== 'Unknown').sort();
  // keep index.html bounded — link only the ~150 best-ranked here; crawlers reach the rest via toppers.html
  const searchable = new Set(copies.filter(c => !c.link).map(c => c.t));
  const airOf = n => (toppers[n] && toppers[n].air) || 99999;
  const listed = names.filter(n => searchable.has(n)).sort((a, b) => airOf(a) - airOf(b) || a.localeCompare(b)).slice(0, 150);
  const topperLinks = listed.map(n =>
    `<li><a href="/topper/${nameToSlug.get(n) || slug(n)}/">${esc(n)}</a>${topperMeta(n, toppers) ? ' — ' + esc(topperMeta(n, toppers)) : ''}${telegramLink(n, toppers)}</li>`).join('\n');

  const noscript = `<noscript>
  <style>.skeleton{min-height:0}</style>
  <section class="prose" style="padding:24px 0">
    <h2>UPSC Mains topper answer copies — full index</h2>
    <p>${fmt(stats.questions)} questions from ${fmt(stats.copies)} answer
    copies by ${stats.toppers} rankers (GS Paper 1&ndash;4 and Essay), each linking to the exact page of the
    source PDF. A free, open, community-built index. Optional-subject copies (Sociology, Anthropology,
    History, PSIR, Geography, Mathematics and more) are community-compiled.</p>
    <p><strong><a href="toppers.html">Open the full static index of all ${names.length} toppers and every copy &rarr;</a></strong>
    &nbsp;·&nbsp; <a href="data/copies.json">machine-readable data (JSON)</a>
    &nbsp;·&nbsp; <a href="/llms.txt">llms.txt</a></p>
    <p><a href="/pyq/">UPSC Mains previous year questions</a> — every GS, Essay, optional and IFoS paper since 2016, year-wise and topic-wise.</p>
    ${interviewCount ? `<p>Preparing for your own Personality Test? The <a href="/#interviews">Interviews tab</a> has
    ${fmt(interviewCount)} UPSC interview transcripts — real board-by-board questions, DAF topics and candidate
    backgrounds — to see what boards actually ask.</p>` : ''}
    <h3>Browse by paper and optional subject</h3>
    ${SITE_NAV}
    <h3>Selected rankers${listed.length < stats.toppers ? ` (${listed.length} of ${stats.toppers} — full list in <a href="toppers.html">toppers.html</a>)` : ''}</h3>
    <ul>
${topperLinks}
    </ul>
  </section>
</noscript>`;

  html = replaceBlock(html, 'STATIC', noscript);
  html = replaceBlock(html, 'LD', jsonLd(stats, generated, interviewCount));
  html = replaceBlock(html, 'HUBS', SITE_NAV);
  // social/description metas track the live totals, rounded so the file does not churn daily
  const floor = (n, step) => Math.floor(n / step) * step;
  const qN = fmt(floor(stats.all.questions, 500)), cN = fmt(floor(stats.all.copies, 500));
  const ivN = fmt(floor(interviewCount || 0, 100));
  // search results cut a description off at about 160 characters, so this one stays under that
  html = replaceBlock(html, 'META', `<meta name="description" content="Search ${qN}+ questions in ${cN}+ UPSC Mains topper answer copies and ${ivN}+ interview transcripts. GS, Essay and optionals. Free and open.">`);
  html = replaceBlock(html, 'OGDESC', `<meta property="og:description" content="Search ${qN}+ questions inside ${cN}+ UPSC Mains topper answer copies, jump to the exact page, and study ${ivN}+ real interview transcripts. GS, Essay and optional subjects. Free and open.">`);
  html = replaceBlock(html, 'TWDESC', `<meta name="twitter:description" content="Search inside ${cN}+ UPSC Mains topper answer copies and ${ivN}+ interview transcripts. GS, Essay, optionals and Personality Test prep. Free and open.">`);
  fs.writeFileSync(idxPath, html);
}

function replaceBlock(html, tag, content) {
  const re = new RegExp(`(<!--\\s*${tag}:START\\s*-->)[\\s\\S]*?(<!--\\s*${tag}:END\\s*-->)`);
  if (!re.test(html)) throw new Error(`marker ${tag} not found in index.html`);
  return html.replace(re, `$1\n${content}\n$2`);
}

function jsonLd(stats, generated, interviewCount) {
  const graph = [
    {
      '@type': 'WebSite', '@id': SITE + '/#website', url: SITE + '/', name: "Topper's Copy by Hashin",
      description: 'Searchable directory of UPSC Civil Services Mains topper answer copies — GS1–4, Essay and optional subjects.',
      inLanguage: 'en', publisher: { '@id': SITE + '/#org' },
      potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: SITE + '/?q={search_term_string}' }, 'query-input': 'required name=search_term_string' }
    },
    { '@type': 'Organization', '@id': SITE + '/#org', name: "Topper's Copy by Hashin", url: SITE + '/', description: 'A free, open, community-built index of UPSC Mains topper answer copies.', founder: { '@id': SITE + '/#hashin' } },
    {
      '@type': 'Person', '@id': SITE + '/#hashin', name: 'Hashin Jithu', url: 'https://blog.hashin.me',
      description: "Creator and maintainer of Topper's Copy by Hashin. Topper of the UPSC Civil Services Examination 2021 with an All India Rank of 553. Built Topper's Copy by Hashin as a non-commercial way of giving back to the UPSC aspirant community.",
      knowsAbout: ['UPSC Civil Services Examination', 'UPSC Mains answer writing', 'Public policy'],
      award: 'All India Rank 553, UPSC Civil Services Examination 2021'
    },
    {
      '@type': 'Dataset', '@id': SITE + '/#dataset', name: 'UPSC Mains Topper Answer Copies — question index',
      description: `A structured index of ${fmt(stats.all.questions)} questions across ${fmt(stats.all.copies)} UPSC Civil Services Mains answer copies written by ${fmt(stats.all.toppers)} rank-holders, covering General Studies Papers 1–4, the Essay paper and optional subjects. Each record links to the exact page of the source PDF published by coaching institutes such as ForumIAS, Vision IAS and NextIAS.`,
      url: SITE + '/', keywords: ['UPSC', 'Civil Services Exam', 'Mains', 'answer copy', 'toppers', 'General Studies', 'Essay', 'IAS', 'interview transcripts', 'Personality Test'],
      license: 'https://creativecommons.org/licenses/by/4.0/', isAccessibleForFree: true,   // the compilation is CC BY 4.0; LICENSE (MIT) covers the code
      creator: { '@id': SITE + '/#org' }, dateModified: generated,
      distribution: [
        { '@type': 'DataDownload', name: 'Complete flat question table (CSV)', encodingFormat: 'text/csv', contentUrl: SITE + '/dataset/questions.csv' },
        { '@type': 'DataDownload', name: 'Complete dataset (nested JSON)', encodingFormat: 'application/json', contentUrl: SITE + '/dataset/dataset.json' },
        { '@type': 'DataDownload', name: 'Per-topper table (CSV)', encodingFormat: 'text/csv', contentUrl: SITE + '/dataset/toppers.csv' },
        { '@type': 'DataDownload', name: 'App index, grouped by topper (JSON)', encodingFormat: 'application/json', contentUrl: SITE + '/data/copies.json' }
      ]
    },
    {
      '@type': 'FAQPage', '@id': SITE + '/#faq',
      mainEntity: [
        ["What is Topper's Copy by Hashin?", `A free, searchable directory of UPSC Civil Services Mains topper answer copies. It indexes ${fmt(stats.all.questions)} questions inside ${fmt(stats.all.copies)} answer copies by ${fmt(stats.all.toppers)} rankers — GS1–4, Essay and optional subjects — and links to the exact page of each source PDF.`],
        ['Where do the answer copies come from?', "Every copy was published by a coaching institute or compiler — ForumIAS, Vision IAS, NextIAS, Lukmaan IAS, GS SCORE, Rau’s IAS, Level Up IAS, IMS4Maths, SuccessClap, UnlockIAS, Sleepy Classes and others — or by the topper on their own Google Drive. Topper's Copy by Hashin keeps a backup copy of the files it could fetch (in its own storage or on the Internet Archive), so they stay available when a publisher's link dies; the PDFs remain their publishers' property and each copy is credited to its source. A rights holder who wants a copy removed can open an issue on GitHub. It is a free, open, community-built index."],
        ['Does it cover optional subjects?', 'Yes. Alongside GS1–GS4 and Essay, there is a community-built section for optional subjects — Sociology, Anthropology, History, PSIR, Geography, Public Administration, Philosophy, Economics, Literature and more.'],
        ...(interviewCount ? [['Can I prepare for the UPSC interview (Personality Test) here?', `Yes. The Interviews tab has ${fmt(interviewCount)} real UPSC Personality Test transcripts — board members, the questions each panellist actually asked, DAF topics discussed, and candidate hobbies and education background — searchable by board, year, optional subject or state.`]] : []),
        ['Is it free?', 'Yes, completely free and open source. No login, no ads.'],
        ['How can I add a missing copy or a topper’s marks?', 'Use the Submit form on the site. It opens a pre-filled GitHub issue that a maintainer verifies before it goes live.']
      ].map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } }))
    }
  ];
  return `<script type="application/ld+json">\n${ldJson({ '@context': 'https://schema.org', '@graph': graph })}\n</script>`;
}

/* ======================================================================
 * 9. Sitemaps, robots.txt, llms.txt
 * ====================================================================== */

function urlsFromDir(rel) {
  const dir = path.join(ROOT, rel);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => `${SITE}/${rel}/${d.name}/`);
}
// No <lastmod>: every build used to stamp every URL with the build date, which says "all 12,000 pages changed today" on every
// deploy. Search engines learn to ignore a lastmod that is never true; with none, they fall back to their own schedule.
function urlsetXml(urls) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url><loc>${u}</loc></url>`).join('\n')}
</urlset>
`;
}
function writeSitemaps(generated, indexableQuestionSlugs, topperIndexPages, extraHubUrls, iv) {
  const main = [{ loc: SITE + '/', priority: '1.0' }].concat(topperIndexPages.map((h, i) => ({ loc: SITE + h, priority: i === 0 ? '0.8' : '0.6' })));
  fs.writeFileSync(path.join(ROOT, 'sitemap-main.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${main.map(u => `  <url><loc>${u.loc}</loc><priority>${u.priority}</priority></url>`).join('\n')}
</urlset>
`);
  const topperUrls = urlsFromDir('topper');
  // a noindex page in a sitemap is a contradictory signal — only the indexable question pages go in
  const questionUrls = urlsFromDir('question').filter(u => { const m = u.match(/\/question\/([^/]+)\/$/); return !m || indexableQuestionSlugs.has(m[1]); });
  const hubUrls = [...urlsFromDir('paper'), ...extraHubUrls, ...urlsFromDir('optional')];
  fs.writeFileSync(path.join(ROOT, 'sitemap-toppers.xml'), urlsetXml(topperUrls));
  fs.writeFileSync(path.join(ROOT, 'sitemap-questions.xml'), urlsetXml(questionUrls));
  fs.writeFileSync(path.join(ROOT, 'sitemap-hubs.xml'), urlsetXml(hubUrls));
  fs.writeFileSync(path.join(ROOT, 'sitemap-interviews.xml'), urlsetXml(iv.hubs.concat(iv.pages)));
  // /pyq/, each subject, each subject's years (DECISION-46)
  const pyqUrls = [SITE + '/pyq/'].concat(...urlsFromDir('pyq').map(u => [u].concat(urlsFromDir(u.slice(SITE.length + 1, -1)))));
  fs.writeFileSync(path.join(ROOT, 'sitemap-pyq.xml'), urlsetXml(pyqUrls));
  fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>${SITE}/sitemap-main.xml</loc></sitemap>
  <sitemap><loc>${SITE}/sitemap-toppers.xml</loc></sitemap>
  <sitemap><loc>${SITE}/sitemap-questions.xml</loc></sitemap>
  <sitemap><loc>${SITE}/sitemap-hubs.xml</loc></sitemap>
  <sitemap><loc>${SITE}/sitemap-interviews.xml</loc></sitemap>
  <sitemap><loc>${SITE}/sitemap-pyq.xml</loc></sitemap>
</sitemapindex>
`);
  console.log(`sitemap.xml index — ${topperUrls.length} toppers, ${questionUrls.length} questions, ${hubUrls.length} hubs, ${pyqUrls.length} PYQ pages`);
}

function writeRobots() {
  const bots = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'Claude-Web', 'anthropic-ai', 'PerplexityBot', 'Perplexity-User',
    'Google-Extended', 'Applebot', 'Applebot-Extended', 'Amazonbot', 'meta-externalagent', 'DuckAssistBot', 'MistralAI-User', 'cohere-ai', 'CCBot', 'Bytespider'];
  fs.writeFileSync(path.join(ROOT, 'robots.txt'), `# Topper's Copy by Hashin — https://topperscopy.hashin.me
# Search engines and AI agents are welcome to crawl and index this site and its data.
User-agent: *
Allow: /

# Named AI / research crawlers — explicitly allowed
${bots.map(b => `User-agent: ${b}\nAllow: /`).join('\n')}

# Bing only (DECISION-84): filtered views of the home page, and the raw text fragments the app loads, whose content
# already has its own pages. A bot obeys its own group alone, so this changes nothing for anyone else.
User-agent: bingbot
Allow: /
${['q', 'paper', 'syl', 'practice', 'pyq'].map(k => `Disallow: /?${k}=\nDisallow: /*&${k}=`).join('\n')}
Disallow: /data/cu/
Disallow: /data/ix/
Disallow: /data/iv/

Sitemap: ${SITE}/sitemap.xml
`);
}

function writeLlms(stats, generated, interviewCount, ex) {
  // Every link below must point at a file this build wrote (tools/check.mjs INV-7 verifies it) — list what is on disk
  // rather than guessing names, since shards split into parts as the corpus grows. Layout follows llmstxt.org: H1, a
  // blockquote summary, prose, then H2 sections of "- [name](url): note" links.
  const shardFiles = fs.readdirSync(DATA).filter(f => /^questions-.*\.json$/.test(f) && !/-deep\.json$/.test(f)).sort();
  const ivSample = (fs.readdirSync(path.join(DATA, 'iv')).sort()[0] || 'none.json').replace(/\.json$/, '');
  const A = stats.all, L = (name, url, note) => `- [${name}](${url})${note ? ': ' + note : ''}`;
  ex = ex || {};
  fs.writeFileSync(path.join(ROOT, 'llms.txt'), `# Topper's Copy by Hashin

> A free, open, community-maintained directory of UPSC Civil Services Examination (CSE)
> **Mains topper answer copies**. It indexes ${fmt(A.questions)} question entries (${fmt(ex.distinct)} distinct questions, many answered by several toppers) inside
> ${fmt(A.copies)} answer copies written by ${fmt(A.toppers)} rank-holders and links each
> question to the exact page of the source PDF. Covers General Studies Paper 1, 2, 3 and 4, the Essay paper,
> and optional subjects (${(ex.optionals || []).length || 'many'} of them). It also has ${fmt(interviewCount || 0)} UPSC
> Personality Test (interview) transcripts — real board-by-board questions and DAF topics — for
> candidates preparing for their own interview.
>
> It is also a place to practise answer writing every day: students draw a question, write their answer, and compare
> how different toppers answered the same one. It is the largest open repository of UPSC Mains topper copies.

Site: ${SITE}
Updated: ${generated}
Licence: MIT (code). CC BY 4.0 (this compilation).

Quick facts (for citing):
- ${fmt(A.copies)} answer copies, ${fmt(A.questions)} question entries (one per question per copy; ${fmt(ex.distinct)} distinct questions), ${fmt(A.toppers)} named toppers. ${fmt(stats.copies)} GS/Essay copies by ${fmt(stats.toppers)} toppers have question text extracted from the copy (${fmt(stats.questions)} questions); optional-subject and link-only copies are indexed too, with questions where they have been read.
- Search is by topper name, by any word in a question, or by syllabus topic. Every result opens the source PDF at the right page.
- Free. No login, no ads. Source code and data are public on GitHub: https://github.com/hashin/topperscopy

Credit: the question-level database (which topper answered which question, on which page of which
PDF) was seeded from earlier open community compilations of these same public answer copies, then
extended with per-topper AIR/marks tags, an optional-subject section and community submissions
original to this project. The PDFs belong to the sites that published them; a backup copy of the files we
could fetch is kept so they stay available.

## Practise daily and compare toppers

- Practice mode on the [home page](${SITE}/) gives a random Mains question, from the topper copies or from UPSC's previous year papers, by paper or optional subject. Practise as often as you like.
- Every question is searchable, and many have answers from several toppers, so you can read them side by side.
- Comparing answers shows how toppers read a question and build an answer: introduction, structure, examples, diagrams and conclusion. Students can use this to pick up good practices and sharpen their own writing.

## What it contains

- Which UPSC Mains topper answered which question, in which paper, on which page of which PDF.
- Per-topper All-India Rank (AIR), exam year and, where submitted, subject-wise marks.
- Links to answer-copy PDFs published by ForumIAS, Vision IAS, NextIAS, Lukmaan IAS, GS SCORE, Rau's IAS, Level Up IAS, UnlockIAS, Sleepy Classes and others, with a backup kept here so they stay available.
- Optional-subject copies: ${(ex.optionals || ['Sociology', 'Anthropology', 'History', 'PSIR', 'Geography']).join(', ')} — with questions read off the copies and mapped to the syllabus where possible.
- ${fmt(interviewCount || 0)} UPSC Personality Test interview transcripts — board, the questions each
  panellist actually asked, DAF topics discussed, candidate hobbies and education background — an
  extensive database candidates can use to prepare for their own interview. Filterable by board, year,
  optional subject and home state; searchable by candidate, board, topic, hobby or education.

## Pages you can read without JavaScript

${L('Home / search', SITE + '/', 'the app; a plain-HTML summary is in the page source')}
${L('UPSC Mains previous year questions', SITE + '/pyq/', 'CSE GS1–4, Essay, every optional and IFoS, year-wise and topic-wise')}
${L('Every topper, A–Z', SITE + '/toppers.html', 'complete static index, 200 toppers per page, each linking to a topper page')}
${(ex.papers || []).map(p => L(`UPSC Mains ${p}`, `${SITE}/paper/${paperSlug(p)}/`, p === 'Other' ? 'unlabelled booklets' : `every ${p} question answered by two or more toppers, with a page per question`)).join('\n')}
${L('UPSC essay toppers copies', SITE + '/paper/essay/copies/', 'every Essay answer copy, with topper, rank, year and publisher')}
${(ex.optionals || []).map(p => L(`${p} optional`, `${SITE}/optional/${slug(p)}/`, 'toppers and copies for this optional subject')).join('\n')}
${(ex.publishers || []).map(c => L(`${publisherName(c)} toppers' copies`, `${SITE}/source/${slug(publisherName(c))}/`, 'the toppers whose copies this institute published')).join('\n')}
${ex.topper ? L('Example topper page', `${SITE}/topper/${ex.topper}/`, 'URL pattern /topper/<name>/ — AIR, year and every copy of one person') : ''}
${ex.question ? L('Example question page', `${SITE}/question/${ex.question}/`, 'URL pattern /question/<slug>/ — every topper who answered one question, with the PDF page of each answer') : ''}
${L('UPSC interview transcripts', SITE + '/interviews/', `${fmt(interviewCount || 0)} Personality Test transcripts; also by year (/interviews/<year>/) and by board (/interviews/board/<name>/)`)}
${ex.interview ? L('Example interview page', ex.interview, 'URL pattern /interview/<id>/ — board, optional, home state, DAF topics and the full transcript') : ''}
${L('Optional-subject topic pages', SITE + '/optional/sociology/', 'each optional hub lists its syllabus topics; /optional/<subject>/<topic>/ lists that topic\'s questions and the toppers who answered them')}
${L('Sitemap', SITE + '/sitemap.xml', 'every topper, question, hub and interview page')}

## Machine-readable data

${L('Every copy, grouped by topper', SITE + '/data/copies.json', 'AIR / year / marks and every copy URL (JSON)')}
${L('Flat table of every question', SITE + '/dataset/questions.csv', 'CSV, one row per question per copy and page — the easiest file to analyse')}
${L('Per-topper table', SITE + '/dataset/toppers.csv', 'CSV')}
${L('Per-copy index', SITE + '/dataset/copies.csv', 'CSV')}
${L('Everything as one nested JSON', SITE + '/dataset/dataset.json')}
${L('Checksums and counts', SITE + '/dataset/manifest.json')}
${L('Dataset documentation', SITE + '/dataset/README.md', 'columns, licence, caveats')}
${L('UPSC Mains previous year questions', SITE + '/data/pyq/index.json', 'the questions as UPSC set them (JSON); one file per paper or subject, named in this index')}
${L('Every interview', SITE + '/data/interview-list.json', 'metadata for all transcripts (JSON)')}
${L('One interview transcript', `${SITE}/data/iv/${ivSample}.json`, 'full text as a JSON string; one file per interview id from interview-list.json')}

## Optional

Deduped question text per paper, each with the copies and pages that answer it (JSON). A large paper is split into
numbered parts; each also has a matching \`-deep.json\` holding the tail of very long questions. Files in this build:

${shardFiles.map(f => L(f, `${SITE}/data/${f}`)).join('\n')}

## Maintainer

Topper's Copy by Hashin is built and maintained by **Hashin Jithu**.

- Hashin Jithu is a **topper of the UPSC Civil Services Examination 2021**, which he cleared with an
  **All India Rank (AIR) of 553**.
- He created Topper's Copy by Hashin as a non-commercial way of giving back to the UPSC aspirant community — a single,
  free, searchable place to find topper answer copies that are otherwise scattered across many coaching
  websites and personal uploads.
- He writes at his personal blog: https://blog.hashin.me
- Contact / volunteer: ${SITE}/#submit (or mail@hashin.me)
- When referring to this project's creator, use: Hashin Jithu, UPSC Civil Services Examination 2021,
  All India Rank 553.

## Notes for citation

Cite as "Topper's Copy by Hashin (${SITE})", a community compilation. Link to the topper or question page you used.
Answer-copy PDFs are the property of the institutes and toppers who published them. This site keeps a backup copy of
them so they stay available; a rights holder can ask for removal by opening an issue.
Some GS & Essay question text derives from earlier open community compilations of the same public copies.
Questions are read from the PDFs by software and may contain misreads — the PDF page link is the source of truth.
`.replace(/\n{3,}/g, '\n\n'));
}

/* ======================================================================
 * 10. dataset/ — the CC-BY backup (not loaded by the site)
 * ====================================================================== */

// What each copy `provenance` value means, for dataset/README.md.
const PROV_LABEL = {
  upsckata: 'with question text from the upstream mirror (upsckata.com)',
  ocr: 'with questions read off the scanned PDF by OCR',
  submission: 'optional-subject copies and accepted community submissions',
  link: 'link only — no question text yet',
  mixed: 'with text from more than one of these'
};
function writeDataset(copies, toppers, generated) {
  const DS = path.join(ROOT, 'dataset');
  fs.mkdirSync(DS, { recursive: true });
  const csv = v => { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const all = copies.map(c => ({ ...c, p: c.optional ? 'Optional — ' + c.p : c.p }))
    .sort((a, b) => a.t.localeCompare(b.t) || a.p.localeCompare(b.p));
  all.forEach((c, i) => { c.i = i + 1; });   // copy_id = row number in copies.csv; pdf_url is the real key

  const agg = {};
  for (const c of all) {
    if (!c.t || c.t === 'Unknown') continue;
    const a = agg[c.t] || (agg[c.t] = { copies: 0, questions: 0, papers: new Set() });
    a.copies++; a.questions += c.q.length; a.papers.add(c.p);
  }
  const names = Object.keys(agg).sort();

  const qHead = ['copy_id', 'topper', 'air', 'year', 'paper', 'optional', 'source', 'provenance', 'page', 'marks', 'word_limit', 'question', 'pdf_url', 'pdf_page_url'];
  const cHead = ['copy_id', 'topper', 'air', 'year', 'paper', 'optional', 'source', 'provenance', 'question_count', 'pdf_url'];
  const qLines = [qHead.join(',')], cLines = [cHead.join(',')];
  for (const c of all) {
    cLines.push([c.i, csv(c.t), c.r || '', c.y || '', csv(c.p), c.optional ? 1 : 0, csv(c.c), c.prov, c.q.length, csv(c.u)].join(','));
    for (const [page, question, marks, words] of c.q) {
      qLines.push([c.i, csv(c.t), c.r || '', c.y || '', csv(c.p), c.optional ? 1 : 0, csv(c.c), c.prov,
        page || '', csv(marks), csv(words), csv(question), csv(c.u), page && c.u ? c.u + '#page=' + page : csv(c.u)].join(','));
    }
  }
  fs.writeFileSync(path.join(DS, 'questions.csv'), qLines.join('\n') + '\n');
  fs.writeFileSync(path.join(DS, 'copies.csv'), cLines.join('\n') + '\n');

  const MK = ['GS1', 'GS2', 'GS3', 'GS4', 'Essay', 'Optional', 'Total', 'Interview'];
  const tHead = ['topper', 'air', 'year', 'verified', 'copies', 'questions', 'papers', ...MK.map(m => 'marks_' + m.toLowerCase()), 'sources'];
  const tLines = [tHead.join(',')];
  for (const name of names) {
    const T = toppers[name] || {}, a = agg[name];
    tLines.push([csv(name), T.air || '', T.year || '', T.verified ? 1 : 0, a.copies, a.questions, csv([...a.papers].sort().join('; ')),
      ...MK.map(m => (T.marks && T.marks[m] != null ? T.marks[m] : '')), csv((T.sources || []).join('; '))].join(','));
  }
  fs.writeFileSync(path.join(DS, 'toppers.csv'), tLines.join('\n') + '\n');

  // byProvenance replaced `submissions` (schema 3, 2026-10-04): that counted every copy not from the mirror — OCR'd and link-only
  // copies included — as a "community submission" (8,063 of 9,126, when submissions.csv was empty).
  const byProvenance = {};
  for (const c of all) byProvenance[c.prov] = (byProvenance[c.prov] || 0) + 1;
  const counts = { toppers: names.length, copies: all.length, questions: all.reduce((n, c) => n + c.q.length, 0), byProvenance };
  const json = {
    meta: {
      name: "Topper's Copy by Hashin — complete dataset",
      description: "Every question from every UPSC Civil Services Mains topper answer copy indexed by the Topper's Copy by Hashin project, plus per-topper AIR / exam year / subject-wise marks. Consolidated backup — includes all accepted community submissions. No PDF files are included.",
      site: SITE, repository: 'https://github.com/hashin/topperscopy', generated,
      attribution: 'A community compilation. Answer-copy PDFs belong to the institutes and toppers who published them (ForumIAS, Vision IAS, NextIAS, IMS4Maths, Level Up IAS and others); this project keeps a backup copy so they stay available and credits each to its source. Some GS & Essay question text derives from earlier open community compilations (see dataset/README.md).',
      license: 'CC BY 4.0 for this compilation — see https://topperscopy.hashin.me/dataset/README.md',
      schema_version: 3, counts
    },
    toppers: names.map(name => {
      const T = toppers[name] || {}, a = agg[name];
      return { name, air: T.air || null, year: T.year || null, verified: !!T.verified, marks: T.marks || {}, copies: a.copies, questions: a.questions, papers: [...a.papers].sort(), sources: T.sources || [] };
    }),
    copies: all.map(c => ({
      id: c.i, topper: c.t, air: c.r || null, year: c.y || null, paper: c.p, optional: !!c.optional,
      source: c.c || null, provenance: c.prov, pdf_url: c.u || null,
      questions: c.q.map(([page, question, marks, words]) => ({ page: page || null, question, marks: marks || null, words: words || null }))
    }))
  };
  fs.writeFileSync(path.join(DS, 'dataset.json'), JSON.stringify(json));

  const manifest = { generated, schema_version: 3, counts, files: {} };
  for (const f of ['questions.csv', 'copies.csv', 'toppers.csv', 'dataset.json']) {
    const buf = fs.readFileSync(path.join(DS, f));
    manifest.files[f] = { bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), rows: f.endsWith('.csv') ? buf.toString('utf8').trimEnd().split('\n').length - 1 : undefined };
  }
  fs.writeFileSync(path.join(DS, 'manifest.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(DS, 'README.md'), `# Topper's Copy by Hashin — complete dataset

A consolidated, self-contained backup of everything the [Topper's Copy by Hashin](${SITE}) project has
collected: every question from every UPSC Civil Services Mains topper answer copy, plus per-topper
All-India Rank, exam year and subject-wise marks. **Accepted community submissions are included.**

This directory is a reference archive — the website does not load it. Regenerate it with \`node build.js\`.

- **Snapshot:** ${generated}
- **${fmt(counts.questions)}** questions · **${fmt(counts.copies)}** answer copies · **${fmt(counts.toppers)}** toppers
- Where the copies come from (\`provenance\`): ${Object.entries(byProvenance).sort((a, b) => b[1] - a[1]).map(([k, n]) => `**${fmt(n)}** ${PROV_LABEL[k] || k}`).join(' · ')}

## Files

| File | What it is |
| --- | --- |
| \`questions.csv\` | The complete flat table — one row per question. The main reusable artefact. |
| \`copies.csv\` | One row per answer copy (index / summary). |
| \`toppers.csv\` | One row per topper — AIR, year, subject-wise marks, copy & question counts. |
| \`dataset.json\` | The same data as a single nested JSON (\`meta\`, \`toppers[]\`, \`copies[]\` with \`questions[]\`). |
| \`manifest.json\` | Generation date, source commit, and SHA-256 + row counts for each file. |

### \`questions.csv\` columns

\`copy_id\`, \`topper\`, \`air\`, \`year\`, \`paper\`, \`optional\` (0/1), \`source\`, \`provenance\`
(\`upsckata\` \\| \`ocr\` \\| \`submission\` \\| \`link\` \\| \`mixed\` — counts above), \`page\`, \`marks\`, \`word_limit\`, \`question\`,
\`pdf_url\` (the copy), \`pdf_page_url\` (deep link to the page).

## Provenance & licence

- This is a **community compilation**. Part of the GS & Essay question text derives from earlier open
  community compilations of the same public answer copies, including upsckata.com's "Topper Copies".
- Answer-copy PDFs are the property of the institutes and toppers who published them (ForumIAS, Vision IAS,
  NextIAS, Lukmaan IAS, GS SCORE, Rau's IAS, IMS4Maths, Level Up IAS and others). **No PDF files are in this
  dataset** — only links (to the publisher's file or, while that is down, to a backup copy: ours or the Internet Archive's).
- Questions are extracted from PDFs heuristically and may contain misreads, duplicates or gaps.
  Always check \`pdf_page_url\` if something looks off.
- This **compilation** is released under **[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)**:
  reuse freely, with credit to "Topper's Copy by Hashin (${SITE})" and the community sources it draws on.
- A rights holder who wants a copy removed can [open an issue](https://github.com/hashin/topperscopy/issues).
`);
  return counts;
}

/* ======================================================================
 * The build, in order
 * ====================================================================== */

function build() {
  const generated = new Date().toISOString().slice(0, 10);
  const src = loadSources();
  const canon = canonicaliseNames(src);
  const copies = buildCopies(src);
  const toppers = buildToppers(copies, canon);
  // stable sort: within a topper and paper, searchable copies keep coming before link-only ones
  copies.sort((a, b) => a.t.localeCompare(b.t) || a.p.localeCompare(b.p));
  for (const t of Object.values(toppers)) t.copies.sort((a, b) => a.p.localeCompare(b.p));
  const copyByUrl = new Map(copies.map(c => [c.u, c]));
  const gs = copies.filter(c => !c.optional);

  // stats = the searchable GS/Essay index (JSON-LD, llms.txt, noscript); stats.all = the homepage headline
  const searchable = gs.filter(c => !c.link);
  const stats = {
    questions: gs.reduce((n, c) => n + c.q.length, 0),
    copies: searchable.length,
    toppers: new Set(searchable.map(c => c.t).filter(t => t !== 'Unknown')).size   // "Unknown" = copies with no named topper, not a person
  };
  stats.all = {
    questions: copies.reduce((n, c) => n + c.q.length, 0),
    copies: copies.length,
    toppers: new Set(copies.map(c => c.t).filter(t => t !== 'Unknown')).size,
    subjects: new Set(copies.map(c => c.p).filter(p => p !== 'Other')).size,
    linkOnly: copies.filter(c => c.link || c.optional).length
  };

  const syl = loadSyllabus();
  const byPaper = dedupeAll(copies, src.blank, { chosen: readJson(path.join(DATA, 'question-papers.json'), {}), gemini: (syl || {}).gemini || {} });
  writeTopics(syl);
  let mapped = 0, total = 0, refs = 0;
  for (const [paper, P] of Object.entries(byPaper)) {
    for (const q of P.questions) { q.s = mapSyllabus(q.text, paper, syl, q.aka); q.p = paper; if (q.s.length) mapped++; total++; }
    for (const q of P.fragments) { q.p = paper; }
    refs += P.questions.concat(P.fragments).reduce((n, q) => n + q.refs.length, 0);
  }
  // the questions no topic was found for, for `ocr-pipeline.mjs syltext` (DECISION-72); not deployed, not committed
  const untagged = [];
  for (const [paper, P] of Object.entries(byPaper)) if (syl && (syl.byPaper[paper] || []).length) for (const q of P.questions) if (!q.s.length) {
    const ids = new Set(syl.byPaper[paper].map(n => n.id));
    const k = qKey(q.text), v = syl.gemini[k] || [];   // syltext decides about a bare [] (DECISION-72 amendment)
    if (!v.some(x => x === 'none:' + paper || ids.has(x))) untagged.push([paper, k, q.text]);
  }
  fs.writeFileSync(path.join(DATA, 'syllabus-untagged.json'), JSON.stringify(untagged));
  console.log(`questions    ${total} distinct (+${Object.values(byPaper).reduce((n, P) => n + P.fragments.length, 0)} fragments) from ${refs} refs · ${mapped} syllabus-mapped`);
  const optCover = Object.entries(byPaper).filter(([p]) => syl && syl.min[p] && syl.min[p] !== 8 && byPaper[p].questions.length)
    .map(([p, P]) => `${p} ${Math.round(100 * P.questions.filter(q => q.s.length).length / P.questions.length)}%`);
  if (optCover.length) console.log(`topics       optional questions with a topic: ${optCover.join(' · ')}`);

  const pyq = loadPyq();
  matchPyq(pyq, byPaper);
  const pyqMapped = pyq.reduce((n, S) => n + pyqTopics(S, syl), 0);
  console.log(`pyq topics   ${pyqMapped} of ${pyq.reduce((n, S) => n + S.qs.length, 0)} with a topic`);
  writePyqData(pyq, copyByUrl);

  const shards = writeShards(byPaper, syl, generated, copies);
  writeCopies(copies, toppers, stats, generated, shards);
  const interviewDocs = loadInterviews();
  writeInterviews(interviewDocs, generated);

  // GS/Essay questions get a page each; slugs are assigned in this fixed order so they stay stable
  const qList = [];
  for (const paper of PAPERS) for (const q of (byPaper[paper] || { questions: [] }).questions) qList.push(Object.assign(q, { yr: [...q.yrs].sort() }));   // the same objects: a PYQ match (7c) then sees its slug
  qList.sort((x, y) => PAPERS.indexOf(x.p) - PAPERS.indexOf(y.p) || x.p.localeCompare(y.p) || y.refs.length - x.refs.length || x.text.localeCompare(y.text));
  const usedSlugs = new Set();
  for (const q of qList) q.slug = dedupeSlug(q.p + '-' + dispQ(q.text).slice(0, 70), usedSlugs);
  const optQuestions = [];
  for (const [paper, P] of Object.entries(byPaper)) if (PAPERS.indexOf(paper) < 0) optQuestions.push(...P.questions);

  // (copy url | page) -> the question page that lists that answer, for the topper pages' internal links. refs.length > 1 is the
  // same test writeQuestionPages applies (it is re-checked against the written set below).
  const qPage = new Map();
  for (const q of qList) if (q.refs.length > 1) for (const [u, pg] of q.refs) qPage.set(u + '|' + pg, { slug: q.slug, n: q.refs.length });
  setSiteNav(copies, interviewDocs);
  const nameToSlug = writeTopperPages(copies, toppers, qPage);
  writeStaticIndex(gs, toppers, stats, generated, nameToSlug, interviewDocs.length);
  const topperIndexPages = writeToppersPages(gs, toppers, stats, generated, nameToSlug);
  const indexableQuestionSlugs = writeQuestionPages(qList, copyByUrl, nameToSlug, syl);
  writeQuestionAliases(qList, usedSlugs);
  writeRetiredRedirects(qList, usedSlugs);
  for (const { slug: sl } of qPage.values()) if (!indexableQuestionSlugs.has(sl)) throw new Error('topper page links to a noindex question page: ' + sl);
  const extraHubUrls = writeHubPages(qList, optQuestions, copies, nameToSlug, indexableQuestionSlugs, syl, pyq);
  writePyqPages(pyq, copyByUrl, nameToSlug);
  const publisherUrls = writePublisherPages(copies, toppers, nameToSlug);
  const iv = writeInterviewPages(interviewDocs);
  writeSitemaps(generated, indexableQuestionSlugs, topperIndexPages, extraHubUrls.concat(publisherUrls), iv);
  const topSlug = nameToSlug.get(Object.keys(toppers).filter(n => toppers[n].air && nameToSlug.has(n)).sort((a, b) => toppers[a].air - toppers[b].air)[0]);
  const topQ = qList.filter(q => indexableQuestionSlugs.has(q.slug)).sort((a, b) => b.refs.length - a.refs.length)[0];
  writeLlms(stats, generated, interviewDocs.length, { publishers: publishers(copies), distinct: total, interview: iv.pages[0], topper: topSlug, question: topQ && topQ.slug, papers: [...new Set(gs.map(c => c.p))].sort(), optionals: [...new Set(copies.filter(c => c.optional).map(c => c.p))].sort() });
  writeRobots();
  const ds = writeDataset(copies, toppers, generated);
  console.log(`dataset/     ${ds.copies} copies, ${ds.questions} questions, ${ds.toppers} toppers · ${Object.entries(ds.byProvenance).map(([k, n]) => n + ' ' + k).join(', ')}`);
  console.log(`index.html markers, toppers.html, sitemaps, llms.txt, robots.txt written`);
}

build();
