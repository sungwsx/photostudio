// PhotoStudio — 滤镜库 E2E (real Electron window via Playwright).
// Covers: 滤镜 menu → 滤镜库 dialog, thumbnails/categories, live preview, intensity,
// cancel restores, apply to layer / all layers + undo, non-destructive filter adjustment
// layer + edit + undo, AI tools (list_filters / apply_filter) and MCP tools
// (photo_list_filters / photo_apply_filter), plus imported .cube LUTs (1D/3D):
// library import/reject/remove, gallery tab + thumbnails, live preview, filter adjustment
// layer + edit + undo, AI apply_filter (name + lut_path), MCP (id + lut_path).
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
const outDir = path.join(root, 'tests', 'out', 'filters');
fs.mkdirSync(outDir, { recursive: true });
const checks = [];
function check(name, ok, detail = '') {
  const clean = String(detail).split(root).join('<repo>').replace(/\/Users\/[^\s"'\]]+/g, '<home>').replace(/(?:\/private)?\/(?:var\/folders|tmp)\/[^\s"'\]]+/g, '<tmp>').slice(0, 500);
  checks.push({ name, ok: Boolean(ok), detail: clean });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-e2e-filters-'));
const env = { ...process.env, PHOTOSTUDIO_USER_DATA_DIR: tempUserData, PHOTOSTUDIO_DISABLE_AUTOSAVE: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const electronPath = require('electron');
const packagedExe = process.env.PHOTOSTUDIO_E2E_EXE || '';
const electronApp = await electron.launch({
  executablePath: packagedExe || electronPath,
  args: packagedExe ? [] : (process.platform === 'linux' ? [appDir, '--no-sandbox'] : [appDir]),
  cwd: packagedExe ? root : appDir,
  env
});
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
  await page.evaluate(() => {
    window.__hashCanvas = (c) => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let h = 2166136261 >>> 0;
      for (let i = 0; i < d.length; i += 61) { h ^= d[i]; h = Math.imul(h, 16777619) >>> 0; }
      return h;
    };
    window.__layerHash = (id) => {
      const D = window.PhotoStudioDebug; const l = D.activeDoc().layers.find((x) => x.id === id);
      return l && l.canvas ? window.__hashCanvas(l.canvas) : null;
    };
    // Native resolution: 1:1 drawImage, so the composite is bit-stable (downscaled GPU
    // compositing can round differently between rasterization modes).
    window.__composeHash = () => {
      const D = window.PhotoStudioDebug; const doc = D.activeDoc();
      return window.__hashCanvas(D.composeDoc(doc, doc.width, doc.height, { noPreview: true }));
    };
    window.__topHistory = () => { const d = window.PhotoStudioDebug.activeDoc(); return d.history[d.historyIndex] && d.history[d.historyIndex].label; };
  });

  // Warm-up: the first getImageData on a GPU-backed layer canvas can differ by rounding
  // from later reads, so read every canvas once before taking the baseline hashes.
  await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const doc = D.activeDoc();
    for (let pass = 0; pass < 2; pass++) {
      doc.layers.forEach((l) => window.__layerHash(l.id));
      window.__composeHash();
    }
  });

  // ---- 0. baseline ----
  const base = await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const doc = D.activeDoc();
    const layer = D.activeLayer(doc);
    return {
      docName: doc.name, layers: doc.layers.map((l) => ({ id: l.id, name: l.name, type: l.type })),
      activeId: layer.id, activeHash: window.__layerHash(layer.id),
      hashes: doc.layers.map((l) => window.__layerHash(l.id)),
      compose: window.__composeHash(), history: window.__topHistory(), historyLen: doc.history.length,
      filtersLoaded: Boolean(window.PhotoStudioFilters && window.PhotoStudioFiltersUI)
    };
  });
  check('filters module + UI are loaded with the app', base.filtersLoaded);
  check('demo document is the baseline (Background + Glow)', base.layers.length === 2 && base.activeId === base.layers[1].id, JSON.stringify(base.layers));

  // ---- 1. open the gallery from the 滤镜 menu command ----
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('filter-gallery'));
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === false && window.PhotoStudioDebug.state.modal === 'dialog-filters');
  const opened = await page.evaluate(() => ({
    title: document.querySelector('#filters-title').textContent,
    cards: document.querySelectorAll('#filters-grid .filter-card').length,
    imgs: Array.from(document.querySelectorAll('#filters-grid .filter-card img')).filter((i) => /^data:image\//.test(i.src)).length,
    cats: Array.from(document.querySelectorAll('#filters-cats .filter-cat')).map((b) => b.textContent),
    applyDisabled: document.querySelector('#filters-apply').disabled,
    sliderDisabled: document.querySelector('#filters-intensity').disabled,
    name: document.querySelector('#filters-name').textContent,
    previewVisible: document.querySelector('#filters-preview').getBoundingClientRect().width > 100,
    labels: (() => { let visible = 0, withText = 0; document.querySelectorAll('#filters-grid .filter-card').forEach((c) => { const s = c.querySelector('span'); if (!s) return; const cr = c.getBoundingClientRect(); const sr = s.getBoundingClientRect(); if (sr.height > 0 && sr.width > 0 && sr.top >= cr.top - 0.5 && sr.bottom <= cr.bottom + 0.5) { visible++; if (s.textContent.trim()) withText++; } }); return { visible, withText }; })()
  }));
  check('滤镜库 command opens #dialog-filters with title 滤镜库', opened.title === '滤镜库' && opened.previewVisible);
  check('gallery renders 25 filter cards with image thumbnails', opened.cards === 25 && opened.imgs === 25, JSON.stringify({ cards: opened.cards, imgs: opened.imgs }));
  check('all 25 filter card labels are visible inside their cards', opened.labels.visible === 25 && opened.labels.withText === 25, JSON.stringify(opened.labels));
  check('category tabs list 全部 + 5 categories', opened.cats.length === 6 && opened.cats[0] === '全部', JSON.stringify(opened.cats));
  check('apply and intensity are disabled before a filter is chosen', opened.applyDisabled && opened.sliderDisabled && opened.name === '未选择滤镜');
  await page.screenshot({ path: path.join(outDir, 'gallery-open.png') });

  // ---- 2. categories filter the grid ----
  await page.click('#filters-cats [data-filter-cat="film"]');
  const filmCount = await page.evaluate(() => Array.from(document.querySelectorAll('#filters-grid .filter-card')).map((c) => c.dataset.filterId));
  check('film category shows the three film filters', filmCount.length === 3 && filmCount.includes('film') && filmCount.includes('lomo') && filmCount.includes('polaroid'), JSON.stringify(filmCount));
  await page.click('#filters-cats [data-filter-cat="all"]');
  check('全部 restores all 25 cards', await page.evaluate(() => document.querySelectorAll('#filters-grid .filter-card').length === 25));

  // ---- 2b. compact window: labels stay inside the cards, grid scrolls, dialog fits ----
  const boundsBefore = await electronApp.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; const b = w.getBounds(); w.setSize(1100, 700); return b; });
  await setE2EViewport(page, 1100, 700);
  const compact = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('#filters-grid .filter-card'));
    let visible = 0;
    cards.forEach((c) => { const s = c.querySelector('span'); if (!s) return; const cr = c.getBoundingClientRect(); const sr = s.getBoundingClientRect(); if (sr.height > 0 && sr.bottom <= cr.bottom + 0.5) visible++; });
    const grid = document.querySelector('#filters-grid');
    const dialog = document.querySelector('#dialog-filters .modal');
    return { cards: cards.length, visible, cardH: Math.round(cards[0].getBoundingClientRect().height), gridScrolls: grid.scrollHeight > grid.clientHeight, dialogFits: dialog.getBoundingClientRect().bottom <= window.innerHeight + 0.5 };
  });
  check('compact window: 25 cards with visible labels, grid scrolls, dialog fits', compact.cards === 25 && compact.visible === 25 && compact.cardH >= 80 && compact.gridScrolls && compact.dialogFits, JSON.stringify(compact));
  await electronApp.evaluate(({ BrowserWindow }, b) => { BrowserWindow.getAllWindows()[0].setBounds(b); }, boundsBefore);
  await setE2EViewport(page, 1440, 900);

  // ---- 3. select a filter: metadata, dialog preview, live canvas preview ----
  const previewBefore = await page.evaluate(() => window.__hashCanvas(document.querySelector('#filters-preview')));
  await page.click('#filters-grid [data-filter-id="vintage"]');
  await page.waitForTimeout(250);
  const sel = await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const doc = D.activeDoc();
    return {
      selected: document.querySelector('#filters-grid .filter-card.selected') && document.querySelector('#filters-grid .filter-card.selected').dataset.filterId,
      name: document.querySelector('#filters-name').textContent,
      desc: document.querySelector('#filters-desc').textContent,
      intensity: document.querySelector('#filters-intensity').value,
      intensityVal: document.querySelector('#filters-intensity-val').textContent,
      applyDisabled: document.querySelector('#filters-apply').disabled,
      sliderDisabled: document.querySelector('#filters-intensity').disabled,
      preview: doc.adjustPreview ? { type: doc.adjustPreview.type, params: doc.adjustPreview.params, scope: doc.adjustPreview.scope } : null,
      layerHash: window.__layerHash(doc.activeLayerId), compose: window.__composeHash()
    };
  });
  const previewAfter = await page.evaluate(() => window.__hashCanvas(document.querySelector('#filters-preview')));
  check('selecting 复古 marks the card, fills name/description and enables apply', sel.selected === 'vintage' && /复古/.test(sel.name) && sel.desc.length > 8 && sel.applyDisabled === false && sel.sliderDisabled === false, JSON.stringify(sel).slice(0, 240));
  check('vintage default intensity 85 is shown', sel.intensity === '85' && sel.intensityVal === '85%', sel.intensity + '/' + sel.intensityVal);
  check('dialog preview canvas redraws with the filter', previewAfter !== previewBefore, previewBefore + ' -> ' + previewAfter);
  check('live preview is staged as a filter adjustPreview (layer scope) without touching pixels', sel.preview && sel.preview.type === 'filter' && sel.preview.params.filter === 'vintage' && sel.preview.params.intensity === 85 && sel.preview.scope === 'layer' && sel.layerHash === base.activeHash, JSON.stringify(sel.preview));

  // ---- 4. intensity slider updates preview + live preview ----
  await page.evaluate(() => {
    const el = document.querySelector('#filters-intensity');
    el.value = '50';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForTimeout(200);
  const afterSlider = await page.evaluate(() => {
    const doc = window.PhotoStudioDebug.activeDoc();
    return { val: document.querySelector('#filters-intensity-val').textContent, intensity: window.PhotoStudioFiltersUI.state.intensity, previewIntensity: doc.adjustPreview && doc.adjustPreview.params.intensity, layerHash: window.__layerHash(doc.activeLayerId) };
  });
  check('intensity slider updates the readout and live preview', afterSlider.val === '50%' && afterSlider.intensity === 50 && afterSlider.previewIntensity === 50, JSON.stringify(afterSlider));
  check('intensity change still leaves layer pixels untouched', afterSlider.layerHash === base.activeHash);
  await page.screenshot({ path: path.join(outDir, 'gallery-selected.png') });

  // ---- 5. cancel restores everything ----
  await page.click('#dialog-filters .modal-foot [data-close]');
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === true && window.PhotoStudioDebug.state.modal === null);
  const afterCancel = await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const doc = D.activeDoc();
    return { preview: doc.adjustPreview, activeHash: window.__layerHash(doc.activeLayerId), history: window.__topHistory(), historyLen: doc.history.length, compose: window.__composeHash(), open: window.PhotoStudioFiltersUI.isOpen() };
  });
  check('cancel clears the preview, keeps pixels and adds no history', afterCancel.preview === null && afterCancel.activeHash === base.activeHash && afterCancel.history === base.history && afterCancel.historyLen === base.historyLen && afterCancel.compose === base.compose && afterCancel.open === false, JSON.stringify(afterCancel).slice(0, 240));

  // ---- 6. apply to the active layer, then undo ----
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('filter-gallery'));
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === false);
  await page.click('#filters-grid [data-filter-id="vintage"]');
  await page.waitForTimeout(120);
  await page.click('#filters-apply');
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === true && window.PhotoStudioDebug.state.modal === null);
  await page.waitForTimeout(200);
  const applied = await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const doc = D.activeDoc();
    return {
      preview: doc.adjustPreview, activeHash: window.__layerHash(doc.activeLayerId), otherHash: window.__layerHash(doc.layers[0].id),
      history: window.__topHistory(), compose: window.__composeHash(), toast: document.querySelector('#toast') && document.querySelector('#toast').textContent,
      layerCount: doc.layers.length
    };
  });
  check('apply changes the active layer pixels only', applied.activeHash !== base.activeHash && applied.otherHash === base.hashes[0] && applied.layerCount === 2, JSON.stringify(applied).slice(0, 240));
  check('apply records history "滤镜 · 复古" and clears the preview', applied.history === '滤镜 · 复古' && applied.preview === null && applied.compose !== base.compose, applied.history + ' / ' + applied.toast);
  await page.screenshot({ path: path.join(outDir, 'after-apply.png') });
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);
  const undone = await page.evaluate(() => { const D = window.PhotoStudioDebug; const doc = D.activeDoc(); return { activeHash: window.__layerHash(doc.activeLayerId), compose: window.__composeHash(), history: window.__topHistory() }; });
  check('undo restores the original pixels and history', undone.activeHash === base.activeHash && undone.compose === base.compose && undone.history === base.history, JSON.stringify(undone));

  // ---- 7. scope "所有图层" applies to every non-adjustment layer ----
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('filter-gallery'));
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === false);
  await page.click('#filters-grid [data-filter-id="noir"]');
  await page.check('input[name="filters-scope"][value="all"]');
  await page.waitForTimeout(200);
  const scopeState = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return d.adjustPreview && d.adjustPreview.scope; });
  check('choosing 所有图层 switches the live preview scope to all', scopeState === 'all', scopeState);
  await page.click('#filters-apply');
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === true);
  await page.waitForTimeout(200);
  const allApplied = await page.evaluate(() => { const D = window.PhotoStudioDebug; const doc = D.activeDoc(); return { hashes: doc.layers.map((l) => window.__layerHash(l.id)), history: window.__topHistory() }; });
  check('所有图层 applies the filter to both layers', allApplied.hashes.every((h, i) => h !== base.hashes[i]) && allApplied.history === '滤镜 · 黑白', JSON.stringify(allApplied));
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);
  const allUndone = await page.evaluate(() => { const doc = window.PhotoStudioDebug.activeDoc(); return doc.layers.map((l) => window.__layerHash(l.id)); });
  check('undo restores both layers after 所有图层', JSON.stringify(allUndone) === JSON.stringify(base.hashes), JSON.stringify(allUndone));

  // ---- 8. non-destructive filter adjustment layer: create, render, edit, cancel, undo ----
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('filter-gallery'));
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === false);
  await page.click('#filters-grid [data-filter-id="sepia"]');
  await page.check('#filters-as-layer');
  await page.waitForTimeout(200);
  const asLayerUi = await page.evaluate(() => ({
    scopeDisabled: Array.from(document.querySelectorAll('input[name="filters-scope"]')).every((r) => r.disabled),
    note: document.querySelector('#filters-note').textContent,
    previewScope: window.PhotoStudioDebug.activeDoc().adjustPreview && window.PhotoStudioDebug.activeDoc().adjustPreview.scope
  }));
  check('创建为滤镜图层 disables the scope radios and previews on the active layer', asLayerUi.scopeDisabled && asLayerUi.previewScope === 'layer' && /滤镜调整图层|滤镜图层/.test(asLayerUi.note), JSON.stringify(asLayerUi));
  await page.click('#filters-apply');
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === true);
  await page.waitForTimeout(200);
  const layerMade = await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const doc = D.activeDoc();
    const l = doc.layers.find((x) => x.type === 'adjustment');
    return {
      count: doc.layers.length, index: doc.layers.indexOf(l), activeId: doc.activeLayerId, id: l && l.id, name: l && l.name,
      adjustment: l && l.adjustment, visible: l && l.visible, compose: window.__composeHash(), history: window.__topHistory(),
      subtitle: Array.from(document.querySelectorAll('.layer-row')).map((r) => r.textContent.replace(/\s+/g, ' ').trim()).find((t) => /滤镜/.test(t)) || ''
    };
  });
  check('创建为滤镜图层 adds a non-destructive filter adjustment layer above the active layer', layerMade.count === 3 && layerMade.index === 2 && layerMade.activeId === layerMade.id && layerMade.name === '滤镜 · 棕褐' && layerMade.adjustment && layerMade.adjustment.type === 'filter' && layerMade.adjustment.params.filter === 'sepia' && layerMade.adjustment.params.intensity === 90, JSON.stringify(layerMade).slice(0, 300));
  check('the filter adjustment layer changes the composite and records history "滤镜 · 棕褐"', layerMade.compose !== base.compose && layerMade.history === '滤镜 · 棕褐' && /滤镜/.test(layerMade.subtitle), layerMade.history + ' / ' + layerMade.subtitle);
  await page.screenshot({ path: path.join(outDir, 'filter-layer.png') });

  // hide the layer → composite returns to baseline
  const hiddenHash = await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const doc = D.activeDoc(); const l = doc.layers.find((x) => x.type === 'adjustment');
    l.visible = false; const h = window.__composeHash(); l.visible = true; return h;
  });
  check('hiding the filter layer restores the unfiltered composite (non-destructive)', hiddenHash === base.compose, hiddenHash + ' vs ' + base.compose);

  // edit via the properties panel button
  await page.click('[data-action="edit-adjustment"]');
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === false && document.querySelector('#filters-title').textContent === '编辑滤镜图层');
  const editOpen = await page.evaluate(() => ({
    selected: document.querySelector('#filters-grid .filter-card.selected') && document.querySelector('#filters-grid .filter-card.selected').dataset.filterId,
    intensity: document.querySelector('#filters-intensity').value,
    asLayerHidden: document.querySelector('#filters-as-layer-row').style.display === 'none',
    name: document.querySelector('#filters-name').textContent
  }));
  check('编辑调整… opens the gallery in edit mode with the current filter and intensity', editOpen.selected === 'sepia' && editOpen.intensity === '90' && editOpen.asLayerHidden && /棕褐/.test(editOpen.name), JSON.stringify(editOpen));
  await page.evaluate(() => {
    const el = document.querySelector('#filters-intensity'); el.value = '35';
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.click('#filters-grid [data-filter-id="lomo"]');
  await page.waitForTimeout(150);
  const editLive = await page.evaluate(() => { const doc = window.PhotoStudioDebug.activeDoc(); const l = doc.layers.find((x) => x.type === 'adjustment'); return { params: l.adjustment.params, preview: doc.adjustPreview }; });
  check('edit mode previews live on the layer itself (no adjustPreview)', editLive.params.filter === 'lomo' && editLive.preview === null, JSON.stringify(editLive));
  // cancel → original params restored
  await page.click('#dialog-filters .modal-x');
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === true);
  const editCancelled = await page.evaluate(() => { const D = window.PhotoStudioDebug; const doc = D.activeDoc(); const l = doc.layers.find((x) => x.type === 'adjustment'); return { params: l.adjustment.params, compose: window.__composeHash(), history: window.__topHistory() }; });
  check('cancelling an edit restores the original filter params', editCancelled.params.filter === 'sepia' && editCancelled.params.intensity === 90 && editCancelled.compose === layerMade.compose && editCancelled.history === '滤镜 · 棕褐', JSON.stringify(editCancelled));

  // edit again and apply → params + history update, undo brings them back
  await page.click('[data-action="edit-adjustment"]');
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === false && document.querySelector('#filters-title').textContent === '编辑滤镜图层');
  await page.click('#filters-grid [data-filter-id="lomo"]');
  await page.waitForTimeout(120);
  await page.click('#filters-apply');
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === true);
  await page.waitForTimeout(200);
  const edited = await page.evaluate(() => { const D = window.PhotoStudioDebug; const doc = D.activeDoc(); const l = doc.layers.find((x) => x.type === 'adjustment'); return { params: l.adjustment.params, history: window.__topHistory(), compose: window.__composeHash() }; });
  check('applying an edit updates the layer params and records "编辑滤镜图层"', edited.params.filter === 'lomo' && edited.params.intensity === 90 && edited.history === '编辑滤镜图层' && edited.compose !== layerMade.compose, JSON.stringify(edited));
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);
  const editUndone = await page.evaluate(() => { const doc = window.PhotoStudioDebug.activeDoc(); const l = doc.layers.find((x) => x.type === 'adjustment'); return { params: l.adjustment.params, compose: window.__composeHash() }; });
  check('undo reverts the filter layer edit', editUndone.params.filter === 'sepia' && editUndone.params.intensity === 90 && editUndone.compose === layerMade.compose, JSON.stringify(editUndone));

  // Escape closes the gallery and cancels
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('filter-gallery'));
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === false);
  await page.click('#filters-grid [data-filter-id="cyberpunk"]');
  await page.waitForTimeout(120);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  const escClosed = await page.evaluate(() => ({ hidden: document.querySelector('#dialog-filters').hidden, modal: window.PhotoStudioDebug.state.modal, preview: window.PhotoStudioDebug.activeDoc().adjustPreview, compose: window.__composeHash() }));
  check('Escape closes the gallery and discards the preview', escClosed.hidden && escClosed.modal === null && escClosed.preview === null && escClosed.compose === layerMade.compose, JSON.stringify(escClosed));

  // undo the filter layer creation to return to the 2-layer baseline
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);
  const backToBase = await page.evaluate(() => { const doc = window.PhotoStudioDebug.activeDoc(); return { count: doc.layers.length, hashes: doc.layers.map((l) => window.__layerHash(l.id)), compose: window.__composeHash() }; });
  check('undoing the filter layer returns to the baseline document', backToBase.count === 2 && JSON.stringify(backToBase.hashes) === JSON.stringify(base.hashes) && backToBase.compose === base.compose, JSON.stringify(backToBase).slice(0, 200));

  // ---- 9. AI tools: list_filters / apply_filter ----
  const aiList = await page.evaluate(() => {
    const D = window.PhotoStudioDebug;
    const names = D.ai.toolNames;
    const defs = D.ai.tools.map((t) => t.name || (t.function && t.function.name));
    const r = D.ai.runTool('list_filters', {});
    return { hasNames: names.includes('list_filters') && names.includes('apply_filter'), hasDefs: defs.includes('list_filters') && defs.includes('apply_filter'), r };
  });
  check('AI tool registry exposes list_filters and apply_filter', aiList.hasNames && aiList.hasDefs);
  check('AI list_filters returns 25 filters with categories', aiList.r.ok === true && aiList.r.count === 25 && aiList.r.filters.length === 25 && aiList.r.categories.length === 5 && aiList.r.filters.some((f) => f.id === 'vintage' && f.name === '复古'), JSON.stringify(aiList.r).slice(0, 200));

  const aiApply = await page.evaluate(() => {
    const D = window.PhotoStudioDebug;
    const before = window.__layerHash(D.activeLayer().id);
    const r = D.ai.runTool('apply_filter', { filter: '复古', intensity: 60 });
    const doc = D.activeDoc();
    return { r, before, after: window.__layerHash(doc.layers.find((l) => l.id === r.layer_ids[0]).id), history: window.__topHistory(), compose: window.__composeHash() };
  });
  check('AI apply_filter accepts a Chinese name and applies at the given intensity', aiApply.r.ok === true && aiApply.r.filter === 'vintage' && aiApply.r.intensity === 60 && aiApply.r.layer_ids.length === 1 && aiApply.after !== aiApply.before && aiApply.history === 'AI: 滤镜 · 复古', JSON.stringify(aiApply.r).slice(0, 240));
  check('AI apply_filter changes the composite', aiApply.compose !== base.compose);
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);

  const aiAsLayer = await page.evaluate(() => {
    const D = window.PhotoStudioDebug;
    const r = D.ai.runTool('apply_filter', { filter: 'teal-orange', as_layer: true, intensity: 120, name: '电影感' });
    const doc = D.activeDoc();
    const l = doc.layers.find((x) => x.id === r.layer_id);
    return { r, layer: l && { name: l.name, type: l.type, adjustment: l.adjustment, visible: l.visible }, activeId: doc.activeLayerId, count: doc.layers.length, history: window.__topHistory() };
  });
  check('AI apply_filter as_layer creates a clamped, named filter adjustment layer', aiAsLayer.r.ok === true && aiAsLayer.r.intensity === 100 && aiAsLayer.layer && aiAsLayer.layer.type === 'adjustment' && aiAsLayer.layer.name === '电影感' && aiAsLayer.layer.adjustment.params.filter === 'teal-orange' && aiAsLayer.layer.adjustment.params.intensity === 100 && aiAsLayer.activeId === aiAsLayer.r.layer_id && aiAsLayer.count === 3 && aiAsLayer.history === 'AI: 滤镜 · 青橙', JSON.stringify(aiAsLayer).slice(0, 300));
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);

  const aiErrors = await page.evaluate(() => {
    const D = window.PhotoStudioDebug;
    const unknown = D.ai.runTool('apply_filter', { filter: 'no-such-filter' });
    const zero = D.ai.runTool('apply_filter', { filter: 'vintage', intensity: 0 });
    const badInt = D.ai.runTool('apply_filter', { filter: 'vintage', intensity: 'abc' });
    const missing = D.ai.runTool('apply_filter', {});
    const adjLayer = D.ai.runTool('add_adjustment_layer', { type: 'filter' });
    const adjApply = D.ai.runTool('apply_adjustment', { type: 'filter' });
    const adjUpdate = D.ai.runTool('update_adjustment_layer', { type: 'filter' });
    return { unknown, zero, badInt, missing, adjLayer, adjApply, adjUpdate };
  });
  check('AI apply_filter rejects unknown filters, zero intensity, bad numbers and missing filter', aiErrors.unknown.ok === false && /未知滤镜/.test(aiErrors.unknown.error) && aiErrors.zero.ok === false && aiErrors.badInt.ok === false && aiErrors.missing.ok === false && /缺少 filter/.test(aiErrors.missing.error), JSON.stringify(aiErrors).slice(0, 300));
  check('generic adjustment tools refuse the virtual "filter" type and point to apply_filter', aiErrors.adjLayer.ok === false && /apply_filter/.test(aiErrors.adjLayer.error) && aiErrors.adjApply.ok === false && /apply_filter/.test(aiErrors.adjApply.error) && aiErrors.adjUpdate.ok === false, JSON.stringify([aiErrors.adjLayer.error, aiErrors.adjApply.error]).slice(0, 300));

  // ---- 10. MCP tools ----
  const mcp = await page.evaluate(async () => {
    const M = window.PhotoStudioMcp; const D = window.PhotoStudioDebug;
    const names = M.listTools().map((t) => t.name);
    const list = await M.call('photo_list_filters', {});
    const before = window.__layerHash(D.activeLayer().id);
    const applied = await M.call('photo_apply_filter', { filter: 'film', intensity: 70 });
    const doc = D.activeDoc();
    const after = window.__layerHash(doc.layers.find((l) => l.id === applied.layer_ids[0]).id);
    const bad = await M.call('photo_apply_filter', { filter: 'nope' });
    return { hasList: names.includes('photo_list_filters'), hasApply: names.includes('photo_apply_filter'), toolCount: names.length, list, applied, before, after, history: window.__topHistory(), bad };
  });
  check('MCP tool list includes photo_list_filters and photo_apply_filter', mcp.hasList && mcp.hasApply && mcp.toolCount === 92, 'count=' + mcp.toolCount);
  check('MCP photo_list_filters returns the 25-filter catalog', mcp.list.ok === true && mcp.list.count === 25, JSON.stringify(mcp.list).slice(0, 160));
  check('MCP photo_apply_filter applies a filter and records history', mcp.applied.ok === true && mcp.applied.filter === 'film' && mcp.applied.intensity === 70 && mcp.after !== mcp.before && mcp.history === 'AI: 滤镜 · 胶片', JSON.stringify(mcp.applied).slice(0, 240));
  check('MCP photo_apply_filter reports unknown filters cleanly', mcp.bad.ok === false && /未知滤镜/.test(mcp.bad.error), JSON.stringify(mcp.bad).slice(0, 160));
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);

  // ---- 10b. imported .cube LUTs (1D / 3D) ----
  const lutsDir = path.join(await electronApp.evaluate(({ app }) => app.getPath('userData')), 'luts');
  const lutInputsDir = path.join(tempUserData, 'lut-inputs');
  fs.mkdirSync(lutInputsDir, { recursive: true });
  const cube3dText = (n, fn, header = '') => {
    let s = header + 'LUT_3D_SIZE ' + n + '\n';
    for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
      const v = fn(r / (n - 1), g / (n - 1), b / (n - 1));
      s += v[0] + ' ' + v[1] + ' ' + v[2] + '\n';
    }
    return s;
  };
  const warmCube = cube3dText(2, (r, g, b) => [Math.min(1, r * 0.9 + 0.08), g * 0.9, b * 0.7], 'TITLE "E2E Warm"\n');
  const invertCube = 'TITLE "E2E Invert"\nLUT_1D_SIZE 2\n1 1 1\n0 0 0\n';
  const swapCube = cube3dText(2, (r, g, b) => [b, r, g]);
  const invertPath = path.join(lutInputsDir, 'invert-e2e.cube');
  const swapPath = path.join(lutInputsDir, 'swap-e2e.cube');
  fs.writeFileSync(invertPath, invertCube);
  fs.writeFileSync(swapPath, swapCube);

  const lutStart = await page.evaluate(() => {
    const F = window.PhotoStudioFilters;
    const sync = window.photoStudio.lutsListSync();
    return { luts: F.listLuts().length, total: F.list().length, syncOk: sync.ok === true && Array.isArray(sync.luts) && sync.luts.length === 0 };
  });
  check('fresh profile starts with an empty LUT library (25 filters, sync IPC works)', lutStart.luts === 0 && lutStart.total === 25 && lutStart.syncOk, JSON.stringify(lutStart));

  const lutBad = await page.evaluate(async () => {
    const r = await window.PhotoStudioFiltersUI.importLut({ name: 'broken.cube', text: 'LUT_3D_SIZE 2\n0 0 0\n1 1 1\n' });
    return { r, count: window.PhotoStudioFilters.listLuts().length, toast: document.querySelector('#toast') && document.querySelector('#toast').textContent };
  });
  check('invalid .cube LUT is rejected with a clear error and not saved', lutBad.r.ok === false && /行数不匹配/.test(lutBad.r.error) && lutBad.count === 0 && !fs.existsSync(path.join(lutsDir, 'broken.cube')) && /行数不匹配/.test(lutBad.toast || ''), JSON.stringify(lutBad.r).slice(0, 240));

  const lutImported = await page.evaluate(async (text) => {
    const res = await window.PhotoStudioFiltersUI.importLut({ name: 'e2e-warm.cube', text });
    const F = window.PhotoStudioFilters;
    return { res, luts: F.listLuts(), total: F.list().length, toast: document.querySelector('#toast') && document.querySelector('#toast').textContent };
  }, warmCube);
  check('importLut saves a .cube file into the local library and registers it', lutImported.res.ok === true && lutImported.res.lut.id === 'lut:e2e-warm' && lutImported.luts.length === 1 && lutImported.luts[0].id === 'lut:e2e-warm' && lutImported.luts[0].imported === true && lutImported.luts[0].lut.type === '3d' && lutImported.luts[0].lut.size === 2 && lutImported.total === 26 && /已导入 LUT/.test(lutImported.toast || '') && fs.existsSync(path.join(lutsDir, 'e2e-warm.cube')), JSON.stringify(lutImported.res).slice(0, 300));

  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('filter-gallery'));
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === false);
  const lutGallery = await page.evaluate(() => ({
    cards: document.querySelectorAll('#filters-grid .filter-card').length,
    cats: Array.from(document.querySelectorAll('#filters-cats .filter-cat')).map((b) => b.textContent),
    importBtn: (() => { const b = document.querySelector('#filters-import-lut'); if (!b) return null; const r = b.getBoundingClientRect(); return { text: b.textContent, visible: r.width > 0 && r.height > 0, isCat: b.classList.contains('filter-cat') }; })(),
    lutCard: Boolean(document.querySelector('#filters-grid [data-filter-id="lut:e2e-warm"]')),
    lutThumb: (() => { const img = document.querySelector('#filters-grid [data-filter-id="lut:e2e-warm"] img'); return img ? /^data:image\//.test(img.src) : false; })(),
    removeHidden: document.querySelector('#filters-remove-lut').hidden
  }));
  check('gallery shows 26 cards, a LUT tab and the import button once a LUT is imported', lutGallery.cards === 26 && lutGallery.cats.length === 7 && lutGallery.cats[6] === 'LUT' && lutGallery.lutCard && lutGallery.lutThumb && lutGallery.importBtn && lutGallery.importBtn.visible && !lutGallery.importBtn.isCat && /LUT/.test(lutGallery.importBtn.text) && lutGallery.removeHidden === true, JSON.stringify(lutGallery));

  await page.click('#filters-cats [data-filter-cat="lut"]');
  const lutTab = await page.evaluate(() => Array.from(document.querySelectorAll('#filters-grid .filter-card')).map((c) => c.dataset.filterId));
  check('LUT category shows only imported LUTs', lutTab.length === 1 && lutTab[0] === 'lut:e2e-warm', JSON.stringify(lutTab));

  const lutPreviewBefore = await page.evaluate(() => window.__hashCanvas(document.querySelector('#filters-preview')));
  await page.click('#filters-grid [data-filter-id="lut:e2e-warm"]');
  await page.waitForTimeout(250);
  const lutSel = await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const doc = D.activeDoc();
    return {
      selected: document.querySelector('#filters-grid .filter-card.selected') && document.querySelector('#filters-grid .filter-card.selected').dataset.filterId,
      name: document.querySelector('#filters-name').textContent,
      desc: document.querySelector('#filters-desc').textContent,
      intensity: document.querySelector('#filters-intensity').value,
      removeHidden: document.querySelector('#filters-remove-lut').hidden,
      applyDisabled: document.querySelector('#filters-apply').disabled,
      preview: doc.adjustPreview ? { type: doc.adjustPreview.type, params: doc.adjustPreview.params } : null,
      layerHash: window.__layerHash(doc.activeLayerId)
    };
  });
  const lutPreviewAfter = await page.evaluate(() => window.__hashCanvas(document.querySelector('#filters-preview')));
  check('selecting an imported LUT shows metadata, remove button, dialog preview and live preview', lutSel.selected === 'lut:e2e-warm' && /e2e-warm/.test(lutSel.name) && /LUT/.test(lutSel.name) && /2³ 3D/.test(lutSel.desc) && lutSel.intensity === '100' && lutSel.removeHidden === false && lutSel.applyDisabled === false && lutSel.preview && lutSel.preview.type === 'filter' && lutSel.preview.params.filter === 'lut:e2e-warm' && lutSel.preview.params.intensity === 100 && lutSel.layerHash === base.activeHash && lutPreviewAfter !== lutPreviewBefore, JSON.stringify(lutSel).slice(0, 320));

  await page.check('#filters-as-layer');
  await page.waitForTimeout(150);
  await page.click('#filters-apply');
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === true);
  await page.waitForTimeout(200);
  const lutLayer = await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const doc = D.activeDoc();
    const l = doc.layers.find((x) => x.type === 'adjustment');
    return {
      count: doc.layers.length, index: doc.layers.indexOf(l), id: l && l.id, name: l && l.name, adjustment: l && l.adjustment,
      activeId: doc.activeLayerId, compose: window.__composeHash(), history: window.__topHistory()
    };
  });
  check('applying an imported LUT as layer creates a filter adjustment layer referencing lut:e2e-warm', lutLayer.count === 3 && lutLayer.index === 2 && lutLayer.activeId === lutLayer.id && lutLayer.name === '滤镜 · e2e-warm' && lutLayer.adjustment && lutLayer.adjustment.type === 'filter' && lutLayer.adjustment.params.filter === 'lut:e2e-warm' && lutLayer.adjustment.params.intensity === 100 && lutLayer.history === '滤镜 · e2e-warm' && lutLayer.compose !== base.compose, JSON.stringify(lutLayer).slice(0, 320));
  const lutHiddenHash = await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const doc = D.activeDoc(); const l = doc.layers.find((x) => x.type === 'adjustment');
    l.visible = false; const h = window.__composeHash(); l.visible = true; return h;
  });
  check('hiding the LUT filter layer restores the unfiltered composite', lutHiddenHash === base.compose, lutHiddenHash + ' vs ' + base.compose);

  await page.click('[data-action="edit-adjustment"]');
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === false && document.querySelector('#filters-title').textContent === '编辑滤镜图层');
  const lutEditOpen = await page.evaluate(() => ({
    selected: document.querySelector('#filters-grid .filter-card.selected') && document.querySelector('#filters-grid .filter-card.selected').dataset.filterId,
    intensity: document.querySelector('#filters-intensity').value,
    name: document.querySelector('#filters-name').textContent,
    removeHidden: document.querySelector('#filters-remove-lut').hidden,
    asLayerHidden: document.querySelector('#filters-as-layer-row').style.display === 'none'
  }));
  check('编辑调整… opens the LUT filter layer in edit mode', lutEditOpen.selected === 'lut:e2e-warm' && lutEditOpen.intensity === '100' && /e2e-warm/.test(lutEditOpen.name) && lutEditOpen.removeHidden === false && lutEditOpen.asLayerHidden, JSON.stringify(lutEditOpen));
  await page.evaluate(() => {
    const el = document.querySelector('#filters-intensity'); el.value = '60';
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForTimeout(150);
  await page.click('#filters-apply');
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === true);
  await page.waitForTimeout(200);
  const lutEdited = await page.evaluate(() => {
    const D = window.PhotoStudioDebug; const doc = D.activeDoc(); const l = doc.layers.find((x) => x.type === 'adjustment');
    return { params: l.adjustment.params, history: window.__topHistory(), compose: window.__composeHash() };
  });
  check('editing the LUT layer intensity updates params and history', lutEdited.params.filter === 'lut:e2e-warm' && lutEdited.params.intensity === 60 && lutEdited.history === '编辑滤镜图层' && lutEdited.compose !== lutLayer.compose, JSON.stringify(lutEdited));
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);
  const lutUndone = await page.evaluate(() => { const doc = window.PhotoStudioDebug.activeDoc(); return { count: doc.layers.length, compose: window.__composeHash(), hashes: doc.layers.map((l) => window.__layerHash(l.id)) }; });
  check('undoing the LUT layer edit and creation returns to the baseline', lutUndone.count === 2 && lutUndone.compose === base.compose && JSON.stringify(lutUndone.hashes) === JSON.stringify(base.hashes), JSON.stringify(lutUndone).slice(0, 200));

  const lutAi = await page.evaluate(() => {
    const D = window.PhotoStudioDebug;
    const list = D.ai.runTool('list_filters', {});
    const before = window.__layerHash(D.activeLayer().id);
    const applied = D.ai.runTool('apply_filter', { filter: 'e2e-warm', intensity: 100 });
    const doc = D.activeDoc();
    const lid = applied.layer_ids && applied.layer_ids[0];
    return { list, applied, before, after: lid ? window.__layerHash(doc.layers.find((l) => l.id === lid).id) : null, history: window.__topHistory() };
  });
  check('AI list_filters includes imported LUTs with metadata', lutAi.list.ok === true && lutAi.list.count === 26 && lutAi.list.categories.length === 5 && lutAi.list.luts.length === 1 && lutAi.list.filters.some((f) => f.id === 'lut:e2e-warm' && f.imported === true && f.lut && f.lut.type === '3d' && f.lut.size === 2), JSON.stringify(lutAi.list).slice(0, 260));
  check('AI apply_filter applies an imported LUT by name', lutAi.applied.ok === true && lutAi.applied.filter === 'lut:e2e-warm' && lutAi.applied.name === 'e2e-warm' && lutAi.applied.intensity === 100 && lutAi.after !== lutAi.before && lutAi.history === 'AI: 滤镜 · e2e-warm', JSON.stringify(lutAi.applied).slice(0, 260));
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);

  const lutAiPath = await page.evaluate(async (p) => {
    const D = window.PhotoStudioDebug;
    const before = window.__layerHash(D.activeLayer().id);
    const r = await D.ai.runTool('apply_filter', { lut_path: p, intensity: 100 });
    const doc = D.activeDoc();
    const lid = r && r.layer_ids && r.layer_ids[0];
    return { r, before, after: lid ? window.__layerHash(doc.layers.find((l) => l.id === lid).id) : null, history: window.__topHistory(), luts: window.PhotoStudioFilters.listLuts().map((l) => l.id) };
  }, invertPath);
  check('AI apply_filter with lut_path imports the .cube file and applies it', lutAiPath.r.ok === true && lutAiPath.r.imported === true && lutAiPath.r.filter === 'lut:invert-e2e' && lutAiPath.r.lut_id === 'lut:invert-e2e' && lutAiPath.r.name === 'invert-e2e' && lutAiPath.after !== lutAiPath.before && lutAiPath.history === 'AI: 滤镜 · invert-e2e' && lutAiPath.luts.includes('lut:invert-e2e') && fs.existsSync(path.join(lutsDir, 'invert-e2e.cube')), JSON.stringify(lutAiPath.r).slice(0, 320));
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);

  const lutMcp = await page.evaluate(async () => {
    const M = window.PhotoStudioMcp; const D = window.PhotoStudioDebug;
    const list = await M.call('photo_list_filters', {});
    const before = window.__layerHash(D.activeLayer().id);
    const applied = await M.call('photo_apply_filter', { filter: 'lut:invert-e2e', intensity: 100 });
    const doc = D.activeDoc();
    const lid = applied.layer_ids && applied.layer_ids[0];
    return { list, applied, before, after: lid ? window.__layerHash(doc.layers.find((l) => l.id === lid).id) : null, history: window.__topHistory() };
  });
  check('MCP photo_list_filters lists imported LUTs (count 27)', lutMcp.list.ok === true && lutMcp.list.count === 27 && lutMcp.list.luts.length === 2, JSON.stringify(lutMcp.list).slice(0, 160));
  check('MCP photo_apply_filter applies an imported LUT by id', lutMcp.applied.ok === true && lutMcp.applied.filter === 'lut:invert-e2e' && lutMcp.after !== lutMcp.before && lutMcp.history === 'AI: 滤镜 · invert-e2e', JSON.stringify(lutMcp.applied).slice(0, 240));
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);

  const lutMcpPath = await page.evaluate(async (p) => {
    const M = window.PhotoStudioMcp; const D = window.PhotoStudioDebug;
    const before = window.__layerHash(D.activeLayer().id);
    const r = await M.call('photo_apply_filter', { lut_path: p, intensity: 100 });
    const doc = D.activeDoc();
    const lid = r && r.layer_ids && r.layer_ids[0];
    return { r, before, after: lid ? window.__layerHash(doc.layers.find((l) => l.id === lid).id) : null, history: window.__topHistory(), luts: window.PhotoStudioFilters.listLuts().map((l) => l.id) };
  }, swapPath);
  check('MCP photo_apply_filter with lut_path imports and applies a 3D LUT', lutMcpPath.r.ok === true && lutMcpPath.r.imported === true && lutMcpPath.r.filter === 'lut:swap-e2e' && lutMcpPath.after !== lutMcpPath.before && lutMcpPath.history === 'AI: 滤镜 · swap-e2e' && lutMcpPath.luts.length === 3 && fs.existsSync(path.join(lutsDir, 'swap-e2e.cube')), JSON.stringify(lutMcpPath.r).slice(0, 300));
  await page.evaluate(() => window.PhotoStudioDebug.undo());
  await page.waitForTimeout(150);

  const lutPersist = await page.evaluate(async () => {
    const sync = window.photoStudio.lutsListSync();
    const asyncList = await window.photoStudio.lutsList();
    const readSync = window.photoStudio.lutsReadSync({ id: 'lut:e2e-warm' });
    const readAsync = await window.photoStudio.lutsRead({ id: 'lut:invert-e2e' });
    const readBad = window.photoStudio.lutsReadSync({ id: 'lut:../etc/passwd' });
    await window.PhotoStudioFiltersUI.refreshLibrary();
    const F = window.PhotoStudioFilters;
    return {
      syncOk: sync.ok === true, syncIds: sync.luts.map((l) => l.id).sort(),
      syncNoText: sync.luts.every((l) => !('text' in l) && typeof l.type === 'string' && typeof l.size === 'number' && typeof l.bytes === 'number'),
      readSyncOk: readSync.ok === true && readSync.lut.id === 'lut:e2e-warm' && /LUT_3D_SIZE 2/.test(readSync.lut.text || ''),
      readAsyncOk: readAsync.ok === true && readAsync.lut.id === 'lut:invert-e2e' && /LUT_1D_SIZE 2/.test(readAsync.lut.text || ''),
      readBadOk: readBad.ok === false,
      asyncIds: asyncList.luts.map((l) => l.id).sort(),
      afterIds: F.listLuts().map((l) => l.id).sort(), warmName: F.get('lut:e2e-warm') && F.get('lut:e2e-warm').name,
      loaded: F.isLutLoaded('lut:e2e-warm') && F.isLutLoaded('lut:invert-e2e') && F.isLutLoaded('lut:swap-e2e'),
      count: F.listLuts().length
    };
  });
  check('LUT library lists metadata only, reads one .cube on demand, and reloads through refreshLibrary', lutPersist.syncOk && lutPersist.syncIds.join() === 'lut:e2e-warm,lut:invert-e2e,lut:swap-e2e' && lutPersist.syncNoText && lutPersist.readSyncOk && lutPersist.readAsyncOk && lutPersist.readBadOk && lutPersist.asyncIds.join() === lutPersist.syncIds.join() && lutPersist.afterIds.join() === lutPersist.syncIds.join() && lutPersist.warmName === 'e2e-warm' && lutPersist.loaded && lutPersist.count === 3, JSON.stringify(lutPersist).slice(0, 400));

  // remove imported LUTs through the gallery UI
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('filter-gallery'));
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === false);
  await page.click('#filters-cats [data-filter-cat="lut"]');
  await page.click('#filters-grid [data-filter-id="lut:e2e-warm"]');
  await page.waitForTimeout(150);
  await page.click('#filters-remove-lut');
  await waitUntil(() => window.PhotoStudioFilters.listLuts().length === 2);
  await page.waitForTimeout(150);
  const lutRemoved = await page.evaluate(() => ({
    luts: window.PhotoStudioFilters.listLuts().map((l) => l.id),
    cards: document.querySelectorAll('#filters-grid .filter-card').length,
    cats: Array.from(document.querySelectorAll('#filters-cats .filter-cat')).map((b) => b.textContent),
    selected: window.PhotoStudioFiltersUI.state.filterId,
    name: document.querySelector('#filters-name').textContent,
    removeHidden: document.querySelector('#filters-remove-lut').hidden,
    preview: window.PhotoStudioDebug.activeDoc().adjustPreview
  }));
  check('removing the selected LUT deletes it from the library and refreshes the gallery', !lutRemoved.luts.includes('lut:e2e-warm') && lutRemoved.luts.length === 2 && lutRemoved.cards === 2 && lutRemoved.cats.length === 7 && lutRemoved.selected === null && lutRemoved.name === '未选择滤镜' && lutRemoved.removeHidden === true && lutRemoved.preview === null && !fs.existsSync(path.join(lutsDir, 'e2e-warm.cube')), JSON.stringify(lutRemoved).slice(0, 300));

  for (const id of ['lut:invert-e2e', 'lut:swap-e2e']) {
    await page.click(`#filters-grid [data-filter-id="${id}"]`);
    await page.waitForTimeout(120);
    await page.click('#filters-remove-lut');
    await waitUntil((n) => window.PhotoStudioFilters.listLuts().length === n, id === 'lut:invert-e2e' ? 1 : 0);
    await page.waitForTimeout(150);
  }
  const lutEmpty = await page.evaluate(() => ({
    luts: window.PhotoStudioFilters.listLuts().length,
    cards: document.querySelectorAll('#filters-grid .filter-card').length,
    cats: Array.from(document.querySelectorAll('#filters-cats .filter-cat')).map((b) => b.textContent),
    category: window.PhotoStudioFiltersUI.state.category,
    selected: window.PhotoStudioFiltersUI.state.filterId,
    removeHidden: document.querySelector('#filters-remove-lut').hidden,
    preview: window.PhotoStudioDebug.activeDoc().adjustPreview
  }));
  check('removing the last LUT restores the 25-filter gallery and hides the LUT tab', lutEmpty.luts === 0 && lutEmpty.cards === 25 && lutEmpty.cats.length === 6 && !lutEmpty.cats.includes('LUT') && lutEmpty.category === 'all' && lutEmpty.selected === null && lutEmpty.removeHidden === true && lutEmpty.preview === null && !fs.existsSync(path.join(lutsDir, 'invert-e2e.cube')) && !fs.existsSync(path.join(lutsDir, 'swap-e2e.cube')), JSON.stringify(lutEmpty));
  await page.click('#dialog-filters .modal-foot [data-close]');
  await waitUntil(() => document.querySelector('#dialog-filters').hidden === true && window.PhotoStudioDebug.state.modal === null);
  await page.waitForTimeout(150);

  // ---- 10c. LUT library safety: long names, symlinks, lazy loading, failed imports/removals ----
  const victimDir = path.join(tempUserData, 'lut-victim');
  fs.mkdirSync(victimDir, { recursive: true });
  const victimCube = path.join(victimDir, 'victim.cube');
  const victimText = 'TITLE "Victim"\nLUT_1D_SIZE 2\n0 0 0\n1 1 1\n';
  fs.writeFileSync(victimCube, victimText);

  const longA = 'Cine_2025_TealOrange_Grade_Camera_Version_A';
  const longB = 'Cine_2025_TealOrange_Grade_Camera_Version_B';
  const longImport = await page.evaluate(async ({ cube, longA, longB }) => {
    const b = window.photoStudio;
    const a = await b.lutsImport({ name: longA + '.cube', text: cube });
    const bb = await b.lutsImport({ name: longB + '.cube', text: cube });
    await window.PhotoStudioFiltersUI.refreshLibrary();
    return { a, bb, list: window.PhotoStudioFilters.listLuts().map((l) => l.id) };
  }, { cube: warmCube, longA, longB });
  check('long LUT names sharing a 40-char prefix get distinct ids and files', longImport.a.ok === true && longImport.bb.ok === true && longImport.a.lut.id !== longImport.bb.lut.id && longImport.a.lut.file !== longImport.bb.lut.file && longImport.list.length === 2 && longImport.list.includes(longImport.a.lut.id) && longImport.list.includes(longImport.bb.lut.id) && fs.existsSync(path.join(lutsDir, longImport.a.lut.file)) && fs.existsSync(path.join(lutsDir, longImport.bb.lut.file)), JSON.stringify(longImport).slice(0, 400));

  const slugClash = await page.evaluate(async (cube) => {
    const b = window.photoStudio;
    const one = await b.lutsImport({ name: 'Slug Clash.cube', text: cube });
    const two = await b.lutsImport({ name: 'slug-clash.cube', text: cube });
    const again = await b.lutsImport({ name: 'Slug Clash.cube', text: cube });
    return { one, two, again };
  }, warmCube);
  check('names that normalize to the same slug do not overwrite each other, the same name still replaces', slugClash.one.ok === true && slugClash.two.ok === true && slugClash.again.ok === true && slugClash.one.existed === false && slugClash.two.existed === false && slugClash.again.existed === true && slugClash.one.lut.id === 'lut:slug-clash' && slugClash.two.lut.id !== slugClash.one.lut.id && slugClash.again.lut.id === slugClash.one.lut.id && fs.existsSync(path.join(lutsDir, slugClash.two.lut.file)), JSON.stringify(slugClash).slice(0, 400));

  const symlinkPath = path.join(lutsDir, 'victim-link.cube');
  fs.symlinkSync(victimCube, symlinkPath);
  const symEntry = await page.evaluate(async () => {
    const b = window.photoStudio;
    const list = await b.lutsList();
    const read = await b.lutsRead({ id: 'lut:victim-link' });
    const imp = await b.lutsImport({ name: 'victim-link.cube', text: 'TITLE "X"\nLUT_1D_SIZE 2\n1 1 1\n0 0 0\n' });
    const rm = await b.lutsRemove({ id: 'lut:victim-link' });
    return { ids: list.luts.map((l) => l.id), read, imp, rm };
  });
  check('a symlinked .cube entry is ignored, cannot be read, overwritten or removed', !symEntry.ids.includes('lut:victim-link') && symEntry.read.ok === false && symEntry.imp.ok === false && symEntry.rm.ok === false && fs.readFileSync(victimCube, 'utf8') === victimText && fs.lstatSync(symlinkPath).isSymbolicLink(), JSON.stringify(symEntry).slice(0, 400));
  fs.unlinkSync(symlinkPath);

  const outsideIndex = path.join(victimDir, 'outside-index.json');
  fs.writeFileSync(outsideIndex, '{"keep":true}');
  fs.renameSync(path.join(lutsDir, 'index.json'), path.join(lutsDir, 'index.real.json'));
  fs.symlinkSync(outsideIndex, path.join(lutsDir, 'index.json'));
  const symMeta = await page.evaluate(async (cube) => {
    const b = window.photoStudio;
    const imp = await b.lutsImport({ name: 'meta-link-test.cube', text: cube });
    const list = await b.lutsListSync();
    return { imp, listed: list.luts.some((l) => l.id === 'lut:meta-link-test') };
  }, warmCube);
  check('a symlinked index.json is refused for writes and ignored for reads', symMeta.imp.ok === false && /符号链接/.test(symMeta.imp.error || '') && symMeta.listed === false && !fs.existsSync(path.join(lutsDir, 'meta-link-test.cube')) && fs.readFileSync(outsideIndex, 'utf8') === '{"keep":true}', JSON.stringify(symMeta).slice(0, 300));
  fs.unlinkSync(path.join(lutsDir, 'index.json'));
  fs.renameSync(path.join(lutsDir, 'index.real.json'), path.join(lutsDir, 'index.json'));
  fs.unlinkSync(outsideIndex);

  const realLutsDir = lutsDir + '.real';
  fs.renameSync(lutsDir, realLutsDir);
  fs.symlinkSync(victimDir, lutsDir);
  const symDir = await page.evaluate(async (cube) => {
    const b = window.photoStudio;
    const list = await b.lutsListSync();
    const imp = await b.lutsImport({ name: 'dir-link-test.cube', text: cube });
    const rm = await b.lutsRemove({ id: 'lut:victim' });
    const rmAgain = await b.lutsRemove({ id: 'lut:dir-link-test' });
    return { list, imp, rm, rmAgain };
  }, warmCube);
  check('a symlinked LUT library directory is ignored and cannot be written or removed through', symDir.list.ok === true && symDir.list.luts.length === 0 && symDir.imp.ok === false && /符号链接/.test(symDir.imp.error || '') && symDir.rm.ok === false && /符号链接/.test(symDir.rm.error || '') && symDir.rmAgain.ok === false && !fs.existsSync(path.join(victimDir, 'dir-link-test.cube')) && fs.readFileSync(victimCube, 'utf8') === victimText, JSON.stringify(symDir).slice(0, 400));
  fs.unlinkSync(lutsDir);
  fs.renameSync(realLutsDir, lutsDir);

  const lazySync = await page.evaluate(() => {
    const F = window.PhotoStudioFilters;
    F.clearLuts(); // simulate a fresh renderer: metadata-only stubs, no .cube text loaded
    const list = window.photoStudio.lutsListSync();
    for (const lut of list.luts) F.registerLutStub(lut);
    const loadedBefore = F.isLutLoaded('lut:slug-clash');
    const out = F.applyToImageData({ data: new Uint8ClampedArray([10, 20, 30, 255]), width: 1, height: 1 }, 'lut:slug-clash', 100);
    return { ids: F.listLuts().map((l) => l.id), loadedBefore, loadedAfter: F.isLutLoaded('lut:slug-clash'), out: Array.from(out.data) };
  });
  check('a metadata-only registry hydrates one LUT through the sync loader on first use', lazySync.ids.includes('lut:slug-clash') && lazySync.loadedBefore === false && lazySync.loadedAfter === true && lazySync.out[0] !== 10, JSON.stringify(lazySync).slice(0, 300));

  // legacy index entries ({name} only) are parsed once and migrated with cached type/size
  const indexPath = path.join(lutsDir, 'index.json');
  const indexBefore = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  const legacySlug = 'slug-clash';
  indexBefore[legacySlug] = { name: indexBefore[legacySlug].name };
  fs.writeFileSync(indexPath, JSON.stringify(indexBefore, null, 2));
  const legacyMigrated = await page.evaluate(async () => {
    const list = await window.photoStudio.lutsListSync();
    return { item: list.luts.find((l) => l.id === 'lut:slug-clash') };
  });
  const indexAfter = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  check('legacy index entries are listed from parsed metadata and migrated with cached type/size', Boolean(legacyMigrated.item) && legacyMigrated.item.name === 'Slug Clash' && legacyMigrated.item.type === '3d' && legacyMigrated.item.size === 2 && indexAfter[legacySlug] && indexAfter[legacySlug].type === '3d' && indexAfter[legacySlug].size === 2 && indexAfter[legacySlug].name === 'Slug Clash', JSON.stringify({ item: legacyMigrated.item, after: indexAfter[legacySlug] }).slice(0, 300));

  // listing caps at 64 entries even if more .cube files were copied into the library by hand
  const capFiles = [];
  for (let i = 0; i < 66; i++) {
    const f = 'cap-' + String(i).padStart(2, '0') + '.cube';
    fs.writeFileSync(path.join(lutsDir, f), victimText);
    capFiles.push(f);
  }
  const capped = await page.evaluate(async () => {
    const list = await window.photoStudio.lutsListSync();
    return { ok: list.ok, count: list.luts.length, ids: list.luts.map((l) => l.id) };
  });
  for (const f of capFiles) fs.unlinkSync(path.join(lutsDir, f));
  check('listing caps the library at 64 LUTs when extra files exist on disk', capped.ok === true && capped.count === 64 && capped.ids.every((id) => /^lut:cap-\d\d$/.test(id)), JSON.stringify(capped).slice(0, 200));
  const afterCap = await page.evaluate(async () => window.photoStudio.lutsListSync());
  check('the library lists normally again once the extra files are gone', afterCap.ok === true && afterCap.luts.length === 4 && afterCap.luts.some((l) => l.id === 'lut:slug-clash'), JSON.stringify(afterCap).slice(0, 300));

  if (process.platform !== 'win32') {
    const roImport = await page.evaluate(async (cube) => {
      await window.photoStudio.lutsImport({ name: 'ro-test.cube', text: cube });
      await window.PhotoStudioFiltersUI.refreshLibrary();
      window.PhotoStudioFiltersUI.selectFilter('lut:ro-test');
      return window.PhotoStudioFilters.listLuts().map((l) => l.id);
    }, warmCube);
    fs.chmodSync(lutsDir, 0o555);
    const roRemove = await page.evaluate(async () => {
      const res = await window.PhotoStudioFiltersUI.removeSelectedLut();
      return { res, luts: window.PhotoStudioFilters.listLuts().map((l) => l.id) };
    });
    fs.chmodSync(lutsDir, 0o755);
    check('a failed LUT removal returns ok:false and keeps the LUT registered', roImport.includes('lut:ro-test') && roRemove.res.ok === false && /移除 LUT 失败/.test(roRemove.res.error || '') && roRemove.luts.includes('lut:ro-test') && fs.existsSync(path.join(lutsDir, 'ro-test.cube')), JSON.stringify(roRemove).slice(0, 300));
    const roRemove2 = await page.evaluate(async () => {
      window.PhotoStudioFiltersUI.selectFilter('lut:ro-test');
      const res = await window.PhotoStudioFiltersUI.removeSelectedLut();
      return { res, luts: window.PhotoStudioFilters.listLuts().map((l) => l.id) };
    });
    check('the same LUT can be removed once the library is writable again', roRemove2.res.ok === true && !roRemove2.luts.includes('lut:ro-test') && !fs.existsSync(path.join(lutsDir, 'ro-test.cube')), JSON.stringify(roRemove2).slice(0, 200));
  }

  const noPersistPath = path.join(lutInputsDir, 'nopersist-e2e.cube');
  fs.writeFileSync(noPersistPath, invertCube);
  const noPersist = await page.evaluate(async (p) => {
    const D = window.PhotoStudioDebug;
    const zero = await D.ai.runTool('apply_filter', { lut_path: p, intensity: 0 });
    const badLayer = await D.ai.runTool('apply_filter', { lut_path: p, as_layer: 'maybe', intensity: 100 });
    return { zero, badLayer, luts: window.PhotoStudioFilters.listLuts().map((l) => l.id) };
  }, noPersistPath);
  check('a failing apply_filter with lut_path does not persist the import', noPersist.zero.ok === false && /intensity 为 0/.test(noPersist.zero.error || '') && noPersist.badLayer.ok === false && /as_layer/.test(noPersist.badLayer.error || '') && !noPersist.luts.includes('lut:nopersist-e2e') && !fs.existsSync(path.join(lutsDir, 'nopersist-e2e.cube')), JSON.stringify(noPersist).slice(0, 300));

  // ---- 11. global health ----
  const finalState = await page.evaluate(() => { const D = window.PhotoStudioDebug; const doc = D.activeDoc(); return { count: doc.layers.length, compose: window.__composeHash(), modal: D.state.modal }; });
  check('document is back to the 2-layer baseline with no modal open', finalState.count === 2 && finalState.compose === base.compose && finalState.modal === null, JSON.stringify(finalState));
  check('no page errors during the filter flow', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  check('no console errors during the filter flow', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

  const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
  fs.writeFileSync(path.join(outDir, 'e2e-filters-results.json'), JSON.stringify(summary, null, 2));
  console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
  await electronApp.close();
  try { fs.rmSync(tempUserData, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exitCode = summary.failed ? 1 : 0;
} catch (e) {
  console.error('FILTERS E2E THREW', e && e.stack || e);
  try { await electronApp.close(); } catch (_) {}
  try { fs.rmSync(tempUserData, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exitCode = 1;
}
