#!/usr/bin/env node
/* PhotoStudio — 滤镜模块测试（app/filters.js）。
 *
 * 运行：node tests/test-filters.mjs   （在仓库根目录；Node 22+）
 * 覆盖：注册表完整性（分类 / 元数据 / list / get / resolve）、25 个滤镜逐一验证
 *       「100 强度真实改变像素」「0 强度 = 原图逐字节相等」「50 强度介于两者之间」
 *       「确定性（同进程重复 + 独立子进程）」「alpha 保留」「不修改输入」「强度越界钳制」
 *       「未知 id / 非法强度报错」、极小图边界（1×1、3×2）、若干滤镜的数学性质、
 *       `.cube` LUT 解析（1D/3D、DOMAIN、错误输入）、注册/解析/应用（三线性插值、
 *       强度混合、alpha、确定性）、移除/清空。
 * 产物：tests/out/filters/（input.png、<filter>.png、results.json）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const outDir = path.join(root, 'tests', 'out', 'filters');
fs.mkdirSync(outDir, { recursive: true });

const appRequire = createRequire(path.join(appDir, 'package.json'));
const { PNG } = appRequire('pngjs');
const F = appRequire('./filters.js');

/* ------------------------------------------------------------------ */
/* Test harness                                                        */
/* ------------------------------------------------------------------ */

const checks = [];
let failed = 0;

function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  if (!ok) failed++;
  checks.push({ name, ok, detail: ok ? '' : String(detail).slice(0, 800) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
  return ok;
}

function section(title) {
  console.log('\n== ' + title + ' ==');
}

function sha(data) {
  return crypto.createHash('sha256').update(Buffer.from(data.buffer, data.byteOffset, data.byteLength)).digest('hex');
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function maxDiff(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > m) m = d; }
  return m;
}

function diffStats(a, b) {
  let changed = 0, opaque = 0, maxDelta = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] === 0) continue;
    opaque++;
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (d > 0) changed++;
    if (d > maxDelta) maxDelta = d;
  }
  return { changed, opaque, maxDelta };
}

function writePng(img, file) {
  const png = new PNG({ width: img.width, height: img.height });
  Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength).copy(png.data);
  fs.writeFileSync(file, PNG.sync.write(png));
}

/* ------------------------------------------------------------------ */
/* Synthetic test image: gradient + coloured shapes + alpha regions    */
/* ------------------------------------------------------------------ */

function makeTestImage(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let r = Math.round(30 + 200 * x / Math.max(1, w - 1));
      let g = Math.round(40 + 180 * y / Math.max(1, h - 1));
      let b = Math.round(120 + 100 * Math.sin((x + y) / 9));
      let a = 255;
      if (x >= 6 && x < 26 && y >= 6 && y < 26) { r = 220; g = 40; b = 40; }                     // red square
      const dx = x - 52, dy = y - 22;
      if (dx * dx + dy * dy <= 144) { r = 40; g = 200; b = 70; }                                // green disc
      if (y >= 34 && y < 58 && x >= 30 && x < 30 + (y - 34) * 1.6) { r = 40; g = 70; b = 220; } // blue wedge
      if (x >= 66 && x < 90 && y >= 8 && y < 14) { r = 250; g = 250; b = 250; }                 // white bar
      if (x >= 66 && x < 90 && y >= 44 && y < 50) { r = 8; g = 8; b = 10; }                     // black bar
      if (x < 3 && y >= 40) { r = 0; g = 0; b = 0; a = 0; }                                     // fully transparent stripe
      if (x >= 78 && x < 92 && y >= 22 && y < 40) { a = 128; }                                  // semi-transparent block
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
    }
  }
  return { data, width: w, height: h };
}

/* ------------------------------------------------------------------ */
/* 1. Registry                                                         */
/* ------------------------------------------------------------------ */

section('registry');
const all = F.list();
const catIds = F.CATEGORIES.map((c) => c.id);
check('module exposes the expected API', typeof F.applyToImageData === 'function' && typeof F.applyToCanvas === 'function' && typeof F.list === 'function' && typeof F.get === 'function' && typeof F.resolve === 'function' && typeof F.VERSION === 'string');
check('at least 16 filters are registered (has ' + all.length + ')', all.length >= 16);
check('at least 5 categories are registered', F.CATEGORIES.length >= 5 && F.CATEGORIES.every((c) => c.id && c.name));
check('filter ids are unique', new Set(all.map((f) => f.id)).size === all.length);
check('every filter has complete metadata', all.every((f) => f.id && /^[a-z0-9-]+$/.test(f.id) && f.name && f.en && f.description && catIds.includes(f.category) && f.category_name && Number.isFinite(f.default_intensity) && f.default_intensity >= 1 && f.default_intensity <= 100), JSON.stringify(all.find((f) => !(f.name && f.en && f.description && catIds.includes(f.category)))));
check('every category has at least 2 filters', catIds.every((c) => all.filter((f) => f.category === c).length >= 2), catIds.map((c) => c + ':' + all.filter((f) => f.category === c).length).join(' '));
const requiredIds = ['vintage', 'sepia', 'noir', 'fade', 'film', 'lomo', 'polaroid', 'warm', 'cool', 'vivid', 'teal-orange', 'cyberpunk', 'sketch', 'comic', 'oil', 'posterize', 'halftone', 'emboss', 'pixelate', 'mosaic', 'vignette', 'grain', 'soft-focus', 'sharpen', 'negative'];
check('all documented filter ids exist', requiredIds.every((id) => F.get(id)), requiredIds.filter((id) => !F.get(id)).join(','));
check('get() returns metadata by id and null for unknown', F.get('vintage').name === '复古' && F.get('nope') === null && F.get('__proto__') === null);
check('list() returns fresh copies (mutation does not leak)', (() => { const a = F.list(); a[0].name = 'X'; a.push({}); return F.list()[0].name !== 'X' && F.list().length === all.length; })());
check('resolve() accepts id, Chinese name, English name and loose spellings', F.resolve('vintage') === 'vintage' && F.resolve('复古') === 'vintage' && F.resolve('Vintage') === 'vintage' && F.resolve('Teal & Orange') === 'teal-orange' && F.resolve('teal orange') === 'teal-orange' && F.resolve('LOMO') === 'lomo' && F.resolve('像素化') === 'pixelate' && F.resolve('definitely-not-a-filter') === null && F.resolve('') === null && F.resolve(null) === null);
check('every filter resolves to itself by name and by en', all.every((f) => F.resolve(f.name) === f.id && F.resolve(f.en) === f.id));

