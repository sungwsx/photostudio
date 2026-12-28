#!/usr/bin/env node
/* PhotoStudio 1.1.0 — PSD 模块测试（app/psd.js）。
 *
 * 运行：node tests/test-psd.mjs   （在仓库根目录；Node 24）
 * 覆盖：writePsdFile → readPsdFile 往返（宽高、层数、名称、可见性、不透明度、混合模式、
 *       透明像素、dataUrl 尺寸）、全部 16 种 blendMode 映射、组展平与顺序、图层偏移、
 *       文字层、合成图 composite、16-bit/灰度 warnings、平铺 PSD 兜底、损坏/缺失文件、
 *       payload 校验。
 * 所有产物都写到 tests/out/psd-*。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });

const appRequire = createRequire(path.join(appDir, 'package.json'));
const { PNG } = appRequire('pngjs');
const ag = appRequire('ag-psd');
const psdMod = appRequire('./psd.js');
const { readPsdFile, writePsdFile, BLEND_MODES, BLEND_TO_PSD, PSD_TO_BLEND_MODE } = psdMod;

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

function checkEq(name, actual, expected) {
  const ok = Object.is(actual, expected);
  return check(name, ok, 'actual=' + JSON.stringify(actual) + ' expected=' + JSON.stringify(expected));
}

function checkDeep(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  return check(name, ok, 'actual=' + JSON.stringify(actual) + ' expected=' + JSON.stringify(expected));
}

function checkIncludes(name, list, text) {
  const ok = Array.isArray(list) && list.some((x) => String(x).includes(text));
  return check(name, ok, '未找到 ' + JSON.stringify(text) + '；实际=' + JSON.stringify(list).slice(0, 600));
}

async function checkRejects(name, fn, pattern) {
  try {
    await fn();
    return check(name, false, '本应抛出错误，但没有抛出。');
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    const ok = err instanceof Error && pattern.test(msg);
    return check(name, ok, 'message=' + msg);
  }
}

/* ------------------------------------------------------------------ */
/* PNG helpers                                                         */
/* ------------------------------------------------------------------ */

function solidData(w, h, r, g, b, a = 255) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = a;
  }
  return d;
}

function rgbaDataUrl(w, h, data) {
  const png = new PNG({ width: w, height: h });
  png.data = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return 'data:image/png;base64,' + PNG.sync.write(png).toString('base64');
}

function solidDataUrl(w, h, r, g, b, a = 255) {
  return rgbaDataUrl(w, h, solidData(w, h, r, g, b, a));
}

function pngDataUrl(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = fn(x, y);
      const i = (y * w + x) * 4;
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c[3];
    }
  }
  return rgbaDataUrl(w, h, d);
}

function decodeDataUrl(dataUrl) {
  const m = /^data:image\/png;base64,(.+)$/s.exec(dataUrl);
  if (!m) throw new Error('不是 PNG data URL');
  return PNG.sync.read(Buffer.from(m[1], 'base64'));
}

function pixelAt(png, x, y) {
  const i = (y * png.width + x) * 4;
  return [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]];
}

function toArrayBufferLike(data) {
  // Uint8ClampedArray -> plain array for JSON-friendly deep compare
  return Array.from(data);
}

const resultsPath = path.join(outDir, 'psd-test-results.json');

/* ------------------------------------------------------------------ */
/* 1. Roundtrip: 3 layers, transparency, opacity, visibility, names   */
/* ------------------------------------------------------------------ */

const W = 64;
const H = 48;
const roundtripPath = path.join(outDir, 'psd-roundtrip.psd');
const roundtripPath2 = path.join(outDir, 'psd-roundtrip-2.psd');

console.log('\n── 1. writePsdFile → readPsdFile 三层往返 ──');

const rtLayers = [
  {
    name: '背景', visible: true, opacity: 100, blendMode: 'normal', type: 'raster',
    dataUrl: pngDataUrl(W, H, (x, y) => [x * 4, y * 5, 120, 255])
  },
  {
    name: '半透明红块', visible: true, opacity: 75, blendMode: 'multiply', type: 'raster',
    dataUrl: pngDataUrl(W, H, (x, y) => (x >= 8 && x < 24 && y >= 8 && y < 24) ? [220, 30, 30, 128] : [0, 0, 0, 0])
  },
  {
    name: '隐藏蓝条', visible: false, opacity: 40, blendMode: 'screen', type: 'raster',
    dataUrl: pngDataUrl(W, H, (x, y) => (y >= 30 && y < 40) ? [0, 80, 255, 255] : [0, 0, 0, 0])
  }
];

