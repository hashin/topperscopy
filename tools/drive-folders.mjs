#!/usr/bin/env node
// Split Google Drive *folder* copies in data/optionals.json (DECISION-43) or, with --file, data/link-copies.json (DECISION-44)
// into one entry per PDF.
//
// A folder link is one row on the site but holds several test booklets, and the OCR pipeline cannot read it
// (`resolve()` in ocr-pipeline.mjs has no file to fetch). Drive lists a public folder without any login at
// https://drive.google.com/embeddedfolderview?id=<id> — plain HTML, one `flip-entry` per item with its file id,
// name and mime icon. Each PDF becomes its own entry, `https://drive.google.com/file/d/<id>/view` (one URL =
// one copy, DECISION-17), carrying the folder entry's topper/subject/air/year/marks/source/by/verified.
//
//   node tools/drive-folders.mjs                 dry run: list every folder, print what would change
//   node tools/drive-folders.mjs --hash          also download each PDF and drop byte-identical duplicates (~1 GB)
//   node tools/drive-folders.mjs --json out.json dry run, and write the proposal to a file
//   node tools/drive-folders.mjs --write         replace the folder entries in data/optionals.json
//   --file <path>                                another optionals.json (default data/optionals.json)
//   --cache <path>                               remember each file's hash between runs (a JSON file; any path)
//
// Each new entry keeps the folder's URL in `folder`, so a later run lists that folder again and appends any PDF
// Lukmaan has added since (the ones already present are "already a copy"). A folder that fails to list (private,
// deleted, rate-limited) is left exactly as it is. A folder entry is removed only when it was replaced by its PDFs,
// or when it lists fine but holds nothing at all — a logged-out student would open an empty folder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const FILE = path.resolve(opt('--file') || 'data/optionals.json');
const WRITE = flag('--write'), HASH = flag('--hash'), JSON_OUT = opt('--json'), CACHE = opt('--cache');
const cache = (() => { try { return CACHE ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {}; } catch { return {}; } })();
const UA = { 'user-agent': 'Mozilla/5.0 (topperscopy drive-folders)' };

const FOLDER = /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]+)/;
const FILE_ID = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#]*&)?id=)([A-Za-z0-9_-]+)/;
const fileUrl = (id) => `https://drive.google.com/file/d/${id}/view`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const unhtml = (s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

async function get(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: UA, redirect: 'follow' });
      if (r.ok) return r;
      if (i >= tries || (r.status !== 429 && r.status < 500)) throw new Error(`HTTP ${r.status}`);
    } catch (e) { if (i >= tries) throw e; }
    await sleep(1500 * i);
  }
}