/* ------------------------------------------------------------------ */
/* 2. Per-filter behaviour on a synthetic image                        */
/* ------------------------------------------------------------------ */

section('per-filter behaviour (96×64 synthetic image)');
const base = makeTestImage(96, 64);
const baseCopy = new Uint8ClampedArray(base.data);
writePng(base, path.join(outDir, 'input.png'));
const hashes = {};
const stats = {};
let allChanged = true, allZeroExact = true, allDeterministic = true, allAlphaOk = true, allNoMutate = true, allMidBetween = true;

for (const f of all) {
  const full = F.applyToImageData(base, f.id, 100);
  const zero = F.applyToImageData(base, f.id, 0);
  const half = F.applyToImageData(base, f.id, 50);
  const again = F.applyToImageData(base, f.id, 100);
  const st = diffStats(base.data, full.data);
  stats[f.id] = { changed: st.changed, opaque: st.opaque, maxDelta: st.maxDelta };
  hashes[f.id] = sha(full.data);

  // (a) 100 → really changes pixels, same dimensions, new buffer
  const changedOk = full.width === base.width && full.height === base.height && full.data.length === base.data.length && full.data !== base.data && st.changed >= Math.max(10, Math.floor(st.opaque * 0.05)) && st.maxDelta >= 4;
  if (!changedOk) { allChanged = false; check(`[${f.id}] intensity 100 changes pixels`, false, JSON.stringify(st)); }
  // (b) 0 → byte-identical to source
  const zeroOk = bytesEqual(zero.data, base.data) && zero.data !== base.data;
  if (!zeroOk) { allZeroExact = false; check(`[${f.id}] intensity 0 is an exact copy`, false, 'maxDiff=' + maxDiff(zero.data, base.data)); }
  // (c) deterministic
  const detOk = bytesEqual(full.data, again.data);
  if (!detOk) { allDeterministic = false; check(`[${f.id}] repeated runs are byte-identical`, false, 'hashes differ'); }
  // (d) alpha: every filter keeps the source alpha channel exactly (transparent stays 0, opaque stays 255)
  let alphaOk = true;
  for (let i = 0; i < base.data.length; i += 4) {
    if (base.data[i + 3] !== full.data[i + 3]) { alphaOk = false; break; }
  }
  if (!alphaOk) { allAlphaOk = false; check(`[${f.id}] alpha channel is preserved`, false, 'alpha mismatch'); }
  // (e) source buffer is never mutated
  if (!bytesEqual(base.data, baseCopy)) { allNoMutate = false; check(`[${f.id}] source data is not mutated`, false, 'input changed'); }
  // (f) 50 → strictly between source and full effect, per channel, and differs from the source
  let midOk = true, midChanged = 0;
  for (let i = 0; i < base.data.length; i += 4) {
    if (base.data[i + 3] === 0) continue;
    for (let k = 0; k < 3; k++) {
      const s = base.data[i + k], h = half.data[i + k], e = full.data[i + k];
      const lo = Math.min(s, e) - 1, hi = Math.max(s, e) + 1;
      if (h < lo || h > hi) { midOk = false; break; }
    }
    if (!midOk) break;
    if (half.data[i] !== base.data[i] || half.data[i + 1] !== base.data[i + 1] || half.data[i + 2] !== base.data[i + 2]) midChanged++;
  }
  if (!midOk || midChanged < Math.max(5, Math.floor(st.opaque * 0.03))) { allMidBetween = false; check(`[${f.id}] intensity 50 blends between source and full effect`, false, `midOk=${midOk} midChanged=${midChanged}`); }

  writePng(full, path.join(outDir, f.id + '.png'));
}
check('every filter changes pixels at intensity 100 (≥5% of opaque pixels, max delta ≥ 4)', allChanged, JSON.stringify(Object.entries(stats).filter(([, s]) => s.changed < 5)));
check('every filter at intensity 0 returns an exact copy of the source', allZeroExact);
check('every filter is deterministic across repeated calls', allDeterministic);
check('every filter preserves the alpha channel exactly', allAlphaOk);
check('no filter mutates the input buffer', allNoMutate);
check('every filter at intensity 50 blends between source and full effect', allMidBetween);

