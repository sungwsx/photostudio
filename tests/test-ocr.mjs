#!/usr/bin/env node
/**
 * tests/test-ocr.mjs — real end-to-end test for PhotoStudio's local OCR module.
 *
 * Calls app/ocr.js for real (tesseract.js 7 + local 4.0.0_best_int data):
 *   1. tests/fixtures/sample_board_red_boxes.png  (English fixture, Buffer)
 *      and a JPEG copy (tests/out/ocr-test-en.jpg)
 *   2. tests/out/ocr-test-zh.png  (generated here with python3 + PIL + a system
 *      CJK font, sent as a base64 data URL and as a Buffer)
 *   3. minConfidence filtering, bad input handling, timeout handling,
 *      worker reuse, terminateOcr() and lazy re-creation.
 *
 * Prints PASS/FAIL lines, text summaries, line counts and timings.
 * Writes tests/out/ocr-results.json. Exit code: 0 = all checks pass, 1 = fail.
 *
 * Run from the repo root:   node tests/test-ocr.mjs
 */

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(__dirname, 'out');
const ZH_IMAGE = path.join(OUT_DIR, 'ocr-test-zh.png');
const JPG_IMAGE = path.join(OUT_DIR, 'ocr-test-en.jpg');
const EN_FIXTURE = path.join(__dirname, 'fixtures', 'sample_board_red_boxes.png');
const RESULTS_JSON = path.join(OUT_DIR, 'ocr-results.json');
const ASSETS_DIR = path.join(ROOT, 'app', 'assets', 'ocr');

const require = createRequire(import.meta.url);
const ocr = require(path.join(ROOT, 'app', 'ocr.js'));

const checks = [];
let failed = 0;

function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  checks.push({ name, pass: ok, detail: String(detail || '') });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? '  — ' + detail : ''));
  if (!ok) failed += 1;
  return ok;
}

function preview(text, max = 240) {
  const s = String(text == null ? '' : text).replace(/\n/g, ' \\n ');
  return s.length > max ? s.slice(0, max) + ' …' : s;
}

function cjkCount(text) {
  return (String(text || '').match(/[\u4e00-\u9fff]/g) || []).length;
}

function digitCount(text) {
  return (String(text || '').match(/[0-9]/g) || []).length;
}

function hasValidLineShape(lines, width, height) {
  if (!Array.isArray(lines) || lines.length === 0) return false;
  return lines.every((line) => (
    line && typeof line.text === 'string' && line.text.trim().length > 0
    && line.bbox && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(line.bbox[k]))
    && line.bbox.x >= 0 && line.bbox.y >= 0 && line.bbox.w > 0 && line.bbox.h > 0
    && line.bbox.x + line.bbox.w <= width && line.bbox.y + line.bbox.h <= height
    && Number.isFinite(line.confidence) && line.confidence >= 0 && line.confidence <= 100
  ));
}

function sortedByY(lines) {
  if (!Array.isArray(lines)) return false;
  return lines.every((line, i) => i === 0 || line.bbox.y + 2 >= lines[i - 1].bbox.y);
}

const timings = {};
const results = { english: null, chinese: null, minConfidence: null };

/* ------------------------------------------------------------------------- *
 * Chinese test image: generate with python3 + PIL + a macOS CJK system font.
 * ------------------------------------------------------------------------- */

const PY_GEN = String.raw`import sys, os, glob
from PIL import Image, ImageDraw, ImageFont

out_path = sys.argv[1]
candidates = [
    ("/System/Library/Fonts/PingFang.ttc", 2),
    ("/System/Library/Fonts/STHeiti Medium.ttc", 1),
    ("/System/Library/Fonts/STHeiti Light.ttc", 1),
    ("/System/Library/Fonts/Hiragino Sans GB.ttc", 0),
    ("/System/Library/Fonts/Supplemental/Arial Unicode.ttf", 0),
    ("/Library/Fonts/Arial Unicode.ttf", 0),
]

def usable(font):
    try:
        return font.getmask("星").size[0] > 0
    except Exception:
        return False

chosen = None
for path, index in candidates:
    if not os.path.exists(path):
        continue
    for idx in (index, 0):
        try:
            f = ImageFont.truetype(path, 56, index=idx)
        except Exception:
            continue
        if usable(f):
            chosen = (path, idx, f)
            break
    if chosen:
        break

if chosen is None:
    found = []
    for pat in ("/System/Library/Fonts/**/*.ttc", "/System/Library/Fonts/**/*.ttf",
                "/Library/Fonts/**/*.ttc", "/Library/Fonts/**/*.ttf"):
        found.extend(glob.glob(pat, recursive=True))
    for path in found:
        try:
            f = ImageFont.truetype(path, 56)
        except Exception:
            continue
        if usable(f):
            chosen = (path, 0, f)
            break

if chosen is None:
    print("NO_USABLE_CJK_FONT")
    print("available fonts: " + ", ".join(found[:60]))
    sys.exit(2)

font_path, font_index, font = chosen
family, style = font.getname()
img = Image.new("RGB", (1000, 420), "white")
draw = ImageDraw.Draw(img)
small = ImageFont.truetype(font_path, 44, index=font_index)
lines = ["星光修图工作室", "本地文字识别测试", "订单编号：2026 年 12 月 23 日", "中文 OCR 测试通过"]
y = 36
for i, line in enumerate(lines):
    draw.text((48, y), line, font=(font if i < 2 else small), fill="black")
    y += 92
img.save(out_path)
print("FONT|{}|{}|{}|{}".format(font_path, font_index, family, style))
print("SIZE|{}x{}".format(img.size[0], img.size[1]))
`;

