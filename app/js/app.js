/* PhotoStudio — renderer application (state, UI, tools, history, dialogs, IPC). */
(function () {
  'use strict';

  const PS = window.PhotoStudioEngine;
  const BestPhoto = window.BestPhoto;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const clamp = PS.clamp;
  let idCounter = 1;
  const uid = (prefix) => `${prefix}_${idCounter++}`;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ------------------------------------------------------------------ */
  /* Static definitions                                                  */
  /* ------------------------------------------------------------------ */

  const TOOLS = [
    { id: 'move', name: "移动工具", key: 'V', icon: 'i-move', tip: "移动工具 (V)" },
    { id: 'marquee-rect', name: "矩形选框工具", key: 'M', icon: 'i-marquee-rect', tip: "矩形选框 (M)" },
    { id: 'marquee-ellipse', name: "椭圆选框工具", key: 'M', icon: 'i-marquee-ellipse', tip: "椭圆选框 (Shift+M)" },
    { id: 'lasso', name: "套索工具", key: 'L', icon: 'i-lasso', tip: "套索工具 (L)" },
    { id: 'crop', name: "裁剪工具", key: 'C', icon: 'i-crop', tip: "裁剪工具 (C) — Enter 应用" },
    { id: 'eyedropper', name: "吸管工具", key: 'I', icon: 'i-eyedropper', tip: "吸管工具 (I)" },
    { id: 'brush', name: "画笔工具", key: 'B', icon: 'i-brush', tip: "画笔工具 (B)" },
    { id: 'eraser', name: "橡皮擦工具", key: 'E', icon: 'i-eraser', tip: "橡皮擦工具 (E)" },
    { id: 'bucket', name: "油漆桶工具", key: 'G', icon: 'i-bucket', tip: "油漆桶工具 (G)" },
    { id: 'text', name: "文字工具", key: 'T', icon: 'i-text', tip: "文字工具 (T)" },
    { id: 'shape-rect', name: "矩形工具", key: 'U', icon: 'i-shape-rect', tip: "矩形工具 (U)" },
    { id: 'shape-ellipse', name: "椭圆工具", key: 'U', icon: 'i-shape-ellipse', tip: "椭圆工具 (Shift+U)" },
    { id: 'hand', name: "抓手工具", key: 'H', icon: 'i-hand', tip: "抓手工具 (H) — 或按住空格" },
    { id: 'zoom', name: "缩放工具", key: 'Z', icon: 'i-zoom', tip: "缩放工具 (Z) — 按住 Option 点击缩小" }
  ];

  const FONTS = ['Helvetica Neue', 'Arial', 'Georgia', 'Times New Roman', 'Courier New', 'Verdana', 'Trebuchet MS', 'Impact', 'Menlo', 'Marker Felt', 'Snell Roundhand'];

  const PALETTE = [
    '#000000', '#2b2b2b', '#555555', '#8a8a8a', '#c7c7c7', '#ffffff', '#7f1d1d', '#dc2626', '#f97316', '#f59e0b', '#fde047', '#a3e635',
    '#166534', '#22c55e', '#0d9488', '#06b6d4', '#0ea5e9', '#2563eb', '#4f46e5', '#8b5cf6', '#d946ef', '#ec4899', '#f43f5e', '#78350f'
  ];

  const PRESETS = [
    { name: "照片 3:2", w: 1600, h: 1000 },
    { name: "全高清", w: 1920, h: 1080 },
    { name: "正方形", w: 1080, h: 1080 },
    { name: "竖版 4:5", w: 1080, h: 1350 },
    { name: "打印 A4 · 300 ppi", w: 2480, h: 3508 },
    { name: "网页卡片", w: 1280, h: 720 }
  ];

  const ADJUSTMENTS = {
    'brightness-contrast': {
      title: "亮度/对比度", short: "亮度", icon: 'i-brightness',
      fields: [
        { key: 'brightness', label: "亮度", min: -100, max: 100, step: 1, def: 0, unit: '' },
        { key: 'contrast', label: "对比度", min: -100, max: 100, step: 1, def: 0, unit: '' }
      ]
    },
    'hue-saturation': {
      title: "色相/饱和度", short: "色相/饱和", icon: 'i-color',
      fields: [
        { key: 'hue', label: "色相", min: -180, max: 180, step: 1, def: 0, unit: '°' },
        { key: 'saturation', label: "饱和度", min: -100, max: 100, step: 1, def: 0, unit: '' },
        { key: 'lightness', label: "明度", min: -100, max: 100, step: 1, def: 0, unit: '' }
      ]
    },
    'invert': {
      title: "反相", short: "反相", icon: 'i-invert',
      fields: [{ key: 'amount', label: "数量", min: 0, max: 100, step: 1, def: 100, unit: '%' }]
    },
    'desaturate': {
      title: "黑白", short: 'B&W', icon: 'i-bw',
      fields: [{ key: 'amount', label: "数量", min: 0, max: 100, step: 1, def: 100, unit: '%' }]
    },
    'blur': {
      title: "高斯模糊", short: "模糊", icon: 'i-blur',
      fields: [{ key: 'radius', label: "半径", min: 0, max: 60, step: 0.5, def: 5, unit: 'px' }]
    },
    'sharpen': {
      title: "锐化", short: "锐化", icon: 'i-sharpen',
      fields: [{ key: 'amount', label: "数量", min: 0, max: 200, step: 1, def: 80, unit: '%' }]
    },
    // Preset filters (filters.js) are stored on adjustment layers as { type: 'filter', params: { filter, intensity } };
    // they are created/edited through the 滤镜库 dialog (js/feature-filters.js), not the generic adjust dialog.
    'filter': {
      title: "滤镜", short: "滤镜", icon: 'i-adjust',
      dialogOnly: true, fields: []
    }
  };
  const ADJUST_CMD = {
    'adjust-brightness': 'brightness-contrast',
    'adjust-hue': 'hue-saturation',
    'adjust-invert': 'invert',
    'adjust-desaturate': 'desaturate',
    'adjust-blur': 'blur',
    'adjust-sharpen': 'sharpen'
  };

  const MENUS = {
    file: [
      { label: "新建…", shortcut: '⌘N', cmd: 'new-document' },
      { label: "打开…", shortcut: '⌘O', cmd: 'open-image' },
      'sep',
      { label: "保存项目", shortcut: '⌘S', cmd: 'save-project' },
      { label: "另存项目…", shortcut: '⇧⌘S', cmd: 'save-project-as' },
      'sep',
      { label: "场景模板与批处理…", cmd: 'templates-dialog' },
      { label: "选最佳照片…", cmd: 'best-photo-dialog' },
      'sep',
      { label: "导出为 PNG…", shortcut: '⇧⌘E', cmd: 'export-png' },
      { label: "导出为 JPG…", cmd: 'export-jpg' },
      'sep',
      { label: "关闭标签页", shortcut: '⌘W', cmd: 'close-document' }
    ],
    edit: [
      { label: "撤销", shortcut: '⌘Z', cmd: 'undo' },
      { label: "重做", shortcut: '⇧⌘Z', cmd: 'redo' },
      'sep',
      { label: "全选", shortcut: '⌘A', cmd: 'select-all' },
      { label: "取消选择", shortcut: '⌘D', cmd: 'deselect' },
      { label: "反选", shortcut: '⇧⌘I', cmd: 'invert-selection' },
      'sep',
      { label: "清除选中像素", shortcut: '⌫', cmd: 'clear-selection' }
    ],
    image: [
      { label: "亮度/对比度…", cmd: 'adjust-brightness' },
      { label: "色相/饱和度…", cmd: 'adjust-hue' },
      'sep',
      { label: "反相…", cmd: 'adjust-invert' },
      { label: "黑白…", cmd: 'adjust-desaturate' },
      'sep',
      { label: "高斯模糊…", cmd: 'adjust-blur' },
      { label: "锐化…", cmd: 'adjust-sharpen' },
      'sep',
      { label: "裁剪到选区", cmd: 'crop-to-selection' },
      { label: "裁掉透明边缘", cmd: 'trim-transparent' },
      'sep',
      { label: "OCR 改字…", cmd: 'ocr-dialog' },
      { label: "隐私打码（本地 OCR）", cmd: 'privacy-redact' },
      { label: "移除背景", cmd: 'remove-bg' }
    ],
    layer: [
      { label: "新建图层", shortcut: '⇧⌘N', cmd: 'new-layer' },
      { label: "复制图层", shortcut: '⌘J', cmd: 'duplicate-layer' },
      { label: "删除图层", cmd: 'delete-layer' },
      'sep',
      { label: "上移一层", shortcut: '⌘]', cmd: 'layer-up' },
      { label: "下移一层", shortcut: '⌘[', cmd: 'layer-down' },
      'sep',
      { label: "重命名图层", cmd: 'rename-layer' }
    ],
    text: [
      { label: "智能改字…", cmd: 'smart-text-dialog' },
      { label: "OCR 改字（基础）…", cmd: 'ocr-dialog' },
      'sep',
      { label: "隐私打码（本地 OCR）", cmd: 'privacy-redact' }
    ],
    select: [
      { label: "全部", shortcut: '⌘A', cmd: 'select-all' },
      { label: "取消选择", shortcut: '⌘D', cmd: 'deselect' },
      { label: "反选", shortcut: '⇧⌘I', cmd: 'invert-selection' }
    ],
    filter: [
      { label: "滤镜库…", cmd: 'filter-gallery' },
      'sep',
      { label: "高斯模糊…", cmd: 'adjust-blur' },
      { label: "锐化…", cmd: 'adjust-sharpen' },
      'sep',
      { label: "神经网络滤镜…", cmd: 'demo-neural-filters', note: "演示" }
    ],
    view: [
      { label: "适合屏幕", shortcut: '⌘0', cmd: 'view-fit' },
      { label: '100%', shortcut: '⌘1', cmd: 'view-100' },
      { label: "放大", shortcut: '⌘+', cmd: 'zoom-in' },
      { label: "缩小", shortcut: '⌘−', cmd: 'zoom-out' },
      'sep',
      { label: "隐藏 / 显示面板", cmd: 'toggle-panels' },
      'sep',
      { label: "界面风格：极简（AI 自然语言）", cmd: 'layout-minimal' },
      { label: "界面风格：全功能", cmd: 'layout-full' }
    ],
    help: [
      { label: "摄影教程…", cmd: 'tutorials-dialog' },
      { label: "键盘快捷键", cmd: 'shortcuts' },
      { label: "接入 MCP…", cmd: 'mcp-dialog' },
      { label: "检查更新…", cmd: 'check-updates' },
      { label: "关于 PhotoStudio", cmd: 'about' }
    ]
  };

  const MORE_ITEMS = [
    { label: "适合屏幕", shortcut: '0', cmd: 'view-fit' },
    { label: "实际像素 (100%)", shortcut: '1', cmd: 'view-100' },
    { label: "导出 PNG…", shortcut: '⇧⌘E', cmd: 'export-png' },
    { label: "保存项目", shortcut: '⌘S', cmd: 'save-project' },
    { label: "接入 MCP…", cmd: 'mcp-dialog' },
    { label: "智能改字…", cmd: 'smart-text-dialog' },
    { label: "OCR 改字…", cmd: 'ocr-dialog' },
    { label: "隐私打码", cmd: 'privacy-redact' },
    'sep',
    { label: "生成式填充", cmd: 'demo-generative-fill', note: "演示" },
    { label: "神经网络滤镜", cmd: 'demo-neural-filters', note: "演示" },
    { label: "天空替换", cmd: 'demo-sky-replacement', note: "演示" }
  ];

  const PROMPT_CHIPS = [
    ['brighter', '更亮'], ['more contrast', '更多对比'], ['grayscale', '黑白'], ['blur 6', '模糊 6'],
    ['sharpen', '锐化'], ['invert', '反相'], ['warmer', '暖色'], ['vivid', '鲜艳']
  ];

  const ZOOM_STEPS = [0.25, 0.333, 0.5, 0.667, 0.8, 1, 1.25, 1.5, 2, 3, 4];
  const BEST_PHOTO_MAX = 30;
  const BEST_PHOTO_ANALYSIS_EDGE = 512;
  const BEST_PHOTO_AI_MAX = 12;
  const BEST_PHOTO_AI_EDGE = 448;
  const BEST_PHOTO_FEEDBACK_KEY = 'photostudio.selection.feedback.v1';
  const COMPACT_QUERY = '(max-width: 1180px)';
  const DEDUPE_COMMANDS = new Set([
    'undo', 'redo', 'new-document', 'open-image', 'save-project', 'save-project-as', 'export-png', 'export-jpg',
    'select-all', 'deselect', 'invert-selection', 'new-layer', 'duplicate-layer', 'layer-up', 'layer-down',
    'view-fit', 'view-100', 'zoom-in', 'zoom-out', 'clear-selection'
  ]);

  /* ------------------------------------------------------------------ */
  /* State + DOM                                                         */
  /* ------------------------------------------------------------------ */

  const state = {
    docs: [],
    activeDocId: null,
    nextDocNum: 1,
    tool: 'move',
    options: {
      autoSelect: true,
      showTransform: false,
      marqueeMode: 'new',
      feather: 0,
      antiAlias: true,
      brushSize: 28,
      brushHardness: 70,
      brushOpacity: 100,
      eraserSize: 40,
      eraserHardness: 50,
      eraserOpacity: 100,
      bucketTolerance: 32,
      bucketOpacity: 100,
      bucketContiguous: true,
      sampleSize: 'point',
      textFont: 'Helvetica Neue',
      textSize: 64,
      textBold: false,
      textItalic: false,
      textAlign: 'left',
      shapeFill: '#2f8fff',
      shapeStroke: '#ffffff',
      shapeStrokeWidth: 0,
      shapeRadius: 12
    },
    fg: '#000000',
    bg: '#ffffff',
    colorTarget: 'fg',
    mode: 'ai',
    compact: false,
    compactPanel: null,
    panelsHidden: false,
    collapsed: new Set(),
    modal: null,
    openMenu: null,
    popover: null,
    spaceDown: false,
    drag: null,
    live: null,
    cropDraft: null,
    marqueeDraft: null,
    shapeDraft: null,
    adjustDialog: null,
    textDialog: null,
    pendingCloseDocId: null,
    ocrLast: null,
    textStyleLast: null,
    bestPhoto: {
      items: [],
      busy: false,
      aiBusy: false,
      aiError: null,
      aiApplied: false,
      aiModel: null,
      aiScores: null,
      userTouched: false,
      preset: 'event',
      blindReview: null,
      blindIndex: 0,
      blindSummary: null,
      fixSource: null,
      fixResult: null,
      fixBusy: false,
      fixError: null,
      nextId: 1,
      result: null
    },
    mcpInfo: null,
    mcpTab: 'doubao',
    mcpCurrent: null,
    toastTimer: null,
    toastHideTimer: null,
    lastCommand: null,
    lastCommandTime: 0,
    renderScheduled: false,
    ai: {
      open: false,
      running: false,
      stopping: false,
      refreshing: false,
      compacting: false,
      initialized: false,
      status: 'checking',
      statusError: null,
      models: [],
      model: null,
      config: null,
      sessions: [],
      sessionId: null,
      historyOpen: false,
      settingsOpen: false,
      expanded: false,
      attachScreenshot: true,
      pendingAttachments: [],
      maxSteps: 8,
      autoCompact: true,
      reasoning: {},
      stepsUsed: 0,
      activeMaxTurns: 8,
      approval: null,
      approvalDeciding: false,
      requestId: null,
      client: null,
      _clientUnsub: null,
      _refreshPromise: null
    }
  };

  const autosave = {
    enabled: false,
    suspended: true,
    timer: 0,
    inFlight: null,
    pendingSession: null,
    lastSavedAt: null,
    errorShown: false,
    firstPendingAt: 0,
    restoring: false
  };

  const dom = {};

  function cacheDom() {
    const ids = [
      'app', 'menubar', 'main-menu', 'menu-dropdown', 'optionsbar', 'mode-ai', 'mode-pro', 'tool-options',
      'doc-tabs', 'tabs-list', 'tab-add', 'workspace', 'toolbar', 'tool-grid', 'fg-btn', 'bg-btn', 'swap-colors',
      'default-colors', 'btn-fit', 'btn-actual', 'stage-area', 'viewport', 'canvas-stage', 'doc-canvas',
      'selection-overlay', 'crop-overlay', 'crop-size', 'empty-state', 'brush-cursor', 'quick-actions',
      'prompt-popover', 'prompt-form', 'prompt-input', 'prompt-chips', 'more-popover', 'right-panel',
      'compact-rail', 'panel-stack', 'panel-fg', 'panel-bg', 'panel-swap', 'color-target-hint', 'palette',
      'properties-body', 'props-badge', 'adjust-grid', 'layer-blend', 'layer-opacity', 'layer-opacity-val',
      'layer-list', 'layer-up', 'layer-down', 'layer-add', 'layer-duplicate', 'layer-delete', 'layers-count',
      'history-list', 'history-count', 'evidence-box', 'evidence-summary', 'btn-evidence-report',
      'statusbar', 'zoom-status', 'status-size', 'status-res', 'status-mode',
      'status-hint', 'native-color', 'dialog-new', 'new-form', 'new-name', 'new-width', 'new-height',
      'new-presets', 'new-create', 'dialog-recovery', 'recovery-summary', 'recovery-list', 'recovery-restore',
      'recovery-discard', 'dialog-unsaved', 'unsaved-doc-name', 'unsaved-doc-note', 'dialog-text', 'text-form', 'text-title', 'text-content', 'text-font',
      'text-size', 'text-bold', 'text-italic', 'text-color', 'text-align', 'text-apply', 'dialog-adjust',
      'adjust-title', 'adjust-fields', 'adjust-apply', 'adjust-note', 'adjust-as-layer', 'dialog-info', 'info-title', 'info-body', 'toast',
      'btn-open', 'btn-save', 'btn-export-png', 'btn-mcp', 'dialog-mcp', 'mcp-tab-body', 'mcp-command', 'mcp-config', 'mcp-config-label',
      'dialog-ocr', 'ocr-title', 'ocr-run', 'ocr-status', 'ocr-lines', 'ocr-smart', 'layer-mask', 'layer-group',
      'dialog-best-photo', 'best-photo-input', 'best-photo-pick', 'best-photo-ai', 'best-photo-status',
      'best-photo-preset', 'best-photo-learn', 'best-photo-blind', 'best-photo-blind-panel',
      'best-photo-fix-panel', 'best-photo-empty', 'best-photo-grid', 'best-photo-summary',
      'best-photo-open', 'best-photo-deliver', 'best-photo-save',
      'btn-ai-open', 'rtab-panels', 'ai-panel', 'ai-close', 'ai-status', 'ai-model', 'ai-refresh-models', 'ai-model-meta',
      'ai-offline', 'ai-offline-msg', 'ai-retry', 'ai-new-chat', 'ai-history', 'ai-history-count',
      'ai-history-menu', 'ai-context', 'ai-chat-log', 'ai-input', 'ai-send', 'ai-stop',
      'ai-attach-screenshot', 'ai-status-line', 'ai-chat-title', 'ai-chat-title-text', 'ai-expand',
      'ai-settings', 'ai-settings-menu', 'ai-max-steps', 'ai-reasoning', 'ai-auto-compact', 'ai-compact-now', 'ai-context-usage',
      'dialog-ai-approval', 'ai-approval-desc', 'ai-approval-tool', 'ai-approval-args', 'ai-approval-allow',
      'ai-approval-deny', 'ai-approval-x', 'ai-upload', 'ai-file-input', 'ai-attachments', 'ai-drop-overlay',
      'dialog-update', 'update-current', 'update-latest', 'update-status', 'update-progress',
      'update-progress-track', 'update-progress-bar', 'update-progress-text', 'update-notes-wrap',
      'update-notes', 'update-hint', 'update-skip', 'update-release', 'update-check', 'update-later',
      'update-install', 'update-download'
    ];
    ids.forEach((id) => { dom[id.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = document.getElementById(id); });
    dom.canvas = dom.docCanvas;
    dom.selectionPaths = $$('#selection-overlay path');
    dom.menuTriggers = $$('.menu-trigger');
  }

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  function activeDoc() {
    return state.docs.find((d) => d.id === state.activeDocId) || null;
  }

  function activeLayer(doc) {
    const d = doc || activeDoc();
    if (!d || !d.layers.length) return null;
    return d.layers.find((l) => l.id === d.activeLayerId) || d.layers[d.layers.length - 1];
  }

  function formatZoom(z) {
    const pct = Math.round(z * 1000) / 10;
    return (Number.isInteger(pct) ? String(pct) : pct.toFixed(1)) + '%';
  }

  function blendLabel(id) {
    const m = PS.BLEND_MODES.find((b) => b.id === id);
    return m ? m.label : "正常";
  }

  function typeLabel(layer) {
    if (!layer) return "图层";
    if (layer.type === 'text') return "文字";
    if (layer.type === 'shape') return layer.shape && layer.shape.kind === 'ellipse' ? "椭圆" : "矩形";
    if (layer.type === 'effect') return "效果";
    if (layer.type === 'adjustment') return "调整";
    if (layer.type === 'image') return "图片";
    return "图层";
  }

  function layerSubtitle(layer) {
    let s = `${typeLabel(layer)} · ${blendLabel(layer.blendMode)} · ${Math.round(layer.opacity)}%`;
    if (layer.mask) s += ' · 蒙版';
    if (layer.adjustment) s = '调整 · ' + (ADJUSTMENTS[layer.adjustment.type] ? ADJUSTMENTS[layer.adjustment.type].title : layer.adjustment.type) + ' · ' + Math.round(layer.opacity) + '%';
    return s;
  }

  function safeFileName(name) {
    return String(name || 'photostudio').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'photostudio';
  }

  function nextName(doc, base) {
    doc.nameCounters = doc.nameCounters || {};
    doc.nameCounters[base] = (doc.nameCounters[base] || 0) + 1;
    return `${base} ${doc.nameCounters[base]}`;
  }

  function createLayer(opts) {
    return {
      id: opts.id || uid('layer'),
      name: opts.name || "图层",
      type: opts.type || 'raster',
      visible: opts.visible !== false,
      opacity: opts.opacity == null ? 100 : opts.opacity,
      blendMode: opts.blendMode || 'normal',
      canvas: opts.canvas,
      text: opts.text || null,
      shape: opts.shape || null,
      mask: opts.mask || null,
      adjustment: opts.adjustment || null,
      groupId: opts.groupId || null,
      meta: opts.meta ? JSON.parse(JSON.stringify(opts.meta)) : null
    };
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("图片无法解码。"));
      img.src = src;
    });
  }

  function cloneLayer(layer) {
    return {
      ...layer,
      text: layer.text ? { ...layer.text } : null,
      shape: layer.shape ? { ...layer.shape, points: layer.shape.points ? layer.shape.points.map((p) => [p[0], p[1]]) : undefined } : null,
      mask: layer.mask ? PS.cloneCanvas(layer.mask) : null,
      adjustment: layer.adjustment ? { ...layer.adjustment, params: { ...(layer.adjustment.params || {}) } } : null,
      meta: layer.meta ? JSON.parse(JSON.stringify(layer.meta)) : null
    };
  }

  /* ------------------------------------------------------------------ */
  /* Toast                                                               */
  /* ------------------------------------------------------------------ */

  function showToast(message, type) {
    clearTimeout(state.toastTimer);
    clearTimeout(state.toastHideTimer);
    dom.toast.textContent = message;
    dom.toast.className = 'show' + (type && type !== 'info' ? ' ' + type : '');
    dom.toast.hidden = false;
    state.toastTimer = setTimeout(() => {
      dom.toast.classList.remove('show');
      state.toastHideTimer = setTimeout(() => { dom.toast.hidden = true; }, 220);
    }, 3200);
  }

  /* ------------------------------------------------------------------ */
  /* Documents, fit, zoom                                                */
  /* ------------------------------------------------------------------ */

  function fitViewToDoc(doc) {
    if (!doc) return;
    const vw = dom.viewport.clientWidth || 900;
    const vh = dom.viewport.clientHeight || 600;
    const z = clamp(Math.min((vw - 28) / doc.width, (vh - 20) / doc.height), 0.05, 4);
    doc.zoom = Math.round(z * 10000) / 10000;
    doc.panX = Math.round((vw - doc.width * doc.zoom) / 2);
    doc.panY = Math.round((vh - doc.height * doc.zoom) / 2 - 6);
  }

  function zoomTo(newZoom, clientX, clientY) {
    const doc = activeDoc();
    if (!doc) return;
    const z = clamp(newZoom, 0.25, 4);
    if (Math.abs(z - doc.zoom) < 0.0001) return;
    const vp = dom.viewport.getBoundingClientRect();
    const ax = clientX != null ? clientX - vp.left : vp.width / 2;
    const ay = clientY != null ? clientY - vp.top : vp.height / 2;
    const dx = (ax - doc.panX) / doc.zoom;
    const dy = (ay - doc.panY) / doc.zoom;
    doc.zoom = z;
    doc.panX = ax - dx * z;
    doc.panY = ay - dy * z;
    doc.fitMode = false;
    renderCanvas();
    renderTabs();
    updateStatus();
  }

  function zoomIn() {
    const doc = activeDoc();
    if (!doc) return;
    const next = ZOOM_STEPS.find((z) => z > doc.zoom + 0.004) || 4;
    zoomTo(next);
  }

  function zoomOut() {
    const doc = activeDoc();
    if (!doc) return;
    const prev = [...ZOOM_STEPS].reverse().find((z) => z < doc.zoom - 0.004) || 0.25;
    zoomTo(prev);
  }

  function viewFit() {
    const doc = activeDoc();
    if (!doc) return;
    doc.fitMode = true;
    fitViewToDoc(doc);
    renderCanvas();
    renderTabs();
    updateStatus();
  }

  function viewActual() {
    const doc = activeDoc();
    if (!doc) return;
    doc.fitMode = false;
    zoomTo(1);
  }

  function makeDocShell(name, width, height, resolution) {
    return {
      id: uid('doc'),
      name,
      width,
      height,
      resolution: resolution || 300,
      layers: [],
      activeLayerId: null,
      selection: null,
      zoom: 1,
      panX: 0,
      panY: 0,
      fitMode: true,
      history: [],
      historyIndex: -1,
      savedEntry: null,
      dirty: false,
      metaDirty: false,
      filePath: null,
      nameCounters: {},
      adjustPreview: null,
      candidates: [],
      comments: [],
      lastAssertions: [],
      psdStructure: null,
      psdFidelityReport: null
    };
  }

  function resetHistory(doc, label) {
    doc.history = [{ label, snapshot: captureSnapshot(doc) }];
    doc.historyIndex = 0;
    doc.savedEntry = doc.history[0].snapshot;
    doc.metaDirty = false;
    doc.dirty = false;
  }

  function docHasUnsavedChanges(doc) {
    return Boolean(doc.metaDirty) || doc.history[doc.historyIndex].snapshot !== doc.savedEntry;
  }

  function markDocMetaDirty(doc) {
    doc.metaDirty = true;
    doc.dirty = true;
    renderTabs();
    scheduleAutosave();
  }

  function addDoc(doc) {
    state.docs.push(doc);
    state.activeDocId = doc.id;
    state.live = null;
    state.drag = null;
    state.cropDraft = null;
    state.marqueeDraft = null;
    state.shapeDraft = null;
    fitViewToDoc(doc);
    renderCanvas();
    refreshAll();
    renderOptions();
    scheduleAutosave();
  }

  function activateDoc(id) {
    if (id === state.activeDocId) return;
    if (!state.docs.some((d) => d.id === id)) return;
    closePopovers();
    state.activeDocId = id;
    state.live = null;
    state.drag = null;
    state.cropDraft = null;
    state.marqueeDraft = null;
    state.shapeDraft = null;
    state.adjustDialog = null;
    const doc = activeDoc();
    if (doc.fitMode) fitViewToDoc(doc);
    renderCanvas();
    refreshAll();
    renderOptions();
    scheduleAutosave();
  }

  function closeDoc(id) {
    const idx = state.docs.findIndex((d) => d.id === id);
    if (idx < 0) return;
    const wasActive = state.activeDocId === id;
    const [doc] = state.docs.splice(idx, 1);
    if (wasActive) {
      state.activeDocId = state.docs.length ? state.docs[Math.min(idx, state.docs.length - 1)].id : null;
      state.live = null;
      state.drag = null;
      state.cropDraft = null;
      state.marqueeDraft = null;
      state.shapeDraft = null;
      state.adjustDialog = null;
      const next = activeDoc();
      if (next && next.fitMode) fitViewToDoc(next);
    }
    renderCanvas();
    refreshAll();
    renderOptions();
    scheduleAutosave();
    showToast(`已关闭“${doc.name}”`);
  }

  function requestCloseDoc(id) {
    const doc = state.docs.find((d) => d.id === id);
    if (!doc) return;
    if (!autosave.enabled || autosave.suspended || !doc.dirty) {
      closeDoc(id);
      return;
    }
    state.pendingCloseDocId = id;
    if (dom.unsavedDocName) dom.unsavedDocName.textContent = doc.name;
    if (dom.unsavedDocNote) {
      dom.unsavedDocNote.textContent = doc.filePath && /\.pstudio$/i.test(doc.filePath)
        ? '保存会更新现有项目文件；放弃更改会关闭该标签页。'
        : '保存会创建一个新的 .pstudio 项目；放弃更改会关闭该标签页。';
    }
    openModal('dialog-unsaved');
  }

  async function handleUnsavedCloseAction(action) {
    const id = state.pendingCloseDocId;
    const doc = id ? state.docs.find((d) => d.id === id) : null;
    if (!id || !doc) {
      closeModal();
      return;
    }
    if (action === 'cancel') {
      closeModal();
      return;
    }
    if (action === 'discard') {
      closeModal();
      closeDoc(id);
      return;
    }
    if (action === 'save') {
      closeModal();
      const saved = await saveProject(false, doc);
      if (saved && state.docs.some((d) => d.id === id)) closeDoc(id);
    }
  }

  /* ------------------------------------------------------------------ */
  /* History                                                             */
  /* ------------------------------------------------------------------ */

  function captureSnapshot(doc) {
    return {
      width: doc.width,
      height: doc.height,
      layers: doc.layers.map(cloneLayer),
      activeLayerId: doc.activeLayerId,
      selection: doc.selection
    };
  }

  function restoreSnapshot(doc, snap) {
    doc.width = snap.width;
    doc.height = snap.height;
    doc.layers = snap.layers.map(cloneLayer);
    doc.selection = snap.selection;
    doc.activeLayerId = doc.layers.some((l) => l.id === snap.activeLayerId)
      ? snap.activeLayerId
      : (doc.layers.length ? doc.layers[doc.layers.length - 1].id : null);
    doc.adjustPreview = null;
    state.live = null;
    state.drag = null;
    state.cropDraft = null;
    state.marqueeDraft = null;
    state.shapeDraft = null;
    if (doc.fitMode) fitViewToDoc(doc);
    else doc.zoom = clamp(doc.zoom, 0.25, 4);
  }

  function pushHistory(label) {
    const doc = activeDoc();
    if (!doc) return;
    doc.history = doc.history.slice(0, doc.historyIndex + 1);
    doc.history.push({ label, snapshot: captureSnapshot(doc) });
    if (doc.history.length > PS.MAX_HISTORY) doc.history.shift();
    doc.historyIndex = doc.history.length - 1;
    doc.dirty = docHasUnsavedChanges(doc);
    renderHistory();
    renderTabs();
    scheduleAutosave();
  }

  function gotoHistory(index) {
    const doc = activeDoc();
    if (!doc || index < 0 || index >= doc.history.length || index === doc.historyIndex) return;
    state.adjustDialog = null;
    doc.historyIndex = index;
    restoreSnapshot(doc, doc.history[index].snapshot);
    doc.dirty = docHasUnsavedChanges(doc);
    renderCanvas();
    refreshAll();
    renderOptions();
    scheduleAutosave();
  }

  function undo() {
    const doc = activeDoc();
    if (!doc) return;
    if (doc.historyIndex <= 0) {
      showToast("没有可撤销的操作。");
      return;
    }
    gotoHistory(doc.historyIndex - 1);
  }

  function redo() {
    const doc = activeDoc();
    if (!doc) return;
    if (doc.historyIndex >= doc.history.length - 1) {
      showToast("没有可重做的操作。");
      return;
    }
    gotoHistory(doc.historyIndex + 1);
  }

  /* ------------------------------------------------------------------ */
  /* Rendering the document                                              */
  /* ------------------------------------------------------------------ */

  function shouldPreviewLayer(doc, layer) {
    const ap = doc.adjustPreview;
    if (!ap) return false;
    return ap.scope === 'all' || layer.id === doc.activeLayerId;
  }

  function getAdjustedPreview(doc, layer) {
    const ap = doc.adjustPreview;
    const key = JSON.stringify(ap.params);
    const hit = ap.cache.get(layer.id);
    if (hit && hit.key === key && hit.source === layer.canvas) return hit.canvas;
    const canvas = PS.applyAdjustment(layer.canvas, ap.type, ap.params);
    ap.cache.set(layer.id, { key, source: layer.canvas, canvas });
    return canvas;
  }

  function getRenderLayerCanvas(doc, layer, opts) {
    opts = opts || {};
    let base = layer.canvas;
    if (!opts.noPreview && shouldPreviewLayer(doc, layer)) {
      base = getAdjustedPreview(doc, layer);
    }
    const live = state.live;
    if (!opts.noPreview && live && live.layerId === layer.id) {
      if (live.replace) return live.preview;
      const selKey = doc.selection && doc.selection.mask ? doc.selection.mask : null;
      if (live._cache && live._cache.version === live.version && live._cache.base === base && live._cache.sel === selKey) {
        return live._cache.canvas;
      }
      let prev = live.preview;
      if (selKey) {
        prev = PS.cloneCanvas(live.preview);
        const pctx = prev.getContext('2d');
        pctx.globalCompositeOperation = 'destination-in';
        pctx.drawImage(selKey, 0, 0);
        pctx.globalCompositeOperation = 'source-over';
      }
      const work = PS.cloneCanvas(base);
      const wctx = work.getContext('2d');
      wctx.globalAlpha = clamp(live.opacity == null ? 1 : live.opacity, 0, 1);
      wctx.globalCompositeOperation = live.erase ? 'destination-out' : 'source-over';
      wctx.drawImage(prev, 0, 0);
      wctx.globalAlpha = 1;
      wctx.globalCompositeOperation = 'source-over';
      live._cache = { version: live.version, base, sel: selKey, canvas: work };
      return work;
    }
    return base;
  }

  function drawShapeDraft(ctx, shape) {
    PS.traceShape(ctx, shape);
    if (shape.fill) {
      ctx.fillStyle = shape.fill;
      ctx.fill();
    }
    if (shape.strokeWidth > 0 && shape.stroke) {
      ctx.lineWidth = shape.strokeWidth;
      ctx.strokeStyle = shape.stroke;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
  }

  function isLayerVisibleInDoc(doc, layer) {
    if (!layer || layer.visible === false) return false;
    if (layer.groupId) {
      const g = (doc.groups || []).find((x) => x.id === layer.groupId);
      if (g && g.visible === false) return false;
    }
    return true;
  }

  function applyLayerMask(src, mask) {
    if (!src || !mask) return src;
    const out = PS.cloneCanvas(src);
    const ctx = out.getContext('2d');
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(mask, 0, 0, out.width, out.height);
    ctx.globalCompositeOperation = 'source-over';
    return out;
  }

  function composeDoc(doc, targetW, targetH, opts) {
    opts = opts || {};
    const out = opts.canvas || PS.createCanvas(targetW, targetH);
    const octx = out.getContext('2d');
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.globalAlpha = 1;
    octx.globalCompositeOperation = 'source-over';
    octx.clearRect(0, 0, targetW, targetH);

    const hasAdjustmentLayer = doc.layers.some((l) => l.type === 'adjustment' && l.adjustment);
    if (!hasAdjustmentLayer) {
      for (const layer of doc.layers) {
        if (!isLayerVisibleInDoc(doc, layer) || layer.opacity <= 0) continue;
        const src = getRenderLayerCanvas(doc, layer, opts);
        if (!src) continue;
        const masked = layer.mask ? applyLayerMask(src, layer.mask) : src;
        octx.globalAlpha = clamp(layer.opacity / 100, 0, 1);
        octx.globalCompositeOperation = PS.blendToComposite(layer.blendMode);
        octx.drawImage(masked, 0, 0, targetW, targetH);
      }
      octx.globalAlpha = 1;
      octx.globalCompositeOperation = 'source-over';
      if (opts.includeDraft && state.shapeDraft) {
        octx.save();
        octx.scale(targetW / doc.width, targetH / doc.height);
        drawShapeDraft(octx, state.shapeDraft);
        octx.restore();
      }
      return out;
    }

    // Adjustment layers are non-destructive: render the stack bottom-up into a working
    // canvas, and when an adjustment layer is reached, transform everything below it.
    let work = PS.createCanvas(targetW, targetH);
    let ctx = work.getContext('2d');
    for (const layer of doc.layers) {
      if (!isLayerVisibleInDoc(doc, layer) || layer.opacity <= 0) continue;
      if (layer.type === 'adjustment' && layer.adjustment) {
        const before = work;
        const adjusted = PS.applyAdjustment(before, layer.adjustment.type, layer.adjustment.params || {});
        const opacity = clamp(layer.opacity / 100, 0, 1);
        let next = adjusted;
        if (opacity < 1) {
          next = PS.cloneCanvas(before);
          const nctx = next.getContext('2d');
          nctx.globalAlpha = opacity;
          nctx.drawImage(adjusted, 0, 0);
          nctx.globalAlpha = 1;
        }
        if (layer.mask) next = applyLayerMask(next, layer.mask);
        work = next;
        ctx = work.getContext('2d');
        continue;
      }
      const src = getRenderLayerCanvas(doc, layer, opts);
      if (!src) continue;
      const masked = layer.mask ? applyLayerMask(src, layer.mask) : src;
      ctx.globalAlpha = clamp(layer.opacity / 100, 0, 1);
      ctx.globalCompositeOperation = PS.blendToComposite(layer.blendMode);
      ctx.drawImage(masked, 0, 0, targetW, targetH);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
    octx.clearRect(0, 0, targetW, targetH);
    octx.drawImage(work, 0, 0);
    octx.globalAlpha = 1;
    octx.globalCompositeOperation = 'source-over';
    if (opts.includeDraft && state.shapeDraft) {
      octx.save();
      octx.scale(targetW / doc.width, targetH / doc.height);
      drawShapeDraft(octx, state.shapeDraft);
      octx.restore();
    }
    return out;
  }

  function scheduleCanvasRender() {
    if (state.renderScheduled) return;
    state.renderScheduled = true;
    requestAnimationFrame(() => {
      state.renderScheduled = false;
      renderCanvas();
    });
  }

  function applyStageTransform(doc) {
    dom.canvasStage.style.transform = `translate(${doc.panX}px, ${doc.panY}px)`;
  }

  function renderCanvas() {
    const doc = activeDoc();
    if (!doc) {
      dom.canvasStage.style.display = 'none';
      dom.selectionOverlay.hidden = true;
      dom.cropOverlay.hidden = true;
      dom.emptyState.hidden = false;
      return;
    }
    dom.emptyState.hidden = true;
    dom.canvasStage.style.display = 'block';
    const zoom = doc.zoom;
    const cssW = doc.width * zoom;
    const cssH = doc.height * zoom;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = Math.min(zoom * dpr, 2.5);
    const tw = Math.max(1, Math.round(doc.width * scale));
    const th = Math.max(1, Math.round(doc.height * scale));
    if (dom.canvas.width !== tw || dom.canvas.height !== th) {
      dom.canvas.width = tw;
      dom.canvas.height = th;
    }
    dom.canvas.style.width = cssW + 'px';
    dom.canvas.style.height = cssH + 'px';
    composeDoc(doc, tw, th, { canvas: dom.canvas, includeDraft: true });
    dom.canvasStage.style.width = cssW + 'px';
    dom.canvasStage.style.height = cssH + 'px';
    applyStageTransform(doc);
    updateSelectionOverlay(doc);
    updateCropOverlay(doc);
  }

  function pathForShape(shape) {
    const r = PS.normalizeRect(shape.x, shape.y, shape.w, shape.h);
    if (shape.kind === 'ellipse') {
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rx = Math.max(0.01, r.w / 2), ry = Math.max(0.01, r.h / 2);
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
    }
    if (shape.kind === 'poly') {
      const pts = shape.points || [];
      if (!pts.length) return '';
      return 'M' + pts.map((p) => `${p[0]} ${p[1]}`).join('L') + 'Z';
    }
    return `M${r.x} ${r.y}H${r.x + r.w}V${r.y + r.h}H${r.x}Z`;
  }

  function updateSelectionOverlay(doc) {
    let d = '';
    if (state.marqueeDraft) d = pathForShape(state.marqueeDraft);
    else if (doc && doc.selection) d = doc.selection.d;
    if (!d || !doc) {
      dom.selectionOverlay.hidden = true;
      return;
    }
    dom.selectionOverlay.hidden = false;
    dom.selectionOverlay.setAttribute('viewBox', `0 0 ${doc.width} ${doc.height}`);
    dom.selectionPaths.forEach((p) => p.setAttribute('d', d));
  }

  function updateCropOverlay(doc) {
    if (!state.cropDraft || !doc) {
      dom.cropOverlay.hidden = true;
      return;
    }
    const c = state.cropDraft;
    const z = doc.zoom;
    dom.cropOverlay.hidden = false;
    dom.cropOverlay.style.left = c.x * z + 'px';
    dom.cropOverlay.style.top = c.y * z + 'px';
    dom.cropOverlay.style.width = Math.max(1, c.w * z) + 'px';
    dom.cropOverlay.style.height = Math.max(1, c.h * z) + 'px';
    dom.cropSize.textContent = `${Math.round(c.w)} × ${Math.round(c.h)} px · Enter 应用 · Esc 取消`;
  }

  function updateCropButtons() {
    if (!dom.toolOptions) return;
    $$('[data-command="crop-apply"], [data-command="crop-cancel"]', dom.toolOptions).forEach((b) => {
      b.disabled = !state.cropDraft;
    });
  }

  /* ------------------------------------------------------------------ */
  /* UI: tabs, layers, history, properties, status, colors               */
  /* ------------------------------------------------------------------ */

  function renderTabs() {
    dom.tabsList.innerHTML = state.docs.map((d) => {
      const active = d.id === state.activeDocId;
      return `<div class="doc-tab ${active ? 'active' : ''}" role="tab" aria-selected="${active}" data-doc-id="${d.id}" data-testid="doc-tab" tabindex="${active ? 0 : -1}" title="${esc(d.name)}">
        <span class="tab-name">${esc(d.name)} @ ${formatZoom(d.zoom)} (RGB/8)${d.dirty ? ' *' : ''}</span>
        <button type="button" class="tab-close" data-action="close-tab" aria-label="关闭 ${esc(d.name)}" title="关闭标签页 (⌘W)"><svg class="icon" aria-hidden="true"><use href="#i-close"></use></svg></button>
      </div>`;
    }).join('');
  }

  function drawThumb(canvas, layer) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (layer.type === 'adjustment') {
      const g = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      g.addColorStop(0, '#2f5878'); g.addColorStop(1, '#17222f');
      ctx.fillStyle = g; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#d4e7fa'; ctx.font = 'bold 26px Helvetica Neue, Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('fx', canvas.width / 2, canvas.height / 2);
      return;
    }
    if (!layer.canvas) return;
    const lw = layer.canvas.width, lh = layer.canvas.height;
    const s = Math.min(canvas.width / lw, canvas.height / lh);
    const dw = lw * s, dh = lh * s;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(layer.canvas, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
  }

  function renderLayers() {
    const doc = activeDoc();
    const layer = activeLayer(doc);
    if (!doc || !layer) {
      dom.layerList.innerHTML = '';
      dom.layerBlend.disabled = true;
      dom.layerOpacity.disabled = true;
      dom.layersCount.textContent = "0 个图层";
      dom.layerUp.disabled = dom.layerDown.disabled = dom.layerAdd.disabled = dom.layerDuplicate.disabled = dom.layerDelete.disabled = true;
      updateAiContext();
      return;
    }
    dom.layerBlend.disabled = false;
    dom.layerOpacity.disabled = false;
    dom.layerAdd.disabled = dom.layerDuplicate.disabled = dom.layerDelete.disabled = false;
    dom.layerBlend.innerHTML = PS.BLEND_MODES.map((m) => `<option value="${m.id}">${m.label}</option>`).join('');
    dom.layerBlend.value = layer.blendMode;
    dom.layerOpacity.value = String(Math.round(layer.opacity));
    dom.layerOpacity.dataset.prev = String(layer.opacity);
    dom.layerOpacityVal.textContent = Math.round(layer.opacity) + '%';
    dom.layersCount.textContent = `${doc.layers.length} 个图层`;
    const idx = doc.layers.findIndex((l) => l.id === layer.id);
    dom.layerUp.disabled = idx >= doc.layers.length - 1;
    dom.layerDown.disabled = idx <= 0;

    const groups = doc.groups || [];
    const gById = new Map(groups.map((g) => [g.id, g]));
    const reversed = doc.layers.slice().reverse();
    const seenGroups = new Set();
    const parts = [];
    for (const l of reversed) {
      if (l.groupId && gById.has(l.groupId)) {
        const g = gById.get(l.groupId);
        if (!seenGroups.has(g.id)) {
          seenGroups.add(g.id);
          const cnt = doc.layers.filter((x) => x.groupId === g.id).length;
          const geye = g.visible === false ? 'i-eye-off' : 'i-eye';
          parts.push(`<div class="layer-group-row ${g.visible === false ? 'is-hidden' : ''}" data-group-id="${g.id}">
            <button type="button" class="eye-btn" data-action="toggle-group-eye" data-group-id="${g.id}" aria-label="${g.visible === false ? '显示' : '隐藏'}组 ${esc(g.name)}" aria-pressed="${g.visible !== false}" title="${g.visible === false ? '显示组' : '隐藏组'}"><svg class="icon" aria-hidden="true"><use href="#${geye}"></use></svg></button>
            <button type="button" class="group-toggle" data-action="toggle-group" data-group-id="${g.id}" aria-expanded="${!g.collapsed}" title="折叠 / 展开图层组">${g.collapsed ? '▸' : '▾'} ${esc(g.name)}</button>
            <span class="group-count">${cnt} 层</span>
          </div>`);
        }
        if (g.collapsed) continue;
      }
      const selected = l.id === doc.activeLayerId;
      const eye = l.visible ? 'i-eye' : 'i-eye-off';
      parts.push(`<div class="layer-row ${selected ? 'selected' : ''} ${l.visible ? '' : 'is-hidden'} ${l.groupId ? 'in-group' : ''}" role="option" aria-selected="${selected}" data-layer-id="${l.id}" tabindex="${selected ? 0 : -1}">
        <button type="button" class="eye-btn" data-action="toggle-eye" aria-label="${l.visible ? '隐藏' : '显示'}图层 ${esc(l.name)}" aria-pressed="${l.visible}" title="${l.visible ? '隐藏图层' : '显示图层'}"><svg class="icon" aria-hidden="true"><use href="#${eye}"></use></svg></button>
        <canvas class="layer-thumb" width="84" height="64" data-thumb-for="${l.id}" aria-hidden="true"></canvas>
        <div class="layer-meta">
          <span class="layer-name" title="双击重命名">${esc(l.name)}</span>
          <span class="layer-sub">${esc(layerSubtitle(l))}</span>
        </div>
      </div>`);
    }
    dom.layerList.innerHTML = parts.join('');
    doc.layers.forEach((l) => {
      const c = dom.layerList.querySelector(`canvas[data-thumb-for="${l.id}"]`);
      if (c) drawThumb(c, l);
    });
    updateAiContext();
  }

  function renderHistory() {
    const doc = activeDoc();
    if (!doc) {
      dom.historyList.innerHTML = '';
      dom.historyCount.textContent = "0 个状态";
      return;
    }
    dom.historyCount.textContent = `${doc.history.length} 个状态`;
    dom.historyList.innerHTML = doc.history.map((h, i) => {
      const cur = i === doc.historyIndex;
      const future = i > doc.historyIndex;
      return `<button type="button" class="history-item ${cur ? 'current' : ''} ${future ? 'future' : ''}" role="option" aria-selected="${cur}" data-index="${i}" title="${esc(h.label)}"><span class="h-dot"></span><span>${esc(h.label)}</span></button>`;
    }).join('');
    const curEl = dom.historyList.querySelector('.history-item.current');
    if (curEl) {
      const top = curEl.offsetTop;
      const bottom = top + curEl.offsetHeight;
      if (top < dom.historyList.scrollTop) dom.historyList.scrollTop = Math.max(0, top - 2);
      else if (bottom > dom.historyList.scrollTop + dom.historyList.clientHeight) {
        dom.historyList.scrollTop = bottom - dom.historyList.clientHeight + 2;
      }
    }
  }

  function renderProperties() {
    const doc = activeDoc();
    const layer = activeLayer(doc);
    if (!doc) {
      dom.propertiesBody.innerHTML = '<div class="prop-empty">没有打开的文档。</div>';
      dom.propsBadge.textContent = "文档";
      return;
    }
    const rows = [];
    if (layer) {
      rows.push(["图层", layer.name]);
      rows.push(["类型", typeLabel(layer)]);
      rows.push(["不透明度", Math.round(layer.opacity) + '%']);
      rows.push(["混合", blendLabel(layer.blendMode)]);
      if (layer.type === 'text' && layer.text) {
        const snippet = layer.text.text.replace(/\s+/g, ' ').slice(0, 28);
        rows.push(["文字", snippet + (layer.text.text.length > 28 ? '…' : '')]);
      }
      if (layer.type === 'adjustment' && layer.adjustment) {
        const ad = ADJUSTMENTS[layer.adjustment.type];
        rows.push(["调整", ad ? ad.title : layer.adjustment.type]);
      }
      if (layer.mask) rows.push(["蒙版", "有（白色显示 / 黑色隐藏）"]);
      if (layer.groupId) { const g = (doc.groups || []).find((x) => x.id === layer.groupId); if (g) rows.push(["组", g.name]); }
    }
    if (doc.selection && doc.selection.bounds) {
      const b = doc.selection.bounds;
      rows.push(["选区", `${b.w} × ${b.h} px · ${b.x}, ${b.y}`]);
    }
    let html = rows.map(([k, v]) => `<div class="prop-row"><span class="prop-key">${esc(k)}</span><span class="prop-val" title="${esc(v)}">${esc(v)}</span></div>`).join('');
    const actions = [];
    if (layer && layer.type === 'text') actions.push(`<button type="button" class="prop-btn accent" data-action="edit-text" data-layer-id="${layer.id}">编辑文字…</button>`);
    if (layer && layer.type === 'adjustment') actions.push(`<button type="button" class="prop-btn accent" data-action="edit-adjustment" data-layer-id="${layer.id}">编辑调整…</button>`);
    if (layer) {
      if (layer.mask) actions.push('<button type="button" class="prop-btn" data-action="remove-mask">移除蒙版</button>');
      else if (doc.selection && doc.selection.mask) actions.push('<button type="button" class="prop-btn" data-action="add-mask">从选区加蒙版</button>');
    }
    if (actions.length) html += `<div class="prop-actions">${actions.join('')}</div>`;
    if (layer && doc.groups && doc.groups.length) {
      const opts = ['<option value="">（不分组）</option>'].concat(doc.groups.map((g) => `<option value="${g.id}" ${layer.groupId === g.id ? 'selected' : ''}>${esc(g.name)}</option>`)).join('');
      html += `<div class="prop-row"><span class="prop-key">图层组</span><select class="prop-group-select" id="prop-group-select" aria-label="把当前图层放入图层组">${opts}</select></div>`;
    }
    dom.propertiesBody.innerHTML = html || '<div class="prop-empty">未选择图层。</div>';
    dom.propsBadge.textContent = layer ? typeLabel(layer) : "文档";
  }

  function statusHintForTool() {
    const t = state.tool;
    if (t === 'move') return "拖动可移动当前图层 · 空格 + 拖动可平移画布";
    if (t === 'marquee-rect' || t === 'marquee-ellipse') return "拖动建立选区 · Shift 保持比例 · ⌘D 取消选择";
    if (t === 'lasso') return "拖动套索自由选区 · ⌘D 取消选择";
    if (t === 'crop') return "拖出裁剪框后按 Enter 应用 · Esc 取消";
    if (t === 'eyedropper') return "点击画布拾取前景色";
    if (t === 'brush') return "在当前图层拖动绘制 · [ 和 ] 调整大小";
    if (t === 'eraser') return "在当前图层拖动擦除 · [ 和 ] 调整大小";
    if (t === 'bucket') return "点击填充连续的颜色区域";
    if (t === 'text') return "点击画布添加文字，或编辑已有文字图层";
    if (t === 'shape-rect' || t === 'shape-ellipse') return "拖动绘制形状图层 · Shift 保持比例";
    if (t === 'hand') return "拖动平移画布";
    if (t === 'zoom') return "点击放大 · 按住 Option 点击缩小 · 0 适合屏幕，1 为 100%";
    return "就绪";
  }

  function updateStatus() {
    const doc = activeDoc();
    if (!doc) {
      dom.zoomStatus.textContent = '—';
      dom.statusSize.textContent = "没有文档";
      dom.statusRes.textContent = '—';
      dom.statusMode.textContent = 'RGB/8';
      dom.statusHint.textContent = "打开或新建文档即可开始本地编辑";
      updateAiContext();
      return;
    }
    dom.zoomStatus.textContent = formatZoom(doc.zoom);
    dom.statusSize.textContent = `${doc.width} × ${doc.height} px`;
    dom.statusRes.textContent = `${doc.resolution || 300} ppi`;
    dom.statusMode.textContent = 'RGB/8';
    dom.statusHint.textContent = statusHintForTool();
    updateAiContext();
  }

  function updateColorUI() {
    dom.fgBtn.style.background = state.fg;
    dom.bgBtn.style.background = state.bg;
    dom.panelFg.style.background = state.fg;
    dom.panelBg.style.background = state.bg;
    dom.colorTargetHint.textContent = state.colorTarget === 'fg' ? '→ FG' : '→ BG';
    dom.panelFg.setAttribute('aria-pressed', String(state.colorTarget === 'fg'));
    dom.panelBg.setAttribute('aria-pressed', String(state.colorTarget === 'bg'));
    $$('[data-opt="fgColor"]', dom.toolOptions).forEach((el) => { el.value = state.fg; });
  }

  function setColor(target, hex) {
    if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return;
    state[target === 'bg' ? 'bg' : 'fg'] = hex.toLowerCase();
    state.colorTarget = target === 'bg' ? 'bg' : 'fg';
    updateColorUI();
  }

  function openColorPicker(target) {
    state.colorTarget = target === 'bg' ? 'bg' : 'fg';
    updateColorUI();
    dom.nativeColor.value = state[state.colorTarget];
    dom.nativeColor.click();
  }

  function swapColors() {
    const t = state.fg;
    state.fg = state.bg;
    state.bg = t;
    updateColorUI();
  }

  function defaultColors() {
    state.fg = '#000000';
    state.bg = '#ffffff';
    state.colorTarget = 'fg';
    updateColorUI();
  }

  function refreshAll() {
    renderTabs();
    renderLayers();
    renderHistory();
    renderProperties();
    updateColorUI();
    updateStatus();
    updateCompactUI();
  }

  /* ------------------------------------------------------------------ */
  /* Toolbar + options bar                                               */
  /* ------------------------------------------------------------------ */

  function renderToolbar() {
    dom.toolGrid.innerHTML = TOOLS.map((t) => `<button type="button" class="tool-btn ${state.tool === t.id ? 'active' : ''}" data-testid="tool-${t.id}" data-tool="${t.id}" data-tip="${esc(t.tip)}" aria-label="${esc(t.tip)}" aria-pressed="${state.tool === t.id}"><svg class="icon" aria-hidden="true"><use href="#${t.icon}"></use></svg></button>`).join('');
  }

  function updateViewportToolClass() {
    dom.viewport.className = 'tool-' + state.tool + (state.spaceDown ? ' space-pan' : '');
  }

  function sliderField(label, key, min, max, value, step) {
    const st = step == null ? 1 : step;
    return `<label class="opt-field"><span>${label}</span><input type="range" data-opt="${key}" min="${min}" max="${max}" step="${st}" value="${value}" aria-label="${label}"><input type="number" class="num-input" data-opt="${key}" min="${min}" max="${max}" step="${st}" value="${value}" aria-label="${label} 数值"></label>`;
  }

  function fontOptions(selected) {
    return FONTS.map((f) => `<option value="${esc(f)}" ${f === selected ? 'selected' : ''}>${esc(f)}</option>`).join('');
  }

  function renderOptions() {
    const o = state.options;
    let html = '';
    if (state.tool === 'move') {
      html = `<label class="check-field"><input type="checkbox" data-opt="autoSelect" ${o.autoSelect ? 'checked' : ''}><span>自动选择：图层</span></label>
        <label class="check-field"><input type="checkbox" data-opt="showTransform" ${o.showTransform ? 'checked' : ''}><span>显示变换控件</span></label>
        <span class="opt-sep"></span><span class="opt-hint">拖动可移动当前图层 · 按住 <kbd>空格</kbd> 平移画布</span>`;
    } else if (state.tool === 'marquee-rect' || state.tool === 'marquee-ellipse' || state.tool === 'lasso') {
      const modeIcons = {
        new: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 2"/></svg>',
        add: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="11" height="11" rx="1"/><rect x="9" y="9" width="11" height="11" rx="1"/></svg>',
        subtract: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="11" height="11" rx="1"/><rect x="9" y="9" width="11" height="11" rx="1" stroke-dasharray="2 2"/></svg>',
        intersect: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="11" height="11" rx="1"/><rect x="9" y="9" width="11" height="11" rx="1"/><rect x="9" y="9" width="6" height="6" fill="currentColor" stroke="none"/></svg>'
      };
      const modes = [['new', "新建选区"], ['add', "添加到选区"], ['subtract', "从选区减去"], ['intersect', "与选区交叉"]];
      html = `<span class="opt-label">模式</span><span class="seg-btns" role="group" aria-label="选区模式">${modes.map(([id, label]) => `<button type="button" data-marquee-mode="${id}" class="${o.marqueeMode === id ? 'active' : ''}" aria-pressed="${o.marqueeMode === id}" title="${label}">${modeIcons[id]}</button>`).join('')}</span>
        <label class="opt-field"><span>羽化</span><input type="number" class="num-input" data-opt="feather" min="0" max="100" step="1" value="${o.feather}" aria-label="羽化"><span class="opt-label">px</span></label>
        <label class="check-field"><input type="checkbox" data-opt="antiAlias" ${o.antiAlias ? 'checked' : ''}><span>抗锯齿</span></label>
        <span class="opt-sep"></span>
        <button type="button" class="opt-btn" data-command="demo-select-mask" title="选择并遮住（演示占位）">选择并遮住…</button>`;
    } else if (state.tool === 'crop') {
      html = `<span class="opt-hint">拖出裁剪框后按 <kbd>Enter</kbd> 应用 · <kbd>Esc</kbd> 取消</span>
        <span class="opt-sep"></span>
        <button type="button" class="opt-btn primary" data-command="crop-apply" ${state.cropDraft ? '' : 'disabled'}>应用裁剪</button>
        <button type="button" class="opt-btn" data-command="crop-cancel" ${state.cropDraft ? '' : 'disabled'}>取消</button>`;
    } else if (state.tool === 'eyedropper') {
      html = `<label class="opt-field"><span>取样大小</span><select class="select" data-opt="sampleSize" aria-label="取样大小">
          <option value="point" ${o.sampleSize === 'point' ? 'selected' : ''}>单点取样</option>
          <option value="3x3" ${o.sampleSize === '3x3' ? 'selected' : ''}>3×3 平均</option>
          <option value="5x5" ${o.sampleSize === '5x5' ? 'selected' : ''}>5×5 平均</option>
        </select></label><span class="opt-hint">点击画布拾取前景色</span>`;
    } else if (state.tool === 'brush') {
      html = `${sliderField("大小", 'brushSize', 1, 300, o.brushSize)}${sliderField("硬度", 'brushHardness', 0, 100, o.brushHardness)}${sliderField("不透明度", 'brushOpacity', 1, 100, o.brushOpacity)}<label class="opt-field"><span>颜色</span><input type="color" class="color-input" data-opt="fgColor" value="${state.fg}" aria-label="画笔颜色"></label>`;
    } else if (state.tool === 'eraser') {
      html = `${sliderField("大小", 'eraserSize', 1, 300, o.eraserSize)}${sliderField("硬度", 'eraserHardness', 0, 100, o.eraserHardness)}${sliderField("不透明度", 'eraserOpacity', 1, 100, o.eraserOpacity)}<span class="opt-hint">在当前图层擦除像素</span>`;
    } else if (state.tool === 'bucket') {
      html = `${sliderField("容差", 'bucketTolerance', 0, 255, o.bucketTolerance)}${sliderField("不透明度", 'bucketOpacity', 1, 100, o.bucketOpacity)}<label class="check-field"><input type="checkbox" data-opt="bucketContiguous" ${o.bucketContiguous ? 'checked' : ''}><span>连续</span></label><label class="opt-field"><span>颜色</span><input type="color" class="color-input" data-opt="fgColor" value="${state.fg}" aria-label="填充颜色"></label>`;
    } else if (state.tool === 'text') {
      html = `<label class="opt-field"><span>Font</span><select class="select" data-opt="textFont" aria-label="字体" style="width:124px">${fontOptions(o.textFont)}</select></label>
        <label class="opt-field"><span>Size</span><input type="number" class="num-input" data-opt="textSize" min="4" max="500" value="${o.textSize}" aria-label="字号" style="width:52px"><span class="opt-label">px</span></label>
        <span class="seg-btns" role="group" aria-label="字体样式"><button type="button" data-text-style="bold" class="${o.textBold ? 'active' : ''}" aria-pressed="${o.textBold}" title="粗体"><b>B</b></button><button type="button" data-text-style="italic" class="${o.textItalic ? 'active' : ''}" aria-pressed="${o.textItalic}" title="斜体"><i>I</i></button></span>
        <label class="opt-field"><span>颜色</span><input type="color" class="color-input" data-opt="fgColor" value="${state.fg}" aria-label="文字颜色"></label>
        <span class="opt-hint">点击画布添加或编辑文字</span>`;
    } else if (state.tool === 'shape-rect' || state.tool === 'shape-ellipse') {
      const isRect = state.tool === 'shape-rect';
      html = `<span class="seg-btns" role="group" aria-label="形状类型">
          <button type="button" data-shape-kind="rect" class="${isRect ? 'active' : ''}" aria-pressed="${isRect}"><svg class="icon" aria-hidden="true"><use href="#i-shape-rect"></use></svg>矩形</button>
          <button type="button" data-shape-kind="ellipse" class="${!isRect ? 'active' : ''}" aria-pressed="${!isRect}"><svg class="icon" aria-hidden="true"><use href="#i-shape-ellipse"></use></svg>椭圆</button>
        </span>
        <label class="opt-field"><span>填充</span><input type="color" class="color-input" data-opt="shapeFill" value="${o.shapeFill}" aria-label="形状填充色"></label>
        <label class="opt-field"><span>描边</span><input type="color" class="color-input" data-opt="shapeStroke" value="${o.shapeStroke}" aria-label="形状描边色"></label>
        ${sliderField("宽度", 'shapeStrokeWidth', 0, 30, o.shapeStrokeWidth)}${isRect ? sliderField("半径", 'shapeRadius', 0, 120, o.shapeRadius) : ''}`;
    } else if (state.tool === 'hand') {
      html = `<span class="opt-hint">拖动平移画布 · 任何工具下按住 <kbd>空格</kbd> 也可平移</span><span class="opt-sep"></span><button type="button" class="opt-btn" data-command="view-fit">适合屏幕</button>`;
    } else if (state.tool === 'zoom') {
      html = `<button type="button" class="opt-btn" data-command="zoom-out" title="缩小">缩小</button><button type="button" class="opt-btn" data-command="zoom-in" title="放大">放大</button><button type="button" class="opt-btn" data-command="view-fit">适合屏幕</button><button type="button" class="opt-btn" data-command="view-100">100%</button><span class="opt-hint">按住 Option 点击画布可缩小</span>`;
    }
    dom.toolOptions.innerHTML = html;
  }

  function applyOption(key, rawValue, source, isFinal) {
    const o = state.options;
    if (key === 'fgColor') {
      if (/^#[0-9a-f]{6}$/i.test(rawValue)) setColor('fg', rawValue);
      return;
    }
    if (['autoSelect', 'showTransform', 'antiAlias', 'bucketContiguous'].includes(key)) {
      o[key] = Boolean(rawValue);
      return;
    }
    if (['marqueeStyle'].includes(key)) {
      o[key] = rawValue;
      return;
    }
    const numericKeys = ['brushSize', 'brushHardness', 'brushOpacity', 'eraserSize', 'eraserHardness', 'eraserOpacity', 'bucketTolerance', 'bucketOpacity', 'feather', 'textSize', 'shapeStrokeWidth', 'shapeRadius'];
    if (numericKeys.includes(key)) {
      if (rawValue === '' || rawValue == null) return;
      let n = Number(rawValue);
      if (!Number.isFinite(n)) return;
      const min = source && source.min !== '' ? Number(source.min) : 0;
      const max = source && source.max !== '' ? Number(source.max) : 1000;
      n = clamp(Math.round(n), min, max);
      o[key] = n;
      $$(`[data-opt="${key}"]`, dom.toolOptions).forEach((el) => { el.value = String(n); });
      if ((key === 'brushSize' || key === 'eraserSize') && !dom.brushCursor.hidden) updateBrushCursorFromLast();
      if (state.shapeDraft) scheduleCanvasRender();
      return;
    }
    o[key] = rawValue;
    $$(`[data-opt="${key}"]`, dom.toolOptions).forEach((el) => { if (el !== source) el.value = rawValue; });
  }

  function setTool(id) {
    if (!TOOLS.some((t) => t.id === id)) return;
    if (state.tool === id) return;
    if (state.drag) cancelDrag();
    if (state.tool === 'crop') {
      state.cropDraft = null;
      updateCropOverlay(activeDoc());
    }
    state.tool = id;
    state.live = null;
    state.shapeDraft = null;
    state.marqueeDraft = null;
    renderToolbar();
    renderOptions();
    updateViewportToolClass();
    updateStatus();
    hideBrushCursor();
  }

  /* ------------------------------------------------------------------ */
  /* Layers                                                              */
  /* ------------------------------------------------------------------ */

  function selectLayer(id) {
    const doc = activeDoc();
    if (!doc || doc.activeLayerId === id) return;
    if (!doc.layers.some((l) => l.id === id)) return;
    doc.activeLayerId = id;
    renderLayers();
    renderProperties();
  }

  function toggleLayerVisibility(id) {
    const doc = activeDoc();
    if (!doc) return;
    const layer = doc.layers.find((l) => l.id === id);
    if (!layer) return;
    layer.visible = !layer.visible;
    pushHistory(layer.visible ? "显示图层" : "隐藏图层");
    renderCanvas();
    renderLayers();
    renderProperties();
  }

  function startRename(layerId) {
    const doc = activeDoc();
    if (!doc) return;
    const layer = doc.layers.find((l) => l.id === (layerId || doc.activeLayerId));
    if (!layer) return;
    const row = dom.layerList.querySelector(`.layer-row[data-layer-id="${layer.id}"]`);
    if (!row) return;
    const nameEl = row.querySelector('.layer-name');
    if (!nameEl) return;
    const input = document.createElement('input');
    input.className = 'layer-rename-input';
    input.value = layer.name;
    input.maxLength = 80;
    input.setAttribute('aria-label', "图层名称");
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      const val = input.value.trim();
      if (commit && val && val !== layer.name) {
        layer.name = val;
        pushHistory("重命名图层");
      }
      renderLayers();
      renderProperties();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('dblclick', (e) => e.stopPropagation());
  }

  function addLayer() {
    const doc = activeDoc();
    if (!doc) { showToast("请先打开文档。", 'warn'); return; }
    const active = activeLayer(doc);
    const idx = active ? doc.layers.findIndex((l) => l.id === active.id) : doc.layers.length - 1;
    const layer = createLayer({ name: nextName(doc, "图层"), type: 'raster', canvas: PS.createCanvas(doc.width, doc.height) });
    doc.layers.splice(idx + 1, 0, layer);
    doc.activeLayerId = layer.id;
    pushHistory("新建图层");
    renderCanvas();
    renderLayers();
    renderProperties();
    showToast(`已添加“${layer.name}”，位于 ${active ? '“' + active.name + '”' : '图层顶部'} 之上`);
  }

  function duplicateLayer() {
    const doc = activeDoc();
    const layer = activeLayer(doc);
    if (!doc || !layer) { showToast("没有可复制的图层。", 'warn'); return; }
    const idx = doc.layers.findIndex((l) => l.id === layer.id);
    const copy = createLayer({
      name: layer.name + " 副本",
      type: layer.type,
      visible: layer.visible,
      opacity: layer.opacity,
      blendMode: layer.blendMode,
      canvas: PS.cloneCanvas(layer.canvas),
      text: layer.text ? { ...layer.text } : null,
      shape: layer.shape ? { ...layer.shape } : null
    });
    doc.layers.splice(idx + 1, 0, copy);
    doc.activeLayerId = copy.id;
    pushHistory("复制图层");
    renderCanvas();
    renderLayers();
    renderProperties();
    showToast(`已复制为“${copy.name}”`);
  }

  function deleteLayer() {
    const doc = activeDoc();
    const layer = activeLayer(doc);
    if (!doc || !layer) return;
    if (doc.layers.length <= 1) {
      showToast("至少需要保留一个图层，请先新建图层。", 'warn');
      return;
    }
    const idx = doc.layers.findIndex((l) => l.id === layer.id);
    doc.layers.splice(idx, 1);
    doc.activeLayerId = doc.layers[Math.min(idx, doc.layers.length - 1)].id;
    pushHistory("删除图层");
    renderCanvas();
    renderLayers();
    renderProperties();
    showToast(`已删除“${layer.name}”`);
  }

  function moveLayer(dir) {
    const doc = activeDoc();
    const layer = activeLayer(doc);
    if (!doc || !layer) return;
    const idx = doc.layers.findIndex((l) => l.id === layer.id);
    const next = idx + dir;
    if (next < 0 || next >= doc.layers.length) return;
    const tmp = doc.layers[next];
    doc.layers[next] = doc.layers[idx];
    doc.layers[idx] = tmp;
    pushHistory("调整图层顺序");
    renderCanvas();
    renderLayers();
    renderProperties();
  }

  /* ------------------------------------------------------------------ */
  /* Selection                                                           */
  /* ------------------------------------------------------------------ */

  function commitSelectionShape(shape, doc, label) {
    const feather = clamp(Number(state.options.feather) || 0, 0, 100);
    const mode = state.options.marqueeMode || 'new';
    const existing = doc.selection ? doc.selection.mask : null;
    const newMask = PS.createSelectionMask(doc.width, doc.height, shape, feather);
    let combined = null;
    let fresh = false;
    if (!existing) {
      if (mode === 'subtract' || mode === 'intersect') {
        showToast(`没有可${mode === 'subtract' ? '减去' : '交叉'}的内容 — 请先建立选区。`, 'warn');
        updateSelectionOverlay(doc);
        return;
      }
      combined = newMask;
      fresh = true;
    } else {
      combined = PS.combineSelectionMasks(existing, newMask, mode);
    }
    let sel = PS.selectionFromMask(combined);
    if (sel) sel.kind = shape.kind === 'poly' ? 'lasso' : shape.kind;
    if (sel && fresh && feather === 0) {
      const d = pathForShape(shape);
      if (d) sel.d = d;
    }
    doc.selection = sel;
    pushHistory(label);
    renderCanvas();
    renderProperties();
    updateStatus();
  }

  function selectAll() {
    const doc = activeDoc();
    if (!doc) return;
    let sel = PS.fullSelection(doc.width, doc.height);
    if (sel) { sel.d = pathForShape({ kind: 'rect', x: 0, y: 0, w: doc.width, h: doc.height }); sel.kind = 'rect'; }
    doc.selection = sel;
    pushHistory("全选");
    renderCanvas();
    renderProperties();
  }

  function deselect() {
    const doc = activeDoc();
    if (!doc) return;
    if (!doc.selection) { showToast("没有选中内容。"); return; }
    doc.selection = null;
    pushHistory("取消选择");
    renderCanvas();
    renderProperties();
  }

  function invertSelection() {
    const doc = activeDoc();
    if (!doc) return;
    if (!doc.selection) { showToast("请先建立选区，再反选。", 'warn'); return; }
    doc.selection = PS.invertSelection(doc.selection, doc.width, doc.height);
    pushHistory("反选");
    renderCanvas();
    renderProperties();
  }

  function clearSelectionPixels() {
    const doc = activeDoc();
    const layer = activeLayer(doc);
    if (!doc || !layer) return;
    if (!doc.selection) { showToast("请先建立选区。", 'warn'); return; }
    const out = PS.cloneCanvas(layer.canvas);
    const octx = out.getContext('2d');
    octx.globalCompositeOperation = 'destination-out';
    octx.drawImage(doc.selection.mask, 0, 0);
    octx.globalCompositeOperation = 'source-over';
    layer.canvas = out;
    pushHistory("清除选区");
    renderCanvas();
    renderLayers();
    renderProperties();
  }

  /* ------------------------------------------------------------------ */
  /* Crop                                                                */
  /* ------------------------------------------------------------------ */

  function applyCropRect(doc, x, y, w, h, label) {
    x = clamp(Math.round(x), 0, doc.width - 1);
    y = clamp(Math.round(y), 0, doc.height - 1);
    w = clamp(Math.round(w), 1, doc.width - x);
    h = clamp(Math.round(h), 1, doc.height - y);
    if (w === doc.width && h === doc.height && x === 0 && y === 0) {
      showToast("裁剪范围覆盖整个画布，未做修改。");
      return false;
    }
    for (const layer of doc.layers) {
      const nc = PS.createCanvas(w, h);
      nc.getContext('2d').drawImage(layer.canvas, x, y, w, h, 0, 0, w, h);
      layer.canvas = nc;
      if (layer.text) { layer.text.x -= x; layer.text.y -= y; }
      if (layer.shape) { layer.shape.x -= x; layer.shape.y -= y; }
    }
    doc.width = w;
    doc.height = h;
    doc.selection = null;
    state.cropDraft = null;
    state.live = null;
    state.shapeDraft = null;
    if (doc.fitMode) {
      fitViewToDoc(doc);
    } else {
      doc.panX -= x * doc.zoom;
      doc.panY -= y * doc.zoom;
    }
    pushHistory(label || "裁剪");
    renderCanvas();
    renderLayers();
    renderProperties();
    updateStatus();
    renderOptions();
    showToast(`已裁剪为 ${w} × ${h} px`);
    return true;
  }

  function applyCrop() {
    const doc = activeDoc();
    const c = state.cropDraft;
    if (!doc) return;
    if (!c || c.w < 1 || c.h < 1) {
      showToast("请先在画布上拖出裁剪框。", 'warn');
      return;
    }
    applyCropRect(doc, c.x, c.y, c.w, c.h);
  }

  function cancelCrop() {
    if (!state.cropDraft) return;
    state.cropDraft = null;
    updateCropOverlay(activeDoc());
    updateCropButtons();
  }

  function cropToSelection() {
    const doc = activeDoc();
    if (!doc) return;
    if (!doc.selection || !doc.selection.bounds) { showToast("请先建立选区。", 'warn'); return; }
    const b = doc.selection.bounds;
    applyCropRect(doc, b.x, b.y, b.w, b.h);
  }

  function trimTransparent() {
    const doc = activeDoc();
    if (!doc) return;
    const comp = composeDoc(doc, doc.width, doc.height, { noPreview: true });
    const data = PS.readPixels(comp).data;
    let minX = doc.width, minY = doc.height, maxX = -1, maxY = -1;
    for (let y = 0; y < doc.height; y++) {
      for (let x = 0; x < doc.width; x++) {
        if (data[(y * doc.width + x) * 4 + 3] > 8) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) { showToast("没有可裁掉的透明边缘：整张图都是透明的。", 'warn'); return; }
    if (minX === 0 && minY === 0 && maxX === doc.width - 1 && maxY === doc.height - 1) {
      showToast("没有可裁掉的透明边缘：内容已铺满画布。");
      return;
    }
    applyCropRect(doc, minX, minY, maxX - minX + 1, maxY - minY + 1);
  }

  /* ------------------------------------------------------------------ */
  /* Live overlay commit                                                 */
  /* ------------------------------------------------------------------ */

  function commitLiveOverlay(doc, layer, preview, opts) {
    let prev = preview;
    if (doc.selection && doc.selection.mask) {
      prev = PS.cloneCanvas(preview);
      const pctx = prev.getContext('2d');
      pctx.globalCompositeOperation = 'destination-in';
      pctx.drawImage(doc.selection.mask, 0, 0);
      pctx.globalCompositeOperation = 'source-over';
    }
    const out = PS.cloneCanvas(layer.canvas);
    const octx = out.getContext('2d');
    octx.globalAlpha = clamp(opts.opacity == null ? 1 : opts.opacity, 0, 1);
    octx.globalCompositeOperation = opts.erase ? 'destination-out' : 'source-over';
    octx.drawImage(prev, 0, 0);
    octx.globalAlpha = 1;
    octx.globalCompositeOperation = 'source-over';
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Dialogs                                                             */
  /* ------------------------------------------------------------------ */

  function openModal(id) {
    if (state.modal === 'dialog-recovery' && id !== 'dialog-recovery') return false;
    closeMenus();
    closePopovers();
    state.modal = id;
    const el = document.getElementById(id);
    if (el) el.hidden = false;
    return true;
  }

  function closeModal(force) {
    const id = state.modal;
    if (!id) return;
    if (id === 'dialog-recovery' && !force) return;
    if (id === 'dialog-unsaved') state.pendingCloseDocId = null;
    if (id === 'dialog-adjust') {
      const doc = activeDoc();
      if (doc && state.adjustDialog && state.adjustDialog.editLayerId) {
        const layer = doc.layers.find((l) => l.id === state.adjustDialog.editLayerId);
        if (layer && layer.adjustment) layer.adjustment.params = { ...state.adjustDialog.originalParams };
      }
      if (doc) doc.adjustPreview = null;
      state.adjustDialog = null;
      renderCanvas();
    }
    if (id === 'dialog-text') state.textDialog = null;
    if (id === 'dialog-filters' && window.PhotoStudioFiltersUI) window.PhotoStudioFiltersUI.cancel();
    const el = document.getElementById(id);
    if (el) el.hidden = true;
    state.modal = null;
  }

  /* New document */
  function renderPresets() {
    dom.newPresets.innerHTML = PRESETS.map((p, i) => `<button type="button" class="preset-item" data-preset="${i}"><span>${esc(p.name)}</span><small>${p.w} × ${p.h}</small></button>`).join('');
  }

  function syncPresetActive() {
    const w = Number(dom.newWidth.value), h = Number(dom.newHeight.value);
    $$('.preset-item', dom.newPresets).forEach((btn, i) => {
      const p = PRESETS[i];
      btn.classList.toggle('active', p.w === w && p.h === h);
    });
  }

  function openNewDialog() {
    dom.newName.value = `Untitled-${state.nextDocNum}`;
    dom.newWidth.value = '1600';
    dom.newHeight.value = '1000';
    const white = document.querySelector('input[name="new-bg"][value="white"]');
    if (white) white.checked = true;
    syncPresetActive();
    openModal('dialog-new');
    dom.newName.focus();
    dom.newName.select();
  }

  function makeEmptyDoc(name, w, h, bg) {
    const doc = makeDocShell(name, w, h, 300);
    const canvas = PS.createCanvas(w, h);
    if (bg === 'white') {
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
    }
    const layer = createLayer({ name: bg === 'white' ? "背景" : nextName(doc, "图层"), type: 'raster', canvas });
    doc.layers = [layer];
    doc.activeLayerId = layer.id;
    resetHistory(doc, "新建文档");
    return doc;
  }

  function handleNewSubmit(e) {
    if (e) e.preventDefault();
    const w = Math.round(Number(dom.newWidth.value));
    const h = Math.round(Number(dom.newHeight.value));
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1 || w > 8000 || h > 8000) {
      showToast("宽度和高度必须在 1 到 8000 px 之间。", 'warn');
      return;
    }
    const name = (dom.newName.value.trim() || `Untitled-${state.nextDocNum}`).slice(0, 80);
    const bgEl = document.querySelector('input[name="new-bg"]:checked');
    const bg = bgEl ? bgEl.value : 'white';
    state.nextDocNum++;
    const doc = makeEmptyDoc(name, w, h, bg);
    closeModal();
    addDoc(doc);
    showToast(`已创建“${name}” · ${w} × ${h} px · ${bg === 'white' ? "白色" : "透明"}背景`);
  }

  /* Text */
  function openTextDialogNew(x, y) {
    state.textDialog = { mode: 'new', layerId: null, x, y };
    dom.textTitle.textContent = "添加文字";
    dom.textApply.textContent = "添加文字图层";
    dom.textContent.value = '';
    dom.textFont.value = state.options.textFont;
    dom.textSize.value = String(state.options.textSize);
    dom.textBold.classList.toggle('active', Boolean(state.options.textBold));
    dom.textBold.setAttribute('aria-pressed', String(Boolean(state.options.textBold)));
    dom.textItalic.classList.toggle('active', Boolean(state.options.textItalic));
    dom.textItalic.setAttribute('aria-pressed', String(Boolean(state.options.textItalic)));
    dom.textColor.value = state.fg;
    dom.textAlign.value = state.options.textAlign || 'left';
    openModal('dialog-text');
    dom.textContent.focus();
  }

  function openTextDialogForLayer(layer) {
    const doc = activeDoc();
    if (!doc || !layer || !layer.text) return;
    state.textDialog = { mode: 'edit', layerId: layer.id, x: layer.text.x, y: layer.text.y };
    dom.textTitle.textContent = "编辑文字";
    dom.textApply.textContent = "更新文字";
    dom.textContent.value = layer.text.text;
    dom.textFont.value = layer.text.fontFamily;
    dom.textSize.value = String(layer.text.fontSize);
    dom.textBold.classList.toggle('active', Boolean(layer.text.bold));
    dom.textBold.setAttribute('aria-pressed', String(Boolean(layer.text.bold)));
    dom.textItalic.classList.toggle('active', Boolean(layer.text.italic));
    dom.textItalic.setAttribute('aria-pressed', String(Boolean(layer.text.italic)));
    dom.textColor.value = layer.text.color;
    dom.textAlign.value = layer.text.align || 'left';
    openModal('dialog-text');
    dom.textContent.focus();
    dom.textContent.select();
  }

  function handleTextSubmit(e) {
    if (e) e.preventDefault();
    const doc = activeDoc();
    if (!doc || !state.textDialog) return;
    const text = dom.textContent.value;
    if (!text.trim()) {
      showToast("请先输入文字。", 'warn');
      dom.textContent.focus();
      return;
    }
    const fontSize = clamp(Math.round(Number(dom.textSize.value) || 64), 4, 500);
    const textObj = {
      text,
      x: state.textDialog.x,
      y: state.textDialog.y,
      fontFamily: dom.textFont.value,
      fontSize,
      bold: dom.textBold.classList.contains('active'),
      italic: dom.textItalic.classList.contains('active'),
      color: dom.textColor.value,
      align: dom.textAlign.value
    };
    const wasEdit = state.textDialog.mode === 'edit';
    const canvas = PS.createCanvas(doc.width, doc.height);
    PS.renderText(canvas, textObj);
    state.options.textFont = textObj.fontFamily;
    state.options.textSize = textObj.fontSize;
    state.options.textBold = textObj.bold;
    state.options.textItalic = textObj.italic;
    state.options.textAlign = textObj.align;
    state.fg = textObj.color;
    if (wasEdit) {
      const layer = doc.layers.find((l) => l.id === state.textDialog.layerId);
      if (layer) {
        layer.text = textObj;
        layer.canvas = canvas;
        pushHistory("编辑文字");
      }
    } else {
      const layer = createLayer({
        name: text.split('\n')[0].trim().slice(0, 24) || "文字",
        type: 'text',
        canvas,
        text: textObj
      });
      const active = activeLayer(doc);
      const idx = active ? doc.layers.findIndex((l) => l.id === active.id) : doc.layers.length - 1;
      doc.layers.splice(idx + 1, 0, layer);
      doc.activeLayerId = layer.id;
      pushHistory("添加文字");
    }
    state.textDialog = null;
    closeModal();
    renderCanvas();
    renderLayers();
    renderProperties();
    renderOptions();
    updateColorUI();
    showToast(wasEdit ? "文字图层已更新 — 双击缩略图可再次编辑。" : "文字图层已添加 — 双击缩略图可再次编辑。");
  }

  /* Adjustments */
  function openAdjustDialog(type) {
    const doc = activeDoc();
    const def = ADJUSTMENTS[type];
    if (!doc || !def) { showToast("请先打开文档。", 'warn'); return; }
    if (!activeLayer(doc)) { showToast("请先选择图层。", 'warn'); return; }
    const params = {};
    def.fields.forEach((f) => { params[f.key] = f.def; });
    state.adjustDialog = { type, params, scope: 'layer' };
    doc.adjustPreview = { type, params: { ...params }, scope: 'layer', cache: new Map() };
    dom.adjustTitle.textContent = def.title;
    dom.adjustNote.textContent = type === 'blur'
      ? "画布上会实时预览。半径为 0 时不改变像素。取消即可恢复原始状态。"
      : "画布上会实时预览。取消即可恢复原始像素。";
    dom.adjustFields.innerHTML = def.fields.map((f) => `<div class="adj-field">
        <div class="adj-field-head"><label for="adj-${f.key}">${esc(f.label)}</label><div class="adj-value"><input type="number" data-adj-num="${f.key}" min="${f.min}" max="${f.max}" step="${f.step}" value="${f.def}" aria-label="${esc(f.label)} 数值"><span>${esc(f.unit || '')}</span></div></div>
        <input id="adj-${f.key}" type="range" data-adj="${f.key}" min="${f.min}" max="${f.max}" step="${f.step}" value="${f.def}" aria-label="${esc(f.label)}">
      </div>`).join('');
    const scopeLayer = document.querySelector('input[name="adjust-scope"][value="layer"]');
    if (scopeLayer) scopeLayer.checked = true;
    if (dom.adjustAsLayer) { dom.adjustAsLayer.checked = false; dom.adjustAsLayer.disabled = false; if (dom.adjustAsLayer.parentElement) dom.adjustAsLayer.parentElement.style.display = ''; }
    openModal('dialog-adjust');
    renderCanvas();
  }

  function updateAdjustPreview() {
    const doc = activeDoc();
    if (!doc || !state.adjustDialog) return;
    if (state.adjustDialog.editLayerId) {
      const layer = doc.layers.find((l) => l.id === state.adjustDialog.editLayerId);
      if (layer && layer.adjustment) layer.adjustment.params = { ...state.adjustDialog.params };
      renderCanvas(); return;
    }
    if (!doc.adjustPreview) return;
    doc.adjustPreview.params = { ...state.adjustDialog.params };
    doc.adjustPreview.scope = state.adjustDialog.scope;
    renderCanvas();
  }

  function applyAdjust() {
    const doc = activeDoc();
    const ad = state.adjustDialog;
    if (!doc || !ad) return;
    const def = ADJUSTMENTS[ad.type];
    if (ad.editLayerId) {
      const layer = doc.layers.find((l) => l.id === ad.editLayerId);
      if (!layer || !layer.adjustment) { showToast('调整图层不存在。', 'warn'); return; }
      layer.adjustment.params = { ...ad.params };
      state.adjustDialog = null;
      const el = document.getElementById('dialog-adjust'); if (el) el.hidden = true;
      state.modal = null;
      pushHistory('编辑调整图层');
      renderCanvas(); renderLayers(); renderProperties(); updateStatus();
      showToast('调整图层已更新 · 按 ⌘Z 撤销');
      return;
    }
    if (dom.adjustAsLayer && dom.adjustAsLayer.checked) {
      const res = AI_TOOL_HANDLERS.add_adjustment_layer(doc, Object.assign({ type: ad.type }, ad.params));
      if (res.ok === false) { showToast(res.error || '无法创建调整图层。', 'warn'); return; }
      state.adjustDialog = null; doc.adjustPreview = null;
      const el = document.getElementById('dialog-adjust'); if (el) el.hidden = true;
      state.modal = null;
      renderCanvas(); renderLayers(); renderProperties(); updateStatus();
      showToast('已添加非破坏调整图层 · 在属性面板点“编辑调整…”可修改');
      return;
    }
    const targets = ad.scope === 'all' ? doc.layers.slice() : [activeLayer(doc)].filter(Boolean);
    if (!targets.length) { showToast("没有可调整的图层。", 'warn'); return; }
    for (const layer of targets) {
      layer.canvas = PS.applyAdjustment(layer.canvas, ad.type, { ...ad.params });
    }
    doc.adjustPreview = null;
    state.adjustDialog = null;
    const el = document.getElementById('dialog-adjust');
    if (el) el.hidden = true;
    state.modal = null;
    pushHistory(def.title);
    renderCanvas();
    renderLayers();
    renderProperties();
    updateStatus();
    showToast(`已应用${def.title}到 ${targets.length} 个图层 · 按 ⌘Z 撤销`);
  }

  /* Info dialog */
  function openShortcuts() {
    const rows = [
      ["移动工具", 'V'], ["矩形选框", 'M'], ["椭圆选框", 'Shift + M'],
      ["套索", 'L'], ["裁剪", 'C'], ["吸管", 'I'], ["画笔", 'B'], ["橡皮擦", 'E'],
      ["油漆桶", 'G'], ["文字", 'T'], ["矩形 / 椭圆", 'U / Shift + U'], ["抓手 / 平移", 'H / 按住空格'],
      ["缩放", 'Z'], ["撤销 / 重做", '⌘Z / ⇧⌘Z'], ["全选 / 取消选择", '⌘A / ⌘D'], ["反选", '⇧⌘I'],
      ["打开 / 保存", '⌘O / ⌘S'], ["导出 PNG", '⇧⌘E'], ["放大 / 缩小", '+ / −'], ["适合屏幕 / 100%", '0 / 1'],
      ["新建图层 / 复制", '⇧⌘N / ⌘J'], ["应用裁剪", 'Enter'], ["交换 / 默认颜色", 'X / D'], ["画笔大小", '[ / ]']
    ];
    dom.infoTitle.textContent = "键盘快捷键";
    dom.infoBody.innerHTML = `<div class="shortcut-grid">${rows.map(([label, keys]) => `<div class="shortcut-row"><span>${esc(label)}</span><kbd>${esc(keys)}</kbd></div>`).join('')}</div><p class="field-note">Cmd 在 macOS 上是 ⌘（其他平台为 Ctrl）。在输入框或对话框中输入时快捷键不生效。</p>`;
    openModal('dialog-info');
  }

  function openAbout() {
    const version = (window.photoStudio && window.photoStudio.version) || '1.6.0';
    dom.infoTitle.textContent = "关于 PhotoStudio";
    dom.infoBody.innerHTML = `<div class="about-body">
      <p><strong>PhotoStudio ${esc(version)}</strong> — 用 Electron 与原生 HTML、CSS、JavaScript 构建的本地离线图像编辑器。</p>
      <p>所有功能都在本机运行：图层、选区、调整、历史记录、导出与 <code>.pstudio</code> 项目文件。渲染层不发起网络请求，也不加载外部 CDN、字体或脚本 — 本地规则版“文字编辑”从不联网。</p>
      <ul class="about-list">
        <li>演示文档：1600 × 1000 px，内置星云照片，并带一个可编辑的<strong>辉光</strong>图层。</li>
        <li>AI 辅助是本地规则工具的入口（更亮、对比度、黑白、模糊、锐化、反相、暖色），不会调用任何云服务。</li>
        <li>只有当你打开 AI 助手并发送消息时，主进程才会把提示词、当前画布的 JPEG 截图以及你上传的图片/文本经 127.0.0.1 的本地 Magpie 网关发给你选择的模型；模型只能通过 PhotoStudio 自己的工具编辑文档。</li>
        <li>打包版会由主进程检查并下载 GitHub Releases 更新；除 AI 助手和自动更新外，应用不会发送其他数据。</li>
        <li>1.1.0 新增：离线 OCR 识别 / 原位改字 / 隐私打码；本地主体抠图（边界颜色 flood fill）；调整图层、蒙版、图层组；PSD 导入导出；配方与批处理。</li>
        <li>滤镜库：25 种离线滤镜（经典 / 胶片 / 色彩 / 艺术 / 特效），可调强度、实时预览、可撤销，并可存成非破坏的滤镜调整图层；AI 与 MCP 通过 list_filters / apply_filter 调用。</li>
        <li>AI 选最佳照片：一次选 2–30 张同场景照片，本机评分排序，可选 Magpie AI 精排，并支持题材预设、个人风格学习与盲评校准；对应 MCP 工具 <code>photo_pick_best</code>。</li>
        <li>新增：极简 / 全功能界面切换、9 节内置离线摄影教程，以及按所选模型设置思考深度。</li>
        <li>P0/P1/P2 平台能力：可导出的修改证据包、权限模式、隐私元数据体检与安全副本、可观测批量任务、候选/图层评论、学—评—修教程、安全配方与技能包，以及 RAW / PSD / XMP / 本地或兼容生成模型的桥接。当前共 102 个 MCP 工具、51 个内置 AI 工具。</li>
        <li>1.6.0 新增：自动保存与崩溃恢复、<code>.cube</code> LUT 导入与本地滤镜库，以及配方 <code>assert</code> 别名和完整断言报告。</li>
        <li>“演示”菜单项（神经网络滤镜、生成式填充、天空替换、选择并遮住）仍是如实的占位功能，不是模拟 AI。</li>
      </ul>
    </div>`;
    openModal('dialog-info');
  }

  /* ------------------------------------------------------------------ */
  /* Software update (main process does all networking)                  */
  /* ------------------------------------------------------------------ */

  const updaterUi = { state: null, busy: null };

  function updaterBridge() {
    return window.photoStudio && window.photoStudio.updater ? window.photoStudio.updater : null;
  }

  function updaterEventAuto(ev, fallback) {
    if (ev && ev.auto !== undefined) return Boolean(ev.auto);
    if (ev && ev.manual !== undefined) return ev.manual === false;
    return Boolean(fallback);
  }

  function updaterIsAuto(s) {
    return Boolean(s && (s.auto === true || (s.downloaded && s.downloaded.auto === true)));
  }

  function updaterFlowInProgress(s) {
    return Boolean(s && (
      s.status === 'downloading' ||
      s.status === 'downloaded' ||
      s.status === 'installing' ||
      (s.status === 'update-available' && updaterIsAuto(s))
    ));
  }

  function formatBytes(n) {
    const v = Number(n) || 0;
    if (v < 1024) return v + ' B';
    if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
    return (v / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function updaterStatusText(s) {
    if (!s) return '正在读取更新状态…';
    switch (s.status) {
      case 'checking': return '正在检查更新…';
      case 'up-to-date': return `已是最新版本（v${s.currentVersion}）。`;
      case 'update-available': return updaterIsAuto(s) && s.canInstall !== false
        ? `发现新版本 v${s.latestVersion}，正在后台自动下载…`
        : `发现新版本 v${s.latestVersion}，可以下载更新。`;
      case 'skipped': return `已跳过 v${s.latestVersion || s.skippedVersion || ''}。`;
      case 'downloading': return updaterIsAuto(s) ? '正在后台下载更新包…' : '正在下载更新包…';
      case 'downloaded': {
        const version = s.latestVersion || (s.downloaded && s.downloaded.version) || '';
        return updaterIsAuto(s)
          ? `v${version} 已下载并通过校验，是否立即重启并安装？`
          : `v${version} 下载完成，SHA256 校验通过。`;
      }
      case 'checksum-failed': return s.error || '更新包校验失败，已拒绝安装。';
      case 'offline': return s.error || '无法连接更新服务器，请检查网络连接后重试。';
      case 'dev-mode': return s.error || '当前为开发模式，不会自动替换应用。';
      case 'installing': return '正在退出并安装更新…';
      case 'unsupported': return s.error || '当前平台没有可用的更新包。';
      case 'error': return s.error || '检查更新失败。';
      default: return '点击“检查更新”获取最新版本。';
    }
  }

  function renderUpdaterDialog() {
    if (!dom.dialogUpdate) return;
    const s = updaterUi.state;
    dom.updateCurrent.textContent = 'v' + ((s && s.currentVersion) || '—');
    dom.updateLatest.textContent = (s && s.latestVersion) ? 'v' + s.latestVersion : '—';
    dom.updateStatus.textContent = updaterStatusText(s);
    dom.updateStatus.classList.toggle('error', Boolean(s && ['error', 'offline', 'checksum-failed', 'unsupported'].includes(s.status)));
    const progress = s && s.progress;
    const showProgress = Boolean(s && (s.status === 'downloading' || (s.status === 'downloaded' && progress && progress.total > 0)));
    dom.updateProgress.hidden = !showProgress;
    if (showProgress && progress) {
      const pct = Math.max(0, Math.min(100, Number(progress.percent) || 0));
      dom.updateProgressBar.style.width = pct + '%';
      if (dom.updateProgressTrack) dom.updateProgressTrack.setAttribute('aria-valuenow', String(pct));
      dom.updateProgressText.textContent = progress.total > 0
        ? `${formatBytes(progress.received)} / ${formatBytes(progress.total)} · ${pct}%`
        : `${formatBytes(progress.received)} · ${pct}%`;
    }
    const notes = s && s.releaseNotes ? String(s.releaseNotes).trim() : '';
    const showNotes = Boolean(notes && s.latestVersion && s.latestVersion !== s.currentVersion && s.status !== 'up-to-date');
    dom.updateNotesWrap.hidden = !showNotes;
    if (showNotes) dom.updateNotes.textContent = notes.slice(0, 8000);

    const st = s && s.status;
    const auto = updaterIsAuto(s);
    const version = s && (s.latestVersion || (s.downloaded && s.downloaded.version));
    dom.updateSkip.hidden = !(s && s.status === 'update-available' && s.latestVersion);
    dom.updateRelease.hidden = !(s && s.releaseUrl);
    dom.updateCheck.hidden = Boolean(st === 'downloading' || st === 'installing' || (st === 'downloaded' && auto));
    dom.updateCheck.disabled = Boolean(updaterUi.busy === 'check');
    dom.updateDownload.hidden = !(st === 'update-available' && s.asset && s.checksumAvailable !== false);
    dom.updateDownload.disabled = Boolean(updaterUi.busy);
    dom.updateDownload.textContent = (s && s.asset && s.asset.size) ? `下载更新（${formatBytes(s.asset.size)}）` : '下载更新';
    dom.updateInstall.hidden = !(st === 'downloaded' && s.downloaded && s.downloaded.installable !== false);
    dom.updateInstall.disabled = Boolean(updaterUi.busy === 'install');
    dom.updateInstall.textContent = version ? `重启并安装 v${version}` : '立即安装并重启';
    dom.updateLater.textContent = st === 'downloaded' && auto ? '稍后重启' : '稍后';

    let hint = '';
    if (st === 'update-available') {
      if (!s.checksumAvailable) hint = '该发布缺少 SHA256SUMS.txt，无法校验更新包，已禁用自动安装。';
      else if (s.asset && s.asset.installable === false) hint = '该发布只提供 DMG 安装包：下载后请手动拖入“应用程序”安装。';
      else if (s.devMode) hint = '开发模式下可以下载并校验更新包，但不会自动替换应用。';
      else if (s.platform === 'darwin') hint = '下载并通过校验后，应用会退出、替换 .app 并自动重启。';
      else if (s.platform === 'win32') hint = '下载并通过校验后，应用会退出、解压替换并自动重启。';
    } else if (st === 'downloaded' && s.downloaded && s.downloaded.installable === false) {
      hint = 'DMG 安装包已下载并通过校验，请手动打开并拖入“应用程序”安装。';
    } else if (st === 'downloaded' && s.devMode) {
      hint = '开发模式：已下载并通过校验，不会替换当前应用。';
    } else if (st === 'downloaded' && auto) {
      if (s.platform === 'darwin') hint = `点击“重启并安装 v${version}”后，应用会退出、替换 .app 并自动重启。`;
      else if (s.platform === 'win32') hint = `点击“重启并安装 v${version}”后，应用会退出、解压替换并自动重启。`;
      else hint = `点击“重启并安装 v${version}”后，应用会退出并重启。`;
    } else if (st === 'offline') {
      hint = 'PhotoStudio 的其他功能不受影响，可以稍后重试。';
    } else if (st === 'up-to-date') {
      hint = 'PhotoStudio 会在启动后定期检查 GitHub Releases。';
    } else if (st === 'checksum-failed') {
      hint = '为了安全，校验不通过的更新包不会被安装。';
    }
    dom.updateHint.textContent = hint;
  }

  function updaterApplyEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    const base = updaterUi.state || { currentVersion: '—', devMode: false };
    const next = Object.assign({}, base);
    let auto = updaterEventAuto(ev, base.auto);
    let autoError = false;
    switch (ev.type) {
      case 'checking':
        // A manual check already set 'checking' before invoking IPC; ignore late events
        // so they can never regress a completed (offline/error/available) state.
        if (updaterUi.busy === 'check') return;
        next.status = 'checking'; next.error = null; next.auto = auto;
        break;
      case 'update-available':
        auto = updaterEventAuto(ev, next.auto);
        Object.assign(next, {
          status: 'update-available', latestVersion: ev.latestVersion, releaseNotes: ev.releaseNotes,
          releaseUrl: ev.releaseUrl, publishedAt: ev.publishedAt, asset: ev.asset,
          checksumAvailable: ev.checksumAvailable, canInstall: ev.canInstall,
          devMode: ev.devMode !== undefined ? ev.devMode : next.devMode,
          platform: ev.platform || next.platform,
          autoOpenDialog: ev.autoOpenDialog !== undefined ? ev.autoOpenDialog : next.autoOpenDialog,
          auto, error: null, progress: null, downloaded: null
        });
        break;
      case 'up-to-date':
        Object.assign(next, { status: 'up-to-date', latestVersion: ev.latestVersion, auto: false, error: null, progress: null });
        break;
      case 'skipped':
        Object.assign(next, { status: 'skipped', skippedVersion: ev.latestVersion, auto: false, error: null });
        break;
      case 'downloading':
        auto = updaterEventAuto(ev, next.auto);
        Object.assign(next, { status: 'downloading', auto, error: null, downloaded: null, progress: { received: 0, total: (ev.asset && ev.asset.size) || 0, percent: 0 } });
        break;
      case 'progress':
        next.status = 'downloading';
        next.auto = updaterEventAuto(ev, next.auto);
        next.progress = { received: ev.received, total: ev.total, percent: ev.percent };
        break;
      case 'downloaded':
        auto = updaterEventAuto(ev, next.auto);
        Object.assign(next, {
          status: 'downloaded', auto, error: null,
          progress: { received: ev.bytes, total: ev.bytes, percent: 100 },
          downloaded: { fileName: ev.fileName, bytes: ev.bytes, sha256: ev.sha256, version: ev.version, installable: ev.installable !== false, auto }
        });
        break;
      case 'checksum-failed':
        auto = updaterEventAuto(ev, next.auto);
        Object.assign(next, { status: 'checksum-failed', auto, error: ev.error, progress: null });
        autoError = auto;
        break;
      case 'offline':
        auto = updaterEventAuto(ev, next.auto);
        Object.assign(next, { status: 'offline', auto, error: ev.error, progress: null });
        autoError = auto;
        break;
      case 'dev-mode':
        auto = updaterEventAuto(ev, next.auto);
        Object.assign(next, { status: 'dev-mode', auto, error: ev.message, devMode: true });
        break;
      case 'installing':
        auto = updaterEventAuto(ev, next.auto);
        Object.assign(next, { status: 'installing', auto, error: null });
        break;
      case 'error':
        auto = updaterEventAuto(ev, next.auto);
        Object.assign(next, { status: ev.status || 'error', auto, error: ev.error, progress: null });
        autoError = auto;
        break;
      default:
        return;
    }
    updaterUi.state = next;
    if (state.modal === 'dialog-update') renderUpdaterDialog();
    if (ev.type === 'update-available' && auto) {
      if (state.modal !== 'dialog-update') {
        const autoOpen = ev.autoOpenDialog !== undefined ? ev.autoOpenDialog : next.autoOpenDialog;
        const willDownload = next.canInstall !== false && autoOpen !== false;
        showToast(willDownload
          ? `发现新版本 v${ev.latestVersion}，正在后台自动下载…`
          : `发现新版本 v${ev.latestVersion} — 可在“帮助 → 检查更新…”中查看`);
      }
      return;
    }
    if (ev.type === 'downloaded' && auto) {
      if (!state.modal) {
        openUpdateDialog({ autoCheck: false });
      } else if (state.modal !== 'dialog-update') {
        showToast(`v${ev.version || next.latestVersion} 已下载并通过校验，可在“帮助 → 检查更新…”中重启安装`);
      }
      return;
    }
    if (autoError && state.modal !== 'dialog-update') {
      if (state.modal) {
        showToast('自动下载更新失败，可在“帮助 → 检查更新…”中重试', 'error');
      } else {
        openModal('dialog-update');
        renderUpdaterDialog();
        showToast('自动下载更新失败，可在更新窗口中重试。', 'error');
      }
    }
  }

  async function refreshUpdaterState() {
    const bridge = updaterBridge();
    if (!bridge) {
      updaterUi.state = { status: 'error', currentVersion: '—', error: '当前环境不支持自动更新。' };
      renderUpdaterDialog();
      return;
    }
    try {
      const s = await bridge.state();
      updaterUi.state = Object.assign({}, updaterUi.state || {}, s);
    } catch (err) {
      updaterUi.state = Object.assign({}, updaterUi.state || {}, { status: 'error', error: err && err.message ? err.message : String(err) });
    }
    renderUpdaterDialog();
  }

  async function checkForUpdates(opts) {
    const manual = !opts || opts.manual !== false;
    const bridge = updaterBridge();
    if (!bridge) {
      updaterUi.state = { status: 'error', currentVersion: '—', error: '当前环境不支持自动更新。' };
      renderUpdaterDialog();
      return;
    }
    updaterUi.busy = 'check';
    const auto = manual === false;
    updaterUi.state = Object.assign({}, updaterUi.state || {}, { status: 'checking', auto, error: null });
    renderUpdaterDialog();
    try {
      const res = await bridge.check({ manual });
      const resAuto = res && res.auto !== undefined ? Boolean(res.auto) : auto;
      updaterUi.state = Object.assign({}, updaterUi.state || {}, res || {}, { status: (res && res.status) || 'error', auto: resAuto });
    } catch (err) {
      updaterUi.state = Object.assign({}, updaterUi.state || {}, { status: 'error', auto, error: '检查更新失败：' + (err && err.message ? err.message : String(err)) });
    }
    updaterUi.busy = null;
    renderUpdaterDialog();
  }

  async function downloadUpdate() {
    const bridge = updaterBridge();
    if (!bridge || updaterUi.busy) return;
    updaterUi.busy = 'download';
    updaterUi.state = Object.assign({}, updaterUi.state || {}, {
      status: 'downloading', auto: false, error: null, downloaded: null,
      progress: { received: 0, total: (updaterUi.state && updaterUi.state.asset && updaterUi.state.asset.size) || 0, percent: 0 }
    });
    renderUpdaterDialog();
    try {
      const res = await bridge.download();
      if (res && res.ok) {
        updaterUi.state = Object.assign({}, updaterUi.state || {}, res, { status: 'downloaded', auto: res.auto !== undefined ? Boolean(res.auto) : false });
      } else if (res) {
        updaterUi.state = Object.assign({}, updaterUi.state || {}, { status: res.status || 'error', error: res.error || '下载失败。', progress: null });
        showToast(res.error || '下载失败。', 'error');
      }
    } catch (err) {
      updaterUi.state = Object.assign({}, updaterUi.state || {}, { status: 'error', error: '下载失败：' + (err && err.message ? err.message : String(err)), progress: null });
    }
    updaterUi.busy = null;
    renderUpdaterDialog();
  }

  async function installUpdate() {
    const bridge = updaterBridge();
    if (!bridge || updaterUi.busy) return;
    updaterUi.busy = 'install';
    renderUpdaterDialog();
    try {
      const res = await bridge.install();
      if (res && res.devMode) {
        updaterUi.state = Object.assign({}, updaterUi.state || {}, { status: 'dev-mode', devMode: true, error: res.message || '当前为开发模式，不会自动替换应用。' });
        showToast('开发模式：不会自动替换应用。', 'warn');
      } else if (res && res.ok && res.installing) {
        updaterUi.state = Object.assign({}, updaterUi.state || {}, { status: 'installing', error: null });
        showToast('正在退出并安装更新…');
      } else if (res) {
        updaterUi.state = Object.assign({}, updaterUi.state || {}, { status: 'error', error: res.error || '安装失败。' });
        showToast(res.error || '安装失败。', 'error');
      }
    } catch (err) {
      updaterUi.state = Object.assign({}, updaterUi.state || {}, { status: 'error', error: '安装失败：' + (err && err.message ? err.message : String(err)) });
    }
    updaterUi.busy = null;
    renderUpdaterDialog();
  }

  async function skipUpdateVersion() {
    const bridge = updaterBridge();
    const version = updaterUi.state && updaterUi.state.latestVersion;
    if (!bridge || !version) return;
    try { await bridge.skip({ version }); } catch (_) { /* ignore */ }
    updaterUi.state = Object.assign({}, updaterUi.state || {}, { status: 'skipped', skippedVersion: version });
    renderUpdaterDialog();
    showToast(`已跳过 v${version}，有新版本时会再提醒。`);
    closeModal();
  }

  async function openUpdateReleasePage() {
    const bridge = updaterBridge();
    if (!bridge) return;
    try { await bridge.openRelease(); } catch (_) { /* ignore */ }
  }

  async function openUpdateDialog(opts) {
    const options = opts || {};
    renderUpdaterDialog();
    openModal('dialog-update');
    await refreshUpdaterState();
    if (options.autoCheck !== false && !updaterFlowInProgress(updaterUi.state)) {
      await checkForUpdates({ manual: true });
    }
  }

  /* ------------------------------------------------------------------ */
  /* Files: open, save, export, drag & drop                              */
  /* ------------------------------------------------------------------ */

  async function openImageDataUrl(dataUrl, fileName, filePath) {
    const img = await loadImage(dataUrl);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error("图片没有有效像素。");
    const canvas = PS.createCanvas(w, h);
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    const name = String(fileName || "图片").replace(/\.[^.]+$/, '') || "图片";
    const doc = makeDocShell(name, w, h, 72);
    const layer = createLayer({ name: "背景", type: 'image', canvas });
    doc.layers = [layer];
    doc.activeLayerId = layer.id;
    doc.filePath = filePath || null;
    resetHistory(doc, "打开图片");
    addDoc(doc);
    showToast(`已打开“${fileName || name}” · ${w} × ${h} px`);
  }

  function cloneProjectValue(value) {
    return value == null ? null : JSON.parse(JSON.stringify(value));
  }

  function normalizeProjectGroups(rawGroups) {
    const groups = [];
    const seen = new Set();
    for (const raw of (Array.isArray(rawGroups) ? rawGroups : []).slice(0, 500)) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id || seen.has(raw.id)) continue;
      seen.add(raw.id);
      groups.push({
        id: raw.id,
        name: String(raw.name || '组').slice(0, 60),
        visible: raw.visible !== false,
        collapsed: Boolean(raw.collapsed)
      });
    }
    return groups;
  }

  async function decodeProjectCanvas(dataUrl, width, height) {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return null;
    const img = await loadImage(dataUrl);
    const canvas = PS.createCanvas(width, height);
    canvas.getContext('2d').drawImage(img, 0, 0, width, height);
    return canvas;
  }

  async function openProject(json, filePath, fileName, options) {
    const opts = options || {};
    if (!json || json.format !== 'pstudio' || !Array.isArray(json.layers)) {
      throw new Error("不是有效的 PhotoStudio .pstudio 项目。");
    }
    const w = Math.round(Number(json.width)), h = Math.round(Number(json.height));
    if (!(w > 0 && h > 0 && w <= 8000 && h <= 8000)) throw new Error("项目尺寸无效。");
    const groups = normalizeProjectGroups(json.groups);
    const groupIds = new Set(groups.map((group) => group.id));
    const layers = [];
    for (const raw of json.layers) {
      let canvas;
      if (raw.dataUrl) {
        const img = await loadImage(raw.dataUrl);
        canvas = PS.createCanvas(w, h);
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      } else {
        canvas = PS.createCanvas(w, h);
      }
      let mask = null;
      if (raw.maskDataUrl) {
        try { mask = await decodeProjectCanvas(raw.maskDataUrl, w, h); } catch (_) { mask = null; }
      }
      layers.push(createLayer({
        id: raw.id || uid('layer'),
        name: raw.name || "图层",
        type: raw.type || 'raster',
        visible: raw.visible !== false,
        opacity: raw.opacity == null ? 100 : clamp(Number(raw.opacity) || 0, 0, 100),
        blendMode: raw.blendMode || 'normal',
        canvas,
        text: raw.text || null,
        shape: raw.shape || null,
        mask,
        adjustment: cloneProjectValue(raw.adjustment),
        groupId: groupIds.has(raw.groupId) ? raw.groupId : null,
        meta: cloneProjectValue(raw.meta)
      }));
    }
    if (!layers.length) {
      const canvas = PS.createCanvas(w, h);
      layers.push(createLayer({ name: "图层 1", canvas }));
    }
    const name = json.name || String(fileName || "项目").replace(/\.pstudio$/i, '');
    const doc = makeDocShell(name, w, h, json.resolution || 300);
    doc.layers = layers;
    doc.activeLayerId = layers.some((l) => l.id === json.activeLayerId) ? json.activeLayerId : layers[layers.length - 1].id;
    doc.filePath = filePath || null;
    doc.groups = groups;
    doc.nameCounters = json.nameCounters || {};
    doc.psdStructure = Array.isArray(json.psdStructure) ? json.psdStructure : null;
    doc.psdFidelityReport = json.psdFidelityReport || null;
    doc.candidates = Array.isArray(json.candidates) ? JSON.parse(JSON.stringify(json.candidates)) : [];
    doc.comments = Array.isArray(json.comments) ? JSON.parse(JSON.stringify(json.comments)) : [];
    if (json.selection && json.selection.maskDataUrl) {
      try {
        const selectionMask = await decodeProjectCanvas(json.selection.maskDataUrl, w, h);
        const selection = selectionMask ? PS.selectionFromMask(selectionMask) : null;
        if (selection) {
          if (typeof json.selection.kind === 'string') selection.kind = json.selection.kind;
          if (typeof json.selection.d === 'string') selection.d = json.selection.d;
          doc.selection = selection;
        }
      } catch (_) { /* Selection is optional; recover the rest of the document. */ }
    }
    resetHistory(doc, opts.recovered ? "恢复自动暂存" : "打开项目");
    if (opts.recovered) {
      doc.metaDirty = true;
      doc.dirty = true;
    }
    if (!opts.deferAdd) addDoc(doc);
    if (!opts.silent) showToast(`已打开项目“${fileName || name}” · ${w} × ${h} px · ${layers.length} 个图层`);
    return doc;
  }

  async function openFileViaDialog() {
    if (!window.photoStudio) { showToast("原生文件对话框仅在 Electron 应用中可用。", 'warn'); return; }
    const res = await window.photoStudio.openFile();
    if (!res || res.canceled) return;
    if (res.error) { showToast('无法打开文件：' + res.error, 'error'); return; }
    try {
      if (res.kind === 'project') {
        await openProject(JSON.parse(res.text), res.filePath, res.name);
      } else {
        await openImageDataUrl(res.dataUrl, res.name, res.filePath);
      }
    } catch (err) {
      showToast('无法打开文件：' + (err && err.message ? err.message : "未知错误"), 'error');
    }
  }

  function serializeProject(doc) {
    return JSON.stringify({
      format: 'pstudio',
      version: 1,
      app: 'PhotoStudio',
      name: doc.name,
      width: doc.width,
      height: doc.height,
      resolution: doc.resolution || 300,
      activeLayerId: doc.activeLayerId,
      nameCounters: doc.nameCounters || {},
      psdStructure: doc.psdStructure || null,
      psdFidelityReport: doc.psdFidelityReport || null,
      candidates: Array.isArray(doc.candidates) ? doc.candidates : [],
      comments: Array.isArray(doc.comments) ? doc.comments : [],
      groups: cloneProjectValue(doc.groups || []),
      selection: doc.selection && doc.selection.mask ? {
        kind: doc.selection.kind || 'rect',
        d: doc.selection.d || null,
        maskDataUrl: doc.selection.mask.toDataURL('image/png')
      } : null,
      layers: doc.layers.map((l) => ({
        id: l.id,
        name: l.name,
        type: l.type,
        visible: l.visible,
        opacity: l.opacity,
        blendMode: l.blendMode,
        text: l.text || null,
        shape: l.shape || null,
        maskDataUrl: l.mask ? l.mask.toDataURL('image/png') : null,
        adjustment: cloneProjectValue(l.adjustment),
        groupId: l.groupId || null,
        meta: cloneProjectValue(l.meta),
        dataUrl: l.canvas.toDataURL('image/png')
      }))
    });
  }

  async function saveProject(saveAs, targetDoc) {
    const doc = targetDoc || activeDoc();
    if (!doc) { showToast("没有可保存的文档。", 'warn'); return false; }
    if (!window.photoStudio) { showToast("保存项目使用 Electron 文件对话框。", 'warn'); return false; }
    let json;
    try { json = serializeProject(doc); }
    catch (err) { showToast('无法序列化项目：' + (err.message || "未知错误"), 'error'); return false; }
    const res = await window.photoStudio.saveProject({
      json,
      defaultName: safeFileName(doc.name) + '.pstudio',
      filePath: saveAs ? null : (doc.filePath || null)
    });
    if (!res || res.canceled) return false;
    if (res.error) { showToast('无法保存项目：' + res.error, 'error'); return false; }
    doc.filePath = res.filePath;
    doc.savedEntry = doc.history[doc.historyIndex].snapshot;
    doc.metaDirty = false;
    doc.dirty = false;
    renderTabs();
    await flushAutosave();
    showToast(`已保存项目 · ${res.name}`);
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Autosave and crash recovery                                         */
  /* ------------------------------------------------------------------ */

  function autosaveBridge() {
    return window.photoStudio && window.photoStudio.autosave ? window.photoStudio.autosave : null;
  }

  function autosaveDirtyDocs() {
    return state.docs.filter((doc) => doc.dirty);
  }

  function autosaveBuildSession() {
    const dirtyDocs = autosaveDirtyDocs();
    if (!dirtyDocs.length) return null;
    const docs = dirtyDocs.map((doc) => {
      let project;
      try {
        project = JSON.parse(serializeProject(doc));
      } catch (err) {
        throw new Error('无法暂存“' + doc.name + '”：' + (err && err.message ? err.message : String(err)));
      }
      return {
        name: doc.name,
        file_path: doc.filePath || null,
        dirty: true,
        project
      };
    });
    const activeDirtyIndex = dirtyDocs.findIndex((doc) => doc.id === state.activeDocId);
    return {
      schema_version: 1,
      saved_at: new Date().toISOString(),
      active_index: activeDirtyIndex >= 0 ? activeDirtyIndex : 0,
      docs
    };
  }

  function autosaveUpdateDirtyState() {
    const bridge = autosaveBridge();
    if (!autosave.enabled || !bridge || autosave.suspended) return;
    const count = autosaveDirtyDocs().length;
    try {
      bridge.setDirty({ dirty: count > 0, count });
    } catch (_) { /* Main process may be unavailable in a plain browser. */ }
  }

  async function autosaveClear() {
    const bridge = autosaveBridge();
    if (!autosave.enabled || !bridge) return { ok: true, skipped: true };
    try {
      return await bridge.clear();
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  async function flushAutosave() {
    if (!autosave.enabled || autosave.suspended) return { ok: true, skipped: true };
    autosaveUpdateDirtyState();
    if (autosave.timer) {
      clearTimeout(autosave.timer);
      autosave.timer = 0;
    }
    autosave.firstPendingAt = 0;
    if (autosave.inFlight) {
      try { await autosave.inFlight; } catch (_) { /* A fresh write below retries. */ }
    }
    let session;
    try {
      session = autosaveBuildSession();
    } catch (err) {
      const detail = (err && err.message) || String(err);
      if (!autosave.errorShown) {
        autosave.errorShown = true;
        showToast('自动暂存失败：' + detail + '。请先保存项目。', 'error');
      }
      return { ok: false, error: 'AUTOSAVE_SERIALIZE', detail };
    }
    if (!session) {
      const cleared = await autosaveClear();
      if (cleared && cleared.ok !== false) {
        autosave.lastSavedAt = null;
        autosave.errorShown = false;
      }
      return cleared;
    }
    const bridge = autosaveBridge();
    if (!bridge) return { ok: false, error: 'AUTOSAVE_UNAVAILABLE' };
    const pending = bridge.write(session);
    autosave.inFlight = pending;
    try {
      const result = await pending;
      if (result && result.ok !== false) {
        autosave.lastSavedAt = result.saved_at || new Date().toISOString();
        autosave.errorShown = false;
      } else if (!autosave.errorShown) {
        autosave.errorShown = true;
        const tooLarge = result && result.error === 'AUTOSAVE_TOO_LARGE';
        showToast(tooLarge
          ? '未保存内容过大，自动暂存已跳过；请先保存为项目。'
          : '自动暂存失败，请及时保存项目。', 'error');
      }
      return result || { ok: false, error: 'AUTOSAVE_FAILED' };
    } catch (err) {
      const detail = (err && err.message) || String(err);
      if (!autosave.errorShown) {
        autosave.errorShown = true;
        showToast('自动暂存失败，请及时保存项目。', 'error');
      }
      return { ok: false, error: 'AUTOSAVE_FAILED', detail };
    } finally {
      if (autosave.inFlight === pending) autosave.inFlight = null;
    }
  }

  function scheduleAutosave(delay) {
    if (!autosave.enabled || autosave.suspended) return;
    const dirtyCount = autosaveDirtyDocs().length;
    const now = Date.now();
    if (!autosave.firstPendingAt) autosave.firstPendingAt = now;
    autosaveUpdateDirtyState();
    if (autosave.timer) clearTimeout(autosave.timer);
    const maxWait = Math.max(0, 10000 - (now - autosave.firstPendingAt));
    const wait = delay == null ? (dirtyCount ? Math.min(900, maxWait) : 0) : Math.max(0, Number(delay) || 0);
    autosave.timer = setTimeout(() => {
      autosave.timer = 0;
      flushAutosave().catch(() => { /* Errors are surfaced by flushAutosave. */ });
    }, wait);
  }

  function renderRecoveryDialog(session) {
    const when = new Date(session.saved_at);
    const timeLabel = Number.isFinite(when.getTime())
      ? when.toLocaleString('zh-CN', { hour12: false })
      : '未知时间';
    if (dom.recoverySummary) {
      dom.recoverySummary.textContent = '发现上次会话中 ' + session.docs.length + ' 个未保存的文档（自动暂存于 ' + timeLabel + '）。';
    }
    if (dom.recoveryList) {
      dom.recoveryList.innerHTML = session.docs.map((doc) => {
        const target = doc.file_path ? ('<span class="muted">' + esc(doc.file_path) + '</span>') : '<span class="muted">尚未保存为项目</span>';
        return '<li><strong>' + esc(doc.name) + '</strong>' + target + '</li>';
      }).join('');
    }
    openModal('dialog-recovery');
  }

  async function restoreAutosaveSession() {
    const session = autosave.pendingSession;
    if (!session || autosave.restoring) return;
    autosave.restoring = true;
    const prepared = [];
    let failed = 0;
    try {
      for (const saved of session.docs) {
        try {
          const doc = await openProject(saved.project, saved.file_path || null, saved.name, { silent: true, recovered: true, deferAdd: true });
          if (doc) prepared.push(doc);
          else failed++;
        } catch (_) {
          failed++;
        }
      }
      if (failed || prepared.length !== session.docs.length) {
        autosave.pendingSession = session;
        autosave.suspended = true;
        renderRecoveryDialog(session);
        showToast('自动恢复失败：' + (failed || session.docs.length - prepared.length) + ' 个文档无法读取；暂存已保留，可重试或丢弃。', 'error');
        return;
      }
      closeModal(true);
      autosave.pendingSession = null;
      if (state.docs.every((doc) => !doc.dirty && !doc.filePath)) {
        state.docs = [];
        state.activeDocId = null;
      }
      const restored = [];
      for (const doc of prepared) {
        addDoc(doc);
        restored.push(doc);
      }
      autosave.suspended = false;
      const activeIndex = Math.max(0, Math.min(restored.length - 1, Number(session.active_index) || 0));
      activateDoc(restored[activeIndex].id);
      autosaveUpdateDirtyState();
      scheduleAutosave(0);
      showToast('已恢复 ' + restored.length + ' 个未保存文档');
    } finally {
      autosave.restoring = false;
    }
  }

  async function discardAutosaveSession() {
    if (autosave.restoring) return;
    const cleared = await autosaveClear();
    if (!cleared || cleared.ok === false) {
      showToast('无法丢弃自动暂存：' + ((cleared && cleared.error) || '未知错误'), 'error');
      return;
    }
    closeModal(true);
    autosave.pendingSession = null;
    autosave.suspended = false;
    autosaveUpdateDirtyState();
    showToast('已丢弃自动恢复内容。');
  }

  async function autosaveInit() {
    const bridge = autosaveBridge();
    if (!bridge) {
      autosave.enabled = false;
      autosave.suspended = false;
      return;
    }
    autosave.suspended = true;
    let loaded;
    try {
      loaded = await bridge.load();
    } catch (err) {
      autosave.enabled = false;
      autosave.suspended = false;
      return;
    }
    if (!loaded || loaded.enabled === false) {
      autosave.enabled = false;
      autosave.suspended = false;
      return;
    }
    autosave.enabled = true;
    if (loaded.ok === false) {
      autosave.suspended = false;
      if (loaded.corrupt) showToast('自动暂存文件已损坏，已忽略。', 'warn');
      return;
    }
    if (loaded.session && Array.isArray(loaded.session.docs) && loaded.session.docs.length) {
      autosave.pendingSession = loaded.session;
      renderRecoveryDialog(loaded.session);
      autosave.suspended = true;
      return;
    }
    autosave.suspended = false;
    if (autosaveDirtyDocs().length) scheduleAutosave(0);
  }

  async function exportImage(format) {
    const doc = activeDoc();
    if (!doc) { showToast("没有可导出的文档。", 'warn'); return; }
    if (!window.photoStudio) { showToast("导出使用 Electron 文件对话框。", 'warn'); return; }
    let dataUrl;
    try {
      const merged = composeDoc(doc, doc.width, doc.height, { noPreview: true });
      if (format === 'jpeg') {
        const flat = PS.createCanvas(doc.width, doc.height);
        const fctx = flat.getContext('2d');
        fctx.fillStyle = '#ffffff';
        fctx.fillRect(0, 0, doc.width, doc.height);
        fctx.drawImage(merged, 0, 0);
        dataUrl = flat.toDataURL('image/jpeg', 0.92);
      } else {
        dataUrl = merged.toDataURL('image/png');
      }
    } catch (err) {
      showToast('无法生成导出图：' + (err.message || "未知错误"), 'error');
      return;
    }
    const ext = format === 'jpeg' ? 'jpg' : 'png';
    const res = await window.photoStudio.exportImage({ dataUrl, format, defaultName: safeFileName(doc.name) + '.' + ext });
    if (!res || res.canceled) return;
    if (res.error) { showToast('无法导出：' + res.error, 'error'); return; }
    showToast(`已导出 ${format === 'jpeg' ? 'JPG' : 'PNG'} · ${res.name}（已合并可见图层）`);
  }

  async function handleDroppedFile(file) {
    if (!file) return;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    try {
      if (ext === 'pstudio') {
        const text = await file.text();
        await openProject(JSON.parse(text), null, file.name);
      } else if (['png', 'jpg', 'jpeg', 'webp'].includes(ext) || /^image\/(png|jpeg|webp)$/.test(file.type)) {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error("无法读取拖入的文件。"));
          reader.readAsDataURL(file);
        });
        await openImageDataUrl(dataUrl, file.name, null);
      } else {
        showToast("不支持的文件。请拖入 PNG、JPG、WebP 图片或 .pstudio 项目。", 'warn');
      }
    } catch (err) {
      showToast('无法打开拖入的文件：' + (err && err.message ? err.message : "未知错误"), 'error');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Local prompt rules                                                  */
  /* ------------------------------------------------------------------ */

  function parseLocalPrompt(text) {
    let t = String(text || '').toLowerCase().trim();
    if (!t) return null;
    if (/[\u4e00-\u9fff]/.test(t)) {
      t = t.replace(/撤销|重置|还原|恢复原图|原图/g, ' undo ')
        .replace(/降低对比|减少对比|低对比|对比度低/g, ' less contrast ')
        .replace(/增加对比|增强对比|高对比|对比度|对比/g, ' contrast ')
        .replace(/更亮|亮一点|变亮|提亮/g, ' brighter ')
        .replace(/更暗|暗一点|变暗|压暗/g, ' darker ')
        .replace(/黑白|灰度|去色/g, ' grayscale ')
        .replace(/鲜艳|高饱和|更饱和|饱和/g, ' saturated ')
        .replace(/褪色|复古|做旧/g, ' vintage ')
        .replace(/模糊|柔化/g, ' blur ')
        .replace(/锐化|清晰/g, ' sharpen ')
        .replace(/反相|负片/g, ' invert ')
        .replace(/暖色|暖一点|暖/g, ' warm ')
        .replace(/冷色|冷一点|冷/g, ' cool ')
        .replace(/(\d+(?:\.\d+)?)\s*像素/g, '$1 px');
    }
    if (/\b(undo|reset|revert|original)\b/.test(t) && t.split(/\s+/).length <= 3) return { undo: true, label: "撤销" };
    const ops = [];
    const labels = [];
    const firstNum = (re, def) => { const m = t.match(re); return m ? Number(m[1]) : def; };
    const has = (re) => re.test(t);

    if (has(/\b(blur|blurry|soften|soft)\b/)) {
      const r = clamp(firstNum(/(\d+(?:\.\d+)?)\s*(?:px)?/, 5), 0.5, 60);
      ops.push({ type: 'blur', radius: r });
      labels.push(`高斯模糊 ${r}px`);
    }
    if (has(/\b(grayscale|greyscale|black\s*(and|&)\s*white|b\s*&\s*w|monochrome|desaturate)\b/)) {
      ops.push({ type: 'desaturate', amount: 100 });
      labels.push("黑白");
    } else if (has(/\b(vivid|vibrant|punchy|pop)\b/)) {
      ops.push({ type: 'hue-saturation', hue: 0, saturation: 28, lightness: 0 });
      ops.push({ type: 'brightness-contrast', brightness: 2, contrast: 18 });
      labels.push("饱和度 +28", "对比度 +18");
    } else if (has(/\b(vintage|faded|fade|retro)\b/)) {
      ops.push({ type: 'hue-saturation', hue: 0, saturation: -28, lightness: 0 });
      ops.push({ type: 'brightness-contrast', brightness: 8, contrast: -16 });
      ops.push({ type: 'temperature', warmth: 14 });
      labels.push("褪色");
    } else if (has(/\b(less saturated|muted|mute|desaturate a bit)\b/)) {
      ops.push({ type: 'hue-saturation', hue: 0, saturation: -35, lightness: 0 });
      labels.push("饱和度 −35");
    } else if (has(/\b(saturate|saturated|more color|vibrance|colorful)\b/)) {
      ops.push({ type: 'hue-saturation', hue: 0, saturation: 35, lightness: 0 });
      labels.push("饱和度 +35");
    }
    if (has(/\b(brighter|brighten|lighten|more light)\b/)) {
      ops.push({ type: 'brightness-contrast', brightness: 25, contrast: 0 });
      labels.push("亮度 +25");
    } else if (has(/\b(darker|darken|dim|less bright)\b/)) {
      ops.push({ type: 'brightness-contrast', brightness: -25, contrast: 0 });
      labels.push("亮度 −25");
    }
    if (has(/\b(less contrast|lower contrast|reduce contrast|decrease contrast|flatter)\b/)) {
      ops.push({ type: 'brightness-contrast', brightness: 0, contrast: -25 });
      labels.push("对比度 −25");
    } else if (has(/\b(more contrast|increase contrast|boost contrast|contrast|punch)\b/) && !labels.some((l) => l.startsWith("对比度"))) {
      ops.push({ type: 'brightness-contrast', brightness: 0, contrast: 30 });
      labels.push("对比度 +30");
    }
    if (has(/\b(warm|warmer|sunny|golden|sunset)\b/)) {
      ops.push({ type: 'temperature', warmth: 35 });
      labels.push("暖色 +35");
    } else if (has(/\b(cool|cooler|colder|blue tone|icy)\b/)) {
      ops.push({ type: 'temperature', warmth: -35 });
      labels.push("冷色 −35");
    }
    if (has(/\b(sharpen|sharper|crisp|detail)\b/)) {
      ops.push({ type: 'sharpen', amount: 85 });
      labels.push("锐化 85%");
    }
    if (has(/\b(invert|negative)\b/)) {
      ops.push({ type: 'invert', amount: 100 });
      labels.push("反相");
    }
    if (!ops.length) return null;
    return { ops, label: labels.join(', ') };
  }

  function applyPrompt(text) {
    const doc = activeDoc();
    const layer = activeLayer(doc);
    if (!doc || !layer) { showToast("请先打开文档。", 'warn'); return; }
    const parsed = parseLocalPrompt(text);
    if (!parsed) {
      showToast("仅使用本地规则，不会联网。试试“更亮”“对比度”“黑白”“模糊 6”“锐化”“反相”或“暖色”；需要模型编辑时请用 AI 助手。", 'warn');
      return;
    }
    if (parsed.undo) {
      closePopovers();
      undo();
      showToast("已在本机撤销上一次编辑。");
      return;
    }
    layer.canvas = PS.applyOps(layer.canvas, parsed.ops);
    pushHistory(`文字指令：${parsed.label}`.slice(0, 52));
    closePopovers();
    renderCanvas();
    renderLayers();
    renderProperties();
    showToast(`已在本机应用“${layer.name}”：${parsed.label}`);
  }

  /* ------------------------------------------------------------------ */
  /* Commands                                                            */
  /* ------------------------------------------------------------------ */

  function isCommandEnabled(cmd) {
    const doc = activeDoc();
    if (cmd === 'new-document' || cmd === 'open-image' || cmd === 'shortcuts' || cmd === 'about' || cmd === 'toggle-panels' || cmd === 'mcp-dialog' || cmd === 'templates-dialog' || cmd === 'best-photo-dialog' || cmd === 'check-updates' || cmd === 'tutorials-dialog' || cmd === 'layout-minimal' || cmd === 'layout-full') return true;
    if (!doc) return false;
    if (cmd === 'undo') return doc.historyIndex > 0;
    if (cmd === 'redo') return doc.historyIndex < doc.history.length - 1;
    if (cmd === 'deselect' || cmd === 'invert-selection' || cmd === 'clear-selection' || cmd === 'crop-to-selection') return Boolean(doc.selection);
    if (cmd === 'delete-layer' || cmd === 'duplicate-layer' || cmd === 'rename-layer') return Boolean(activeLayer(doc));
    return true;
  }

  function dispatchCommand(cmd, payload) {
    if (state.modal === 'dialog-recovery') {
      showToast('请先恢复或丢弃自动暂存内容。', 'warn');
      return;
    }
    const now = performance.now();
    if (DEDUPE_COMMANDS.has(cmd) && state.lastCommand === cmd && now - state.lastCommandTime < 90) return;
    state.lastCommand = cmd;
    state.lastCommandTime = now;

    if (ADJUST_CMD[cmd]) { openAdjustDialog(ADJUST_CMD[cmd]); return; }
    if (cmd.startsWith('demo-')) {
      const names = {
        'demo-select-mask': "选择并遮住",
        'demo-neural-filters': "神经网络滤镜",
        'demo-generative-fill': "生成式填充",
        'demo-sky-replacement': "天空替换"
      };
      showToast(`${names[cmd] || '此功能'}是演示占位 — PhotoStudio 在本机运行，不会联网。`, 'warn');
      return;
    }
    switch (cmd) {
      case 'new-document': openNewDialog(); break;
      case 'open-image': openFileViaDialog(); break;
      case 'save-project': saveProject(false); break;
      case 'save-project-as': saveProject(true); break;
      case 'export-png': exportImage('png'); break;
      case 'export-jpg': exportImage('jpeg'); break;
      case 'close-document': if (state.activeDocId) requestCloseDoc(state.activeDocId); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'select-all': selectAll(); break;
      case 'deselect': deselect(); break;
      case 'invert-selection': invertSelection(); break;
      case 'clear-selection': clearSelectionPixels(); break;
      case 'new-layer': addLayer(); break;
      case 'duplicate-layer': duplicateLayer(); break;
      case 'delete-layer': deleteLayer(); break;
      case 'layer-up': moveLayer(1); break;
      case 'layer-down': moveLayer(-1); break;
      case 'rename-layer': {
        const doc = activeDoc();
        if (!doc || !activeLayer(doc)) { showToast("没有可重命名的图层。", 'warn'); break; }
        if (state.compact && state.compactPanel !== 'layers') openCompactPanel('layers');
        renderLayers();
        setTimeout(() => startRename(doc.activeLayerId), 30);
        break;
      }
      case 'view-fit': viewFit(); break;
      case 'view-100': viewActual(); break;
      case 'zoom-in': zoomIn(); break;
      case 'zoom-out': zoomOut(); break;
      case 'toggle-panels': togglePanels(); break;
      case 'crop-apply': applyCrop(); break;
      case 'crop-cancel': cancelCrop(); break;
      case 'crop-to-selection': cropToSelection(); break;
      case 'trim-transparent': trimTransparent(); break;
      case 'shortcuts': openShortcuts(); break;
      case 'about': openAbout(); break;
      case 'tutorials-dialog':
        if (window.PhotoStudioTutorialsUI) window.PhotoStudioTutorialsUI.open();
        else showToast("摄影教程模块未加载。", 'warn');
        break;
      case 'layout-minimal':
        if (window.PhotoStudioWorkspaceUI) window.PhotoStudioWorkspaceUI.setStyle('minimal');
        else showToast("界面风格模块未加载。", 'warn');
        break;
      case 'layout-full':
        if (window.PhotoStudioWorkspaceUI) window.PhotoStudioWorkspaceUI.setStyle('full');
        else showToast("界面风格模块未加载。", 'warn');
        break;
      case 'check-updates': openUpdateDialog(); break;
      case 'prompt-edit': togglePopover('prompt'); break;
      case 'adjust-colors': openAdjustDialog('brightness-contrast'); break;
      case 'remove-bg': runRemoveBackground(); break;
      case 'privacy-redact': runPrivacyRedact(); break;
      case 'ocr-dialog': openOcrDialog(); break;
      case 'smart-text-dialog': openOcrDialog({ smart: true }); break;
      case 'mcp-dialog': openMcpDialog(); break;
      case 'templates-dialog': openTemplatesDialog(); break;
      case 'filter-gallery':
        if (window.PhotoStudioFiltersUI) window.PhotoStudioFiltersUI.open();
        else showToast("滤镜模块未加载。", 'warn');
        break;
      case 'best-photo-dialog': openBestPhotoDialog(); break;
      case 'add-mask': addMaskFromSelection(); break;
      case 'new-group': createGroupFromActive(); break;
      case 'more': togglePopover('more'); break;
      case 'ai-toggle': toggleAiPanel(); break;
      case 'ai-new-chat': aiNewChat(); break;
      default: break;
    }
  }

  function togglePanels() {
    state.panelsHidden = !state.panelsHidden;
    dom.workspace.classList.toggle('panels-hidden', state.panelsHidden);
    if (state.panelsHidden && state.compact) closeCompactDrawer();
    requestAnimationFrame(() => {
      const doc = activeDoc();
      if (doc && doc.fitMode) { fitViewToDoc(doc); renderCanvas(); updateStatus(); }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Menus, popovers, compact drawer                                     */
  /* ------------------------------------------------------------------ */

  function openMenu(name) {
    state.openMenu = name;
    const items = MENUS[name] || [];
    dom.menuDropdown.innerHTML = items.map((it) => {
      if (it === 'sep') return '<div class="menu-sep" role="separator"></div>';
      const disabled = !isCommandEnabled(it.cmd);
      const right = it.note ? `<span class="menu-note">${esc(it.note)}</span>` : (it.shortcut ? `<span class="shortcut">${esc(it.shortcut)}</span>` : '');
      return `<button type="button" class="menu-item" role="menuitem" data-menu-cmd="${it.cmd}" ${disabled ? 'disabled' : ''}><span>${esc(it.label)}</span>${right}</button>`;
    }).join('');
    dom.menuDropdown.hidden = false;
    dom.menuTriggers.forEach((b) => b.setAttribute('aria-expanded', String(b.dataset.menu === name)));
  }

  function closeMenus() {
    if (!state.openMenu) return;
    state.openMenu = null;
    dom.menuDropdown.hidden = true;
    dom.menuTriggers.forEach((b) => b.setAttribute('aria-expanded', 'false'));
  }

  function togglePopover(name) {
    if (state.popover === name) { closePopovers(); return; }
    closePopovers();
    closeMenus();
    state.popover = name;
    if (name === 'prompt') {
      dom.promptPopover.hidden = false;
      dom.promptInput.value = '';
      dom.promptInput.focus();
    } else if (name === 'more') {
      dom.morePopover.innerHTML = MORE_ITEMS.map((it) => {
        if (it === 'sep') return '<div class="menu-sep" role="separator"></div>';
        const right = it.note ? `<span class="menu-note">${esc(it.note)}</span>` : (it.shortcut ? `<span class="shortcut">${esc(it.shortcut)}</span>` : '');
        return `<button type="button" class="menu-item" role="menuitem" data-more-cmd="${it.cmd}"><span>${esc(it.label)}</span>${right}</button>`;
      }).join('');
      dom.morePopover.hidden = false;
    }
    updateQuickAria();
  }

  function closePopovers() {
    if (!state.popover) return;
    state.popover = null;
    dom.promptPopover.hidden = true;
    dom.morePopover.hidden = true;
    updateQuickAria();
  }

  function updateQuickAria() {
    const promptBtn = dom.quickActions.querySelector('[data-action="prompt-edit"]');
    const moreBtn = dom.quickActions.querySelector('[data-action="more"]');
    if (promptBtn) promptBtn.setAttribute('aria-expanded', String(state.popover === 'prompt'));
    if (moreBtn) moreBtn.setAttribute('aria-expanded', String(state.popover === 'more'));
  }

  function updateCompactUI() {
    const compact = state.compact;
    $$('.rail-item', dom.compactRail).forEach((b) => {
      const on = compact && (state.compactPanel === b.dataset.panel || (b.dataset.panel === 'agent' && state.ai.open));
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    $$('.panel-section', dom.panelStack).forEach((sec) => {
      const on = compact && state.compactPanel === sec.dataset.panel;
      sec.classList.toggle('compact-visible', on);
    });
    dom.rightPanel.classList.toggle('drawer-open', compact && Boolean(state.compactPanel || state.ai.open));
  }

  function openCompactPanel(name) {
    if (!state.compact) return;
    if (name === 'agent') { setAiPanelOpen(!state.ai.open); return; }
    if (state.ai.open) setAiPanelOpen(false);
    if (state.compactPanel === name) { closeCompactDrawer(); return; }
    state.compactPanel = name;
    updateCompactUI();
    if (name === 'layers') renderLayers();
    if (name === 'history') renderHistory();
    if (name === 'properties') renderProperties();
    if (name === 'color') updateColorUI();
  }

  function closeCompactDrawer() {
    if (state.compactPanel === 'agent' || state.ai.open) { setAiPanelOpen(false); return; }
    if (!state.compactPanel) return;
    state.compactPanel = null;
    updateCompactUI();
  }

  function setupCompactMode() {
    const mq = window.matchMedia(COMPACT_QUERY);
    const apply = () => {
      const compact = mq.matches;
      if (compact === state.compact) return;
      state.compact = compact;
      if (!compact) state.compactPanel = null;
      else if (state.ai.open) state.compactPanel = 'agent';
      updateCompactUI();
      const doc = activeDoc();
      if (doc && doc.fitMode) {
        fitViewToDoc(doc);
        renderCanvas();
        updateStatus();
        renderTabs();
      }
    };
    if (mq.addEventListener) mq.addEventListener('change', apply);
    else if (mq.addListener) mq.addListener(apply);
    state.compact = mq.matches;
    if (!state.compact) state.compactPanel = null;
    else if (state.ai.open) state.compactPanel = 'agent';
    updateCompactUI();
  }

  /* ------------------------------------------------------------------ */
  /* Pointer tools                                                       */
  /* ------------------------------------------------------------------ */

  let lastCursorEvent = null;

  function eventDocPoint(e, doc, clampToDoc) {
    const rect = dom.canvas.getBoundingClientRect();
    let x = rect.width ? (e.clientX - rect.left) * (doc.width / rect.width) : 0;
    let y = rect.height ? (e.clientY - rect.top) * (doc.height / rect.height) : 0;
    if (clampToDoc) {
      x = clamp(x, 0, doc.width);
      y = clamp(y, 0, doc.height);
    }
    return { x, y };
  }

  function isInsideDoc(p, doc) {
    return p.x >= 0 && p.y >= 0 && p.x < doc.width && p.y < doc.height;
  }

  function hideBrushCursor() {
    if (dom.brushCursor) dom.brushCursor.hidden = true;
  }

  function updateBrushCursorFromLast() {
    if (lastCursorEvent) updateBrushCursor(lastCursorEvent);
  }

  function updateBrushCursor(e) {
    const doc = activeDoc();
    const isBrushTool = state.tool === 'brush' || state.tool === 'eraser';
    if (!doc || !isBrushTool || state.spaceDown || state.drag || state.modal) { hideBrushCursor(); return; }
    if (e.target && e.target.closest && e.target.closest('#quick-actions, .popover, #empty-state')) { hideBrushCursor(); return; }
    const vpRect = dom.viewport.getBoundingClientRect();
    const raw = state.tool === 'brush' ? state.options.brushSize : state.options.eraserSize;
    const px = clamp(raw * doc.zoom, 4, 520);
    dom.brushCursor.style.width = px + 'px';
    dom.brushCursor.style.height = px + 'px';
    dom.brushCursor.style.left = (e.clientX - vpRect.left) + 'px';
    dom.brushCursor.style.top = (e.clientY - vpRect.top) + 'px';
    dom.brushCursor.hidden = false;
  }

  function capturePointer(pointerId) {
    try { dom.viewport.setPointerCapture(pointerId); } catch (_) { /* ignore */ }
  }

  function releasePointer(pointerId) {
    try { if (dom.viewport.hasPointerCapture(pointerId)) dom.viewport.releasePointerCapture(pointerId); } catch (_) { /* ignore */ }
  }

  function onViewportPointerDown(e) {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.target.closest('#quick-actions, .popover, #empty-state')) return;
    if (state.modal) return;
    if (state.popover) closePopovers();
    if (state.openMenu) closeMenus();
    const doc = activeDoc();
    if (!doc) return;

    const wantsPan = e.button === 1 || state.spaceDown || state.tool === 'hand';
    if (wantsPan) {
      e.preventDefault();
      state.drag = { kind: 'pan', pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, panX: doc.panX, panY: doc.panY };
      dom.viewport.classList.add('panning');
      capturePointer(e.pointerId);
      hideBrushCursor();
      return;
    }

    const p = eventDocPoint(e, doc, false);
    const inside = isInsideDoc(p, doc);

    if (state.tool === 'zoom') {
      e.preventDefault();
      const factor = e.altKey ? 1 / 1.5 : 1.5;
      zoomTo(doc.zoom * factor, e.clientX, e.clientY);
      return;
    }
    if (!inside) return;
    const layer = activeLayer(doc);
    e.preventDefault();
    hideBrushCursor();

    switch (state.tool) {
      case 'move': {
        if (!layer) return;
        state.drag = { kind: 'move', pointerId: e.pointerId, layerId: layer.id, start: p, base: layer.canvas, moved: false, dx: 0, dy: 0 };
        capturePointer(e.pointerId);
        break;
      }
      case 'marquee-rect':
      case 'marquee-ellipse': {
        const shapeKind = state.tool === 'marquee-rect' ? 'rect' : 'ellipse';
        state.drag = { kind: 'marquee', pointerId: e.pointerId, shapeKind, start: { x: clamp(p.x, 0, doc.width), y: clamp(p.y, 0, doc.height) } };
        state.marqueeDraft = { kind: shapeKind, x: state.drag.start.x, y: state.drag.start.y, w: 0, h: 0 };
        capturePointer(e.pointerId);
        updateSelectionOverlay(doc);
        break;
      }
      case 'lasso': {
        const start = { x: clamp(p.x, 0, doc.width), y: clamp(p.y, 0, doc.height) };
        state.drag = { kind: 'lasso', pointerId: e.pointerId, points: [[start.x, start.y]] };
        state.marqueeDraft = { kind: 'poly', points: state.drag.points };
        capturePointer(e.pointerId);
        updateSelectionOverlay(doc);
        break;
      }
      case 'crop': {
        const start = { x: clamp(p.x, 0, doc.width), y: clamp(p.y, 0, doc.height) };
        state.drag = { kind: 'crop', pointerId: e.pointerId, start };
        state.cropDraft = { x: start.x, y: start.y, w: 0, h: 0 };
        capturePointer(e.pointerId);
        updateCropOverlay(doc);
        updateCropButtons();
        break;
      }
      case 'eyedropper': {
        sampleColorAt(doc, p);
        break;
      }
      case 'bucket': {
        if (!layer) return;
        const res = PS.floodFill(layer.canvas, Math.floor(p.x), Math.floor(p.y), {
          tolerance: state.options.bucketTolerance,
          color: state.fg,
          opacity: state.options.bucketOpacity,
          contiguous: state.options.bucketContiguous,
          mask: doc.selection ? doc.selection.mask : null
        });
        if (!res.filled) {
          showToast("没有填充到像素 — 请点击选区内，或提高容差。", 'warn');
          break;
        }
        layer.canvas = res.canvas;
        pushHistory("油漆桶");
        renderCanvas();
        renderLayers();
        renderProperties();
        break;
      }
      case 'brush':
      case 'eraser': {
        if (!layer) return;
        const isEraser = state.tool === 'eraser';
        const size = isEraser ? state.options.eraserSize : state.options.brushSize;
        const hardness = (isEraser ? state.options.eraserHardness : state.options.brushHardness) / 100;
        const opacity = (isEraser ? state.options.eraserOpacity : state.options.brushOpacity) / 100;
        const color = isEraser ? '#000000' : state.fg;
        const preview = PS.createCanvas(doc.width, doc.height);
        const pctx = preview.getContext('2d');
        PS.drawDab(pctx, p.x, p.y, size, hardness, color);
        state.live = { layerId: layer.id, preview, erase: isEraser, opacity, version: 1, _cache: null };
        state.drag = {
          kind: 'paint', pointerId: e.pointerId, layerId: layer.id, last: { x: p.x, y: p.y },
          size, hardness, color, spacing: Math.max(1, size * 0.16), erase: isEraser
        };
        capturePointer(e.pointerId);
        scheduleCanvasRender();
        break;
      }
      case 'text': {
        const hit = findTextLayerAt(doc, p);
        if (hit) openTextDialogForLayer(hit);
        else openTextDialogNew(Math.round(p.x), Math.round(p.y));
        break;
      }
      case 'shape-rect':
      case 'shape-ellipse': {
        const shapeKind = state.tool === 'shape-rect' ? 'rect' : 'ellipse';
        const start = { x: clamp(p.x, 0, doc.width), y: clamp(p.y, 0, doc.height) };
        state.drag = { kind: 'shape', pointerId: e.pointerId, shapeKind, start };
        state.shapeDraft = { kind: shapeKind, x: start.x, y: start.y, w: 0, h: 0 };
        capturePointer(e.pointerId);
        scheduleCanvasRender();
        break;
      }
      default:
        break;
    }
  }

  function findTextLayerAt(doc, p) {
    for (let i = doc.layers.length - 1; i >= 0; i--) {
      const l = doc.layers[i];
      if (l.type !== 'text' || !l.text || !l.visible) continue;
      const b = PS.textBounds(l.text);
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return l;
    }
    return null;
  }

  function sampleColorAt(doc, p) {
    const comp = composeDoc(doc, doc.width, doc.height, { noPreview: true });
    const cctx = comp.getContext('2d');
    const n = state.options.sampleSize === '5x5' ? 5 : state.options.sampleSize === '3x3' ? 3 : 1;
    const cx = clamp(Math.floor(p.x), 0, doc.width - 1);
    const cy = clamp(Math.floor(p.y), 0, doc.height - 1);
    const half = Math.floor(n / 2);
    const x0 = clamp(cx - half, 0, doc.width - 1);
    const y0 = clamp(cy - half, 0, doc.height - 1);
    const x1 = clamp(cx + half, 0, doc.width - 1);
    const y1 = clamp(cy + half, 0, doc.height - 1);
    const data = PS.readPixels(comp).data;
    let r = 0, g = 0, b = 0, total = 0;
    for (let yy = y0; yy <= y1; yy++) {
      for (let xx = x0; xx <= x1; xx++) {
        const i = (yy * doc.width + xx) * 4;
        const a = data[i + 3] / 255;
        if (a <= 0) continue;
        r += data[i] * a; g += data[i + 1] * a; b += data[i + 2] * a; total += a;
      }
    }
    if (total <= 0) { showToast("这些像素是透明的。", 'warn'); return; }
    const hex = PS.rgbToHex(r / total, g / total, b / total);
    setColor('fg', hex);
    showToast(`已拾取 ${hex} 作为前景色`);
  }

  function onViewportPointerMove(e) {
    lastCursorEvent = e;
    if (!state.drag) {
      updateBrushCursor(e);
      return;
    }
    const doc = activeDoc();
    if (!doc) return;
    const drag = state.drag;
    const p = eventDocPoint(e, doc, false);

    if (drag.kind === 'pan') {
      doc.panX = drag.panX + (e.clientX - drag.startX);
      doc.panY = drag.panY + (e.clientY - drag.startY);
      doc.fitMode = false;
      applyStageTransform(doc);
      return;
    }

    switch (drag.kind) {
      case 'move': {
        const dx = Math.round(p.x - drag.start.x);
        const dy = Math.round(p.y - drag.start.y);
        if (!drag.moved && dx === 0 && dy === 0) return;
        drag.moved = true;
        drag.dx = dx;
        drag.dy = dy;
        const preview = PS.createCanvas(doc.width, doc.height);
        preview.getContext('2d').drawImage(drag.base, dx, dy);
        state.live = { layerId: drag.layerId, replace: true, preview, version: (state.live ? state.live.version : 0) + 1, _cache: null };
        scheduleCanvasRender();
        break;
      }
      case 'marquee': {
        let sx = drag.start.x, sy = drag.start.y;
        let x2 = clamp(p.x, 0, doc.width), y2 = clamp(p.y, 0, doc.height);
        if (e.shiftKey) {
          const side = Math.max(Math.abs(x2 - sx), Math.abs(y2 - sy));
          x2 = clamp(sx + (x2 >= sx ? side : -side), 0, doc.width);
          y2 = clamp(sy + (y2 >= sy ? side : -side), 0, doc.height);
        }
        state.marqueeDraft = { kind: drag.shapeKind, ...PS.normalizeRect(sx, sy, x2 - sx, y2 - sy) };
        updateSelectionOverlay(doc);
        break;
      }
      case 'lasso': {
        const x = clamp(p.x, 0, doc.width), y = clamp(p.y, 0, doc.height);
        const last = drag.points[drag.points.length - 1];
        const minDist = 1.4 / Math.max(doc.zoom, 0.1);
        if (Math.hypot(x - last[0], y - last[1]) >= minDist) {
          drag.points.push([x, y]);
          state.marqueeDraft = { kind: 'poly', points: drag.points };
          updateSelectionOverlay(doc);
        }
        break;
      }
      case 'crop': {
        const x2 = clamp(p.x, 0, doc.width), y2 = clamp(p.y, 0, doc.height);
        state.cropDraft = { ...PS.normalizeRect(drag.start.x, drag.start.y, x2 - drag.start.x, y2 - drag.start.y) };
        updateCropOverlay(doc);
        break;
      }
      case 'paint': {
        const live = state.live;
        if (!live) return;
        const pctx = live.preview.getContext('2d');
        const dist = Math.hypot(p.x - drag.last.x, p.y - drag.last.y);
        if (dist <= 0) return;
        const steps = Math.max(1, Math.floor(dist / drag.spacing));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          PS.drawDab(pctx, drag.last.x + (p.x - drag.last.x) * t, drag.last.y + (p.y - drag.last.y) * t, drag.size, drag.hardness, drag.color);
        }
        drag.last = { x: p.x, y: p.y };
        live.version++;
        live._cache = null;
        scheduleCanvasRender();
        break;
      }
      case 'shape': {
        let sx = drag.start.x, sy = drag.start.y;
        let x2 = clamp(p.x, 0, doc.width), y2 = clamp(p.y, 0, doc.height);
        if (e.shiftKey) {
          const side = Math.max(Math.abs(x2 - sx), Math.abs(y2 - sy));
          x2 = clamp(sx + (x2 >= sx ? side : -side), 0, doc.width);
          y2 = clamp(sy + (y2 >= sy ? side : -side), 0, doc.height);
        }
        state.shapeDraft = { kind: drag.shapeKind, ...PS.normalizeRect(sx, sy, x2 - sx, y2 - sy) };
        scheduleCanvasRender();
        break;
      }
      default:
        break;
    }
  }

  function onViewportPointerUp(e) {
    const drag = state.drag;
    if (!drag) return;
    const doc = activeDoc();
    releasePointer(e.pointerId);
    dom.viewport.classList.remove('panning');
    if (!doc) { state.drag = null; return; }
    const p = eventDocPoint(e, doc, false);

    if (drag.kind === 'pan') {
      state.drag = null;
      return;
    }

    if (drag.kind === 'move') {
      state.drag = null;
      if (drag.moved && state.live && state.live.preview) {
        const layer = doc.layers.find((l) => l.id === drag.layerId);
        if (layer) {
          layer.canvas = state.live.preview;
          if (layer.text) { layer.text.x += drag.dx; layer.text.y += drag.dy; }
          if (layer.shape) { layer.shape.x += drag.dx; layer.shape.y += drag.dy; }
          state.live = null;
          pushHistory("移动图层");
          renderCanvas();
          renderLayers();
          renderProperties();
        } else {
          state.live = null;
          renderCanvas();
        }
      } else {
        state.live = null;
        renderCanvas();
      }
      return;
    }

    if (drag.kind === 'marquee') {
      const draft = state.marqueeDraft;
      state.marqueeDraft = null;
      state.drag = null;
      if (!draft || draft.w < 1 || draft.h < 1) {
        if (doc.selection) {
          doc.selection = null;
          pushHistory("取消选择");
          renderCanvas();
          renderProperties();
        } else {
          updateSelectionOverlay(doc);
        }
        return;
      }
      commitSelectionShape(draft, doc, drag.shapeKind === 'ellipse' ? "椭圆选框" : "矩形选框");
      return;
    }

    if (drag.kind === 'lasso') {
      state.marqueeDraft = null;
      state.drag = null;
      const pts = drag.points;
      let area = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        area += a[0] * b[1] - b[0] * a[1];
      }
      if (pts.length < 3 || Math.abs(area) < 4) {
        updateSelectionOverlay(doc);
        return;
      }
      commitSelectionShape({ kind: 'poly', points: pts }, doc, "套索选区");
      return;
    }

    if (drag.kind === 'crop') {
      state.drag = null;
      const c = state.cropDraft;
      if (!c || c.w < 4 || c.h < 4) {
        state.cropDraft = null;
        updateCropOverlay(doc);
        updateCropButtons();
        return;
      }
      state.cropDraft = {
        x: Math.round(clamp(c.x, 0, doc.width - 1)),
        y: Math.round(clamp(c.y, 0, doc.height - 1)),
        w: Math.round(c.w),
        h: Math.round(c.h)
      };
      state.cropDraft.w = Math.min(state.cropDraft.w, doc.width - state.cropDraft.x);
      state.cropDraft.h = Math.min(state.cropDraft.h, doc.height - state.cropDraft.y);
      updateCropOverlay(doc);
      updateCropButtons();
      showToast("裁剪框已就绪 — 按 Enter 应用，Esc 取消。");
      return;
    }

    if (drag.kind === 'paint') {
      state.drag = null;
      const live = state.live;
      const layer = doc.layers.find((l) => l.id === drag.layerId);
      if (live && layer) {
        layer.canvas = commitLiveOverlay(doc, layer, live.preview, { erase: live.erase, opacity: live.opacity });
        state.live = null;
        pushHistory(drag.erase ? "橡皮擦" : "画笔");
        renderCanvas();
        renderLayers();
        renderProperties();
      } else {
        state.live = null;
        renderCanvas();
      }
      return;
    }

    if (drag.kind === 'shape') {
      const draft = state.shapeDraft;
      state.shapeDraft = null;
      state.drag = null;
      if (!draft || draft.w < 2 || draft.h < 2) {
        renderCanvas();
        return;
      }
      const shape = {
        kind: draft.kind,
        x: Math.round(draft.x),
        y: Math.round(draft.y),
        w: Math.round(draft.w),
        h: Math.round(draft.h),
        radius: draft.kind === 'rect' ? Number(state.options.shapeRadius) || 0 : 0,
        fill: state.options.shapeFill,
        stroke: state.options.shapeStroke,
        strokeWidth: Number(state.options.shapeStrokeWidth) || 0
      };
      const canvas = PS.createCanvas(doc.width, doc.height);
      PS.renderShape(canvas, shape);
      const layer = createLayer({
        name: nextName(doc, draft.kind === 'rect' ? "矩形" : "椭圆"),
        type: 'shape',
        canvas,
        shape
      });
      const active = activeLayer(doc);
      const idx = active ? doc.layers.findIndex((l) => l.id === active.id) : doc.layers.length - 1;
      doc.layers.splice(idx + 1, 0, layer);
      doc.activeLayerId = layer.id;
      pushHistory(draft.kind === 'rect' ? "矩形" : "椭圆");
      renderCanvas();
      renderLayers();
      renderProperties();
      updateStatus();
      return;
    }

    state.drag = null;
  }

  function cancelDrag() {
    if (!state.drag) return;
    const drag = state.drag;
    releasePointer(drag.pointerId);
    state.drag = null;
    state.live = null;
    state.shapeDraft = null;
    state.marqueeDraft = null;
    if (drag.kind === 'crop') state.cropDraft = null;
    dom.viewport.classList.remove('panning');
    const doc = activeDoc();
    renderCanvas();
    updateCropButtons();
    void doc;
  }

  /* ------------------------------------------------------------------ */
  /* Keyboard                                                            */
  /* ------------------------------------------------------------------ */

  function isTypingTarget(t) {
    if (!t || !t.tagName) return false;
    if (t.isContentEditable) return true;
    if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
    if (t.tagName === 'INPUT') {
      const type = (t.type || 'text').toLowerCase();
      return !['range', 'checkbox', 'radio', 'color', 'button', 'submit', 'file'].includes(type);
    }
    return false;
  }

  function onKeyDown(e) {
    const t = e.target;
    if (state.ai.approval) {
      if (e.key === 'Escape') { e.preventDefault(); aiResolveApproval(false); }
      return;
    }
    if (e.key === 'Escape') {
      if (state.modal) { e.preventDefault(); closeModal(); return; }
      if (state.openMenu) { closeMenus(); return; }
      if (state.popover) { closePopovers(); return; }
      if (state.ai.historyOpen) { state.ai.historyOpen = false; aiRenderHistoryMenu(); return; }
      if (state.drag) { cancelDrag(); return; }
      if (state.cropDraft) { cancelCrop(); return; }
      if (state.compact && state.compactPanel) { closeCompactDrawer(); return; }
      return;
    }
    if (state.modal) {
      if (e.key === 'Enter' && state.modal === 'dialog-adjust' && !(t && t.tagName === 'BUTTON')) {
        e.preventDefault();
        applyAdjust();
      }
      return;
    }
    if (isTypingTarget(t)) return;

    if (e.code === 'Space') {
      if (!e.repeat) {
        state.spaceDown = true;
        updateViewportToolClass();
        hideBrushCursor();
      }
      e.preventDefault();
      return;
    }

    const mod = e.metaKey || e.ctrlKey;
    if (mod) {
      const k = e.key.toLowerCase();
      if (k === 'z') { e.preventDefault(); dispatchCommand(e.shiftKey ? 'redo' : 'undo'); return; }
      if (k === 'y') { e.preventDefault(); dispatchCommand('redo'); return; }
      if (k === 'a' && e.shiftKey) { e.preventDefault(); toggleAiPanel(); return; }
      if (e.code === 'Backslash' && e.shiftKey && state.ai.open) { e.preventDefault(); aiSetExpanded(!state.ai.expanded); return; }
      if (k === 'a') { e.preventDefault(); dispatchCommand('select-all'); return; }
      if (k === 'd') { e.preventDefault(); dispatchCommand('deselect'); return; }
      if (k === 'i' && e.shiftKey) { e.preventDefault(); dispatchCommand('invert-selection'); return; }
      if (k === 'o') { e.preventDefault(); dispatchCommand('open-image'); return; }
      if (k === 's') { e.preventDefault(); dispatchCommand(e.shiftKey ? 'save-project-as' : 'save-project'); return; }
      if (k === 'e' && e.shiftKey) { e.preventDefault(); dispatchCommand('export-png'); return; }
      if (k === 'n') { e.preventDefault(); dispatchCommand(e.shiftKey ? 'new-layer' : 'new-document'); return; }
      if (k === 'j') { e.preventDefault(); dispatchCommand('duplicate-layer'); return; }
      if (k === '0') { e.preventDefault(); dispatchCommand('view-fit'); return; }
      if (k === '1') { e.preventDefault(); dispatchCommand('view-100'); return; }
      if (k === '=' || k === '+') { e.preventDefault(); dispatchCommand('zoom-in'); return; }
      if (k === '-') { e.preventDefault(); dispatchCommand('zoom-out'); return; }
      if (k === ']') { e.preventDefault(); dispatchCommand('layer-up'); return; }
      if (k === '[') { e.preventDefault(); dispatchCommand('layer-down'); return; }
      return;
    }
    if (e.altKey) return;

    if (e.key === 'Delete' || e.key === 'Backspace') {
      const doc = activeDoc();
      if (doc && doc.selection) { e.preventDefault(); dispatchCommand('clear-selection'); }
      return;
    }
    if (e.key === 'Enter') {
      if (state.tool === 'crop') { e.preventDefault(); applyCrop(); }
      return;
    }
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomIn(); return; }
    if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomOut(); return; }
    if (e.key === '0') { e.preventDefault(); dispatchCommand('view-fit'); return; }
    if (e.key === '1') { e.preventDefault(); dispatchCommand('view-100'); return; }
    if (e.key === '[' || e.key === ']') {
      const dir = e.key === ']' ? 1 : -1;
      const key = state.tool === 'eraser' ? 'eraserSize' : 'brushSize';
      if (state.tool === 'brush' || state.tool === 'eraser') {
        const next = clamp(state.options[key] + dir * Math.max(1, Math.round(state.options[key] * 0.15)), 1, 300);
        state.options[key] = next;
        const inputs = $$(`[data-opt="${key}"]`, dom.toolOptions);
        inputs.forEach((el) => { el.value = String(next); });
        updateBrushCursorFromLast();
      }
      return;
    }
    const key = e.key.toLowerCase();
    if (key === 'x') { swapColors(); return; }
    if (key === 'd' && !e.shiftKey) { defaultColors(); return; }
    if (e.shiftKey && key === 'm') { setTool('marquee-ellipse'); return; }
    if (e.shiftKey && key === 'u') { setTool('shape-ellipse'); return; }
    if (e.shiftKey) return;
    const map = { v: 'move', m: 'marquee-rect', l: 'lasso', c: 'crop', i: 'eyedropper', b: 'brush', e: 'eraser', g: 'bucket', t: 'text', u: 'shape-rect', h: 'hand', z: 'zoom' };
    if (map[key]) { e.preventDefault(); setTool(map[key]); }
  }

  function onKeyUp(e) {
    if (e.code === 'Space') {
      state.spaceDown = false;
      updateViewportToolClass();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Event binding                                                       */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    // Menus
    dom.menuTriggers.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.openMenu === btn.dataset.menu) closeMenus();
        else openMenu(btn.dataset.menu);
      });
      btn.addEventListener('mouseenter', () => {
        if (state.openMenu && state.openMenu !== btn.dataset.menu) openMenu(btn.dataset.menu);
      });
    });
    dom.menuDropdown.addEventListener('click', (e) => {
      const item = e.target.closest('[data-menu-cmd]');
      if (!item || item.disabled) return;
      closeMenus();
      dispatchCommand(item.dataset.menuCmd);
    });

    // Global click delegation for data-command / data-action / data-close
    document.addEventListener('click', (e) => {
      const mcpTabEl = e.target.closest('[data-mcp-tab]');
      if (mcpTabEl) { state.mcpTab = mcpTabEl.dataset.mcpTab; renderMcpDialog(state.mcpTab); return; }
      const recoveryEl = e.target.closest('[data-recovery-action]');
      if (recoveryEl) {
        if (recoveryEl.dataset.recoveryAction === 'restore') {
          restoreAutosaveSession().catch(() => showToast('自动恢复失败，请重新打开项目。', 'error'));
        } else if (recoveryEl.dataset.recoveryAction === 'discard') {
          discardAutosaveSession().catch(() => showToast('无法清除自动暂存。', 'warn'));
        }
        return;
      }
      const unsavedEl = e.target.closest('[data-unsaved-action]');
      if (unsavedEl) {
        handleUnsavedCloseAction(unsavedEl.dataset.unsavedAction).catch(() => showToast('关闭文档失败，请稍后重试。', 'error'));
        return;
      }
      const closeEl = e.target.closest('[data-close]');
      if (closeEl) { closeModal(); return; }
      const cmdEl = e.target.closest('[data-command]');
      if (cmdEl) {
        if (cmdEl.disabled) return;
        dispatchCommand(cmdEl.dataset.command);
        return;
      }
      const actEl = e.target.closest('[data-action]');
      if (actEl) {
        const action = actEl.dataset.action;
        if (action === 'close-tab') {
          const tab = actEl.closest('.doc-tab');
          if (tab) requestCloseDoc(tab.dataset.docId);
        } else if (action === 'prompt-edit') togglePopover('prompt');
        else if (action === 'remove-bg') dispatchCommand('remove-bg');
        else if (action === 'adjust-colors') dispatchCommand('adjust-colors');
        else if (action === 'more') togglePopover('more');
        else if (action === 'toggle-eye') {
          const row = actEl.closest('.layer-row');
          if (row) toggleLayerVisibility(row.dataset.layerId);
        } else if (action === 'edit-text') {
          const layer = activeDoc() && activeDoc().layers.find((l) => l.id === actEl.dataset.layerId);
          if (layer) openTextDialogForLayer(layer);
        } else if (action === 'edit-adjustment') {
          const layer = activeDoc() && activeDoc().layers.find((l) => l.id === actEl.dataset.layerId);
          if (layer) openAdjustLayerDialog(layer);
        } else if (action === 'add-mask') addMaskFromSelection();
        else if (action === 'remove-mask') removeMaskFromSelection();
        else if (action === 'toggle-group-eye') toggleGroupVisibility(actEl.dataset.groupId);
        else if (action === 'toggle-group') toggleGroupCollapsed(actEl.dataset.groupId);
        else if (action === 'tpl-apply') applyTemplateFromUi(actEl.dataset.templateId);
        else if (action === 'mcp-copy-command') {
          copyText((state.mcpCurrent && state.mcpCurrent.commandText) || '').then((ok) => showToast(ok ? '已复制命令' : '复制失败，请手动选择文本复制', ok ? 'info' : 'warn'));
        } else if (action === 'mcp-copy-config') {
          copyText((state.mcpCurrent && state.mcpCurrent.configText) || '').then((ok) => showToast(ok ? '已复制配置' : '复制失败，请手动选择文本复制', ok ? 'info' : 'warn'));
        } else if (action === 'ocr-apply') {
          const row = actEl.closest('.ocr-line');
          const input = row && row.querySelector('.ocr-line-input');
          const text = input ? input.value : '';
          const idx = Number(actEl.dataset.index);
          if (!text.trim()) { showToast('请输入新的文字。', 'warn'); return; }
          const doc = activeDoc(); if (!doc) return;
          const smart = Boolean(dom.ocrSmart && dom.ocrSmart.checked);
          const payload = { index: idx, text };
          if (smart) { payload.auto_style = true; payload.keep_layout = true; }
          const btn = actEl;
          btn.disabled = true;
          const label = btn.textContent;
          if (smart) btn.textContent = '处理中…';
          aiReplaceText(doc, payload).then((res) => {
            btn.disabled = false; btn.textContent = label;
            if (res.ok === false) showToast(res.error || '替换失败', 'warn');
            else {
              const info = res.style && res.style.summary ? ' · ' + res.style.summary : '';
              const check = res.verify ? (res.verify.ok ? ' · 校验通过' : '') : '';
              showToast('已替换文字' + info + check);
              runOcrDialog();
            }
          }, (err) => {
            btn.disabled = false; btn.textContent = label;
            showToast('替换失败：' + (err && err.message ? err.message : String(err)), 'warn');
          });
        }
      }
    });

    // Mode pills
    $$('.mode-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mode = btn.dataset.mode;
        $$('.mode-pill').forEach((b) => {
          const on = b.dataset.mode === state.mode;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', String(on));
        });
        showToast(state.mode === 'ai' ? 'AI 辅助工作区 — 只使用本地规则工具，不会联网。需要模型编辑时请用 AI 助手：只有那时，提示词和画布截图才会经本机 Magpie 网关发给所选模型。' : "专业编辑工作区 — 完整的手动工具集。");
      });
    });

    // Toolbar
    dom.toolGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tool]');
      if (btn) setTool(btn.dataset.tool);
    });

    // Options bar
    dom.toolOptions.addEventListener('click', (e) => {
      const modeBtn = e.target.closest('[data-marquee-mode]');
      if (modeBtn) {
        state.options.marqueeMode = modeBtn.dataset.marqueeMode;
        $$('[data-marquee-mode]', dom.toolOptions).forEach((b) => {
          const on = b === modeBtn;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', String(on));
        });
        return;
      }
      const shapeBtn = e.target.closest('[data-shape-kind]');
      if (shapeBtn) {
        setTool(shapeBtn.dataset.shapeKind === 'ellipse' ? 'shape-ellipse' : 'shape-rect');
        return;
      }
      const styleBtn = e.target.closest('[data-text-style]');
      if (styleBtn) {
        const isBold = styleBtn.dataset.textStyle === 'bold';
        const key = isBold ? 'textBold' : 'textItalic';
        state.options[key] = !state.options[key];
        styleBtn.classList.toggle('active', state.options[key]);
        styleBtn.setAttribute('aria-pressed', String(state.options[key]));
      }
    });
    const onOptInput = (e) => {
      const el = e.target.closest('[data-opt]');
      if (!el) return;
      const key = el.dataset.opt;
      const val = el.type === 'checkbox' ? el.checked : el.value;
      applyOption(key, val, el, e.type === 'change');
    };
    dom.toolOptions.addEventListener('input', onOptInput);
    dom.toolOptions.addEventListener('change', onOptInput);

    // Tabs
    dom.tabsList.addEventListener('click', (e) => {
      const closeBtn = e.target.closest('.tab-close');
      if (closeBtn) {
        e.stopPropagation();
        const tab = closeBtn.closest('.doc-tab');
        if (tab) requestCloseDoc(tab.dataset.docId);
        return;
      }
      const tab = e.target.closest('.doc-tab');
      if (tab) activateDoc(tab.dataset.docId);
    });
    dom.tabsList.addEventListener('auxclick', (e) => {
      if (e.button !== 1) return;
      const tab = e.target.closest('.doc-tab');
      if (tab) { e.preventDefault(); requestCloseDoc(tab.dataset.docId); }
    });

    // Colors
    dom.fgBtn.addEventListener('click', () => openColorPicker('fg'));
    dom.bgBtn.addEventListener('click', () => openColorPicker('bg'));
    dom.panelFg.addEventListener('click', () => openColorPicker('fg'));
    dom.panelBg.addEventListener('click', () => openColorPicker('bg'));
    dom.swapColors.addEventListener('click', swapColors);
    dom.panelSwap.addEventListener('click', swapColors);
    dom.defaultColors.addEventListener('click', defaultColors);
    dom.nativeColor.addEventListener('input', () => setColor(state.colorTarget, dom.nativeColor.value));
    dom.nativeColor.addEventListener('change', () => setColor(state.colorTarget, dom.nativeColor.value));
    dom.palette.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-color]');
      if (chip) setColor(state.colorTarget, chip.dataset.color);
    });

    // Panels collapse + compact rail
    $$('.panel-toggle', dom.panelStack).forEach((btn) => {
      btn.addEventListener('click', () => {
        const sec = btn.closest('.panel-section');
        const name = sec.dataset.panel;
        const collapsed = !sec.classList.contains('collapsed');
        sec.classList.toggle('collapsed', collapsed);
        btn.setAttribute('aria-expanded', String(!collapsed));
        if (collapsed) state.collapsed.add(name); else state.collapsed.delete(name);
      });
    });
    dom.compactRail.addEventListener('click', (e) => {
      const item = e.target.closest('.rail-item');
      if (item) openCompactPanel(item.dataset.panel);
    });

    // Layers
    dom.layerList.addEventListener('click', (e) => {
      if (e.target.closest('.eye-btn, .layer-rename-input')) return;
      const row = e.target.closest('.layer-row');
      if (row) selectLayer(row.dataset.layerId);
    });
    dom.layerList.addEventListener('dblclick', (e) => {
      const row = e.target.closest('.layer-row');
      if (!row) return;
      const doc = activeDoc();
      const layer = doc && doc.layers.find((l) => l.id === row.dataset.layerId);
      if (!layer) return;
      if (e.target.closest('.layer-thumb') && layer.type === 'text') openTextDialogForLayer(layer);
      else if (e.target.closest('.layer-name')) startRename(layer.id);
    });
    dom.layerList.addEventListener('keydown', (e) => {
      if (e.target.classList.contains('layer-rename-input')) return;
      const row = e.target.closest('.layer-row');
      if (!row) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectLayer(row.dataset.layerId); }
      else if (e.key === 'F2') { e.preventDefault(); startRename(row.dataset.layerId); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const rows = $$('.layer-row', dom.layerList);
        const i = rows.indexOf(row);
        const next = rows[i + (e.key === 'ArrowUp' ? -1 : 1)];
        if (next) { selectLayer(next.dataset.layerId); const nr = dom.layerList.querySelector(`.layer-row[data-layer-id="${next.dataset.layerId}"]`); if (nr) nr.focus(); }
      }
    });
    dom.layerBlend.addEventListener('change', () => {
      const doc = activeDoc();
      const layer = activeLayer(doc);
      if (!doc || !layer) return;
      layer.blendMode = dom.layerBlend.value;
      pushHistory("混合模式");
      renderCanvas();
      renderProperties();
      const row = dom.layerList.querySelector(`.layer-row[data-layer-id="${layer.id}"] .layer-sub`);
      if (row) row.textContent = layerSubtitle(layer);
    });
    dom.layerOpacity.addEventListener('input', () => {
      const doc = activeDoc();
      const layer = activeLayer(doc);
      if (!doc || !layer) return;
      layer.opacity = clamp(Number(dom.layerOpacity.value), 0, 100);
      dom.layerOpacityVal.textContent = Math.round(layer.opacity) + '%';
      renderCanvas();
    });
    dom.layerOpacity.addEventListener('change', () => {
      const doc = activeDoc();
      const layer = activeLayer(doc);
      if (!doc || !layer) return;
      layer.opacity = clamp(Number(dom.layerOpacity.value), 0, 100);
      dom.layerOpacityVal.textContent = Math.round(layer.opacity) + '%';
      if (dom.layerOpacity.dataset.prev !== String(layer.opacity)) {
        pushHistory("不透明度");
        dom.layerOpacity.dataset.prev = String(layer.opacity);
        renderProperties();
        const sub = dom.layerList.querySelector(`.layer-row[data-layer-id="${layer.id}"] .layer-sub`);
        if (sub) sub.textContent = layerSubtitle(layer);
      }
    });

    // History
    dom.historyList.addEventListener('click', (e) => {
      const item = e.target.closest('.history-item');
      if (item) gotoHistory(Number(item.dataset.index));
    });
    dom.btnEvidenceReport.addEventListener('click', async () => {
      const doc = activeDoc();
      if (!doc) return;
      dom.btnEvidenceReport.disabled = true;
      dom.btnEvidenceReport.textContent = '正在生成…';
      try {
        const res = await mcpCreateEvidenceReport(doc, { history_step: doc.historyIndex });
        if (!res || res.ok === false) {
          dom.evidenceSummary.textContent = (res && res.error) || '生成失败。';
          showToast((res && res.error) || '生成修改证据包失败。', 'warn');
          return;
        }
        dom.evidenceBox.dataset.reportId = res.report_id;
        dom.evidenceBox.dataset.rollbackIndex = String(res.report.rollback.history_index);
        const d = res.report.diff;
        const bbox = d.bbox ? ` · 范围 ${d.bbox.x},${d.bbox.y} ${d.bbox.w}×${d.bbox.h}` : '';
        dom.evidenceSummary.innerHTML = `<span class="evidence-ok">证据包已生成</span> · 改动 ${d.changed_pixels} px（${(d.changed_fraction * 100).toFixed(2)}%）${bbox}` +
          `<div class="evidence-actions"><button type="button" class="btn small" data-evidence-action="download">下载 HTML</button><button type="button" class="btn small" data-evidence-action="download-json">下载 JSON</button><button type="button" class="btn small" data-evidence-action="download-png">下载 PNG</button><button type="button" class="btn small ghost" data-evidence-action="rollback">回滚到修改前</button></div>`;
        showToast('已生成修改证据包，可下载或回滚。');
      } catch (err) {
        showToast('生成修改证据包失败：' + (err && err.message || err), 'warn');
      } finally {
        dom.btnEvidenceReport.disabled = false;
        dom.btnEvidenceReport.textContent = '重新生成修改证据包';
      }
    });
    dom.evidenceBox.addEventListener('click', async (e) => {
      const action = e.target.closest('[data-evidence-action]');
      if (!action) return;
      if (action.dataset.evidenceAction === 'download') {
        const id = dom.evidenceBox.dataset.reportId;
        const bundle = mcpExportEvidence(id);
        if (!bundle || bundle.ok === false) { showToast((bundle && bundle.error) || '导出失败。', 'warn'); return; }
        const blob = new Blob([bundle.html], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = bundle.filename + '.html';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('已下载证据包 HTML。');
      } else if (action.dataset.evidenceAction === 'download-json' || action.dataset.evidenceAction === 'download-png') {
        const id = dom.evidenceBox.dataset.reportId;
        const bundle = mcpExportEvidence(id);
        if (!bundle || bundle.ok === false) { showToast((bundle && bundle.error) || '导出失败。', 'warn'); return; }
        if (action.dataset.evidenceAction === 'download-json') {
          const blob = new Blob([bundle.json], { type: 'application/json;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url; a.download = bundle.filename + '.json';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          showToast('已下载证据包 JSON。');
        } else {
          for (const [kind, dataUrl] of Object.entries(bundle.images || {})) {
            if (!dataUrl) continue;
            const a = document.createElement('a');
            a.href = dataUrl; a.download = bundle.filename + '-' + kind + '.png';
            document.body.appendChild(a); a.click(); a.remove();
          }
          showToast('已下载修改前、修改后与差异热区 PNG。');
        }
      } else if (action.dataset.evidenceAction === 'rollback') {
        const index = Number(dom.evidenceBox.dataset.rollbackIndex);
        if (Number.isFinite(index)) { gotoHistory(index); showToast('已回滚到证据包的修改前状态。'); }
      }
    });

    // Properties edit-text
    dom.propertiesBody.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action="edit-text"]');
      if (!btn) return;
      const doc = activeDoc();
      const layer = doc && doc.layers.find((l) => l.id === btn.dataset.layerId);
      if (layer) openTextDialogForLayer(layer);
    });
    dom.propertiesBody.addEventListener('change', (e) => {
      const sel = e.target.closest('#prop-group-select');
      if (!sel) return;
      const doc = activeDoc(); const layer = activeLayer(doc);
      if (!doc || !layer) return;
      layer.groupId = sel.value || null;
      pushHistory('图层分组');
      renderLayers(); renderProperties();
    });

    // Quick popovers
    dom.promptForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = dom.promptInput.value.trim();
      if (!text) { showToast("输入本地编辑指令，例如“更亮”或“模糊 6”。", 'warn'); dom.promptInput.focus(); return; }
      applyPrompt(text);
    });
    dom.promptChips.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-prompt]');
      if (chip) applyPrompt(chip.dataset.prompt);
    });
    dom.morePopover.addEventListener('click', (e) => {
      const item = e.target.closest('[data-more-cmd]');
      if (!item) return;
      closePopovers();
      dispatchCommand(item.dataset.moreCmd);
    });

    // Dialogs
    dom.newForm.addEventListener('submit', handleNewSubmit);
    if (dom.updateCheck) dom.updateCheck.addEventListener('click', () => checkForUpdates({ manual: true }));
    if (dom.updateDownload) dom.updateDownload.addEventListener('click', downloadUpdate);
    if (dom.updateInstall) dom.updateInstall.addEventListener('click', installUpdate);
    if (dom.updateSkip) dom.updateSkip.addEventListener('click', skipUpdateVersion);
    if (dom.updateRelease) dom.updateRelease.addEventListener('click', openUpdateReleasePage);
    dom.newPresets.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-preset]');
      if (!btn) return;
      const p = PRESETS[Number(btn.dataset.preset)];
      if (!p) return;
      dom.newWidth.value = String(p.w);
      dom.newHeight.value = String(p.h);
      syncPresetActive();
    });
    dom.newWidth.addEventListener('input', syncPresetActive);
    dom.newHeight.addEventListener('input', syncPresetActive);
    dom.textForm.addEventListener('submit', handleTextSubmit);
    dom.textBold.addEventListener('click', () => {
      const on = !dom.textBold.classList.contains('active');
      dom.textBold.classList.toggle('active', on);
      dom.textBold.setAttribute('aria-pressed', String(on));
    });
    dom.textItalic.addEventListener('click', () => {
      const on = !dom.textItalic.classList.contains('active');
      dom.textItalic.classList.toggle('active', on);
      dom.textItalic.setAttribute('aria-pressed', String(on));
    });
    dom.adjustApply.addEventListener('click', applyAdjust);
    dom.adjustFields.addEventListener('input', (e) => {
      const ad = state.adjustDialog;
      if (!ad) return;
      const def = ADJUSTMENTS[ad.type];
      const key = e.target.dataset.adj || e.target.dataset.adjNum;
      if (!key) return;
      const field = def.fields.find((f) => f.key === key);
      if (!field) return;
      if (e.target.value === '') return;
      let v = Number(e.target.value);
      if (!Number.isFinite(v)) return;
      v = clamp(v, field.min, field.max);
      ad.params[key] = v;
      $$(`[data-adj="${key}"], [data-adj-num="${key}"]`, dom.adjustFields).forEach((el) => { if (el !== e.target) el.value = String(v); });
      updateAdjustPreview();
    });
    dom.adjustFields.addEventListener('change', (e) => {
      const ad = state.adjustDialog;
      if (!ad) return;
      const key = e.target.dataset.adj || e.target.dataset.adjNum;
      if (!key) return;
      const def = ADJUSTMENTS[ad.type];
      const field = def.fields.find((f) => f.key === key);
      if (!field) return;
      const v = clamp(Number(ad.params[key]), field.min, field.max);
      $$(`[data-adj="${key}"], [data-adj-num="${key}"]`, dom.adjustFields).forEach((el) => { el.value = String(v); });
    });
    $$('input[name="adjust-scope"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        if (!radio.checked || !state.adjustDialog) return;
        state.adjustDialog.scope = radio.value;
        updateAdjustPreview();
      });
    });
    $$('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('pointerdown', (e) => {
        if (e.target === backdrop) closeModal();
      });
    });

    // Viewport pointer events
    dom.viewport.addEventListener('pointerdown', onViewportPointerDown);
    dom.viewport.addEventListener('pointermove', onViewportPointerMove);
    dom.viewport.addEventListener('pointerup', onViewportPointerUp);
    dom.viewport.addEventListener('pointercancel', () => { cancelDrag(); hideBrushCursor(); });
    dom.viewport.addEventListener('pointerleave', hideBrushCursor);

    // Document-level pointerdown closes transient UI
    document.addEventListener('pointerdown', (e) => {
      if (state.openMenu && !e.target.closest('#menubar')) closeMenus();
      if (state.popover && !e.target.closest('.popover') && !e.target.closest('[data-action="prompt-edit"]') && !e.target.closest('[data-action="more"]')) closePopovers();
      if (state.compact && state.compactPanel && !e.target.closest('#right-panel')) closeCompactDrawer();
    });

    // Keyboard
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', () => {
      state.spaceDown = false;
      updateViewportToolClass();
    });

    // Drag & drop images/projects
    window.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
      if (state.modal === 'dialog-best-photo') { if (files.length) bestPhotoAddFiles(files); return; }
      files.forEach((file) => { handleDroppedFile(file); });
    });

    // Window resize
    let resizeRaf = 0;
    window.addEventListener('resize', () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        const doc = activeDoc();
        if (!doc) return;
        if (doc.fitMode) fitViewToDoc(doc);
        renderCanvas();
        renderTabs();
        updateStatus();
      });
    });

    // AI Assistant panel
    aiBindEvents();

    // Native menu → same command dispatcher
    if (window.photoStudio && window.photoStudio.onMenuCommand) {
      window.photoStudio.onMenuCommand((cmd, payload) => {
        if (typeof cmd === 'string') dispatchCommand(cmd, payload);
      });
    }
    if (window.photoStudio && window.photoStudio.onUpdaterEvent) {
      window.photoStudio.onUpdaterEvent((ev) => updaterApplyEvent(ev));
    }
    // The delayed auto-check may finish before this window subscribed (slow load).
    // Catch up from the main-process state once, and surface the update if configured.
    setTimeout(async () => {
      if (!updaterBridge() || state.modal) return;
      const current = updaterUi.state;
      if (current && current.status && current.status !== 'idle') return;
      await refreshUpdaterState();
      const s = updaterUi.state;
      if (!s || state.modal) return;
      const auto = updaterIsAuto(s) || Boolean(s.autoOpenDialog && (s.status === 'downloading' || s.status === 'downloaded'));
      if ((s.status === 'downloaded' || s.status === 'downloading') && auto) {
        openUpdateDialog({ autoCheck: false });
      } else if ((s.status === 'offline' || s.status === 'checksum-failed' || s.status === 'error') && auto) {
        openModal('dialog-update');
        renderUpdaterDialog();
      } else if (s.status === 'update-available' && (updaterIsAuto(s) || s.autoOpenDialog)) {
        showToast(s.canInstall !== false
          ? `发现新版本 v${s.latestVersion}，正在后台自动下载…`
          : `发现新版本 v${s.latestVersion} — 可在“帮助 → 检查更新…”中查看`);
      }
    }, 300);
  }

  /* ------------------------------------------------------------------ */
  /* Static UI + initial demo                                            */
  /* ------------------------------------------------------------------ */

  function buildStaticUI() {
    dom.palette.innerHTML = PALETTE.map((c) => `<button type="button" data-color="${c}" style="background:${c}" aria-label="设置颜色 ${c}" title="${c}"></button>`).join('');
    dom.promptChips.innerHTML = PROMPT_CHIPS.map(([value, label]) => `<button type="button" class="chip" data-prompt="${esc(value)}">${esc(label)}</button>`).join('');
    dom.textFont.innerHTML = fontOptions('Helvetica Neue');
    renderPresets();
    dom.adjustGrid.innerHTML = Object.entries(ADJUSTMENTS).filter(([, a]) => !a.dialogOnly).map(([id, a]) => {
      const cmd = Object.keys(ADJUST_CMD).find((k) => ADJUST_CMD[k] === id);
      return `<button type="button" class="adjust-btn" data-testid="adjust-${id}" data-command="${cmd}" title="${esc(a.title)}"><svg class="icon" aria-hidden="true"><use href="#${a.icon}"></use></svg><span>${esc(a.short)}</span></button>`;
    }).join('');
    dom.nativeColor.removeAttribute('hidden');
  }

  function buildGlowCanvas(w, h) {
    const c = PS.createCanvas(w, h);
    const ctx = c.getContext('2d');
    // Warm bloom over the bright nebula core.
    let g = ctx.createRadialGradient(w * 0.43, h * 0.52, 0, w * 0.43, h * 0.52, Math.min(w, h) * 0.34);
    g.addColorStop(0, 'rgba(255,222,180,0.62)');
    g.addColorStop(0.24, 'rgba(255,128,196,0.34)');
    g.addColorStop(0.56, 'rgba(80,156,255,0.16)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // Cyan rim light near the upper right arc.
    g = ctx.createRadialGradient(w * 0.73, h * 0.36, 0, w * 0.73, h * 0.36, Math.min(w, h) * 0.27);
    g.addColorStop(0, 'rgba(124,224,255,0.26)');
    g.addColorStop(0.5, 'rgba(70,150,255,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // Magenta counter-glow lower right.
    g = ctx.createRadialGradient(w * 0.80, h * 0.64, 0, w * 0.80, h * 0.64, Math.min(w, h) * 0.24);
    g.addColorStop(0, 'rgba(255,96,204,0.20)');
    g.addColorStop(0.55, 'rgba(150,70,255,0.08)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    return c;
  }

  function makeDemoDoc(img) {
    const W = 1600, H = 1000;
    const doc = makeDocShell("星云演示", W, H, 300);
    const bg = PS.createCanvas(W, H);
    bg.getContext('2d').drawImage(img, 0, 0, W, H);
    const bgLayer = createLayer({ name: "背景", type: 'image', canvas: bg });
    const glowLayer = createLayer({ name: "辉光", type: 'effect', canvas: buildGlowCanvas(W, H), opacity: 72, blendMode: 'screen' });
    doc.layers = [bgLayer, glowLayer];
    doc.activeLayerId = glowLayer.id;
    resetHistory(doc, "打开演示");
    return doc;
  }

  function makeFallbackDemoDataUrl() {
    const c = PS.createCanvas(1600, 1000);
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 1600, 1000);
    g.addColorStop(0, '#071a3d');
    g.addColorStop(0.45, '#12407a');
    g.addColorStop(0.72, '#4c3a8c');
    g.addColorStop(1, '#1a1238');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1600, 1000);
    const glow = ctx.createRadialGradient(760, 500, 10, 760, 500, 430);
    glow.addColorStop(0, 'rgba(140,220,255,0.9)');
    glow.addColorStop(0.35, 'rgba(70,140,255,0.45)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 1600, 1000);
    for (let i = 0; i < 520; i++) {
      const x = Math.random() * 1600, y = Math.random() * 1000, r = Math.random() * 1.6 + 0.3;
      ctx.fillStyle = `rgba(255,255,255,${0.25 + Math.random() * 0.7})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    return c.toDataURL('image/jpeg', 0.9);
  }

  /* ------------------------------------------------------------------ */
  /* AI Assistant (Magpie gateway via main-process IPC)                  */
  /* ------------------------------------------------------------------ */

  const AI_SESSION_KEY = 'photostudio.ai.sessions.v2';
  const AI_MODEL_KEY = 'photostudio.ai.model.v1';
  const AI_ATTACH_KEY = 'photostudio.ai.attach.v1';
  const AI_STEPS_KEY = 'photostudio.ai.steps.v1';
  const AI_AUTOCOMPACT_KEY = 'photostudio.ai.autocompact.v1';
  const AI_REASONING_KEY = 'photostudio.ai.reasoning.v1';
  const AI_REASONING_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  const AI_REASONING_LABELS = { none: '关闭', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高' };
  const AI_DEFAULT_MODEL = 'auto/glm-5.2';
  const AI_DEFAULT_HOST = '127.0.0.1:3425';
  const AI_DEFAULT_MAX_STEPS = 8;
  const AI_MAX_TOOL_CALLS = 20;
  const AI_APPROVAL_TOOLS = ['delete_layer', 'crop_document'];
  const AI_COMPACT_RATIO = 0.6;
  const AI_COMPACT_MIN_ITEMS = 4;
  const AI_THUMB_EDGE = 900;
  const AI_THUMB_QUALITY = 0.72;
  const AI_MAX_SESSIONS = 30;
  const AI_HISTORY_LIMIT = 10;
  const AI_MAX_ATTACHMENTS = 6;
  const AI_ATTACH_RAW_MAX = 24 * 1024 * 1024;
  const AI_ATTACH_IMAGE_MAX_EDGE = 2400;
  const AI_ATTACH_IMAGE_MAX_DATA = 2.2 * 1024 * 1024;
  const AI_ATTACH_TEXT_MAX = 20000;
  const AI_ATTACH_IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];
  const AI_ATTACH_TEXT_EXT = ['txt', 'md', 'markdown', 'json', 'csv', 'tsv', 'log', 'xml', 'html', 'htm', 'css', 'js', 'ts', 'yaml', 'yml'];
  const AI_SUGGESTIONS = ["把图片调亮", "变成黑白", "添加标题“AURORA”", "加一层暖色光晕", "锐化细节"];
  const AI_TOOL_LABELS = {
    get_document_state: "读取文档",
    apply_adjustment: "调整",
    apply_filter: "滤镜",
    list_filters: "列出滤镜",
    set_layer_properties: "图层属性",
    select_layer: "选择图层",
    add_layer: "新建图层",
    duplicate_layer: 'Duplicate layer',
    delete_layer: 'Delete layer',
    add_text: "添加文字",
    add_shape: "添加形状",
    move_layer: "移动图层",
    crop_document: "裁剪文档",
    set_selection: "选区",
    find_red_boxes: "查找红框",
    replace_region_with_image: "替换区域图片",
    replace_red_boxes_with_image: "替换红框图片",
    snapshot: "创建快照",
    list_snapshots: "列出快照",
    restore_snapshot: "恢复快照",
    inspect: "检查像素",
    assert: "验证断言",
    diff: "对比差异",
    edit_report: "生成修改证据",
    goto_history: "跳到历史状态",
    import_generated_layer: "导入生成候选",
    list_candidates: "列出候选方案",
    select_candidate: "选择候选方案",
    compare_candidates: "比较候选方案",
    get_selection_context: "读取选择上下文",
    focus_region: "定位并高亮区域",
    add_comment: "添加审阅评论",
    list_comments: "列出审阅评论",
    resolve_comment: "回复并解决评论",
    update_text: "修改文字",
    resize_document: "缩放文档",
    add_adjustment_layer: "添加调整图层",
    update_adjustment_layer: "修改调整图层",
    add_mask: "添加蒙版",
    remove_mask: "移除蒙版",
    create_group: "新建图层组",
    set_group_properties: "图层组属性",
    set_layer_group: "设置图层分组",
    remove_group: "移除图层组",
    select_subject: "选择主体",
    remove_background: "移除背景",
    replace_background: "替换背景",
    detect_text: "识别文字",
    replace_text: "替换文字",
    analyze_text_style: "分析文字样式",
    redact_sensitive: "隐私打码"
  };

  const AI_SYSTEM_PROMPT = [
    'You are the AI editor inside PhotoStudio, a local image editor. You edit the open document ONLY by calling the provided tools; the tools make real, undoable changes on the canvas.',
    '',
    'How to work:',
    '- Each user message includes a JSON summary of the current document (size, layers with ids, active layer, selection) and, unless the user turned it off, a JPEG screenshot of the canvas. Use both to decide what to do.',
    '- To make an edit, call one or more tools. After the tool results come back, either call more tools or reply to the user.',
    '- Only claim changes that a tool result confirmed. If a tool returns an error, read it, fix the arguments and try again, or tell the user honestly what could not be done.',
    '- Never invent tool names or layer ids; use the exact layer_id values from the document summary. layer_id "all" means every layer (for global adjustments). Omitting layer_id means the active layer.',
    '- Coordinates are document pixels with (0, 0) at the top-left. Do not crop, resize or delete layers unless the user clearly asked for it. Never delete the last remaining layer.',
    '- add_text: x is an anchor that depends on align — align "center" means x is the horizontal centre of the text block, "right" means x is its right edge, "left" means its left edge. Omit x to centre the text on the document. y is the top of the text block. To put a large centred title near the top, use align "center", x = document width / 2, y around 4-8% of the height, a large bold font_size and a colour that contrasts with the background.',
    '- A warm glow can be made with add_layer (fill e.g. #ffb45a), then set_layer_properties with blend_mode "screen" and opacity around 45-65.',
    '- Preset looks: call list_filters to see the offline filters (vintage, film, noir, sepia, vivid, teal-orange, sketch, comic, oil, posterize, halftone, emboss, pixelate, mosaic, vignette, grain, soft-focus, sharpen, negative… plus any .cube LUTs the user imported) and apply one with apply_filter (filter id or Chinese name, intensity 0-100; layer_id "all" for every layer; as_layer true keeps it as a non-destructive filter adjustment layer). To use a .cube LUT file on disk, pass lut_path to apply_filter — it is imported into the local LUT library and applied.',
    '- The user can upload image or text files in chat. Uploaded images appear as input_image and are listed under [本条消息的附件] / [本会话可用附件] with an attachment_id. Pass that exact attachment_id to image tools; never invent one.',
    '- Replacing a picture inside a red annotation box (红框): when the user asks to replace the picture in the red box with an uploaded image, call replace_red_boxes_with_image with the uploaded image attachment_id. It detects red boxes, replaces each inner picture with the uploaded image (fit "cover" by default) and removes the red box outline. Do NOT say you cannot import a desktop image — the user attaches it in chat. If you want to inspect coordinates first, call find_red_boxes.',
    '- For any other rectangular region, use replace_region_with_image with attachment_id and document-pixel x, y, width, height. Prefer fit "cover" and small radii; do not use stretch unless asked. Do not use add_shape to fake an image.',
    '- When the user uploads a screenshot and asks to edit a red box in it, the current document is normally that screenshot. Check get_document_state if you are unsure which document is active before editing.',
    '- Keep it efficient: usually 1-4 tool calls, then a short plain-text summary of what changed (the final message has no tool call).',
    '- Reply in the same language the user wrote in. Be concise.',
    '- If the request cannot be done with the available tools, say so plainly instead of pretending.'
  ].join('\n');

  function aiToolDef(name, description, properties, required) {
    return { type: 'function', function: { name, description, parameters: { type: 'object', properties: properties || {}, required: required || [] } } };
  }

  const AI_TOOLS = [
    aiToolDef('get_document_state', 'Return the current document state: name, width, height, zoom, active_layer_id, the layers array (id, name, type, visible, opacity, blendMode) and selection (or null). Call this if you need to re-check the document after edits.', {}, []),
    aiToolDef('apply_adjustment', 'Apply a pixel adjustment to one layer (layer_id omitted = active layer) or to every layer (layer_id "all"). Types: "brightness-contrast" (brightness, contrast: -100..100, omitted = 0), "hue-saturation" (hue -180..180, saturation -100..100, lightness -100..100, omitted = 0), "invert" (amount 0..100, default 100), "desaturate" (black & white; amount 0..100, default 100), "blur" (radius 0..60 px, default 5), "sharpen" (amount 0..200, default 80). Values are clamped; an adjustment that would change nothing is rejected. Adds an undo step "AI: <name>".', {
      type: { type: 'string', enum: ['brightness-contrast', 'hue-saturation', 'invert', 'desaturate', 'blur', 'sharpen'], description: 'Which adjustment to apply.' },
      layer_id: { type: 'string', description: 'Layer id from the document summary, or "all" for every layer. Omit to use the active layer.' },
      brightness: { type: 'number', description: 'brightness-contrast: -100..100 (default 0).' },
      contrast: { type: 'number', description: 'brightness-contrast: -100..100 (default 0).' },
      hue: { type: 'number', description: 'hue-saturation: -180..180 (default 0).' },
      saturation: { type: 'number', description: 'hue-saturation: -100..100 (default 0).' },
      lightness: { type: 'number', description: 'hue-saturation: -100..100 (default 0).' },
      amount: { type: 'number', description: 'invert / desaturate / sharpen amount.' },
      radius: { type: 'number', description: 'blur radius in px, 0..60 (default 5).' }
    }, ['type']),
    aiToolDef('set_layer_properties', 'Change one or more properties of a layer: rename (name), opacity 0..100, visible true/false, blend_mode (normal, multiply, screen, overlay, darken, lighten, color-dodge, color-burn, hard-light, soft-light, difference, exclusion, hue, saturation, color, luminosity). Returns only the values that actually changed. Adds an undo step "AI: 图层属性".', {
      layer_id: { type: 'string', description: 'Layer id from the document summary. Omit for the active layer.' },
      name: { type: 'string', description: 'New layer name.' },
      opacity: { type: 'number', description: '0..100.' },
      visible: { type: 'boolean', description: 'true shows the layer, false hides it.' },
      blend_mode: { type: 'string', description: 'Blend mode id, e.g. "screen", "multiply", "soft-light".' }
    }, []),
    aiToolDef('select_layer', 'Make a layer the active layer (the one later tools use when layer_id is omitted). Pass its layer_id or name.', {
      layer_id: { type: 'string', description: 'Layer id from the document summary.' },
      name: { type: 'string', description: 'Layer name (alternative to layer_id).' }
    }, []),
    aiToolDef('add_layer', 'Add a new empty raster layer above the active layer and make it active. Optionally give it a name and fill the whole canvas with a hex colour (useful for glow or colour overlays that you then set to a blend mode such as "screen" or "soft-light" with low opacity). Adds an undo step "AI: 新建图层".', {
      name: { type: 'string', description: 'Layer name (optional).' },
      fill: { type: 'string', description: 'Optional hex fill colour for the whole layer, e.g. "#ffb45a". Omit for a transparent layer.' }
    }, []),
    aiToolDef('duplicate_layer', 'Duplicate a layer (layer_id omitted = active layer). The copy is placed directly above the source and becomes active. Adds an undo step "AI: 复制图层".', {
      layer_id: { type: 'string', description: 'Layer id to duplicate. Omit for the active layer.' }
    }, []),
    aiToolDef('delete_layer', 'Delete a layer (layer_id omitted = active layer). Refuses to delete the last remaining layer. Adds an undo step "AI: 删除图层".', {
      layer_id: { type: 'string', description: 'Layer id to delete. Omit for the active layer.' }
    }, []),
    aiToolDef('add_text', 'Add a text layer above the active layer and make it active. The x you pass is an ANCHOR, not the left edge: with align "center" x is the horizontal centre of the text block (left edge = x − block width / 2), with align "right" x is the right edge, with align "left" x is the left edge. Omit x to centre the text on the document. y is the top of the text block; omit it to place near the top (8% of the height). The block is kept inside the canvas. Example large centred title near the top: {"text":"AURORA","align":"center","x":800,"y":70,"font_size":140,"bold":true,"color":"#FFFFFF"} where 800 is half the document width. Adds an undo step "AI: 添加文字".', {
      text: { type: 'string', description: 'The text to draw. Use \\n for line breaks.' },
      x: { type: 'number', description: 'Horizontal anchor in document pixels: the centre of the block when align is "center", the right edge when "right", the left edge when "left". Omit to centre on the document.' },
      y: { type: 'number', description: 'Top of the text block in document pixels. Omit for 8% of the document height.' },
      font_size: { type: 'number', description: 'Font size in px, 4..500 (default 64).' },
      color: { type: 'string', description: 'Hex colour like "#FFFFFF" or "#ffcc00" (default "#ffffff").' },
      font_family: { type: 'string', description: 'Font family, e.g. "Helvetica Neue", "Arial", "Georgia", "Impact" (default "Helvetica Neue").' },
      bold: { type: 'boolean', description: 'Bold text (default false).' },
      italic: { type: 'boolean', description: 'Italic text (default false).' },
      align: { type: 'string', enum: ['left', 'center', 'right'], description: 'Alignment of lines inside the block and meaning of the x anchor (default "left").' }
    }, ['text']),
    aiToolDef('add_shape', 'Add a filled or stroked rectangle or ellipse shape layer above the active layer and make it active. x, y, width, height are document pixels (top-left origin); the rectangle is clamped to the canvas. Adds an undo step "AI: 添加形状".', {
      kind: { type: 'string', enum: ['rect', 'ellipse'], description: 'Shape kind.' },
      x: { type: 'number', description: 'Left edge in document pixels.' },
      y: { type: 'number', description: 'Top edge in document pixels.' },
      width: { type: 'number', description: 'Width in pixels (> 0).' },
      height: { type: 'number', description: 'Height in pixels (> 0).' },
      fill: { type: 'string', description: 'Fill hex colour (default "#2f8fff"), or "none" for an outline only.' },
      stroke: { type: 'string', description: 'Stroke hex colour (default "#ffffff"), or "none".' },
      stroke_width: { type: 'number', description: 'Stroke width in px, 0..200 (default 0 = no stroke).' },
      radius: { type: 'number', description: 'Corner radius for rect in px (default 0).' }
    }, ['kind', 'x', 'y', 'width', 'height']),
    aiToolDef('move_layer', 'Shift a layer\'s pixels by dx, dy document pixels (negative moves left/up). Works on raster, text and shape layers; for text and shape layers the stored position is updated too. Adds an undo step "AI: 移动图层".', {
      layer_id: { type: 'string', description: 'Layer id to move. Omit for the active layer.' },
      dx: { type: 'number', description: 'Horizontal offset in pixels (negative = left).' },
      dy: { type: 'number', description: 'Vertical offset in pixels (negative = up).' }
    }, ['dx', 'dy']),
    aiToolDef('crop_document', 'Crop the whole document to the rectangle x, y, width, height (document pixels). The rectangle is clamped to the canvas; a crop equal to the whole canvas is rejected. Only use when the user clearly asks to crop. Adds an undo step "AI: 裁剪".', {
      x: { type: 'number', description: 'Left edge in document pixels.' },
      y: { type: 'number', description: 'Top edge in document pixels.' },
      width: { type: 'number', description: 'Crop width in pixels.' },
      height: { type: 'number', description: 'Crop height in pixels.' }
    }, ['x', 'y', 'width', 'height']),
    aiToolDef('set_selection', 'Change the document selection. Use mode "all" (select everything), "none" (deselect) or "invert" (invert the current selection), OR set shape "rect"/"ellipse" with x, y, width, height (and optional feather 0..100 px) to select a region. Adds an undo step "AI: 选区".', {
      mode: { type: 'string', enum: ['all', 'none', 'invert'], description: 'Selection mode.' },
      shape: { type: 'string', enum: ['rect', 'ellipse'], description: 'Select a rectangular or elliptical region.' },
      x: { type: 'number', description: 'Region left edge (with shape).' },
      y: { type: 'number', description: 'Region top edge (with shape).' },
      width: { type: 'number', description: 'Region width (with shape).' },
      height: { type: 'number', description: 'Region height (with shape).' },
      feather: { type: 'number', description: 'Feather radius in px, 0..100 (default 0).' }
    }, []),
    aiToolDef('find_red_boxes', 'Detect red rectangular annotation boxes in the current document (for example a red box a user drew around a thumbnail). Returns each box: index, outer {x,y,w,h}, border thickness, inner {x,y,w,h} (the picture area inside the box), background and border color. Read-only. Coordinates are document pixels. Call this before replacing content inside red boxes.', {}, []),
    aiToolDef('replace_region_with_image', 'Replace a rectangular region of the document with an uploaded image. Creates a new layer above the top layer and draws the attachment inside x, y, width, height (document pixels). fit "cover" (default) fills the rectangle and crops overflow; "contain" fits inside; "stretch" distorts. Covers existing pixels in the rectangle but deletes no layer. attachment_id is from the user message. Adds one undo step.', {
      attachment_id: { type: 'string', description: 'Attachment id from the user message (e.g. "att_...").' },
      x: { type: 'number', description: 'Left edge in document pixels.' },
      y: { type: 'number', description: 'Top edge in document pixels.' },
      width: { type: 'number', description: 'Region width in pixels (> 0).' },
      height: { type: 'number', description: 'Region height in pixels (> 0).' },
      fit: { type: 'string', enum: ['cover', 'contain', 'stretch'], description: 'How the image fits the rectangle. Default "cover".' },
      radius: { type: 'number', description: 'Optional corner radius in px for the placed image (0..200, default 0).' },
      name: { type: 'string', description: 'Optional layer name.' }
    }, ['attachment_id', 'x', 'y', 'width', 'height']),
    aiToolDef('replace_red_boxes_with_image', 'Replace the pictures inside red rectangular annotation boxes in the current screenshot with an uploaded image. Detects the red boxes automatically, finds the content rectangle inside each box, draws the attachment (fit "cover" by default) and by default removes the red box outline by painting it with the sampled background color. Use this for requests like "replace the image in the red box with my uploaded image". attachment_id is from the user message. Adds one undo step.', {
      attachment_id: { type: 'string', description: 'Attachment id from the user message (e.g. "att_...").' },
      fit: { type: 'string', enum: ['cover', 'contain', 'stretch'], description: 'How the image fits each inner picture rectangle. Default "cover".' },
      indexes: { type: 'array', items: { type: 'number' }, description: 'Optional 1-based box indexes to replace. Omit to replace all red boxes.' },
      remove_boxes: { type: 'boolean', description: 'Remove the red box outlines by filling them with the sampled background. Default true.' },
      radius: { type: 'number', description: 'Optional corner radius in px for the placed image (0..200, default 0).' },
      name: { type: 'string', description: 'Optional layer name.' }
    }, ['attachment_id']),
    aiToolDef('snapshot', 'Save a named snapshot of the current document (layers, pixels, selection, groups) for photo_diff and photo_restore_snapshot. Returns snapshot_id. Snapshots are kept in memory for the MCP process (up to 24).', {
      name: { type: 'string', description: 'Optional snapshot label.' }
    }, []),
    aiToolDef('list_snapshots', 'List the snapshots saved for the active document: snapshot_id, label, size, layer_count, created_at.', {}, []),
    aiToolDef('restore_snapshot', 'Restore the document to a snapshot saved by photo_snapshot (adds one undoable history step).', {
      snapshot_id: { type: 'string', description: 'snapshot_id returned by photo_snapshot.' }
    }, ['snapshot_id']),
    aiToolDef('inspect', 'Inspect the composited document pixels read-only: mean colour, alpha coverage, content bounding box, top colours, brightness stats, and optional pixel samples. Optionally pass a region {x,y,width,height} or top-level x/y/width/height; points is an array of {x,y}; histogram=true adds a 16-bin brightness histogram. Use before/after edits to verify colours and geometry.', {
      region: { type: 'object', description: 'Optional region {x, y, width, height} in document pixels.' },
      x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' },
      points: { type: 'array', items: { type: 'object' }, description: 'Optional pixel sample points [{x,y}, ...].' },
      top_colors: { type: 'number', description: 'How many top colours to report (default 6, max 20).' },
      histogram: { type: 'boolean', description: 'Include a 16-bin brightness histogram.' }
    }, []),
    aiToolDef('assert', 'Run declarative verification checks against the current document. Each check has a type: size {width?,height?}; pixel {x,y,color,tolerance}; region_color {x,y,width,height,color,tolerance,threshold}; no_red_boxes; layer_exists {layer_id?|name?,layer_type?}; layer_count {equals?|at_least?|at_most?}; text_contains {text} (runs local OCR); history_contains {text}. Returns ok=true only when all checks pass, with per-check details. Optional rollback_on_fail=true undoes the last history step(s) (rollback_steps, default 1) when any check fails.', {
      checks: { type: 'array', items: { type: 'object' }, description: 'Array of check objects; each requires a type.' },
      rollback_on_fail: { type: 'boolean', description: 'Undo the last history step(s) if any check fails.' },
      rollback_steps: { type: 'number', description: 'How many history steps to undo on failure (default 1).' }
    }, ['checks']),
    aiToolDef('diff', 'Compare the current composite to a snapshot (snapshot_id), the previous history state (against "previous", default), or the saved state (against "saved"). Returns changed_pixels, changed_fraction, changed bbox, max_delta and mean_delta; threshold defaults to 0.', {
      snapshot_id: { type: 'string', description: 'Compare against a snapshot from photo_snapshot.' },
      against: { type: 'string', enum: ['previous', 'saved'], description: 'Compare against the previous history state or the saved state.' },
      threshold: { type: 'number', description: 'Per-channel difference above which a pixel counts as changed (0..255, default 0).' }
    }, []),
    aiToolDef('edit_report', 'Create a verifiable Change Evidence Bundle for an edit. Compares before/after snapshots or history states and records SHA-256, pixel diff metrics, diff bbox, tool-call trace and assertions. Returns report_id and the full JSON report; use photo_export_report to save JSON/HTML/PNG files.', {
      before_snapshot: { type: 'string', description: 'Optional snapshot_id for the before state.' },
      after_snapshot: { type: 'string', description: 'Optional snapshot_id for the after state.' },
      history_step: { type: 'number', description: 'Optional 0-based history index; compares step-1 to step.' },
      title: { type: 'string', description: 'Optional report title.' },
      threshold: { type: 'number', description: 'Per-channel diff threshold 0..255 (default 0).' },
      assertions: { type: 'array', items: { type: 'object' }, description: 'Optional photo_assert checks to run against the after state.' }
    }, []),
    aiToolDef('goto_history', 'Move the active document to an existing history state without deleting later history (redo remains available). Use for deterministic rollback after an evidence report.', {
      history_index: { type: 'number', description: '0-based history index from photo_get_document_state or the evidence report.' }
    }, ['history_index']),
    aiToolDef('import_generated_layer', 'Add an AI/generated result as a new raster layer/candidate without overwriting existing pixels. Records model, prompt, seed, duration and license metadata. image_path is supplied by the MCP layer; in-app calls can use attachment_id.', {
      attachment_id: { type: 'string', description: 'Image attachment id (in-app only).' },
      name: { type: 'string' }, model: { type: 'string' }, prompt: { type: 'string' },
      seed: { type: 'number' }, license: { type: 'string' }, duration_ms: { type: 'number' },
      x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' },
      fit: { type: 'string', enum: ['cover', 'contain', 'stretch'] }, radius: { type: 'number' }
    }, []),
    aiToolDef('list_candidates', 'List AI result candidates/layers for the active document, including selection state and provenance metadata.', {}, []),
    aiToolDef('select_candidate', 'Select one AI candidate by candidate_id or layer_id. Other candidate layers are hidden; the chosen candidate becomes visible and active.', {
      candidate_id: { type: 'string' }, layer_id: { type: 'string' }
    }, []),
    aiToolDef('compare_candidates', 'Compare all AI candidates against the document with candidates hidden. Returns each candidate layer, provenance metadata and pixel-diff bbox/metrics.', {}, []),
    aiToolDef('get_selection_context', 'Return the user-facing bridge context: active layer, selection bbox, selected candidate, visible layers and recent comments. Use this to act on what the user selected on the canvas.', {}, []),
    aiToolDef('focus_region', 'Show the user where an Agent result is located by highlighting a rectangular region and selecting it. Adds an undoable selection step; does not alter pixels.', {
      x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' },
      message: { type: 'string', description: 'Optional short message shown to the user.' }
    }, ['x', 'y', 'width', 'height']),
    aiToolDef('add_comment', 'Add a review comment anchored to a layer and/or document region. Agents can reply through resolve_comment after making the requested edit.', {
      layer_id: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' },
      text: { type: 'string' }, author: { type: 'string', enum: ['user', 'agent'] }
    }, ['text']),
    aiToolDef('list_comments', 'List review comments for the active document, including resolved state and agent replies.', {}, []),
    aiToolDef('resolve_comment', 'Reply to and resolve a review comment after the corresponding edit is complete.', {
      comment_id: { type: 'string' }, reply: { type: 'string' }
    }, ['comment_id']),
    aiToolDef('update_text', 'Update an existing text layer in place: text, font_size, font_family, color, bold, italic, align, x, y. x/y are the top-left of the text block (same convention as add_text). Re-renders the text layer and adds an undo step "AI: 修改文字".', {
      layer_id: { type: 'string', description: 'Text layer id from the document state. Omit for the active layer.' },
      name: { type: 'string', description: 'Text layer name (alternative to layer_id).' },
      text: { type: 'string', description: 'New text content.' },
      font_size: { type: 'number', description: 'Font size in px, 4..500.' },
      font_family: { type: 'string', description: 'Font family name.' },
      color: { type: 'string', description: 'Hex colour like "#FFFFFF".' },
      bold: { type: 'boolean' }, italic: { type: 'boolean' },
      align: { type: 'string', enum: ['left', 'center', 'right'] },
      x: { type: 'number', description: 'New left edge of the text block in document pixels.' },
      y: { type: 'number', description: 'New top edge of the text block in document pixels.' }
    }, []),
    aiToolDef('resize_document', 'Resize the document to width/height (one may be omitted to preserve aspect). fit "stretch" scales every layer and keeps layers editable; "cover" fills the target and crops (flattens to one layer); "contain" fits inside (flattens). Adds an undo step "AI: 缩放文档".', {
      width: { type: 'number' }, height: { type: 'number' },
      fit: { type: 'string', enum: ['stretch', 'cover', 'contain'], description: 'Default "stretch".' }
    }, []),
    aiToolDef('add_adjustment_layer', 'Add a non-destructive adjustment layer above the active layer. It applies its adjustment to all layers below it and can be hidden, faded or changed later. Same adjustment types and fields as apply_adjustment.', {
      type: { type: 'string', enum: ['brightness-contrast', 'hue-saturation', 'invert', 'desaturate', 'blur', 'sharpen'] },
      brightness: { type: 'number' }, contrast: { type: 'number' }, hue: { type: 'number' }, saturation: { type: 'number' },
      lightness: { type: 'number' }, amount: { type: 'number' }, radius: { type: 'number' },
      name: { type: 'string' }, opacity: { type: 'number', description: '0..100 (default 100).' }
    }, ['type']),
    aiToolDef('update_adjustment_layer', 'Change the type or parameters of an existing adjustment layer. Only the fields you pass are changed.', {
      layer_id: { type: 'string' }, name: { type: 'string' },
      type: { type: 'string', enum: ['brightness-contrast', 'hue-saturation', 'invert', 'desaturate', 'blur', 'sharpen'] },
      brightness: { type: 'number' }, contrast: { type: 'number' }, hue: { type: 'number' }, saturation: { type: 'number' },
      lightness: { type: 'number' }, amount: { type: 'number' }, radius: { type: 'number' }
    }, []),
    aiToolDef('add_mask', 'Create a layer mask on a layer from the current selection (white = visible). Use photo_set_selection first. Optional invert=true reverses the mask. Adds an undo step "AI: 添加蒙版".', {
      layer_id: { type: 'string' }, name: { type: 'string' },
      invert: { type: 'boolean', description: 'Invert the mask.' }
    }, []),
    aiToolDef('remove_mask', 'Remove the layer mask from a layer (adds an undo step).', {
      layer_id: { type: 'string' }, name: { type: 'string' }
    }, []),
    aiToolDef('create_group', 'Create a layer group and put the given layers (default: the active layer) in it. Group visibility toggles all its layers together.', {
      name: { type: 'string' },
      layer_ids: { type: 'array', items: { type: 'string' }, description: 'Layer ids to put in the group; default = active layer.' }
    }, []),
    aiToolDef('set_group_properties', 'Rename a group or change its visible/collapsed state.', {
      group_id: { type: 'string' }, new_name: { type: 'string' },
      visible: { type: 'boolean' }, collapsed: { type: 'boolean' }
    }, ['group_id']),
    aiToolDef('set_layer_group', 'Move a layer into a group, or out of its group when group_id is null/empty.', {
      layer_id: { type: 'string' }, group_id: { type: 'string' }
    }, []),
    aiToolDef('remove_group', 'Remove a layer group (its layers stay in the document, just ungrouped).', {
      group_id: { type: 'string' }
    }, ['group_id']),
    aiToolDef('select_subject', 'Detect the subject against a roughly flat or gradient background using local border-colour flood fill (no network, no model). Sets the document selection to the subject mask. Returns the subject bbox and pixel counts. Works best on product shots with a clean background; adjustable tolerance 0..120 (default 32).', {
      tolerance: { type: 'number', description: 'Colour tolerance 0..120 (default 32).' },
      reuse_selection: { type: 'boolean', description: 'Reuse an existing selection instead of re-detecting (default true).' }
    }, []),
    aiToolDef('remove_background', 'Make the background transparent using the current selection (or auto-detect the subject first). Applies the subject mask to the active layer, or to all visible non-adjustment layers when no layer_id is given. Adds an undo step "AI: 移除背景".', {
      layer_id: { type: 'string' }, name: { type: 'string' },
      tolerance: { type: 'number' }, reuse_selection: { type: 'boolean' }
    }, []),
    aiToolDef('replace_background', 'Remove the current background (using the selection or auto subject detection) and add a new bottom background layer filled with a hex colour, or an image from a local absolute path (image_path, cover fit). Adds an undo step "AI: 替换背景".', {
      color: { type: 'string', description: 'Hex colour like "#ffffff".' },
      image_path: { type: 'string', description: 'Absolute path to a local background image (alternative to color).' },
      name: { type: 'string' }, tolerance: { type: 'number' }, reuse_selection: { type: 'boolean' }
    }, []),
    aiToolDef('detect_text', 'Run local offline OCR (tesseract.js chi_sim+eng) on the composited document. Returns the full text and lines with bbox {x,y,w,h} in document pixels and confidence. Stores the result for photo_replace_text index / match lookup. Read-only; the first call may take a few seconds.', {
      min_confidence: { type: 'number', description: 'Optional minimum confidence 0..100.' }
    }, []),
    aiToolDef('analyze_text_style', 'Estimate the typography of one OCR text line (or a bbox) from its pixels: font size, weight (stroke thickness), colour, letter spacing, slant angle, background (solid or vertical gradient) and ranked candidate system fonts (glyph correlation NCC). Read-only. Call photo_detect_text first and pass index / match, or pass bbox + text. photo_replace_text with auto_style / keep_layout already runs this internally; use this tool when you want to inspect the estimate or override one property.', {
      index: { type: 'number', description: '0-based line index from photo_detect_text.' },
      match: { type: 'string', description: 'Substring of the OCR line to analyse.' },
      bbox: { type: 'object', description: 'Alternative region {x,y,w,h} in document pixels (pass text too).' },
      text: { type: 'string', description: 'Line text used for glyph matching (default: the detected OCR line text).' },
      min_confidence: { type: 'number', description: 'Optional OCR minimum confidence 0..100 when detection runs.' },
      min_font_score: { type: 'number', description: 'Optional 0..1 glyph-correlation threshold; below it needs_manual_font is true (default 0.4).' }
    }, []),
    aiToolDef('replace_text', 'Replace one detected text line in place on a new layer; adds an undo step "AI: 替换文字". Call photo_detect_text first and pass index (0-based) or match (substring), or pass bbox directly. Basic mode covers the old line with a sampled/given flat background and draws the new text at matched size/colour. Smart mode (auto_style:true) estimates the original typography — candidate system fonts by glyph correlation, font size, weight, colour, letter spacing, slant, and background (solid or vertical gradient) — and redraws with it; keep_layout:true additionally places each new character at the original character centres and baseline with the original slant, so the layout stays the same. Smart mode verifies the result: the pixel diff must stay inside the target region (± tolerance) and OCR must read the new text back (pass ocr:false to skip the OCR re-check); on failure the edit is rolled back automatically and the result has ok:false, rolled_back:true.', {
      text: { type: 'string', description: 'New text content (single line for smart mode).' },
      index: { type: 'number', description: '0-based line index from photo_detect_text.' },
      match: { type: 'string', description: 'Substring of the OCR line to replace.' },
      bbox: { type: 'object', description: 'Alternative region {x,y,w,h} in document pixels.' },
      auto_style: { type: 'boolean', description: 'true = estimate font/size/weight/colour/spacing/slant/background from the original text and redraw with them.' },
      keep_layout: { type: 'boolean', description: 'true = place each new character at the original character centres and baseline (implies style analysis), keeping the original slant and layout.' },
      font_size: { type: 'number' }, font_family: { type: 'string' },
      font_weight: { type: 'number', description: '100..900 (400 Regular, 500 Medium, 600 Semibold, 700 Bold); overrides the estimated weight.' },
      bold: { type: 'boolean' }, italic: { type: 'boolean' },
      color: { type: 'string', description: 'Text hex colour (default sampled / estimated from the old text).' },
      background: { type: 'string', description: 'Cover colour (default sampled / estimated from the border around the line).' },
      padding: { type: 'number', description: 'Cover padding in px (default 12% of line height).' },
      letter_spacing: { type: 'number', description: 'Extra letter spacing in px (default estimated).' },
      angle: { type: 'number', description: 'Rotation in degrees (default estimated from the original baseline).' },
      source_text: { type: 'string', description: 'Original line text when using bbox without OCR (needed for style analysis).' },
      verify: { type: 'boolean', description: 'Run diff + OCR verification (default true in smart mode). Set false to skip.' },
      ocr: { type: 'boolean', description: 'false = skip the OCR re-check in verification (the diff check still runs).' },
      tolerance: { type: 'number', description: 'Allowed diff bbox overflow around the cover region in px (default max(3, 8% of line height)).' },
      diff_threshold: { type: 'number', description: 'Per-pixel delta above which a pixel counts as changed (default 0).' }
    }, ['text']),
    aiToolDef('redact_sensitive', 'Find sensitive text with local OCR (phone numbers, ID numbers, e-mail, long numbers; or custom patterns / keywords / all=true) and pixelate those regions on a new "隐私打码" layer. Pass boxes for manual regions. Returns matches and count. Adds an undo step.', {
      patterns: { type: 'array', items: { type: 'string' }, description: 'Custom regular expressions.' },
      keywords: { type: 'array', items: { type: 'string' } },
      all: { type: 'boolean', description: 'Redact every OCR line.' },
      boxes: { type: 'array', items: { type: 'object' } },
      padding: { type: 'number' }, block_size: { type: 'number' }
    }, []),
    aiToolDef('list_filters', 'List the offline photo filters: the 25 built-in filters plus any imported .cube LUTs, each with id, Chinese name, category, description and default_intensity. Imported LUTs have imported:true and lut:{type,size,title}. Call this to discover filter ids for apply_filter. Read-only.', {}, []),
    aiToolDef('apply_filter', 'Apply an offline photo filter or imported .cube LUT to a layer (layer_id omitted = active layer; layer_id "all" = every non-adjustment layer), or add a non-destructive filter adjustment layer above the active layer (as_layer: true). filter accepts an id ("vintage", "teal-orange", "lut:<slug>") or a Chinese name ("复古", "青橙") — call list_filters for the full list. Alternatively pass lut_path (absolute path to a .cube 1D/3D LUT file): it is imported into the local LUT library and applied in one step. intensity is 0..100 (default = the filter\'s default_intensity). Adds an undo step "AI: 滤镜 · <name>".', {
      filter: { type: 'string', description: 'Filter id, imported LUT id ("lut:<slug>") or Chinese name, e.g. "vintage" or "复古". Omit when lut_path is given.' },
      lut_path: { type: 'string', description: 'Absolute path to a .cube LUT file (1D or 3D). Imports it into the local LUT library and applies it (overrides filter).' },
      intensity: { type: 'number', description: '0..100; omit to use the filter default.' },
      layer_id: { type: 'string', description: 'Layer id from the document summary, or "all" for every layer. Omit to use the active layer.' },
      as_layer: { type: 'boolean', description: 'true = add a non-destructive filter adjustment layer above the active layer instead of changing pixels.' },
      name: { type: 'string', description: 'Layer name when as_layer is true (default "滤镜 · <name>").' }
    }, [])
  ];

  /* ---- argument helpers (validate + clamp, never eval) ---- */

  function aiIsPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

  function aiReadNumber(args, key, label) {
    const raw = args[key];
    if (raw === undefined || raw === null || raw === '') return { missing: true };
    let n = NaN;
    if (typeof raw === 'number') n = raw;
    else if (typeof raw === 'string' && raw.trim() !== '') n = Number(raw);
    if (!Number.isFinite(n)) return { error: `${label || key} 必须是有限数字（收到 ${JSON.stringify(raw)}）。` };
    return { value: n };
  }

  function aiReadBool(args, key) {
    const raw = args[key];
    if (raw === undefined || raw === null || raw === '') return { missing: true };
    if (typeof raw === 'boolean') return { value: raw };
    if (raw === 'true') return { value: true };
    if (raw === 'false') return { value: false };
    return { error: `${key} 必须是 true 或 false（收到 ${JSON.stringify(raw)}）。` };
  }

  function aiReadColor(raw, label) {
    if (raw === undefined || raw === null || raw === '') return { missing: true };
    if (typeof raw !== 'string') return { error: `${label} 必须是十六进制颜色，例如 "#ff8800"（收到 ${JSON.stringify(raw)}）。` };
    let s = raw.trim().toLowerCase();
    if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    if (/^[0-9a-f]{6}$/.test(s)) s = '#' + s;
    if (/^#[0-9a-f]{6}$/.test(s)) return { value: s };
    return { error: `${label} 必须是十六进制颜色，例如 "#ff8800"（收到 ${JSON.stringify(raw)}）。` };
  }

  function aiLayerList(doc) {
    return doc.layers.map((l) => `${l.id} (“${l.name}”)`).join(', ');
  }

  function aiResolveLayer(doc, args, allowAll) {
    const raw = args.layer_id;
    if (raw === undefined || raw === null || raw === '') return { layer: activeLayer(doc) };
    if (typeof raw !== 'string' && typeof raw !== 'number') return { error: 'layer_id 必须是字符串。' };
    const key = String(raw).trim();
    if (key.toLowerCase() === 'all' || key.toLowerCase() === 'all layers') {
      if (allowAll) return { all: true };
      return { error: 'layer_id "all" 只能用于 apply_adjustment；请传入单个图层 id。' };
    }
    const layer = doc.layers.find((l) => l.id === key) || doc.layers.find((l) => l.name.toLowerCase() === key.toLowerCase());
    if (!layer) return { error: `找不到图层 "${key}"。现有图层：${aiLayerList(doc)}。` };
    return { layer };
  }

  function textLayerBBox(t) {
    if (!t) return null;
    const b = PS.textBounds(t);
    // text.x is always the left edge of the text block; align only shifts the lines inside it.
    return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) };
  }

  function layerAlphaBBox(canvas) {
    if (!canvas || !canvas.width || !canvas.height) return null;
    let img;
    try { img = PS.readPixels(canvas); } catch (_) { return null; }
    const d = img.data, W = canvas.width, H = canvas.height;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) {
      const row = y * W * 4;
      for (let x = 0; x < W; x++) {
        if (d[row + x * 4 + 3] > 0) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return null;
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  function layerBBox(doc, layer) {
    if (!layer) return null;
    if (layer.type === 'text' && layer.text) return textLayerBBox(layer.text);
    if (layer.type === 'shape' && layer.shape) {
      const r = PS.normalizeRect(layer.shape.x, layer.shape.y, layer.shape.w, layer.shape.h);
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
    }
    if (layer.type === 'adjustment') return { x: 0, y: 0, w: doc.width, h: doc.height };
    return layerAlphaBBox(layer.canvas);
  }

  function aiLayerInfo(layer, doc, index) {
    const info = { id: layer.id, name: layer.name, type: layer.type, visible: layer.visible, opacity: Math.round(layer.opacity), blendMode: layer.blendMode };
    if (index != null) info.index = index;
    if (doc) {
      info.bbox = layerBBox(doc, layer);
      if (layer.mask) info.has_mask = true;
      if (layer.groupId) info.group_id = layer.groupId;
      if (layer.adjustment) info.adjustment = { type: layer.adjustment.type, params: { ...(layer.adjustment.params || {}) } };
    }
    return info;
  }

  function aiDocState(doc) {
    const sel = doc.selection && doc.selection.bounds ? doc.selection.bounds : null;
    const groups = (doc.groups || []).map((g) => ({ id: g.id, name: g.name, visible: g.visible !== false, collapsed: Boolean(g.collapsed) }));
    return {
      name: doc.name,
      width: doc.width,
      height: doc.height,
      zoom: Math.round(doc.zoom * 1000) / 1000,
      active_layer_id: doc.activeLayerId,
      layers: doc.layers.map((l, i) => {
        const info = aiLayerInfo(l, doc, i);
        if (l.type === 'text' && l.text) {
          info.text = String(l.text.text || '');
          info.text_style = {
            fontFamily: l.text.fontFamily, fontSize: l.text.fontSize, bold: Boolean(l.text.bold), italic: Boolean(l.text.italic),
            color: l.text.color, align: l.text.align || 'left', anchor_x: l.text.x, anchor_y: l.text.y
          };
        }
        if (l.type === 'shape' && l.shape) info.shape = { kind: l.shape.kind, x: Math.round(l.shape.x), y: Math.round(l.shape.y), w: Math.round(l.shape.w), h: Math.round(l.shape.h), fill: l.shape.fill || null, stroke: l.shape.stroke || null, strokeWidth: l.shape.strokeWidth || 0, radius: l.shape.radius || 0 };
        return info;
      }),
      groups,
      layer_count: doc.layers.length,
      selection: sel ? { kind: doc.selection.kind || 'rect', x: sel.x, y: sel.y, w: sel.w, h: sel.h } : null
    };
  }

  function aiAfterToolChange() {
    renderCanvas();
    renderLayers();
    renderProperties();
    updateStatus();
    updateAiContext();
  }

  /* ---- attachments + red-box image replacement helpers ---- */

  function aiHexFromRgb(r, g, b) {
    const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return '#' + h(r) + h(g) + h(b);
  }

  function aiFindAttachment(id) {
    const key = String(id == null ? '' : id).trim();
    if (!key) return null;
    const pools = [];
    if (Array.isArray(state.ai.pendingAttachments)) pools.push(state.ai.pendingAttachments);
    for (const s of state.ai.sessions || []) {
      if (s && s.attachments && typeof s.attachments === 'object') pools.push(Object.values(s.attachments));
    }
    for (const pool of pools) {
      for (const a of pool) if (a && a.id === key) return a;
    }
    return null;
  }

  function aiDetectRedBoxes(doc) {
    if (!doc) return { ok: false, error: '没有打开的文档。' };
    const w = doc.width, h = doc.height;
    if (!w || !h) return { ok: false, error: '文档为空。' };
    let comp;
    try { comp = composeDoc(doc, w, h, { noPreview: true }); }
    catch (err) { return { ok: false, error: '无法读取文档像素：' + (err && err.message ? err.message : String(err)) }; }
    let data;
    try { data = comp.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data; }
    catch (err) { return { ok: false, error: '无法读取文档像素：' + (err && err.message ? err.message : String(err)) }; }
    const total = w * h;
    const mask = new Uint8Array(total);
    for (let p = 0; p < total; p++) {
      const i = p * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a >= 180 && r >= 170 && g < 160 && b < 160 && r - g >= 60 && r - b >= 60) mask[p] = 1;
    }
    const seen = new Uint8Array(total);
    const raw = [];
    for (let p = 0; p < total; p++) {
      if (!mask[p] || seen[p]) continue;
      const stack = [p];
      seen[p] = 1;
      let count = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
      while (stack.length) {
        const q = stack.pop();
        const y = Math.floor(q / w), x = q - y * w;
        count++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (x > 0 && mask[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; stack.push(q - 1); }
        if (x < w - 1 && mask[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; stack.push(q + 1); }
        if (y > 0 && mask[q - w] && !seen[q - w]) { seen[q - w] = 1; stack.push(q - w); }
        if (y < h - 1 && mask[q + w] && !seen[q + w]) { seen[q + w] = 1; stack.push(q + w); }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (count < 120 || bw < 20 || bh < 20) continue;
      if (count / (bw * bh) > 0.42) continue;
      raw.push({ x0, y0, x1: x1 + 1, y1: y1 + 1, count });
    }
    raw.sort((a, b) => (a.x0 - b.x0) || (a.y0 - b.y0));
    const boxes = [];
    for (const c of raw) {
      const bw = c.x1 - c.x0, bh = c.y1 - c.y0;
      const midX = Math.floor((c.x0 + c.x1) / 2), midY = Math.floor((c.y0 + c.y1) / 2);
      let l = 0, rr = 0, t = 0, b = 0;
      for (let x = c.x0; x < c.x1 && mask[midY * w + x]; x++) l++;
      for (let x = c.x1 - 1; x >= c.x0 && mask[midY * w + x]; x--) rr++;
      for (let y = c.y0; y < c.y1 && mask[y * w + midX]; y++) t++;
      for (let y = c.y1 - 1; y >= c.y0 && mask[y * w + midX]; y--) b++;
      const side = [l, rr, t, b].filter((v) => v > 0).sort((a, b2) => a - b2);
      let border = side.length ? side[Math.floor(side.length / 2)] : 3;
      border = Math.max(1, Math.min(border, Math.floor(Math.min(bw, bh) / 4)));
      const pad = border + 1;
      const ix0 = c.x0 + pad, iy0 = c.y0 + pad, ix1 = c.x1 - pad, iy1 = c.y1 - pad;
      if (ix1 - ix0 < 4 || iy1 - iy0 < 4) continue;
      const counts = new Map();
      let bestKey = 0xffffff, bestCount = -1;
      for (let y = iy0; y < iy1; y += (iy1 - iy0 > 400 ? 2 : 1)) {
        for (let x = ix0; x < ix1; x += (ix1 - ix0 > 400 ? 2 : 1)) {
          const i = (y * w + x) * 4;
          if (data[i + 3] < 20) continue;
          const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
          const n = (counts.get(key) || 0) + 1;
          counts.set(key, n);
          if (n > bestCount) { bestCount = n; bestKey = key; }
        }
      }
      const bgR = (bestKey >> 16) & 255, bgG = (bestKey >> 8) & 255, bgB = bestKey & 255;
      const cm = new Uint8Array(total);
      for (let y = iy0; y < iy1; y++) {
        for (let x = ix0; x < ix1; x++) {
          const i = (y * w + x) * 4;
          if (data[i + 3] < 20) continue;
          const d = Math.max(Math.abs(data[i] - bgR), Math.abs(data[i + 1] - bgG), Math.abs(data[i + 2] - bgB));
          if (d > 12) cm[y * w + x] = 1;
        }
      }
      const cseen = new Uint8Array(total);
      const ccomps = [];
      for (let y = iy0; y < iy1; y++) {
        for (let x = ix0; x < ix1; x++) {
          const p = y * w + x;
          if (!cm[p] || cseen[p]) continue;
          const stack2 = [p];
          cseen[p] = 1;
          let cc = 0, ax0 = x, ay0 = y, ax1 = x, ay1 = y;
          while (stack2.length) {
            const q = stack2.pop();
            const qy = Math.floor(q / w), qx = q - qy * w;
            cc++;
            if (qx < ax0) ax0 = qx;
            if (qx > ax1) ax1 = qx;
            if (qy < ay0) ay0 = qy;
            if (qy > ay1) ay1 = qy;
            if (qx > 0 && cm[q - 1] && !cseen[q - 1]) { cseen[q - 1] = 1; stack2.push(q - 1); }
            if (qx < w - 1 && cm[q + 1] && !cseen[q + 1]) { cseen[q + 1] = 1; stack2.push(q + 1); }
            if (qy > 0 && cm[q - w] && !cseen[q - w]) { cseen[q - w] = 1; stack2.push(q - w); }
            if (qy < h - 1 && cm[q + w] && !cseen[q + w]) { cseen[q + w] = 1; stack2.push(q + w); }
          }
          ccomps.push({ count: cc, x0: ax0, y0: ay0, x1: ax1 + 1, y1: ay1 + 1 });
        }
      }
      let inner = { x: ix0, y: iy0, w: ix1 - ix0, h: iy1 - iy0 };
      if (ccomps.length) {
        ccomps.sort((a, b2) => b2.count - a.count);
        const main = ccomps[0];
        let bx0 = main.x0, by0 = main.y0, bx1 = main.x1, by1 = main.y1;
        for (const cc of ccomps.slice(1)) {
          if (cc.x0 <= bx1 + 2 && cc.x1 >= bx0 - 2 && cc.y0 <= by1 + 2 && cc.y1 >= by0 - 2) {
            bx0 = Math.min(bx0, cc.x0); by0 = Math.min(by0, cc.y0);
            bx1 = Math.max(bx1, cc.x1); by1 = Math.max(by1, cc.y1);
          }
        }
        inner = { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 };
      }
      let borderColor = '#fa5151';
      for (let x = c.x0; x < c.x1; x++) { if (mask[midY * w + x]) { const i = (midY * w + x) * 4; borderColor = aiHexFromRgb(data[i], data[i + 1], data[i + 2]); break; } }
      boxes.push({
        index: boxes.length + 1,
        outer: { x: c.x0, y: c.y0, w: bw, h: bh },
        border,
        inner,
        background: aiHexFromRgb(bgR, bgG, bgB),
        border_color: borderColor
      });
    }
    return {
      ok: true,
      count: boxes.length,
      boxes,
      note: boxes.length ? '检测到 ' + boxes.length + ' 个红色矩形标注框。' : '当前文档中没有发现红色矩形标注框。'
    };
  }

  function aiRoundRectPath(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, Math.min(w, h) / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function aiDrawImageInRect(ctx, img, x, y, w, h, fit, radius, background) {
    const iw = img.naturalWidth || img.width || 1;
    const ih = img.naturalHeight || img.height || 1;
    const f = ['cover', 'contain', 'stretch'].includes(String(fit || '').toLowerCase()) ? String(fit).toLowerCase() : 'cover';
    const r = Math.max(0, Math.min(Number(radius) || 0, Math.min(w, h) / 2));
    ctx.save();
    if (r > 0) { aiRoundRectPath(ctx, x, y, w, h, r); ctx.clip(); }
    else { ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); }
    if (f === 'contain') {
      ctx.fillStyle = background || '#ffffff';
      ctx.fillRect(x, y, w, h);
      const s = Math.min(w / iw, h / ih);
      const dw = iw * s, dh = ih * s;
      ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    } else if (f === 'stretch') {
      ctx.drawImage(img, 0, 0, iw, ih, x, y, w, h);
    } else {
      const s = Math.max(w / iw, h / ih);
      const dw = iw * s, dh = ih * s;
      ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    }
    ctx.restore();
  }

  function aiAddImageLayer(doc, name, opts) {
    let canvas;
    if (opts && opts.copyDoc) canvas = composeDoc(doc, doc.width, doc.height, { noPreview: true });
    else canvas = PS.createCanvas(doc.width, doc.height);
    const layer = createLayer({
      name: name || nextName(doc, '替换图片'),
      type: 'raster',
      canvas,
      meta: opts && opts.meta ? opts.meta : null
    });
    doc.layers.push(layer);
    doc.activeLayerId = layer.id;
    return layer;
  }

  function aiCandidateInfo(doc, candidate) {
    const layer = doc.layers.find((l) => l.id === candidate.layer_id);
    return {
      candidate_id: candidate.id,
      layer_id: candidate.layer_id,
      name: candidate.name,
      selected: Boolean(layer && layer.visible),
      created_at: candidate.created_at,
      source: candidate.source || 'ai',
      model: candidate.model || null,
      prompt: candidate.prompt || null,
      seed: candidate.seed == null ? null : candidate.seed,
      license: candidate.license || null,
      duration_ms: candidate.duration_ms == null ? null : candidate.duration_ms,
      width: doc.width,
      height: doc.height
    };
  }

  function aiRegisterCandidate(doc, layer, args, extra) {
    args = args || {};
    doc.candidates = Array.isArray(doc.candidates) ? doc.candidates : [];
    const candidate = {
      id: 'cand_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
      layer_id: layer.id,
      name: String(args.name || layer.name || '候选方案').slice(0, 120),
      created_at: new Date().toISOString(),
      source: String(args.source || 'ai'),
      model: args.model == null ? null : String(args.model).slice(0, 160),
      prompt: args.prompt == null ? null : String(args.prompt).slice(0, 2000),
      seed: args.seed == null ? null : args.seed,
      license: args.license == null ? null : String(args.license).slice(0, 300),
      duration_ms: args.duration_ms == null ? null : Number(args.duration_ms),
      before_history_index: extra && extra.before_history_index != null ? extra.before_history_index : Math.max(0, doc.historyIndex - 1)
    };
    doc.candidates.push(candidate);
    layer.meta = Object.assign({}, layer.meta || {}, {
      candidate_id: candidate.id,
      source: candidate.source,
      model: candidate.model,
      prompt: candidate.prompt,
      seed: candidate.seed,
      license: candidate.license
    });
    return candidate;
  }

  function aiReadImageAttachment(args) {
    const att = aiFindAttachment(args && args.attachment_id);
    if (!att) return { error: '找不到该附件。请确认 attachment_id 来自用户消息中的“用户上传的附件”列表。' };
    if (att.kind !== 'image' || !att.dataUrl) return { error: '该附件不是可用的图片附件（' + (att.name || '未知') + '）。' };
    return { attachment: att };
  }

  /* ---- the 15 tools: each really edits the document and returns JSON ---- */

  /* ---- verified editing: snapshots, inspect, assert, diff ---- */

  const MCP_SNAPSHOT_LIMIT = 24;
  const mcpSnapshots = new Map();
  let mcpSnapshotSeq = 0;
  const mcpEvidenceReports = new Map();
  let mcpEvidenceSeq = 0;
  const mcpToolTrace = [];
  const MCP_TOOL_TRACE_LIMIT = 400;

  function mcpHashableValue(value, depth) {
    depth = depth || 0;
    if (depth > 5) return '[depth-limit]';
    if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return typeof value === 'string' && value.length > 800 ? value.slice(0, 800) + '…' : value;
    }
    if (Array.isArray(value)) return value.slice(0, 60).map((v) => mcpHashableValue(v, depth + 1));
    if (typeof value === 'object') {
      const out = {};
      for (const key of Object.keys(value).slice(0, 80)) {
        if (/dataurl|data_url|_image/i.test(key)) { out[key] = '[binary-omitted]'; continue; }
        out[key] = mcpHashableValue(value[key], depth + 1);
      }
      return out;
    }
    return String(value);
  }

  function mcpTraceStart(doc, name, args) {
    return {
      id: 'trace_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
      doc_id: doc.id,
      tool: name,
      args: mcpHashableValue(args || {}),
      started_at: new Date().toISOString(),
      started_ms: Date.now(),
      history_before: doc.historyIndex
    };
  }

  function mcpTraceFinish(entry, result) {
    const doc = state.docs.find((d) => d.id === entry.doc_id);
    const finished = Date.now();
    const ok = !(result && result.ok === false);
    const out = {
      id: entry.id,
      doc_id: entry.doc_id,
      tool: entry.tool,
      args: entry.args,
      started_at: entry.started_at,
      finished_at: new Date(finished).toISOString(),
      duration_ms: Math.max(0, finished - entry.started_ms),
      ok,
      error: ok ? null : String((result && result.error) || 'failed').slice(0, 500),
      history_before: entry.history_before,
      history_after: doc ? doc.historyIndex : entry.history_before
    };
    mcpToolTrace.push(out);
    if (mcpToolTrace.length > MCP_TOOL_TRACE_LIMIT) mcpToolTrace.shift();
    return out;
  }

  function mcpBase64Bytes(dataUrl) {
    const m = String(dataUrl || '').match(/^data:[^;,]+(?:;[^,]*)?;base64,(.*)$/s);
    if (!m) return new Uint8Array();
    const raw = atob(m[1]);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  async function mcpSha256DataUrl(dataUrl) {
    const bytes = mcpBase64Bytes(dataUrl);
    if (!bytes.length || !window.crypto || !window.crypto.subtle) return null;
    const digest = await window.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function mcpDiffHeatmapDataUrl(oldData, newData, width, height, threshold) {
    const canvas = PS.createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(width, height);
    const out = image.data;
    for (let i = 0; i < width * height; i++) {
      const p = i * 4;
      const delta = Math.max(
        Math.abs(oldData[p] - newData[p]),
        Math.abs(oldData[p + 1] - newData[p + 1]),
        Math.abs(oldData[p + 2] - newData[p + 2]),
        Math.abs(oldData[p + 3] - newData[p + 3])
      );
      if (delta > threshold) {
        const strength = Math.min(1, 0.28 + delta / 255 * 0.72);
        out[p] = 255;
        out[p + 1] = Math.round(48 * (1 - strength));
        out[p + 2] = 30;
        out[p + 3] = Math.round(255 * strength);
      }
    }
    ctx.putImageData(image, 0, 0);
    return canvas.toDataURL('image/png');
  }

  function mcpSnapshotDoc(doc, label) {
    const id = 'snap_' + (++mcpSnapshotSeq);
    const snap = {
      id, docId: doc.id,
      label: String(label == null ? '' : label).slice(0, 80) || ('快照 ' + mcpSnapshotSeq),
      createdAt: Date.now(),
      width: doc.width, height: doc.height,
      layers: doc.layers.map(cloneLayer),
      activeLayerId: doc.activeLayerId,
      selection: doc.selection,
      groups: JSON.parse(JSON.stringify(doc.groups || [])),
      historyIndex: doc.historyIndex
    };
    mcpSnapshots.set(id, snap);
    while (mcpSnapshots.size > MCP_SNAPSHOT_LIMIT) mcpSnapshots.delete(mcpSnapshots.keys().next().value);
    return snap;
  }

  function mcpDocFromSnapshot(snap) {
    return { id: snap.docId, width: snap.width, height: snap.height, layers: snap.layers, selection: snap.selection, groups: snap.groups || [] };
  }

  function aiResolveRegion(doc, args) {
    let x = 0, y = 0, w = doc.width, h = doc.height;
    const r = args && (args.region || ((args.x != null || args.y != null || args.width != null || args.height != null) ? args : null));
    if (r) {
      x = Number.isFinite(Number(r.x)) ? Math.round(Number(r.x)) : 0;
      y = Number.isFinite(Number(r.y)) ? Math.round(Number(r.y)) : 0;
      w = Number.isFinite(Number(r.width)) ? Math.round(Number(r.width)) : (Number.isFinite(Number(r.w)) ? Math.round(Number(r.w)) : doc.width - x);
      h = Number.isFinite(Number(r.height)) ? Math.round(Number(r.height)) : (Number.isFinite(Number(r.h)) ? Math.round(Number(r.h)) : doc.height - y);
    }
    x = clamp(x, 0, doc.width); y = clamp(y, 0, doc.height);
    w = clamp(w, 0, doc.width - x); h = clamp(h, 0, doc.height - y);
    return { x, y, w, h };
  }

  function aiColorHexFromPixel(r, g, b) {
    return '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
  }

  function aiParseHexColor(raw, label) {
    let s = String(raw == null ? '' : raw).trim();
    if (!s) return { error: (label || 'color') + ' 不能为空。' };
    if (s[0] !== '#') s = '#' + s;
    if (/^#[0-9a-f]{3}$/i.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    if (!/^#[0-9a-f]{6}$/i.test(s)) return { error: (label || 'color') + ' 必须是 #RRGGBB 颜色。' };
    return { hex: s.toLowerCase() };
  }

  function aiInspectDoc(doc, args) {
    args = args || {};
    const region = aiResolveRegion(doc, args);
    if (!region.w || !region.h) return { ok: false, error: '检查区域为空（region 超出文档）。' };
    const comp = composeDoc(doc, doc.width, doc.height, { noPreview: true });
    const data = PS.readPixels(comp).data;
    let sr = 0, sg = 0, sb = 0, opaque = 0, alphaSum = 0, brightSum = 0, minB = 255, maxB = 0;
    let bx0 = doc.width, by0 = doc.height, bx1 = -1, by1 = -1;
    const counts = new Map();
    for (let yy = region.y; yy < region.y + region.h; yy++) {
      for (let xx = region.x; xx < region.x + region.w; xx++) {
        const i = (yy * doc.width + xx) * 4;
        const a = data[i + 3];
        alphaSum += a;
        if (a > 0) {
          sr += data[i]; sg += data[i + 1]; sb += data[i + 2];
          if (xx < bx0) bx0 = xx;
          if (xx > bx1) bx1 = xx;
          if (yy < by0) by0 = yy;
          if (yy > by1) by1 = yy;
        }
        if (a >= 128) {
          opaque++;
          const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
          const cc = counts.get(key);
          if (cc) { cc.n++; cc.r += data[i]; cc.g += data[i + 1]; cc.b += data[i + 2]; }
          else counts.set(key, { n: 1, r: data[i], g: data[i + 1], b: data[i + 2] });
          const b = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
          brightSum += b;
          if (b < minB) minB = b;
          if (b > maxB) maxB = b;
        }
      }
    }
    const total = region.w * region.h;
    const topN = Math.max(1, Math.min(20, Number(args.top_colors) || 6));
    const topColors = Array.from(counts.entries()).sort((a, b) => b[1].n - a[1].n).slice(0, topN).map(([key, c]) => {
      return { hex: aiColorHexFromPixel(c.r / c.n, c.g / c.n, c.b / c.n), count: c.n, fraction: Math.round(c.n / Math.max(1, total) * 10000) / 10000 };
    });
    const points = [];
    if (Array.isArray(args.points)) {
      for (const p of args.points.slice(0, 50)) {
        const px = Math.round(Number(p && p.x)), py = Math.round(Number(p && p.y));
        if (!Number.isFinite(px) || !Number.isFinite(py) || px < 0 || py < 0 || px >= doc.width || py >= doc.height) { points.push({ x: px, y: py, error: '超出文档' }); continue; }
        const i = (py * doc.width + px) * 4;
        points.push({ x: px, y: py, hex: aiColorHexFromPixel(data[i], data[i + 1], data[i + 2]), rgba: [data[i], data[i + 1], data[i + 2], data[i + 3]] });
      }
    }
    const out = {
      ok: true, width: doc.width, height: doc.height, region,
      mean_visible: null,
      alpha_coverage: Math.round(opaque / Math.max(1, total) * 10000) / 10000,
      content_bbox: bx1 >= 0 ? { x: bx0, y: by0, w: bx1 - bx0 + 1, h: by1 - by0 + 1 } : null,
      top_colors: topColors,
      brightness: { mean: opaque ? Math.round(brightSum / opaque * 10) / 10 : 0, min: opaque ? Math.round(minB) : 0, max: opaque ? Math.round(maxB) : 0 },
      points,
      layer_count: doc.layers.length,
      active_layer_id: doc.activeLayerId
    };
    // mean over visible (alpha > 0) pixels only; report alpha coverage separately.
    const visibleCount = (() => { let c = 0; for (let yy = region.y; yy < region.y + region.h; yy++) for (let xx = region.x; xx < region.x + region.w; xx++) if (data[(yy * doc.width + xx) * 4 + 3] > 0) c++; return c; })();
    if (visibleCount) out.mean_visible = { r: Math.round(sr / visibleCount), g: Math.round(sg / visibleCount), b: Math.round(sb / visibleCount) };
    out.mean_visible_hex = out.mean_visible ? aiColorHexFromPixel(out.mean_visible.r, out.mean_visible.g, out.mean_visible.b) : null;
    if (args.histogram) {
      const bins = new Array(16).fill(0);
      for (let yy = region.y; yy < region.y + region.h; yy++) for (let xx = region.x; xx < region.x + region.w; xx++) {
        const i = (yy * doc.width + xx) * 4;
        if (data[i + 3] < 128) continue;
        const b = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        bins[Math.min(15, Math.floor(b / 16))]++;
      }
      out.histogram = bins;
    }
    return out;
  }

  function aiDiffImageData(a, b, w, h, threshold) {
    let changed = 0, sum = 0, maxD = 0;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      const d = Math.max(Math.abs(a[p] - b[p]), Math.abs(a[p + 1] - b[p + 1]), Math.abs(a[p + 2] - b[p + 2]), Math.abs(a[p + 3] - b[p + 3]));
      if (d > maxD) maxD = d;
      if (d > threshold) {
        changed++; sum += d;
        const x = i % w, y = Math.floor(i / w);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    return {
      changed_pixels: changed,
      changed_fraction: Math.round(changed / Math.max(1, w * h) * 100000) / 100000,
      bbox: x1 >= 0 ? { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : null,
      max_delta: maxD,
      mean_delta: changed ? Math.round(sum / changed * 10) / 10 : 0
    };
  }

  function aiDiffDoc(doc, args) {
    args = args || {};
    let base = null, against = 'previous', snapId = null;
    if (args.snapshot_id) {
      const snap = mcpSnapshots.get(String(args.snapshot_id));
      if (!snap) return { ok: false, error: '找不到 snapshot_id：' + args.snapshot_id };
      if (snap.width !== doc.width || snap.height !== doc.height) return { ok: false, error: '快照尺寸与当前文档不同。' };
      base = mcpDocFromSnapshot(snap); against = 'snapshot'; snapId = snap.id;
    } else if (args.against === 'saved') {
      if (!doc.savedEntry) return { ok: false, error: '当前文档还没有已保存的基准。' };
      base = doc.savedEntry; against = 'saved';
    } else {
      if (doc.historyIndex <= 0) return { ok: false, error: '没有上一个历史状态可比较；请先编辑，或先用 photo_snapshot 存一个快照。' };
      base = doc.history[doc.historyIndex - 1].snapshot; against = 'previous';
    }
    const cur = PS.readPixels(composeDoc(doc, doc.width, doc.height, { noPreview: true })).data;
    const old = PS.readPixels(composeDoc(base, doc.width, doc.height, { noPreview: true })).data;
    const threshold = Math.max(0, Number(args.threshold) || 0);
    const d = aiDiffImageData(old, cur, doc.width, doc.height, threshold);
    return Object.assign({ ok: true, width: doc.width, height: doc.height, against, snapshot_id: snapId, threshold }, d);
  }

  function mcpReportEscape(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function mcpBuildEvidenceHtml(report, images) {
    const rows = (items, cols) => items.length
      ? '<table><thead><tr>' + cols.map((c) => '<th>' + mcpReportEscape(c.label) + '</th>').join('') + '</tr></thead><tbody>' +
        items.map((item) => '<tr>' + cols.map((c) => '<td>' + mcpReportEscape(c.value(item)) + '</td>').join('') + '</tr>').join('') +
        '</tbody></table>'
      : '<p class="muted">无记录</p>';
    const assertions = report.assertions || [];
    const calls = report.tool_calls || [];
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>PhotoStudio 修改证据包</title><style>' +
      ':root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--ink:#17191c;--muted:#667085;--line:#d9dde3;--accent:#2563eb;--bad:#d92d20;--good:#12805c}' +
      '@media(prefers-color-scheme:dark){:root{--bg:#111317;--card:#1b1e24;--ink:#f4f6f8;--muted:#9aa4b2;--line:#343944;--accent:#7aa7ff;--bad:#ff7b72;--good:#4ade80}}' +
      'body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}main{max-width:1120px;margin:0 auto;padding:32px 20px 60px}' +
      'h1{font-size:26px;margin:0 0 6px}h2{font-size:18px;margin:28px 0 12px}.muted{color:var(--muted)}.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px;margin:14px 0}' +
      '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.metric{padding:12px;border:1px solid var(--line);border-radius:10px}.metric strong{display:block;font-size:18px;margin-top:3px}' +
      '.shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px}.shot img{display:block;width:100%;height:auto;border-radius:10px;border:1px solid var(--line);background:#8881}' +
      'table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;border-bottom:1px solid var(--line);padding:7px 8px;vertical-align:top}th{color:var(--muted);font-weight:600}' +
      '.ok{color:var(--good)}.bad{color:var(--bad)}code{word-break:break-all}.pill{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:2px 9px;margin:0 6px 6px 0}' +
      '</style></head><body><main>' +
      '<h1>' + mcpReportEscape(report.title || 'PhotoStudio 修改证据包') + '</h1>' +
      '<p class="muted">' + mcpReportEscape(report.created_at) + ' · ' + mcpReportEscape(report.id) + ' · schema ' + mcpReportEscape(report.schema_version) + '</p>' +
      '<div class="card"><div class="grid">' +
      '<div class="metric">尺寸<strong>' + report.document.width + ' × ' + report.document.height + '</strong></div>' +
      '<div class="metric">改动像素<strong>' + report.diff.changed_pixels + '（' + (report.diff.changed_fraction * 100).toFixed(3) + '%）</strong></div>' +
      '<div class="metric">最大通道差<strong>' + report.diff.max_delta + '</strong></div>' +
      '<div class="metric">平均通道差<strong>' + report.diff.mean_delta + '</strong></div>' +
      '</div><p>修改范围：' + (report.diff.bbox ? ('x=' + report.diff.bbox.x + ', y=' + report.diff.bbox.y + ', ' + report.diff.bbox.w + '×' + report.diff.bbox.h) : '无像素变化') + '</p>' +
      '<p>Before SHA-256：<code>' + mcpReportEscape(report.before.sha256) + '</code><br>After SHA-256：<code>' + mcpReportEscape(report.after.sha256) + '</code></p></div>' +
      '<h2>修改前后与热区</h2><div class="shots">' +
      '<div class="shot"><strong>修改前</strong><img src="' + images.before + '" alt="修改前"></div>' +
      '<div class="shot"><strong>修改后</strong><img src="' + images.after + '" alt="修改后"></div>' +
      '<div class="shot"><strong>Diff 热区</strong><img src="' + images.diff + '" alt="Diff 热区"></div>' +
      '</div>' +
      '<h2>断言清单</h2><div class="card">' + (assertions.length ? assertions.map((a) => '<div class="' + (a.ok ? 'ok' : 'bad') + '">' + (a.ok ? '通过' : '失败') + ' · ' + mcpReportEscape(a.type) + '</div>').join('') : '<p class="muted">本次报告未附加断言；可用 photo_assert 后重新生成。</p>') + '</div>' +
      '<h2>工具调用轨迹</h2><div class="card">' + rows(calls, [
        { label: '工具', value: (c) => c.tool },
        { label: '结果', value: (c) => c.ok ? '成功' : ('失败：' + (c.error || '')) },
        { label: '耗时', value: (c) => c.duration_ms + ' ms' },
        { label: '历史', value: (c) => c.history_before + ' → ' + c.history_after }
      ]) + '</div>' +
      '<h2>回滚</h2><div class="card"><p>' + mcpReportEscape(report.rollback.instructions || '') + '</p><p>可回滚历史索引：' + report.rollback.history_index + (report.rollback.snapshot_id ? (' · 快照：' + mcpReportEscape(report.rollback.snapshot_id)) : '') + '</p></div>' +
      '</main></body></html>';
  }

  async function mcpCreateEvidenceReport(doc, args) {
    args = args || {};
    let beforeDoc = null, afterDoc = null;
    let beforeHistory = null, afterHistory = null;
    let beforeSnapshotId = null, afterSnapshotId = null;
    if (args.before_snapshot) {
      const snap = mcpSnapshots.get(String(args.before_snapshot));
      if (!snap) return { ok: false, error: '找不到 before_snapshot：' + args.before_snapshot };
      if (snap.docId !== doc.id) return { ok: false, error: 'before_snapshot 属于另一个文档。' };
      if (snap.width !== doc.width || snap.height !== doc.height) return { ok: false, error: 'before_snapshot 与当前文档尺寸不同。' };
      beforeDoc = mcpDocFromSnapshot(snap);
      beforeHistory = snap.historyIndex;
      beforeSnapshotId = snap.id;
    }
    if (args.after_snapshot) {
      const snap = mcpSnapshots.get(String(args.after_snapshot));
      if (!snap) return { ok: false, error: '找不到 after_snapshot：' + args.after_snapshot };
      if (snap.docId !== doc.id) return { ok: false, error: 'after_snapshot 属于另一个文档。' };
      if (snap.width !== doc.width || snap.height !== doc.height) return { ok: false, error: 'after_snapshot 与当前文档尺寸不同。' };
      afterDoc = mcpDocFromSnapshot(snap);
      afterHistory = snap.historyIndex;
      afterSnapshotId = snap.id;
    }
    if (!beforeDoc) {
      const step = args.history_step == null ? null : Math.max(0, Math.min(doc.history.length - 1, Math.round(Number(args.history_step))));
      if (step != null && step > 0) {
        beforeDoc = doc.history[step - 1].snapshot;
        beforeHistory = step - 1;
        if (!afterDoc) {
          afterDoc = doc.history[step].snapshot;
          afterHistory = step;
        }
      } else if (doc.historyIndex > 0) {
        beforeDoc = doc.history[doc.historyIndex - 1].snapshot;
        beforeHistory = doc.historyIndex - 1;
        afterHistory = doc.historyIndex;
      } else if (doc.savedEntry) {
        beforeDoc = doc.savedEntry;
        beforeHistory = 0;
        afterHistory = doc.historyIndex;
      } else {
        return { ok: false, error: '没有可比较的历史状态。请先编辑文档，或传 before_snapshot。' };
      }
    }
    if (!afterDoc) {
      afterDoc = captureSnapshot(doc);
      afterHistory = doc.historyIndex;
    }
    if (beforeDoc.width !== afterDoc.width || beforeDoc.height !== afterDoc.height) return { ok: false, error: '修改前后尺寸不同，当前证据包 v1 需要相同尺寸。' };
    const threshold = Math.max(0, Math.min(255, Number(args.threshold == null ? 0 : args.threshold)));
    const beforeCanvas = composeDoc(beforeDoc, beforeDoc.width, beforeDoc.height, { noPreview: true });
    const afterCanvas = composeDoc(afterDoc, afterDoc.width, afterDoc.height, { noPreview: true });
    const beforePng = beforeCanvas.toDataURL('image/png');
    const afterPng = afterCanvas.toDataURL('image/png');
    const beforeData = PS.readPixels(beforeCanvas).data;
    const afterData = PS.readPixels(afterCanvas).data;
    const diff = aiDiffImageData(beforeData, afterData, beforeDoc.width, beforeDoc.height, threshold);
    const diffPng = mcpDiffHeatmapDataUrl(beforeData, afterData, beforeDoc.width, beforeDoc.height, threshold);
    let assertions = [];
    if (Array.isArray(args.assertions) && args.assertions.length) {
      const temp = Object.assign({}, doc, afterDoc, {
        id: doc.id,
        name: doc.name,
        filePath: doc.filePath,
        history: afterHistory != null ? doc.history.slice(0, afterHistory + 1) : doc.history,
        historyIndex: afterHistory != null ? Math.min(afterHistory, doc.history.length - 1) : doc.historyIndex
      });
      const ar = await aiAssertDoc(temp, { checks: args.assertions, rollback_on_fail: false });
      assertions = Array.isArray(ar.checks) ? ar.checks : [];
    } else if (Array.isArray(doc.lastAssertions) && doc.lastAssertions.length) {
      assertions = doc.lastAssertions;
    }
    const traceStart = beforeHistory == null ? 0 : beforeHistory;
    const traceEnd = afterHistory == null ? doc.historyIndex : afterHistory;
    let calls = mcpToolTrace.filter((t) => t.doc_id === doc.id && t.history_after >= traceStart && t.history_before <= traceEnd);
    if (!calls.length) calls = mcpToolTrace.filter((t) => t.doc_id === doc.id).slice(-40);
    const id = 'evidence_' + (++mcpEvidenceSeq).toString(36) + '_' + Date.now().toString(36);
    const report = {
      schema_version: '1.0',
      id,
      created_at: new Date().toISOString(),
      title: String(args.title || ('修改证据 · ' + (doc.name || '未命名'))).slice(0, 160),
      document: {
        name: doc.name || '未命名', file_path: doc.filePath || null,
        width: beforeDoc.width, height: beforeDoc.height, color_space: 'sRGB'
      },
      before: {
        sha256: await mcpSha256DataUrl(beforePng), snapshot_id: beforeSnapshotId,
        history_index: beforeHistory, layer_count: beforeDoc.layers.length
      },
      after: {
        sha256: await mcpSha256DataUrl(afterPng), snapshot_id: afterSnapshotId,
        history_index: afterHistory, layer_count: afterDoc.layers.length
      },
      diff: Object.assign({ threshold }, diff),
      tool_calls: calls.map((c) => Object.assign({}, c)),
      assertions,
      rollback: {
        history_index: beforeHistory == null ? Math.max(0, doc.historyIndex - 1) : beforeHistory,
        snapshot_id: beforeSnapshotId || null,
        instructions: '使用 photo_restore_snapshot（有快照）或 photo_goto_history / photo_undo 回到 before 状态。'
      },
      environment: {
        app_version: (window.photoStudio && window.photoStudio.version) || null,
        platform: (window.photoStudio && window.photoStudio.platform) || 'unknown',
        network_used: false
      }
    };
    mcpEvidenceReports.set(id, { report, images: { before: beforePng, after: afterPng, diff: diffPng } });
    while (mcpEvidenceReports.size > 12) mcpEvidenceReports.delete(mcpEvidenceReports.keys().next().value);
    return { ok: true, report_id: id, report, export_hint: '调用 photo_export_report 可导出 JSON + HTML + 三张 PNG。' };
  }

  function mcpExportEvidence(reportId) {
    const entry = mcpEvidenceReports.get(String(reportId || ''));
    if (!entry) return { ok: false, error: '找不到 report_id：' + reportId };
    return {
      ok: true,
      report_id: reportId,
      filename: 'photostudio-evidence-' + reportId,
      json: JSON.stringify(entry.report, null, 2),
      html: mcpBuildEvidenceHtml(entry.report, entry.images),
      images: entry.images
    };
  }

  async function aiOcrDataUrl(dataUrl, opts) {
    if (!window.photoStudio || typeof window.photoStudio.ocr !== 'function') throw new Error('当前运行环境没有 OCR 桥接。');
    const res = await window.photoStudio.ocr(Object.assign({ dataUrl }, opts || {}));
    if (!res || res.ok === false) throw new Error((res && res.error) || 'OCR 识别失败。');
    return res;
  }

  async function aiAssertDoc(doc, args) {
    args = args || {};
    const checks = Array.isArray(args.checks) ? args.checks : (args.check ? [args.check] : []);
    if (!checks.length) return { ok: false, error: 'checks 必须是非空数组，例如 [{"type":"size","width":800,"height":800}]。' };
    let comp = null, img = null;
    const getImg = () => { if (!img) { comp = comp || composeDoc(doc, doc.width, doc.height, { noPreview: true }); img = PS.readPixels(comp).data; } return img; };
    const results = [];
    for (const c0 of checks) {
      const c = c0 && typeof c0 === 'object' ? c0 : {};
      const r = { type: String(c.type || 'unknown'), ok: false, detail: null };
      try {
        if (c.type === 'size') {
          const w = Number(c.width), h = Number(c.height);
          r.ok = (!Number.isFinite(w) || w === doc.width) && (!Number.isFinite(h) || h === doc.height);
          r.detail = { width: doc.width, height: doc.height, expected: { width: w, height: h } };
        } else if (c.type === 'pixel') {
          const x = Math.round(Number(c.x)), y = Math.round(Number(c.y));
          if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= doc.width || y >= doc.height) throw new Error('pixel 坐标超出文档。');
          const hex = aiParseHexColor(c.color, 'color'); if (hex.error) throw new Error(hex.error);
          const tol = Math.max(0, Number(c.tolerance == null ? 12 : c.tolerance));
          const i = (y * doc.width + x) * 4; const data = getImg();
          const want = PS.hexToRgb(hex.hex);
          const delta = Math.max(Math.abs(data[i] - want.r), Math.abs(data[i + 1] - want.g), Math.abs(data[i + 2] - want.b));
          r.ok = delta <= tol;
          r.detail = { x, y, actual: aiColorHexFromPixel(data[i], data[i + 1], data[i + 2]), alpha: data[i + 3], expected: hex.hex, delta, tolerance: tol };
        } else if (c.type === 'region_color') {
          const region = aiResolveRegion(doc, c);
          if (!region.w || !region.h) throw new Error('region_color 区域为空。');
          const hex = aiParseHexColor(c.color, 'color'); if (hex.error) throw new Error(hex.error);
          const want = PS.hexToRgb(hex.hex);
          const tol = Math.max(0, Number(c.tolerance == null ? 24 : c.tolerance));
          const threshold = Number.isFinite(Number(c.threshold)) ? Number(c.threshold) : 0.95;
          const data = getImg(); let good = 0, total = region.w * region.h;
          for (let yy = region.y; yy < region.y + region.h; yy++) for (let xx = region.x; xx < region.x + region.w; xx++) {
            const i = (yy * doc.width + xx) * 4;
            if (Math.max(Math.abs(data[i] - want.r), Math.abs(data[i + 1] - want.g), Math.abs(data[i + 2] - want.b)) <= tol) good++;
          }
          const fraction = good / Math.max(1, total);
          r.ok = fraction >= threshold;
          r.detail = { region, expected: hex.hex, tolerance: tol, threshold, matched_fraction: Math.round(fraction * 10000) / 10000, matched_pixels: good, total_pixels: total };
        } else if (c.type === 'no_red_boxes') {
          const boxes = aiDetectRedBoxes(doc);
          r.ok = boxes.ok === true && Number(boxes.count) === 0;
          r.detail = { red_boxes: boxes.count == null ? null : boxes.count };
        } else if (c.type === 'layer_exists') {
          const id = c.layer_id != null ? String(c.layer_id) : '';
          const name = c.name != null ? String(c.name).toLowerCase() : '';
          const found = doc.layers.find((l) => (id && l.id === id) || (name && l.name.toLowerCase() === name));
          r.ok = Boolean(found) && (!c.layer_type || found.type === c.layer_type);
          r.detail = found ? { layer_id: found.id, name: found.name, type: found.type } : { found: false };
        } else if (c.type === 'layer_count') {
          const n = doc.layers.length;
          r.ok = (c.equals == null || n === Number(c.equals)) && (c.at_least == null || n >= Number(c.at_least)) && (c.at_most == null || n <= Number(c.at_most));
          r.detail = { layer_count: n };
        } else if (c.type === 'text_contains') {
          const ocr = await aiOcrDataUrl(comp ? comp.toDataURL('image/png') : composeDoc(doc, doc.width, doc.height, { noPreview: true }).toDataURL('image/png'), { minConfidence: c.min_confidence });
          const hay = String(ocr.text || '').replace(/\s+/g, '');
          const needle = String(c.text || '').replace(/\s+/g, '');
          r.ok = needle.length > 0 && hay.includes(needle);
          r.detail = { text: String(c.text || ''), matched: r.ok, ocr_text: String(ocr.text || '').slice(0, 300) };
        } else if (c.type === 'history_contains') {
          const labels = doc.history.slice(0, doc.historyIndex + 1).map((h) => h.label);
          r.ok = labels.some((l) => l.includes(String(c.text || '')));
          r.detail = { text: String(c.text || ''), last_label: labels[labels.length - 1] || null };
        } else {
          throw new Error('未知检查类型：' + c.type);
        }
      } catch (err) {
        r.ok = false; r.detail = { error: err && err.message ? err.message : String(err) };
      }
      results.push(r);
    }
    const passed = results.filter((r) => r.ok).length;
    const failed = results.length - passed;
    let rolledBack = false;
    if (failed && args.rollback_on_fail) {
      const steps = Math.max(1, Math.min(doc.historyIndex, Number(args.rollback_steps) || 1));
      if (steps > 0) { gotoHistory(doc.historyIndex - steps); rolledBack = true; }
    }
    doc.lastAssertions = results.map((r) => ({ type: r.type, ok: r.ok, detail: r.detail }));
    return { ok: failed === 0, passed, failed, total: results.length, checks: results, rolled_back: rolledBack, history_index: doc.historyIndex };
  }

  /* ---- local subject selection / background removal ---- */

  function aiSubjectMask(doc, args) {
    args = args || {};
    const w = doc.width, h = doc.height;
    const img = PS.readPixels(composeDoc(doc, w, h, { noPreview: true }));
    const d = img.data;
    const tol = clamp(Number(args.tolerance == null ? 32 : args.tolerance), 0, 120);
    const counts = new Map();
    const addSample = (i) => { if (d[i + 3] < 16) return; const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4); counts.set(key, (counts.get(key) || 0) + 1); };
    for (let x = 0; x < w; x++) { addSample(x * 4); addSample(((h - 1) * w + x) * 4); }
    for (let y = 0; y < h; y++) { addSample(y * w * 4); addSample((y * w + w - 1) * 4); }
    const totalBorder = 2 * w + 2 * h;
    let clusters = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).filter(([, c]) => c >= totalBorder * 0.02).slice(0, 4).map(([k]) => ({ r: ((k >> 8) & 15) * 16 + 8, g: ((k >> 4) & 15) * 16 + 8, b: (k & 15) * 16 + 8 }));
    if (!clusters.length) {
      const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];
      if (top) clusters = [{ r: ((top[0] >> 8) & 15) * 16 + 8, g: ((top[0] >> 4) & 15) * 16 + 8, b: (top[0] & 15) * 16 + 8 }];
    }
    if (!clusters.length) return { ok: false, error: '无法判断背景色：图片边界完全透明或为空。' };
    const isBg = (p) => {
      const i = p * 4;
      if (d[i + 3] < 16) return true;
      for (const c of clusters) if (Math.max(Math.abs(d[i] - c.r), Math.abs(d[i + 1] - c.g), Math.abs(d[i + 2] - c.b)) <= tol) return true;
      return false;
    };
    const bg = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let qh = 0, qt = 0;
    const push = (p) => { if (!bg[p] && isBg(p)) { bg[p] = 1; queue[qt++] = p; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (qh < qt) {
      const p = queue[qh++]; const x = p % w, y = (p - x) / w;
      if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (y > 0) push(p - w); if (y < h - 1) push(p + w);
    }
    let bgCount = 0;
    for (let i = 0; i < w * h; i++) if (bg[i]) bgCount++;
    if (bgCount < w * h * 0.02) return { ok: false, error: '没有找到明显的纯色/渐变背景（背景像素过少）。可试试更大的 tolerance，或手动用套索选区。' };
    if (bgCount > w * h * 0.98) return { ok: false, error: '几乎整张图都被识别为背景（主体像素过少）。可降低 tolerance 后重试。' };
    const mask = PS.createCanvas(w, h);
    const mctx = mask.getContext('2d');
    const md = mctx.createImageData(w, h);
    let bx0 = w, by0 = h, bx1 = -1, by1 = -1;
    for (let i = 0; i < w * h; i++) {
      if (!bg[i]) {
        md.data[i * 4] = 255; md.data[i * 4 + 1] = 255; md.data[i * 4 + 2] = 255; md.data[i * 4 + 3] = 255;
        const x = i % w, y = Math.floor(i / w);
        if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
      }
    }
    mctx.putImageData(md, 0, 0);
    const bbox = { x: bx0, y: by0, w: bx1 - bx0 + 1, h: by1 - by0 + 1 };
    let sel = null;
    try { sel = PS.selectionFromMask(mask); } catch (_) { sel = null; }
    if (!sel) sel = { mask, d: '', bounds: bbox };
    return { ok: true, mask, selection: sel, bbox, background_pixels: bgCount, subject_pixels: w * h - bgCount, background_ratio: Math.round(bgCount / (w * h) * 10000) / 10000, tolerance: tol, clusters: clusters.length };
  }

  function aiSubjectSelection(doc, args) {
    if (doc.selection && doc.selection.mask && args && args.reuse_selection !== false) return { ok: true, selection: doc.selection, reused: true };
    return aiSubjectMask(doc, args);
  }

  function aiInvertMaskCanvas(mask, w, h) {
    const inv = PS.createCanvas(w, h);
    const ctx = inv.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(mask, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    return inv;
  }

  function aiDrawImageCover(ctx, img, w, h) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const s = Math.max(w / iw, h / ih);
    const sw = w / s, sh = h / s;
    ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, w, h);
  }

  /* ---- local OCR: detect text, replace text in place, privacy redaction ---- */

  async function aiDetectText(doc, args) {
    args = args || {};
    const dataUrl = composeDoc(doc, doc.width, doc.height, { noPreview: true }).toDataURL('image/png');
    const res = await aiOcrDataUrl(dataUrl, { minConfidence: args.min_confidence });
    const lines = (Array.isArray(res.lines) ? res.lines : []).map((l) => ({
      text: String(l.text || '').trim(),
      bbox: l.bbox ? { x: Math.round(l.bbox.x), y: Math.round(l.bbox.y), w: Math.round(l.bbox.w), h: Math.round(l.bbox.h) } : null,
      confidence: l.confidence == null ? null : Math.round(Number(l.confidence) * 10) / 10
    })).filter((l) => l.text && l.bbox && l.bbox.w > 0 && l.bbox.h > 0);
    state.ocrLast = { docId: doc.id, at: Date.now(), text: String(res.text || ''), lines, width: doc.width, height: doc.height };
    return { ok: true, text: String(res.text || ''), lines, count: lines.length, width: doc.width, height: doc.height };
  }

  function aiSampleTextColors(data, w, h, bbox) {
    const pad = Math.max(2, Math.round(bbox.h * 0.12));
    const x0 = Math.max(0, bbox.x - pad), y0 = Math.max(0, bbox.y - pad);
    const x1 = Math.min(w, bbox.x + bbox.w + pad), y1 = Math.min(h, bbox.y + bbox.h + pad);
    const counts = new Map();
    const ring = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      if (x < bbox.x || x >= bbox.x + bbox.w || y < bbox.y || y >= bbox.y + bbox.h) {
        if (data[i + 3] < 128) continue;
        ring.push([data[i], data[i + 1], data[i + 2]]);
        const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    let bg = null;
    if (ring.length) {
      let best = null, bestCount = -1;
      for (const [k, c] of counts) if (c > bestCount) { bestCount = c; best = k; }
      let sr = 0, sg = 0, sb = 0, n = 0;
      for (const p of ring) {
        const key = ((p[0] >> 3) << 10) | ((p[1] >> 3) << 5) | (p[2] >> 3);
        if (key === best) { sr += p[0]; sg += p[1]; sb += p[2]; n++; }
      }
      if (n) bg = { r: Math.round(sr / n), g: Math.round(sg / n), b: Math.round(sb / n) };
    }
    if (!bg) bg = { r: 255, g: 255, b: 255 };
    // text colour = mean of the pixels farthest from the sampled background inside the box
    const far = [];
    for (let y = bbox.y; y < bbox.y + bbox.h; y++) for (let x = bbox.x; x < bbox.x + bbox.w; x++) {
      const i = (y * w + x) * 4; if (data[i + 3] < 128) continue;
      const dist = Math.max(Math.abs(data[i] - bg.r), Math.abs(data[i + 1] - bg.g), Math.abs(data[i + 2] - bg.b));
      if (dist > 40) far.push({ dist, r: data[i], g: data[i + 1], b: data[i + 2] });
    }
    let text = { r: 0, g: 0, b: 0 };
    if (far.length) {
      far.sort((a, b) => b.dist - a.dist);
      const take = far.slice(0, Math.max(1, Math.ceil(far.length * 0.2)));
      text = { r: Math.round(take.reduce((s, p) => s + p.r, 0) / take.length), g: Math.round(take.reduce((s, p) => s + p.g, 0) / take.length), b: Math.round(take.reduce((s, p) => s + p.b, 0) / take.length) };
    }
    return { bg, text };
  }

  async function aiResolveTextTarget(doc, args) {
    let target = null;
    const wantsOcr = args.index != null || Boolean(args.match) || !args.bbox;
    if (wantsOcr) {
      if (!state.ocrLast || state.ocrLast.docId !== doc.id) {
        const d = await aiDetectText(doc, {});
        if (d.ok === false) return d;
      }
      const lines = state.ocrLast.lines || [];
      if (args.index != null) target = lines[Math.round(Number(args.index))];
      if (!target && args.match) target = lines.find((l) => l.text.includes(String(args.match)));
    }
    let bbox = null;
    if (target) bbox = target.bbox;
    else if (args.bbox) {
      const b = args.bbox;
      bbox = { x: Math.round(Number(b.x)), y: Math.round(Number(b.y)), w: Math.round(Number(b.w == null ? b.width : b.w)), h: Math.round(Number(b.h == null ? b.height : b.h)) };
    }
    if (!bbox || !(bbox.w > 0 && bbox.h > 0)) return { ok: false, error: '找不到要替换的文字。请先 photo_detect_text，再传 index 或 match；或直接给 bbox {x,y,w,h}。' };
    const bx = clamp(bbox.x, 0, doc.width - 1), by = clamp(bbox.y, 0, doc.height - 1);
    bbox = { x: bx, y: by, w: clamp(bbox.w, 1, doc.width - bx), h: clamp(bbox.h, 1, doc.height - by) };
    return { ok: true, target, bbox };
  }

  /* ---- 智能改字：文字样式分析（只读） ---- */

  /* 最近一次 OCR 的其它文字行框：传给样式分析用来限制外扩区域，避免把相邻行墨迹算进来 */
  function aiTextNeighbors(doc, target) {
    const o = state.ocrLast;
    if (!o || o.docId !== doc.id || !Array.isArray(o.lines)) return [];
    return o.lines.filter((l) => l !== target).map((l) => l.bbox);
  }

  async function aiAnalyzeTextStyle(doc, args) {
    args = args || {};
    const TS = window.PhotoStudioTextStyle;
    if (!TS) return { ok: false, error: '文字样式分析模块（js/text-style.js）未加载。' };
    const t = await aiResolveTextTarget(doc, args);
    if (t.ok === false) return t;
    const comp = composeDoc(doc, doc.width, doc.height, { noPreview: true });
    const data = PS.readPixels(comp).data;
    const srcText = t.target ? t.target.text : (typeof args.text === 'string' ? args.text : '');
    const style = TS.analyze({ data, width: doc.width, height: doc.height }, t.bbox, { text: srcText, neighbors: aiTextNeighbors(doc, t.target), min_font_score: args.min_font_score });
    if (style.ok === false) return style;
    state.textStyleLast = { docId: doc.id, at: Date.now(), bbox: t.bbox, text: srcText, style };
    return Object.assign({ ok: true, source_text: t.target ? t.target.text : null, bbox: t.bbox }, style);
  }

  /* 智能改字的自动校验：diff 变化范围必须落在目标区域 ± 容差内；OCR 复检必须读回新文字（ocr:false 可降级跳过）。 */
  async function aiVerifyTextReplace(doc, beforeData, cover, bbox, text, args) {
    const report = { ok: true, diff: null, ocr: null, tolerance: 0, errors: [] };
    const afterData = PS.readPixels(composeDoc(doc, doc.width, doc.height, { noPreview: true })).data;
    const diffThr = Math.max(0, Number(args.diff_threshold) || 0);
    const diff = aiDiffImageData(beforeData, afterData, doc.width, doc.height, diffThr);
    const tol = args.tolerance != null ? Math.max(0, Number(args.tolerance) || 0) : Math.max(3, Math.round(bbox.h * 0.08));
    report.tolerance = tol;
    const allow = { x: cover.x - tol, y: cover.y - tol, w: cover.w + tol * 2, h: cover.h + tol * 2 };
    let outside = 0;
    if (diff.bbox) {
      const x0 = diff.bbox.x, y0 = diff.bbox.y, x1 = diff.bbox.x + diff.bbox.w - 1, y1 = diff.bbox.y + diff.bbox.h - 1;
      outside = Math.max(0, allow.x - x0) + Math.max(0, allow.y - y0) + Math.max(0, x1 - (allow.x + allow.w - 1)) + Math.max(0, y1 - (allow.y + allow.h - 1));
    }
    const diffOk = Boolean(diff.bbox) && diff.changed_pixels > 0 && outside === 0;
    report.diff = {
      changed_pixels: diff.changed_pixels, changed_fraction: diff.changed_fraction, bbox: diff.bbox,
      max_delta: diff.max_delta, mean_delta: diff.mean_delta, allowed: allow, outside_px: outside, ok: diffOk
    };
    if (!diffOk) report.errors.push(diff.bbox ? '改动像素超出目标文字区域（容差 ' + tol + 'px）' : '画布没有发生变化');
    if (args.ocr === false) {
      report.ocr = { skipped: true, degraded: true, reason: 'ocr:false' };
    } else {
      try {
        const png = composeDoc(doc, doc.width, doc.height, { noPreview: true }).toDataURL('image/png');
        const ocr = await aiOcrDataUrl(png, { minConfidence: args.ocr_min_confidence });
        const hay = String(ocr.text || '').replace(/\s+/g, '');
        const needle = String(text).replace(/\s+/g, '');
        const matched = needle.length > 0 && hay.includes(needle);
        report.ocr = { skipped: false, matched, degraded: false, text: String(ocr.text || '').slice(0, 300) };
        if (!matched) report.errors.push('OCR 复检没有读到新文字「' + String(text).slice(0, 40) + '」（可传 ocr:false 跳过复检）');
      } catch (err) {
        report.ocr = { skipped: false, matched: null, degraded: true, error: err && err.message ? err.message : String(err) };
      }
    }
    report.ok = report.errors.length === 0;
    return { ok: report.ok, report, error: report.errors.join('；') };
  }

  async function aiReplaceText(doc, args) {
    args = args || {};
    if (typeof args.text !== 'string' || !args.text.trim()) return { ok: false, error: 'text 必须是非空字符串（要替换成的新文字）。' };
    const autoStyle = args.auto_style === true || args.auto_style === 'true';
    const keepLayout = args.keep_layout === true || args.keep_layout === 'true';
    const smart = autoStyle || keepLayout;
    const t = await aiResolveTextTarget(doc, args);
    if (t.ok === false) return t;
    const target = t.target, bbox = t.bbox;
    const comp = composeDoc(doc, doc.width, doc.height, { noPreview: true });
    const data = PS.readPixels(comp).data;
    const sampled = aiSampleTextColors(data, doc.width, doc.height, bbox);
    let bgHex = sampled.bg ? aiColorHexFromPixel(sampled.bg.r, sampled.bg.g, sampled.bg.b) : '#ffffff';
    if (args.background) { const c = aiParseHexColor(args.background, 'background'); if (c.error) return { ok: false, error: c.error }; bgHex = c.hex; }
    let textHex = sampled.text ? aiColorHexFromPixel(sampled.text.r, sampled.text.g, sampled.text.b) : '#000000';
    if (args.color) { const c = aiParseHexColor(args.color, 'color'); if (c.error) return { ok: false, error: c.error }; textHex = c.hex; }
    const pad = args.padding == null ? Math.max(2, Math.round(bbox.h * 0.12)) : Math.max(0, Math.round(Number(args.padding) || 0));
    const cover = { x: Math.max(0, bbox.x - pad), y: Math.max(0, bbox.y - pad), w: Math.min(doc.width, bbox.x + bbox.w + pad) - Math.max(0, bbox.x - pad), h: Math.min(doc.height, bbox.y + bbox.h + pad) - Math.max(0, bbox.y - pad) };
    const text = args.text.replace(/\r\n?/g, '\n').slice(0, 500);

    const TS = window.PhotoStudioTextStyle || null;
    let style = null;
    if (smart) {
      if (!TS) return { ok: false, error: '文字样式分析模块（js/text-style.js）未加载。' };
      if (text.includes('\n')) return { ok: false, error: 'auto_style / keep_layout 只支持单行文字；多行请拆成多次调用。' };
      const srcText = target ? target.text : (typeof args.source_text === 'string' ? args.source_text : '');
      if (!srcText) return { ok: false, error: '智能改字需要原文字：请先 photo_detect_text 后用 index / match 指定，或传 source_text / bbox。' };
      style = TS.analyze({ data, width: doc.width, height: doc.height }, bbox, { text: srcText, neighbors: aiTextNeighbors(doc, target) });
      if (style.ok === false) {
        if (autoStyle) return { ok: false, error: '样式分析失败：' + style.error };
        style = null; // keep_layout 但分析失败 → 退回基础绘制
      }
    }

    const userFamily = typeof args.font_family === 'string' && args.font_family.trim() ? args.font_family.trim() : null;
    const fontFamily = userFamily || (style ? style.recommended.font_family : 'Helvetica Neue');
    const italic = args.italic === true;
    let fontWeight = style ? style.weight.value : 400;
    if (args.font_weight != null) fontWeight = clamp(Math.round(Number(args.font_weight) || 400), 100, 900);
    else if (args.bold === true) fontWeight = 700;
    else if (args.bold === false) fontWeight = 400;
    // 笔画粗细估的字重在照片模糊/抗锯齿下会偏高；未强制指定字体时以候选字体匹配出的字重为准
    else if (style && !userFamily && style.recommended && style.recommended.weight) fontWeight = style.recommended.weight;
    let fontSize;
    if (args.font_size != null) fontSize = clamp(Number(args.font_size) || 12, 4, 500);
    else if (style) fontSize = clamp(style.font_size, 4, 500);
    else fontSize = clamp(Math.round(bbox.h * 0.82), 6, 500);
    const letterSpacing = args.letter_spacing != null ? (Number(args.letter_spacing) || 0) : (style ? style.letter_spacing.px : 0);
    const angleDeg = args.angle != null ? (Number(args.angle) || 0) : (style ? style.angle_deg : 0);

    const patch = PS.createCanvas(doc.width, doc.height);
    const pctx = patch.getContext('2d');
    let layout = 'legacy';
    if (style && args.background == null) TS.fillBackground(pctx, cover, style.background);
    else { pctx.fillStyle = bgHex; pctx.fillRect(cover.x, cover.y, cover.w, cover.h); }

    if (style && keepLayout) {
      const plan = TS.layoutPerChar(text, style, { fontSize, fontFamily, fontWeight, color: textHex, angleDeg, letterSpacing, italic });
      TS.drawPerCharText(pctx, plan);
      fontSize = plan.fontSize;
      layout = plan.uniform ? 'per_char_uniform' : 'per_char';
    } else if (style) {
      const ink = style.ink_bbox;
      const res = TS.drawStyledText(pctx, text, {
        centerX: ink.x + ink.w / 2, centerY: ink.y + ink.h / 2,
        maxWidth: Math.max(8, cover.w * 0.98),
        fontFamily, fontWeight, fontSize, color: textHex, angleDeg, letterSpacing, italic
      });
      fontSize = res.fontSize;
      layout = 'styled';
    } else {
      const boldLegacy = args.bold === true;
      let metrics = PS.textMetrics(PS.createCanvas(4, 4).getContext('2d'), { text, fontFamily, fontSize, bold: boldLegacy, italic });
      if (args.font_size == null && metrics.width > cover.w * 1.02) { fontSize = Math.max(4, Math.floor(fontSize * cover.w / metrics.width * 100) / 100); }
      const textObj = { text, x: cover.x, y: cover.y + Math.max(0, Math.round((cover.h - metrics.height) / 2)), fontFamily, fontSize, bold: boldLegacy, italic, color: textHex, align: 'left' };
      const tc = PS.createCanvas(doc.width, doc.height);
      PS.renderText(tc, textObj);
      pctx.drawImage(tc, 0, 0);
    }

    const layer = createLayer({ name: ('改字 · ' + text.split('\n')[0]).slice(0, 28), type: 'raster', canvas: patch });
    const active = activeLayer(doc);
    const idx = active ? doc.layers.findIndex((l) => l.id === active.id) : doc.layers.length - 1;
    doc.layers.splice(idx + 1, 0, layer);
    doc.activeLayerId = layer.id;
    pushHistory('AI: 替换文字');
    aiAfterToolChange(); renderOptions();

    const result = { ok: true, layer_id: layer.id, text, source_text: target ? target.text : null, bbox: cover, text_color: textHex, background: bgHex, font_size: Math.round(fontSize * 100) / 100, history: 'AI: 替换文字' };
    if (style) {
      result.auto_style = autoStyle;
      result.keep_layout = keepLayout;
      result.layout = layout;
      result.style = {
        font_family: fontFamily,
        font_weight: fontWeight,
        font_size: result.font_size,
        color: textHex,
        letter_spacing_px: Math.round(letterSpacing * 100) / 100,
        angle_deg: Math.round(angleDeg * 100) / 100,
        background: { type: style.background.type, top: style.background.top, bottom: style.background.bottom, color: style.background.color, delta: style.background.delta },
        recommended: style.recommended,
        candidates: style.candidates,
        needs_manual_font: style.needs_manual_font,
        estimated: { font_size: style.font_size, weight: style.weight, color: style.color, letter_spacing: style.letter_spacing, angle_deg: style.angle_deg, ink_bbox: style.ink_bbox },
        summary: TS.summarize({ font_family: fontFamily, font_weight: fontWeight, font_size: result.font_size, color: textHex, letter_spacing_px: letterSpacing, angle_deg: angleDeg, background: style.background })
      };
      if (style.needs_manual_font) result.style.note = '候选字体相关度偏低，建议人工确认字体（可传 font_family 覆盖）。';
    } else if (smart) {
      result.auto_style = autoStyle; result.keep_layout = keepLayout; result.layout = 'legacy';
      result.note = '样式分析失败，已退回基础替换。';
    }

    if (args.verify === true || (smart && args.verify !== false)) {
      const v = await aiVerifyTextReplace(doc, data, cover, bbox, text, args);
      result.verify = v.report;
      result.diff = v.report.diff;
      if (!v.ok) {
        gotoHistory(doc.historyIndex - 1);
        return Object.assign({}, result, { ok: false, layer_id: null, error: '自动校验失败，已回滚：' + v.error, rolled_back: true, history_index: doc.historyIndex });
      }
    }
    state.ocrLast = null; // 画布文字已变，下次按 index/match 找字时重新识别
    return result;
  }

  function aiFindSensitiveLines(lines, args) {
    args = args || {};
    const pats = [];
    const defaults = ['1[3-9]\\d{9}', '\\d{17}[\\dXx]', '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}', '\\d{16,19}'];
    const rawPats = Array.isArray(args.patterns) && args.patterns.length ? args.patterns : defaults;
    for (const p of rawPats) { try { pats.push(new RegExp(String(p), 'g')); } catch (_) { /* ignore bad regex */ } }
    const keywords = Array.isArray(args.keywords) ? args.keywords.map(String) : [];
    const found = [];
    for (const l of lines) {
      let hit = args.all === true || keywords.some((k) => l.text.includes(k));
      if (!hit) for (const re of pats) { re.lastIndex = 0; if (re.test(l.text)) { hit = true; break; } }
      if (hit) found.push(l);
    }
    return found;
  }

  async function aiRedactSensitive(doc, args) {
    args = args || {};
    if (!state.ocrLast || state.ocrLast.docId !== doc.id) {
      const d = await aiDetectText(doc, {});
      if (d.ok === false) return d;
    }
    const lines = state.ocrLast.lines || [];
    const hits = aiFindSensitiveLines(lines, args);
    let boxes = hits.map((l) => l.bbox).filter(Boolean);
    if (Array.isArray(args.boxes)) for (const b of args.boxes) { if (b && b.w > 0 && b.h > 0) boxes.push({ x: b.x, y: b.y, w: b.w, h: b.h }); }
    if (!boxes.length) return { ok: true, redacted: 0, matches: [], note: '没有匹配到敏感文字（可传 patterns / keywords / all:true / boxes）。' };
    const comp = composeDoc(doc, doc.width, doc.height, { noPreview: true });
    const patch = PS.createCanvas(doc.width, doc.height);
    const pctx = patch.getContext('2d');
    const pad = Math.max(2, Math.round((args.padding == null ? 4 : Number(args.padding))));
    const block = Math.max(4, Math.round(Number(args.block_size) || 12));
    let n = 0;
    for (const b of boxes) {
      const x0 = Math.max(0, Math.round(b.x) - pad), y0 = Math.max(0, Math.round(b.y) - pad);
      const x1 = Math.min(doc.width, Math.round(b.x + b.w) + pad), y1 = Math.min(doc.height, Math.round(b.y + b.h) + pad);
      const w = x1 - x0, h = y1 - y0;
      if (w <= 0 || h <= 0) continue;
      const small = PS.createCanvas(Math.max(1, Math.round(w / block)), Math.max(1, Math.round(h / block)));
      small.getContext('2d').drawImage(comp, x0, y0, w, h, 0, 0, small.width, small.height);
      pctx.imageSmoothingEnabled = false;
      pctx.drawImage(small, 0, 0, small.width, small.height, x0, y0, w, h);
      pctx.imageSmoothingEnabled = true;
      n++;
    }
    const layer = createLayer({ name: '隐私打码', type: 'raster', canvas: patch });
    const active = activeLayer(doc);
    const idx = active ? doc.layers.findIndex((l) => l.id === active.id) : doc.layers.length - 1;
    doc.layers.splice(idx + 1, 0, layer);
    doc.activeLayerId = layer.id;
    pushHistory('AI: 隐私打码');
    aiAfterToolChange(); renderOptions();
    return { ok: true, redacted: n, matches: hits.map((l) => ({ text: l.text, bbox: l.bbox })), layer_id: layer.id, history: 'AI: 隐私打码' };
  }

  const AI_TOOL_HANDLERS = {
    snapshot(doc, args) {
      const snap = mcpSnapshotDoc(doc, args.name || args.label);
      return { ok: true, snapshot_id: snap.id, label: snap.label, width: snap.width, height: snap.height, layer_count: snap.layers.length, history_index: snap.historyIndex, snapshot_count: mcpSnapshots.size };
    },

    list_snapshots(doc) {
      const list = Array.from(mcpSnapshots.values()).filter((s) => s.docId === doc.id).map((s) => ({ snapshot_id: s.id, label: s.label, width: s.width, height: s.height, layer_count: s.layers.length, created_at: new Date(s.createdAt).toISOString() }));
      return { ok: true, snapshots: list };
    },

    restore_snapshot(doc, args) {
      const snap = mcpSnapshots.get(String(args.snapshot_id == null ? '' : args.snapshot_id));
      if (!snap) return { ok: false, error: '找不到 snapshot_id：' + args.snapshot_id + '。先用 photo_snapshot 创建。' };
      if (snap.docId !== doc.id) return { ok: false, error: '该快照属于另一个文档。' };
      doc.width = snap.width; doc.height = snap.height;
      doc.layers = snap.layers.map(cloneLayer);
      doc.groups = JSON.parse(JSON.stringify(snap.groups || []));
      doc.selection = snap.selection;
      doc.activeLayerId = doc.layers.some((l) => l.id === snap.activeLayerId) ? snap.activeLayerId : (doc.layers.length ? doc.layers[doc.layers.length - 1].id : null);
      doc.adjustPreview = null;
      state.live = null; state.drag = null; state.cropDraft = null; state.marqueeDraft = null; state.shapeDraft = null;
      if (doc.fitMode) fitViewToDoc(doc);
      pushHistory('AI: 恢复快照');
      aiAfterToolChange(); renderOptions(); renderTabs(); updateStatus();
      return { ok: true, snapshot_id: snap.id, width: doc.width, height: doc.height, layer_count: doc.layers.length, history: 'AI: 恢复快照' };
    },

    inspect(doc, args) { return aiInspectDoc(doc, args); },
    assert(doc, args) { return aiAssertDoc(doc, args); },
    diff(doc, args) { return aiDiffDoc(doc, args); },
    edit_report(doc, args) { return mcpCreateEvidenceReport(doc, args); },
    goto_history(doc, args) {
      const index = Math.round(Number(args.history_index));
      if (!Number.isFinite(index) || index < 0 || index >= doc.history.length) return { ok: false, error: 'history_index 超出范围。' };
      gotoHistory(index);
      return { ok: true, history_index: doc.historyIndex, history: doc.history.slice(0, doc.historyIndex + 1).map((h) => h.label) };
    },

    update_text(doc, args) {
      const target = aiResolveLayer(doc, args, false);
      if (target.error) return { ok: false, error: target.error };
      const layer = target.layer;
      if (!layer || layer.type !== 'text' || !layer.text) return { ok: false, error: '该图层不是文字图层（layer_id 应指向 text 类型图层）。' };
      const t = { ...layer.text };
      const changed = [];
      if (args.text !== undefined) {
        if (typeof args.text !== 'string' || !args.text.trim()) return { ok: false, error: 'text 必须是非空字符串。' };
        t.text = args.text.replace(/\r\n?/g, '\n').slice(0, 1000); changed.push('text');
      }
      if (args.font_size !== undefined) {
        const r = aiReadNumber(args, 'font_size', 'font_size');
        if (r.error) return { ok: false, error: r.error };
        t.fontSize = Math.round(clamp(r.value, 4, 500) * 10) / 10; changed.push('font_size');
      }
      if (args.font_family !== undefined) {
        if (typeof args.font_family !== 'string' || !args.font_family.trim()) return { ok: false, error: 'font_family 必须是非空字符串。' };
        t.fontFamily = args.font_family.replace(/["'`;{}<>\\]/g, '').trim().slice(0, 60) || t.fontFamily; changed.push('font_family');
      }
      if (args.color !== undefined) {
        const cr = aiReadColor(args.color, 'color');
        if (cr.error) return { ok: false, error: cr.error };
        t.color = cr.value || t.color; changed.push('color');
      }
      if (args.bold !== undefined) { const r = aiReadBool(args, 'bold'); if (r.error) return { ok: false, error: r.error }; t.bold = r.value === true; changed.push('bold'); }
      if (args.italic !== undefined) { const r = aiReadBool(args, 'italic'); if (r.error) return { ok: false, error: r.error }; t.italic = r.value === true; changed.push('italic'); }
      if (args.align !== undefined) {
        const a = typeof args.align === 'string' ? args.align.trim().toLowerCase() : '';
        if (!['left', 'center', 'right'].includes(a)) return { ok: false, error: 'align 必须是 left、center 或 right 之一。' };
        t.align = a; changed.push('align');
      }
      if (args.x !== undefined) { const r = aiReadNumber(args, 'x', 'x'); if (r.error) return { ok: false, error: r.error }; t.x = Math.round(clamp(r.value, 0, doc.width)); changed.push('x'); }
      if (args.y !== undefined) { const r = aiReadNumber(args, 'y', 'y'); if (r.error) return { ok: false, error: r.error }; t.y = Math.round(clamp(r.value, 0, doc.height)); changed.push('y'); }
      if (!changed.length) return { ok: false, error: '请至少提供 text、font_size、font_family、color、bold、italic、align、x、y 中的一项。' };
      const canvas = PS.createCanvas(doc.width, doc.height);
      PS.renderText(canvas, t);
      layer.text = t; layer.canvas = canvas;
      pushHistory('AI: 修改文字');
      aiAfterToolChange(); renderOptions();
      return { ok: true, layer_id: layer.id, text: t.text, text_style: { fontFamily: t.fontFamily, fontSize: t.fontSize, bold: Boolean(t.bold), italic: Boolean(t.italic), color: t.color, align: t.align || 'left', anchor_x: t.x, anchor_y: t.y }, bbox: textLayerBBox(t), changed, history: 'AI: 修改文字' };
    },

    resize_document(doc, args) {
      const wr = aiReadNumber(args, 'width', 'width');
      if (wr.error) return { ok: false, error: wr.error };
      const hr = aiReadNumber(args, 'height', 'height');
      if (hr.error) return { ok: false, error: hr.error };
      if (wr.missing && hr.missing) return { ok: false, error: '请提供 width 或 height（至少一个）。' };
      let w = wr.missing ? null : Math.round(wr.value);
      let h = hr.missing ? null : Math.round(hr.value);
      if (w == null) w = Math.round(h * doc.width / doc.height);
      if (h == null) h = Math.round(w * doc.height / doc.width);
      if (!(w >= 1 && h >= 1 && w <= 8000 && h <= 8000)) return { ok: false, error: 'width / height 必须在 1 到 8000 之间。' };
      if (w === doc.width && h === doc.height) return { ok: false, error: '尺寸没有变化。' };
      const fit = ['stretch', 'cover', 'contain'].includes(String(args.fit || '').toLowerCase()) ? String(args.fit).toLowerCase() : 'stretch';
      let flattened = false;
      if (fit !== 'stretch') {
        const src = composeDoc(doc, doc.width, doc.height, { noPreview: true });
        const out = PS.createCanvas(w, h); const ctx = out.getContext('2d');
        if (fit === 'cover') {
          const s = Math.max(w / doc.width, h / doc.height);
          const sw = w / s, sh = h / s;
          ctx.drawImage(src, (doc.width - sw) / 2, (doc.height - sh) / 2, sw, sh, 0, 0, w, h);
        } else {
          const s = Math.min(w / doc.width, h / doc.height);
          const dw = doc.width * s, dh = doc.height * s;
          ctx.drawImage(src, 0, 0, doc.width, doc.height, (w - dw) / 2, (h - dh) / 2, dw, dh);
        }
        doc.width = w; doc.height = h;
        doc.layers = [createLayer({ name: '缩放 ' + w + '×' + h, type: 'raster', canvas: out })];
        doc.groups = [];
        doc.activeLayerId = doc.layers[0].id;
        doc.selection = null;
        flattened = true;
      } else {
        const sx = w / doc.width, sy = h / doc.height, ss = Math.min(sx, sy);
        for (const layer of doc.layers) {
          if (layer.type === 'adjustment') { layer.canvas = PS.createCanvas(w, h); }
          else if (layer.type === 'text' && layer.text) {
            const t = { ...layer.text, x: Math.round(layer.text.x * sx), y: Math.round(layer.text.y * sy), fontSize: Math.max(4, Math.round(layer.text.fontSize * ss * 10) / 10) };
            const c = PS.createCanvas(w, h); PS.renderText(c, t); layer.text = t; layer.canvas = c;
          } else if (layer.type === 'shape' && layer.shape) {
            const sh = { ...layer.shape, x: layer.shape.x * sx, y: layer.shape.y * sy, w: layer.shape.w * sx, h: layer.shape.h * sy, strokeWidth: (layer.shape.strokeWidth || 0) * ss, radius: (layer.shape.radius || 0) * ss };
            const c = PS.createCanvas(w, h); PS.renderShape(c, sh); layer.shape = sh; layer.canvas = c;
          } else if (layer.canvas) {
            const c = PS.createCanvas(w, h); c.getContext('2d').drawImage(layer.canvas, 0, 0, w, h); layer.canvas = c;
          }
          if (layer.mask) { const m = PS.createCanvas(w, h); m.getContext('2d').drawImage(layer.mask, 0, 0, w, h); layer.mask = m; }
        }
        doc.width = w; doc.height = h;
        doc.selection = null;
      }
      doc.zoom = 1; doc.panX = 0; doc.panY = 0; doc.fitMode = true; fitViewToDoc(doc);
      pushHistory('AI: 缩放文档');
      aiAfterToolChange(); renderOptions(); renderTabs(); updateStatus();
      return { ok: true, width: w, height: h, fit, flattened, history: 'AI: 缩放文档' };
    },

    add_adjustment_layer(doc, args) {
      const type = typeof args.type === 'string' ? args.type.trim().toLowerCase() : '';
      const def = ADJUSTMENTS[type];
      if (!def) return { ok: false, error: '未知的调整类型 ' + JSON.stringify(args.type) + '。可用：' + Object.keys(ADJUSTMENTS).filter((k) => k !== 'filter').join(', ') + '。' };
      if (type === 'filter') return { ok: false, error: '预设滤镜请使用 apply_filter 工具并传 as_layer: true。' };
      const params = {}; const notes = [];
      for (const f of def.fields) {
        const r = aiReadNumber(args, f.key, f.key);
        if (r.error) return { ok: false, error: r.error };
        const raw = r.missing ? f.def : r.value;
        const c = clamp(raw, f.min, f.max);
        if (c !== raw) notes.push(f.key + ' 已限制为 ' + c);
        params[f.key] = c;
      }
      const zeroParams = type === 'brightness-contrast' || type === 'hue-saturation';
      const anyNonDefault = def.fields.some((f) => params[f.key] !== f.def);
      const noop = zeroParams ? !anyNonDefault : !(params.amount > 0 || params.radius > 0);
      if (noop) return { ok: false, error: '这些参数不会产生任何变化 — 请至少设置一个非默认值。' };
      const layer = createLayer({ name: String(args.name || ('调整 · ' + def.title)).slice(0, 60), type: 'adjustment', canvas: PS.createCanvas(doc.width, doc.height), adjustment: { type, params } });
      if (args.opacity != null) layer.opacity = clamp(Number(args.opacity) || 0, 0, 100);
      const active = activeLayer(doc);
      const idx = active ? doc.layers.findIndex((l) => l.id === active.id) : doc.layers.length - 1;
      doc.layers.splice(idx + 1, 0, layer);
      doc.activeLayerId = layer.id;
      pushHistory('AI: 添加调整图层');
      aiAfterToolChange(); renderOptions();
      return { ok: true, layer_id: layer.id, name: layer.name, adjustment: { type, params }, layer_count: doc.layers.length, history: 'AI: 添加调整图层', notes };
    },

    update_adjustment_layer(doc, args) {
      const target = aiResolveLayer(doc, args, false);
      if (target.error) return { ok: false, error: target.error };
      const layer = target.layer;
      if (!layer || layer.type !== 'adjustment' || !layer.adjustment) return { ok: false, error: '该图层不是调整图层。' };
      const type = args.type !== undefined ? String(args.type).trim().toLowerCase() : layer.adjustment.type;
      const def = ADJUSTMENTS[type];
      if (!def) return { ok: false, error: '未知的调整类型 ' + JSON.stringify(args.type) + '。' };
      if (type === 'filter') return { ok: false, error: '预设滤镜图层请用 apply_filter 重新创建（as_layer: true），或在界面里用“编辑调整…”。' };
      const params = { ...layer.adjustment.params };
      for (const f of def.fields) {
        if (args[f.key] === undefined) { if (type !== layer.adjustment.type) params[f.key] = f.def; continue; }
        const r = aiReadNumber(args, f.key, f.key);
        if (r.error) return { ok: false, error: r.error };
        params[f.key] = clamp(r.value, f.min, f.max);
      }
      layer.adjustment = { type, params };
      pushHistory('AI: 修改调整图层');
      aiAfterToolChange(); renderProperties();
      return { ok: true, layer_id: layer.id, adjustment: layer.adjustment, history: 'AI: 修改调整图层' };
    },

    add_mask(doc, args) {
      const target = aiResolveLayer(doc, args, false);
      if (target.error) return { ok: false, error: target.error };
      const layer = target.layer;
      if (!layer) return { ok: false, error: '没有可加蒙版的图层。' };
      if (!doc.selection || !doc.selection.mask) return { ok: false, error: '请先建立选区（例如 photo_set_selection），再从选区创建蒙版。' };
      const mask = PS.cloneCanvas(doc.selection.mask);
      if (args.invert) {
        const ctx = mask.getContext('2d'); ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, mask.width, mask.height); ctx.globalCompositeOperation = 'source-over';
      }
      layer.mask = mask;
      pushHistory('AI: 添加蒙版');
      aiAfterToolChange(); renderProperties();
      return { ok: true, layer_id: layer.id, has_mask: true, history: 'AI: 添加蒙版' };
    },

    remove_mask(doc, args) {
      const target = aiResolveLayer(doc, args, false);
      if (target.error) return { ok: false, error: target.error };
      const layer = target.layer;
      if (!layer || !layer.mask) return { ok: false, error: '该图层没有蒙版。' };
      layer.mask = null;
      pushHistory('AI: 移除蒙版');
      aiAfterToolChange(); renderProperties();
      return { ok: true, layer_id: layer.id, has_mask: false, history: 'AI: 移除蒙版' };
    },

    create_group(doc, args) {
      doc.groups = doc.groups || [];
      const g = { id: uid('group'), name: String(args.name || ('组 ' + (doc.groups.length + 1))).slice(0, 60), visible: true, collapsed: false };
      doc.groups.push(g);
      let ids = Array.isArray(args.layer_ids) ? args.layer_ids.map(String) : (doc.activeLayerId ? [doc.activeLayerId] : []);
      ids = ids.filter((id) => doc.layers.some((l) => l.id === id));
      for (const l of doc.layers) if (ids.includes(l.id)) l.groupId = g.id;
      pushHistory('AI: 新建图层组');
      aiAfterToolChange();
      return { ok: true, group: g, layer_ids: ids, history: 'AI: 新建图层组' };
    },

    set_group_properties(doc, args) {
      const gid = String(args.group_id || '');
      const g = (doc.groups || []).find((x) => x.id === gid) || (doc.groups || []).find((x) => x.name === args.name);
      if (!g) return { ok: false, error: '找不到图层组：' + (args.group_id || args.name || '') };
      const changed = {};
      if (args.new_name !== undefined) { g.name = String(args.new_name).slice(0, 60); changed.name = g.name; }
      if (args.visible !== undefined) { const r = aiReadBool(args, 'visible'); if (r.error) return { ok: false, error: r.error }; g.visible = r.value === true; changed.visible = g.visible; }
      if (args.collapsed !== undefined) { const r = aiReadBool(args, 'collapsed'); if (r.error) return { ok: false, error: r.error }; g.collapsed = r.value === true; changed.collapsed = g.collapsed; }
      if (!Object.keys(changed).length) return { ok: false, error: '请提供 new_name、visible 或 collapsed。' };
      pushHistory('AI: 图层组属性'); aiAfterToolChange();
      return { ok: true, group: g, changed, history: 'AI: 图层组属性' };
    },

    set_layer_group(doc, args) {
      const target = aiResolveLayer(doc, args, false);
      if (target.error) return { ok: false, error: target.error };
      const layer = target.layer;
      const gid = args.group_id == null || args.group_id === '' || args.group_id === null ? null : String(args.group_id);
      if (gid && !(doc.groups || []).some((g) => g.id === gid)) return { ok: false, error: '找不到图层组：' + gid };
      layer.groupId = gid;
      pushHistory('AI: 图层分组'); aiAfterToolChange();
      return { ok: true, layer_id: layer.id, group_id: gid, history: 'AI: 图层分组' };
    },

    remove_group(doc, args) {
      const gid = String(args.group_id || '');
      const i = (doc.groups || []).findIndex((g) => g.id === gid);
      if (i < 0) return { ok: false, error: '找不到图层组：' + gid };
      doc.groups.splice(i, 1);
      for (const l of doc.layers) if (l.groupId === gid) l.groupId = null;
      pushHistory('AI: 移除图层组'); aiAfterToolChange();
      return { ok: true, removed_group_id: gid, history: 'AI: 移除图层组' };
    },

    select_subject(doc, args) {
      const r = aiSubjectMask(doc, args || {});
      if (r.ok === false) return r;
      doc.selection = r.selection;
      pushHistory('AI: 选择主体');
      aiAfterToolChange(); renderOptions();
      return { ok: true, bbox: r.bbox, subject_pixels: r.subject_pixels, background_pixels: r.background_pixels, background_ratio: r.background_ratio, tolerance: r.tolerance, history: 'AI: 选择主体' };
    },

    remove_background(doc, args) {
      args = args || {};
      const selRes = aiSubjectSelection(doc, args);
      if (selRes.ok === false) return selRes;
      const mask = selRes.selection.mask;
      let targets;
      if (args.layer_id || args.name) {
        const t = aiResolveLayer(doc, args, false); if (t.error) return { ok: false, error: t.error }; targets = [t.layer];
      } else targets = doc.layers.filter((l) => l.type !== 'adjustment' && l.visible);
      if (!targets.length) return { ok: false, error: '没有可移除背景的可见图层。' };
      for (const layer of targets) layer.canvas = applyLayerMask(layer.canvas, mask);
      pushHistory('AI: 移除背景');
      aiAfterToolChange(); renderOptions();
      return { ok: true, layers: targets.map((l) => l.id), reused_selection: Boolean(selRes.reused), history: 'AI: 移除背景' };
    },

    async replace_background(doc, args) {
      args = args || {};
      const beforeHistory = doc.historyIndex;
      const selRes = aiSubjectSelection(doc, args);
      if (selRes.ok === false) return selRes;
      const inv = aiInvertMaskCanvas(selRes.selection.mask, doc.width, doc.height);
      let masked = 0;
      // If the background was already removed (e.g. remove_background ran first), the
      // layers are transparent outside the subject — don't mask them a second time.
      const before = PS.readPixels(composeDoc(doc, doc.width, doc.height, { noPreview: true })).data;
      let opaqueBefore = 0;
      for (let i = 3; i < before.length; i += 4) if (before[i] >= 128) opaqueBefore++;
      const coverageBefore = opaqueBefore / Math.max(1, doc.width * doc.height);
      if (coverageBefore >= 0.99) {
        for (const layer of doc.layers) if (layer.type !== 'adjustment' && layer.visible) { layer.canvas = applyLayerMask(layer.canvas, inv); masked++; }
      }
      const bg = PS.createCanvas(doc.width, doc.height);
      let bgHex = null;
      if (args._imageDataUrl) {
        const img = await loadImage(args._imageDataUrl);
        aiDrawImageCover(bg.getContext('2d'), img, doc.width, doc.height);
      } else {
        const c = aiParseHexColor(args.color || args.fill || '#ffffff', 'color');
        if (c.error) return { ok: false, error: c.error };
        bgHex = c.hex;
        const ctx = bg.getContext('2d'); ctx.fillStyle = bgHex; ctx.fillRect(0, 0, doc.width, doc.height);
      }
      const layer = createLayer({
        name: String(args.name || '新背景').slice(0, 60), type: 'raster', canvas: bg,
        meta: { source: 'ai', model: args.model || null, prompt: args.prompt || null, seed: args.seed == null ? null : args.seed, license: args.license || null }
      });
      doc.layers.unshift(layer);
      doc.activeLayerId = layer.id;
      const candidate = aiRegisterCandidate(doc, layer, args, { before_history_index: beforeHistory });
      pushHistory('AI: 替换背景');
      aiAfterToolChange(); renderOptions();
      return { ok: true, layer_id: layer.id, candidate_id: candidate.id, background: bgHex, image_background: Boolean(args._imageDataUrl), layers_masked: masked, history: 'AI: 替换背景' };
    },

    async detect_text(doc, args) { return await aiDetectText(doc, args); },
    async replace_text(doc, args) { return await aiReplaceText(doc, args); },
    async analyze_text_style(doc, args) { return await aiAnalyzeTextStyle(doc, args); },
    async redact_sensitive(doc, args) { return await aiRedactSensitive(doc, args); },

    get_document_state(doc) {
      return Object.assign({ ok: true }, aiDocState(doc));
    },

    apply_adjustment(doc, args) {
      const type = typeof args.type === 'string' ? args.type.trim().toLowerCase() : '';
      const def = ADJUSTMENTS[type];
      if (!def) return { ok: false, error: `未知的调整类型 ${JSON.stringify(args.type == null ? null : args.type)}。可用：${Object.keys(ADJUSTMENTS).filter((k) => k !== 'filter').join(', ')}。` };
      if (type === 'filter') return { ok: false, error: '预设滤镜请使用 apply_filter 工具（filter + intensity）。' };
      const target = aiResolveLayer(doc, args, true);
      if (target.error) return { ok: false, error: target.error };
      const layers = target.all ? doc.layers.slice() : (target.layer ? [target.layer] : []);
      if (!layers.length) return { ok: false, error: "没有可调整的图层。" };
      const params = {};
      const notes = [];
      let anyNonDefault = false;
      for (const f of def.fields) {
        const r = aiReadNumber(args, f.key, f.key);
        if (r.error) return { ok: false, error: r.error };
        const rawVal = r.missing ? f.def : r.value;
        const c = clamp(rawVal, f.min, f.max);
        if (c !== rawVal) notes.push(`${f.key} 已限制为 ${c}`);
        if (c !== f.def) anyNonDefault = true;
        params[f.key] = c;
      }
      const zeroParams = type === 'brightness-contrast' || type === 'hue-saturation';
      const noop = zeroParams ? !anyNonDefault : !(params.amount > 0 || params.radius > 0);
      if (noop) {
        return { ok: false, error: `${def.title} 在这些参数下不会产生任何变化${zeroParams ? ' — 请至少设置一个非零值' : ''}。未应用。` };
      }
      for (const layer of layers) {
        layer.canvas = PS.applyAdjustment(layer.canvas, type, { ...params });
      }
      doc.adjustPreview = null;
      const label = 'AI: ' + def.title;
      pushHistory(label);
      aiAfterToolChange();
      return {
        ok: true, adjustment: type, title: def.title,
        layer_ids: layers.map((l) => l.id), layers: layers.map((l) => l.name),
        params, history: label, notes
      };
    },

    set_layer_properties(doc, args) {
      const target = aiResolveLayer(doc, args, false);
      if (target.error) return { ok: false, error: target.error };
      const layer = target.layer;
      if (!layer) return { ok: false, error: "未选择图层。" };
      const notes = [];
      let newName, newOpacity, newVisible, newBlend;
      if (args.name !== undefined && args.name !== null && args.name !== '') {
        if (typeof args.name !== 'string' || !args.name.trim()) return { ok: false, error: 'name 必须是非空字符串。' };
        newName = args.name.trim().replace(/\s+/g, ' ').slice(0, 80);
      }
      if (args.opacity !== undefined && args.opacity !== null && args.opacity !== '') {
        const r = aiReadNumber(args, 'opacity', 'opacity');
        if (r.error) return { ok: false, error: r.error };
        const c = clamp(r.value, 0, 100);
        if (c !== r.value) notes.push(`opacity clamped to ${c}`);
        newOpacity = Math.round(c * 10) / 10;
      }
      if (args.visible !== undefined && args.visible !== null && args.visible !== '') {
        const r = aiReadBool(args, 'visible');
        if (r.error) return { ok: false, error: r.error };
        newVisible = r.value;
      }
      if (args.blend_mode !== undefined && args.blend_mode !== null && args.blend_mode !== '') {
        if (typeof args.blend_mode !== 'string') return { ok: false, error: 'blend_mode 必须是字符串，例如 "multiply" 或 "screen"。' };
        const rawWant = String(args.blend_mode).trim();
        const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
        const want = norm(rawWant);
        let mode = PS.BLEND_MODES.find((m) => norm(m.id) === want);
        if (!mode && rawWant) mode = PS.BLEND_MODES.find((m) => m.label === rawWant);
        if (!mode && want) mode = PS.BLEND_MODES.find((m) => norm(m.label) === want);
        if (!mode) return { ok: false, error: `未知的 blend_mode ${JSON.stringify(args.blend_mode)}。可用：${PS.BLEND_MODES.map((m) => m.id).join(', ')}。` };
        newBlend = mode.id;
      }
      if (newName === undefined && newOpacity === undefined && newVisible === undefined && newBlend === undefined) {
        return { ok: false, error: '请至少提供 name、opacity、visible、blend_mode 中的一项。' };
      }
      const changed = {};
      if (newName !== undefined && newName !== layer.name) { changed.name = { from: layer.name, to: newName }; layer.name = newName; }
      if (newOpacity !== undefined && newOpacity !== layer.opacity) { changed.opacity = { from: Math.round(layer.opacity), to: newOpacity }; layer.opacity = newOpacity; }
      if (newVisible !== undefined && newVisible !== layer.visible) { changed.visible = { from: layer.visible, to: newVisible }; layer.visible = newVisible; }
      if (newBlend !== undefined && newBlend !== layer.blendMode) { changed.blend_mode = { from: layer.blendMode, to: newBlend }; layer.blendMode = newBlend; }
      if (!Object.keys(changed).length) {
        return { ok: true, layer_id: layer.id, name: layer.name, changed: {}, note: 'No values changed — the layer already had those settings.', layer: aiLayerInfo(layer) };
      }
      pushHistory('AI: 图层属性');
      aiAfterToolChange();
      return { ok: true, layer_id: layer.id, name: layer.name, changed, layer: aiLayerInfo(layer), history: 'AI: 图层属性', notes };
    },

    select_layer(doc, args) {
      const hasId = args.layer_id !== undefined && args.layer_id !== null && args.layer_id !== '';
      const hasName = args.name !== undefined && args.name !== null && args.name !== '';
      if (!hasId && !hasName) return { ok: false, error: '请提供要选择的 layer_id 或 name。' };
      let layer = null;
      if (hasId) {
        const k = String(args.layer_id).trim();
        layer = doc.layers.find((l) => l.id === k) || null;
        if (!layer) layer = doc.layers.find((l) => l.name.toLowerCase() === k.toLowerCase()) || null;
      }
      if (!layer && hasName) {
        const k = String(args.name).trim().toLowerCase();
        layer = doc.layers.find((l) => l.name.toLowerCase() === k) || doc.layers.find((l) => l.name.toLowerCase().includes(k)) || null;
      }
      if (!layer) return { ok: false, error: `找不到图层。现有图层：${aiLayerList(doc)}。` };
      doc.activeLayerId = layer.id;
      renderLayers();
      renderProperties();
      updateStatus();
      updateAiContext();
      return { ok: true, layer: aiLayerInfo(layer), layer_id: layer.id };
    },

    add_layer(doc, args) {
      let name = null;
      if (args.name !== undefined && args.name !== null && args.name !== '') {
        if (typeof args.name !== 'string') return { ok: false, error: 'name 必须是字符串。' };
        name = args.name.trim().replace(/\s+/g, ' ').slice(0, 80) || null;
      }
      const fr = aiReadColor(args.fill, 'fill');
      if (fr.error) return { ok: false, error: fr.error };
      const fill = fr.value || null;
      const canvas = PS.createCanvas(doc.width, doc.height);
      if (fill) {
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = fill;
        ctx.fillRect(0, 0, doc.width, doc.height);
      }
      const layer = createLayer({ name: name || nextName(doc, "图层"), type: 'raster', canvas });
      const active = activeLayer(doc);
      const idx = active ? doc.layers.findIndex((l) => l.id === active.id) : doc.layers.length - 1;
      doc.layers.splice(idx + 1, 0, layer);
      doc.activeLayerId = layer.id;
      pushHistory('AI: 新建图层');
      aiAfterToolChange();
      return { ok: true, layer_id: layer.id, name: layer.name, fill, index: idx + 1, layer_count: doc.layers.length, history: 'AI: 新建图层' };
    },

    duplicate_layer(doc, args) {
      const target = aiResolveLayer(doc, args, false);
      if (target.error) return { ok: false, error: target.error };
      const layer = target.layer;
      if (!layer) return { ok: false, error: "没有可复制的图层。" };
      const idx = doc.layers.findIndex((l) => l.id === layer.id);
      const copy = createLayer({
        name: layer.name + " 副本",
        type: layer.type,
        visible: layer.visible,
        opacity: layer.opacity,
        blendMode: layer.blendMode,
        canvas: PS.cloneCanvas(layer.canvas),
        text: layer.text ? { ...layer.text } : null,
        shape: layer.shape ? { ...layer.shape } : null
      });
      doc.layers.splice(idx + 1, 0, copy);
      doc.activeLayerId = copy.id;
      pushHistory('AI: 复制图层');
      aiAfterToolChange();
      return { ok: true, layer_id: copy.id, name: copy.name, source_layer_id: layer.id, layer_count: doc.layers.length, history: 'AI: 复制图层' };
    },

    delete_layer(doc, args) {
      const target = aiResolveLayer(doc, args, false);
      if (target.error) return { ok: false, error: target.error };
      const layer = target.layer;
      if (!layer) return { ok: false, error: "没有可删除的图层。" };
      if (doc.layers.length <= 1) return { ok: false, error: "不能删除最后一个图层 — 文档至少需要保留一个图层。" };
      const idx = doc.layers.findIndex((l) => l.id === layer.id);
      doc.layers.splice(idx, 1);
      doc.activeLayerId = doc.layers[Math.min(idx, doc.layers.length - 1)].id;
      pushHistory('AI: 删除图层');
      aiAfterToolChange();
      return { ok: true, deleted: { id: layer.id, name: layer.name }, active_layer_id: doc.activeLayerId, layer_count: doc.layers.length, history: 'AI: 删除图层' };
    },

    add_text(doc, args) {
      if (typeof args.text !== 'string' || !args.text.trim()) return { ok: false, error: "text 为必填项，且必须是非空字符串。" };
      const text = args.text.replace(/\r\n?/g, '\n').slice(0, 1000);
      const notes = [];
      let fontSize = 64;
      const fsr = aiReadNumber(args, 'font_size', 'font_size');
      if (fsr.error) return { ok: false, error: fsr.error };
      if (!fsr.missing) {
        const c = clamp(fsr.value, 4, 500);
        if (c !== fsr.value) notes.push(`font_size clamped to ${c}`);
        fontSize = Math.round(c * 10) / 10;
      }
      let color = '#ffffff';
      const cr = aiReadColor(args.color, 'color');
      if (cr.error) return { ok: false, error: cr.error };
      if (cr.value) color = cr.value;
      let fontFamily = 'Helvetica Neue';
      if (args.font_family !== undefined && args.font_family !== null && args.font_family !== '') {
        if (typeof args.font_family !== 'string') return { ok: false, error: 'font_family 必须是字体名，例如 "Arial"。' };
        const cleaned = args.font_family.replace(/["'`;{}<>\\]/g, '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
        if (cleaned) fontFamily = cleaned;
      }
      const br = aiReadBool(args, 'bold');
      if (br.error) return { ok: false, error: br.error };
      const ir = aiReadBool(args, 'italic');
      if (ir.error) return { ok: false, error: ir.error };
      const bold = br.value === true;
      const italic = ir.value === true;
      let align = 'left';
      if (args.align !== undefined && args.align !== null && args.align !== '') {
        const a = typeof args.align === 'string' ? args.align.trim().toLowerCase() : '';
        if (!['left', 'center', 'right'].includes(a)) return { ok: false, error: 'align 必须是 left、center 或 right 之一。' };
        align = a;
      }
      const xr = aiReadNumber(args, 'x', 'x');
      if (xr.error) return { ok: false, error: xr.error };
      const yr = aiReadNumber(args, 'y', 'y');
      if (yr.error) return { ok: false, error: yr.error };
      const mctx = PS.createCanvas(4, 4).getContext('2d');
      const metrics = PS.textMetrics(mctx, { text, fontFamily, fontSize, bold, italic });
      const blockW = metrics.width;
      const blockH = metrics.height;
      // x is an anchor: center -> block centre, right -> block right edge, left -> block left edge.
      let left;
      if (xr.missing) left = (doc.width - blockW) / 2;
      else if (align === 'center') left = xr.value - blockW / 2;
      else if (align === 'right') left = xr.value - blockW;
      else left = xr.value;
      const maxLeft = Math.max(0, doc.width - blockW);
      const clampedLeft = clamp(Math.round(left), 0, Math.round(maxLeft));
      if (clampedLeft !== Math.round(left)) notes.push(`x 已调整，使文字保持在画布内（左边缘 ${clampedLeft}px）`);
      const wantTop = yr.missing ? doc.height * 0.08 : yr.value;
      const maxTop = Math.max(0, doc.height - blockH);
      const clampedTop = clamp(Math.round(wantTop), 0, Math.round(maxTop));
      if (clampedTop !== Math.round(wantTop)) notes.push(`y 已限制为 ${clampedTop}px`);
      const textObj = { text, x: clampedLeft, y: clampedTop, fontFamily, fontSize, bold, italic, color, align };
      const canvas = PS.createCanvas(doc.width, doc.height);
      PS.renderText(canvas, textObj);
      const layer = createLayer({ name: text.split('\n')[0].trim().slice(0, 24) || "文字", type: 'text', canvas, text: textObj });
      const active = activeLayer(doc);
      const idx = active ? doc.layers.findIndex((l) => l.id === active.id) : doc.layers.length - 1;
      doc.layers.splice(idx + 1, 0, layer);
      doc.activeLayerId = layer.id;
      pushHistory('AI: 添加文字');
      aiAfterToolChange();
      return {
        ok: true, layer_id: layer.id, name: layer.name, text,
        bounds: { x: clampedLeft, y: clampedTop, w: Math.round(blockW), h: Math.round(blockH), anchor_x: xr.missing ? Math.round(clampedLeft + blockW / 2) : Math.round(xr.value) },
        font_family: fontFamily, font_size: fontSize, color, align, bold, italic,
        history: 'AI: 添加文字', notes
      };
    },

    add_shape(doc, args) {
      const kind = typeof args.kind === 'string' ? args.kind.trim().toLowerCase() : '';
      if (kind !== 'rect' && kind !== 'ellipse') return { ok: false, error: "kind 必须是 \"rect\" 或 \"ellipse\"。" };
      const vals = {};
      for (const k of ['x', 'y', 'width', 'height']) {
        const r = aiReadNumber(args, k, k);
        if (r.error) return { ok: false, error: r.error };
        if (r.missing) return { ok: false, error: `add_shape 需要 ${k}。` };
        vals[k] = r.value;
      }
      if (vals.width <= 0 || vals.height <= 0) return { ok: false, error: "width 和 height 必须大于 0。" };
      const notes = [];
      const x0 = Math.round(vals.x), y0 = Math.round(vals.y);
      const w0 = Math.round(vals.width), h0 = Math.round(vals.height);
      let x = x0, y = y0, w = w0, h = h0;
      if (x < 0) { w += x; x = 0; }
      if (y < 0) { h += y; y = 0; }
      if (x + w > doc.width) w = doc.width - x;
      if (y + h > doc.height) h = doc.height - y;
      if (w < 1 || h < 1) return { ok: false, error: `形状超出 ${doc.width}×${doc.height} 画布。` };
      if (x !== x0 || y !== y0 || w !== w0 || h !== h0) notes.push(`已限制在画布内：${x}, ${y}, ${w}×${h}`);
      const isNone = (v) => v === null || (typeof v === 'string' && ['none', 'transparent'].includes(v.trim().toLowerCase()));
      let fill = '#2f8fff';
      const fr = aiReadColor(args.fill, 'fill');
      if (fr.error) return { ok: false, error: fr.error };
      if (isNone(args.fill)) fill = null;
      else if (fr.value) fill = fr.value;
      let stroke = '#ffffff';
      const sr = aiReadColor(args.stroke, 'stroke');
      if (sr.error) return { ok: false, error: sr.error };
      if (isNone(args.stroke)) stroke = null;
      else if (sr.value) stroke = sr.value;
      let strokeWidth = 0;
      const swr = aiReadNumber(args, 'stroke_width', 'stroke_width');
      if (swr.error) return { ok: false, error: swr.error };
      if (!swr.missing) {
        const c = clamp(swr.value, 0, 200);
        if (c !== swr.value) notes.push(`stroke_width clamped to ${c}`);
        strokeWidth = c;
      }
      let radius = 0;
      const rr = aiReadNumber(args, 'radius', 'radius');
      if (rr.error) return { ok: false, error: rr.error };
      if (!rr.missing) {
        const maxR = Math.min(w, h) / 2;
        const c = clamp(rr.value, 0, maxR);
        if (c !== rr.value) notes.push(`radius clamped to ${c}`);
        radius = c;
      }
      if (!fill && !(strokeWidth > 0 && stroke)) return { ok: false, error: "形状需要填充色，或 stroke_width 大于 0 的描边色。" };
      const shape = { kind, x, y, w, h, radius: kind === 'rect' ? radius : 0, fill, stroke, strokeWidth };
      const canvas = PS.createCanvas(doc.width, doc.height);
      PS.renderShape(canvas, shape);
      const layer = createLayer({ name: nextName(doc, kind === 'rect' ? "矩形" : "椭圆"), type: 'shape', canvas, shape });
      const active = activeLayer(doc);
      const idx = active ? doc.layers.findIndex((l) => l.id === active.id) : doc.layers.length - 1;
      doc.layers.splice(idx + 1, 0, layer);
      doc.activeLayerId = layer.id;
      pushHistory('AI: 添加形状');
      aiAfterToolChange();
      return { ok: true, layer_id: layer.id, name: layer.name, shape, history: 'AI: 添加形状', notes };
    },

    move_layer(doc, args) {
      const target = aiResolveLayer(doc, args, false);
      if (target.error) return { ok: false, error: target.error };
      const layer = target.layer;
      if (!layer) return { ok: false, error: "没有可移动的图层。" };
      const dxr = aiReadNumber(args, 'dx', 'dx');
      if (dxr.error) return { ok: false, error: dxr.error };
      const dyr = aiReadNumber(args, 'dy', 'dy');
      if (dyr.error) return { ok: false, error: dyr.error };
      if (dxr.missing || dyr.missing) return { ok: false, error: "dx 和 dy 必填，单位为像素（可为负数）。" };
      const dx = Math.round(clamp(dxr.value, -8000, 8000));
      const dy = Math.round(clamp(dyr.value, -8000, 8000));
      if (dx === 0 && dy === 0) return { ok: false, error: "dx 和 dy 都为 0 — 没有可移动的距离。" };
      const nc = PS.createCanvas(doc.width, doc.height);
      nc.getContext('2d').drawImage(layer.canvas, dx, dy);
      layer.canvas = nc;
      if (layer.text) { layer.text.x += dx; layer.text.y += dy; }
      if (layer.shape) { layer.shape.x += dx; layer.shape.y += dy; }
      pushHistory('AI: 移动图层');
      aiAfterToolChange();
      const out = { ok: true, layer_id: layer.id, name: layer.name, dx, dy, history: 'AI: 移动图层' };
      if (layer.text) out.text_position = { x: layer.text.x, y: layer.text.y };
      if (layer.shape) out.shape_position = { x: layer.shape.x, y: layer.shape.y };
      return out;
    },

    crop_document(doc, args) {
      const vals = {};
      for (const k of ['x', 'y', 'width', 'height']) {
        const r = aiReadNumber(args, k, k);
        if (r.error) return { ok: false, error: r.error };
        if (r.missing) return { ok: false, error: `crop_document 需要 ${k}。` };
        vals[k] = r.value;
      }
      if (vals.width < 1 || vals.height < 1) return { ok: false, error: "width 和 height 必须至少为 1 像素。" };
      const rx = clamp(Math.round(vals.x), 0, doc.width - 1);
      const ry = clamp(Math.round(vals.y), 0, doc.height - 1);
      const rw = clamp(Math.round(vals.width), 1, doc.width - rx);
      const rh = clamp(Math.round(vals.height), 1, doc.height - ry);
      const clamped = rx !== Math.round(vals.x) || ry !== Math.round(vals.y) || rw !== Math.round(vals.width) || rh !== Math.round(vals.height);
      if (rw === doc.width && rh === doc.height && rx === 0 && ry === 0) return { ok: false, error: "裁剪范围覆盖整个画布，未做修改。" };
      const ok = applyCropRect(doc, rx, ry, rw, rh, 'AI: 裁剪');
      if (!ok) return { ok: false, error: "裁剪范围覆盖整个画布，未做修改。" };
      updateAiContext();
      return { ok: true, x: rx, y: ry, width: doc.width, height: doc.height, clamped, history: 'AI: 裁剪' };
    },

    set_selection(doc, args) {
      const finish = (sel, extra) => {
        pushHistory('AI: 选区');
        renderCanvas();
        renderProperties();
        updateStatus();
        updateAiContext();
        let info = null;
        if (sel) {
          const b = sel.bounds || { x: 0, y: 0, w: doc.width, h: doc.height };
          info = Object.assign({ kind: sel.kind || 'rect', x: b.x, y: b.y, w: b.w, h: b.h }, extra || {});
        }
        return { ok: true, selection: info, history: 'AI: 选区' };
      };
      const modeRaw = args.mode !== undefined && args.mode !== null && args.mode !== '' ? String(args.mode).trim().toLowerCase() : null;
      const shapeRaw = args.shape !== undefined && args.shape !== null && args.shape !== '' ? String(args.shape).trim().toLowerCase() : null;
      if (modeRaw) {
        if (modeRaw === 'none' || modeRaw === 'deselect' || modeRaw === 'clear') {
          if (!doc.selection) return { ok: true, selection: null, note: "没有选中任何内容。" };
          doc.selection = null;
          return finish(null);
        }
        if (modeRaw === 'all') {
          const sel = PS.fullSelection(doc.width, doc.height);
          if (!sel) return { ok: false, error: "无法创建选区。" };
          sel.d = pathForShape({ kind: 'rect', x: 0, y: 0, w: doc.width, h: doc.height });
          sel.kind = 'rect';
          doc.selection = sel;
          return finish(sel);
        }
        if (modeRaw === 'invert' || modeRaw === 'inverse') {
          if (!doc.selection) return { ok: false, error: "没有可反选的选区。请先用 mode \"all\" 或形状建立选区。" };
          const prevKind = doc.selection.kind || 'rect';
          const sel = PS.invertSelection(doc.selection, doc.width, doc.height);
          if (!sel) return { ok: false, error: "反选后的选区为空。" };
          sel.kind = prevKind;
          doc.selection = sel;
          return finish(sel);
        }
        return { ok: false, error: "mode 必须是 all、none 或 invert 之一。" };
      }
      if (!shapeRaw) return { ok: false, error: "请提供 mode（\"all\" | \"none\" | \"invert\"），或提供 shape（\"rect\" | \"ellipse\"）及 x、y、width、height。" };
      if (shapeRaw !== 'rect' && shapeRaw !== 'ellipse') return { ok: false, error: "shape 必须是 \"rect\" 或 \"ellipse\"。" };
      const vals = {};
      for (const k of ['x', 'y', 'width', 'height']) {
        const r = aiReadNumber(args, k, k);
        if (r.error) return { ok: false, error: r.error };
        if (r.missing) return { ok: false, error: `设置 shape 时必填 ${k}。` };
        vals[k] = r.value;
      }
      if (vals.width <= 0 || vals.height <= 0) return { ok: false, error: "width 和 height 必须大于 0。" };
      let feather = 0;
      const fr = aiReadNumber(args, 'feather', 'feather');
      if (fr.error) return { ok: false, error: fr.error };
      if (!fr.missing) feather = clamp(fr.value, 0, 100);
      const r = PS.normalizeRect(vals.x, vals.y, vals.width, vals.height);
      const x0 = clamp(Math.round(r.x), 0, doc.width), y0 = clamp(Math.round(r.y), 0, doc.height);
      const x1 = clamp(Math.round(r.x + r.w), 0, doc.width), y1 = clamp(Math.round(r.y + r.h), 0, doc.height);
      const w = x1 - x0, h = y1 - y0;
      if (w < 1 || h < 1) return { ok: false, error: `选区超出 ${doc.width}×${doc.height} 画布。` };
      const shape = { kind: shapeRaw, x: x0, y: y0, w, h };
      const mask = PS.createSelectionMask(doc.width, doc.height, shape, feather);
      const sel = PS.selectionFromMask(mask);
      if (!sel) return { ok: false, error: "无法用该形状创建选区。" };
      sel.kind = shapeRaw;
      if (feather === 0) {
        const d = pathForShape(shape);
        if (d) sel.d = d;
      }
      doc.selection = sel;
      return finish(sel, { feather });
    },

    find_red_boxes(doc) {
      return aiDetectRedBoxes(doc);
    },

    async replace_region_with_image(doc, args) {
      const found = aiReadImageAttachment(args);
      if (found.error) return { ok: false, error: found.error };
      const att = found.attachment;
      const vals = {};
      for (const k of ['x', 'y', 'width', 'height']) {
        const r = aiReadNumber(args, k, k);
        if (r.error) return { ok: false, error: r.error };
        if (r.missing) return { ok: false, error: k + ' 是 replace_region_with_image 的必填项。' };
        vals[k] = r.value;
      }
      if (vals.width <= 0 || vals.height <= 0) return { ok: false, error: "width 和 height 必须大于 0。" };
      const x0 = clamp(Math.round(vals.x), 0, doc.width - 1);
      const y0 = clamp(Math.round(vals.y), 0, doc.height - 1);
      const x1 = clamp(Math.round(vals.x + vals.width), 1, doc.width);
      const y1 = clamp(Math.round(vals.y + vals.height), 1, doc.height);
      const w = x1 - x0, h = y1 - y0;
      if (w < 1 || h < 1) return { ok: false, error: '区域超出 ' + doc.width + '×' + doc.height + ' 画布。' };
      const fitRaw = args.fit == null || args.fit === '' ? 'cover' : String(args.fit).trim().toLowerCase();
      if (!['cover', 'contain', 'stretch'].includes(fitRaw)) return { ok: false, error: "fit 必须是 cover、contain 或 stretch 之一。" };
      const rr = aiReadNumber(args, 'radius', 'radius');
      if (rr.error) return { ok: false, error: rr.error };
      const radius = rr.missing ? 0 : clamp(rr.value, 0, 200);
      const notes = [];
      if (x0 !== Math.round(vals.x) || y0 !== Math.round(vals.y) || w !== Math.round(vals.width) || h !== Math.round(vals.height)) notes.push('区域已限制在画布内：' + x0 + ', ' + y0 + ', ' + w + '×' + h);
      let img;
      try { img = await loadImage(att.dataUrl); }
      catch (err) { return { ok: false, error: '无法解码图片附件：' + (err && err.message ? err.message : String(err)) }; }
      const layerName = (typeof args.name === 'string' && args.name.trim()) ? args.name.trim().replace(/\s+/g, ' ').slice(0, 80) : nextName(doc, '替换图片');
      const layer = aiAddImageLayer(doc, layerName, { copyDoc: true });
      const ctx = layer.canvas.getContext('2d');
      aiDrawImageInRect(ctx, img, x0, y0, w, h, fitRaw, radius, '#ffffff');
      pushHistory('AI: 替换区域图片');
      aiAfterToolChange();
      return {
        ok: true, layer_id: layer.id, name: layer.name, attachment_id: att.id,
        region: { x: x0, y: y0, w, h }, fit: fitRaw, radius,
        source: { width: img.naturalWidth || img.width, height: img.naturalHeight || img.height },
        history: 'AI: 替换区域图片', notes
      };
    },

    async replace_red_boxes_with_image(doc, args) {
      const found = aiReadImageAttachment(args);
      if (found.error) return { ok: false, error: found.error };
      const att = found.attachment;
      const det = aiDetectRedBoxes(doc);
      if (!det.ok) return det;
      if (!det.count) return { ok: false, error: '当前文档中没有发现红色矩形标注框。请改用 replace_region_with_image 并明确传入 x、y、width、height。' };
      let boxes = det.boxes.slice();
      const notes = [];
      if (args.indexes != null) {
        const wanted = (Array.isArray(args.indexes) ? args.indexes : [args.indexes]).map((n) => Number(n)).filter((n) => Number.isFinite(n));
        if (wanted.length) {
          const set = new Set(wanted.map((n) => Math.round(n)));
          const chosen = boxes.filter((b) => set.has(b.index));
          if (!chosen.length) return { ok: false, error: '没有与 indexes 匹配的红框：' + JSON.stringify(args.indexes) + '。当前共有 ' + det.count + ' 个红框（从 1 开始编号）。' };
          if (chosen.length !== set.size) notes.push('部分请求的 index 不存在；现有红框编号 1..' + det.count);
          boxes = chosen;
        }
      }
      const fitRaw = args.fit == null || args.fit === '' ? 'cover' : String(args.fit).trim().toLowerCase();
      if (!['cover', 'contain', 'stretch'].includes(fitRaw)) return { ok: false, error: "fit 必须是 cover、contain 或 stretch 之一。" };
      const rb = aiReadBool(args, 'remove_boxes');
      if (rb.error) return { ok: false, error: rb.error };
      const removeBoxes = rb.missing ? true : rb.value;
      const rr = aiReadNumber(args, 'radius', 'radius');
      if (rr.error) return { ok: false, error: rr.error };
      const radius = rr.missing ? 0 : clamp(rr.value, 0, 200);
      let img;
      try { img = await loadImage(att.dataUrl); }
      catch (err) { return { ok: false, error: '无法解码图片附件：' + (err && err.message ? err.message : String(err)) }; }
      const layerName = (typeof args.name === 'string' && args.name.trim()) ? args.name.trim().replace(/\s+/g, ' ').slice(0, 80) : nextName(doc, '替换红框图片');
      const layer = aiAddImageLayer(doc, layerName, { copyDoc: true });
      const ctx = layer.canvas.getContext('2d');
      if (removeBoxes) {
        for (const box of boxes) {
          ctx.fillStyle = box.background || '#ffffff';
          ctx.fillRect(box.outer.x, box.outer.y, box.outer.w, box.outer.h);
        }
      }
      for (const box of boxes) {
        aiDrawImageInRect(ctx, img, box.inner.x, box.inner.y, box.inner.w, box.inner.h, fitRaw, radius, box.background || '#ffffff');
      }
      pushHistory('AI: 替换红框图片');
      aiAfterToolChange();
      return {
        ok: true, replaced: boxes.length, layer_id: layer.id, name: layer.name,
        attachment_id: att.id, fit: fitRaw, radius, removed_boxes: removeBoxes,
        boxes: boxes.map((b) => ({ index: b.index, outer: b.outer, inner: b.inner })),
        history: 'AI: 替换红框图片', notes
      };
    },

    async import_generated_layer(doc, args) {
      let dataUrl = args._imageDataUrl || '';
      if (!dataUrl && args.attachment_id) {
        const att = aiFindAttachment(args.attachment_id);
        if (att && att.kind === 'image') dataUrl = att.dataUrl || '';
      }
      if (!dataUrl) return { ok: false, error: '缺少生成图片：MCP 请传 image_path，内置助手请上传图片附件。' };
      let img;
      try { img = await loadImage(dataUrl); } catch (err) { return { ok: false, error: '生成图片无法解码：' + (err && err.message || err) }; }
      const beforeHistory = doc.historyIndex;
      const layer = aiAddImageLayer(doc, args.name || nextName(doc, 'AI 候选'), {
        meta: { source: 'ai', model: args.model || null, prompt: args.prompt || null, seed: args.seed == null ? null : args.seed, license: args.license || null }
      });
      const x = Math.round(clamp(Number(args.x == null ? 0 : args.x), 0, doc.width));
      const y = Math.round(clamp(Number(args.y == null ? 0 : args.y), 0, doc.height));
      const width = Math.round(clamp(Number(args.width == null ? doc.width - x : args.width), 1, doc.width - x));
      const height = Math.round(clamp(Number(args.height == null ? doc.height - y : args.height), 1, doc.height - y));
      const fit = ['cover', 'contain', 'stretch'].includes(String(args.fit || '').toLowerCase()) ? String(args.fit).toLowerCase() : 'cover';
      aiDrawImageInRect(layer.canvas.getContext('2d'), img, x, y, width, height, fit, Math.max(0, Number(args.radius) || 0), 'transparent');
      const candidate = aiRegisterCandidate(doc, layer, args, { before_history_index: beforeHistory });
      pushHistory('AI: 导入生成候选');
      aiAfterToolChange(); renderOptions(); renderLayers();
      return {
        ok: true, candidate_id: candidate.id, layer_id: layer.id, name: layer.name,
        candidate: aiCandidateInfo(doc, candidate), source: 'new_layer', original_pixels_untouched: true,
        history: 'AI: 导入生成候选'
      };
    },

    list_candidates(doc) {
      return { ok: true, count: (doc.candidates || []).length, candidates: (doc.candidates || []).map((c) => aiCandidateInfo(doc, c)) };
    },

    select_candidate(doc, args) {
      const candidates = doc.candidates || [];
      const target = candidates.find((c) => (args.candidate_id && c.id === String(args.candidate_id)) || (args.layer_id && c.layer_id === String(args.layer_id)));
      if (!target) return { ok: false, error: '找不到候选方案。先用 photo_list_candidates 查看 candidate_id。' };
      for (const c of candidates) {
        const layer = doc.layers.find((l) => l.id === c.layer_id);
        if (layer) layer.visible = c.id === target.id;
      }
      const chosen = doc.layers.find((l) => l.id === target.layer_id);
      if (!chosen) return { ok: false, error: '候选图层已不存在。' };
      doc.activeLayerId = chosen.id;
      pushHistory('AI: 选择候选');
      aiAfterToolChange(); renderOptions(); renderLayers();
      return { ok: true, selected: aiCandidateInfo(doc, target), candidates: candidates.map((c) => aiCandidateInfo(doc, c)) };
    },

    compare_candidates(doc) {
      const candidates = doc.candidates || [];
      if (!candidates.length) return { ok: false, error: '当前文档没有候选方案。' };
      const candidateLayers = new Set(candidates.map((c) => c.layer_id));
      const visibility = new Map(doc.layers.map((l) => [l.id, l.visible]));
      for (const l of doc.layers) if (candidateLayers.has(l.id)) l.visible = false;
      const baseCanvas = composeDoc(doc, doc.width, doc.height, { noPreview: true });
      const baseData = PS.readPixels(baseCanvas).data;
      const out = [];
      for (const c of candidates) {
        const layer = doc.layers.find((l) => l.id === c.layer_id);
        if (!layer) continue;
        layer.visible = true;
        const canvas = composeDoc(doc, doc.width, doc.height, { noPreview: true });
        const data = PS.readPixels(canvas).data;
        layer.visible = false;
        out.push(Object.assign(aiCandidateInfo(doc, c), {
          diff: aiDiffImageData(baseData, data, doc.width, doc.height, 0)
        }));
      }
      for (const l of doc.layers) if (visibility.has(l.id)) l.visible = visibility.get(l.id);
      return { ok: true, count: out.length, base: { width: doc.width, height: doc.height }, candidates: out };
    },

    get_selection_context(doc) {
      const layer = activeLayer(doc);
      const sel = doc.selection && doc.selection.bounds ? doc.selection.bounds : null;
      const selectedCandidate = (doc.candidates || []).find((c) => {
        const l = doc.layers.find((x) => x.id === c.layer_id);
        return l && l.visible;
      }) || null;
      return {
        ok: true,
        document: { id: doc.id, name: doc.name, width: doc.width, height: doc.height, history_index: doc.historyIndex },
        selection: sel ? { x: sel.x, y: sel.y, w: sel.w, h: sel.h, kind: doc.selection.kind || 'rect' } : null,
        active_layer: layer ? aiLayerInfo(layer, doc, doc.layers.indexOf(layer)) : null,
        selected_candidate: selectedCandidate ? aiCandidateInfo(doc, selectedCandidate) : null,
        visible_layers: doc.layers.filter((l) => l.visible).map((l) => ({ id: l.id, name: l.name, type: l.type })),
        comments: (doc.comments || []).filter((c) => !c.resolved).map((c) => ({ ...c })),
        suggested_actions: sel ? ['inspect', 'apply_adjustment', 'replace_text', 'add_mask', 'focus_region'] : ['set_selection', 'select_subject', 'get_document_state']
      };
    },

    focus_region(doc, args) {
      const x = Math.round(clamp(Number(args.x), 0, doc.width));
      const y = Math.round(clamp(Number(args.y), 0, doc.height));
      const w = Math.round(clamp(Number(args.width), 1, doc.width - x));
      const h = Math.round(clamp(Number(args.height), 1, doc.height - y));
      if (![x, y, w, h].every(Number.isFinite)) return { ok: false, error: 'focus_region 需要有效的 x/y/width/height。' };
      const mask = PS.createSelectionMask(doc.width, doc.height, { kind: 'rect', x, y, w, h }, 0);
      let sel = PS.selectionFromMask(mask);
      if (sel) sel.kind = 'rect';
      doc.selection = sel;
      pushHistory('AI: 聚焦区域');
      renderCanvas(); renderProperties(); updateStatus();
      const msg = String(args.message || ('已定位到 ' + x + ',' + y + ' · ' + w + '×' + h)).slice(0, 160);
      showToast(msg);
      return { ok: true, region: { x, y, w, h }, message: msg, history: 'AI: 聚焦区域' };
    },

    add_comment(doc, args) {
      const text = String(args.text || '').trim();
      if (!text) return { ok: false, error: '评论内容不能为空。' };
      const layer = args.layer_id ? doc.layers.find((l) => l.id === String(args.layer_id)) : null;
      const comment = {
        id: 'comment_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
        layer_id: layer ? layer.id : null,
        x: Number.isFinite(Number(args.x)) ? Math.round(Number(args.x)) : null,
        y: Number.isFinite(Number(args.y)) ? Math.round(Number(args.y)) : null,
        text: text.slice(0, 2000),
        author: args.author === 'agent' ? 'agent' : 'user',
        created_at: new Date().toISOString(),
        resolved: false,
        replies: []
      };
      doc.comments = Array.isArray(doc.comments) ? doc.comments : [];
      doc.comments.push(comment);
      markDocMetaDirty(doc);
      return { ok: true, comment: { ...comment }, count: doc.comments.length };
    },

    list_comments(doc) {
      return { ok: true, count: (doc.comments || []).length, comments: (doc.comments || []).map((c) => ({ ...c, replies: (c.replies || []).map((r) => ({ ...r })) })) };
    },

    resolve_comment(doc, args) {
      const comment = (doc.comments || []).find((c) => c.id === String(args.comment_id || ''));
      if (!comment) return { ok: false, error: '找不到 comment_id：' + (args.comment_id || '') };
      const reply = String(args.reply || '').trim();
      if (reply) comment.replies = (comment.replies || []).concat([{ author: 'agent', text: reply.slice(0, 2000), created_at: new Date().toISOString() }]);
      comment.resolved = true;
      comment.resolved_at = new Date().toISOString();
      markDocMetaDirty(doc);
      return { ok: true, comment: { ...comment } };
    },

    list_filters() {
      const ui = window.PhotoStudioFiltersUI;
      if (!ui || typeof ui.listTool !== 'function') return { ok: false, error: '滤镜模块未加载。' };
      return ui.listTool();
    },

    apply_filter(doc, args) {
      const ui = window.PhotoStudioFiltersUI;
      if (!ui || typeof ui.applyTool !== 'function') return { ok: false, error: '滤镜模块未加载。' };
      return ui.applyTool(doc, args);
    }
  };

  function aiRunTool(name, args) {
    try {
      if (typeof name !== 'string' || !name.trim()) return { ok: false, error: "缺少工具名称。" };
      name = name.trim();
      if (args === undefined || args === null || args === '') args = {};
      if (typeof args === 'string') {
        try { args = JSON.parse(args); } catch (_) { return { ok: false, error: "工具参数不是有效的 JSON。" }; }
      }
      if (!aiIsPlainObject(args)) return { ok: false, error: "工具参数必须是 JSON 对象。" };
      const handler = Object.prototype.hasOwnProperty.call(AI_TOOL_HANDLERS, name) ? AI_TOOL_HANDLERS[name] : null;
      if (!handler) return { ok: false, error: `未知工具 "${name}"。可用工具：${Object.keys(AI_TOOL_HANDLERS).join(', ')}。` };
      const doc = activeDoc();
      if (!doc) return { ok: false, error: "没有打开的文档。请先打开或新建文档。" };
      const trace = mcpTraceStart(doc, name, args);
      const finish = (result) => { updateAiContext(); return aiIsPlainObject(result) ? result : { ok: true, result }; };
      let out;
      try { out = handler(doc, args); }
      catch (err) {
        const failed = { ok: false, error: "工具执行失败：" + (err && err.message ? err.message : String(err)) };
        mcpTraceFinish(trace, failed);
        return failed;
      }
      if (out && typeof out.then === 'function') {
        return Promise.resolve(out).then((result) => {
          mcpTraceFinish(trace, result);
          return finish(result);
        }, (err) => {
          const failed = { ok: false, error: "工具执行失败：" + (err && err.message ? err.message : String(err)) };
          mcpTraceFinish(trace, failed);
          return failed;
        });
      }
      mcpTraceFinish(trace, out);
      return finish(out);
    } catch (err) {
      return { ok: false, error: "工具执行失败：" + (err && err.message ? err.message : String(err)) };
    }
  }

  /* ---- tool activity summaries ---- */

  function aiToolSummary(name, args, result) {
    args = args || {};
    result = result || {};
    if (result.ok === false) return String(result.error || "失败").slice(0, 160);
    switch (name) {
      case 'get_document_state':
        return `${result.width}×${result.height} · ${(result.layers || []).length} 个图层`;
      case 'apply_adjustment':
        return `${result.title || result.adjustment} · ${(result.layer_ids || []).length > 1 ? '所有图层' : ((result.layers && result.layers[0]) || '图层')}`;
      case 'set_layer_properties': {
        const keys = Object.keys(result.changed || {});
        if (!keys.length) return "无变更";
        const keyNames = { name: '名称', opacity: '不透明度', visible: '可见', blend_mode: '混合模式' };
        return `${result.name}: ${keys.map((k) => {
          const v = result.changed[k];
          const to = v && typeof v === 'object' ? v.to : v;
          const shown = k === 'visible' ? (to ? '显示' : '隐藏') : to;
          return `${keyNames[k] || k} → ${shown}`;
        }).join(', ')}`;
      }
      case 'select_layer':
        return `已选择“${(result.layer && result.layer.name) || ''}”`;
      case 'add_layer':
        return `新建图层“${result.name}”${result.fill ? ' · 填充 ' + result.fill : ''}`;
      case 'duplicate_layer':
        return `已复制为“${result.name}”`;
      case 'delete_layer':
        return `已删除“${(result.deleted && result.deleted.name) || ''}”`;
      case 'add_text':
        return `“${String(result.text || '').split('\n')[0].slice(0, 24)}” · ${({ left: '左对齐', center: '居中', right: '右对齐' }[result.align] || result.align)} · 锚点 x=${result.bounds ? result.bounds.anchor_x : '?'}, y=${result.bounds ? result.bounds.y : '?'}`;
      case 'add_shape':
        return result.shape ? `${result.shape.kind === 'ellipse' ? "椭圆" : "矩形"} ${result.shape.w}×${result.shape.h} · 位置 ${result.shape.x}, ${result.shape.y}` : "已添加形状";
      case 'move_layer':
        return `“${result.name}” 移动 ${result.dx >= 0 ? '+' : ''}${result.dx}, ${result.dy >= 0 ? '+' : ''}${result.dy} px`;
      case 'crop_document':
        return `已裁剪为 ${result.width}×${result.height}`;
      case 'set_selection':
        return result.selection ? `${({ rect: '矩形', ellipse: '椭圆', poly: '套索', lasso: '套索' }[result.selection.kind] || result.selection.kind)}选区 ${result.selection.w}×${result.selection.h} · 位置 ${result.selection.x}, ${result.selection.y}` : "已清除选区";
      case 'find_red_boxes':
        return result.count ? `发现 ${result.count} 个红框 · ${(result.boxes || []).map((b) => b.inner.w + '×' + b.inner.h).join(', ')}` : '未发现红框';
      case 'replace_region_with_image':
        return `替换 ${result.region.w}×${result.region.h} 区域 · ${result.name}`;
      case 'replace_red_boxes_with_image':
        return `替换 ${result.replaced} 个红框中的图片 · ${result.name}`;
      case 'replace_text': {
        const styleNote = result.style && result.style.summary ? ' · ' + result.style.summary : '';
        const checkNote = result.verify ? (result.verify.ok ? ' · 校验通过' : ' · 校验失败') : '';
        return `“${String(result.source_text == null ? '' : result.source_text).slice(0, 18)}” → “${String(result.text || '').slice(0, 18)}”${styleNote}${checkNote}`;
      }
      case 'analyze_text_style':
        return result.recommended ? `${result.recommended.font_family} ${result.weight ? result.weight.label : ''} · ${result.font_size}px · ${result.color}` : '已分析';
      default:
        return "完成";
    }
  }

  function aiToolSummaryText(tools) {
    const ok = (tools || []).filter((t) => t.ok);
    if (!ok.length) return "没有做任何修改。";
    return "已完成：" + ok.map((t) => t.summary).join(' · ') + '.';
  }

  /* ---- sessions (localStorage; Agents SDK items are the model history) ---- */

  function aiMakeId(prefix) {
    return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function aiTitleFromText(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return "新对话";
    return t.length > 48 ? t.slice(0, 47) + '…' : t;
  }

  function aiLoadSessions() {
    try {
      const raw = window.localStorage.getItem(AI_SESSION_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((s) => s && typeof s === 'object' && typeof s.id === 'string' && Array.isArray(s.messages)).map((s) => ({
        id: s.id,
        title: typeof s.title === 'string' && s.title ? s.title : "对话",
        messages: s.messages.filter((m) => m && typeof m === 'object' && typeof m.role === 'string').map((m) => m.pending ? Object.assign({}, m, { pending: false }) : m),
        items: Array.isArray(s.items) ? s.items.filter((m) => m && typeof m === 'object') : [],
        attachments: (s.attachments && typeof s.attachments === 'object' && !Array.isArray(s.attachments)) ? s.attachments : {},
        compaction: s.compaction && typeof s.compaction === 'object' ? s.compaction : null,
        createdAt: Number(s.createdAt) || Date.now(),
        updatedAt: Number(s.updatedAt) || Number(s.createdAt) || Date.now()
      }));
    } catch (_) {
      return [];
    }
  }

  function aiSaveSessions() {
    try {
      const keep = state.ai.sessions
        .filter((s) => s.messages && s.messages.length)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, AI_MAX_SESSIONS);
      window.localStorage.setItem(AI_SESSION_KEY, JSON.stringify(keep));
      return true;
    } catch (_) {
      return false;
    }
  }

  function aiNewSession() {
    const now = Date.now();
    return { id: aiMakeId('chat'), title: "新对话", messages: [], items: [], attachments: {}, compaction: null, createdAt: now, updatedAt: now };
  }

  function aiEnsureSession() {
    let s = state.ai.sessions.find((x) => x.id === state.ai.sessionId);
    if (!s) {
      s = aiNewSession();
      state.ai.sessions.push(s);
      state.ai.sessionId = s.id;
    }
    if (!Array.isArray(s.items)) s.items = [];
    if (!s.attachments || typeof s.attachments !== 'object' || Array.isArray(s.attachments)) s.attachments = {};
    return s;
  }

  function aiHistoryList() {
    return state.ai.sessions
      .filter((s) => s.messages && s.messages.length)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, AI_HISTORY_LIMIT);
  }

  function aiFormatTime(ts) {
    try {
      const d = new Date(ts);
      const now = new Date();
      if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    } catch (_) {
      return '';
    }
  }

  function aiCloseSettings() {
    state.ai.settingsOpen = false;
    if (dom.aiSettingsMenu) dom.aiSettingsMenu.hidden = true;
    if (dom.aiSettings) dom.aiSettings.setAttribute('aria-expanded', 'false');
  }

  function aiNewChat() {
    const ai = state.ai;
    if (ai.running) { showToast("请先停止当前请求。", 'warn'); return; }
    ai.sessions = ai.sessions.filter((s) => s.messages && s.messages.length);
    const s = aiNewSession();
    ai.sessions.push(s);
    ai.sessionId = s.id;
    ai.historyOpen = false;
    ai.pendingAttachments = [];
    aiCloseSettings();
    aiRenderPendingAttachments();
    aiSetStatusLine(aiIdleStatusLine(), '');
    aiRenderChat();
    aiRenderHistoryMenu();
    aiSaveSessions();
    if (dom.aiInput) dom.aiInput.focus();
  }

  function aiSwitchSession(id) {
    const ai = state.ai;
    if (ai.running) return;
    const s = ai.sessions.find((x) => x.id === id);
    ai.historyOpen = false;
    if (!s) { aiRenderHistoryMenu(); return; }
    ai.sessionId = s.id;
    ai.pendingAttachments = [];
    aiRenderPendingAttachments();
    aiSetStatusLine(aiIdleStatusLine(), '');
    aiRenderChat();
    aiRenderHistoryMenu();
    aiUpdateContextUsage();
  }

  /* ---- context sent with each user message ---- */

  function aiDocSummary(doc) {
    return aiDocState(doc);
  }

  function aiDocThumbnail(doc) {
    if (!doc) return null;
    const scale = Math.min(1, AI_THUMB_EDGE / Math.max(doc.width, doc.height));
    const w = Math.max(1, Math.round(doc.width * scale));
    const h = Math.max(1, Math.round(doc.height * scale));
    const composed = composeDoc(doc, w, h, { noPreview: true });
    const out = PS.createCanvas(w, h);
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(composed, 0, 0);
    return out.toDataURL('image/jpeg', AI_THUMB_QUALITY);
  }

  function aiFormatBytes(n) {
    n = Number(n) || 0;
    if (n >= 1024 * 1024) return (Math.round(n / 1024 / 1024 * 10) / 10) + ' MB';
    if (n >= 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
    return Math.max(0, Math.round(n)) + ' B';
  }

  function aiAttachmentKind(file) {
    const name = String(file && file.name || 'file');
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    const mime = String(file && file.type || '').toLowerCase();
    if (mime.startsWith('image/') || AI_ATTACH_IMAGE_EXT.includes(ext)) return 'image';
    if (mime.startsWith('text/') || AI_ATTACH_TEXT_EXT.includes(ext)) return 'text';
    return 'other';
  }

  function aiReadFileDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('无法读取文件'));
      reader.readAsDataURL(file);
    });
  }

  async function aiReadFileText(file) {
    if (typeof file.text === 'function') return await file.text();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('无法读取文件'));
      reader.readAsText(file);
    });
  }

  async function aiAttachmentFromFile(file) {
    if (!file) throw new Error('没有文件');
    const name = String(file.name || 'file');
    const kind = aiAttachmentKind(file);
    if (kind === 'image') {
      if (Number(file.size) > AI_ATTACH_RAW_MAX) throw new Error('图片超过 24 MB 上限');
      let dataUrl = await aiReadFileDataUrl(file);
      const img = await loadImage(dataUrl);
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (!w || !h) throw new Error('图片没有有效像素');
      let mime = file.type || 'image/png';
      if (Math.max(w, h) > AI_ATTACH_IMAGE_MAX_EDGE || dataUrl.length > AI_ATTACH_IMAGE_MAX_DATA) {
        const scale = Math.min(1, AI_ATTACH_IMAGE_MAX_EDGE / Math.max(w, h));
        const tw = Math.max(1, Math.round(w * scale));
        const th = Math.max(1, Math.round(h * scale));
        const c = PS.createCanvas(tw, th);
        c.getContext('2d').drawImage(img, 0, 0, tw, th);
        dataUrl = c.toDataURL('image/jpeg', 0.86);
        mime = 'image/jpeg';
        w = tw; h = th;
      }
      return { id: aiMakeId('att'), name, mime, size: Number(file.size) || 0, kind: 'image', width: w, height: h, dataUrl };
    }
    if (kind === 'text') {
      if (Number(file.size) > 5 * 1024 * 1024) throw new Error('文本文件超过 5 MB 上限');
      let text = await aiReadFileText(file);
      let truncated = false;
      if (text.length > AI_ATTACH_TEXT_MAX) { text = text.slice(0, AI_ATTACH_TEXT_MAX); truncated = true; }
      return { id: aiMakeId('att'), name, mime: file.type || 'text/plain', size: Number(file.size) || text.length, kind: 'text', text, truncated };
    }
    throw new Error('暂不支持此文件类型（仅支持图片和文本文件）');
  }

  async function aiAddFiles(fileList) {
    const ai = state.ai;
    if (ai.running) { showToast('请先等待当前回复结束，再添加附件。', 'warn'); return { ok: false, added: 0 }; }
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return { ok: false, added: 0 };
    if (!Array.isArray(ai.pendingAttachments)) ai.pendingAttachments = [];
    const added = [];
    const errors = [];
    for (const file of files) {
      if (ai.pendingAttachments.length >= AI_MAX_ATTACHMENTS) { errors.push('最多添加 ' + AI_MAX_ATTACHMENTS + ' 个附件'); break; }
      try {
        const att = await aiAttachmentFromFile(file);
        if (ai.pendingAttachments.some((x) => x && x.name === att.name && x.size === att.size && x.kind === att.kind)) {
          errors.push(att.name + '：已在待发送附件中');
          continue;
        }
        ai.pendingAttachments.push(att);
        added.push(att);
      } catch (err) {
        errors.push((file && file.name ? file.name : '文件') + '：' + (err && err.message ? err.message : String(err)));
      }
    }
    aiRenderPendingAttachments();
    if (errors.length) showToast(errors.join('；'), 'warn');
    if (dom.aiInput) dom.aiInput.focus();
    return { ok: added.length > 0, added: added.length, errors };
  }

  function aiPendingAttachmentHtml(a) {
    const isImg = a.kind === 'image' && a.dataUrl;
    const meta = a.kind === 'image'
      ? (a.width + '×' + a.height + ' · ' + aiFormatBytes(a.size))
      : (a.kind === 'text' ? ((a.text || '').length + ' 字符') : aiFormatBytes(a.size));
    return '<div class="ai-att-chip" data-testid="ai-attachment-chip" data-attachment-id="' + esc(a.id) + '" title="' + esc(a.name) + '">' +
      (isImg ? '<img src="' + esc(a.dataUrl) + '" alt="">' : '<span class="ai-att-ico">' + (a.kind === 'text' ? 'TXT' : 'FILE') + '</span>') +
      '<span class="ai-att-meta"><span class="ai-att-name">' + esc(a.name) + '</span><span class="ai-att-size">' + esc(meta) + '</span></span>' +
      '<button type="button" class="ai-att-remove" data-action="ai-remove-attachment" data-attachment-id="' + esc(a.id) + '" aria-label="移除附件 ' + esc(a.name) + '"><svg class="icon" aria-hidden="true"><use href="#i-close"></use></svg></button></div>';
  }

  function aiRenderPendingAttachments() {
    const el = dom.aiAttachments;
    if (!el) return;
    const list = Array.isArray(state.ai.pendingAttachments) ? state.ai.pendingAttachments : [];
    el.hidden = !list.length;
    el.innerHTML = list.map(aiPendingAttachmentHtml).join('');
  }

  function aiUserAttachmentsHtml(m) {
    const list = Array.isArray(m && m.attachments) ? m.attachments : [];
    if (!list.length) return '';
    let sess = null;
    try { sess = aiEnsureSession(); } catch (_) {}
    const items = list.map((meta) => {
      const a = (sess && sess.attachments && sess.attachments[meta.id]) || meta;
      if (a.kind === 'image' && a.dataUrl) {
        return '<div class="ai-msg-att" data-testid="ai-message-attachment" data-attachment-id="' + esc(a.id) + '" title="' + esc(a.name) + '">' +
          '<img src="' + esc(a.dataUrl) + '" alt="' + esc(a.name) + '"><span class="ai-msg-att-name">' + esc(a.name) + '</span></div>';
      }
      return '<div class="ai-msg-att file" data-testid="ai-message-attachment" data-attachment-id="' + esc(a.id) + '" title="' + esc(a.name) + '">' +
        '<span class="ai-att-ico">' + (a.kind === 'text' ? 'TXT' : 'FILE') + '</span>' +
        '<span class="ai-msg-att-name">' + esc(a.name) + '</span>' +
        '<span class="ai-msg-att-size">' + esc(a.kind === 'text' ? ((a.text || '').length + ' 字符') : aiFormatBytes(a.size)) + '</span></div>';
    }).join('');
    return '<div class="ai-msg-attachments" data-testid="ai-message-attachments">' + items + '</div>';
  }

  function aiStripOldImages(items) {
    if (!Array.isArray(items)) return items;
    for (const it of items) {
      if (!it || it.type !== 'message' || it.role !== 'user' || !Array.isArray(it.content)) continue;
      const text = it.content.filter((p) => p && (p.type === 'input_text' || p.type === 'text') && typeof p.text === 'string').map((p) => p.text).join('\n');
      const hadImage = it.content.some((p) => p && p.type === 'input_image');
      it.content = (text || '(previous message)') + (hadImage ? '\n[Earlier screenshots or uploaded images omitted to keep context small.]' : '');
    }
    return items;
  }

  function updateAiContext() {
    if (!dom.aiContext) return;
    const doc = activeDoc();
    const ai = state.ai;
    if (!doc) {
      dom.aiContext.textContent = "没有文档";
      dom.aiContext.title = '没有打开的文档';
      aiUpdateContextUsage();
      return;
    }
    const layer = activeLayer(doc);
    let text = doc.name + ' · ' + doc.width + '×' + doc.height + ' · ' + (layer ? layer.name : '—');
    if (doc.selection && doc.selection.bounds) {
      const b = doc.selection.bounds;
      text += ' · 选区 ' + b.w + '×' + b.h;
    }
    text += ai.attachScreenshot ? ' · 截图' : ' · 无截图';
    dom.aiContext.textContent = text;
    dom.aiContext.title = '随每条消息发送：' + text + ' · 当前图层：' + (layer ? layer.name : '—');
    aiUpdateContextUsage();
  }

  function aiAttachmentListLines(list) {
    return (list || []).map((a) => {
      if (a.kind === 'image') return '- attachment_id: ' + a.id + ' · 图片 · ' + a.name + ' · ' + a.width + '×' + a.height + ' px';
      if (a.kind === 'text') return '- attachment_id: ' + a.id + ' · 文本 · ' + a.name + ' · ' + (a.text || '').length + ' 字符' + (a.truncated ? '（已截断）' : '');
      return '- attachment_id: ' + a.id + ' · 文件 · ' + a.name;
    }).join('\n');
  }

  function aiBuildUserItem(text, summary, imageDataUrl, attachments, session) {
    const atts = Array.isArray(attachments) ? attachments : [];
    const lines = [text, '', '[Current document]', JSON.stringify(summary)];
    lines.push(imageDataUrl ? '[本条消息附带当前画布截图]' : '(本条消息未附带画布截图。)');
    if (atts.length) {
      lines.push('', '[本条消息的附件]');
      lines.push(aiAttachmentListLines(atts));
      lines.push('使用工具时请用上面的 attachment_id 引用附件；图片本身也已作为 input_image 附在本条消息里。');
    }
    const prior = session && session.attachments ? Object.values(session.attachments).filter((a) => a && !atts.some((x) => x.id === a.id)) : [];
    if (prior.length) {
      lines.push('', '[本会话可用附件（此前上传，仍可用 attachment_id 引用）]');
      lines.push(aiAttachmentListLines(prior));
    }
    for (const a of atts) {
      if (a.kind === 'text' && typeof a.text === 'string') {
        lines.push('', '--- 文本附件：' + a.name + (a.truncated ? '（已截断）' : '') + ' ---', a.text, '--- 文本附件结束 ---');
      }
    }
    const hasImage = Boolean(imageDataUrl) || atts.some((a) => a.kind === 'image' && a.dataUrl);
    if (!hasImage) return { type: 'message', role: 'user', content: lines.join('\n') };
    const content = [{ type: 'input_text', text: lines.join('\n') }];
    if (imageDataUrl) content.push({ type: 'input_image', image: imageDataUrl, detail: 'auto' });
    for (const a of atts) if (a.kind === 'image' && a.dataUrl) content.push({ type: 'input_image', image: a.dataUrl, detail: 'auto' });
    return { type: 'message', role: 'user', content };
  }

  /* ---- AI client (IPC bridge, or an injected fake in the self-test) ---- */

  function aiClient() {
    if (state.ai.client) return state.ai.client;
    const bridge = window.photoStudio || {};
    const missing = () => Promise.resolve({ ok: false, error: "AI 桥接不可用 — 请重启 PhotoStudio。" });
    return {
      config: () => (bridge.aiConfig ? bridge.aiConfig() : missing()),
      listModels: () => (bridge.aiListModels ? bridge.aiListModels() : missing()),
      run: (payload) => (bridge.aiRun ? bridge.aiRun(payload) : missing()),
      abort: (runId) => (bridge.aiAbort ? bridge.aiAbort(runId) : Promise.resolve({ ok: false })),
      approve: (payload) => (bridge.aiApprove ? bridge.aiApprove(payload) : missing()),
      toolResult: (payload) => (bridge.aiToolResult ? bridge.aiToolResult(payload) : missing()),
      summarize: (payload) => (bridge.aiSummarize ? bridge.aiSummarize(payload) : missing()),
      onEvent: (cb) => (bridge.onAiEvent ? bridge.onAiEvent(cb) : () => {})
    };
  }

  function aiBindClientEvents() {
    if (state.ai._clientUnsub) { try { state.ai._clientUnsub(); } catch (_) {} state.ai._clientUnsub = null; }
    const c = aiClient();
    if (c && typeof c.onEvent === 'function') {
      try {
        const un = c.onEvent(aiHandleEvent);
        if (typeof un === 'function') state.ai._clientUnsub = un;
      } catch (_) { /* ignore */ }
    }
  }

  function aiSetClient(client) {
    if (state.ai._clientUnsub) { try { state.ai._clientUnsub(); } catch (_) {} state.ai._clientUnsub = null; }
    state.ai.client = client || null;
    aiBindClientEvents();
  }

  /* ---- models + status ---- */

  function aiSavedModel() {
    try { return window.localStorage.getItem(AI_MODEL_KEY) || null; } catch (_) { return null; }
  }

  function aiSaveModel(id) {
    try { if (id) window.localStorage.setItem(AI_MODEL_KEY, id); } catch (_) {}
  }

  function aiHost() {
    return (state.ai.config && state.ai.config.host) || AI_DEFAULT_HOST;
  }

  function aiIdleStatusLine() {
    return 'Magpie ' + aiHost() + " · 本地网关";
  }

  function aiModelCandidates() {
    const models = state.ai.models || [];
    const capable = models.filter((m) => m.vision && m.tools);
    return capable.length ? capable : models;
  }

  function aiPickModel() {
    const ai = state.ai;
    const models = ai.models || [];
    const saved = aiSavedModel();
    const def = (ai.config && ai.config.defaultModel) || AI_DEFAULT_MODEL;
    if (!models.length) return ai.model || saved || def;
    const cands = aiModelCandidates();
    const candIds = new Set(cands.map((m) => m.id));
    for (const id of [ai.model, saved, def, AI_DEFAULT_MODEL]) {
      if (id && candIds.has(id)) return id;
    }
    return cands.length ? cands[0].id : def;
  }

  function aiFormatContext(n) {
    if (!n || !Number.isFinite(Number(n))) return '';
    const v = Number(n);
    if (v >= 1000000) return (Math.round(v / 100000) / 10) + "M 上下文";
    if (v >= 1000) return Math.round(v / 1000) + "K 上下文";
    return Math.round(v) + " 上下文";
  }

  function aiFormatTokenCount(n) {
    n = Math.max(0, Number(n) || 0);
    if (n >= 1000000) return (Math.round(n / 100000) / 10) + 'M';
    if (n >= 1000) return (Math.round(n / 100) / 10) + 'k';
    return String(Math.round(n));
  }

  function aiNormalizeSteps(v) {
    const n = Number(v);
    return [4, 8, 16, 24].includes(n) ? n : AI_DEFAULT_MAX_STEPS;
  }

  /* ---- thinking depth (reasoning effort), remembered per model ---- */

  function aiLoadReasoningMap() {
    const out = {};
    try {
      const raw = JSON.parse(window.localStorage.getItem(AI_REASONING_KEY) || '{}');
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        Object.keys(raw).forEach((k) => {
          const v = typeof raw[k] === 'string' ? raw[k].toLowerCase() : '';
          if (AI_REASONING_LEVELS.includes(v)) out[k] = v;
        });
      }
    } catch (_) {}
    return out;
  }

  function aiSaveReasoningMap() {
    try { window.localStorage.setItem(AI_REASONING_KEY, JSON.stringify(state.ai.reasoning || {})); } catch (_) {}
  }

  function aiReasoningLabel(level) { return AI_REASONING_LABELS[level] || String(level || ''); }

  function aiModelReasoningLevels(modelId) {
    const m = (state.ai.models || []).find((x) => x.id === modelId);
    if (!m || !m.reasoning || !Array.isArray(m.reasoningLevels)) return [];
    return m.reasoningLevels.filter((l) => AI_REASONING_LEVELS.includes(l));
  }

  function aiModelReasoning(modelId) {
    const id = modelId || state.ai.model;
    const v = (state.ai.reasoning || {})[id];
    if (!v) return '';
    return aiModelReasoningLevels(id).includes(v) ? v : '';
  }

  function aiSetModelReasoning(level) {
    const ai = state.ai;
    const id = ai.model;
    if (!id) return '';
    const v = aiModelReasoningLevels(id).includes(level) ? level : '';
    if (!ai.reasoning || typeof ai.reasoning !== 'object') ai.reasoning = {};
    if (v) ai.reasoning[id] = v; else delete ai.reasoning[id];
    aiSaveReasoningMap();
    return v;
  }

  function aiRenderReasoningUI() {
    const sel = dom.aiReasoning;
    if (!sel) return;
    const ai = state.ai;
    const m = (ai.models || []).find((x) => x.id === ai.model);
    const levels = aiModelReasoningLevels(ai.model);
    let html = '';
    if (!m) html = '<option value="">模型不可用</option>';
    else if (!m.reasoning) html = '<option value="">该模型不支持</option>';
    else if (!levels.length) html = '<option value="">该模型未声明档位</option>';
    else html = '<option value="">默认（模型自动）</option>' + levels.map((l) => '<option value="' + esc(l) + '">' + esc(aiReasoningLabel(l)) + '</option>').join('');
    sel.innerHTML = html;
    sel.value = levels.length ? (aiModelReasoning(ai.model) || '') : '';
    if (sel.selectedIndex < 0) sel.selectedIndex = 0;
    sel.disabled = Boolean(ai.running) || !levels.length;
    sel.title = levels.length
      ? '给所选模型设定思考深度（reasoning effort），按模型记住；默认由模型自行决定'
      : (m && m.reasoning ? '该模型没有声明可选的思考深度档位' : '该模型不支持思考深度');
  }

  function aiModelContext() {
    const m = (state.ai.models || []).find((x) => x.id === state.ai.model);
    return m && Number(m.context) > 0 ? Number(m.context) : 0;
  }

  function aiCompactThreshold() {
    const ctx = aiModelContext();
    return ctx > 0 ? Math.max(16000, Math.floor(ctx * AI_COMPACT_RATIO)) : 120000;
  }

  function aiEstimateTokens(items) {
    try { return Math.ceil(JSON.stringify(items || []).length / 4); } catch (_) { return 0; }
  }

  function aiUpdateContextUsage() {
    if (!dom.aiContextUsage) return;
    const session = state.ai.sessionId ? state.ai.sessions.find((s) => s.id === state.ai.sessionId) : null;
    const tokens = aiEstimateTokens(session && session.items ? session.items : []);
    const limit = aiCompactThreshold();
    const pct = limit > 0 ? Math.min(999, Math.round((tokens / limit) * 100)) : 0;
    dom.aiContextUsage.textContent = aiFormatTokenCount(tokens) + ' / ' + aiFormatTokenCount(limit) + ' · ' + pct + '%';
    dom.aiContextUsage.title = '估算上下文用量：' + tokens + ' / ' + limit + ' tokens（达到模型窗口的 ' + Math.round(AI_COMPACT_RATIO * 100) + '% 时自动压缩）';
  }

  function aiRenderModels() {
    const ai = state.ai;
    const sel = dom.aiModel;
    if (!sel) return;
    const list = aiModelCandidates();
    if (!list.length) {
      const fallback = ai.model || (ai.config && ai.config.defaultModel) || AI_DEFAULT_MODEL;
      sel.innerHTML = '<option value="' + esc(fallback) + '">' + esc(fallback) + '</option>';
      sel.value = fallback;
    } else {
      if (!list.some((m) => m.id === ai.model)) ai.model = aiPickModel();
      const groups = new Map();
      list.forEach((m) => { const k = m.ownedBy || 'Magpie'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); });
      const opt = (m) => {
        const effort = aiModelReasoning(m.id);
        const label = (m.displayName || m.id) + (effort ? ' · 思考 ' + aiReasoningLabel(effort) : '');
        return '<option value="' + esc(m.id) + '">' + esc(label) + '</option>';
      };
      let html = '';
      if (groups.size > 1) {
        groups.forEach((arr, k) => { html += '<optgroup label="' + esc(k) + '">' + arr.map(opt).join('') + '</optgroup>'; });
      } else {
        html = list.map(opt).join('');
      }
      sel.innerHTML = html;
      sel.value = ai.model;
    }
    aiRenderModelMeta();
    aiRenderReasoningUI();
    aiUpdateRunningUI();
    aiUpdateContextUsage();
  }

  function aiRenderModelMeta() {
    const ai = state.ai;
    if (!dom.aiModelMeta) return;
    const m = (ai.models || []).find((x) => x.id === ai.model);
    if (!m) {
      const d = ai.model || (ai.config && ai.config.defaultModel) || AI_DEFAULT_MODEL;
      dom.aiModelMeta.innerHTML = "模型 <strong>" + esc(d) + '</strong>' + (ai.status === 'offline' ? " · 模型列表不可用" : '');
      return;
    }
    const bits = [];
    const ctx = aiFormatContext(m.context);
    if (ctx) bits.push(ctx);
    bits.push(m.vision ? '视觉' : "无视觉");
    bits.push(m.tools ? '工具' : "无工具");
    const effort = aiModelReasoning(ai.model);
    if (effort) bits.push('思考 ' + aiReasoningLabel(effort));
    dom.aiModelMeta.innerHTML = "提供方 <strong>" + esc(m.ownedBy || '本地') + '</strong> · ' + esc(bits.join(' · '));
  }

  function aiRenderStatus() {
    const ai = state.ai;
    if (dom.aiStatus) {
      const label = ai.status === 'connected' ? "Magpie 已连接" : ai.status === 'offline' ? "Magpie 未连接" : "正在检查 Magpie 连接";
      dom.aiStatus.className = 'ai-status ' + ai.status;
      dom.aiStatus.setAttribute('aria-label', label);
      dom.aiStatus.title = label + (ai.status === 'connected' ? ' · ' + aiHost() : '');
    }
    if (dom.aiOffline) {
      const show = ai.status === 'offline';
      dom.aiOffline.hidden = !show;
      if (show && dom.aiOfflineMsg) dom.aiOfflineMsg.textContent = ai.statusError || "无法连接 Magpie 网关。";
    }
    if (dom.aiRetry) dom.aiRetry.disabled = ai.running || ai.status === 'checking';
  }

  async function aiRefreshModels() {
    const ai = state.ai;
    if (ai.refreshing) return ai._refreshPromise;
    ai.refreshing = true;
    ai.status = 'checking';
    ai.statusError = null;
    aiRenderStatus();
    aiUpdateRunningUI();
    const client = aiClient();
    const p = (async () => {
      try {
        try {
          const cfg = await client.config();
          if (cfg && typeof cfg === 'object' && cfg.baseUrl) ai.config = Object.assign({}, ai.config || {}, cfg);
        } catch (_) {}
        const res = await client.listModels();
        if (!res || res.ok === false || !Array.isArray(res.models)) {
          ai.status = 'offline';
          ai.statusError = (res && res.error) || "无法连接 Magpie 网关。";
          ai.models = [];
          if (!ai.model) ai.model = aiSavedModel() || (ai.config && ai.config.defaultModel) || AI_DEFAULT_MODEL;
        } else {
          ai.models = res.models.filter((m) => m && typeof m.id === 'string' && m.id);
          if (res.baseUrl) ai.config = Object.assign({}, ai.config || {}, { baseUrl: res.baseUrl, host: res.host || (ai.config && ai.config.host) || AI_DEFAULT_HOST });
          ai.status = 'connected';
          ai.statusError = null;
          ai.model = aiPickModel();
          if (ai.model) aiSaveModel(ai.model);
        }
      } catch (err) {
        ai.status = 'offline';
        ai.statusError = (err && err.message) || "无法连接 Magpie 网关。";
        ai.models = [];
      } finally {
        ai.refreshing = false;
        aiRenderStatus();
        aiRenderModels();
        aiUpdateRunningUI();
        if (!ai.running) aiSetStatusLine(aiIdleStatusLine(), '');
      }
      return { ok: ai.status === 'connected', status: ai.status, models: ai.models.slice(), model: ai.model, error: ai.statusError || undefined };
    })();
    ai._refreshPromise = p;
    return p;
  }

  /* ---- chat rendering ---- */

  function aiSetStatusLine(text, kind) {
    if (!dom.aiStatusLine) return;
    dom.aiStatusLine.textContent = text;
    dom.aiStatusLine.className = 'ai-status-line' + (kind ? ' ' + kind : '');
  }

  function aiUpdateRunningUI() {
    const ai = state.ai;
    if (dom.aiSend) dom.aiSend.hidden = ai.running;
    if (dom.aiStop) { dom.aiStop.hidden = !ai.running; dom.aiStop.disabled = Boolean(ai.stopping); }
    if (dom.aiNewChat) dom.aiNewChat.disabled = ai.running;
    if (dom.aiHistory) dom.aiHistory.disabled = ai.running;
    if (dom.aiRefreshModels) dom.aiRefreshModels.disabled = ai.running || ai.refreshing;
    if (dom.aiModel) dom.aiModel.disabled = ai.running || ai.refreshing || !(ai.models && ai.models.length);
    if (dom.aiRetry) dom.aiRetry.disabled = ai.running || ai.status === 'checking';
    if (dom.aiSettings) dom.aiSettings.disabled = ai.running;
    if (dom.aiMaxSteps) dom.aiMaxSteps.disabled = ai.running;
    if (dom.aiReasoning) dom.aiReasoning.disabled = ai.running || !aiModelReasoningLevels(ai.model).length;
    if (dom.aiCompactNow) dom.aiCompactNow.disabled = ai.running || ai.compacting;
    if (dom.aiUpload) dom.aiUpload.disabled = ai.running;
    if (dom.aiFileInput) dom.aiFileInput.disabled = ai.running;
    if (dom.btnAiOpen) dom.btnAiOpen.classList.toggle('busy', ai.running);
    if (ai.historyOpen && ai.running) { ai.historyOpen = false; aiRenderHistoryMenu(); }
    if (ai.settingsOpen && ai.running) aiCloseSettings();
  }

  let aiRenderQueued = false;
  function aiScheduleChatRender() {
    if (aiRenderQueued) return;
    aiRenderQueued = true;
    const run = () => { aiRenderQueued = false; aiRenderChat(); };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  function aiCurrentAssistant() {
    const s = aiEnsureSession();
    const last = s.messages[s.messages.length - 1];
    return last && last.role === 'assistant' && last.pending ? last : null;
  }

  function aiFindTool(msg, callId) {
    if (!msg || !Array.isArray(msg.tools)) return null;
    return msg.tools.find((t) => t && t.callId === callId) || null;
  }

  function aiUpsertTool(msg, callId, name, args) {
    const id = String(callId || ('call_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)));
    let t = aiFindTool(msg, id);
    if (!t) {
      t = { callId: id, name: String(name || 'tool'), args: args || {}, result: null, ok: null, status: 'running', summary: "处理中…" };
      msg.tools.push(t);
    } else {
      if (name) t.name = String(name);
      if (args) t.args = args;
    }
    return t;
  }

  function aiApprovalActionText(name, args) {
    args = args || {};
    if (name === 'delete_layer') {
      const doc = activeDoc();
      let layer = null;
      if (doc) {
        if (args.layer_id) layer = doc.layers.find((l) => l.id === args.layer_id) || doc.layers.find((l) => l.name.toLowerCase() === String(args.layer_id).toLowerCase());
        else layer = activeLayer(doc);
      }
      return "删除图层“" + (layer ? layer.name : (args.layer_id || "当前图层")) + '”';
    }
    if (name === 'crop_document') {
      return "将文档裁剪为 " + (args.width == null ? '?' : args.width) + '×' + (args.height == null ? '?' : args.height) + ' px，起点 (' + (args.x == null ? 0 : args.x) + ', ' + (args.y == null ? 0 : args.y) + ')';
    }
    return AI_TOOL_LABELS[name] || name || '工具';
  }

  function aiOpenApproval(ev) {
    const ai = state.ai;
    ai.approval = { runId: ev.runId || ai.requestId, approvalId: ev.approvalId, callId: ev.callId, name: ev.name, args: ev.args || {} };
    ai.approvalDeciding = false;
    if (dom.aiApprovalDesc) dom.aiApprovalDesc.textContent = "AI 助手想执行：" + aiApprovalActionText(ev.name, ev.args) + "。这会修改画布。";
    if (dom.aiApprovalTool) dom.aiApprovalTool.textContent = (ev.name || '工具') + ' · ' + (AI_TOOL_LABELS[ev.name] || '工具');
    if (dom.aiApprovalArgs) dom.aiApprovalArgs.textContent = JSON.stringify(ev.args || {}, null, 2);
    if (dom.dialogAiApproval) dom.dialogAiApproval.hidden = false;
    if (dom.aiApprovalAllow) dom.aiApprovalAllow.disabled = false;
    if (dom.aiApprovalDeny) dom.aiApprovalDeny.disabled = false;
    setTimeout(() => { try { if (dom.aiApprovalAllow) dom.aiApprovalAllow.focus(); } catch (_) {} }, 0);
  }

  function aiCloseApproval() {
    state.ai.approval = null;
    state.ai.approvalDeciding = false;
    if (dom.dialogAiApproval) dom.dialogAiApproval.hidden = true;
    if (dom.aiApprovalAllow) dom.aiApprovalAllow.disabled = false;
    if (dom.aiApprovalDeny) dom.aiApprovalDeny.disabled = false;
  }

  function aiResolveApproval(approved) {
    const ai = state.ai;
    const ap = ai.approval;
    if (!ap || ai.approvalDeciding) return Promise.resolve({ ok: false });
    ai.approvalDeciding = true;
    if (dom.aiApprovalAllow) dom.aiApprovalAllow.disabled = true;
    if (dom.aiApprovalDeny) dom.aiApprovalDeny.disabled = true;
    const payload = { runId: ap.runId || ai.requestId, approvalId: ap.approvalId, approved: Boolean(approved) };
    return Promise.resolve().then(() => aiClient().approve(payload)).then((res) => {
      if (!res || res.ok === false) {
        ai.approvalDeciding = false;
        if (dom.aiApprovalAllow) dom.aiApprovalAllow.disabled = false;
        if (dom.aiApprovalDeny) dom.aiApprovalDeny.disabled = false;
        showToast("无法提交审批结果：" + ((res && res.error) || '已过期'), 'warn');
        return res || { ok: false };
      }
      aiCloseApproval();
      return res;
    }, (err) => {
      ai.approvalDeciding = false;
      if (dom.aiApprovalAllow) dom.aiApprovalAllow.disabled = false;
      if (dom.aiApprovalDeny) dom.aiApprovalDeny.disabled = false;
      showToast("无法提交审批结果：" + (err && err.message ? err.message : err), 'warn');
      return { ok: false };
    });
  }

  function aiExecuteToolCall(ev) {
    const runId = ev.runId || state.ai.requestId;
    const finalize = (result) => {
      try { aiUpdateContext(); } catch (_) {}
      try {
        Promise.resolve(aiClient().toolResult({ runId, callId: ev.callId, result })).catch(() => {});
      } catch (_) {}
      return result;
    };
    let out;
    try { out = aiRunTool(ev.name, ev.args || {}); }
    catch (err) { return finalize({ ok: false, error: "工具执行失败：" + (err && err.message ? err.message : String(err)) }); }
    if (out && typeof out.then === 'function') {
      return Promise.resolve(out).then(finalize, (err) => finalize({ ok: false, error: "工具执行失败：" + (err && err.message ? err.message : String(err)) }));
    }
    return finalize(out);
  }

  function aiHandleEvent(ev) {
    const ai = state.ai;
    if (!ev || typeof ev !== 'object') return;
    if (ev.runId && ai.requestId && ev.runId !== ai.requestId) return;
    const msg = aiCurrentAssistant();
    if (!msg) return;
    if (ev.type === 'text-delta') {
      if (typeof ev.delta === 'string' && ev.delta) { msg.text = (msg.text || '') + ev.delta; aiScheduleChatRender(); }
      return;
    }
    if (ev.type === 'tool-call') {
      const t = aiUpsertTool(msg, ev.callId, ev.name, ev.args);
      t.status = 'running'; t.ok = null; t.result = null; t.summary = "处理中…";
      const complete = (result) => {
        t.result = result;
        t.ok = !(result && result.ok === false);
        t.status = 'done';
        t.summary = aiToolSummary(t.name, t.args, t.result);
        aiScheduleChatRender();
      };
      const out = aiExecuteToolCall(ev);
      if (out && typeof out.then === 'function') out.then(complete);
      else complete(out);
      aiScheduleChatRender();
      return;
    }
    if (ev.type === 'tool-result') {
      const t = aiFindTool(msg, ev.callId);
      if (t) {
        t.result = ev.result == null ? {} : ev.result;
        t.ok = !(ev.result && ev.result.ok === false);
        t.status = 'done';
        t.summary = aiToolSummary(t.name, t.args, t.result);
      }
      aiScheduleChatRender();
      return;
    }
    if (ev.type === 'approval-request') {
      const t = aiUpsertTool(msg, ev.callId, ev.name, ev.args);
      t.status = 'awaiting'; t.ok = null; t.result = null;
      t.summary = "需要确认 — " + aiApprovalActionText(ev.name, ev.args);
      aiOpenApproval(ev);
      aiScheduleChatRender();
      return;
    }
    if (ev.type === 'approval-resolved') {
      const t = aiFindTool(msg, ev.callId);
      if (t) {
        if (ev.approved) { t.status = 'running'; t.summary = "已允许 — 运行中…"; }
        else { t.status = 'denied'; t.ok = false; t.result = { ok: false, error: "用户已拒绝。" }; t.summary = "用户已拒绝"; }
      }
      if (state.ai.approval && state.ai.approval.approvalId === ev.approvalId) aiCloseApproval();
      aiScheduleChatRender();
      return;
    }
    if (ev.type === 'step') {
      const turn = Number(ev.turn) || 0;
      if (turn > 0) {
        ai.stepsUsed = turn;
        ai.activeMaxTurns = Number(ev.maxTurns) || ai.maxSteps;
        if (ai.running) aiSetStatusLine("运行中 — 第 " + ai.stepsUsed + ' / ' + ai.activeMaxTurns, 'thinking');
      }
      return;
    }
    if (ev.type === 'tool-limit') { ai.toolLimitHit = true; return; }
    if (ev.type === 'approval-error') { showToast("审批失败：" + (ev.error || "未知错误"), 'warn'); }
  }

  function aiCheckpointCanUndo(m) {
    if (!m || !m.checkpoint || m.pending) return false;
    const cp = m.checkpoint;
    const doc = state.docs.find((d) => d.id === cp.docId);
    return Boolean(doc && Number.isFinite(cp.historyIndex) && doc.historyIndex > cp.historyIndex);
  }

  function aiUndoCheckpoint(msgIndex) {
    const s = aiEnsureSession();
    const m = s.messages[msgIndex];
    if (!m || !m.checkpoint) return;
    const cp = m.checkpoint;
    const doc = state.docs.find((d) => d.id === cp.docId);
    if (!doc) { showToast("该文档已不再打开。", 'warn'); return; }
    if (doc.historyIndex <= cp.historyIndex) { showToast("本轮没有可撤销的修改。", 'warn'); return; }
    gotoHistory(cp.historyIndex);
    m.undone = true;
    aiSaveSessions();
    aiRenderChat();
    updateAiContext();
    showToast("已撤销本轮 AI 修改。");
  }

  function aiToolActivityHtml(t) {
    const ok = t.ok === true;
    const failed = t.ok === false;
    const awaiting = t.status === 'awaiting' || t.status === 'running' || t.status === 'approved';
    const cls = 'ai-tool' + (failed ? ' failed' : '') + (awaiting ? ' awaiting' : '');
    const okAttr = failed ? 'false' : (ok ? 'true' : 'pending');
    const summary = t.summary || (failed ? "失败" : (awaiting ? "处理中…" : "完成"));
    const iconId = failed ? 'i-info' : (ok ? 'i-check' : 'i-more');
    const args = JSON.stringify(t.args == null ? {} : t.args, null, 2);
    const result = JSON.stringify(t.result == null ? {} : t.result, null, 2);
    const statusLabel = { running: '执行中', done: '完成', awaiting: '等待确认', denied: '已拒绝', approved: '已允许' }[t.status || 'done'] || (t.status || 'done');
    const detail = "工具：" + t.name + '\n状态：' + statusLabel + '\n\n参数\n' + args + '\n\n结果\n' + result;
    return '<details class="' + cls + '" data-testid="ai-tool-activity" data-tool="' + esc(t.name) + '" data-ok="' + okAttr + '" data-status="' + esc(t.status || 'done') + '">' +
      '<summary class="ai-tool-head"><span class="ai-tool-ico"><svg class="icon" aria-hidden="true"><use href="#' + iconId + '"></use></svg></span>' +
      '<span class="ai-tool-summary" title="' + esc(summary) + '">' + esc(summary) + '</span>' +
      '<svg class="icon ai-tool-chev" aria-hidden="true"><use href="#i-chevron"></use></svg></summary>' +
      '<pre class="ai-tool-details">' + esc(detail) + '</pre></details>';
  }

  function aiFormatAssistantText(text) {
    let html = esc(String(text || ''));
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    return html;
  }

  function aiRenderChat() {
    const log = dom.aiChatLog;
    if (!log) return;
    const s = aiEnsureSession();
    const msgs = s.messages || [];
    if (dom.aiChatTitleText) dom.aiChatTitleText.textContent = s.title || "新对话";
    if (dom.aiChatTitle) dom.aiChatTitle.title = (s.title || "新对话") + " — 对话历史";
    if (!msgs.length) {
      log.innerHTML = '<div class="ai-empty" data-testid="ai-empty">' +
        '<div class="ai-empty-mark"><svg class="icon" aria-hidden="true"><use href="#i-sparkle"></use></svg></div>' +
        '<h3>想改点什么？</h3>' +
        '<p>描述一次修改。AI 助手会用 PhotoStudio 的真实工具直接改画布 — 每一步都能撤销。</p>' +
        '<div class="ai-suggest-label">试试</div>' +
        '<div class="ai-suggestions">' + AI_SUGGESTIONS.map((t) => '<button type="button" class="ai-suggestion" data-testid="ai-suggestion" data-action="ai-suggestion" data-text="' + esc(t) + '">' + esc(t) + '</button>').join('') + '</div>' +
        '<p class="ai-empty-note">画布截图会经本机 Magpie 发给所选模型；你也可以上传图片或文本文件。</p></div>';
      aiUpdateContextUsage();
      return;
    }
    let html = '';
    msgs.forEach((m, i) => {
      if (m.role === 'user') {
        html += '<div class="ai-msg user" data-testid="ai-message-user">' + aiUserAttachmentsHtml(m) + '<div class="ai-bubble">' + esc(m.text) + '</div></div>';
      } else if (m.role === 'assistant') {
        const tools = Array.isArray(m.tools) ? m.tools : [];
        const parts = [];
        if (tools.length) parts.push('<div class="ai-tools">' + tools.map(aiToolActivityHtml).join('') + '</div>');
        if (m.text) parts.push('<div class="ai-bubble">' + aiFormatAssistantText(m.text) + '</div>');
        if (m.note) parts.push('<div class="ai-note">' + esc(m.note) + '</div>');
        if (m.pending) parts.push('<div class="ai-thinking" data-testid="ai-thinking" aria-label="正在思考"><span class="ai-dot"></span><span class="ai-dot"></span><span class="ai-dot"></span><span>' + (tools.length ? "处理中…" : "思考中…") + '</span></div>');
        if (!m.pending && aiCheckpointCanUndo(m)) parts.push('<button type="button" class="ai-undo-btn" data-testid="ai-undo-turn" data-action="ai-undo-turn" data-msg-index="' + i + '"><svg class="icon" aria-hidden="true"><use href="#i-undo"></use></svg>撤销本轮</button>');
        if (parts.length) html += '<div class="ai-msg assistant" data-testid="ai-message-assistant">' + parts.join('') + '</div>';
      } else if (m.role === 'error') {
        const last = i === msgs.length - 1;
        const retry = last && !state.ai.running ? '<button type="button" class="ai-retry-btn ai-retry-message" data-testid="ai-retry-message" data-action="ai-retry-message">重试</button>' : '';
        html += '<div class="ai-msg error" data-testid="ai-message-error"><div class="ai-bubble">' + esc(m.text) + '</div>' + retry + '</div>';
      } else if (m.role === 'stopped') {
        html += '<div class="ai-msg stopped" data-testid="ai-message-stopped">' + esc(m.text) + '</div>';
      } else if (m.role === 'compacted') {
        html += '<div class="ai-compacted" data-testid="ai-compacted">' + esc(m.text) + (m.detail ? ' · ' + esc(m.detail) : '') + '</div>';
      }
    });
    log.innerHTML = html;
    log.scrollTop = log.scrollHeight;
    aiUpdateContextUsage();
  }

  function aiRenderHistoryMenu() {
    const ai = state.ai;
    const list = aiHistoryList();
    if (dom.aiHistoryCount) {
      dom.aiHistoryCount.hidden = !list.length;
      dom.aiHistoryCount.textContent = String(list.length);
    }
    if (dom.aiHistory) dom.aiHistory.setAttribute('aria-expanded', String(Boolean(ai.historyOpen)));
    if (dom.aiChatTitle) dom.aiChatTitle.setAttribute('aria-expanded', String(Boolean(ai.historyOpen)));
    if (dom.aiHistoryMenu) {
      dom.aiHistoryMenu.hidden = !ai.historyOpen;
      if (ai.historyOpen) {
        dom.aiHistoryMenu.innerHTML = list.length
          ? list.map((s) => '<button type="button" class="ai-history-item ' + (s.id === ai.sessionId ? 'current' : '') + '" role="option" aria-selected="' + (s.id === ai.sessionId) + '" data-testid="ai-history-item" data-session-id="' + esc(s.id) + '"><span class="ai-history-title">' + esc(s.title || "对话") + '</span><span class="ai-history-time">' + esc(aiFormatTime(s.updatedAt)) + '</span></button>').join('')
          : '<div class="ai-history-empty">还没有历史对话。</div>';
      }
    }
  }

  function aiAutoResizeInput() {
    const el = dom.aiInput;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = clamp(el.scrollHeight, 48, 132) + 'px';
  }

  /* ---- context compaction ---- */

  function aiItemTextForSummary(item) {
    if (!item || typeof item !== 'object') return '';
    if (item.type === 'message' || item.role) {
      const role = item.role || 'message';
      const content = item.content;
      if (typeof content === 'string') return role + ': ' + content;
      if (Array.isArray(content)) {
        const bits = content.map((p) => {
          if (!p) return '';
          if (p.type === 'input_image' || p.type === 'image') return "[画布截图]";
          if (typeof p.text === 'string') return p.text;
          if (typeof p.content === 'string') return p.content;
          return '';
        }).filter(Boolean);
        if (bits.length) return role + ': ' + bits.join('\n');
      }
      return '';
    }
    if (item.type === 'function_call') return "工具调用 " + item.name + ': ' + String(item.arguments || '').slice(0, 1200);
    if (item.type === 'function_call_result') {
      let out = item.output;
      if (out && typeof out === 'object') out = out.text || JSON.stringify(out);
      return "工具结果 " + (item.name || '') + ': ' + String(out || '').slice(0, 1200);
    }
    return '';
  }

  function aiBuildTranscript(items) {
    const lines = [];
    for (const item of items || []) { const t = aiItemTextForSummary(item); if (t) lines.push(t); }
    let text = lines.join('\n\n');
    if (text.length > 40000) text = text.slice(0, 40000) + '\n…[摘要已截断]';
    return text;
  }

  function aiSplitForCompaction(items) {
    const userIdx = [];
    for (let i = 0; i < items.length; i++) if (items[i] && items[i].role === 'user') userIdx.push(i);
    if (userIdx.length >= 3) return userIdx[userIdx.length - 2];
    if (userIdx.length === 2) return userIdx[1];
    return Math.max(0, items.length - 4);
  }

  async function aiCompactSession(session, opts) {
    const ai = state.ai;
    opts = opts || {};
    if (ai.compacting) return { ok: false, error: "已有压缩任务在运行。" };
    if (!session) session = aiEnsureSession();
    const items = Array.isArray(session.items) ? session.items : [];
    if (items.length < AI_COMPACT_MIN_ITEMS) return { ok: true, skipped: true, reason: "历史还不够长，暂时不需要压缩。" };
    const before = aiEstimateTokens(items);
    if (!opts.force && before < aiCompactThreshold()) return { ok: true, skipped: true, before };
    const split = aiSplitForCompaction(items);
    const oldItems = items.slice(0, split);
    const recent = items.slice(split);
    if (!oldItems.length || !recent.length) return { ok: true, skipped: true, reason: "没有更早的内容可总结。" };
    ai.compacting = true;
    aiUpdateRunningUI();
    aiSetStatusLine("正在压缩上下文…", 'thinking');
    try {
      const res = await aiClient().summarize({ model: ai.model, text: aiBuildTranscript(oldItems), maxTokens: 900 });
      if (!res || res.ok === false || !res.summary) {
        const msg = (res && res.error) || "摘要模型没有返回内容。";
        aiSetStatusLine("上下文压缩失败 — 继续使用完整历史。", 'error');
        showToast("无法压缩上下文：" + msg, 'warn');
        return { ok: false, error: msg };
      }
      const summaryItem = { type: 'message', role: 'system', content: '[已压缩的对话摘要 — 较早轮次]\n' + String(res.summary) };
      session.items = [summaryItem].concat(recent);
      const after = aiEstimateTokens(session.items);
      session.compaction = { at: Date.now(), before, after, summary: String(res.summary).slice(0, 1200) };
      session.messages.push({ role: 'compacted', text: "上下文已压缩", detail: aiFormatTokenCount(before) + ' → ' + aiFormatTokenCount(after) + " 个 token", ts: Date.now() });
      session.updatedAt = Date.now();
      aiSaveSessions();
      aiRenderChat();
      aiUpdateContextUsage();
      return { ok: true, before, after };
    } catch (err) {
      aiSetStatusLine("上下文压缩失败 — 继续使用完整历史。", 'error');
      return { ok: false, error: (err && err.message) || String(err) };
    } finally {
      ai.compacting = false;
      aiUpdateRunningUI();
      if (!ai.running) aiSetStatusLine(aiIdleStatusLine(), '');
    }
  }

  async function aiMaybeCompact(session) {
    const ai = state.ai;
    if (!ai.autoCompact) return false;
    const items = session && Array.isArray(session.items) ? session.items : [];
    if (items.length < AI_COMPACT_MIN_ITEMS) return false;
    if (aiEstimateTokens(items) < aiCompactThreshold()) return false;
    const res = await aiCompactSession(session, { force: true });
    return Boolean(res && res.ok && !res.skipped);
  }

  async function aiCompactNow() {
    const ai = state.ai;
    if (ai.running) { showToast("请先停止当前请求。", 'warn'); return { ok: false }; }
    const res = await aiCompactSession(aiEnsureSession(), { force: true });
    if (res && res.ok && !res.skipped) showToast("上下文已压缩。");
    else if (res && res.skipped) showToast(res.reason || "历史还不够长，暂时不需要压缩。", 'warn');
    return res;
  }

  function aiSyncSettingsUI() {
    if (dom.aiMaxSteps) dom.aiMaxSteps.value = String(aiNormalizeSteps(state.ai.maxSteps));
    if (dom.aiAutoCompact) dom.aiAutoCompact.checked = state.ai.autoCompact !== false;
    aiRenderReasoningUI();
    aiUpdateContextUsage();
  }

  function aiSetSettingsOpen(open) {
    const ai = state.ai;
    ai.settingsOpen = Boolean(open);
    if (dom.aiSettingsMenu) dom.aiSettingsMenu.hidden = !ai.settingsOpen;
    if (dom.aiSettings) dom.aiSettings.setAttribute('aria-expanded', String(ai.settingsOpen));
    if (ai.settingsOpen) { ai.historyOpen = false; aiRenderHistoryMenu(); aiUpdateContextUsage(); }
  }

  /* ---- agent run (OpenAI Agents SDK in main; events arrive over IPC) ---- */

  async function aiRunAgentTurn(sessionArg) {
    const ai = state.ai;
    if (ai.running) return { ok: false, error: "已有请求在运行。" };
    const session = sessionArg || aiEnsureSession();
    const runId = aiMakeId('run');
    const maxSteps = aiNormalizeSteps(ai.maxSteps);
    const checkpoint = session._pendingCheckpoint || null;
    session._pendingCheckpoint = null;
    ai.running = true;
    ai.stopping = false;
    ai.requestId = runId;
    ai.stepsUsed = 0;
    ai.activeMaxTurns = maxSteps;
    ai.approval = null;
    ai.approvalDeciding = false;
    ai.toolLimitHit = false;
    const assistantMsg = { role: 'assistant', text: '', tools: [], ts: Date.now(), pending: true, checkpoint };
    session.messages.push(assistantMsg);
    session.updatedAt = Date.now();
    aiUpdateRunningUI();
    aiSetStatusLine("思考中…", 'thinking');
    aiRenderChat();

    const payload = {
      runId,
      model: ai.model || (ai.config && ai.config.defaultModel) || AI_DEFAULT_MODEL,
      systemPrompt: AI_SYSTEM_PROMPT,
      input: session.items,
      maxTurns: maxSteps,
      maxToolCalls: AI_MAX_TOOL_CALLS,
      tools: AI_TOOLS.map((t) => ({ name: t.function.name, description: t.function.description, parameters: t.function.parameters })),
      approvalTools: AI_APPROVAL_TOOLS.slice()
    };
    const reasoningEffort = aiModelReasoning(ai.model);
    if (reasoningEffort) payload.reasoning = reasoningEffort;
    let res = null;
    try { res = await aiClient().run(payload); }
    catch (err) { res = { ok: false, error: (err && err.message) || String(err) }; }
    if (res && Array.isArray(res.history)) session.items = res.history;
    assistantMsg.pending = false;
    if (res && res.note) assistantMsg.note = res.note;
    if (res && res.finalText && !assistantMsg.text) assistantMsg.text = res.finalText;
    let outcome = { ok: false };

    if (res && res.aborted) {
      if (!assistantMsg.text && !assistantMsg.tools.length) {
        const idx = session.messages.indexOf(assistantMsg);
        if (idx >= 0) session.messages.splice(idx, 1);
        if (checkpoint) session._pendingCheckpoint = checkpoint;
      }
      session.messages.push({ role: 'stopped', text: "已停止 — 已做的修改会保留。", ts: Date.now() });
      aiSetStatusLine("已停止 — 已做的修改会保留。", 'stopped');
      outcome = { ok: false, aborted: true };
    } else if (!res || res.ok === false) {
      const errText = (res && res.error) || "AI 请求失败。";
      if (!assistantMsg.text && !assistantMsg.tools.length) {
        const idx = session.messages.indexOf(assistantMsg);
        if (idx >= 0) session.messages.splice(idx, 1);
        if (checkpoint) session._pendingCheckpoint = checkpoint;
      } else {
        assistantMsg.error = errText;
      }
      session.messages.push({ role: 'error', text: errText, ts: Date.now() });
      aiSetStatusLine("错误 — " + errText, 'error');
      outcome = { ok: false, error: errText };
    } else {
      if (!assistantMsg.text) assistantMsg.text = assistantMsg.tools.length ? aiToolSummaryText(assistantMsg.tools) : "完成。";
      if (res.stopReason === 'max-turns' && !assistantMsg.note) assistantMsg.note = '已达到步数预算（' + maxSteps + ' 步）。发送“继续”即可接着做。';
      aiSetStatusLine(aiIdleStatusLine(), '');
      outcome = { ok: true, stopReason: res.stopReason || 'done', finalText: res.finalText || '' };
    }
    if (ai.approval) aiCloseApproval();
    ai.running = false;
    ai.requestId = null;
    ai.stopping = false;
    ai.stepsUsed = 0;
    aiUpdateRunningUI();
    aiSaveSessions();
    aiRenderChat();
    aiUpdateContextUsage();
    return outcome;
  }

  function aiStop() {
    const ai = state.ai;
    if (!ai.running || ai.stopping) return;
    ai.stopping = true;
    const rid = ai.requestId;
    aiSetStatusLine("正在停止…", 'stopped');
    aiUpdateRunningUI();
    if (rid) {
      try { Promise.resolve(aiClient().abort(rid)).catch(() => {}); } catch (_) {}
    }
  }

  function aiRetryLast() {
    const ai = state.ai;
    if (ai.running) return;
    const session = aiEnsureSession();
    while (session.messages.length && (session.messages[session.messages.length - 1].role === 'error' || session.messages[session.messages.length - 1].role === 'stopped')) {
      session.messages.pop();
    }
    aiRenderChat();
    return aiRunAgentTurn(session);
  }

  async function aiSendMessage(textOverride) {
    const ai = state.ai;
    if (ai.running) return { ok: false, error: "已有请求在运行。" };
    let text = typeof textOverride === 'string' ? textOverride.trim() : (dom.aiInput ? dom.aiInput.value.trim() : '');
    const pending = Array.isArray(ai.pendingAttachments) ? ai.pendingAttachments.slice() : [];
    if (!text && pending.length) text = '请查看我上传的附件。';
    if (!text) {
      showToast("请先描述要做的修改，例如“添加标题 AURORA”。", 'warn');
      if (dom.aiInput) dom.aiInput.focus();
      return { ok: false, error: 'empty' };
    }
    const doc = activeDoc();
    if (!doc) {
      showToast("请先打开文档。", 'warn');
      return { ok: false, error: 'no-document' };
    }
    text = text.slice(0, 4000);
    const session = aiEnsureSession();
    aiStripOldImages(session.items);
    await aiMaybeCompact(session);
    const summary = aiDocSummary(doc);
    let imageDataUrl = null;
    if (ai.attachScreenshot) {
      try { imageDataUrl = aiDocThumbnail(doc); } catch (_) { imageDataUrl = null; }
    }
    if (!session.attachments || typeof session.attachments !== 'object' || Array.isArray(session.attachments)) session.attachments = {};
    for (const a of pending) session.attachments[a.id] = a;
    session._pendingCheckpoint = { docId: doc.id, historyIndex: doc.historyIndex, historyLength: doc.history.length };
    session.items.push(aiBuildUserItem(text, summary, imageDataUrl, pending, session));
    if (!session.title || session.title === "新对话") session.title = aiTitleFromText(text);
    session.messages.push({
      role: 'user', text, ts: Date.now(), screenshot: Boolean(imageDataUrl),
      attachments: pending.map((a) => ({ id: a.id, name: a.name, kind: a.kind, mime: a.mime, size: a.size, width: a.width, height: a.height }))
    });
    session.updatedAt = Date.now();
    ai.pendingAttachments = [];
    aiRenderPendingAttachments();
    if (dom.aiInput) { dom.aiInput.value = ''; aiAutoResizeInput(); }
    aiSaveSessions();
    aiRenderChat();
    return aiRunAgentTurn(session);
  }

  /* ---- panel open/close, expand, wiring ---- */

  function aiSetExpanded(expanded) {
    const ai = state.ai;
    ai.expanded = Boolean(expanded) && ai.open;
    if (dom.rightPanel) dom.rightPanel.classList.toggle('ai-expanded', ai.expanded);
    if (dom.aiExpand) {
      dom.aiExpand.setAttribute('aria-pressed', String(ai.expanded));
      dom.aiExpand.setAttribute('aria-label', ai.expanded ? "返回画布" : "全屏对话");
      dom.aiExpand.title = ai.expanded ? "返回画布" : "全屏对话";
    }
  }

  function setAiPanelOpen(open) {
    const ai = state.ai;
    open = Boolean(open);
    const appEl = document.getElementById('app');
    if (!open && appEl && appEl.classList.contains('layout-minimal')) {
      open = true;
      showToast('极简模式会保留 AI 助手；切回“全功能”后可关闭面板。', 'info');
    }
    ai.open = open;
    if (dom.aiPanel) dom.aiPanel.hidden = !open;
    if (dom.rightPanel) dom.rightPanel.classList.toggle('agent-open', open);
    if (dom.btnAiOpen) {
      dom.btnAiOpen.classList.toggle('active', open);
      dom.btnAiOpen.setAttribute('aria-selected', String(open));
    }
    if (dom.rtabPanels) dom.rtabPanels.setAttribute('aria-selected', String(!open));
    if (!open) {
      ai.historyOpen = false;
      aiCloseSettings();
      aiSetExpanded(false);
      if (state.compact && state.compactPanel === 'agent') state.compactPanel = null;
      updateCompactUI();
      aiRenderHistoryMenu();
      return;
    }
    closePopovers();
    closeMenus();
    if (state.compact) state.compactPanel = 'agent';
    if (state.compact) updateCompactUI();
    aiEnsureSession();
    aiRenderChat();
    aiRenderStatus();
    aiRenderModels();
    aiRenderHistoryMenu();
    aiUpdateRunningUI();
    updateAiContext();
    aiUpdateContextUsage();
    if (!ai.initialized) { ai.initialized = true; aiRefreshModels(); }
    setTimeout(() => { if (state.ai.open && dom.aiInput) dom.aiInput.focus(); }, 0);
  }

  function toggleAiPanel() { setAiPanelOpen(!state.ai.open); }

  function aiBindEvents() {
    if (dom.btnAiOpen) dom.btnAiOpen.addEventListener('click', () => setAiPanelOpen(true));
    if (dom.rtabPanels) dom.rtabPanels.addEventListener('click', () => setAiPanelOpen(false));
    if (dom.aiClose) dom.aiClose.addEventListener('click', () => setAiPanelOpen(false));
    if (dom.aiExpand) dom.aiExpand.addEventListener('click', () => aiSetExpanded(!state.ai.expanded));
    if (dom.aiChatTitle) dom.aiChatTitle.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.ai.running) return;
      state.ai.historyOpen = !state.ai.historyOpen;
      aiRenderHistoryMenu();
    });
    if (dom.aiSend) dom.aiSend.addEventListener('click', () => { aiSendMessage(); });
    if (dom.aiStop) dom.aiStop.addEventListener('click', aiStop);
    if (dom.aiRetry) dom.aiRetry.addEventListener('click', () => { aiRefreshModels(); });
    if (dom.aiRefreshModels) dom.aiRefreshModels.addEventListener('click', () => { aiRefreshModels(); });
    if (dom.aiNewChat) dom.aiNewChat.addEventListener('click', aiNewChat);
    if (dom.aiHistory) {
      dom.aiHistory.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.ai.running) return;
        state.ai.historyOpen = !state.ai.historyOpen;
        if (state.ai.historyOpen) aiCloseSettings();
        aiRenderHistoryMenu();
      });
    }
    if (dom.aiHistoryMenu) {
      dom.aiHistoryMenu.addEventListener('click', (e) => {
        const item = e.target.closest('[data-session-id]');
        if (item) aiSwitchSession(item.dataset.sessionId);
      });
    }
    if (dom.aiModel) {
      dom.aiModel.addEventListener('change', () => {
        state.ai.model = dom.aiModel.value;
        aiSaveModel(state.ai.model);
        aiRenderModelMeta();
        aiRenderReasoningUI();
        aiUpdateContextUsage();
      });
    }
    if (dom.aiReasoning) {
      dom.aiReasoning.addEventListener('change', () => {
        aiSetModelReasoning(dom.aiReasoning.value);
        aiRenderModels();
        const chosen = aiModelReasoning(state.ai.model);
        const depthNote = '思考深度：' + (chosen ? aiReasoningLabel(chosen) : '默认');
        aiSetStatusLine(depthNote, '');
        // Only clear the depth note if it is still visible — a run message must not be overwritten.
        setTimeout(() => { if (!state.ai.running && dom.aiStatusLine && dom.aiStatusLine.textContent === depthNote) aiSetStatusLine(aiIdleStatusLine(), ''); }, 1400);
      });
    }
    if (dom.aiAttachScreenshot) {
      dom.aiAttachScreenshot.addEventListener('change', () => {
        state.ai.attachScreenshot = Boolean(dom.aiAttachScreenshot.checked);
        try { window.localStorage.setItem(AI_ATTACH_KEY, state.ai.attachScreenshot ? '1' : '0'); } catch (_) {}
        updateAiContext();
      });
    }
    if (dom.aiUpload && dom.aiFileInput) {
      dom.aiUpload.addEventListener('click', () => {
        if (state.ai.running) return;
        dom.aiFileInput.value = '';
        dom.aiFileInput.click();
      });
      dom.aiFileInput.addEventListener('change', async () => {
        const files = dom.aiFileInput.files ? Array.from(dom.aiFileInput.files) : [];
        dom.aiFileInput.value = '';
        if (files.length) await aiAddFiles(files);
      });
    }
    if (dom.aiAttachments) {
      dom.aiAttachments.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-action="ai-remove-attachment"]');
        if (!btn) return;
        const id = btn.dataset.attachmentId;
        state.ai.pendingAttachments = (state.ai.pendingAttachments || []).filter((a) => a.id !== id);
        aiRenderPendingAttachments();
      });
    }
    if (dom.aiPanel) {
      const hasFiles = (ev) => Boolean(ev.dataTransfer && Array.from(ev.dataTransfer.types || []).includes('Files'));
      let dragDepth = 0;
      dom.aiPanel.addEventListener('dragenter', (ev) => {
        if (!hasFiles(ev)) return;
        ev.preventDefault(); ev.stopPropagation(); dragDepth++; dom.aiPanel.classList.add('ai-dragging');
      });
      dom.aiPanel.addEventListener('dragover', (ev) => {
        if (!hasFiles(ev)) return;
        ev.preventDefault(); ev.stopPropagation();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
        dom.aiPanel.classList.add('ai-dragging');
      });
      dom.aiPanel.addEventListener('dragleave', (ev) => {
        if (!hasFiles(ev)) return;
        ev.preventDefault(); ev.stopPropagation();
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) dom.aiPanel.classList.remove('ai-dragging');
      });
      dom.aiPanel.addEventListener('drop', (ev) => {
        if (!hasFiles(ev)) return;
        ev.preventDefault(); ev.stopPropagation(); dragDepth = 0;
        dom.aiPanel.classList.remove('ai-dragging');
        const files = ev.dataTransfer.files ? Array.from(ev.dataTransfer.files) : [];
        if (files.length) aiAddFiles(files);
      });
    }
    if (dom.aiSettings) {
      dom.aiSettings.addEventListener('click', (e) => {
        e.stopPropagation();
        aiSetSettingsOpen(!state.ai.settingsOpen);
      });
    }
    if (dom.aiMaxSteps) {
      dom.aiMaxSteps.addEventListener('change', () => {
        state.ai.maxSteps = aiNormalizeSteps(dom.aiMaxSteps.value);
        try { window.localStorage.setItem(AI_STEPS_KEY, String(state.ai.maxSteps)); } catch (_) {}
        const budgetNote = "步数预算：" + state.ai.maxSteps + " 步";
        aiSetStatusLine(budgetNote, '');
        // Only clear the budget note if it is still the visible status — a later
        // stop / error / run message must not be overwritten by this timer.
        setTimeout(() => { if (!state.ai.running && dom.aiStatusLine && dom.aiStatusLine.textContent === budgetNote) aiSetStatusLine(aiIdleStatusLine(), ''); }, 1400);
      });
    }
    if (dom.aiAutoCompact) {
      dom.aiAutoCompact.addEventListener('change', () => {
        state.ai.autoCompact = Boolean(dom.aiAutoCompact.checked);
        try { window.localStorage.setItem(AI_AUTOCOMPACT_KEY, state.ai.autoCompact ? '1' : '0'); } catch (_) {}
      });
    }
    if (dom.aiCompactNow) dom.aiCompactNow.addEventListener('click', () => { aiCompactNow(); });
    if (dom.aiInput) {
      dom.aiInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          aiSendMessage();
        } else if (e.key === 'Escape') {
          if (state.ai.historyOpen) { state.ai.historyOpen = false; aiRenderHistoryMenu(); }
          if (state.ai.settingsOpen) aiCloseSettings();
        }
      });
      dom.aiInput.addEventListener('input', aiAutoResizeInput);
      dom.aiInput.addEventListener('paste', (e) => {
        const dt = e.clipboardData;
        if (!dt) return;
        const files = dt.files && dt.files.length ? Array.from(dt.files) : [];
        if (files.length) { e.preventDefault(); aiAddFiles(files); }
      });
    }
    if (dom.aiChatLog) {
      dom.aiChatLog.addEventListener('click', (e) => {
        const sug = e.target.closest('[data-action="ai-suggestion"]');
        if (sug) {
          if (state.ai.running) return;
          dom.aiInput.value = sug.dataset.text || '';
          aiAutoResizeInput();
          dom.aiInput.focus();
          return;
        }
        if (e.target.closest('[data-action="ai-retry-message"]')) aiRetryLast();
        const undo = e.target.closest('[data-action="ai-undo-turn"]');
        if (undo) aiUndoCheckpoint(Number(undo.dataset.msgIndex));
      });
    }
    if (dom.aiApprovalAllow) dom.aiApprovalAllow.addEventListener('click', () => { aiResolveApproval(true); });
    if (dom.aiApprovalDeny) dom.aiApprovalDeny.addEventListener('click', () => { aiResolveApproval(false); });
    if (dom.aiApprovalX) dom.aiApprovalX.addEventListener('click', () => { aiResolveApproval(false); });
    if (dom.dialogAiApproval) dom.dialogAiApproval.addEventListener('click', (e) => { if (e.target === dom.dialogAiApproval) aiResolveApproval(false); });
    document.addEventListener('pointerdown', (e) => {
      if (state.ai.historyOpen && !e.target.closest('#ai-history-menu, #ai-history, #ai-chat-title')) {
        state.ai.historyOpen = false;
        aiRenderHistoryMenu();
      }
      if (state.ai.settingsOpen && !e.target.closest('#ai-settings-menu, #ai-settings')) aiCloseSettings();
    });
  }

  function aiInit() {
    const ai = state.ai;
    ai.sessions = aiLoadSessions();
    ai.pendingAttachments = [];
    aiRenderPendingAttachments();
    let attach = true;
    try { if (window.localStorage.getItem(AI_ATTACH_KEY) === '0') attach = false; } catch (_) {}
    ai.attachScreenshot = attach;
    if (dom.aiAttachScreenshot) dom.aiAttachScreenshot.checked = attach;
    let steps = AI_DEFAULT_MAX_STEPS;
    try { steps = aiNormalizeSteps(window.localStorage.getItem(AI_STEPS_KEY)); } catch (_) {}
    ai.maxSteps = steps;
    let autoCompact = true;
    try { if (window.localStorage.getItem(AI_AUTOCOMPACT_KEY) === '0') autoCompact = false; } catch (_) {}
    ai.autoCompact = autoCompact;
    ai.reasoning = aiLoadReasoningMap();
    const saved = aiSavedModel();
    ai.model = saved || AI_DEFAULT_MODEL;
    aiBindClientEvents();
    aiSyncSettingsUI();
    aiRenderStatus();
    aiRenderModels();
    aiRenderChat();
    aiRenderHistoryMenu();
    aiUpdateRunningUI();
    updateAiContext();
    aiSetStatusLine(aiIdleStatusLine(), '');
    Promise.resolve()
      .then(() => aiClient().config())
      .then((cfg) => {
        if (cfg && typeof cfg === 'object' && cfg.baseUrl) {
          ai.config = Object.assign({}, ai.config || {}, cfg);
          if (!saved && cfg.defaultModel && !(ai.models && ai.models.length)) ai.model = cfg.defaultModel;
          if (!ai.running) aiSetStatusLine(aiIdleStatusLine(), '');
          aiRenderModels();
        }
      })
      .catch(() => {});
  }

  async function init() {
    cacheDom();
    buildStaticUI();
    bindEvents();
    bestPhotoBindEvents();
    refreshUpdaterState();
    setupCompactMode();
    aiInit();
    updateViewportToolClass();
    updateColorUI();
    renderToolbar();
    renderOptions();
    renderTabs();
    renderHistory();
    renderProperties();
    updateStatus();

    let img = null;
    try {
      if (window.photoStudio && window.photoStudio.getDemoImage) {
        const dataUrl = await window.photoStudio.getDemoImage();
        img = await loadImage(dataUrl);
      }
    } catch (_) {
      img = null;
    }
    if (!img) {
      try {
        const fallback = makeFallbackDemoDataUrl();
        img = await loadImage(fallback);
      } catch (_) {
        img = null;
      }
    }
    if (img) {
      const doc = makeDemoDoc(img);
      state.docs.push(doc);
      state.activeDocId = doc.id;
      fitViewToDoc(doc);
      renderCanvas();
      refreshAll();
    } else {
      renderCanvas();
      refreshAll();
    }
    renderOptions();
    await autosaveInit();

    // Let the first composited frame settle, then announce readiness for --screenshot.
    requestAnimationFrame(() => {
      window.__photoStudioReady = true;
      setTimeout(() => { window.__photoStudioReady = true; }, 60);
    });
    setTimeout(() => { window.__photoStudioReady = true; }, 120);
  }

  window.PhotoStudioAutosave = {
    flush: () => flushAutosave(),
    reload: () => autosaveInit(),
    state: () => ({
      enabled: autosave.enabled,
      suspended: autosave.suspended,
      pending: Boolean(autosave.pendingSession),
      last_saved_at: autosave.lastSavedAt
    })
  };

  /* Debug / automation hooks (used by the local self-test and screenshot checks). */
  window.PhotoStudioDebug = {
    state,
    activeDoc,
    activeLayer,
    dispatchCommand,
    setTool,
    renderCanvas,
    fitViewToDoc,
    zoomTo,
    parseLocalPrompt,
    applyPrompt,
    composeDoc,
    captureSnapshot,
    restoreSnapshot,
    openProject,
    openImageDataUrl,
    serializeProject,
    saveProject,
    applyAdjust,
    openAdjustDialog,
    applyOption,
    showToast,
    undo,
    redo,
    gotoHistory,
    selectAll,
    deselect,
    openUpdateDialog,
    checkForUpdates,
    refreshUpdaterState,
    renderUpdaterDialog,
    updaterUi,
    dom,
    // extra hooks used by optional feature modules (js/feature-filters.js)
    pushHistory,
    createLayer,
    renderLayers,
    renderProperties,
    updateStatus,
    requestCloseDoc,
    flushAutosave,
    autosave,
    aiRunTool,
    aiAfterToolChange,
    aiResolveLayer,
    openModal,
    closeModal,
    esc,
    bestPhoto: {
      state: () => state.bestPhoto,
      open: openBestPhotoDialog,
      addFiles: bestPhotoAddFiles,
      addDataUrls: bestPhotoAddDataUrlItems,
      analyze: bestPhotoAnalyzeItem,
      rank: bestPhotoRankEntries,
      runAi: runBestPhotoAi,
      openKept: openBestPhotoKept,
      saveKept: saveBestPhotoKept,
      applyIssue: bestPhotoApplyIssue,
      deliver: bestPhotoDeliverKept,
      exportFix: bestPhotoExportFix,
      openTutorial: bestPhotoOpenTutorial,
      reset: bestPhotoReset
    },
    ai: {
      state: state.ai,
      tools: AI_TOOLS,
      toolNames: Object.keys(AI_TOOL_HANDLERS),
      runTool: aiRunTool,
      addFiles: aiAddFiles,
      attachmentFromFile: aiAttachmentFromFile,
      detectRedBoxes: aiDetectRedBoxes,
      runAgentTurn: aiRunAgentTurn,
      send: aiSendMessage,
      retry: aiRetryLast,
      stop: aiStop,
      setClient: aiSetClient,
      emit: aiHandleEvent,
      refreshModels: aiRefreshModels,
      openPanel: setAiPanelOpen,
      togglePanel: toggleAiPanel,
      newChat: aiNewChat,
      getSession: aiEnsureSession,
      docSummary: aiDocSummary,
      docThumbnail: aiDocThumbnail,
      stripOldImages: aiStripOldImages,
      systemPrompt: AI_SYSTEM_PROMPT,
      loadSessions: aiLoadSessions,
      renderChat: aiRenderChat,
      updateContext: updateAiContext,
      toolSummary: aiToolSummary,
      compactNow: aiCompactNow,
      estimateTokens: aiEstimateTokens,
      compactThreshold: aiCompactThreshold,
      setExpanded: aiSetExpanded,
      resolveApproval: aiResolveApproval,
      storageKey: AI_SESSION_KEY,
      modelKey: AI_MODEL_KEY,
      attachKey: AI_ATTACH_KEY,
      stepsKey: AI_STEPS_KEY,
      autoCompactKey: AI_AUTOCOMPACT_KEY,
      reasoningKey: AI_REASONING_KEY,
      reasoningLabel: aiReasoningLabel,
      approvalTools: AI_APPROVAL_TOOLS.slice(),
      reset: () => {
        const ai = state.ai;
        aiSetClient(null);
        aiCloseApproval();
        ai.sessions = [];
        ai.sessionId = null;
        ai.model = null;
        ai.models = [];
        ai.status = 'checking';
        ai.statusError = null;
        ai.running = false;
        ai.stopping = false;
        ai.refreshing = false;
        ai.compacting = false;
        ai.requestId = null;
        ai._refreshPromise = null;
        ai.historyOpen = false;
        ai.settingsOpen = false;
        ai.expanded = false;
        ai.initialized = false;
        ai.attachScreenshot = true;
        ai.pendingAttachments = [];
        ai.maxSteps = 8;
        ai.autoCompact = true;
        ai.reasoning = {};
        ai.stepsUsed = 0;
        ai.activeMaxTurns = 8;
        ai.approval = null;
        ai.approvalDeciding = false;
        ai.toolLimitHit = false;
        ai.open = false;
        if (dom.aiPanel) dom.aiPanel.hidden = true;
        if (dom.rightPanel) dom.rightPanel.classList.remove('agent-open', 'ai-expanded');
        if (dom.aiSettingsMenu) dom.aiSettingsMenu.hidden = true;
        if (dom.aiPanel) dom.aiPanel.classList.remove('ai-dragging');
        if (state.compact && state.compactPanel === 'agent') state.compactPanel = null;
        aiRenderPendingAttachments();
        aiSyncSettingsUI();
        aiRenderChat();
        aiRenderHistoryMenu();
        aiRenderStatus();
        aiUpdateRunningUI();
        updateAiContext();
        aiUpdateContextUsage();
        updateCompactUI();
      }
    }
  };


  /* ---- MCP bridge: external agents (Doubao Agent, etc.) call these ---- */

  function mcpDocumentSummary() {
    const doc = activeDoc();
    if (!doc) return { ok: false, error: '没有打开的文档。' };
    return Object.assign({ ok: true, document_id: doc.id, file_path: doc.filePath || null, history: doc.history.slice(0, doc.historyIndex + 1).map((h) => h.label), history_index: doc.historyIndex }, aiDocState(doc));
  }

  function mcpListDocuments() {
    return {
      ok: true,
      active_document_id: state.activeDocId,
      documents: state.docs.map((d) => ({
        id: d.id, name: d.name, width: d.width, height: d.height,
        layers: d.layers.length, file_path: d.filePath || null,
        active: d.id === state.activeDocId
      }))
    };
  }

  async function mcpOpenImage(payload) {
    try {
      const data = payload || {};
      const p = data.filePath || null;
      if (p) {
        const existing = state.docs.find((d) => d.filePath && String(d.filePath).toLowerCase() === String(p).toLowerCase());
        if (existing) { activateDoc(existing.id); return mcpDocumentSummary(); }
      }
      await openImageDataUrl(data.dataUrl, data.name || '图片', p);
      return mcpDocumentSummary();
    } catch (err) {
      return { ok: false, error: '无法打开图片：' + (err && err.message ? err.message : String(err)) };
    }
  }

  async function mcpOpenProjectData(payload) {
    try {
      const data = payload || {};
      await openProject(data.json, data.filePath || null, data.name || '项目');
      return mcpDocumentSummary();
    } catch (err) {
      return { ok: false, error: '无法打开项目：' + (err && err.message ? err.message : String(err)) };
    }
  }

  function mcpSelectDocument(id) {
    const doc = state.docs.find((d) => d.id === String(id == null ? '' : id));
    if (!doc) return { ok: false, error: '找不到该 document_id。可用 photo_list_documents 查看当前文档。' };
    activateDoc(doc.id);
    return mcpDocumentSummary();
  }

  function mcpUndo() {
    if (!activeDoc()) return { ok: false, error: '没有打开的文档。' };
    undo();
    return mcpDocumentSummary();
  }

  function mcpRedo() {
    if (!activeDoc()) return { ok: false, error: '没有打开的文档。' };
    redo();
    return mcpDocumentSummary();
  }

  function mcpPreview() {
    const doc = activeDoc();
    if (!doc) return { ok: false, error: '没有打开的文档。' };
    try {
      const dataUrl = aiDocThumbnail(doc);
      return { ok: true, dataUrl, width: doc.width, height: doc.height };
    } catch (err) {
      return { ok: false, error: '无法生成预览：' + (err && err.message ? err.message : String(err)) };
    }
  }

  function mcpExportData(format) {
    const doc = activeDoc();
    if (!doc) return { ok: false, error: '没有打开的文档。' };
    try {
      const merged = composeDoc(doc, doc.width, doc.height, { noPreview: true });
      if (format === 'jpeg') {
        const flat = PS.createCanvas(doc.width, doc.height);
        const fctx = flat.getContext('2d');
        fctx.fillStyle = '#ffffff';
        fctx.fillRect(0, 0, doc.width, doc.height);
        fctx.drawImage(merged, 0, 0);
        return { ok: true, dataUrl: flat.toDataURL('image/jpeg', 0.92), width: doc.width, height: doc.height };
      }
      return { ok: true, dataUrl: merged.toDataURL('image/png'), width: doc.width, height: doc.height };
    } catch (err) {
      return { ok: false, error: '无法生成导出图片：' + (err && err.message ? err.message : String(err)) };
    }
  }

  async function mcpAttachmentFromArgs(args) {
    if (!args || !args._imageDataUrl) return null;
    const dataUrl = String(args._imageDataUrl);
    const img = await loadImage(dataUrl);
    const m = dataUrl.match(/^data:([^;]+);base64,/);
    const att = {
      id: aiMakeId('att'),
      name: String(args._imageName || 'mcp-image.png'),
      mime: (m && m[1]) || 'image/png',
      size: Math.round(dataUrl.length * 0.75),
      kind: 'image',
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      dataUrl
    };
    const s = aiEnsureSession();
    if (!s.attachments || typeof s.attachments !== 'object') s.attachments = {};
    s.attachments[att.id] = att;
    return att;
  }

  /* ---- 1.1.0 UI: MCP onboarding, OCR dialog, masks, groups ---- */

  async function copyText(text) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (_) { /* fall through */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch (_) { return false; }
  }

  function mcpDialogData(info, tab) {
    const cmd = info.mcpCommand || 'PhotoStudio';
    const args = Array.isArray(info.mcpArgs) ? info.mcpArgs : ['--mcp'];
    const mcpEnv = info.mcpEnv && typeof info.mcpEnv === 'object' && !Array.isArray(info.mcpEnv)
      ? info.mcpEnv
      : (info.platform === 'win32' ? { ELECTRON_RUN_AS_NODE: '1' } : {});
    const envEntries = Object.entries(mcpEnv).filter(([key, value]) => key && value != null);
    const quote = (s) => (/[\s"]/.test(String(s)) ? '"' + String(s).replace(/"/g, '\\"') + '"' : String(s));
    const cmdline = [cmd, ...args].map(quote).join(' ');
    const shellCmdline = info.platform === 'win32' && mcpEnv.ELECTRON_RUN_AS_NODE
      ? '$env:ELECTRON_RUN_AS_NODE = "1"; & ' + cmdline
      : cmdline;
    const serverConfig = { command: cmd, args };
    if (envEntries.length) serverConfig.env = Object.fromEntries(envEntries);
    const jsonConfig = JSON.stringify({ mcpServers: { photostudio: serverConfig } }, null, 2);
    const tomlEnv = envEntries.length
      ? '\n\n[mcp_servers.photostudio.env]\n' + envEntries.map(([key, value]) =>
          (/^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key)) + ' = ' + JSON.stringify(String(value))
        ).join('\n')
      : '';
    const tomlConfig = '[mcp_servers.photostudio]\ncommand = ' + JSON.stringify(cmd) + '\nargs = ' + JSON.stringify(args) + tomlEnv;
    const httpCmd = [info.mcpHttpCommand || cmd, ...(Array.isArray(info.mcpHttpArgs) ? info.mcpHttpArgs : ['--mcp-http']), '--mcp-port', '3845'].map(quote).join(' ');
    const httpUrl = 'http://127.0.0.1:3845/mcp';
    const doubaoEnvHelp = envEntries.length
      ? '环境变量填 <code>' + envEntries.map(([key, value]) => esc(key + '=' + value)).join('; ') + '</code>（Windows 必需，用来通过内置 stdio 桥启动本地 MCP 服务）。'
      : '环境变量留空。';
    const argsHelp = info.platform === 'win32' && mcpEnv.ELECTRON_RUN_AS_NODE
      ? '参数填上面显示的 <code>mcp-stdio-bridge.js</code> 路径'
      : '参数填 <code>--mcp</code>';
    if (tab === 'claude') {
      return { commandText: shellCmdline, configLabel: 'Claude Desktop 配置（claude_desktop_config.json）', configText: jsonConfig,
        body: '<ol><li>打开 Claude Desktop → Settings → Developer → Edit Config（或直接打开配置文件）。</li><li>把下面的 <code>mcpServers</code> 合并进配置文件（已有其他 server 就加一项，别整段覆盖）。</li><li>完全退出并重启 Claude Desktop，在对话里让它调用 <code>photo_open_image</code> 试试。</li></ol><p>macOS 路径：<code>~/Library/Application Support/Claude/claude_desktop_config.json</code><br>Windows 路径：<code>%APPDATA%\\Claude\\claude_desktop_config.json</code></p>' };
    }
    if (tab === 'cursor') {
      return { commandText: shellCmdline, configLabel: 'Cursor 配置（~/.cursor/mcp.json）', configText: jsonConfig,
        body: '<ol><li>打开 Cursor → Settings → MCP → Add new MCP server（或直接编辑 <code>~/.cursor/mcp.json</code>）。</li><li>把下面的 JSON 合并进去。</li><li>在 Cursor 的 Agent 对话里说“用 PhotoStudio 打开 …”。</li></ol>' };
    }
    if (tab === 'codex') {
      return { commandText: shellCmdline, configLabel: 'Codex 配置（~/.codex/config.toml）', configText: tomlConfig,
        body: '<ol><li>编辑 <code>~/.codex/config.toml</code>，加入下面的 <code>[mcp_servers.photostudio]</code> 段。</li><li>重启 Codex CLI / IDE 扩展。</li><li>在对话中让 Codex 调用 <code>photo_open_image</code>。</li></ol>' };
    }
    if (tab === 'http') {
      return { commandText: httpCmd, configLabel: 'HTTP 模式（Streamable HTTP，仅本机）', configText: JSON.stringify({ url: httpUrl }, null, 2),
        body: '<ol><li>在终端运行下面的命令，直到看到 <code>PHOTOSTUDIO_MCP_HTTP_URL ' + httpUrl + '</code>。</li><li>在只接受 URL 的 MCP 客户端里添加 <code>' + httpUrl + '</code>。</li><li>浏览器打开 <code>http://127.0.0.1:3845/health</code> 可确认服务在运行。</li></ol><p>只监听 127.0.0.1；不暴露到局域网。Claude Code 也可用：<code>claude mcp add --transport http photostudio ' + httpUrl + '</code></p>' };
    }
    return { commandText: shellCmdline, configLabel: '通用 MCP 配置（JSON）', configText: jsonConfig,
      body: '<ol><li>豆包桌面版 → 工作模式 → 本地电脑 → 连接器 / 本地命令（stdio）。</li><li>名称填 <code>PhotoStudio</code>，命令填下面的绝对路径，' + argsHelp + '，' + doubaoEnvHelp + '</li><li>保存后，在对话里让豆包“用 PhotoStudio 打开图片”。</li></ol><p>如果当前豆包版本没有本地命令 / stdio 入口，可以改用「HTTP 模式」标签页的本地 URL。详细步骤见仓库的 DOUBAO_MCP_GUIDE.md。</p>' };
  }

  function renderMcpDialog(tab) {
    tab = tab || 'doubao';
    const platform = (window.photoStudio && window.photoStudio.platform) || 'darwin';
    const fallback = {
      platform,
      mcpCommand: 'PhotoStudio',
      mcpArgs: platform === 'win32' ? ['resources\\app\\mcp-stdio-bridge.js'] : ['--mcp'],
      mcpEnv: platform === 'win32' ? { ELECTRON_RUN_AS_NODE: '1' } : {},
      mcpHttpCommand: 'PhotoStudio',
      mcpHttpArgs: ['--mcp-http']
    };
    const info = state.mcpInfo || fallback;
    const d = mcpDialogData(info, tab);
    state.mcpCurrent = d;
    state.mcpTab = tab;
    if (dom.mcpTabBody) dom.mcpTabBody.innerHTML = d.body;
    if (dom.mcpCommand) dom.mcpCommand.textContent = d.commandText;
    if (dom.mcpConfig) dom.mcpConfig.textContent = d.configText;
    if (dom.mcpConfigLabel) dom.mcpConfigLabel.textContent = d.configLabel;
    $$('[data-mcp-tab]').forEach((b) => { const on = b.dataset.mcpTab === tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
  }

  async function openMcpDialog() {
    openModal('dialog-mcp');
    if (dom.mcpTabBody) dom.mcpTabBody.innerHTML = '<p>正在读取本机路径…</p>';
    try {
      state.mcpInfo = (window.photoStudio && window.photoStudio.appInfo) ? await window.photoStudio.appInfo() : null;
    } catch (_) { state.mcpInfo = null; }
    if (!state.mcpInfo) {
      const platform = (window.photoStudio && window.photoStudio.platform) || 'darwin';
      state.mcpInfo = {
        platform,
        mcpCommand: 'PhotoStudio',
        mcpArgs: platform === 'win32' ? ['resources\\app\\mcp-stdio-bridge.js'] : ['--mcp'],
        mcpEnv: platform === 'win32' ? { ELECTRON_RUN_AS_NODE: '1' } : {},
        mcpHttpCommand: 'PhotoStudio',
        mcpHttpArgs: ['--mcp-http']
      };
    }
    renderMcpDialog(state.mcpTab || 'doubao');
  }

  /* ---- local OCR dialog ---- */

  function openOcrDialog(opts) {
    const doc = activeDoc();
    if (!doc) { showToast('请先打开或新建一个文档。', 'warn'); return; }
    if (!window.photoStudio || typeof window.photoStudio.ocr !== 'function') { showToast('当前环境没有 OCR 桥接。', 'warn'); return; }
    const smart = Boolean(opts && opts.smart);
    if (dom.ocrSmart) dom.ocrSmart.checked = smart;
    if (dom.ocrTitle) dom.ocrTitle.textContent = smart ? '智能改字 · 本地 OCR' : '本地 OCR 改字';
    dom.ocrStatus.textContent = '';
    dom.ocrLines.innerHTML = '<div class="ocr-empty">正在识别文字…</div>';
    openModal('dialog-ocr');
    runOcrDialog();
  }

  async function runOcrDialog() {
    const doc = activeDoc();
    if (!doc) return;
    dom.ocrRun.disabled = true;
    dom.ocrStatus.textContent = '正在识别…（首次加载中文模型，可能需要几秒）';
    try {
      const res = await aiDetectText(doc, {});
      if (res.ok === false) { dom.ocrStatus.textContent = res.error || '识别失败'; dom.ocrLines.innerHTML = '<div class="ocr-empty">' + esc(res.error || '识别失败') + '</div>'; return; }
      dom.ocrStatus.textContent = '识别到 ' + res.lines.length + ' 行文字 · 本地 OCR';
      renderOcrLines();
    } catch (err) {
      dom.ocrStatus.textContent = '识别失败：' + (err && err.message ? err.message : String(err));
      dom.ocrLines.innerHTML = '<div class="ocr-empty">' + esc(dom.ocrStatus.textContent) + '</div>';
    } finally { dom.ocrRun.disabled = false; }
  }

  function renderOcrLines() {
    const lines = (state.ocrLast && state.ocrLast.lines) || [];
    if (!lines.length) { dom.ocrLines.innerHTML = '<div class="ocr-empty">没有识别到文字。换一张更清晰、对比更高的图试试。</div>'; return; }
    dom.ocrLines.innerHTML = lines.map((l, i) => '<div class="ocr-line" data-ocr-index="' + i + '">' +
      '<span class="ocr-line-idx">' + (i + 1) + '</span>' +
      '<div class="ocr-line-main"><span class="ocr-line-orig" title="' + esc(l.text) + '">' + esc(l.text) + '</span>' +
      '<span class="ocr-line-meta">' + l.bbox.x + ', ' + l.bbox.y + ' · ' + l.bbox.w + ' × ' + l.bbox.h + ' px' + (l.confidence == null ? '' : ' · ' + l.confidence + '%') + '</span></div>' +
      '<div class="ocr-line-edit"><input class="ocr-line-input" type="text" value="' + esc(l.text) + '" aria-label="替换第 ' + (i + 1) + ' 行文字">' +
      '<button type="button" class="btn primary" data-action="ocr-apply" data-index="' + i + '">替换</button></div></div>').join('');
  }

  /* ---- AI best-photo picker ---- */

  function bestPhotoFeedbackLoad() {
    try {
      const parsed = JSON.parse(localStorage.getItem(BEST_PHOTO_FEEDBACK_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter((row) => row && row.features && ['keep', 'reject', 'star'].includes(row.decision)).slice(-80) : [];
    } catch (_) { return []; }
  }

  function bestPhotoFeedbackSave(rows) {
    try { localStorage.setItem(BEST_PHOTO_FEEDBACK_KEY, JSON.stringify((Array.isArray(rows) ? rows : []).slice(-80))); }
    catch (_) { /* localStorage may be unavailable */ }
  }

  function bestPhotoFeatureVector(entry) {
    const scores = entry && entry.scores ? entry.scores : {};
    return {
      quality: Number(scores.quality) || 0,
      face: Number(scores.face) || 0,
      eyes: Number(scores.eyes) || 0,
      expression: Number(scores.expression) || 0,
      motionBlur: Number(scores.motionBlur) || 0,
      exposure: Number(scores.exposure) || 0,
      noise: Number(scores.noise) || 0
    };
  }

  function bestPhotoFeedbackKey(item, preset, features) {
    const base = item && item.entry && item.entry.base ? item.entry.base : {};
    const dims = String(item && item.width || 0) + 'x' + String(item && item.height || 0);
    const values = Object.keys(features || {}).map((key) => Math.round(Number(features[key]) || 0)).join(',');
    return [String(preset || 'event'), String(item && item.name || '').trim().toLowerCase(), dims, String(base.dhash || ''), values].join('|');
  }

  function bestPhotoRecordFeedback(decisions) {
    const bp = state.bestPhoto;
    const explicit = decisions && typeof decisions === 'object';
    const byKey = new Map(bestPhotoFeedbackLoad().map((row) => [
      row.key || ('legacy|' + String(row.preset || 'event') + '|' + String(row.photoId || '')),
      row
    ]));
    for (const item of bp.items) {
      if (!item || !item.entry) continue;
      const decision = explicit ? decisions[item.id] : (item.keep ? 'keep' : 'reject');
      if (!['keep', 'reject', 'star'].includes(decision)) continue;
      const features = bestPhotoFeatureVector(item.entry);
      const key = bestPhotoFeedbackKey(item, bp.preset, features);
      byKey.set(key, {
        key,
        photoId: String(item.id),
        name: String(item.name || ''),
        preset: String(bp.preset || 'event'),
        features,
        decision,
        at: new Date().toISOString()
      });
    }
    const rows = Array.from(byKey.values()).slice(-80);
    bestPhotoFeedbackSave(rows);
    return rows;
  }

  function bestPhotoReset() {
    state.bestPhoto = {
      items: [], busy: false, aiBusy: false, aiError: null, aiApplied: false,
      aiModel: null, aiScores: null, userTouched: false, preset: 'event', nextId: 1, result: null,
      blindReview: null, blindIndex: 0, blindSummary: null,
      fixSource: null, fixResult: null, fixBusy: false, fixError: null
    };
    renderBestPhotoDialog();
    return { ok: true };
  }

  function bestPhotoImageData(img, maxEdge) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const canvas = PS.createCanvas(tw, th);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, tw, th);
    return { data: ctx.getImageData(0, 0, tw, th).data, width: tw, height: th };
  }

  function bestPhotoDataUrlBytes(dataUrl) {
    const text = String(dataUrl || '');
    const comma = text.indexOf(',');
    if (comma < 0 || !/;base64/i.test(text.slice(0, comma))) return null;
    try {
      const binary = atob(text.slice(comma + 1));
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
      return bytes;
    } catch (_) {
      return null;
    }
  }

  function bestPhotoReadMetadata(dataUrl, fallback) {
    const Selection = window.PhotoStudioSelectionV2;
    const parsed = Selection && typeof Selection.parseJpegExif === 'function'
      ? Selection.parseJpegExif(bestPhotoDataUrlBytes(dataUrl))
      : {};
    const meta = Object.assign({}, parsed || {}, fallback && typeof fallback === 'object' ? fallback : {});
    if (!meta.timestamp && meta.lastModified) {
      const lastModified = Number(meta.lastModified);
      if (Number.isFinite(lastModified) && lastModified > 0) meta.timestamp = new Date(lastModified).toISOString();
    }
    delete meta.lastModified;
    return meta;
  }

  function bestPhotoAnalyzeImage(img) {
    const px = bestPhotoImageData(img, BEST_PHOTO_ANALYSIS_EDGE);
    const image = { width: px.width, height: px.height, data: px.data };
    const analysis = BestPhoto.analyzeImageData(image);
    const Selection = window.PhotoStudioSelectionV2;
    if (Selection && typeof Selection.detectFaceHints === 'function') {
      analysis.faces = Selection.detectFaceHints(image);
    }
    return analysis;
  }

  async function bestPhotoAnalyzeItem(payload) {
    try {
      const p = payload && typeof payload === 'object' ? payload : {};
      const img = await loadImage(String(p.dataUrl || ''));
      const analysis = bestPhotoAnalyzeImage(img);
      return {
        ok: true,
        id: String(p.id != null ? p.id : 'photo-1'),
        name: String(p.name || 'photo'),
        path: p.path || null,
        metadata: bestPhotoReadMetadata(String(p.dataUrl || ''), p.metadata || {}),
        analysis
      };
    } catch (err) {
      return { ok: false, error: '无法分析照片：' + (err && err.message ? err.message : String(err)) };
    }
  }

  function bestPhotoThumbUrl(img, maxEdge, mime, quality) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const canvas = PS.createCanvas(tw, th);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, tw, th);
    return canvas.toDataURL(mime || 'image/jpeg', quality == null ? 0.82 : quality);
  }

  function openBestPhotoDialog() {
    if (!BestPhoto) { showToast('选最佳照片引擎未加载。', 'warn'); return; }
    openModal('dialog-best-photo');
    if (dom.bestPhotoInput) dom.bestPhotoInput.value = '';
    if (dom.bestPhotoPreset) dom.bestPhotoPreset.value = state.bestPhoto.preset || 'event';
    renderBestPhotoDialog();
  }

  async function bestPhotoLoadFile(file) {
    const bp = state.bestPhoto;
    if (Number(file.size) > 60 * 1024 * 1024) throw new Error('图片超过 60 MB 上限');
    const dataUrl = await aiReadFileDataUrl(file);
    const img = await loadImage(dataUrl);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error('图片没有有效像素');
    return {
      id: 'bp_' + (bp.nextId++),
      name: String(file.name || '照片'),
      size: Number(file.size) || 0,
      dataUrl,
      thumbUrl: bestPhotoThumbUrl(img, 360, 'image/jpeg', 0.82),
      aiUrl: bestPhotoThumbUrl(img, BEST_PHOTO_AI_EDGE, 'image/jpeg', 0.72),
      width: w,
      height: h,
      analysis: bestPhotoAnalyzeImage(img),
      metadata: bestPhotoReadMetadata(dataUrl, { lastModified: file.lastModified || null }),
      entry: null,
      keep: false
    };
  }

  async function bestPhotoAddFiles(fileList) {
    const bp = state.bestPhoto;
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return { ok: false, added: 0 };
    const room = BEST_PHOTO_MAX - bp.items.length;
    if (room <= 0) { showToast('最多分析 ' + BEST_PHOTO_MAX + ' 张照片。', 'warn'); return { ok: false, added: 0 }; }
    const imageFiles = files.filter((f) => /^image\//i.test(f.type || '') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name || ''));
    const errors = [];
    if (imageFiles.length < files.length) errors.push('已忽略非图片文件');
    if (imageFiles.length > room) errors.push('最多分析 ' + BEST_PHOTO_MAX + ' 张照片，已忽略多余的');
    bp.busy = true;
    bp.aiError = null;
    if (state.modal !== 'dialog-best-photo') openModal('dialog-best-photo');
    renderBestPhotoDialog();
    let added = 0;
    for (const file of imageFiles.slice(0, room)) {
      try {
        const item = await bestPhotoLoadFile(file);
        bp.items.push(item);
        added++;
      } catch (err) {
        errors.push((file.name || '文件') + '：' + (err && err.message ? err.message : String(err)));
      }
    }
    if (added) {
      bp.aiApplied = false;
      bp.aiScores = null;
      bp.aiModel = null;
      bp.userTouched = false;
      bp.blindReview = null;
      bp.blindSummary = null;
      bp.fixSource = null;
      bp.fixResult = null;
      bp.fixError = null;
      bestPhotoRank();
    }
    bp.busy = false;
    renderBestPhotoDialog();
    if (errors.length) showToast(errors.join('；'), 'warn');
    return { ok: added > 0, added, errors };
  }

  async function bestPhotoAddDataUrlItems(list) {
    const bp = state.bestPhoto;
    const items = Array.isArray(list) ? list : [];
    bp.busy = true;
    bp.aiError = null;
    if (state.modal !== 'dialog-best-photo') openModal('dialog-best-photo');
    renderBestPhotoDialog();
    let added = 0;
    for (const raw of items) {
      if (bp.items.length >= BEST_PHOTO_MAX) break;
      try {
        const dataUrl = String(raw && raw.dataUrl ? raw.dataUrl : '');
        const img = await loadImage(dataUrl);
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) throw new Error('图片没有有效像素');
        bp.items.push({
          id: 'bp_' + (bp.nextId++),
          name: String(raw.name || '照片'),
          size: 0,
          dataUrl,
          thumbUrl: bestPhotoThumbUrl(img, 360, 'image/jpeg', 0.82),
          aiUrl: bestPhotoThumbUrl(img, BEST_PHOTO_AI_EDGE, 'image/jpeg', 0.72),
          width: w,
          height: h,
          analysis: bestPhotoAnalyzeImage(img),
          metadata: bestPhotoReadMetadata(dataUrl, raw && raw.metadata ? raw.metadata : {}),
          entry: null,
          keep: false
        });
        added++;
      } catch (err) {
        showToast((raw && raw.name ? raw.name : '照片') + '：' + (err && err.message ? err.message : String(err)), 'warn');
      }
    }
    if (added) {
      bp.aiApplied = false;
      bp.aiScores = null;
      bp.aiModel = null;
      bp.userTouched = false;
      bp.blindReview = null;
      bp.blindSummary = null;
      bp.fixSource = null;
      bp.fixResult = null;
      bp.fixError = null;
      bestPhotoRank();
    }
    bp.busy = false;
    renderBestPhotoDialog();
    return { ok: added > 0, added };
  }

  function bestPhotoRank() {
    const bp = state.bestPhoto;
    const analyzed = bp.items.filter((it) => it && it.analysis);
    if (!analyzed.length) { bp.result = null; return null; }
    const entries = analyzed.map((it) => ({
      id: it.id,
      name: it.name,
      analysis: it.analysis,
      metadata: it.metadata || null,
      faces: it.analysis && it.analysis.faces && Array.isArray(it.analysis.faces.faces)
        ? it.analysis.faces.faces
        : (it.analysis && Array.isArray(it.analysis.faces) ? it.analysis.faces : null),
      faceDetection: it.analysis && it.analysis.faces && it.analysis.faces.method
        ? { method: it.analysis.faces.method, note: it.analysis.faces.note || null }
        : null
    }));
    const preset = bp.preset || 'event';
    const opts = { preset, feedback: bestPhotoFeedbackLoad().filter((row) => !row.preset || row.preset === preset) };
    if (bp.aiScores && Object.keys(bp.aiScores).length) opts.aiScores = bp.aiScores;
    const res = window.PhotoStudioSelectionV2
      ? window.PhotoStudioSelectionV2.rankPhotos(entries, opts)
      : BestPhoto.rankAnalyses(entries, opts);
    bp.result = res;
    const byId = new Map(res.ranking.map((r) => [r.id, r]));
    for (const it of bp.items) {
      it.entry = byId.get(it.id) || null;
      if (!it.entry) it.keep = false;
    }
    if (!bp.userTouched) {
      const keepIds = new Set([res.bestId].concat(Array.isArray(res.protectedIds) ? res.protectedIds : []));
      for (const it of bp.items) it.keep = Boolean(it.entry) && keepIds.has(it.id);
    }
    return res;
  }

  function bestPhotoKeptItems() {
    return state.bestPhoto.items.filter((it) => it.keep && it.entry);
  }

  function bestPhotoStatusText() {
    const bp = state.bestPhoto;
    if (bp.busy) return '正在分析照片…';
    if (bp.aiBusy) return 'AI 正在精排（Magpie）…';
    if (!bp.items.length) return '';
    const okCount = bp.items.filter((it) => it.entry).length;
    let s = '已分析 ' + okCount + ' 张 · 本地评分';
    if (bp.aiApplied) s += ' + AI 精排' + (bp.aiModel ? '（' + bp.aiModel + '）' : '');
    else if (bp.aiError) s += ' · AI 精排不可用（' + bp.aiError + '）';
    if (bp.result && bp.result.style && bp.result.style.samples) {
      s += ' · 风格样本 ' + bp.result.style.samples + '（置信 ' + Math.round((bp.result.style.confidence || 0) * 100) + '%）';
    }
    return s;
  }

  function bestPhotoSummaryText() {
    const bp = state.bestPhoto;
    if (!bp.result) return '';
    const ranked = bp.items.filter((it) => it.entry);
    const kept = ranked.filter((it) => it.keep).length;
    const best = bp.result.ranking[0];
    let s = '推荐保留 #1「' + best.name + '」（' + best.total + ' 分）；已勾选保留 ' + kept + ' 张，不保留 ' + Math.max(0, ranked.length - kept) + ' 张';
    const sequences = Array.isArray(bp.result.sequences) ? bp.result.sequences : [];
    if (sequences.length) {
      const protectedGroups = sequences.filter((group) => group.protected).length;
      s += ' · 检测到 ' + sequences.length + ' 组连拍/序列' + (protectedGroups ? '（保护 ' + protectedGroups + ' 组 HDR/包围/全景）' : '');
    }
    return s;
  }

  function bestPhotoIssueFinding(issue, entry) {
    return Object.assign({}, issue || {}, {
      exposure: entry && entry.exposure ? entry.exposure : null
    });
  }

  function bestPhotoIssueFix(issue, entry) {
    const Learning = window.PhotoStudioLearningLoop;
    if (!Learning || typeof Learning.issueToFix !== 'function') return null;
    return Learning.issueToFix(issue && issue.code, bestPhotoIssueFinding(issue, entry));
  }

  function bestPhotoIssueActionsHtml(issue, index, entry) {
    const finding = bestPhotoIssueFinding(issue, entry);
    const fix = bestPhotoIssueFix(issue, entry);
    const QuickFix = window.PhotoStudioQuickFix;
    const automatic = Boolean(fix && fix.automatic && QuickFix && typeof QuickFix.isAutomatic === 'function' && QuickFix.isAutomatic(finding));
    const tutorialId = fix && Array.isArray(fix.tutorialIds) ? fix.tutorialIds[0] : null;
    return (automatic ? '<button type="button" class="btn primary tiny" data-bp-fix="' + index + '">一键修</button>' : '<span class="bp-manual-note">需换帧/人工复核</span>') +
      (tutorialId ? '<button type="button" class="btn tiny" data-bp-tutorial="' + esc(tutorialId) + '">查看教程</button>' : '');
  }

  function bestPhotoFacesHtml(entry, item) {
    const faces = entry && entry.faces && Array.isArray(entry.faces.faces) ? entry.faces.faces : [];
    if (!faces.length) return '';
    const note = item && item.analysis && item.analysis.faces && item.analysis.faces.note
      ? item.analysis.faces.note
      : (entry.faceDetection && entry.faceDetection.note) || '本机启发式提示，仅供参考，不是人脸识别模型。';
    const rows = faces.map((face, index) => {
      const eyes = face.eyesDetected
        ? (face.closedEyeProbability >= 0.5 ? '疑似闭眼（概率 ' : '未见明显闭眼（闭眼概率 ') + Math.round(face.closedEyeProbability * 100) + '%）'
        : '眼部细节未检出';
      return '<li><strong>脸 ' + (index + 1) + '</strong><span>' + esc(eyes) + ' · 表情 ' + Math.round(face.expressionScore || 0) + ' · 质量 ' + Math.round(face.quality || 0) + '</span></li>';
    }).join('');
    return '<details class="bp-faces" data-testid="best-photo-faces"><summary>逐脸提示 · ' + faces.length + ' 张</summary><ul>' + rows + '</ul><p>' + esc(note) + '</p></details>';
  }

  function bestPhotoIssuesHtml(entry) {
    const issues = Array.isArray(entry && entry.issues) ? entry.issues : [];
    if (!issues.length) return '';
    return '<details class="bp-issues" data-testid="best-photo-issues" open><summary>问题与修复 · ' + issues.length + '</summary><ul>' +
      issues.map((issue, index) => '<li><span>' + esc(issue.message || issue.code || '需复核') + '</span><div>' + bestPhotoIssueActionsHtml(issue, index, entry) + '</div></li>').join('') +
      '</ul></details>';
  }

  function bestPhotoCardHtml(it) {
    const e = it.entry;
    if (!e) {
      return '<article class="bp-card" data-bp-id="' + esc(it.id) + '" data-testid="best-photo-card">' +
        '<div class="bp-thumb-wrap"><img class="bp-thumb" src="' + it.thumbUrl + '" alt="' + esc(it.name) + '" draggable="false"></div>' +
        '<div class="bp-card-body"><div class="bp-name" title="' + esc(it.name) + '">' + esc(it.name) + '</div>' +
        '<div class="bp-warnings">无法分析这张照片。</div></div></article>';
    }
    const s = e.scores;
    const chip = (label, value) => {
      const cls = value >= 70 ? ' good' : value < 40 ? ' bad' : '';
      return '<span class="bp-chip' + cls + '">' + label + ' ' + Math.round(value) + '</span>';
    };
    return '<article class="bp-card' + (e.rank === 1 ? ' best' : '') + (it.keep ? ' keep' : '') + '" data-bp-id="' + esc(it.id) + '" data-testid="best-photo-card">' +
      '<div class="bp-thumb-wrap"><img class="bp-thumb" src="' + it.thumbUrl + '" alt="' + esc(it.name) + '" draggable="false">' +
      '<span class="bp-rank">#' + e.rank + '</span>' + (e.rank === 1 ? '<span class="bp-best-badge">推荐保留</span>' : '') + '</div>' +
      '<div class="bp-card-body">' +
      '<div class="bp-name" title="' + esc(it.name) + '">' + esc(it.name) + '</div>' +
      '<div class="bp-total-row"><span class="bp-total">' + e.total + '</span><span class="bp-total-unit">分</span><span class="bp-dims">' + it.width + '×' + it.height + '</span></div>' +
      '<div class="bp-bar"><span style="width:' + Math.max(0, Math.min(100, e.total)) + '%"></span></div>' +
      '<div class="bp-chips">' + chip('清晰', s.sharpness) + chip('曝光', s.exposure) + chip('构图', s.composition) + chip('色彩', s.color) + chip('噪点', s.noise) + chip('对比', s.contrast) + '</div>' +
      '<ul class="bp-reasons">' + e.reasons.map((r) => '<li>' + esc(r) + '</li>').join('') + '</ul>' +
      (e.warnings.length ? '<div class="bp-warnings">' + esc(e.warnings.join('；')) + '</div>' : '') +
      bestPhotoFacesHtml(e, it) +
      bestPhotoIssuesHtml(e) +
      (e.ai ? '<div class="bp-ai"><strong>AI ' + e.ai.score + '</strong>' + (e.ai.reason ? ' · ' + esc(e.ai.reason) : '') + '</div>' : '') +
      '<label class="bp-keep"><input type="checkbox" data-bp-keep="' + esc(it.id) + '" data-testid="best-photo-keep"' + (it.keep ? ' checked' : '') + '><span>' + (it.keep ? '保留' : '不保留') + '</span></label>' +
      '</div></article>';
  }

  function bestPhotoStartBlind() {
    const bp = state.bestPhoto;
    const Selection = window.PhotoStudioSelectionV2;
    const ranked = bp.items.filter((item) => item && item.entry);
    if (!Selection || ranked.length < 2) { showToast('至少需要两张已分析照片才能盲评。', 'warn'); return; }
    const review = Selection.createBlindReview(ranked.map((item) => ({
      id: item.id,
      name: item.name,
      total: item.entry.total,
      recommendation: item.entry.recommendation
    })), { seed: Date.now().toString(36) });
    bp.blindReview = review;
    bp.blindIndex = 0;
    bp.blindSummary = null;
    renderBestPhotoDialog();
  }

  function bestPhotoBlindDecide(decision) {
    const bp = state.bestPhoto;
    const Selection = window.PhotoStudioSelectionV2;
    if (!Selection || !bp.blindReview) return;
    const round = (bp.blindReview.rounds || []).find((item) => !item.userDecision);
    if (!round) return;
    bp.blindReview = Selection.submitBlindReview(bp.blindReview, round.position, decision, '');
    const nextIndex = bp.blindReview.rounds.findIndex((item) => !item.userDecision);
    if (nextIndex < 0) {
      bp.blindSummary = Selection.summarizeBlindReview(bp.blindReview);
      const decisions = {};
      for (const item of bp.blindReview.rounds) {
        if (!['keep', 'reject'].includes(item.userDecision)) continue;
        decisions[item.photoId] = item.userDecision;
        const photo = bp.items.find((entry) => entry.id === item.photoId);
        if (photo) photo.keep = item.userDecision === 'keep';
      }
      if (Object.keys(decisions).length) {
        bp.userTouched = true;
        bestPhotoRecordFeedback(decisions);
        bestPhotoRank();
      }
    } else {
      bp.blindIndex = nextIndex;
    }
    renderBestPhotoDialog();
  }

  function renderBestPhotoBlind() {
    const bp = state.bestPhoto;
    const panel = dom.bestPhotoBlindPanel;
    if (!panel || !bp.blindReview) return;
    if (bp.blindSummary) {
      const summary = bp.blindSummary;
      const rows = (summary.disagreements || []).map((item) => {
        const photo = bp.items.find((entry) => entry.id === item.photoId);
        return '<li><strong>' + esc((photo && photo.name) || item.photoId) + '</strong> · 模型 ' + esc(item.modelDecision) + ' / 你 ' + esc(item.userDecision) + (item.reason ? ' · ' + esc(item.reason) : '') + '</li>';
      }).join('');
      panel.innerHTML = '<div class="bp-blind-summary"><span>盲评完成</span><h3>' + summary.agreed + ' / ' + summary.total + ' 次判断一致（' + summary.agreementRate + '%）</h3>' +
        '<p>' + esc(summary.calibrationHint || '') + '</p>' +
        (rows ? '<ul>' + rows + '</ul>' : '<p class="field-note">没有需要校准的分歧样本。</p>') +
        '<div class="bp-blind-actions"><button type="button" class="btn primary" data-blind-action="finish">应用反馈并返回评分</button><button type="button" class="btn ghost" data-blind-action="exit">放弃本次盲评</button></div></div>';
      return;
    }
    const index = Math.max(0, Math.min(bp.blindReview.rounds.length - 1, bp.blindIndex));
    const round = bp.blindReview.rounds[index];
    const photo = bp.items.find((entry) => entry.id === round.photoId);
    if (!photo) { panel.innerHTML = '<div class="bp-empty">找不到盲评照片。</div>'; return; }
    panel.innerHTML = '<div class="bp-blind-head"><div><span>盲评 ' + (index + 1) + ' / ' + bp.blindReview.rounds.length + '</span><strong>只看画面，先凭直觉决定</strong></div><button type="button" class="btn small ghost" data-blind-action="exit">退出盲评</button></div>' +
      '<div class="bp-blind-photo"><img src="' + photo.thumbUrl + '" alt="盲评候选 ' + (index + 1) + '" draggable="false"></div>' +
      '<p class="field-note">模型评分与文件名将在完成全部判断后揭晓，避免锚定。</p>' +
      '<div class="bp-blind-actions"><button type="button" class="btn primary" data-blind-action="keep">保留这张</button><button type="button" class="btn" data-blind-action="reject">淘汰</button><button type="button" class="btn ghost" data-blind-action="skip">跳过</button></div>';
  }

  function bestPhotoFixPanelHtml() {
    const bp = state.bestPhoto;
    if (bp.fixBusy) {
      return '<div class="bp-fix-loading" role="status"><span>正在独立副本上执行安全修复…</span><strong>原图不会改动</strong></div>';
    }
    const result = bp.fixResult;
    const source = bp.fixSource;
    if (result && result.ok) {
      const tutorialId = Array.isArray(result.tutorialIds) ? result.tutorialIds[0] : null;
      const changed = Math.round(((result.diff && result.diff.changedRatio) || 0) * 100);
      return '<div class="bp-fix-result" data-testid="best-photo-fix-result">' +
        '<div class="bp-fix-head"><div><span>修图并交付 · 前后对比</span><strong>' + esc(result.title || '安全修复') + '</strong></div>' +
        '<span class="bp-fix-badge' + (result.resolved ? ' ok' : '') + '">' + (result.resolved ? '问题已缓解' : '已应用，仍需复核') + '</span></div>' +
        '<div class="bp-fix-pair">' +
        '<figure><img src="' + result.before.dataUrl + '" alt="修复前"><figcaption>修复前 · ' + esc(result.beforeScore) + ' 分</figcaption></figure>' +
        '<figure><img src="' + result.after.dataUrl + '" alt="修复后"><figcaption>修复后 · ' + esc(result.afterScore) + ' 分</figcaption></figure>' +
        '</div>' +
        '<p class="field-note">已在新副本上执行；原图未改动。变化像素 ' + changed + '%，平均亮度变化 ' + esc(result.diff && result.diff.meanDelta || 0) + '。</p>' +
        '<div class="bp-fix-actions">' +
        '<button type="button" class="btn primary small" data-bp-export-fix data-testid="best-photo-export-fix">导出修复图…</button>' +
        (tutorialId ? '<button type="button" class="btn small" data-bp-tutorial="' + esc(tutorialId) + '">查看对应教程</button>' : '') +
        '<span class="bp-fix-path">' + esc(result.exportPath || '尚未导出') + '</span></div></div>';
    }
    if (!source) return '';
    const findings = Array.isArray(source.findings) ? source.findings : [];
    const issueRows = findings.length
      ? findings.map((finding, index) => '<li><span>' + esc(finding.message || finding.code || '需复核') + '</span><div>' + bestPhotoIssueActionsHtml(finding, index, { exposure: finding.exposure }) + '</div></li>').join('')
      : '<li><span>这张照片没有发现需要自动修复的问题，可直接用底部「打开保留为文档」或「另存保留照片…」交付。</span></li>';
    return '<div class="bp-fix-plan" data-testid="best-photo-fix-plan">' +
      '<div class="bp-fix-head"><div><span>修图并交付</span><strong>' + esc(source.name || '保留照片') + '</strong></div>' +
      '<button type="button" class="btn small ghost" data-bp-close-fix>收起</button></div>' +
      '<p class="field-note">先选择安全的一键修；闭眼、运动模糊、构图与降噪会明确标记为换帧或人工复核。</p>' +
      '<ul>' + issueRows + '</ul>' +
      (bp.fixError ? '<div class="bp-fix-error">' + esc(bp.fixError) + '</div>' : '') + '</div>';
  }

  function renderBestPhotoFixPanel() {
    const bp = state.bestPhoto;
    const panel = dom.bestPhotoFixPanel;
    if (!panel) return;
    const visible = !bp.blindReview && Boolean(bp.fixBusy || bp.fixResult || bp.fixSource || bp.fixError);
    panel.hidden = !visible;
    panel.innerHTML = visible ? bestPhotoFixPanelHtml() : '';
  }

  function bestPhotoOpenTutorial(tutorialId) {
    const id = String(tutorialId || '');
    if (!id || !window.PhotoStudioTutorialsUI || typeof window.PhotoStudioTutorialsUI.open !== 'function') {
      showToast('对应教程暂不可用。', 'warn');
      return { ok: false, error: '教程模块未加载' };
    }
    closeModal();
    window.PhotoStudioTutorialsUI.open(id);
    return { ok: true, tutorialId: id };
  }

  async function bestPhotoApplyIssue(itemId, issueIndex) {
    const bp = state.bestPhoto;
    if (bp.fixBusy) return { ok: false, error: '已有修图任务在执行。' };
    const item = bp.items.find((entry) => entry.id === itemId);
    const entry = item && item.entry;
    const issue = entry && Array.isArray(entry.issues) ? entry.issues[Number(issueIndex)] : null;
    if (!item || !issue) return { ok: false, error: '找不到对应的问题。' };
    const QuickFix = window.PhotoStudioQuickFix;
    if (!QuickFix || typeof QuickFix.applyFinding !== 'function') {
      showToast('一键修模块未加载。', 'warn');
      return { ok: false, error: '一键修模块未加载。' };
    }
    const finding = bestPhotoIssueFinding(issue, entry);
    if (!QuickFix.isAutomatic(finding)) {
      showToast('这个问题需要换帧或人工处理，没有安全的一键修。', 'warn');
      return { ok: false, manual: true };
    }
    bp.fixSource = { itemId: item.id, name: item.name, findings: [finding] };
    bp.fixResult = null;
    bp.fixError = null;
    bp.fixBusy = true;
    renderBestPhotoDialog();
    try {
      await openImageDataUrl(item.dataUrl, item.name, null);
      const result = await QuickFix.applyFinding(window.PhotoStudioDebug, finding, { copyLabel: ' · 修复副本' });
      bp.fixBusy = false;
      bp.fixResult = result && result.ok ? result : null;
      bp.fixError = result && result.ok === false ? (result.error || '自动修复未完成。') : null;
      renderBestPhotoDialog();
      showToast(bp.fixResult ? '已在独立副本上完成修复并生成前后对比。' : bp.fixError, bp.fixResult ? undefined : 'warn');
      return result;
    } catch (err) {
      bp.fixBusy = false;
      bp.fixError = err && err.message ? err.message : String(err);
      renderBestPhotoDialog();
      showToast('一键修失败：' + bp.fixError, 'error');
      return { ok: false, error: bp.fixError };
    }
  }

  async function bestPhotoDeliverKept() {
    const bp = state.bestPhoto;
    const kept = bestPhotoKeptItems().slice().sort((a, b) => {
      const ra = a.entry && a.entry.rank ? a.entry.rank : 999;
      const rb = b.entry && b.entry.rank ? b.entry.rank : 999;
      return ra - rb;
    });
    const item = kept[0];
    if (!item) {
      showToast('请先勾选至少一张要保留的照片。', 'warn');
      return { ok: false, error: '没有保留照片。' };
    }
    const entry = item.entry || {};
    if (kept.length > 1) {
      showToast('将处理排名最高的保留照片；其余 ' + (kept.length - 1) + ' 张可用「另存保留照片…」交付。');
    }
    const issues = Array.isArray(entry.issues) ? entry.issues : [];
    const findings = issues.map((issue) => bestPhotoIssueFinding(issue, entry));
    const QuickFix = window.PhotoStudioQuickFix;
    const automaticIndex = findings.findIndex((finding) => QuickFix && QuickFix.isAutomatic(finding));
    if (automaticIndex >= 0) {
      return await bestPhotoApplyIssue(item.id, automaticIndex);
    }
    bp.fixSource = { itemId: item.id, name: item.name, findings };
    bp.fixResult = null;
    bp.fixError = null;
    bp.fixBusy = false;
    renderBestPhotoDialog();
    showToast('已列出修复建议；当前问题没有可安全自动执行的一键修。');
    return { ok: true, manual: true, itemId: item.id, findings };
  }

  async function bestPhotoExportFix(filePath) {
    const bp = state.bestPhoto;
    const QuickFix = window.PhotoStudioQuickFix;
    if (!QuickFix || !bp.fixResult || !bp.fixResult.ok) return { ok: false, error: '没有可导出的修复结果。' };
    const exported = await QuickFix.exportResult(bp.fixResult, filePath ? { filePath } : {});
    if (exported.ok) {
      bp.fixResult.exportPath = exported.filePath;
      renderBestPhotoDialog();
      showToast('已导出修复图：' + exported.name);
    } else if (!exported.canceled) {
      showToast('导出失败：' + (exported.error || '未知错误'), 'error');
    }
    return exported;
  }

  function updateBestPhotoControls() {
    const bp = state.bestPhoto;
    if (dom.bestPhotoStatus) dom.bestPhotoStatus.textContent = bestPhotoStatusText();
    if (dom.bestPhotoPick) dom.bestPhotoPick.disabled = bp.busy || bp.aiBusy;
    if (dom.bestPhotoAi) dom.bestPhotoAi.disabled = bp.items.length < 2 || bp.busy || bp.aiBusy || Boolean(bp.blindReview);
    if (dom.bestPhotoLearn) dom.bestPhotoLearn.disabled = bp.items.length < 2 || bp.busy || bp.aiBusy || Boolean(bp.blindReview);
    if (dom.bestPhotoBlind) dom.bestPhotoBlind.disabled = bp.items.length < 2 || bp.busy || bp.aiBusy || Boolean(bp.blindReview);
    const kept = bestPhotoKeptItems().length;
    if (dom.bestPhotoOpen) dom.bestPhotoOpen.disabled = kept === 0 || bp.fixBusy;
    if (dom.bestPhotoDeliver) dom.bestPhotoDeliver.disabled = kept === 0 || bp.busy || bp.aiBusy || bp.fixBusy;
    if (dom.bestPhotoSave) dom.bestPhotoSave.disabled = kept === 0 || bp.fixBusy;
    if (dom.bestPhotoSummary) dom.bestPhotoSummary.textContent = bestPhotoSummaryText();
  }

  function renderBestPhotoDialog() {
    const bp = state.bestPhoto;
    if (!dom.dialogBestPhoto) return;
    const items = bp.items;
    const blind = Boolean(bp.blindReview);
    if (dom.bestPhotoEmpty) dom.bestPhotoEmpty.hidden = items.length > 0 || blind;
    if (dom.bestPhotoGrid) dom.bestPhotoGrid.hidden = items.length === 0 || blind;
    if (dom.bestPhotoBlindPanel) dom.bestPhotoBlindPanel.hidden = !blind;
    renderBestPhotoFixPanel();
    updateBestPhotoControls();
    if (blind) {
      renderBestPhotoBlind();
      return;
    }
    if (!dom.bestPhotoGrid) return;
    if (!items.length) { dom.bestPhotoGrid.innerHTML = ''; return; }
    const ordered = items.slice().sort((a, b) => {
      const ra = a.entry ? a.entry.rank : 999;
      const rb = b.entry ? b.entry.rank : 999;
      return ra - rb;
    });
    dom.bestPhotoGrid.innerHTML = ordered.map((it) => bestPhotoCardHtml(it)).join('');
  }

  async function runBestPhotoAi() {
    const bp = state.bestPhoto;
    const items = bp.items.filter((it) => it.entry);
    if (items.length < 2) { showToast('请先选择至少 2 张照片。', 'warn'); return { ok: false, error: '至少需要 2 张照片。' }; }
    if (!window.photoStudio || typeof window.photoStudio.aiRankPhotos !== 'function') {
      bp.aiError = '当前环境不支持 AI 精排';
      renderBestPhotoDialog();
      showToast('当前环境不支持 AI 精排 — 已保留本地评分。', 'warn');
      return { ok: false, error: bp.aiError };
    }
    const candidates = items.slice().sort((a, b) => b.entry.localTotal - a.entry.localTotal).slice(0, BEST_PHOTO_AI_MAX);
    bp.aiBusy = true;
    bp.aiError = null;
    renderBestPhotoDialog();
    try {
      const res = await window.photoStudio.aiRankPhotos({
        photos: candidates.map((it) => ({ id: it.id, name: it.name, dataUrl: it.aiUrl }))
      });
      bp.aiBusy = false;
      if (!res || res.ok === false) {
        bp.aiError = (res && res.error) || 'AI 精排不可用';
        renderBestPhotoDialog();
        showToast('AI 精排不可用：' + bp.aiError + ' — 已保留本地评分结果。', 'warn');
        return { ok: false, error: bp.aiError };
      }
      const scores = {};
      for (const r of (res.ranking || [])) {
        if (r && r.id != null) scores[String(r.id)] = { score: Number(r.score), reason: String(r.reason || '') };
      }
      if (!Object.keys(scores).length) {
        bp.aiError = 'AI 没有返回可用的排名';
        renderBestPhotoDialog();
        showToast('AI 精排没有返回可用的排名 — 已保留本地评分结果。', 'warn');
        return { ok: false, error: bp.aiError };
      }
      bp.aiScores = scores;
      bp.aiApplied = true;
      bp.aiModel = res.model || null;
      bestPhotoRank();
      renderBestPhotoDialog();
      showToast('AI 精排完成 · 已与本地评分合并（' + Object.keys(scores).length + ' 张）');
      return { ok: true, count: Object.keys(scores).length };
    } catch (err) {
      bp.aiBusy = false;
      bp.aiError = err && err.message ? err.message : String(err);
      renderBestPhotoDialog();
      showToast('AI 精排失败：' + bp.aiError + ' — 已保留本地评分结果。', 'warn');
      return { ok: false, error: bp.aiError };
    }
  }

  async function openBestPhotoKept() {
    const kept = bestPhotoKeptItems();
    if (!kept.length) { showToast('请至少勾选一张要保留的照片。', 'warn'); return { ok: false, opened: 0 }; }
    closeModal();
    let opened = 0;
    for (const it of kept) {
      try { await openImageDataUrl(it.dataUrl, it.name, null); opened++; }
      catch (err) { showToast('无法打开“' + it.name + '”：' + (err && err.message ? err.message : err), 'error'); }
    }
    showToast('已把 ' + opened + ' 张保留照片打开为文档');
    return { ok: opened > 0, opened };
  }

  async function saveBestPhotoKept(dir) {
    const kept = bestPhotoKeptItems();
    if (!kept.length) { showToast('请至少勾选一张要保留的照片。', 'warn'); return { ok: false, kept: 0 }; }
    if (!window.photoStudio || typeof window.photoStudio.savePhotoCopies !== 'function') {
      showToast('当前环境不支持另存照片。', 'warn');
      return { ok: false, error: '当前环境不支持另存照片。' };
    }
    const payload = { photos: kept.map((it) => ({ name: it.name, dataUrl: it.dataUrl })) };
    if (dir) payload.dir = String(dir);
    try {
      const res = await window.photoStudio.savePhotoCopies(payload);
      if (!res || res.canceled) return { ok: false, canceled: true };
      if (res.error) { showToast('另存失败：' + res.error, 'error'); return { ok: false, error: res.error }; }
      const saved = Array.isArray(res.saved) ? res.saved : [];
      if (dom.bestPhotoStatus) dom.bestPhotoStatus.textContent = '已另存 ' + saved.length + ' 张到 ' + res.dir;
      showToast('已另存 ' + saved.length + ' 张保留照片到 ' + res.dir);
      return { ok: true, dir: res.dir, saved, errors: res.errors || [] };
    } catch (err) {
      showToast('另存失败：' + (err && err.message ? err.message : String(err)), 'error');
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  function bestPhotoRankEntries(payload) {
    try {
      const p = payload && typeof payload === 'object' ? payload : {};
      const entries = Array.isArray(p.entries) ? p.entries : [];
      const opts = { preset: p.preset || 'event' };
      if (p.similarThreshold != null) opts.similarThreshold = Number(p.similarThreshold);
      if (p.aiScores) opts.aiScores = p.aiScores;
      return window.PhotoStudioSelectionV2
        ? window.PhotoStudioSelectionV2.rankPhotos(entries, opts)
        : BestPhoto.rankAnalyses(entries, opts);
    } catch (err) {
      return { ok: false, error: '无法排名：' + (err && err.message ? err.message : String(err)) };
    }
  }

  function bestPhotoBindEvents() {
    if (dom.bestPhotoPick && dom.bestPhotoInput) {
      dom.bestPhotoPick.addEventListener('click', () => dom.bestPhotoInput.click());
    }
    if (dom.bestPhotoInput) {
      dom.bestPhotoInput.addEventListener('change', async () => {
        const files = Array.from(dom.bestPhotoInput.files || []);
        dom.bestPhotoInput.value = '';
        if (files.length) await bestPhotoAddFiles(files);
      });
    }
    if (dom.bestPhotoAi) dom.bestPhotoAi.addEventListener('click', () => { runBestPhotoAi(); });
    if (dom.bestPhotoLearn) {
      dom.bestPhotoLearn.addEventListener('click', () => {
        const rows = bestPhotoRecordFeedback();
        bestPhotoRank();
        renderBestPhotoDialog();
        showToast('已记住本次取舍（' + rows.length + ' 条本机风格样本），后续排序会只调整权重。');
      });
    }
    if (dom.bestPhotoBlind) dom.bestPhotoBlind.addEventListener('click', () => { bestPhotoStartBlind(); });
    if (dom.bestPhotoBlindPanel) {
      dom.bestPhotoBlindPanel.addEventListener('click', (event) => {
        const button = event.target.closest('[data-blind-action]');
        if (!button) return;
        const action = button.dataset.blindAction;
        if (['keep', 'reject', 'skip'].includes(action)) { bestPhotoBlindDecide(action); return; }
        if (action === 'finish') {
          state.bestPhoto.blindReview = null;
          state.bestPhoto.blindSummary = null;
          bestPhotoRank();
          renderBestPhotoDialog();
          showToast('盲评反馈已用于本机个人风格权重。');
        } else if (action === 'exit') {
          state.bestPhoto.blindReview = null;
          state.bestPhoto.blindSummary = null;
          renderBestPhotoDialog();
        }
      });
    }
    if (dom.bestPhotoPreset) {
      dom.bestPhotoPreset.addEventListener('change', () => {
        state.bestPhoto.preset = dom.bestPhotoPreset.value || 'event';
        state.bestPhoto.blindReview = null;
        state.bestPhoto.blindSummary = null;
        state.bestPhoto.fixSource = null;
        state.bestPhoto.fixResult = null;
        state.bestPhoto.fixError = null;
        if (state.bestPhoto.items.length) {
          bestPhotoRank();
          renderBestPhotoDialog();
        }
      });
    }
    if (dom.bestPhotoOpen) dom.bestPhotoOpen.addEventListener('click', () => { openBestPhotoKept(); });
    if (dom.bestPhotoDeliver) dom.bestPhotoDeliver.addEventListener('click', () => { bestPhotoDeliverKept(); });
    if (dom.bestPhotoSave) dom.bestPhotoSave.addEventListener('click', () => { saveBestPhotoKept(); });
    if (dom.bestPhotoFixPanel) {
      dom.bestPhotoFixPanel.addEventListener('click', (event) => {
        const tutorial = event.target.closest('[data-bp-tutorial]');
        if (tutorial) { bestPhotoOpenTutorial(tutorial.dataset.bpTutorial); return; }
        const fix = event.target.closest('[data-bp-fix]');
        if (fix && state.bestPhoto.fixSource) {
          bestPhotoApplyIssue(state.bestPhoto.fixSource.itemId, fix.dataset.bpFix);
          return;
        }
        if (event.target.closest('[data-bp-export-fix]')) { bestPhotoExportFix(); return; }
        if (event.target.closest('[data-bp-close-fix]')) {
          state.bestPhoto.fixSource = null;
          state.bestPhoto.fixResult = null;
          state.bestPhoto.fixError = null;
          renderBestPhotoDialog();
        }
      });
    }
    if (dom.bestPhotoGrid) {
      dom.bestPhotoGrid.addEventListener('click', (event) => {
        const card = event.target.closest('[data-bp-id]');
        const tutorial = event.target.closest('[data-bp-tutorial]');
        if (tutorial) { bestPhotoOpenTutorial(tutorial.dataset.bpTutorial); return; }
        const fix = event.target.closest('[data-bp-fix]');
        if (fix && card) bestPhotoApplyIssue(card.dataset.bpId, fix.dataset.bpFix);
      });
      dom.bestPhotoGrid.addEventListener('change', (e) => {
        const box = e.target.closest('[data-bp-keep]');
        if (!box) return;
        const item = state.bestPhoto.items.find((it) => it.id === box.dataset.bpKeep);
        if (!item) return;
        item.keep = Boolean(box.checked);
        state.bestPhoto.userTouched = true;
        const card = box.closest('.bp-card');
        if (card) card.classList.toggle('keep', item.keep);
        const label = box.parentElement ? box.parentElement.querySelector('span') : null;
        if (label) label.textContent = item.keep ? '保留' : '不保留';
        updateBestPhotoControls();
      });
    }
  }

  /* ---- adjustment layers ---- */

  function openAdjustLayerDialog(layer) {
    const doc = activeDoc();
    if (!doc || !layer || !layer.adjustment) return;
    if (layer.adjustment.type === 'filter') {
      if (window.PhotoStudioFiltersUI) window.PhotoStudioFiltersUI.open({ editLayerId: layer.id });
      else showToast('滤镜模块未加载。', 'warn');
      return;
    }
    const def = ADJUSTMENTS[layer.adjustment.type];
    if (!def) { showToast('这个调整图层的类型未知。', 'warn'); return; }
    const params = { ...(layer.adjustment.params || {}) };
    state.adjustDialog = { type: layer.adjustment.type, params, scope: 'layer', editLayerId: layer.id, originalParams: { ...params } };
    dom.adjustTitle.textContent = '编辑调整图层 · ' + def.title;
    dom.adjustNote.textContent = '修改会实时预览；取消可恢复，应用后仍是非破坏调整图层。';
    dom.adjustFields.innerHTML = def.fields.map((f) => '<div class="adj-field">' +
      '<div class="adj-field-head"><label for="adj-' + f.key + '">' + esc(f.label) + '</label><div class="adj-value"><input type="number" data-adj-num="' + f.key + '" min="' + f.min + '" max="' + f.max + '" step="' + f.step + '" value="' + params[f.key] + '" aria-label="' + esc(f.label) + ' 数值"><span>' + esc(f.unit || '') + '</span></div></div>' +
      '<input id="adj-' + f.key + '" type="range" data-adj="' + f.key + '" min="' + f.min + '" max="' + f.max + '" step="' + f.step + '" value="' + params[f.key] + '" aria-label="' + esc(f.label) + '"></div>').join('');
    if (dom.adjustAsLayer) { dom.adjustAsLayer.checked = false; dom.adjustAsLayer.disabled = true; if (dom.adjustAsLayer.parentElement) dom.adjustAsLayer.parentElement.style.display = 'none'; }
    const scopeLayer = document.querySelector('input[name="adjust-scope"][value="layer"]');
    if (scopeLayer) scopeLayer.checked = true;
    openModal('dialog-adjust');
    renderCanvas();
  }

  /* ---- masks and layer groups ---- */

  function addMaskFromSelection() {
    const doc = activeDoc(); if (!doc) { showToast('请先打开文档。', 'warn'); return; }
    const layer = activeLayer(doc); if (!layer) { showToast('请先选择图层。', 'warn'); return; }
    if (!doc.selection || !doc.selection.mask) { showToast('请先用选框 / 套索建立选区，再点蒙版按钮。', 'warn'); return; }
    layer.mask = PS.cloneCanvas(doc.selection.mask);
    pushHistory('添加蒙版');
    renderCanvas(); renderLayers(); renderProperties();
    showToast('已从选区添加蒙版（白色显示，黑色隐藏）· 可撤销');
  }

  function removeMaskFromSelection() {
    const doc = activeDoc(); if (!doc) return;
    const layer = activeLayer(doc); if (!layer || !layer.mask) return;
    layer.mask = null;
    pushHistory('移除蒙版');
    renderCanvas(); renderLayers(); renderProperties();
    showToast('已移除蒙版');
  }

  function createGroupFromActive() {
    const doc = activeDoc(); if (!doc) { showToast('请先打开文档。', 'warn'); return; }
    const layer = activeLayer(doc); if (!layer) { showToast('请先选择图层。', 'warn'); return; }
    if (layer.groupId) { showToast('当前图层已经在一个组里。', 'warn'); return; }
    doc.groups = doc.groups || [];
    const g = { id: uid('group'), name: '组 ' + (doc.groups.length + 1), visible: true, collapsed: false };
    doc.groups.push(g);
    layer.groupId = g.id;
    pushHistory('新建图层组');
    renderLayers(); renderProperties();
    showToast('已把“' + layer.name + '”放入新组。在属性面板可以把其他图层也放进组。');
  }

  function toggleGroupVisibility(gid) {
    const doc = activeDoc(); if (!doc) return;
    const g = (doc.groups || []).find((x) => x.id === gid); if (!g) return;
    g.visible = g.visible === false;
    pushHistory('图层组可见性');
    renderCanvas(); renderLayers();
  }

  function toggleGroupCollapsed(gid) {
    const doc = activeDoc(); if (!doc) return;
    const g = (doc.groups || []).find((x) => x.id === gid); if (!g) return;
    g.collapsed = !g.collapsed;
    renderLayers();
  }

  async function runRemoveBackground() {
    const res = await aiRunTool('remove_background', {});
    if (res.ok === false) showToast('移除背景：' + (res.error || '失败'), 'warn');
    else showToast('已移除背景 — 可导出透明 PNG，或用「替换背景」换底色。');
  }

  async function runPrivacyRedact() {
    const res = await aiRunTool('redact_sensitive', {});
    if (res.ok === false) showToast(res.error || '隐私打码失败', 'warn');
    else if (!res.redacted) showToast(res.note || '没有匹配到敏感文字。', 'warn');
    else showToast('已打码 ' + res.redacted + ' 处敏感文字（新图层，可撤销）');
  }

  async function openTemplatesDialog() {
    let res = null;
    try { res = window.photoStudio && window.photoStudio.listTemplates ? await window.photoStudio.listTemplates() : null; } catch (_) { res = null; }
    if (!res || res.ok === false) { showToast('无法读取场景模板：' + ((res && res.error) || 'IPC 不可用'), 'warn'); return; }
    state.templates = res.templates || [];
    dom.infoTitle.textContent = '场景模板与批处理';
    dom.infoBody.innerHTML = '<div class="tpl-list">' + state.templates.map((t) => '<div class="tpl-row"><div class="tpl-main"><strong>' + esc(t.name || t.template_id) + '</strong><span class="tpl-desc">' + esc(t.description || '') + '</span><span class="tpl-meta">' + esc(t.template_id) + ' · ' + (t.steps || []).length + ' 步' + (t.outputs ? ' · ' + t.outputs.length + ' 个输出尺寸' : '') + '</span></div><button type="button" class="btn small" data-action="tpl-apply" data-template-id="' + esc(t.template_id) + '">应用到当前文档</button></div>').join('') + '</div>' +
      '<p class="field-note">“应用”只执行模板里的编辑步骤；多尺寸输出用批处理：<code>PhotoStudio --batch app/recipes/ecommerce-multi-size.json --in 输入目录 --out 输出目录</code>（或 MCP <code>photo_batch_apply</code>）。完整列表见仓库 recipes/ 与 RECIPES.md。</p>';
    openModal('dialog-info');
  }

  async function applyTemplateFromUi(templateId) {
    const doc = activeDoc();
    if (!doc) { showToast('请先打开文档。', 'warn'); return; }
    const tpl = (state.templates || []).find((t) => t.template_id === templateId);
    if (!tpl) { showToast('找不到模板：' + templateId, 'warn'); return; }
    const WorkflowPack = window.PhotoStudioWorkflowPack;
    if (!WorkflowPack || typeof WorkflowPack.runWorkflow !== 'function') {
      showToast('安全配方引擎未加载，已取消执行。', 'warn');
      return;
    }
    const runtimeVars = {
      doc_width: doc.width,
      doc_height: doc.height,
      last_layer_id: doc.activeLayerId || ''
    };
    const workflowInput = Object.assign({}, tpl, {
      variables: Object.assign({}, tpl.variables || {}, tpl.vars || {}, runtimeVars)
    });
    const checked = WorkflowPack.validateRecipe(workflowInput);
    if (!checked.ok) {
      showToast('模板校验失败：' + checked.errors.join('；'), 'warn');
      return;
    }
    const readOnlyTools = new Set([
      'get_document_state', 'list_filters', 'find_red_boxes', 'list_snapshots', 'inspect', 'diff',
      'list_candidates', 'compare_candidates', 'get_selection_context', 'list_comments'
    ]);
    const toolCatalog = [];
    for (const def of AI_TOOLS) {
      const name = def && def.function && def.function.name;
      if (!name) continue;
      const mutating = !readOnlyTools.has(name);
      const meta = {
        name: 'photo_' + name,
        mutating,
        undoable: mutating,
        destructive: name === 'delete_layer' || name === 'crop_document',
        network: false,
        overwrite: false
      };
      toolCatalog.push(meta, Object.assign({}, meta, { name }));
    }
    const start = {
      snapshot: captureSnapshot(doc),
      history: doc.history.slice(),
      historyIndex: doc.historyIndex,
      savedEntry: doc.savedEntry,
      dirty: doc.dirty,
      metaDirty: doc.metaDirty
    };
    const snapshots = new Map();
    let snapshotSequence = 0;
    const restoreUiState = (entry) => {
      restoreSnapshot(doc, entry.snapshot);
      doc.history = entry.history.slice();
      doc.historyIndex = entry.historyIndex;
      doc.savedEntry = entry.savedEntry;
      doc.dirty = entry.dirty;
      doc.metaDirty = entry.metaDirty;
      renderCanvas();
      renderLayers();
      renderHistory();
      renderProperties();
      updateStatus();
      updateAiContext();
    };
    const run = await WorkflowPack.runWorkflow(checked.recipe, {
      input: {
        extension: String(doc.filePath || doc.name || '').split('.').pop().toLowerCase(),
        width: doc.width,
        height: doc.height
      },
      vars: runtimeVars,
      toolCatalog,
      snapshot(label) {
        const id = 'ui_workflow_snapshot_' + (++snapshotSequence);
        snapshots.set(id, {
          snapshot: captureSnapshot(doc),
          history: doc.history.slice(),
          historyIndex: doc.historyIndex,
          savedEntry: doc.savedEntry,
          dirty: doc.dirty,
          metaDirty: doc.metaDirty,
          label
        });
        return { id };
      },
      async rollback(snapshotId) {
        const entry = snapshots.get(snapshotId);
        if (!entry) return { ok: false, error: '找不到配方快照：' + snapshotId };
        restoreUiState(entry);
        return { ok: true, restored: snapshotId };
      },
      requestApproval({ step, index, recipe }) {
        return window.confirm('配方「' + (recipe.name || templateId) + '」第 ' + (index + 1) + ' 步「' + (step.name || step.tool) + '」需要确认。是否继续？');
      }
    }, async (tool, args) => {
      const internal = String(tool || '').replace(/^photo_/, '');
      return await aiRunTool(internal, args || {});
    });
    if (run.status !== 'completed' && run.status !== 'completed_with_errors') {
      restoreUiState(start);
      const failed = run.steps.find((step) => step.error);
      showToast('模板执行失败，已回滚：' + ((failed && failed.error && failed.error.message) || run.status), 'warn');
      return;
    }
    const applied = run.steps.filter((step) => step.status === 'success').length;
    closeModal();
    showToast('已安全应用模板「' + (tpl.name || templateId) + '」· ' + applied + ' 步' + (run.receipt ? ' · 回执 ' + run.receipt.hash : ''));
  }

  async function mcpCall(name, args) {
    name = String(name || '');
    args = args && typeof args === 'object' ? Object.assign({}, args) : {};
    try {
      if (name === 'photo_list_documents') return mcpListDocuments();
      if (name === 'photo_new_document') return mcpNewDocument(args);
      if (name === 'photo_close_document') return mcpCloseDocument(args.document_id);
      if (name === 'photo_get_document_state') return mcpDocumentSummary();
      if (name === 'photo_select_document') return mcpSelectDocument(args.document_id || args.id);
      if (name === 'photo_undo') return mcpUndo();
      if (name === 'photo_redo') return mcpRedo();
      if (name === 'photo_get_preview') return mcpPreview();
      if (name === 'photo_list_filters' && window.PhotoStudioFiltersUI) return window.PhotoStudioFiltersUI.listTool();
      if (name === 'photo_replace_region_with_image' || name === 'photo_replace_red_boxes_with_image') {
        const att = await mcpAttachmentFromArgs(args);
        if (att) args.attachment_id = att.id;
        delete args._imageDataUrl;
        delete args._imageName;
        delete args._imagePath;
        delete args.image_path;
        return await aiRunTool(name.slice(6), args);
      }
      if (name.startsWith('photo_')) {
        const internal = name.slice(6);
        if (Object.prototype.hasOwnProperty.call(AI_TOOL_HANDLERS, internal)) return await aiRunTool(internal, args);
      }
      return { ok: false, error: '未知工具：' + name };
    } catch (err) {
      return { ok: false, error: '工具执行失败：' + (err && err.message ? err.message : String(err)) };
    }
  }

  function mcpResetWorkspace() {
    mcpSnapshots.clear();
    mcpEvidenceReports.clear();
    mcpToolTrace.length = 0;
    state.docs = [];
    state.activeDocId = null;
    state.nextDocNum = 1;
    state.live = null;
    state.drag = null;
    state.cropDraft = null;
    state.marqueeDraft = null;
    state.shapeDraft = null;
    state.modal = null;
    state.adjustDialog = null;
    state.textDialog = null;
    state.bestPhoto = { items: [], busy: false, aiBusy: false, aiError: null, aiApplied: false, aiModel: null, aiScores: null, userTouched: false, preset: 'event', blindReview: null, blindIndex: 0, blindSummary: null, fixSource: null, fixResult: null, fixBusy: false, fixError: null, nextId: 1, result: null };
    state.ai.pendingAttachments = [];
    state.ai.sessions = [];
    state.ai.sessionId = null;
    try { closeMenus(); closePopovers(); } catch (_) {}
    renderCanvas();
    renderTabs();
    renderLayers();
    renderHistory();
    renderProperties();
    updateStatus();
    updateColorUI();
    renderOptions();
    updateAiContext();
    updateCompactUI();
    return { ok: true, documents: 0 };
  }

  function mcpToolDefs() {
    const empty = { type: 'object', properties: {} };
    const custom = [
      { name: 'photo_open_image', title: '打开图片', description: 'Open a local image file as the active PhotoStudio document. path is an absolute local path (Windows example: C:\\Users\\me\\Desktop\\shot.png; macOS example: /Users/me/shot.png). Supports PNG/JPG/JPEG/WebP/GIF/BMP and .pstudio. Returns the document state. Call this first when the user names a file on disk.', inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Absolute path to a local image file.' } }, required: ['path'] } },
      { name: 'photo_list_documents', title: '列出文档', description: 'List documents currently open in PhotoStudio: document_id, name, width, height, layer count, file_path and which one is active. Use document_id with photo_select_document.', inputSchema: empty },
      { name: 'photo_select_document', title: '切换文档', description: 'Make one of the open documents the active document (use a document_id from photo_list_documents).', inputSchema: { type: 'object', properties: { document_id: { type: 'string', description: 'Document id from photo_list_documents.' } }, required: ['document_id'] } },
      { name: 'photo_get_document_state', title: '读取当前文档状态', description: 'Return the active document state: document_id, file_path, name, width, height, zoom, active_layer_id, layers (id, name, type, visible, opacity, blendMode, text/shape), selection bounds. Call after edits to verify the result.', inputSchema: empty },
      { name: 'photo_get_preview', title: '查看当前效果', description: 'Return a JPEG preview of the active document as MCP image content (plus preview_path). Use it to see what the image looks like after edits.', inputSchema: empty },
      { name: 'photo_export_image', title: '导出图片', description: 'Export the active document (visible layers merged) to a local file. path is an absolute target path. format defaults from the extension or png; format may be png or jpeg. Draft mode never overwrites existing files; approval/controlled mode requires overwrite:true and an approved target. Returns path, format, bytes, width, height.', inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Absolute target path for the exported image.' }, format: { type: 'string', enum: ['png', 'jpeg'], description: 'Output format. Default from extension, otherwise png.' }, overwrite: { type: 'boolean', description: 'Explicitly allow replacing an existing target in approval or controlled mode.' } }, required: ['path'] } },
      { name: 'photo_undo', title: '撤销一步', description: 'Undo one history step in the active document.', inputSchema: empty },
      { name: 'photo_redo', title: '重做一步', description: 'Redo one history step in the active document.', inputSchema: empty },
      { name: 'photo_replace_region_with_image', title: '矩形区域换图', description: 'Replace a rectangular region of the active document with an image file on disk. Creates a new layer above the top layer and draws the image inside x, y, width, height (document pixels). fit cover (default) fills and crops; contain fits inside; stretch distorts. image_path is the absolute path of the local replacement image. Covers existing pixels but deletes no layer. Adds one undo step.', inputSchema: { type: 'object', properties: { image_path: { type: 'string', description: 'Absolute path to the replacement image file.' }, x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' }, fit: { type: 'string', enum: ['cover', 'contain', 'stretch'] }, radius: { type: 'number' }, name: { type: 'string' } }, required: ['image_path', 'x', 'y', 'width', 'height'] } },
      { name: 'photo_replace_red_boxes_with_image', title: '红框换图', description: 'Replace the pictures inside red rectangular annotation boxes in the active screenshot with a local image file. Detects red boxes automatically, finds the content rectangle inside each box, draws the image (fit cover by default) and removes the red box outline by filling it with the sampled background. image_path is the absolute path of the replacement image. Optional indexes (1-based box numbers), remove_boxes (default true), radius, name. Adds one undo step.', inputSchema: { type: 'object', properties: { image_path: { type: 'string', description: 'Absolute path to the replacement image file.' }, fit: { type: 'string', enum: ['cover', 'contain', 'stretch'] }, indexes: { type: 'array', items: { type: 'number' } }, remove_boxes: { type: 'boolean' }, radius: { type: 'number' }, name: { type: 'string' } }, required: ['image_path'] } },
      { name: 'photo_new_document', title: '新建文档', description: 'Create a new blank PhotoStudio document and make it active. width/height default 1600×1000 (1..8000); background "transparent" (default) or "white". Returns the document state including document_id.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, width: { type: 'number' }, height: { type: 'number' }, background: { type: 'string', enum: ['transparent', 'white'] } } } },
      { name: 'photo_close_document', title: '关闭文档', description: 'Close a document (document_id omitted = active document). Returns the number of documents left.', inputSchema: { type: 'object', properties: { document_id: { type: 'string' } } } },
      { name: 'photo_save_project', title: '保存 .pstudio 项目', description: 'Save the active document as a .pstudio project file at an absolute path (extension added if missing). Includes layers, text, masks, groups and history. Existing targets require overwrite:true outside draft mode.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, overwrite: { type: 'boolean' } }, required: ['path'] } },
      { name: 'photo_import_psd', title: '导入 PSD', description: 'Import a local Photoshop PSD file as a new layered PhotoStudio document. By default preserves the original structure (groups, text style, masks, adjustment layers, effects and blend modes) for fidelity export; pass preserve_structure:false for the legacy flattened import.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, preserve_structure: { type: 'boolean' } }, required: ['path'] } },
      { name: 'photo_export_psd', title: '导出 PSD', description: 'Export the active document as a layered PSD file at an absolute path. An unedited PSD import preserves its original groups, text, masks, adjustment layers and effects; edited documents are flattened safely from current pixels. Pass preserve_structure:false to force flattening. Existing targets require overwrite:true outside draft mode.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, preserve_structure: { type: 'boolean' }, overwrite: { type: 'boolean' } }, required: ['path'] } },
      { name: 'photo_apply_recipe', title: '应用配方', description: 'Apply a recipe to the active document. recipe is an object or a .psrecipe/.json path, or pass template_id. steps = [{tool:"photo_add_text", args:{...}}, ...] (photo_ prefix optional). Supports {{var}} substitution from vars. Recipes with approval nodes return pending_approval until re-run with approved:true. Stops on first error unless stop_on_error=false.', inputSchema: { type: 'object', properties: { recipe: {}, template_id: { type: 'string' }, vars: { type: 'object' }, stop_on_error: { type: 'boolean' }, approved: { type: 'boolean', description: 'Set true after reviewing a recipe that declares an approval node.' } } } },
      { name: 'photo_export_report', title: '导出修改证据包', description: 'Export a report created by photo_edit_report to a directory as report.json, self-contained report.html, before.png, after.png and diff.png. directory is an absolute directory path; name is optional. Draft mode never overwrites existing bundle files; approval/controlled mode requires overwrite:true.', inputSchema: { type: 'object', properties: { report_id: { type: 'string' }, directory: { type: 'string' }, name: { type: 'string' }, overwrite: { type: 'boolean' } }, required: ['report_id', 'directory'] } },
      { name: 'photo_permission_status', title: '查看权限状态', description: 'Show the MCP permission mode (draft/approval/controlled/paused), allowed roots and active one-time approvals.', inputSchema: empty },
      { name: 'photo_set_permission_mode', title: '设置权限模式', description: 'Set the MCP permission mode. draft (default) never overwrites the source file; approval requires one-time tokens; controlled restricts writes to roots; paused disables edits and writes.', inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['draft', 'approval', 'controlled', 'paused'] }, root: { type: 'string' }, roots: { type: 'array', items: { type: 'string' } } }, required: ['mode'] } },
      { name: 'photo_approve_action', title: '批准一次操作', description: 'Create a one-time approval token for a specific MCP action and optional target path. Pass approval_token to that tool call.', inputSchema: { type: 'object', properties: { action: { type: 'string' }, path: { type: 'string' }, ttl_ms: { type: 'number' } }, required: ['action'] } },
      { name: 'photo_search_tools', title: '搜索工具', description: 'Search the PhotoStudio MCP tool catalog by task, keyword, or UI action. Returns compact schemas plus readOnly/destructive/undoable/preconditions metadata.', inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] } },
      { name: 'photo_get_guide', title: '获取任务指南', description: 'Return a task-specific tool sequence and safety loop for editing, evidence, batch, selection, recipes, privacy, compliance or RAW/PSD interop.', inputSchema: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'] } },
      { name: 'photo_list_templates', title: '列出场景模板', description: 'List the built-in scene templates in app/recipes: template_id, name, description, step count and outputs. Use template_id with photo_apply_recipe or photo_batch_apply.', inputSchema: empty },
      { name: 'photo_batch_apply', title: '批处理配方', description: 'Apply a recipe to many images as an observable task. Provide recipe (object/path) or template_id, plus inputs or input_dir; output_dir required. Recipes with approval nodes return pending_approval until re-run with approved:true. Steps are restricted to output_dir unless the recipe explicitly sets permissions.writeOutsideOutput:true and the outer approval permits it. Returns per-output results and task_id; async:true returns immediately.', inputSchema: { type: 'object', properties: { recipe: {}, template_id: { type: 'string' }, inputs: { type: 'array', items: { type: 'string' } }, input_dir: { type: 'string' }, output_dir: { type: 'string' }, format: { type: 'string', enum: ['png', 'jpeg'] }, name_template: { type: 'string' }, outputs: { type: 'array', items: { type: 'object' } }, vars: { type: 'object' }, stop_on_error: { type: 'boolean' }, async: { type: 'boolean' }, wait: { type: 'boolean' }, report: { type: 'boolean' }, approved: { type: 'boolean', description: 'Set true after reviewing a recipe that declares an approval node.' } }, required: ['output_dir'] } },
      { name: 'photo_task_list', title: '任务列表', description: 'List recent observable batch tasks with progress, status, output directory and artifacts.', inputSchema: empty },
      { name: 'photo_task_status', title: '任务状态', description: 'Get a batch task state machine snapshot and per-item results.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
      { name: 'photo_task_cancel', title: '取消任务', description: 'Cancel a batch task; queued items are skipped and the running item stops at the next safe point.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
      { name: 'photo_task_pause', title: '暂停任务', description: 'Pause a batch task before the next queued item.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
      { name: 'photo_task_resume', title: '继续任务', description: 'Resume a paused batch task.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
      { name: 'photo_task_retry', title: '重试失败项', description: 'Reset failed/skipped batch items and run them again; supports wait:false for background retry.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, wait: { type: 'boolean' } }, required: ['task_id'] } },
      { name: 'photo_batch_report', title: '导出批量报告', description: 'Return a batch task report or write a portable batch-report.html + batch-report.json + before/after assets folder to directory. Existing files are protected in draft mode.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, directory: { type: 'string' }, overwrite: { type: 'boolean', description: 'Allow replacing existing report files outside draft mode.' } }, required: ['task_id'] } },
      { name: 'photo_import_generated_layer', title: '导入 AI 生成图层', description: 'Import a generated image file as a new candidate layer without overwriting original pixels. Stores model, prompt, seed, duration and license metadata.', inputSchema: { type: 'object', properties: { image_path: { type: 'string' }, name: { type: 'string' }, model: { type: 'string' }, prompt: { type: 'string' }, seed: { type: 'number' }, license: { type: 'string' }, duration_ms: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' }, fit: { type: 'string', enum: ['cover', 'contain', 'stretch'] }, radius: { type: 'number' } }, required: ['image_path'] } },
      { name: 'photo_list_candidates', title: '列出 AI 候选', description: 'List AI result candidates/layers for the active document with provenance and selection state.', inputSchema: empty },
      { name: 'photo_select_candidate', title: '选择 AI 候选', description: 'Select one AI candidate by candidate_id or layer_id; hides other candidates and makes the chosen layer active.', inputSchema: { type: 'object', properties: { candidate_id: { type: 'string' }, layer_id: { type: 'string' } } } },
      { name: 'photo_compare_candidates', title: '比较 AI 候选', description: 'Compare all AI candidates against the document with candidates hidden, returning diff metrics and bbox for each.', inputSchema: empty },
      { name: 'photo_probe_raw_tools', title: '探测 RAW 工具', description: 'Probe local RawTherapee, dcraw, LibRaw raw-identify and RAWmakase executables. Returns versions, capabilities and installation guidance; never installs software.', inputSchema: empty },
      { name: 'photo_import_raw', title: 'RAW 显影导入', description: 'Develop a camera RAW file through an installed local CLI and open the developed image in PhotoStudio. The original RAW is read-only; output defaults to a new *-developed file and is verified by format signature and SHA-256.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, tool: { type: 'string', enum: ['rawtherapee', 'dcraw', 'rawmakase'] }, tool_path: { type: 'string' }, output: { type: 'string' }, output_dir: { type: 'string' }, format: { type: 'string', enum: ['tiff', 'png', 'jpeg'] }, profile: { type: 'string' }, width: { type: 'number' }, height: { type: 'number' }, overwrite: { type: 'boolean' }, open: { type: 'boolean' } }, required: ['path'] } },
      { name: 'photo_read_metadata', title: '读取 XMP/IPTC', description: 'Read rating, label, keywords, title, caption, location and other XMP/IPTC metadata from a sidecar or embedded JPEG/PNG XMP packet. Returns sanitized metadata, source and SHA-256.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, sidecar_path: { type: 'string' }, embedded_only: { type: 'boolean' } }, required: ['path'] } },
      { name: 'photo_write_metadata', title: '写入 XMP/IPTC', description: 'Write XMP/IPTC metadata to a new sidecar or embed it in a JPEG copy. Preserves unknown existing fields; draft mode never overwrites the source or an existing target.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, metadata: { type: 'object' }, sidecar_path: { type: 'string' }, embed: { type: 'boolean' }, output: { type: 'string' }, overwrite: { type: 'boolean' } }, required: ['path', 'metadata'] } },
      { name: 'photo_strip_metadata', title: '剥离隐私元数据', description: 'Write a privacy-cleaned JPEG/PNG copy with EXIF, GPS, XMP/IPTC, embedded thumbnails, comments and text chunks removed while preserving color profiles and image pixels. The original and its sidecar stay untouched.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, output: { type: 'string' }, overwrite: { type: 'boolean' } }, required: ['path'] } },
      { name: 'photo_privacy_preview', title: '隐私预览', description: 'Preview which metadata fields would be removed before publishing. Accepts a metadata object or a local image path and returns a sanitized preview plus a risk summary.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, metadata: { type: 'object' } } } },
      { name: 'photo_export_metadata_manifest', title: '导出选片清单', description: 'Write a Lightroom JSON or Capture One CSV manifest for selected photos, including ratings, color labels, keywords and captions.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, items: { type: 'array', items: { type: 'object' } }, paths: { type: 'array', items: { type: 'string' } }, format: { type: 'string', enum: ['json', 'lightroom-json', 'csv', 'capture-one'] }, overwrite: { type: 'boolean' } }, required: ['path'] } },
      { name: 'photo_probe_generation', title: '探测生成后端', description: 'Probe a local or explicitly configured ComfyUI, Ollama, LM Studio or OpenAI-compatible image backend. Reports data path and license hints without echoing API keys.', inputSchema: { type: 'object', properties: { provider: { type: 'string', enum: ['comfyui', 'ollama', 'lmstudio', 'openai-compatible'] }, base_url: { type: 'string' }, api_key: { type: 'string' }, headers: { type: 'object' }, allow_network: { type: 'boolean' }, timeout_ms: { type: 'number' } }, required: ['provider'] } },
      { name: 'photo_generate_layer', title: '调用生成模型', description: 'Call a configured ComfyUI, Ollama, LM Studio or OpenAI-compatible backend and import the result as a new candidate layer with provenance. Requires allow_network:true for remote endpoints; never overwrites original pixels.', inputSchema: { type: 'object', properties: { provider: { type: 'string', enum: ['comfyui', 'ollama', 'lmstudio', 'openai-compatible'] }, base_url: { type: 'string' }, api_key: { type: 'string' }, headers: { type: 'object' }, allow_network: { type: 'boolean' }, model: { type: 'string' }, prompt: { type: 'string' }, workflow: { type: 'object' }, image: { type: 'string' }, width: { type: 'number' }, height: { type: 'number' }, steps: { type: 'number' }, seed: { type: 'number' }, output_path: { type: 'string' }, name: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, fit: { type: 'string', enum: ['cover', 'contain', 'stretch'] }, radius: { type: 'number' }, timeout_ms: { type: 'number' }, poll_interval_ms: { type: 'number' }, poll_timeout_ms: { type: 'number' } }, required: ['provider', 'prompt'] } },
      { name: 'photo_validate_recipe', title: '校验配方', description: 'Validate and migrate a .psrecipe v1/v2 object or path. Returns normalized recipe, schema version, errors, warnings and declared variable references without executing it.', inputSchema: { type: 'object', properties: { recipe: {}, template_id: { type: 'string' }, strict: { type: 'boolean' }, runtime_variables: { type: 'array', items: { type: 'string' } } } } },
      { name: 'photo_export_skill_pack', title: '导出技能包', description: 'Export a validated recipe as a portable skill pack with manifest, recipe, README, checklist, license, optional tutorial, examples and templates.', inputSchema: { type: 'object', properties: { recipe: {}, template_id: { type: 'string' }, output_dir: { type: 'string' }, id: { type: 'string' }, name: { type: 'string' }, version: { type: 'string' }, license: { type: 'string' }, description: { type: 'string' }, tutorial: { type: 'string' }, checklist: { type: 'array', items: { type: 'string' } }, examples: { type: 'array', items: { type: 'object' } }, templates: { type: 'array', items: { type: 'object' } }, overwrite: { type: 'boolean' } }, required: ['output_dir'] } },
      { name: 'photo_validate_skill_pack', title: '校验技能包', description: 'Read and validate a local skill-pack directory or manifest object, including its recipe and every declared file.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, manifest: { type: 'object' }, files: { type: 'object' } } } },
      { name: 'photo_pick_best', title: 'AI 选片 2.0', description: 'Rank 2–30 local photos with Selection v2: quality, face/eyes/expression, motion blur vs texture, exposure stops, noise, burst/exposure-bracket/HDR sequence protection, personal style learning, subject presets, blind review and XMP sidecar handoff. paths = absolute local paths. Read-only unless write_sidecar=true; existing sidecars require overwrite:true outside draft mode.', inputSchema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' } }, similar_threshold: { type: 'number' }, preset: { type: 'string', enum: ['portrait', 'event', 'landscape', 'wildlife', 'product'] }, faces: { type: 'object' }, metadata: { type: 'object' }, feedback: { type: 'array', items: { type: 'object' } }, style_weights: { type: 'object' }, blind: { type: 'boolean' }, blind_seed: { type: 'string' }, write_sidecar: { type: 'boolean' }, overwrite: { type: 'boolean' }, legacy: { type: 'boolean' } }, required: ['paths'] } }
    ];
    const skip = new Set([
      'get_document_state', 'replace_region_with_image', 'replace_red_boxes_with_image',
      'import_generated_layer', 'list_candidates', 'select_candidate', 'compare_candidates'
    ]);
    const fromAi = AI_TOOLS.filter((t) => !skip.has(t.function.name)).map((t) => ({
      name: 'photo_' + t.function.name,
      title: 'PhotoStudio · ' + (AI_TOOL_LABELS[t.function.name] || t.function.name),
      description: t.function.description,
      inputSchema: t.function.parameters
    }));
    return custom.concat(fromAi);
  }

  function mcpNewDocument(payload) {
    try {
      const p = payload || {};
      const w = Math.round(Number(p.width == null ? 1600 : p.width));
      const h = Math.round(Number(p.height == null ? 1000 : p.height));
      if (!(w >= 1 && h >= 1 && w <= 8000 && h <= 8000)) return { ok: false, error: 'width / height 必须在 1 到 8000 之间。' };
      const bg = p.background === 'white' || p.background === 'transparent' ? p.background : 'transparent';
      const name = String(p.name || ('未命名-' + state.nextDocNum)).slice(0, 80);
      state.nextDocNum++;
      const doc = makeEmptyDoc(name, w, h, bg);
      addDoc(doc);
      return Object.assign({ ok: true, document_id: doc.id, name: doc.name, width: doc.width, height: doc.height, background: bg }, aiDocState(doc));
    } catch (err) { return { ok: false, error: '无法新建文档：' + (err && err.message ? err.message : String(err)) }; }
  }

  function mcpCloseDocument(documentId) {
    const target = documentId ? String(documentId) : state.activeDocId;
    if (!target) return { ok: false, error: '没有打开的文档。' };
    if (!state.docs.some((d) => d.id === target)) return { ok: false, error: '找不到 document_id：' + target };
    closeDoc(target);
    return { ok: true, closed_document_id: target, documents: state.docs.length, active_document_id: state.activeDocId || null };
  }

  function mcpSerializeActiveProject() {
    const doc = activeDoc();
    if (!doc) return { ok: false, error: '没有打开的文档。' };
    try { return { ok: true, json: serializeProject(doc), width: doc.width, height: doc.height, name: doc.name }; }
    catch (err) { return { ok: false, error: '无法序列化当前文档：' + (err && err.message ? err.message : String(err)) }; }
  }

  function mcpNoteProjectSaved(payload) {
    const doc = activeDoc();
    if (!doc) return { ok: false, error: '没有打开的文档。' };
    if (payload && payload.path) doc.filePath = String(payload.path);
    doc.savedEntry = doc.history[doc.historyIndex].snapshot;
    doc.metaDirty = false;
    doc.dirty = false;
    renderTabs();
    scheduleAutosave();
    return { ok: true, file_path: doc.filePath };
  }

  async function mcpOpenPsdDocument(payload) {
    try {
      const p = payload || {};
      const w = Math.round(Number(p.width)), h = Math.round(Number(p.height));
      if (!(w > 0 && h > 0 && w <= 8000 && h <= 8000)) return { ok: false, error: 'PSD 尺寸无效：' + w + '×' + h };
      const layers = [];
      for (const raw of (Array.isArray(p.layers) ? p.layers : [])) {
        const canvas = PS.createCanvas(w, h);
        if (raw && raw.dataUrl) {
          try { const img = await loadImage(raw.dataUrl); canvas.getContext('2d').drawImage(img, 0, 0, w, h); } catch (_) { /* keep transparent layer */ }
        }
        layers.push(createLayer({
          name: (raw && raw.name) || '图层',
          type: 'raster',
          visible: !(raw && raw.visible === false),
          opacity: raw && raw.opacity != null ? clamp(Number(raw.opacity) || 0, 0, 100) : 100,
          blendMode: (raw && raw.blendMode) || 'normal',
          canvas
        }));
      }
      if (!layers.length) layers.push(createLayer({ name: '背景', type: 'raster', canvas: PS.createCanvas(w, h) }));
      const name = String(p.fileName || p.name || 'PSD').replace(/\.psd$/i, '') || 'PSD';
      const doc = makeDocShell(name, w, h, p.resolution || 72);
      doc.layers = layers;
      doc.activeLayerId = layers[layers.length - 1].id;
      doc.filePath = p.filePath || null;
      doc.psdStructure = Array.isArray(p.structure) ? p.structure : null;
      doc.psdFidelityReport = p.fidelityReport || null;
      resetHistory(doc, '打开 PSD');
      addDoc(doc);
      showToast('已导入 PSD“' + name + '” · ' + w + ' × ' + h + ' px · ' + layers.length + ' 个图层');
      return Object.assign({
        ok: true,
        document_id: doc.id,
        imported_psd: true,
        structure_preserved: Boolean(doc.psdStructure),
        fidelity_report: doc.psdFidelityReport
      }, aiDocState(doc));
    } catch (err) { return { ok: false, error: '无法导入 PSD：' + (err && err.message ? err.message : String(err)) }; }
  }

  function mcpExportPsdPayload() {
    const doc = activeDoc();
    if (!doc) return { ok: false, error: '没有打开的文档。' };
    const layers = [];
    let skipped = 0;
    for (const layer of doc.layers) {
      if (layer.type === 'adjustment') { skipped++; continue; }
      let src = layer.canvas;
      try { if (layer.mask && src) src = applyLayerMask(src, layer.mask); } catch (_) { /* ignore mask error */ }
      if (!src) continue;
      layers.push({ name: layer.name, visible: layer.visible, opacity: Math.round(layer.opacity), blendMode: layer.blendMode, dataUrl: src.toDataURL('image/png') });
    }
    if (!layers.length) return { ok: false, error: '没有可导出的图层。' };
    const warnings = [];
    if (skipped) warnings.push('已跳过 ' + skipped + ' 个调整图层（PSD 导出不包含调整图层）');
    const preserveStructure = Boolean(doc.psdStructure && !doc.dirty);
    if (doc.psdStructure && doc.dirty) {
      warnings.push('文档已在 PhotoStudio 中编辑，保真结构无法同步；本次将按当前可见像素展平导出。');
    }
    return {
      ok: true,
      width: doc.width,
      height: doc.height,
      resolution: doc.resolution || 300,
      layers,
      warnings,
      preserveStructure,
      structure: preserveStructure ? doc.psdStructure : null,
      fidelityReport: doc.psdFidelityReport
    };
  }

  window.PhotoStudioMcp = {
    listTools: mcpToolDefs,
    call: mcpCall,
    resetWorkspace: mcpResetWorkspace,
    openImage: mcpOpenImage,
    openProjectData: mcpOpenProjectData,
    exportData: mcpExportData,
    preview: mcpPreview,
    newDocument: mcpNewDocument,
    closeDocument: mcpCloseDocument,
    serializeActiveProject: mcpSerializeActiveProject,
    noteProjectSaved: mcpNoteProjectSaved,
    openPsdDocument: mcpOpenPsdDocument,
    exportPsdPayload: mcpExportPsdPayload,
    bestPhotoAnalyze: bestPhotoAnalyzeItem,
    bestPhotoRank: bestPhotoRankEntries,
    exportEvidence: mcpExportEvidence
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
