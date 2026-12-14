// R2 test (PERF-PLAN-2026-12 §4): what does a returning visitor download in the background after a deploy? Two deploys: the first return visit, then the steady state.
// Needs tools/perf/shaped-server.cjs (/__redeploy, stats.sent) serving a built site:
//   ROOT=$PWD PORT=8772 node tools/perf/shaped-server.cjs &
//   npm i --no-save playwright-core && node tools/perf/redeploy.cjs http://localhost:8772/
// No page.route anywhere: it disables Chrome's HTTP cache (tools/perf/README.md, traps).
const { chromium } = require('playwright-core');
const BASE = process.argv[2];
const stats = async () => (await fetch(BASE + '__stats')).json();
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  const ctx = await b.newContext({ viewport: { width: 412, height: 900 } });
  const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p);
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(BASE, { waitUntil: 'load' });
  await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
  await p.waitForTimeout(8000);                       // install, precache and idle fetches finish
  for (const cycle of [1, 2]) {
    await fetch(BASE + '__redeploy');                  // every ETag changes, as on GitHub Pages
    await cdp.send('Network.clearBrowserCache');       // HTTP cache gone; the worker's Cache Storage stays
    await stats();
    await p.reload({ waitUntil: 'load' });
    await p.waitForSelector('#results details.copy');
    await p.waitForTimeout(8000);                      // background revalidations
    const s = await stats();
    const inter = await p.evaluate(() => document.fonts.check('500 16px Inter'));
    console.log('deploy ' + cycle + ', return visit: ' + Math.round(s.bytes / 1024) + ' KB in ' + s.sent.length + ' full responses: ' + s.sent.join(' '));
    console.log('   Inter usable: ' + inter + ' · page errors: ' + (errs.length ? errs.join(' | ') : 'none'));
  }
  await b.close();
})();
