// PhotoStudio — Best Photo engine unit tests (pure Node, no Electron).
// Run: node tests/test-best-photo.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const BestPhoto = require(path.join(root, 'app', 'best-photo.js'));

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 400) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

/* ----------------------------- synthetic images ----------------------------- */

function makeImage(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const c = fn(x, y, w, h);
      data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

function cloneImage(img) {
  return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
}

function mapPixels(img, fn) {
  const out = cloneImage(img);
  for (let p = 0; p < out.data.length; p += 4) {
    const c = fn(out.data[p], out.data[p + 1], out.data[p + 2], p >> 2);
    out.data[p] = c[0]; out.data[p + 1] = c[1]; out.data[p + 2] = c[2];
  }
  return out;
}

function boxBlur(img, passes = 3) {
  let cur = cloneImage(img);
  const { width: W, height: H } = img;
  for (let pass = 0; pass < passes; pass++) {
    const src = cur.data;
    const out = new Uint8ClampedArray(src);
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const p = (y * W + x) * 4;
        for (let k = 0; k < 3; k++) {
          let sum = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += src[((y + dy) * W + (x + dx)) * 4 + k];
          out[p + k] = Math.round(sum / 9);
        }
      }
    }
    cur = { width: W, height: H, data: out };
  }
  return cur;
}

