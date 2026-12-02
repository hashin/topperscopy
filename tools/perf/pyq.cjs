// DECISION-45: what the PYQs cost a visitor, in real Chrome against shaped-server.cjs (so the service worker is live).
//   ROOT=$PWD PORT=8772 node tools/perf/shaped-server.cjs &   then   node tools/perf/pyq.cjs http://localhost:8772/
// Reports, for: (1) a plain visit — no PYQ file may be requested; (2) the PYQs tab, cold; (3) a return visit with the HTTP
// cache cleared — the subject file must come from the service worker, not the network; (4) Practice from UPSC papers.
const { chromium } = require('playwright-core');
const BASE = (process.argv[2] || 'http://localhost:8772/').replace(/\/$/, '/');
const get = async p => (await fetch(BASE + p)).json();
const pyqFiles = s => s.files.filter(f => /^pyq\//.test(f));   // the server only records data/ files; pyq.js is counted from the page
const js = [];

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  page.on("request", r => { if (/assets\/pyq\.js/.test(r.url())) js.push(Date.now()); });
  const out = {};

  await get('__stats');
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForSelector('#results .copy', { timeout: 30000 });
  await page.evaluate(() => navigator.serviceWorker && navigator.serviceWorker.ready);
  await page.waitForTimeout(3000);
  out.plainVisit = { dataFiles: pyqFiles(await get('__stats')), pyqJsRequests: js.length };

  let t = Date.now();
  await page.click('nav.tabs [data-view="pyq"]');
  await page.waitForSelector('#pyq-results details', { timeout: 30000 });
  out.tabColdMs = Date.now() - t;
  const cold = await get('__stats');
  out.tabColdFiles = pyqFiles(cold);

  await ctx.clearCookies();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.clearBrowserCache');
  await page.goto(BASE + '#pyq', { waitUntil: 'load' });
  await page.reload({ waitUntil: 'load' });
  await get('__stats');
  t = Date.now();
  await page.waitForSelector('#pyq-results details', { timeout: 30000 });
  out.returnMs = Date.now() - t;
  await page.waitForTimeout(1500);
  out.returnSubjectFileFromNetwork = pyqFiles(await get('__stats')).filter(f => /^pyq\/gs1\.json/.test(f));

  await page.click('nav.tabs [data-view="browse"]');   // the Practice button lives on Browse
  await page.click('#practice-open');
  await page.click('#practice-src [data-src="pyq"]');
  await page.waitForSelector('#practice-pyq [data-pk]');
  await page.click('#practice-next');
  await page.waitForSelector('#practice-body .pq', { timeout: 30000 });
  out.practiceQuestion = (await page.textContent('#practice-body .pq')).slice(0, 80);
  out.consoleErrors = errors;
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