// One `flip-entry` per item. A sub-folder links to /drive/folders/<id> and is listed recursively — unless it is a copy
// of its own somewhere in our data (`ownCopy`, filled below): Lukmaan nests one topper's folder inside another's.
async function list(folderId, prefix = '', depth = 0) {
  const html = await (await get(`https://drive.google.com/embeddedfolderview?id=${folderId}`)).text();
  if (!/class="flip-entries"|class="flip-entry"/.test(html)) throw new Error('no listing (private or removed?)');
  const out = [];
  for (const block of html.split('<div class="flip-entry"').slice(1)) {
    const id = (block.match(/^ id="entry-([A-Za-z0-9_-]+)"/) || [])[1];
    const href = (block.match(/<a href="([^"]+)"/) || [])[1] || '';
    const name = unhtml((block.match(/class="flip-entry-title">([^<]*)</) || [])[1] || '');
    const mime = (block.match(/\/type\/([a-z]+\/[^"?]+)"/) || [])[1] || '';
    if (!id) continue;
    if (/\/folders\//.test(href) || mime === 'application/vnd.google-apps.folder') {
      if (ownCopy.has(id)) out.push({ id, name: prefix + name, kind: 'sub-folder that is its own copy' });
      else if (depth < 3) out.push(...await list(id, prefix + name + '/', depth + 1));
      else out.push({ id, name: prefix + name, kind: 'folder-too-deep' });
    } else {
      out.push({ id, name: prefix + name, kind: mime === 'application/pdf' || /\.pdf$/i.test(name) ? 'pdf' : (mime || 'unknown') });
    }
  }
  return out;
}

// sha256 of the file's bytes via the public download endpoint; null if Drive will not serve it as a PDF.
async function sha(id) {
  if (cache[id]) return cache[id];
  try {
    const r = await get(`https://drive.google.com/uc?export=download&id=${id}`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.subarray(0, 5).toString() !== '%PDF-') return null;
    cache[id] = { sha: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length };
    if (CACHE) fs.writeFileSync(CACHE, JSON.stringify(cache));
    return cache[id];
  } catch { return null; }
}

// Checked by eye on 2026-12-01 (pages rendered side by side; DECISION-43) — a name or a byte hash cannot tell these.
// SKIP: the same booklet uploaded twice under two names (identical pages, different bytes); the first upload stays.
const SKIP = {
  '1TpqUnVJOM9pOQ-F5N2eewqKOqP85qp-z': 'Nupur Goel Test 4 (142.5) — same pages as PUB-AD-TEST-4-142.5_NUPUR-GOEL.pdf',
  '1N5zN8SQyZaV5zUHnpVXp_p0zaLOiEBm0': 'Nupur Goel Test 5 (145.5) — same pages as PUB-AD-TEST-5-145.5_NUPUR-GOEL-TEST-5.pdf',
  '1B-7ZrkYpmlHfDaIqXl7Widi-SIi1aOSe': 'Priyanka Goel Test 2 — same pages as PRIYANKA GOEL PUB AD TEST -2 (1).pdf',
  '1vcOpATm3aRu2rYPh7sSyqS-TxG1VHEbb': 'Sivasakthivel C — a printed GS Paper II test schedule, not an answer copy',
  // link-copies.json, 2026-12-01: byte-identical to a file in the same topper's other folder (found with --hash; listed so a re-run without it skips them too).
  '1s1gq115n5HE0_bpsHdv4PRF9z_QH0NvU': 'Prachi Singhal — same bytes as the file of that name in her other folder',
  '1s_Q1QOGj1WFmMTcJqk-RsdTes7TNDnHp': 'Prachi Singhal — same bytes as the file of that name in her other folder',
  '1EyqqOtnsOy5BhIx2VSd6-JtB7vZWRcwK': 'Prachi Singhal — same bytes as the file of that name in her other folder',
  // link-copies.json, 2026-12-01: one topper's folder linked twice (two years' posts) holds the same booklets re-uploaded —
  // same page count, pages render identical; the copy in the folder listed first stays.
  '1ETESts7wKFo2pvOMzgX4HzfhPFUjqVFE': 'Akansh Dhull — same pages as akansh dhule (2).pdf (another folder)',
  '1FQ_5-8IaIiAZnEPNnup912bTBoU4IJh-': 'Akansh Dhull — same pages as Akansh Ethics paper.pdf (another folder)',
  '1OzktXGjcQUnVvPafYOOV9cmgS8D27gez': 'Akansh Dhull — same pages as Akansh Ethics paper.pdf (another folder)',
  '1TmapTq3wiqxb84zHYIDzcihIOkuTKh5H': 'Akansh Dhull — same pages as AKASH DULL ETHICS TEST-4_.pdf (another folder)',
  '1LyTT95YZHqvIFvchefgRqtflgLG_Igy1': 'Akansh Dhull — same pages as AKANSH DULL ESSAY TEST -1 (1).pdf (another folder)',
  '1OlDP9vOARt-c_psnxLxB2GPt2EBK5mvC': 'Akansh Dhull — same pages as Essay  (1).pdf (another folder)',
  '1RKN0rIjypBm2FrheRYxKT3pHF48NVkLt': 'Shreya Tyagi — same pages as lukmaan test 1- Shreya Tyagi-Evaluated (1).pdf (another folder)',
  '1mMzEWUZOap5b3TYEOogr2dvExCO2FUzl': 'Shreya Tyagi — same pages as shreya taygi ethics test -3 (1).pdf (another folder)',
  '1gJfuuw-njdAoTS9IfWxAZUG66cPSVRZP': 'Shreya Tyagi — same pages as SHREYA TYAGI ETHICS TEST -4 (1).pdf (another folder)',
  '1ZvL21VXjZDw16cp6_WTcEPe4NKG1i-1o': 'Shreya Tyagi — same pages as shreya tyagi ethics test -7 (1).pdf (another folder)',
  '1Pi7rTEwiwqxEoL5cJ53zyuRgHxEKhRoN': 'Shreya Tyagi — same pages as Shreya Tyagi ethics test 5 (1) (1).pdf (another folder)',
  '1Qo0plPt-4TocUuBXFrAg-ty_zOzKGfWD': 'Shreya Tyagi — same pages as Shreya Tyagi lukmaan test 2 (1).pdf (another folder)',
  '12UTTmiNcaUvVH8H9RIr7jYa4xB9zfAFj': 'Atul Tyagi — same pages as ATUL TYAGI ETHICS TEST -1 (1).pdf (another folder)',
  '19pAi2JzI1cpvWNNHhYbFsQqahrGNpIzv': 'Atul Tyagi — same pages as atul tyagi ethics test -2 (1).pdf (another folder)',
  '1vDTrcjAmB88yn5hOYycjSnGLigwUw-81': 'Atul Tyagi — same pages as atul tyagi ethics test -4 (1).pdf (another folder)',
  '16frgQIyb_bOi2TY5m29ykr4a2K93MLWe': 'Richa Kulkarni — same pages as RICHA KULKARNI ESSAY TEST -3 (1).pdf (another folder)',
  '1UkPa58AFtTfVlIn6wXl5qFLavTJRWg4v': 'Richa Kulkarni — same pages as RICHA KULKARNI ETHICS TEST - 3 (1).pdf (another folder)',
  '1-xG-Se2TCBzNUDzvsQsxv4ylRZ764lIB': 'Siddharth K Misra — same pages as siddharth k mishra essay test-7 (1).pdf (another folder)',
  '1m8QzV-_K9wygBKhsdR5kdWGJK38s6KsC': 'Siddharth K Misra — same pages as SIDDARTH K MISHRA ETHICS TERST -1 (1).pdf (another folder)',
  '1cqLZQM3qv4921Lf7Wgq9sKYDRhNGsesc': 'Siddharth K Misra — same pages as siddharth k mishra ethics test -7 (1).pdf (another folder)',
  '184na3BCB3O_T-LvJQMLzipKcYiLIyj6v': 'Siddharth K Misra — same pages as SIDHARTH K, MISHRA (1).pdf (another folder)',
  '1gbWDEij3cJv8_SQD3KFZUkZI1jOFHwa1': 'Manish Bhardwaj — same pages as MANISH ESSAY TEST -1 (1).pdf (another folder)',
  '1hmYH9USYbRHT1u3aA1RKJC0UcviIthCn': 'Riju Shrivastava — same pages as ETHICS TEST/ethics paper 1 riju shrivastava-Evaluated (1).pdf (another folder)',
  '1xusZTgcTgieV6hK_9rdBkPoS-MBO3Iu7': 'Riju Shrivastava — same pages as ETHICS TEST/Riju rivastav ethics test -6 (2).pdf (another folder)',
  '1DUyt3lC0VffLrnp4FC2XOI9FE2z7vU9U': 'Riju Shrivastava — same pages as ETHICS TEST/RIJU SRIVASTAV ETHICS TEST -3 .pdf (another folder)',
  '1X3AMWgWYxeYFgT8IwLAqM1-U4i6c-3H_': 'Kaanchi Singhal — same pages as ETHICS TEST/KAANCHI ETHICS TEST -2 (1).pdf (another folder)',
  '1reiVXG9ENgbDrgpkKRXpPA1drkL_AwqI': 'Kaanchi Singhal — same pages as ETHICS TEST/KAANCHI SINGHAL ETHICS TEST -1 (2).pdf (another folder)',
  '1f7l0DkxcLtPzTFjAlI2fMv17wPDFwTB3': 'Manuj Jindal — a typed essay-strategy note, not an answer copy',
};
// NOTE: one test number sat twice (another year's series, or another date), or a file named only after the topper —
// the label read off the booklet's cover.
const NOTE = {
  '13qPjdESNqZr_8MaZ_aJn6IIlz_UTEzdy': 'Test 4 · 2019 series', '1xbUYlL2nkpfJzMPySTH65VyOFdEjQBCp': 'Test 4 · 2018 series', // Nupur Goel
  '1j5AV9-rsn21sL19vjKS2Uu50tlDaz9j2': 'Test 1 · 2023 series', '1S4EWN7tn-_CQ1UrDMqVGAAVzjIFV2yQR': 'Test 1 · 2024 series', // Anushka Jain
  '1zjjbVzpFbXGtT6nXIsSDpTw0uHbSYJG7': 'Test 2 · 2023 series', '1tXEu7irl-NaZiLmkmLK6fIHPgZve8i1L': 'Test 2 · 2024 series',
  '1FsGurUM6VKU7QqEQTldTslsJS9FuxcnN': 'Test 1 · 18 Aug 2024', '1m5UDip9JSKDyBFtcFu0yl_a36jiozFXS': 'Test 1 · 20 Aug 2024', // Satvik Sharma
  '1TGrMxVIiWI-pHi67lhlFol1dxGGRj4sQ': 'Test 3 · 2025 series', '1MAW6VwwBJpXqub3xSBogQVTIiS6TP277': 'Test 3 · 2024 series',
  '1muPfmw2VZ4Lmkh_l5HwduAYySyGVy1tE': 'Test 3', '1SdfwQtA1aZcxR1eWcKMyoV0Sj7xsgeJI': 'Test 1', // Manoj Kumar Yadav (2021)
  '16bbgb6upQhYvOOhStktPWvqRzeCHKHXK': 'Test 4', // Priyanka Goel (2022)
  '1DVivhAG4QqWkQ_y6Hex6GNkYrwVE6O0j': 'Test 2', // D Kudiarasu (2021)
  '1hu00hEfmd2-8YWwgnWD37XrOtm8SpTUa': 'Test 1', // Mohd Abuzar Ansari (2021)
  '15ik4ceU_ULXp1BVVvhRnBc0v_91bblIa': 'Test 8', // Ravi Meena (2022, Paper II)
  // Swati Arya: Lukmaan's 2024 mocks and 2025-26 tests, plus four booklets on another institute's answer sheet ("US" logo).
  '1qmLe0wnmsVCa0dinQt4N4kg3HMGzoWGS': 'Mock Test 1 · 2024 series', '1YAZxrhBOSUQoUbt1UbyNoN-H24mlSjqk': 'Mock Test 2 · 2024 series',
  '1rIcY49ZD34rdcmjaHzBeTH521Y0GDT3D': 'Mock Test 3 · 2024 series',
  '1tgJg0SEGvtljBU5GA4qRXvTDbMQFHXTS': 'Test 1 · 2025-26 series', '18ewJpTZ7u112ZDZl97D40LXuCAwxKFbV': 'Test 3 · 2025-26 series',
  '1JKkYRIh5CQWO36XBeAER0s59jythl4jc': 'Test 4 · 2025-26 series', '1WYZMtDLxK6mWOfBprWg0UuQcGAP3vqSM': 'Test 5 · 2025-26 series',
  '1dW4vofnav8MxJcD4mL83sMFfS1EsSqH_': 'Test 6 · 2025-26 series', '1Gst3uyLKuNI5LD85BOferw8BfaVi5vgb': 'Test 8 · 2025-26 series',
  '1BkCwKfk6EFJbf5mzF7jtVvCgFhPE8CEM': 'Test 1 · other series', '1uCfUKrQwSFRaOOE3vECsHWfwnKZVVgT1': 'Test 3 · other series',
  '1Ge2Q4dFQNaOfm2_1yCbDRvXJ2JznJw_-': 'Test 4 · other series', '13Sc8MpgAA0A_tCUQqtP4Ioi3F8JPb0ZK': 'Test 6 · other series',
};

// A folder linked under the wrong topper (link-copies.json): removed on --write, nothing added from it. Its files are someone else's.
const WRONG = {
  '1z_R8NYIJsuKkzI7Yn-OjZEkBvkwZc97D': "Riddhima Shrivastava's Ethics link opens Chandrima Attri's tests: all 5 files byte-identical to her two folders, her name on the covers",
};
// A file filed in another topper's folder, given to the person named on its cover (DECISION-22: only with the cover's name, AIR and year agreeing).
const MOVE = {
  '1q1kUuTtFRR7wmgnu633bC2EAc-FP-otc': { topper: 'Navneet Mann', air: 33, year: 2019 },
  // "Aayush Gupta" AIR 98/2020's folder: the covers say AYUSH GUPTA, and its Tests 1 and 4 are other answer booklets (marked 116.5 vs 106)
  // than Aayush Gupta AIR 74/2020's — two people one spelling apart (DECISION-22).
  '1M30jm838Djk2JZsjVLvNHt-MmdY56QNr': { topper: 'Ayush Gupta' }, // AYUSH GUPTA ETHICS TEST -1.pdf
  '1vO1Ctly-Y_08V3-hW-H5iM2DH7CHn5z2': { topper: 'Ayush Gupta' }, // AYUSH GUPTA ETHICS TEST -4_.pdf // in Pratyush Pandey's GS folder; cover: NAVNEET MANN, Ethics Test VII, 2019
};

// link-copies.json only — COVER: [paper, label] read off a booklet's cover (2026-12-01, pages rendered). A paper ('' = keep what the name
// or folder says) where the name does not give it: Lukmaan's "GS TEST 12" is any of GS1–4, and only the cover says which. A label where
// the name has none ("abhishek.pdf"), where it disagrees with the cover ("GS TEST 11" printed "TEST IX (MOCK IV)"), or where one test
// number was sat in two series. "TEST XII (MOCK TEST IV)" is labelled "Mock Test 4" — the paper on the card tells the four mocks apart.
const COVER = {
  '1OaYuE-O-fjV7Dn-rPcB5SKpzyhzzv8K2': ['GS4', 'Mock Test 4'], // PRACHI SINGHAL GS MAINS TEST -12 (1).pdf
  '1eDk-hOn0kcjxgVtLWnIIT9f4kPG9vakP': ['GS4', 'Test 7'], // prachi singhal gs mains test -7 (1).pdf
  '199Sy1ZBq2W-qdwTAyr0xUuFPM81KA9Te': ['GS1', 'Test 1'], // ABHINAV J JAIN-GS TEST-1 (1).pdf
  '17eDSZliNZQA_WHximZztwQpB0I6StsMi': ['GS3', 'Mock Test 3'], // ABHINAV-GS MOCK TEST-3 (1).pdf
  '1p3nJA06pfh8_ziaxFL1Rr7otIiELjlJ-': ['GS4', 'Test 11'], // NAMAN GOYAL GSTS 11 (1).pdf
  '1GE1CSe_rBTB2dKdokuQlJctJjlQGdnJJ': ['GS3', 'Test 7'], // NAMAN GOYAL GSTS 7 (1).pdf
  '1uLZWeunCXE_-qvGDlFSkGcCgBPu3pt9c': ['GS3', 'Test 8'], // NAMAN GOYAL GSTS 8 (1).pdf
  '1ctSZ19jxh8JsJqnf_ljbcSKK_Qy3Wtii': ['', 'Test 2'], // NAMAN GOYAL-GS TEST- 2 (1).pdf
  '16z8CcViBtoAt7-VLXxftIK7Wn5MgFPm_': ['GS2', 'Test 6'], // NAMAN GOYAL-GS TEST- 6 (1).pdf
  '1gswJLX8GWMXbl2weCBAuRLRS-6x5Zu8-': ['GS1', 'Test 3'], // NAMAN GOYAL-GS TEST-3 (1).pdf
  '1u5gqboBCSXjDP_jZH-y3IzxvLFIXeyTF': ['GS2', 'Test 4'], // NAMAN GOYAL-GS TEST-5 (1).pdf
  '10RUTAV1F0BPvuTc3hUTxHdk18MAtXJ7a': ['GS2', 'Test 1'], // siddarth k mishra polity test-1 (1).pdf
  '1LzFaeCniDA8JOCmDcEeLl1XBFYUpsMun': ['GS4', 'Mock Test 4'], // Siddharth k misra GS TEST -11 (1).pdf
  '1qxLN1vxoPNPvdf9zXReh5iTluTztnlQ3': ['GS2', 'Test 2'], // siddharth k misra GS TEST -2 (1).pdf
  '1vom1jMLyP2ypF7AbEmq6bjD8K2IyTGWK': ['GS1', 'Mock Test 4'], // siddharth k misra GS TEST 12 (1).pdf
  '1Win1Aret8X3MTCeONnsLPv0X0QFicc10': ['GS4', 'Mock Test 4'], // MANOJ KR YADAV GS TEST -12 (2).pdf
  '1Tkwo-3CX-nUNBITz1hx6_6Cwbyr1AIC8': ['GS1', 'Test 2'], // MANOJ KR YADAV GS TEST -2 (1).pdf
  '1MGMsX8oWkbhtm5KeRu9D0v52R1weSIsC': ['GS2', 'Test 4'], // MANOJ KR YADAV GS TEST -4 (1).pdf
  '1SkEJ8CQrRVYx2UYlBXgDwoUZBXna1-Mz': ['GS3', 'Test 6'], // manoj kr yadav gs test -6 (1).pdf
  '1TcygkuTk_4MOjsH5I7pgwOvRJndduU3Y': ['GS4', 'Test 7'], // manoj kr yadav gs test -7 (1).pdf
  '1U87AHVI33q_zT-S0kj5VCQmmuu2NuihP': ['GS4', 'Test 8'], // manoj kr yadav gs test -8 (1).pdf
  '16FG-omIOYk8nXDTnn6APED-J83nP3iK4': ['GS2', 'Test 3'], // MANOJ KR YADAV POLITY TEST -3 (1) (1).pdf
  '1D8_iJ8FbKpkZQ_EaY7Aj5r5dFPZhObxV': ['GS3', 'Mock Test 3'], // DEEPAK KUMAR GS TEST -11 (1).pdf
  '1HSXEXBPQAY5TQ2irDfsn6_8m13DiTAL4': ['GS4', 'Mock Test 4'], // DEEPAK KUMAR GS TEST -12 (1).pdf
  '1wt0JZ6ExDGrklvA5oA728kSNvgrsSW9R': ['GS1', 'Mock Test 1'], // DEEPAK KUMAR GS TEST -9 (1).pdf
  '1JSYuegJfhQOBTEaemULQ3kIIF_EjeS5N': ['GS3', 'Mock Test 3'], // MOHIT RAWAT GS TEST -11.pdf
  '1VlQmYZJyWZP7IG8i0z2Xw913vcGEgbc6': ['GS4', 'Mock Test 4'], // MOHIT RAWAT GS TEST -12.pdf
  '1Z1yWzwKcovexRq8d1fVvxXkTTYEjIz2C': ['GS4', 'Test 11'], // gs-test-11.pdf
  '1g4ZYkrIK0ky5a842UUfP26UbWDU0d6YW': ['GS4', 'Mock Test 4'], // gs-mock-test-4-_.pdf
  '1sdsy_r3hwBEoyAmp_gek8ZRQyL-loJ1Y': ['GS4', 'Test 4'], // gs-mocktest-4_.pdf
  '1X32YloeS-Zifk_7xC8W6-eieI_z327NJ': ['GS4', 'Ethics case studies'], // CASE-STUDY-BY-SUMIT-KUMAR-AIR-53_.pdf
  '1uMClTmxp3qjALhWSreJ68Mi7Dlw3_r73': ['GS4', 'Test 10'], // GS-TEST-10.pdf
  '1RuGcDrDLYhGTbgra7wzbspk7wkq92f_K': ['', 'Test 12'], // GS-TEST-12.pdf
  '14-dWXtvpdqkEik75jRa25MQtZCMVVH6q': ['GS2', 'Mock Test 2'], // GS-TEST-14.pdf
  '1Yx8RpG6KxOR6JJJU-5Mmg9uk2CnWDtDv': ['GS2', 'Test 6'], // GS-TEST-6_.pdf
  '1cHInZVHEVrqkyTdMXlScbshnoBdVb8p9': ['GS3', 'Test 7'], // GS-TEST-7_.pdf
  '1OZ5ccP8nKN1GwDV69LaeLrI5srMq3Dqi': ['GS4', 'Test 9'], // GS-TEST-9_.pdf
  '1CA-yJNYC9iwefoniwDXzAmVRf08vuY05': ['GS4', 'Test 10'], // AYUSHI-SINGH-GSTS-10_.pdf
  '1AP2cxcLM7dwZMz8GJp80bcugarKwtLZa': ['GS4', 'Test 11'], // AYUSHI-SINGH-GSTS-11_.pdf
  '1eB16zWCTI2VXnZIYylhb1BqtHnJJWjRv': ['GS4', 'Test 11'], // GAURAV-SIKARWAR-GSTS-11-RANK-107.pdf
  '11QkEhH0iNRhdOLt26BfLfpiWb6fpV3rC': ['GS1', 'Mock Test 1'], // V.-DEEPANAVISVESARI-GS-TEST-1-MOCK-TEST-1-2018.pdf-2_.pdf
  '1osi56ogKPXF5fgt6urC6lAUeDBRx_qh2': ['GS3', 'Mock Test 3'], // V.DEEPANAVISVESWARI-GS-MOCK-TEST-3-RANK-117_.pdf
  '12DalH1Qnxngs1FnJVEQQeMLmUGgQSm19': ['GS4', 'Mock Test 4'], // PALASH-BANSAL-ETHICS-MOCK-TEST-4-85.5_.pdf
  '1mni4ZlESXHNqYk1frYVKVdlyWHY9v_qd': ['GS1', 'Mock Test 1'], // PALASH-BANSAL-GS-MOCK-TEST-1-134_.pdf
  '1-tgEPFHXTYwMQNjPTpFWxDpYoaGOj4SG': ['GS4', 'Mock Test 4'], // ANANTH-DWIVEDI-GS-15-MOCK-TEST-4.pdf
  '1rFaEpTcgLCVGA8z-MjMxj4jNRp5oBI5_': ['GS2', 'Test 4'], // GS-TEST-4-112-.pdf
  '1AykGm7qaXAF88hc7uBJbv2pjmk13qF01': ['GS4', 'Test 11'], // GSTS-11-113.pdf
  '1vVAsDu-92eTdMFLarr65mM97fBit53J1': ['GS2', 'Test 5'], // GSTS-5-115-.pdf
  '1ql6ksQS4Qng6UvL06SI_I28q03xzuRxZ': ['GS4', 'Test 9'], // GSTS-9-118.5-.pdf
  '1Q4W98Ox8AKxuMMbCpQl7jm4ej5WW6KvC': ['GS4', 'Test 10'], // SAUMYA-GS-ETHICS-TEST-10.pdf
  '1EsPELONLazCLn5JuyqikmH84ahOSUfPZ': ['GS4', 'Test 11'], // SAUMYA-SHARMA-GS-ETHICS-11.pdf
  '11LvtMhf9RYGur_3X3QFQkI4eCAu2YRvT': ['GS4', 'Test 9'], // SAUMYA-SHARMA-TEST-9.pdf
  '1g2KsT612LA5L1B9YuB-ZmUWrVquUREUT': ['GS2', 'All India Mock Test'], // SAUMYA-SHRAMA-INDIA-MOCK-TEST.pdf
  '1owAKpatXhG8wLnA_M4rtVvvNCovT1GRc': ['GS2', 'Mock Test 2'], // AKSHAT-KAUSHAL-GS-MOCK-TEST-2-.pdf
  '1AU7op6EKGzU8yER5nSU6xUNFfpA5lwQU': ['GS2', 'Test 4'], // AKSHAT-KAUSHAL-GS-TEST-4-.pdf
  '1P2dFi2H3cKTux9eYOJddEQ7feKsS6uKV': ['GS2', 'Test 6'], // AKSHAT-KAUSHAL-GS-TEST-6-.pdf
  '146jZre8Cu5HJCMU8qumQa5gdFP_8HcaQ': ['GS3', 'Test 7'], // AKSHAT-KAUSHAL-GS-TEST-7-.pdf
  '1HyRQs0fJXk0L0R9O2jBOgXsXrRq9pZdJ': ['GS2', 'Mock Test 2'], // VINOD-DUHAN-GS-TEST-14.pdf
  '1Am8Pl5K1N4rNcvNTKapbgVY3B4s5SN3C': ['GS4', 'Mock Test 4'], // VINOD-DUHAN-GS-TEST-16.pdf
  '1AVhSfaQXpLeFNNfCgcvgNRoOJ8lUJO1d': ['GS1', 'Mock Test 1'], // AZAR-ZIA-GS-TEST-13.pdf
  '1zeI-idV_yOyKMy2BPQ2gaufWjcJQrO1i': ['GS4', 'Test 11'], // ABHINASH-KUMAR-GS-TEST-11-.pdf
  '1sq3nvx5tHV6qi9auImwdH_v9H9JL9xXL': ['GS3', 'Test 7'], // ABINASH-KUMAR-GS-TEST-7-.pdf
  '1gVlSM87h3rasJVT59oL8Kfz1REQOxUmb': ['GS2', 'Mock Test 2'], // AVNINDRA-KUMAR-RAI-GS-TEST-14.pdf
  '1r8ILp6f_nyKEbowHmDT4VRRTcjocyOli': ['GS4', 'Mock Test 4'], // AVNINDRA-KUMAR-RAI-GS-TEST-16.pdf
  '1A9mhKQzupAj5KrMW3QWsDpekQ5w0a7vO': ['GS4', 'Mock Test 4'], // ABHILASH-GS-TEST-15-.pdf
  '1iKaqtLx_-GxBM3Cwqcm_x7oWEf8d4EEC': ['GS4', 'Mock Test 4'], // 3.-MANUJ-GS-TEST-15-CHECKED.pdf
  '16w8HqW1j7U_d1HcpeZ3OOxPKniDroGQH': ['GS4', 'Test 10'], // 4.-MANUJ-GS-TEST-X-CHECKED-COPY.pdf
  '15JSE2E3Q6QM3fzlUoEFS31H65ut91ybr': ['GS3', 'Test 6'], // MANUJ-JINDAL-GS-TEST-VI-CHECKED-COPY.pdf
  '1FtQLbGXXHN7doecS73IZGZBoELXxtzSd': ['GS4', 'Test 9'], // PRAJIT-NAIR-GS-TEST-IX-ON-6-APRIL-1-1.pdf
  '1fL_oHTyvIVvaRs4p-YYZwwLjJBnaHFen': ['GS3', 'Test 6'], // RAHUL-DHOTE-G-S-TEST-VI-COPY.pdf
  '1dYls2bnFZ4zUgXusUxjuFGhRa8I5obup': ['GS2', 'Mock Test 2'], // NAMAN-UPADHAYY-GS-MOCK-TEST-II-COPY-16-1.pdf
  '16mRzopQMP-wuVBIxKD_4bU0vCFV6DlP4': ['GS4', 'Mock Test 4'], // PRACHI SINGHAL GS MAINS TEST -12 (1).pdf
  '11i6lwzUaY7bTOL_uW6pYRp-eTdQJELUU': ['GS4', 'Test 7'], // prachi singhal gs mains test -7 (1).pdf
  '1FjrrxeeKHvUlwHyfGTt1yz9Fq1RYClER': ['Essay', 'Takkar Essay Test 4'], // LKOT31.pdf
  '1wYQqUpoGpiY8F_VvlujyRHJbQ5Vc_mym': ['Essay', 'Takkar Essay Test 1'], // Scan 18-Jul-2024.pdf
  '1-0vRdFX49wpxTvkZ3ezKkZZcrvHf7l3f': ['GS2', 'Takkar GS Test 11'], // srinjay kumar takkar gs mains test -11.pdf
  '1sN3vn6FthbSgJbSexS3kUEINDoGtqmq2': ['GS1', 'Takkar GS Test 2'], // SRINJAY KUMAR TAKKAR GS MAINS TEST -2.pdf
  '1mVk25VhhMPV2Qi6cYnXQDcssbVSD_b24': ['GS4', 'Ethics enrichment \u00b7 Day 3'], // yash day-3.pdf
  '10vSUkysL7ijxlv6p6zskpUBa50Xt_XhH': ['GS4', 'Ethics enrichment \u00b7 Day 4'], // yash kanwat day -4.pdf
  '1CsCBgaCwGjd6c3PAnHaWAfUW3DI1Gx6L': ['GS4', 'Mock Test 4'], // LAKHAN SINGH GS TEST -12.pdf
  '1C19cHm1cAozX5W4IoFggF8eydBp2xIdF': ['', 'Test 2 \u00b7 2025 series'], // Rajeshwari Suve (1).pdf
  '16mZov0TMek-ekTJl8pkqaJphTKb72c5_': ['', 'Mock Test 1'], // abhishek.pdf
  '1A9exn3HUGVVlk24enEIsnmBmoYwggevn': ['', 'Test 4'], // Wasim Ur Rahman  (1).pdf
  '1py1JwZ0o36eDD1Zo9FJHOh23-cr92mUT': ['', 'Test 2'], // Anushka Jain (1).pdf
  '19Kq0fUwqLLQ_3kxZgUGv7c-XZZIET1fk': ['', 'Mock Test 1'], // K N CHANDANA JAHNAVI (1).pdf
  '1tHKNFn7EC7P4QSBpsZ1y1FrWk-YtIMRS': ['', 'Test 7'], // surabhi  srivastava__.pdf
  '14_1qFJ2_10PdHWRnNw5C8bG4WV1NHu07': ['', 'Test 1'], // Priya Rani (1).pdf
  '1_EfBMTFQZ5KRoXEfPG3kuURR0t7b4RRc': ['', 'Test 3'], // GOURAB KUMAR  AGARWAL (1).pdf
  '1ZgdUa8-mxVVPst-XXpuabRMAci6xvkUR': ['', 'Test 3'], // ETHICS TEST/SARWAPRIYA (1).pdf
  '1_VACeKuw48GL_iMvIIQByUcnrSzUn0f8': ['', 'Test 3'], // ETHICS TEST/Rameshwar (1).pdf
  '1kfsfXMpsvP3L-v2qnmHFubqIOrc8O_CU': ['GS2', 'Mock Test 2'], // Deepak GS 2 (1).pdf
  '1I9Ds7zqgumX186H_3t5HE9S0ZXkS58YQ': ['GS2', 'Mock Test 2'], // palash-bansal_.pdf
  '13T97hCY5g7XWPPD_5WiBn3UFrnWQLyj_': ['GS4', 'Test 10'], // ABINASH-KUMAR-GS-10-.pdf
  '1X-tzICIx5UOIBnVjuxpJnBAJ_t72djgJ': ['', 'Test 2'], // SIDDHARTH RAO  GAUTAM.pdf
  '1-l_dD6C6OkrMzngl-g33SnBIoNqs7OgD': ['', 'Test 2 · 2023 series'], // rohan sagar.pdf
  '1YHmg0zYm7UNjoxFZuv1zo_5JQGqUSIGF': ['', 'Test 1'], // GAUTAM  SINGH.pdf
  '187pE2kwjD30dWiqJM9snwdSyUArlCpem': ['', 'Test 1'], // RAVI  MEENA.pdf
  '1_qtqYsfhZUv7U7Db-NWYHFZ83hlUlS95': ['', 'Test 3 \u00b7 2024-25 series'], // series read off the cover
  '1AZjF8vrB7S_14gxwSnxnJxi0vHN-DhBa': ['', 'Test 3 \u00b7 2025 series'], // series read off the cover
  '1hiff6wneJFtr-dASLdbpMAQs8LcuWLaA': ['', 'Test 1 \u00b7 2025 series'], // series read off the cover
  '1o2ooCpZOH02yCJvDDvkVKL_FlRe2rSBB': ['', 'Test 1 \u00b7 2024-25 series'], // series read off the cover
  '1lYJiY8J1VF_wid88Eb97vNgDuXYzpP2v': ['', 'Test 1 \u00b7 Mains 2026 series'], // series read off the cover
  '12fNtHUPPzRegm2ZbOL_r1_1x5hANfR5U': ['', 'Test 1 \u00b7 2024 series'], // series read off the cover
  '1f0M59DNWmJo4BGGvJZK3D1VFx1dxCATS': ['', 'Test 3 \u00b7 2024 series'], // series read off the cover
  '1l38gwjVpnj_vqocaq01diMnJ_eo_Cgzy': ['', 'Test 3 \u00b7 2023 series'], // series read off the cover
  '1W_Nd6c7FAzaI2-IhdMPQ4rdNocs2ij-S': ['', 'Test 4 \u00b7 2023 series'], // series read off the cover
  '1neykKhwFl7NYef4FGH5_N2xwpWOaupbj': ['', 'Test 4 \u00b7 2024 series'], // series read off the cover
  '1aqkyGQ4e7TnCnz72YydHimwnGUSTmwzx': ['', 'Test 2'], // akansh dhule (2).pdf
  '1giCSN5gWzgS0_UVXXB4iKSIkWu980aJ-': ['', 'Test copy'], // Akansh Ethics paper.pdf
  '11cysx7yjnDQw8EhG5hj1hNTAu2t8GffE': ['', 'Mock Test 2'], // Essay  (1).pdf
  '1wos0p4rRj96YmMasDte7he2DPpRI0f-q': ['', 'Test copy'], // Apurva.pdf
  '1D0kwUmpGYJ1HMcmC0v-2qtCihcCm7iW0': ['', 'Test 3'], // SRISHATI  GOYAL (1).pdf
  '19z80UQxf3C5uWf14mIl7lKrcjegXQeak': ['', 'Test 3'], // Essay Nithin 3.pdf
  '1QH8oNbPVqiuFu4stdTJnUOsEHfD_p_AC': ['', 'Test copy (1)'], // Essay Nithin.pdf
  '1fypXV8Xvhs-34UTC5Dqnayh-GwbxwDqH': ['', 'Test copy (2)'], // Essay Test Nithin .pdf
  '1eDS11wkV0vqNaRcrcIpjUQcDWxwx7jds': ['', 'Extempore Test 4'], // Ethics Case Study .pdf
  '1QyI-qbbVBmYie2cXeMguVa8d36otOb5r': ['', 'Test 5'], // Ethics mock_compressed (1).pdf
  '1Qb3plHXuX9-ach455PC5hjHCnyKXQbfK': ['', 'Test 4'], // 5_6100150292551044440 (1).pdf
  '1H4KybQlrLKY6Pr_VGqtFIdfNDIU3IknR': ['', 'Test 3'], // pdf (1).pdf
  '1CcvRmMRBrv8VC1JeMat7wc_JAUHMYkNm': ['', 'Test 3'], // UMAHARATHI (1).pdf
  '19kuJ97LgKH_hg9gR2Syu9y22Q2KKEi1v': ['', 'Test 3'], // SIDHARTH K, MISHRA (1).pdf
  '1B38aajOWyNdYZhwmgW_WzWHCC4Orvw2N': ['', 'Test 3'], // essay-test-series_.pdf
  '1PMdBV2LD9NvvcEyCpD6I6d123E92_g6K': ['', 'Test copy'], // VINOD-DUHAN-ESSAY-TEST.pdf
  '1eYknO0n1uDmcDhoprdMizec3SGas1brG': ['', 'Extempore Test 6'], // VINOD-DUWAN-ETHICS-COPY-COPY-.pdf
  '1cDnxekRwkiY33qf3pZmLydLfXvedXKJq': ['', 'Extempore Test 3'], // Adobe Scan 12 Jul 2025 (2).pdf
  '1C5gz5hQD-7OMUXY-_0gEEADwGn0-m5YN': ['', 'Extempore Test 6'], // Adobe Scan 6 Aug 2025.pdf
  '1CHNkbNth5owDQzULmWaLr6aKyYpIrkBL': ['', 'Extempore Test 2'], // extempore2.pdf
  '10gDRSzi6NokIHyWmUmYoyYnmz2k1sUgH': ['', 'Mock Test 4'], // Document 7.pdf
  '1PhiJE_YUraHVLI3nh5Q8prXc2CbWQ4b3': ['', 'Test 3'], // SIDDNARTH  RAO  GAUTAM.pdf
  '1zVC_XcuHQISno4nYObBcfZjrsoUOxYWd': ['', 'Test 2'], // hariprasnth_240813_150522.pdf
  '1JOv4F1yFC28-0Yr2div2hnS6Nka0jqW4': ['', 'Test 1 · 2024 series'], // Adobe Scan 3 Aug 2024-compressed_Compressed.pdf
  '1SoP2yIcW5ZwifNOeuJnp75EpedIxqeSs': ['', 'Mock Test 1'], // Adobe Scan 31 Aug 2024-compressed.pdf
  '1nSSNZjcr6G7tz4CDiDqlnFB5v7-a4qx3': ['', 'Test 2 · 2022 series'], // MANISH ESSAY TEST -2 (1).pdf
  '1XvE4LvcujrL6I9zh5x14r3qQ1dInRGRW': ['', 'Test 2 · 2020 series'], // manish bhardwaj essay test -2.pdf
  '1dD5UDpI4JZnoFPhYIh8Fs3W3rvkIwSsX': ['', 'Test 1'], // ETHICS TEST/ethics paper 1 riju shrivastava-Evaluated (1).pdf
  '19HZC5y8mMyJZ7KswWfkAAlw_7TdB9Gjt': ['', 'Test 1 · 2023 series'], // rohan sagar ethics test -1.pdf
  '14cifSp4cvlgsqn0wmUlfbmlq00y2WvmH': ['', 'Test 2 · 2024 series'], // rohan sagar ethics test -2.pdf
};

// "ABHILASH-PA-TEST-11-BEST-COPY-21.pdf" → "Test 11", "…-MOCK-TEST-IV-COPY" → "Mock Test 4", "lukmaan ( PA3) 2023" /
// "Pub Ad 3 07 August 2024" / "Paper 5 khushboo" → "Test 3" / "Test 3" / "Paper 5". Anything else keeps its file name.
// `_` is a word character, so "Anupriya_test7" needs [^a-z] rather than \b before "test".
const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };
// link-copies.json only: a GS/Essay folder is filed under one paper, but Lukmaan puts a topper's essay tests in the ethics folder
// and the other way round ("ETHICS COPY/…" inside an Essay folder). A file whose own name (sub-folder included) names its paper
// gets that paper; "GS TEST 12" says nothing and keeps the folder's (`Other` = a GS test series of unknown paper). COVER above
// overrides by file id where only the cover says it.
function paperOf(name, folderPaper) {
  if (/essay/i.test(name)) return 'Essay';
  if (/ethic|case[\s._-]*stud/i.test(name)) return 'GS4';
  if (/polity|(?:^|[^a-z])gs[\s._-]*(?:paper[\s._-]*)?(?:2|ii)(?![\da-z])/i.test(name)) return 'GS2';
  return folderPaper;
}

function label(name, topper) {
  const stem = name.replace(/^.*\//, '').replace(/\.pdf$/i, '');
  const s = stem.replace(/_/g, ' ');
  let m = s.match(/(?:^|[^a-z])(mock[\s.-]*)?test[\s.+-]*(?:series[\s.-]*)?(?:no\.?[\s-]*)?0*(\d{1,2}|[ivx]{1,4})(?![\da-z])/i);
  if (m) { const n = /\d/.test(m[2]) ? +m[2] : ROMAN[m[2].toLowerCase()]; if (n) return `${m[1] ? 'Mock ' : ''}Test ${n}`; }
  // Lukmaan's short ethics programmes count days, not tests: "ETHICS SURE DAY-5", "ETHICS ENRICHMENT-2", "case study day-7", "ANSHUL DAY-3".
  m = s.match(/(sure|enrichment|ca?s[ae]{1,2}[\s.-]*stud(?:y|ies))?[\s.-]*(?:day|(?<=enrichment[\s.-]*))[\s.-]*0*(\d{1,2})(?!\d)/i);
  if (m && (m[1] || /day/i.test(m[0]))) return `${!m[1] ? '' : /sure/i.test(m[1]) ? 'Ethics SURE ' : /enrich/i.test(m[1]) ? 'Ethics Enrichment ' : 'Case Study '}Day ${+m[2]}`;
  // Lukmaan's own spellings of a test number: "ethics-5", "ETHICSTEST -3", "tets -3", "TERST -1", "Ethics T3", "essay5", "lkm 1",
  // "lukman 3", "( E4)". Only after "test N" above found nothing, and never a 3+-digit run (a year, a scan stamp).
  m = s.replace(/\s*\(\d+\)/g, '').match(/(?:^|[^a-z])(?:(?:ethics?|essay)(?:[\s.-]*(?:test|tets|terst))?|tets|terst|t|lkm|lukm?a?an|e)[\s.()-]*0*(\d{1,2})(?!\d)/i);
  if (m) return `Test ${+m[1]}`;
  m = s.match(/(?:^|[^a-z])case[\s.-]*study[\s.-]*0*(\d{1,2})(?!\d)/i);
  if (m) return `Case Study ${+m[1]}`;
  m = s.match(/(?:^|[^a-z])(?:pa|pub[\s.-]*ad)[\s.-]*0*(\d{1,2})(?!\d)/i);
  if (m) return `Test ${+m[1]}`;
  m = s.match(/(?:^|[^a-z])paper[\s.-]*0*(\d)(?!\d)/i);
  if (m) return `Paper ${m[1]}`;
  const rest = s.replace(/\s*\(\d+\)/g, '').replace(/\s+/g, ' ').trim();
  // A file named only after the topper ("MANOJ KR YADAV (1).pdf") says nothing a card does not already show.
  const words = new Set(String(topper || '').toLowerCase().split(/[^a-z]+/));
  return rest.toLowerCase().split(/[^a-z0-9]+/).some((w) => w.length > 2 && !words.has(w) && w !== 'kr' && w !== 'copy') ? rest : 'Test copy';
}

const doc = JSON.parse(fs.readFileSync(FILE, 'utf8'));
// Every Drive file id already on the site, in either source file — a PDF that is already a copy is not added twice.
const known = new Set();
const addKnown = (u) => { const m = String(u || '').match(FILE_ID); if (m) known.add(m[1]); };
// The other source file of link-only copies, read for its ids only: optionals.json ↔ link-copies.json.
const OTHER = (() => {
  const o = path.resolve(path.dirname(FILE), path.basename(FILE) === 'link-copies.json' ? 'optionals.json' : 'link-copies.json');
  try { return JSON.parse(fs.readFileSync(o, 'utf8')).entries || []; } catch { return []; }
})();
doc.entries.forEach((e) => addKnown(e.url));
OTHER.forEach((e) => addKnown(e.url));

// A folder still linked as a copy (`kind` folder: replaced by its PDFs), or one already split (`split`: its entries
// carry `folder`; new PDFs go after the last of them, modelled on the first).
// Every folder id that is a copy, or the source of split copies, in either file — never folded into another folder.
const ownCopy = new Set();
const addFolder = (u) => { const m = String(u || '').match(FOLDER); if (m) ownCopy.add(m[1]); };
doc.entries.forEach((e) => { addFolder(e.url); addFolder(e.folder); });
OTHER.forEach((e) => { addFolder(e.url); addFolder(e.folder); });

const folders = [], splitAt = new Map();
doc.entries.forEach((e, i) => {
  const fid = (String(e.url).match(FOLDER) || [])[1];
  if (fid) return folders.push({ e, i, fid, kind: 'folder' });
  const sid = (String(e.folder || '').match(FOLDER) || [])[1];
  if (!sid) return;
  if (!splitAt.has(sid)) folders.push(splitAt.set(sid, { e: { ...e, url: e.folder }, i, fid: sid, kind: 'split' }).get(sid));
  splitAt.get(sid).i = i;
});
for (const f of folders) if (f.kind === 'split') delete f.e.folder;
console.error(`${folders.length} folders in ${path.relative(process.cwd(), FILE)} (${splitAt.size} already split)${HASH ? ', hashing every PDF' : ''}`);

// List every folder first (one small request each), then download the PDFs six at a time — serially it is ~30 min.
const listed = new Map();
for (const { fid } of folders) { try { listed.set(fid, await list(fid)); } catch (err) { listed.set(fid, err); } await sleep(300); }
if (HASH) {
  const ids = [...listed.values()].filter(Array.isArray).flat().filter((it) => it.kind === 'pdf' && !known.has(it.id) && !SKIP[it.id]).map((it) => it.id);
  let done = 0, next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < ids.length) { await sha(ids[next++]); if (++done % 10 === 0 || done === ids.length) console.error(`hashed ${done}/${ids.length}`); }
  }));
}

