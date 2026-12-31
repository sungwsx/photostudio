// PhotoStudio — AI best-photo picker UI E2E (real Electron window via Playwright).
// Run: node tests/e2e_best_photo.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ensureFullViewport } from './e2e-window.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const { _electron: electron } = require('playwright');
const { PNG } = require('pngjs');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });

const checks = [];
function check(name, ok, detail = '') {
  const clean = String(detail).split(root).join('<repo>').replace(/\/Users\/[^\s"'\]]+/g, '<home>').replace(/\/(?:private\/)?var\/folders\/[^\s"'\]]+/g, '<tmp>').replace(/\/private\/tmp\/[^\s"'\]]+/g, '<tmp>').replace(/\/tmp\/[^\s"'\]]+/g, '<tmp>').slice(0, 500);
  checks.push({ name, ok: Boolean(ok), detail: clean });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

/* ----------------------------- synthetic photos ----------------------------- */

function makePngBuffer(w, h, fn) {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = fn(x, y, w, h);
      const i = (y * w + x) * 4;
      png.data[i] = Math.max(0, Math.min(255, Math.round(c[0])));
      png.data[i + 1] = Math.max(0, Math.min(255, Math.round(c[1])));
      png.data[i + 2] = Math.max(0, Math.min(255, Math.round(c[2])));
      png.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

function scenePixels(w, h, opts = {}) {
  return (x, y, W, H) => {
    const u = x / W, v = y / H;
    let r = 70 + 90 * u, g = 100 + 80 * v, b = 150 + 60 * (1 - v);
    const cx = opts.corner ? W * 0.16 : W * 0.5;
    const cy = opts.corner ? H * 0.18 : H * 0.48;
    const half = Math.min(W, H) * 0.22;
    if (Math.abs(x - cx) < half && Math.abs(y - cy) < half) {
      const s = ((x + y) % 12 < 6) ? 235 : 35;
      r = s; g = Math.round(s * 0.65); b = 255 - s;
    }
    if (x < W * 0.18 && y > H * 0.78) { r = 220; g = 70; b = 40; }
    if (x > W * 0.84 && y > H * 0.82) { r = 40; g = 190; b = 120; }
    return [r, g, b];
  };
}

function blurredPng(w, h, radius) {
  const fn = scenePixels(w, h);
  const src = new Float64Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = fn(x, y, w, h); const i = (y * w + x) * 3; src[i] = c[0]; src[i + 1] = c[1]; src[i + 2] = c[2]; }
  return makePngBuffer(w, h, (x, y) => {
    const sum = [0, 0, 0]; let n = 0;
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const i = (yy * w + xx) * 3;
      sum[0] += src[i]; sum[1] += src[i + 1]; sum[2] += src[i + 2]; n++;
    }
    return [sum[0] / n, sum[1] / n, sum[2] / n];
  });
}

const W = 240, H = 180;
const sharpBuf = makePngBuffer(W, H, scenePixels(W, H));
const blurBuf = blurredPng(W, H, 3);
const overBuf = makePngBuffer(W, H, (x, y, w, h) => { const c = scenePixels(w, h)(x, y, w, h); return [c[0] + 130, c[1] + 130, c[2] + 130]; });
const cornerBuf = makePngBuffer(W, H, scenePixels(W, H, { corner: true }));
const faceBuf = makePngBuffer(W, H, (x, y, w, h) => {
  const face = ((x - 120) / 46) ** 2 + ((y - 88) / 58) ** 2;
  if (face <= 1) {
    const leftEye = ((x - 102) / 11) ** 2 + ((y - 79) / 5) ** 2;
    const rightEye = ((x - 138) / 11) ** 2 + ((y - 79) / 5) ** 2;
    if (leftEye <= 1 || rightEye <= 1) return [28, 20, 18];
    return [214, 164, 136];
  }
  return [44, 71, 105];
});
const darkBuf = makePngBuffer(W, H, (x, y, w, h) => {
  const c = scenePixels(w, h)(x, y, w, h);
  return [c[0] * 0.28, c[1] * 0.28, c[2] * 0.28];
});
const photos = [
  { name: 'sharp.png', mimeType: 'image/png', buffer: sharpBuf },
  { name: 'blur.png', mimeType: 'image/png', buffer: blurBuf },
  { name: 'over.png', mimeType: 'image/png', buffer: overBuf },
  { name: 'corner.png', mimeType: 'image/png', buffer: cornerBuf }
];

/* ----------------------------- fake Magpie gateway ----------------------------- */

const aiRequests = [];
const aiServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    if (req.method === 'GET' && /\/models$/.test(req.url || '')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'fake-vision', display_name: 'Fake Vision', modalities: { input: ['text', 'image'] }, tool_call: false }] }));
      return;
    }
    if (req.method === 'POST' && /\/chat\/completions$/.test(req.url || '')) {
      let json = null;
      try { json = JSON.parse(body); } catch (_) { json = null; }
      aiRequests.push({ auth: req.headers.authorization || '', model: json && json.model, messages: json && json.messages });
      const content = json && json.messages && json.messages[1] && json.messages[1].content;
      const idByName = new Map();
      let imageCount = 0;
      if (Array.isArray(content)) {
        for (const part of content) {
          if (part && part.type === 'image_url') imageCount++;
          if (part && part.type === 'text') {
            const m = String(part.text).match(/照片 id=([^，\s]+)，文件名=([^\s]+)/);
            if (m) idByName.set(m[2], m[1]);
          }
        }
      }
      const chosen = idByName.get('over.png') || Array.from(idByName.values()).pop();
      const ranking = Array.from(idByName.values()).map((id) => ({
        id,
        score: id === chosen ? 96 : 55,
        reason: id === chosen ? '表情最自然，构图完整' : '略逊一筹'
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'chatcmpl-fake', choices: [{ message: { role: 'assistant', content: '```json\n' + JSON.stringify({ ranking }) + '\n```' } }] }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
});
await new Promise((resolve) => aiServer.listen(0, '127.0.0.1', resolve));
const aiPort = aiServer.address().port;

async function launchApp(aiBaseUrl, userDataDir) {
  const env = {
    ...process.env,
    PHOTOSTUDIO_AI_BASE_URL: aiBaseUrl,
    PHOTOSTUDIO_AI_MODEL: 'fake-vision',
    PHOTOSTUDIO_USER_DATA_DIR: userDataDir,
    PHOTOSTUDIO_UPDATE_DISABLE: '1'
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const electronPath = require('electron');
  const app = await electron.launch({ executablePath: electronPath, args: process.platform === 'linux' ? [appDir, '--no-sandbox'] : [appDir], cwd: appDir, env });
  const page = await app.firstWindow();
  const consoleErrors = [], pageErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  async function waitUntil(fn, arg = null, timeout = 30000) {
    const start = Date.now();
    let last = null;
    while (Date.now() - start < timeout) {
      try { if (await page.evaluate(fn, arg)) return true; } catch (e) { last = e; }
      await page.waitForTimeout(100);
    }
    throw last || new Error('waitUntil timeout');
  }
  await waitUntil(() => window.__photoStudioReady === true, null, 30000);
  await ensureFullViewport(page);
  return { app, page, consoleErrors, pageErrors, waitUntil };
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-best-photo-'));
const userDataDir1 = path.join(tempDir, 'user-data-1');
const userDataDir2 = path.join(tempDir, 'user-data-2');
fs.mkdirSync(userDataDir1);
fs.mkdirSync(userDataDir2);
let app1 = null, app2 = null;
try {
  /* =========================== Launch 1: fake Magpie online =========================== */
  app1 = await launchApp(`http://127.0.0.1:${aiPort}/v1`, userDataDir1);
  const { page, waitUntil } = app1;

  // 1. Entry point.
  const topBtn = await page.evaluate(() => {
    const b = document.querySelector('[data-testid="best-photo-entry"]');
    return b ? { label: b.getAttribute('aria-label'), title: b.getAttribute('title'), text: b.textContent.trim() } : null;
  });
  check('top bar has a 选最佳 entry with an accessible name', topBtn && /最佳照片/.test(topBtn.label || '') && /最佳/.test(topBtn.text || ''), JSON.stringify(topBtn));
  await page.click('[data-testid="best-photo-entry"]');
  await waitUntil(() => document.querySelector('[data-testid="dialog-best-photo"]').hidden === false);
  const empty = await page.evaluate(() => ({
    emptyHidden: document.getElementById('best-photo-empty').hidden,
    gridHidden: document.getElementById('best-photo-grid').hidden,
    aiDisabled: document.getElementById('best-photo-ai').disabled,
    openDisabled: document.getElementById('best-photo-open').disabled,
    saveDisabled: document.getElementById('best-photo-save').disabled
  }));
  check('dialog opens with an empty state and disabled actions', empty.emptyHidden === false && empty.gridHidden === true && empty.aiDisabled && empty.openDisabled && empty.saveDisabled, JSON.stringify(empty));

  // 2. Upload 4 photos through the real file input.
  await page.setInputFiles('#best-photo-input', photos);
  await waitUntil(() => document.querySelectorAll('#best-photo-grid .bp-card').length === 4 && /已分析 4 张/.test(document.getElementById('best-photo-status').textContent), null, 30000);
  const grid = await page.evaluate(() => Array.from(document.querySelectorAll('#best-photo-grid .bp-card')).map((card) => ({
    name: card.querySelector('.bp-name').textContent,
    rank: card.querySelector('.bp-rank').textContent,
    best: card.classList.contains('best'),
    keep: card.classList.contains('keep'),
    badge: (card.querySelector('.bp-best-badge') || {}).textContent || '',
    total: Number(card.querySelector('.bp-total').textContent),
    chips: Array.from(card.querySelectorAll('.bp-chip')).map((c) => c.textContent),
    reasons: Array.from(card.querySelectorAll('.bp-reasons li')).map((li) => li.textContent),
    warnings: (card.querySelector('.bp-warnings') || {}).textContent || '',
    checked: card.querySelector('input[data-bp-keep]').checked,
    thumbSrc: (card.querySelector('.bp-thumb') || {}).src || ''
  })));
  check('four photos are analysed and ranked with the sharp one first', grid.length === 4 && grid[0].name === 'sharp.png' && grid[0].rank === '#1' && grid[0].best && /推荐保留/.test(grid[0].badge), JSON.stringify(grid.map((g) => [g.name, g.rank, g.total])));
  check('cards are sorted by total score descending', grid.every((g, i) => i === 0 || grid[i - 1].total >= g.total), JSON.stringify(grid.map((g) => g.total)));
  check('every card shows six subscores and at least one reason', grid.every((g) => g.chips.length === 6 && g.reasons.length >= 1), JSON.stringify(grid[0]));
  check('thumbnails render as inline data URLs', grid.every((g) => /^data:image\//.test(g.thumbSrc)));
  check('blurred photo is flagged as blurry', /模糊/.test(grid.find((g) => g.name === 'blur.png').warnings), grid.find((g) => g.name === 'blur.png').warnings);
  check('over-exposed photo is flagged for highlights', /过曝|偏亮/.test(grid.find((g) => g.name === 'over.png').warnings), grid.find((g) => g.name === 'over.png').warnings);
  check('only the recommended best photo is kept by default', grid.filter((g) => g.checked).length === 1 && grid.find((g) => g.checked).name === 'sharp.png');
  const sum1 = await page.evaluate(() => document.getElementById('best-photo-summary').textContent);
  check('summary reports 1 kept / 3 discarded and names the recommendation', /推荐保留 #1「sharp\.png」/.test(sum1) && /已勾选保留 1 张，不保留 3 张/.test(sum1), sum1);
  const aiReady = await page.evaluate(() => ({ aiDisabled: document.getElementById('best-photo-ai').disabled, openDisabled: document.getElementById('best-photo-open').disabled, saveDisabled: document.getElementById('best-photo-save').disabled }));
  check('AI ranking and export actions become enabled once photos are analysed', aiReady.aiDisabled === false && aiReady.openDisabled === false && aiReady.saveDisabled === false, JSON.stringify(aiReady));

  // 3. Toggle keep checkboxes (match the card by its exact file name, not warning text).
  const cardFor = (name) => page.locator('#best-photo-grid .bp-card', { has: page.locator('.bp-name', { hasText: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }) });
  await cardFor('blur.png').locator('input[data-bp-keep]').click();
  await page.waitForTimeout(120);
  const afterToggle = await page.evaluate(() => ({
    checked: Array.from(document.querySelectorAll('#best-photo-grid input[data-bp-keep]')).filter((b) => b.checked).length,
    summary: document.getElementById('best-photo-summary').textContent,
    blurKeepClass: Array.from(document.querySelectorAll('#best-photo-grid .bp-card')).find((c) => c.querySelector('.bp-name').textContent === 'blur.png').classList.contains('keep')
  }));
  check('ticking a checkbox updates the kept count and summary', afterToggle.checked === 2 && /已勾选保留 2 张，不保留 2 张/.test(afterToggle.summary) && afterToggle.blurKeepClass, JSON.stringify(afterToggle));

  // 4. AI ranking via the (fake) Magpie vision model.
  await page.click('[data-testid="best-photo-ai"]');
  await waitUntil(() => /AI 精排/.test(document.getElementById('best-photo-status').textContent) && document.querySelector('#best-photo-grid .bp-card .bp-name').textContent === 'over.png', null, 30000);
  const reqInfo = aiRequests.length ? aiRequests[aiRequests.length - 1] : null;
  const reqContent = reqInfo && reqInfo.messages && reqInfo.messages[1] ? reqInfo.messages[1].content : [];
  const reqImages = Array.isArray(reqContent) ? reqContent.filter((p) => p && p.type === 'image_url') : [];
  check('AI 精排 calls Magpie /chat/completions with the model and 4 JPEG thumbnails', Boolean(reqInfo) && reqInfo.auth === 'Bearer magpie' && reqInfo.model === 'fake-vision' && reqImages.length === 4 && reqImages.every((p) => /^data:image\/jpeg;base64,/.test(p.image_url.url)), JSON.stringify({ auth: reqInfo && reqInfo.auth, model: reqInfo && reqInfo.model, images: reqImages.length }).slice(0, 200));
  const afterAi = await page.evaluate(() => ({
    order: Array.from(document.querySelectorAll('#best-photo-grid .bp-card')).map((c) => c.querySelector('.bp-name').textContent),
    top: (() => { const c = document.querySelector('#best-photo-grid .bp-card'); return { name: c.querySelector('.bp-name').textContent, total: Number(c.querySelector('.bp-total').textContent), ai: (c.querySelector('.bp-ai') || {}).textContent || '', badge: (c.querySelector('.bp-best-badge') || {}).textContent || '' }; })(),
    status: document.getElementById('best-photo-status').textContent,
    summary: document.getElementById('best-photo-summary').textContent,
    checked: Array.from(document.querySelectorAll('#best-photo-grid .bp-card')).filter((c) => c.querySelector('input[data-bp-keep]').checked).map((c) => c.querySelector('.bp-name').textContent)
  }));
  check('AI score re-orders the grid and promotes the AI pick to #1', afterAi.order[0] === 'over.png' && afterAi.top.name === 'over.png' && afterAi.top.ai.includes('AI 96') && /表情最自然/.test(afterAi.top.ai) && /推荐保留/.test(afterAi.top.badge), JSON.stringify(afterAi.top));
  check('status and summary show the combined local + AI ranking', /本地评分 \+ AI 精排（fake-vision）/.test(afterAi.status) && /推荐保留 #1「over\.png」/.test(afterAi.summary) && /已勾选保留 2 张/.test(afterAi.summary), JSON.stringify({ status: afterAi.status, summary: afterAi.summary }));
  check('manual keep choices survive the AI re-rank', afterAi.checked.includes('sharp.png') && afterAi.checked.includes('blur.png') && afterAi.checked.length === 2, JSON.stringify(afterAi.checked));

  // 5. Open the kept photos as documents.
  await cardFor('over.png').locator('input[data-bp-keep]').click();
  await page.waitForTimeout(100);
  await page.click('[data-testid="best-photo-open"]');
  await waitUntil(() => document.getElementById('dialog-best-photo').hidden === true && window.PhotoStudioDebug.state.docs.length >= 4, null, 20000);
  const docs = await page.evaluate(() => window.PhotoStudioDebug.state.docs.map((d) => ({ name: d.name, w: d.width, h: d.height, layers: d.layers.length })));
  const docNames = docs.map((d) => d.name);
  check('打开保留为文档 opens the 3 kept photos as real documents', docNames.includes('sharp') && docNames.includes('blur') && docNames.includes('over') && !docNames.includes('corner'), JSON.stringify(docNames));
  check('opened documents keep the original dimensions', docs.filter((d) => ['sharp', 'blur', 'over'].includes(d.name)).every((d) => d.w === W && d.h === H && d.layers === 1), JSON.stringify(docs));

  // 6. Save the kept originals into a folder (debug hook with an explicit directory).
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('best-photo-dialog'));
  await waitUntil(() => document.getElementById('dialog-best-photo').hidden === false && document.querySelectorAll('#best-photo-grid .bp-card').length === 4);
  const save1 = await page.evaluate((dir) => window.PhotoStudioDebug.bestPhoto.saveKept(dir), tempDir);
  check('另存保留照片 writes the 3 kept originals into the chosen folder', save1 && save1.ok === true && save1.saved.length === 3, JSON.stringify(save1));
  const savedBytes = fs.existsSync(path.join(tempDir, 'sharp.png')) ? fs.readFileSync(path.join(tempDir, 'sharp.png')) : null;
  check('saved files are byte-identical copies of the originals', Boolean(savedBytes) && savedBytes.equals(sharpBuf) && fs.readFileSync(path.join(tempDir, 'blur.png')).equals(blurBuf) && fs.readFileSync(path.join(tempDir, 'over.png')).equals(overBuf) && !fs.existsSync(path.join(tempDir, 'corner.png')));
  const save2 = await page.evaluate((dir) => window.PhotoStudioDebug.bestPhoto.saveKept(dir), tempDir);
  check('saving twice does not overwrite: duplicates get a -2 suffix', save2 && save2.ok === true && fs.existsSync(path.join(tempDir, 'sharp-2.png')) && fs.existsSync(path.join(tempDir, 'over-2.png')), JSON.stringify(save2 && save2.saved));
  const statusAfterSave = await page.evaluate(() => document.getElementById('best-photo-status').textContent);
  check('status line reports the save destination', /已另存 3 张到/.test(statusAfterSave), statusAfterSave);

  // 7. Personal style feedback and blind calibration.
  await page.click('[data-testid="best-photo-learn"]');
  await waitUntil(() => /风格样本 4/.test(document.getElementById('best-photo-status').textContent), null, 10000);
  const learned = await page.evaluate(() => ({
    status: document.getElementById('best-photo-status').textContent,
    samples: window.PhotoStudioDebug.bestPhoto.state().result.style.samples,
    stored: JSON.parse(localStorage.getItem('photostudio.selection.feedback.v1') || '[]').length,
    rows: JSON.parse(localStorage.getItem('photostudio.selection.feedback.v1') || '[]')
  }));
  check('personal keep/reject feedback is stored locally with stable keys and shown as style confidence',
    learned.samples === 4 && learned.stored >= 4 && /置信/.test(learned.status)
    && learned.rows.every((row) => Boolean(row.key))
    && new Set(learned.rows.map((row) => row.key)).size === learned.rows.length,
    JSON.stringify({ status: learned.status, stored: learned.stored, keys: learned.rows.map((row) => row.key) }));

  await page.click('[data-testid="best-photo-blind"]');
  await waitUntil(() => document.getElementById('best-photo-blind-panel').hidden === false && document.getElementById('best-photo-grid').hidden === true);
  const blindStart = await page.evaluate(() => ({
    text: document.getElementById('best-photo-blind-panel').textContent,
    scoreVisible: /#1|\d+ 分/.test(document.getElementById('best-photo-blind-panel').textContent)
  }));
  check('blind review hides scores and presents one randomized candidate at a time', /盲评 1 \/ 4/.test(blindStart.text) && blindStart.scoreVisible === false, JSON.stringify(blindStart));
  for (let index = 0; index < 4; index++) {
    await page.click('[data-blind-action="' + (index % 2 ? 'reject' : 'keep') + '"]');
    await page.waitForTimeout(80);
  }
  await waitUntil(() => /盲评完成/.test(document.getElementById('best-photo-blind-panel').textContent), null, 10000);
  const blindSummary = await page.evaluate(() => document.getElementById('best-photo-blind-panel').textContent);
  check('blind review reports agreement and calibration disagreements', /次判断一致/.test(blindSummary) && /模型/.test(blindSummary), blindSummary.slice(0, 200));
  await page.click('[data-blind-action="finish"]');
  await waitUntil(() => document.getElementById('best-photo-blind-panel').hidden === true && document.getElementById('best-photo-grid').hidden === false, null, 10000);
  check('blind feedback returns to the ranked grid without overwriting the original image', await page.evaluate(() => document.querySelectorAll('#best-photo-grid .bp-card').length === 4 && document.getElementById('best-photo-blind-panel').hidden === true));
  await page.click('[data-testid="best-photo-blind"]');
  await waitUntil(() => document.getElementById('best-photo-blind-panel').hidden === false);
  const skipState = await page.evaluate(() => ({
    rows: JSON.parse(localStorage.getItem('photostudio.selection.feedback.v1') || '[]'),
    skipId: window.PhotoStudioDebug.bestPhoto.state().blindReview.rounds[0].photoId
  }));
  const skipBefore = skipState.rows.find((row) => row.photoId === skipState.skipId) || null;
  await page.click('[data-blind-action="skip"]');
  for (let index = 0; index < 3; index++) {
    await page.click('[data-blind-action="' + (index % 2 ? 'reject' : 'keep') + '"]');
    await page.waitForTimeout(80);
  }
  await waitUntil(() => /盲评完成/.test(document.getElementById('best-photo-blind-panel').textContent), null, 10000);
  await page.click('[data-blind-action="finish"]');
  await waitUntil(() => document.getElementById('best-photo-blind-panel').hidden === true);
  const skipResult = await page.evaluate((skipKey) => {
    const rows = JSON.parse(localStorage.getItem('photostudio.selection.feedback.v1') || '[]');
    return rows.find((row) => row.key === skipKey) || null;
  }, skipBefore && skipBefore.key);
  check('skipped blind candidates are not recorded as an explicit keep or reject',
    Boolean(skipBefore) && Boolean(skipResult)
    && skipResult.decision === skipBefore.decision
    && skipResult.at === skipBefore.at,
    JSON.stringify({ skipId: skipState.skipId, key: skipBefore && skipBefore.key, before: skipBefore, after: skipResult }));

  // 8. Non-image files are ignored with a warning.
  await page.setInputFiles('#best-photo-input', [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') }]);
  await waitUntil(() => /已忽略非图片文件/.test(document.getElementById('toast').textContent || ''), null, 10000);
  const countAfterBad = await page.evaluate(() => document.querySelectorAll('#best-photo-grid .bp-card').length);
  check('non-image files are ignored and the grid is unchanged', countAfterBad === 4, 'cards=' + countAfterBad);

  // 9. The renderer helpers used by MCP (bestPhotoAnalyze + bestPhotoRank) work on real pixels.
  const mcpRank2 = await page.evaluate(async (payload) => {
    const B = window.PhotoStudioDebug.bestPhoto;
    const a = await B.analyze({ id: 'p1', name: 'sharp.png', path: '/x/sharp.png', dataUrl: payload.sharp });
    const b = await B.analyze({ id: 'p2', name: 'blur.png', path: '/x/blur.png', dataUrl: payload.blur });
    const ranked = B.rank({ entries: [a, b] });
    return { ok: ranked.ok, bestId: ranked.bestId, paths: ranked.ranking.map((r) => r.path), reasons: ranked.ranking[0].reasons };
  }, { sharp: 'data:image/png;base64,' + sharpBuf.toString('base64'), blur: 'data:image/png;base64,' + blurBuf.toString('base64') });
  check('renderer analyze+rank helpers (used by photo_pick_best) rank the sharp photo first and keep paths', mcpRank2 && mcpRank2.ok === true && mcpRank2.bestId === 'p1' && mcpRank2.paths.includes('/x/sharp.png') && mcpRank2.reasons.length > 0, JSON.stringify(mcpRank2).slice(0, 300));

  // 10. Face hints, issue actions, one-click repair and delivery comparison.
  await page.evaluate(() => window.PhotoStudioDebug.bestPhoto.reset());
  const addedForFix = await page.evaluate(async (items) => window.PhotoStudioDebug.bestPhoto.addDataUrls(items), [
    { name: 'face.png', dataUrl: 'data:image/png;base64,' + faceBuf.toString('base64') },
    { name: 'dark.png', dataUrl: 'data:image/png;base64,' + darkBuf.toString('base64') },
    {
      name: 'bracket-a.png',
      dataUrl: 'data:image/png;base64,' + darkBuf.toString('base64'),
      metadata: { timestamp: '2026-12-29T10:00:00.000Z', exposureBias: -2, sequenceType: 'exposure_bracket', sequenceId: 'hdr-e2e' }
    },
    {
      name: 'bracket-b.png',
      dataUrl: 'data:image/png;base64,' + darkBuf.toString('base64'),
      metadata: { timestamp: '2026-12-29T10:00:00.800Z', exposureBias: 1, sequenceType: 'exposure_bracket', sequenceId: 'hdr-e2e' }
    }
  ]);
  await waitUntil(() => document.querySelectorAll('#best-photo-grid .bp-card').length === 4 && /已分析 4 张/.test(document.getElementById('best-photo-status').textContent), null, 30000);
  const faceCard = await page.evaluate(() => {
    const card = Array.from(document.querySelectorAll('#best-photo-grid .bp-card')).find((item) => item.querySelector('.bp-name').textContent === 'face.png');
    return {
      faces: card?.querySelectorAll('.bp-faces li').length || 0,
      summary: card?.querySelector('.bp-faces summary')?.textContent || '',
      note: card?.querySelector('.bp-faces p')?.textContent || '',
      issues: card?.querySelectorAll('.bp-issues li').length || 0
    };
  });
  check('UI analysis exposes per-face closed-eye/expression hints with an explicit non-biometric disclaimer',
    addedForFix.ok && addedForFix.added === 4 && faceCard.faces >= 1 &&
    /逐脸提示/.test(faceCard.summary) && /不是人脸识别模型/.test(faceCard.note),
    JSON.stringify({ addedForFix, faceCard }));
  const protectedGroup = await page.evaluate(() => {
    const state = window.PhotoStudioDebug.bestPhoto.state();
    const protectedIds = state.result?.protectedIds || [];
    const keptProtected = state.items.filter((item) => protectedIds.includes(item.id) && item.keep).map((item) => item.name);
    const groups = (state.result?.sequences || []).map((group) => ({ kind: group.kind, protected: group.protected, count: group.ids.length }));
    return {
      protectedIds,
      keptProtected,
      groups,
      summary: document.getElementById('best-photo-summary').textContent
    };
  });
  check('exposure-bracket/HDR sequences are grouped, protected and kept together by default',
    protectedGroup.keptProtected.includes('bracket-a.png') &&
    protectedGroup.keptProtected.includes('bracket-b.png') &&
    protectedGroup.groups.some((group) => group.kind === 'exposure_bracket' && group.protected && group.count === 2) &&
    protectedGroup.summary.includes('保护 1 组'),
    JSON.stringify(protectedGroup));

  const darkCard = page.locator('#best-photo-grid .bp-card', { has: page.locator('.bp-name', { hasText: /^dark\.png$/ }) });
  const darkActions = await darkCard.evaluate((card) => ({
    issues: card.querySelectorAll('.bp-issues li').length,
    fix: Boolean(card.querySelector('[data-bp-fix]')),
    tutorial: Boolean(card.querySelector('[data-bp-tutorial]')),
    manual: card.textContent.includes('需换帧/人工复核')
  }));
  check('selection problems expose a tutorial link and only safe issues get a one-click fix',
    darkActions.issues >= 1 && darkActions.fix && darkActions.tutorial,
    JSON.stringify(darkActions));
  await darkCard.locator('[data-bp-fix]').first().click();
  await waitUntil(() => document.querySelector('[data-testid="best-photo-fix-result"]'), null, 30000);
  const fixUi = await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="best-photo-fix-result"]');
    const images = Array.from(panel.querySelectorAll('.bp-fix-pair img')).map((image) => image.src);
    const state = window.PhotoStudioDebug.bestPhoto.state();
    const original = window.PhotoStudioDebug.state.docs.find((doc) => doc.id === state.fixResult?.originalDocId);
    return {
      before: images[0] || '',
      after: images[1] || '',
      text: panel.textContent || '',
      result: state.fixResult,
      originalExists: Boolean(original),
      activeIsCopy: window.PhotoStudioDebug.activeDoc()?.id === state.fixResult?.docId,
      docs: window.PhotoStudioDebug.state.docs.length
    };
  });
  check('best-photo one-click repair runs on a copy and shows before/after scores and pixel changes',
    fixUi.result && fixUi.result.ok === true && fixUi.result.diff.changedPixels > 0 &&
    fixUi.result.resolved === true &&
    fixUi.before.startsWith('data:image/png;base64,') && fixUi.after.startsWith('data:image/png;base64,') &&
    fixUi.before !== fixUi.after && fixUi.originalExists && fixUi.activeIsCopy &&
    fixUi.text.includes('修复前') && fixUi.text.includes('修复后'),
    JSON.stringify({ result: fixUi.result && { code: fixUi.result.code, diff: fixUi.result.diff, resolved: fixUi.result.resolved }, original: fixUi.originalExists, copy: fixUi.activeIsCopy }).slice(0, 500));

  const bestFixExportPath = path.join(tempDir, 'best-photo-fix.png');
  const bestFixExport = await page.evaluate((filePath) => window.PhotoStudioDebug.bestPhoto.exportFix(filePath), bestFixExportPath);
  check('best-photo repaired image exports as a PNG delivery file',
    bestFixExport.ok === true && fs.existsSync(bestFixExportPath) &&
    fs.statSync(bestFixExportPath).size > 1000 &&
    fs.readFileSync(bestFixExportPath).subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    JSON.stringify({ bestFixExport, size: fs.existsSync(bestFixExportPath) ? fs.statSync(bestFixExportPath).size : 0 }));

  const faceCardLocator = page.locator('#best-photo-grid .bp-card', { has: page.locator('.bp-name', { hasText: /^face\.png$/ }) });
  await darkCard.locator('input[data-bp-keep]').check();
  await faceCardLocator.locator('input[data-bp-keep]').uncheck();
  await page.locator('#best-photo-grid .bp-card', { has: page.locator('.bp-name', { hasText: /^bracket-a\.png$/ }) }).locator('input[data-bp-keep]').uncheck();
  await page.locator('#best-photo-grid .bp-card', { has: page.locator('.bp-name', { hasText: /^bracket-b\.png$/ }) }).locator('input[data-bp-keep]').uncheck();
  const docsBeforeDeliver = await page.evaluate(() => window.PhotoStudioDebug.state.docs.length);
  await page.click('[data-testid="best-photo-deliver"]');
  await waitUntil((expected) => {
    const state = window.PhotoStudioDebug.bestPhoto.state();
    return state.fixBusy === false && state.fixResult && state.fixResult.ok &&
      window.PhotoStudioDebug.state.docs.length === expected &&
      document.querySelector('[data-testid="best-photo-fix-result"]');
  }, docsBeforeDeliver + 2, 30000);
  const delivered = await page.evaluate(() => {
    const state = window.PhotoStudioDebug.bestPhoto.state();
    const doc = window.PhotoStudioDebug.activeDoc();
    return {
      button: document.getElementById('best-photo-deliver')?.textContent.trim() || '',
      result: state.fixResult,
      activeDoc: doc?.name || '',
      docs: window.PhotoStudioDebug.state.docs.length
    };
  });
  check('修图并交付 opens the kept photo, applies the safe fix on a copy and lands on the comparison result',
    delivered.button.includes('修图并交付') && delivered.result && delivered.result.ok &&
    delivered.activeDoc.includes('修复副本') && delivered.docs === docsBeforeDeliver + 2,
    JSON.stringify({ button: delivered.button, activeDoc: delivered.activeDoc, docs: delivered.docs, code: delivered.result?.code }));

  await darkCard.locator('[data-bp-tutorial]').first().click();
  await waitUntil(() => document.getElementById('dialog-best-photo').hidden === true &&
    document.getElementById('dialog-tutorials').hidden === false &&
    document.querySelector('.tutorial-article-head h2')?.textContent.includes('曝光'), null, 15000);
  const issueTutorial = await page.evaluate(() => ({
    bestHidden: document.getElementById('dialog-best-photo').hidden,
    tutorialsOpen: document.getElementById('dialog-tutorials').hidden === false,
    title: document.querySelector('.tutorial-article-head h2')?.textContent || '',
    example: document.querySelector('.tutorial-example img')?.getAttribute('src') || ''
  }));
  check('an issue card opens the matching in-app tutorial with its example and assertions',
    issueTutorial.bestHidden && issueTutorial.tutorialsOpen && issueTutorial.title.includes('曝光') &&
    /assets\/tutorials\/exposure-triangle\.svg$/.test(issueTutorial.example),
    JSON.stringify(issueTutorial));

  // 11. Health checks for launch 1.
  check('no page errors during the best-photo UI flow', app1.pageErrors.length === 0, app1.pageErrors.slice(0, 3).join(' | '));
  check('no console errors during the best-photo UI flow', app1.consoleErrors.length === 0, app1.consoleErrors.slice(0, 3).join(' | '));
  const netCount = await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /^https?:/i.test(r.name)).length);
  check('renderer made no HTTP(S) requests (AI goes through main process IPC)', netCount === 0, 'requests=' + netCount);
  const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  check('dialog layout has no horizontal overflow', noOverflow);
  await app1.app.close();
  app1 = null;

  /* =========================== Launch 2: Magpie unreachable =========================== */
  app2 = await launchApp('http://127.0.0.1:9/v1', userDataDir2);
  const p2 = app2.page;
  await p2.evaluate(() => window.PhotoStudioDebug.dispatchCommand('best-photo-dialog'));
  await app2.waitUntil(() => document.getElementById('dialog-best-photo').hidden === false);
  await p2.setInputFiles('#best-photo-input', photos.slice(0, 2));
  await app2.waitUntil(() => document.querySelectorAll('#best-photo-grid .bp-card').length === 2 && /已分析 2 张/.test(document.getElementById('best-photo-status').textContent), null, 30000);
  const beforeOffline = await p2.evaluate(() => document.querySelector('#best-photo-grid .bp-card .bp-name').textContent);
  await p2.click('[data-testid="best-photo-ai"]');
  await app2.waitUntil(() => /AI 精排不可用/.test(document.getElementById('best-photo-status').textContent), null, 30000);
  const offline = await p2.evaluate(() => ({
    top: document.querySelector('#best-photo-grid .bp-card .bp-name').textContent,
    status: document.getElementById('best-photo-status').textContent,
    aiDisabled: document.getElementById('best-photo-ai').disabled,
    toast: document.getElementById('toast').textContent || '',
    aiChips: document.querySelectorAll('.bp-ai').length
  }));
  check('offline Magpie degrades gracefully: local ranking stays and no AI chips appear', offline.top === beforeOffline && offline.top === 'sharp.png' && offline.aiChips === 0 && offline.aiDisabled === false, JSON.stringify(offline));
  check('offline failure is explained in the status line and toast', /AI 精排不可用/.test(offline.status) && /本地评分/.test(offline.toast), JSON.stringify({ status: offline.status, toast: offline.toast }));
  check('no page errors during the offline fallback flow', app2.pageErrors.length === 0, app2.pageErrors.slice(0, 3).join(' | '));
  await app2.app.close();
  app2 = null;

  const summary = {
    at: new Date().toISOString(),
    passed: checks.filter((c) => c.ok).length,
    failed: checks.filter((c) => !c.ok).length,
    total: checks.length,
    checks
  };
  fs.writeFileSync(path.join(outDir, 'best-photo-ui-results.json'), JSON.stringify(summary, null, 2));
  console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
  process.exitCode = summary.failed ? 1 : 0;
} catch (err) {
  console.error('BEST-PHOTO UI E2E THREW', err && err.stack || err);
  process.exitCode = 1;
} finally {
  try { if (app1) await app1.app.close(); } catch (_) {}
  try { if (app2) await app2.app.close(); } catch (_) {}
  try { aiServer.close(); } catch (_) {}
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
}