/* ------------------------------------------------------------------ */
/* 3. Intensity clamping, defaults, error handling                     */
/* ------------------------------------------------------------------ */

section('intensity handling & errors');
const ref100 = F.applyToImageData(base, 'vintage', 100);
check('intensity defaults to 100 when omitted', bytesEqual(F.applyToImageData(base, 'vintage').data, ref100.data) && bytesEqual(F.applyToImageData(base, 'vintage', null).data, ref100.data));
check('intensity above 100 is clamped to 100', bytesEqual(F.applyToImageData(base, 'vintage', 250).data, ref100.data));
check('negative intensity is clamped to 0', bytesEqual(F.applyToImageData(base, 'vintage', -40).data, base.data));
check('numeric strings are accepted', bytesEqual(F.applyToImageData(base, 'vintage', '100').data, ref100.data));
check('NaN / non-numeric intensity throws', (() => { try { F.applyToImageData(base, 'vintage', 'abc'); return false; } catch (e) { return /强度/.test(e.message); } })() && (() => { try { F.applyToImageData(base, 'vintage', NaN); return false; } catch (e) { return /强度/.test(e.message); } })());
check('unknown filter id throws with the available ids listed', (() => { try { F.applyToImageData(base, 'sparkle-9000', 100); return false; } catch (e) { return /未知滤镜/.test(e.message) && /vintage/.test(e.message); } })());
check('malformed image data throws', (() => { try { F.applyToImageData({ data: new Uint8ClampedArray(3), width: 4, height: 4 }, 'vintage', 100); return false; } catch (e) { return /长度/.test(e.message); } })() && (() => { try { F.applyToImageData(null, 'vintage', 100); return false; } catch (e) { return /需要/.test(e.message); } })());
check('applyToCanvas reports a clear error outside the browser', (() => { try { F.applyToCanvas({ width: 1, height: 1 }, 'vintage', 100); return false; } catch (e) { return /浏览器/.test(e.message); } })());

/* ------------------------------------------------------------------ */
/* 4. Cross-process determinism                                        */
/* ------------------------------------------------------------------ */

section('cross-process determinism');
const probe = ['film', 'grain', 'oil', 'halftone', 'vintage'];
const childScript = `
  const F = require(${JSON.stringify(path.join(appDir, 'filters.js'))});
  const crypto = require('crypto');
  const w = 96, h = 64, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    data[i] = (x * 255 / (w - 1)) | 0; data[i + 1] = (y * 255 / (h - 1)) | 0; data[i + 2] = ((x + y) * 2) & 255; data[i + 3] = 255;
  }
  const out = {};
  for (const id of ${JSON.stringify(probe)}) {
    const r = F.applyToImageData({ data, width: w, height: h }, id, 100);
    out[id] = crypto.createHash('sha256').update(Buffer.from(r.data.buffer)).digest('hex');
  }
  process.stdout.write(JSON.stringify(out));
`;
const childHashes = JSON.parse(execFileSync(process.execPath, ['-e', childScript], { encoding: 'utf8' }));
// same synthetic gradient in-process
const grad = new Uint8ClampedArray(96 * 64 * 4);
for (let y = 0; y < 64; y++) for (let x = 0; x < 96; x++) {
  const i = (y * 96 + x) * 4;
  grad[i] = (x * 255 / 95) | 0; grad[i + 1] = (y * 255 / 63) | 0; grad[i + 2] = ((x + y) * 2) & 255; grad[i + 3] = 255;
}
check('results are identical in a fresh Node process (no hidden state)', probe.every((id) => sha(F.applyToImageData({ data: grad, width: 96, height: 64 }, id, 100).data) === childHashes[id]), JSON.stringify(childHashes));

/* ------------------------------------------------------------------ */
/* 5. Tiny-image edge cases                                            */
/* ------------------------------------------------------------------ */

section('edge cases: tiny images');
let tinyOk = true, tinyDetail = '';
for (const [w, h] of [[1, 1], [3, 2], [2, 9]]) {
  const img = makeTestImage(w, h);
  for (const f of all) {
    try {
      const out = F.applyToImageData(img, f.id, 100);
      if (out.width !== w || out.height !== h || out.data.length !== w * h * 4) { tinyOk = false; tinyDetail = `${f.id} @ ${w}x${h} wrong size`; break; }
      for (let i = 0; i < out.data.length; i++) if (!Number.isFinite(out.data[i])) { tinyOk = false; tinyDetail = `${f.id} @ ${w}x${h} non-finite`; break; }
      if (!bytesEqual(F.applyToImageData(img, f.id, 0).data, img.data)) { tinyOk = false; tinyDetail = `${f.id} @ ${w}x${h} intensity 0 mismatch`; break; }
    } catch (e) { tinyOk = false; tinyDetail = `${f.id} @ ${w}x${h}: ${e.message}`; break; }
  }
  if (!tinyOk) break;
}
check('all filters handle 1×1, 3×2 and 2×9 images without throwing', tinyOk, tinyDetail);

