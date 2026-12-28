#!/usr/bin/env node
/* PhotoStudio 标注驱动 2.0 单测 — pure Node.
 *
 * Run: node tests/test-annotation-v2.mjs
 * Covers: colored box/mark detection (red/green/blue), inner rect, numbered
 *         labels from OCR lines, sorting, action planning (color/number/index/
 *         all/kind, replace/redact/fill/skip) and validation errors.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const A = require(path.join(appDir, 'annotation-v2.js'));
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

const RED = [220, 40, 40], GREEN = [40, 180, 60], BLUE = [40, 90, 220], WHITE = [255, 255, 255];
function makeRgba(w, h, fn) {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y) || [255, 255, 255, 255];
    const i = (y * w + x) * 4;
    rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2]; rgba[i + 3] = c[3] == null ? 255 : c[3];
  }
  return rgba;
}
function drawBox(rgba, w, h, box, thickness, color) {
  const x1 = box.x + box.w - 1, y1 = box.y + box.h - 1;
  for (let y = box.y; y <= y1; y++) for (let x = box.x; x <= x1; x++) {
    const border = x < box.x + thickness || x > x1 - thickness || y < box.y + thickness || y > y1 - thickness;
    if (!border) continue;
    const i = (y * w + x) * 4;
    rgba[i] = color[0]; rgba[i + 1] = color[1]; rgba[i + 2] = color[2]; rgba[i + 3] = 255;
  }
}
function fillRect(rgba, w, h, box, color) {
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) {
    const i = (y * w + x) * 4;
    rgba[i] = color[0]; rgba[i + 1] = color[1]; rgba[i + 2] = color[2]; rgba[i + 3] = 255;
  }
}

/* ---------------- color classification ---------------- */
check('colorKey maps English and Chinese names', A.colorKey('red') === 'red' && A.colorKey('绿') === 'green' && A.colorKey('purple') === 'purple' && A.colorKey('pink') === null);
check('colorFromRgb classifies saturated colors', A.colorFromRgb(220, 40, 40) === 'red' && A.colorFromRgb(40, 180, 60) === 'green' && A.colorFromRgb(40, 90, 220) === 'blue' && A.colorFromRgb(240, 200, 30) === 'yellow');
check('colorFromRgb ignores white/gray/black', A.colorFromRgb(255, 255, 255) === null && A.colorFromRgb(128, 128, 128) === null && A.colorFromRgb(10, 10, 10) === null);

/* ---------------- detection ---------------- */
const W = 400, H = 200;
const rgba = makeRgba(W, H, () => [255, 255, 255, 255]);
drawBox(rgba, W, H, { x: 20, y: 20, w: 100, h: 60 }, 4, RED);
drawBox(rgba, W, H, { x: 200, y: 20, w: 80, h: 50 }, 3, GREEN);
fillRect(rgba, W, H, { x: 300, y: 120, w: 30, h: 30 }, BLUE); // solid block → mark (not a hollow box)
const anns = A.detectAnnotations({ width: W, height: H, rgba });
check('detects 3 annotations', anns.length === 3, JSON.stringify(anns));
const red = anns.find((a) => a.color === 'red');
const green = anns.find((a) => a.color === 'green');
const blue = anns.find((a) => a.color === 'blue');
check('red box: kind=box + bbox + inner rect (inset by border 4)', red && red.kind === 'box' && JSON.stringify(red.bbox) === JSON.stringify({ x: 20, y: 20, w: 100, h: 60 }) && JSON.stringify(red.inner) === JSON.stringify({ x: 24, y: 24, w: 92, h: 52 }), JSON.stringify(red));
check('green box: kind=box + inner rect (border 3)', green && green.kind === 'box' && green.inner.x === 203 && green.inner.y === 23 && green.inner.w === 74 && green.inner.h === 44, JSON.stringify(green));
check('blue solid block: kind=mark, no inner', blue && blue.kind === 'mark' && blue.inner === null, JSON.stringify(blue));
check('annotations sorted top-to-bottom / left-to-right with ids', anns[0].id === 'a1' && anns[0].color === 'red' && anns[1].color === 'green' && anns[2].color === 'blue');
check('color names in Chinese', red.color_name === '红' && green.color_name === '绿' && blue.color_name === '蓝');

