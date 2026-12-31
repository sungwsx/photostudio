// PhotoStudio 1.3.0 UI E2E — minimal/full workspace + in-app tutorials.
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
  const clean = String(detail).split(root).join('<repo>').split(encodeURI(root)).join('<repo>').slice(0, 500);
  checks.push({ name, ok: Boolean(ok), detail: clean });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-ui-workspace-'));
const env = {
  ...process.env,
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
const externalRequests = [];
page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
page.on('pageerror', (error) => pageErrors.push(String(error)));
page.on('request', (request) => {
  if (/^https?:\/\//i.test(request.url())) externalRequests.push(request.url());
});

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

try {
  await waitUntil(() => window.__photoStudioReady === true, null, 20000);
  await ensureFullViewport(page);

  const modules = await page.evaluate(() => ({
    workspace: Boolean(window.PhotoStudioWorkspaceUI),
    tutorials: Boolean(window.PhotoStudioTutorialsUI),
    tutorialCount: window.PhotoStudioTutorials && window.PhotoStudioTutorials.tutorials.length,
    categoryCount: window.PhotoStudioTutorials && window.PhotoStudioTutorials.categories.length
  }));
  check('workspace and tutorial modules load in the renderer', modules.workspace && modules.tutorials && modules.tutorialCount === 9 && modules.categoryCount === 5, JSON.stringify(modules));

  await page.evaluate(() => window.PhotoStudioWorkspaceUI.setStyle('full'));
  await waitUntil(() => document.querySelector('#app').classList.contains('layout-full'));
  const fullState = await page.evaluate(() => ({
    toolbar: getComputedStyle(document.querySelector('#toolbar')).display,
    menu: getComputedStyle(document.querySelector('#main-menu')).display,
    guide: document.querySelector('#minimal-guide').hidden,
    mainSwitchButtons: document.querySelectorAll('#layout-switch .layout-switch-btn').length,
    compactSwitchButtons: document.querySelectorAll('#layout-switch-compact .layout-switch-btn').length
  }));
  check('full mode keeps the complete toolbar, menus and panel layout', fullState.toolbar !== 'none' && fullState.menu !== 'none' && fullState.guide === true && fullState.mainSwitchButtons === 2 && fullState.compactSwitchButtons === 2, JSON.stringify(fullState));

  await page.click('[data-testid="layout-minimal-btn"]');
  await waitUntil(() => document.querySelector('#app').classList.contains('layout-minimal'));
  const minimalState = await page.evaluate(() => {
    const panel = document.querySelector('#right-panel').getBoundingClientRect();
    const ai = document.querySelector('#ai-panel');
    const guide = document.querySelector('#minimal-guide');
    return {
      toolbar: getComputedStyle(document.querySelector('#toolbar')).display,
      menu: getComputedStyle(document.querySelector('#main-menu')).display,
      aiVisible: Boolean(ai && ai.offsetParent),
      guideVisible: Boolean(guide && !guide.hidden && guide.offsetParent),
      panelWidth: Math.round(panel.width),
      promptChips: document.querySelectorAll('[data-minimal-prompt]').length,
      tutorialEntry: Boolean(document.querySelector('#minimal-guide [data-testid="minimal-tutorials"]')),
      stored: localStorage.getItem('photostudio.layoutStyle')
    };
  });
  check('minimal mode hides Photoshop-style chrome and makes the AI panel primary', minimalState.toolbar === 'none' && minimalState.menu === 'none' && minimalState.aiVisible && minimalState.guideVisible && minimalState.panelWidth >= 300, JSON.stringify(minimalState));
  check('minimal mode exposes natural-language starter prompts, a tutorial entry and persists the choice', minimalState.promptChips >= 4 && minimalState.tutorialEntry && minimalState.stored === 'minimal', JSON.stringify(minimalState));

  const beforeMessages = await page.locator('#ai-chat-log .ai-msg').count();
  const promptText = await page.locator('[data-minimal-prompt]').first().getAttribute('data-minimal-prompt');
  await page.locator('[data-minimal-prompt]').first().click();
  const afterMessages = await page.locator('#ai-chat-log .ai-msg').count();
  const inputValue = await page.locator('#ai-input').inputValue();
  check('starter prompt fills the AI input without sending automatically', inputValue === promptText && afterMessages === beforeMessages, JSON.stringify({ promptText, inputValue, beforeMessages, afterMessages }));

  await page.click('#minimal-guide [data-testid="minimal-tutorials"]');
  await waitUntil(() => document.querySelector('#dialog-tutorials').hidden === false);
  check('minimal guide opens the tutorial reader without leaving the workspace', await page.evaluate(() => document.querySelector('#app').classList.contains('layout-minimal') && document.querySelector('#tutorials-title').textContent.includes('摄影教程') && document.querySelector('#dialog-tutorials').contains(document.activeElement)));
  await page.click('#dialog-tutorials [data-close]');
  await waitUntil(() => document.querySelector('#dialog-tutorials').hidden === true);
  await page.waitForTimeout(30);
  const minimalFocusReturned = await page.evaluate(() => document.activeElement && document.activeElement.dataset.testid === 'minimal-tutorials');

  await page.click('[data-testid="layout-full-btn"]');
  await waitUntil(() => document.querySelector('#app').classList.contains('layout-full'));
  const restored = await page.evaluate(() => ({
    toolbar: getComputedStyle(document.querySelector('#toolbar')).display,
    guide: document.querySelector('#minimal-guide').hidden,
    stored: localStorage.getItem('photostudio.layoutStyle')
  }));
  check('full mode restores the complete interface and dialog focus', restored.toolbar !== 'none' && restored.guide === true && restored.stored === 'full' && minimalFocusReturned, JSON.stringify({ ...restored, minimalFocusReturned }));

  await page.click('[data-testid="tutorials-open"]');
  await waitUntil(() => document.querySelector('#dialog-tutorials').hidden === false);
  const tutorialState = await page.evaluate(() => ({
    title: document.querySelector('#tutorials-title').textContent,
    count: document.querySelectorAll('.tutorial-item').length,
    cats: document.querySelectorAll('.tutorial-cat').length,
    heading: document.querySelector('.tutorial-article-head h2')?.textContent || '',
    practice: document.querySelectorAll('.tutorial-practice-steps li').length,
    refs: document.querySelectorAll('.tutorial-references li').length,
    externalAnchors: document.querySelectorAll('#dialog-tutorials a[href^="http"]').length,
    url: location.href
  }));
  check('tutorials button opens the in-app reader with all curated lessons', tutorialState.title.includes('摄影教程') && tutorialState.count === 9 && tutorialState.cats === 6, JSON.stringify(tutorialState));
  check('tutorial content is substantive and stays inside the app', tutorialState.heading.length >= 8 && tutorialState.practice >= 2 && tutorialState.refs >= 2 && tutorialState.externalAnchors === 0 && tutorialState.url.startsWith('file:'), JSON.stringify(tutorialState));

  const boundsBefore = await electronApp.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const bounds = win.getBounds();
    win.setSize(1040, 615);
    return bounds;
  });
  await setE2EViewport(page, 1040, 615);
  const compactTutorials = await page.evaluate(() => {
    const dialog = document.querySelector('#dialog-tutorials .modal').getBoundingClientRect();
    const side = document.querySelector('.tutorials-side').getBoundingClientRect();
    const content = document.querySelector('#tutorials-content').getBoundingClientRect();
    return {
      dialogFits: dialog.left >= 0 && dialog.top >= 0 && dialog.right <= window.innerWidth + 0.5 && dialog.bottom <= window.innerHeight + 0.5,
      sideVisible: side.width >= 220 && side.height >= 300,
      contentVisible: content.width >= 400 && content.height >= 300,
      noPageOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1
    };
  });
  check('tutorial reader fits the 1040x615 compact window without overflow', compactTutorials.dialogFits && compactTutorials.sideVisible && compactTutorials.contentVisible && compactTutorials.noPageOverflow, JSON.stringify(compactTutorials));
  await electronApp.evaluate(({ BrowserWindow }, bounds) => { BrowserWindow.getAllWindows()[0].setBounds(bounds); }, boundsBefore);
  await setE2EViewport(page, 1440, 900);

  const firstHeading = tutorialState.heading;
  await page.click('[data-tutorial-cat="composition"]');
  await page.waitForTimeout(80);
  const compositionFilter = await page.evaluate(() => ({
    count: document.querySelectorAll('.tutorial-item').length,
    activeCategory: document.querySelector('.tutorial-cat.active')?.dataset.tutorialCat || '',
    pressed: document.querySelector('.tutorial-cat.active')?.getAttribute('aria-pressed') || '',
    categoryFocused: document.activeElement === document.querySelector('.tutorial-cat.active')
  }));
  check('tutorial category filter narrows the list and keeps keyboard focus', compositionFilter.count === 1 && compositionFilter.activeCategory === 'composition' && compositionFilter.pressed === 'true' && compositionFilter.categoryFocused, JSON.stringify(compositionFilter));

  await page.locator('.tutorial-item').first().click();
  await waitUntil((heading) => document.querySelector('.tutorial-article-head h2')?.textContent !== heading, firstHeading);
  const filteredSelection = await page.evaluate(() => ({
    heading: document.querySelector('.tutorial-article-head h2')?.textContent || '',
    count: document.querySelectorAll('.tutorial-item').length,
    activeCategory: document.querySelector('.tutorial-cat.active')?.dataset.tutorialCat || '',
    current: document.querySelector('.tutorial-item.active')?.getAttribute('aria-current') || '',
    itemFocused: document.activeElement === document.querySelector('.tutorial-item.active')
  }));
  check('selecting a filtered tutorial updates the reader without resetting the category', filteredSelection.heading && filteredSelection.heading !== firstHeading && filteredSelection.count === 1 && filteredSelection.activeCategory === 'composition' && filteredSelection.current === 'true' && filteredSelection.itemFocused, JSON.stringify({ firstHeading, ...filteredSelection }));

  await page.fill('[data-testid="tutorials-search"]', '白平衡');
  await page.waitForTimeout(60);
  const searchEmpty = await page.evaluate(() => ({
    count: document.querySelectorAll('.tutorial-item').length,
    activeCategory: document.querySelector('.tutorial-cat.active')?.dataset.tutorialCat || '',
    emptyList: document.querySelector('#tutorials-list .tutorial-empty')?.textContent || '',
    emptyReader: document.querySelector('#tutorials-content .tutorial-empty')?.textContent || '',
    searchFocused: document.activeElement?.id === 'tutorials-search'
  }));
  check('tutorial search combines with the active category and explains an empty result', searchEmpty.count === 0 && searchEmpty.activeCategory === 'composition' && searchEmpty.emptyList.includes('白平衡') && searchEmpty.emptyReader.includes('当前分类没有匹配') && searchEmpty.searchFocused, JSON.stringify(searchEmpty));

  await page.click('[data-tutorial-cat="all"]');
  await page.waitForTimeout(60);
  const allSearch = await page.evaluate(() => ({
    count: document.querySelectorAll('.tutorial-item').length,
    heading: document.querySelector('.tutorial-article-head h2')?.textContent || '',
    query: document.querySelector('#tutorials-search').value
  }));
  await page.fill('[data-testid="tutorials-search"]', '三分法');
  await page.waitForTimeout(60);
  const preciseSearch = await page.evaluate(() => ({
    count: document.querySelectorAll('.tutorial-item').length,
    heading: document.querySelector('.tutorial-article-head h2')?.textContent || '',
    searchFocused: document.activeElement?.id === 'tutorials-search',
    liveStatus: document.querySelector('#tutorials-status')?.textContent || ''
  }));
  await page.fill('[data-testid="tutorials-search"]', '');
  await page.waitForTimeout(60);
  const clearedSearch = await page.evaluate(() => ({
    count: document.querySelectorAll('.tutorial-item').length,
    query: document.querySelector('#tutorials-search').value,
    searchFocused: document.activeElement?.id === 'tutorials-search'
  }));
  check('tutorial search covers lesson text, keeps input focus and clears back to all lessons', allSearch.count === 2 && allSearch.heading.includes('白平衡') && allSearch.query === '白平衡' && preciseSearch.count === 1 && preciseSearch.heading.includes('构图') && preciseSearch.searchFocused && preciseSearch.liveStatus.includes('找到 1 篇') && clearedSearch.count === 9 && clearedSearch.query === '' && clearedSearch.searchFocused, JSON.stringify({ allSearch, preciseSearch, clearedSearch }));

  const maliciousQuery = '<img src=x onerror="window.__tutorialXss=1">';
  await page.fill('[data-testid="tutorials-search"]', maliciousQuery);
  await page.waitForTimeout(60);
  const safeSearch = await page.evaluate((query) => {
    const search = document.querySelector('#tutorials-search');
    const reader = document.querySelector('#tutorials-content');
    const stateBefore = window.PhotoStudioTutorialsUI.state().query;
    search.focus();
    search.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
      isComposing: true
    }));
    return {
      query,
      hasInjectedElement: Boolean(document.querySelector('#dialog-tutorials img, #dialog-tutorials script')),
      xssFlag: window.__tutorialXss,
      emptyListText: document.querySelector('#tutorials-list .tutorial-empty')?.textContent || '',
      readerLabel: reader.getAttribute('aria-label') || '',
      readerLabelledBy: reader.getAttribute('aria-labelledby'),
      stateBefore,
      stateAfterComposingEscape: window.PhotoStudioTutorialsUI.state().query,
      dialogOpen: document.querySelector('#dialog-tutorials').hidden === false
    };
  }, maliciousQuery);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  const afterSearchEscape = await page.evaluate(() => {
    const reader = document.querySelector('#tutorials-content');
    const labelledBy = reader.getAttribute('aria-labelledby');
    return {
      query: document.querySelector('#tutorials-search').value,
      count: document.querySelectorAll('.tutorial-item').length,
      dialogOpen: document.querySelector('#dialog-tutorials').hidden === false,
      readerLabel: reader.getAttribute('aria-label'),
      labelledBy,
      headingExists: Boolean(labelledBy && document.getElementById(labelledBy)),
      searchFocused: document.activeElement?.id === 'tutorials-search'
    };
  });
  check('tutorial search escapes hostile input, respects IME composition and clears before closing', safeSearch.hasInjectedElement === false && safeSearch.xssFlag === undefined && safeSearch.emptyListText.includes(maliciousQuery) && safeSearch.readerLabel === '教程搜索结果' && safeSearch.readerLabelledBy === null && safeSearch.stateBefore === maliciousQuery && safeSearch.stateAfterComposingEscape === maliciousQuery && safeSearch.dialogOpen && afterSearchEscape.query === '' && afterSearchEscape.count === 9 && afterSearchEscape.dialogOpen && afterSearchEscape.readerLabel === null && afterSearchEscape.labelledBy === 'tutorial-current-title' && afterSearchEscape.headingExists && afterSearchEscape.searchFocused, JSON.stringify({ safeSearch, afterSearchEscape }));

  const focusTrapStart = await page.evaluate(() => {
    const dialog = document.querySelector('#dialog-tutorials');
    const focusable = Array.from(dialog.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((element) => element.getClientRects().length > 0 && !element.hidden);
    focusable[focusable.length - 1].focus();
    return {
      count: focusable.length,
      lastFocused: document.activeElement === focusable[focusable.length - 1]
    };
  });
  await page.keyboard.press('Tab');
  const wrappedForward = await page.evaluate(() => {
    const dialog = document.querySelector('#dialog-tutorials');
    const focusable = Array.from(dialog.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((element) => element.getClientRects().length > 0 && !element.hidden);
    return document.activeElement === focusable[0];
  });
  await page.evaluate(() => {
    const dialog = document.querySelector('#dialog-tutorials');
    const focusable = Array.from(dialog.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((element) => element.getClientRects().length > 0 && !element.hidden);
    focusable[0].focus();
  });
  await page.keyboard.press('Shift+Tab');
  const wrappedBackward = await page.evaluate(() => {
    const dialog = document.querySelector('#dialog-tutorials');
    const focusable = Array.from(dialog.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((element) => element.getClientRects().length > 0 && !element.hidden);
    return document.activeElement === focusable[focusable.length - 1];
  });
  check('tutorial dialog traps Tab focus in both directions without targeting SVG links', focusTrapStart.count >= 4 && focusTrapStart.lastFocused && wrappedForward && wrappedBackward, JSON.stringify({ focusTrapStart, wrappedForward, wrappedBackward }));

  await page.click('#dialog-tutorials [data-close]');
  await waitUntil(() => document.querySelector('#dialog-tutorials').hidden === true);
  await page.waitForTimeout(30);
  check('tutorial dialog closes cleanly and returns focus to its trigger', await page.evaluate(() => window.PhotoStudioDebug.state.modal === null && document.activeElement && document.activeElement.id === 'btn-tutorials'));
  check('renderer makes no external network requests in these flows', externalRequests.length === 0, externalRequests.slice(0, 3).join(' | '));
  check('no page errors during the workspace/tutorial flow', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  check('no console errors during the workspace/tutorial flow', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  check('document has no horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), await page.evaluate(() => document.documentElement.scrollWidth + '>' + window.innerWidth));

  const summary = {
    at: new Date().toISOString(),
    passed: checks.filter((item) => item.ok).length,
    failed: checks.filter((item) => !item.ok).length,
    total: checks.length,
    checks
  };
  fs.writeFileSync(path.join(outDir, 'ui-workspace-tutorials-results.json'), JSON.stringify(summary, null, 2));
  console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
  await page.evaluate(() => localStorage.removeItem('photostudio.layoutStyle'));
  await page.waitForTimeout(150);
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
