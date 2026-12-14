/* Topper's Copy by Hashin — the whole client. A free, open, community-built index of UPSC Mains topper answer copies.
 *
 * Data it reads (all written by build.js):
 *   data/boot.json                every copy, grouped by topper, each by its cid and host — the only file needed to boot
 *   data/urls.json                the PDF URLs, fetched on idle or when a link is first drawn (R7, DECISION-67)
 *   data/questions-<paper>[-N].json  one shard per paper (numbered parts once split): a table of copy ids
 *                                 (cid(url), see below), then
 *                                 [text, [[idIndex, page], …], [syllabus ids], marks, words, key?] per question —
 *                                 a long question carries only its first ~250 chars and a key; the rest is in
 *   data/questions-<paper>[-N]-deep.json  { tails: [[key, rest], …] }, fetched only when someone searches, opens
 *                                 a card or practises (DECISION-28)
 *   data/topics.json              every paper's and optional subject's syllabus topics (ids, titles, Paper I/II),
 *                                 written by build.js from the hand-written syllabus files — for topic pickers and tags
 *   data/interview-list.json      every interview transcript's metadata — fetched only when the
 *                                 Interviews tab opens, never part of boot
 *   data/iv/<id>.json             one interview's transcript as a JSON string — fetched only when
 *                                 that transcript card is opened
 *
 * A copy's URL is its key everywhere; a shard names a copy by cid(url), a 48-bit hash of it, so a
 * shard and a boot.json from different builds still agree. A shard ref whose copy is not in
 * boot.json is skipped when the shard is indexed — the only thing a cache skew can do.
 *
 * Search: a topper-name match comes from the copies (always in memory); a text match is an
 * indexOf() over every question in every loaded shard the paper filter allows. While a needed
 * shard is still downloading the result line says so and never prints a zero.
 *
 * Reading order: helpers → data loading → boot → theme/tabs/URL → browse (search, cards)
 * → questions view → practice → optionals tab → submit tab.
 */