const wr = await writePsdFile(roundtripPath, { width: W, height: H, resolution: 300, layers: rtLayers });
checkEq('writePsdFile 返回 ok=true', wr.ok, true);
checkEq('writePsdFile 返回 verified=true', wr.verified, true);
checkEq('writePsdFile 返回 layers=3', wr.layers, 3);
check('writePsdFile 返回 bytes>0', wr.bytes > 0, wr.bytes);
checkEq('writePsdFile bytes === 磁盘文件大小', wr.bytes, fs.statSync(roundtripPath).size);
checkDeep('正常三层写入无 warnings', wr.warnings, []);
check('写出的文件头是 8BPS', fs.readFileSync(roundtripPath).subarray(0, 4).toString('latin1') === '8BPS');

const rr = await readPsdFile(roundtripPath);
checkEq('readPsdFile 返回 ok=true', rr.ok, true);
checkEq('readPsdFile width', rr.width, W);
checkEq('readPsdFile height', rr.height, H);
checkEq('readPsdFile resolution=300', rr.resolution, 300);
checkEq('readPsdFile 层数=3', rr.layers.length, 3);
checkDeep('readPsdFile 图层名称（绘制顺序 底→顶）', rr.layers.map((l) => l.name), ['背景', '半透明红块', '隐藏蓝条']);
checkDeep('readPsdFile 可见性', rr.layers.map((l) => l.visible), [true, true, false]);
checkDeep('readPsdFile 不透明度', rr.layers.map((l) => l.opacity), [100, 75, 40]);
checkDeep('readPsdFile blendMode', rr.layers.map((l) => l.blendMode), ['normal', 'multiply', 'screen']);
checkDeep('readPsdFile type 均为 raster', rr.layers.map((l) => l.type), ['raster', 'raster', 'raster']);
checkDeep('正常 PSD 读取无 warnings', rr.warnings, []);

const rtDecoded = rr.layers.map((l) => decodeDataUrl(l.dataUrl));
checkDeep('3 个 dataUrl 解码后都是 64×48', rtDecoded.map((p) => [p.width, p.height]), [[W, H], [W, H], [W, H]]);
check('dataUrl 是 PNG data URL 前缀', rr.layers.every((l) => l.dataUrl.startsWith('data:image/png;base64,')));

checkDeep('底层不透明像素 (0,0)', pixelAt(rtDecoded[0], 0, 0), [0, 0, 120, 255]);
checkDeep('底层渐变像素 (63,47)', pixelAt(rtDecoded[0], 63, 47), [252, 235, 120, 255]);
checkDeep('中层红块像素 (8,8) 保留 alpha=128', pixelAt(rtDecoded[1], 8, 8), [220, 30, 30, 128]);
checkDeep('中层透明像素 (24,8) alpha=0', pixelAt(rtDecoded[1], 24, 8), [0, 0, 0, 0]);
checkDeep('中层透明像素 (0,0) alpha=0', pixelAt(rtDecoded[1], 0, 0), [0, 0, 0, 0]);
checkDeep('隐藏层仍返回像素 (0,30)', pixelAt(rtDecoded[2], 0, 30), [0, 80, 255, 255]);
checkDeep('隐藏层透明像素 (0,0) alpha=0', pixelAt(rtDecoded[2], 0, 0), [0, 0, 0, 0]);
check('隐藏层像素仍被编码（非空 dataUrl）', rr.layers[2].dataUrl.length > 100);

/* 无 resolution 的往返 */
const noResPath = path.join(outDir, 'psd-no-resolution.psd');
const wrNoRes = await writePsdFile(noResPath, {
  width: 2, height: 2,
  layers: [{ name: '纯色', visible: true, opacity: 100, blendMode: 'normal', dataUrl: solidDataUrl(2, 2, 1, 2, 3) }]
});
checkEq('不传 resolution 写入 ok', wrNoRes.ok, true);
const rrNoRes = await readPsdFile(noResPath);
check('不传 resolution 时读回没有 resolution 字段', rrNoRes.resolution === undefined && !('resolution' in rrNoRes), JSON.stringify(rrNoRes.resolution));

/* 二次往返：读回的 dataUrl 再写 → 再读，像素完全一致 */
const wr2 = await writePsdFile(roundtripPath2, { width: W, height: H, resolution: 300, layers: rr.layers });
checkEq('二次往返写入 ok', wr2.ok, true);
const rr2 = await readPsdFile(roundtripPath2);
checkDeep('二次往返名称一致', rr2.layers.map((l) => l.name), rr.layers.map((l) => l.name));
let samePixels = true;
for (let i = 0; i < rr2.layers.length; i++) {
  const a = decodeDataUrl(rr.layers[i].dataUrl).data;
  const b = decodeDataUrl(rr2.layers[i].dataUrl).data;
  if (Buffer.compare(Buffer.from(a), Buffer.from(b)) !== 0) samePixels = false;
}
check('二次往返后逐层像素完全一致', samePixels);

