#!/usr/bin/env node
/* PhotoStudio 电商主图合规检查器单测 — pure Node (no Electron).
 *
 * Run: node tests/test-compliance.mjs
 * Covers: white background, subject ratio/centering, min edge, aspect ratio,
 *         transparency, OCR watermark keywords/patterns, presets & overrides,
 *         suggestions, and white-square composition (pngjs).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const C = require(path.join(appDir, 'compliance.js'));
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

function makeImage(w, h, fn) {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y) || [255, 255, 255, 255];
    const i = (y * w + x) * 4;
    rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2]; rgba[i + 3] = c[3] == null ? 255 : c[3];
  }
  return rgba;
}
function product(w, h, opts = {}) {
  const bg = opts.bg || [255, 255, 255];
  const alpha = opts.bgAlpha == null ? 255 : opts.bgAlpha;
  const sw = opts.sw || Math.round(w * 0.7), sh = opts.sh || Math.round(h * 0.7);
  const ox = opts.ox == null ? Math.round((w - sw) / 2) : opts.ox;
  const oy = opts.oy == null ? Math.round((h - sh) / 2) : opts.oy;
  return makeImage(w, h, (x, y) => (x >= ox && x < ox + sw && y >= oy && y < oy + sh ? [40, 90, 170, 255] : [bg[0], bg[1], bg[2], alpha]));
}

/* ---------- 1. perfect generic main image ---------- */
const good = product(1000, 1000);
const r1 = C.checkEcommerceCompliance({ width: 1000, height: 1000, rgba: good });
check('perfect white-bg 1:1 image passes generic', r1.ok === true && r1.failed === 0 && r1.preset === 'generic', JSON.stringify(r1.checks.filter((c) => !c.ok)));
check('report has all checks + metrics', r1.total === 7 && r1.passed === 6 && r1.skipped === 1 && r1.metrics.subject_ratio === 0.7 && r1.metrics.border_white_fraction === 1, JSON.stringify({ total: r1.total, passed: r1.passed, skipped: r1.skipped }));
check('OCR skipped check is marked skipped (not failed)', r1.checks.find((c) => c.id === 'no_watermark_text').skipped === true && r1.checks.find((c) => c.id === 'no_watermark_text').ok === true);
check('no suggestions when passing', Array.isArray(r1.suggestions) && r1.suggestions.length === 0);

/* ---------- 2. off-white background ---------- */
const offWhite = product(1000, 1000, { bg: [242, 240, 235] });
const r2 = C.checkEcommerceCompliance({ width: 1000, height: 1000, rgba: offWhite, ocrText: [] });
check('off-white background fails white_background', r2.ok === false && r2.checks.find((c) => c.id === 'white_background').ok === false, JSON.stringify(r2.checks.find((c) => c.id === 'white_background')));
check('white_background failure suggests remove/replace background', r2.suggestions.some((s) => /remove_background|replace_background/.test(s)));

/* ---------- 3. min edge + aspect ratio ---------- */
const small = product(400, 400);
const r3 = C.checkEcommerceCompliance({ width: 400, height: 400, rgba: small });
check('400px image fails min_edge', r3.ok === false && r3.checks.find((c) => c.id === 'min_edge').ok === false);
const wide = product(1000, 800);
const r4 = C.checkEcommerceCompliance({ width: 1000, height: 800, rgba: wide });
check('non-square image fails aspect_ratio', r4.ok === false && r4.checks.find((c) => c.id === 'aspect_ratio').ok === false && r4.metrics.bbox && r4.checks.find((c) => c.id === 'aspect_ratio').detail.ratio === 1.25);
check('aspect failure suggests resize to square', r4.suggestions.some((s) => /resize_document/.test(s)));

/* ---------- 4. subject ratio / centering ---------- */
const tiny = product(1000, 1000, { sw: 100, sh: 100 });
const r5 = C.checkEcommerceCompliance({ width: 1000, height: 1000, rgba: tiny });
check('tiny subject fails subject_ratio', r5.ok === false && r5.checks.find((c) => c.id === 'subject_ratio').ok === false && r5.metrics.subject_ratio === 0.1);
const offCenter = product(1000, 1000, { sw: 700, sh: 700, ox: 0, oy: 0 });
const r6 = C.checkEcommerceCompliance({ width: 1000, height: 1000, rgba: offCenter });
check('off-center subject fails subject_centered', r6.ok === false && r6.checks.find((c) => c.id === 'subject_centered').ok === false, JSON.stringify(r6.checks.find((c) => c.id === 'subject_centered')));
const blank = makeImage(1000, 1000, () => [255, 255, 255, 255]);
const r6b = C.checkEcommerceCompliance({ width: 1000, height: 1000, rgba: blank });
check('blank white image fails subject_ratio (no subject)', r6b.ok === false && r6b.checks.find((c) => c.id === 'subject_ratio').ok === false);

/* ---------- 5. transparency ---------- */
const transparent = product(1000, 1000, { bg: [255, 255, 255], bgAlpha: 0 });
const r7 = C.checkEcommerceCompliance({ width: 1000, height: 1000, rgba: transparent });
check('transparent border fails no_transparency + white_background', r7.ok === false && r7.checks.find((c) => c.id === 'no_transparency').ok === false && r7.checks.find((c) => c.id === 'white_background').ok === false, JSON.stringify(r7.metrics));

