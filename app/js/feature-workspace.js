/* PhotoStudio — 极简 / 全功能界面风格切换（1.3.0）。
 *
 * 独立的渲染层模块：不发起网络请求，不改变现有 mode-ai / mode-pro 工作区语义，
 * 只控制版面密度和 AI 面板的呈现。
 *
 * 极简（minimal）：隐藏专业工具栏 / 选项栏 / 面板 / 状态栏，保留顶栏最少入口
 * （打开、新建、导出、撤销、重做、界面风格切换）、文档标签、画布与常驻 AI 对话栏；
 * 另提供一排「本地快速调整」快捷指令（走本地规则，离线可用，不依赖 Magpie）。
 * 全功能（full）：现有完整编辑器界面，保持不变。
 *
 * 选择保存在 localStorage（photostudio.layoutStyle），默认 full。
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'photostudio.layoutStyle';
  const STYLES = new Set(['minimal', 'full']);
  const PROMPTS = [
    '把背景换成干净的白色',
    '让照片更亮、更通透',
    '帮我抠掉背景',
    '做成自然一点的胶片风',
    '裁剪成 1:1 并导出'
  ];
  const LOCAL_PROMPTS = ['更亮', '更暗', '更多对比', '黑白', '暖色', '锐化', '反相', '撤销'];
  const MINIMAL_ACTIONS = [
    { command: 'open-image', icon: 'i-folder', label: '打开', testid: 'minimal-open', title: '打开图片或 .pstudio 项目 (⌘O)' },
    { command: 'new-document', icon: 'i-plus', label: '新建', testid: 'minimal-new', title: '新建文档 (⌘N)' },
    { command: 'export-png', icon: 'i-export', label: '导出', testid: 'minimal-export', title: '导出 PNG (⇧⌘E)' },
    { command: 'undo', icon: 'i-undo', label: '撤销', testid: 'minimal-undo', title: '撤销 (⌘Z)' },
    { command: 'redo', icon: 'i-redo', label: '重做', testid: 'minimal-redo', title: '重做 (⇧⌘Z)' }
  ];

  let initialized = false;
  let currentStyle = 'full';
  let minimalAiSnapshot = null;

  function $(id) { return document.getElementById(id); }
  function getDebug() { return window.PhotoStudioDebug || null; }

  function readStoredStyle() {
    try {
      const value = window.localStorage.getItem(STORAGE_KEY);
      return STYLES.has(value) ? value : 'full';
    } catch (_) {
      return 'full';
    }
  }

  function storeStyle(style) {
    try { window.localStorage.setItem(STORAGE_KEY, style); } catch (_) { /* localStorage may be unavailable */ }
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }
  function escapeAttr(value) { return escapeHtml(value); }

  function ensureStyleSheet() {
    if ($('workspace-mode-style')) return;
    const style = document.createElement('style');
    style.id = 'workspace-mode-style';
    style.textContent = `
      .layout-switch {
        display: inline-flex; align-items: center; gap: 2px; height: 24px;
        padding: 2px; border: 1px solid #484848; border-radius: 7px;
        background: #202020; white-space: nowrap;
      }
      .layout-switch-btn {
        height: 18px; padding: 0 8px; border: 0; border-radius: 5px;
        background: transparent; color: #a9a9a9; font-size: 10.5px;
      }
      .layout-switch-btn:hover { color: #fff; background: #383838; }
      .layout-switch-btn[aria-pressed="true"] {
        color: #fff; background: #345a86; box-shadow: inset 0 0 0 1px rgba(120, 180, 255, .35);
      }
      /* 紧凑宽度（≤1180，menubar 被隐藏）时，全功能模式在文档标签栏右侧显示切换入口 */
      .compact-layout-switch { display: none; margin: 0 6px 0 2px; flex: 0 0 auto; height: 20px; padding: 1px; }
      .compact-layout-switch .layout-switch-btn { height: 16px; padding: 0 6px; font-size: 10px; }
      @media (max-width: 1180px) {
        #app.layout-full .compact-layout-switch { display: inline-flex; }
      }

      /* 极简模式顶栏的最少操作 */
      #minimal-actions { display: none; align-items: center; gap: 4px; margin-left: 6px; flex: 0 0 auto; }
      #app.layout-minimal #minimal-actions { display: flex; }
      .minimal-action-btn {
        height: 26px; padding: 0 8px; display: inline-flex; align-items: center; gap: 4px;
        border: 1px solid #464646; border-radius: 6px; background: #333333; color: #e6e6e6;
        font-size: 11px; white-space: nowrap;
      }
      .minimal-action-btn .icon { width: 13px; height: 13px; }
      .minimal-action-btn:hover { background: #454545; color: #fff; border-color: #5d5d5d; }

      #minimal-guide {
        flex: 0 0 auto; margin: 10px 10px 0; padding: 11px 12px 10px;
        max-height: min(280px, 27vh); overflow-y: auto;
        border: 1px solid #3d4c5e; border-radius: 10px;
        background: linear-gradient(145deg, rgba(49, 78, 112, .34), rgba(30, 30, 30, .72));
        color: #d9e5f2;
      }
      .minimal-guide-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
      .minimal-kicker {
        flex: 0 0 auto; padding: 2px 6px; border-radius: 8px;
        background: rgba(86, 154, 239, .2); color: #9fc9ff; font-size: 9px;
      }
      .minimal-guide-head strong { flex: 1 1 auto; min-width: 0; font-size: 12px; color: #f3f7fc; }
      .minimal-guide-toggle {
        flex: 0 0 auto; height: 21px; padding: 0 7px; border: 1px solid #465468;
        border-radius: 6px; background: rgba(20, 24, 30, .45); color: #a9c2dc;
        font-size: 9.5px; white-space: nowrap;
      }
      .minimal-guide-toggle:hover { border-color: #6fa9ee; color: #fff; }
      #minimal-guide.collapsed { max-height: none; overflow: visible; padding-bottom: 9px; }
      #minimal-guide.collapsed .minimal-guide-head { margin-bottom: 0; }
      .minimal-steps {
        display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 5px; margin: 0 0 9px; padding: 0; list-style: none;
      }
      .minimal-steps li {
        min-width: 0; padding: 6px 7px; border: 1px solid rgba(150, 180, 215, .16);
        border-radius: 6px; background: rgba(15, 15, 15, .25);
        color: #b9c7d7; font-size: 10px; line-height: 1.35;
      }
      .minimal-steps b { display: block; color: #8fc1ff; font-size: 11px; margin-bottom: 2px; }
      .minimal-guide-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
      .minimal-guide-actions .btn { height: 25px; padding: 0 9px; font-size: 10.5px; }
      .minimal-guide-chips { display: flex; flex-wrap: wrap; gap: 5px; }
      .minimal-prompt-chip {
        height: 24px; max-width: 100%; padding: 0 8px; border: 1px solid #465468;
        border-radius: 12px; background: rgba(20, 24, 30, .5); color: #c9d7e8;
        font-size: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .minimal-prompt-chip:hover { border-color: #6fa9ee; background: rgba(54, 92, 138, .45); color: #fff; }
      .minimal-local-block { margin-top: 9px; padding-top: 8px; border-top: 1px dashed rgba(150, 180, 215, .18); }
      .minimal-local-label { display: block; margin-bottom: 5px; color: #8fa3b7; font-size: 9.5px; }
      .minimal-local-chip {
        height: 23px; padding: 0 8px; border: 1px solid #3d5a49; border-radius: 12px;
        background: rgba(24, 44, 34, .55); color: #bfe3cf; font-size: 10px; white-space: nowrap;
      }
      .minimal-local-chip:hover { border-color: #5fbd8a; background: rgba(38, 78, 57, .7); color: #fff; }
      .minimal-guide-note { margin: 8px 0 0; color: #8798aa; font-size: 9.5px; line-height: 1.45; }

      /* 极简模式：隐藏专业控件，保留顶栏、文档标签、画布与 AI 对话栏 */
      #app.layout-minimal #main-menu,
      #app.layout-minimal #optionsbar,
      #app.layout-minimal #toolbar,
      #app.layout-minimal #quick-actions,
      #app.layout-minimal #right-tabs,
      #app.layout-minimal #compact-rail,
      #app.layout-minimal #panel-stack,
      #app.layout-minimal #statusbar,
      #app.layout-minimal #ai-close,
      #app.layout-minimal #ai-expand,
      #app.layout-minimal .ai-empty,
      #app.layout-minimal .compact-layout-switch {
        display: none !important;
      }
      /* 极简模式顶栏：紧凑宽度（≤1180）下 compact 媒体规则原本隐藏 menubar，这里必须恢复，
         否则 1040 宽度下没有「全功能」切换入口。 */
      #app.layout-minimal #menubar {
        display: flex !important;
        height: 36px; flex-basis: 36px; padding: 0 12px;
        background: linear-gradient(#252525, #1f1f1f);
      }
      #app.layout-minimal #menubar .brand { margin-right: 2px; }
      #app.layout-minimal .menubar-right { margin-left: auto; }
      /* 极简模式用 minimal-actions 取代原来的顶栏操作按钮（打开/保存/选最佳/教程/接入 MCP/导出） */
      #app.layout-minimal .menubar-right > .top-action { display: none !important; }
      #app.layout-minimal #workspace { display: flex; }
      #app.layout-minimal #stage-area { flex: 1 1 auto; min-width: 0; }
      #app.layout-minimal #doc-tabs { height: 28px; flex-basis: 28px; }
      #app.layout-minimal #right-panel {
        display: flex; flex-direction: column;
        flex: 0 0 clamp(320px, 42vw, 480px);
        width: clamp(320px, 42vw, 480px); min-width: 320px;
        border-left: 1px solid #111; background: #202020;
      }
      /* 覆盖 compact 媒体查询里把 AI 面板改成抽屉/绝对定位的规则（1040 宽度也要常驻显示） */
      #app.layout-minimal #ai-panel {
        display: flex !important; flex: 1 1 auto; min-width: 0;
        position: relative !important; inset: auto !important;
        width: auto !important; max-width: none !important;
        transform: none !important; opacity: 1 !important;
        visibility: visible !important; pointer-events: auto !important;
        box-shadow: none !important; border-left: 0 !important; z-index: auto !important;
      }
      #app.layout-minimal .ai-head { background: #242424; }
      #app.layout-minimal .ai-chat-log { min-height: 96px; padding: 12px 14px 10px; }
      #app.layout-minimal .ai-composer { padding: 10px 12px 9px; }
      @media (max-height: 660px) {
        #minimal-guide { max-height: 132px; padding: 9px 10px; }
        .minimal-steps, .minimal-guide-note { display: none; }
        .minimal-guide-head { margin-bottom: 6px; }
        .minimal-guide-actions { margin-bottom: 6px; }
        .minimal-local-block { margin-top: 6px; padding-top: 6px; }
      }
      @media (max-width: 900px) {
        #app.layout-minimal #right-panel {
          flex-basis: 42%; width: 42%; min-width: 300px;
        }
        .minimal-steps { grid-template-columns: 1fr; }
      }
    `;
    document.head.appendChild(style);
  }

  function makeSwitchButtons(prefix) {
    const p = prefix || '';
    return '<button type="button" class="layout-switch-btn" data-layout-style="minimal" data-testid="layout-minimal-btn' + p + '" aria-pressed="false" title="极简版面：只保留画布和 AI 自然语言对话">极简</button>' +
      '<button type="button" class="layout-switch-btn" data-layout-style="full" data-testid="layout-full-btn' + p + '" aria-pressed="true" title="全功能界面：显示所有工具、面板和菜单">全功能</button>';
  }

  function ensureSwitch() {
    let el = $('layout-switch');
    if (!el) {
      const host = document.querySelector('#menubar .menubar-right');
      if (host) {
        el = document.createElement('div');
        el.id = 'layout-switch';
        el.className = 'layout-switch';
        el.setAttribute('role', 'group');
        el.setAttribute('aria-label', '界面风格');
        el.setAttribute('data-testid', 'layout-switch');
        el.innerHTML = makeSwitchButtons('');
        const offline = host.querySelector('.offline-badge');
        if (offline) host.insertBefore(el, offline);
        else host.appendChild(el);
      }
    }
    // 紧凑宽度下 menubar 隐藏，全功能模式在文档标签栏右侧再放一个切换入口
    if (!$('layout-switch-compact')) {
      const tabs = $('doc-tabs');
      if (tabs) {
        const compact = document.createElement('div');
        compact.id = 'layout-switch-compact';
        compact.className = 'layout-switch compact-layout-switch';
        compact.setAttribute('role', 'group');
        compact.setAttribute('aria-label', '界面风格');
        compact.setAttribute('data-testid', 'layout-switch-compact');
        compact.innerHTML = makeSwitchButtons('-compact');
        const meta = tabs.querySelector('.tabs-meta');
        if (meta) tabs.insertBefore(compact, meta);
        else tabs.appendChild(compact);
      }
    }
    return el;
  }

  function ensureMinimalActions() {
    let el = $('minimal-actions');
    if (el) return el;
    const menubar = $('menubar');
    if (!menubar) return null;
    el = document.createElement('div');
    el.id = 'minimal-actions';
    el.setAttribute('role', 'toolbar');
    el.setAttribute('aria-label', '极简模式操作');
    el.setAttribute('data-testid', 'minimal-actions');
    el.innerHTML = MINIMAL_ACTIONS.map((a) =>
      '<button type="button" class="minimal-action-btn" data-command="' + a.command + '" data-testid="' + a.testid + '" aria-label="' + escapeAttr(a.label) + '" title="' + escapeAttr(a.title) + '">' +
      '<svg class="icon" aria-hidden="true"><use href="#' + a.icon + '"></use></svg><span>' + escapeHtml(a.label) + '</span></button>'
    ).join('');
    const brand = menubar.querySelector('.brand');
    if (brand && brand.nextSibling) menubar.insertBefore(el, brand.nextSibling);
    else menubar.appendChild(el);
    return el;
  }

  function ensureGuide() {
    let el = $('minimal-guide');
    if (el) return el;
    const panel = $('ai-panel');
    if (!panel) return null;
    const log = $('ai-chat-log');
    el = document.createElement('section');
    el.id = 'minimal-guide';
    el.className = 'minimal-guide';
    el.setAttribute('data-testid', 'minimal-guide');
    el.setAttribute('aria-label', '极简模式新手引导');
    el.hidden = true;
    el.innerHTML =
      '<div class="minimal-guide-head">' +
        '<span class="minimal-kicker">极简模式</span>' +
        '<strong>打开照片，直接告诉 AI 你想怎么改</strong>' +
        '<button type="button" class="minimal-guide-toggle" data-minimal-guide-toggle aria-expanded="true" aria-controls="minimal-guide-body">收起</button>' +
      '</div>' +
      '<div id="minimal-guide-body" class="minimal-guide-body">' +
        '<ol class="minimal-steps">' +
          '<li><b>1</b>打开一张照片</li>' +
          '<li><b>2</b>用一句话描述需求</li>' +
          '<li><b>3</b>满意后导出</li>' +
        '</ol>' +
        '<div class="minimal-guide-actions">' +
          '<button type="button" class="btn primary small" data-command="open-image">打开照片</button>' +
          '<button type="button" class="btn ghost small" data-command="smart-text-dialog" data-testid="minimal-smart-text" title="本地 OCR 识别文字，填新文字后自动匹配字体样式与版式替换">改字</button>' +
          '<button type="button" class="btn ghost small" data-command="tutorials-dialog" data-testid="minimal-tutorials">看摄影教程</button>' +
          '<button type="button" class="btn ghost small" data-command="export-png">导出 PNG</button>' +
        '</div>' +
        '<div class="minimal-guide-chips" aria-label="常用自然语言指令">' +
          PROMPTS.map((text) => '<button type="button" class="minimal-prompt-chip" data-minimal-prompt="' + escapeAttr(text) + '">' + escapeHtml(text) + '</button>').join('') +
        '</div>' +
        '<div class="minimal-local-block">' +
          '<span class="minimal-local-label">本地快速调整（离线可用，不经过 AI）</span>' +
          '<div class="minimal-guide-chips" aria-label="本地快捷调整">' +
            LOCAL_PROMPTS.map((text) => '<button type="button" class="minimal-local-chip" data-local-prompt="' + escapeAttr(text) + '">' + escapeHtml(text) + '</button>').join('') +
          '</div>' +
        '</div>' +
        '<p class="minimal-guide-note">AI 对话经本机 Magpie 网关工作（离线时请用上面的本地快速调整）；随时可以切回“全功能”使用完整面板。</p>' +
      '</div>';
    if (log) panel.insertBefore(el, log);
    else panel.appendChild(el);
    return el;
  }

  function updateSwitch() {
    document.querySelectorAll('.layout-switch-btn').forEach((button) => {
      const active = button.dataset.layoutStyle === currentStyle;
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('active', active);
    });
  }

  function setGuideCollapsed(guide, collapsed) {
    if (!guide) return;
    const body = guide.querySelector('#minimal-guide-body');
    const toggle = guide.querySelector('[data-minimal-guide-toggle]');
    guide.classList.toggle('collapsed', Boolean(collapsed));
    if (body) body.hidden = Boolean(collapsed);
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(!collapsed));
      toggle.textContent = collapsed ? '展开' : '收起';
    }
  }

  function observeGuideMessages() {
    const log = $('ai-chat-log');
    if (!log || log.dataset.minimalGuideObserved) return;
    log.dataset.minimalGuideObserved = '1';
    const collapseIfConversationStarted = () => {
      const guide = $('minimal-guide');
      if (guide && guide.dataset.userExpanded !== '1' && log.querySelector('[data-testid="ai-message-user"]')) setGuideCollapsed(guide, true);
    };
    new MutationObserver(collapseIfConversationStarted).observe(log, { childList: true, subtree: true });
    collapseIfConversationStarted();
  }

  function applyMinimalBehavior(style) {
    const debug = getDebug();
    const ai = debug && debug.ai;
    if (style === 'minimal') {
      if (ai && ai.state && !minimalAiSnapshot) {
        minimalAiSnapshot = { open: Boolean(ai.state.open), expanded: Boolean(ai.state.expanded) };
      }
      if (ai && ai.state && !ai.state.open && typeof ai.openPanel === 'function') ai.openPanel(true);
      if (ai && typeof ai.setExpanded === 'function') ai.setExpanded(false);
    } else if (minimalAiSnapshot) {
      const previous = minimalAiSnapshot;
      minimalAiSnapshot = null;
      if (previous.open) {
        if (ai && ai.state && !ai.state.open && typeof ai.openPanel === 'function') ai.openPanel(true);
        if (ai && typeof ai.setExpanded === 'function') ai.setExpanded(previous.expanded);
      } else if (ai && ai.state && ai.state.open && typeof ai.openPanel === 'function') {
        ai.openPanel(false);
      }
    }
  }

  function applyStyle(style, announce) {
    currentStyle = STYLES.has(style) ? style : 'full';
    const app = $('app');
    if (app) {
      app.classList.toggle('layout-minimal', currentStyle === 'minimal');
      app.classList.toggle('layout-full', currentStyle === 'full');
      app.dataset.layoutStyle = currentStyle;
    }
    document.documentElement.dataset.layoutStyle = currentStyle;
    ensureMinimalActions();
    const guide = ensureGuide();
    if (guide) guide.hidden = currentStyle !== 'minimal';
    updateSwitch();
    applyMinimalBehavior(currentStyle);
    if (announce) {
      const debug = getDebug();
      if (debug && typeof debug.showToast === 'function') {
        debug.showToast(
          currentStyle === 'minimal'
            ? '已切换到极简界面：打开照片后，直接用自然语言告诉 AI 想怎么改。'
            : '已切换到全功能界面：工具、面板和菜单全部可用。',
          'info'
        );
      }
    }
    return currentStyle;
  }

  function setStyle(style) {
    const next = STYLES.has(style) ? style : 'full';
    storeStyle(next);
    return applyStyle(next, true);
  }

  function bindSwitch(switchEl) {
    if (!switchEl || switchEl.dataset.bound) return;
    switchEl.dataset.bound = '1';
    switchEl.addEventListener('click', (event) => {
      const button = event.target.closest('[data-layout-style]');
      if (button) setStyle(button.dataset.layoutStyle);
    });
  }

  function bind() {
    bindSwitch(ensureSwitch());
    bindSwitch($('layout-switch-compact'));
    ensureMinimalActions();
    const guide = ensureGuide();
    observeGuideMessages();
    if (guide && !guide.dataset.bound) {
      guide.dataset.bound = '1';
      guide.addEventListener('click', (event) => {
        const toggle = event.target.closest('[data-minimal-guide-toggle]');
        if (toggle) {
          const collapse = toggle.getAttribute('aria-expanded') === 'true';
          if (collapse) delete guide.dataset.userExpanded;
          else guide.dataset.userExpanded = '1';
          setGuideCollapsed(guide, collapse);
          return;
        }
        const chip = event.target.closest('[data-minimal-prompt]');
        if (chip) {
          const input = $('ai-input');
          if (!input) return;
          input.value = chip.dataset.minimalPrompt || '';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.focus();
          const send = $('ai-send');
          if (send) send.title = '发送 (Enter)';
          return;
        }
        const local = event.target.closest('[data-local-prompt]');
        if (local) {
          const debug = getDebug();
          const text = local.dataset.localPrompt || '';
          if (debug && typeof debug.applyPrompt === 'function') debug.applyPrompt(text);
        }
      });
    }
  }

  function init() {
    if (initialized) return;
    initialized = true;
    ensureStyleSheet();
    bind();
    currentStyle = readStoredStyle();
    applyStyle(currentStyle, false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.PhotoStudioWorkspaceUI = {
    getStyle: () => currentStyle,
    setStyle,
    openMinimal: () => setStyle('minimal'),
    openFull: () => setStyle('full'),
    applyStoredStyle: () => applyStyle(readStoredStyle(), false),
    init
  };
})();