/* 相对路径 / 绝对路径 */
const savedCwd = process.cwd();
try {
  process.chdir(root);
  const rrRel = await readPsdFile('tests/out/psd-roundtrip.psd');
  checkEq('readPsdFile 接受相对路径', rrRel.layers.length, 3);
} finally {
  process.chdir(savedCwd);
}
const rrAbs = await readPsdFile(path.resolve(roundtripPath));
checkEq('readPsdFile 接受绝对路径', rrAbs.width, W);

/* ------------------------------------------------------------------ */
/* 2. Blend mode 映射：16 种全部往返                                  */
/* ------------------------------------------------------------------ */

console.log('\n── 2. 16 种 blendMode 映射往返 ──');

checkEq('BLEND_MODES 数量=16', BLEND_MODES.length, 16);
checkEq('color-dodge → PSD "color dodge"', BLEND_TO_PSD['color-dodge'], 'color dodge');
checkEq('PSD "color dodge" → color-dodge', PSD_TO_BLEND_MODE['color dodge'], 'color-dodge');
checkEq('hard-light → PSD "hard light"', BLEND_TO_PSD['hard-light'], 'hard light');
let mappingOk = true;
for (const id of BLEND_MODES) {
  if (!BLEND_TO_PSD[id] || PSD_TO_BLEND_MODE[BLEND_TO_PSD[id]] !== id) mappingOk = false;
}
check('16 个映射全部双向一致', mappingOk);

const blendPath = path.join(outDir, 'psd-blend-modes.psd');
const blendLayers = BLEND_MODES.map((id) => ({
  name: '模式 ' + id, visible: true, opacity: 100, blendMode: id,
  dataUrl: solidDataUrl(2, 2, 200, 100, 50)
}));
const bw = await writePsdFile(blendPath, { width: 2, height: 2, layers: blendLayers });
checkEq('16 种 blendMode 写入 ok', bw.ok, true);
const br = await readPsdFile(blendPath);
checkEq('16 种 blendMode 读回层数', br.layers.length, 16);
checkDeep('16 种 blendMode 往返后顺序与 id 完全一致', br.layers.map((l) => l.blendMode), BLEND_MODES);
checkDeep('16 种 blendMode 图层名保持', br.layers.map((l) => l.name), BLEND_MODES.map((id) => '模式 ' + id));
checkDeep('16 种 blendMode 写入无 warnings', bw.warnings, []);

/* 不支持的 PSD blend mode → 回退 normal + warning（不抛异常） */
const unsupportedBlendPath = path.join(outDir, 'psd-unsupported-blend.psd');
fs.writeFileSync(unsupportedBlendPath, ag.writePsdBuffer({
  width: 4, height: 4,
  children: [{ name: '溶解层', blendMode: 'dissolve', imageData: { width: 4, height: 4, data: solidData(4, 4, 10, 20, 30) } }]
}, { noBackground: true }));
const ubr = await readPsdFile(unsupportedBlendPath);
checkEq('不支持的 PSD blendMode 回退 normal', ubr.layers[0].blendMode, 'normal');
checkIncludes('不支持的 PSD blendMode 有 warning', ubr.warnings, 'dissolve');
checkIncludes('不支持 blendMode 的 warning 提到回退', ubr.warnings, 'normal');

/* 未知 PhotoStudio blendMode → 写入时回退 normal + warning */
const unknownBlendPath = path.join(outDir, 'psd-unknown-blend.psd');
const ubw = await writePsdFile(unknownBlendPath, {
  width: 2, height: 2,
  layers: [{ name: '未知模式层', visible: true, opacity: 100, blendMode: 'some-unknown-mode', dataUrl: solidDataUrl(2, 2, 1, 2, 3) }]
});
checkEq('未知 blendMode 写入 ok（回退）', ubw.ok, true);
checkIncludes('未知 blendMode 写入有 warning', ubw.warnings, 'some-unknown-mode');
const ubr2 = await readPsdFile(unknownBlendPath);
checkEq('未知 blendMode 读回为 normal', ubr2.layers[0].blendMode, 'normal');

