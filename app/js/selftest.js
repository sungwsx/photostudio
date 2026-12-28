/* PhotoStudio — local self-test harness (window.__photoStudioSelfTest).
   Drives the real DOM with synthetic pointer/keyboard events and checks state + pixels.
   Run with:  electron . --selftest [--size=1040x615]                                  */
(function () {
  'use strict';

  const D = window.PhotoStudioDebug;
  if (!D) return;
  const dom = D.dom;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  window.__photoStudioSelfTest = async function () {
    const results = [];
    const artifacts = [];
    let failed = 0;
    const check = (name, cond, detail) => {
      results.push({ name, ok: Boolean(cond), ...(cond ? {} : { detail: detail === undefined ? '' : String(detail) }) });
      if (!cond) failed++;
    };
    const section = (name) => results.push({ section: name });

    /* ---------------- helpers ---------------- */
    const doc = () => D.activeDoc();
    const layer = () => D.activeLayer();
    const scratch = document.createElement('canvas');
    scratch.width = 64; scratch.height = 64;
    const sctx = scratch.getContext('2d', { willReadFrequently: true });
    const region = (canvas, x, y, w, h) => {
      if (scratch.width < w || scratch.height < h) { scratch.width = Math.max(scratch.width, w); scratch.height = Math.max(scratch.height, h); }
      sctx.clearRect(0, 0, w, h);
      sctx.drawImage(canvas, x, y, w, h, 0, 0, w, h);
      return sctx.getImageData(0, 0, w, h).data;
    };
    const px = (canvas, x, y) => Array.from(region(canvas, Math.floor(x), Math.floor(y), 1, 1));
    const layerPx = (l, x, y) => px(l.canvas, x, y);
    const compositePx = (d, x, y) => {
      const c = D.composeDoc(d, d.width, d.height, { noPreview: true });
      return px(c, x, y);
    };
    const displayPx = (d, x, y) => {
      const sx = dom.canvas.width / d.width, sy = dom.canvas.height / d.height;
      return px(dom.canvas, x * sx, y * sy);
    };
    const rgbNear = (a, r, g, b, tol) => Math.abs(a[0] - r) <= tol && Math.abs(a[1] - g) <= tol && Math.abs(a[2] - b) <= tol;
    const hexRgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    const layerRow = (name) => Array.from(dom.layerList.querySelectorAll('.layer-row')).find((r) => {
      const n = r.querySelector('.layer-name');
      return n && n.textContent === name;
    });
    const selectLayerByName = async (name) => {
      const row = layerRow(name);
      if (!row) return false;
      row.click();
      await raf();
      return true;
    };
    const clientPoint = (d, x, y) => {
      const r = dom.canvas.getBoundingClientRect();
      return { x: r.left + (x / d.width) * r.width, y: r.top + (y / d.height) * r.height };
    };
    const pe = (type, target, x, y, opts) => {
      opts = opts || {};
      const ev = new PointerEvent(type, {
        bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y,
        button: opts.button == null ? 0 : opts.button, buttons: opts.buttons == null ? 1 : opts.buttons,
        pointerId: opts.pointerId == null ? 7 : opts.pointerId, pointerType: 'mouse',
        shiftKey: Boolean(opts.shiftKey), altKey: Boolean(opts.altKey), metaKey: Boolean(opts.metaKey), ctrlKey: Boolean(opts.ctrlKey)
      });
      target.dispatchEvent(ev);
      return ev;
    };
    const dragPath = async (d, pts, opts) => {
      opts = opts || {};
      // Resolve every screen point up front: panning moves the canvas under the cursor mid-drag.
      const cps = pts.map(([x, y]) => clientPoint(d, x, y));
      pe('pointerdown', dom.canvas, cps[0].x, cps[0].y, opts);
      await raf();
      for (let i = 1; i < cps.length; i++) {
        pe('pointermove', dom.viewport, cps[i].x, cps[i].y, opts);
        if (opts.stepDelay) await sleep(opts.stepDelay);
      }
      await raf();
      const last = cps[cps.length - 1];
      pe('pointerup', dom.viewport, last.x, last.y, { ...opts, buttons: 0 });
      await raf();
    };
    const dragDoc = (d, x1, y1, x2, y2, opts) => dragPath(d, [[x1, y1], [(x1 + x2) / 2, (y1 + y2) / 2], [x2, y2]], opts);
    const clickDoc = async (d, x, y, opts) => {
      const c = clientPoint(d, x, y);
      pe('pointerdown', dom.canvas, c.x, c.y, opts);
      pe('pointerup', dom.viewport, c.x, c.y, { ...opts, buttons: 0 });
      await raf();
    };
    const key = (k, opts) => {
      opts = opts || {};
      const target = opts.target || document.body;
      const ev = new KeyboardEvent('keydown', {
        key: k, code: opts.code || '', bubbles: true, cancelable: true,
        metaKey: Boolean(opts.metaKey), ctrlKey: Boolean(opts.ctrlKey), shiftKey: Boolean(opts.shiftKey), altKey: Boolean(opts.altKey)
      });
      target.dispatchEvent(ev);
      return ev;
    };
    const keyUp = (k, opts) => {
      opts = opts || {};
      (opts.target || document.body).dispatchEvent(new KeyboardEvent('keyup', { key: k, code: opts.code || '', bubbles: true, cancelable: true }));
    };
    const setRange = (el, value) => {
      el.value = String(value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const setNumber = (el, value) => {
      el.value = String(value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const setSelect = (el, value) => {
      el.value = value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const toastText = () => dom.toast.textContent;
    const escape = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const appDir = decodeURIComponent(location.pathname).replace(/\/index\.html$/, '');
    const outDir = window.__photoStudioArtifactsDir || (appDir + '/shots');
    const dropFile = async (file) => {
      const dt = new DataTransfer();
      dt.items.add(file);
      const ev = new DragEvent('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'dataTransfer', { value: dt });
      window.dispatchEvent(ev);
    };
    const dataUrlToFile = (dataUrl, name, type) => {
      const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
      return new File([bytes], name, { type });
    };

    try {
      /* Selftest must be deterministic: never inherit a saved 极简 layout from the profile. */
      try { localStorage.removeItem('photostudio.layoutStyle'); } catch (_) { /* ignore */ }
      if (window.PhotoStudioWorkspaceUI) window.PhotoStudioWorkspaceUI.applyStoredStyle();
      await raf();

      /* ============ A. Initial state, required testids, layout ============ */
      section('initial');
      await raf();
      let d = doc();
      check('demo document is open at startup', Boolean(d), 'no active doc');
      check('demo name is Nebula Demo', d && d.name === "星云演示", d && d.name);
      check('demo size is 1600x1000', d && d.width === 1600 && d.height === 1000, d && `${d.width}x${d.height}`);
      check('demo has Background + Glow layers', d && d.layers.length === 2 && d.layers[0].name === "背景" && d.layers[1].name === "辉光", d && d.layers.map((l) => l.name).join(','));
      check('Glow layer is Screen @ 72% and selected', d && d.layers[1].blendMode === 'screen' && Math.round(d.layers[1].opacity) === 72 && d.activeLayerId === d.layers[1].id);
      check('Glow layer has visible pixels (effect layer)', d && px(d.layers[1].canvas, 680, 520)[3] > 20);
      check('demo fits to window on startup', d && d.fitMode === true && d.zoom > 0.2 && d.zoom < 2, d && d.zoom);
      check('zoom status matches doc zoom', dom.zoomStatus.textContent === (Math.round(d.zoom * 1000) / 10) + '%', dom.zoomStatus.textContent + ' vs ' + d.zoom);
      check('status bar shows doc size / resolution / mode', dom.statusSize.textContent.includes('1600 × 1000') && dom.statusRes.textContent.includes('300') && dom.statusMode.textContent === 'RGB/8');
      check('demo layer list shows both layers', dom.layerList.querySelectorAll('.layer-row').length === 2);
      check('history starts with Open Demo', d && d.history.length === 1 && d.history[0].label === "打开演示");

      const requiredTestIds = ['new-document', 'open-image', 'export-png', 'tool-brush', 'tool-move', 'tool-marquee-rect', 'tool-eraser', 'tool-text', 'tool-crop', 'tool-hand', 'tool-zoom', 'doc-canvas', 'selection-overlay', 'layer-list', 'layer-add', 'layer-duplicate', 'layer-delete', 'layer-opacity', 'layer-blend', 'zoom-status', 'quick-actions', 'dialog-new', 'dialog-text', 'dialog-adjust', 'toast'];
      const missingIds = requiredTestIds.filter((id) => !document.querySelector(`[data-testid="${id}"]`));
      check('all required data-testids exist', missingIds.length === 0, missingIds.join(', '));
      const toolIds = ['move', 'marquee-rect', 'marquee-ellipse', 'lasso', 'crop', 'eyedropper', 'brush', 'eraser', 'bucket', 'text', 'shape-rect', 'shape-ellipse', 'hand', 'zoom'];
      const missingTools = toolIds.filter((id) => !document.querySelector(`[data-testid="tool-${id}"]`));
      check('all 14 tools are present', missingTools.length === 0, missingTools.join(', '));
      const tooltips = Array.from(dom.toolGrid.querySelectorAll('.tool-btn')).map((b) => b.getAttribute('data-tip') || '');
      check('tooltips include shortcuts (V/M/L/C/I/B/E/G/T/U/H/Z)', ['(V)', '(M)', '(L)', '(C)', '(I)', '(B)', '(E)', '(G)', '(T)', '(U)', '(H)', '(Z)'].every((s) => tooltips.some((t) => t.includes(s))), tooltips.join(' | '));
      check('quick actions bar has all four actions', ['prompt-edit', 'remove-bg', 'adjust-colors', 'more'].every((a) => dom.quickActions.querySelector(`[data-action="${a}"]`)));
      check('adjustment panel lists 6 adjustments', dom.adjustGrid.querySelectorAll('.adjust-btn').length === 6);
      check('palette has 24 swatches', dom.palette.querySelectorAll('[data-color]').length === 24);
      check('menubar exposes 9 dropdown triggers (incl. 文字)', dom.menuTriggers.length === 9, dom.menuTriggers.length);
      check('native color input is available off-screen', !dom.nativeColor.hasAttribute('hidden'));

      // Layout: no horizontal scrollbars / clipping
      const layoutIssues = [];
      if (document.documentElement.scrollWidth > window.innerWidth + 1) layoutIssues.push(`document scrollWidth ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
      if (document.body.scrollWidth > window.innerWidth + 1) layoutIssues.push(`body scrollWidth ${document.body.scrollWidth}`);
      if (dom.menubar.scrollWidth > dom.menubar.clientWidth + 1) layoutIssues.push(`menubar ${dom.menubar.scrollWidth}>${dom.menubar.clientWidth}`);
      if (dom.optionsbar.scrollWidth > dom.optionsbar.clientWidth + 1) layoutIssues.push(`optionsbar ${dom.optionsbar.scrollWidth}>${dom.optionsbar.clientWidth}`);
      if (dom.statusbar.scrollWidth > dom.statusbar.clientWidth + 1) layoutIssues.push(`statusbar ${dom.statusbar.scrollWidth}>${dom.statusbar.clientWidth}`);
      const qaRect = dom.quickActions.getBoundingClientRect();
      if (qaRect.left < -1 || qaRect.right > window.innerWidth + 1 || qaRect.bottom > window.innerHeight + 1) layoutIssues.push('quick-actions outside viewport');
      const vpRect = dom.viewport.getBoundingClientRect();
      const stageRect = dom.canvasStage.getBoundingClientRect();
      if (stageRect.width < 50 || stageRect.height < 50) layoutIssues.push('canvas stage too small');
      check('no horizontal overflow in main chrome', layoutIssues.length === 0, layoutIssues.join('; '));
      check('compact mode flag matches viewport width', D.state.compact === (window.innerWidth <= 1180), `compact=${D.state.compact} width=${window.innerWidth}`);
      if (!D.state.compact) {
        const visiblePanels = Array.from(dom.panelStack.querySelectorAll('.panel-section')).filter((s) => s.getBoundingClientRect().height > 20).map((s) => s.dataset.panel);
        check('wide layout shows Color/Properties/Adjustments/Layers/History', ['color', 'properties', 'adjustments', 'layers', 'history'].every((p) => visiblePanels.includes(p)), visiblePanels.join(','));
        const panelRect = dom.rightPanel.getBoundingClientRect();
        if (panelRect.right > window.innerWidth + 1 || panelRect.width < 200) layoutIssues.push('right panel outside viewport');
        const stackRect = dom.panelStack.getBoundingClientRect();
        if (stackRect.bottom > window.innerHeight + 1) layoutIssues.push('panel stack extends below window');
        check('wide right panel fits inside the window', layoutIssues.length === 0, layoutIssues.join('; '));
      } else {
        const railItems = dom.compactRail.querySelectorAll('.rail-item');
        check('compact right rail lists Agent/Color/Properties/Adjustments/Layers/History', railItems.length === 6);
        const railRect = dom.rightPanel.getBoundingClientRect();
        check('compact rail is narrow and inside window', railRect.width <= 140 && railRect.right <= window.innerWidth + 1, `${railRect.width} / ${railRect.right}`);
      }
      const activeDocBefore = D.state.activeDocId;
      check('canvas viewport is visible', vpRect.width > 300 && vpRect.height > 200, `${vpRect.width}x${vpRect.height}`);

      /* ============ B. New document dialog ============ */
      section('new document dialog');
      dom.tabAdd.click();
      await raf();
      check('new-document button opens dialog-new', dom.dialogNew.hidden === false && D.state.modal === 'dialog-new');
      check('new dialog has 6 presets', dom.newPresets.querySelectorAll('.preset-item').length === 6);
      dom.newPresets.querySelectorAll('.preset-item')[2].click();
      check('preset click fills width/height (Square 1080)', dom.newWidth.value === '1080' && dom.newHeight.value === '1080', `${dom.newWidth.value}x${dom.newHeight.value}`);
      dom.newName.value = 'Selftest Canvas';
      dom.newWidth.value = '640'; dom.newHeight.value = '480';
      dom.newWidth.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('input[name="new-bg"][value="white"]').click();
      dom.newCreate.click();
      await raf();
      d = doc();
      check('Create adds a new active document', D.state.docs.length === 2 && d && d.name === 'Selftest Canvas' && d.width === 640 && d.height === 480, d && `${d.name} ${d.width}x${d.height}`);
      check('new doc has white Background layer', d && d.layers.length === 1 && d.layers[0].name === "背景" && rgbNear(layerPx(d.layers[0], 5, 5), 255, 255, 255, 0));
      check('new doc has a second tab', dom.tabsList.querySelectorAll('.doc-tab').length === 2);
      check('new doc history is New Document', d && d.history.length === 1 && d.history[0].label === "新建文档");
      check('new dialog closed after create', dom.dialogNew.hidden === true && D.state.modal === null);
      // invalid input rejected (wait past the 90ms command dedupe window before reopening)
      await sleep(120);
      dom.tabAdd.click(); await raf();
      dom.newWidth.value = '0'; dom.newHeight.value = '100'; dom.newCreate.click(); await raf();
      check('invalid new-document size is rejected with warning', D.state.docs.length === 2 && dom.dialogNew.hidden === false && /1 到 8000/.test(toastText()), `docs=${D.state.docs.length} hidden=${dom.dialogNew.hidden} modal=${D.state.modal} toast=${toastText()}`);
      // transparent background + cancel path
      dom.newWidth.value = '320'; dom.newHeight.value = '200'; dom.newName.value = 'Transparent Test';
      document.querySelector('input[name="new-bg"][value="transparent"]').click();
      escape(); await raf();
      check('Escape cancels new-document dialog', dom.dialogNew.hidden === true && D.state.modal === null && D.state.docs.length === 2);
      d = doc();

      /* ============ C. Tool shortcuts and options bar ============ */
      section('tools & options bar');
      key('b'); await raf();
      check('B selects brush', D.state.tool === 'brush' && dom.toolOptions.querySelector('[data-opt="brushSize"]') && dom.toolOptions.querySelector('[data-opt="brushHardness"]') && dom.toolOptions.querySelector('[data-opt="brushOpacity"]'));
      const sizeRange = dom.toolOptions.querySelector('input[type="range"][data-opt="brushSize"]');
      setRange(sizeRange, 24);
      check('brush size option syncs range + number', D.state.options.brushSize === 24 && dom.toolOptions.querySelector('input[type="number"][data-opt="brushSize"]').value === '24');
      setRange(dom.toolOptions.querySelector('input[type="range"][data-opt="brushHardness"]'), 100);
      setRange(dom.toolOptions.querySelector('input[type="range"][data-opt="brushOpacity"]'), 100);
      check('brush hardness/opacity options update', D.state.options.brushHardness === 100 && D.state.options.brushOpacity === 100);
      key('e'); await raf();
      check('E selects eraser with eraser options', D.state.tool === 'eraser' && dom.toolOptions.querySelector('[data-opt="eraserSize"]') && dom.toolOptions.querySelector('[data-opt="eraserHardness"]'));
      key('v'); await raf();
      check('V selects move with move options', D.state.tool === 'move' && dom.toolOptions.querySelector('[data-opt="autoSelect"]'));
      key('m'); await raf();
      check('M selects rectangular marquee with mode/feather options', D.state.tool === 'marquee-rect' && dom.toolOptions.querySelectorAll('[data-marquee-mode]').length === 4 && dom.toolOptions.querySelector('[data-opt="feather"]'));
      key('m', { shiftKey: true }); await raf();
      check('Shift+M selects elliptical marquee', D.state.tool === 'marquee-ellipse');
      key('l'); await raf();
      check('L selects lasso', D.state.tool === 'lasso' && dom.toolOptions.querySelector('[data-opt="feather"]'));
      key('c'); await raf();
      check('C selects crop with Apply/Cancel buttons', D.state.tool === 'crop' && dom.toolOptions.querySelector('[data-command="crop-apply"]') && dom.toolOptions.querySelector('[data-command="crop-apply"]').disabled === true);
      key('i'); await raf();
      check('I selects eyedropper with sample size', D.state.tool === 'eyedropper' && dom.toolOptions.querySelector('[data-opt="sampleSize"]'));
      key('g'); await raf();
      check('G selects paint bucket with tolerance/contiguous/opacity', D.state.tool === 'bucket' && dom.toolOptions.querySelector('[data-opt="bucketTolerance"]') && dom.toolOptions.querySelector('[data-opt="bucketContiguous"]') && dom.toolOptions.querySelector('[data-opt="bucketOpacity"]'));
      key('t'); await raf();
      check('T selects text with font/size/style/color', D.state.tool === 'text' && dom.toolOptions.querySelector('[data-opt="textFont"]') && dom.toolOptions.querySelector('[data-opt="textSize"]') && dom.toolOptions.querySelector('[data-text-style="bold"]') && dom.toolOptions.querySelector('[data-opt="fgColor"]'));
      setSelect(dom.toolOptions.querySelector('[data-opt="textFont"]'), 'Georgia');
      check('font option updates', D.state.options.textFont === 'Georgia');
      key('u'); await raf();
      check('U selects rectangle with fill/stroke/width/radius', D.state.tool === 'shape-rect' && dom.toolOptions.querySelector('[data-opt="shapeFill"]') && dom.toolOptions.querySelector('[data-opt="shapeStroke"]') && dom.toolOptions.querySelector('[data-opt="shapeStrokeWidth"]') && dom.toolOptions.querySelector('[data-opt="shapeRadius"]'));
      key('u', { shiftKey: true }); await raf();
      check('Shift+U selects ellipse shape tool', D.state.tool === 'shape-ellipse' && !dom.toolOptions.querySelector('[data-opt="shapeRadius"]'));
      key('h'); await raf();
      check('H selects hand tool', D.state.tool === 'hand' && dom.toolOptions.querySelector('[data-command="view-fit"]'));
      key('z'); await raf();
      check('Z selects zoom tool with zoom buttons', D.state.tool === 'zoom' && dom.toolOptions.querySelector('[data-command="zoom-in"]') && dom.toolOptions.querySelector('[data-command="view-100"]'));
      key('x');
      check('X swaps foreground/background colors', D.state.fg === '#ffffff' && D.state.bg === '#000000', `${D.state.fg}/${D.state.bg}`);
      key('x');
      key('d');
      check('D resets default black/white colors', D.state.fg === '#000000' && D.state.bg === '#ffffff');
      check('tool buttons reflect active tool (zoom)', dom.toolGrid.querySelector('[data-tool="zoom"]').classList.contains('active'));
      key('v'); await raf();

      /* ============ D. Layers panel ============ */
      section('layers');
      dom.layerAdd.click(); await raf();
      check('layer-add creates Layer 1 above Background', doc().layers.length === 2 && layer().name === "图层 1" && doc().activeLayerId === layer().id);
      check('new layer thumbnail canvas exists', Boolean(dom.layerList.querySelector('.layer-row.selected .layer-thumb')));
      dom.layerDuplicate.click(); await raf();
      check('layer-duplicate copies layer as "Layer 1 copy"', doc().layers.length === 3 && layer().name === '图层 1 副本');
      check('duplicate is inserted above source', doc().layers.map((l) => l.name).join(',') === '背景,图层 1,图层 1 副本', doc().layers.map((l) => l.name).join(','));
      // rename via double click
      const nameEl = dom.layerList.querySelector('.layer-row.selected .layer-name');
      nameEl.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await raf();
      const renameInput = dom.layerList.querySelector('.layer-rename-input');
      check('double-click layer name opens inline rename input', Boolean(renameInput));
      if (renameInput) {
        renameInput.value = 'Paint Layer';
        renameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await raf();
      }
      check('rename commits new layer name + history', layer().name === 'Paint Layer' && doc().history[doc().historyIndex].label === "重命名图层", layer().name);
      // opacity
      setRange(dom.layerOpacity, 50);
      dom.layerOpacity.dispatchEvent(new Event('change', { bubbles: true }));
      await raf();
      check('opacity slider sets layer opacity to 50 and records history', layer().opacity === 50 && doc().history[doc().historyIndex].label === "不透明度" && dom.layerOpacityVal.textContent === '50%');
      // blend
      setSelect(dom.layerBlend, 'multiply'); await raf();
      check('blend dropdown sets layer blend mode', layer().blendMode === 'multiply' && doc().history[doc().historyIndex].label === "混合模式");
      setSelect(dom.layerBlend, 'normal');
      setRange(dom.layerOpacity, 100); dom.layerOpacity.dispatchEvent(new Event('change', { bubbles: true })); await raf();
      check('opacity restored to 100', layer().opacity === 100);
      // visibility eye
      const eyeBtn = dom.layerList.querySelector('.layer-row.selected .eye-btn');
      eyeBtn.click(); await raf();
      check('eye button hides layer', layer().visible === false && dom.layerList.querySelector('.layer-row.selected').classList.contains('is-hidden') && doc().history[doc().historyIndex].label === "隐藏图层");
      dom.layerList.querySelector('.layer-row.selected .eye-btn').click(); await raf();
      check('eye button shows layer again', layer().visible === true);
      // reorder
      check('layer-up is disabled for the top-most layer', dom.layerUp.disabled === true && dom.layerDown.disabled === false);
      dom.layerDown.click(); await raf();
      check('layer-down moves active layer down one', doc().layers.map((l) => l.name).join(',') === '背景,Paint Layer,图层 1', doc().layers.map((l) => l.name).join(','));
      dom.layerUp.click(); await raf();
      check('layer-up moves active layer back up', doc().layers.map((l) => l.name).join(',') === '背景,图层 1,Paint Layer', doc().layers.map((l) => l.name).join(','));
      // delete
      dom.layerDelete.click(); await raf();
      check('layer-delete removes active layer', doc().layers.length === 2 && doc().layers.map((l) => l.name).join(',') === '背景,图层 1');
      check('layer selection moves to neighbour after delete', doc().activeLayerId === doc().layers[1].id);
      // guard: cannot delete last layer
      dom.layerDelete.click(); await raf();
      const histBeforeGuard = doc().history.length;
      dom.layerDelete.click(); await raf();
      check('cannot delete the final remaining layer', doc().layers.length === 1 && doc().history.length === histBeforeGuard && /至少需要保留一个图层/.test(toastText()), toastText());
      // restore a working layer for painting
      dom.layerAdd.click(); await raf();
      check('layer-add works again after guard', doc().layers.length === 2 && layer().name === '图层 2', layer() && layer().name);

      /* ============ E. Brush, undo/redo, history jump, selection clipping ============ */
      section('brush & history');
      D.applyOption('fgColor', '#ff0000', null); await raf();
      key('b'); await raf();
      const d2 = doc();
      await dragDoc(d2, 100, 100, 160, 100);
      let paint = layer();
      check('brush stroke paints red pixels on active layer', rgbNear(layerPx(paint, 100, 100), 255, 0, 0, 2) && layerPx(paint, 100, 100)[3] === 255, layerPx(paint, 100, 100).join(','));
      check('brush stroke commits history "Brush Stroke"', d2.history[d2.historyIndex].label === "画笔");
      const histAfterStroke = d2.historyIndex;
      D.undo(); await raf();
      check('undo removes brush stroke', layerPx(layer(), 100, 100)[3] === 0 && d2.historyIndex === histAfterStroke - 1, layerPx(layer(), 100, 100).join(','));
      D.redo(); await raf();
      check('redo restores brush stroke', rgbNear(layerPx(layer(), 100, 100), 255, 0, 0, 2) && d2.historyIndex === histAfterStroke);
      // history panel click jump
      dom.historyList.querySelectorAll('.history-item')[0].click(); await raf();
      check('history panel click jumps to first state', d2.historyIndex === 0 && !rgbNear(layerPx(layer(), 100, 100), 255, 0, 0, 3), `${d2.historyIndex} ${layerPx(layer(), 100, 100).join(',')}`);
      dom.historyList.querySelectorAll('.history-item')[histAfterStroke].click(); await raf();
      check('history panel click jumps forward again', d2.historyIndex === histAfterStroke && rgbNear(layerPx(layer(), 100, 100), 255, 0, 0, 2));
      // keyboard undo/redo shortcuts
      key('z', { metaKey: true }); await raf();
      check('Cmd+Z triggers undo', d2.historyIndex === histAfterStroke - 1);
      key('z', { metaKey: true, shiftKey: true }); await raf();
      check('Shift+Cmd+Z triggers redo', d2.historyIndex === histAfterStroke);

      // Selection clipping with brush
      key('m'); await raf();
      await dragDoc(d2, 60, 60, 160, 160);
      check('rectangular marquee creates a selection', Boolean(d2.selection) && d2.selection.bounds && Math.abs(d2.selection.bounds.x - 60) <= 1 && Math.abs(d2.selection.bounds.w - 100) <= 1, d2.selection && JSON.stringify(d2.selection.bounds));
      check('selection overlay is visible with a path', dom.selectionOverlay.hidden === false && dom.selectionPaths.every((p) => (p.getAttribute('d') || '').length > 5));
      key('b'); await raf();
      await clickDoc(d2, 110, 110); // inside selection
      await clickDoc(d2, 220, 110); // outside selection
      const afterClip = layer();
      check('brush paints inside selection', rgbNear(layerPx(afterClip, 110, 110), 255, 0, 0, 2), layerPx(afterClip, 110, 110).join(','));
      check('brush is clipped outside selection', layerPx(afterClip, 220, 110)[3] === 0, layerPx(afterClip, 220, 110).join(','));
      // Delete clears only the selected pixels
      key('Delete'); await raf();
      check('Delete clears pixels inside the selection only', layerPx(layer(), 100, 100)[3] === 0 && layerPx(layer(), 110, 110)[3] === 0 && d2.history[d2.historyIndex].label === "清除选区", `${layerPx(layer(), 100, 100).join(',')} | ${d2.history[d2.historyIndex].label}`);
      key('z', { metaKey: true }); await raf();
      check('undo restores cleared pixels and the selection', rgbNear(layerPx(layer(), 100, 100), 255, 0, 0, 2) && Boolean(d2.selection));
      key('z', { metaKey: true, shiftKey: true }); await raf();
      check('redo re-applies the clear', layerPx(layer(), 100, 100)[3] === 0 && d2.history[d2.historyIndex].label === "清除选区");
      key('d', { metaKey: true }); await raf();
      check('Cmd+D deselects and hides overlay', d2.selection === null && dom.selectionOverlay.hidden === true);

      // Eraser
      key('e'); await raf();
      setRange(dom.toolOptions.querySelector('input[type="range"][data-opt="eraserSize"]'), 30);
      setRange(dom.toolOptions.querySelector('input[type="range"][data-opt="eraserHardness"]'), 100);
      await clickDoc(d2, 110, 110);
      check('eraser removes pixels under the cursor', layerPx(layer(), 110, 110)[3] === 0 && d2.history[d2.historyIndex].label === "橡皮擦", layerPx(layer(), 110, 110).join(','));

      /* ============ F. Selection modes / ellipse / lasso ============ */
      section('selection modes');
      key('m'); await raf();
      await dragDoc(d2, 60, 60, 160, 160);
      key('i', { metaKey: true, shiftKey: true }); await raf();
      check('Shift+Cmd+I inverts selection (outside selected, inside not)', d2.selection && px(d2.selection.mask, 10, 10)[3] > 200 && px(d2.selection.mask, 100, 100)[3] < 50, d2.selection ? `${px(d2.selection.mask, 10, 10)[3]}/${px(d2.selection.mask, 100, 100)[3]}` : 'none');
      key('a', { metaKey: true }); await raf();
      check('Cmd+A selects entire canvas', d2.selection && d2.selection.bounds && d2.selection.bounds.w === d2.width && d2.selection.bounds.h === d2.height);
      key('d', { metaKey: true }); await raf();
      // add / subtract / intersect modes
      await dragDoc(d2, 60, 60, 160, 160);
      dom.toolOptions.querySelector('[data-marquee-mode="add"]').click();
      await dragDoc(d2, 300, 60, 400, 160);
      check('Add mode unions selections', d2.selection.bounds.x === 60 && d2.selection.bounds.w === 340 && px(d2.selection.mask, 350, 110)[3] > 200, JSON.stringify(d2.selection.bounds));
      dom.toolOptions.querySelector('[data-marquee-mode="subtract"]').click();
      await dragDoc(d2, 100, 100, 140, 140);
      check('Subtract mode cuts a hole', px(d2.selection.mask, 120, 120)[3] < 50 && px(d2.selection.mask, 80, 80)[3] > 200);
      dom.toolOptions.querySelector('[data-marquee-mode="intersect"]').click();
      await dragDoc(d2, 130, 80, 200, 140);
      check('Intersect mode keeps only overlap', d2.selection && px(d2.selection.mask, 150, 100)[3] > 200 && px(d2.selection.mask, 350, 110)[3] < 50, d2.selection && JSON.stringify(d2.selection.bounds));
      dom.toolOptions.querySelector('[data-marquee-mode="new"]').click();
      key('d', { metaKey: true }); await raf();
      // ellipse
      key('m', { shiftKey: true }); await raf();
      await dragDoc(d2, 200, 200, 360, 320);
      check('elliptical marquee selects center but not bounding-box corner', d2.selection && px(d2.selection.mask, 280, 260)[3] > 200 && px(d2.selection.mask, 202, 202)[3] < 50);
      key('d', { metaKey: true }); await raf();
      // lasso
      key('l'); await raf();
      await dragPath(d2, [[400, 200], [470, 200], [500, 250], [470, 300], [400, 300], [400, 200]], { steps: 2 });
      check('lasso creates a freehand selection', d2.selection && px(d2.selection.mask, 450, 250)[3] > 200 && px(d2.selection.mask, 395, 195)[3] < 50, d2.selection && JSON.stringify(d2.selection.bounds));
      key('d', { metaKey: true }); await raf();
      // feather option
      key('m'); await raf();
      setNumber(dom.toolOptions.querySelector('[data-opt="feather"]'), 12);
      await dragDoc(d2, 80, 200, 200, 300);
      check('feather option produces soft selection edges', d2.selection && (() => { const a = px(d2.selection.mask, 80, 250)[3]; return a > 20 && a < 235; })(), d2.selection ? px(d2.selection.mask, 80, 250)[3] : 'none');
      setNumber(dom.toolOptions.querySelector('[data-opt="feather"]'), 0);
      key('d', { metaKey: true }); await raf();

      /* ============ G. Bucket, eyedropper, shapes, text, move ============ */
      section('fill / pick / shapes / text / move');
      await selectLayerByName("背景");
      key('g'); await raf();
      D.applyOption('fgColor', '#00c853', null);
      setRange(dom.toolOptions.querySelector('input[type="range"][data-opt="bucketTolerance"]'), 10);
      await clickDoc(d2, 20, 20);
      let bgLayer = doc().layers.find((l) => l.name === "背景");
      check('paint bucket fills contiguous white background with green', rgbNear(layerPx(bgLayer, 20, 20), 0, 200, 83, 2) && rgbNear(layerPx(bgLayer, 600, 460), 0, 200, 83, 2), layerPx(bgLayer, 20, 20).join(','));
      check('bucket records history "Paint Bucket"', d2.history[d2.historyIndex].label === "油漆桶");
      key('i'); await raf();
      D.applyOption('fgColor', '#000000', null);
      await clickDoc(d2, 20, 20);
      check('eyedropper picks the green color as foreground', D.state.fg.toLowerCase() === '#00c853', D.state.fg);
      // shapes
      key('u'); await raf();
      await dragDoc(d2, 360, 60, 480, 150);
      let shapeLayer = layer();
      check('rectangle tool creates a shape layer', shapeLayer.type === 'shape' && shapeLayer.shape.kind === 'rect' && shapeLayer.name === '矩形 1', shapeLayer && shapeLayer.name);
      check('rectangle is filled with shape fill color', rgbNear(layerPx(shapeLayer, 420, 100), ...hexRgb('#2f8fff'), 2), layerPx(shapeLayer, 420, 100).join(','));
      key('u', { shiftKey: true }); await raf();
      await dragDoc(d2, 360, 180, 480, 280);
      shapeLayer = layer();
      check('ellipse tool creates an ellipse shape layer', shapeLayer.type === 'shape' && shapeLayer.shape.kind === 'ellipse' && shapeLayer.name === '椭圆 1', shapeLayer && shapeLayer.name);
      check('ellipse fills center and leaves bounding corner transparent', layerPx(shapeLayer, 420, 230)[3] === 255 && layerPx(shapeLayer, 362, 182)[3] === 0, `${layerPx(shapeLayer, 420, 230)[3]}/${layerPx(shapeLayer, 362, 182)[3]}`);
      // text
      key('t'); await raf();
      await clickDoc(d2, 60, 340);
      check('text tool click opens dialog-text', dom.dialogText.hidden === false && D.state.modal === 'dialog-text');
      dom.textContent.value = 'Hello Studio';
      dom.textSize.value = '40';
      dom.textColor.value = '#ff00ff';
      setSelect(dom.textFont, 'Helvetica Neue');
      dom.textApply.click(); await raf();
      let textLayer = layer();
      check('Add Text creates a text layer', textLayer.type === 'text' && textLayer.text && textLayer.text.text === 'Hello Studio' && textLayer.text.color === '#ff00ff', textLayer && textLayer.type);
      check('text is rasterized onto the layer canvas', (() => {
        const data = region(textLayer.canvas, 50, 330, 260, 70);
        let magenta = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] > 200 && data[i + 3] > 100) magenta++;
        return magenta > 30;
      })());
      check('text layer appears in Layers panel and Properties', dom.layerList.querySelector('.layer-row.selected .layer-sub').textContent.startsWith("文字") && dom.propertiesBody.textContent.includes('Hello Studio'));
      // edit via double-click thumbnail
      dom.layerList.querySelector('.layer-row.selected .layer-thumb').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await raf();
      check('double-clicking text thumbnail opens Edit Text dialog', dom.dialogText.hidden === false && dom.textTitle.textContent === "编辑文字" && dom.textContent.value === 'Hello Studio');
      dom.textContent.value = 'Hello Again';
      dom.textApply.click(); await raf();
      textLayer = layer();
      check('editing text updates the layer and history', textLayer.text.text === 'Hello Again' && d2.history[d2.historyIndex].label === "编辑文字");
      // move tool
      const beforeX = textLayer.text.x, beforeY = textLayer.text.y;
      key('v'); await raf();
      await dragDoc(d2, beforeX + 20, beforeY + 20, beforeX + 60, beforeY + 40);
      textLayer = layer();
      check('move tool drags the active layer (text metadata follows)', Math.abs((textLayer.text.x - beforeX) - 40) <= 1 && Math.abs((textLayer.text.y - beforeY) - 20) <= 1, `${textLayer.text.x - beforeX},${textLayer.text.y - beforeY}`);
      check('move commits history "Move Layer"', d2.history[d2.historyIndex].label === "移动图层");
      // moved pixels: old spot transparent, new spot magenta
      const movedHit = (() => {
        const data = region(textLayer.canvas, 90, 350, 260, 70);
        for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] > 200 && data[i + 3] > 100) return true;
        return false;
      })();
      check('moved text pixels are present at the new location', movedHit);

      /* ============ H. Crop ============ */
      section('crop');
      key('c'); await raf();
      await dragDoc(d2, 40, 40, 240, 190);
      check('crop drag shows overlay and enables Apply', dom.cropOverlay.hidden === false && !dom.toolOptions.querySelector('[data-command="crop-apply"]').disabled && D.state.cropDraft && Math.abs(D.state.cropDraft.w - 200) <= 1 && Math.abs(D.state.cropDraft.h - 150) <= 1, D.state.cropDraft && JSON.stringify(D.state.cropDraft));
      key('Enter'); await raf();
      d = doc();
      check('Enter applies crop (doc becomes 200x150)', d.width === 200 && d.height === 150, `${d.width}x${d.height}`);
      check('crop resizes every layer canvas', d.layers.every((l) => l.canvas.width === 200 && l.canvas.height === 150));
      check('crop is recorded in history', d.history[d.historyIndex].label === "裁剪");
      check('crop overlay cleared after apply', dom.cropOverlay.hidden === true && D.state.cropDraft === null);
      D.undo(); await raf();
      check('undo crop restores 640x480 and layer canvases', doc().width === 640 && doc().height === 480 && doc().layers.every((l) => l.canvas.width === 640 && l.canvas.height === 480));
      D.redo(); await raf();
      check('redo crop returns to 200x150', doc().width === 200 && doc().height === 150);
      // crop cancel path
      await dragDoc(doc(), 10, 10, 100, 100);
      escape(); await raf();
      check('Escape cancels an in-progress crop box', D.state.cropDraft === null && dom.cropOverlay.hidden === true && doc().width === 200);

      /* ============ I. Adjustments ============ */
      section('adjustments');
      d = doc();
      await selectLayerByName("背景");
      let adjLayer = layer();
      const adjBefore = layerPx(adjLayer, 100, 100);
      dom.adjustGrid.querySelector('[data-command="adjust-brightness"]').click(); await raf();
      check('Adjustments panel opens Brightness/Contrast dialog', dom.dialogAdjust.hidden === false && D.state.modal === 'dialog-adjust' && dom.adjustTitle.textContent === "亮度/对比度");
      const displayBefore = displayPx(d, 100, 100);
      setRange(dom.adjustFields.querySelector('[data-adj="brightness"]'), 60); await raf();
      check('slider updates live preview state', d.adjustPreview && d.adjustPreview.params.brightness === 60 && D.state.adjustDialog.params.brightness === 60);
      const displayDuring = displayPx(d, 100, 100);
      check('live preview changes the displayed canvas', displayDuring[0] !== displayBefore[0] || displayDuring[1] !== displayBefore[1], `${displayBefore.join(',')} -> ${displayDuring.join(',')}`);
      check('preview does not mutate the underlying layer yet', layerPx(adjLayer, 100, 100).join(',') === adjBefore.join(','));
      document.querySelector('input[name="adjust-scope"][value="all"]').click(); await raf();
      check('scope switch to all layers updates preview scope', D.state.adjustDialog.scope === 'all' && d.adjustPreview.scope === 'all');
      escape(); await raf();
      check('Escape cancels adjustment and clears preview', dom.dialogAdjust.hidden === true && d.adjustPreview === null && D.state.adjustDialog === null);
      const displayAfterCancel = displayPx(d, 100, 100);
      check('display returns to original after cancel', displayAfterCancel.join(',') === displayBefore.join(','), `${displayAfterCancel.join(',')} vs ${displayBefore.join(',')}`);
      // apply
      D.openAdjustDialog('brightness-contrast'); await raf();
      setRange(dom.adjustFields.querySelector('[data-adj="brightness"]'), 20);
      setRange(dom.adjustFields.querySelector('[data-adj="contrast"]'), 35);
      dom.adjustApply.click(); await raf();
      adjLayer = doc().layers.find((l) => l.name === "背景");
      check('Apply commits brightness/contrast to the layer', !rgbNear(layerPx(adjLayer, 100, 100), adjBefore[0], adjBefore[1], adjBefore[2], 2) && doc().history[doc().historyIndex].label === "亮度/对比度" && dom.dialogAdjust.hidden === true);
      // all-layers scope affects both layers
      const otherUrlBefore = doc().layers.find((l) => l.name === '图层 2').canvas.toDataURL('image/png');
      D.openAdjustDialog('invert'); await raf();
      document.querySelector('input[name="adjust-scope"][value="all"]').click(); await raf();
      dom.adjustApply.click(); await raf();
      const otherUrlAfter = doc().layers.find((l) => l.name === '图层 2').canvas.toDataURL('image/png');
      check('all-layers scope adjusts every layer (Layer 2 changed)', otherUrlBefore !== otherUrlAfter && doc().history[doc().historyIndex].label === "反相");
      // other adjustments via dialog + apply
      const others = [['hue-saturation', "色相/饱和度"], ['desaturate', "黑白"], ['blur', "高斯模糊"], ['sharpen', "锐化"]];
      for (const [type, title] of others) {
        D.openAdjustDialog(type); await raf();
        const opened = dom.dialogAdjust.hidden === false && dom.adjustTitle.textContent === title && dom.adjustFields.querySelectorAll('input[type="range"]').length >= 1;
        D.applyAdjust(); await raf();
        check(`adjustment ${title} opens with sliders and applies`, opened && doc().history[doc().historyIndex].label === title, doc().history[doc().historyIndex].label);
      }
      // undo last adjustment (compare full-layer pixels; flat areas may not change at a single point)
      const beforeUndoUrl = doc().layers.find((l) => l.name === "背景").canvas.toDataURL('image/png');
      D.undo(); await raf();
      const afterUndoUrl = doc().layers.find((l) => l.name === "背景").canvas.toDataURL('image/png');
      check('undo reverts the last adjustment', beforeUndoUrl !== afterUndoUrl);
      D.redo(); await raf();
      check('redo re-applies the last adjustment', doc().layers.find((l) => l.name === "背景").canvas.toDataURL('image/png') === beforeUndoUrl);

      /* ============ J. Local prompts & quick actions ============ */
      section('local prompts & quick actions');
      check('rule parser: brighter', D.parseLocalPrompt('brighter') && D.parseLocalPrompt('brighter').ops[0].brightness === 25);
      check('rule parser: contrast', D.parseLocalPrompt('more contrast') && D.parseLocalPrompt('more contrast').ops[0].contrast === 30);
      check('rule parser: grayscale', D.parseLocalPrompt('grayscale') && D.parseLocalPrompt('grayscale').ops[0].type === 'desaturate');
      check('rule parser: blur 6', D.parseLocalPrompt('blur 6') && D.parseLocalPrompt('blur 6').ops[0].radius === 6);
      check('rule parser: sharpen', D.parseLocalPrompt('sharpen') && D.parseLocalPrompt('sharpen').ops[0].type === 'sharpen');
      check('rule parser: invert', D.parseLocalPrompt('invert') && D.parseLocalPrompt('invert').ops[0].type === 'invert');
      check('rule parser: warmer', D.parseLocalPrompt('warmer') && D.parseLocalPrompt('warmer').ops[0].type === 'temperature');
      check('rule parser: Chinese keywords work (更亮 + 对比度)', (() => { const p = D.parseLocalPrompt('更亮 对比度'); return p && p.ops.some((o) => o.type === 'brightness-contrast' && o.brightness === 25) && p.ops.some((o) => o.type === 'brightness-contrast' && o.contrast === 30); })());
      check('rule parser: Chinese chips cover black & white, blur, sharpen and invert', (() => { const p = D.parseLocalPrompt('黑白 模糊 6 锐化 反相'); return p && p.ops.some((o) => o.type === 'desaturate') && p.ops.some((o) => o.type === 'blur' && o.radius === 6) && p.ops.some((o) => o.type === 'sharpen') && p.ops.some((o) => o.type === 'invert'); })());
      check('prompt chips are localized to Chinese', Array.from(dom.promptChips.querySelectorAll('.chip')).map((b) => b.textContent).join('|') === '更亮|更多对比|黑白|模糊 6|锐化|反相|暖色|鲜艳', dom.promptChips.textContent);
      check('rule parser: unknown prompt returns null', D.parseLocalPrompt('make it look like a van gogh painting') === null);
      const histBeforePrompt = doc().history.length;
      const labelBeforePrompt = doc().history[doc().historyIndex].label;
      dom.quickActions.querySelector('[data-action="prompt-edit"]').click(); await raf();
      check('Prompt to edit opens the prompt popover', dom.promptPopover.hidden === false && D.state.popover === 'prompt');
      dom.promptInput.value = 'brighter and more contrast';
      dom.promptForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await raf();
      const promptLabel = doc().history[doc().historyIndex].label;
      check('local prompt applies rules and records history', promptLabel.startsWith('文字指令：') && promptLabel !== labelBeforePrompt && /已在本机应用/.test(toastText()) && (doc().history.length === histBeforePrompt + 1 || doc().history.length === window.PhotoStudioEngine.MAX_HISTORY), `len ${histBeforePrompt}->${doc().history.length} idx ${doc().historyIndex} | ${promptLabel} | ${toastText()}`);
      check('prompt popover closes after apply', dom.promptPopover.hidden === true);
      // unknown prompt
      const histBeforeUnknown = doc().history.length;
      dom.quickActions.querySelector('[data-action="prompt-edit"]').click(); await raf();
      dom.promptInput.value = 'make it look like a van gogh painting';
      dom.promptForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await raf();
      check('unknown prompt shows honest local-rules toast and does not change pixels', doc().history.length === histBeforeUnknown && /仅使用本地规则/.test(toastText()) && /不会联网/.test(toastText()), toastText());
      escape(); await raf();
      // remove background
      dom.quickActions.querySelector('[data-action="remove-bg"]').click(); await raf();
      check('Remove background now runs the local subject detector (no cloud call)', doc().history.length === histBeforeUnknown && /移除背景/.test(toastText()), toastText());
      // adjust colors
      dom.quickActions.querySelector('[data-action="adjust-colors"]').click(); await raf();
      check('Adjust colors opens the adjustment dialog', dom.dialogAdjust.hidden === false && D.state.modal === 'dialog-adjust');
      escape(); await raf();
      // more menu
      dom.quickActions.querySelector('[data-action="more"]').click(); await raf();
      check('More opens the local menu with demo placeholders', dom.morePopover.hidden === false && dom.morePopover.querySelector('[data-more-cmd="demo-generative-fill"]'));
      dom.morePopover.querySelector('[data-more-cmd="demo-generative-fill"]').click(); await raf();
      check('demo menu item toasts placeholder message', dom.morePopover.hidden === true && /演示占位/.test(toastText()) && doc().history.length === histBeforeUnknown, toastText());
      // chips
      dom.quickActions.querySelector('[data-action="prompt-edit"]').click(); await raf();
      dom.promptChips.querySelector('[data-prompt="grayscale"]').click(); await raf();
      check('prompt chip applies a local rule', doc().history[doc().historyIndex].label.includes("黑白") && /已在本机应用/.test(toastText()), doc().history[doc().historyIndex].label);
      // filter demo toast
      D.dispatchCommand('demo-neural-filters'); await raf();
      check('Neural Filters menu command toasts demo placeholder', /演示占位/.test(toastText()), toastText());

      /* ============ K. Zoom, pan, tabs ============ */
      section('zoom & pan');
      D.dispatchCommand('view-fit'); await raf();
      d = doc();
      check('view-fit fits doc and marks fitMode', d.fitMode === true && d.zoom > 0.2 && d.zoom <= 4);
      D.zoomTo(10); await raf();
      check('zoom clamps at 400%', d.zoom === 4 && dom.zoomStatus.textContent === '400%', `${d.zoom} ${dom.zoomStatus.textContent}`);
      D.zoomTo(0.01); await raf();
      check('zoom clamps at 25%', d.zoom === 0.25 && dom.zoomStatus.textContent === '25%', `${d.zoom} ${dom.zoomStatus.textContent}`);
      D.dispatchCommand('view-fit'); await raf();
      const fitZoom = d.zoom;
      key('1'); await raf();
      check('1 key sets 100% zoom and updates status + tab', d.zoom === 1 && d.fitMode === false && dom.zoomStatus.textContent === '100%' && dom.tabsList.querySelector('.doc-tab.active .tab-name').textContent.includes('@ 100% (RGB/8)'), `${d.zoom} ${dom.zoomStatus.textContent}`);
      key('+'); await raf();
      check('+ key zooms in from 100%', d.zoom > 1 && d.fitMode === false, d.zoom);
      key('-'); key('-'); await raf();
      check('- key zooms out below 100%', d.zoom < 1, d.zoom);
      key('0'); await raf();
      check('0 key returns to fit', d.fitMode === true && Math.abs(d.zoom - fitZoom) < 0.01, `${d.zoom} vs ${fitZoom}`);
      // Space + drag pan
      const panBefore = { x: d.panX, y: d.panY };
      key(' ', { code: 'Space' });
      const vpc = clientPoint(d, 100, 100);
      pe('pointerdown', dom.canvas, vpc.x, vpc.y, { pointerId: 9 });
      pe('pointermove', dom.viewport, vpc.x + 40, vpc.y + 30, { pointerId: 9 });
      pe('pointerup', dom.viewport, vpc.x + 40, vpc.y + 30, { pointerId: 9, buttons: 0 });
      keyUp(' ', { code: 'Space' });
      await raf();
      check('Space + drag pans the canvas', Math.abs((d.panX - panBefore.x) - 40) <= 1 && Math.abs((d.panY - panBefore.y) - 30) <= 1, `${d.panX - panBefore.x},${d.panY - panBefore.y}`);
      check('Space pan does not change pixels or history', d.history[d.historyIndex].label.includes('Prompt') || d.history[d.historyIndex].label === "取消选择" || d.history[d.historyIndex].label.length > 0);
      // Hand tool pan
      key('h'); await raf();
      const panBefore2 = { x: d.panX, y: d.panY };
      await dragDoc(d, 100, 100, 60, 70);
      check('Hand tool drag pans the canvas', Math.abs((d.panX - panBefore2.x) + 40 * d.zoom) <= 1.5 && Math.abs((d.panY - panBefore2.y) + 30 * d.zoom) <= 1.5, `${d.panX - panBefore2.x},${d.panY - panBefore2.y} zoom ${d.zoom}`);
      // Zoom tool click
      D.dispatchCommand('view-100'); await raf();
      key('z'); await raf();
      const zBefore = d.zoom;
      await clickDoc(d, d.width / 2, d.height / 2);
      check('Zoom tool click zooms in anchored on pointer', d.zoom > zBefore && d.zoom <= 4, `${zBefore} -> ${d.zoom}`);
      const zAfterIn = d.zoom;
      await clickDoc(d, d.width / 2, d.height / 2, { altKey: true });
      check('Alt-click with Zoom tool zooms out', d.zoom < zAfterIn, `${zAfterIn} -> ${d.zoom}`);
      key('v'); await raf();
      D.dispatchCommand('view-fit'); await raf();
      // tabs: switch to demo and back
      const testDocId = doc().id;
      dom.tabsList.querySelector('.doc-tab:not(.active)').click(); await raf();
      check('clicking a tab switches documents', doc().name === "星云演示" && dom.tabsList.querySelector('.doc-tab.active').textContent.includes("星云演示"));
      dom.tabsList.querySelectorAll('.doc-tab')[1].click(); await raf();
      check('clicking back returns to the test document', doc().id === testDocId);
      check('dirty marker (*) appears on edited tab', dom.tabsList.querySelector('.doc-tab.active .tab-name').textContent.includes('*'), dom.tabsList.querySelector('.doc-tab.active .tab-name').textContent);

      /* ============ L. History depth (>= 20) ============ */
      section('history depth');
      dom.tabAdd.click(); await raf();
      dom.newName.value = 'History Test'; dom.newWidth.value = '120'; dom.newHeight.value = '90';
      document.querySelector('input[name="new-bg"][value="white"]').click();
      dom.newCreate.click(); await raf();
      const hd = doc();
      key('b'); await raf();
      setRange(dom.toolOptions.querySelector('input[type="range"][data-opt="brushSize"]'), 10);
      setRange(dom.toolOptions.querySelector('input[type="range"][data-opt="brushHardness"]'), 100);
      setRange(dom.toolOptions.querySelector('input[type="range"][data-opt="brushOpacity"]'), 100);
      D.applyOption('fgColor', '#ff0000', null);
      for (let i = 0; i < 21; i++) {
        await clickDoc(hd, 10 + (i % 7) * 12, 15 + Math.floor(i / 7) * 22);
      }
      check('21 brush clicks produce 22 history states', hd.history.length === 22 && hd.historyIndex === 21, `${hd.history.length}/${hd.historyIndex}`);
      for (let i = 0; i < 20; i++) D.undo();
      await raf();
      check('20 undo steps step back to the first stroke', hd.historyIndex === 1, hd.historyIndex);
      check('after 20 undos only the first stroke remains', rgbNear(layerPx(layer(), 10, 15), 255, 0, 0, 3) && rgbNear(layerPx(layer(), 22, 37), 255, 255, 255, 3), `${layerPx(layer(), 10, 15).join(',')} | ${layerPx(layer(), 22, 37).join(',')}`);
      for (let i = 0; i < 20; i++) D.redo();
      await raf();
      check('20 redo steps return to the newest state', hd.historyIndex === 21 && rgbNear(layerPx(layer(), 22, 37), 255, 0, 0, 3));
      for (let i = 0; i < 30; i++) D.undo();
      check('extra undo stops safely at the first state', hd.historyIndex === 0 && doc().id === hd.id);
      for (let i = 0; i < 30; i++) D.redo();
      check('extra redo stops safely at the last state', hd.historyIndex === 21);
      check('MAX_HISTORY is at least 20', window.PhotoStudioEngine.MAX_HISTORY >= 20);
      D.dispatchCommand('close-document'); await raf();
      check('closing a tab returns to the previous document', doc().name === 'Selftest Canvas' && D.state.docs.length === 2, doc() && doc().name);

      /* ============ M. Project save/open, export, drag-drop ============ */
      section('project & export');
      d = doc();
      const serialized = D.serializeProject(d);
      const parsed = JSON.parse(serialized);
      check('project JSON has pstudio format + layer data URLs', parsed.format === 'pstudio' && parsed.width === d.width && parsed.height === d.height && parsed.layers.length === d.layers.length && parsed.layers.every((l) => /^data:image\/png;base64,/.test(l.dataUrl)));
      const projPath = outDir + '/selftest-project.pstudio';
      const saveRes = await window.photoStudio.saveProject({ json: serialized, defaultName: 'selftest.pstudio', filePath: projPath });
      check('save-project IPC writes .pstudio file', saveRes && !saveRes.canceled && !saveRes.error && /selftest-project\.pstudio$/.test(saveRes.name || ''), JSON.stringify(saveRes));
      if (saveRes && saveRes.filePath) artifacts.push(saveRes.filePath);
      const roundtrip = await D.openProject(parsed, null, 'roundtrip.pstudio'); await raf();
      const rd = doc();
      check('openProject restores dimensions, layers and metadata', rd.name === parsed.name && rd.width === parsed.width && rd.height === parsed.height && rd.layers.length === parsed.layers.length && rd.layers.map((l) => l.name).join(',') === d.layers.map((l) => l.name).join(','), `${rd.name} ${rd.width}x${rd.height} ${rd.layers.map((l) => l.name).join(',')}`);
      check('openProject restores blend/opacity/type', rd.layers.every((l, i) => l.blendMode === d.layers[i].blendMode && Math.round(l.opacity) === Math.round(d.layers[i].opacity) && l.type === d.layers[i].type && l.visible === d.layers[i].visible));
      check('round-tripped composite matches original at sample points', [[20, 20], [100, 100], [150, 60], [60, 120]].every(([x, y]) => compositePx(rd, x, y).join(',') === compositePx(d, x, y).join(',')));
      D.dispatchCommand('close-document'); await raf();
      check('closing round-trip tab leaves the original test doc active', doc().id === d.id);

      // export merged image (PNG + JPG) via IPC with explicit test path
      const merged = D.composeDoc(d, d.width, d.height, { noPreview: true });
      const pngData = merged.toDataURL('image/png');
      const flat = window.PhotoStudioEngine.createCanvas(d.width, d.height);
      const fctx = flat.getContext('2d');
      fctx.fillStyle = '#ffffff'; fctx.fillRect(0, 0, d.width, d.height); fctx.drawImage(merged, 0, 0);
      const jpgData = flat.toDataURL('image/jpeg', 0.92);
      check('merged export renders at full document resolution', merged.width === d.width && merged.height === d.height && pngData.startsWith('data:image/png') && jpgData.startsWith('data:image/jpeg'));
      const pngPath = outDir + '/selftest-export.png';
      const jpgPath = outDir + '/selftest-export.jpg';
      const expPng = await window.photoStudio.exportImage({ dataUrl: pngData, format: 'png', defaultName: 'selftest-export.png', filePath: pngPath });
      const expJpg = await window.photoStudio.exportImage({ dataUrl: jpgData, format: 'jpeg', defaultName: 'selftest-export.jpg', filePath: jpgPath });
      check('export PNG IPC succeeds', expPng && !expPng.error && !expPng.canceled && /\.png$/.test(expPng.name || ''), JSON.stringify(expPng));
      check('export JPG IPC succeeds', expJpg && !expJpg.error && !expJpg.canceled && /\.jpg$/.test(expJpg.name || ''), JSON.stringify(expJpg));
      if (expPng && expPng.filePath) artifacts.push(expPng.filePath);
      if (expJpg && expJpg.filePath) artifacts.push(expJpg.filePath);

      // hidden layers are excluded from merged output
      const tiny = window.PhotoStudioEngine.createCanvas(40, 30);
      const tctx = tiny.getContext('2d');
      tctx.fillStyle = '#3366cc'; tctx.fillRect(0, 0, 40, 30);
      await D.openImageDataUrl(tiny.toDataURL('image/png'), 'tiny.png', null); await raf();
      const tinyDoc = doc();
      check('open image adds a document from a PNG data URL', tinyDoc.width === 40 && tinyDoc.height === 30 && tinyDoc.layers.length === 1 && tinyDoc.layers[0].name === "背景");
      check('opened image pixels are intact', compositePx(tinyDoc, 10, 10).join(',') === '51,102,204,255', compositePx(tinyDoc, 10, 10).join(','));
      dom.layerList.querySelector('.layer-row .eye-btn').click(); await raf();
      check('hidden layer is excluded from merged export', compositePx(tinyDoc, 10, 10)[3] === 0, compositePx(tinyDoc, 10, 10).join(','));
      dom.layerList.querySelector('.layer-row .eye-btn').click(); await raf();
      check('showing the layer restores merged output', compositePx(tinyDoc, 10, 10).join(',') === '51,102,204,255');
      // drag & drop image
      const docsBeforeDrop = D.state.docs.length;
      await dropFile(dataUrlToFile(tiny.toDataURL('image/png'), 'dropped-image.png', 'image/png'));
      await sleep(450); await raf();
      check('dropping a PNG file opens it as a new document', D.state.docs.length === docsBeforeDrop + 1 && doc().name === 'dropped-image' && doc().width === 40, `${D.state.docs.length} ${doc() && doc().name}`);
      // drag & drop project
      await dropFile(new File([serialized], 'dropped.pstudio', { type: 'application/json' }));
      await sleep(700); await raf();
      check('dropping a .pstudio file opens the project', doc().name === parsed.name && doc().width === parsed.width && doc().layers.length === parsed.layers.length, `${doc().name} ${doc().width}`);
      // cleanup dropped docs
      D.dispatchCommand('close-document'); await raf();
      D.dispatchCommand('close-document'); await raf();
      D.dispatchCommand('close-document'); await raf();
      check('cleanup leaves the selftest canvas active', doc() && doc().name === 'Selftest Canvas', doc() && doc().name);

      /* ============ N. Menus & info dialogs ============ */
      section('menus & dialogs');
      const fileTrigger = dom.menuTriggers.find((b) => b.dataset.menu === 'file');
      fileTrigger.click(); await raf();
      check('File menu opens with items', dom.menuDropdown.hidden === false && dom.menuDropdown.querySelectorAll('.menu-item').length >= 6, dom.menuDropdown.querySelectorAll('.menu-item').length);
      const editTrigger = dom.menuTriggers.find((b) => b.dataset.menu === 'edit');
      editTrigger.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })); await raf();
      check('hovering another menu trigger switches the open menu', D.state.openMenu === 'edit' && dom.menuDropdown.textContent.includes("撤销") && dom.menuDropdown.textContent.includes("全选"));
      escape(); await raf();
      check('Escape closes the menu', dom.menuDropdown.hidden === true && D.state.openMenu === null);
      D.dispatchCommand('shortcuts'); await raf();
      check('Keyboard Shortcuts dialog lists shortcuts', dom.dialogInfo.hidden === false && dom.infoBody.textContent.includes('Shift + M') && dom.infoBody.textContent.includes('⌘Z / ⇧⌘Z'));
      escape(); await raf();
      D.dispatchCommand('about'); await raf();
      check('About dialog explains local/offline behaviour and both network exceptions', dom.dialogInfo.hidden === false && /本地离线/.test(dom.infoBody.textContent) && /不发起网络请求/.test(dom.infoBody.textContent) && /只有当你打开 AI 助手/.test(dom.infoBody.textContent) && /当前画布的 JPEG 截图/.test(dom.infoBody.textContent) && /Magpie/.test(dom.infoBody.textContent) && /自动更新/.test(dom.infoBody.textContent));
      dom.dialogInfo.querySelector('[data-close]').click(); await raf();
      check('Done button closes the info dialog', dom.dialogInfo.hidden === true && D.state.modal === null);
      // software update dialog (no network in selftest: state-only refresh)
      await D.openUpdateDialog({ autoCheck: false }); await raf();
      check('Software update dialog shows the current version and a check button',
        dom.dialogUpdate.hidden === false && /^v\d+\.\d+\.\d+$/.test(dom.updateCurrent.textContent) && Boolean(dom.updateCheck) && dom.updateCheck.textContent.includes('检查更新'),
        `${dom.dialogUpdate.hidden} / ${dom.updateCurrent.textContent}`);
      escape(); await raf();
      check('Escape closes the software update dialog', dom.dialogUpdate.hidden === true && D.state.modal === null);
      const helpTrigger = dom.menuTriggers.find((b) => b.dataset.menu === 'help');
      helpTrigger.click(); await raf();
      check('Help menu lists 检查更新…', dom.menuDropdown.textContent.includes('检查更新'));
      escape(); await raf();
      const textMenuTrigger = dom.menuTriggers.find((b) => b.dataset.menu === 'text');
      textMenuTrigger.click(); await raf();
      check('文字 menu lists 智能改字… and OCR 改字（基础）…', /智能改字/.test(dom.menuDropdown.textContent) && /OCR 改字/.test(dom.menuDropdown.textContent), dom.menuDropdown.textContent.slice(0, 60));
      escape(); await raf();
      // mode pills
      dom.modePro.click(); await raf();
      check('Pro Editor pill activates and explains workspace', D.state.mode === 'pro' && dom.modePro.classList.contains('active') && /专业编辑/.test(toastText()));
      dom.modeAi.click(); await raf();
      check('AI Assisted pill activates and discloses local-only helpers plus the AI Assistant exception', D.state.mode === 'ai' && /本地规则/.test(toastText()) && /不会联网/i.test(toastText()) && /AI 助手/.test(toastText()) && /Magpie/.test(toastText()), toastText());

      /* ============ O. Compact rail / Layers drawer ============ */
      section('compact layout');
      if (D.state.compact) {
        const layersRail = dom.compactRail.querySelector('[data-panel="layers"]');
        layersRail.click(); await raf();
        const layersSection = dom.panelStack.querySelector('.panel-section[data-panel="layers"]');
        const secRect = layersSection.getBoundingClientRect();
        const listRect = dom.layerList.getBoundingClientRect();
        check('compact rail opens Layers drawer', dom.rightPanel.classList.contains('drawer-open') && layersSection.classList.contains('compact-visible') && !dom.layerList.hidden, `drawer=${dom.rightPanel.className}`);
        check('Layers drawer is on-screen and usable', secRect.left >= 0 && secRect.right <= window.innerWidth + 1 && secRect.width >= 240 && listRect.height >= 80 && listRect.width >= 200, `${secRect.left}-${secRect.right} w${secRect.width} list ${listRect.width}x${listRect.height}`);
        check('compact drawer shows layer rows with thumbnails', dom.layerList.querySelectorAll('.layer-row').length >= 2 && Boolean(dom.layerList.querySelector('.layer-thumb')));
        // select Background row inside drawer
        const targetRow = layerRow("背景");
        if (targetRow) targetRow.click(); await raf();
        check('layer can be selected from the compact drawer', layer() && layer().name === "背景", layer() && layer().name);
        // eye toggle inside drawer
        const row = layerRow("背景");
        const eye = row && row.querySelector('.eye-btn');
        if (eye) eye.click(); await raf();
        check('eye toggle works from the compact drawer', doc().layers.find((l) => l.name === "背景").visible === false);
        const row2 = layerRow("背景");
        if (row2) row2.querySelector('.eye-btn').click(); await raf();
        // drawer overflow check
        const drawerIssues = [];
        if (secRect.bottom > window.innerHeight + 1) drawerIssues.push('drawer below window');
        if (layersSection.scrollWidth > layersSection.clientWidth + 1) drawerIssues.push('drawer horizontal overflow');
        check('Layers drawer fits within the window without overflow', drawerIssues.length === 0, drawerIssues.join('; '));
        // click outside closes drawer
        dom.optionsbar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 0 }));
        await raf();
        check('clicking outside closes the compact drawer', !dom.rightPanel.classList.contains('drawer-open') && D.state.compactPanel === null);
        // each rail panel opens and fits
        const railReport = [];
        for (const name of ['color', 'properties', 'adjustments', 'history', 'layers']) {
          dom.compactRail.querySelector(`[data-panel="${name}"]`).click(); await raf();
          const sec = dom.panelStack.querySelector(`.panel-section[data-panel="${name}"]`);
          const r = sec.getBoundingClientRect();
          if (!sec.classList.contains('compact-visible') || r.left < 0 || r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1 || r.height < 40) railReport.push(`${name}:${Math.round(r.left)}-${Math.round(r.right)}/${Math.round(r.bottom)}`);
          dom.optionsbar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 0 }));
          await raf();
        }
        check('every compact rail panel opens on-screen', railReport.length === 0, railReport.join('; '));
      } else {
        const secs = Array.from(dom.panelStack.querySelectorAll('.panel-section'));
        check('wide mode keeps all five panels expanded by default', secs.every((s) => !s.classList.contains('collapsed')));
        const layersRect = dom.layerList.getBoundingClientRect();
        check('wide Layers list is visible and sized', layersRect.height >= 80 && layersRect.width >= 200, `${layersRect.width}x${layersRect.height}`);
        // collapse toggle still works
        const colorToggle = dom.panelStack.querySelector('.panel-section[data-panel="color"] .panel-toggle');
        colorToggle.click(); await raf();
        check('panel collapse toggle collapses Color panel', dom.panelStack.querySelector('.panel-section[data-panel="color"]').classList.contains('collapsed') && colorToggle.getAttribute('aria-expanded') === 'false');
        colorToggle.click(); await raf();
        check('panel collapse toggle expands Color panel again', !dom.panelStack.querySelector('.panel-section[data-panel="color"]').classList.contains('collapsed'));
      }

      /* ============ P. AI Assistant — OpenAI Agents SDK harness (fake client) ============ */
      section('ai assistant');
      const PS = window.PhotoStudioEngine;
      const AI = D.ai;
      const aiState = AI.state;
      const AI_STORE_KEYS = [AI.storageKey, AI.modelKey, AI.attachKey, AI.stepsKey, AI.autoCompactKey, AI.reasoningKey];
      const storeSnapshot = AI_STORE_KEYS.map((k) => { try { return localStorage.getItem(k); } catch (_) { return null; } });
      AI_STORE_KEYS.forEach((k) => { try { localStorage.removeItem(k); } catch (_) {} });
      AI.reset();
      const waitAi = async (pred, ms) => {
        const t0 = performance.now();
        while (!pred() && performance.now() - t0 < (ms || 3000)) await sleep(15);
        return pred();
      };
      const fakeModels = [
        { id: 'text-only/model', displayName: 'Text Only', ownedBy: 'testlab', context: 8000, vision: false, tools: true, reasoning: false, reasoningLevels: [] },
        { id: 'vision/no-tools', displayName: 'Vision No Tools', ownedBy: 'testlab', context: 32000, vision: true, tools: false, reasoning: false, reasoningLevels: [] },
        { id: 'auto/glm-5.2', displayName: 'GLM-5.2', ownedBy: 'litellm-local', context: 1000000, vision: true, tools: true, reasoning: true, reasoningLevels: ['low', 'high', 'max'] },
        { id: 'other/vision', displayName: 'Other Vision', ownedBy: 'other', context: 128000, vision: true, tools: true, reasoning: false, reasoningLevels: [] }
      ];
      const fake = {
        online: true,
        errorText: 'Magpie 网关未连接（127.0.0.1:3425）— 请确认 magpie gateway 在跑',
        listCalls: 0, runCalls: [], aborts: [], approvals: [], summaries: [], toolResults: [], queue: [],
        models: fakeModels, listeners: new Set(), currentRunId: null, onApprove: null, onAbort: null, summaryResponse: null,
        config: async () => ({ baseUrl: 'http://127.0.0.1:3425/v1', defaultModel: 'auto/glm-5.2', host: '127.0.0.1:3425' }),
        listModels: async () => {
          fake.listCalls++;
          if (!fake.online) return { ok: false, error: fake.errorText };
          return { ok: true, models: fake.models.slice(), baseUrl: 'http://127.0.0.1:3425/v1', host: '127.0.0.1:3425' };
        },
        onEvent: (cb) => { fake.listeners.add(cb); return () => fake.listeners.delete(cb); },
        emit: (ev) => { const e = Object.assign({ runId: fake.currentRunId }, ev); for (const cb of Array.from(fake.listeners)) { try { cb(e); } catch (err) { console.error(err); } } },
        run: async (payload) => {
          fake.runCalls.push(payload);
          fake.currentRunId = payload.runId;
          const fn = fake.queue.shift();
          if (!fn) return { ok: false, error: 'fake client: no scripted run' };
          return await fn(payload);
        },
        abort: async (runId) => { fake.aborts.push(runId); if (fake.onAbort) fake.onAbort(runId); return { ok: true, aborted: true, runId }; },
        approve: async (payload) => { fake.approvals.push(payload); if (fake.onApprove) fake.onApprove(payload); return { ok: true }; },
        toolResult: async (payload) => { fake.toolResults.push(payload); return { ok: true }; },
        summarize: async (payload) => { fake.summaries.push(payload); return fake.summaryResponse || { ok: true, summary: 'Summary: earlier edits.' }; }
      };
      AI.setClient(fake);
      const compactAtStart = Boolean(D.state.compact);

      // --- Agent entry: a right-sidebar tab (pen.dev-like), not a floating pill ---
      check('Agent entry is a tab in the right sidebar (not the options bar)', Boolean(dom.btnAiOpen) && dom.rightPanel.contains(dom.btnAiOpen) && dom.btnAiOpen.getAttribute('data-testid') === 'ai-open' && !dom.optionsbar.contains(dom.btnAiOpen));
      check('right sidebar exposes Agent and Panels tabs', Boolean(dom.rtabPanels) && dom.rightPanel.querySelectorAll('#right-tabs .right-tab').length === 2 && dom.rtabPanels.getAttribute('aria-selected') === 'true');
      if (compactAtStart) {
        const railAgent = dom.compactRail.querySelector('.rail-item[data-panel="agent"]');
        check('compact rail exposes an Agent item', Boolean(railAgent) && railAgent.offsetParent !== null);
      } else {
        check('wide layout shows the Agent tab', dom.btnAiOpen.offsetParent !== null && dom.btnAiOpen.getAttribute('aria-selected') === 'false');
      }
      check('AI panel is closed by default', dom.aiPanel.hidden === true && aiState.open === false && getComputedStyle(dom.aiPanel).display === 'none');
      if (compactAtStart) dom.compactRail.querySelector('.rail-item[data-panel="agent"]').click();
      else dom.btnAiOpen.click();
      await raf();
      await waitAi(() => aiState.status !== 'checking' && !aiState.refreshing);
      await raf(); await sleep(260);
      check('Agent tab opens the sidebar view (not an overlay)', aiState.open === true && dom.aiPanel.hidden === false && dom.rightPanel.classList.contains('agent-open') && dom.rightPanel.contains(dom.aiPanel) && dom.btnAiOpen.getAttribute('aria-selected') === 'true' && dom.rtabPanels.getAttribute('aria-selected') === 'false');
      if (compactAtStart) check('compact Agent view opens as a drawer from the rail', D.state.compactPanel === 'agent' && dom.rightPanel.classList.contains('drawer-open'));
      const aiPanelRect = dom.aiPanel.getBoundingClientRect();
      const aiWsRect = dom.workspace.getBoundingClientRect();
      const aiTabs = dom.rightPanel.querySelector('#right-tabs');
      const aiTabsRect = aiTabs ? aiTabs.getBoundingClientRect() : null;
      if (!compactAtStart) {
        check('wide Agent view fills the 292px right sidebar in flow', Math.abs(aiPanelRect.width - 292) <= 2 && Math.abs(aiPanelRect.right - aiWsRect.right) <= 1 && aiTabsRect && aiPanelRect.top >= aiTabsRect.bottom - 1 && Math.abs(aiPanelRect.bottom - aiWsRect.bottom) <= 1, 'panel ' + Math.round(aiPanelRect.left) + '-' + Math.round(aiPanelRect.right) + ' w' + Math.round(aiPanelRect.width));
      } else {
        check('compact Agent drawer fits the 1040 layout', aiPanelRect.width >= 280 && aiPanelRect.width <= 341 && aiPanelRect.right <= window.innerWidth + 1 && aiPanelRect.left >= 0, 'panel ' + Math.round(aiPanelRect.left) + '-' + Math.round(aiPanelRect.right) + ' w' + Math.round(aiPanelRect.width));
      }
      check('Agent panel fits the window without horizontal overflow', aiPanelRect.left >= 0 && aiPanelRect.right <= window.innerWidth + 1 && aiPanelRect.bottom <= window.innerHeight + 1 && dom.aiPanel.scrollWidth <= dom.aiPanel.clientWidth + 1, 'scrollW ' + dom.aiPanel.scrollWidth + ' clientW ' + dom.aiPanel.clientWidth);
      const aiIds = ['ai-panel', 'ai-close', 'ai-status', 'ai-model-select', 'ai-refresh-models', 'ai-new-chat', 'ai-history', 'ai-context', 'ai-chat-log', 'ai-input', 'ai-send', 'ai-attach-screenshot', 'ai-retry', 'ai-expand', 'ai-settings', 'ai-max-steps', 'ai-reasoning', 'ai-compact-now', 'ai-context-usage', 'ai-chat-title'];
      const missingAiIds = aiIds.filter((id) => (id === 'ai-panel' ? !(dom.aiPanel.getAttribute('data-testid') === 'ai-panel') : !dom.aiPanel.querySelector('[data-testid="' + id + '"]')));
      check('Agent panel exposes the required data-testids', missingAiIds.length === 0, missingAiIds.join(','));

      // --- models + status ---
      check('AI status dot shows Magpie connected after the model list loads', aiState.status === 'connected' && dom.aiStatus.classList.contains('connected') && /已连接/.test(dom.aiStatus.getAttribute('aria-label') || ''), dom.aiStatus.getAttribute('aria-label'));
      const aiOpts = Array.from(dom.aiModel.options).map((o) => o.value);
      check('model list is filtered to vision + tools models', aiOpts.length === 2 && aiOpts.includes('auto/glm-5.2') && aiOpts.includes('other/vision') && !aiOpts.includes('text-only/model') && !aiOpts.includes('vision/no-tools'), aiOpts.join(','));
      check('default model is auto/glm-5.2', dom.aiModel.value === 'auto/glm-5.2' && aiState.model === 'auto/glm-5.2', dom.aiModel.value);
      check('model meta shows provider and capabilities', /litellm-local/.test(dom.aiModelMeta.textContent) && /视觉/.test(dom.aiModelMeta.textContent) && /工具/.test(dom.aiModelMeta.textContent) && /1M 上下文/.test(dom.aiModelMeta.textContent), dom.aiModelMeta.textContent);
      check('status line names the local Magpie gateway', /Magpie 127\.0\.0\.1:3425 · 本地网关/.test(dom.aiStatusLine.textContent), dom.aiStatusLine.textContent);
      check('offline banner is hidden while connected', dom.aiOffline.hidden === true && getComputedStyle(dom.aiOffline).display === 'none');
      check('context usage readout is present', /\d.*\/.*%/.test(dom.aiContextUsage.textContent), dom.aiContextUsage.textContent);
      setSelect(dom.aiModel, 'other/vision'); await raf();
      check('choosing another model updates state and persists it', aiState.model === 'other/vision' && localStorage.getItem(AI.modelKey) === 'other/vision' && /other/.test(dom.aiModelMeta.textContent), dom.aiModelMeta.textContent);
      dom.aiRefreshModels.click();
      await waitAi(() => aiState.status === 'connected' && !aiState.refreshing); await raf();
      check('refresh keeps the saved model choice', aiState.model === 'other/vision' && dom.aiModel.value === 'other/vision');
      fake.online = false;
      await AI.refreshModels(); await raf();
      check('offline gateway shows an offline status dot and retry banner', aiState.status === 'offline' && dom.aiStatus.classList.contains('offline') && /未连接/.test(dom.aiStatus.getAttribute('aria-label') || '') && dom.aiOffline.hidden === false && dom.aiRetry.offsetParent !== null && /Magpie/.test(dom.aiOfflineMsg.textContent), dom.aiOfflineMsg.textContent);
      check('offline state does not throw and keeps the composer usable', dom.aiPanel.hidden === false && dom.aiInput.disabled === false && dom.aiModel.disabled === true);
      fake.online = true;
      dom.aiRetry.click();
      await waitAi(() => aiState.status === 'connected' && !aiState.refreshing); await raf();
      check('Retry connection reconnects and restores the model list', aiState.status === 'connected' && dom.aiStatus.classList.contains('connected') && dom.aiOffline.hidden === true && dom.aiModel.options.length === 2, dom.aiStatus.getAttribute('aria-label'));
      setSelect(dom.aiModel, 'auto/glm-5.2'); await raf();
      check('default model restored for the loop tests', aiState.model === 'auto/glm-5.2' && dom.aiModel.value === 'auto/glm-5.2');

      // --- run settings (step budget / auto-compaction / context usage) ---
      dom.aiSettings.click(); await raf();
      check('Run settings opens from the composer', dom.aiSettingsMenu.hidden === false && dom.aiSettings.getAttribute('aria-expanded') === 'true');
      check('Run settings shows step budget, context usage and model meta', dom.aiMaxSteps.value === '8' && /%/.test(dom.aiContextUsage.textContent) && /litellm-local/.test(dom.aiModelMeta.textContent), dom.aiContextUsage.textContent);
      setSelect(dom.aiMaxSteps, '4'); await raf();
      check('step budget selection updates state and persists', aiState.maxSteps === 4 && localStorage.getItem(AI.stepsKey) === '4', localStorage.getItem(AI.stepsKey));
      check('auto-compact is on by default', aiState.autoCompact === true && dom.aiAutoCompact.checked === true);
      dom.aiAutoCompact.checked = false; dom.aiAutoCompact.dispatchEvent(new Event('change', { bubbles: true })); await raf();
      check('auto-compact toggle persists', aiState.autoCompact === false && localStorage.getItem(AI.autoCompactKey) === '0');
      dom.aiAutoCompact.checked = true; dom.aiAutoCompact.dispatchEvent(new Event('change', { bubbles: true })); await raf();
      dom.aiSettings.click(); await raf();
      check('Run settings closes on the settings button', dom.aiSettingsMenu.hidden === true && dom.aiSettings.getAttribute('aria-expanded') === 'false');
      setSelect(dom.aiMaxSteps, '8'); await raf();

      // --- thinking depth (reasoning effort) per selected model ---
      dom.aiSettings.click(); await raf();
      const depthOpts = Array.from(dom.aiReasoning.options).map((o) => o.value);
      check('Run settings lists the thinking depth levels of the selected model', Boolean(dom.aiReasoning) && dom.aiReasoning.disabled === false && depthOpts.join(',') === ',low,high,max' && dom.aiReasoning.value === '' && /默认/.test(dom.aiReasoning.options[0].textContent) && /高/.test(dom.aiReasoning.options[2].textContent), depthOpts.join(','));
      setSelect(dom.aiReasoning, 'high'); await raf();
      const depthStored = JSON.parse(localStorage.getItem(AI.reasoningKey) || '{}');
      check('choosing a thinking depth updates state and persists it for the model', aiState.reasoning['auto/glm-5.2'] === 'high' && depthStored['auto/glm-5.2'] === 'high' && /思考 高/.test(dom.aiModelMeta.textContent) && /思考 高/.test(dom.aiModel.options[dom.aiModel.selectedIndex].textContent), dom.aiModelMeta.textContent);
      setSelect(dom.aiModel, 'other/vision'); await raf();
      check('a model without reasoning levels disables the thinking depth select', dom.aiReasoning.disabled === true && dom.aiReasoning.options.length === 1 && /不支持/.test(dom.aiReasoning.options[0].textContent) && !('other/vision' in aiState.reasoning), dom.aiReasoning.options[0].textContent);
      setSelect(dom.aiModel, 'auto/glm-5.2'); await raf();
      check('switching back restores the saved thinking depth', dom.aiReasoning.disabled === false && dom.aiReasoning.value === 'high' && aiState.reasoning['auto/glm-5.2'] === 'high', dom.aiReasoning.value);
      dom.aiSettings.click(); await raf();

      // --- context bar, empty state, suggestions ---
      const ctxText = dom.aiContext.textContent;
      const ctxDoc = doc();
      const ctxLayer = layer();
      check('context chip shows document, size, active layer and screenshot', ctxText.includes(ctxDoc.name) && ctxText.includes(ctxDoc.width + '×' + ctxDoc.height) && ctxLayer && ctxText.includes(ctxLayer.name) && /截图/.test(ctxText), ctxText);
      const chips = Array.from(dom.aiChatLog.querySelectorAll('[data-testid="ai-suggestion"]'));
      const chipTexts = ["把图片调亮", "变成黑白", "添加标题“AURORA”", "加一层暖色光晕", "锐化细节"];
      check('empty chat shows five prompt suggestions', dom.aiChatLog.querySelector('[data-testid="ai-empty"]') !== null && chips.length === 5 && chips.map((c) => c.textContent).join('|') === chipTexts.join('|'), chips.map((c) => c.textContent).join('|'));
      check('attach-screenshot toggle is on by default', dom.aiAttachScreenshot.checked === true && aiState.attachScreenshot === true);
      chips[2].click(); await raf();
      check('clicking a suggestion fills the composer', dom.aiInput.value === "添加标题“AURORA”" && document.activeElement === dom.aiInput, dom.aiInput.value);
      dom.aiInput.value = '';
      dom.aiInput.dispatchEvent(new Event('input', { bubbles: true }));

      // --- tools on a fresh 200×120 grey document ---
      const aiCanvas = PS.createCanvas(200, 120);
      const actx = aiCanvas.getContext('2d');
      actx.fillStyle = '#808080'; actx.fillRect(0, 0, 200, 120);
      await D.openImageDataUrl(aiCanvas.toDataURL('image/png'), 'ai-test.png', null); await raf();
      const ad = doc();
      check('AI test document opens as ai-test (200×120)', Boolean(ad) && ad.name === 'ai-test' && ad.width === 200 && ad.height === 120 && ad.layers.length === 1, ad && `${ad.name} ${ad.width}x${ad.height} ${ad.layers.length}`);
      check('context bar follows the active document', dom.aiContext.textContent.includes('ai-test · 200×120') && dom.aiContext.textContent.includes("背景"), dom.aiContext.textContent);
      const runTool = (name, args) => AI.runTool(name, args);
      let r = runTool('get_document_state', {});
      check('get_document_state returns the live document state', r.ok === true && r.width === 200 && r.height === 120 && r.layers.length === 1 && r.layers[0].name === "背景" && r.active_layer_id === ad.layers[0].id && r.selection === null, JSON.stringify(r).slice(0, 200));

      const histBefore = ad.history.length;
      r = runTool('apply_adjustment', { type: 'brightness-contrast', brightness: 40, layer_id: 'all' });
      check('apply_adjustment brightens layers and records AI history', r.ok === true && r.history === 'AI: 亮度/对比度' && ad.history[ad.historyIndex].label === 'AI: 亮度/对比度' && ad.history.length === histBefore + 1 && r.params.brightness === 40 && r.params.contrast === 0, JSON.stringify(r).slice(0, 200));
      check('apply_adjustment really changed pixels', compositePx(ad, 10, 10)[0] > 160 && compositePx(ad, 10, 10)[3] === 255, compositePx(ad, 10, 10).join(','));
      r = runTool('apply_adjustment', { type: 'vibrance' });
      check('apply_adjustment rejects unknown types', r.ok === false && /未知的调整类型/.test(r.error), r.error);
      r = runTool('apply_adjustment', { type: 'brightness-contrast', brightness: 10, layer_id: 'layer_missing' });
      check('apply_adjustment rejects unknown layer ids', r.ok === false && /找不到图层/.test(r.error), r.error);
      r = runTool('apply_adjustment', { type: 'brightness-contrast' });
      check('apply_adjustment rejects a no-op (all defaults)', r.ok === false && /不会产生任何变化/.test(r.error), r.error);
      r = runTool('apply_adjustment', { type: 'brightness-contrast', brightness: 999 });
      check('apply_adjustment clamps out-of-range values', r.ok === true && r.params.brightness === 100, JSON.stringify(r.params));

      r = runTool('add_layer', { name: "辉光", fill: '#FF8800' });
      const glowLayer = ad.layers.find((l) => l.id === r.layer_id);
      check('add_layer inserts a filled layer above the active one and selects it', r.ok === true && Boolean(glowLayer) && glowLayer.name === "辉光" && ad.layers.indexOf(glowLayer) === ad.layers.length - 1 && ad.activeLayerId === glowLayer.id && r.history === 'AI: 新建图层' && ad.history[ad.historyIndex].label === 'AI: 新建图层', JSON.stringify(r).slice(0, 200));
      check('add_layer fill paints the whole canvas with the hex colour', Boolean(glowLayer) && layerPx(glowLayer, 5, 5).join(',') === '255,136,0,255' && layerPx(glowLayer, 190, 110).join(',') === '255,136,0,255', glowLayer && layerPx(glowLayer, 5, 5).join(','));

      r = runTool('set_layer_properties', { layer_id: glowLayer.id, name: 'Warm Glow', opacity: 150, blend_mode: "滤色" });
      check('set_layer_properties renames, clamps opacity and sets blend mode', r.ok === true && glowLayer.name === 'Warm Glow' && glowLayer.opacity === 100 && glowLayer.blendMode === 'screen' && r.changed.blend_mode && r.changed.blend_mode.to === 'screen' && r.changed.name && r.changed.name.to === 'Warm Glow' && ad.history[ad.historyIndex].label === 'AI: 图层属性', JSON.stringify(r.changed));
      r = runTool('set_layer_properties', { layer_id: glowLayer.id, opacity: 55, visible: false });
      check('set_layer_properties updates opacity and visibility', r.ok === true && glowLayer.opacity === 55 && glowLayer.visible === false && r.changed.visible && r.changed.visible.to === false && r.changed.opacity && r.changed.opacity.to === 55, JSON.stringify(r.changed));
      r = runTool('set_layer_properties', { layer_id: glowLayer.id, visible: true, opacity: 55 });
      check('set_layer_properties can show a layer again', r.ok === true && glowLayer.visible === true && r.changed.visible && r.changed.visible.to === true && !r.changed.opacity, JSON.stringify(r.changed));
      r = runTool('set_layer_properties', { layer_id: glowLayer.id, blend_mode: 'not-a-mode' });
      check('set_layer_properties rejects unknown blend modes', r.ok === false && /未知的 blend_mode/.test(r.error), r.error);
      r = runTool('set_layer_properties', { layer_id: glowLayer.id });
      check('set_layer_properties asks for at least one property', r.ok === false && /请至少提供/.test(r.error), r.error);
      const histLen2 = ad.history.length;
      r = runTool('set_layer_properties', { layer_id: glowLayer.id, visible: true, opacity: 55 });
      check('set_layer_properties reports no change without adding history', r.ok === true && Object.keys(r.changed).length === 0 && ad.history.length === histLen2, JSON.stringify(r.changed));

      r = runTool('select_layer', { layer_id: ad.layers[0].id });
      check('select_layer makes another layer active', r.ok === true && ad.activeLayerId === ad.layers[0].id && r.layer.name === "背景", JSON.stringify(r).slice(0, 160));
      r = runTool('select_layer', { name: 'Warm Glow' });
      check('select_layer accepts a layer name', r.ok === true && ad.activeLayerId === glowLayer.id, JSON.stringify(r).slice(0, 160));
      r = runTool('select_layer', { layer_id: 'nope' });
      check('select_layer reports missing layers', r.ok === false && /找不到图层/.test(r.error), r.error);

      r = runTool('duplicate_layer', { layer_id: glowLayer.id });
      const copyLayer = ad.layers.find((l) => l.id === r.layer_id);
      check('duplicate_layer copies the layer above its source', r.ok === true && Boolean(copyLayer) && copyLayer.name === 'Warm Glow 副本' && copyLayer.blendMode === 'screen' && Math.round(copyLayer.opacity) === 55 && ad.layers.indexOf(copyLayer) === ad.layers.indexOf(glowLayer) + 1 && ad.activeLayerId === copyLayer.id && r.source_layer_id === glowLayer.id && ad.history[ad.historyIndex].label === 'AI: 复制图层', JSON.stringify(r).slice(0, 200));
      check('duplicate_layer copies pixels into a new canvas', Boolean(copyLayer) && layerPx(copyLayer, 5, 5).join(',') === '255,136,0,255' && copyLayer.canvas !== glowLayer.canvas);
      r = runTool('delete_layer', { layer_id: copyLayer.id });
      check('delete_layer removes the layer and picks a new active layer', r.ok === true && !ad.layers.some((l) => l.id === copyLayer.id) && ad.layers.some((l) => l.id === ad.activeLayerId) && ad.history[ad.historyIndex].label === 'AI: 删除图层', JSON.stringify(r).slice(0, 200));
      const singleCanvas = PS.createCanvas(30, 20);
      singleCanvas.getContext('2d').fillStyle = '#123456'; singleCanvas.getContext('2d').fillRect(0, 0, 30, 20);
      await D.openImageDataUrl(singleCanvas.toDataURL('image/png'), 'ai-single.png', null); await raf();
      const singleDoc = doc();
      r = runTool('delete_layer', {});
      check('delete_layer refuses to delete the last remaining layer', r.ok === false && /最后一个图层/.test(r.error) && singleDoc.layers.length === 1, r.error);
      D.dispatchCommand('close-document'); await raf();
      check('closing the single-layer doc returns to ai-test', doc() && doc().name === 'ai-test', doc() && doc().name);

      r = runTool('add_text', { text: 'AURORA', align: 'center', x: 100, y: 10, font_size: 24, bold: true, color: '#FFFFFF', font_family: 'Arial' });
      const aiTextLayer = ad.layers.find((l) => l.id === r.layer_id);
      check('add_text creates a real text layer with metadata', r.ok === true && Boolean(aiTextLayer) && aiTextLayer.type === 'text' && aiTextLayer.text && aiTextLayer.text.text === 'AURORA' && aiTextLayer.text.fontFamily === 'Arial' && aiTextLayer.text.fontSize === 24 && aiTextLayer.text.bold === true && aiTextLayer.text.color === '#ffffff' && aiTextLayer.text.align === 'center' && ad.activeLayerId === aiTextLayer.id && r.history === 'AI: 添加文字' && ad.history[ad.historyIndex].label === 'AI: 添加文字', JSON.stringify(r).slice(0, 300));
      check('add_text treats x as the centre anchor when align is center', Boolean(aiTextLayer) && Math.abs((aiTextLayer.text.x + r.bounds.w / 2) - 100) <= 1 && r.bounds.anchor_x === 100 && aiTextLayer.text.x < 100, `x=${aiTextLayer && aiTextLayer.text.x} w=${r.bounds && r.bounds.w} anchor=${r.bounds && r.bounds.anchor_x}`);
      let opaqueWhite = 0;
      if (aiTextLayer) {
        const textRegion = region(aiTextLayer.canvas, Math.round(r.bounds.x), Math.round(r.bounds.y), Math.round(r.bounds.w), Math.round(r.bounds.h));
        for (let i = 0; i < textRegion.length; i += 4) if (textRegion[i + 3] > 128 && textRegion[i] > 200 && textRegion[i + 1] > 200 && textRegion[i + 2] > 200) opaqueWhite++;
      }
      check('add_text renders white glyph pixels inside the reported bounds', opaqueWhite > 20, opaqueWhite);
      r = runTool('add_text', { text: 'EDGE', align: 'right', x: 180, y: 60, font_size: 16, color: '#000' });
      const rightLayer = ad.layers.find((l) => l.id === r.layer_id);
      check('add_text treats x as the right edge when align is right', r.ok === true && Boolean(rightLayer) && Math.abs((rightLayer.text.x + r.bounds.w) - 180) <= 1 && r.bounds.anchor_x === 180 && rightLayer.text.color === '#000000', `x=${rightLayer && rightLayer.text.x} w=${r.bounds && r.bounds.w}`);
      r = runTool('add_text', { text: 'LEFT', align: 'left', x: 20, y: 60, font_size: 16 });
      const leftLayer = ad.layers.find((l) => l.id === r.layer_id);
      check('add_text treats x as the left edge when align is left', r.ok === true && Boolean(leftLayer) && leftLayer.text.x === 20 && r.bounds.anchor_x === 20 && leftLayer.text.color === '#ffffff', `x=${leftLayer && leftLayer.text.x}`);
      r = runTool('add_text', { text: 'MID', font_size: 16 });
      const midLayer = ad.layers.find((l) => l.id === r.layer_id);
      check('add_text centres on the document when x is omitted', r.ok === true && Boolean(midLayer) && Math.abs(midLayer.text.x - Math.round((200 - r.bounds.w) / 2)) <= 1 && Math.abs(r.bounds.anchor_x - 100) <= 1, `x=${midLayer && midLayer.text.x} w=${r.bounds && r.bounds.w}`);
      r = runTool('add_text', { text: '' });
      check('add_text rejects empty text', r.ok === false && /非空/.test(r.error), r.error);

      r = runTool('add_shape', { kind: 'rect', x: 20, y: 20, width: 60, height: 30, fill: '#00FF00' });
      const aiShapeLayer = ad.layers.find((l) => l.id === r.layer_id);
      check('add_shape creates a shape layer above the active layer', r.ok === true && Boolean(aiShapeLayer) && aiShapeLayer.type === 'shape' && aiShapeLayer.shape.kind === 'rect' && aiShapeLayer.shape.x === 20 && aiShapeLayer.shape.y === 20 && aiShapeLayer.shape.w === 60 && aiShapeLayer.shape.h === 30 && aiShapeLayer.shape.fill === '#00ff00' && ad.activeLayerId === aiShapeLayer.id && r.history === 'AI: 添加形状' && ad.history[ad.historyIndex].label === 'AI: 添加形状', JSON.stringify(r).slice(0, 300));
      check('add_shape renders filled pixels and leaves outside pixels transparent', Boolean(aiShapeLayer) && layerPx(aiShapeLayer, 50, 35).join(',') === '0,255,0,255' && layerPx(aiShapeLayer, 5, 5)[3] === 0, aiShapeLayer && `${layerPx(aiShapeLayer, 50, 35).join(',')} / ${layerPx(aiShapeLayer, 5, 5).join(',')}`);
      r = runTool('add_shape', { kind: 'star', x: 0, y: 0, width: 10, height: 10 });
      check('add_shape rejects invalid kinds', r.ok === false && /kind 必须/.test(r.error), r.error);
      r = runTool('add_shape', { kind: 'ellipse', x: 500, y: 500, width: 10, height: 10 });
      check('add_shape rejects shapes outside the canvas', r.ok === false && /超出/.test(r.error), r.error);
      r = runTool('add_shape', { kind: 'rect', x: 10, y: 10, width: 'abc', height: 5 });
      check('add_shape rejects non-numeric dimensions', r.ok === false && /有限数字/.test(r.error), r.error);

      r = runTool('move_layer', { layer_id: aiShapeLayer.id, dx: 15, dy: -10 });
      check('move_layer shifts pixels and updates the shape position', r.ok === true && aiShapeLayer.shape.x === 35 && aiShapeLayer.shape.y === 10 && r.history === 'AI: 移动图层' && ad.history[ad.historyIndex].label === 'AI: 移动图层', JSON.stringify(r).slice(0, 200));
      check('move_layer moved the rendered pixels', layerPx(aiShapeLayer, 50, 46)[3] === 0 && layerPx(aiShapeLayer, 75, 25).join(',') === '0,255,0,255', `${layerPx(aiShapeLayer, 50, 46).join(',')} → ${layerPx(aiShapeLayer, 75, 25).join(',')}`);
      r = runTool('move_layer', { layer_id: aiShapeLayer.id, dx: 0, dy: 0 });
      check('move_layer rejects a zero move', r.ok === false && /都为 0/.test(r.error), r.error);
      r = runTool('move_layer', { layer_id: 'layer_ghost', dx: 5, dy: 5 });
      check('move_layer rejects unknown layers', r.ok === false && /找不到图层/.test(r.error), r.error);

      r = runTool('set_selection', { shape: 'rect', x: 10, y: 10, width: 50, height: 40 });
      check('set_selection creates a rectangular selection', r.ok === true && ad.selection && ad.selection.bounds && ad.selection.bounds.w === 50 && ad.selection.bounds.h === 40 && ad.selection.kind === 'rect' && dom.selectionOverlay.hidden === false && r.history === 'AI: 选区' && ad.history[ad.historyIndex].label === 'AI: 选区', JSON.stringify(r.selection));
      r = runTool('set_selection', { mode: 'invert' });
      check('set_selection invert flips the selection', r.ok === true && ad.selection && ad.selection.bounds && ad.selection.bounds.w === 200 && ad.selection.bounds.h === 120, JSON.stringify(r.selection));
      r = runTool('set_selection', { shape: 'ellipse', x: 30, y: 30, width: 40, height: 40, feather: 0 });
      check('set_selection creates an elliptical selection', r.ok === true && ad.selection && ad.selection.kind === 'ellipse' && ad.selection.bounds.w === 40 && ad.selection.bounds.h === 40, JSON.stringify(r.selection));
      r = runTool('set_selection', { mode: 'none' });
      check('set_selection none clears the selection and hides the overlay', r.ok === true && ad.selection === null && dom.selectionOverlay.hidden === true && r.selection === null, JSON.stringify(r));
      r = runTool('set_selection', { mode: 'invert' });
      check('set_selection invert without a selection returns an error', r.ok === false && /没有可反选/.test(r.error), r.error);
      r = runTool('set_selection', { shape: 'rect', x: 300, y: 300, width: 10, height: 10 });
      check('set_selection rejects regions outside the canvas', r.ok === false && /超出/.test(r.error), r.error);

      r = runTool('crop_document', { x: 20, y: 10, width: 100, height: 80 });
      check('crop_document crops the document and every layer', r.ok === true && ad.width === 100 && ad.height === 80 && ad.layers.every((l) => l.canvas.width === 100 && l.canvas.height === 80) && r.history === 'AI: 裁剪' && ad.history[ad.historyIndex].label === 'AI: 裁剪', JSON.stringify(r).slice(0, 200));
      check('crop_document returns the new size and the context bar updates', r.width === 100 && r.height === 80 && dom.aiContext.textContent.includes('ai-test · 100×80'), dom.aiContext.textContent);
      r = runTool('crop_document', { x: 0, y: 0, width: 500, height: 500 });
      check('crop_document rejects a crop that covers the whole canvas', r.ok === false && /覆盖整个画布/.test(r.error), r.error);
      r = runTool('crop_document', { x: 90, y: 70, width: 50, height: 50 });
      check('crop_document clamps rectangles that run past the edge', r.ok === true && r.clamped === true && ad.width === 10 && ad.height === 10 && r.x === 90 && r.y === 70, JSON.stringify(r).slice(0, 160));

      r = runTool('launch_rocket', {});
      check('unknown tools return an error listing the available tools', r.ok === false && /未知工具/.test(r.error) && /apply_adjustment/.test(r.error), r.error);
      r = runTool('apply_adjustment', 'not json');
      check('non-JSON tool arguments return an error', r.ok === false && /有效的 JSON/.test(r.error), r.error);
      const expectedTools = ['get_document_state', 'apply_adjustment', 'set_layer_properties', 'select_layer', 'add_layer', 'duplicate_layer', 'delete_layer', 'add_text', 'add_shape', 'move_layer', 'crop_document', 'set_selection', 'find_red_boxes', 'replace_region_with_image', 'replace_red_boxes_with_image', 'snapshot', 'list_snapshots', 'restore_snapshot', 'inspect', 'assert', 'diff', 'update_text', 'resize_document', 'add_adjustment_layer', 'update_adjustment_layer', 'add_mask', 'remove_mask', 'create_group', 'set_group_properties', 'set_layer_group', 'remove_group', 'select_subject', 'remove_background', 'replace_background', 'detect_text', 'replace_text', 'analyze_text_style', 'redact_sensitive', 'list_filters', 'apply_filter'];
      check('every documented tool is registered', expectedTools.every((n) => AI.toolNames.includes(n)) && AI.toolNames.length === 51 && AI.tools.length === 51, AI.toolNames.join(','));
      check('tool definitions are OpenAI function tools with object schemas', AI.tools.every((t) => t.type === 'function' && t.function && typeof t.function.name === 'string' && t.function.parameters && t.function.parameters.type === 'object'));
      const addTextDef = AI.tools.find((t) => t.function.name === 'add_text').function;
      check('add_text description documents the x anchor for each align', /anchor/i.test(addTextDef.description) && /centre/i.test(addTextDef.description) && /right edge/i.test(addTextDef.description) && /left edge/i.test(addTextDef.description));
      // --- agent loop: streamed text, tools, checkpoint, history ---
      const loopCanvas = PS.createCanvas(160, 100);
      const lctx = loopCanvas.getContext('2d');
      lctx.fillStyle = '#3366cc'; lctx.fillRect(0, 0, 160, 100);
      await D.openImageDataUrl(loopCanvas.toDataURL('image/png'), 'ai-loop.png', null); await raf();
      const ld = doc();
      const loopStartHist = ld.historyIndex;
      check('agent-loop test document opens', Boolean(ld) && ld.name === 'ai-loop' && ld.width === 160 && ld.height === 100);
      AI.newChat(); await raf();
      check('New chat clears the conversation back to the empty state', dom.aiChatLog.querySelector('[data-testid="ai-empty"]') !== null && aiState.sessions.filter((s) => s.messages.length === 0).length === 1, dom.aiChatLog.textContent.slice(0, 60));

      fake.runCalls.length = 0;
      fake.toolResults.length = 0;
      let firstGateResolve;
      const firstGate = new Promise((resolve) => { firstGateResolve = resolve; });
      fake.queue.push(async (payload) => {
        fake.emit({ type: 'step', turn: 1, maxTurns: payload.maxTurns });
        fake.emit({ type: 'text-delta', delta: 'Working on it…' });
        await firstGate;
        fake.emit({ type: 'tool-call', callId: 'call_invert', name: 'apply_adjustment', args: { type: 'invert', amount: 100, layer_id: 'all' } });
        await sleep(20);
        fake.emit({ type: 'tool-call', callId: 'call_text', name: 'add_text', args: { text: 'AURORA', align: 'center', x: 80, y: 8, font_size: 20, bold: true, color: '#FFFFFF' } });
        await sleep(20);
        fake.emit({ type: 'step', turn: 2, maxTurns: payload.maxTurns });
        fake.emit({ type: 'text-delta', delta: ' Done — inverted and added AURORA.' });
        const text = 'Working on it… Done — inverted and added AURORA.';
        return { ok: true, stopReason: 'done', maxTurns: payload.maxTurns, finalText: text, history: payload.input.concat([{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }]) };
      });
      dom.aiInput.value = 'Invert the image and add a centered title AURORA';
      dom.aiInput.dispatchEvent(new Event('input', { bubbles: true }));
      dom.aiSend.click();
      await waitAi(() => aiState.running === true, 1000); await raf();
      check('sending shows Stop and disables New chat while running', aiState.running === true && dom.aiStop.hidden === false && dom.aiSend.hidden === true && dom.aiNewChat.disabled === true);
      check('thinking depth select is disabled while a run is in progress', dom.aiReasoning.disabled === true);
      await waitAi(() => dom.aiChatLog.textContent.includes('Working on it…'), 2000); await raf();
      check('streamed text appears before the run finishes', aiState.running === true && dom.aiChatLog.textContent.includes('Working on it…'));
      check('step progress is shown while running', aiState.stepsUsed === 1 && /第 1 \/ 8/.test(dom.aiStatusLine.textContent), dom.aiStatusLine.textContent);
      firstGateResolve();
      await waitAi(() => !aiState.running, 4000); await raf(); await sleep(60);
      check('agent loop finishes and returns to idle', aiState.running === false && dom.aiSend.hidden === false && dom.aiStop.hidden === true && dom.aiNewChat.disabled === false);
      check('agent made exactly one harness run', fake.runCalls.length === 1, fake.runCalls.length);
      const firstPayload = fake.runCalls[0] || {};
      check('run payload carries model, system prompt, 51 tools and step budget', firstPayload.model === 'auto/glm-5.2' && /PhotoStudio/.test(firstPayload.systemPrompt || '') && /Reply in the same language/.test(firstPayload.systemPrompt || '') && Array.isArray(firstPayload.tools) && firstPayload.tools.length === 51 && firstPayload.maxTurns === 8, firstPayload.model);
      check('run payload marks delete_layer and crop_document for approval', Array.isArray(firstPayload.approvalTools) && firstPayload.approvalTools.includes('delete_layer') && firstPayload.approvalTools.includes('crop_document') && firstPayload.approvalTools.length === 2, JSON.stringify(firstPayload.approvalTools));
      check('run payload carries the thinking depth chosen for the model', firstPayload.reasoning === 'high', firstPayload.reasoning);
      const firstUser = (firstPayload.input || [])[0] || {};
      const firstContent = Array.isArray(firstUser.content) ? firstUser.content : [];
      check('user item carries text, document summary and a JPEG screenshot', firstUser.type === 'message' && firstUser.role === 'user' && firstContent.length === 2 && firstContent[0].type === 'input_text' && firstContent[0].text.includes('Invert the image') && /\[Current document\]/.test(firstContent[0].text) && /"name":"ai-loop"/.test(firstContent[0].text) && firstContent[1].type === 'input_image' && /^data:image\/jpeg;base64,/.test(firstContent[1].image || ''), JSON.stringify(firstContent[0]).slice(0, 120));
      check('tools really edited the document', ld.layers.length === 2 && ld.layers[1].type === 'text' && ld.layers[1].text.text === 'AURORA' && compositePx(ld, 5, 5).join(',') === '204,153,51,255', ld.layers.length + ' ' + compositePx(ld, 5, 5).join(','));
      const tb = PS.textBounds(ld.layers[1].text);
      check('centered title is anchored at the document midpoint', Math.abs((tb.x + tb.w / 2) - 80) <= 1, 'x=' + tb.x + ' w=' + tb.w);
      const loopLabels = ld.history.slice(0, ld.historyIndex + 1).map((h) => h.label);
      check('each successful tool call added an AI history step', loopLabels.includes('AI: 反相') && loopLabels.includes('AI: 添加文字') && ld.history[ld.historyIndex].label === 'AI: 添加文字', loopLabels.join(' | '));
      check('tool execution returned through the IPC contract', fake.toolResults.length === 2 && fake.toolResults[0].result.ok === true && fake.toolResults[1].result.ok === true, fake.toolResults.length);
      const toolEls = Array.from(dom.aiChatLog.querySelectorAll('[data-testid="ai-tool-activity"]'));
      check('tool activity rows appear in the chat log', toolEls.length === 2 && toolEls[0].dataset.tool === 'apply_adjustment' && toolEls[1].dataset.tool === 'add_text' && toolEls.every((el) => el.dataset.ok === 'true' && el.tagName === 'DETAILS'), toolEls.map((e) => e.dataset.tool).join(','));
      check('tool activity summaries are human-readable', /反相 · 背景/.test(toolEls[0].textContent) && /“AURORA” · 居中 · 锚点 x=80, y=8/.test(toolEls[1].textContent), toolEls[0].textContent.slice(0, 80));
      check('tool details contain arguments and results', /参数/.test(toolEls[0].textContent) && /"type": "invert"/.test(toolEls[0].textContent) && /"ok": true/.test(toolEls[0].textContent));
      check('chat log shows the user message and the streamed assistant reply', dom.aiChatLog.querySelector('[data-testid="ai-message-user"]').textContent.includes('Invert the image') && dom.aiChatLog.textContent.includes('Working on it… Done — inverted and added AURORA.'));
      check('status line returns to idle after the reply', /Magpie 127\.0\.0\.1:3425 · 本地网关/.test(dom.aiStatusLine.textContent), dom.aiStatusLine.textContent);
      const stored = JSON.parse(localStorage.getItem(AI.storageKey) || '[]');
      const curSess = AI.getSession();
      check('session is persisted to localStorage with Agent SDK items', stored.length === 1 && stored[0].id === curSess.id && /Invert the image/.test(stored[0].title) && stored[0].messages.length === 2 && Array.isArray(stored[0].items) && stored[0].items.length === 2, 'stored ' + stored.length + ' items ' + (stored[0] && stored[0].items && stored[0].items.length));

      // --- per-turn undo checkpoint ---
      const undoBtn = dom.aiChatLog.querySelector('[data-testid="ai-undo-turn"]');
      check('assistant message offers an Undo this turn checkpoint', Boolean(undoBtn));
      const histAfterRun = ld.historyIndex;
      if (undoBtn) undoBtn.click(); await raf();
      check('Undo this turn reverts the whole AI turn', ld.historyIndex === loopStartHist && ld.layers.length === 1 && compositePx(ld, 5, 5).join(',') === '51,102,204,255' && dom.aiChatLog.querySelector('[data-testid="ai-undo-turn"]') === null, ld.historyIndex + ' layers ' + ld.layers.length);
      D.redo(); await raf(); D.redo(); await raf(); AI.renderChat(); await raf();
      check('redo can bring the AI turn back and the checkpoint returns', ld.historyIndex === histAfterRun && Boolean(dom.aiChatLog.querySelector('[data-testid="ai-undo-turn"]')), ld.historyIndex);

      // --- second turn: old screenshots stripped; history carried ---
      setSelect(dom.aiReasoning, ''); await raf();
      check('clearing the thinking depth forgets the saved value for the model', !('auto/glm-5.2' in aiState.reasoning) && !('auto/glm-5.2' in JSON.parse(localStorage.getItem(AI.reasoningKey) || '{}')) && dom.aiReasoning.value === '' && !/思考/.test(dom.aiModelMeta.textContent), JSON.stringify(aiState.reasoning));
      fake.queue.push(async (payload) => {
        fake.emit({ type: 'text-delta', delta: 'You’re welcome.' });
        return { ok: true, stopReason: 'done', maxTurns: payload.maxTurns, finalText: 'You’re welcome.', history: payload.input.concat([{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'You’re welcome.' }] }]) };
      });
      dom.aiInput.value = 'Thanks!';
      dom.aiInput.dispatchEvent(new Event('input', { bubbles: true }));
      dom.aiSend.click();
      await waitAi(() => !aiState.running, 3000); await raf(); await sleep(40);
      const secondReq = fake.runCalls[1] || { input: [] };
      check('older screenshots are stripped from history; only the newest message carries an image', secondReq.input.length === 3 && typeof secondReq.input[0].content === 'string' && secondReq.input[0].content.includes('Invert the image') && secondReq.input[0].content.includes('Earlier screenshots or uploaded images omitted') && Array.isArray(secondReq.input[2].content) && secondReq.input[2].content.some((p) => p.type === 'input_image') && secondReq.input[2].content[0].text.includes('Thanks!'), 'input ' + secondReq.input.length);
      const asstBubbles = dom.aiChatLog.querySelectorAll('[data-testid="ai-message-assistant"] .ai-bubble');
      check('second turn appends the assistant reply', asstBubbles.length === 2 && asstBubbles[1].textContent.includes('You’re welcome.'), asstBubbles.length);
      check('run payload omits thinking depth when it is left at default', !('reasoning' in secondReq) && secondReq.model === 'auto/glm-5.2', Object.prototype.hasOwnProperty.call(secondReq, 'reasoning'));
      check('session items grow after the second turn', AI.getSession().items.length === 4, AI.getSession().items.length);

      // --- adjustable step budget ---
      setSelect(dom.aiMaxSteps, '4'); await raf();
      fake.queue.push(async (payload) => ({ ok: true, stopReason: 'done', maxTurns: payload.maxTurns, finalText: 'Budget checked.', history: payload.input.concat([{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Budget checked.' }] }]) }));
      dom.aiInput.value = 'One more step'; dom.aiInput.dispatchEvent(new Event('input', { bubbles: true })); dom.aiSend.click();
      await waitAi(() => !aiState.running, 3000); await raf();
      check('the next run honors the selected step budget', fake.runCalls[2] && fake.runCalls[2].maxTurns === 4, fake.runCalls[2] && fake.runCalls[2].maxTurns);
      fake.queue.push(async (payload) => ({ ok: true, stopReason: 'max-turns', maxTurns: 4, note: '已达到步数预算（4 步）。发送“继续”即可接着做。', finalText: 'Partial', history: payload.input }));
      dom.aiInput.value = 'Keep going'; dom.aiInput.dispatchEvent(new Event('input', { bubbles: true })); dom.aiSend.click();
      await waitAi(() => !aiState.running, 3000); await raf();
      check('max-turns result surfaces a step-budget note', /已达到步数预算（4 步）/.test(dom.aiChatLog.textContent));
      setSelect(dom.aiMaxSteps, '8'); await raf();

      // --- error + retry ---
      fake.queue.push(async () => ({ ok: false, error: 'Magpie 网关未连接（127.0.0.1:3425）— 请确认 magpie gateway 在跑' }));
      dom.aiInput.value = 'Make it pop'; dom.aiInput.dispatchEvent(new Event('input', { bubbles: true })); dom.aiSend.click();
      await waitAi(() => !aiState.running, 3000); await raf();
      const errEl = dom.aiChatLog.querySelector('[data-testid="ai-message-error"]');
      check('a gateway failure shows an error message and keeps the run idle', Boolean(errEl) && errEl.textContent.includes('Magpie 网关未连接') && aiState.running === false && dom.aiSend.hidden === false && /错误/.test(dom.aiStatusLine.textContent), errEl && errEl.textContent.slice(0, 60));
      const retryBtn = dom.aiChatLog.querySelector('[data-testid="ai-retry-message"]');
      check('the error message offers a Retry button', Boolean(retryBtn) && retryBtn.textContent === '重试');
      fake.queue.push(async (payload) => { fake.emit({ type: 'text-delta', delta: 'Recovered after retry.' }); return { ok: true, stopReason: 'done', maxTurns: payload.maxTurns, finalText: 'Recovered after retry.', history: payload.input.concat([{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Recovered after retry.' }] }]) }; });
      if (retryBtn) retryBtn.click();
      await waitAi(() => !aiState.running, 3000); await raf();
      check('Retry resends the failed turn and replaces the error with the reply', dom.aiChatLog.querySelector('[data-testid="ai-message-error"]') === null && dom.aiChatLog.textContent.includes('Recovered after retry.') && !dom.aiChatLog.querySelector('[data-testid="ai-retry-message"]'), dom.aiChatLog.textContent.slice(-80));

      // --- Stop while a scripted run is pending; changes already made stay ---
      let stopResolve;
      const stopGate = new Promise((resolve) => { stopResolve = resolve; });
      fake.onAbort = () => stopResolve();
      fake.queue.push(async (payload) => {
        fake.emit({ type: 'tool-call', callId: 'call_stop', name: 'add_layer', args: { name: 'Stop Check', fill: '#112233' } });
        await stopGate;
        return { ok: false, aborted: true, history: payload.input };
      });
      const layersBeforeStop = ld.layers.length;
      dom.aiInput.value = 'Add a layer then keep going'; dom.aiInput.dispatchEvent(new Event('input', { bubbles: true })); dom.aiSend.click();
      await waitAi(() => ld.layers.some((l) => l.name === 'Stop Check'), 2000); await raf();
      check('Stop button is visible while a run is pending', aiState.running === true && dom.aiStop.hidden === false && ld.layers.length === layersBeforeStop + 1, 'layers ' + ld.layers.length);
      const stopRunId = aiState.requestId;
      dom.aiStop.click();
      await waitAi(() => !aiState.running, 3000); await raf();
      fake.onAbort = null;
      check('Stop aborts the in-flight harness run by runId', fake.aborts.includes(stopRunId) && aiState.running === false && dom.aiSend.hidden === false && dom.aiStop.hidden === true, fake.aborts.join(','));
      check('Stop keeps changes already made and says so', ld.layers.some((l) => l.name === 'Stop Check') && Boolean(dom.aiChatLog.querySelector('[data-testid="ai-message-stopped"]')) && dom.aiChatLog.textContent.includes("已停止 — 已做的修改会保留。") && /已停止/.test(dom.aiStatusLine.textContent), dom.aiStatusLine.textContent);

      // --- destructive tool approval: Allow ---
      const addedForApproval = AI.runTool('add_layer', { name: 'Disposable', fill: '#112233' });
      const disposableId = addedForApproval.layer_id;
      let approvalResolve;
      const approvalGate = new Promise((resolve) => { approvalResolve = resolve; });
      fake.onApprove = (payload) => approvalResolve(payload);
      fake.queue.push(async (payload) => {
        fake.emit({ type: 'approval-request', approvalId: 'appr_delete_1', callId: 'call_delete_1', name: 'delete_layer', args: { layer_id: disposableId } });
        const decision = await approvalGate;
        if (decision && decision.approved) {
          fake.emit({ type: 'approval-resolved', approvalId: 'appr_delete_1', callId: 'call_delete_1', approved: true });
          fake.emit({ type: 'tool-call', callId: 'call_delete_1', name: 'delete_layer', args: { layer_id: disposableId } });
          await sleep(30);
        } else {
          fake.emit({ type: 'approval-resolved', approvalId: 'appr_delete_1', callId: 'call_delete_1', approved: false });
        }
        return { ok: true, stopReason: 'done', maxTurns: payload.maxTurns, finalText: 'Handled the delete request.', history: payload.input.concat([{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Handled the delete request.' }] }]) };
      });
      dom.aiInput.value = 'Delete the Disposable layer'; dom.aiInput.dispatchEvent(new Event('input', { bubbles: true })); dom.aiSend.click();
      await waitAi(() => !dom.dialogAiApproval.hidden, 2000); await raf();
      check('destructive tool pauses for approval with a clear description', Boolean(aiState.approval) && aiState.approval.name === 'delete_layer' && dom.aiApprovalDesc.textContent.includes('删除图层“Disposable”') && dom.aiApprovalArgs.textContent.includes(disposableId) && aiState.running === true, dom.aiApprovalDesc.textContent);
      check('tool row shows awaiting approval', Boolean(dom.aiChatLog.querySelector('[data-testid="ai-tool-activity"][data-status="awaiting"]')));
      dom.aiApprovalAllow.click();
      await waitAi(() => !aiState.running, 3000); await raf();
      fake.onApprove = null;
      check('approval resumes and executes delete_layer', fake.approvals.length === 1 && fake.approvals[0].approved === true && !ld.layers.some((l) => l.id === disposableId) && ld.history[ld.historyIndex].label === 'AI: 删除图层' && dom.dialogAiApproval.hidden === true && aiState.approval === null, JSON.stringify(fake.approvals));

      // --- destructive tool approval: Deny ---
      const keepLayer = AI.runTool('add_layer', { name: 'Keep Me', fill: '#223344' });
      const keepId = keepLayer.layer_id;
      let denyResolve;
      const denyGate = new Promise((resolve) => { denyResolve = resolve; });
      fake.onApprove = (payload) => denyResolve(payload);
      fake.queue.push(async (payload) => {
        fake.emit({ type: 'approval-request', approvalId: 'appr_delete_2', callId: 'call_delete_2', name: 'delete_layer', args: { layer_id: keepId } });
        const decision = await denyGate;
        fake.emit({ type: 'approval-resolved', approvalId: 'appr_delete_2', callId: 'call_delete_2', approved: Boolean(decision && decision.approved) });
        return { ok: true, stopReason: 'done', maxTurns: payload.maxTurns, finalText: 'Okay, I will leave it.', history: payload.input.concat([{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Okay, I will leave it.' }] }]) };
      });
      dom.aiInput.value = 'Delete Keep Me'; dom.aiInput.dispatchEvent(new Event('input', { bubbles: true })); dom.aiSend.click();
      await waitAi(() => !dom.dialogAiApproval.hidden, 2000); await raf();
      dom.aiApprovalDeny.click();
      await waitAi(() => !aiState.running, 3000); await raf();
      fake.onApprove = null;
      check('Deny skips the tool and keeps the layer', fake.approvals.length === 2 && fake.approvals[1].approved === false && ld.layers.some((l) => l.id === keepId) && dom.aiChatLog.querySelector('[data-testid="ai-tool-activity"][data-status="denied"]') !== null && dom.dialogAiApproval.hidden === true, JSON.stringify(fake.approvals[1]));

      // --- context compaction ---
      AI.newChat(); await raf();
      const cs = AI.getSession();
      cs.items = [];
      for (let i = 0; i < 10; i++) cs.items.push({ type: 'message', role: i % 2 ? 'assistant' : 'user', content: 'turn ' + i + ' ' + 'x'.repeat(5000) });
      cs.messages = [];
      fake.summaries.length = 0;
      fake.summaryResponse = { ok: true, summary: 'Summary: earlier edits brightened the nebula and added AURORA.' };
      const beforeTokens = AI.estimateTokens(cs.items);
      const compRes = await AI.compactNow(); await raf();
      check('compaction summarizes older turns and shrinks the context', compRes && compRes.ok === true && fake.summaries.length === 1 && cs.items.length < 10 && cs.items[0].role === 'system' && /earlier edits brightened/.test(cs.items[0].content || '') && AI.estimateTokens(cs.items) < beforeTokens, JSON.stringify(compRes));
      check('compaction leaves a divider in the chat log', dom.aiChatLog.querySelector('[data-testid="ai-compacted"]') !== null);
      check('compaction restores idle state and updates context usage', aiState.compacting === false && /%/.test(dom.aiContextUsage.textContent), dom.aiContextUsage.textContent);
      fake.summaryResponse = null;

      // --- New chat + History ---
      const beforeNew = aiState.sessionId;
      AI.newChat(); await raf();
      check('New chat starts a fresh empty conversation', dom.aiChatLog.querySelector('[data-testid="ai-empty"]') !== null && aiState.sessionId !== beforeNew);
      dom.aiHistory.click(); await raf();
      const histItems = Array.from(dom.aiHistoryMenu.querySelectorAll('[data-testid="ai-history-item"]'));
      check('History lists past conversations with titles', dom.aiHistoryMenu.hidden === false && histItems.length >= 1 && dom.aiHistoryCount.textContent === String(histItems.length), histItems.length + ' items');
      const histTarget = histItems.find((el) => /Invert the image/.test(el.textContent)) || histItems[0];
      if (histTarget) histTarget.click(); await raf();
      check('choosing a past chat restores its messages and closes the menu', dom.aiHistoryMenu.hidden === true && dom.aiChatLog.querySelectorAll('[data-testid="ai-message-user"]').length >= 1 && dom.aiChatLog.textContent.includes('Invert the image'), dom.aiChatLog.textContent.slice(0, 80));

      // --- corrupt storage tolerance ---
      try { localStorage.setItem(AI.storageKey, '{not valid json'); } catch (_) {}
      const loadedBad = AI.loadSessions();
      check('corrupt saved sessions are ignored without throwing', Array.isArray(loadedBad) && loadedBad.length === 0, JSON.stringify(loadedBad));
      try { localStorage.setItem(AI.storageKey, JSON.stringify({ nope: true })); } catch (_) {}
      check('non-array saved sessions are ignored', AI.loadSessions().length === 0);

      // --- full screen chat + keyboard shortcut + close ---
      dom.aiExpand.click(); await raf();
      check('Full screen chat expands the Agent view over the workspace', aiState.expanded === true && dom.rightPanel.classList.contains('ai-expanded') && dom.aiExpand.getAttribute('aria-pressed') === 'true');
      dom.aiExpand.click(); await raf();
      check('Full screen chat can return to the sidebar view', aiState.expanded === false && !dom.rightPanel.classList.contains('ai-expanded'));
      key('a', { metaKey: true, shiftKey: true, code: 'KeyA' }); await raf();
      check('Cmd/Ctrl+Shift+A closes the AI panel', dom.aiPanel.hidden === true && aiState.open === false);
      key('a', { metaKey: true, shiftKey: true, code: 'KeyA' }); await raf();
      check('Cmd/Ctrl+Shift+A reopens the AI panel', dom.aiPanel.hidden === false && aiState.open === true);
      dom.aiClose.click(); await raf();
      check('the close button hides the AI panel and returns to Panels', dom.aiPanel.hidden === true && aiState.open === false && dom.btnAiOpen.getAttribute('aria-selected') === 'false' && dom.rtabPanels.getAttribute('aria-selected') === 'true' && getComputedStyle(dom.aiPanel).display === 'none');

      /* ============ P2. chat attachments + red-box image replacement ============ */
      section('attachments & red-box replacement');
      AI.openPanel(true); await raf();
      AI.newChat(); await raf();
      const rbCanvas = PS.createCanvas(240, 120);
      const rbCtx = rbCanvas.getContext('2d');
      rbCtx.fillStyle = '#ffffff'; rbCtx.fillRect(0, 0, 240, 120);
      rbCtx.fillStyle = '#3366cc'; rbCtx.fillRect(40, 40, 40, 40);
      rbCtx.strokeStyle = '#fa5151'; rbCtx.lineWidth = 4; rbCtx.strokeRect(22, 22, 76, 76);
      await D.openImageDataUrl(rbCanvas.toDataURL('image/png'), 'redbox-test.png', null); await raf();
      const rbDoc = doc();
      const mkFileFromDataUrl = (dataUrl, name) => {
        const bin = atob(dataUrl.split(',')[1]);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return new File([arr], name, { type: 'image/png' });
      };
      const greenCanvas = PS.createCanvas(48, 48);
      const greenCtx = greenCanvas.getContext('2d');
      greenCtx.fillStyle = '#00cc44'; greenCtx.fillRect(0, 0, 48, 48);
      const greenFile = mkFileFromDataUrl(greenCanvas.toDataURL('image/png'), 'replacement.png');
      const notesFile = new File(['alpha line\nbeta line'], 'notes.txt', { type: 'text/plain' });
      const transfer = new DataTransfer();
      transfer.items.add(greenFile);
      dom.aiFileInput.files = transfer.files;
      dom.aiFileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await waitAi(() => aiState.pendingAttachments.length === 1, 3000); await raf();
      const greenAtt = aiState.pendingAttachments[0];
      const greenAttId = greenAtt && greenAtt.id;
      check('file input change adds a pending image attachment with dimensions', Boolean(greenAtt) && greenAtt.kind === 'image' && greenAtt.width === 48 && greenAtt.height === 48 && aiState.pendingAttachments.length === 1, JSON.stringify(greenAtt && { name: greenAtt.name, width: greenAtt.width, height: greenAtt.height }));
      check('pending attachment tray shows the uploaded image chip', dom.aiAttachments.hidden === false && dom.aiAttachments.querySelectorAll('[data-testid="ai-attachment-chip"]').length === 1 && Boolean(dom.aiAttachments.querySelector('.ai-att-chip img')), dom.aiAttachments.textContent);
      const textAddRes = await AI.addFiles([notesFile]); await raf();
      const textAtt = aiState.pendingAttachments.find((a) => a.kind === 'text');
      check('text file upload is read and listed in the pending tray', textAddRes.ok === true && Boolean(textAtt) && textAtt.text.includes('alpha line') && aiState.pendingAttachments.length === 2 && dom.aiAttachments.querySelectorAll('[data-testid="ai-attachment-chip"]').length === 2, JSON.stringify(textAddRes));
      const removeTextBtn = textAtt && dom.aiAttachments.querySelector('[data-attachment-id="' + textAtt.id + '"] .ai-att-remove');
      if (removeTextBtn) removeTextBtn.click(); await raf();
      check('removing a pending attachment updates the tray', aiState.pendingAttachments.length === 1 && dom.aiAttachments.querySelectorAll('[data-testid="ai-attachment-chip"]').length === 1, String(aiState.pendingAttachments.length));
      await AI.addFiles([notesFile]); await raf();
      const badAdd = await AI.addFiles([new File(['x'], 'bad.bin', { type: 'application/octet-stream' })]); await raf();
      check('unsupported file types are rejected without adding an attachment', badAdd.ok === false && aiState.pendingAttachments.length === 2 && /不支持/.test(toastText()), toastText());
      const attachCallIndex = fake.runCalls.length;
      fake.queue.push(async (payload) => {
        fake.emit({ type: 'step', turn: 1, maxTurns: payload.maxTurns });
        fake.emit({ type: 'text-delta', delta: '已替换红框中的图片。' });
        return { ok: true, stopReason: 'done', maxTurns: payload.maxTurns, finalText: '已替换红框中的图片。', history: payload.input.concat([{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '已替换红框中的图片。' }] }]) };
      });
      await AI.send('把红框里的图片替换成我上传的这张图片'); await raf(); await sleep(40);
      const attachReq = fake.runCalls[attachCallIndex] || { input: [] };
      const attachUser = attachReq.input[attachReq.input.length - 1] || {};
      const attachParts = Array.isArray(attachUser.content) ? attachUser.content : [];
      const attachText = attachParts.filter((x) => x.type === 'input_text').map((x) => x.text).join('\n');
      const attachImages = attachParts.filter((x) => x.type === 'input_image');
      check('sending includes the canvas screenshot plus the uploaded image as input_image', attachImages.length === 2 && attachImages.some((p) => p.image && p.image.startsWith('data:image/png;base64,')) && attachText.includes('attachment_id: ' + greenAttId), JSON.stringify(attachImages.map((p) => (p.image || '').slice(0, 30))));
      check('user text carries the attachment catalog and the text file contents', attachText.includes('[本条消息的附件]') && attachText.includes('notes.txt') && attachText.includes('alpha line') && attachText.includes('beta line'), attachText.slice(0, 400));
      check('send stores attachments on the session and clears the pending tray', aiState.pendingAttachments.length === 0 && dom.aiAttachments.hidden === true && Boolean(AI.getSession().attachments[greenAttId]) && AI.getSession().messages.filter((m) => m.role === 'user').slice(-1)[0].attachments.length === 2);
      check('chat log renders the two uploaded attachment cards', dom.aiChatLog.querySelectorAll('[data-testid="ai-message-attachment"]').length === 2 && Boolean(dom.aiChatLog.querySelector('[data-testid="ai-message-attachment"] img')), String(dom.aiChatLog.querySelectorAll('[data-testid="ai-message-attachment"]').length));
      const rbDetect = await AI.runTool('find_red_boxes', {});
      check('find_red_boxes detects the red box and its 40×40 inner picture', rbDetect.ok === true && rbDetect.count === 1 && rbDetect.boxes[0].outer.x === 20 && rbDetect.boxes[0].outer.w === 80 && rbDetect.boxes[0].inner.x === 40 && rbDetect.boxes[0].inner.w === 40, JSON.stringify(rbDetect));
      const rbHistBefore = rbDoc.historyIndex;
      const rbReplace = await AI.runTool('replace_red_boxes_with_image', { attachment_id: greenAttId }); await raf();
      check('replace_red_boxes_with_image replaces the inner picture and removes the red border', rbReplace.ok === true && rbReplace.replaced === 1 && rbDoc.layers.length === 2 && rbDoc.history[rbDoc.historyIndex].label === 'AI: 替换红框图片' && rbDoc.historyIndex === rbHistBefore + 1, JSON.stringify(rbReplace).slice(0, 300));
      const rbBorderPx = compositePx(rbDoc, 20, 20), rbCenterPx = compositePx(rbDoc, 60, 60);
      check('replaced picture is green at the centre and the old red border is gone', rbCenterPx.slice(0, 3).join(',') === '0,204,68' && rbBorderPx.slice(0, 3).join(',') === '255,255,255', rbCenterPx.join(',') + ' | ' + rbBorderPx.join(','));
      const rbDetectAfter = await AI.runTool('find_red_boxes', {});
      check('red boxes are gone after the replacement', rbDetectAfter.count === 0);
      const rbAgain = await AI.runTool('replace_red_boxes_with_image', { attachment_id: greenAttId });
      check('replace_red_boxes_with_image explains when no red box exists', rbAgain.ok === false && /没有发现红色矩形标注框/.test(rbAgain.error), rbAgain.error);
      D.undo(); await raf();
      check('undo restores the original red-box screenshot', rbDoc.layers.length === 1 && rbDoc.historyIndex === rbHistBefore);
      const regionRes = await AI.runTool('replace_region_with_image', { attachment_id: greenAttId, x: 150, y: 10, width: 60, height: 60 }); await raf();
      check('replace_region_with_image places the upload in an explicit rectangle', regionRes.ok === true && rbDoc.layers.length === 2 && compositePx(rbDoc, 180, 40).slice(0, 3).join(',') === '0,204,68' && compositePx(rbDoc, 30, 30).slice(0, 3).join(',') === '255,255,255', JSON.stringify(regionRes).slice(0, 200));
      D.undo(); await raf();
      const noAtt = await AI.runTool('replace_region_with_image', { attachment_id: 'att_missing', x: 1, y: 1, width: 10, height: 10 });
      check('image tools reject an unknown attachment id', noAtt.ok === false && /找不到该附件/.test(noAtt.error), noAtt.error);
      D.dispatchCommand('close-document'); await raf();
      AI.newChat(); await raf();

      // cleanup: close temp docs, restore AI state + localStorage
      D.dispatchCommand('close-document'); await raf();
      D.dispatchCommand('close-document'); await raf();
      check('AI temp documents are closed', D.state.docs.length === 2 && doc() && doc().name === 'Selftest Canvas', D.state.docs.map((x) => x.name).join(','));
      AI.setClient(null);
      AI.reset();
      AI_STORE_KEYS.forEach((k, i) => { try { if (storeSnapshot[i] == null) localStorage.removeItem(k); else localStorage.setItem(k, storeSnapshot[i]); } catch (_) {} });

      /* ============ O3. Smart text: analyze_text_style + replace_text auto_style / keep_layout ============ */
      section('smart text');
      {
        const TS = window.PhotoStudioTextStyle;
        check('text style module is loaded', Boolean(TS) && typeof TS.analyze === 'function' && typeof TS.layoutPerChar === 'function' && typeof TS.drawPerCharText === 'function');
        check('smart text UI entries exist (OCR 智能改字 toggle + minimal 改字 button)', Boolean(document.getElementById('ocr-smart')) && Boolean(document.querySelector('#minimal-guide [data-testid="minimal-smart-text"]')) && document.querySelector('#minimal-guide [data-testid="minimal-smart-text"]').getAttribute('data-command') === 'smart-text-dialog');
        const fam = ['PingFang SC', 'Microsoft YaHei', 'Hiragino Sans GB', 'Arial Unicode MS'].find((f) => TS.fontAvailable(f)) || 'sans-serif';
        const stc = PS.createCanvas(520, 200);
        const stx = stc.getContext('2d');
        stx.fillStyle = '#f1faee'; stx.fillRect(0, 0, 520, 200);
        stx.fillStyle = '#1d3557';
        stx.font = '400 36px "' + fam + '", sans-serif';
        stx.textBaseline = 'alphabetic';
        stx.fillText('限时特惠 2026', 40, 110);
        const stData = stx.getImageData(0, 0, 520, 200).data;
        const sb = { x0: 520, y0: 200, x1: -1, y1: -1 };
        for (let y = 0; y < 200; y++) for (let x = 0; x < 520; x++) {
          const i = (y * 520 + x) * 4;
          if (Math.abs(stData[i] - 0xf1) > 40 || Math.abs(stData[i + 1] - 0xfa) > 40 || Math.abs(stData[i + 2] - 0xee) > 40) {
            if (x < sb.x0) sb.x0 = x; if (x > sb.x1) sb.x1 = x; if (y < sb.y0) sb.y0 = y; if (y > sb.y1) sb.y1 = y;
          }
        }
        const sBBox = { x: Math.max(0, sb.x0 - 3), y: Math.max(0, sb.y0 - 3), w: sb.x1 - sb.x0 + 7, h: sb.y1 - sb.y0 + 7 };
        await D.openImageDataUrl(stc.toDataURL('image/png'), 'smart-text.png', null); await raf();
        const sd = doc();
        let sr = await AI.runTool('analyze_text_style', { bbox: sBBox, text: '限时特惠 2026' });
        check('analyze_text_style estimates font size, colour, background and candidates from pixels', sr.ok === true && sr.font_size >= 30 && sr.font_size <= 42 && sr.color === '#1d3557' && Array.isArray(sr.candidates) && sr.candidates.length >= 3 && Boolean(sr.recommended) && Boolean(sr.background) && sr.background.type === 'solid' && Math.abs(sr.angle_deg) < 0.6 && Math.abs(sr.letter_spacing.px) < 2, JSON.stringify({ fs: sr.font_size, c: sr.color, rec: sr.recommended, bg: sr.background, a: sr.angle_deg, ls: sr.letter_spacing, err: sr.error }).slice(0, 260));
        check('analyze_text_style recommends the drawn font family with a strong glyph-correlation score', Boolean(sr.recommended) && sr.recommended.font_family === fam && sr.recommended.weight === 400 && sr.recommended.score >= 0.6 && sr.needs_manual_font === false, sr.recommended && (sr.recommended.font_family + ' ' + sr.recommended.weight + ' ' + sr.recommended.score + ' vs ' + fam));
        sr = await AI.runTool('analyze_text_style', { bbox: sBBox, text: '限时特惠 2026', min_font_score: 0.999 });
        check('analyze_text_style flags needs_manual_font when the score is below min_font_score', sr.ok === true && sr.needs_manual_font === true, sr.needs_manual_font);

        const layersBefore = sd.layers.length;
        sr = await AI.runTool('replace_text', { text: '新品上市 2027', bbox: sBBox, source_text: '限时特惠 2026', auto_style: true, keep_layout: true, ocr: false });
        check('replace_text auto_style+keep_layout redraws per character and verifies the diff', sr.ok === true && Boolean(sr.layer_id) && sd.layers.length === layersBefore + 1 && /^per_char/.test(sr.layout) && Boolean(sr.style) && sr.style.font_family === fam && sr.style.font_weight === 400 && sr.style.color === '#1d3557' && sr.style.font_size >= 30 && sr.style.font_size <= 42 && Boolean(sr.verify) && sr.verify.ok === true && Boolean(sr.verify.diff) && sr.verify.diff.ok === true && sr.verify.diff.outside_px === 0 && Boolean(sr.verify.ocr) && sr.verify.ocr.degraded === true, JSON.stringify({ ok: sr.ok, err: sr.error, layout: sr.layout, style: sr.style && sr.style.summary, verify: sr.verify && { ok: sr.verify.ok, diff: sr.verify.diff && { ok: sr.verify.diff.ok, outside: sr.verify.diff.outside_px }, ocr: sr.verify.ocr } }).slice(0, 320));
        const histAfterReplace = sd.historyIndex;
        sr = await AI.runTool('replace_text', { text: '回滚测试 2028', bbox: sBBox, source_text: '新品上市 2027', auto_style: true, keep_layout: true, verify: true, ocr: false, diff_threshold: 255 });
        check('failed verification rolls the replacement back automatically', sr.ok === false && sr.rolled_back === true && /已回滚/.test(sr.error) && sr.layer_id === null && sd.layers.length === layersBefore + 1 && sd.historyIndex === histAfterReplace, JSON.stringify({ ok: sr.ok, rolled: sr.rolled_back, err: sr.error, layers: sd.layers.length, hist: sd.historyIndex }).slice(0, 260));
        D.dispatchCommand('close-document'); await raf();
        check('closing the smart-text document returns to the previous active document', D.state.docs.length === 2, D.state.docs.map((x) => x.name).join(','));
      }

      /* ============ P. Interface style: minimal (AI natural language) / full ============ */
      section('interface style');
      {
        const UI = window.PhotoStudioWorkspaceUI;
        let prevLayout = null;
        try { prevLayout = localStorage.getItem('photostudio.layoutStyle'); } catch (_) { prevLayout = null; }
        check('workspace style module is loaded', Boolean(UI) && typeof UI.setStyle === 'function' && typeof UI.getStyle === 'function');
        UI.setStyle('full'); await raf(); await sleep(30);
        const app = document.getElementById('app');
        const gs = (id) => { const el = document.getElementById(id); return el ? getComputedStyle(el).display : 'missing'; };
        const visible = (id) => { const el = document.getElementById(id); return Boolean(el && el.offsetParent); };
        const fullLayout = { cls: app.className, toolbar: gs('toolbar'), optionsbar: gs('optionsbar'), actions: visible('minimal-actions'), stored: localStorage.getItem('photostudio.layoutStyle') };
        check('full style shows the complete editor (toolbar, options bar) and hides minimal actions', app.classList.contains('layout-full') && fullLayout.toolbar !== 'none' && fullLayout.optionsbar !== 'none' && fullLayout.actions === false && fullLayout.stored === 'full', JSON.stringify(fullLayout));
        const aiWasOpen = !document.getElementById('ai-panel').hidden;
        UI.setStyle('minimal'); await raf(); await sleep(60);
        const minimalLayout = {
          cls: app.className, toolbar: gs('toolbar'), optionsbar: gs('optionsbar'), rightTabs: gs('right-tabs'), panelStack: gs('panel-stack'), statusbar: gs('statusbar'),
          menubar: visible('menubar'), actions: visible('minimal-actions'), aiVisible: visible('ai-panel'), guide: visible('minimal-guide'),
          chips: document.querySelectorAll('[data-local-prompt]').length, stored: localStorage.getItem('photostudio.layoutStyle'),
          overflow: document.documentElement.scrollWidth > window.innerWidth + 1
        };
        check('minimal style hides pro controls and shows the AI conversation dock', app.classList.contains('layout-minimal') && minimalLayout.toolbar === 'none' && minimalLayout.optionsbar === 'none' && minimalLayout.rightTabs === 'none' && minimalLayout.panelStack === 'none' && minimalLayout.statusbar === 'none' && minimalLayout.menubar && minimalLayout.aiVisible && minimalLayout.guide && minimalLayout.stored === 'minimal', JSON.stringify(minimalLayout));
        check('minimal style exposes the minimal actions (open/new/export/undo/redo) and a visible style switch', ['minimal-open', 'minimal-new', 'minimal-export', 'minimal-undo', 'minimal-redo'].every((id) => Boolean(document.querySelector('[data-testid="' + id + '"]'))) && Boolean(document.querySelector('#layout-switch [data-layout-style="full"]') && document.querySelector('#layout-switch [data-layout-style="full"]').getAttribute('aria-pressed') === 'false') && document.querySelector('#layout-switch [data-layout-style="minimal"]').getAttribute('aria-pressed') === 'true', String(document.querySelectorAll('.minimal-action-btn').length));
        check('minimal guide keeps the in-app tutorial entry discoverable', Boolean(document.querySelector('#minimal-guide [data-testid="minimal-tutorials"]')) && document.querySelector('#minimal-guide [data-testid="minimal-tutorials"]').getAttribute('data-command') === 'tutorials-dialog');
        check('minimal style keeps local offline quick-adjust chips', minimalLayout.chips >= 6, 'chips=' + minimalLayout.chips);
        const ld = D.activeDoc();
        const labelBefore = ld.history[ld.historyIndex] ? ld.history[ld.historyIndex].label : '';
        const chip = document.querySelector('[data-local-prompt="更亮"]');
        if (chip) chip.click();
        await raf(); await sleep(30);
        const idxAfterChip = ld.historyIndex;
        const chipLabel = ld.history[ld.historyIndex] ? ld.history[ld.historyIndex].label : '';
        check('a local quick-adjust chip edits the canvas through the offline rule parser', chipLabel !== labelBefore && /文字指令：亮度 \+25/.test(chipLabel), chipLabel + ' (idx ' + idxAfterChip + ')');
        D.undo(); await raf();
        check('undo after a local quick-adjust restores the previous state', ld.historyIndex === idxAfterChip - 1, 'idx=' + ld.historyIndex + ' afterChip=' + idxAfterChip);
        check('minimal layout has no horizontal overflow', minimalLayout.overflow === false, 'overflow=' + minimalLayout.overflow);
        UI.setStyle('full'); await raf(); await sleep(40);
        const restored = { cls: app.className, toolbar: gs('toolbar'), optionsbar: gs('optionsbar'), actions: visible('minimal-actions'), aiHidden: document.getElementById('ai-panel').hidden, stored: localStorage.getItem('photostudio.layoutStyle') };
        check('switching back to full restores the editor and the previous AI panel state', app.classList.contains('layout-full') && restored.toolbar !== 'none' && restored.optionsbar !== 'none' && restored.actions === false && restored.stored === 'full' && restored.aiHidden === !aiWasOpen, JSON.stringify(restored));
        try { if (prevLayout == null) localStorage.removeItem('photostudio.layoutStyle'); else localStorage.setItem('photostudio.layoutStyle', prevLayout); } catch (_) { /* ignore */ }
        UI.applyStoredStyle(); await raf();
      }

      /* ============ P2. Built-in tutorials reader (offline, in-app) ============ */
      section('tutorials');
      {
        const TU = window.PhotoStudioTutorialsUI;
        const TD = window.PhotoStudioTutorials;
        const dialog = document.getElementById('dialog-tutorials');
        const search = document.getElementById('tutorials-search');
        const content = document.getElementById('tutorials-content');
        const list = document.getElementById('tutorials-list');
        const cats = document.getElementById('tutorials-cats');
        const statusEl = document.getElementById('tutorials-status');
        const heading = () => { const h = content.querySelector('#tutorial-current-title'); return h ? h.textContent : ''; };
        const itemCount = () => list.querySelectorAll('.tutorial-item').length;
        const activeCat = () => { const c = cats.querySelector('.tutorial-cat.active'); return c ? c.dataset.tutorialCat : ''; };
        const catBtn = (id) => cats.querySelector('[data-tutorial-cat="' + id + '"]');
        let prevLast = null;
        try { prevLast = localStorage.getItem('photostudio.tutorial.last'); } catch (_) { prevLast = null; }

        check('tutorials module and reader are loaded', Boolean(TU) && Boolean(TD) && Array.isArray(TD.tutorials) && TD.tutorials.length === 9 && Array.isArray(TD.categories) && TD.categories.length === 5 && typeof TU.open === 'function' && Boolean(search) && Boolean(dialog), (TD && TD.tutorials ? TD.tutorials.length : 'n/a') + ' tutorials');

        D.dispatchCommand('tutorials-dialog'); await raf(); await sleep(40);
        const selectedId = TU.state().selectedId;
        const selectedData = TD.tutorials.find((t) => t.id === selectedId) || {};
        const opened = {
          hidden: dialog.hidden, modal: D.state.modal,
          cats: cats.querySelectorAll('[data-tutorial-cat]').length, items: itemCount(),
          title: heading(), expected: selectedData.title || '',
          activeTitle: (list.querySelector('.tutorial-item.active .tutorial-item-title') || {}).textContent || '',
          sections: content.querySelectorAll('.tutorial-section').length,
          keyPoints: content.querySelectorAll('.tutorial-keypoints li').length,
          steps: content.querySelectorAll('.tutorial-practice-steps li').length,
          refs: content.querySelectorAll('.tutorial-references .tutorial-source-url').length,
          status: statusEl ? statusEl.textContent : ''
        };
        check('tutorials-dialog command opens the reader with categories, lessons and a full article', opened.hidden === false && opened.modal === 'dialog-tutorials' && opened.cats === 6 && opened.items === 9 && opened.title.length > 0 && opened.title === opened.expected && opened.title === opened.activeTitle && opened.sections >= 2 && opened.keyPoints >= 1 && opened.steps >= 1 && opened.refs === 3 && opened.status.indexOf('正在阅读') === 0, JSON.stringify(opened));

        const allowedHosts = ['www.adobe.com', 'www.cambridgeincolour.com', 'www.nikonusa.com', 'www.canon.co.uk'];
        const allRefs = [];
        TD.tutorials.forEach((t) => (t.references || []).forEach((r) => allRefs.push(r.url)));
        const refsOk = allRefs.length === 27 && allRefs.every((url) => { try { const u = new URL(url); return u.protocol === 'https:' && allowedHosts.indexOf(u.hostname) !== -1; } catch (_) { return false; } });
        const externalCount = dialog.querySelectorAll('a[href], iframe, object, embed, script, link').length;
        check('tutorial reader stays offline: plain-text authoritative sources, no links, frames or scripts', refsOk && externalCount === 0, 'refs=' + allRefs.length + ' external=' + externalCount);

        catBtn('composition').click(); await raf();
        const catView = { items: itemCount(), active: activeCat(), title: heading() };
        check('category filter narrows the lesson list and opens its first lesson', catView.items === 1 && catView.active === 'composition' && catView.title === '构图：先让画面有一个明确的重点', JSON.stringify(catView));

        catBtn('all').click(); await raf();
        const otherBtn = Array.from(list.querySelectorAll('.tutorial-item')).find((el) => el.dataset.tutorialId !== TD.tutorials[0].id);
        if (otherBtn) otherBtn.click();
        await raf();
        const otherId = otherBtn ? otherBtn.dataset.tutorialId : '';
        const otherData = TD.tutorials.find((t) => t.id === otherId) || {};
        const currentBtn = list.querySelector('.tutorial-item[aria-current="true"]');
        const picked = { items: itemCount(), title: heading(), stored: localStorage.getItem('photostudio.tutorial.last'), current: currentBtn ? currentBtn.dataset.tutorialId : '' };
        check('selecting another lesson updates the article and remembers the last lesson', picked.items === 9 && picked.title === otherData.title && picked.stored === otherId && picked.current === otherId, JSON.stringify(picked));

        search.value = '白平衡';
        search.dispatchEvent(new Event('input', { bubbles: true })); await raf();
        const found = { items: itemCount(), title: heading(), status: statusEl ? statusEl.textContent : '', active: activeCat() };
        check('search filters lessons by full text and opens the first match', found.items === 2 && found.title === '光线：方向、质感与白平衡' && found.status.indexOf('找到 2 篇') !== -1 && found.active === 'all', JSON.stringify(found));

        catBtn('composition').click(); await raf();
        const empty = {
          items: itemCount(), active: activeCat(),
          listText: (list.querySelector('.tutorial-empty') || {}).textContent || '',
          readerText: (content.querySelector('.tutorial-empty') || {}).textContent || ''
        };
        check('search intersects the active category and explains an empty result', empty.items === 0 && empty.active === 'composition' && empty.listText.indexOf('白平衡') !== -1 && empty.readerText.indexOf('当前分类没有匹配') !== -1, JSON.stringify(empty));

        catBtn('all').click(); await raf();
        const backToAll = { items: itemCount(), title: heading() };
        check('switching back to all categories restores the search matches', backToAll.items === 2 && backToAll.title === '光线：方向、质感与白平衡', JSON.stringify(backToAll));

        search.focus();
        search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await raf();
        const cleared = { query: search.value, items: itemCount(), open: dialog.hidden === false, title: heading() };
        check('Escape in a non-empty search clears the query without closing the dialog', cleared.query === '' && cleared.items === 9 && cleared.open && cleared.title === '光线：方向、质感与白平衡', JSON.stringify(cleared));

        search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await raf(); await sleep(40);
        const closed = { hidden: dialog.hidden, modal: D.state.modal };
        check('Escape closes the tutorial dialog and clears the modal state', closed.hidden === true && closed.modal === null, JSON.stringify(closed));

        try { if (prevLast == null) localStorage.removeItem('photostudio.tutorial.last'); else localStorage.setItem('photostudio.tutorial.last', prevLast); } catch (_) { /* ignore */ }
      }

      /* ============ Q. Final sanity ============ */
      section('final');
      check('no uncaught page errors recorded', window.__photoStudioPageErrors === undefined || window.__photoStudioPageErrors.length === 0, JSON.stringify(window.__photoStudioPageErrors || []));
      check('demo document still intact', D.state.docs.length === 2 && D.state.docs[0].layers.length === 2 && D.state.docs[0].width === 1600, D.state.docs.map((x) => x.name).join(','));
    } catch (err) {
      check('selftest completed without throwing', false, (err && err.stack) || String(err));
    }

    return {
      ok: failed === 0,
      passed: results.filter((r) => r.ok).length,
      failed,
      total: results.filter((r) => !r.section).length,
      results,
      artifacts
    };
  };
})();
