// PhotoStudio upload + red-box image replacement E2E — real Magpie gateway.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(root, 'app', 'package.json'));
const { _electron: electron } = require('playwright');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });
const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 500) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail)); }
const env = { ...process.env, PHOTOSTUDIO_DISABLE_AUTOSAVE: '1' }; delete env.ELECTRON_RUN_AS_NODE;
const electronPath = require('electron');
const electronApp = await electron.launch({ executablePath: electronPath, args: process.platform === 'linux' ? [appDir, '--no-sandbox'] : [appDir], cwd: appDir, env });
const page = await electronApp.firstWindow();
async function waitUntil(fn, timeout = 20000, arg = null) { const start = Date.now(); let last; while (Date.now() - start < timeout) { try { if (await page.evaluate(fn, arg)) return true; } catch (e) { last = e; } await page.waitForTimeout(250); } throw last || new Error('waitUntil timeout'); }
const consoleErrors = []; const pageErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => pageErrors.push(String(e)));

try {
  await waitUntil(() => window.__photoStudioReady === true, 30000);
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('photostudio.ai.')) localStorage.removeItem(k); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitUntil(() => window.__photoStudioReady === true, 30000);

  const shotPath = path.join(root, 'tests', 'fixtures', 'sample_board_red_boxes.png');
  const shotB64 = fs.readFileSync(shotPath).toString('base64');
  await page.evaluate(async ({ shotB64 }) => { await window.PhotoStudioDebug.openImageDataUrl('data:image/png;base64,' + shotB64, '样例看板.png', null); }, { shotB64 });
  await page.waitForTimeout(500);
  const opened = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { name: d.name, w: d.width, h: d.height, layers: d.layers.length, histIndex: d.historyIndex }; });
  check('sample board screenshot opens as the active 1333×604 document', opened.w === 1333 && opened.h === 604 && opened.layers === 1 && opened.name === '样例看板', JSON.stringify(opened));

  await page.locator('[data-testid="ai-open"]').click();
  await page.waitForTimeout(400);
  await waitUntil(() => window.PhotoStudioDebug.ai.state.status !== 'checking', 20000);
  const st = await page.evaluate(() => ({ status: window.PhotoStudioDebug.ai.state.status, model: window.PhotoStudioDebug.ai.state.model, upload: Boolean(document.querySelector('[data-testid="ai-upload"]')), fileInput: Boolean(document.querySelector('[data-testid="ai-file-input"]')) }));
  check('Agent panel connects and exposes the upload control', st.status === 'connected' && st.model === 'auto/glm-5.2' && st.upload && st.fileInput, JSON.stringify(st));

  const detBefore = await page.evaluate(() => window.PhotoStudioDebug.ai.detectRedBoxes(window.PhotoStudioDebug.activeDoc()));
  check('red-box detector finds both annotated thumbnails in the supplied screenshot', detBefore.count === 2 && detBefore.boxes.map(b => b.inner.w + '×' + b.inner.h).join(',') === '69×69,41×41', JSON.stringify(detBefore.boxes && detBefore.boxes.map(b => b.inner)));

  await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const d = D.activeDoc();
    const c = D.composeDoc(d, d.width, d.height, { noPreview: true });
    window.__e2eBefore = new Uint8ClampedArray(c.getContext('2d').getImageData(0, 0, d.width, d.height).data);
    window.__e2eBeforeUrl = c.toDataURL('image/png');
  });

  await page.setInputFiles('[data-testid="ai-file-input"]', path.join(root, 'tests', 'fixtures', 'sample_replacement.png'));
  await waitUntil(() => window.PhotoStudioDebug.ai.state.pendingAttachments.length === 1, 15000);
  await page.waitForTimeout(300);
  const pend = await page.evaluate(() => { const a = window.PhotoStudioDebug.ai.state.pendingAttachments[0]; const tray = document.getElementById('ai-attachments'); return { kind: a.kind, name: a.name, w: a.width, h: a.height, chip: tray.querySelectorAll('[data-testid="ai-attachment-chip"]').length, img: Boolean(tray.querySelector('img')), hidden: tray.hidden }; });
  check('uploaded replacement image appears in the pending attachment tray', pend.kind === 'image' && pend.w === 269 && pend.h === 260 && pend.chip === 1 && pend.img && !pend.hidden, JSON.stringify(pend));
  await page.screenshot({ path: path.join(outDir, 'ai_upload_ready.png') });

  const beforeSend = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { histIndex: d.historyIndex, layers: d.layers.length }; });
  await page.fill('[data-testid="ai-input"]', '把红框中的图片替换为我上传的这张图片。');
  await page.click('[data-testid="ai-send"]');
  await waitUntil(() => window.PhotoStudioDebug.ai.state.running === true, 5000);
  await waitUntil(() => window.PhotoStudioDebug.ai.state.running === false, 300000);
  await page.waitForTimeout(1000);

  const out = await page.evaluate(({ detBefore }) => {
    const D = window.PhotoStudioDebug; const d = D.activeDoc(); const s = D.ai.getSession();
    const c = D.composeDoc(d, d.width, d.height, { noPreview: true });
    const after = c.getContext('2d').getImageData(0, 0, d.width, d.height).data;
    const before = window.__e2eBefore;
    const inOuter = (x, y) => detBefore.boxes.some(b => x >= b.outer.x && x < b.outer.x + b.outer.w && y >= b.outer.y && y < b.outer.y + b.outer.h);
    const inInner = (x, y) => detBefore.boxes.some(b => x >= b.inner.x && x < b.inner.x + b.inner.w && y >= b.inner.y && y < b.inner.y + b.inner.h);
    const isRed = (i) => after[i] >= 170 && after[i + 1] < 160 && after[i + 2] < 160 && after[i] - after[i + 1] >= 60 && after[i] - after[i + 2] >= 60;
    let outsideDiff = 0, innerDiff = 0, redRingAfter = 0, redRingBefore = 0;
    for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) {
      const i = (y * d.width + x) * 4;
      if (!inOuter(x, y)) { if (before[i] !== after[i] || before[i + 1] !== after[i + 1] || before[i + 2] !== after[i + 2]) outsideDiff++; }
      if (inInner(x, y)) { if (before[i] !== after[i] || before[i + 1] !== after[i + 1] || before[i + 2] !== after[i + 2]) innerDiff++; }
      if (inOuter(x, y) && !inInner(x, y) && isRed(i)) redRingAfter++;
      if (inOuter(x, y) && !inInner(x, y) && before[i] >= 170 && before[i + 1] < 160 && before[i + 2] < 160 && before[i] - before[i + 1] >= 60 && before[i] - before[i + 2] >= 60) redRingBefore++;
    }
    const at = (x, y) => Array.from(after.slice((y * d.width + x) * 4, (y * d.width + x) * 4 + 4));
    const tools = Array.from(document.querySelectorAll('[data-testid="ai-tool-activity"]')).map(e => ({ tool: e.dataset.tool, ok: e.dataset.ok, status: e.dataset.status }));
    const asst = s.messages.filter(m => m.role === 'assistant');
    const userMsg = s.messages.filter(m => m.role === 'user').slice(-1)[0] || {};
    const attach = s.attachments ? Object.values(s.attachments)[0] : null;
    return {
      w: d.width, h: d.height, layers: d.layers.map(l => l.name), hist: d.history.slice(0, d.historyIndex + 1).map(h => h.label), histIndex: d.historyIndex,
      outsideDiff, innerDiff, redRingBefore, redRingAfter,
      c1: at(100, 290), c2: at(500, 280), border: at(58, 247),
      tools, assistantText: asst.length ? asst[asst.length - 1].text : '', assistantCount: asst.length,
      userAttachments: userMsg.attachments ? userMsg.attachments.length : 0,
      messageAttachmentCards: document.querySelectorAll('[data-testid="ai-message-attachment"]').length,
      messageAttachmentImg: Boolean(document.querySelector('[data-testid="ai-message-attachment"] img')),
      pending: D.ai.state.pendingAttachments.length, trayHidden: document.getElementById('ai-attachments').hidden,
      sessionAtt: attach ? { kind: attach.kind, name: attach.name, w: attach.width, h: attach.height } : null,
      statusLine: document.getElementById('ai-status-line').textContent,
      undo: Boolean(document.querySelector('[data-testid="ai-undo-turn"]')),
      ctx: document.getElementById('ai-context').textContent,
      stored: localStorage.getItem('photostudio.ai.sessions.v2') || ''
    };
  }, { detBefore });

  const toolNames = out.tools.map(t => t.tool);
  check('agent called replace_red_boxes_with_image successfully (find_red_boxes is optional)', toolNames.includes('replace_red_boxes_with_image') && out.tools.every(t => t.ok === 'true'), JSON.stringify(out.tools));
  check('agent adds one replacement layer and records the AI history step', out.layers.length === 2 && out.hist[out.hist.length - 1] === 'AI: 替换红框图片' && out.histIndex === beforeSend.histIndex + 1, JSON.stringify({ layers: out.layers, hist: out.hist, histIndex: out.histIndex }));
  check('both red annotation borders are removed', out.redRingBefore > 500 && out.redRingAfter === 0, JSON.stringify({ before: out.redRingBefore, after: out.redRingAfter }));
  check('both inner thumbnails are replaced while everything outside the red boxes is untouched', out.innerDiff > 2000 && out.outsideDiff === 0, JSON.stringify({ innerDiff: out.innerDiff, outsideDiff: out.outsideDiff }));
  check('document dimensions stay 1333×604', out.w === 1333 && out.h === 604, out.w + '×' + out.h);
  check('chat shows the uploaded image card and clears the pending tray', out.userAttachments === 1 && out.messageAttachmentCards === 1 && out.messageAttachmentImg && out.pending === 0 && out.trayHidden && out.sessionAtt && out.sessionAtt.w === 269, JSON.stringify({ ua: out.userAttachments, cards: out.messageAttachmentCards, pending: out.pending }));
  check('assistant replies in Chinese and mentions the replacement', out.assistantCount >= 1 && /红框|替换/.test(out.assistantText) && out.assistantText.length > 15, out.assistantText.slice(0, 200));
  check('session persists the uploaded attachment metadata', out.stored.includes('sample_replacement.png') && out.stored.includes('attachment_id'));
  check('status returns idle and context reflects the new layer', /本地网关/.test(out.statusLine) && out.ctx.includes('截图'), out.statusLine + ' | ' + out.ctx);
  check('Undo this turn is offered after the replacement', out.undo);
  await page.screenshot({ path: path.join(outDir, 'ai_upload_after_replace.png') });
  const afterPng = await page.evaluate(() => window.PhotoStudioDebug.composeDoc(window.PhotoStudioDebug.activeDoc(), window.PhotoStudioDebug.activeDoc().width, window.PhotoStudioDebug.activeDoc().height, { noPreview: true }).toDataURL('image/png'));
  fs.writeFileSync(path.join(outDir, 'ai_upload_after_replace_document.png'), Buffer.from(afterPng.split(',')[1], 'base64'));

  await page.locator('[data-testid="ai-undo-turn"]').click();
  await page.waitForTimeout(500);
  const undone = await page.evaluate(() => { const D = window.PhotoStudioDebug; const d = D.activeDoc(); return { layers: d.layers.length, histIndex: d.historyIndex, undo: Boolean(document.querySelector('[data-testid="ai-undo-turn"]')) }; });
  check('Undo this turn restores the original screenshot and removes the replacement layer', undone.layers === 1 && undone.histIndex === beforeSend.histIndex && !undone.undo, JSON.stringify(undone));
  check('no console or page errors during the scenario', consoleErrors.length === 0 && pageErrors.length === 0, JSON.stringify([consoleErrors.slice(0, 3), pageErrors.slice(0, 3)]));

  const summary = { at: new Date().toISOString(), passed: checks.filter(c => c.ok).length, failed: checks.filter(c => !c.ok).length, total: checks.length, checks };
  fs.writeFileSync(path.join(outDir, 'ai-upload-results.json'), JSON.stringify(summary, null, 2));
  console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
  process.exitCode = summary.failed ? 1 : 0;
} catch (e) {
  console.error('E2E THREW', e && e.stack || e);
  try { await page.screenshot({ path: path.join(outDir, 'ai_upload_error.png') }); } catch (_) {}
  process.exitCode = 1;
} finally { await electronApp.close(); }
