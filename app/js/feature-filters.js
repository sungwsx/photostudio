/* PhotoStudio — 滤镜库 UI（滤镜菜单 → 滤镜库…）。
 *
 * 依赖：js/engine.js（PS）、filters.js（PhotoStudioFilters）、js/app.js（PhotoStudioDebug）。
 * 通过 app.js 里的 PhotoStudioDebug 钩子访问编辑器内部状态，避免改动 app.js 的大量代码。
 * 对话框的静态结构在 index.html（#dialog-filters），样式在 styles.css（.filters-*）。
 */
(function () {
  'use strict';

  const PS = window.PhotoStudioEngine;
  const F = window.PhotoStudioFilters;
  const D = window.PhotoStudioDebug;
  if (!PS || !F || !D) return;

  const esc = D.esc || ((s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const clamp = PS.clamp;

  const THUMB_W = 168, THUMB_H = 112;
  const PREVIEW_MAX_W = 340, PREVIEW_MAX_H = 220;

  const ui = {
    open: false,
    docId: null,
    category: 'all',
    filterId: null,
    intensity: 100,
    scope: 'layer',
    asLayer: false,
    editLayerId: null,
    originalParams: null,
    applied: false,
    pendingLive: false,
    lastLive: 0,
    liveTimer: null,
    previewBase: null,
    thumbs: new Map(),
    previewRaf: false
  };

  const els = {};

  function $(id) { return document.getElementById(id); }

  /* ------------------------------------------------------------------ */
  /* Imported .cube LUT library (userData/luts via preload IPC)          */
  /* ------------------------------------------------------------------ */

  // The library list is metadata only (id / name / type / size); .cube text is read one LUT at a
  // time — asynchronously when the gallery opens, or through the sync loader on first use
  // (e.g. a filter adjustment layer referencing "lut:<slug>" while composing a restored document).
  function applyLibraryMeta(luts) {
    if (!Array.isArray(luts)) return;
    const ids = new Set();
    for (const lut of luts) {
      try { ids.add(F.registerLutStub(lut).id); } catch (_) { /* skip malformed */ }
    }
    for (const existing of F.listLuts()) {
      if (!ids.has(existing.id)) F.unregisterLut(existing.id);
    }
  }

  function installLutLoader() {
    try {
      if (typeof F.setLutLoader !== 'function') return;
      F.setLutLoader((id) => {
        try {
          const bridge = window.photoStudio;
          if (!bridge || typeof bridge.lutsReadSync !== 'function') return null;
          const res = bridge.lutsReadSync({ id });
          if (res && res.ok && res.lut && typeof res.lut.text === 'string') return res.lut.text;
        } catch (_) { /* ignore */ }
        return null;
      });
    } catch (_) { /* ignore */ }
  }

  function loadLibrarySync() {
    installLutLoader();
    try {
      const bridge = window.photoStudio;
      if (!bridge || typeof bridge.lutsListSync !== 'function') return;
      const res = bridge.lutsListSync();
      if (res && res.ok) applyLibraryMeta(res.luts);
    } catch (_) { /* library unavailable (e.g. plain browser) */ }
  }

  async function refreshLibrary() {
    try {
      const bridge = window.photoStudio;
      if (!bridge || typeof bridge.lutsList !== 'function') return false;
      const res = await bridge.lutsList();
      if (!res || !res.ok) return false;
      applyLibraryMeta(res.luts);
      if (typeof bridge.lutsRead === 'function') {
        const missing = F.listLuts().filter((l) => !F.isLutLoaded(l.id));
        await Promise.all(missing.map(async (meta) => {
          try {
            const one = await bridge.lutsRead({ id: meta.id });
            if (one && one.ok && one.lut && typeof one.lut.text === 'string') {
              F.registerLut({ id: one.lut.id || meta.id, name: one.lut.name || meta.name, cube: one.lut.text });
            }
          } catch (_) { /* keep the metadata stub */ }
        }));
      }
      return true;
    } catch (_) { /* ignore */ }
    return false;
  }

  function currentDoc() {
    const doc = D.activeDoc();
    return doc || null;
  }

  function refreshAfterChange() {
    D.renderCanvas();
    D.renderLayers();
    D.renderProperties();
    D.updateStatus();
  }

  /* ------------------------------------------------------------------ */
  /* Thumbnails + preview base (built from the current composite)        */
  /* ------------------------------------------------------------------ */

  function buildThumbs(doc) {
    const scale = Math.max(THUMB_W / doc.width, THUMB_H / doc.height);
    const sw = Math.max(THUMB_W, Math.round(doc.width * scale));
    const sh = Math.max(THUMB_H, Math.round(doc.height * scale));
    const comp = D.composeDoc(doc, sw, sh, { noPreview: true });
    const base = PS.createCanvas(THUMB_W, THUMB_H);
    const bctx = base.getContext('2d');
    bctx.drawImage(comp, Math.round((sw - THUMB_W) / 2), Math.round((sh - THUMB_H) / 2), THUMB_W, THUMB_H, 0, 0, THUMB_W, THUMB_H);
    const thumbs = new Map();
    for (const f of F.list()) {
      try {
        const c = F.applyToCanvas(base, f.id, f.default_intensity);
        thumbs.set(f.id, c.toDataURL('image/jpeg', 0.86));
      } catch (_) { /* unreadable LUT etc. — card renders without a thumbnail */ }
    }
    return thumbs;
  }

  function buildPreviewBase(doc) {
    const scale = Math.min(PREVIEW_MAX_W / doc.width, PREVIEW_MAX_H / doc.height);
    const pw = Math.max(1, Math.round(doc.width * scale));
    const ph = Math.max(1, Math.round(doc.height * scale));
    return D.composeDoc(doc, pw, ph, { noPreview: true });
  }

  /* ------------------------------------------------------------------ */
  /* Rendering the dialog                                                */
  /* ------------------------------------------------------------------ */

  function renderCategories() {
    const cats = [{ id: 'all', name: '全部' }].concat(F.CATEGORIES.map((c) => ({ id: c.id, name: c.name })));
    if (F.listLuts().length) cats.push({ id: 'lut', name: 'LUT' });
    els.cats.innerHTML = cats.map((c) => {
      const active = ui.category === c.id;
      return `<button type="button" class="filter-cat${active ? ' active' : ''}" role="tab" aria-selected="${active}" data-filter-cat="${esc(c.id)}">${esc(c.name)}</button>`;
    }).join('') + `<button type="button" class="filters-import-btn" id="filters-import-lut" data-testid="filters-import-lut" title="导入 .cube LUT（1D/3D，离线保存在本机）">导入 .cube LUT…</button>`;
  }

  function renderGrid() {
    const list = F.list().filter((f) => ui.category === 'all' || f.category === ui.category);
    els.grid.innerHTML = list.map((f) => {
      const sel = ui.filterId === f.id;
      return `<button type="button" class="filter-card${sel ? ' selected' : ''}" role="option" aria-selected="${sel}" data-filter-id="${esc(f.id)}" title="${esc(f.description)}"><img src="${ui.thumbs.get(f.id) || ''}" alt="${esc(f.name)} 预览" draggable="false"><span>${esc(f.name)}</span></button>`;
    }).join('');
  }

  function drawPreview() {
    const base = ui.previewBase;
    if (!base || !els.preview) return;
    if (els.preview.width !== base.width || els.preview.height !== base.height) {
      els.preview.width = base.width;
      els.preview.height = base.height;
    }
    const ctx = els.preview.getContext('2d');
    ctx.clearRect(0, 0, els.preview.width, els.preview.height);
    if (ui.filterId) {
      try {
        ctx.drawImage(F.applyToCanvas(base, ui.filterId, ui.intensity), 0, 0);
      } catch (_) {
        ctx.drawImage(base, 0, 0);
      }
    } else {
      ctx.drawImage(base, 0, 0);
    }
  }

  // Live preview on the main canvas (through doc.adjustPreview) — or on the edited
  // filter adjustment layer when the gallery was opened from “编辑调整…”.
  function setLivePreview() {
    const doc = currentDoc();
    if (!doc || !ui.open) return;
    if (ui.editLayerId) {
      const layer = doc.layers.find((l) => l.id === ui.editLayerId);
      if (layer && layer.adjustment && ui.filterId) {
        layer.adjustment.params = { filter: ui.filterId, intensity: ui.intensity };
      }
      D.renderCanvas();
      return;
    }
    if (!ui.filterId) {
      if (doc.adjustPreview && doc.adjustPreview.type === 'filter') doc.adjustPreview = null;
      D.renderCanvas();
      return;
    }
    const prev = doc.adjustPreview && doc.adjustPreview.type === 'filter' ? doc.adjustPreview.cache : new Map();
    doc.adjustPreview = { type: 'filter', params: { filter: ui.filterId, intensity: ui.intensity }, scope: ui.asLayer ? 'layer' : ui.scope, cache: prev || new Map() };
    D.renderCanvas();
  }

  function schedulePreview() {
    if (ui.previewRaf) return;
    ui.previewRaf = true;
    requestAnimationFrame(() => {
      ui.previewRaf = false;
      if (!ui.open) return;
      drawPreview();
      const def = ui.filterId ? F.get(ui.filterId) : null;
      if (def && def.heavy) return; // heavy filters update the main canvas on release / selection only
      const now = performance.now();
      if (now - ui.lastLive > 70) {
        ui.lastLive = now;
        setLivePreview();
      } else if (!ui.liveTimer) {
        ui.liveTimer = setTimeout(() => {
          ui.liveTimer = null;
          if (ui.open) { ui.lastLive = performance.now(); setLivePreview(); }
        }, 80);
      }
    });
  }

  function syncControls() {
    const edit = Boolean(ui.editLayerId);
    const def = ui.filterId ? F.get(ui.filterId) : null;
    els.title.textContent = edit ? '编辑滤镜图层' : '滤镜库';
    els.intensity.disabled = !def;
    els.intensity.value = String(ui.intensity);
    els.intensityVal.textContent = ui.intensity + '%';
    els.apply.disabled = !def;
    if (def) {
      els.name.textContent = def.imported ? def.name + ' · LUT' : def.name + ' · ' + def.en;
      els.desc.textContent = def.description + '（' + def.category_name + ' · 默认强度 ' + def.default_intensity + '%）';
    } else {
      els.name.textContent = '未选择滤镜';
      els.desc.textContent = '从左侧选择一个滤镜，右侧预览会实时显示效果。';
    }
    if (els.removeLut) els.removeLut.hidden = !(def && def.imported);
    const scopeRadios = document.querySelectorAll('input[name="filters-scope"]');
    scopeRadios.forEach((r) => {
      r.checked = r.value === (edit ? 'layer' : ui.scope);
      r.disabled = edit || ui.asLayer;
    });
    if (els.asLayerRow) els.asLayerRow.style.display = edit ? 'none' : '';
    els.asLayer.checked = !edit && ui.asLayer;
    els.note.textContent = edit
      ? '修改会实时预览；取消可恢复，应用后仍是非破坏滤镜图层。'
      : (ui.asLayer
        ? '将在当前图层上方新建滤镜调整图层（非破坏，可随时在属性面板点“编辑调整…”修改）。'
        : '画布上会实时预览。取消即可恢复原始像素；应用后可随时按 ⌘Z 撤销。');
  }

  function selectFilter(id) {
    const def = F.get(id);
    if (!def) return;
    ui.filterId = def.id;
    ui.intensity = def.default_intensity;
    ui.pendingLive = false;
    document.querySelectorAll('.filter-card').forEach((c) => {
      const sel = c.dataset.filterId === def.id;
      c.classList.toggle('selected', sel);
      c.setAttribute('aria-selected', sel ? 'true' : 'false');
    });
    syncControls();
    drawPreview();
    setLivePreview();
  }

  /* ------------------------------------------------------------------ */
  /* Open / cancel / apply                                               */
  /* ------------------------------------------------------------------ */

  async function open(opts) {
    opts = opts || {};
    const doc = currentDoc();
    if (!doc) { D.showToast('请先打开文档。', 'warn'); return false; }
    if (!doc.layers || !doc.layers.length) { D.showToast('文档没有可应用滤镜的图层。', 'warn'); return false; }
    if (D.state.modal && D.state.modal !== 'dialog-filters') D.closeModal();
    await refreshLibrary();
    let editLayer = null;
    if (opts.editLayerId) {
      const layer = doc.layers.find((l) => l.id === opts.editLayerId);
      if (layer && layer.adjustment && layer.adjustment.type === 'filter') editLayer = layer;
    }
    ui.open = true;
    ui.docId = doc.id;
    ui.category = 'all';
    ui.scope = 'layer';
    ui.asLayer = false;
    ui.applied = false;
    ui.pendingLive = false;
    ui.editLayerId = editLayer ? editLayer.id : null;
    ui.originalParams = editLayer ? { ...(editLayer.adjustment.params || {}) } : null;
    ui.filterId = null;
    ui.intensity = 100;
    ui.previewBase = buildPreviewBase(doc);
    ui.thumbs = buildThumbs(doc);
    if (editLayer) {
      const id = F.resolve(editLayer.adjustment.params && editLayer.adjustment.params.filter);
      if (id) {
        ui.filterId = id;
        const rawIntensity = editLayer.adjustment.params.intensity;
        const defIntensity = F.get(id).default_intensity;
        const parsedIntensity = rawIntensity == null || rawIntensity === '' ? NaN : Number(rawIntensity);
        ui.intensity = clamp(Math.round(Number.isFinite(parsedIntensity) ? parsedIntensity : defIntensity), 0, 100);
      }
    }
    renderCategories();
    renderGrid();
    syncControls();
    D.openModal('dialog-filters');
    drawPreview();
    if (ui.filterId) setLivePreview(); else D.renderCanvas();
    return true;
  }

  // Called by app.js closeModal() whenever the dialog is dismissed (取消 / × / 背景 / Esc).
  function cancel() {
    const doc = currentDoc();
    if (ui.editLayerId && doc && ui.originalParams && !ui.applied) {
      const layer = doc.layers.find((l) => l.id === ui.editLayerId);
      if (layer && layer.adjustment) layer.adjustment.params = { ...ui.originalParams };
    }
    if (doc && doc.adjustPreview && doc.adjustPreview.type === 'filter') doc.adjustPreview = null;
    if (ui.liveTimer) { clearTimeout(ui.liveTimer); ui.liveTimer = null; }
    ui.open = false;
    ui.editLayerId = null;
    ui.originalParams = null;
    ui.applied = false;
    ui.pendingLive = false;
    ui.previewBase = null;
    ui.thumbs = new Map();
    if (doc) D.renderCanvas();
  }

  function applySelection() {
    const doc = currentDoc();
    if (!doc || !ui.open) return;
    if (!ui.filterId) { D.showToast('请先选择一个滤镜。', 'warn'); return; }
    const def = F.get(ui.filterId);
    const intensity = clamp(Math.round(ui.intensity), 0, 100);

    if (ui.editLayerId) {
      const layer = doc.layers.find((l) => l.id === ui.editLayerId);
      if (!layer || !layer.adjustment) { D.showToast('滤镜图层不存在。', 'warn'); D.closeModal(); return; }
      layer.adjustment.params = { filter: ui.filterId, intensity };
      ui.applied = true;
      D.closeModal();
      D.pushHistory('编辑滤镜图层');
      refreshAfterChange();
      D.showToast('滤镜图层已更新为「' + def.name + '」 · 按 ⌘Z 撤销');
      return;
    }

    if (intensity <= 0) { D.showToast('强度为 0 不会改变任何像素 — 请调高强度。', 'warn'); return; }

    if (ui.asLayer) {
      const layer = D.createLayer({
        name: ('滤镜 · ' + def.name).slice(0, 60),
        type: 'adjustment',
        canvas: PS.createCanvas(doc.width, doc.height),
        adjustment: { type: 'filter', params: { filter: ui.filterId, intensity } }
      });
      const active = D.activeLayer(doc);
      const idx = active ? doc.layers.findIndex((l) => l.id === active.id) : doc.layers.length - 1;
      doc.layers.splice(idx + 1, 0, layer);
      doc.activeLayerId = layer.id;
      ui.applied = true;
      D.closeModal();
      D.pushHistory('滤镜 · ' + def.name);
      refreshAfterChange();
      D.showToast('已添加滤镜图层「' + def.name + '」 · 在属性面板点“编辑调整…”可修改');
      return;
    }

    const targets = ui.scope === 'all'
      ? doc.layers.filter((l) => l.type !== 'adjustment' && l.canvas)
      : [D.activeLayer(doc)].filter(Boolean);
    if (!targets.length) { D.showToast('没有可应用滤镜的图层。', 'warn'); return; }
    if (targets.length === 1 && targets[0].type === 'adjustment') {
      D.showToast('调整图层没有像素可应用滤镜 — 可勾选“创建为滤镜图层”。', 'warn');
      return;
    }
    let outputs;
    try {
      outputs = targets.map((layer) => F.applyToCanvas(layer.canvas, ui.filterId, intensity));
    } catch (err) {
      D.showToast('应用滤镜失败：' + (err && err.message ? err.message : String(err)), 'warn');
      return;
    }
    targets.forEach((layer, i) => { layer.canvas = outputs[i]; });
    ui.applied = true;
    D.closeModal();
    D.pushHistory('滤镜 · ' + def.name);
    refreshAfterChange();
    D.showToast('已应用滤镜「' + def.name + '」到 ' + targets.length + ' 个图层 · 按 ⌘Z 撤销');
  }

  /* ------------------------------------------------------------------ */
  /* LUT import / remove                                                 */
  /* ------------------------------------------------------------------ */

  // payload: { dialog: true } | { path } | { name, text }. Saves into the local LUT library
  // (userData/luts) via main.js, then registers it in the in-page filter registry.
  async function importLut(payload) {
    const bridge = window.photoStudio;
    if (!bridge || typeof bridge.lutsImport !== 'function') {
      return { ok: false, error: '当前环境不支持导入 .cube LUT。' };
    }
    let res;
    try { res = await bridge.lutsImport(payload || {}); } catch (err) {
      res = { ok: false, error: '导入 LUT 失败：' + (err && err.message ? err.message : String(err)) };
    }
    if (!res || res.canceled) return res || { canceled: true };
    if (!res.ok) {
      D.showToast(res.error || '导入 LUT 失败。', 'warn');
      return res;
    }
    let info;
    try {
      info = F.registerLut({ id: res.lut.id, name: res.lut.name, cube: res.lut.text });
      res.lut.id = info.id;
    } catch (err) {
      const msg = '无效的 .cube LUT：' + (err && err.message ? err.message : String(err));
      D.showToast(msg, 'warn');
      return { ok: false, error: msg };
    }
    const doc = currentDoc();
    if (ui.open && doc) {
      ui.category = 'lut';
      ui.thumbs = buildThumbs(doc);
      renderCategories();
      renderGrid();
      selectFilter(info.id);
    }
    D.showToast('已导入 LUT「' + info.name + '」 · 保存在本机滤镜库');
    return res;
  }

  async function importFromDialog() {
    return importLut({ dialog: true });
  }

  async function removeSelectedLut() {
    const def = ui.filterId ? F.get(ui.filterId) : null;
    if (!def || !def.imported) return { ok: false, error: '当前选中的不是导入的 LUT。' };
    const id = def.id;
    const bridge = window.photoStudio;
    let res = { ok: true };
    if (bridge && typeof bridge.lutsRemove === 'function') {
      try { res = await bridge.lutsRemove({ id }); } catch (err) {
        res = { ok: false, error: '移除 LUT 失败：' + (err && err.message ? err.message : String(err)) };
      }
    }
    if (!res || !res.ok) {
      D.showToast((res && res.error) || '移除 LUT 失败。', 'warn');
      return res || { ok: false };
    }
    F.unregisterLut(id);
    ui.filterId = null;
    ui.pendingLive = false;
    const doc = currentDoc();
    if (doc && doc.adjustPreview && doc.adjustPreview.type === 'filter') {
      doc.adjustPreview = null;
      D.renderCanvas();
    }
    if (ui.open && doc) {
      if (ui.category === 'lut' && !F.listLuts().length) ui.category = 'all';
      ui.thumbs = buildThumbs(doc);
      renderCategories();
      renderGrid();
      syncControls();
      drawPreview();
    }
    D.showToast('已从滤镜库移除 LUT「' + def.name + '」（已应用到像素的滤镜不受影响）');
    return res;
  }

  /* ------------------------------------------------------------------ */
  /* AI tool / MCP handlers (called from app.js)                         */
  /* ------------------------------------------------------------------ */

  function listTool() {
    return {
      ok: true,
      count: F.list().length,
      categories: F.CATEGORIES.map((c) => ({ id: c.id, name: c.name })),
      filters: F.list(),
      luts: F.listLuts()
    };
  }

  // Options that can be rejected before doing any work (used by the lut_path path so a failing
  // call never persists a new import).
  function validateApplyOptions(args) {
    if (args.intensity !== undefined && args.intensity !== null && args.intensity !== '') {
      const n = Number(args.intensity);
      if (!Number.isFinite(n)) return { ok: false, error: 'intensity 必须是 0..100 的数字（收到 ' + JSON.stringify(args.intensity) + '）。' };
      if (Math.round(clamp(n, 0, 100)) <= 0) return { ok: false, error: 'intensity 为 0 不会产生任何变化。未应用。' };
    }
    if (args.as_layer !== undefined && args.as_layer !== null && args.as_layer !== '') {
      if (typeof args.as_layer !== 'boolean' && args.as_layer !== 'true' && args.as_layer !== 'false') {
        return { ok: false, error: 'as_layer 必须是 true 或 false。' };
      }
    }
    return { ok: true };
  }

  function applyTool(doc, args) {
    args = args || {};
    if (!doc) return { ok: false, error: '没有打开的文档。' };
    // lut_path: import a .cube file into the local library, then apply it (async).
    if (typeof args.lut_path === 'string' && args.lut_path.trim()) {
      const lutPath = args.lut_path.trim();
      const bridge = window.photoStudio;
      if (!bridge || typeof bridge.lutsImport !== 'function') {
        return { ok: false, error: '当前环境不支持导入 .cube LUT（lut_path）。' };
      }
      const pre = validateApplyOptions(args);
      if (!pre.ok) return pre;
      return Promise.resolve(bridge.lutsImport({ path: lutPath })).then((res) => {
        if (!res || !res.ok) return { ok: false, error: (res && res.error) || ('导入 LUT 失败：' + lutPath) };
        let info;
        try { info = F.registerLut({ id: res.lut.id, name: res.lut.name, cube: res.lut.text }); } catch (err) {
          const msg = '无效的 .cube LUT：' + (err && err.message ? err.message : String(err));
          if (res.existed === false && bridge && typeof bridge.lutsRemove === 'function') {
            return Promise.resolve(bridge.lutsRemove({ id: res.lut.id })).catch(() => null).then(() => ({ ok: false, error: msg }));
          }
          return { ok: false, error: msg };
        }
        let out;
        try { out = applyTool(doc, Object.assign({}, args, { filter: info.id, lut_path: undefined })); }
        catch (err) { out = { ok: false, error: (err && err.message) || String(err) }; }
        if (out && out.ok) { out.lut_path = lutPath; out.lut_id = info.id; out.imported = true; return out; }
        // Applying failed after the import: roll the new library entry back (never remove one that already existed).
        // Unregister only once the file is really gone; if the removal fails, keep memory in step with disk
        // and report it in the error instead of silently leaving an orphaned LUT.
        if (res.existed === false) {
          const rollback = (rm) => {
            if (rm && rm.ok) { F.unregisterLut(info.id); return out; }
            if (out && typeof out === 'object') {
              out.error = (out.error || '应用滤镜失败。') + '；新导入的 LUT 未能从滤镜库回滚：' + ((rm && rm.error) || '未知错误');
            }
            return out;
          };
          if (bridge && typeof bridge.lutsRemove === 'function') {
            return Promise.resolve(bridge.lutsRemove({ id: info.id }))
              .catch((err) => ({ ok: false, error: err && err.message ? err.message : String(err) }))
              .then(rollback);
          }
          F.unregisterLut(info.id);
        }
        return out;
      }).catch((err) => ({ ok: false, error: '导入 LUT 失败：' + (err && err.message ? err.message : String(err)) }));
    }
    const q = args.filter != null ? args.filter : (args.id != null ? args.id : args.name);
    if (q === undefined || q === null || q === '') {
      return { ok: false, error: '缺少 filter 参数（滤镜 id 或中文名，例如 "vintage" / "复古"）。可用：' + F.list().map((f) => f.id).join(', ') + '。' };
    }
    const id = F.resolve(q);
    if (!id) {
      return { ok: false, error: '未知滤镜 ' + JSON.stringify(q) + '。可用：' + F.list().map((f) => f.id + '（' + f.name + '）').join('、') + '。' };
    }
    const def = F.get(id);
    const notes = [];
    let intensity = def.default_intensity;
    if (args.intensity !== undefined && args.intensity !== null && args.intensity !== '') {
      const n = Number(args.intensity);
      if (!Number.isFinite(n)) return { ok: false, error: 'intensity 必须是 0..100 的数字（收到 ' + JSON.stringify(args.intensity) + '）。' };
      const c = Math.round(clamp(n, 0, 100));
      if (c !== n) notes.push('intensity 已限制为 ' + c);
      intensity = c;
    }
    if (intensity <= 0) return { ok: false, error: 'intensity 为 0 不会产生任何变化。未应用。' };
    let asLayer = false;
    if (args.as_layer !== undefined && args.as_layer !== null && args.as_layer !== '') {
      if (typeof args.as_layer === 'boolean') asLayer = args.as_layer;
      else if (args.as_layer === 'true' || args.as_layer === 'false') asLayer = args.as_layer === 'true';
      else return { ok: false, error: 'as_layer 必须是 true 或 false。' };
    }
    const layerName = (typeof args.name === 'string' && args.name.trim())
      ? args.name.trim().replace(/\s+/g, ' ').slice(0, 60)
      : ('滤镜 · ' + def.name);

    if (asLayer) {
      const layer = D.createLayer({
        name: layerName, type: 'adjustment',
        canvas: PS.createCanvas(doc.width, doc.height),
        adjustment: { type: 'filter', params: { filter: id, intensity } }
      });
      const active = D.activeLayer(doc);
      const idx = active ? doc.layers.findIndex((l) => l.id === active.id) : doc.layers.length - 1;
      doc.layers.splice(idx + 1, 0, layer);
      doc.activeLayerId = layer.id;
      doc.adjustPreview = null;
      const label = 'AI: 滤镜 · ' + def.name;
      D.pushHistory(label);
      D.aiAfterToolChange();
      return { ok: true, filter: id, name: def.name, intensity, as_layer: true, layer_id: layer.id, layer_name: layer.name, history: label, notes };
    }

    const target = D.aiResolveLayer(doc, { layer_id: args.layer_id }, true);
    if (target.error) return { ok: false, error: target.error };
    let layers;
    if (target.all) {
      layers = doc.layers.filter((l) => l.type !== 'adjustment' && l.canvas);
    } else if (target.layer) {
      if (target.layer.type === 'adjustment') return { ok: false, error: '该图层是调整图层，没有像素可应用滤镜；可用 as_layer: true 新建滤镜图层。' };
      layers = [target.layer];
    } else {
      layers = [];
    }
    if (!layers.length) return { ok: false, error: '没有可应用滤镜的图层。' };
    for (const layer of layers) layer.canvas = F.applyToCanvas(layer.canvas, id, intensity);
    doc.adjustPreview = null;
    const label = 'AI: 滤镜 · ' + def.name;
    D.pushHistory(label);
    D.aiAfterToolChange();
    return { ok: true, filter: id, name: def.name, intensity, layer_ids: layers.map((l) => l.id), layers: layers.map((l) => l.name), history: label, notes };
  }

  /* ------------------------------------------------------------------ */
  /* Wiring                                                              */
  /* ------------------------------------------------------------------ */

  function bind() {
    els.dialog = $('dialog-filters');
    if (!els.dialog) return false;
    els.title = $('filters-title');
    els.cats = $('filters-cats');
    els.grid = $('filters-grid');
    els.preview = $('filters-preview');
    els.name = $('filters-name');
    els.desc = $('filters-desc');
    els.intensity = $('filters-intensity');
    els.intensityVal = $('filters-intensity-val');
    els.apply = $('filters-apply');
    els.asLayer = $('filters-as-layer');
    els.asLayerRow = $('filters-as-layer-row');
    els.note = $('filters-note');
    els.removeLut = $('filters-remove-lut');

    els.cats.addEventListener('click', (e) => {
      if (e.target.closest('#filters-import-lut')) {
        if (ui.open) importFromDialog();
        return;
      }
      const btn = e.target.closest('[data-filter-cat]');
      if (!btn || !ui.open) return;
      ui.category = btn.dataset.filterCat;
      renderCategories();
      renderGrid();
    });
    if (els.removeLut) els.removeLut.addEventListener('click', () => { if (ui.open) removeSelectedLut(); });
    els.grid.addEventListener('click', (e) => {
      const card = e.target.closest('[data-filter-id]');
      if (!card || !ui.open) return;
      selectFilter(card.dataset.filterId);
    });
    els.grid.addEventListener('dblclick', (e) => {
      const card = e.target.closest('[data-filter-id]');
      if (!card || !ui.open) return;
      selectFilter(card.dataset.filterId);
      applySelection();
    });
    els.intensity.addEventListener('input', () => {
      if (!ui.open) return;
      const def = ui.filterId ? F.get(ui.filterId) : null;
      ui.intensity = clamp(Math.round(Number(els.intensity.value) || 0), 0, 100);
      els.intensityVal.textContent = ui.intensity + '%';
      if (def && def.heavy) {
        ui.pendingLive = true;
        drawPreview();
      } else {
        schedulePreview();
      }
    });
    els.intensity.addEventListener('change', () => {
      if (!ui.open) return;
      if (ui.liveTimer) { clearTimeout(ui.liveTimer); ui.liveTimer = null; }
      ui.pendingLive = false;
      ui.lastLive = performance.now();
      drawPreview();
      setLivePreview();
    });
    document.querySelectorAll('input[name="filters-scope"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        if (!radio.checked || !ui.open) return;
        ui.scope = radio.value;
        setLivePreview();
      });
    });
    els.asLayer.addEventListener('change', () => {
      if (!ui.open) return;
      ui.asLayer = Boolean(els.asLayer.checked);
      syncControls();
      setLivePreview();
    });
    els.apply.addEventListener('click', () => applySelection());
    return true;
  }

  loadLibrarySync();

  if (bind()) {
    window.PhotoStudioFiltersUI = {
      open,
      cancel,
      applySelection,
      selectFilter,
      listTool,
      applyTool,
      importLut,
      removeSelectedLut,
      refreshLibrary,
      isOpen: () => ui.open,
      state: ui,
      els
    };
  }
})();
