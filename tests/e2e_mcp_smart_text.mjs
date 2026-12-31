// PhotoStudio smart-text MCP E2E — OCR text style analysis (font size / weight / colour /
// letter spacing / slant / candidate fonts), replace_text auto_style + keep_layout,
// diff + OCR verification, auto rollback, batch recipe step and the 6000万→7700万 regression.
// No LLM. Synthetic fixtures are drawn by the real renderer (Playwright Electron, hidden window)
// so the test works on any machine with a CJK system font.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const outDir = path.join(root, 'tests', 'out', 'smart-text');
const fixDir = path.join(outDir, 'fixtures');
fs.mkdirSync(fixDir, { recursive: true });
const appRequire = createRequire(path.join(appDir, 'package.json'));
const { PNG } = appRequire('pngjs');
const resultPath = process.env.PHOTOSTUDIO_SMART_TEXT_RESULT || path.join(root, 'tests', 'out', 'smart-text-results.json');

const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail: String(detail).split(root).join('<repo>').split(os.tmpdir()).join('<tmp>').slice(0, 500) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail)); }
function skip(name, why) { checks.push({ name, ok: true, skipped: true, detail: why }); console.log('SKIP ' + name + ' | ' + why); }
function pngSize(file) { const b = fs.readFileSync(file); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length }; }
function hexRgb(hex) { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '')); if (!m) return null; const n = parseInt(m[1], 16); return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }; }
function colorNear(a, b, tol = 16) { const x = hexRgb(a), y = hexRgb(b); if (!x || !y) return false; return Math.max(Math.abs(x.r - y.r), Math.abs(x.g - y.g), Math.abs(x.b - y.b)) <= tol; }
function near(actual, expected, tol) { return Math.abs(actual - expected) <= tol; }

let child = null;
const stderr = [];

