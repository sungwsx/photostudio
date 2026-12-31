// PhotoStudio 1.3.0 UI E2E — interface styles: minimal (AI natural language) / full.
// Runs offline (Magpie unreachable) so the minimal layout is verified to work without the model gateway.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ensureFullViewport, setE2EViewport } from './e2e-window.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const { _electron: electron } = require('playwright');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });

const checks = [];
function check(name, ok, detail = '') {
  const clean = String(detail).split(root).join('<repo>').slice(0, 500);
  checks.push({ name, ok: Boolean(ok), detail: clean });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-ui-modes-'));
const env = {
  ...process.env,
  PHOTOSTUDIO_AI_BASE_URL: 'http://127.0.0.1:9/v1',
  PHOTOSTUDIO_USER_DATA_DIR: tempUserData,
  PHOTOSTUDIO_UPDATE_DISABLE: '1'
};
delete env.ELECTRON_RUN_AS_NODE;
const electronPath = require('electron');
const electronApp = await electron.launch({
  executablePath: electronPath,
  args: process.platform === 'linux' ? [appDir, '--no-sandbox'] : [appDir],
  cwd: appDir,
  env
});
const page = await electronApp.firstWindow();
const consoleErrors = [];
const pageErrors = [];
const requests = [];
page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
page.on('pageerror', (error) => pageErrors.push(String(error)));
page.on('request', (request) => requests.push(request.url()));

async function waitUntil(fn, arg = null, timeout = 30000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeout) {
    try {
      if (await page.evaluate(fn, arg)) return true;
    } catch (error) {
      last = error;
    }
    await page.waitForTimeout(100);
  }
  throw last || new Error('waitUntil timeout');
}
const gsExpr = `(id) => { const el = document.getElementById(id); return el ? getComputedStyle(el).display : 'missing'; }`;

