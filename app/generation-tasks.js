'use strict';

/*
 * PhotoStudio 生成任务层（P1 · t3cm54）
 *
 * Pure Node module on top of generation-bridge: task presets for local image
 * editing (inpaint / remove_object / outpaint / upscale / edit), multi-model
 * side-by-side candidate runs, and candidate-vs-document pixel diff metrics.
 *
 *   const GT = require('./generation-tasks');
 *   const plan = GT.planEditTask({ task: 'remove_object', prompt: '去掉水印', bbox, docWidth, docHeight });
 *   const targets = GT.multiModelTargets({ targets: [{ provider: 'ollama', model: 'qwen-image' }, ...] });
 *   const run = await GT.runMultiModel(targets.targets, { prompt: '...' });
 *   const diff = GT.diffCandidate(basePngBuffer, candidatePngBuffer);
 */

const crypto = require('node:crypto');
const gen = require('./generation-bridge');

const TASK_PRESETS = {
  edit: {
    label: '图生图 / 改图',
    needsImage: true,
    needsBbox: false,
    defaultPrompt: '',
    prefix: '在保留主体与整体构图的前提下，按用户要求修改这张图片。'
  },
  inpaint: {
    label: '局部重绘（inpaint）',
    needsImage: true,
    needsBbox: true,
    defaultPrompt: '重绘该区域，使其与周围内容自然衔接',
    prefix: '只修改指定局部区域，区域外的像素必须保持完全不变。'
  },
  remove_object: {
    label: '移除物体（remove_object）',
    needsImage: true,
    needsBbox: true,
    defaultPrompt: '移除该区域内的物体',
    prefix: '移除指定区域内的物体，并用与周围自然一致的背景/纹理填充。'
  },
  outpaint: {
    label: '扩图（outpaint）',
    needsImage: true,
    needsBbox: false,
    defaultPrompt: '向外扩展画面并自然补全边缘内容',
    prefix: '把画面向外扩展，补全边缘内容，保持主体、光线与风格一致。'
  },
  upscale: {
    label: '超分放大（upscale）',
    needsImage: true,
    needsBbox: false,
    defaultPrompt: '超分辨率放大并增强细节',
    prefix: '对图片做超分辨率放大与细节增强，保持内容、颜色与构图完全一致，不要新增物体。'
  }
};

function clampInt(value, min, max) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

