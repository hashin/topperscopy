// Paste into the browser console on https://visionias.in/resources/toppers-answer-copy/ while logged in to VisionIAS.
// It saves visionias-exact.json = {"<old booklet file name>": "<new visionias.in/_public/assets URL>"} for every booklet
// VisionIAS still serves, which `node tools/visionias-urls.mjs --exact visionias-exact.json` turns into the URL map
// (DECISION-38). The logged-in endpoint is the only place that still names each booklet's original file; the public
// tac.json does not. Nothing but those pairs is saved — no cookie, token or account detail.
(async () => {
  const post = await fetch('/student/module/ajax/resources.php?f=resources_data', {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'type=toppers_answers' }).then(r => r.json());
  const tac = await fetch('/_public/resources/tac.json').then(r => r.json());
  const live = {};
  for (const r of tac.result) if (r.download_available) live[r.resource_id] = r.public_url;
  const out = {}, clash = [];
  for (const r of post.result || []) {
    const f = decodeURIComponent(String(r.location || '').split('/').pop()), u = live[r.resource_id];
    if (!f || !u) continue;
    if (out[f] && out[f] !== u) clash.push(f);                    // one old file listed twice with different files: leave it out
    out[f] = u;
  }
  for (const f of clash) delete out[f];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
  a.download = 'visionias-exact.json'; a.click();
  console.log(Object.keys(out).length + ' exact pairs saved' + (clash.length ? ', ' + clash.length + ' left out (listed twice)' : ''));
})();