// fully transparent image stays fully transparent
const blank = { data: new Uint8ClampedArray(16 * 16 * 4), width: 16, height: 16 };
check('a fully transparent image stays transparent for every filter', all.every((f) => { const o = F.applyToImageData(blank, f.id, 100); for (let i = 3; i < o.data.length; i += 4) if (o.data[i] !== 0) return false; return true; }));

/* ------------------------------------------------------------------ */
/* 6. Mathematical sanity checks for selected filters                  */
/* ------------------------------------------------------------------ */

section('filter sanity properties');
function px(img, x, y) { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]]; }
const solid = (r, g, b) => { const d = new Uint8ClampedArray(8 * 8 * 4); for (let i = 0; i < d.length; i += 4) { d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; } return { data: d, width: 8, height: 8 }; };

// negative: exactly 255 - v
const neg = F.applyToImageData(solid(10, 120, 250), 'negative', 100);
check('negative inverts RGB exactly (255 - v)', px(neg, 4, 4)[0] === 245 && px(neg, 4, 4)[1] === 135 && px(neg, 4, 4)[2] === 5);
// negative at 50%: halfway between the source and the inverse
const negHalf = F.applyToImageData(solid(10, 120, 250), 'negative', 50);
check('negative at 50% lands halfway (≈127.5 on every channel)', Math.abs(px(negHalf, 4, 4)[0] - 127.5) <= 1 && Math.abs(px(negHalf, 4, 4)[1] - 127.5) <= 1 && Math.abs(px(negHalf, 4, 4)[2] - 127.5) <= 1, JSON.stringify(px(negHalf, 4, 4)));
// noir: r === g === b
const noir = F.applyToImageData(base, 'noir', 100);
check('noir output is neutral gray (r === g === b)', (() => { for (let i = 0; i < noir.data.length; i += 4) { if (noir.data[i + 3] === 0) continue; if (noir.data[i] !== noir.data[i + 1] || noir.data[i + 1] !== noir.data[i + 2]) return false; } return true; })());
// sepia: warm ordering r >= g >= b for neutral input
const sep = F.applyToImageData(solid(128, 128, 128), 'sepia', 100);
check('sepia turns neutral gray warm (r ≥ g ≥ b)', px(sep, 4, 4)[0] >= px(sep, 4, 4)[1] && px(sep, 4, 4)[1] >= px(sep, 4, 4)[2] && px(sep, 4, 4)[0] > px(sep, 4, 4)[2]);
// posterize: 5 levels per channel
const post = F.applyToImageData(base, 'posterize', 100);
const levels = new Set([0, 64, 128, 191, 255]);
check('posterize quantises each channel to 5 levels', (() => { for (let i = 0; i < post.data.length; i += 4) { if (post.data[i + 3] === 0) continue; if (!levels.has(post.data[i]) || !levels.has(post.data[i + 1]) || !levels.has(post.data[i + 2])) return false; } return true; })());
// pixelate: blocks uniform
const pix = F.applyToImageData(base, 'pixelate', 100);
check('pixelate produces uniform 4×4 blocks on a 96×64 image (RGB)', (() => { const blk = Math.max(4, Math.min(64, Math.round(Math.min(96, 64) * 0.035))); for (let y = 0; y < 64; y++) for (let x = 0; x < 96; x++) { const i = (y * 96 + x) * 4; const j = (Math.floor(y / blk) * blk * 96 + Math.floor(x / blk) * blk) * 4; if (pix.data[i] !== pix.data[j] || pix.data[i + 1] !== pix.data[j + 1] || pix.data[i + 2] !== pix.data[j + 2]) return false; } return true; })());
// mosaic: bigger blocks than pixelate → fewer distinct values
const mosaic = F.applyToImageData(base, 'mosaic', 100);
const distinct = (img) => { const s = new Set(); for (let i = 0; i < img.data.length; i += 4) s.add((img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2]); return s.size; };
check('mosaic blocks are larger than pixelate blocks', distinct(mosaic) < distinct(pix));
// vignette: centre brighter than corners
const vig = F.applyToImageData(solid(200, 200, 200), 'vignette', 100);
check('vignette darkens corners more than the centre', px(vig, 0, 0)[0] < px(vig, 4, 4)[0] - 40 && px(vig, 4, 4)[0] === 200);
// grain: leaves flat colour mostly intact on average, deterministic per pixel, changes neighbours
const gr = F.applyToImageData(solid(128, 128, 128), 'grain', 100);
check('grain adds noise to flat colour (deterministic, mean ≈ source)', (() => { let sum = 0, changed = 0; for (let i = 0; i < gr.data.length; i += 4) { sum += gr.data[i]; if (gr.data[i] !== 128) changed++; } const mean = sum / (gr.data.length / 4); return changed > 40 && Math.abs(mean - 128) < 6; })());
// sketch: mostly bright paper with dark edges on the shapes image
const sk = F.applyToImageData(base, 'sketch', 100);
let skBright = 0, skTotal = 0;
for (let i = 0; i < sk.data.length; i += 4) { if (sk.data[i + 3] === 0) continue; skTotal++; if (sk.data[i] > 200) skBright++; }
check('sketch renders bright paper with darker edges', skBright / skTotal > 0.5 && skBright / skTotal < 1);
// emboss: flat areas become neutral ~128
const emb = F.applyToImageData(solid(90, 150, 220), 'emboss', 100);
check('emboss turns flat colour into neutral relief (~128)', Math.abs(px(emb, 4, 4)[0] - 134) <= 2 && Math.abs(px(emb, 4, 4)[1] - 130) <= 2 && Math.abs(px(emb, 4, 4)[2] - 120) <= 2);
// warm: red rises, blue falls on neutral gray
const wm = F.applyToImageData(solid(128, 128, 128), 'warm', 100);
check('warm shifts neutral gray towards red and away from blue', px(wm, 4, 4)[0] > 128 && px(wm, 4, 4)[2] < 128);
// cool: blue rises, red falls
const cl = F.applyToImageData(solid(128, 128, 128), 'cool', 100);
check('cool shifts neutral gray towards blue and away from red', px(cl, 4, 4)[2] > 128 && px(cl, 4, 4)[0] < 128);
// vivid: increases channel spread
const vd = F.applyToImageData(solid(150, 100, 80), 'vivid', 100);
check('vivid increases saturation (channel spread grows)', (px(vd, 4, 4)[0] - px(vd, 4, 4)[2]) > (150 - 80));
// sharpen: increases local contrast on edges (variance grows)
const variance = (img) => { let s = 0, s2 = 0, n = 0; for (let i = 0; i < img.data.length; i += 4) { if (img.data[i + 3] === 0) continue; const l = 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]; s += l; s2 += l * l; n++; } return s2 / n - (s / n) ** 2; };
check('sharpen increases local contrast (luminance variance)', variance(F.applyToImageData(base, 'sharpen', 100)) > variance(base));
check('soft-focus reduces high-frequency contrast (luminance variance)', variance(F.applyToImageData(base, 'soft-focus', 100)) < variance(base));
// halftone: two-tone paper/ink structure → fewer unique colours than the source, many bright paper pixels
const ht = F.applyToImageData(base, 'halftone', 100);
let htBright = 0, htTotal = 0;
for (let i = 0; i < ht.data.length; i += 4) { if (ht.data[i + 3] === 0) continue; htTotal++; if (ht.data[i] > 220 && ht.data[i + 1] > 220) htBright++; }
check('halftone produces paper and ink dots', htBright > htTotal * 0.15 && htBright < htTotal * 0.98);
// oil: output is a blend of neighbouring source colours (every channel within source range)
const oilOut = F.applyToImageData(base, 'oil', 100);
check('oil keeps colours inside the source range', (() => { let mn = 255, mx = 0; for (let i = 0; i < base.data.length; i += 4) { if (base.data[i + 3] === 0) continue; for (let k = 0; k < 3; k++) { mn = Math.min(mn, base.data[i + k]); mx = Math.max(mx, base.data[i + k]); } } for (let i = 0; i < oilOut.data.length; i += 4) { if (oilOut.data[i + 3] === 0) continue; for (let k = 0; k < 3; k++) { if (oilOut.data[i + k] < mn - 1 || oilOut.data[i + k] > mx + 1) return false; } } return true; })());
check('oil is marked heavy (UI preview throttles it)', F.get('oil').heavy === true && all.filter((f) => f.heavy).length === 1);