/* payload.warnings 透传 + type='text' 图层按像素写入的 warning */
const passWarnPath = path.join(outDir, 'psd-payload-warnings.psd');
const pww = await writePsdFile(passWarnPath, {
  width: 2, height: 2,
  warnings: ['调用方警告：已跳过 1 个调整图层'],
  layers: [{ name: '文字类型层', visible: true, opacity: 100, blendMode: 'normal', type: 'text', dataUrl: solidDataUrl(2, 2, 4, 5, 6) }]
});
checkIncludes('payload.warnings 合并进返回 warnings', pww.warnings, '调用方警告');
checkIncludes('type=text 图层写入有 warning', pww.warnings, 'type=text');
const pwr = await readPsdFile(passWarnPath);
checkEq('type=text 图层按像素写回为 raster', pwr.layers[0].type, 'raster');

/* ------------------------------------------------------------------ */
/* 3. Group 展平：顺序、前缀、隐藏继承、组不透明度、组混合模式 warning */
/* ------------------------------------------------------------------ */

console.log('\n── 3. 组（group）展平 ──');

const GW = 8, GH = 6;
const gPx = (r, g, b) => {
  const d = new Uint8ClampedArray(GW * GH * 4);
  for (let i = 0; i < GW * GH; i++) { d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255; }
  return { width: GW, height: GH, data: d };
};
const groupPath = path.join(outDir, 'psd-groups.psd');
fs.writeFileSync(groupPath, ag.writePsdBuffer({
  width: GW, height: GH,
  children: [
    { name: '顶层红', imageData: gPx(255, 0, 0) },
    {
      name: '组 A', opacity: 0.5, blendMode: 'multiply',
      children: [
        { name: '组内上', imageData: gPx(0, 255, 0) },
        { name: '嵌套组', children: [{ name: '深层', imageData: gPx(9, 9, 9) }] },
        { name: '组内下', imageData: gPx(0, 0, 255) }
      ]
    },
    { name: '隐藏组', hidden: true, children: [{ name: '隐藏子', imageData: gPx(1, 2, 3) }] },
    { name: '底层蓝', imageData: gPx(0, 0, 100) }
  ]
}, { noBackground: true }));

const gr = await readPsdFile(groupPath);
checkEq('组 PSD 读回层数=6（不丢层）', gr.layers.length, 6);
checkDeep('组展平后按绘制顺序（底→顶）+ 组名前缀', gr.layers.map((l) => l.name), [
  '底层蓝',
  '隐藏组 / 隐藏子',
  '组 A / 组内下',
  '组 A / 嵌套组 / 深层',
  '组 A / 组内上',
  '顶层红'
]);
checkDeep('隐藏组内的图层继承 visible=false', gr.layers.map((l) => l.visible), [true, false, true, true, true, true]);
checkDeep('组不透明度 50% 折算进子图层', gr.layers.map((l) => l.opacity), [100, 100, 50, 50, 50, 100]);
checkIncludes('组不透明度有 warning', gr.warnings, '组 A');
checkIncludes('组不透明度 warning 说明折算', gr.warnings, '不透明度');
checkIncludes('组混合模式有 warning', gr.warnings, '混合模式');
check('组内所有层都返回了 dataUrl', gr.layers.every((l) => typeof l.dataUrl === 'string' && l.dataUrl.startsWith('data:image/png;base64,')));
const gHidden = decodeDataUrl(gr.layers[1].dataUrl);
checkDeep('隐藏组子层的像素仍被编码', pixelAt(gHidden, 0, 0), [1, 2, 3, 255]);

/* ------------------------------------------------------------------ */
/* 4. 图层偏移：按 left/top 摆进文档画布，越界裁剪 + warning           */
/* ------------------------------------------------------------------ */

console.log('\n── 4. 图层偏移与越界裁剪 ──');