const plan = []; // {index, folder, entries[], skipped[], error?}
// sha → the file kept, across every folder: Lukmaan links one topper's folder twice (two posts), or another topper's folder by mistake.
const seen = new Map();
for (const { e, i, fid, kind } of folders) {
  const p = { index: i, kind, folder: e.url, topper: e.topper, subject: e.subject || e.paper, entries: [], files: [], skipped: [] };
  plan.push(p);
  const items = listed.get(fid);
  if (items instanceof Error) { p.error = items.message; continue; }
  if (!items.length) p.empty = true;
  if (WRONG[fid]) { p.wrong = WRONG[fid]; continue; }
  const labels = new Map();
  for (const it of items) {
    if (it.kind !== 'pdf') { p.skipped.push(`${it.name} (${it.kind})`); continue; }
    if (known.has(it.id)) { p.skipped.push(`${it.name} (already a copy)`); continue; }
    if (SKIP[it.id]) { p.skipped.push(`${it.name} (${SKIP[it.id]})`); continue; }
    if (HASH) {
      const h = await sha(it.id);
      if (!h) { p.skipped.push(`${it.name} (not downloadable as PDF)`); continue; }
      if (seen.has(h.sha)) { p.skipped.push(`${it.name} (same bytes as ${seen.get(h.sha)})`); continue; }
      seen.set(h.sha, `${e.topper}'s ${it.name}`);
    }
    const lab = label(it.name, e.topper);
    // Key order kept as the folder entry's; `note` names the test, `folder` records where it came from.
    const ne = {};
    // OCR output never carries over: a folder's questions (DECISION-41 reads it as one joined booklet) have page numbers
    // of that join, not of this file. The nightly OCR reads each file itself.
    for (const k of Object.keys(e)) if (k !== 'questions' && k !== 'wholePage') ne[k] = k === 'url' ? fileUrl(it.id) : k === 'note' ? lab : k === 'paper' ? (COVER[it.id] || [])[0] || paperOf(it.name, e.paper) : e[k];
    if (!('note' in ne)) ne.note = lab;
    if (MOVE[it.id]) Object.assign(ne, MOVE[it.id]);
    labels.set(`${ne.paper}|${lab}`, (labels.get(`${ne.paper}|${lab}`) || 0) + 1); // per paper: a mixed folder's Ethics and Essay "Test 1" are no pair
    ne.file = it.name;
    ne.folder = e.url;
    p.entries.push(ne);
    known.add(it.id);
  }
  // Two different files with one label ("Test 4" twice) are numbered so the cards differ.
  const nth = new Map();
  for (const ne of p.entries) if (labels.get(`${ne.paper}|${ne.note}`) > 1) { const k = `${ne.paper}|${ne.note}`; nth.set(k, (nth.get(k) || 0) + 1); ne.note = `${ne.note} (${nth.get(k)})`; }
  for (const ne of p.entries) { const id = ne.url.match(FILE_ID)[1]; if (NOTE[id]) ne.note = NOTE[id]; if (COVER[id]) ne.note = COVER[id][1]; p.files.push(ne.file); delete ne.file; }
  // A folder entry whose every PDF is already a copy — Lukmaan linked one topper's folder again a year later (or a re-upload of it) —
  // would be a second card for the same tests; it is removed like an empty one.
  if (kind === 'folder' && !p.entries.length && items.length && p.skipped.every((x) => /already a copy|same bytes|same pages/.test(x))) p.duplicate = true;
}