(function () {
  'use strict';

  var REPO = 'hashin/topperscopy';
  var VOLUNTEER_EMAIL = 'mail@hashin.me';
  // Free, no-server delivery for the "Be a volunteer" form via a Google Form: make a form with 4
  // short-answer questions in this order — Name, Phone, Email, Note — then ⋮ → "Get pre-filled
  // link" and paste it here. Leave blank and the form falls back to the visitor's email app.
  var VOLUNTEER_GFORM_PREFILL = 'https://docs.google.com/forms/d/e/1FAIpQLSdQuclzAeXv2NwFOY-a69lizKH0Z2RPvI7UZnX6YSTSfShBbA/viewform?usp=pp_url&entry.315186582=Name&entry.11599235=Phone&entry.1379505232=Email&entry.960606364=Note';
  var PAPERS = ['GS1', 'GS2', 'GS3', 'GS4', 'Essay', 'Other'];   // any other paper is an optional subject
  var OPTIONALS = ['Sociology', 'Anthropology', 'History', 'PSIR', 'Geography',
    'Public Administration', 'Philosophy', 'Psychology', 'Economics', 'Mathematics', 'Physics',
    'Chemistry', 'Commerce & Accountancy', 'Law', 'Management', 'Medical Science',
    'Agriculture', 'Statistics', 'Literature', 'Forest Service (IFS)', 'Other'];
  var SHARDS_ALL = ['gs1', 'gs2', 'gs3', 'gs4', 'essay', 'other', 'optional'];
  var PAGE = 25;
  var NAME_HIT_SCORE = 1e6;   // "Best match": a topper-name hit always outranks a text hit
  var BAR = ['#09A1A1', '#F6C992', '#D396A6', '#5484A4', '#ACC0D3', '#30525C'];

  /* ---------- tiny helpers ---------- */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var el = function (tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'html') n.innerHTML = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); };
  // Every outbound link comes from data; anything that is not http(s) becomes an inert "#".
  var safeHref = function (u) { return /^https?:\/\//i.test(String(u || '')) ? u : '#'; };
  var NF = window.Intl ? new Intl.NumberFormat('en-IN') : null;   // toLocaleString() builds one per call
  var fmt = function (n) { return NF ? NF.format(n || 0) : String(n || 0); };
  var debounce = function (fn, ms) { var t; return function () { var a = arguments, x = this; clearTimeout(t); t = setTimeout(function () { fn.apply(x, a); }, ms); }; };
  var isOptional = function (p) { return PAPERS.indexOf(p) < 0; };
  var shardOf = function (p) { return isOptional(p) ? 'optional' : p.toLowerCase(); };
  var SHARD_PAPER = { gs1: 'GS1', gs2: 'GS2', gs3: 'GS3', gs4: 'GS4', essay: 'Essay', other: 'Other' };
  // strip a leading "Q.12)" for display
  var dispQ = function (t) { return String(t || '').replace(/^\s*(?:Q(?:uestion)?\.?\s*)?\d{1,3}[.\):\-]?\s+/i, ''); };
  // a small stable hash for a question (Practice's "seen" list, card open-state) — collisions are harmless
  function fnv(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  // A copy's short id as written into the question shards (48 bits, base36) — must match copyId() in build.js.
  function cid(u) {
    var a = 2166136261, b = 5381;
    for (var i = 0; i < u.length; i++) { var c = u.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) ^ c) >>> 0; }
    return ((a >>> 0) * 65536 + (b >>> 16)).toString(36);
  }
  function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return 'unknown'; } }

  /* ---------- analytics ---------- */
  var VIEW_TITLE = { browse: 'Browse copies', optionals: 'Optional subjects', interviews: 'Interviews', submit: 'Submit', about: 'About' };
  function ga() { return (typeof window.gtag === 'function') ? window.gtag : function () { (window.dataLayer = window.dataLayer || []).push(arguments); }; }
  function track(name, params) { try { ga()('event', name, params || {}); } catch (e) {} }
  function pageView(view) {
    var path = '/' + (view === 'browse' ? '' : view);
    try { ga()('event', 'page_view', { page_title: "Topper's Copy by Hashin — " + (VIEW_TITLE[view] || view), page_location: location.origin + path, page_path: path }); } catch (e) {}
  }

  /* ---------- data ---------- */
  var DB = null;          // parsed data/boot.json (R7, DECISION-67: copies.json without the PDF URLs)
  var COPIES = [];        // every copy: { t, p, c, id (cid(url)), h (host), u (the URL, once data/urls.json is in), n, link, note, T (its topper), tlc (name lowercased) }
  var COPYBYID = null;    // id -> copy
  var TOPPERS = {};       // name -> { air, year, verified, marks, telegram, copies:[copy] }
  var SHARDS = {};        // shard name -> { questions:[q], fragments:[q], byCopy:{url:[{q,page}]}, cut:{} } — the parts loaded so far
  var SHARD_ERR = {};     // shard name -> true once its download failed (reload the page to retry)
  var SHARD_PARTS = {};   // shard -> part count (absent = 1, DECISION-23)
  var SHARD_V = {};       // shard -> [content hash per part]; the ?v= that lets the service worker keep an unchanged part for good
  var SHARD_DV = {};      // shard -> [content hash of each part's -deep file, '' = none] (DECISION-28)
  var GOT = {};           // 'shard:part' and 'shard:part:deep' -> true once attached
  var PART_P = {};        // 'shard:part' -> promise of that part being indexed; its -deep file attaches only after it
  var IX = null;          // data/ix-head.json: { b, n, parts, keys } (DECISION-33)
  var IX_T = {};          // bucket key -> { token: [question numbers] }, or 'rows_<paper>' -> { first, ids, rows }
  var IX_ERR = false, IX_RETRIED = false;
  var IX_HEAD = 'data/ix-head.json';
  var SYL = null;         // data/topics.json
  var IV = null;          // data/interview-list.json — every interview's metadata, no transcript text
  var LOADS = {};         // url -> promise; one fetch per file, ever

  // Stale shard (wrong format, mostly-unresolved refs, or 404) = cache skew with copies.json/app.js (DECISION-26): heal once per session, else say so.
  var HEALED = false;
  try { HEALED = !!sessionStorage.getItem('tc-heal'); } catch (e) {}
  function healStale(why) {
    track('data_error', { message: 'stale ' + why });
    if (HEALED) return;
    try { sessionStorage.setItem('tc-heal', '1'); } catch (e) { return; }   // can't remember it => no reload loop
    HEALED = true;   // every stale shard of this page view calls in here; only the first may heal
    (window.caches ? caches.keys() : Promise.resolve([])).then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); })
      .then(function () { return Promise.all(['./', 'assets/style.css', 'assets/app.js', 'data/boot.json'].map(function (u) { return fetch(u, { cache: 'reload' }).catch(function () {}); })); })
      .then(function () { location.reload(); });
  }

  function load(url, fresh) {
    if (!LOADS[url]) {
      var opts = {}; if (HEALED || fresh) opts.cache = 'reload';
      LOADS[url] = fetch(url, opts).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url); return r.json(); })
        .catch(function (e) { delete LOADS[url]; throw e; });
    }
    return LOADS[url];
  }

  // A paper's parts (DECISION-23) join its shard as they arrive, so a search fetches only those its cards need. Only the queue calls these.
  function partUrl(name, i, deep) {
    var n = SHARD_PARTS[name] || 1, v = (deep ? SHARD_DV : SHARD_V)[name] || [];
    return 'data/questions-' + name + (n > 1 ? '-' + (i + 1) : '') + (deep ? '-deep' : '') + '.json' + (v[i] ? '?v=' + v[i] : '');
  }
  function ensurePart(name, i) {
    var k = name + ':' + i;
    if (PART_P[k] || SHARD_ERR[name]) return;
    return PART_P[k] = load(partUrl(name, i)).then(function (d) {
      if (!d.ids) return staleShard(name, 'format');
      var sh = SHARDS[name] || (SHARDS[name] = { questions: [], fragments: [], byCopy: {}, cut: {} });
      if (indexShard(d, name, sh) < (d.questions.length + d.fragments.length) / 2) return staleShard(name, 'refs');
      GOT[k] = true; onShardLoaded(name);
    }, function (e) {
      var msg = String(e && e.message || e);
      SHARD_ERR[name] = true; track('data_error', { message: 'shard ' + name + ' ' + msg.slice(0, 100) }); rerender();
      if (/^HTTP 404/.test(msg)) healStale(name + ' 404');   // only a 404: a network failure must not wipe the offline cache
    });
  }
  function staleShard(name, why) { SHARD_ERR[name] = true; rerender(); healStale(name + ' ' + why); }
  // The rest of a part's long questions, keyed by question id: a stale -deep file leaves questions cut ("…"), never mixed.
  function ensureDeep(name, i) {
    var k = name + ':' + i + ':deep', url = partUrl(name, i, true);
    if (GOT[k] || SHARD_ERR[name] || !PART_P[name + ':' + i] || LOADS[url]) return;
    return Promise.all([load(url), PART_P[name + ':' + i]]).then(function (r) {
      var sh = SHARDS[name]; if (!sh) return;
      r[0].tails.forEach(function (t) { var q = sh.cut[t[0]]; if (q) { q.txt += t[1]; q.lc = q.txt.toLowerCase(); q.cut = false; } });
      GOT[k] = true; rerenderSoon();
    }, function (e) {
      GOT[k] = true; rerenderSoon();   // the cut questions stay readable by their first ~250 characters
      track('data_error', { message: 'deep ' + name + ' ' + String(e && e.message || e).slice(0, 100) });
    });
  }
  function hasDeep(name, i) { return !!(SHARD_DV[name] || [])[i]; }
  function deepWaiting(parts) { return parts.some(function (p) { return hasDeep(p[0], p[1]) && !GOT[p[0] + ':' + p[1] + ':deep']; }); }
  function eachPart(name, fn) { for (var i = 0; i < (SHARD_PARTS[name] || 1); i++) if (fn(i) === false) return false; return true; }
  // every part of a paper is in; ready = their long questions too
  function loaded(name) { return eachPart(name, function (i) { return !!GOT[name + ':' + i]; }); }
  function ready(name) { return eachPart(name, function (i) { return !!GOT[name + ':' + i] && !deepWaiting([[name, i]]); }); }
  // One download queue, 4 at a time: newest request first (the cards on screen now), -deep files after the parts,
  // whole papers smallest first (PERF-AUDIT-2026-10-04 G2).
  var BY_SIZE = ['essay', 'other', 'optional', 'gs3', 'gs2', 'gs1', 'gs4'], QUEUE = [], ACTIVE = 0, WAITING = [];
  function need(names) {
    names = names || SHARDS_ALL;
    if (!DB) { WAITING.push(names); return; }
    var parts = [];
    BY_SIZE.forEach(function (n) { if (names.indexOf(n) >= 0) eachPart(n, function (i) { parts.push([n, i]); }); });
    needParts(parts);
  }
  function needParts(parts, noDeep) {
    var jobs = parts.filter(function (p) { return !GOT[p[0] + ':' + p[1]]; }).map(function (p) { return { name: p[0], i: p[1] }; });
    if (!noDeep) parts.forEach(function (p) { if (hasDeep(p[0], p[1]) && !GOT[p[0] + ':' + p[1] + ':deep']) jobs.push({ name: p[0], i: p[1], deep: true }); });
    var same = function (a, b) { return a.name === b.name && a.i === b.i && !a.deep === !b.deep; };
    QUEUE = jobs.concat(QUEUE.filter(function (q) { return !jobs.some(function (j) { return same(j, q); }); }));
    pump();
  }
  function pump() {
    while (QUEUE.length && ACTIVE < 4) {
      var j = QUEUE.shift(), p = j.deep ? ensureDeep(j.name, j.i) : ensurePart(j.name, j.i);   // a -deep job overtaken by its part's: the next render asks again
      if (p) { ACTIVE++; p.then(done, done); }
    }
    function done() { ACTIVE--; pump(); }
  }

  /* ---------- the search index (DECISION-33) ---------- */
  function ensureIx() {
    if (IX || IX_ERR || LOADS[IX_HEAD]) return;
    load(IX_HEAD, IX_RETRIED).then(function (d) { IX = d; ixAhead(); rerenderSoon(); }, ixFail);
  }
  function ixFail(e) {
    IX_ERR = true; track('data_error', { message: 'index ' + String(e && e.message || e).slice(0, 100) }); rerender();
  }
  // Question numbers only hold within one build. Another build's file: refetch all, once.
  function ixStale(why) {
    if (IX_RETRIED) return ixFail(why);
    IX_RETRIED = true; IX = null; IX_T = {};
    for (var u in LOADS) if (!u.indexOf('data/ix')) delete LOADS[u];
    ensureIx();
  }
  function ixKey(t, n) { return t.slice(0, n || 2).replace(/[^a-z0-9]/g, function (ch) { return '_' + ch.charCodeAt(0).toString(16); }); }
  // The files a term reads. A big two-letter bucket is split by three letters (head.split, R11): a term of 3+ letters reads its own three-letter file,
  // one of 2 letters reads the two-letter file and every file under it (it prefixes all of them).
  function ixKeys(t) {
    var k = ixKey(t), sp = (IX.split || []).indexOf(k) >= 0;
    return IX.keys.filter(function (x) { return sp ? t.length > 2 ? x === ixKey(t, 3) : x.indexOf(k) === 0 : x === k; });
  }
  // A file of data/ix/ (a bucket, or a paper's table: DECISION-57), or null while it downloads.
  function ixFile(key) {
    if (IX_T[key]) return IX_T[key];
    var b = IX.b, url = 'data/ix/' + key + '.json?v=' + b;
    if (LOADS[url]) return null;
    load(url, IX_RETRIED).then(function (d) {
      if (!IX || IX.b !== b) return;
      if (d.b !== b) return ixStale(new Error('build ' + d.b + ' vs ' + b));
      for (var tok in d.t) { var n = 0; d.t[tok] = d.t[tok].map(function (gap) { return n += gap; }); }
      IX_T[key] = d.t || d; ixAhead(); rerenderSoon();
    }, function (e) { if (IX && IX.b === b) { if (/^HTTP 404/.test(e && e.message)) ixStale(e); else ixFail(e); } });
    return null;
  }
  function copyById() {
    if (!COPYBYID) { COPYBYID = {}; COPIES.forEach(function (c) { COPYBYID[c.id] = c; }); }
    return COPYBYID;
  }
  // The parts that hold these question numbers, as [shard, part].
  function partsOfQs(qs) {
    var seen = {}, out = [];
    qs.forEach(function (n) {
      for (var i = IX.parts.length - 1; n < IX.parts[i][2]; i--);
      if (!seen[i]) { seen[i] = 1; out.push(IX.parts[i]); }
    });
    return out;
  }
  function gotAll(parts) { return parts.every(function (p) { return GOT[p[0] + ':' + p[1]]; }); }
  function ensureSyllabus() {
    if (SYL || LOADS['data/topics.json']) return;
    load('data/topics.json').then(function (s) { SYL = s; fillSyllabus(); fillPracticeSyl(); }, function () {});
  }
  // The Interviews tab is a wholly separate corpus nobody browsing copies asked for, so unlike the
  // question shards it is never prefetched on idle — only fetched once that tab is actually opened.
  function ensureInterviewList() {
    if (IV || LOADS['data/interview-list.json']) return;
    load('data/interview-list.json').then(function (d) {
      // rows -> objects; u is 1 for the Telegram post the id names (build.js writeInterviews)
      d.interviews = d.interviews.map(function (r) { var o = {}; d.cols.forEach(function (c, i) { o[c] = r[i]; }); if (o.u === 1) o.u = 'https://t.me/' + o.i.replace(/-(\d+)$/, '/$1'); return o; });
      IV = d; fillInterviewFacets(); renderInterviews();
    },
      function (e) { track('data_error', { message: 'interview-list ' + String(e && e.message || e).slice(0, 100) }); renderInterviews(); });
  }
  // One small file per interview; a transcript is only ever read when its own card is opened.
  function interviewText(iv, cb) {
    load('data/iv/' + iv.i + '.json').then(cb, function () { cb(null); });
  }
  // On idle, only the syllabus (the filter's dropdown), and not on Save-Data, 2G or 3G.
  function scheduleIdle() {
    var c = navigator.connection || {};
    if (c.saveData || /^(slow-2g|2g|3g)$/.test(c.effectiveType || '')) return;
    (window.requestIdleCallback || function (fn) { setTimeout(fn, 1500); })(function () { ensureSyllabus(); setTimeout(ensureUrls, 3000); }, { timeout: 4000 });   // the URLs wait a little more: they are 189 KB and a first search comes first
  }

  // A shard's question: { id, txt, lc, refs:[{c, page}], s, m, w, p, kind }. Refs are resolved to
  // copies here (a URL copies.json does not know is dropped) and the text is lowercased once, so
  // a keystroke never re-lowercases the corpus. byCopy is the reverse map a copy card uses.
  function indexShard(d, name, sh) {
    var byId = copyById(), added = 0;
    function add(rows, kind, into) {
      (rows || []).forEach(function (r) {
        var refs = [];
        r[1].forEach(function (ref) { var c = byId[d.ids[ref[0]]]; if (c) refs.push({ c: c, page: ref[1] }); });
        if (!refs.length) return;
        var q = { txt: r[0], lc: r[0].toLowerCase(), refs: refs, s: r[2] || [], m: r[3] || '', w: r[4] || '', kind: kind,
          p: name === 'optional' ? refs[0].c.p : SHARD_PAPER[name] };
        // a cut question's key is fnv(paper|full text), the id it always had (practice history)
        if (r[5]) { q.id = parseInt(r[5], 36); q.cut = true; sh.cut[r[5]] = q; } else q.id = fnv(q.p + '|' + q.txt);
        into.push(q); added++;
        refs.forEach(function (ref) { (sh.byCopy[ref.c.id] = sh.byCopy[ref.c.id] || []).push({ q: q, page: ref.page }); });
      });
    }
    add(d.questions, 'q', sh.questions);
    add(d.fragments, 'f', sh.fragments);
    for (var u in sh.byCopy) sh.byCopy[u].sort(function (a, b) { return a.page - b.page; });
    return added;
  }
  // the shards a paper filter needs
  function shardsFor(paper) {
    if (paper === 'all') return SHARDS_ALL;
    if (paper === 'Optional' || isOptional(paper)) return ['optional'];
    return [paper.toLowerCase()];
  }
  // a copy's question rows, or null while they download: from its paper when that is here, else from its own small file
  function copyRows(c) {
    var name = shardOf(c.p), rows = (SHARDS[name] || { byCopy: {} }).byCopy[c.id] || [];
    if (loaded(name)) { if (rows.some(isCut)) need([name]); return rows; }
    return copyFile(c, name);
  }
  function isCut(r) { return r.q.cut; }
  // data/c/<id>.json: one copy's questions, full text (~2 KB) — a card no longer waits for the ~100 KB parts they sit in.
  // If it fails (a deploy renamed the set under an old copies.json), the card falls back to its whole paper.
  var CROWS = {};
  function copyFile(c, name) {
    var id = c.id, url = 'data/c/' + id + '.json?v=' + DB.copyV;
    if (CROWS[id]) return CROWS[id];
    if (CROWS[id] === false || !DB.copyV) { need([name]); return null; }
    if (!LOADS[url]) load(url).then(function (d) {
      CROWS[id] = d.map(function (r) { return { q: { txt: r[0], lc: r[0].toLowerCase(), m: r[2], w: r[3] }, page: r[1] }; });
      rerenderSoon();
    }, function () { CROWS[id] = false; rerenderSoon(); });
    return null;
  }
  // a copy's rows matching the query (qs.ts = the terms its name does not cover); a word only in the cut-off end of a
  // long question waits for that paper's -deep file
  function matchedRows(c, qs) {
    var rows = copyRows(c), name = shardOf(c.p);
    if (!rows) return null;
    rows = rows.filter(function (r) { return matches(r.q.lc, qs.ts, state.mode); });
    return rows.length < qs.length && loaded(name) && !ready(name) ? null : rows;
  }
  var PRACTICE_WANTED = false, practiceIntent = null, ANY_PICK = '';   // Practice "Any": the one paper picked while none is here
  // Practice reads a paper's text-free index (data/practice-<paper>.json, R8, DECISION-66) instead of the whole paper (~0.2 of its bytes); the
  // chosen question's text comes from one answering copy's data/c/ file. The whole paper is only a fallback, and is used whenever it is already here.
  var PIX = {}, PIX_BAD = {}, PSEQ = 0;
  function pqs(name) { return ready(name) ? SHARDS[name].questions : PIX_BAD[name] ? null : PIX[name] || null; }
  function optQs() { return pqs('optional') || (SHARDS.optional && SHARDS.optional.questions) || []; }
  function needPix(name) {
    if (!DB || ready(name)) return;
    var v = (DB.practiceV || {})[name], url = 'data/practice-' + name + '.json?v=' + v;
    if (PIX_BAD[name] || !v) { PIX_BAD[name] = 1; return need([name]); }
    if (PIX[name] || LOADS[url]) return;
    load(url).then(function (d) {
      var byId = copyById();
      PIX[name] = d.q.map(function (r) {
        var refs = [];
        r[1].forEach(function (ref) { var c = byId[d.ids[ref[0]]]; if (c) refs.push({ c: c, page: ref[1] }); });
        return refs.length && { id: parseInt(r[0], 36), refs: refs, s: r[2], m: r[3], w: r[4], p: name === 'optional' ? refs[0].c.p : SHARD_PAPER[name], txt: null };
      }).filter(Boolean);
      if ($('#practice').open) { fillPracticeSyl(); if (PRACTICE_WANTED) nextPracticeQ(); }
      rerenderSoon();
    }, function () { PIX_BAD[name] = 1; needPix(name); rerenderSoon(); });
  }
  // a question from the index has no text yet: its row in one answering copy's file is the one whose fnv(paper|text) is its id
  function practiceText(q, done) {
    if (q.txt != null) return done();
    var c = (q.refs.filter(function (r) { return !downOf(r.c); })[0] || q.refs[0]).c, name = shardOf(q.p);
    load('data/c/' + c.id + '.json?v=' + DB.copyV).then(function (d) {
      var hit = d.filter(function (r) { return fnv(q.p + '|' + r[0]) === q.id; })[0];
      if (!hit) return fail();
      q.txt = hit[0]; q.lc = hit[0].toLowerCase(); done();
    }, fail);
    function fail() { PIX_BAD[name] = 1; PRACTICE_WANTED = true; needPix(name); renderPractice(); }
  }
  function onShardLoaded(name) {
    if (loaded(name)) track('shard_loaded', { shard: name });
    if (name === 'optional' && practiceIntent && loaded(name)) { openPracticeFor(practiceIntent); practiceIntent = null; }
    rerenderSoon();
  }
  // Shards arriving within 150 ms share one render: from the service-worker cache all 7 land within a second, and each
  // used to re-run the search and rebuild the cards (~260 ms on a mid-range phone, PERF-AUDIT-2026-10-04 G4).
  var RERENDER = 0;
  function rerenderSoon() { if (!RERENDER) RERENDER = setTimeout(function () { RERENDER = 0; rerender(); }, 150); }
  // re-render whatever is on screen after data arrives
  function rerender() {
    if (!DB) return;
    // a plain list (no query, topic or open card) shows nothing a shard changes
    var idle = !state.q && !state.syl && state.qview === 'copies' && !$('#results details[open]');
    if (state.view === 'browse' && !idle) renderBrowse();
    if (state.view === 'optionals') renderOptionals();
    if ($('#practice').open) { fillPracticeSyl(); if (PRACTICE_WANTED) nextPracticeQ(); else renderPractice(); }
  }

  var state = {
    view: 'browse', q: '', mode: 'all', paper: 'all',
    topper: '', source: '', year: '', sort: 'best', shown: PAGE,
    qview: 'copies', syl: '', pp: '', psyl: '', ptopic: '',
    optSubject: 'all', optQ: '', optShown: PAGE, optTopic: '',
    ivQ: '', ivBoard: '', ivYear: '', ivOptional: '', ivState: '', ivShown: PAGE
  };
  var LASTCOUNT = 0;

  /* ---------- boot ---------- */
  function boot() {
    wireTheme(); wireTabs(); wireBrowse(); wireOptionals(); wireInterviews(); wireSubmit(); wireToolbarCollapse();
    var initial = location.hash ? location.hash.replace('#', '') : 'browse';
    if (location.hash) setView(initial); else pageView('browse');
    track('app_ready', { theme: document.documentElement.getAttribute('data-theme') || 'system',
      entry_view: ['browse', 'optionals', 'submit', 'about'].indexOf(initial) < 0 ? 'browse' : initial });

    load('data/boot.json').then(function (d) {
      DB = d;
      SHARD_PARTS = d.shardParts || {}; SHARD_V = d.shardV || {}; SHARD_DV = d.shardDV || {};
      Object.keys(d.toppers).forEach(function (name) {
        var T = d.toppers[name];
        T.marks = T.marks || {}; T.copies = T.copies.map(function (r) {
          var c = { t: name, p: r[0], c: r[1], id: r[2], h: d.hosts[r[6]], n: r[3], link: !!r[4], note: r[5] || '', T: T, tlc: name.toLowerCase() };
          COPIES.push(c);
          return c;
        });
        TOPPERS[name] = T;
      });
      WAITING.splice(0).forEach(function (w) { need(w); });   // requested before the part counts were known
      var btn = $('#practice-papers button[data-pp="Optional"]');
      if (btn && COPIES.some(function (c) { return c.n && isOptional(c.p); })) { btn.disabled = false; btn.textContent = 'Optional'; }
      if (SYL) fillSyllabus();
      var sk = $('#results-skeleton'); if (sk) sk.remove();
      onData();
      track('data_loaded', { copies: COPIES.length });
      scheduleIdle();
    }).catch(function (e) {
      var sk = $('#results-skeleton'); if (sk) sk.remove();
      $('#sub').textContent = 'Could not load the database — ' + e.message;
      track('data_error', { message: String(e && e.message || e).slice(0, 120) });
    });

    // ?q= (the JSON-LD SearchAction, shared links) — and whatever is already typed in the box:
    // #q is live from first paint but this script is deferred, so a fast typist's query would
    // otherwise be shown but never searched.
    var qi = $('#q'), params = new URLSearchParams(location.search);
    var qp = params.get('q');
    if (!qp && qi && qi.value) qp = qi.value;
    if (qp) {
      qp = qp.trim().slice(0, 200);
      state.q = qp; state.shown = PAGE;
      if (qi && qi.value !== qp) qi.value = qp;
      ensureIx(); ensureSyllabus();
    }
    var prc = params.get('practice');                 // ?practice=<subject-slug> from an /optional/ page
    if (prc) { practiceIntent = prc.trim().slice(0, 60); need(['optional']); }
    var pp = params.get('paper');                     // ?paper=GS1 from a /paper/ hub page
    if (pp && PAPERS.concat(['Optional']).indexOf(pp) >= 0) state.paper = pp;
    var sylp = params.get('syl');                     // ?syl=<node id> — a shared syllabus filter
    if (sylp) { state.syl = sylp.trim().slice(0, 60); state.qview = 'questions'; ensureSyllabus(); }
    syncControls();

    document.addEventListener('click', function (e) {   // outbound-link tracking for static links
      var a = e.target.closest('a[href^="http"]');
      if (!a || a.classList.contains('open')) return;
      var host = hostOf(a.href);
      if (host && host !== location.hostname) track('click_outbound', { link_domain: host, link_url: a.href.slice(0, 200), transport_type: 'beacon' });
    });
    var localDev = location.hostname === 'localhost' || location.hostname === '127.0.0.1' || location.hostname === '[::1]';
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || localDev)) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
      // Shard files fetched before the worker took control were never kept by it (DECISION-29): once it does, ask again —
      // it finds them in the HTTP cache (max-age 600) and keeps them. No bytes, and only after each download has finished.
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        Object.keys(LOADS).forEach(function (u) {
          if (/\?v=/.test(u)) LOADS[u].then(function () { fetch(u, { priority: 'low' }).catch(function () {}); }, function () {});
        });
      });
    }
  }

  function onData() {
    var g = DB.stats.all;
    var optCopies = COPIES.filter(function (c) { return isOptional(c.p); }).length;
    $('#sub').textContent = fmt(g.questions) + ' searchable questions · ' + fmt(g.copies) + ' answer copies · ' + fmt(g.toppers) + ' toppers' +
      (optCopies ? ' · ' + fmt(optCopies) + ' optional-subject copies' : '');
    $('#statline').innerHTML = chipStat(g.questions, 'questions') + chipStat(g.copies, 'copies') + chipStat(g.toppers, 'toppers') + chipStat(g.subjects, 'subjects');
    $('#foot-stats').textContent = 'Data snapshot ' + DB.generated;
    $('#about-gen').textContent = 'Database snapshot: ' + DB.generated;
    buildPaperSeg();
    if (FACETS) refreshFacets();
    fillSelect($('#sform select[name=paper]'), PAPERS.filter(function (p) { return p !== 'Other'; }).map(function (p) { return [p, p]; })
      .concat(OPTIONALS.map(function (o) { return ['Optional — ' + o, 'Optional — ' + o]; })));
    renderBrowse();
    renderOptionals();
  }
  function chipStat(n, label) { return '<span class="s"><b>' + fmt(n) + '</b> ' + label + '</span>'; }

  /* ---------- theme ---------- */
  function wireTheme() {
    var btn = $('#theme-toggle');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme');
      var sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      var next = (cur ? cur === 'dark' : sysDark) ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('tc-theme', next); } catch (e) {}
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', next === 'dark' ? '#101C1D' : '#FBF9F5');
      track('theme_change', { theme: next });
    });
  }

  /* ---------- tabs / router ---------- */
  function wireTabs() {
    $$('nav.tabs button').forEach(function (b) { b.addEventListener('click', function () { setView(b.dataset.view); }); });
    document.addEventListener('click', function (e) {
      var g = e.target.closest('[data-goto]');
      if (g) { e.preventDefault(); setView(g.dataset.goto); }
    });
    window.addEventListener('hashchange', function () { setView(location.hash.replace('#', '') || 'browse'); });
  }
  function setView(v) {
    if (['browse', 'pyq', 'optionals', 'interviews', 'submit', 'about'].indexOf(v) < 0) v = 'browse';
    var changed = state.view !== v;
    state.view = v;
    $$('nav.tabs button').forEach(function (b) { if (b.dataset.view === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    $$('.view').forEach(function (sec) { sec.hidden = sec.id !== 'view-' + v; });
    if (v === 'interviews') ensureInterviewList();
    if (v === 'pyq') withPyq(function (p) { p.view(); });
    if (v !== 'browse' && TB.unslim) TB.unslim();
    if (location.hash.replace('#', '') !== v) history.replaceState(null, '', '#' + v);
    // A Back navigation that landed while another tab was showing changed the URL but not
    // Browse's state — resync only when they disagree, so an ordinary tab switch keeps "Show more".
    if (v === 'browse') {
      var u = urlState();
      if (u.q !== state.q || u.paper !== state.paper || u.syl !== state.syl) applyUrlToState();
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    pageView(v);
    if (changed) track('tab_view', { view: v });
  }

  /* ---------- the search in the URL (?q= ?paper= ?syl=) ---------- */
  function urlState() {
    var p = new URLSearchParams(location.search), paper = p.get('paper');
    return {
      q: (p.get('q') || '').trim().slice(0, 200),
      paper: (paper && PAPERS.concat(['Optional']).indexOf(paper) >= 0) ? paper : 'all',
      syl: (p.get('syl') || '').trim().slice(0, 60)
    };
  }
  // pushState once, on the empty->non-empty transition, so Back undoes a search instead of
  // leaving the site — but not one entry per keystroke. "Was empty" is read off the URL itself.
  function syncUrl() {
    try {
      var u = new URL(location.href);
      var wasEmpty = !u.searchParams.get('q');
      if (state.q) u.searchParams.set('q', state.q); else u.searchParams.delete('q');
      if (state.paper !== 'all') u.searchParams.set('paper', state.paper); else u.searchParams.delete('paper');
      if (state.syl) u.searchParams.set('syl', state.syl); else u.searchParams.delete('syl');
      if (u.href === location.href) return;
      if (wasEmpty && state.q) history.pushState(null, '', u); else history.replaceState(null, '', u);
    } catch (e) { /* no History API — search still works, just not shareable */ }
  }
  function applyUrlToState() {
    if (!DB) return;
    var u = urlState();
    state.q = u.q; state.paper = u.paper; state.syl = u.syl; state.shown = PAGE;
    if (state.syl) state.qview = 'questions';
    syncControls();
    if (state.q || state.syl) ensureSyllabus();
    renderBrowse();
  }
  // make the search box, paper chips, Copies/Questions toggle and syllabus select show `state`
  function syncControls() {
    var qi = $('#q'); if (qi && qi.value !== state.q) qi.value = state.q;
    $$('#papers button').forEach(function (x) { x.setAttribute('aria-pressed', String(x.dataset.paper === state.paper)); });
    $$('#qview button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.qview === state.qview)); });
    var sel = $('#syl'); if (sel) sel.value = state.syl;
  }
  window.addEventListener('popstate', function () { if (state.view === 'browse') applyUrlToState(); });

  /* ---------- browse: controls ---------- */
  function wireBrowse() {
    $('#q').addEventListener('focus', function () { ensureIx(); ensureSyllabus(); }, { once: true });
    $('#q').addEventListener('input', debounce(function (e) {
      state.q = e.target.value.trim(); state.shown = PAGE;
      renderBrowse();
    }, 160));
    $('#q').addEventListener('input', debounce(function (e) {   // log the settled query, not every keystroke
      var term = e.target.value.trim();
      if (term.length >= 2) track('search', { search_term: term.toLowerCase().slice(0, 100), mode: state.mode, paper: state.paper, results: LASTCOUNT });
    }, 900));
    $$('#mode button').forEach(function (b) {
      b.addEventListener('click', function () {
        state.mode = b.dataset.mode;
        $$('#mode button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        renderBrowse();
        track('filter_change', { filter: 'mode', value: state.mode });
      });
    });
    ['topper', 'source', 'year', 'sort'].forEach(function (id) {
      // R5: the three lists (2,329 options) are filled when a visitor first reaches for one, not at boot; only these selects set state.topper/source/year
      if (id !== 'sort') ['pointerdown', 'focus'].forEach(function (ev) { $('#' + id).addEventListener(ev, wantFacets); });
      $('#' + id).addEventListener('change', function (e) {
        state[id] = e.target.value; state.shown = PAGE; renderBrowse();
        track('filter_change', { filter: id, value: e.target.value || '(all)' });
      });
    });
    $$('#qview button').forEach(function (b) {
      b.addEventListener('click', function () { setQView(b.dataset.qview); track('filter_change', { filter: 'qview', value: b.dataset.qview }); });
    });
    $('#syl').addEventListener('change', function (e) {
      state.syl = e.target.value; state.shown = PAGE;
      if (state.syl && state.qview !== 'questions') { setQView('questions'); return; }
      renderBrowse();
      track('filter_change', { filter: 'syllabus', value: e.target.value || '(all)' });
    });
    wirePractice();
  }
  function setQView(v) {
    state.qview = v; state.shown = PAGE;
    $$('#qview button').forEach(function (x) { x.setAttribute('aria-pressed', String(x.dataset.qview === v)); });
    if (v === 'questions') ensureSyllabus();
    renderBrowse();
  }
  // paper chips: every GS paper present, plus one "Optionals" chip for every optional subject
  function buildPaperSeg() {
    var row = $('#papers'), frag = document.createDocumentFragment();
    var counts = {}, opt = 0;
    COPIES.forEach(function (c) { if (isOptional(c.p)) opt++; else counts[c.p] = (counts[c.p] || 0) + 1; });
    var defs = [['all', 'All', 0]].concat(PAPERS.filter(function (p) { return counts[p]; }).map(function (p) { return [p, p, counts[p]]; }));
    if (opt) defs.push(['Optional', 'Optionals', opt]);
    defs.forEach(function (d) {
      var b = el('button', { 'data-paper': d[0], 'aria-pressed': String(state.paper === d[0]) }, [d[1] + (d[2] ? ' · ' + fmt(d[2]) : '')]);
      b.addEventListener('click', function () {
        state.paper = d[0]; state.shown = PAGE;
        $$('#papers button').forEach(function (x) { x.setAttribute('aria-pressed', String(x.dataset.paper === d[0])); });
        renderBrowse();
        track('filter_change', { filter: 'paper', value: d[0] });
      });
      frag.appendChild(b);
    });
    row.replaceChildren(frag);   // built off-DOM and swapped once, so the row never measures 0 for a frame
  }
  var FACETS = 0;   // a filter list has been reached for (R5)
  function wantFacets() { if (!FACETS) { FACETS = 1; if (DB) refreshFacets(); } }
  function refreshFacets() {
    var t = {}, s = {}, y = {};
    COPIES.forEach(function (c) {
      if (c.t !== 'Unknown') t[c.t] = (t[c.t] || 0) + 1;
      if (c.c) s[c.c] = (s[c.c] || 0) + 1;
      var yr = yearOf(c); if (yr) y[yr] = (y[yr] || 0) + 1;
    });
    fillSelect($('#topper'), Object.keys(t).sort().map(function (n) { return [n, n + (TOPPERS[n].air ? ' · AIR ' + TOPPERS[n].air : '') + ' (' + t[n] + ')']; }), state.topper);
    fillSelect($('#source'), Object.keys(s).sort().map(function (x) { return [x, x + ' (' + s[x] + ')']; }), state.source);
    fillSelect($('#year'), Object.keys(y).sort().reverse().map(function (x) { return [x, x + ' (' + y[x] + ')']; }), state.year);
  }
  function fillSelect(sel, pairs, keep) {
    if (!sel) return;
    var first = sel.querySelector('option'), frag = document.createDocumentFragment();
    if (first && first.value === '') frag.appendChild(first);
    pairs.forEach(function (p) { frag.appendChild(el('option', { value: p[0] }, [p[1]])); });
    sel.replaceChildren(frag);
    if (keep) sel.value = keep;
  }
  function fillSyllabus() {
    var sel = $('#syl'); if (!sel || !SYL) return;
    var counts = DB && DB.sylN || {};
    var frag = document.createDocumentFragment();
    frag.appendChild(el('option', { value: '' }, ['Whole syllabus']));
    Object.keys(SYL.papers).forEach(function (p) {
      if (!SYL.papers[p].nodes) return;
      var og = el('optgroup', { label: isOptional(p) ? 'Optional — ' + p : p });
      SYL.papers[p].nodes.forEach(function (n) { og.appendChild(el('option', { value: n.id }, [n.t + (counts[n.id] ? ' (' + counts[n.id] + ')' : '')])); });
      frag.appendChild(og);
    });
    sel.replaceChildren(frag);
    sel.value = state.syl;
  }
  // a paper's topics — its own, or (Forest Service) the GS papers it reuses
  function sylNodes(p) {
    var d = SYL && SYL.papers[p];
    return !d ? [] : d.nodes || [].concat.apply([], (d.same || []).map(sylNodes));
  }
  // <option>s for the topics of paper p that have questions (counts), under Paper I / Paper II where the syllabus has them
  function topicOptions(sel, p, counts) {
    var box = {};
    sylNodes(p).forEach(function (n) {
      if (!counts[n.id]) return;
      var g = n.g || '', to = box[g] || (box[g] = g ? sel.appendChild(el('optgroup', { label: g })) : sel);
      to.appendChild(el('option', { value: n.id }, [n.t + ' · ' + counts[n.id]]));
    });
  }
  // how many questions of `subject` (optional shard) each topic has
  function topicCounts(subject) {
    var c = {};
    optQs().forEach(function (q) { if (q.p === subject) q.s.forEach(function (id) { c[id] = (c[id] || 0) + 1; }); });
    return c;
  }
  function sylLabel(id) {
    if (!SYL) return id;
    for (var p in SYL.papers) {
      var hit = (SYL.papers[p].nodes || []).filter(function (n) { return n.id === id; })[0];
      if (hit) return p + ' · ' + hit.t;
    }
    return id;
  }

  /* ---------- browse: search ---------- */
  // The same words the index was built from (build.js ixTokens): punctuation is never part of a query.
  var WORD = /[\p{L}\p{M}\p{N}]/u;
  function tokens(s) { return String(s).toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []; }
  function terms() { return tokens(state.q); }
  // A term starts a word ("federal" finds "federalism", "ism" does not); a lone letter or digit is a whole word, and not the e of "e.g.".
  function wordAt(lc, t) {
    for (var i = lc.indexOf(t), next; i >= 0; i = lc.indexOf(t, i + 1)) {
      next = lc.charAt(i + t.length);
      if ((!i || !WORD.test(lc.charAt(i - 1))) && (t.length > 1 || !WORD.test(next) && (next !== '.' || /\d/.test(t)))) return true;
    }
    return false;
  }
  // "All words": every term starts a word in the text; "Exact phrase": the terms, in order, side by side.
  function matches(lc, ts, mode) {
    if (mode === 'exact') return lc.indexOf(ts[0]) >= 0 && (' ' + tokens(lc).join(' ')).indexOf(' ' + ts.join(' ')) >= 0;
    for (var i = 0; i < ts.length; i++) if (!wordAt(lc, ts[i])) return false;
    return true;
  }
  var yearOf = function (c) { return c.T.year || 0; };
  var airOf = function (c) { return c.T.air || 0; };
  var paperOk = function (c) { return state.paper === 'all' || c.p === state.paper || (state.paper === 'Optional' && isOptional(c.p)); };

  // Numbers of the questions holding every term, from the buckets alone (null while one downloads). A bucket needs only the head, not copies.json.
  function ixQs(ts) {
    var buckets = ts.map(function (t) { return ixKeys(t).map(ixFile); });   // an unknown word costs no 404
    if (buckets.some(function (b) { return b.indexOf(null) >= 0; })) return null;
    var seen = new Uint8Array(IX.n), qs = [];
    ts.forEach(function (t, k) {
      buckets[k].forEach(function (b) {
        for (var tok in b) if (t.length > 1 ? tok.lastIndexOf(t, 0) === 0 : tok === t) b[tok].forEach(function (n) { if (seen[n] === k) seen[n] = k + 1; });
      });
    });
    for (var n = 0; n < IX.n; n++) if (seen[n] === ts.length) qs.push(n);
    return qs;
  }
  // R10: on a ?q= link start the buckets, then the matched papers' tables, while copies.json is still downloading (the same ixFile memo, so nothing is fetched twice).
  function ixAhead() {
    var ts = terms(), qs = !DB && IX && ts.length && ixQs(ts), p = 0, only = state.paper !== 'all' && shardOf(state.paper);
    if (qs) qs.forEach(function (n) { while (IX.parts[p + 1] && n >= IX.parts[p + 1][2]) p++; if (!only || IX.parts[p][0] === only) ixFile('rows_' + IX.parts[p][0]); });
  }
  // Copy url -> numbers of its questions holding every term, from the index alone. Exact phrase has to read the text,
  // so it waits for the parts holding those questions and keeps the copies that really match.
  function textHits(ts) {
    ensureIx();
    if (IX_ERR) return { hits: {}, failed: true };
    if (!IX) return { hits: {}, loading: true };
    var qs = ixQs(ts);
    if (!qs) return { hits: {}, loading: true };
    var hits = {}, all = [], waiting = false, p = 0, byId = copyById();
    var only = state.paper !== 'all' && shardOf(state.paper);   // a paper chip needs only its own table
    qs.forEach(function (n) {
      while (IX.parts[p + 1] && n >= IX.parts[p + 1][2]) p++;
      var name = IX.parts[p][0];
      if (only && name !== only) return;
      var f = ixFile('rows_' + name);
      if (!f) { waiting = true; return; }
      all.push(n);
      f.rows[n - f.first].forEach(function (ci) { var c = byId[f.ids[ci]]; if (c) (hits[c.id] = hits[c.id] || []).push(n); });
    });
    if (waiting) return { hits: {}, loading: true };
    if (state.mode !== 'exact') return { hits: hits };
    var parts = partsOfQs(all);
    needParts(parts);
    if (!gotAll(parts)) return { hits: {}, loading: true };
    var kept = {};
    for (var u in hits) {
      var rows = (SHARDS[shardOf(copyById()[u].p)].byCopy[u] || []).filter(function (r) { return matches(r.q.lc, ts, 'exact'); });
      if (rows.length) { hits[u].length = Math.min(hits[u].length, rows.length); kept[u] = hits[u]; }
    }
    return { hits: kept, loading: deepWaiting(parts) };
  }

  // -> { list: [{ c, qs, nameHit, score }], loading, failed }. The terms a topper's name
  // accounts for are taken off the query and only the rest has to be found inside that copy —
  // so "shakti dubey" is a plain name hit, "dubey ethics" is Shakti Dubey's copies whose
  // questions mention ethics, and "federalism" is every copy with such a question.
  // Score for "Best match": a name hit is a huge constant (+ matched questions, so a copy that
  // satisfies both halves of a mixed query outranks a bare name hit); otherwise the number of
  // matched questions.
  function filteredCopies() {
    var ts = terms(), list = [], loading = false, failed = false;
    var hitsBy = {};   // text hits per distinct "rest of the query", scanned once each
    function hitsFor(rest) {
      var k = rest.join(' ');
      if (!hitsBy[k]) { hitsBy[k] = textHits(rest); loading = loading || hitsBy[k].loading; failed = failed || hitsBy[k].failed; }
      return hitsBy[k].hits;
    }
    COPIES.forEach(function (c) {
      if (!paperOk(c)) return;
      if (state.topper && c.t !== state.topper) return;
      if (state.source && c.c !== state.source) return;
      if (state.year && String(yearOf(c)) !== state.year) return;
      var rest = ts.filter(function (t) { return !wordAt(c.tlc, t); });   // terms the name doesn't cover
      var nameHit = ts.length > 0 && !rest.length, inName = rest.length < ts.length;
      var qs = [], score = nameHit ? NAME_HIT_SCORE : 0;
      if (rest.length) {
        qs = hitsFor(rest)[c.id] || [];
        if (!qs.length) return;
        qs.ts = rest;
        score = (inName ? NAME_HIT_SCORE : 0) + qs.length;
      }
      list.push({ c: c, qs: qs, nameHit: nameHit, score: score, n: qs.length || c.n });
    });
    list.sort(function (a, b) {
      if (state.sort === 'best' && state.q && a.score !== b.score) return b.score - a.score;
      if (state.sort === 'qty') return b.n - a.n;
      if (state.sort === 'air') return (airOf(a.c) || 1e9) - (airOf(b.c) || 1e9) || a.c.t.localeCompare(b.c.t);
      if (state.sort === 'name') return a.c.t.localeCompare(b.c.t) || a.c.p.localeCompare(b.c.p);
      var ya = yearOf(a.c), yb = yearOf(b.c);                 // newest year first, unknown last,
      if (ya !== yb) return yb - ya;                            // then best rank
      return (airOf(a.c) || 1e9) - (airOf(b.c) || 1e9) || a.c.t.localeCompare(b.c.t) || a.c.p.localeCompare(b.c.p);
    });
    return { list: list, loading: loading, failed: failed };
  }

  /* ---------- browse: rendering ---------- */
  function renderBrowse() {
    if (!DB) return;
    syncUrl(); updateFilterCount();
    if (state.qview === 'questions') return renderQuestions();
    var res = filteredCopies(), list = res.list, box = $('#results'), meta = $('#resultmeta');
    LASTCOUNT = list.length;
    var nameHits = 0, totalQ = 0;
    list.forEach(function (x) { totalQ += x.qs.length; if (x.nameHit) nameHits++; });
    // Never print a zero we are not sure of: while a needed shard is still downloading, say so.
    if (state.q && res.loading && !list.length) {
      meta.textContent = 'Searching inside ' + fmt(COPIES.length) + ' copies…';
    } else if (state.q && res.failed && !list.length) {
      meta.textContent = 'Search is unavailable — reload to retry';
    } else {
      var extra = '';
      if (state.q) {
        extra = ' for “' + state.q + '”' + (nameHits ? ' · ' + fmt(nameHits) + ' by topper name' : '') + (totalQ ? ' · ' + fmt(totalQ) + ' matching questions' : '');
        if (res.loading) extra += ' · still scanning inside the copies…';
      }
      meta.textContent = fmt(list.length) + (list.length === 1 ? ' copy' : ' copies') + extra;
    }
    var open = openIds(box);
    box.innerHTML = '';
    if (!list.length) {
      box.appendChild(emptyBox(res.loading ? 'Searching…' : res.failed ? 'Search is unavailable' : 'No matches',
        res.loading ? 'Loading the question text so it can look inside the copies.'
          : res.failed ? 'The question text could not be downloaded. Topper-name search still works — reload the page to retry.'
            : 'Try a topper name, fewer words, “All words”, or clear a filter.'));
      return;
    }
    appendCards(list, 0, state.shown, box, open, null);
    if (list.length > state.shown) box.appendChild(moreButton(list, box));
  }
  function openIds(box) { var o = {}; $$('.copy[open]', box).forEach(function (n) { o[n.getAttribute('data-i')] = 1; }); return o; }
  function emptyBox(big, small) { return el('div', { class: 'empty' }, [el('div', { class: 'big' }, [big]), el('div', {}, [small])]); }

  // Render list[from..to) into box, before `mark` when given, with a year header whenever the
  // year changes (Best match with no query falls through to the same newest-first order).
  function appendCards(list, from, to, box, open, mark) {
    var put = function (node) { mark ? box.insertBefore(node, mark) : box.appendChild(node); };
    var grouped = state.sort === 'year' || (state.sort === 'best' && !state.q), counts = {};
    if (grouped) list.forEach(function (x) { var y = yearOf(x.c); counts[y] = (counts[y] || 0) + 1; });
    var curY = (grouped && from > 0) ? yearOf(list[from - 1].c) : null;
    list.slice(from, to).forEach(function (x) {
      if (grouped) {
        var y = yearOf(x.c);
        if (y !== curY) {
          curY = y;
          put(el('div', { class: 'yeargroup' }, [el('span', { class: 'yg-year' }, [y ? String(y) : 'Year not recorded']),
            el('span', { class: 'yg-count' }, [fmt(counts[y]) + (counts[y] === 1 ? ' copy' : ' copies')])]));
        }
      }
      put(copyCard(x.c, x.qs, x.nameHit, !!open[x.c.id], terms()));
    });
  }
  function moreLabel(list) { return 'Show ' + Math.min(PAGE, list.length - state.shown) + ' more  ·  ' + fmt(list.length - state.shown) + ' hidden'; }
  // Appends before this same button (the node the browser's scroll anchoring holds on to) rather
  // than rebuilding the list — expanded cards stay expanded and the viewport does not jump.
  function moreButton(list, box) {
    var more = el('button', { class: 'more' }, [moreLabel(list)]);
    more.addEventListener('click', function () {
      var from = state.shown; state.shown += PAGE;
      appendCards(list, from, state.shown, box, {}, more);
      if (list.length > state.shown) more.textContent = moreLabel(list); else more.remove();
    });
    return more;
  }

  function topperTags(c) {
    var T = c.T, out = [];
    if (T.air) out.push(el('span', { class: 'tag air' }, ['AIR ' + T.air + (T.verified ? ' ✓' : '')]));
    if (T.year) out.push(el('span', { class: 'tag year' }, [String(T.year)]));
    if (T.marks[c.p] != null) out.push(el('span', { class: 'tag marks' }, [c.p + ' ' + T.marks[c.p]]));
    if (T.telegram) {
      var a = el('a', { class: 'tag tg', href: safeHref(T.telegram), target: '_blank', rel: 'noopener' }, ['Telegram ↗']);
      a.addEventListener('click', function (e) { e.stopPropagation(); });
      out.push(a);
    }
    return out;
  }
  // Hosts whose PDFs answer 403 AccessDenied to everyone (DECISION-30). VisionIAS moved the files it still serves to
  // visionias.in/_public (DECISION-31; build.js swaps those URLs in), so a copy still on cdn.visionias.in is one it no
  // longer lists. The link stays — the questions are still useful — but says so. Empty this if the old host answers again.
  var DOWN = { 'cdn.visionias.in': 'VisionIAS' };
  // memo: asked per answer, per Practice click
  function hostFor(c) { return c.h || (c.h = hostOf(c.u)); }
  function downOf(c) { if (c.down === undefined) c.down = DOWN[hostFor(c)] || ''; return c.down; }
  // The PDF URLs are not in the boot file (R7, DECISION-67): data/urls.json is fetched on idle, or when a link is first drawn. A link drawn before it lands
  // points at '#', is patched when it does, and a click before then opens the PDF as soon as the URL is known.
  var URLS = 0, URLQ = [];
  function ensureUrls() {
    var url = 'data/urls.json?v=' + (DB && DB.urlsV);
    if (URLS || !DB || LOADS[url]) return;
    load(url).then(function (a) {
      var byId = copyById();
      a.forEach(function (u) { var c = byId[cid(u)]; if (c) c.u = u; });
      URLS = 1; URLQ.splice(0).forEach(function (f) { f(); });
    }, function (e) { track('data_error', { message: 'urls ' + String(e && e.message || e).slice(0, 100) }); });
  }
  function whenUrl(c, fn) { if (c.u) fn(); else URLQ.push(fn); }   // a link drawn on a closed card asks for nothing: the file comes 3 s after boot, or when a card opens or a link is clicked
  var DOWN_MSG = ' no longer serves this copy, so the PDF may show “Access Denied”. The questions below are still searchable.';
  function pdfLink(c, page, label, extra) {
    var down = downOf(c);
    var a = el('a', { class: down ? 'open down' : 'open', title: down ? down + DOWN_MSG : null, href: '#', target: '_blank', rel: 'noopener' }, [label]);
    whenUrl(c, function () { a.href = safeHref(c.u + (page ? '#page=' + page : '')); });
    a.addEventListener('click', function (e) {
      if (!c.u) { e.preventDefault(); URLQ.push(function () { window.open(a.href, '_blank', 'noopener'); }); ensureUrls(); }
      track('pdf_open', Object.assign({ topper: c.t, paper: c.p, source: c.c || 'unknown', page: page || 0, link_domain: hostFor(c), outbound: true, transport_type: 'beacon' }, extra || {}));
    });
    return a;
  }
  // One card for every kind of copy. `qs` = the question rows that matched the query (only those
  // are listed then); with no text match the card lists every question from its shard on expand.
  function copyCard(c, qs, nameHit, forceOpen, ts) {
    var openIt = forceOpen || (ts.length > 0 && !nameHit) || !!state.topper;
    var tags = [el('span', { class: 'tag paper' }, [c.p])].concat(c.c ? [el('span', { class: 'tag' }, [c.c])] : []).concat(topperTags(c));
    var n = qs.length || c.n;
    var summary = el('summary', {}, [
      el('span', { class: 'name' }, [c.t]),
      el('span', { class: 'qn' }, [c.link ? 'link only' : n + (n === 1 ? ' question' : ' questions')]),
      el('span', { class: 'tags' }, tags)
    ]);
    var ql = el('div', { class: 'qlist' });
    var downName = downOf(c);
    function downNote() { if (downName) ql.appendChild(el('div', { class: 'downnote' }, [downName + DOWN_MSG])); }
    var d = el('details', { class: 'copy', 'data-i': c.id, open: openIt ? '' : null }, [summary, ql]);
    if (c.link) {
      summary.addEventListener('click', ensureUrls);
      downNote();
      ql.appendChild(el('div', { class: 'q' }, [el('div', { class: 'txt' }, [c.note || 'Scanned answer copy — not text-searchable. Open it to read.']), pdfLink(c, 0, 'Open copy', { link_only: true })]));
      return d;
    }
    var filled = false;
    function fill() {
      if (filled) return;
      ensureUrls();
      var rows = qs.length ? matchedRows(c, qs) : copyRows(c);
      ql.innerHTML = '';
      downNote();
      if (!rows) {   // shard still downloading — the re-render on arrival fills this in
        ql.appendChild(el('div', { class: 'q loading' }, [el('div', { class: 'txt' }, ['Loading questions…']), pdfLink(c, 0, 'Open PDF')]));
        return;
      }
      filled = true;
      if (c.note) ql.appendChild(el('div', { class: 'q' }, [el('div', { class: 'txt' }, [c.note])]));
      rows.forEach(function (r) {
        var txt = el('div', { class: 'txt' });
        txt.innerHTML = highlight(r.q.txt + (r.q.cut ? '…' : ''), ts);
        var meta = [];
        if (r.q.m) meta.push(r.q.m + ' marks');
        if (r.q.w) meta.push(r.q.w + (/\d$/.test(r.q.w) ? ' words' : ''));
        var mspan = el('span', { class: 'qmeta' }, meta.length ? [meta.join('  ·  ')] : []);
        mspan.appendChild(reportLink(c.p, r.q.txt, c, r.page));
        txt.appendChild(mspan);
        ql.appendChild(el('div', { class: 'q' }, [txt, pdfLink(c, r.page, r.page ? 'Open PDF · p.' + r.page : 'Open PDF')]));
      });
    }
    summary.addEventListener('click', function () {
      if (!d.open) { track('copy_open', { topper: c.t, paper: c.p, source: c.c || 'unknown', questions: n }); fill(); }
    });
    if (openIt) fill();
    return d;
  }
  function highlight(text, ts) {
    var h = esc(text);
    ts.forEach(function (w) {   // w is letters and digits only (tokens()), and marks what wordAt() matched: the start of a word
      if (w.length < 2) return;
      h = h.replace(new RegExp('(^|[^\\p{L}\\p{M}\\p{N}])(' + w + ')', 'igu'), '$1<mark>$2</mark>');
    });
    return h;
  }

  // A reader who spots OCR damage is the cheapest correction signal we have: one click to a
  // pre-filled issue (the issue form prefills by field id, not &body=).
  function reportLink(paper, qtext, c, page) {
    var q = String(qtext || '').slice(0, 500);
    function href(url) {
      return 'https://github.com/' + REPO + '/issues/new?template=report-question-error.yml' +
        '&title=' + encodeURIComponent('[fix] ' + paper + ' — ' + q.slice(0, 60)) +
        '&question=' + encodeURIComponent(q) + '&copy=' + encodeURIComponent((url || '') + (url && page ? '#page=' + page : ''));
    }
    var a = el('a', { class: 'reportq', href: href(c.u), target: '_blank', rel: 'noopener' }, ['Report a problem']);
    if (!c.u) whenUrl(c, function () { a.href = href(c.u); });
    a.addEventListener('click', function (e) { e.stopPropagation(); track('report_question', { paper: paper }); });
    return a;
  }

  /* ---------- questions view ---------- */
  function refOk(c) {
    return (!state.topper || c.t === state.topper) && (!state.source || c.c === state.source) && (!state.year || String(yearOf(c)) === state.year);
  }
  function best(q) { return Math.min.apply(null, q.refs.map(function (r) { return airOf(r.c) || 1e9; })); }
  function newest(q) { return Math.max.apply(null, q.refs.map(function (r) { return yearOf(r.c); })); }
  function renderQuestions() {
    var box = $('#results'), meta = $('#resultmeta'), ts = terms(), list = [], loading = false, failed = false, missing = [];
    var byCopyFilter = state.topper || state.source || state.year;
    ensureSyllabus();
    // An old or mistyped ?syl= would otherwise read "0 questions … in bogus"; once the syllabus is
    // in, a topic it does not have is dropped.
    if (SYL && state.syl && sylLabel(state.syl) === state.syl) { state.syl = ''; var ss = $('#syl'); if (ss) ss.value = ''; syncUrl(); }
    shardsFor(state.paper).forEach(function (name) {
      var sh = SHARDS[name];
      if (!ready(name)) { if (SHARD_ERR[name]) failed = true; else { loading = true; missing.push(name); } }
      if (!sh) return;
      sh.questions.forEach(function (q) {
        if (state.syl && q.s.indexOf(state.syl) < 0) return;
        if (ts.length && !matches(q.lc, ts, state.mode)) return;
        // The topper/source/year filters keep a question that one of the chosen copies answered,
        // and the card then lists only those answers.
        var refs = byCopyFilter ? q.refs.filter(function (r) { return refOk(r.c); }) : q.refs;
        if (refs.length) list.push(refs === q.refs ? q : Object.assign({}, q, { refs: refs }));
      });
    });
    if (missing.length) need(missing);
    list.sort(function (a, b) {
      if (state.sort === 'year') return newest(b) - newest(a) || best(a) - best(b);
      if (state.sort === 'air') return best(a) - best(b) || b.refs.length - a.refs.length;
      if (state.sort === 'name') return a.txt.localeCompare(b.txt);
      return b.refs.length - a.refs.length || a.txt.localeCompare(b.txt);
    });
    var sylTxt = state.syl ? ' in ' + sylLabel(state.syl) : '';
    if (loading && !list.length) meta.textContent = 'Loading questions…';
    else meta.textContent = fmt(list.length) + (list.length === 1 ? ' question' : ' questions') + (state.q ? ' for “' + state.q + '”' : '') + sylTxt + (loading ? ' · still loading…' : '');
    var open = openIds(box);
    box.innerHTML = '';
    if (!list.length) {
      box.appendChild(emptyBox(loading ? 'Loading questions…' : failed ? 'Question text unavailable' : 'No questions',
        loading ? 'Building the list of distinct Mains questions and their topper answers.' : failed ? 'The question text could not be downloaded. Reload the page to retry.' : 'Clear a filter or try other words.'));
      return;
    }
    list.slice(0, state.shown).forEach(function (q) { box.appendChild(questionCard(q, !!open[String(q.id)], ts)); });
    if (list.length > state.shown) {
      var more = el('button', { class: 'more' }, ['Show ' + Math.min(PAGE, list.length - state.shown) + ' more  ·  ' + fmt(list.length - state.shown) + ' hidden']);
      more.addEventListener('click', function () { state.shown += PAGE; renderQuestions(); });
      box.appendChild(more);
    }
  }
  function questionTags(q, prefix) {
    var tags = [el('span', { class: 'tag paper' }, [q.p])];
    if (q.m) tags.push(el('span', { class: 'tag marks' }, [q.m + ' marks']));
    var wn = q.w && (String(q.w).match(/\d+/) || [])[0];
    if (wn) tags.push(el('span', { class: 'tag' }, [wn + ' words']));
    var yrs = {};
    q.refs.forEach(function (r) { if (yearOf(r.c)) yrs[yearOf(r.c)] = 1; });
    var yl = Object.keys(yrs).sort();
    if (yl.length) tags.push(el('span', { class: 'tag year' }, [(prefix || '') + yl.join(', ')]));
    q.s.forEach(function (id) { tags.push(el('span', { class: 'tag syl' }, [sylLabel(id).split(' · ').pop()])); });
    return tags;
  }
  // every copy that answered this question, best rank first
  // Copies whose host no longer serves them (DOWN) go last, and don't count toward "several toppers answered this".
  function liveRefs(q) { return q.refs.filter(function (r) { return !downOf(r.c); }); }
  function answerRows(q, from) {
    ensureUrls();
    return q.refs.slice().sort(function (a, b) { return (!!downOf(a.c) - !!downOf(b.c)) || (airOf(a.c) || 1e9) - (airOf(b.c) || 1e9); })
      .map(function (r) {
        var meta = [r.c.t];
        if (airOf(r.c)) meta.push('AIR ' + airOf(r.c));
        if (r.c.c) meta.push(r.c.c);
        return el('div', { class: 'q' }, [el('div', { class: 'txt' }, [meta.join('  ·  ')]), pdfLink(r.c, r.page, r.page ? 'Open · p.' + r.page : 'Open copy', { from: from })]);
      });
  }
  function questionCard(q, forceOpen, ts) {
    var head = el('div', { class: 'qhead' });
    head.innerHTML = highlight(dispQ(q.txt) + (q.cut ? '…' : ''), ts);
    head.appendChild(reportLink(q.p, dispQ(q.txt), q.refs[0].c, q.refs[0].page));
    var n = q.refs.length;
    var summary = el('summary', {}, [head, el('span', { class: 'qn' }, [n + (n === 1 ? ' answer' : ' answers')]), el('span', { class: 'tags' }, questionTags(q))]);
    var body = el('div', { class: 'qlist' });
    var d = el('details', { class: 'copy qcard', 'data-i': q.id, open: forceOpen ? '' : null }, [summary, body]);
    var filled = false;
    function fill() { if (filled) return; filled = true; answerRows(q, 'question').forEach(function (r) { body.appendChild(r); }); }
    d.addEventListener('toggle', function () { if (d.open && !filled) { fill(); track('question_open', { paper: q.p, answers: n }); } });
    if (forceOpen) fill();
    return d;
  }

  /* ---------- practice ---------- */
  function pStore() { try { return JSON.parse(localStorage.getItem('tc-practice') || '{}'); } catch (e) { return {}; } }
  function pSave(o) { try { localStorage.setItem('tc-practice', JSON.stringify(o)); } catch (e) {} }
  // local calendar date — a UTC day boundary is 05:30 in IST and would break a genuine streak
  function pDate(d) { d = d || new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function pBumpStreak() {
    var o = pStore(), s = o.s || { d: '', n: 0, t: 0 }, today = pDate();
    if (s.d !== today) { s.n = s.d === pDate(new Date(Date.now() - 864e5)) ? s.n + 1 : 1; s.d = today; }
    s.t = (s.t || 0) + 1;
    o.s = s; pSave(o);
  }
  function practicedToday() { return (pStore().s || {}).d === pDate(); }

  // The <dialog> is a direct child of <main>. showModal() relayouts the whole document, so the
  // long result list is pulled out of layout while it is up and the scroll position restored after.
  var _parkScroll = 0, _parked = [];
  function openPracticeDialog() {
    var dlg = $('#practice');
    if (dlg.open) return;
    _parkScroll = window.pageYOffset || 0; _parked = [];
    ['#opt-body', '#results', '#pyq-results'].forEach(function (s) { var n = $(s); if (n && !n.hidden && n.offsetParent !== null) { n.hidden = true; _parked.push(n); } });
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  }
  function unparkList() {
    if (!_parked.length) return;
    _parked.forEach(function (n) { n.hidden = false; }); _parked = [];
    window.scrollTo(0, _parkScroll);
  }
  function closePracticeDialog() { var dlg = $('#practice'); if (dlg.open) { dlg.close ? dlg.close() : dlg.removeAttribute('open'); } unparkList(); }

  function wirePractice() {
    var dlg = $('#practice');
    $('#practice-open').addEventListener('click', function () {
      ensureSyllabus();
      openPracticeDialog();
      setPSrc(pStore().src || '');
      setTimeout(function () { fillPracticeSyl(); renderPractice(); }, 0);
      track('practice_open', {});
    });
    $('#practice-close').addEventListener('click', closePracticeDialog);
    dlg.addEventListener('close', unparkList);
    dlg.addEventListener('cancel', unparkList);
    dlg.addEventListener('click', function (e) { if (e.target === dlg) closePracticeDialog(); });
    if (window.MutationObserver) new MutationObserver(function () { if (!dlg.open) unparkList(); }).observe(dlg, { attributes: true, attributeFilter: ['open'] });
    $$('#practice-papers button').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.disabled) return;
        state.pp = b.dataset.pp; state.psyl = state.ptopic = '';
        if (state.pp) needPix(shardOf(state.pp));   // its topic list counts its questions
        $$('#practice-papers button').forEach(function (x) { x.setAttribute('aria-pressed', String(x.dataset.pp === state.pp)); });
        fillPracticeSyl();
      });
    });
    $('#practice-syl').addEventListener('change', function (e) { state.psyl = e.target.value; state.ptopic = ''; fillPracticeTopic(); track('practice_topic', { paper: state.pp, topic: e.target.value || '(any)' }); });
    // (guarded: a cached index.html from before the topic picker may still be on screen with this script)
    if ($('#practice-topic')) $('#practice-topic').addEventListener('change', function (e) { state.ptopic = e.target.value; track('practice_topic', { paper: state.psyl, topic: e.target.value || '(any)' }); });
    $('#practice-next').addEventListener('click', function () { if (!state.psrc) nextPracticeQ(); });
    $$('#practice-src button').forEach(function (b) { b.addEventListener('click', function () { setPSrc(b.dataset.src); }); });
    $('#practice-open').classList.toggle('nudge', !practicedToday());
  }
  // Practice from topper copies ('') or UPSC papers ('pyq', assets/pyq.js, DECISION-46); no #practice-pyq = an old cached index.html
  function setPSrc(src) {
    var o = pStore(), pp = $('#practice-pyq');
    if (pp) {
      o.src = src; pSave(o);
      if (state.psrc !== src) $('#practice-body').dataset.has = '';
      state.psrc = src;
      $$('#practice-src button').forEach(function (x) { x.setAttribute('aria-pressed', String(x.dataset.src === src)); });
      $('#practice-cp').hidden = !!src; pp.hidden = !src;
      renderPractice();
    }
    return pp && src ? withPyq(function (p) { return p.practiceInit(); }) : Promise.resolve();
  }
  var PYQ_JS = null;
  function withPyq(fn) {
    if (!PYQ_JS) {
      self.TC = self.TC || {};
      self.TC.app = { el: el, track: track, load: load, copyById: copyById, answerRows: answerRows, pStore: pStore, pSave: pSave,
        pBumpStreak: pBumpStreak, renderPractice: renderPractice, openPracticeDialog: openPracticeDialog, setPSrc: setPSrc };
      PYQ_JS = inject('assets/pyq.js');
      load('data/pyq/index.json').catch(function () {});   // R11: the subject list downloads alongside the script (pyq.js's own load() reuses it)
    }
    return PYQ_JS.then(function () { return fn(self.TC.pyq); }, function () { PYQ_JS = null; });
  }
  // deep link from an /optional/<subject>/ page or the Optionals tab: practise one subject (and, from the tab, one topic)
  function openPracticeFor(want, from, topic) {
    var norm = function (s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); };
    var match = Object.keys(optSubjects()).filter(function (s) { return norm(s) === norm(want); })[0];
    state.pp = 'Optional'; state.psyl = match || ''; state.ptopic = match && topic || '';
    $$('#practice-papers button').forEach(function (x) { x.setAttribute('aria-pressed', String(x.dataset.pp === 'Optional')); });
    openPracticeDialog();
    setPSrc('');
    setTimeout(function () { fillPracticeSyl(); if (match) nextPracticeQ(); else renderPractice(); }, 0);
    track('practice_open', { from: from || 'optional_page', subject: match || want });
  }
  // optional subjects with practisable questions, with counts (needs the optional shard)
  function optSubjects() {
    var m = {};
    optQs().forEach(function (q) { m[q.p] = (m[q.p] || 0) + 1; });
    return m;
  }
  // the second dropdown: syllabus topics of a GS/Essay paper, or the list of optional subjects
  function fillPracticeSyl() {
    var wrap = $('#practice-syl-wrap'), sel = $('#practice-syl'), lbl = $('#practice-syl-label'), p = state.pp;
    if (p === 'Optional') {
      var subs = optSubjects();
      lbl.textContent = 'Subject';
      sel.innerHTML = '<option value="">Any optional subject</option>';
      Object.keys(subs).sort().forEach(function (s) { sel.appendChild(el('option', { value: s }, [s + ' · ' + subs[s]])); });
      if (!(state.psyl && subs[state.psyl])) state.psyl = '';
      sel.value = state.psyl;
      wrap.hidden = Object.keys(subs).length === 0;
      fillPracticeTopic();
      return;
    }
    fillPracticeTopic();
    lbl.textContent = 'Topic';
    var sh = p && pqs(shardOf(p));
    if (!p || !SYL || !SYL.papers[p] || !sh) {
      wrap.hidden = true; state.psyl = '';
      sel.innerHTML = '<option value="">Any topic</option>';
      return;
    }
    var counts = {};
    sh.forEach(function (q) { q.s.forEach(function (id) { counts[id] = (counts[id] || 0) + 1; }); });
    sel.innerHTML = '<option value="">Any topic in ' + p + '</option>';
    topicOptions(sel, p, counts);
    if (!(state.psyl && counts[state.psyl])) state.psyl = '';
    sel.value = state.psyl;
    wrap.hidden = false;
  }
  // Optional → subject → topic: the chosen subject's syllabus topics that have questions
  function fillPracticeTopic() {
    var wrap = $('#practice-topic-wrap'), sel = $('#practice-topic'), sub = state.pp === 'Optional' && state.psyl;
    if (!sel) return;
    var counts = sub ? topicCounts(sub) : {};
    sel.innerHTML = '<option value="">Any topic</option>';
    topicOptions(sel, sub, counts);
    if (!counts[state.ptopic]) state.ptopic = '';
    sel.value = state.ptopic;
    wrap.hidden = sel.options.length < 2;
  }
  function renderPractice() {
    var s = pStore().s || {};
    $('#practice-streak').textContent = s.n ? '🔥 ' + s.n + '-day streak · ' + (s.t || 0) + ' practised' : '';
    var body = $('#practice-body');
    if (PRACTICE_WANTED) { body.innerHTML = '<p class="hint">Loading questions…</p>'; return; }
    if (!body.dataset.has && !state.psrc) body.innerHTML = '<p class="hint">Pick a paper (GS, Essay or Optional) and, if you like, a topic — then hit the button for a random Mains question and the toppers who answered it.</p>';
  }
  function nextPracticeQ() {
    var pp = state.pp || '', psyl = state.psyl || '', isOpt = pp === 'Optional', pt = isOpt && psyl && state.ptopic;
    var names = isOpt ? ['optional'] : pp ? [shardOf(pp)] : SHARDS_ALL.filter(function (n) { return n !== 'optional'; });
    // "Any" must not cost the whole corpus: a paper already here, else one at random.
    if (!pp) { var have = names.filter(pqs); names = have.length ? have : [ANY_PICK = ANY_PICK || names[Math.floor(Math.random() * names.length)]]; }
    var missing = names.filter(function (n) { return !pqs(n); });
    if (missing.length) { PRACTICE_WANTED = true; missing.forEach(needPix); renderPractice(); return; }
    PRACTICE_WANTED = false;
    var base = [];
    names.forEach(function (n) {
      pqs(n).forEach(function (q) {
        if (isOpt ? (psyl && q.p !== psyl) || (pt && q.s.indexOf(pt) < 0) : (psyl && q.s.indexOf(psyl) < 0)) return;
        base.push(q);
      });
    });
    if (!base.length) {
      var what = psyl ? '“' + (isOpt && !pt ? psyl : sylLabel(pt || psyl).split(' · ').pop()) + '”' : '';
      $('#practice-body').innerHTML = '<p class="hint">No questions ' + (what ? 'for ' + what + ' yet — try ' + (isOpt && !pt ? '“Any optional subject”.' : '“Any topic”.') : (isOpt ? 'from OCR yet.' : 'for that paper yet.')) + '</p>';
      return;
    }
    // prefer questions several toppers answered — more likely a genuine repeated PYQ, more to compare
    // — counting only copies that still open: a Practice question should have PDFs to compare, not dead links
    var pool = base.filter(function (q) { return liveRefs(q).length >= 3; });
    if (pool.length < 20) pool = base.filter(function (q) { return liveRefs(q).length >= 2; });
    if (pool.length < 10) pool = base.filter(function (q) { return liveRefs(q).length >= 1; });
    if (pool.length < 10) pool = base;
    var o = pStore(); o.seen = o.seen || {};
    var key = isOpt ? 'opt:' + (psyl || 'any') + (pt ? ':' + pt : '') : (pp || 'any');
    var seen = o.seen[key] || [];
    var fresh = pool.filter(function (q) { return seen.indexOf(q.id) < 0; });
    if (!fresh.length) { fresh = pool; seen = []; }
    var q = fresh[Math.floor(Math.random() * fresh.length)];
    var my = ++PSEQ;
    if (q.txt == null && !$('#practice-body').dataset.has) $('#practice-body').innerHTML = '<p class="hint">Loading the question…</p>';
    practiceText(q, function () {
      if (my !== PSEQ) return;   // a later click superseded this one while its text was on the way: it is not "seen"
      seen.push(q.id); o.seen[key] = seen.slice(-600); pSave(o);
      pBumpStreak();
      $('#practice-open').classList.remove('nudge');
      showPractice(q);
    });
  }
  function showPractice(q) {
    var body = $('#practice-body'); body.dataset.has = '1'; body.innerHTML = '';
    body.appendChild(el('div', { class: 'pq' }, [dispQ(q.txt)]));
    body.appendChild(el('div', { class: 'tags' }, questionTags(q, 'asked ')));
    var rows = answerRows(q, 'practice'), live = liveRefs(q).length;
    body.appendChild(el('div', { class: 'pans-h' }, [rows.length + (rows.length === 1 ? ' topper answered this' : ' toppers answered this') + (live < rows.length ? ' · ' + live + (live === 1 ? ' copy opens' : ' copies open') : '')]));
    var list = el('div', { class: 'qlist' });
    rows.forEach(function (r) { list.appendChild(r); });
    body.appendChild(list);
    $('#practice-next').textContent = 'Another question';
    renderPractice();
    track('practice_question', { paper: q.p, answers: rows.length });
  }

  /* ---------- optionals tab ---------- */
  function wireOptionals() {
    $('#opt-q').addEventListener('input', debounce(function (e) {
      state.optQ = e.target.value.trim().toLowerCase(); state.optShown = PAGE;
      need(['optional']);
      renderOptionals();
    }, 150));
  }
  // a subject's "Show" picker: its copies (default), every question, or the questions of one syllabus topic
  function optTopicRow() {
    var counts = topicCounts(state.optSubject), n = optSubjects()[state.optSubject];
    if (!n) return null;
    var sel = el('select', { 'aria-label': 'Show this subject\'s copies, or its questions by topic' }, [el('option', { value: '' }, ['Copies']), el('option', { value: '*' }, ['Every question · ' + n])]);
    topicOptions(sel, state.optSubject, counts);
    if (state.optTopic !== '*' && !counts[state.optTopic]) state.optTopic = '';
    sel.value = state.optTopic;
    sel.addEventListener('change', function () { state.optTopic = sel.value; state.optShown = PAGE; renderOptionals(); track('optional_topic', { subject: state.optSubject, topic: sel.value || '(copies)' }); });
    return el('label', { class: 'practice-syl opt-topic' }, [el('span', {}, ['Show']), sel]);
  }
  function renderOptionals() {
    if (!DB) return;
    var body = $('#opt-body'), open = openIds(body); body.innerHTML = '';
    var opts = COPIES.filter(function (c) { return isOptional(c.p); });
    var counts = {};
    opts.forEach(function (c) { counts[c.p] = (counts[c.p] || 0) + 1; });

    if (state.optQ || state.optSubject !== 'all') {   // a subject picked, or a search: the list
      need(['optional']);
      var back = el('div', { class: 'backrow' }, [el('button', { class: 'backbtn' }, ['← All subjects']), el('h2', {}, [state.optSubject === 'all' ? 'Search results' : state.optSubject])]);
      back.querySelector('.backbtn').addEventListener('click', function () {
        state.optSubject = 'all'; state.optQ = state.optTopic = ''; state.optShown = PAGE; $('#opt-q').value = ''; renderOptionals();
      });
      if (state.optSubject !== 'all' && optSubjects()[state.optSubject]) {
        var pbtn = el('button', { class: 'practice-btn', type: 'button' }, ['Practise a ' + state.optSubject + ' question']);
        pbtn.addEventListener('click', function () { openPracticeFor(state.optSubject, 'optionals_tab', state.optTopic !== '*' && state.optTopic); });
        back.appendChild(pbtn);
      }
      body.appendChild(back);
      var ts = tokens(state.optQ), sh = SHARDS.optional, row = state.optSubject !== 'all' && loaded('optional') && optTopicRow();
      if (row) body.appendChild(row);
      // a topic picked: that topic's questions, most-answered first, each opening to the toppers who answered it
      var byTopic = row && state.optTopic, list = byTopic ? sh.questions.filter(function (q) {
        return q.p === state.optSubject && (byTopic === '*' || q.s.indexOf(byTopic) >= 0) && (!ts.length || matches(q.lc, ts, 'all'));
      }).sort(function (a, b) { return b.refs.length - a.refs.length || a.txt.localeCompare(b.txt); }) : opts.filter(function (c) {
        if (state.optSubject !== 'all' && c.p !== state.optSubject) return false;
        if (!ts.length) return true;
        var blob = (c.t + ' ' + c.note + ' ' + c.c).toLowerCase();
        if (sh) (sh.byCopy[c.id] || []).forEach(function (r) { blob += ' ' + r.q.lc; });
        return matches(blob, ts, 'all');
      });
      if (!list.length) {
        body.appendChild(el('div', { class: 'empty' }, [el('div', { class: 'big' }, ['Nothing here yet']),
          el('div', {}, [byTopic ? 'No question here matches. ' : 'No ' + (state.optSubject === 'all' ? 'optional' : state.optSubject) + ' copies match. ']),
          el('a', { href: '#submit', 'data-goto': 'submit' }, ['Add the first one →'])]));
        return;
      }
      var shown = state.optShown || PAGE;
      if (byTopic) body.appendChild(el('p', { class: 'hint' }, [fmt(list.length) + (list.length === 1 ? ' question' : ' questions') + ' — open one to compare the toppers who answered it']));
      list.slice(0, shown).forEach(function (x) { body.appendChild(byTopic ? questionCard(x, !!open[String(x.id)], ts) : copyCard(x, [], false, true, ts)); });
      if (list.length > shown) {
        var more = el('button', { class: 'more' }, ['Show ' + Math.min(PAGE, list.length - shown) + ' more  ·  ' + (list.length - shown) + ' hidden']);
        more.addEventListener('click', function () { state.optShown = shown + PAGE; renderOptionals(); });
        body.appendChild(more);
      }
      return;
    }

    var grid = el('div', { class: 'subject-grid' });   // default: the subject grid
    OPTIONALS.forEach(function (sub, i) {
      var n = counts[sub] || 0;
      var card = el('button', { class: 'subject-card', 'data-has': n ? '1' : '0', style: '--accent-bar:' + BAR[i % BAR.length] }, [
        el('div', { class: 'sname' }, [sub]), el('div', { class: 'scount' }, [n ? n + (n === 1 ? ' copy' : ' copies') : 'no copies yet'])]);
      card.addEventListener('click', function () {
        state.optSubject = sub; state.optTopic = ''; state.optShown = PAGE; renderOptionals(); window.scrollTo(0, 0);
        track('optional_subject_view', { subject: sub, copies: n });
      });
      grid.appendChild(card);
    });
    body.appendChild(grid);
    if (!opts.length) {
      body.appendChild(el('div', { class: 'empty', style: 'margin-top:14px' }, [el('div', { class: 'big' }, ['This section is brand new']),
        el('div', {}, ['Pick a subject above to add the first copy, or ']), el('a', { href: '#submit', 'data-goto': 'submit' }, ['open the Submit form →'])]));
    }
  }

  /* ---------- interviews tab ---------- */
  function wireInterviews() {
    $('#iv-q').addEventListener('input', debounce(function (e) {
      state.ivQ = e.target.value.trim().toLowerCase(); state.ivShown = PAGE; renderInterviews();
    }, 160));
    [['iv-board', 'ivBoard'], ['iv-year', 'ivYear'], ['iv-optional', 'ivOptional'], ['iv-state', 'ivState']].forEach(function (pair) {
      $('#' + pair[0]).addEventListener('change', function (e) {
        state[pair[1]] = e.target.value; state.ivShown = PAGE; renderInterviews();
        track('filter_change', { filter: pair[1], value: e.target.value || '(all)' });
      });
    });
  }
  function fillInterviewFacets() {
    if (!IV) return;
    fillSelect($('#iv-board'), IV.boards.map(function (b) { return [b[0], b[0] + ' (' + b[1] + ')']; }), state.ivBoard);
    var yrs = IV.years.slice().sort(function (a, b) { return b[0] - a[0]; });
    fillSelect($('#iv-year'), yrs.map(function (y) { return [String(y[0]), String(y[0]) + ' (' + y[1] + ')']; }), state.ivYear);
    fillSelect($('#iv-optional'), IV.optionals.map(function (o) { return [o[0], o[0] + ' (' + o[1] + ')']; }), state.ivOptional);
    fillSelect($('#iv-state'), IV.states.map(function (s) { return [s[0], s[0] + ' (' + s[1] + ')']; }), state.ivState);
  }
  // A candidate's name, board, DAF topics, hobbies and education background are all searched
  // together — there is no separate "text" corpus loaded up front the way copy questions are.
  function ivMatches(iv, ts) {
    if (!ts.length) return true;
    var blob = [iv.n, iv.b, iv.k, iv.h, iv.e, iv.mk].filter(Boolean).join(' ').toLowerCase();
    for (var i = 0; i < ts.length; i++) if (blob.indexOf(ts[i]) < 0) return false;
    return true;
  }
  function filteredInterviews() {
    if (!IV) return [];
    var ts = state.ivQ.split(/\s+/).filter(Boolean);
    return IV.interviews.filter(function (iv) {
      if (state.ivBoard && iv.b !== state.ivBoard) return false;
      if (state.ivYear && String(iv.y) !== state.ivYear) return false;
      if (state.ivOptional && iv.o.indexOf(state.ivOptional) < 0) return false;
      if (state.ivState && iv.st.indexOf(state.ivState) < 0) return false;
      return ivMatches(iv, ts);
    }).sort(function (a, b) { return b.y - a.y || (b.d || '').localeCompare(a.d || ''); });
  }
  function renderInterviews() {
    var box = $('#iv-results'), meta = $('#iv-resultmeta');
    if (!IV) { meta.textContent = 'Loading interview transcripts…'; return; }
    var list = filteredInterviews();
    meta.textContent = fmt(list.length) + (list.length === 1 ? ' interview' : ' interviews') + (state.ivQ ? ' for “' + state.ivQ + '”' : '');
    var open = openIds(box);
    box.innerHTML = '';
    if (!list.length) { box.appendChild(emptyBox('No matches', 'Try fewer words or clear a filter.')); return; }
    var shown = state.ivShown || PAGE;
    list.slice(0, shown).forEach(function (iv) { box.appendChild(interviewCard(iv, !!open[iv.i])); });
    if (list.length > shown) {
      var more = el('button', { class: 'more' }, ['Show ' + Math.min(PAGE, list.length - shown) + ' more  ·  ' + fmt(list.length - shown) + ' hidden']);
      more.addEventListener('click', function () { state.ivShown = shown + PAGE; renderInterviews(); });
      box.appendChild(more);
    }
  }
  function interviewTags(iv) {
    var tags = [el('span', { class: 'tag year' }, [String(iv.y)])];
    if (iv.s) tags.push(el('span', { class: 'tag' }, [iv.s]));
    iv.o.forEach(function (o) { tags.push(el('span', { class: 'tag paper' }, [o])); });
    iv.st.forEach(function (s) { tags.push(el('span', { class: 'tag' }, [s])); });
    if (iv.marks != null) tags.push(el('span', { class: 'tag marks' }, ['PT ' + iv.marks + '/275']));
    return tags;
  }
  function interviewCard(iv, forceOpen) {
    var summary = el('summary', {}, [
      el('span', { class: 'name' }, [iv.n || 'Anonymous candidate']),
      // The source counts question marks; 277 notes list questions as "Q) …" without one, and
      // "0 questions" on those reads as an empty transcript, so they show their length instead.
      el('span', { class: 'qn' }, [iv.q ? fmt(iv.q) + (iv.q === 1 ? ' question' : ' questions') : fmt(iv.w) + ' words']),
      el('span', { class: 'tags' }, [el('span', { class: 'tag' }, ['Board: ' + iv.b])].concat(interviewTags(iv)))
    ]);
    var body = el('div', { class: 'qlist' });
    var d = el('details', { class: 'copy', 'data-i': iv.i, open: forceOpen ? '' : null }, [summary, body]);
    var filled = false;
    function fill() {
      if (filled) return;
      filled = true;
      body.innerHTML = '';
      body.appendChild(el('div', { class: 'q loading' }, [el('div', { class: 'txt' }, ['Loading transcript…'])]));
      interviewText(iv, function (txt) {
        body.innerHTML = '';
        var facts = [];
        if (iv.k) facts.push('DAF topics: ' + iv.k);
        if (iv.h) facts.push('Hobbies: ' + iv.h);
        if (iv.e) facts.push('Education: ' + iv.e);
        if (iv.mk) facts.push('Mocks attended: ' + iv.mk);
        if (facts.length) body.appendChild(el('div', { class: 'q' }, [el('div', { class: 'txt' }, [facts.join('  ·  ')])]));
        var ts = state.ivQ.split(/\s+/).filter(Boolean);
        var txtNode = el('div', { class: 'txt' });
        txtNode.innerHTML = txt ? highlight(txt, ts) : 'Transcript unavailable — reload the page to retry.';
        var row = [txtNode];
        if (iv.u) row.push(pdfLink({ u: iv.u, t: iv.n || iv.b, p: 'Interview' }, 0, 'Open source ↗'));
        body.appendChild(el('div', { class: 'q' }, row));
      });
    }
    summary.addEventListener('click', function () { if (!d.open) { fill(); track('interview_open', { board: iv.b, year: iv.y }); } });
    if (forceOpen) fill();
    return d;
  }

  /* ---------- collapsing toolbar ---------- */
  // Once you scroll past the search box into the results, the search + filters fold into a slim
  // sticky bar so the results have room; a "Filters" button re-opens them.
  var TB = {};
  function updateFilterCount() {
    var badge = $('.filters-toggle .ft-count'); if (!badge) return;
    var n = 0;
    if (state.paper !== 'all') n++; if (state.mode !== 'all') n++; if (state.qview !== 'copies') n++;
    if (state.syl) n++; if (state.topper) n++; if (state.source) n++; if (state.year) n++; if (state.sort !== 'best') n++;
    badge.textContent = String(n); badge.hidden = n === 0;
  }
  function wireToolbarCollapse() {
    var tb = $('.toolbar'), sentinel = $('.toolbar-sentinel'), toggle = $('#filters-toggle'), header = document.querySelector('header.site');
    if (!tb || !sentinel || !toggle || !header) return;
    var hdrPx = 0, io = null;
    function unslim() { tb.classList.remove('slim', 'open'); toggle.setAttribute('aria-expanded', 'false'); }
    TB.unslim = unslim;
    // The header is sticky at top:0, so the toolbar sticks just below it and the trigger line sits at
    // the header's bottom edge. Header height changes on font load, resize and the mobile tab-wrap —
    // track it and re-arm the observer (its rootMargin cannot be changed in place).
    function sync() {
      var v = Math.round(header.getBoundingClientRect().height);
      if (!v || v > Math.max(240, window.innerHeight * 0.5) || v === hdrPx) return;   // 0 = hidden tab; huge = bogus reflow
      hdrPx = v;
      document.documentElement.style.setProperty('--hdr', v + 'px');
      if (!('IntersectionObserver' in window)) return;
      if (io) io.disconnect();
      io = new IntersectionObserver(function (entries) {
        if (entries[0].isIntersecting || state.view !== 'browse') { unslim(); return; }
        // On a short result list, folding the filters away shrinks the page enough that the browser
        // clamps the scroll back past the trigger, which re-expands the toolbar — a rapid loop. Only
        // collapse when there is enough page below the fold that this cannot happen.
        if (!tb.classList.contains('slim')) {
          var ff = tb.querySelector('.toolbar-filters');
          if (document.documentElement.scrollHeight - window.innerHeight - window.scrollY < (ff ? ff.getBoundingClientRect().height : 0) + 48) return;
        }
        tb.classList.add('slim');
      }, { rootMargin: '-' + (v + 8) + 'px 0px 0px 0px', threshold: 0 });
      io.observe(sentinel);
    }
    sync(); requestAnimationFrame(sync); setTimeout(sync, 400);
    if ('ResizeObserver' in window) new ResizeObserver(sync).observe(header); else window.addEventListener('resize', debounce(sync, 150));
    window.addEventListener('load', sync);
    toggle.addEventListener('click', function () {
      var open = tb.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
      track('toolbar_filters', { open: open });
    });
  }

  /* ---------- submit tab ---------- */
  var analysis = null;          // { count, numPages, questions, method } from the PDF analyser
  var analyseLoaded = null;     // promise for lazily loading assets/analyse.js
  // extract.js + analyse.js (and pdf.js / Tesseract from a CDN behind them) load only when a
  // submitter clicks — a student browsing copies never pays for them.
  function inject(src) {
    return new Promise(function (resolve, reject) { var s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = reject; document.head.appendChild(s); });
  }
  function loadAnalyser() {
    if (analyseLoaded) return analyseLoaded;
    analyseLoaded = (self.TC && self.TC.extract ? Promise.resolve() : inject('assets/extract.js')).then(function () { return inject('assets/analyse.js'); });
    return analyseLoaded;
  }
  function wireAnalyse() {
    var panel = $('#analyse'); if (!panel) return;
    var statusEl = $('#an-status'), resultEl = $('#an-result'), lastSource = null, lastLabel = '';
    function status(msg, kind) { statusEl.hidden = false; statusEl.textContent = msg; statusEl.className = 'an-status' + (kind ? ' ' + kind : ''); }
    function progress(p, a, b) {
      if (p === 'ocr-init') status('Loading the OCR engine (one-time ~13 MB)…');
      else if (p === 'ocr') status('Reading printed text — page ' + a + ' of ' + b + '…');
      else if (p === 'parsing') status('Reading the pages…');
      else if (p === 'reading') status('Opening the PDF…');
      else status('Working…');
    }
    function run(source, label, opts) {
      opts = opts || {};
      lastSource = source; lastLabel = label;
      analysis = null; resultEl.hidden = true; resultEl.innerHTML = '';
      status(opts.ocr ? 'Starting OCR…' : 'Loading the PDF reader…');
      track('analyse_start', { source: label, ocr: !!opts.ocr });
      loadAnalyser()
        .then(function () { return self.TC.analyse(source, progress, opts); })
        .then(function (res) {
          analysis = (res && res.count) ? res : null;
          track('analyse_done', { pages: res.numPages, count: res.count, method: res.method, source: label });
          renderAnalysis(res);
        })
        .catch(function (e) {
          status((e && e.message) || 'Could not read that PDF. Try downloading it and choosing the file.', 'bad');
          track('analyse_error', { message: String(e && e.message || e).slice(0, 120), source: label, ocr: !!opts.ocr });
        });
    }
    function renderAnalysis(res) {
      statusEl.hidden = true; resultEl.hidden = false;
      if (!res.count) {
        var canOcr = (res.method === 'no-text') && lastSource;
        resultEl.appendChild(el('p', { class: 'an-status bad' }, [
          res.method === 'no-text' ? 'No text layer — this is a scanned PDF.'
            : res.method === 'ocr-empty' ? 'OCR read ' + res.numPages + ' pages but found no printed questions (the copy may have only handwriting).'
              : 'Read ' + res.numPages + ' pages but found nothing that looks like a question.']));
        if (canOcr) {
          var btn = el('button', { type: 'button', class: 'btn ghost', style: 'margin-top:10px' }, ['OCR the printed questions  (slow — a few minutes)']);
          btn.addEventListener('click', function () { btn.disabled = true; run(lastSource, lastLabel, { ocr: true }); });
          resultEl.appendChild(btn);
          resultEl.appendChild(el('p', { class: 'an-note' }, ['Renders each page and reads only the printed question at the top (handwriting is ignored). Runs in your browser.']));
        }
        return;
      }
      resultEl.appendChild(el('p', { class: 'an-count' }, [
        '≈ ', el('strong', {}, [String(res.count)]), ' questions detected across ' + res.numPages + ' pages',
        res.method === 'ocr' ? ' (via OCR)' : '', res.skipped ? ' · ' + res.skipped + ' pages skipped' : '', '.',
        el('span', { class: 'an-note' }, [res.method === 'ocr' ? ' OCR of scanned text — expect some errors. Review against the PDF before it goes live.' : ' Heuristic — review against the PDF before it goes live.'])]));
      var listWrap = el('div', { class: 'an-list' });
      res.questions.slice(0, 14).forEach(function (q) {
        var extra = (q.marks && !/marks?\b/i.test(q.question)) ? '  (' + q.marks + ' marks)' : '';
        listWrap.appendChild(el('div', { class: 'an-q' }, [el('span', { class: 'an-pg' }, ['p.' + q.page]), el('span', { class: 'an-qt' }, [q.question + extra])]));
      });
      if (res.questions.length > 14) listWrap.appendChild(el('div', { class: 'an-q more' }, ['+ ' + (res.questions.length - 14) + ' more']));
      resultEl.appendChild(listWrap);
      resultEl.appendChild(el('p', { class: 'an-note' }, ['These are attached to your GitHub issue automatically so a maintainer can drop them straight in.']));
    }
    $('#an-file').addEventListener('change', function (e) { var f = e.target.files && e.target.files[0]; if (f) run(f, 'file'); });
    $('#an-url').addEventListener('click', function () {
      var u = ($('#sform [name=url]').value || '').trim();
      if (!/^https?:\/\//i.test(u)) { status('Paste the PDF link in the field below first.', 'bad'); return; }
      run(u, 'url');
    });
  }

  // parse the Google Forms "pre-filled link" into { action, entries:[name, phone, email, note] }
  function gformConfig() {
    if (!VOLUNTEER_GFORM_PREFILL) return null;
    try {
      var u = new URL(VOLUNTEER_GFORM_PREFILL), id = (u.pathname.match(/\/forms\/d\/e\/([^/]+)/) || [])[1], entries = [];
      u.searchParams.forEach(function (v, k) { if (/^entry\.\d+$/.test(k)) entries.push(k); });
      if (!id || entries.length < 3) return null;
      return { action: 'https://docs.google.com/forms/d/e/' + id + '/formResponse', entries: entries };
    } catch (e) { return null; }
  }
  function volunteerText(v) {
    var lines = ['Name:  ' + v.name, 'Phone: ' + v.phone, 'Email: ' + v.email];
    if (v.note) lines.push('', 'How I can help:', v.note);
    lines.push('', '— Be-a-volunteer form, topperscopy.hashin.me');
    return lines.join('\n');
  }
  function volunteerMailto(v) { return 'mailto:' + VOLUNTEER_EMAIL + '?subject=' + encodeURIComponent('Volunteer — ' + v.name) + '&body=' + encodeURIComponent(volunteerText(v)); }
  // POST to the Google Form. `no-cors` gives an opaque response and a flaky promise, so fire,
  // retry once, then treat it as sent — the form always shows the "didn't hear back?" fallback.
  function postToGForm(cfg, v, done) {
    var vals = [v.name, v.phone, v.email, v.note || ''], body = new URLSearchParams();
    cfg.entries.forEach(function (name, i) { body.append(name, vals[i] || ''); });
    var post = function () { return fetch(cfg.action, { method: 'POST', mode: 'no-cors', body: body }); };
    var settled = false, finish = function () { if (!settled) { settled = true; done(); } };
    setTimeout(finish, 9000);
    post().then(finish, function () { setTimeout(function () { post().then(finish, finish); }, 1500); });
  }
  function readVolunteer(f) { var g = function (n) { return (f[n] && f[n].value || '').trim(); }; return { name: g('vname'), phone: g('vphone'), email: g('vemail'), note: g('vnote') }; }
  function wireVolunteer() {
    var cfg = gformConfig(), f = $('#vform'), note = $('#vform-note');
    if (!f) return;
    if (cfg) { var h = $('#vhint-mail'); if (h) h.textContent = 'No account or email app needed. Prefer to send it yourself? Use “Copy my details”.'; }
    var copyBtn = $('#vcopy');
    if (copyBtn) copyBtn.addEventListener('click', function () {
      var v = readVolunteer(f), blob = 'To: ' + VOLUNTEER_EMAIL + '\nSubject: Volunteer — ' + v.name + '\n\n' + volunteerText(v);
      var ok = function () { note.textContent = 'Copied. Paste it into an email to ' + VOLUNTEER_EMAIL + '.'; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(blob).then(ok, function () { prompt('Copy this and email it to ' + VOLUNTEER_EMAIL + ':', blob); });
      else prompt('Copy this and email it to ' + VOLUNTEER_EMAIL + ':', blob);
      track('volunteer_copy', {});
    });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = readVolunteer(f);
      if (cfg && navigator.onLine !== false) {
        note.textContent = 'Sending…';
        postToGForm(cfg, v, function () {
          f.reset();
          note.innerHTML = 'Thank you — your details are in. I’ll reach out at <strong>' + esc(v.email) + '</strong>. No reply within a few days? Write to <a href="' + esc(volunteerMailto(v)) + '">' + VOLUNTEER_EMAIL + '</a>.';
        });
      } else if (cfg) {
        note.innerHTML = 'You appear to be offline. Please <a href="' + esc(volunteerMailto(v)) + '">email ' + VOLUNTEER_EMAIL + '</a> when you’re back, or use “Copy my details”.';
      } else {
        window.location.href = volunteerMailto(v);
        note.textContent = 'Opening your email app with everything filled in — just press send. No mail app? Use “Copy my details” and paste into ' + VOLUNTEER_EMAIL + '.';
      }
      track('volunteer_submit', { via: cfg ? 'gform' : 'mailto' });
    });
  }
  function wireSubmit() {
    wireAnalyse();
    var kind = 'copy', KINDS = ['copy', 'data', 'volunteer'];
    function setKind(k) {
      kind = k;
      KINDS.forEach(function (x) { var b = $('#kind-' + x); if (b) b.setAttribute('aria-pressed', String(x === k)); });
      $$('[data-only]').forEach(function (n) {
        var show = n.dataset.only.split(/\s+/).indexOf(k) >= 0;
        n.style.display = show ? '' : 'none';
        if (n.tagName === 'FORM') n.hidden = !show;
      });
      $('#sform [name=url]').required = k === 'copy';
    }
    KINDS.forEach(function (k) { var b = $('#kind-' + k); if (b) b.addEventListener('click', function () { setKind(k); track('submit_kind', { kind: k }); }); });
    setKind('copy');
    wireVolunteer();

    $('#sform').addEventListener('submit', function (e) {
      e.preventDefault();
      var f = e.target, g = function (n) { return (f[n] && f[n].value || '').trim(); };
      // markdown table cells: a raw "|" or a newline would break .github/scripts/apply-submission.mjs
      var cell = function (s) { return String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' '); };
      var isCopy = kind === 'copy';
      var title = (isCopy ? '[copy] ' : '[data] ') + g('topper') + (g('air') ? ' — AIR ' + g('air') : '') + ' · ' + g('paper');
      var L = ['### ' + (isCopy ? 'New topper copy' : 'Topper data correction'), '', '| field | value |', '| --- | --- |',
        '| Topper | ' + cell(g('topper')) + ' |', '| AIR | ' + cell(g('air') || '—') + ' |', '| Year | ' + cell(g('year') || '—') + ' |', '| Paper / subject | ' + cell(g('paper')) + ' |'];
      if (isCopy) {
        L.push('| Copy link | ' + cell(g('url') || '—') + ' |', '| Source / coaching | ' + cell(g('source') || '—') + ' |', '| Marks in this paper | ' + cell(g('marks') || '—') + ' |');
        if (analysis && analysis.count) L.push('| Questions (auto-estimated) | ~' + analysis.count + ' over ' + analysis.numPages + ' pages · ' + analysis.method + ' |');
      } else {
        L.push('| Subject-wise marks | ' + cell(g('allmarks') || '—') + ' |');
      }
      L.push('| Submitted by | ' + cell(g('by') || 'anonymous') + ' |', '', '**Source / verification note**', '', g('note') || '_none provided_');
      if (isCopy && analysis && analysis.count) {
        var rows = (self.TC.extract).toCsvRows(analysis.questions, { topper: g('topper'), coaching: g('source'), subject: g('paper'), url: g('url') });
        var csv = 'topper,coaching,subject,page_number,question,metadata,url\n' + rows.join('\n');
        var how = analysis.method === 'ocr' ? 'OCR of a scanned PDF' : 'heuristic';
        var block = ['', '<details><summary>Auto-extracted questions — ' + analysis.count + ' rows for <code>data/submissions.csv</code> (' + how + ', please verify)</summary>', '', '```csv', csv, '```', '</details>'].join('\n');
        if (encodeURIComponent(L.join('\n') + block).length < 6200) L.push(block);   // GitHub's issue URL limit is ~8 KB
        else L.push('', '_' + analysis.count + ' questions were auto-extracted from the PDF; the CSV was too long for the pre-filled issue — the submitter can paste it in a comment._');
      }
      L.push('', '---', '_Sent from the Submit form on topperscopy.hashin.me._');
      var base = 'https://github.com/' + REPO + '/issues/new?';
      var url = base + 'labels=' + encodeURIComponent(isCopy ? 'submission,copy' : 'submission,data') + '&title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(L.join('\n'));
      var blank = base + 'labels=submission&title=' + encodeURIComponent(title);
      if (url.length > 7800) { url = blank; $('#sform-note').textContent = 'The pre-filled issue was too long, so it opened blank — paste your details there.'; }
      else $('#sform-note').textContent = 'Opened a GitHub issue in a new tab with everything filled in. Review it and hit “Submit new issue”.';
      window.open(url, '_blank', 'noopener');
      var alt = $('#sform-alt'); alt.hidden = false; alt.href = blank;
      track('submit_issue_open', { kind: kind, paper: g('paper') || 'unknown', has_link: !!g('url'), extracted: analysis ? analysis.count : 0 });
    });
  }

  boot();
})();
