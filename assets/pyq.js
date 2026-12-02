/* UPSC Mains previous-year questions (DECISION-46): the PYQs tab and Practice's "UPSC papers" source.
   Loaded by app.js the first time either is used, so a visitor who never opens them pays nothing; app.js hands
   over the few helpers it needs as TC.app. Data: data/pyq/index.json (one row per subject, with each file's
   content hash), then data/pyq/<subject>.json?v=<hash> for the subject on screen only — the service worker keeps
   those cache-first, like the question shards. A row: [year, paper no, "3a", text, marks, words, topic index,
   page, stem index, section, [[copy id index, page]]] (see writePyqData() in build.js). */
(function () {
  'use strict';
  var A = self.TC.app, el = A.el;
  var $ = function (s) { return document.querySelector(s); };
  var fmt = function (n) { return Number(n || 0).toLocaleString('en-IN'); };
  function fnv(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  var EXAM = { cse: 'CSE', ifos: 'IFoS' }, ROMAN = ['', 'I', 'II', 'III', 'IV'];
  var GROUPS = [['gs', 'General Studies & Essay'], ['opt', 'CSE optional subjects'], ['ifos', 'IFoS optional subjects']];
  var INDEX = null, SUBJ = {}, BYK = {};
  var V = { k: '', year: '', topic: '', only: '', q: '', shown: 50 };     // the tab
  var P = { k: '', group: 'gs', year: '', topic: '' };                   // Practice
  var SHOWN = 50;

  var css = '.pyq-q{white-space:pre-line}.pyq-stem{color:var(--muted);font-size:14px;font-style:italic;margin:0 0 6px}' +
    '.pyq-yh{font-family:var(--serif);font-size:20px;margin:26px 0 10px}.pyq-sub{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 6px}' +
    '.pyq-sub a{color:var(--teal-text);font-weight:600;font-size:14px}.pyq-none{color:var(--muted);font-size:14px;margin:8px 0}' +
    '#practice-pyq .practice-papers{padding-top:8px}#practice-pyq .practice-syl select{max-width:100%}';
  document.head.appendChild(el('style', {}, [css]));

  function index() {
    return INDEX ? Promise.resolve(INDEX) : A.load('data/pyq/index.json').then(function (d) {
      INDEX = d.s.map(function (r) { return { k: r[0], label: r[1], exam: r[2], group: r[3], n: r[4], newest: r[5], oldest: r[6], answered: r[7], v: r[8] }; });
      INDEX.forEach(function (s) { BYK[s.k] = s; });
      return INDEX;
    });
  }
  // one subject, rows turned into objects with their answers resolved to copies (copies.json must be in for that)
  function subject(k) {
    if (SUBJ[k]) return SUBJ[k];
    var s = BYK[k];
    return SUBJ[k] = Promise.all([A.load('data/pyq/' + k + '.json?v=' + s.v), A.load('data/copies.json')]).then(function (r) {
      var d = r[0], byId = A.copyById(), pdf = {};
      d.papers.forEach(function (p) { pdf[p[0] + ':' + p[1]] = p[2]; });
      var qs = d.q.map(function (r) {
        var refs = [];
        r[10].forEach(function (x) { var c = byId[d.ids[x[0]]]; if (c) refs.push({ c: c, page: x[1] }); });
        var t = d.topics[r[6]];
        return { y: r[0], n: r[1], no: r[2], txt: r[3], lc: r[3].toLowerCase(), m: r[4], w: r[5], topic: r[6], tl: t ? (t[1] || t[0]) : '',
          pg: r[7], stem: r[8] >= 0 ? d.stems[r[8]] : '', sec: r[9], refs: refs, pdf: pdf[r[0] + ':' + r[1]] || '', id: fnv(k + '|' + r[3]) };
      });
      return { s: s, topics: d.topics, qs: qs, papers: d.papers };
    }, function (e) { delete SUBJ[k]; throw e; });
  }
  function examLine(s, q) {
    return 'UPSC ' + EXAM[s.exam] + ' Mains ' + q.y + ' · ' + s.label + (s.group === 'gs' ? '' : ' Paper ' + (ROMAN[q.n] || q.n)) + ' · Q' + q.no;
  }
  function tags(s, q) {
    var t = [el('span', { class: 'tag year' }, [q.y + ''])];
    if (q.m) t.push(el('span', { class: 'tag marks' }, [q.m + ' marks']));
    if (q.w) t.push(el('span', { class: 'tag' }, [q.w + ' words']));
    if (q.tl) t.push(el('span', { class: 'tag syl' }, [q.tl]));
    return t;
  }
  function paperLink(q, from) {
    if (!q.pdf) return null;
    var a = el('a', { href: q.pdf + (q.pg ? '#page=' + q.pg : ''), target: '_blank', rel: 'noopener' }, ['Question paper' + (q.pg ? ' · p.' + q.pg : '') + ' ↗']);
    a.addEventListener('click', function (e) { e.stopPropagation(); A.track('pyq_paper_open', { from: from }); });
    return a;
  }
  function answers(q, box, from) {
    var n = q.refs.length;
    box.appendChild(el('div', { class: 'pans-h' }, [n ? n + (n === 1 ? ' topper answered this' : ' toppers answered this') : 'Topper answers']));
    if (!n) { box.appendChild(el('p', { class: 'pyq-none' }, ['No topper copy on this site answers this one yet.'])); return; }
    var list = el('div', { class: 'qlist' });
    A.answerRows(q, from).forEach(function (r) { list.appendChild(r); });
    box.appendChild(list);
  }
  // the <select>s: subjects grouped by exam, years, topics grouped by syllabus section (with counts)
  function subjectOptions(sel, keep, only) {
    sel.innerHTML = '';
    GROUPS.forEach(function (g) {
      if (only && only !== g[0]) return;
      var og = el('optgroup', { label: g[1] });
      INDEX.forEach(function (s) { if (s.group === g[0]) og.appendChild(el('option', { value: s.k }, [s.label + ' · ' + fmt(s.n)])); });
      sel.appendChild(og);
    });
    sel.value = keep;
  }
  function yearOptions(sel, S, keep, label) {
    var c = {};
    S.qs.forEach(function (q) { c[q.y] = (c[q.y] || 0) + 1; });
    sel.innerHTML = '';
    sel.appendChild(el('option', { value: '' }, [label]));
    Object.keys(c).sort().reverse().forEach(function (y) { sel.appendChild(el('option', { value: y }, [y + ' · ' + c[y]])); });
    if (!c[keep]) keep = '';
    sel.value = keep;
    return keep;
  }
  function topicOptions(sel, S, keep, year) {
    var c = {};
    S.qs.forEach(function (q) { if (q.topic >= 0 && (!year || q.y == year)) c[q.topic] = (c[q.topic] || 0) + 1; });
    sel.innerHTML = '';
    sel.appendChild(el('option', { value: '' }, ['Any topic']));
    var groups = {};
    S.topics.forEach(function (t, i) { if (c[i]) (groups[t[0]] = groups[t[0]] || []).push(i); });
    Object.keys(groups).sort().forEach(function (g) {
      var box = g ? el('optgroup', { label: g }) : sel;
      groups[g].sort(function (a, b) { return c[b] - c[a]; }).forEach(function (i) { box.appendChild(el('option', { value: String(i) }, [(S.topics[i][1] || g) + ' · ' + c[i]])); });
      if (box !== sel) sel.appendChild(box);
    });
    if (!c[keep]) keep = '';
    sel.value = keep;
    return keep;
  }

  /* ---------- the tab ---------- */
  var built = false;
  function view() {
    var root = $('#pyq-root');
    if (!built) {
      built = true;
      root.innerHTML = '';
      var search = el('div', { class: 'search' });
      search.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>' +
        '<input type="search" id="pyq-q" placeholder="Search this paper\'s questions…" autocomplete="off" aria-label="Search the questions of this paper">';
      var bar = el('div', { class: 'toolbar' }, [
        search,
        el('div', { class: 'filters' }, [
          el('select', { id: 'pyq-subject', 'aria-label': 'Paper or subject' }),
          el('select', { id: 'pyq-year', 'aria-label': 'Year' }),
          el('select', { id: 'pyq-topic', 'aria-label': 'Topic' }),
          el('select', { id: 'pyq-only', 'aria-label': 'Which questions' }, [el('option', { value: '' }, ['All questions']), el('option', { value: '1' }, ['With topper answers'])])
        ])
      ]);
      root.appendChild(bar);
      root.appendChild(el('div', { class: 'pyq-sub', id: 'pyq-bar' }));
      root.appendChild(el('p', { class: 'resultmeta', id: 'pyq-meta', role: 'status', 'aria-live': 'polite' }));
      root.appendChild(el('div', { id: 'pyq-results' }));
      $('#pyq-subject').addEventListener('change', function (e) { V.k = e.target.value; V.year = V.topic = ''; V.shown = SHOWN; remember(); render(); A.track('pyq_subject', { subject: V.k }); });
      $('#pyq-year').addEventListener('change', function (e) { V.year = e.target.value; V.shown = SHOWN; render(); });
      $('#pyq-topic').addEventListener('change', function (e) { V.topic = e.target.value; V.shown = SHOWN; render(); });
      $('#pyq-only').addEventListener('change', function (e) { V.only = e.target.value; V.shown = SHOWN; render(); });
      var t;
      $('#pyq-q').addEventListener('input', function (e) { clearTimeout(t); t = setTimeout(function () { V.q = e.target.value.trim().toLowerCase(); V.shown = SHOWN; render(); }, 150); });
    }
    $('#pyq-meta').textContent = 'Loading…';
    index().then(function () {
      // ?pyq=<subject> (from a /pyq/ page) picks the subject once, then leaves the URL
      var u = new URL(location.href), want = u.searchParams.get('pyq');
      if (want !== null) { u.searchParams.delete('pyq'); history.replaceState(null, '', u.pathname + u.search + u.hash); }
      V.k = BYK[want] ? want : V.k || (BYK[stored()] ? stored() : INDEX[0].k);
      if (BYK[want]) remember();
      subjectOptions($('#pyq-subject'), V.k);
      render();
    }, failed);
  }
  function stored() { try { return localStorage.getItem('tc-pyq') || ''; } catch (e) { return ''; } }
  function remember() { try { localStorage.setItem('tc-pyq', V.k); } catch (e) {} }
  function failed() { var m = $('#pyq-meta') || $('#practice-body'); if (m) m.textContent = 'The question papers could not be downloaded. Check your connection and try again.'; }
  function render() {
    var k = V.k;
    subject(k).then(function (S) {
      if (V.k !== k) return;
      V.year = yearOptions($('#pyq-year'), S, V.year, 'All years');
      V.topic = topicOptions($('#pyq-topic'), S, V.topic, V.year);
      $('#pyq-only').value = V.only;
      var ts = V.q ? V.q.split(/\s+/) : [];
      var list = S.qs.filter(function (q) {
        if (V.year && q.y != V.year) return false;
        if (V.topic !== '' && q.topic != V.topic) return false;
        if (V.only && !q.refs.length) return false;
        for (var i = 0; i < ts.length; i++) if (q.lc.indexOf(ts[i]) < 0) return false;
        return true;
      });
      var ans = list.filter(function (q) { return q.refs.length; }).length;
      $('#pyq-meta').textContent = fmt(list.length) + (list.length === 1 ? ' question' : ' questions') + (ans ? ' · ' + ans + ' with topper answers' : '');
      var bar = $('#pyq-bar'); bar.innerHTML = '';
      var go = el('button', { class: 'btn', type: 'button' }, ['Practise ' + S.s.label + (V.year ? ' ' + V.year : '') + ' ▸']);
      go.addEventListener('click', function () { P.k = k; P.group = S.s.group; P.year = V.year; P.topic = V.topic; A.openPracticeDialog(); A.setPSrc('pyq').then(practiceNext); });
      bar.appendChild(go);
      bar.appendChild(el('a', { href: '/pyq/' + k + '/' + (V.year ? V.year + '/' : '') }, ['Open as a page ↗']));
      var box = $('#pyq-results'); box.innerHTML = '';
      if (!list.length) { box.appendChild(el('div', { class: 'empty' }, [el('div', { class: 'big' }, ['No questions']), el('div', {}, ['Clear a filter or try other words.'])])); return; }
      var last = '';
      list.slice(0, V.shown).forEach(function (q) {
        var head = q.y + (S.s.group === 'gs' ? '' : ' · Paper ' + (ROMAN[q.n] || q.n)) + (q.sec ? ' · Section ' + q.sec : '');
        if (head !== last) { last = head; box.appendChild(el('h3', { class: 'pyq-yh' }, [head])); }
        box.appendChild(card(S.s, q));
      });
      if (list.length > V.shown) {
        var more = el('button', { class: 'more' }, ['Show ' + Math.min(SHOWN, list.length - V.shown) + ' more  ·  ' + fmt(list.length - V.shown) + ' hidden']);
        more.addEventListener('click', function () { V.shown += SHOWN; render(); });
        box.appendChild(more);
      }
    }, failed);
  }
  function card(s, q) {
    var head = el('div', { class: 'qhead' }, [el('span', { class: 'pyq-q' }, ['Q' + q.no + '. ' + q.txt])]);
    var n = q.refs.length;
    var sum = el('summary', {}, [head, el('span', { class: 'qn' }, [n ? n + (n === 1 ? ' answer' : ' answers') : '—']), el('span', { class: 'tags' }, tags(s, q))]);
    var body = el('div', {});
    var d = el('details', { class: 'copy qcard' }, [sum, body]);
    d.addEventListener('toggle', function () {
      if (!d.open || body.firstChild) return;
      if (q.stem) body.appendChild(el('p', { class: 'pyq-stem' }, [q.stem]));
      var pl = paperLink(q, 'tab');
      if (pl) body.appendChild(el('div', { class: 'pyq-sub' }, [pl]));
      answers(q, body, 'pyq');
      A.track('pyq_open', { subject: s.k, answers: n });
    });
    return d;
  }

  /* ---------- Practice, "UPSC papers" ---------- */
  function practiceInit() {
    var box = $('#practice-pyq');
    if (!box.firstChild) {
      var chips = el('div', { class: 'practice-papers', role: 'group', 'aria-label': 'Pick a paper' });
      [['gs1', 'GS1'], ['gs2', 'GS2'], ['gs3', 'GS3'], ['gs4', 'GS4'], ['essay', 'Essay'], ['opt', 'Optional'], ['ifos', 'IFoS']].forEach(function (c) {
        var b = el('button', { type: 'button', 'data-pk': c[0] }, [c[1]]);
        b.addEventListener('click', function () {
          if (c[0] === 'opt' || c[0] === 'ifos') { P.group = c[0]; if (!BYK[P.k] || BYK[P.k].group !== c[0]) P.k = ''; } else { P.group = 'gs'; P.k = c[0]; }
          P.year = P.topic = '';
          practiceControls();
        });
        chips.appendChild(b);
      });
      box.appendChild(chips);
      ['Subject', 'Year', 'Topic'].forEach(function (name) {
        var sel = el('select', { id: 'pp-' + name.toLowerCase(), 'aria-label': name });
        box.appendChild(el('label', { class: 'practice-syl', id: 'pp-' + name.toLowerCase() + '-wrap' }, [el('span', {}, [name]), sel]));
      });
      $('#pp-subject').addEventListener('change', function (e) { P.k = e.target.value; P.year = P.topic = ''; practiceControls(); });
      $('#pp-year').addEventListener('change', function (e) { P.year = e.target.value; P.topic = ''; practiceControls(); });
      $('#pp-topic').addEventListener('change', function (e) { P.topic = e.target.value; });
      // app.js's own listener on this button serves the topper-copies source
      $('#practice-next').addEventListener('click', function () { if (!box.hidden) practiceNext(); });
    }
    var body = $('#practice-body');
    if (!body.dataset.has) body.innerHTML = '<p class="hint">Pick a paper and, if you like, a year and topic — then hit the button for a question UPSC set in Mains, and any topper whose copy answers it.</p>';
    return index().then(practiceControls, failed);
  }
  function practiceControls() {
    if (!P.k && P.group === 'gs') P.k = 'gs1';
    [].forEach.call(document.querySelectorAll('#practice-pyq [data-pk]'), function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.pk === (P.group === 'gs' ? P.k : P.group)));
    });
    var sw = $('#pp-subject-wrap');
    sw.hidden = P.group === 'gs';
    if (!sw.hidden) {
      subjectOptions($('#pp-subject'), P.k, P.group);
      if (!P.k) { P.k = $('#pp-subject').value; }
    }
    $('#pp-year-wrap').hidden = $('#pp-topic-wrap').hidden = true;
    if (!P.k) return;
    var k = P.k;
    return subject(k).then(function (S) {
      if (P.k !== k) return;
      P.year = yearOptions($('#pp-year'), S, P.year, 'Any year');
      P.topic = topicOptions($('#pp-topic'), S, P.topic, P.year);
      $('#pp-year-wrap').hidden = false;
      $('#pp-topic-wrap').hidden = $('#pp-topic').options.length < 2;
    }, failed);
  }
  function practiceNext() {
    var k = P.k, body = $('#practice-body');
    if (!k) return;
    body.innerHTML = '<p class="hint">Loading questions…</p>';
    subject(k).then(function (S) {
      var key = 'pyq:' + k + (P.year ? ':' + P.year : '') + (P.topic !== '' ? ':t' + P.topic : '');
      var pool = S.qs.filter(function (q) { return (!P.year || q.y == P.year) && (P.topic === '' || q.topic == P.topic); });
      if (!pool.length) { body.innerHTML = '<p class="hint">No questions for that choice — try “Any topic”.</p>'; return; }
      var o = A.pStore(); o.seen = o.seen || {};
      var seen = o.seen[key] || [];
      var fresh = pool.filter(function (q) { return seen.indexOf(q.id) < 0; });
      if (!fresh.length) { fresh = pool; seen = []; }
      var q = fresh[Math.floor(Math.random() * fresh.length)];
      seen.push(q.id); o.seen[key] = seen.slice(-600); A.pSave(o);
      A.pBumpStreak();
      body.dataset.has = '1'; body.innerHTML = '';
      body.appendChild(el('div', { class: 'pans-h' }, [examLine(S.s, q)]));
      if (q.stem) body.appendChild(el('p', { class: 'pyq-stem' }, [q.stem]));
      body.appendChild(el('div', { class: 'pq' }, [q.txt]));
      body.appendChild(el('div', { class: 'tags' }, tags(S.s, q)));
      var pl = paperLink(q, 'practice');
      if (pl) body.appendChild(el('div', { class: 'pyq-sub' }, [pl]));
      answers(q, body, 'practice');
      $('#practice-next').textContent = 'Another question';
      $('#practice-open').classList.remove('nudge');
      A.renderPractice();   // the streak line
      A.track('practice_question', { paper: k, source: 'pyq', answers: q.refs.length });
    }, failed);
  }

  self.TC.pyq = { view: view, practiceInit: practiceInit, practiceNext: practiceNext };
})();