let seed = 20261226;
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
function gauss() {
  const u = Math.max(1e-9, rand()), v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/* A photo-like scene: soft gradient sky, a textured subject, coloured blocks. */
function scene(w = 240, h = 180, opts = {}) {
  return makeImage(w, h, (x, y, W, H) => {
    const u = x / W, v = y / H;
    let r = 70 + 90 * u, g = 100 + 80 * v, b = 150 + 60 * (1 - v);
    // subject block with stripes (strong edges)
    const cx = opts.corner ? W * 0.16 : W * 0.5, cy = opts.corner ? H * 0.18 : H * 0.48;
    const half = Math.min(W, H) * 0.22;
    if (Math.abs(x - cx) < half && Math.abs(y - cy) < half) {
      const stripe = ((x + y) % 12 < 6) ? 235 : 35;
      r = stripe; g = Math.round(stripe * 0.65); b = Math.round(255 - stripe);
    }
    // coloured blocks in the corners
    if (x < W * 0.18 && y > H * 0.78) { r = 220; g = 70; b = 40; }
    if (x > W * 0.84 && y > H * 0.82) { r = 40; g = 190; b = 120; }
    return [r, g, b];
  });
}

function addNoise(img, sigma) {
  return mapPixels(img, (r, g, b) => {
    const n = gauss() * sigma;
    return [r + n, g + n, b + n];
  });
}

function brightness(img, add, mul = 1) {
  return mapPixels(img, (r, g, b) => [r * mul + add, g * mul + add, b * mul + add]);
}

function desaturate(img) {
  return mapPixels(img, (r, g, b) => {
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    return [l, l, l];
  });
}

function compressContrast(img, k) {
  return mapPixels(img, (r, g, b) => [128 + (r - 128) * k, 128 + (g - 128) * k, 128 + (b - 128) * k]);
}

function uniform(w, h, value) {
  return makeImage(w, h, () => [value, value, value]);
}

/* --------------------------------- tests ---------------------------------- */

const base = scene();

// 1. Shape and bounds.
const a1 = BestPhoto.analyzeImageData(base);
check('analyzeImageData returns scores/metrics/total/dhash',
  a1 && a1.scores && a1.metrics && typeof a1.total === 'number' && typeof a1.dhash === 'string' && a1.dhash.length === 16,
  JSON.stringify(a1 && { total: a1.total, dhash: a1.dhash }));
check('all subscores and total stay within 0..100',
  Object.values(a1.scores).every((v) => v >= 0 && v <= 100) && a1.total >= 0 && a1.total <= 100,
  JSON.stringify(a1.scores) + ' total=' + a1.total);
check('expected metric fields exist',
  ['lapVar', 'meanLum', 'overRatio', 'underRatio', 'stdLum', 'colorfulness', 'noiseSigma', 'saliencyX', 'saliencyY', 'subject', 'ideal', 'skinRatio'].every((k) => k in a1.metrics),
  Object.keys(a1.metrics).join(','));
check('deterministic: same pixels give identical analysis',
  JSON.stringify(BestPhoto.analyzeImageData(base)) === JSON.stringify(a1));
check('does not mutate the input pixels', (() => {
  const copy = new Uint8ClampedArray(base.data);
  BestPhoto.analyzeImageData(base);
  return copy.every((v, i) => v === base.data[i]);
})());

// 2. Sharpness: blur lowers the score and the ranking.
const blurred = boxBlur(base, 4);
const aBlur = BestPhoto.analyzeImageData(blurred);
check('blurring drops the sharpness subscore sharply',
  a1.scores.sharpness > aBlur.scores.sharpness + 10,
  `sharp=${a1.scores.sharpness} blurred=${aBlur.scores.sharpness} lapVar=${a1.metrics.lapVar}/${aBlur.metrics.lapVar}`);
const rankSharp = BestPhoto.rankPhotos([
  { id: 'blur', name: 'blur.png', ...blurred },
  { id: 'sharp', name: 'sharp.png', ...base }
]);
check('ranking puts the sharp photo first', rankSharp.bestId === 'sharp' && rankSharp.ranking[0].total > rankSharp.ranking[1].total,
  JSON.stringify(rankSharp.ranking.map((r) => [r.id, r.total])));
check('reasons mention sharpness for the winner', rankSharp.ranking[0].reasons.some((r) => /清晰/.test(r)), rankSharp.ranking[0].reasons.join(' / '));
check('blurred photo carries a blur warning', rankSharp.ranking.find((r) => r.id === 'blur').warnings.some((w) => /模糊/.test(w)),
  JSON.stringify(rankSharp.ranking.find((r) => r.id === 'blur').warnings));

// 3. Exposure: balanced beats over-exposed and too dark.
const balanced = brightness(base, 0, 1);
const over = brightness(base, 120, 1.05);
const dark = brightness(base, 0, 0.32);
const aOver = BestPhoto.analyzeImageData(over);
const aDark = BestPhoto.analyzeImageData(dark);
check('over-exposed photo has a lower exposure subscore', a1.scores.exposure > aOver.scores.exposure + 10, `${a1.scores.exposure} vs ${aOver.scores.exposure}`);
check('too-dark photo has a lower exposure subscore', a1.scores.exposure > aDark.scores.exposure + 10, `${a1.scores.exposure} vs ${aDark.scores.exposure}`);
const rankExp = BestPhoto.rankPhotos([
  { id: 'over', name: 'over.png', ...over },
  { id: 'dark', name: 'dark.png', ...dark },
  { id: 'ok', name: 'ok.png', ...balanced }
]);
check('balanced exposure ranks above over-exposed and dark', rankExp.bestId === 'ok', JSON.stringify(rankExp.ranking.map((r) => [r.id, r.total])));
check('over-exposed photo reports a highlight warning', rankExp.ranking.find((r) => r.id === 'over').warnings.some((w) => /过曝/.test(w)),
  JSON.stringify(rankExp.ranking.find((r) => r.id === 'over').warnings));
check('dark photo reports a too-dark warning', rankExp.ranking.find((r) => r.id === 'dark').warnings.some((w) => /偏暗|死黑/.test(w)),
  JSON.stringify(rankExp.ranking.find((r) => r.id === 'dark').warnings));

// 4. Noise.
const noisy = addNoise(base, 42);
const aNoisy = BestPhoto.analyzeImageData(noisy);
check('noise raises noiseSigma and lowers the noise subscore',
  aNoisy.metrics.noiseSigma > a1.metrics.noiseSigma + 10 && a1.scores.noise > aNoisy.scores.noise + 10,
  `sigma=${a1.metrics.noiseSigma}/${aNoisy.metrics.noiseSigma} score=${a1.scores.noise}/${aNoisy.scores.noise}`);
const rankNoise = BestPhoto.rankPhotos([
  { id: 'noisy', name: 'noisy.png', ...noisy },
  { id: 'clean', name: 'clean.png', ...base }
]);
check('clean photo outranks noisy photo', rankNoise.bestId === 'clean', JSON.stringify(rankNoise.ranking.map((r) => [r.id, r.total])));
check('noisy photo gets a noise warning', rankNoise.ranking.find((r) => r.id === 'noisy').warnings.some((w) => /噪点/.test(w)),
  JSON.stringify(rankNoise.ranking.find((r) => r.id === 'noisy').warnings));

// 5. Colourfulness.
const gray = desaturate(base);
const aGray = BestPhoto.analyzeImageData(gray);
check('grayscale has colour score 0 and lower than colour scene',
  aGray.scores.color < 1 && a1.scores.color > 20,
  `color=${a1.scores.color} gray=${aGray.scores.color}`);
check('colour scene has higher colourfulness metric', a1.metrics.colorfulness > aGray.metrics.colorfulness + 5,
  `${a1.metrics.colorfulness} vs ${aGray.metrics.colorfulness}`);

// 6. Contrast.
const flat = compressContrast(base, 0.18);
const aFlat = BestPhoto.analyzeImageData(flat);
check('low-contrast image gets a lower contrast subscore', a1.scores.contrast > aFlat.scores.contrast + 15,
  `${a1.scores.contrast} vs ${aFlat.scores.contrast}`);
check('low-contrast image is flagged as flat', BestPhoto.rankPhotos([
  { id: 'flat', name: 'flat.png', ...flat },
  { id: 'ok', name: 'ok.png', ...base }
]).ranking.find((r) => r.id === 'flat').warnings.some((w) => /发灰|对比/.test(w)));

// 7. Composition: subject in the centre vs shoved into a corner.
const corner = scene(240, 180, { corner: true });
const aCorner = BestPhoto.analyzeImageData(corner);
check('centred subject scores higher on composition than a corner subject',
  a1.scores.composition > aCorner.scores.composition + 10,
  `centre=${a1.scores.composition} corner=${aCorner.scores.composition} (sal ${a1.metrics.saliencyX},${a1.metrics.saliencyY} vs ${aCorner.metrics.saliencyX},${aCorner.metrics.saliencyY})`);

// 8. Portrait hint (skin-tone heuristic) — a face-coloured oval raises the portrait tag.
const portrait = makeImage(200, 240, (x, y, W, H) => {
  const dx = (x - W * 0.5) / (W * 0.26), dy = (y - H * 0.38) / (H * 0.22);
  if (dx * dx + dy * dy < 1) return [214, 168, 138];
  return [60 + 40 * (y / H), 80 + 30 * (x / W), 110];
});
const aPortrait = BestPhoto.analyzeImageData(portrait);
check('portrait-like image is tagged 人像', aPortrait.tags.includes('人像') && aPortrait.metrics.skinRatio > 0.04,
  'skinRatio=' + aPortrait.metrics.skinRatio + ' tags=' + aPortrait.tags.join(','));
check('non-portrait scene is not tagged 人像', !a1.tags.includes('人像'), 'skinRatio=' + a1.metrics.skinRatio);

// 9. Near-duplicate detection (dHash).
const dup1 = base;
const dup2 = brightness(base, 2, 1.0); // tiny exposure difference, same framing
const dup3 = scene(240, 180);          // same scene seed → identical framing
const different = scene(240, 180, { corner: true });
const d1 = BestPhoto.analyzeImageData(dup1).dhash;
const d2 = BestPhoto.analyzeImageData(dup2).dhash;
const d3 = BestPhoto.analyzeImageData(dup3).dhash;
const dDiff = BestPhoto.analyzeImageData(different).dhash;
check('dHash is 16 hex chars and hamming distance is 0 for identical photos', d1 === d3 && BestPhoto.hammingDistance(d1, d3) === 0, d1 + ' ' + d3);
check('near-duplicate frames are close in dHash', BestPhoto.hammingDistance(d1, d2) <= BestPhoto.SIMILAR_MAX_DISTANCE, 'dist=' + BestPhoto.hammingDistance(d1, d2));
check('different framing is far in dHash', BestPhoto.hammingDistance(d1, dDiff) > BestPhoto.SIMILAR_MAX_DISTANCE, 'dist=' + BestPhoto.hammingDistance(d1, dDiff));
const rankDup = BestPhoto.rankPhotos([
  { id: 'a', name: 'burst-1.png', ...dup1 },
  { id: 'b', name: 'burst-2.png', ...dup2 },
  { id: 'c', name: 'other.png', ...different }
]);
const dupGroup = rankDup.groups.find((g) => g.ids.includes('a') && g.ids.includes('b'));
check('similar burst frames form one group', Boolean(dupGroup) && !dupGroup.ids.includes('c'), JSON.stringify(rankDup.groups));
check('similarity adds a duplicate warning naming the other frame', rankDup.ranking.find((r) => r.id === 'a').warnings.some((w) => /相似/.test(w) && /burst-2|#2/.test(w)),
  JSON.stringify(rankDup.ranking.find((r) => r.id === 'a').warnings));
check('summary mentions the duplicate burst', /相似/.test(rankDup.summary), rankDup.summary);

// 10. AI score blending.
const sameA = scene(160, 120);
const sameB = cloneImage(sameA);
const rankLocal = BestPhoto.rankPhotos([
  { id: 'a', name: 'a.png', ...sameA },
  { id: 'b', name: 'b.png', ...sameB }
]);
const rankAi = BestPhoto.rankPhotos([
  { id: 'a', name: 'a.png', ...sameA },
  { id: 'b', name: 'b.png', ...sameB }
], { aiScores: { a: { score: 10, reason: '闭眼' }, b: { score: 95, reason: '表情最好' } } });
const aiEntryB = rankAi.ranking.find((r) => r.id === 'b');
const localB = rankLocal.ranking.find((r) => r.id === 'b');
check('AI scores are applied and flagged', rankAi.aiApplied === true && aiEntryB.ai && aiEntryB.ai.score === 95 && aiEntryB.ai.reason === '表情最好');
check('AI score flips the winner among equal local photos', rankAi.bestId === 'b', JSON.stringify(rankAi.ranking.map((r) => [r.id, r.total])));
const expectedB = Math.round((0.40 * localB.localTotal + 0.60 * 95) * 10) / 10;
check('AI blend is 40% local + 60% AI', Math.abs(aiEntryB.total - expectedB) < 0.11, `total=${aiEntryB.total} expected=${expectedB} local=${localB.localTotal}`);
check('AI summary notes AI ranking', /AI/.test(rankAi.summary), rankAi.summary);

// 11. Edge cases.
const one = BestPhoto.rankPhotos([{ id: 'only', name: 'only.png', ...base }]);
check('single photo ranks first without crashing', one.bestId === 'only' && one.count === 1 && one.ranking[0].rank === 1);
const uni = uniform(120, 90, 128);
const aUni = BestPhoto.analyzeImageData(uni);
check('uniform grey image analyses safely with finite scores', Number.isFinite(aUni.total) && Object.values(aUni.scores).every(Number.isFinite), JSON.stringify(aUni.scores));
const tiny = makeImage(3, 3, (x, y) => [x * 80, y * 80, 100]);
const aTiny = BestPhoto.analyzeImageData(tiny);
check('3×3 image does not crash the Laplacian/noise loops', Number.isFinite(aTiny.total), 'total=' + aTiny.total);
const many = [];
for (let i = 0; i < 30; i++) {
  const img = i % 3 === 0 ? base : i % 3 === 1 ? blurred : corner;
  many.push({ id: 'p' + i, name: 'p' + i + '.png', ...img });
}
const rankMany = BestPhoto.rankPhotos(many);
check('30 photos rank cleanly with unique ranks 1..30', rankMany.count === 30 && rankMany.ranking.every((r, i) => r.rank === i + 1) && new Set(rankMany.ranking.map((r) => r.id)).size === 30,
  'best=' + rankMany.bestName);
check('ranking is sorted by total descending', rankMany.ranking.every((r, i, arr) => i === 0 || arr[i - 1].total >= r.total));
check('every ranked entry has reasons and finite metrics', rankMany.ranking.every((r) => r.reasons.length > 0 && Number.isFinite(r.total) && r.metrics && Number.isFinite(r.metrics.lapVar)));

// 12. Validation errors are clear.
let threw = false;
try { BestPhoto.rankPhotos([]); } catch (e) { threw = /至少需要/.test(e.message); }
check('empty input is rejected with a clear error', threw);
threw = false;
try { BestPhoto.analyzeImageData({ width: 10, height: 10, data: new Uint8ClampedArray(4) }); } catch (e) { threw = /RGBA/.test(e.message); }
check('short pixel buffer is rejected with a clear error', threw);
threw = false;
try { BestPhoto.rankPhotos([{ id: 'x', name: 'x.png', width: 10, height: 10, data: new Uint8ClampedArray(10) }]); } catch (e) { threw = /无法分析照片/.test(e.message); }
check('bad photo inside a batch names the photo in the error', threw);

// 13. Explain helper.
check('explainAnalysis returns a readable one-liner', /综合/.test(BestPhoto.explainAnalysis(a1)) && /清晰/.test(BestPhoto.explainAnalysis(a1)));

const passed = checks.filter((c) => c.ok).length;
const result = { suite: 'best-photo', passed, total: checks.length, checks, finishedAt: new Date().toISOString() };
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'best-photo-results.json'), JSON.stringify(result, null, 2));
console.log(`\n${passed} / ${checks.length} passed`);
process.exit(passed === checks.length ? 0 : 1);
