/* PhotoStudio — 内置摄影教程阅读器。
 *
 * 依赖：app/tutorials.js（window.PhotoStudioTutorials）与 js/app.js（PhotoStudioDebug）。
 * 教程内容完全随应用离线提供，不在应用内发起网络请求，也不打开外部页面。
 */
(function () {
  'use strict';

  const D = window.PhotoStudioDebug;
  const T = window.PhotoStudioTutorials;
  const L = window.PhotoStudioLearningLoop || null;
  const QuickFix = window.PhotoStudioQuickFix || null;
  const BestPhoto = window.BestPhoto || null;
  if (!D || !T || !Array.isArray(T.tutorials)) return;

  const esc = D.esc || ((value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch])));
  const STORAGE_KEY = 'photostudio.tutorial.last';
  const state = { category: 'all', selectedId: null, query: '', returnFocus: null, learningResults: {} };
  const els = {};
  const haystacks = new Map();
  const learningStore = L ? L.createLearningStore({ storage: window.localStorage }) : null;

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

  function renderPractice(practice, tutorial) {
    if (!practice) return '';
    const assertions = tutorial && tutorial.evaluation && Array.isArray(tutorial.evaluation.assertions)
      ? tutorial.evaluation.assertions
      : [];
    const assertionHtml = assertions.length
      ? `<div class="tutorial-assertions" data-testid="tutorial-assertions"><span>本课验收断言</span><ul>${assertions.map((item) => `<li>${esc(item.message || item.label || item.type || '画面达标')}</li>`).join('')}</ul></div>`
      : '';
    if (typeof practice === 'string') {
      return `<section class="tutorial-practice"><h3>动手练习</h3><p>${esc(practice)}</p>${assertionHtml}</section>`;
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
      ${assertionHtml}
    </section>`;
  }

  function renderExample(tutorial) {
    const example = tutorial && tutorial.example;
    if (!example || !example.src) return '';
    return `<section class="tutorial-example" data-testid="tutorial-example">
      <div class="tutorial-example-head">
        <div><span>示例图</span><strong>${esc(example.caption || tutorial.title || '')}</strong></div>
        <button type="button" class="btn primary small" data-learning-action="try-example" data-testid="tutorial-try-example">试一试：打开示例图</button>
      </div>
      <figure>
        <img src="${esc(example.src)}" alt="${esc(example.alt || tutorial.title || '教程示例图')}" loading="lazy">
        <figcaption>${esc(example.caption || '')}</figcaption>
      </figure>
    </section>`;
  }

  function learningMetrics() {
    if (!BestPhoto || !D.activeDoc || !D.composeDoc) return null;
    const doc = D.activeDoc();
    if (!doc) return null;
    const composed = D.composeDoc(doc, doc.width, doc.height, { noPreview: true });
    const scale = Math.min(1, 256 / Math.max(doc.width, doc.height));
    const width = Math.max(1, Math.round(doc.width * scale));
    const height = Math.max(1, Math.round(doc.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(composed, 0, 0, width, height);
    const image = ctx.getImageData(0, 0, width, height);
    const analysis = BestPhoto.analyzeImageData(image);
    const meanLum = Number(analysis.metrics && analysis.metrics.meanLum);
    return {
      sharpness: analysis.scores.sharpness,
      composition: analysis.scores.composition,
      noise: analysis.scores.noise,
      exposureErrorStops: Number.isFinite(meanLum) && meanLum > 0 ? Math.log2(meanLum / 128) : 0,
      highlightClip: Number(analysis.metrics && analysis.metrics.overRatio) || 0,
      shadowClip: Number(analysis.metrics && analysis.metrics.underRatio) || 0,
      motionBlurProbability: 0,
      colorCast: Number(analysis.metrics && analysis.metrics.colorCast) || 0
    };
  }

  function renderLearningResult(tutorial) {
    const result = state.learningResults[tutorial.id];
    if (!result) return '';
    const a = result.assessment;
    const findings = (a.findings || []).map((finding, index) => {
      const automatic = QuickFix && typeof QuickFix.isAutomatic === 'function' && QuickFix.isAutomatic(finding);
      const disabled = result.fixBusy ? ' disabled' : '';
      return `<li>
        <div><strong>${esc(finding.message)}</strong><span>${esc(finding.nextAction || '')}</span></div>
        <div class="tutorial-finding-actions">
          ${automatic ? `<button type="button" class="btn primary small" data-learning-action="quick-fix" data-finding-index="${index}"${disabled}>${result.fixBusy ? '修复中…' : '一键修'}</button>` : '<span class="tutorial-manual-note">需换帧或人工处理</span>'}
        </div>
      </li>`;
    }).join('');
    const recipe = result.recipe ? `<details class="tutorial-recipe"><summary>查看练习配方</summary><pre>${esc(JSON.stringify(result.recipe, null, 2))}</pre><button type="button" class="btn small" data-learning-action="send-recipe">把配方交给 AI 审阅</button></details>` : '';
    const fix = result.fixResult;
    const comparison = fix && fix.ok ? `<div class="quick-fix-result" data-testid="quick-fix-result">
      <div class="quick-fix-head"><div><span>前后对比</span><strong>${esc(fix.title || '一键修')}</strong></div><span class="quick-fix-status${fix.resolved ? ' ok' : ''}">${fix.resolved ? '问题已缓解' : '已应用，仍需复核'}</span></div>
      <div class="quick-fix-pair">
        <figure><img src="${fix.before.dataUrl}" alt="修复前"><figcaption>修复前 · ${esc(fix.beforeScore)} 分</figcaption></figure>
        <figure><img src="${fix.after.dataUrl}" alt="修复后"><figcaption>修复后 · ${esc(fix.afterScore)} 分</figcaption></figure>
      </div>
      <p class="field-note">在独立副本上执行；原图未改动。变化像素 ${Math.round((fix.diff && fix.diff.changedRatio || 0) * 100)}%，平均亮度变化 ${esc(fix.diff && fix.diff.meanDelta || 0)}。</p>
      <div class="quick-fix-actions"><button type="button" class="btn primary small" data-learning-action="export-fix">导出修复图…</button><span class="quick-fix-path">${esc(fix.exportPath || '尚未导出')}</span></div>
    </div>` : '';
    return `<div class="tutorial-learning-result" data-testid="learning-result">
      <div class="tutorial-learning-score"><strong>${esc(a.score)} 分 · ${esc(a.grade)}</strong><span>${esc(a.summary || '')}</span></div>
      ${findings ? `<ul>${findings}</ul>` : '<p class="tutorial-learning-pass">当前画面没有触发明显问题。</p>'}
      <div class="tutorial-learning-actions">
        ${a.fixes && a.fixes.length ? '<button type="button" class="btn small" data-learning-action="create-recipe">生成练习配方</button>' : ''}
        ${recipe}
      </div>
      ${result.fixBusy ? '<p class="tutorial-fix-busy" role="status">正在副本上执行安全修复并生成对比…</p>' : ''}
      ${comparison}
    </div>`;
  }

  function renderLearningPanel(tutorial) {
    if (!L || !BestPhoto) return '';
    const progress = learningStore ? learningStore.get(tutorial.id) : null;
    const progressText = progress && progress.attempts && progress.attempts.length
      ? `已练习 ${progress.attempts.length} 次 · 最佳 ${progress.bestScore} 分`
      : '尚未评估';
    return `<section class="tutorial-learning" data-testid="tutorial-learning">
      <div class="tutorial-learning-head"><div><span>学—评—修</span><strong>用当前画布检查这节课</strong></div><button type="button" class="btn primary small" data-learning-action="assess">评估当前照片</button></div>
      <p>本机分析清晰度、曝光、构图与噪点，给出原因和可执行的修正配方；不会上传照片。</p>
      <div class="tutorial-learning-progress">${esc(progressText)}</div>
      ${renderLearningResult(tutorial)}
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
      ${renderExample(tutorial)}
      ${sections}
      ${renderPractice(tutorial.practice, tutorial)}
      ${renderLearningPanel(tutorial)}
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
    if (learningStore) learningStore.start(tutorial.id);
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

  function openExample(tutorial) {
    const example = tutorial && tutorial.example;
    if (!example || !example.src) return Promise.reject(new Error('这篇教程没有示例图。'));
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = async () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth || image.width;
          canvas.height = image.naturalHeight || image.height;
          canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
          close();
          await D.openImageDataUrl(canvas.toDataURL('image/png'), '教程示例-' + tutorial.id + '.png', null);
          resolve({ ok: true, tutorialId: tutorial.id, width: canvas.width, height: canvas.height });
        } catch (error) {
          reject(error);
        }
      };
      image.onerror = () => reject(new Error('无法读取本地教程示例图。'));
      image.src = example.src;
    });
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
    els.content.addEventListener('click', (event) => {
      const action = event.target.closest('[data-learning-action]');
      if (!action) return;
      const tutorial = tutorialById(state.selectedId);
      if (!tutorial) return;
      if (action.dataset.learningAction === 'try-example') {
        openExample(tutorial).then(() => {
          D.showToast('已打开本地教程示例图；可再次进入教程评估并一键修。');
        }).catch((error) => {
          D.showToast(error && error.message ? error.message : '无法打开示例图。', 'warn');
        });
        return;
      }
      if (action.dataset.learningAction === 'assess') {
        const metrics = learningMetrics();
        if (!metrics) {
          D.showToast('请先打开一张照片，再评估练习。', 'warn');
          return;
        }
        const assessment = L.assessSubmission(tutorial, { metrics });
        if (learningStore) learningStore.recordAttempt(tutorial.id, assessment);
        state.learningResults[tutorial.id] = { assessment, recipe: null };
        renderArticle(tutorial);
        return;
      }
      const current = state.learningResults[tutorial.id];
      if (!current) return;
      if (action.dataset.learningAction === 'create-recipe') {
        current.recipe = L.createPracticeRecipe(tutorial, current.assessment, {
          id: 'learn-fix-' + tutorial.id,
          assertions: tutorial.evaluation && Array.isArray(tutorial.evaluation.assertions)
            ? tutorial.evaluation.assertions.slice()
            : []
        });
        renderArticle(tutorial);
        return;
      }
      if (action.dataset.learningAction === 'quick-fix') {
        if (!QuickFix) {
          D.showToast('一键修模块未加载。', 'warn');
          return;
        }
        if (current.fixBusy) return;
        const finding = (current.assessment.findings || [])[Number(action.dataset.findingIndex)];
        if (!finding) return;
        current.fixBusy = true;
        renderArticle(tutorial);
        Promise.resolve(QuickFix.applyFinding(D, finding)).then((fixResult) => {
          current.fixBusy = false;
          current.fixResult = fixResult;
          if (state.selectedId === tutorial.id) renderArticle(tutorial);
          D.showToast(fixResult.ok ? '已在独立副本上完成修复并生成前后对比。' : (fixResult.error || '无法自动修复。'), fixResult.ok ? undefined : 'warn');
        }).catch((error) => {
          current.fixBusy = false;
          if (state.selectedId === tutorial.id) renderArticle(tutorial);
          D.showToast('一键修失败：' + (error && error.message ? error.message : String(error)), 'error');
        });
        return;
      }
      if (action.dataset.learningAction === 'export-fix' && current.fixResult && current.fixResult.ok) {
        if (!QuickFix) return;
        Promise.resolve(QuickFix.exportResult(current.fixResult)).then((exported) => {
          if (exported.ok) {
            current.fixResult.exportPath = exported.filePath;
            renderArticle(tutorial);
            D.showToast('已导出修复图：' + exported.name);
          } else if (!exported.canceled) {
            D.showToast('导出失败：' + (exported.error || '未知错误'), 'error');
          }
        }).catch((error) => D.showToast('导出失败：' + (error && error.message ? error.message : String(error)), 'error'));
        return;
      }
      if (action.dataset.learningAction === 'send-recipe' && current.recipe) {
        if (D.ai && typeof D.ai.openPanel === 'function') D.ai.openPanel();
        if (D.dom && D.dom.aiInput) {
          D.dom.aiInput.value = '请先审阅这份“学—评—修”练习配方，说明将改动哪些内容；确认后再在新副本上执行，不要覆盖原图：\n' + JSON.stringify(current.recipe, null, 2);
          D.dom.aiInput.dispatchEvent(new Event('input', { bubbles: true }));
          D.dom.aiInput.focus();
        }
        close();
      }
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
    categories: T.categories || [],
    openExample,
    assess: (tutorialId) => {
      const tutorial = tutorialById(tutorialId);
      const metrics = learningMetrics();
      if (!tutorial || !metrics || !L) return null;
      const assessment = L.assessSubmission(tutorial, { metrics });
      if (learningStore) learningStore.recordAttempt(tutorial.id, assessment);
      state.learningResults[tutorial.id] = { assessment, recipe: null };
      renderArticle(tutorial);
      return { assessment, metrics };
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