try {
  /* ---------- 0. synthetic fixtures (drawn by the real renderer, hidden window) ---------- */
  const { _electron: electron } = appRequire('playwright');
  const genEnv = { ...process.env }; delete genEnv.ELECTRON_RUN_AS_NODE;
  if (process.platform === 'win32') genEnv.ELECTRON_NO_ATTACH_CONSOLE = '1';
  genEnv.PHOTOSTUDIO_E2E_HIDDEN = '1';
  genEnv.PHOTOSTUDIO_AI_BASE_URL = 'http://127.0.0.1:9/v1';
  genEnv.PHOTOSTUDIO_UPDATE_DISABLE = '1';
  genEnv.PHOTOSTUDIO_USER_DATA_DIR = path.join(os.tmpdir(), 'ps-e2e-smart-text-ud');
  fs.mkdirSync(genEnv.PHOTOSTUDIO_USER_DATA_DIR, { recursive: true });
  let manifest = null;
  {
    const genApp = await electron.launch({ executablePath: appRequire('electron'), args: process.platform === 'linux' ? [appDir, '--no-sandbox'] : [appDir], cwd: appDir, env: genEnv });
    try {
      const page = await genApp.firstWindow();
      const start = Date.now();
      while (Date.now() - start < 30000) {
        try { if (await page.evaluate(() => window.__photoStudioReady === true)) break; } catch (_) {}
        await page.waitForTimeout(100);
      }
      manifest = await page.evaluate(() => {
        const TS = window.PhotoStudioTextStyle;
        if (!TS) return { error: 'PhotoStudioTextStyle missing' };
        const prefer = ['PingFang SC', 'Microsoft YaHei', 'Hiragino Sans GB', 'Heiti SC', 'DengXian', 'SimHei', 'Songti SC', 'SimSun', 'Arial Unicode MS'];
        const avail = prefer.filter((f) => { try { return TS.fontAvailable(f); } catch (_) { return false; } });
        if (!avail.length) return { error: 'no CJK candidate font available' };
        const W = 640, H = 160;
        function draw(o) {
          const tc = document.createElement('canvas'); tc.width = W; tc.height = H;
          const tctx = tc.getContext('2d');
          tctx.save();
          if (o.angle) { tctx.translate(W / 2, H / 2); tctx.rotate(o.angle * Math.PI / 180); tctx.translate(-W / 2, -H / 2); }
          tctx.font = (o.weight || 400) + ' ' + o.size + 'px "' + o.family + '", sans-serif';
          tctx.fillStyle = '#000000'; tctx.textBaseline = 'alphabetic';
          tctx.fillText(o.text, 40, Math.round(H / 2 + o.size * 0.35));
          tctx.restore();
          const ta = tctx.getImageData(0, 0, W, H).data;
          let bx0 = W, by0 = H, bx1 = -1, by1 = -1;
          for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) if (ta[(yy * W + xx) * 4 + 3] > 24) { if (xx < bx0) bx0 = xx; if (xx > bx1) bx1 = xx; if (yy < by0) by0 = yy; if (yy > by1) by1 = yy; }
          const c = document.createElement('canvas'); c.width = W; c.height = H;
          const ctx = c.getContext('2d');
          if (o.gradient) { const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, o.gradient[0]); g.addColorStop(1, o.gradient[1]); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
          else { ctx.fillStyle = o.bg; ctx.fillRect(0, 0, W, H); }
          const rc = document.createElement('canvas'); rc.width = W; rc.height = H;
          const rctx = rc.getContext('2d'); rctx.drawImage(tc, 0, 0); rctx.globalCompositeOperation = 'source-in'; rctx.fillStyle = o.color; rctx.fillRect(0, 0, W, H);
          ctx.drawImage(rc, 0, 0);
          const bbox = { x: Math.max(0, bx0 - 3), y: Math.max(0, by0 - 3), w: Math.min(W, bx1 + 4) - Math.max(0, bx0 - 3), h: Math.min(H, by1 + 4) - Math.max(0, by0 - 3) };
          return { dataUrl: c.toDataURL('image/png'), bbox };
        }
        const specs = [
          { name: 'flat', file: 'flat.png', family: avail[0], weight: 400, size: 36, color: '#1d3557', bg: '#f1faee', text: '限时特惠 2026' },
          { name: 'gradient', file: 'gradient.png', family: avail[1] || avail[0], weight: 400, size: 28, color: '#b23a48', gradient: ['#fff8e1', '#ffe0b2'], text: '智能改字保持版式' },
          { name: 'slant', file: 'slant.png', family: avail[2] || avail[0], weight: 400, size: 34, color: '#ffffff', bg: '#264653', text: '斜体海报文字', angle: -8 },
          { name: 'big', file: 'big.png', family: avail[0], weight: 400, size: 48, color: '#1d3557', bg: '#f1faee', text: '限时特惠 2026' }
        ];
        const out = [];
        for (const s of specs) {
          const r = draw(s);
          out.push(Object.assign({}, s, { bbox: r.bbox, dataUrl: r.dataUrl }));
        }
        return { avail, fixtures: out };
      });
    } finally { await genApp.close().catch(() => {}); }
  }
  if (!manifest || manifest.error) {
    check('smart-text fixture generator drew 4 synthetic text images', false, manifest && manifest.error);
    throw new Error('fixture generation failed: ' + (manifest && manifest.error));
  }
  for (const f of manifest.fixtures) fs.writeFileSync(path.join(fixDir, f.file), Buffer.from(String(f.dataUrl).split(',')[1], 'base64'));
  const fixtures = manifest.fixtures.map((f) => { const { dataUrl, ...rest } = f; return rest; });
  const fx = Object.fromEntries(fixtures.map((f) => [f.name, f]));
  fs.writeFileSync(path.join(fixDir, 'manifest.json'), JSON.stringify({ fonts: manifest.avail, fixtures }, null, 2));
  check('smart-text fixture generator drew 4 synthetic text images (different fonts/colours/slant/gradient)',
    fixtures.length === 4 && fixtures.every((f) => fs.existsSync(path.join(fixDir, f.file)) && pngSize(path.join(fixDir, f.file)).w === 640 && pngSize(path.join(fixDir, f.file)).h === 160) && new Set(fixtures.map((f) => f.family)).size >= 2,
    JSON.stringify(fixtures.map((f) => [f.name, f.family, f.size, f.color])));

  /* ---------- 1. MCP stdio child ---------- */
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  if (process.platform === 'win32') env.ELECTRON_NO_ATTACH_CONSOLE = '1';
  env.PHOTOSTUDIO_E2E_HIDDEN = '1';
  env.PHOTOSTUDIO_UPDATE_DISABLE = '1';
  const exe = process.env.PHOTOSTUDIO_MCP_EXE || appRequire('electron');
  const packagedExe = process.env.PHOTOSTUDIO_MCP_EXE || '';
  const spawnArgs = packagedExe ? ['--mcp'] : (process.platform === 'linux' ? [appDir, '--mcp', '--no-sandbox', '--disable-gpu'] : [appDir, '--mcp']);
  child = spawn(exe, spawnArgs, { cwd: appDir, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let nextId = 1, buf = '';
  const pending = new Map();
  const stdoutJunk = [];
  child.stderr.on('data', (d) => stderr.push(String(d)));
  child.stdout.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch (_) { stdoutJunk.push(line.slice(0, 200)); continue; }
      if (msg.id !== undefined && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); p.resolve(msg); }
    }
  });
  function request(method, params = {}, timeout = 180000) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { pending.delete(id); reject(new Error('timeout: ' + method)); }, timeout);
      pending.set(id, { resolve: (m) => { clearTimeout(t); resolve(m); } });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  function notify(method, params = {}) { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n'); }
  function resultText(resp) {
    const c = resp && resp.result && Array.isArray(resp.result.content) ? resp.result.content : [];
    const t = c.find((x) => x && x.type === 'text');
    try { return t ? JSON.parse(t.text) : null; } catch (_) { return { raw: t && t.text }; }
  }
  async function call(name, args = {}) {
    const resp = await request('tools/call', { name, arguments: args });
    const out = resultText(resp) || {};
    return { resp, out, isError: Boolean(resp.result && resp.result.isError) };
  }

  const init = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'photostudio-smart-text-e2e', version: '1.0' } });
  check('initialize succeeds', Boolean(init.result && init.result.serverInfo && init.result.serverInfo.name === 'photostudio'), JSON.stringify(init.result && init.result.serverInfo));
  notify('notifications/initialized');
  const tl = await request('tools/list');
  const tools = (tl.result && tl.result.tools) || [];
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  const analyzeSchema = (byName.photo_analyze_text_style && byName.photo_analyze_text_style.inputSchema && byName.photo_analyze_text_style.inputSchema.properties) || {};
  const replaceSchema = (byName.photo_replace_text && byName.photo_replace_text.inputSchema && byName.photo_replace_text.inputSchema.properties) || {};
  check('tools/list includes photo_analyze_text_style with bbox/text/min_font_score schema',
    tools.length === 102 && Boolean(byName.photo_analyze_text_style) && Boolean(analyzeSchema.bbox) && Boolean(analyzeSchema.text) && Boolean(analyzeSchema.min_font_score) && Boolean(analyzeSchema.index) && Boolean(analyzeSchema.match),
    'count=' + tools.length + ' props=' + Object.keys(analyzeSchema).join(','));
  check('photo_replace_text schema exposes auto_style, keep_layout, verify, ocr, diff_threshold, tolerance',
    ['auto_style', 'keep_layout', 'verify', 'ocr', 'diff_threshold', 'tolerance', 'source_text', 'letter_spacing', 'angle'].every((k) => Boolean(replaceSchema[k])),
    Object.keys(replaceSchema).join(','));

  /* ---------- 2. photo_analyze_text_style on synthetic fixtures ---------- */
  for (const f of fixtures) {
    const opened = await call('photo_open_image', { path: path.join(fixDir, f.file) });
    if (opened.out.ok !== true) { check('open ' + f.name, false, JSON.stringify(opened.out).slice(0, 200)); continue; }
    const an = await call('photo_analyze_text_style', { bbox: f.bbox, text: f.text });
    const a = an.out;
    const rec = a.recommended || {};
    const fsTol = Math.max(3, f.size * 0.1);
    check('analyze_text_style recovers font family, size and weight for ' + f.name + ' (' + f.family + ' ' + f.size + 'px)',
      a.ok === true && rec.font_family === f.family && rec.weight === f.weight && near(a.font_size, f.size, fsTol) && a.needs_manual_font === false && rec.score >= 0.55 && Array.isArray(a.candidates) && a.candidates.length >= 3 && a.candidates[0].score >= rec.score,
      JSON.stringify({ rec, fs: a.font_size, manual: a.needs_manual_font, top: (a.candidates || []).slice(0, 3) }));
    const wantBg = f.gradient ? 'gradient' : 'solid';
    const angOk = f.angle ? near(a.angle_deg, f.angle, 1.5) : Math.abs(a.angle_deg) <= 0.6;
    const lsOk = f.angle ? Math.abs(a.letter_spacing.px) <= 4 : Math.abs(a.letter_spacing.px) <= 2;
    check('analyze_text_style recovers colour, background, angle and spacing for ' + f.name,
      a.ok === true && colorNear(a.color, f.color) && a.background && a.background.type === wantBg && angOk && lsOk && a.text === f.text.replace(/\s+/g, ''),
      JSON.stringify({ color: a.color, bg: a.background && { type: a.background.type, top: a.background.top, bottom: a.background.bottom }, angle: a.angle_deg, ls: a.letter_spacing, text: a.text }));
    if (f.name === 'flat') {
      const strict = await call('photo_analyze_text_style', { bbox: f.bbox, text: f.text, min_font_score: 0.999 });
      check('analyze_text_style min_font_score above the best candidate sets needs_manual_font',
        strict.out.ok === true && strict.out.needs_manual_font === true && strict.out.recommended && strict.out.recommended.score < 0.999,
        JSON.stringify({ manual: strict.out.needs_manual_font, score: strict.out.recommended && strict.out.recommended.score }));
      // OCR index path: detect_text first, then analyze by index (uses the OCR line text + neighbours)
      const det = await call('photo_detect_text', {});
      const idx = (det.out.lines || []).findIndex((l) => /限时特惠/.test(l.text));
      const byIdx = idx >= 0 ? await call('photo_analyze_text_style', { index: idx }) : { out: {} };
      check('analyze_text_style accepts an OCR line index and uses the detected text',
        det.out.ok === true && idx >= 0 && byIdx.out.ok === true && byIdx.out.text === '限时特惠2026' && byIdx.out.recommended && byIdx.out.recommended.font_family === f.family && near(byIdx.out.font_size, f.size, fsTol),
        JSON.stringify({ ocr: String(det.out.text || '').slice(0, 60), idx, rec: byIdx.out.recommended, fs: byIdx.out.font_size }));
    }
  }

  /* ---------- 3. replace_text auto_style + keep_layout (diff + OCR-degraded verification) ---------- */
  const flat = fx.flat;
  await call('photo_open_image', { path: path.join(fixDir, flat.file) });
  const snap = await call('photo_snapshot', { name: 'before-smart' });
  const rep = await call('photo_replace_text', { bbox: flat.bbox, source_text: flat.text, text: '新品上市 2027', auto_style: true, keep_layout: true, ocr: false });
  const r = rep.out;
  const stRep = await call('photo_get_document_state');
  const layer = (stRep.out.layers || []).find((l) => l.name && l.name.startsWith('改字 · 新品上市 2027'));
  check('replace_text auto_style+keep_layout redraws per character with the estimated style',
    r.ok === true && layer && /^per_char/.test(r.layout || '') && r.style && r.style.font_family === flat.family && r.style.font_weight === flat.weight && near(r.style.font_size, flat.size, flat.size * 0.2) && colorNear(r.style.color, flat.color) && r.verify && r.verify.ok === true && r.verify.diff && r.verify.diff.ok === true && r.verify.diff.outside_px === 0 && r.verify.ocr && r.verify.ocr.degraded === true && r.verify.ocr.skipped === true,
    JSON.stringify({ ok: r.ok, err: r.error, layout: r.layout, style: r.style && { f: r.style.font_family, w: r.style.font_weight, fs: r.style.font_size, c: r.style.color }, verify: r.verify && { ok: r.verify.ok, diff: r.verify.diff, ocr: r.verify.ocr } }).slice(0, 480));
  const diff1 = await call('photo_diff', { snapshot_id: snap.out.snapshot_id });
  const allow = (r.verify && r.verify.diff && r.verify.diff.allowed) || {};
  const db = diff1.out.bbox || {};
  const insideAllow = diff1.out.changed_pixels > 0 && db.x >= allow.x && db.y >= allow.y && db.x + db.w <= allow.x + allow.w && db.y + db.h <= allow.y + allow.h;
  check('diff after smart replace stays inside the target text region (± tolerance)', diff1.out.ok === true && insideAllow, JSON.stringify({ changed: diff1.out.changed_pixels, bbox: db, allowed: allow }));
  const as1 = await call('photo_assert', { checks: [{ type: 'size', width: 640, height: 160 }, { type: 'layer_exists', name: '改字 · 新品上市 2027' }, { type: 'history_contains', text: '替换文字' }, { type: 'layer_count', equals: 2 }] });
  check('photo_assert confirms the new layer, history step and layer count', as1.out.ok === true && as1.out.passed === 4 && as1.out.failed === 0, JSON.stringify(as1.out).slice(0, 300));

  /* ---------- 4. failed verification rolls the edit back automatically ---------- */
  const stBefore = await call('photo_get_document_state');
  const rb = await call('photo_replace_text', { bbox: flat.bbox, source_text: '新品上市 2027', text: '回滚测试 2028', auto_style: true, keep_layout: true, verify: true, ocr: false, diff_threshold: 255 });
  const stAfter = await call('photo_get_document_state');
  check('replace_text rolls back automatically when verification fails',
    rb.out.ok === false && rb.out.rolled_back === true && /已回滚/.test(rb.out.error || '') && rb.out.layer_id === null && rb.out.verify && rb.out.verify.ok === false && (stAfter.out.layers || []).length === (stBefore.out.layers || []).length && stAfter.out.history_index === stBefore.out.history_index,
    JSON.stringify({ ok: rb.out.ok, rb: rb.out.rolled_back, err: rb.out.error, layers: [stBefore.out.layers.length, stAfter.out.layers.length], hi: [stBefore.out.history_index, stAfter.out.history_index] }).slice(0, 400));

  /* ---------- 5. batch recipe with a replace_text step ---------- */
  const tlT = await call('photo_list_templates');
  check('photo_list_templates includes the smart-replace-text recipe',
    tlT.out.ok === true && (tlT.out.templates || []).some((t) => t.template_id === 'smart-replace-text' && t.steps === 1), JSON.stringify((tlT.out.templates || []).map((t) => t.template_id)));
  const binDir = path.join(outDir, 'batch-in');
  const boutDir = path.join(outDir, 'batch-out');
  fs.rmSync(binDir, { recursive: true, force: true }); fs.rmSync(boutDir, { recursive: true, force: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.copyFileSync(path.join(fixDir, flat.file), path.join(binDir, 'a.png'));
  fs.copyFileSync(path.join(fixDir, flat.file), path.join(binDir, 'b.png'));
  const batch = await call('photo_batch_apply', {
    recipe: {
      name: 'smart-batch-test',
      steps: [{ tool: 'photo_replace_text', args: { bbox: flat.bbox, source_text: flat.text, text: '新品上市 2027', auto_style: true, keep_layout: true, ocr: false } }]
    },
    input_dir: binDir, output_dir: boutDir, format: 'png'
  });
  const oa = path.join(boutDir, 'a.png'), ob = path.join(boutDir, 'b.png');
  const srcBytes = fs.readFileSync(path.join(binDir, 'a.png'));
  check('photo_batch_apply runs a replace_text auto_style recipe on both inputs and exports new images',
    batch.out.ok === true && batch.out.succeeded === 2 && batch.out.failed === 0 && fs.existsSync(oa) && fs.existsSync(ob) && pngSize(oa).w === 640 && pngSize(oa).h === 160 && !fs.readFileSync(oa).equals(srcBytes) && !fs.readFileSync(ob).equals(srcBytes),
    JSON.stringify({ ok: batch.out.ok, succeeded: batch.out.succeeded, failed: batch.out.failed, results: (batch.out.results || []).map((x) => [path.basename(x.input || ''), x.ok, x.error]) }).slice(0, 400));

  /* ---------- 6. regression: 6000万→7700万 banner case (real photo, if present) ---------- */
  const src7700 = [
    process.env.PHOTOSTUDIO_7700_SOURCE,
    path.join(root, 'tests', 'fixtures', 'smart_text_7700_source.jpg'),
    path.join(root, '..', 'PhotoStudio-edit-7700', 'source.jpg')
  ].filter(Boolean).find((p) => fs.existsSync(p));
  if (!src7700) {
    skip('6000万→7700万 regression (photo source.jpg not found)', 'set PHOTOSTUDIO_7700_SOURCE to run it');
  } else {
    const NEW_TEXT = '东风汽车感恩7700万用户相伴暨全新岚图梦想家上市发布会';
    const open7 = await call('photo_open_image', { path: src7700 });
    const crop7 = await call('photo_crop_document', { x: 185, y: 1080, width: 535, height: 48 });
    const rs7 = await call('photo_resize_document', { width: 1070, height: 96 });
    const det7 = await call('photo_detect_text', {});
    const line7 = (det7.out.lines || []).find((l) => /6000/.test(l.text)) || null;
    check('7700 crop: OCR finds the small 6000万 line in the cropped, 2× upscaled banner',
      open7.out.ok === true && crop7.out.ok === true && rs7.out.ok === true && det7.out.ok === true && Boolean(line7) && /东风汽车感恩/.test(line7.text) && line7.confidence >= 60 && line7.bbox.w >= 900,
      JSON.stringify({ open: [open7.out.width, open7.out.height], line: line7 && { t: line7.text, c: line7.confidence, b: line7.bbox } }).slice(0, 400));
    if (!line7) throw new Error('7700 regression: OCR did not find the 6000 line');
    const expCrop = await call('photo_export_image', { path: path.join(outDir, '7700-crop.png') });
    check('7700 crop: original crop exported as 1070×96 PNG for the batch step', expCrop.out.ok === true && pngSize(path.join(outDir, '7700-crop.png')).w === 1070, JSON.stringify(expCrop.out).slice(0, 200));
    const snap7 = await call('photo_snapshot', { name: 'before-7700' });
    const idx7 = det7.out.lines.indexOf(line7);
    const an7 = await call('photo_analyze_text_style', { index: idx7 });
    const a7 = an7.out;
    check('7700 crop: analyze_text_style estimates a CJK font, ~32px size, gradient background and slight slant',
      a7.ok === true && a7.recommended && a7.recommended.score >= 0.6 && a7.needs_manual_font === false && near(a7.font_size, 32, 5) && a7.background && a7.background.type === 'gradient' && a7.color && a7.letter_spacing && a7.letter_spacing.px >= 3 && a7.letter_spacing.px <= 10 && Math.abs(a7.angle_deg) <= 2 && (a7.candidates || []).length >= 3,
      JSON.stringify({ rec: a7.recommended, fs: a7.font_size, color: a7.color, ls: a7.letter_spacing, ang: a7.angle_deg, bg: a7.background && a7.background.type, manual: a7.needs_manual_font }).slice(0, 480));
    const rep7 = await call('photo_replace_text', { match: '6000', text: NEW_TEXT, auto_style: true, keep_layout: true });
    const r7 = rep7.out;
    check('7700 crop: replace_text auto_style+keep_layout redraws the line, passes diff + OCR verification',
      r7.ok === true && /^per_char/.test(r7.layout || '') && r7.style && r7.style.font_family === a7.recommended.font_family && r7.style.font_weight === a7.recommended.weight && near(r7.style.font_size, a7.font_size, 2) && r7.verify && r7.verify.ok === true && r7.verify.diff && r7.verify.diff.ok === true && r7.verify.diff.outside_px === 0 && r7.verify.ocr && r7.verify.ocr.matched === true && r7.verify.ocr.degraded === false,
      JSON.stringify({ ok: r7.ok, err: r7.error, layout: r7.layout, style: r7.style && { f: r7.style.font_family, w: r7.style.font_weight, fs: r7.style.font_size, c: r7.style.color, ls: r7.style.letter_spacing_px, ang: r7.style.angle_deg }, verify: r7.verify && { ok: r7.verify.ok, diff: r7.verify.diff && { ok: r7.verify.diff.ok, outside_px: r7.verify.diff.outside_px }, ocr: r7.verify.ocr } }).slice(0, 480));
    const diff7 = await call('photo_diff', { snapshot_id: snap7.out.snapshot_id });
    check('7700 crop: photo_diff reports changed pixels confined to the text line region', diff7.out.ok === true && diff7.out.changed_pixels > 10000 && diff7.out.bbox && diff7.out.bbox.x >= 0 && diff7.out.bbox.y >= 0 && diff7.out.bbox.x + diff7.out.bbox.w <= 1070 && diff7.out.bbox.y + diff7.out.bbox.h <= 96, JSON.stringify({ n: diff7.out.changed_pixels, b: diff7.out.bbox }).slice(0, 200));
    const as7 = await call('photo_assert', { checks: [{ type: 'text_contains', text: '7700' }, { type: 'text_contains', text: '东风汽车感恩7700万' }] });
    const asOld = await call('photo_assert', { checks: [{ type: 'text_contains', text: '6000' }] });
    check('7700 crop: photo_assert text_contains reads the new 7700 line back and 6000 is gone', as7.out.ok === true && as7.out.passed === 2 && asOld.out.ok === false, JSON.stringify({ pass: as7.out.passed, old: asOld.out.ok }).slice(0, 200));
    const exp7 = await call('photo_export_image', { path: path.join(outDir, '7700-export.png') });
    const ex7size = fs.existsSync(path.join(outDir, '7700-export.png')) ? pngSize(path.join(outDir, '7700-export.png')) : null;
    check('7700 crop: exported PNG is 1070×96', exp7.out.ok === true && ex7size && ex7size.w === 1070 && ex7size.h === 96, JSON.stringify({ exp: exp7.out.ok, size: ex7size }));

    // The built-in smart-replace-text recipe (photo_apply_recipe) on a fresh copy of the crop.
    await call('photo_close_document', {});
    await call('photo_open_image', { path: src7700 });
    await call('photo_crop_document', { x: 185, y: 1080, width: 535, height: 48 });
    await call('photo_resize_document', { width: 1070, height: 96 });
    const rec = await call('photo_apply_recipe', { template_id: 'smart-replace-text', vars: { match: '6000', text: NEW_TEXT } });
    const stRec = await call('photo_get_document_state');
    const step0 = rec.out.steps && rec.out.steps[0];
    check('photo_apply_recipe smart-replace-text applies the replace_text step with verify and OCR re-check',
      rec.out.ok === true && rec.out.applied === 1 && step0 && step0.ok === true && step0.result && step0.result.verify && step0.result.verify.ok === true && step0.result.verify.ocr && step0.result.verify.ocr.matched === true && (stRec.out.layers || []).some((l) => l.name && l.name.startsWith('改字 ·')),
      JSON.stringify({ ok: rec.out.ok, applied: rec.out.applied, err: rec.out.error, step: step0 && { ok: step0.ok, err: step0.error } }).slice(0, 400));

    // Batch: two copies of the 2× crop through the smart-replace-text template.
    const b7in = path.join(outDir, 'batch7700-in'), b7out = path.join(outDir, 'batch7700-out');
    fs.rmSync(b7in, { recursive: true, force: true }); fs.rmSync(b7out, { recursive: true, force: true });
    fs.mkdirSync(b7in, { recursive: true });
    fs.copyFileSync(path.join(outDir, '7700-crop.png'), path.join(b7in, 'banner1.png'));
    fs.copyFileSync(path.join(outDir, '7700-crop.png'), path.join(b7in, 'banner2.png'));
    const b7 = await call('photo_batch_apply', { template_id: 'smart-replace-text', vars: { match: '6000', text: NEW_TEXT }, input_dir: b7in, output_dir: b7out, format: 'png' });
    const b7a = path.join(b7out, 'banner1.png'), b7b = path.join(b7out, 'banner2.png');
    check('photo_batch_apply smart-replace-text recipe rewrites both banner crops and exports 1070×96 PNGs',
      b7.out.ok === true && b7.out.succeeded === 2 && b7.out.failed === 0 && fs.existsSync(b7a) && fs.existsSync(b7b) && pngSize(b7a).w === 1070 && pngSize(b7a).h === 96,
      JSON.stringify({ ok: b7.out.ok, succeeded: b7.out.succeeded, failed: b7.out.failed, results: (b7.out.results || []).map((x) => [path.basename(x.input || ''), x.ok, x.error]) }).slice(0, 400));
  }

  check('MCP stdout contained only JSON-RPC lines', stdoutJunk.length === 0, stdoutJunk.slice(0, 3).join(' | '));
  child.stdin.end();
  const code = await new Promise((resolve) => { const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve('timeout'); }, 20000); child.on('close', (c) => { clearTimeout(t); resolve(c); }); });
  check('server exits cleanly after stdin closes', code === 0, 'exit=' + code + ' stderr=' + stderr.join('').slice(-200));

  const passed = checks.filter((c) => c.ok && !c.skipped).length;
  const failed = checks.filter((c) => !c.ok).length;
  const skipped = checks.filter((c) => c.skipped).length;
  const summary = { at: new Date().toISOString(), passed, failed, skipped, total: checks.length, checks };
  fs.writeFileSync(resultPath, JSON.stringify(summary, null, 2));
  console.log('SUMMARY', JSON.stringify({ passed, failed, skipped, total: summary.total }));
  process.exitCode = failed ? 1 : 0;
} catch (e) {
  console.error('E2E THREW', e && e.stack || e);
  try { if (child) child.kill('SIGKILL'); } catch (_) {}
  console.error('STDERR TAIL', stderr.join('').slice(-1000));
  process.exitCode = 1;
}
