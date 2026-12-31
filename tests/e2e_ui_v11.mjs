// PhotoStudio 1.1.0 UI E2E — real Electron window via Playwright.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ensureFullViewport } from './e2e-window.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const { _electron: electron } = require('playwright');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });
const checks = [];
function check(name, ok, detail = '') { const clean = String(detail).split(root).join('<repo>').replace(/\/Users\/[^\s"'\]]+/g, '<home>').slice(0, 500); checks.push({ name, ok: Boolean(ok), detail: clean }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail)); }

const env = { ...process.env, PHOTOSTUDIO_DISABLE_AUTOSAVE: '1' }; delete env.ELECTRON_RUN_AS_NODE;
const electronPath = require('electron');
const electronApp = await electron.launch({ executablePath: electronPath, args: process.platform === 'linux' ? [appDir, '--no-sandbox'] : [appDir], cwd: appDir, env });
const page = await electronApp.firstWindow();
const consoleErrors = []; const pageErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => pageErrors.push(String(e)));
async function waitUntil(fn, arg = null, timeout = 30000) {
  const start = Date.now(); let last = null;
  while (Date.now() - start < timeout) {
    try { if (await page.evaluate(fn, arg)) return true; } catch (e) { last = e; }
    await page.waitForTimeout(100);
  }
  throw last || new Error('waitUntil timeout');
}
try {
  await waitUntil(() => window.__photoStudioReady === true, null, 20000);
  await ensureFullViewport(page);

  // 1. MCP dialog via the top-bar button.
  await page.click('[data-testid="mcp-open"]');
  await waitUntil(() => document.querySelector('[data-testid="dialog-mcp"]').hidden === false && document.querySelector('#mcp-config').textContent.includes('mcpServers'));
  const mcp = await page.evaluate(() => ({ title: document.querySelector('#mcp-title').textContent, cmd: document.querySelector('#mcp-command').textContent, cfg: document.querySelector('#mcp-config').textContent, tabs: Array.from(document.querySelectorAll('[data-mcp-tab]')).map((b) => b.dataset.mcpTab) }));
  check('MCP button opens the onboarding dialog with a real command path', /PhotoStudio|electron|app/i.test(mcp.cmd) && mcp.cfg.includes('"command"') && mcp.tabs.length === 5 && (process.platform === 'win32' ? mcp.cfg.includes('"ELECTRON_RUN_AS_NODE": "1"') && mcp.cfg.includes('mcp-stdio-bridge.js') && mcp.cmd.startsWith('$env:ELECTRON_RUN_AS_NODE = "1"; & ') && mcp.cmd.includes('mcp-stdio-bridge.js') : /--mcp/.test(mcp.cmd)), JSON.stringify(mcp).slice(0, 250));
  await page.click('[data-mcp-tab="codex"]');
  await waitUntil(() => document.querySelector('#mcp-config').textContent.includes('[mcp_servers.photostudio]'));
  const codexMcp = await page.evaluate(() => ({
    label: document.querySelector('#mcp-config-label').textContent,
    cfg: document.querySelector('#mcp-config').textContent
  }));
  check('MCP dialog switches to the Codex TOML config', codexMcp.label.includes('Codex') && codexMcp.cfg.includes('[mcp_servers.photostudio]') && (process.platform !== 'win32' || codexMcp.cfg.includes('[mcp_servers.photostudio.env]')), JSON.stringify(codexMcp).slice(0, 250));
  await page.click('[data-mcp-tab="http"]');
  await waitUntil(() => document.querySelector('#mcp-config').textContent.includes('127.0.0.1:3845/mcp'));
  check('MCP dialog HTTP tab shows the loopback URL and --mcp-http command', await page.evaluate(() => document.querySelector('#mcp-command').textContent.includes('--mcp-http')));
  await page.click('[data-testid="dialog-mcp"] [data-close]');

  // 2. Scene template dialog via the menu command; apply one template.
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('templates-dialog'));
  await waitUntil(() => document.querySelector('#dialog-info').hidden === false && document.querySelectorAll('.tpl-row').length >= 17);
  const tplCount = await page.evaluate(() => document.querySelectorAll('.tpl-row').length);
  const tplIds = await page.evaluate(() => Array.from(document.querySelectorAll('.tpl-row [data-template-id]')).map((button) => button.dataset.templateId));
  check('templates dialog lists built-in and community templates', tplCount >= 17 && ['ecommerce-multi-size', 'community-ecommerce-white-bg', 'community-privacy-redact-all'].every((id) => tplIds.includes(id)), tplCount + ' ' + tplIds.slice(0, 8).join(','));
  await page.click('#dialog-info [data-close]');
  await page.evaluate(() => {
    const D = window.PhotoStudioDebug;
    const c = document.createElement('canvas'); c.width = 300; c.height = 200; const x = c.getContext('2d'); x.fillStyle = '#ffffff'; x.fillRect(0, 0, 300, 200);
    return D.openImageDataUrl(c.toDataURL('image/png'), 'ui-v11-template.png', null);
  });
  await page.waitForTimeout(200);
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('templates-dialog'));
  await waitUntil(() => document.querySelector('#dialog-info').hidden === false && document.querySelectorAll('.tpl-row').length >= 17);
  await page.waitForTimeout(300);
  await page.click('[data-action="tpl-apply"][data-template-id="screenshot-title-bar"]');
  await waitUntil(() => window.PhotoStudioDebug.state.docs.some((d) => d.layers.some((l) => l.text && l.text.text === '操作步骤')));
  const tplApplied = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { n: d.layers.length, text: d.layers.filter((l) => l.type === 'text').map((l) => l.text && l.text.text), shapes: d.layers.filter((l) => l.type === 'shape').length }; });
  check('applying the screenshot-title-bar template adds a shape and a text layer', tplApplied.shapes === 1 && tplApplied.text.includes('操作步骤'), JSON.stringify(tplApplied));

  // 3. Adjustment dialog checkbox creates a non-destructive adjustment layer.
  await page.evaluate(() => { const D = window.PhotoStudioDebug; D.openAdjustDialog('brightness-contrast'); document.getElementById('adjust-as-layer').checked = true; D.state.adjustDialog.params.brightness = -80; D.applyAdjust(); });
  await page.waitForTimeout(200);
  const adjInfo = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); const a = d.layers.find((l) => l.type === 'adjustment'); return a ? { type: a.adjustment.type, brightness: a.adjustment.params.brightness, n: d.layers.length } : null; });
  check('adjustment dialog checkbox creates a real adjustment layer', Boolean(adjInfo) && adjInfo.type === 'brightness-contrast' && adjInfo.brightness === -80, JSON.stringify(adjInfo));
  await page.click('[data-action="edit-adjustment"]');
  await waitUntil(() => document.querySelector('#dialog-adjust').hidden === false && document.querySelector('#adjust-title').textContent.includes('编辑调整图层'));
  check('properties panel can reopen the adjustment layer editor', true);
  await page.click('#dialog-adjust .modal-x');

  // 4. Mask and group buttons.
  await page.evaluate(() => window.PhotoStudioDebug.ai.runTool('set_selection', { shape: 'rect', x: 0, y: 0, width: 100, height: 100 }));
  await page.click('[data-testid="layer-mask"]');
  await page.waitForTimeout(150);
  const hasMask = await page.evaluate(() => Boolean(window.PhotoStudioDebug.activeLayer().mask));
  check('layer mask button adds a mask from the current selection', hasMask);
  await page.click('[data-testid="layer-group"]');
  await page.waitForTimeout(150);
  const groupInfo = await page.evaluate(() => { const D = window.PhotoStudioDebug; const d = D.activeDoc(); return { groups: d.groups.length, rows: document.querySelectorAll('.layer-group-row').length, activeGroup: D.activeLayer().groupId || null }; });
  check('layer group button creates a group and a group header row', groupInfo.groups === 1 && groupInfo.rows === 1 && groupInfo.activeGroup, JSON.stringify(groupInfo));

  // 5. OCR dialog on the Chinese sample.
  const ocrData = 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'tests', 'fixtures', 'ocr_sample_zh.png')).toString('base64');
  await page.evaluate((dataUrl) => window.PhotoStudioDebug.openImageDataUrl(dataUrl, 'ui-v11-ocr.png', null), ocrData);
  await page.waitForTimeout(300);
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('ocr-dialog'));
  await waitUntil(() => document.querySelector('#dialog-ocr').hidden === false);
  await waitUntil(() => document.querySelectorAll('#ocr-lines .ocr-line').length >= 4, null, 60000);
  const ocrRows = await page.evaluate(() => Array.from(document.querySelectorAll('#ocr-lines .ocr-line')).map((r) => r.querySelector('.ocr-line-orig').textContent));
  check('OCR dialog lists recognized Chinese lines with edit inputs', ocrRows.length >= 4 && ocrRows.some((t) => /文字|识别|测试/.test(t)), JSON.stringify(ocrRows).slice(0, 200));
  await page.fill('#ocr-lines .ocr-line .ocr-line-input', '替换成功');
  await page.click('[data-action="ocr-apply"]');
  await waitUntil(() => window.PhotoStudioDebug.activeDoc().layers.some((l) => l.name.startsWith('改字')), null, 30000);
  check('OCR dialog replace button creates a text-patch layer', true);
  await page.click('#dialog-ocr .modal-x');

  // 6. Global health.
  check('no page errors during the v1.1 UI flow', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  check('no console errors during the v1.1 UI flow', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  check('document body has no horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), await page.evaluate(() => document.documentElement.scrollWidth + '>' + window.innerWidth));

  const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
  fs.writeFileSync(path.join(outDir, 'ui-v11-results.json'), JSON.stringify(summary, null, 2));
  console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
  await electronApp.close();
  process.exitCode = summary.failed ? 1 : 0;
} catch (e) {
  console.error('UI E2E THREW', e && e.stack || e);
  try { await electronApp.close(); } catch (_) {}
  process.exitCode = 1;
}