const offsetPath = path.join(outDir, 'psd-offset.psd');
fs.writeFileSync(offsetPath, ag.writePsdBuffer({
  width: 20, height: 16,
  children: [
    { name: '内嵌小块', top: 5, left: 6, imageData: { width: 4, height: 4, data: solidData(4, 4, 200, 10, 10) } },
    { name: '越界小块', top: 14, left: 18, imageData: { width: 4, height: 4, data: solidData(4, 4, 10, 200, 10) } }
  ]
}, { noBackground: true }));
const or = await readPsdFile(offsetPath);
checkEq('偏移 PSD 宽高', [or.width, or.height].join('x'), '20x16');
checkEq('偏移 PSD 层数=2', or.layers.length, 2);
checkDeep('偏移 PSD 图层名（底→顶）', or.layers.map((l) => l.name), ['越界小块', '内嵌小块']);
const offDecoded = or.layers.map((l) => decodeDataUrl(l.dataUrl));
checkDeep('偏移层 dataUrl 也是文档尺寸 20×16', offDecoded.map((p) => [p.width, p.height]), [[20, 16], [20, 16]]);
checkDeep('内嵌小块在 (6,5) 出现', pixelAt(offDecoded[1], 6, 5), [200, 10, 10, 255]);
checkDeep('内嵌小块在 (9,8) 出现', pixelAt(offDecoded[1], 9, 8), [200, 10, 10, 255]);
checkDeep('内嵌小块外 (10,5) 为透明', pixelAt(offDecoded[1], 10, 5), [0, 0, 0, 0]);
checkDeep('内嵌小块外 (0,0) 为透明', pixelAt(offDecoded[1], 0, 0), [0, 0, 0, 0]);
checkDeep('越界小块可见部分 (18,14)', pixelAt(offDecoded[0], 18, 14), [10, 200, 10, 255]);
checkDeep('越界小块可见部分 (19,15)', pixelAt(offDecoded[0], 19, 15), [10, 200, 10, 255]);
checkDeep('越界小块被裁剪处 (17,14) 透明', pixelAt(offDecoded[0], 17, 14), [0, 0, 0, 0]);
checkIncludes('越界层有裁剪 warning', or.warnings, '越界小块');
checkIncludes('越界 warning 提到裁剪', or.warnings, '裁剪');

/* ------------------------------------------------------------------ */
/* 5. 文字层：type='text' + text 内容                                  */
/* ------------------------------------------------------------------ */

console.log('\n── 5. 文字层 ──');

const textPath = path.join(outDir, 'psd-text.psd');
const textPx = solidData(10, 10, 255, 255, 255);
fs.writeFileSync(textPath, ag.writePsdBuffer({
  width: 10, height: 10,
  children: [{
    name: '标题文字', imageData: { width: 10, height: 10, data: textPx },
    text: { text: 'Hello PSD', transform: [1, 0, 0, 1, 0, 0], style: { font: { name: 'ArialMT' }, fontSize: 12, fillColor: { r: 255, g: 0, b: 0 } } }
  }]
}, { noBackground: true }));
const tr = await readPsdFile(textPath);
checkEq('文字层读回层数=1', tr.layers.length, 1);
checkEq('文字层 type=text', tr.layers[0].type, 'text');
checkEq('文字层 text 内容保留', tr.layers[0].text, 'Hello PSD');
check('文字层仍有 dataUrl 像素', typeof tr.layers[0].dataUrl === 'string' && tr.layers[0].dataUrl.startsWith('data:image/png;base64,'));
checkIncludes('文字层有样式未保留的 warning', tr.warnings, '文字图层');

/* ------------------------------------------------------------------ */
/* 6. composite imageData：写入的合成图正确                           */
/* ------------------------------------------------------------------ */

console.log('\n── 6. composite imageData 合成 ──');

const compositePath = path.join(outDir, 'psd-composite.psd');
await writePsdFile(compositePath, {
  width: 2, height: 2,
  layers: [
    { name: '底', visible: true, opacity: 100, blendMode: 'normal', dataUrl: solidDataUrl(2, 2, 100, 150, 200) },
    { name: '顶', visible: true, opacity: 100, blendMode: 'multiply', dataUrl: solidDataUrl(2, 2, 255, 100, 50) }
  ]
});
const compRaw = ag.readPsd(fs.readFileSync(compositePath), { useImageData: true, skipThumbnail: true });
check('写入的 PSD 含 composite imageData', !!compRaw.imageData && compRaw.imageData.width === 2 && compRaw.imageData.height === 2);
checkDeep('composite multiply 像素 = [100,59,39,255]', Array.from(compRaw.imageData.data.slice(0, 4)), [100, 59, 39, 255]);
checkDeep('composite multiply 所有像素一致', Array.from(compRaw.imageData.data.slice(4, 8)), [100, 59, 39, 255]);
checkEq('全不透明 composite 为 3 通道（无 alpha 通道）', compRaw.channels, 3);

const compositePath2 = path.join(outDir, 'psd-composite-opacity.psd');
await writePsdFile(compositePath2, {
  width: 2, height: 2,
  layers: [
    { name: '底', visible: true, opacity: 100, blendMode: 'normal', dataUrl: solidDataUrl(2, 2, 100, 150, 200) },
    { name: '半透明顶', visible: true, opacity: 50, blendMode: 'normal', dataUrl: solidDataUrl(2, 2, 255, 100, 50) },
    { name: '隐藏顶', visible: false, opacity: 100, blendMode: 'normal', dataUrl: solidDataUrl(2, 2, 0, 0, 0) }
  ]
});
const compRaw2 = ag.readPsd(fs.readFileSync(compositePath2), { useImageData: true, skipThumbnail: true });
checkDeep('composite 考虑 opacity=50 且排除隐藏层', Array.from(compRaw2.imageData.data.slice(0, 4)), [178, 125, 125, 255]);

