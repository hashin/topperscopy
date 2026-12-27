// Tells IndexNow search engines (Bing, Yandex, Seznam, Naver — not Google) which URLs changed (DECISION-54).
//   node tools/indexnow.mjs snapshot <live>          the URLs live now, taken before a deploy
//   node tools/indexnow.mjs diff <live> <changed>    after `node build.js`: URLs the new build adds or removes
//   node tools/indexnow.mjs submit <changed>         after the deploy: send them
//   node tools/indexnow.mjs submit --all             every live URL (the first push; rarely again)
// The difference comes from the built files, not the site: GitHub Pages can serve the old sitemaps from cache for minutes.
// --dry prints what would be sent. The key is public by design: it is the <32 hex>.txt file at the site root.
import fs from 'node:fs';

const SITE = process.env.INDEXNOW_SITE || 'https://topperscopy.hashin.me';
const ENDPOINT = process.env.INDEXNOW_ENDPOINT || 'https://api.indexnow.org/indexnow';
const BATCH = 10000;   // the protocol's limit per request

const get = async url => {
  const r = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
  if (!r.ok) throw new Error(r.status + ' ' + url);
  return r.text();
};
const locs = xml => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());
const ROOT = new URL('..', import.meta.url);
const read = f => fs.readFileSync(new URL(f, ROOT), 'utf8');
const builtUrls = () => [...new Set(locs(read('sitemap.xml')).flatMap(m => locs(read(new URL(m).pathname.slice(1)))))];
const lines = f => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
const liveUrls = async () => {
  const maps = locs(await get(SITE + '/sitemap.xml'));
  return [...new Set((await Promise.all(maps.map(async m => locs(await get(m))))).flat())];
};

async function submit(urls, dry) {
  const key = fs.readdirSync(ROOT).map(f => /^([0-9a-f]{32})\.txt$/.exec(f)?.[1]).find(Boolean);
  if (!key) throw new Error('no key file at the repo root');
  console.log(`indexnow: ${urls.length} URLs${dry ? ' (dry run)' : ''}`);
  if (dry) { console.log(urls.slice(0, 10).join('\n')); return; }
  if (!urls.length) return;
  const keyLocation = `${SITE}/${key}.txt`;
  if ((await get(keyLocation)).trim() !== key) throw new Error('live key file does not match: ' + keyLocation);
  for (let i = 0; i < urls.length; i += BATCH) {
    const urlList = urls.slice(i, i + BATCH);
    const r = await fetch(ENDPOINT, {
      method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host: new URL(SITE).host, key, keyLocation, urlList })
    });
    console.log(`indexnow: batch of ${urlList.length} → ${r.status}`);
    if (r.status !== 200 && r.status !== 202) throw new Error(`${r.status} ${(await r.text()).slice(0, 300)}`);
  }
}

const argv = process.argv.slice(2), dry = argv.includes('--dry');
const [cmd, a, b] = argv.filter(x => x !== '--dry');
try {
  if (cmd === 'snapshot' && a) {
    const urls = await liveUrls();
    fs.writeFileSync(a, urls.join('\n') + '\n');
    console.log(`indexnow: ${urls.length} URLs live now`);
  } else if (cmd === 'diff' && a && b) {
    // no snapshot (the live site could not be read) means "unknown", never "everything is new"
    let changed = [];
    if (!fs.existsSync(a)) console.log('indexnow: no snapshot, nothing to send');
    else {
      const before = new Set(lines(a)), now = builtUrls(), built = new Set(now);
      const removed = [...before].filter(u => !built.has(u));
      changed = [...now.filter(u => !before.has(u)), ...removed];
      // a question URL that leaves the build with no page at all is a 404 in search results (DECISION-79)
      const dead = removed.filter(u => u.startsWith(SITE + '/question/') && !fs.existsSync(new URL('.' + new URL(u).pathname + 'index.html', ROOT)));
      if (dead.length) console.log(`::warning::${dead.length} question URLs now 404: run node tools/old-urls.mjs <the live commit> and commit data/old-question-urls.json`);
    }
    fs.writeFileSync(b, changed.join('\n') + '\n');
    console.log(`indexnow: ${changed.length} URLs added or removed by this build`);
  } else if (cmd === 'submit' && a === '--all') {
    await submit(await liveUrls(), dry);
  } else if (cmd === 'submit' && a) {
    if (!fs.existsSync(a)) console.log('indexnow: no list of changes, nothing sent');
    else await submit(lines(a), dry);
  } else {
    console.error('usage: indexnow.mjs snapshot <live> | diff <live> <changed> | submit <changed>|--all  [--dry]');
    process.exit(2);
  }
} catch (e) {
  console.log('::warning::indexnow: ' + e.message);
  process.exit(1);
}
