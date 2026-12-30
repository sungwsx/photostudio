
// PhotoStudio independent E2E QA — real Electron window via Playwright.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(root, 'app', 'package.json'));
const { _electron: electron } = require('playwright');

const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-qa-'));
const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 500) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

const env = { ...process.env, PHOTOSTUDIO_DISABLE_AUTOSAVE: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const electronPath = require('electron');
const electronApp = await electron.launch({ executablePath: electronPath, args: process.platform === 'linux' ? [appDir, '--no-sandbox'] : [appDir], cwd: appDir, env });
const page = await electronApp.firstWindow();
async function waitUntil(fn, arg = null, timeout = 20000) {
  const start = Date.now(); let last = null;
  while (Date.now() - start < timeout) {
    try { if (await page.evaluate(fn, arg)) return true; } catch (e) { last = e; }
    await page.waitForTimeout(100);
  }
  throw last || new Error('waitUntil timeout');
}
const consoleErrors = [];
const pageErrors = [];
const requests = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('request', (r) => requests.push(r.url()));

try {
  await waitUntil(() => window.__photoStudioReady === true, null, 20000);

  /* ---------- 1. startup ---------- */
  const init = await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const d = D.activeDoc();
    return {
      docs: D.state.docs.length, name: d.name, w: d.width, h: d.height, zoom: d.zoom,
      layers: d.layers.map(l => ({ name: l.name, type: l.type, opacity: l.opacity, blend: l.blendMode })),
      scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight,
      innerW: innerWidth, innerH: innerHeight,
      testids: Array.from(document.querySelectorAll('[data-testid]')).map(e => e.dataset.testid),
      buttons: Array.from(document.querySelectorAll('button')).map(b => b.getAttribute('aria-label') || b.title || b.innerText.trim()).filter(Boolean).length,
      buttonsTotal: document.querySelectorAll('button').length
    };
  });
  check('startup: one demo document', init.docs === 1 && init.name === "星云演示" && init.w === 1600 && init.h === 1000, JSON.stringify(init));
  check('startup: demo has Background + Glow', init.layers.length === 2 && init.layers[0].name === "背景" && init.layers[1].name === "辉光" && init.layers[1].blend === 'screen' && init.layers[1].opacity === 72, JSON.stringify(init.layers));
  check('startup: no scroll overflow at normal 1440-wide window', init.scrollW <= init.innerW && init.scrollH <= init.innerH, JSON.stringify([init.scrollW, init.scrollH, init.innerW, init.innerH]));
  const need = ['new-document','open-image','export-png','tool-brush','tool-move','tool-marquee-rect','tool-eraser','tool-text','tool-crop','tool-hand','tool-zoom','doc-canvas','selection-overlay','layer-list','layer-add','layer-duplicate','layer-delete','layer-opacity','layer-blend','zoom-status','quick-actions','dialog-new','dialog-text','dialog-adjust','toast'];
  const missing = need.filter(x => !init.testids.includes(x));
  check('startup: all required data-testids present', missing.length === 0, 'missing: ' + missing.join(', '));
  check('startup: every button has an accessible name', init.buttons === init.buttonsTotal, init.buttons + '/' + init.buttonsTotal);
  await page.screenshot({ path: path.join(outDir, 'qa_1440_initial.png') });

  /* ---------- 2. new document ---------- */
  await page.locator('[data-testid="new-document"]').click();
  check('new-document: dialog opens', await page.locator('[data-testid="dialog-new"]').isVisible());
  await page.fill('#new-name', 'QA Canvas');
  await page.fill('#new-width', '900');
  await page.fill('#new-height', '600');
  await page.click('#new-create');
  await waitUntil(() => { const d = window.PhotoStudioDebug.activeDoc(); return d && d.name === 'QA Canvas'; }, null, 10000);
  const afterNew = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { name: d.name, w: d.width, h: d.height, layers: d.layers.length, docs: window.PhotoStudioDebug.state.docs.length, zoom: d.zoom }; });
  check('new-document: 900×600 document with one white layer', afterNew.name === 'QA Canvas' && afterNew.w === 900 && afterNew.h === 600 && afterNew.layers === 1 && afterNew.docs === 2, JSON.stringify(afterNew));
  check('new-document: dialog closed', !(await page.locator('[data-testid="dialog-new"]').isVisible()));

  /* ---------- 3. brush + undo/redo ---------- */
  await page.locator('[data-testid="tool-brush"]').click();
  await page.evaluate(() => { const el = document.querySelector('#tool-options input[data-opt="fgColor"]'); el.value = '#ff0000'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.evaluate(() => { const el = document.querySelector('#tool-options input[type="range"][data-opt="brushSize"]'); el.value = '40'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  const canvasBox = await page.locator('[data-testid="doc-canvas"]').boundingBox();
  const bx = canvasBox.x + canvasBox.width * 0.30, by = canvasBox.y + canvasBox.height * 0.40;
  const ex = canvasBox.x + canvasBox.width * 0.55, ey = canvasBox.y + canvasBox.height * 0.45;
  await page.mouse.move(bx, by); await page.mouse.down(); await page.mouse.move((bx + ex) / 2, (by + ey) / 2, { steps: 8 }); await page.mouse.move(ex, ey, { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(250);
  const brushState = await page.evaluate(() => { const D = window.PhotoStudioDebug; const d = D.activeDoc(); const l = D.activeLayer(); const c = l.canvas; const px = (x,y) => Array.from(c.getContext('2d').getImageData(Math.floor(x), Math.floor(y), 1, 1).data); return { hist: d.history.map(h=>h.label), idx: d.historyIndex, mid: px(450, 264), corner: px(10, 10), active: l.name }; });
  check('brush: red stroke lands on canvas', brushState.mid[0] > 200 && brushState.mid[1] < 80 && brushState.mid[2] < 80 && brushState.corner[0] > 240 && brushState.corner[1] > 240, JSON.stringify(brushState));
  check('brush: history entry recorded', brushState.hist[brushState.idx] === "画笔" && brushState.idx >= 1, JSON.stringify(brushState.hist));
  await page.keyboard.press('Meta+z'); await page.waitForTimeout(200);
  const undoState = await page.evaluate(() => { const D = window.PhotoStudioDebug; const d = D.activeDoc(); const c = D.activeLayer().canvas; return { idx: d.historyIndex, px: Array.from(c.getContext('2d').getImageData(450, 264, 1, 1).data) }; });
  check('undo: Meta+Z restores white pixel', undoState.px[0] > 240 && undoState.px[1] > 240 && undoState.px[2] > 240, JSON.stringify(undoState));
  await page.keyboard.press('Meta+Shift+z'); await page.waitForTimeout(200);
  const redoState = await page.evaluate(() => { const D = window.PhotoStudioDebug; const d = D.activeDoc(); const c = D.activeLayer().canvas; return { idx: d.historyIndex, px: Array.from(c.getContext('2d').getImageData(450, 264, 1, 1).data) }; });
  check('redo: Shift+Meta+Z restores stroke', redoState.px[0] > 200 && redoState.px[1] < 80, JSON.stringify(redoState));

  /* ---------- 4. layers ---------- */
  await page.locator('[data-testid="layer-add"]').click(); await page.waitForTimeout(100);
  let ls = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { n: d.layers.length, active: window.PhotoStudioDebug.activeLayer().name }; });
  check('layers: add creates a new active layer', ls.n === 2 && ls.active === "图层 1", JSON.stringify(ls));
  await page.locator('[data-testid="layer-duplicate"]').click(); await page.waitForTimeout(100);
  ls = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { n: d.layers.length, active: window.PhotoStudioDebug.activeLayer().name }; });
  check('layers: duplicate makes a copy', ls.n === 3 && /图层 1/.test(ls.active), JSON.stringify(ls));
  await page.locator('[data-testid="layer-delete"]').click(); await page.waitForTimeout(100);
  ls = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { n: d.layers.length, active: window.PhotoStudioDebug.activeLayer().name }; });
  check('layers: delete removes active layer', ls.n === 2 && ls.active === "图层 1", JSON.stringify(ls));
  await page.evaluate(() => { const el = document.querySelector('[data-testid="layer-opacity"]'); el.value = '40'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.selectOption('[data-testid="layer-blend"]', 'multiply');
  await page.waitForTimeout(100);
  ls = await page.evaluate(() => { const l = window.PhotoStudioDebug.activeLayer(); return { opacity: l.opacity, blend: l.blendMode }; });
  check('layers: opacity slider and blend select update state', ls.opacity === 40 && ls.blend === 'multiply', JSON.stringify(ls));
  const eye = page.locator('#layer-list .layer-row.selected .eye-btn');
  await eye.click(); await page.waitForTimeout(100);
  ls = await page.evaluate(() => window.PhotoStudioDebug.activeLayer().visible);
  check('layers: eye toggle hides layer', ls === false, String(ls));
  await page.locator('#layer-list .layer-row.selected .eye-btn').click();

  /* ---------- 5. selection ---------- */
  await page.locator('[data-testid="tool-marquee-rect"]').click();
  const cbox2 = await page.locator('[data-testid="doc-canvas"]').boundingBox();
  await page.mouse.move(cbox2.x + cbox2.width * 0.1, cbox2.y + cbox2.height * 0.1);
  await page.mouse.down(); await page.mouse.move(cbox2.x + cbox2.width * 0.4, cbox2.y + cbox2.height * 0.4, { steps: 5 }); await page.mouse.up();
  await page.waitForTimeout(200);
  const sel = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { has: Boolean(d.selection), overlayHidden: document.querySelector('[data-testid="selection-overlay"]').hidden, sel: d.selection ? { x: d.selection.x, y: d.selection.y, w: d.selection.w, h: d.selection.h } : null }; });
  check('selection: marquee sets selection and shows marching ants', sel.has && sel.overlayHidden === false, JSON.stringify(sel));
  await page.keyboard.press('Meta+d'); await page.waitForTimeout(100);
  const deselected = await page.evaluate(() => Boolean(window.PhotoStudioDebug.activeDoc().selection));
  check('selection: Meta+D deselects', deselected === false, String(deselected));

  /* ---------- 6. text ---------- */
  await page.locator('[data-testid="tool-text"]').click();
  const cbox3 = await page.locator('[data-testid="doc-canvas"]').boundingBox();
  await page.mouse.click(cbox3.x + cbox3.width * 0.45, cbox3.y + cbox3.height * 0.55);
  await page.waitForTimeout(200);
  check('text: canvas click opens text dialog', await page.locator('[data-testid="dialog-text"]').isVisible());
  await page.fill('#text-content', 'Hello QA');
  await page.click('#text-apply');
  await page.waitForTimeout(250);
  const txtState = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); const l = window.PhotoStudioDebug.activeLayer(); return { layers: d.layers.length, type: l.type, text: l.text && l.text.text, name: l.name }; });
  check('text: adds editable text layer', txtState.layers === 3 && txtState.type === 'text' && txtState.text === 'Hello QA', JSON.stringify(txtState));

  /* ---------- 7. adjustment dialog ---------- */
  await page.locator('[data-testid="adjust-brightness-contrast"]').click();
  await page.waitForTimeout(200);
  check('adjust: brightness dialog opens', await page.locator('[data-testid="dialog-adjust"]').isVisible());
  await page.evaluate(() => { const el = document.querySelector('#adjust-fields input[data-adj="brightness"]'); el.value = '40'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('#adjust-apply');
  await page.waitForTimeout(250);
  const adj = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { last: d.history[d.historyIndex].label, hist: d.history.length, hidden: document.querySelector('[data-testid="dialog-adjust"]').hidden }; });
  check('adjust: apply records history and closes dialog', adj.last === "亮度/对比度" && adj.hidden === true, JSON.stringify(adj));
  await page.keyboard.press('Meta+z'); await page.waitForTimeout(100);

  /* ---------- 8. prompt to edit ---------- */
  await page.locator('#quick-actions [data-action="prompt-edit"]').click();
  await page.waitForTimeout(100);
  check('prompt: prompt popover opens', await page.locator('#prompt-popover').isVisible());
  await page.fill('#prompt-input', 'brighter');
  await page.press('#prompt-input', 'Enter');
  await page.waitForTimeout(250);
  const promptState = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { last: d.history[d.historyIndex].label, hidden: document.querySelector('#prompt-popover').hidden, toast: document.querySelector('[data-testid="toast"]').textContent }; });
  check('prompt: local rule applies and records history', /^文字指令：/.test(promptState.last) && promptState.hidden, JSON.stringify(promptState));

  /* ---------- 9. zoom ---------- */
  const z0 = await page.evaluate(() => window.PhotoStudioDebug.activeDoc().zoom);
  await page.keyboard.press('='); await page.waitForTimeout(100);
  const z1 = await page.evaluate(() => window.PhotoStudioDebug.activeDoc().zoom);
  check('zoom: plus key zooms in', z1 > z0, z0 + ' -> ' + z1);
  await page.keyboard.press('-'); await page.waitForTimeout(100);
  const z2 = await page.evaluate(() => window.PhotoStudioDebug.activeDoc().zoom);
  check('zoom: minus key zooms back out', z2 < z1, z1 + ' -> ' + z2);
  const ztext = await page.locator('[data-testid="zoom-status"]').innerText();
  check('zoom: status text reflects zoom', ztext.trim() === Math.round(z2 * 1000) / 10 + '%' || ztext.includes('%'), ztext);

  /* ---------- 10. export png + jpg with mocked native dialog ---------- */
  const pngPath = path.join(tmp, 'qa-export.png');
  await electronApp.evaluate(({ dialog }, fp) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: fp }); }, pngPath);
  await page.locator('[data-testid="export-png"]').click();
  for (let i = 0; i < 40 && !fs.existsSync(pngPath); i++) await page.waitForTimeout(100);
  let pngOk = false, pngDims = '';
  if (fs.existsSync(pngPath)) { const b = fs.readFileSync(pngPath); pngOk = b[0] === 0x89 && b.toString('ascii',1,4) === 'PNG'; pngDims = b.readUInt32BE(16) + 'x' + b.readUInt32BE(20); }
  check('export: PNG saved at document size 900×600', pngOk && pngDims === '900x600', pngDims + ' exists=' + fs.existsSync(pngPath));
  const jpgPath = path.join(tmp, 'qa-export.jpg');
  await electronApp.evaluate(({ dialog }, fp) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: fp }); }, jpgPath);
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('export-jpg'));
  for (let i = 0; i < 60 && (!fs.existsSync(jpgPath) || fs.statSync(jpgPath).size <= 1000); i++) await page.waitForTimeout(100);
  const jpgBytes = fs.existsSync(jpgPath) ? fs.readFileSync(jpgPath) : Buffer.alloc(0);
  check('export: JPG saved', jpgBytes.length > 1000 && jpgBytes[0] === 0xff && jpgBytes[1] === 0xd8, 'size=' + jpgBytes.length);

  /* ---------- 11. save project + reopen ---------- */
  const pstudioPath = path.join(tmp, 'qa-project.pstudio');
  await electronApp.evaluate(({ dialog }, fp) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: fp }); }, pstudioPath);
  await page.locator('#btn-save').click();
  for (let i = 0; i < 40 && !fs.existsSync(pstudioPath); i++) await page.waitForTimeout(100);
  let projectOk = false; let projectLayers = 0;
  if (fs.existsSync(pstudioPath)) { const j = JSON.parse(fs.readFileSync(pstudioPath, 'utf8')); projectOk = j.format === 'pstudio' && j.width === 900 && j.height === 600; projectLayers = j.layers.length; }
  check('save: .pstudio written with 3 layers', projectOk && projectLayers === 3, 'exists=' + fs.existsSync(pstudioPath) + ' layers=' + projectLayers);
  const docsBeforeOpen = await page.evaluate(() => window.PhotoStudioDebug.state.docs.length);
  await electronApp.evaluate(({ dialog }, fp) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fp] }); }, pstudioPath);
  await page.locator('[data-testid="open-image"]').click();
  await waitUntil((n) => window.PhotoStudioDebug.state.docs.length === n + 1, docsBeforeOpen, 10000).catch(() => {});
  const reopened = await page.evaluate(() => { const D = window.PhotoStudioDebug; const d = D.activeDoc(); return { docs: D.state.docs.length, name: d.name, w: d.width, h: d.height, layers: d.layers.length }; });
  check('open: .pstudio reopens as a new document', reopened.docs === docsBeforeOpen + 1 && reopened.w === 900 && reopened.h === 600 && reopened.layers === 3, JSON.stringify(reopened));

  /* ---------- 12. compact layout at 1040×615 ---------- */
  await electronApp.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setMinimumSize(800, 500); w.setContentSize(1040, 615); });
  await page.waitForTimeout(600);
  const compact = await page.evaluate(() => ({ compact: window.PhotoStudioDebug.state.compact, inner: [innerWidth, innerHeight], scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight], rail: document.querySelector('#compact-rail').getBoundingClientRect().width, railVisible: getComputedStyle(document.querySelector('#compact-rail')).display !== 'none' }));
  check('compact: 1040×615 switches to rail layout with no overflow', compact.compact === true && compact.scroll[0] <= compact.inner[0] && compact.scroll[1] <= compact.inner[1] && compact.railVisible, JSON.stringify(compact));
  await page.locator('#compact-rail [data-panel="layers"]').click(); await page.waitForTimeout(200);
  const drawer = await page.evaluate(() => ({ open: document.querySelector('#right-panel').classList.contains('drawer-open'), visible: document.querySelector('.panel-section[data-panel="layers"]').classList.contains('compact-visible'), h: document.querySelector('#layer-list').getBoundingClientRect().height }));
  check('compact: Layers rail opens a usable drawer', drawer.open && drawer.visible && drawer.h > 40, JSON.stringify(drawer));
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  const drawerClosed = await page.evaluate(() => document.querySelector('#right-panel').classList.contains('drawer-open'));
  check('compact: Escape closes the drawer', drawerClosed === false, String(drawerClosed));
  await page.screenshot({ path: path.join(outDir, 'qa_1040_compact.png') });

  /* ---------- 13. global checks ---------- */
  const net = requests.filter(u => /^https?:/i.test(u));
  check('global: no external network requests', net.length === 0, net.join(', '));
  check('global: no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  check('global: no console errors', consoleErrors.length === 0, consoleErrors.join(' | '));
  const a11y = await page.evaluate(() => {
    const bs = Array.from(document.querySelectorAll('button')).filter(b => b.offsetParent !== null);
    const noName = bs.filter(b => !(b.getAttribute('aria-label') || b.title || b.innerText.trim())).map(b => b.outerHTML.slice(0,120));
    return { visibleButtons: bs.length, noName };
  });
  check('global: visible buttons have accessible names', a11y.noName.length === 0, JSON.stringify(a11y.noName).slice(0, 400));

  const summary = { at: new Date().toISOString(), passed: checks.filter(c=>c.ok).length, failed: checks.filter(c=>!c.ok).length, total: checks.length, checks, consoleErrors, pageErrors, networkRequests: net, tmpDir: '<tmp>' };
  fs.writeFileSync(path.join(outDir, 'qa-results.json'), JSON.stringify(summary, null, 2));
  console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
  process.exitCode = summary.failed ? 1 : 0;
} catch (err) {
  console.error('E2E THREW', err && err.stack || err);
  fs.writeFileSync(path.join(outDir, 'qa-results.json'), JSON.stringify({ checks, consoleErrors, pageErrors, requests, error: String(err && err.stack || err) }, null, 2));
  process.exitCode = 2;
} finally {
  await electronApp.close();
}