let zhFont = 'unknown font';

function ensureChineseImage() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  try {
    const stdout = execFileSync('python3', ['-c', PY_GEN, ZH_IMAGE], { encoding: 'utf8', timeout: 60000 });
    const fontLine = stdout.split('\n').find((line) => line.startsWith('FONT|'));
    if (fontLine) {
      const parts = fontLine.split('|');
      zhFont = parts[3] + ' ' + parts[4] + ' (' + parts[1] + ' #' + parts[2] + ')';
    }
    return true;
  } catch (err) {
    const stderr = err && err.stderr ? String(err.stderr).trim() : '';
    console.log('WARN  python3/PIL 生成中文图失败: ' + (err && err.message ? err.message : String(err)));
    if (stderr) console.log('      ' + stderr.split('\n').slice(0, 6).join('\n      '));
    if (fs.existsSync(ZH_IMAGE)) {
      console.log('WARN  回退到已有的 ' + path.relative(ROOT, ZH_IMAGE));
      return true;
    }
    return false;
  }
}

function ensureJpegCopy() {
  try {
    execFileSync('python3', ['-c', 'from PIL import Image; import sys; Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2], quality=92)', EN_FIXTURE, JPG_IMAGE], { encoding: 'utf8', timeout: 60000 });
    return fs.existsSync(JPG_IMAGE);
  } catch (err) {
    console.log('WARN  生成 JPEG 副本失败: ' + (err && err.message ? err.message : String(err)));
    return false;
  }
}

/* ------------------------------------------------------------------------- *
 * Static checks + generated Chinese image
 * ------------------------------------------------------------------------- */

console.log('PhotoStudio 1.1.0 — 本地 OCR 测试 (app/ocr.js)');
console.log('node ' + process.version + ' · ' + process.platform + ' ' + process.arch);
console.log('');

check('模块导出 recognizeImage / terminateOcr',
  typeof ocr.recognizeImage === 'function' && typeof ocr.terminateOcr === 'function');
check("DEFAULT_LANG === 'chi_sim+eng'", ocr.DEFAULT_LANG === 'chi_sim+eng', String(ocr.DEFAULT_LANG));

for (const [lang, minSize, maxSize] of [['chi_sim', 1000000, 2200000], ['eng', 2200000, 3500000]]) {
  const p = path.join(ASSETS_DIR, lang + '.traineddata.gz');
  const exists = fs.existsSync(p);
  const size = exists ? fs.statSync(p).size : 0;
  const gz = exists ? fs.readFileSync(p).subarray(0, 2) : Buffer.alloc(0);
  check('app/assets/ocr/' + lang + '.traineddata.gz (4.0.0_best_int gzip)',
    exists && size > minSize && size < maxSize && gz[0] === 0x1f && gz[1] === 0x8b,
    exists ? size + ' bytes' : 'missing');
}

check('英文 fixture 存在', fs.existsSync(EN_FIXTURE), path.relative(ROOT, EN_FIXTURE));
const zhGenerated = ensureChineseImage();
check('中文自造图已生成', zhGenerated && fs.existsSync(ZH_IMAGE), path.relative(ROOT, ZH_IMAGE) + ' — ' + zhFont);
const jpgGenerated = ensureJpegCopy();
check('英文 fixture 的 JPEG 副本已生成', jpgGenerated, path.relative(ROOT, JPG_IMAGE));

let en = null;
let zhUrl = null;
let zhBufRes = null;
let zhMin = null;
let recovery = null;
let afterTerminate = null;

