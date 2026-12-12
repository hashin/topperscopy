// Do the two npm libraries still work on this Node? node build.js and npm run check load neither, so a bump that breaks
// the OCR or the hero image passes them both: pdfjs-dist 6 imports fine on Node 20 and then fails on every PDF
// ("Promise.withResolvers is not a function"), an error ocr-pipeline.mjs caches (DECISION-56). CI runs this after npm ci.
import path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const fonts = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts/');

// a one-page PDF with one line of text, built here so the check needs no fixture file and no network
const want = 'Discuss cooperative federalism.';
const stream = `BT /F1 12 Tf 72 700 Td (${want}) Tj ET`;
const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
  `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
let pdf = '%PDF-1.4\n';
const offsets = objects.map((body, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
const xref = pdf.length;
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')
  + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

// the calls ocr-pipeline.mjs and extract.js make
const doc = await pdfjs.getDocument({ data: new Uint8Array(Buffer.from(pdf, 'latin1')), isEvalSupported: false, standardFontDataUrl: fonts, verbosity: 0 }).promise;
const page = await doc.getPage(1);
const height = Math.round(page.getViewport({ scale: 1 }).height);
const got = (await page.getTextContent()).items.map(i => i.str).join('');
if (doc.numPages !== 1 || height !== 842 || got !== want) throw new Error(`pdfjs read ${doc.numPages} page(s), height ${height}, text ${JSON.stringify(got)}`);

// the calls update-hero.mjs makes: raw pixels, extract, composite, JPEG
const base = await sharp({ create: { width: 40, height: 20, channels: 3, background: { r: 17, g: 28, b: 30 } } }).png().toBuffer();
const patch = await sharp(base).extract({ left: 0, top: 0, width: 10, height: 10 }).toBuffer();
const jpg = await sharp(base).composite([{ input: patch, left: 5, top: 5 }]).jpeg({ quality: 90 }).toBuffer();
const { info } = await sharp(jpg).raw().toBuffer({ resolveWithObject: true });
if (info.width !== 40 || info.height !== 20) throw new Error(`sharp wrote ${info.width}x${info.height}`);

console.log(`deps ok on Node ${process.versions.node}: pdfjs-dist ${pdfjs.version} read the text, sharp ${sharp.versions.sharp} wrote the JPEG`);