const compositePath3 = path.join(outDir, 'psd-composite-alpha.psd');
await writePsdFile(compositePath3, {
  width: 2, height: 2,
  layers: [{ name: '半透明', visible: true, opacity: 100, blendMode: 'normal', dataUrl: solidDataUrl(2, 2, 10, 20, 30, 128) }]
});
const compRaw3 = ag.readPsd(fs.readFileSync(compositePath3), { useImageData: true, skipThumbnail: true });
checkDeep('composite 保留 alpha=128', Array.from(compRaw3.imageData.data.slice(0, 4)), [10, 20, 30, 128]);
checkEq('含透明 composite 为 4 通道', compRaw3.channels, 4);

/* ------------------------------------------------------------------ */
/* 7. 非 RGB / 非 8-bit：尽力导入 + warnings（不抛异常）               */
/* ------------------------------------------------------------------ */

console.log('\n── 7. 16-bit / 灰度 warnings ──');

const p16Path = path.join(outDir, 'psd-16bit.psd');
const d16 = new Uint16Array(4 * 4 * 4);
for (let i = 0; i < 16; i++) { d16[i * 4] = 65535; d16[i * 4 + 1] = 32768; d16[i * 4 + 2] = 0; d16[i * 4 + 3] = 65535; }
fs.writeFileSync(p16Path, ag.writePsdBuffer({ width: 4, height: 4, bitsPerChannel: 16, children: [{ name: '16位层', imageData: { width: 4, height: 4, data: d16 } }] }, { noBackground: true }));
const r16 = await readPsdFile(p16Path);
checkEq('16-bit PSD 不抛异常，仍读回 1 层', r16.layers.length, 1);
checkIncludes('16-bit 有位深 warning', r16.warnings, '16-bit');
const p16 = decodeDataUrl(r16.layers[0].dataUrl);
checkDeep('16-bit→8-bit 转换像素 [255,128,0,255]', pixelAt(p16, 0, 0), [255, 128, 0, 255]);

const grayPath = path.join(outDir, 'psd-grayscale.psd');
fs.writeFileSync(grayPath, ag.writePsdBuffer({
  width: 4, height: 4, colorMode: 1,
  children: [{ name: '灰度层', imageData: { width: 4, height: 4, data: solidData(4, 4, 128, 128, 128) } }]
}, { noBackground: true }));
const rg = await readPsdFile(grayPath);
checkEq('灰度 PSD 不抛异常，仍读回 1 层', rg.layers.length, 1);
checkIncludes('灰度 PSD 有色彩模式 warning', rg.warnings, 'Grayscale');
checkDeep('灰度转换像素 [128,128,128,255]', pixelAt(decodeDataUrl(rg.layers[0].dataUrl), 0, 0), [128, 128, 128, 255]);

/* ------------------------------------------------------------------ */
/* 8. 平铺 PSD（无图层）→ 合成图作为“背景”兜底                        */
/* ------------------------------------------------------------------ */

console.log('\n── 8. 平铺 PSD 兜底 ──');

const flatPath = path.join(outDir, 'psd-flat.psd');
const flatData = solidData(4, 4, 33, 44, 55);
fs.writeFileSync(flatPath, ag.writePsdBuffer({ width: 4, height: 4, imageData: { width: 4, height: 4, data: flatData } }));
const fr = await readPsdFile(flatPath);
checkEq('平铺 PSD 读回 1 个“背景”层', fr.layers.length, 1);
checkEq('平铺 PSD 背景层名称', fr.layers[0].name, '背景');
checkIncludes('平铺 PSD 有合成图兜底 warning', fr.warnings, '合成图');
checkDeep('平铺 PSD 背景层像素', pixelAt(decodeDataUrl(fr.layers[0].dataUrl), 0, 0), [33, 44, 55, 255]);

/* ------------------------------------------------------------------ */
/* 9. 错误路径：缺失 / 损坏 / 非 PSD / 非法 payload                    */
/* ------------------------------------------------------------------ */

console.log('\n── 9. 错误路径与校验 ──');