/* ------------------------------------------------------------------ */
/* 7. PNG round-trip: every filter output decodes as a valid PNG       */
/* ------------------------------------------------------------------ */

section('png artefacts');
let pngOk = true, pngDetail = '';
for (const f of all) {
  try {
    const buf = fs.readFileSync(path.join(outDir, f.id + '.png'));
    const dec = PNG.sync.read(buf);
    if (dec.width !== base.width || dec.height !== base.height) { pngOk = false; pngDetail = f.id + ' size'; break; }
  } catch (e) { pngOk = false; pngDetail = f.id + ': ' + e.message; break; }
}
check('all 25 filter outputs were written to tests/out/filters/*.png and decode back', pngOk, pngDetail);
check('input.png decodes to the synthetic source', (() => { const dec = PNG.sync.read(fs.readFileSync(path.join(outDir, 'input.png'))); return dec.width === 96 && dec.height === 64 && dec.data[0] === base.data[0] && dec.data[1] === base.data[1] && dec.data[2] === base.data[2]; })());

/* ------------------------------------------------------------------ */
/* 8. Imported .cube LUTs (1D / 3D)                                    */
/* ------------------------------------------------------------------ */

section('.cube LUT parsing / registry / application');
function cube3d(n, fn, header = '') {
  let s = header + 'LUT_3D_SIZE ' + n + '\n';
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const v = fn(r / (n - 1), g / (n - 1), b / (n - 1));
    s += v[0] + ' ' + v[1] + ' ' + v[2] + '\n';
  }
  return s;
}
function cube1d(rows, header = '') {
  return header + rows.map((v) => v.join(' ')).join('\n') + '\n';
}
const throwsRe = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

