/* Offline cache. Every same-origin GET is stale-while-revalidate: serve what is cached, refresh
   it in the background. The shell and data/boot.json (copies.json without the PDF URLs, DECISION-67) are precached on install. A question
   shard refers to copies by cid(url) — a hash of the URL — so a copies.json and a shard from different
   builds still agree; a ref to a copy the cached copies.json does not know is simply skipped.
   Exception (DECISION-27): a question-shard part — and its -deep companion (DECISION-28) — is requested as
   questions-<paper>[-N][-deep].json?v=<content hash>, where the
   hash comes from copies.json. The URL changes iff the bytes do, so those are cache-first — an unchanged part is never
   fetched again, not even to revalidate (GitHub Pages' ETag changes on every deploy, so revalidating re-downloads it).
   When a part's hash changes, the superseded copy is deleted from the cache.
   Search index (DECISION-33): data/ix/<key>.json?v=<build> — word buckets and, per paper, rows_<paper> (DECISION-57) — follows
   the same cache-first rule. data/ix-head.json, which names the build, is stale-while-revalidate like the rest: an old head
   and old files still agree with each other. When a file
   from a newer build shows up, the app asks for the head with cache:'reload', and that one must reach the network.
   The PDF URLs (DECISION-67): data/urls.json?v=<hash> is cache-first the same way.
   Practice's text-free index (DECISION-66): data/practice-<paper>.json?v=<hash> is cache-first like a shard part.
   Per-copy questions (DECISION-55): data/c/<id>.json?v=<set hash> is cache-first. The hash names the whole set, so when a
   new one is fetched every file of an older set is dropped — most would never be asked for by the same name again.
   UPSC PYQs (DECISION-46): data/pyq/<subject>.json?v=<hash> is cache-first too — the hash comes from data/pyq/index.json,
   which is stale-while-revalidate like the rest. assets/pyq.js is not precached: most visitors never load it.
   Fonts and icons are cache-first by name (a changed one gets a new name; PERF-AUDIT-2026-12-14 R2).
   Bump VERSION on any shell change to force a full refresh. */
var VERSION = 'tc-v31';
var SHELL = [
  './', './index.html',
  './assets/style.css', './assets/app.js',
  './assets/fonts/inter-latin-400-700.woff2',
  './manifest.webmanifest', './assets/icon.svg', './assets/icon-192.png', './assets/icon-512.png',
  './data/boot.json'
];

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(VERSION).then(function (c) {
    // cache:'no-cache' — ask the server, never trust what the HTTP cache (max-age=600) still holds — but let it answer 304:
    // on a first visit the page has just downloaded every one of these, and 'reload' fetched them all again (~290 KB,
    // copies.json alone 190 KB) while the visitor's first search was competing for the same connection (PERF-AUDIT-2026-10-04 G3).
    return Promise.all(SHELL.map(function (u) { return c.add(new Request(u, { cache: 'no-cache' })).catch(function () {}); }));
  }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }))
      .then(function () { return self.clients.claim(); });
  }));
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var url = new URL(e.request.url);
  if (url.origin !== location.origin) return;              // never touch PDF / GA / CDN requests
  if (url.pathname.indexOf('/gtag/') !== -1) return;
  // ix-refs.json is the head's old name (DECISION-57). An app.js cached from before still asks for it after a deploy; its
  // forced re-fetch must see the 404 and say "reload", not be handed the cached file and wait for ever.
  if (/\/data\/ix-(head|refs)\.json$/.test(url.pathname) && e.request.cache === 'reload') {
    e.respondWith(fetch(e.request).then(function (res) {
      if (res && res.ok) { var copy = res.clone(); caches.open(VERSION).then(function (c) { c.put(url.pathname, copy); }); }
      return res;
    }).catch(function () { return caches.match(url.pathname); }));
    return;
  }
  if (/\/data\/(questions-[a-z0-9-]+|practice-[a-z0-9]+|urls|ix\/[a-z0-9_]+|c\/[a-z0-9]+|pyq\/[a-z0-9-]+)\.json$/.test(url.pathname) && /^\?v=[0-9a-f]+$/.test(url.search)) {
    e.respondWith(caches.open(VERSION).then(function (c) {
      return c.match(e.request).then(function (hit) {
        // A forced re-fetch of a search file skips the copy held here: it may be the other build's file (DECISION-57).
        if (hit && !(e.request.cache === 'reload' && url.pathname.indexOf('/data/ix/') >= 0)) return hit;
        return fetch(e.request).then(function (res) {
          if (res && res.ok) {
            c.put(e.request, res.clone());
            c.keys().then(function (ks) {
              var set = url.pathname.indexOf('/data/c/') >= 0;   // one hash for all of data/c/
              ks.forEach(function (k) {
                var u = new URL(k.url), same = set ? u.pathname.indexOf('/data/c/') >= 0 : u.pathname === url.pathname;
                if (same && u.search !== url.search) c.delete(k);
              });
            });
          }
          return res;
        }).catch(function (err) { if (hit) return hit; throw err; });   // offline
      });
    }));
    return;
  }
  // Fonts and icons change about once a year, but every deploy gives every file a new ETag, so revalidating them downloaded ~95 KB again
  // after each one (PERF-AUDIT-2026-12-14 R2). Cache-first by name: a font or icon that changes gets a new file name.
  if (/\/assets\/(fonts\/[\w.-]+\.woff2|icon[\w-]*\.(svg|png))$|\/favicon\.ico$/.test(url.pathname)) {
    e.respondWith(caches.match(e.request).then(function (hit) {
      return hit || fetch(e.request).then(function (res) {
        if (res && res.ok) { var copy = res.clone(); caches.open(VERSION).then(function (c) { c.put(e.request, copy); }); }
        return res;
      });
    }));
    return;
  }
  e.respondWith(
    caches.match(e.request).then(function (hit) {
      var net = fetch(e.request).then(function (res) {
        if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
          var copy = res.clone();
          caches.open(VERSION).then(function (c) { c.put(e.request, copy); });
        }
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    })
  );
});
