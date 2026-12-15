#!/usr/bin/env node
// Some booklets VisionIAS re-hosted in 2026-11 hold a number its tool split in two: "-4.324046 e-05" for "-4.324046e-05". Poppler then drops
// the instruction that places the page's scan and draws the page white; browsers show it. The OCR read such booklets as having no printed
// question (DECISION-77). fixNumbers() repairs the bytes in memory; every tool that renders a downloaded PDF calls it first.
//
//   node tools/fix-pdf.mjs scan [--limit N] [--minutes M] [--concurrency N] [--out FILE]
//       downloads each VisionIAS file on the new host and lists the faulty ones, our URL first, for `ocr-pipeline.mjs redo --list FILE`
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SMALL = 4096;   // the faulty streams only place one image (48 bytes); page text and scans are larger and are left alone

// Patches `buf` in place and returns how many streams (one per page) were repaired. The new stream never takes more room than the old one, so
// no offset in the file moves; a file without the fault is not touched.
export function fixNumbers(buf) {
  let fixed = 0;
  for (let i = buf.indexOf('stream'); i >= 0; i = buf.indexOf('stream', i + 6)) {
    if (buf.toString('latin1', i - 3, i) === 'end') continue;
    let from = i + 6;
    if (buf[from] === 13) from++;
    if (buf[from] === 10) from++;
    if (buf[from] !== 0x78) continue;   // not zlib
    let to = buf.subarray(from, from + SMALL + 16).indexOf('endstream');
    if (to < 0) continue;
    to += from;
    const end = to;
    while (to > from && (buf[to - 1] === 10 || buf[to - 1] === 13)) to--;
    let text;   // unpacked up to `end`, not `to`: the last byte of the packed data can itself be a 10 or 13 (DECISION-77 amendment)
    try { text = zlib.inflateSync(buf.subarray(from, end)).toString('latin1'); } catch { continue; }
    if (!/\scm\s/.test(text)) continue;
    const right = text.replace(/(-?\d+(?:\.\d+)?) e-(\d+)(?=\s)/g, (_, n, e) => String(+(n * 10 ** -e).toFixed(4) || 0));
    if (right === text) continue;
    const z = zlib.deflateSync(Buffer.from(right, 'latin1'), { level: 9 });
    if (z.length > to - from) continue;
    z.copy(buf, from);
    buf.fill(0x20, from + z.length, to);
    fixed++;
  }
  return fixed;
}

// Is this PNG nothing but white? A white page packs to 4.1-4.2 bytes per 1,000 pixels at any size, one short printed line to 5.4 or more.
// The OCR never sends such a page: asked for the question on it, Gemini wrote one from memory (49 in 6 booklets, DECISION-77 amendment).
export const isWhite = png => png.length / (png.readUInt32BE(16) * png.readUInt32BE(20)) < 0.0047;

async function scan(argv) {
  const { source, readLedger } = await import('./blank-pages.mjs');
  const opt = (name, dflt) => { const i = argv.indexOf('--' + name); return i < 0 ? dflt : argv[i + 1]; };
  const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
  const moved = Object.entries(readLedger(path.join(DATA, 'visionias-urls.json'))).filter(([u]) => u !== '_note');
  const mirror = readLedger(path.join(DATA, 'pdf-mirror.json'));
  const queue = moved.slice(0, +opt('limit', 0) || undefined), out = opt('out', 'faulty-pdfs.txt');
  const stop = Date.now() + (+opt('minutes', 0) || 1e6) * 6e4;
  let next = 0, done = 0, bytes = 0;
  const bad = [], failed = [];
  await Promise.all(Array.from({ length: +opt('concurrency', 3) }, async () => {
    while (next < queue.length && Date.now() < stop) {
      const [ours, theirs] = queue[next++];
      try {
        const r = await fetch(source(theirs, mirror), { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(300000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.subarray(0, 1024).indexOf('%PDF-') < 0) throw new Error('not a PDF');
        bytes += buf.length;
        const pages = (buf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length, n = fixNumbers(buf);
        if (n) { bad.push(ours); console.log(`faulty ${n}/${pages} pages  ${ours}`); }
      } catch (e) { failed.push(ours); console.log(`could not read (${String(e.cause?.code || e.message).slice(0, 60)})  ${ours}`); }
      if (++done % 100 === 0) console.log(`${done}/${queue.length}  faulty ${bad.length}  ${(bytes / 1e9).toFixed(1)} GB`);
    }
  }));
  fs.writeFileSync(out, bad.sort().map(u => u + '\n').join(''));
  console.log(`looked at ${done} of ${queue.length} files: ${bad.length} faulty, ${failed.length} unreadable, ${(bytes / 1e9).toFixed(2)} GB; list in ${out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // not awaited: blank-pages.mjs, which scan() loads, waits for this module to finish
  if (process.argv[2] === 'scan') scan(process.argv.slice(3)).catch(e => { console.error(e); process.exitCode = 1; });
  else { console.error('usage: node tools/fix-pdf.mjs scan [--limit N] [--minutes M] [--concurrency N] [--out FILE]'); process.exit(1); }
}