const id3 = cube3d(3, (r, g, b) => [r, g, b], '# identity 3D\nTITLE "Identity 3"\n');
const p3 = F.parseCube(id3);
check('parseCube reads a 3D LUT (TITLE, size, defaults)', p3.type === '3d' && p3.size === 3 && p3.title === 'Identity 3' && p3.data.length === 27 * 3 && p3.domainMin.join() === '0,0,0' && p3.domainMax.join() === '1,1,1');
const p1 = F.parseCube('TITLE "Swap 1D"\nLUT_1D_SIZE 4\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n0 0 0\n0.25 0.5 0.75\n0.5 0.5 0.5\n1 1 1\n');
check('parseCube reads a 1D LUT with DOMAIN lines', p1.type === '1d' && p1.size === 4 && p1.data.length === 12 && p1.title === 'Swap 1D');
const pRange = F.parseCube('LUT_3D_INPUT_RANGE 0 0.5\n' + cube3d(2, (r, g, b) => [r, g, b]));
check('LUT_3D_INPUT_RANGE sets DOMAIN_MIN/MAX', pRange.domainMin.join() === '0,0,0' && pRange.domainMax.join() === '0.5,0.5,0.5');

check('parseCube rejects empty text', throwsRe(() => F.parseCube('   \n# only a comment\n'), /为空/));
check('parseCube rejects a missing size', throwsRe(() => F.parseCube('0 0 0\n1 1 1\n'), /缺少 LUT_3D_SIZE/));
check('parseCube rejects invalid sizes', throwsRe(() => F.parseCube('LUT_3D_SIZE 1\n0 0 0\n'), /2\.\.129/) && throwsRe(() => F.parseCube('LUT_3D_SIZE 200\n0 0 0\n'), /2\.\.129/) && throwsRe(() => F.parseCube('LUT_1D_SIZE 1\n0 0 0\n'), /2\.\.65536/));
check('parseCube rejects duplicate size declarations', throwsRe(() => F.parseCube('LUT_3D_SIZE 2\n' + cube3d(2, (r, g, b) => [r, g, b])), /只能声明一次/));
check('parseCube rejects a wrong data row count', throwsRe(() => F.parseCube('LUT_3D_SIZE 2\n0 0 0\n1 1 1\n'), /行数不匹配：需要 8 行，实际 2 行/));
check('parseCube rejects non-numeric and short data rows', throwsRe(() => F.parseCube('LUT_1D_SIZE 2\n0 0 abc\n1 1 1\n'), /无效的数字/) && throwsRe(() => F.parseCube('LUT_1D_SIZE 2\n0 0\n1 1 1\n'), /3 个数字/));
check('parseCube rejects unknown directives and bad domains', throwsRe(() => F.parseCube('LUT_1D_SIZE 2\nFOO 1\n0 0 0\n1 1 1\n'), /无法识别的/) && throwsRe(() => F.parseCube('LUT_1D_SIZE 2\nDOMAIN_MIN 1 1 1\nDOMAIN_MAX 0 0 0\n0 0 0\n1 1 1\n'), /DOMAIN_MAX/) && throwsRe(() => F.parseCube('LUT_1D_SIZE 2\nLUT_1D_INPUT_RANGE 1 0\n0 0 0\n1 1 1\n'), /上限必须大于下限/));

const idInfo = F.registerLut({ name: 'Identity 3D', cube: id3 });
check('registerLut returns public metadata without pixel data', idInfo.id === 'lut:identity-3d' && idInfo.imported === true && idInfo.category === 'lut' && idInfo.category_name === 'LUT' && idInfo.heavy === true && idInfo.default_intensity === 100 && idInfo.lut.type === '3d' && idInfo.lut.size === 3 && idInfo.lut.title === 'Identity 3' && !('data' in idInfo) && !('fn' in idInfo) && !('lut' in idInfo && idInfo.lut.data), JSON.stringify(idInfo));
check('list() includes imported LUTs while FILTERS/CATEGORIES stay built-in', F.list().length === all.length + 1 && F.FILTERS.length === all.length && F.CATEGORIES.length === 5 && F.listLuts().length === 1 && F.list().some((f) => f.id === 'lut:identity-3d'));
check('get()/resolve() find imported LUTs by id, slug and name', F.get('lut:identity-3d').name === 'Identity 3D' && F.get('lut:identity-3d').imported === true && F.get('Identity 3D').id === 'lut:identity-3d' && F.resolve('lut:identity-3d') === 'lut:identity-3d' && F.resolve('Identity 3D') === 'lut:identity-3d' && F.resolve('LUT:Identity-3D') === 'lut:identity-3d' && F.resolveLutId('identity 3d') === 'lut:identity-3d' && F.resolveLutId('nope') === null);

const id3Out = F.applyToImageData(base, 'lut:identity-3d', 100);
check('3D identity LUT (size 3) reproduces the source exactly', bytesEqual(id3Out.data, base.data) && id3Out.data !== base.data);
const id2 = F.registerLut({ name: 'Identity 2D', cube: cube3d(2, (r, g, b) => [r, g, b]) });
check('3D identity LUT (size 2) reproduces the source exactly', bytesEqual(F.applyToImageData(base, id2.id, 100).data, base.data));

