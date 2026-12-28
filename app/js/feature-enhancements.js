/* PhotoStudio — candidate review, layer comments and privacy check. */
(function () {
  'use strict';

  const D = window.PhotoStudioDebug;
  const M = window.PhotoStudioMcp;
  const P = window.photoStudio;
  if (!D || !M) return;

  const esc = D.esc || ((value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch])));
  const state = { tab: 'candidates', busy: false, privacy: null, compare: null, tasks: null, permissions: null, taskTimer: null };
  const els = {};

  function $(id) { return document.getElementById(id); }
  function activeDoc() { return D.activeDoc ? D.activeDoc() : null; }
  function toast(message, tone) {
    if (typeof D.showToast === 'function') D.showToast(message, tone || 'info');
  }

  function ensureUi() {
    if ($('btn-enhance')) return;
    const host = document.querySelector('#menubar .menubar-right');
    if (host) {
      const button = document.createElement('button');
      button.id = 'btn-enhance';
      button.className = 'top-action enhance-top-btn';
      button.dataset.testid = 'enhancements-open';
      button.setAttribute('aria-label', '审阅与隐私');
      button.title = '候选方案、图层评论、隐私体检与 MCP 互操作入口';
      button.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-sliders"></use></svg><span>审阅</span>';
      const anchor = $('btn-mcp');
      if (anchor && anchor.parentElement === host) host.insertBefore(button, anchor);
      else host.appendChild(button);
    }

    const dialog = document.createElement('div');
    dialog.id = 'dialog-enhancements';
    dialog.className = 'modal-backdrop';
    dialog.dataset.testid = 'dialog-enhancements';
    dialog.hidden = true;
    dialog.innerHTML =
      '<div class="modal enhance-dialog" role="dialog" aria-modal="true" aria-labelledby="enhance-title">' +
        '<div class="modal-head">' +
          '<div><h2 id="enhance-title">审阅与隐私工作台</h2><p class="field-note">候选比较、评论交接、隐私副本与本地互操作都在这里完成。</p></div>' +
          '<button type="button" class="icon-btn modal-x" data-close aria-label="关闭审阅与隐私工作台"><svg class="icon" aria-hidden="true"><use href="#i-close"></use></svg></button>' +
        '</div>' +
        '<div class="enhance-tabs" role="tablist" aria-label="工作台分类">' +
          '<button type="button" class="enhance-tab active" data-enhance-tab="candidates" role="tab" aria-selected="true">候选方案</button>' +
          '<button type="button" class="enhance-tab" data-enhance-tab="comments" role="tab" aria-selected="false">图层评论</button>' +
          '<button type="button" class="enhance-tab" data-enhance-tab="privacy" role="tab" aria-selected="false">隐私体检</button>' +
          '<button type="button" class="enhance-tab" data-enhance-tab="tasks" role="tab" aria-selected="false">任务</button>' +
          '<button type="button" class="enhance-tab" data-enhance-tab="permissions" role="tab" aria-selected="false">权限</button>' +
        '</div>' +
        '<div class="modal-body enhance-body" id="enhance-body"></div>' +
        '<div class="modal-foot enhance-foot">' +
          '<span id="enhance-status" class="enhance-status" role="status" aria-live="polite"></span>' +
          '<button type="button" class="btn primary" data-close>完成</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(dialog);
    els.dialog = dialog;
    els.body = $('enhance-body');
    els.status = $('enhance-status');

    document.addEventListener('click', (event) => {
      if (event.target.closest('#btn-enhance')) { open(); return; }
      const tab = event.target.closest('[data-enhance-tab]');
      if (tab) { state.tab = tab.dataset.enhanceTab; render(); return; }
      if (!event.target.closest('#dialog-enhancements')) return;
      const action = event.target.closest('[data-enhance-action]');
      if (action) handleAction(action.dataset.enhanceAction, action);
    });
  }

  function open() {
    clearTimeout(state.taskTimer);
    state.taskTimer = null;
    D.openModal('dialog-enhancements');
    state.privacy = null;
    state.compare = null;
    render();
  }

  function setStatus(text) {
    if (els.status) els.status.textContent = text || '';
  }

  function renderTabs() {
    document.querySelectorAll('[data-enhance-tab]').forEach((tab) => {
      const active = tab.dataset.enhanceTab === state.tab;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }

  function renderEmpty(title, detail) {
    els.body.innerHTML = '<div class="enhance-empty"><strong>' + esc(title) + '</strong><p>' + esc(detail) + '</p></div>';
  }

  async function renderCandidates() {
    const doc = activeDoc();
    if (!doc) { renderEmpty('还没有打开的文档', '打开图片或新建文档后，这里会列出 AI 生成和换图产生的候选图层。'); return; }
    const res = await M.call('photo_list_candidates', {});
    if (!res || res.ok === false) { renderEmpty('无法读取候选方案', (res && res.error) || '当前文档不支持候选列表。'); return; }
    const candidates = Array.isArray(res.candidates) ? res.candidates : [];
    let html = '<div class="enhance-toolbar"><span>当前文档：' + esc(doc.name) + ' · ' + candidates.length + ' 个候选</span>' +
      '<button type="button" class="btn small" data-enhance-action="compare-candidates"' + (candidates.length ? '' : ' disabled') + '>比较差异</button></div>';
    if (!candidates.length) {
      html += '<div class="enhance-empty"><strong>暂无候选方案</strong><p>使用 MCP 的 photo_generate_layer、photo_import_generated_layer 或换图工具后，结果会自动保存为新图层并出现在这里。</p></div>';
    } else {
      html += '<div class="enhance-candidate-list">' + candidates.map((candidate) => {
        const meta = [candidate.model, candidate.source, candidate.license].filter(Boolean).join(' · ');
        return '<article class="enhance-card' + (candidate.selected ? ' selected' : '') + '">' +
          '<div class="enhance-card-main"><strong>' + esc(candidate.name || candidate.candidate_id) + '</strong>' +
          '<span>' + esc(meta || '本地图层候选') + '</span>' +
          (candidate.prompt ? '<p>' + esc(candidate.prompt) + '</p>' : '') + '</div>' +
          '<button type="button" class="btn small' + (candidate.selected ? ' primary' : '') + '" data-enhance-action="select-candidate" data-candidate-id="' + esc(candidate.candidate_id) + '">' + (candidate.selected ? '当前显示' : '显示此候选') + '</button>' +
          '</article>';
      }).join('') + '</div>';
    }
    if (state.compare && state.compare.ok) {
      const rows = (state.compare.candidates || []).map((item) => {
        const diff = item.diff || {};
        return '<li><strong>' + esc(item.name || item.candidate_id) + '</strong> · 改动 ' + esc(diff.changed_pixels == null ? '—' : diff.changed_pixels) + ' px' +
          (diff.bbox ? ' · 范围 ' + esc([diff.bbox.x, diff.bbox.y, diff.bbox.w, diff.bbox.h].join(',')) : '') + '</li>';
      }).join('');
      html += '<section class="enhance-result"><h3>差异摘要</h3><ul>' + rows + '</ul></section>';
    }
    els.body.innerHTML = html;
  }

  async function renderComments() {
    const doc = activeDoc();
    if (!doc) { renderEmpty('还没有打开的文档', '打开文档后可以给当前选区或图层添加评论，并交给 Agent 修改。'); return; }
    const res = await M.call('photo_list_comments', {});
    const comments = Array.isArray(res && res.comments) ? res.comments : [];
    const selection = doc.selection && doc.selection.bounds ? doc.selection.bounds : null;
    let html = '<div class="enhance-toolbar"><span>' + (selection ? '当前选区：' + esc([selection.x, selection.y, selection.w, selection.h].join(',')) : '当前没有选区，将评论到活动图层') + '</span>' +
      '<button type="button" class="btn small" data-enhance-action="send-selection">把选择交给 AI</button></div>' +
      '<div class="enhance-comment-form"><textarea id="enhance-comment-text" rows="3" maxlength="2000" placeholder="写下修改意见，例如：只把标题改成“新品发布”，背景不要动"></textarea>' +
      '<button type="button" class="btn primary small" data-enhance-action="add-comment">添加评论</button></div>';
    if (!comments.length) {
      html += '<div class="enhance-empty"><strong>暂无评论</strong><p>评论会锚定当前图层与选区；Agent 可以用 photo_resolve_comment 回复并标记解决。</p></div>';
    } else {
      html += '<div class="enhance-comment-list">' + comments.map((comment) => {
        const anchor = [comment.layer_id, comment.x != null && comment.y != null ? comment.x + ',' + comment.y : null].filter(Boolean).join(' · ');
        const replies = (comment.replies || []).map((reply) => '<div class="enhance-reply"><strong>' + esc(reply.author || 'agent') + '</strong><span>' + esc(reply.text || reply.body || '') + '</span></div>').join('');
        return '<article class="enhance-card' + (comment.resolved ? ' resolved' : '') + '">' +
          '<div class="enhance-card-main"><strong>' + esc(comment.author || 'user') + (comment.resolved ? ' · 已解决' : '') + '</strong>' +
          (anchor ? '<span>' + esc(anchor) + '</span>' : '') + '<p>' + esc(comment.text || '') + '</p>' + replies + '</div>' +
          (comment.resolved ? '' : '<div class="enhance-resolve"><input type="text" maxlength="2000" data-comment-reply="' + esc(comment.id) + '" placeholder="回复说明（可选）"><button type="button" class="btn small" data-enhance-action="resolve-comment" data-comment-id="' + esc(comment.id) + '">解决</button></div>') +
          '</article>';
      }).join('') + '</div>';
    }
    els.body.innerHTML = html;
  }

  function renderPrivacy() {
    const doc = activeDoc();
    const filePath = doc && doc.filePath ? String(doc.filePath) : '';
    const supported = /\.(png|jpe?g)$/i.test(filePath);
    let html = '<div class="enhance-toolbar"><span>发布前检查 EXIF、GPS、XMP/IPTC、缩略图、注释与文本块</span>' +
      '<button type="button" class="btn small" data-enhance-action="privacy-preview"' + (supported && P ? '' : ' disabled') + '>预览隐私风险</button>' +
      '<button type="button" class="btn primary small" data-enhance-action="privacy-strip"' + (supported && P ? '' : ' disabled') + '>导出隐私安全副本…</button></div>';
    if (!filePath) {
      html += '<div class="enhance-empty"><strong>当前文档来自画布或项目</strong><p>请先打开本机 JPEG / PNG 原图，再检查嵌入元数据。画布导出时可另用隐私副本流程。</p></div>';
    } else if (!supported) {
      html += '<div class="enhance-empty"><strong>暂不支持该格式</strong><p>隐私元数据预览与剥离当前支持 JPEG 与 PNG；其他格式请先另存为 JPEG/PNG。</p></div>';
    } else {
      html += '<div class="enhance-privacy-path"><span>源文件</span><code>' + esc(filePath) + '</code></div>';
    }
    if (state.privacy) {
      if (!state.privacy.ok) {
        html += '<div class="enhance-result warning"><strong>预览失败</strong><p>' + esc(state.privacy.error || '未知错误') + '</p></div>';
      } else {
        const removed = state.privacy.removed_keys || [];
        const flags = state.privacy.privacy_flags || {};
        const risks = state.privacy.risk_summary || {};
        const detected = [
          flags.exif_present ? 'EXIF / 设备信息' : '',
          flags.gps_present ? 'GPS 位置' : '',
          flags.xmp_present ? 'XMP' : '',
          flags.iptc_present ? 'IPTC' : '',
          flags.comment_present ? '注释' : '',
          flags.png_text_present ? 'PNG 文本块' : ''
        ].filter(Boolean);
        html += '<section class="enhance-result"><h3>隐私预览</h3>' +
          '<p>来源：' + esc(state.privacy.source || 'none') + ' · 字段 ' + esc((state.privacy.before_keys || []).length) + ' 个' +
          (removed.length ? ' · 将移除：' + esc(removed.join('、')) : '') + '</p>' +
          (detected.length ? '<div class="enhance-risk-pills">' + detected.map((label) => '<span class="risk-pill">' + esc(label) + '</span>').join('') + '</div>' : '<p class="field-note">未发现嵌入的 EXIF、GPS、XMP/IPTC、注释或文本块。</p>') +
          '<p class="field-note">位置风险：' + (risks.has_location ? '有' : '无') + ' · 设备信息：' + (risks.has_device ? '有' : '无') + ' · XMP：' + (risks.has_xmp ? '有' : '无') + ' · IPTC：' + (risks.has_iptc ? '有' : '无') + '</p>' +
          '<pre class="enhance-json">' + esc(JSON.stringify({ before: state.privacy.before, after: state.privacy.after }, null, 2)) + '</pre>' +
          '<p class="field-note">' + esc(state.privacy.note || '') + '</p></section>';
      }
    }
    html += '<section class="enhance-guide"><h3>互操作能力</h3><ul>' +
      '<li><strong>RAW：</strong>通过 MCP <code>photo_probe_raw_tools</code> / <code>photo_import_raw</code> 调用本机 RawTherapee、dcraw 或 RAWmakase，原 RAW 保持不变。</li>' +
      '<li><strong>生成模型：</strong>通过 <code>photo_probe_generation</code> / <code>photo_generate_layer</code> 接入 ComfyUI、Ollama、LM Studio 或 OpenAI 兼容端点；结果始终成为候选图层。</li>' +
      '<li><strong>PSD / XMP：</strong>通过 <code>photo_import_psd</code>、<code>photo_export_psd</code>、<code>photo_read_metadata</code> 与 <code>photo_write_metadata</code> 保持保真结构和 Lightroom/Capture One 交接。</li>' +
      '</ul></section>';
    els.body.innerHTML = html;
  }

  function taskStatusLabel(status) {
    return {
      queued: '排队中',
      running: '运行中',
      paused: '已暂停',
      succeeded: '已完成',
      failed: '失败',
      partial: '部分完成',
      cancelled: '已取消'
    }[status] || status || '未知';
  }

  async function renderTasks(silent) {
    if (!P || typeof P.tasksList !== 'function') {
      renderEmpty('任务中心不可用', '当前运行环境没有暴露主进程任务桥接。');
      return;
    }
    if (!silent) {
      els.body.innerHTML = '<div class="enhance-empty"><strong>正在读取任务…</strong></div>';
    }
    const res = await P.tasksList({ limit: 50 });
    if (state.tab !== 'tasks') return;
    if (!res || res.ok === false) {
      renderEmpty('无法读取任务列表', (res && res.error) || '主进程没有返回任务状态。');
      return;
    }
    const tasks = Array.isArray(res.tasks) ? res.tasks : [];
    state.tasks = tasks;
    let html = '<div class="enhance-toolbar"><span>最近 ' + tasks.length + ' 个批量任务 · 由 MCP / CLI 创建，窗口每 2 秒刷新</span>' +
      '<button type="button" class="btn small" data-enhance-action="task-refresh">立即刷新</button></div>';
    if (!tasks.length) {
      html += '<div class="enhance-empty"><strong>暂无批量任务</strong><p>通过 MCP <code>photo_batch_apply(async=true)</code> 或 CLI <code>--batch</code> 启动任务后，这里会显示进度、失败项和控制按钮。</p></div>';
    } else {
      html += '<div class="enhance-task-list">' + tasks.map((task) => {
        const p = task.progress || {};
        const total = Number(p.total) || 0;
        const done = (Number(p.succeeded) || 0) + (Number(p.failed) || 0) + (Number(p.skipped) || 0);
        const percent = total ? Math.max(0, Math.min(100, Math.round(done / total * 100))) : 0;
        const status = String(task.status || '');
        const running = status === 'running' || status === 'queued';
        const paused = status === 'paused' || task.paused;
        const terminal = ['succeeded', 'failed', 'partial', 'cancelled'].includes(status);
        const items = Array.isArray(task.items) ? task.items : [];
        const failures = items.filter((item) => item.status === 'failed' || item.error).slice(0, 4);
        let controls = '';
        if (paused) controls += '<button type="button" class="btn small primary" data-enhance-action="task-control" data-task-id="' + esc(task.task_id) + '" data-task-control="resume">继续</button>';
        else if (running) controls += '<button type="button" class="btn small" data-enhance-action="task-control" data-task-id="' + esc(task.task_id) + '" data-task-control="pause">暂停</button>';
        if (!terminal) controls += '<button type="button" class="btn small" data-enhance-action="task-control" data-task-id="' + esc(task.task_id) + '" data-task-control="cancel">取消</button>';
        if (status === 'failed' || status === 'partial' || status === 'cancelled') controls += '<button type="button" class="btn small" data-enhance-action="task-control" data-task-id="' + esc(task.task_id) + '" data-task-control="retry">重试失败项</button>';
        return '<article class="enhance-task-card" data-task-id="' + esc(task.task_id) + '">' +
          '<div class="enhance-task-head"><div><strong>' + esc(task.kind || '批量任务') + '</strong><code>' + esc(task.task_id) + '</code></div>' +
          '<span class="enhance-task-status status-' + esc(status) + '">' + esc(taskStatusLabel(status)) + '</span></div>' +
          '<div class="enhance-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + percent + '"><span style="width:' + percent + '%"></span></div>' +
          '<div class="enhance-task-meta"><span>' + done + ' / ' + total + ' · ' + percent + '%</span><span>成功 ' + esc(p.succeeded || 0) + ' · 失败 ' + esc(p.failed || 0) + ' · 跳过 ' + esc(p.skipped || 0) + '</span></div>' +
          (task.output_dir ? '<div class="enhance-privacy-path"><span>输出目录</span><code>' + esc(task.output_dir) + '</code></div>' : '') +
          (failures.length ? '<ul class="enhance-task-errors">' + failures.map((item) => '<li><strong>' + esc(item.id || '项目') + '</strong> ' + esc(item.error || item.status) + '</li>').join('') + '</ul>' : '') +
          '<div class="enhance-task-actions">' + controls + '<span class="field-note">任务控制由对应 MCP/CLI 进程在下一次状态检查时执行。</span></div>' +
          '</article>';
      }).join('') + '</div>';
    }
    els.body.innerHTML = html;
    if (state.tab === 'tasks' && els.dialog && !els.dialog.hidden) {
      clearTimeout(state.taskTimer);
      state.taskTimer = setTimeout(() => {
        if (state.tab === 'tasks' && els.dialog && !els.dialog.hidden && !state.busy) renderTasks(true).catch(() => {});
      }, 2000);
    }
  }

  async function renderPermissions() {
    if (!P || typeof P.permissionsGet !== 'function') {
      renderEmpty('权限中心不可用', '当前运行环境没有暴露共享权限桥接。');
      return;
    }
    els.body.innerHTML = '<div class="enhance-empty"><strong>正在读取权限…</strong></div>';
    const res = await P.permissionsGet();
    if (state.tab !== 'permissions') return;
    state.permissions = res || { ok: false };
    if (!res || res.ok === false) {
      renderEmpty('无法读取权限状态', (res && res.error) || '主进程没有返回权限状态。');
      return;
    }
    const mode = String(res.mode || 'draft');
    const roots = Array.isArray(res.roots) ? res.roots.join('\n') : '';
    const modes = [
      ['draft', '草稿模式', '默认。Agent 可编辑画布、生成新文件，但不能覆盖原图或已有目标。'],
      ['approval', '需批准模式', '保存、导出、覆盖与批量写入前需要一次性批准令牌。'],
      ['controlled', '受控编辑模式', '只允许写入下方列出的目录；其他路径一律拒绝。'],
      ['paused', '暂停访问', '暂停 MCP 的编辑与写入，只保留状态、任务和恢复工具。']
    ];
    els.body.innerHTML = '<div class="enhance-permission-intro"><strong>当前模式：' + esc(mode) + '</strong><p>此设置与 MCP 服务共享；运行中的 MCP 会在下一次工具调用前同步。默认仍为草稿模式。</p></div>' +
      '<div class="enhance-mode-grid">' + modes.map(([value, title, detail]) =>
        '<label class="enhance-mode-card' + (value === mode ? ' active' : '') + '"><input type="radio" name="permission-mode" value="' + value + '"' + (value === mode ? ' checked' : '') + '>' +
        '<span><strong>' + esc(title) + '</strong><small>' + esc(detail) + '</small></span></label>').join('') + '</div>' +
      '<label class="enhance-roots"><span>受控目录（每行一个绝对路径，仅“受控编辑模式”使用）</span><textarea id="permission-roots" rows="4" placeholder="/Users/me/Pictures/交付">' + esc(roots) + '</textarea></label>' +
      '<div class="enhance-result"><h3>状态</h3><p>更新时间：' + esc(res.updated_at || '—') + ' · 一次性批准：' + esc(Array.isArray(res.approvals) ? res.approvals.length : 0) + ' 个</p>' +
      '<p class="field-note">' + esc(res.policy && res.policy[mode] || '模式变更会在下一次 MCP 工具调用时生效。') + '</p></div>' +
      '<div class="enhance-toolbar"><span>更改后点击保存；窗口不会自动覆盖或改写原图。</span><button type="button" class="btn primary" data-enhance-action="permission-save">保存权限设置</button></div>';
  }

  async function render() {
    if (!els.body) return;
    clearTimeout(state.taskTimer);
    state.taskTimer = null;
    renderTabs();
    if (state.busy) {
      els.body.innerHTML = '<div class="enhance-empty"><strong>正在读取…</strong></div>';
      return;
    }
    try {
      if (state.tab === 'comments') await renderComments();
      else if (state.tab === 'privacy') renderPrivacy();
      else if (state.tab === 'tasks') await renderTasks(false);
      else if (state.tab === 'permissions') await renderPermissions();
      else await renderCandidates();
    } catch (err) {
      renderEmpty('读取失败', err && err.message ? err.message : String(err));
    }
  }

  async function handleAction(action, element) {
    if (state.busy) return;
    if (action === 'task-refresh') {
      await renderTasks(false);
      return;
    }
    if (action === 'task-control') {
      if (!P || typeof P.taskControl !== 'function') return;
      const taskId = element.dataset.taskId || '';
      const control = element.dataset.taskControl || '';
      if (!taskId || !['pause', 'resume', 'cancel', 'retry'].includes(control)) return;
      state.busy = true;
      setStatus('正在提交任务控制…');
      let res = null;
      try { res = await P.taskControl({ task_id: taskId, action: control }); }
      catch (err) { res = { ok: false, error: err && err.message ? err.message : String(err) }; }
      finally { state.busy = false; }
      setStatus(res && res.ok ? '已提交控制请求：' + taskStatusLabel(control === 'pause' ? 'paused' : control === 'resume' ? 'running' : control === 'cancel' ? 'cancelled' : 'queued') : ((res && res.error) || '控制请求失败。'));
      await renderTasks(true);
      return;
    }
    if (action === 'permission-save') {
      if (!P || typeof P.permissionsSet !== 'function') return;
      const selected = els.body.querySelector('input[name="permission-mode"]:checked');
      const mode = selected ? selected.value : '';
      const rootsInput = $('permission-roots');
      const roots = rootsInput ? rootsInput.value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean) : [];
      if (!mode) { setStatus('请选择权限模式。'); return; }
      if (mode === 'controlled' && !roots.length) { setStatus('受控编辑模式至少需要一个绝对目录。'); return; }
      state.busy = true;
      setStatus('正在保存权限设置…');
      let res = null;
      try { res = await P.permissionsSet({ mode, roots }); }
      catch (err) { res = { ok: false, error: err && err.message ? err.message : String(err) }; }
      finally { state.busy = false; }
      if (!res || res.ok === false) {
        setStatus((res && res.error) || '保存权限设置失败。');
        toast((res && res.error) || '保存权限设置失败。', 'warn');
        return;
      }
      state.permissions = res;
      setStatus('权限设置已保存，运行中的 MCP 将在下一次工具调用时同步。');
      await renderPermissions();
      return;
    }
    if (action === 'select-candidate') {
      state.busy = true;
      setStatus('正在切换候选…');
      render();
      let res = null;
      try { res = await M.call('photo_select_candidate', { candidate_id: element.dataset.candidateId }); }
      catch (err) { res = { ok: false, error: err && err.message ? err.message : String(err) }; }
      finally { state.busy = false; }
      setStatus(res && res.ok ? '已切换候选，可在画布上继续比较。' : ((res && res.error) || '切换失败。'));
      render();
      return;
    }
    if (action === 'compare-candidates') {
      state.busy = true;
      setStatus('正在计算候选差异…');
      render();
      try { state.compare = await M.call('photo_compare_candidates', {}); }
      catch (err) { state.compare = { ok: false, error: err && err.message ? err.message : String(err) }; }
      finally { state.busy = false; }
      setStatus(state.compare && state.compare.ok ? '差异计算完成。' : ((state.compare && state.compare.error) || '比较失败。'));
      render();
      return;
    }
    if (action === 'add-comment') {
      const input = $('enhance-comment-text');
      const text = input ? input.value.trim() : '';
      if (!text) { toast('请先输入评论内容。', 'warn'); return; }
      const doc = activeDoc();
      const selection = doc && doc.selection && doc.selection.bounds ? doc.selection.bounds : null;
      const layer = D.activeLayer ? D.activeLayer() : null;
      const args = { text, author: 'user' };
      if (layer) args.layer_id = layer.id;
      if (selection) { args.x = selection.x; args.y = selection.y; }
      const res = await M.call('photo_add_comment', args);
      if (!res || res.ok === false) { toast((res && res.error) || '添加评论失败。', 'warn'); return; }
      setStatus('评论已添加。');
      await render();
      return;
    }
    if (action === 'resolve-comment') {
      const replyInput = els.body.querySelector('[data-comment-reply="' + CSS.escape(element.dataset.commentId) + '"]');
      const reply = replyInput ? replyInput.value.trim() : '';
      const res = await M.call('photo_resolve_comment', { comment_id: element.dataset.commentId, reply });
      if (!res || res.ok === false) { toast((res && res.error) || '解决评论失败。', 'warn'); return; }
      setStatus('评论已解决。');
      await render();
      return;
    }
    if (action === 'send-selection') {
      const res = await M.call('photo_get_selection_context', {});
      if (!res || res.ok === false) { toast((res && res.error) || '无法读取选择上下文。', 'warn'); return; }
      const prompt = '请基于下面的选择上下文完成修改；先说明计划，再保存快照、执行、验证并报告结果：\n' + JSON.stringify(res, null, 2);
      if (D.ai && typeof D.ai.openPanel === 'function') D.ai.openPanel();
      if (D.dom && D.dom.aiInput) {
        D.dom.aiInput.value = prompt;
        D.dom.aiInput.dispatchEvent(new Event('input', { bubbles: true }));
        D.dom.aiInput.focus();
      }
      D.closeModal();
      return;
    }
    if (action === 'privacy-preview') {
      const doc = activeDoc();
      if (!doc || !doc.filePath || !P || !P.privacyPreview) return;
      state.busy = true;
      setStatus('正在检查元数据…');
      render();
      try { state.privacy = await P.privacyPreview({ path: doc.filePath }); }
      catch (err) { state.privacy = { ok: false, error: err && err.message ? err.message : String(err) }; }
      finally { state.busy = false; }
      setStatus(state.privacy && state.privacy.ok ? '隐私预览完成。' : '隐私预览失败。');
      render();
      return;
    }
    if (action === 'privacy-strip') {
      const doc = activeDoc();
      if (!doc || !doc.filePath || !P || !P.privacyStrip) return;
      setStatus('请选择隐私副本保存位置…');
      const res = await P.privacyStrip({ path: doc.filePath });
      if (!res || res.canceled) { setStatus('已取消。'); return; }
      if (res.ok === false) { setStatus(res.error || '导出失败。'); toast(res.error || '隐私副本导出失败。', 'warn'); return; }
      setStatus('已导出隐私安全副本：' + res.path);
      toast('已导出隐私安全副本（原图未修改）。');
    }
  }

  function init() {
    ensureUi();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.PhotoStudioEnhancements = {
    open,
    render,
    state
  };
})();
