#!/usr/bin/env node
/* PhotoStudio 轻量目录 / 最近文件单测 — pure Node.
 *
 * Run: node tests/test-catalog.mjs
 * Covers: image dimension parsing (PNG/JPEG/GIF/BMP/WebP/PSD), scanFolder
 *         (filtering, sorting, limit, recursive, include_raw/other), and
 *         RecentStore (dedupe, max, persistence, corrupt tolerance, remove/clear).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const C = require(path.join(appDir, 'catalog.js'));
const { PNG } = require('pngjs');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });

const checks = [];
let failed = 0;
function check(name, cond, detail = '') {
  const ok = Boolean(cond);
  if (!ok) failed++;
  checks.push({ name, ok, detail: ok ? '' : String(detail).slice(0, 400) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + String(detail).slice(0, 300)));
}
function makePng(w, h, c = [40, 90, 170]) {
  const png = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) { png.data[i * 4] = c[0]; png.data[i * 4 + 1] = c[1]; png.data[i * 4 + 2] = c[2]; png.data[i * 4 + 3] = 255; }
  return PNG.sync.write(png);
}
function makeJpegHeader(w, h) {
  const buf = Buffer.alloc(40);
  buf[0] = 0xff; buf[1] = 0xd8; // SOI
  buf[2] = 0xff; buf[3] = 0xe0; buf.writeUInt16BE(16, 4); // APP0
  buf[20] = 0xff; buf[21] = 0xc0; buf.writeUInt16BE(17, 22); // SOF0
  buf[24] = 8; buf.writeUInt16BE(h, 25); buf.writeUInt16BE(w, 27); buf[29] = 3;
  return buf;
}

/* ---------------- imageDimensions ---------------- */
const d1 = C.imageDimensions(makePng(40, 30));
check('PNG dimensions', d1.width === 40 && d1.height === 30 && d1.format === 'png', JSON.stringify(d1));
const d2 = C.imageDimensions(makeJpegHeader(32, 16));
check('JPEG dimensions from SOF0', d2.width === 32 && d2.height === 16 && d2.format === 'jpeg', JSON.stringify(d2));
const gif = Buffer.from('GIF89a', 'ascii'); const gifBuf = Buffer.alloc(10); gif.copy(gifBuf); gifBuf.writeUInt16LE(24, 6); gifBuf.writeUInt16LE(12, 8);
const d3 = C.imageDimensions(gifBuf);
check('GIF dimensions', d3.width === 24 && d3.height === 12 && d3.format === 'gif', JSON.stringify(d3));
const bmp = Buffer.alloc(30); bmp.write('BM', 0, 'ascii'); bmp.writeInt32LE(64, 18); bmp.writeInt32LE(48, 22);
const d4 = C.imageDimensions(bmp);
check('BMP dimensions', d4.width === 64 && d4.height === 48 && d4.format === 'bmp', JSON.stringify(d4));
const psd = Buffer.alloc(30); psd.write('8BPS', 0, 'ascii'); psd.writeUInt32BE(100, 14); psd.writeUInt32BE(200, 18);
const d5 = C.imageDimensions(psd);
check('PSD dimensions (height at 14, width at 18)', d5.width === 200 && d5.height === 100 && d5.format === 'psd', JSON.stringify(d5));
const webp = Buffer.alloc(40); webp.write('RIFF', 0, 'ascii'); webp.write('WEBP', 8, 'ascii'); webp.write('VP8X', 12, 'ascii'); webp.writeUIntLE(319, 24, 3); webp.writeUIntLE(239, 27, 3);
const d6 = C.imageDimensions(webp);
check('WebP VP8X dimensions', d6.width === 320 && d6.height === 240 && d6.format === 'webp', JSON.stringify(d6));
check('unknown bytes → null', C.imageDimensions(Buffer.from('not an image at all')) === null && C.imageDimensions(null) === null);
check('kindForExt classifies image/raw/other', C.kindForExt('.png') === 'image' && C.kindForExt('.CR3') === 'raw' && C.kindForExt('.psd') === 'other' && C.kindForExt('.txt') === null);

/* ---------------- scanFolder ---------------- */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-catalog-'));
fs.writeFileSync(path.join(dir, 'b.png'), makePng(40, 30));
fs.writeFileSync(path.join(dir, 'a.jpg'), makeJpegHeader(32, 16));
fs.writeFileSync(path.join(dir, 'note.txt'), 'hello');
fs.writeFileSync(path.join(dir, 'raw.dng'), Buffer.from('rawdata'));
fs.writeFileSync(path.join(dir, 'doc.psd'), psd);
fs.mkdirSync(path.join(dir, 'sub'));
fs.writeFileSync(path.join(dir, 'sub', 'c.png'), makePng(8, 6));
fs.mkdirSync(path.join(dir, 'sub', 'deep'));
fs.writeFileSync(path.join(dir, 'sub', 'deep', 'x.txt'), 'x');
fs.writeFileSync(path.join(dir, 'sub', 'deep', 'd.png'), makePng(4, 4));