try {
  await waitUntil(() => window.__photoStudioReady === true, null, 20000);
  await ensureFullViewport(page);

  // Start from a clean preference so the default (full) layout is exercised.
  await page.evaluate(() => { try { localStorage.removeItem('photostudio.layoutStyle'); } catch (_) {} });
  await page.reload();
  await waitUntil(() => window.__photoStudioReady === true, null, 20000);
  await ensureFullViewport(page);
  await page.waitForTimeout(200);

  /* ---------- 1. default: full layout, unchanged ---------- */
  const full = await page.evaluate((gsSrc) => {
    const gs = eval(gsSrc);
    const app = document.getElementById('app');
    return {
      cls: app.className,
      style: window.PhotoStudioWorkspaceUI && window.PhotoStudioWorkspaceUI.getStyle(),
      toolbar: gs('toolbar'), optionsbar: gs('optionsbar'), statusbar: gs('statusbar'),
      switchVisible: Boolean(document.getElementById('layout-switch') && document.getElementById('layout-switch').offsetParent),
      switchButtons: document.querySelectorAll('#layout-switch .layout-switch-btn').length,
      minimalPressed: document.querySelector('#layout-switch [data-layout-style="minimal"]').getAttribute('aria-pressed'),
      fullPressed: document.querySelector('#layout-switch [data-layout-style="full"]').getAttribute('aria-pressed'),
      actionsVisible: Boolean(document.getElementById('minimal-actions') && document.getElementById('minimal-actions').offsetParent),
      guideVisible: Boolean(document.getElementById('minimal-guide') && !document.getElementById('minimal-guide').hidden && document.getElementById('minimal-guide').offsetParent),
      compactSwitchVisible: Boolean(document.getElementById('layout-switch-compact') && document.getElementById('layout-switch-compact').offsetParent),
      aiHidden: document.getElementById('ai-panel').hidden,
      stored: localStorage.getItem('photostudio.layoutStyle'),
      docName: window.PhotoStudioDebug.activeDoc().name
    };
  }, gsExpr);
  check('default layout is full and the complete editor is visible', full.cls.includes('layout-full') && full.style === 'full' && full.toolbar === 'flex' && full.optionsbar === 'flex' && full.statusbar === 'flex' && full.actionsVisible === false && full.guideVisible === false && full.aiHidden === true, JSON.stringify(full));
  check('menubar shows a visible 极简 / 全功能 style switch (defaults to 全功能)', full.switchVisible && full.switchButtons === 2 && full.minimalPressed === 'false' && full.fullPressed === 'true' && full.compactSwitchVisible === false, JSON.stringify({ sw: full.switchVisible, n: full.switchButtons, m: full.minimalPressed, f: full.fullPressed }));

  /* ---------- 2. switch to minimal at 1440 ---------- */
  await page.click('[data-testid="layout-minimal-btn"]');
  await waitUntil(() => document.getElementById('app').classList.contains('layout-minimal'));
  await page.waitForTimeout(350);
  const minimal = await page.evaluate((gsSrc) => {
    const gs = eval(gsSrc);
    const visible = (id) => { const el = document.getElementById(id); return Boolean(el && el.offsetParent); };
    const rect = (id) => { const el = document.getElementById(id); const r = el && el.getBoundingClientRect(); return r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null; };
    const d = window.PhotoStudioDebug.activeDoc();
    return {
      cls: document.getElementById('app').className,
      menubar: gs('menubar'), toolbar: gs('toolbar'), optionsbar: gs('optionsbar'), statusbar: gs('statusbar'),
      rightTabs: gs('right-tabs'), compactRail: gs('compact-rail'), panelStack: gs('panel-stack'), quickActions: gs('quick-actions'),
      docTabs: gs('doc-tabs'),
      actionsVisible: visible('minimal-actions'),
      actionButtons: ['minimal-open', 'minimal-new', 'minimal-export', 'minimal-undo', 'minimal-redo'].filter((id) => Boolean(document.querySelector('[data-testid="' + id + '"]'))),
      aiVisible: visible('ai-panel'), aiRect: rect('ai-panel'),
      stageRect: rect('stage-area'),
      guideVisible: visible('minimal-guide'),
      promptChips: document.querySelectorAll('[data-minimal-prompt]').length,
      localChips: document.querySelectorAll('[data-local-prompt]').length,
      stored: localStorage.getItem('photostudio.layoutStyle'),
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      docName: d.name, docs: window.PhotoStudioDebug.state.docs.length
    };
  }, gsExpr);
  check('minimal layout hides the pro controls (toolbar, options bar, panels, status bar)', minimal.cls.includes('layout-minimal') && minimal.toolbar === 'none' && minimal.optionsbar === 'none' && minimal.statusbar === 'none' && minimal.rightTabs === 'none' && minimal.compactRail === 'none' && minimal.panelStack === 'none' && minimal.quickActions === 'none' && minimal.docTabs === 'flex', JSON.stringify(minimal).slice(0, 400));
  check('minimal layout keeps the canvas + a docked AI conversation panel', minimal.aiVisible && minimal.aiRect && minimal.aiRect[2] >= 320 && minimal.stageRect && minimal.stageRect[2] >= 400 && minimal.menubar === 'flex' && minimal.guideVisible, JSON.stringify({ ai: minimal.aiRect, stage: minimal.stageRect }));
  check('minimal layout exposes the minimal actions (open/new/export/undo/redo)', minimal.actionsVisible && minimal.actionButtons.length === 5, JSON.stringify(minimal.actionButtons));
  check('minimal guide lists natural-language prompts and offline local quick-adjust chips', minimal.promptChips >= 5 && minimal.localChips >= 8, JSON.stringify({ prompt: minimal.promptChips, local: minimal.localChips }));
  check('switching to minimal persists the choice and keeps the open document', minimal.stored === 'minimal' && minimal.docName === full.docName && minimal.docs === 1 && minimal.overflow === false, JSON.stringify({ stored: minimal.stored, doc: minimal.docName }));

  const guideBefore = await page.evaluate(() => ({
    chatHeight: Math.round(document.getElementById('ai-chat-log').getBoundingClientRect().height),
    guideHeight: Math.round(document.getElementById('minimal-guide').getBoundingClientRect().height),
    expanded: document.querySelector('[data-minimal-guide-toggle]').getAttribute('aria-expanded')
  }));
  await page.click('[data-minimal-guide-toggle]');
  await page.waitForTimeout(100);
  const guideCollapsed = await page.evaluate(() => ({
    chatHeight: Math.round(document.getElementById('ai-chat-log').getBoundingClientRect().height),
    guideHeight: Math.round(document.getElementById('minimal-guide').getBoundingClientRect().height),
    expanded: document.querySelector('[data-minimal-guide-toggle]').getAttribute('aria-expanded'),
    bodyHidden: document.getElementById('minimal-guide-body').hidden
  }));
  await page.click('[data-minimal-guide-toggle]');
  await page.waitForTimeout(100);
  check('the minimal guide collapses and expands, freeing the chat area', guideBefore.expanded === 'true' && guideCollapsed.expanded === 'false' && guideCollapsed.bodyHidden && guideCollapsed.guideHeight < guideBefore.guideHeight && guideCollapsed.chatHeight > guideBefore.chatHeight, JSON.stringify({ guideBefore, guideCollapsed }));
  await page.screenshot({ path: path.join(outDir, 'ui_modes_minimal_1440.png') });

  /* ---------- 3. offline local quick-adjust chip + undo ---------- */
  const beforeChip = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { idx: d.historyIndex, label: d.history[d.historyIndex] ? d.history[d.historyIndex].label : '' }; });
  await page.locator('[data-local-prompt]', { hasText: '黑白' }).click();
  await page.waitForTimeout(250);
  const afterChip = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { idx: d.historyIndex, label: d.history[d.historyIndex] ? d.history[d.historyIndex].label : '' }; });
  check('a local quick-adjust chip edits the document through the offline rule parser (no Magpie)', afterChip.idx === beforeChip.idx + 1 && /文字指令/.test(afterChip.label) && afterChip.label !== beforeChip.label, JSON.stringify({ before: beforeChip.label, after: afterChip.label }));
  await page.click('[data-testid="minimal-undo"]');
  await page.waitForTimeout(200);
  const afterUndo = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { idx: d.historyIndex, label: d.history[d.historyIndex] ? d.history[d.historyIndex].label : '' }; });
  check('the minimal undo action reverts the local edit', afterUndo.idx === beforeChip.idx, JSON.stringify(afterUndo));

  /* ---------- 4. minimal "new" action opens the new-document dialog ---------- */
  await page.click('[data-testid="minimal-new"]');
  await page.waitForTimeout(250);
  const newDialog = await page.evaluate(() => {
    const el = document.getElementById('dialog-new');
    const r = el.getBoundingClientRect();
    return { open: !el.hidden, dialogVisible: getComputedStyle(el).display !== 'none' && r.width > 100 && r.height > 60 };
  });
  check('minimal "新建" opens the new-document dialog', newDialog.open && newDialog.dialogVisible, JSON.stringify(newDialog));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  const dialogClosed = await page.evaluate(() => document.getElementById('dialog-new').hidden);
  check('Esc closes the dialog and returns to the minimal canvas', dialogClosed === true);

  /* ---------- 5. switch back to full restores the editor and the AI panel state ---------- */
  await page.click('[data-testid="layout-full-btn"]');
  await waitUntil(() => document.getElementById('app').classList.contains('layout-full'));
  await page.waitForTimeout(300);
  const backFull = await page.evaluate((gsSrc) => {
    const gs = eval(gsSrc);
    return {
      cls: document.getElementById('app').className,
      toolbar: gs('toolbar'), optionsbar: gs('optionsbar'), statusbar: gs('statusbar'),
      actionsVisible: Boolean(document.getElementById('minimal-actions') && document.getElementById('minimal-actions').offsetParent),
      guideVisible: Boolean(document.getElementById('minimal-guide') && !document.getElementById('minimal-guide').hidden && document.getElementById('minimal-guide').offsetParent),
      aiHidden: document.getElementById('ai-panel').hidden,
      stored: localStorage.getItem('photostudio.layoutStyle')
    };
  }, gsExpr);
  check('switching back to full restores toolbar/options/status bar and the AI panel', backFull.cls.includes('layout-full') && backFull.toolbar === 'flex' && backFull.optionsbar === 'flex' && backFull.statusbar === 'flex' && backFull.actionsVisible === false && backFull.guideVisible === false && backFull.aiHidden === true && backFull.stored === 'full', JSON.stringify(backFull));

  /* ---------- 6. persistence across reload ---------- */
  await page.click('[data-testid="layout-minimal-btn"]');
  await waitUntil(() => document.getElementById('app').classList.contains('layout-minimal'));
  await page.waitForTimeout(200);
  await page.reload();
  await waitUntil(() => window.__photoStudioReady === true, null, 20000);
  await ensureFullViewport(page);
  const reloaded = await page.evaluate((gsSrc) => {
    const gs = eval(gsSrc);
    return {
      cls: document.getElementById('app').className,
      stored: localStorage.getItem('photostudio.layoutStyle'),
      aiVisible: Boolean(document.getElementById('ai-panel').offsetParent),
      toolbar: gs('toolbar'),
      guideVisible: Boolean(document.getElementById('minimal-guide') && !document.getElementById('minimal-guide').hidden && document.getElementById('minimal-guide').offsetParent),
      minimalPressed: document.querySelector('#layout-switch [data-layout-style="minimal"]').getAttribute('aria-pressed')
    };
  }, gsExpr);
  check('the minimal preference survives an app reload and reopens the AI conversation dock', reloaded.cls.includes('layout-minimal') && reloaded.stored === 'minimal' && reloaded.aiVisible && reloaded.toolbar === 'none' && reloaded.guideVisible && reloaded.minimalPressed === 'true', JSON.stringify(reloaded));

  /* ---------- 7. 1040×615 compact width: switch entry + docked AI panel usable ---------- */
  await electronApp.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setMinimumSize(800, 500); w.setContentSize(1040, 615); });
  await setE2EViewport(page, 1040, 615);
  const minimal1040 = await page.evaluate((gsSrc) => {
    const gs = eval(gsSrc);
    const rect = (id) => { const el = document.getElementById(id); const r = el && el.getBoundingClientRect(); return r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null; };
    return {
      compact: window.PhotoStudioDebug.state.compact,
      width: window.innerWidth,
      menubar: gs('menubar'),
      switchVisible: Boolean(document.getElementById('layout-switch') && document.getElementById('layout-switch').offsetParent),
      switchRect: rect('layout-switch'),
      aiVisible: Boolean(document.getElementById('ai-panel') && document.getElementById('ai-panel').offsetParent),
      aiRect: rect('ai-panel'),
      chatRect: rect('ai-chat-log'),
      guideRect: rect('minimal-guide'),
      stageRect: rect('stage-area'),
      toolbar: gs('toolbar'),
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1
    };
  }, gsExpr);
  check('1040×615 minimal: top bar keeps the style switch visible and the AI panel stays docked', minimal1040.compact === true && minimal1040.menubar === 'flex' && minimal1040.switchVisible && minimal1040.switchRect && minimal1040.switchRect[2] > 40 && minimal1040.aiVisible && minimal1040.aiRect && minimal1040.aiRect[2] >= 300 && minimal1040.stageRect && minimal1040.stageRect[2] >= 300 && minimal1040.toolbar === 'none' && minimal1040.overflow === false, JSON.stringify(minimal1040));
  check('1040×615 minimal keeps a readable AI conversation area beside the guide', minimal1040.chatRect && minimal1040.chatRect[3] >= 96 && minimal1040.guideRect && minimal1040.guideRect[3] <= 132, JSON.stringify({ chat: minimal1040.chatRect, guide: minimal1040.guideRect }));
  await page.screenshot({ path: path.join(outDir, 'ui_modes_minimal_1040.png') });

  // Back to full at 1040: compact layout exposes its own switch in the document-tab bar.
  await page.click('[data-testid="layout-full-btn"]');
  await waitUntil(() => document.getElementById('app').classList.contains('layout-full'));
  await page.waitForTimeout(400);
  const full1040 = await page.evaluate((gsSrc) => {
    const gs = eval(gsSrc);
    const rect = (id) => { const el = document.getElementById(id); const r = el && el.getBoundingClientRect(); return r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null; };
    return {
      cls: document.getElementById('app').className,
      toolbar: gs('toolbar'),
      compactSwitchVisible: Boolean(document.getElementById('layout-switch-compact') && document.getElementById('layout-switch-compact').offsetParent),
      compactSwitchRect: rect('layout-switch-compact'),
      aiHidden: document.getElementById('ai-panel').hidden,
      stored: localStorage.getItem('photostudio.layoutStyle'),
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1
    };
  }, gsExpr);
  check('1040×615 full: the compact editor is intact and exposes the style switch in the tab bar', full1040.cls.includes('layout-full') && full1040.toolbar === 'flex' && full1040.compactSwitchVisible && full1040.compactSwitchRect && full1040.compactSwitchRect[2] > 40 && full1040.aiHidden === true && full1040.stored === 'full' && full1040.overflow === false, JSON.stringify(full1040));
  await page.screenshot({ path: path.join(outDir, 'ui_modes_full_1040.png') });

  await page.click('[data-testid="layout-minimal-btn-compact"]');
  await waitUntil(() => document.getElementById('app').classList.contains('layout-minimal'));
  await page.waitForTimeout(300);
  const compactSwitchMinimal = await page.evaluate((gsSrc) => {
    const gs = eval(gsSrc);
    return { cls: document.getElementById('app').className, menubar: gs('menubar'), aiVisible: Boolean(document.getElementById('ai-panel') && document.getElementById('ai-panel').offsetParent), stored: localStorage.getItem('photostudio.layoutStyle') };
  }, gsExpr);
  check('the compact switch in the tab bar also enters minimal mode', compactSwitchMinimal.cls.includes('layout-minimal') && compactSwitchMinimal.menubar === 'flex' && compactSwitchMinimal.aiVisible && compactSwitchMinimal.stored === 'minimal', JSON.stringify(compactSwitchMinimal));

  /* ---------- 8. view menu entries + cleanup ---------- */
  const menuWired = await page.evaluate(() => {
    window.PhotoStudioDebug.dispatchCommand('layout-full');
    return window.PhotoStudioWorkspaceUI.getStyle();
  });
  await page.waitForTimeout(200);
  check('the 视图 menu commands layout-full / layout-minimal switch the style', menuWired === 'full' && await page.evaluate(() => document.getElementById('app').classList.contains('layout-full') && localStorage.getItem('photostudio.layoutStyle') === 'full'));

  const aiModeState = await page.evaluate(() => {
    const D = window.PhotoStudioDebug;
    D.ai.openPanel(true);
    D.ai.setExpanded(true);
    window.PhotoStudioWorkspaceUI.setStyle('minimal');
    const inMinimal = {
      open: D.ai.state.open,
      expanded: D.ai.state.expanded,
      visible: Boolean(document.getElementById('ai-panel').offsetParent)
    };
    D.ai.openPanel(false);
    const closeBlocked = {
      open: D.ai.state.open,
      hidden: document.getElementById('ai-panel').hidden,
      visible: Boolean(document.getElementById('ai-panel').offsetParent)
    };
    window.PhotoStudioWorkspaceUI.setStyle('full');
    const restored = { open: D.ai.state.open, expanded: D.ai.state.expanded };
    D.ai.setExpanded(false);
    D.ai.openPanel(false);
    return { inMinimal, closeBlocked, restored, finalOpen: D.ai.state.open };
  });
  check('minimal mode preserves and restores the prior AI panel open / expanded state', aiModeState.inMinimal.open && aiModeState.inMinimal.expanded === false && aiModeState.inMinimal.visible && aiModeState.restored.open && aiModeState.restored.expanded && aiModeState.finalOpen === false, JSON.stringify(aiModeState));
  check('minimal mode keeps the AI dock visible when close is requested', aiModeState.closeBlocked.open && aiModeState.closeBlocked.hidden === false && aiModeState.closeBlocked.visible, JSON.stringify(aiModeState.closeBlocked));
  // Leave the user's real preference untouched (restore full default).
  await page.evaluate(() => { try { localStorage.removeItem('photostudio.layoutStyle'); } catch (_) {} });

  /* ---------- 9. global health ---------- */
  const externalRequests = requests.filter((u) => /^https?:/i.test(u) && !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(u));
  check('no external network requests (offline renderer)', externalRequests.length === 0, externalRequests.join(', '));
  check('no console errors during the interface-style flow', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  check('no uncaught page errors during the interface-style flow', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  check('document has no horizontal overflow at the end', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));

  const summary = {
    at: new Date().toISOString(),
    passed: checks.filter((item) => item.ok).length,
    failed: checks.filter((item) => !item.ok).length,
    total: checks.length,
    checks
  };
  fs.writeFileSync(path.join(outDir, 'ui-modes-results.json'), JSON.stringify(summary, null, 2));
  console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
  await electronApp.close();
  try { fs.rmSync(tempUserData, { recursive: true, force: true }); } catch (_) {}
  process.exitCode = summary.failed ? 1 : 0;
} catch (error) {
  console.error('UI E2E THREW', error && error.stack || error);
  try { await page.evaluate(() => localStorage.removeItem('photostudio.layoutStyle')); } catch (_) {}
  try { await electronApp.close(); } catch (_) {}
  try { fs.rmSync(tempUserData, { recursive: true, force: true }); } catch (_) {}
  process.exitCode = 1;
}