try {
  /* ----------------------------------------------------------------------- *
   * 1. English fixture (cold call — includes lazy worker creation)
   * ----------------------------------------------------------------------- */
  console.log('\n[1] 英文 fixture — tests/fixtures/sample_board_red_boxes.png (Buffer)');
  {
    const buf = fs.readFileSync(EN_FIXTURE);
    const t0 = Date.now();
    en = await ocr.recognizeImage(buf);
    timings.englishColdMs = Date.now() - t0;
    console.log('  ok=' + en.ok + '  lines=' + (en.lines ? en.lines.length : 'n/a')
      + '  size=' + en.width + 'x' + en.height + '  time=' + timings.englishColdMs + ' ms');
    if (en.ok) console.log('  text: ' + preview(en.text, 260));
    else console.log('  error: ' + en.error);

    check('英文 fixture: ok === true', en.ok === true, en.ok ? '' : String(en.error));
    check('英文 fixture: 尺寸 1333×604', en.width === 1333 && en.height === 604, en.width + 'x' + en.height);
    check('英文 fixture: 识别到 Starlight', /starlight/i.test(en.text || ''));
    check('英文 fixture: 识别到 print', /\bprint\b/i.test(en.text || ''));
    check('英文 fixture: lines 数量 ≥ 5', (en.lines || []).length >= 5, 'lines=' + (en.lines || []).length);
    check('英文 fixture: lines 字段形状 / bbox 在图像内', hasValidLineShape(en.lines, en.width, en.height));
    check('英文 fixture: lines 按 y 排序', sortedByY(en.lines));
    check('英文 fixture: 首行是页眉、末行是页脚（阅读顺序）', (en.lines || []).length > 0
      && /PHOTOSTUDIO/i.test(en.lines[0].text)
      && /open-source/i.test(en.lines[en.lines.length - 1].text));
    results.english = {
      ok: en.ok, width: en.width, height: en.height,
      lines: en.lines ? en.lines.length : 0, confidence: en.confidence,
      durationMs: en.durationMs, text: en.text,
    };
  }

  /* ----------------------------------------------------------------------- *
   * 1b. Same fixture as JPEG — exercises JPEG header size parsing
   * ----------------------------------------------------------------------- */
  console.log('\n[1b] 英文 fixture JPEG 副本 — tests/out/ocr-test-en.jpg (Buffer)');
  {
    const jpg = fs.readFileSync(JPG_IMAGE);
    const t0 = Date.now();
    const enJpg = await ocr.recognizeImage(jpg);
    timings.englishJpegMs = Date.now() - t0;
    console.log('  ok=' + enJpg.ok + '  lines=' + (enJpg.lines ? enJpg.lines.length : 'n/a')
      + '  size=' + enJpg.width + 'x' + enJpg.height + '  time=' + timings.englishJpegMs + ' ms');
    check('JPEG fixture: ok === true', enJpg.ok === true, enJpg.ok ? '' : String(enJpg.error));
    check('JPEG fixture: 尺寸 1333×604', enJpg.width === 1333 && enJpg.height === 604, enJpg.width + 'x' + enJpg.height);
    check('JPEG fixture: 识别到 Starlight', /starlight/i.test(enJpg.text || ''));
    results.englishJpeg = {
      ok: enJpg.ok, width: enJpg.width, height: enJpg.height,
      lines: enJpg.lines ? enJpg.lines.length : 0, text: enJpg.text,
    };
  }

  /* ----------------------------------------------------------------------- *
   * 2. Chinese image via data URL
   * ----------------------------------------------------------------------- */
  console.log('\n[2] 中文自造图 — tests/out/ocr-test-zh.png (data URL)');
  const zhBuf = fs.readFileSync(ZH_IMAGE);
  const zhDataUrl = 'data:image/png;base64,' + zhBuf.toString('base64');
  {
    const t0 = Date.now();
    zhUrl = await ocr.recognizeImage(zhDataUrl);
    timings.chineseDataUrlMs = Date.now() - t0;
    const cjk = cjkCount(zhUrl.text);
    const digits = digitCount(zhUrl.text);
    console.log('  ok=' + zhUrl.ok + '  lines=' + (zhUrl.lines ? zhUrl.lines.length : 'n/a')
      + '  size=' + zhUrl.width + 'x' + zhUrl.height + '  time=' + timings.chineseDataUrlMs + ' ms');
    console.log('  text: ' + preview(zhUrl.text, 300));
    console.log('  cjk=' + cjk + '  digits=' + digits);

    check('中文图: ok === true', zhUrl.ok === true, zhUrl.ok ? '' : String(zhUrl.error));
    check('中文图: 尺寸 1000×420', zhUrl.width === 1000 && zhUrl.height === 420, zhUrl.width + 'x' + zhUrl.height);
    check('中文图: 可读中文（≥2 个汉字）', cjk >= 2, 'cjk=' + cjk);
    check('中文图: 识别到数字', digits >= 2, 'digits=' + digits);
    check('中文图: 含中文关键词（文字/识别/测试/中文）', ['文字', '识别', '测试', '中文'].some((w) => (zhUrl.text || '').includes(w)));
    check('中文图: lines 数量 ≥ 2', (zhUrl.lines || []).length >= 2, 'lines=' + (zhUrl.lines || []).length);
    check('中文图: lines 字段形状 / bbox 在图像内', hasValidLineShape(zhUrl.lines, zhUrl.width, zhUrl.height));
    check('中文图: lines 按 y 排序', sortedByY(zhUrl.lines));
    results.chinese = {
      ok: zhUrl.ok, width: zhUrl.width, height: zhUrl.height,
      lines: zhUrl.lines ? zhUrl.lines.length : 0, confidence: zhUrl.confidence,
      durationMs: zhUrl.durationMs, cjkCount: cjk, digitCount: digits, text: zhUrl.text,
    };
  }

  /* ----------------------------------------------------------------------- *
   * 3. Chinese image via Buffer — proves the worker is reused
   * ----------------------------------------------------------------------- */
  console.log('\n[3] 中文自造图 (Buffer) — 验证 worker 复用');
  {
    const t0 = Date.now();
    zhBufRes = await ocr.recognizeImage(zhBuf);
    timings.chineseBufferMs = Date.now() - t0;
    console.log('  ok=' + zhBufRes.ok + '  lines=' + (zhBufRes.lines ? zhBufRes.lines.length : 'n/a')
      + '  time=' + timings.chineseBufferMs + ' ms');
    check('中文 Buffer: ok === true', zhBufRes.ok === true);
    check('data URL 与 Buffer 的 text 一致', zhBufRes.text === zhUrl.text);
    console.log('  INFO worker 复用耗时: cold=' + timings.englishColdMs + ' ms → warm='
      + timings.chineseDataUrlMs + ' / ' + timings.chineseBufferMs + ' ms');
  }

  /* ----------------------------------------------------------------------- *
   * 4. minConfidence filtering
   * ----------------------------------------------------------------------- */
  console.log('\n[4] minConfidence 过滤（阈值 90）');
  const threshold = 90;
  {
    const t0 = Date.now();
    zhMin = await ocr.recognizeImage(zhBuf, { minConfidence: threshold });
    timings.minConfidenceMs = Date.now() - t0;
    const kept = (zhMin.lines || []).length;
    console.log('  ok=' + zhMin.ok + '  lines=' + kept + ' / ' + zhMin.totalLines
      + '  time=' + timings.minConfidenceMs + ' ms');
    console.log('  text: ' + preview(zhMin.text, 300));
    check('minConfidence: ok === true', zhMin.ok === true);
    check('minConfidence: 保留的 lines 全部 ≥ 90', (zhMin.lines || []).every((l) => l.confidence >= threshold), 'kept=' + kept);
    check('minConfidence: totalLines 保留过滤前总数', zhMin.totalLines === (zhUrl.lines || []).length);
    check('minConfidence: 确实过滤掉低置信行', kept > 0 && kept < (zhUrl.lines || []).length, kept + ' < ' + (zhUrl.lines || []).length);
    check('minConfidence: text 由保留下来的 lines 用换行拼接', zhMin.text === (zhMin.lines || []).map((l) => l.text).join('\n'));
    results.minConfidence = { threshold, lines: kept, totalLines: zhMin.totalLines, text: zhMin.text };
  }

  /* ----------------------------------------------------------------------- *
   * 5. Bad input tolerance
   * ----------------------------------------------------------------------- */
  console.log('\n[5] 坏图 / 非法输入容错');
  {
    const bad1 = await ocr.recognizeImage(Buffer.from('definitely not a PNG image'));
    check('坏图 Buffer → ok:false 且有可读 error', bad1.ok === false && typeof bad1.error === 'string' && bad1.error.length > 0, String(bad1.error));
    const bad2 = await ocr.recognizeImage('data:image/png;base64,AAAA');
    check('坏 data URL → ok:false', bad2.ok === false, String(bad2.error));
    const bad3 = await ocr.recognizeImage(zhBuf, { lang: 'fra' });
    check('未知 lang → ok:false + 可读错误', bad3.ok === false && /Unsupported OCR language/i.test(bad3.error || ''), String(bad3.error));
  }

  /* ----------------------------------------------------------------------- *
   * 5b. Corrupt PNG — header/size look valid, pixel data is broken
   * ----------------------------------------------------------------------- */
  console.log('\n[5b] 损坏 PNG（签名/尺寸可读，像素数据损坏）');
  {
    const truncated = fs.readFileSync(EN_FIXTURE).subarray(0, 200);
    const badPng = await ocr.recognizeImage(truncated);
    check('损坏 PNG → ok:false + 可读 error', badPng.ok === false && typeof badPng.error === 'string' && badPng.error.length > 0, String(badPng.error));

    const t0 = Date.now();
    const recovered = await ocr.recognizeImage(zhBuf);
    timings.corruptRecoveryMs = Date.now() - t0;
    console.log('  损坏图报错后恢复: ok=' + recovered.ok + '  time=' + timings.corruptRecoveryMs + ' ms');
    check('损坏 PNG 报错后 worker 可恢复', recovered.ok === true && cjkCount(recovered.text) >= 2, 'time=' + timings.corruptRecoveryMs + ' ms');
  }

  /* ----------------------------------------------------------------------- *
   * 6. Timeout tolerance + recovery
   * ----------------------------------------------------------------------- */
  console.log('\n[6] 超时容错 + 恢复');
  {
    const t0 = Date.now();
    const timedOut = await ocr.recognizeImage(zhBuf, { timeoutMs: 1 });
    timings.timeoutMs = Date.now() - t0;
    check('timeoutMs=1 → ok:false, code=OCR_TIMEOUT', timedOut.ok === false && timedOut.code === 'OCR_TIMEOUT', String(timedOut.error));

    const t1 = Date.now();
    recovery = await ocr.recognizeImage(zhBuf);
    timings.recoveryMs = Date.now() - t1;
    console.log('  timeout 后恢复: ok=' + recovery.ok + '  lines=' + (recovery.lines ? recovery.lines.length : 'n/a')
      + '  time=' + timings.recoveryMs + ' ms');
    check('超时后下一次识别恢复成功', recovery.ok === true && cjkCount(recovery.text) >= 2, 'time=' + timings.recoveryMs + ' ms');
  }

  /* ----------------------------------------------------------------------- *
   * 7. terminateOcr() + lazy re-creation
   * ----------------------------------------------------------------------- */
  console.log('\n[7] terminateOcr() + 懒加载重建');
  {
    let threw = false;
    try { await ocr.terminateOcr(); } catch (e) { threw = true; }
    check('terminateOcr() 正常返回', threw === false);

    const t0 = Date.now();
    afterTerminate = await ocr.recognizeImage(zhBuf);
    timings.afterTerminateMs = Date.now() - t0;
    console.log('  terminate 后再次识别: ok=' + afterTerminate.ok + '  time=' + timings.afterTerminateMs + ' ms');
    check('terminateOcr() 后再次调用可懒加载重建 worker', afterTerminate.ok === true && cjkCount(afterTerminate.text) >= 2);
  }
} catch (err) {
  console.error('FAIL  未预期的异常: ' + (err && err.stack ? err.stack : err));
  checks.push({ name: '未预期异常', pass: false, detail: String(err) });
  failed += 1;
} finally {
  try { await ocr.terminateOcr(); } catch (_) { /* ignore */ }

  const total = checks.length;
  const passed = total - failed;
  const payload = {
    ok: failed === 0,
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform + ' ' + process.arch,
    timingsMs: timings,
    summary: { passed, failed, total },
    checks,
    english: results.english,
    englishJpeg: results.englishJpeg || null,
    chinese: results.chinese,
    minConfidence: results.minConfidence,
  };

  try {
    fs.writeFileSync(RESULTS_JSON, JSON.stringify(payload, null, 2) + '\n');
  } catch (err) {
    console.log('WARN  无法写入 ' + RESULTS_JSON + ': ' + err.message);
  }

  console.log('\n' + '='.repeat(64));
  console.log((failed === 0 ? 'PASS' : 'FAIL') + ' — ' + passed + '/' + total + ' checks passed, ' + failed + ' failed');
  console.log('timings: ' + JSON.stringify(timings));
  console.log('results: ' + path.relative(ROOT, RESULTS_JSON));
  process.exitCode = failed === 0 ? 0 : 1;
}