/* ---------- 6. OCR watermark text ---------- */
const r8 = C.checkEcommerceCompliance({ width: 1000, height: 1000, rgba: good, ocrText: ['纯棉T恤 夏季新款', '限时特价 包邮'] });
check('promo keyword fails no_watermark_text', r8.ok === false && r8.checks.find((c) => c.id === 'no_watermark_text').ok === false && r8.checks.find((c) => c.id === 'no_watermark_text').detail.found.some((f) => /限时/.test(f.keyword) || /包邮/.test(f.keyword)));
const r9 = C.checkEcommerceCompliance({ width: 1000, height: 1000, rgba: good, ocrText: ['纯棉T恤 夏季新款'] });
check('clean OCR text passes no_watermark_text', r9.ok === true && r9.checks.find((c) => c.id === 'no_watermark_text').ok === true);
const r10 = C.checkEcommerceCompliance({ width: 1000, height: 1000, rgba: good, ocrText: [{ text: '联系 13800138000' }, { text: 'www.example.com' }] });
check('phone / URL patterns detected', r10.checks.find((c) => c.id === 'no_watermark_text').ok === false && r10.checks.find((c) => c.id === 'no_watermark_text').detail.found.length === 2, JSON.stringify(r10.checks.find((c) => c.id === 'no_watermark_text').detail));
const r11 = C.checkEcommerceCompliance({ width: 1000, height: 1000, rgba: good, ocrText: ['VIP会员专享'], options: { forbid_text: ['VIP'] } });
check('forbid_text custom keyword detected', r11.checks.find((c) => c.id === 'no_watermark_text').ok === false);

/* ---------- 7. presets & overrides ---------- */
const r12 = C.checkEcommerceCompliance({ width: 1000, height: 1000, rgba: good, preset: 'amazon', ocrText: [] });
check('amazon preset requires 1600px + 85% subject', r12.ok === false && r12.preset === 'amazon' && r12.checks.find((c) => c.id === 'min_edge').ok === false && r12.checks.find((c) => c.id === 'subject_ratio').ok === false);
const big = product(1600, 1600, { sw: 1400, sh: 1400 });
const r13 = C.checkEcommerceCompliance({ width: 1600, height: 1600, rgba: big, preset: 'amazon', ocrText: [] });
check('1600px 87.5% subject passes amazon preset', r13.ok === true && r13.failed === 0, JSON.stringify(r13.checks.filter((c) => !c.ok)));
const r14 = C.checkEcommerceCompliance({ width: 400, height: 400, rgba: small, options: { min_edge: 300 } });
check('min_edge override allows 400px', r14.checks.find((c) => c.id === 'min_edge').ok === true);
const r15 = C.checkEcommerceCompliance({ width: 1000, height: 1000, rgba: good, bytes: 5 * 1024 * 1024, format: 'jpeg' });
check('file size check fails over 3MB and format check passes', r15.ok === false && r15.checks.find((c) => c.id === 'max_file_bytes').ok === false && r15.checks.find((c) => c.id === 'format').ok === true);

/* ---------- 8. composeOnWhiteSquare ---------- */
const srcPng = new PNG({ width: 200, height: 100 });
for (let y = 0; y < 100; y++) for (let x = 0; x < 200; x++) {
  const i = (y * 200 + x) * 4;
  srcPng.data[i] = 200; srcPng.data[i + 1] = 40; srcPng.data[i + 2] = 40; srcPng.data[i + 3] = 255;
}
const outBuf = C.composeOnWhiteSquare(PNG.sync.write(srcPng), 1000);
const outPng = PNG.sync.read(outBuf);
check('composeOnWhiteSquare output is 1000x1000', outPng.width === 1000 && outPng.height === 1000);
const px = (x, y) => { const i = (y * outPng.width + x) * 4; return [outPng.data[i], outPng.data[i + 1], outPng.data[i + 2], outPng.data[i + 3]]; };
check('corner is white', px(2, 2).join(',') === '255,255,255,255', px(2, 2).join(','));
check('center is the product color', px(500, 500).join(',') === '200,40,40,255', px(500, 500).join(','));
check('top/bottom padding is white (contain, centered)', px(500, 100).join(',') === '255,255,255,255' && px(500, 900).join(',') === '255,255,255,255');
check('scaled product keeps aspect ratio (960x480 centered with 4% margin)', px(30, 500).join(',') === '200,40,40,255' && px(970, 500).join(',') === '200,40,40,255' && px(10, 500).join(',') === '255,255,255,255');
const composedReport = C.checkEcommerceCompliance({ width: outPng.width, height: outPng.height, rgba: new Uint8Array(outPng.data.buffer, outPng.data.byteOffset, outPng.data.length), ocrText: [] });
check('composed square image passes generic compliance', composedReport.ok === true && composedReport.metrics.subject_ratio === 0.96, JSON.stringify(composedReport.checks.filter((c) => !c.ok)));

/* ---------- 9. report shape ---------- */
check('report has checked_at ISO timestamp', typeof r1.checked_at === 'string' && !Number.isNaN(Date.parse(r1.checked_at)));
check('check ids are stable', r1.checks.map((c) => c.id).join(',') === 'min_edge,aspect_ratio,white_background,subject_ratio,subject_centered,no_transparency,no_watermark_text,format'.replace(',format', ''), r1.checks.map((c) => c.id).join(','));
check('exports presets + tools', Object.keys(C.PRESETS).join(',') === 'generic,taobao,jd,amazon' && C.COMPLIANCE_TOOLS.length === 2 && C.COMPLIANCE_TOOLS[0].name === 'photo_check_ecommerce_compliance' && C.COMPLIANCE_TOOLS[1].name === 'photo_fix_ecommerce_compliance');

const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
fs.writeFileSync(path.join(outDir, 'compliance-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
process.exitCode = summary.failed ? 1 : 0;