/* ---------------- numbered labels from OCR lines ---------------- */
const ocrLines = [
  { text: '1', bbox: { x: 10, y: 8, w: 10, h: 12 } },
  { text: '2', bbox: { x: 190, y: 8, w: 10, h: 12 } },
  { text: 'hello', bbox: { x: 30, y: 100, w: 40, h: 12 } }
];
const anns2 = A.detectAnnotations({ width: W, height: H, rgba, ocrLines });
check('numbered labels resolved from OCR digit lines', anns2.find((a) => a.color === 'red').number === 1 && anns2.find((a) => a.color === 'green').number === 2 && anns2.find((a) => a.color === 'blue').number === null);
const annsNoOcr = A.detectAnnotations({ width: W, height: H, rgba });
check('without OCR numbers are null', annsNoOcr.every((a) => a.number === null));

/* ---------------- planActions ---------------- */
const p1 = A.planActions(anns2, { by: 'color', value: 'green', action: 'replace', image_path: '/tmp/a.png', fit: 'contain' });
check('replace by color targets the box interior', p1.ok && p1.ops.length === 1 && p1.ops[0].action === 'replace' && p1.ops[0].tool === 'photo_replace_region_with_image' && p1.ops[0].target.x === 203 && p1.ops[0].args.image_path === '/tmp/a.png' && p1.ops[0].args.fit === 'contain' && p1.ops[0].args.remove_annotation === true, JSON.stringify(p1.ops));
const p2 = A.planActions(anns2, { by: 'number', value: 1, action: 'redact' });
check('redact by number uses photo_redact_sensitive with inner box', p2.ok && p2.ops.length === 1 && p2.ops[0].tool === 'photo_redact_sensitive' && p2.ops[0].args.boxes[0].x === 24, JSON.stringify(p2.ops));
const p3 = A.planActions(anns2, { by: 'index', value: 2, action: 'fill', fill: '#00ff00' });
check('fill by index uses photo_add_shape rect', p3.ok && p3.ops[0].tool === 'photo_add_shape' && p3.ops[0].args.kind === 'rect' && p3.ops[0].args.fill === '#00ff00' && p3.ops[0].args.stroke === 'none');
const p4 = A.planActions(anns2, [{ by: 'color', value: 'green', action: 'redact' }, { by: 'all', action: 'fill' }]);
check('multi-action plan dedupes already-handled annotations', p4.ok && p4.ops.length === 3 && p4.ops.map((o) => o.annotation_id + ':' + o.action).join(',') === 'a2:redact,a1:fill,a3:fill' && p4.skipped.length === 1 && p4.skipped[0].annotation_id === 'a2', JSON.stringify({ ops: p4.ops.map((o) => o.annotation_id + ':' + o.action), skipped: p4.skipped }));
const p4b = A.planActions(anns2, { by: 'all', action: 'skip' });
check('skip action produces no ops and lists all skipped', p4b.ok === false && p4b.ops.length === 0 && p4b.skipped.length === 3);
const p5 = A.planActions(anns2, { by: 'color', value: 'blue', action: 'replace', image_path: '/tmp/a.png' });
check('replace on a mark is skipped with reason', p5.ok === false && p5.skipped.length === 1 && /mark/.test(p5.skipped[0].reason), JSON.stringify(p5));
const p6 = A.planActions(anns2, { by: 'color', value: 'green', action: 'replace' });
check('replace without image_path reports an error', p6.ok === false && p6.errors.some((e) => /image_path/.test(e)));
const p7 = A.planActions(anns2, { by: 'color', value: 'pink', action: 'redact' });
check('unknown color reports an error', p7.ok === false && p7.errors.some((e) => /未知颜色/.test(e)));
const p8 = A.planActions(anns2, { by: 'nope', action: 'redact' });
check('unknown selector reports an error', p8.ok === false && p8.errors.some((e) => /未知 by/.test(e)));
const p9 = A.planActions(anns2, { by: 'all', action: 'explode' });
check('unknown action reports an error', p9.ok === false && p9.errors.some((e) => /未知 action/.test(e)));
const p10 = A.planActions(anns2, []);
check('empty actions is rejected', p10.ok === false && /actions/.test(p10.error));
const p11 = A.planActions(anns2, { by: 'color', value: '红', action: 'redact' });
check('Chinese color name works as selector', p11.ok && p11.ops[0].color === 'red');

/* ---------------- guidance ---------------- */
const g = A.guidance();
check('guidance lists 6 colors + actions + selectors', g.colors.length === 6 && g.actions.length === 4 && g.selectors.includes('color'));

const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
fs.writeFileSync(path.join(outDir, 'annotation-v2-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
process.exitCode = summary.failed ? 1 : 0;