// Report.
let nNew = 0, nFail = 0;
for (const p of plan) {
  if (p.error) { nFail++; console.log(`✗ ${p.topper} · ${p.subject} · ${p.folder} — ${p.error} (left as is)`); continue; }
  if (p.wrong) { console.log(`✗ ${p.topper} · ${p.subject} · ${p.folder} — ${p.wrong} (removed on --write)`); continue; }
  if (p.duplicate) { console.log(`≡ ${p.topper} · ${p.subject} · ${p.folder} — every PDF already a copy (removed on --write)`); for (const x of p.skipped) console.log(`    skip ${x}`); continue; }
  if (p.empty) { console.log(`∅ ${p.topper} · ${p.subject} · ${p.folder} — empty to a logged-out visitor${p.kind === 'folder' ? ' (removed on --write)' : ''}`); continue; }
  nNew += p.entries.length;
  console.log(`✓ ${p.topper} · ${p.subject} · ${p.entries.length} PDF${p.entries.length === 1 ? '' : 's'}`);
  for (const ne of p.entries) console.log(`    ${ne.note.padEnd(28)} ${ne.url}${ne.paper && ne.paper !== p.subject ? '  → ' + ne.paper : ''}${ne.topper !== p.topper ? '  → ' + ne.topper : ''}`);
  for (const s of p.skipped) console.log(`    skip ${s}`);
}
const empty = plan.filter((p) => p.empty).length, none = plan.filter((p) => !p.error && !p.empty && !p.wrong && !p.duplicate && !p.entries.length).length, wrong = plan.filter((p) => p.wrong).length, dup = plan.filter((p) => p.duplicate).length;
const skips = plan.reduce((a, p) => a + p.skipped.length, 0);
console.log(`\n${folders.length} folders: ${folders.length - nFail} listed, ${nFail} failed, ${empty} empty, ${wrong} wrong topper, ${dup} duplicate, ${none} with nothing new → ${nNew} new entries, ${skips} files skipped`);
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(plan, null, 2) + '\n');

if (!WRITE) { console.log('dry run — nothing written (add --write to replace the folder entries)'); process.exit(nFail ? 1 : 0); }

// A folder entry is replaced, in place, by its PDFs (or dropped if the folder is empty); a split folder's new PDFs
// go right after its last entry. A folder that failed to list, or a folder entry with nothing new, stays.
const at = new Map();
for (const p of plan) {
  if (p.error) continue;
  if (p.kind === 'folder' && (p.entries.length || p.empty || p.wrong || p.duplicate)) at.set(p.index, p.entries);
  if (p.kind === 'split' && p.entries.length) at.set(p.index, [doc.entries[p.index], ...p.entries]);
}
doc.entries = doc.entries.flatMap((e, i) => at.get(i) || [e]);
fs.writeFileSync(FILE, JSON.stringify(doc, null, 2) + '\n');
const dropped = plan.filter((p) => p.kind === 'folder' && (p.empty || p.wrong || p.duplicate) && !p.error).length;
console.log(`wrote ${path.relative(process.cwd(), FILE)}: ${nNew} PDF entries added, ${at.size - dropped} folders replaced or extended, ${dropped} empty, duplicate or wrong-topper folder entries removed`);