const swap = F.registerLut({ name: 'Channel Swap', cube: cube3d(2, (r, g, b) => [b, r, g]) });
const swapOut = F.applyToImageData(base, swap.id, 100);
check('3D LUT maps channels as specified (r,g,b → b,r,g)', (() => { for (let i = 0; i < base.data.length; i += 4) { if (base.data[i + 3] === 0) continue; if (swapOut.data[i] !== base.data[i + 2] || swapOut.data[i + 1] !== base.data[i] || swapOut.data[i + 2] !== base.data[i + 1]) return false; } return true; })());

const red = F.registerLut({ name: 'Solid Red', cube: cube3d(2, () => [1, 0, 0]) });
const redOut = F.applyToImageData(base, red.id, 100);
check('constant LUT paints every opaque pixel (alpha preserved)', (() => { for (let i = 0; i < redOut.data.length; i += 4) { if (base.data[i + 3] === 0) continue; if (redOut.data[i] !== 255 || redOut.data[i + 1] !== 0 || redOut.data[i + 2] !== 0 || redOut.data[i + 3] !== base.data[i + 3]) return false; } return true; })());

const clampLut = F.registerLut({ name: 'Clamp Test', cube: cube3d(2, () => [-1, 2, 0.5]) });
const clampPx = px(F.applyToImageData(solid(10, 20, 30), clampLut.id, 100), 2, 2);
check('LUT outputs are clamped to 0..1 (→ 0..255)', clampPx[0] === 0 && clampPx[1] === 255 && clampPx[2] === 128 && clampPx[3] === 255, JSON.stringify(clampPx));

// 3D trilinear interpolation: a non-linear function sampled at size 2 still interpolates smoothly.
const lin = F.registerLut({ name: 'Scale Half', cube: cube3d(2, (r, g, b) => [r * 0.5, g * 0.5, b * 0.5]) });
const linPx = px(F.applyToImageData(solid(200, 100, 50), lin.id, 100), 1, 1);
check('3D LUT interpolation scales channels (200,100,50 → 100,50,25)', linPx[0] === 100 && linPx[1] === 50 && linPx[2] === 25, JSON.stringify(linPx));

const inv1d = F.registerLut({ name: 'Invert 1D', cube: cube1d([[1, 1, 1], [0, 0, 0]], 'LUT_1D_SIZE 2\n') });
const invOut = F.applyToImageData(base, inv1d.id, 100);
check('1D LUT inverts RGB exactly (255 - v) and keeps alpha', (() => { for (let i = 0; i < base.data.length; i += 4) { if (invOut.data[i + 3] !== base.data[i + 3]) return false; if (base.data[i + 3] === 0) continue; if (invOut.data[i] !== 255 - base.data[i] || invOut.data[i + 1] !== 255 - base.data[i + 1] || invOut.data[i + 2] !== 255 - base.data[i + 2]) return false; } return true; })());
const mid1d = F.registerLut({ name: 'Mid 1D', cube: cube1d([[0, 0, 0], [0.5, 0.5, 0.5], [1, 1, 1]], 'LUT_1D_SIZE 3\n') });
const midPx = px(F.applyToImageData(solid(64, 128, 192), mid1d.id, 100), 1, 1);
check('1D LUT linearly interpolates between entries', midPx[0] === 64 && midPx[1] === 128 && midPx[2] === 192, JSON.stringify(midPx));

const dom = F.registerLut({ name: 'Domain Half', cube: 'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 0.5 0.5 0.5\n' + cube3d(2, (r, g, b) => [r, g, b]) });
const domPx = px(F.applyToImageData(solid(64, 255, 128), dom.id, 100), 1, 1);
check('DOMAIN_MIN/MAX remap and clamp input values', domPx[0] === 128 && domPx[1] === 255 && domPx[2] === 255, JSON.stringify(domPx));

// intensity blending + alpha + immutability + determinism
const srcSnap = new Uint8ClampedArray(base.data);
const swapHalf = F.applyToImageData(base, swap.id, 50);
const swapFull = F.applyToImageData(base, swap.id, 100);
let lutMidOk = true;
for (let i = 0; i < base.data.length; i += 4) {
  if (base.data[i + 3] === 0) continue;
  for (let k = 0; k < 3; k++) {
    const s = base.data[i + k], h = swapHalf.data[i + k], e = swapFull.data[i + k];
    if (h < Math.min(s, e) - 1 || h > Math.max(s, e) + 1) lutMidOk = false;
  }
}
check('LUT intensity 50 blends between source and full effect', lutMidOk && !bytesEqual(swapHalf.data, base.data) && !bytesEqual(swapHalf.data, swapFull.data));
check('LUT intensity 0 returns an exact copy', bytesEqual(F.applyToImageData(base, swap.id, 0).data, base.data));
check('LUT application is deterministic and never mutates the input', bytesEqual(F.applyToImageData(base, swap.id, 100).data, swapFull.data) && bytesEqual(base.data, srcSnap));

// tiny image + unknown LUT errors
const tinyLut = F.applyToImageData({ data: new Uint8ClampedArray([10, 20, 30, 255]), width: 1, height: 1 }, swap.id, 100);
check('LUT works on a 1×1 image', tinyLut.data[0] === 30 && tinyLut.data[1] === 10 && tinyLut.data[2] === 20 && tinyLut.data[3] === 255);
check('unknown LUT id throws and lists imported LUT ids', throwsRe(() => F.applyToImageData(base, 'lut:missing', 100), /未知滤镜.*lut:identity-3d/));