const s1 = await C.scanFolder(dir);
check('scanFolder returns 2 images sorted by name', s1.ok && s1.count === 2 && s1.items.map((i) => i.name).join(',') === 'a.jpg,b.png', JSON.stringify(s1.items && s1.items.map((i) => i.name)));
check('scanFolder records dimensions + sizes', s1.items[0].width === 32 && s1.items[0].height === 16 && s1.items[0].format === 'jpeg' && s1.items[1].width === 40 && s1.items[1].height === 30 && s1.items[1].size > 0 && s1.items[1].kind === 'image');
check('scanFolder counts skipped non-images', s1.skipped >= 2 && s1.total_bytes > 0);
const s2 = await C.scanFolder(dir, { recursive: true });
check('recursive scan includes sub folder (2 levels)', s2.ok && s2.count === 4 && s2.items.some((i) => i.name === 'c.png' && i.width === 8) && s2.items.some((i) => i.name === 'd.png' && i.width === 4), JSON.stringify(s2.items && s2.items.map((i) => i.name)));
const s3 = await C.scanFolder(dir, { include_raw: true });
check('include_raw adds RAW files (dimensions null)', s3.count === 3 && s3.items.some((i) => i.kind === 'raw' && i.name === 'raw.dng' && i.width === null));
const s4 = await C.scanFolder(dir, { include_other: true });
check('include_other adds PSD with dimensions', s4.count === 3 && s4.items.some((i) => i.kind === 'other' && i.width === 200 && i.height === 100));
const s5 = await C.scanFolder(dir, { limit: 1 });
check('limit caps results + truncated flag', s5.count === 1 && s5.truncated === true);
const s6 = await C.scanFolder(path.join(dir, 'missing'));
check('missing folder returns ok:false', s6.ok === false && /找不到目录/.test(s6.error));
const s7 = await C.scanFolder(path.join(dir, 'note.txt'));
check('file path returns ok:false', s7.ok === false && /不是目录/.test(s7.error));

/* ---------------- RecentStore ---------------- */
const storeFile = path.join(dir, 'recent.json');
const store = new C.RecentStore(storeFile, 3);
check('empty store lists nothing', store.list().length === 0);
store.add(path.join(dir, 'a.jpg'));
store.add(path.join(dir, 'b.png'));
store.add(path.join(dir, 'a.jpg'));
check('add dedupes and puts newest first', store.list().map((x) => x.name).join(',') === 'a.jpg,b.png', JSON.stringify(store.list().map((x) => x.name)));
store.add(path.join(dir, 'sub', 'c.png'));
store.add(path.join(dir, 'raw.dng'));
check('max entries are enforced', store.list().length === 3 && store.list()[0].name === 'raw.dng' && !store.list().some((x) => x.name === 'b.png'), JSON.stringify(store.list().map((x) => x.name)));
check('entries record exists flag + size', store.list().find((x) => x.name === 'a.jpg').exists === true && typeof store.list()[0].size === 'number');
const store2 = new C.RecentStore(storeFile, 3);
check('store persists across instances', store2.list().map((x) => x.name).join(',') === store.list().map((x) => x.name).join(','));
store2.remove(path.join(dir, 'raw.dng'));
check('remove drops one entry', store2.list().length === 2 && !store2.list().some((x) => x.name === 'raw.dng'));
store2.clear();
check('clear empties the store', store2.list().length === 0 && JSON.parse(fs.readFileSync(storeFile, 'utf8')).items.length === 0);
fs.writeFileSync(storeFile, '{broken json');
const store3 = new C.RecentStore(storeFile, 3);
check('corrupt store file tolerated', store3.list().length === 0);
const missingEntry = new C.RecentStore(path.join(dir, 'missing.json'), 3);
missingEntry.add(path.join(dir, 'nope.png'));
check('non-existent file recorded with exists:false', missingEntry.list()[0].exists === false && missingEntry.list()[0].name === 'nope.png');
check('catalog tools defined', C.CATALOG_TOOLS.length === 2 && C.CATALOG_TOOLS[0].name === 'photo_scan_catalog' && C.CATALOG_TOOLS[1].name === 'photo_recent_files');

fs.rmSync(dir, { recursive: true, force: true });
const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
fs.writeFileSync(path.join(outDir, 'catalog-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
process.exitCode = summary.failed ? 1 : 0;
