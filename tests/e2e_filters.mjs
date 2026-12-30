// PhotoStudio — 滤镜库 E2E (real Electron window via Playwright).
// Covers: 滤镜 menu → 滤镜库 dialog, thumbnails/categories, live preview, intensity,
// cancel restores, apply to layer / all layers + undo, non-destructive filter adjustment
// layer + edit + undo, AI tools (list_filters / apply_filter) and MCP tools
// (photo_list_filters / photo_apply_filter).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const { _electron: electron } = require('playwright');
const outDir = path.join(root, 'tests', 'out', 'filters');
fs.mkdirSync(outDir, { recursive: true });
const checks = [];
function check(name, ok, detail = '') {
  const clean = String(detail).split(root).join('<repo>').replace(/\/Users\/[^\s"'\]]+/g, '<home>').slice(0, 500);
  checks.push({ name, ok: Boolean(ok), detail: clean });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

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
  await page.waitForTimeout(350);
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
  await page.waitForTimeout(350);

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

  // ---- 11. global health ----
  const finalState = await page.evaluate(() => { const D = window.PhotoStudioDebug; const doc = D.activeDoc(); return { count: doc.layers.length, compose: window.__composeHash(), modal: D.state.modal }; });
  check('document is back to the 2-layer baseline with no modal open', finalState.count === 2 && finalState.compose === base.compose && finalState.modal === null, JSON.stringify(finalState));
  check('no page errors during the filter flow', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  check('no console errors during the filter flow', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

  const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
  fs.writeFileSync(path.join(outDir, 'e2e-filters-results.json'), JSON.stringify(summary, null, 2));
  console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
  await electronApp.close();
  process.exitCode = summary.failed ? 1 : 0;
} catch (e) {
  console.error('FILTERS E2E THREW', e && e.stack || e);
  try { await electronApp.close(); } catch (_) {}
  process.exitCode = 1;
}