/** Normalize a bbox {x,y,w,h} against a document size (clamped, integers). */
function normalizeBbox(bbox, docWidth, docHeight) {
  if (!bbox || typeof bbox !== 'object') return null;
  const x = Number(bbox.x), y = Number(bbox.y), w = Number(bbox.w == null ? bbox.width : bbox.w), h = Number(bbox.h == null ? bbox.height : bbox.h);
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  const x0 = Math.max(0, Math.min(docWidth - 1, Math.round(x)));
  const y0 = Math.max(0, Math.min(docHeight - 1, Math.round(y)));
  const x1 = Math.max(x0 + 1, Math.min(docWidth, Math.round(x + w)));
  const y1 = Math.max(y0 + 1, Math.min(docHeight, Math.round(y + h)));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Build the final prompt + target size for an edit task.
 * @param {object} input { task, prompt?, bbox?, width?, height?, docWidth?, docHeight?, scale?, pad? }
 */
function planEditTask(input) {
  const src = input && typeof input === 'object' ? input : {};
  const task = String(src.task || 'edit').trim().toLowerCase();
  const preset = TASK_PRESETS[task];
  if (!preset) return { ok: false, error: '未知生成任务：' + task + '。可用：' + Object.keys(TASK_PRESETS).join(' / ') };
  const docW = clampInt(src.docWidth, 1, 8192);
  const docH = clampInt(src.docHeight, 1, 8192);
  const prompt = String(src.prompt == null ? '' : src.prompt).trim();
  const warnings = [];
  const bbox = docW && docH ? normalizeBbox(src.bbox, docW, docH) : normalizeBbox(src.bbox, 8192, 8192);
  if (preset.needsBbox && !bbox) {
    return { ok: false, error: task + ' 需要 bbox（{x,y,w,h}，文档像素），例如 { "x": 100, "y": 80, "w": 240, "h": 120 }。' };
  }
  if (task === 'inpaint' && !prompt) warnings.push('未提供 prompt，使用默认「' + preset.defaultPrompt + '」。');
  let width = clampInt(src.width, 1, 8192) || docW || 1024;
  let height = clampInt(src.height, 1, 8192) || docH || 1024;
  if (task === 'upscale') {
    const scale = Math.max(1.1, Math.min(4, Number(src.scale) || 2));
    if (!src.width) width = Math.min(8192, Math.round((docW || 512) * scale));
    if (!src.height) height = Math.min(8192, Math.round((docH || 512) * scale));
  } else if (task === 'outpaint') {
    const pad = Math.max(0.05, Math.min(1, Number(src.pad) || 0.25));
    if (!src.width) width = Math.min(8192, Math.round((docW || 512) * (1 + pad * 2)));
    if (!src.height) height = Math.min(8192, Math.round((docH || 512) * (1 + pad * 2)));
  }
  const parts = [preset.prefix];
  if (task === 'inpaint' || task === 'remove_object') {
    parts.push('目标区域 bbox：x=' + bbox.x + ', y=' + bbox.y + ', w=' + bbox.w + ', h=' + bbox.h + '（画布 ' + (docW || '?') + '×' + (docH || '?') + '）。');
  }
  if (task === 'outpaint') parts.push('原画布 ' + (docW || '?') + '×' + (docH || '?') + '，扩展后目标尺寸 ' + width + '×' + height + '。');
  if (task === 'upscale') parts.push('目标输出尺寸 ' + width + '×' + height + '。');
  parts.push(prompt || preset.defaultPrompt);
  const finalPrompt = parts.join(' ');
  return {
    ok: true,
    task,
    label: preset.label,
    prompt: finalPrompt,
    user_prompt: prompt,
    width, height,
    bbox: bbox || null,
    doc_width: docW || null,
    doc_height: docH || null,
    needs_image: true,
    needs_bbox: preset.needsBbox,
    warnings
  };
}

/**
 * Normalize multi-model targets.
 *   { targets: [{ provider, model, base_url?, api_key?, headers?, workflow?, name? }, ...] }
 *   { provider, models: ['a', 'b'], base_url? }
 */
function multiModelTargets(args) {
  const src = args && typeof args === 'object' ? args : {};
  let raw = [];
  if (Array.isArray(src.targets)) raw = src.targets;
  else if (Array.isArray(src.models) && src.provider) raw = src.models.map((model) => ({ provider: src.provider, model, base_url: src.base_url }));
  if (!raw.length) return { ok: false, error: '需要 targets（[{provider, model, base_url?, workflow?, name?}]，2–6 个）或 provider + models 数组。' };
  if (raw.length < 2) return { ok: false, error: '多模型并排对比需要至少 2 个 targets。' };
  if (raw.length > 6) return { ok: false, error: '一次最多对比 6 个 targets。' };
  const targets = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i] && typeof raw[i] === 'object' ? raw[i] : {};
    let provider;
    try { provider = gen.normalizeProvider(t.provider || src.provider); } catch (err) { return { ok: false, error: 'targets[' + i + ']：' + ((err && err.message) || err) }; }
    const model = String(t.model == null ? '' : t.model).trim();
    if (!model && provider.id !== 'comfyui') return { ok: false, error: 'targets[' + i + '] 需要 model（' + provider.label + '）。' };
    targets.push({
      index: i,
      name: String(t.name || ((t.model || provider.id) + ' #' + (i + 1))),
      provider: provider.id,
      provider_label: provider.label,
      model: model || null,
      base_url: t.base_url || src.base_url || undefined,
      api_key: t.api_key || src.api_key || undefined,
      headers: t.headers || undefined,
      workflow: t.workflow || undefined
    });
  }
  return { ok: true, targets };
}