const missingPath = path.join(outDir, 'psd-definitely-missing.psd');
fs.rmSync(missingPath, { force: true });
await checkRejects('缺失文件抛出可读 Error（含“不存在”）', () => readPsdFile(missingPath), /不存在/);

const corruptPath = path.join(outDir, 'psd-corrupt.psd');
fs.writeFileSync(corruptPath, Buffer.from('this is not a PSD file at all'));
await checkRejects('非 PSD 文本文件抛出可读 Error', () => readPsdFile(corruptPath), /不是有效的 PSD 文件|8BPS/);

const badHeaderPath = path.join(outDir, 'psd-bad-header.psd');
fs.writeFileSync(badHeaderPath, Buffer.concat([Buffer.from('8BPS'), Buffer.alloc(40)]));
await checkRejects('8BPS 头 + 垃圾数据抛出可读 Error', () => readPsdFile(badHeaderPath), /无法解析 PSD 文件/);

const truncatedPath = path.join(outDir, 'psd-truncated.psd');
fs.writeFileSync(truncatedPath, fs.readFileSync(roundtripPath).subarray(0, 300));
await checkRejects('截断的 PSD 抛出可读 Error', () => readPsdFile(truncatedPath), /无法解析 PSD 文件/);

await checkRejects('空路径抛出可读 Error', () => readPsdFile(''), /路径/);
await checkRejects('目录路径抛出可读 Error', () => readPsdFile(outDir), /不是文件/);

await checkRejects('writePsdFile 非法 width 抛出可读 Error', () => writePsdFile(path.join(outDir, 'psd-invalid.psd'), { width: 0, height: 2, layers: [{ dataUrl: solidDataUrl(2, 2, 1, 1, 1) }] }), /width/);
await checkRejects('writePsdFile 空 layers 抛出可读 Error', () => writePsdFile(path.join(outDir, 'psd-invalid.psd'), { width: 2, height: 2, layers: [] }), /layers/);
await checkRejects('writePsdFile 非法 dataUrl 抛出可读 Error', () => writePsdFile(path.join(outDir, 'psd-invalid.psd'), { width: 2, height: 2, layers: [{ name: '坏层', dataUrl: 'data:image/png;base64,AAAA' }] }), /dataUrl|PNG/);

/* dataUrl 尺寸与文档不一致：补透明并 warning，仍可读写 */
const mismatchPath = path.join(outDir, 'psd-mismatched-dataurl.psd');
const mmw = await writePsdFile(mismatchPath, { width: 4, height: 4, layers: [{ name: '小图', visible: true, opacity: 100, blendMode: 'normal', dataUrl: solidDataUrl(2, 2, 9, 8, 7) }] });
checkEq('dataUrl 尺寸不一致仍可写入', mmw.ok, true);
checkIncludes('dataUrl 尺寸不一致有 warning', mmw.warnings, '不一致');
const mmr = await readPsdFile(mismatchPath);
const mmPng = decodeDataUrl(mmr.layers[0].dataUrl);
checkDeep('小 dataUrl 按左上角放置', pixelAt(mmPng, 0, 0), [9, 8, 7, 255]);
checkDeep('小 dataUrl 其余区域透明', pixelAt(mmPng, 3, 3), [0, 0, 0, 0]);

/* ------------------------------------------------------------------ */
/* 10. P2 保真模式：组 / 调整层 / 蒙版 / 文字样式 / 报告              */
/* ------------------------------------------------------------------ */

console.log('\n── 10. preserveStructure 保真往返 ──');

const preservePath = path.join(outDir, 'psd-preserve.psd');
const preserveOutPath = path.join(outDir, 'psd-preserve-out.psd');
const preserveW = 8;
const preserveH = 6;
const preservePx = new Uint8ClampedArray(preserveW * preserveH * 4);
const preserveMask = new Uint8ClampedArray(preserveW * preserveH * 4);
for (let i = 0; i < preserveW * preserveH; i++) {
  preservePx[i * 4] = 220;
  preservePx[i * 4 + 1] = 60;
  preservePx[i * 4 + 2] = 20;
  preservePx[i * 4 + 3] = 255;
  preserveMask[i * 4] = 255;
  preserveMask[i * 4 + 1] = 255;
  preserveMask[i * 4 + 2] = 255;
  preserveMask[i * 4 + 3] = 255;
}
fs.writeFileSync(preservePath, ag.writePsdBuffer({
  width: preserveW,
  height: preserveH,
  children: [
    {
      name: '顶部文字',
      left: 1,
      top: 1,
      imageData: { width: 4, height: 4, data: preservePx.slice(0, 4 * 4 * 4) },
      text: {
        text: 'Hi',
        style: { font: { name: 'ArialMT' }, fontSize: 12, fillColor: { r: 255, g: 0, b: 0 } }
      }
    },
    {
      name: '组 A',
      opened: true,
      opacity: 0.8,
      blendMode: 'multiply',
      children: [
        { name: '调整', adjustment: { type: 'brightness/contrast', brightness: 10, contrast: 5 } },
        {
          name: '带蒙版',
          imageData: { width: preserveW, height: preserveH, data: preservePx },
          mask: {
            top: 0, left: 0, bottom: preserveH, right: preserveW,
            imageData: { width: preserveW, height: preserveH, data: preserveMask }
          }
        }
      ]
    }
  ]
}, { noBackground: true }));