// naming / slug / replacement / removal
const cn = F.registerLut({ name: '暖色电影', cube: cube3d(2, (r, g, b) => [r, g, b]) });
check('non-ASCII LUT names get a stable hashed id and resolve by name', /^lut:lut-[a-z0-9]{1,6}$/.test(cn.id) && F.resolve('暖色电影') === cn.id && F.get(cn.id).name === '暖色电影' && F.get(cn.id).en === 'LUT', JSON.stringify(cn));
const titled = F.registerLut({ cube: cube3d(2, (r, g, b) => [r, g, b], 'TITLE "From Title"\n') });
check('registerLut falls back to TITLE when no name is given', titled.name === 'From Title' && titled.id === 'lut:from-title');
const countBefore = F.listLuts().length;
F.registerLut({ name: 'Channel Swap', cube: cube3d(2, (r, g, b) => [r, r, r]) });
check('registerLut replaces an existing LUT with the same name', F.listLuts().length === countBefore && px(F.applyToImageData(solid(10, 20, 30), 'lut:channel-swap', 100), 1, 1)[2] === 10);
const removed = F.unregisterLut('Channel Swap');
check('unregisterLut removes by name and returns its metadata', removed && removed.id === 'lut:channel-swap' && F.get('lut:channel-swap') === null && F.resolve('Channel Swap') === null && !F.list().some((f) => f.id === 'lut:channel-swap'));
check('unregisterLut on an unknown LUT returns null', F.unregisterLut('nope') === null && F.unregisterLut(null) === null);
F.clearLuts();
check('clearLuts empties the imported library only', F.listLuts().length === 0 && F.list().length === all.length && F.get('vintage').name === '复古');

// long names: readable prefix + hash so two long names never collapse into one slug
const slugA = F.lutSlug('Cine_2025_TealOrange_Grade_Camera_Version_A');
const slugB = F.lutSlug('Cine_2025_TealOrange_Grade_Camera_Version_B');
check('lutSlug keeps long names distinct (readable prefix + hash, at most 40 chars)', slugA !== slugB && slugA.length <= 40 && slugB.length <= 40 && slugA.startsWith('cine-2025-tealorange-grade-camera-') && slugB.startsWith('cine-2025-tealorange-grade-camera-') && F.lutSlug(slugA) === slugA && F.lutSlug(slugB) === slugB && F.lutSlug('Identity 3D') === 'identity-3d', JSON.stringify({ slugA, slugB }));

// metadata-only stubs + lazy loader
const lazyInfo = F.registerLutStub({ id: 'lazy-e2e', name: 'Lazy E2E', type: '3d', size: 2 });
check('registerLutStub lists metadata without loading pixel data', lazyInfo.id === 'lut:lazy-e2e' && lazyInfo.imported === true && lazyInfo.lut.type === '3d' && lazyInfo.lut.size === 2 && F.isLutLoaded('lut:lazy-e2e') === false && F.list().some((f) => f.id === 'lut:lazy-e2e'), JSON.stringify(lazyInfo));
check('applying a metadata-only LUT without a loader throws a clear error', throwsRe(() => F.applyToImageData(solid(10, 20, 30), 'lut:lazy-e2e', 100), /LUT 数据不可用/));
let loaderCalls = 0;
F.setLutLoader((id) => { loaderCalls++; return id === 'lut:lazy-e2e' ? cube3d(2, (r, g, b) => [b, r, g]) : null; });
const lazyOut = F.applyToImageData(solid(10, 20, 30), 'lut:lazy-e2e', 100);
check('setLutLoader hydrates a stub on first use and caches the parsed data', loaderCalls === 1 && F.isLutLoaded('lut:lazy-e2e') === true && px(lazyOut, 1, 1)[0] === 30 && px(lazyOut, 1, 1)[1] === 10 && px(lazyOut, 1, 1)[2] === 20, JSON.stringify(px(lazyOut, 1, 1)));
F.applyToImageData(solid(10, 20, 30), 'lut:lazy-e2e', 100);
check('a hydrated LUT does not call the loader again', loaderCalls === 1);
const stubAgain = F.registerLutStub({ id: 'lazy-e2e', name: 'Lazy E2E', type: '3d', size: 2 });
check('registerLutStub keeps an already-loaded LUT', stubAgain.id === 'lut:lazy-e2e' && F.isLutLoaded('lut:lazy-e2e') === true);
F.setLutLoader(null);
F.unregisterLut('lazy-e2e');
check('unregisterLut removes a stub and setLutLoader(null) disables loading', F.get('lut:lazy-e2e') === null && F.listLuts().length === 0);

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

const passed = checks.length - failed;
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({
  ok: failed === 0, passed, failed, total: checks.length,
  filters: all.map((f) => ({ id: f.id, name: f.name, category: f.category, default_intensity: f.default_intensity, heavy: f.heavy, sha256: hashes[f.id], stats: stats[f.id] })),
  checks
}, null, 2));
console.log(`\n${failed === 0 ? 'OK' : 'FAILED'} — ${passed}/${checks.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