function pixelDiff(a, b, width, height) {
  let changed = 0, sum = 0, maxD = 0;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    const d = Math.max(Math.abs(a[p] - b[p]), Math.abs(a[p + 1] - b[p + 1]), Math.abs(a[p + 2] - b[p + 2]), Math.abs(a[p + 3] - b[p + 3]));
    if (d > maxD) maxD = d;
    if (d > 0) {
      changed++; sum += d;
      const x = i % width, y = Math.floor(i / width);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return {
    changed_pixels: changed,
    changed_fraction: Math.round(changed / Math.max(1, width * height) * 100000) / 100000,
    bbox: x1 >= 0 ? { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : null,
    max_delta: maxD,
    mean_delta: changed ? Math.round(sum / changed * 10) / 10 : 0
  };
}

/**
 * Pixel diff between the base document PNG and a generated candidate PNG.
 * When sizes differ, returns size_changed + both sizes instead of pixel metrics.
 */
function diffCandidate(basePngBuffer, candidatePngBuffer) {
  const { PNG } = require('pngjs');
  const a = PNG.sync.read(Buffer.isBuffer(basePngBuffer) ? basePngBuffer : Buffer.from(basePngBuffer));
  const b = PNG.sync.read(Buffer.isBuffer(candidatePngBuffer) ? candidatePngBuffer : Buffer.from(candidatePngBuffer));
  if (a.width !== b.width || a.height !== b.height) {
    return {
      size_changed: true,
      base_size: { width: a.width, height: a.height },
      candidate_size: { width: b.width, height: b.height },
      note: '候选图尺寸与当前文档不同，无法做逐像素 diff；导入时按 fit 适配文档。'
    };
  }
  return Object.assign({ width: a.width, height: a.height, size_changed: false }, pixelDiff(a.data, b.data, a.width, a.height));
}

/**
 * Run the same request against several targets (sequential; each failure is
 * captured per-target so one bad endpoint does not lose the others).
 */
async function runMultiModel(targets, request, options = {}) {
  const list = Array.isArray(targets) ? targets : [];
  const results = [];
  for (const target of list) {
    const started = Date.now();
    const entry = {
      index: target.index,
      name: target.name,
      provider: target.provider,
      model: target.model,
      ok: false,
      duration_ms: 0,
      error: null,
      artifacts: [],
      safety: null,
      request_summary: null
    };
    try {
      const out = await gen.submitGeneration(target.provider, {
        model: target.model || undefined,
        prompt: request.prompt,
        workflow: target.workflow || request.workflow,
        image: request.image,
        width: request.width,
        height: request.height,
        steps: request.steps,
        seed: request.seed == null ? undefined : request.seed,
        clientId: request.client_id
      }, {
        baseUrl: target.base_url,
        apiKey: target.api_key,
        headers: target.headers,
        timeoutMs: options.timeoutMs,
        pollIntervalMs: options.pollIntervalMs,
        pollTimeoutMs: options.pollTimeoutMs
      });
      if (out && out.ok !== false) {
        entry.ok = true;
        entry.artifacts = Array.isArray(out.artifacts) ? out.artifacts : [];
        entry.safety = out.safety || null;
        entry.request_summary = out.requestSummary || null;
        entry.provider = out.provider || entry.provider;
      } else {
        entry.error = (out && out.error) || '生成请求失败。';
      }
    } catch (err) {
      entry.error = (err && err.message) || String(err);
    }
    entry.duration_ms = Date.now() - started;
    results.push(entry);
  }
  const succeeded = results.filter((r) => r.ok).length;
  return { ok: succeeded > 0, total: results.length, succeeded, failed: results.length - succeeded, results };
}

function taskGuidance() {
  return {
    tasks: Object.values(TASK_PRESETS).map((t, i) => ({
      id: Object.keys(TASK_PRESETS)[i],
      label: t.label,
      needs_image: t.needsImage,
      needs_bbox: t.needsBbox,
      default_prompt: t.defaultPrompt
    })),
    loop: ['photo_probe_generation', 'photo_edit_generate / photo_generate_candidates', 'photo_list_candidates', 'photo_compare_candidates', 'photo_select_candidate', 'photo_edit_report'],
    notes: [
      '生成结果只作为新图层/候选导入，不覆盖原始像素；用 photo_select_candidate 选中一个方案。',
      '远程端点必须显式 allow_network:true；本地 loopback 端点默认允许。',
      '模型许可证与商业使用限制由用户核对。'
    ]
  };
}

module.exports = {
  TASK_PRESETS,
  normalizeBbox,
  planEditTask,
  multiModelTargets,
  diffCandidate,
  runMultiModel,
  taskGuidance
};