const preserveDefault = await readPsdFile(preservePath);
checkEq('默认读取 fidelityReport.mode=flattened', preserveDefault.fidelityReport.mode, 'flattened');
checkEq('默认读取仍只返回展平像素层', preserveDefault.layers.length, 2);
checkEq('默认读取结构不可见', preserveDefault.structure, undefined);
check('默认读取报告 group 降级', preserveDefault.fidelityReport.downgraded.includes('groupsFlattened'));
check('默认读取报告 adjustment 降级', preserveDefault.fidelityReport.downgraded.includes('adjustmentLayersSkipped'));
check('默认读取报告 textStyle 降级', preserveDefault.fidelityReport.downgraded.includes('textStyleRasterized'));

const preserveRead = await readPsdFile(preservePath, { preserveStructure: true });
checkEq('保真读取返回 2 个顶层结构节点', preserveRead.structure.length, 2);
checkEq('保真读取报告 mode=preserved', preserveRead.fidelityReport.mode, 'preserved');
checkEq('保真报告节点数=4', preserveRead.fidelityReport.counts.nodes, 4);
checkEq('保真报告识别 1 个组', preserveRead.fidelityReport.counts.groups, 1);
checkEq('保真报告识别 1 个调整层', preserveRead.fidelityReport.counts.adjustmentLayers, 1);
checkEq('保真报告识别 1 个蒙版', preserveRead.fidelityReport.counts.maskedLayers, 1);
const preserveTextNode = preserveRead.structure.find((node) => node.kind === 'text');
check('保真结构保留文字样式', preserveTextNode && preserveTextNode.textStyle && preserveTextNode.textStyle.fontSize === 12);
const preserveGroup = preserveRead.structure.find((node) => node.kind === 'group');
const preserveAdjustment = preserveGroup && preserveGroup.children.find((node) => node.kind === 'adjustment');
const preserveMasked = preserveGroup && preserveGroup.children.find((node) => node.mask);
check('保真结构保留调整层参数', preserveAdjustment && preserveAdjustment.adjustment.type === 'brightness/contrast');
check('保真结构保留蒙版像素', preserveMasked && /^data:image\/png;base64,/.test(preserveMasked.mask.dataUrl));
checkEq('保真结构保留组混合模式', preserveGroup && preserveGroup.psdBlendMode, 'multiply');

const preserveWrite = await writePsdFile(preserveOutPath, {
  width: preserveW,
  height: preserveH,
  preserveStructure: true,
  structure: preserveRead.structure
});
checkEq('保真写入 verified', preserveWrite.verified, true);
checkEq('保真写入节点数=4', preserveWrite.nodes, 4);
const preserveRound = await readPsdFile(preserveOutPath, { preserveStructure: true });
checkEq('保真往返节点数一致', preserveRound.fidelityReport.counts.nodes, 4);
checkEq('保真往返组数一致', preserveRound.fidelityReport.counts.groups, 1);
checkEq('保真往返调整层数一致', preserveRound.fidelityReport.counts.adjustmentLayers, 1);
checkEq('保真往返蒙版数一致', preserveRound.fidelityReport.counts.maskedLayers, 1);
const roundText = preserveRound.structure.find((node) => node.kind === 'text');
check('保真往返文字样式仍存在', roundText && roundText.textStyle && roundText.textStyle.fontSize === 12);

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

const passed = checks.length - failed;
const summary = { ok: failed === 0, passed, failed, total: checks.length, checks };
fs.writeFileSync(resultsPath, JSON.stringify(summary, null, 2));
console.log('\n' + (failed === 0 ? 'PASS' : 'FAIL') + ' — PSD module tests: ' + passed + ' passed, ' + failed + ' failed, ' + checks.length + ' total');
console.log('结果 JSON：' + path.relative(root, resultsPath));
if (failed > 0) process.exitCode = 1;
