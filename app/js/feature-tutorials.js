/* PhotoStudio — 内置摄影教程阅读器。
 *
 * 依赖：app/tutorials.js（window.PhotoStudioTutorials）与 js/app.js（PhotoStudioDebug）。
 * 教程内容完全随应用离线提供，不在应用内发起网络请求，也不打开外部页面。
 */
(function () {
  'use strict';

  const D = window.PhotoStudioDebug;
  const T = window.PhotoStudioTutorials;
  if (!D || !T || !Array.isArray(T.tutorials)) return;

  const esc = D.esc || ((value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch])));
  const STORAGE_KEY = 'photostudio.tutorial.last';
  const state = { category: 'all', selectedId: null, query: '', returnFocus: null };
  const els = {};
  const haystacks = new Map();

  function $(id) { return document.getElementById(id); }

  function categoryName(id) {
    const category = (T.categories || []).find((item) => item.id === id);
    return category ? category.name : id;
  }

  function normalizeText(value) {
    return String(value == null ? '' : value).normalize('NFKC').toLowerCase();
  }

  function normalizeQuery(value) {
    return String(value == null ? '' : value).normalize('NFKC').trim();
  }

  function tutorialById(id) {
    return T.tutorials.find((item) => item.id === id) || null;
  }

  function haystack(item) {
    let text = haystacks.get(item.id);
    if (text) return text;
    const parts = [item.title, item.summary, item.level, categoryName(item.category)];
    (item.objectives || []).forEach((value) => parts.push(value));
    (item.sections || []).forEach((section) => {
      parts.push(section.heading);
      (section.paragraphs || []).forEach((value) => parts.push(value));
      (section.keyPoints || []).forEach((value) => parts.push(value));
    });
    if (typeof item.practice === 'string') parts.push(item.practice);
    else if (item.practice) {
      parts.push(item.practice.title || '');
      (item.practice.steps || []).forEach((value) => parts.push(value));
      (item.practice.checklist || []).forEach((value) => parts.push(value));
    }
    (item.references || []).forEach((reference) => {
      parts.push(reference.name || '', reference.title || '');
    });
    text = normalizeText(parts.join(' '));
    haystacks.set(item.id, text);
    return text;
  }

  function searchTerms() {
    return normalizeText(state.query).split(/\s+/).filter(Boolean);
  }

  function searching() { return searchTerms().length > 0; }

  function matchesQuery(item) {
    const terms = searchTerms();
    if (!terms.length) return true;
    const text = haystack(item);
    return terms.every((term) => text.includes(term));
  }

  function filteredTutorials() {
    return T.tutorials.filter((item) =>
      (state.category === 'all' || item.category === state.category) && matchesQuery(item)
    );
  }

  function ensureSelected() {
    const list = filteredTutorials();
    if (!list.length) return null;
    if (!list.some((item) => item.id === state.selectedId)) {
      state.selectedId = list[0].id;
    }
    return tutorialById(state.selectedId);
  }

  function renderCategories() {
    if (!els.categories) return;
    const categories = [{ id: 'all', name: '全部教程' }].concat(T.categories || []);
    const queryMatches = searching() ? T.tutorials.filter(matchesQuery) : T.tutorials;
    els.categories.innerHTML = categories.map((category) => {
      const active = category.id === state.category;
      const count = category.id === 'all'
        ? queryMatches.length
        : queryMatches.filter((item) => item.category === category.id).length;
      return `<button type="button" class="tutorial-cat${active ? ' active' : ''}" aria-pressed="${active}" data-tutorial-cat="${esc(category.id)}"><span>${esc(category.name)}</span><small>${count}</small></button>`;
    }).join('');
  }

  function renderList() {
    if (!els.list) return;
    const list = filteredTutorials();
    if (!list.length) {
      const message = state.query
        ? `没有找到与“${esc(state.query)}”匹配的教程。`
        : '这个分类下暂时没有教程。';
      els.list.innerHTML = `<div class="tutorial-empty">${message}</div>`;
      return;
    }
    els.list.innerHTML = list.map((item) => {
      const active = item.id === state.selectedId;
      return `<button type="button" class="tutorial-item${active ? ' active' : ''}"${active ? ' aria-current="true"' : ''} data-tutorial-id="${esc(item.id)}">
        <span class="tutorial-item-top"><span class="tutorial-item-title">${esc(item.title)}</span><span class="tutorial-level">${esc(item.level || '入门')}</span></span>
        <span class="tutorial-item-meta">${esc(categoryName(item.category))} · ${esc(item.minutes || 5)} 分钟</span>
        <span class="tutorial-item-summary">${esc(item.summary || '')}</span>
      </button>`;
    }).join('');
  }

  function renderParagraphs(paragraphs) {
    if (!Array.isArray(paragraphs)) return '';
    return paragraphs.map((paragraph) => `<p>${esc(paragraph)}</p>`).join('');
  }

  function renderPractice(practice) {
    if (!practice) return '';
    if (typeof practice === 'string') {
      return `<section class="tutorial-practice"><h3>动手练习</h3><p>${esc(practice)}</p></section>`;
    }
    const steps = Array.isArray(practice.steps) && practice.steps.length
      ? `<ol class="tutorial-practice-steps">${practice.steps.map((step) => `<li>${esc(step)}</li>`).join('')}</ol>`
      : '';
    const checklist = Array.isArray(practice.checklist) && practice.checklist.length
      ? `<div class="tutorial-checklist"><span>完成检查</span><ul>${practice.checklist.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></div>`
      : '';
    return `<section class="tutorial-practice">
      <h3>动手练习${practice.title ? ` · ${esc(practice.title)}` : ''}</h3>
      ${steps}
      ${checklist}
    </section>`;
  }

  function renderArticle(tutorial) {
    if (!els.content) return;
    if (!tutorial) {
      const message = state.query
        ? '当前分类没有匹配的教程。可以换个关键词，或选择“全部教程”。'
        : '请选择左侧教程。';
      els.content.removeAttribute('aria-labelledby');
      els.content.setAttribute('aria-label', '教程搜索结果');
      els.content.innerHTML = `<div class="tutorial-empty">${esc(message)}</div>`;
      return;
    }
    els.content.removeAttribute('aria-label');
    els.content.setAttribute('aria-labelledby', 'tutorial-current-title');
    const sections = (tutorial.sections || []).map((section, index) => `
      <section class="tutorial-section">
        <h3><span>${String(index + 1).padStart(2, '0')}</span>${esc(section.heading)}</h3>
        ${renderParagraphs(section.paragraphs)}
        ${Array.isArray(section.keyPoints) && section.keyPoints.length ? `<ul class="tutorial-keypoints">${section.keyPoints.map((point) => `<li>${esc(point)}</li>`).join('')}</ul>` : ''}
      </section>`).join('');
    const references = (tutorial.references || []).map((reference) => `
      <li><strong>${esc(reference.name)}</strong> — ${esc(reference.title || '')}<span class="tutorial-source-url">${esc(reference.url || '')}</span></li>`).join('');
    els.content.innerHTML = `
      <header class="tutorial-article-head">
        <div class="tutorial-kicker">${esc(categoryName(tutorial.category))} · ${esc(tutorial.level || '入门')} · ${esc(tutorial.minutes || 5)} 分钟</div>
        <h2 id="tutorial-current-title">${esc(tutorial.title)}</h2>
        <p class="tutorial-lead">${esc(tutorial.summary || '')}</p>
        ${Array.isArray(tutorial.objectives) && tutorial.objectives.length ? `<div class="tutorial-objectives"><span>读完你会</span><ul>${tutorial.objectives.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></div>` : ''}
      </header>
      ${sections}
      ${renderPractice(tutorial.practice)}
      ${references ? `<section class="tutorial-references"><h3>参考资料</h3><p class="tutorial-ref-note">正文为 PhotoStudio 原创整理；以下仅列出可核对的权威来源，阅读时无需跳转。</p><ul>${references}</ul></section>` : ''}`;
    els.content.scrollTop = 0;
  }

  function render() {
    const selected = ensureSelected();
    renderCategories();
    renderList();
    renderArticle(selected);
    if (els.status) {
      if (searching()) {
        const count = filteredTutorials().length;
        els.status.textContent = `搜索“${state.query}”：找到 ${count} 篇教程`;
      } else {
        els.status.textContent = selected ? `正在阅读：${selected.title}` : '';
      }
    }
  }

  function selectTutorial(id, persist = true) {
    const tutorial = tutorialById(id);
    if (!tutorial) return;
    state.selectedId = tutorial.id;
    if (persist) {
      try { localStorage.setItem(STORAGE_KEY, tutorial.id); } catch (_) { /* best effort */ }
    }
    render();
    focusSelectedTutorial();
  }

  function focusSelectedTutorial() {
    const selected = els.list && els.list.querySelector('.tutorial-item.active');
    if (selected) selected.focus({ preventScroll: true });
  }

  function focusSelectedCategory() {
    const selected = els.categories && els.categories.querySelector('.tutorial-cat.active');
    if (selected) selected.focus({ preventScroll: true });
  }

  function focusableElements() {
    if (!els.dialog) return [];
    return Array.from(els.dialog.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((element) => element.getClientRects().length > 0 && !element.hidden);
  }

  function restoreFocus() {
    const target = state.returnFocus;
    state.returnFocus = null;
    if (target && target.isConnected && typeof target.focus === 'function') target.focus({ preventScroll: true });
  }

  function open(id) {
    if (!els.dialog) return;
    if (els.dialog.hidden) state.returnFocus = document.activeElement;
    let initial = id || state.selectedId;
    if (!initial) {
      try { initial = localStorage.getItem(STORAGE_KEY); } catch (_) { initial = null; }
    }
    const tutorial = tutorialById(initial) || T.tutorials[0];
    if (tutorial) {
      state.selectedId = tutorial.id;
      state.category = 'all';
    }
    state.query = '';
    if (els.search) els.search.value = '';
    D.openModal('dialog-tutorials');
    render();
    focusSelectedTutorial();
  }

  function close() {
    if (D.state && D.state.modal === 'dialog-tutorials') D.closeModal();
  }

  function init() {
    els.dialog = $('dialog-tutorials');
    els.categories = $('tutorials-cats');
    els.list = $('tutorials-list');
    els.content = $('tutorials-content');
    els.status = $('tutorials-status');
    els.search = $('tutorials-search');
    if (!els.dialog || !els.categories || !els.list || !els.content) return;
    if (els.search) {
      els.search.addEventListener('input', () => {
        state.query = normalizeQuery(els.search.value);
        render();
      });
      els.search.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (event.isComposing) {
          event.stopPropagation();
          return;
        }
        if (!state.query) return;
        event.preventDefault();
        event.stopPropagation();
        state.query = '';
        els.search.value = '';
        render();
      });
    }
    els.categories.addEventListener('click', (event) => {
      const button = event.target.closest('[data-tutorial-cat]');
      if (!button) return;
      state.category = button.dataset.tutorialCat || 'all';
      render();
      focusSelectedCategory();
    });
    els.list.addEventListener('click', (event) => {
      const button = event.target.closest('[data-tutorial-id]');
      if (!button) return;
      selectTutorial(button.dataset.tutorialId);
    });
    els.dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') return;
      const focusable = focusableElements();
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !els.dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
    const observer = new MutationObserver(() => {
      if (els.dialog.hidden && state.returnFocus) restoreFocus();
    });
    observer.observe(els.dialog, { attributes: true, attributeFilter: ['hidden'] });
    render();
  }

  window.PhotoStudioTutorialsUI = {
    open,
    close,
    select: selectTutorial,
    state: () => ({ ...state }),
    tutorials: T.tutorials,
    categories: T.categories || []
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
