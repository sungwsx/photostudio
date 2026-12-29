'use strict';

/*
 * PhotoStudio MCP server — stdio transport + shared JSON-RPC core.
 *
 * Doubao Agent (豆包工作 → 本地电脑 → 自定义连接器 / 本地命令 stdio) or any
 * MCP client can launch:
 *     PhotoStudio.exe --mcp        (Windows)
 *     PhotoStudio.app/.../PhotoStudio --mcp   (macOS)
 *
 * The MCP process opens a hidden PhotoStudio window and drives the same
 * renderer engine that the in-app Agent uses. All model-free: the external
 * agent is the planner; this server only exposes the tools.
 *
 * createMcpCore() is also used by the loopback Streamable HTTP transport
 * (mcp-http.js) and by batch/CLI runs.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const WorkflowPack = require('./workflow-pack');
const Platform = require('./js/platform');
const complianceLib = require('./compliance');
const generationTasks = require('./generation-tasks');

// Node-side generation task tools (appended to the renderer tool list).
const GENERATION_TASK_TOOLS = [
  {
    name: 'photo_edit_generate',
    title: '本地生成式编辑（inpaint/扩图/超分/去物）',
    description: 'Run a task-oriented local generation edit on the active document: edit (img2img), inpaint (region), remove_object (region), outpaint (expand) or upscale (2x/4x). Builds the task prompt + bbox/size plan, sends the current document image to a configured ComfyUI / Ollama / LM Studio / OpenAI-compatible endpoint, imports the result as a new candidate layer (never overwrites original pixels) and returns pixel diff metrics. Remote endpoints require allow_network:true.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', enum: ['edit', 'inpaint', 'remove_object', 'outpaint', 'upscale'], description: 'Generation task (default edit).' },
        prompt: { type: 'string', description: 'User instruction, e.g. "去掉右上角的水印" / "把背景换成纯白" / "换成黄昏光线".' },
        bbox: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } }, description: 'Region in document pixels (required for inpaint / remove_object).' },
        provider: { type: 'string', enum: ['comfyui', 'ollama', 'lmstudio', 'openai-compatible'] },
        model: { type: 'string' },
        base_url: { type: 'string' },
        api_key: { type: 'string' },
        headers: { type: 'object' },
        workflow: { type: 'object', description: 'ComfyUI workflow template (supports {{prompt}} / {{seed}} / {{width}} / {{height}} / {{image}}).' },
        image: { type: 'string', description: 'Optional input image data URL; defaults to the active document PNG.' },
        width: { type: 'number' },
        height: { type: 'number' },
        steps: { type: 'number' },
        seed: { type: 'number' },
        scale: { type: 'number', description: 'upscale factor (default 2).' },
        pad: { type: 'number', description: 'outpaint padding ratio per side (default 0.25).' },
        allow_network: { type: 'boolean' },
        timeout_ms: { type: 'number' },
        name: { type: 'string' }
      },
      required: ['provider']
    }
  },
  {
    name: 'photo_generate_candidates',
    title: '多模型并排生成候选',
    description: 'Run the same prompt against 2–6 generation targets (different models/providers) side by side, import every result as a candidate layer, and return a comparison table with per-candidate pixel diff metrics (changed_pixels / changed_fraction / bbox). Use photo_list_candidates / photo_select_candidate / photo_compare_candidates to pick the winner. Remote endpoints require allow_network:true.',
    inputSchema: {
      type: 'object',
      properties: {
        targets: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              provider: { type: 'string', enum: ['comfyui', 'ollama', 'lmstudio', 'openai-compatible'] },
              model: { type: 'string' },
              base_url: { type: 'string' },
              api_key: { type: 'string' },
              headers: { type: 'object' },
              workflow: { type: 'object' },
              name: { type: 'string' }
            },
            required: ['provider']
          },
          description: '2–6 targets, each { provider, model, base_url?, workflow?, name? }.'
        },
        provider: { type: 'string', enum: ['comfyui', 'ollama', 'lmstudio', 'openai-compatible'], description: 'Shorthand when using models[] instead of targets[].' },
        models: { type: 'array', items: { type: 'string' }, description: 'Shorthand model list for one provider.' },
        base_url: { type: 'string' },
        prompt: { type: 'string' },
        width: { type: 'number' },
        height: { type: 'number' },
        steps: { type: 'number' },
        seed: { type: 'number' },
        image: { type: 'string' },
        with_document: { type: 'boolean', description: 'Send the active document as img2img input (default true when a document is open).' },
        allow_network: { type: 'boolean' },
        timeout_ms: { type: 'number' }
      },
      required: ['prompt']
    }
  }
];

const annotationV2 = require('./annotation-v2');
const privacyAudit = require('./privacy-audit');

// Node-side annotation / privacy tools (appended to the renderer tool list).
const ANNOTATION_PRIVACY_TOOLS = [
  {
    name: 'photo_detect_annotations',
    title: '检测彩色标注',
    description: 'Detect colored annotation boxes and marks (red/orange/yellow/green/blue/purple) drawn on the active document. Returns annotations with id, color, kind (box|mark), bbox, inner rect (box interior), number (from nearby OCR digit labels) and pixel count. Use with photo_apply_annotations to replace / redact / fill per annotation.',
    inputSchema: {
      type: 'object',
      properties: {
        ocr: { type: 'boolean', description: 'Run local OCR to resolve numbered labels next to boxes (default true).' },
        min_pixels: { type: 'number', description: 'Minimum component size in pixels (default 30).' }
      }
    }
  },
  {
    name: 'photo_apply_annotations',
    title: '按标注批量处理',
    description: 'Detect colored annotations and apply per-annotation actions: replace (swap the box interior with a local image), redact (pixelate the region), fill (cover with a solid color) or skip. Selectors: all / color / number / index (1-based) / kind (box|mark). Example: [{ "by": "color", "value": "green", "action": "replace", "image_path": "/abs/a.png" }, { "by": "all", "action": "redact" }].',
    inputSchema: {
      type: 'object',
      properties: {
        actions: {
          oneOf: [{ type: 'object' }, { type: 'array', items: { type: 'object' } }],
          description: 'Action spec or array: { by, value?, action: replace|redact|fill|skip, image_path?, fill?, fit?, radius?, block_size? }.'
        },
        ocr: { type: 'boolean', description: 'Run OCR to resolve numbered labels (default true).' }
      },
      required: ['actions']
    }
  },
  ...privacyAudit.PRIVACY_AUDIT_TOOLS
];
const catalogLib = require('./catalog');
const RuntimeState = require('./runtime-state');

const PROTOCOL_VERSION = '2025-06-18';
const PACKAGE_VERSION = require('./package.json').version;
const SERVER_INFO = { name: 'photostudio', version: PACKAGE_VERSION };
const MAX_IMAGE_BYTES = 100 * 1024 * 1024;
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'];
const INTERNAL_APPROVAL = Symbol('PhotoStudioInternalApprovalScope');

const INSTRUCTIONS = [
  'PhotoStudio 本地图像编辑器 MCP 服务。图片的打开、查看、修改和导出都在本机完成。',
  '常用流程：photo_open_image 打开绝对路径图片 → photo_get_document_state / photo_get_preview 查看 → 调用修改工具 → photo_export_image 导出到新的绝对路径（不要默认覆盖原图）。',
  '所有坐标是文档像素（左上角 0,0）。红框换图请直接把 image_path 传给 photo_replace_red_boxes_with_image；它同时支持 fit: cover/contain/stretch、remove_boxes、indexes。',
  '验证编辑：先 photo_snapshot 存快照 → 修改 → photo_inspect / photo_assert / photo_diff 检查 → 失败可用 photo_restore_snapshot 或 photo_assert(rollback_on_fail:true) 回滚。photo_get_document_state 现在返回每层 bbox、完整文字与 text_style。',
  '批处理：photo_apply_recipe 对当前文档执行配方；photo_batch_apply 对输入目录逐张执行并导出（配方 steps 是 {tool, args} 数组，支持 {{stem}} 等变量与 outputs 多尺寸）。',
  '本地 OCR：photo_detect_text 识别当前文档文字；photo_replace_text 原位改字；photo_redact_sensitive 隐私打码。抠图：photo_select_subject → photo_remove_background / photo_replace_background。',
  '每次编辑后可用 photo_get_preview 看效果，photo_undo 可撤销一步。PhotoStudio 窗口默认隐藏，无需用户手动操作界面。'
].join('\n');

const READ_ONLY_TOOLS = new Set([
  'photo_list_documents', 'photo_get_document_state', 'photo_get_preview', 'photo_find_red_boxes',
  'photo_list_snapshots', 'photo_inspect', 'photo_assert', 'photo_diff', 'photo_edit_report',
  'photo_detect_text', 'photo_list_filters', 'photo_list_templates', 'photo_pick_best',
  'photo_permission_status', 'photo_search_tools', 'photo_get_guide', 'photo_task_list',
  'photo_task_status', 'photo_list_candidates', 'photo_get_selection_context', 'photo_list_comments',
  'photo_probe_raw_tools', 'photo_read_metadata', 'photo_privacy_preview', 'photo_probe_generation',
  'photo_validate_recipe', 'photo_validate_skill_pack', 'photo_analyze_text_style', 'photo_check_ecommerce_compliance', 'photo_detect_annotations', 'photo_privacy_audit', 'photo_scan_catalog', 'photo_recent_files'
]);
const DESTRUCTIVE_TOOLS = new Set([
  'photo_export_image', 'photo_export_psd', 'photo_save_project', 'photo_export_report',
  'photo_delete_layer', 'photo_crop_document', 'photo_apply_recipe', 'photo_batch_apply',
  'photo_import_generated_layer', 'photo_restore_snapshot', 'photo_goto_history',
  'photo_import_raw', 'photo_write_metadata', 'photo_strip_metadata',
  'photo_export_metadata_manifest', 'photo_generate_layer', 'photo_export_skill_pack',
  'photo_fix_ecommerce_compliance', 'photo_edit_generate', 'photo_generate_candidates', 'photo_apply_annotations', 'photo_privacy_redact'
]);
const UNDOABLE_TOOLS = new Set([
  'photo_apply_adjustment', 'photo_apply_filter', 'photo_set_layer_properties', 'photo_add_layer',
  'photo_duplicate_layer', 'photo_delete_layer', 'photo_add_text', 'photo_add_shape',
  'photo_move_layer', 'photo_crop_document', 'photo_set_selection', 'photo_update_text',
  'photo_resize_document', 'photo_add_adjustment_layer', 'photo_update_adjustment_layer',
  'photo_add_mask', 'photo_remove_mask', 'photo_create_group', 'photo_set_group_properties',
  'photo_set_layer_group', 'photo_remove_group', 'photo_select_subject', 'photo_remove_background',
  'photo_replace_background', 'photo_replace_text', 'photo_redact_sensitive',
  'photo_replace_region_with_image', 'photo_replace_red_boxes_with_image', 'photo_restore_snapshot',
  'photo_import_generated_layer', 'photo_generate_layer'
  , 'photo_edit_generate', 'photo_generate_candidates'
]);

function toolCatalogMeta(tool) {
  const name = String(tool && tool.name || '');
  const readOnly = READ_ONLY_TOOLS.has(name);
  const destructive = DESTRUCTIVE_TOOLS.has(name);
  const noDocument = new Set([
    'photo_open_image', 'photo_list_documents', 'photo_import_psd', 'photo_new_document',
    'photo_close_document', 'photo_export_report', 'photo_pick_best', 'photo_list_templates',
    'photo_probe_raw_tools', 'photo_import_raw', 'photo_read_metadata', 'photo_write_metadata',
    'photo_strip_metadata', 'photo_privacy_preview', 'photo_export_metadata_manifest',
    'photo_probe_generation', 'photo_validate_recipe', 'photo_validate_skill_pack',
    'photo_export_skill_pack', 'photo_search_tools', 'photo_get_guide',
    'photo_approve_action', 'photo_batch_apply', 'photo_batch_report'
  ]);
  return {
    readOnly,
    destructive,
    undoable: UNDOABLE_TOOLS.has(name),
    requires_document: !noDocument.has(name) && !name.startsWith('photo_task_') && !name.startsWith('photo_permission_'),
    preconditions: name === 'photo_replace_text' || name === 'photo_redact_sensitive' ? ['先调用 photo_detect_text 或提供 bbox'] :
      (name === 'photo_assert' || name === 'photo_diff' || name === 'photo_edit_report') ? ['先打开文档，最好先创建 photo_snapshot'] :
      (name === 'photo_restore_snapshot' || name === 'photo_goto_history') ? ['提供有效 snapshot_id 或 history_index'] : []
  };
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function resolveUserPath(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) throw new Error('缺少文件路径。');
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
  if (s === '~') s = os.homedir();
  else if (s.startsWith('~/') || s.startsWith('~\\')) s = path.join(os.homedir(), s.slice(2));
  return path.resolve(s);
}

function resolvePermissionRoot(raw) {
  let value = String(raw == null ? '' : raw).trim();
  if (!value || value.length > 4096) throw new Error('授权目录路径无效。');
  if (value === '~') value = os.homedir();
  else if (value.startsWith('~/') || value.startsWith('~\\')) value = path.join(os.homedir(), value.slice(2));
  if (!path.isAbsolute(value)) throw new Error('授权目录必须是绝对路径或以 ~ 开头：' + value);
  return path.resolve(value);
}

function recipeRequiresApproval(recipe, steps) {
  if (recipe && recipe.approval && recipe.approval.required) return true;
  const base = recipe && typeof recipe === 'object' ? recipe : {};
  const normalized = Object.assign({}, base, {
    approval: base.approval && typeof base.approval === 'object'
      ? base.approval
      : { required: false, before: [] }
  });
  return (Array.isArray(steps) ? steps : []).some((step) => WorkflowPack.requiresApproval(normalized, step || {}));
}

function mimeForFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.bmp') return 'image/bmp';
  return null;
}

async function fileToDataUrl(filePath) {
  const st = await fsp.stat(filePath);
  if (!st.isFile()) throw new Error('不是文件：' + filePath);
  if (st.size > MAX_IMAGE_BYTES) throw new Error('图片超过 100 MB 上限：' + filePath);
  const mime = mimeForFile(filePath);
  if (!mime) throw new Error('不支持的图片类型（仅支持 PNG/JPG/JPEG/WebP/GIF/BMP）：' + filePath);
  const buf = await fsp.readFile(filePath);
  return { dataUrl: 'data:' + mime + ';base64,' + buf.toString('base64'), size: st.size, mime };
}

function dataUrlToBuffer(dataUrl) {
  const m = String(dataUrl || '').match(/^data:([^;,]+)?(?:;[^,]*)?;base64,(.*)$/s);
  if (!m) throw new Error('无效的 data URL。');
  return { mime: m[1] || 'application/octet-stream', buf: Buffer.from(m[2], 'base64') };
}

async function writeBufferNoFollow(target, data) {
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW || 0);
  const handle = await fsp.open(target, flags, 0o666);
  try { await handle.writeFile(data); }
  finally { await handle.close(); }
}

async function writeDataUrl(target, dataUrl) {
  const parsed = dataUrlToBuffer(dataUrl);
  await writeFileAtomic(target, parsed.buf);
  return { bytes: parsed.buf.length, mime: parsed.mime };
}

async function writeFileAtomic(target, data) {
  const tmp = target + '.tmp-' + process.pid + '-' + crypto.randomBytes(6).toString('hex');
  try {
    await writeBufferNoFollow(tmp, Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
    try { await fsp.rename(tmp, target); }
    catch (err) {
      if (!['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(err && err.code)) throw err;
      await fsp.rm(target, { force: true });
      await fsp.rename(tmp, target);
    }
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

async function copyFileAtomic(source, target) {
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const tmp = target + '.tmp-' + process.pid + '-' + crypto.randomBytes(5).toString('hex');
  try {
    await fsp.copyFile(source, tmp);
    try { await fsp.rename(tmp, target); }
    catch (err) {
      if (!['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(err && err.code)) throw err;
      await fsp.rm(target, { force: true });
      await fsp.rename(tmp, target);
    }
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function substituteVars(value, vars) {
  if (typeof value === 'string') return value.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (m, k) => (vars && vars[k] != null ? String(vars[k]) : m));
  if (Array.isArray(value)) return value.map((v) => substituteVars(v, vars));
  if (isObj(value)) { const out = {}; for (const k of Object.keys(value)) out[k] = substituteVars(value[k], vars); return out; }
  return value;
}

function createMcpCore(options) {
  const app = options.app;
  const win = options.window;
  const execute = (expr) => win.webContents.executeJavaScript(expr, true);
  let readyPromise = null;
  let toolsPromise = null;
  const runtimeState = RuntimeState.createRuntimeState(app);
  const instanceId = 'mcp_' + process.pid + '_' + crypto.randomBytes(4).toString('hex');
  const sharedPermission = runtimeState.getPermission();
  const permission = {
    mode: sharedPermission.mode,
    roots: sharedPermission.roots.slice(),
    tokens: new Map(),
    source_path: null,
    paused: sharedPermission.paused,
    updated_at: sharedPermission.updated_at || new Date().toISOString(),
    shared_updated_at: sharedPermission.updated_at || null
  };
  const batchTasks = new Map();
  let batchTaskSeq = 0;
  let controlTimer = null;
  let processingControls = false;

  function batchTaskPublic(task) {
    return {
      task_id: task.id,
      owner_id: task.owner_id || null,
      kind: task.kind,
      status: task.status,
      created_at: task.created_at,
      updated_at: task.updated_at,
      started_at: task.started_at,
      finished_at: task.finished_at,
      error: task.error || null,
      report_error: task.report_error || null,
      paused: Boolean(task.paused),
      cancel_requested: Boolean(task.cancel_requested),
      progress: {
        total: task.items.length,
        queued: task.items.filter((i) => i.status === 'queued').length,
        running: task.items.filter((i) => i.status === 'running').length,
        succeeded: task.items.filter((i) => i.status === 'succeeded').length,
        failed: task.items.filter((i) => i.status === 'failed').length,
        skipped: task.items.filter((i) => i.status === 'skipped').length
      },
      output_dir: task.output_dir,
      artifacts: task.artifacts || null,
      items: task.items.map((i) => ({
        id: i.id, input: i.input, output: i.output, status: i.status,
        attempts: i.attempts, error: i.error || null,
        started_at: i.started_at || null, finished_at: i.finished_at || null,
        width: i.width || null, height: i.height || null, bytes: i.bytes || null
      }))
    };
  }

  function batchTaskSummary(task) {
    const p = batchTaskPublic(task);
    return Object.assign({ ok: task.status === 'succeeded' || task.status === 'partial' || task.status === 'running' || task.status === 'queued' || task.status === 'paused' || task.status === 'cancelled' }, p);
  }

  function taskSummaryFromPublic(task) {
    const value = task && typeof task === 'object' ? task : {};
    return Object.assign({ ok: ['succeeded', 'partial', 'running', 'queued', 'paused', 'cancelled'].includes(value.status) }, value);
  }

  function persistTask(task) {
    try {
      runtimeState.writeTask(batchTaskPublic(task));
      delete task.persistence_error;
    } catch (error) {
      task.persistence_error = error && error.message ? error.message : String(error);
    }
  }

  function syncSharedPermission() {
    const shared = runtimeState.getPermission();
    if (!shared.updated_at || shared.updated_at === permission.shared_updated_at) return;
    permission.mode = shared.mode;
    permission.roots = shared.roots.slice();
    permission.paused = shared.paused;
    permission.tokens.clear();
    permission.updated_at = shared.updated_at;
    permission.shared_updated_at = shared.updated_at;
  }

  async function applyTaskAction(task, action, payload) {
    const args = isObj(payload) ? payload : {};
    if (action === 'cancel') {
      task.cancel_requested = true;
      task.updated_at = new Date().toISOString();
      for (const item of task.items) {
        if (item.status === 'queued') {
          item.status = 'skipped';
          item.error = 'cancelled';
          item.finished_at = task.updated_at;
        }
      }
      persistTask(task);
      return batchTaskSummary(task);
    }
    if (action === 'pause') {
      task.paused = true;
      if (task.status === 'running') task.status = 'paused';
      task.updated_at = new Date().toISOString();
      persistTask(task);
      return batchTaskSummary(task);
    }
    if (action === 'resume') {
      task.paused = false;
      task.cancel_requested = false;
      task.updated_at = new Date().toISOString();
      if (task.status === 'paused' && !task.running) {
        task.running = true;
        runBatchTask(task).catch((error) => {
          task.running = false;
          task.status = 'failed';
          task.error = error && error.message ? error.message : String(error);
          task.finished_at = new Date().toISOString();
          task.updated_at = task.finished_at;
          persistTask(task);
        });
      } else if (task.status === 'paused') {
        task.status = 'running';
      }
      persistTask(task);
      return batchTaskSummary(task);
    }
    if (action === 'retry') {
      for (const item of task.items) {
        if (item.status === 'failed' || item.status === 'skipped') {
          item.status = 'queued';
          item.error = null;
          item.started_at = null;
          item.finished_at = null;
        }
      }
      task.cancel_requested = false;
      task.paused = false;
      task.finished_at = null;
      task.status = 'queued';
      task.updated_at = new Date().toISOString();
      persistTask(task);
      if (!task.running) {
        task.running = true;
        if (args.wait === false || args.async === true) {
          runBatchTask(task).catch((error) => {
            task.running = false;
            task.status = 'failed';
            task.error = error && error.message ? error.message : String(error);
            task.finished_at = new Date().toISOString();
            task.updated_at = task.finished_at;
            persistTask(task);
          });
        } else {
          await runBatchTask(task);
        }
      }
      return batchTaskSummary(task);
    }
    return { ok: false, error: '不支持的任务操作：' + action };
  }

  async function processTaskControls() {
    if (processingControls) return;
    processingControls = true;
    try {
      const now = Date.now();
      for (const command of runtimeState.listControls()) {
        const task = batchTasks.get(String(command.task_id || ''));
        const owner = String(command.owner_id || '');
        const expires = Date.parse(String(command.expires_at || ''));
        if (!Number.isFinite(expires) || expires <= now) { runtimeState.removeControl(command.file); continue; }
        if (!task || !owner || owner !== instanceId || task.owner_id !== owner) continue;
        runtimeState.removeControl(command.file);
        await applyTaskAction(task, command.action, Object.assign({}, command.payload || {}, { wait: false, async: true }));
      }
    } catch (_) {
      /* Controls are best-effort; the MCP tools remain the authoritative path. */
    } finally {
      processingControls = false;
    }
  }

  function startTaskControlWatcher() {
    if (controlTimer) return;
    controlTimer = setInterval(() => { void processTaskControls(); }, 250);
    if (controlTimer && typeof controlTimer.unref === 'function') controlTimer.unref();
  }

  function permissionPublic() {
    const now = Date.now();
    for (const [key, token] of permission.tokens) if (token.expires_at_ms <= now) permission.tokens.delete(key);
    return {
      mode: permission.mode,
      paused: permission.paused,
      roots: permission.roots.slice(),
      approvals: Array.from(permission.tokens.values()).map((t) => ({ token: t.token, action: t.action, path: t.path, expires_at: new Date(t.expires_at_ms).toISOString() })),
      updated_at: permission.updated_at,
      policy: Object.assign({}, RuntimeState.PERMISSION_POLICY)
    };
  }

  function realPathForCheck(raw) {
    const input = String(raw == null ? '' : raw);
    const splitParts = (value) => String(value || '')
      .split(path.sep === '\\' ? /[\\/]+/ : /\/+/)
      .filter(Boolean);
    const parsedInput = path.parse(input);
    let current;
    let queue;
    if (parsedInput.root) {
      current = parsedInput.root;
      queue = splitParts(input.slice(parsedInput.root.length));
    } else {
      const cwd = process.cwd();
      const parsedCwd = path.parse(cwd);
      current = parsedCwd.root || path.sep;
      queue = splitParts(cwd.slice(current.length)).concat(splitParts(input));
    }
    let linkDepth = 0;
    while (queue.length) {
      const part = queue.shift();
      if (!part || part === '.') continue;
      if (part === '..') {
        current = path.dirname(current);
        continue;
      }
      const next = path.join(current, part);
      let stat = null;
      try { stat = fs.lstatSync(next); }
      catch (err) {
        if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) stat = null;
        else throw err;
      }
      if (stat && stat.isSymbolicLink()) {
        if (++linkDepth > 40) throw new Error('符号链接嵌套过深，无法安全解析路径：' + input);
        let target;
        try { target = fs.readlinkSync(next); }
        catch (err) { throw new Error('无法读取符号链接：' + next + ' — ' + ((err && err.message) || err)); }
        if (!target) throw new Error('符号链接目标为空：' + next);
        const parsedTarget = path.parse(target);
        if (parsedTarget.root) {
          current = parsedTarget.root;
          queue.unshift(...splitParts(target.slice(parsedTarget.root.length)));
        } else {
          queue.unshift(...splitParts(target));
        }
        continue;
      }
      if (stat) {
        try { current = fs.realpathSync.native(next); }
        catch (_) {
          try { current = fs.realpathSync(next); }
          catch (_) { current = next; }
        }
      } else {
        current = next;
      }
    }
    const resolvedPath = current;
    try { return fs.realpathSync.native(resolvedPath); }
    catch (_) {
      try { return fs.realpathSync(resolvedPath); }
      catch (_) { return resolvedPath; }
    }
  }

  function pathInside(root, target) {
    const rel = path.relative(realPathForCheck(root), realPathForCheck(target));
    return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
  }

  async function assertNoSymlinkComponents(base, relative) {
    const root = path.resolve(base);
    const parts = String(relative || '').split(path.sep === '\\' ? /[\\/]+/ : /\/+/).filter(Boolean);
    let current = root;
    let stat = null;
    try { stat = await fsp.lstat(current); }
    catch (err) { if (!err || err.code !== 'ENOENT') throw err; }
    if (stat && stat.isSymbolicLink()) throw new Error('技能包输出目录不能是符号链接：' + current);
    if (stat && !stat.isDirectory()) throw new Error('技能包输出目录不是普通目录：' + current);
    for (let index = 0; index < parts.length; index++) {
      current = path.join(current, parts[index]);
      try { stat = await fsp.lstat(current); }
      catch (err) {
        if (err && err.code === 'ENOENT') { stat = null; continue; }
        throw err;
      }
      if (stat.isSymbolicLink()) throw new Error('技能包输出路径不能经过符号链接：' + current);
      if (index < parts.length - 1 && !stat.isDirectory()) throw new Error('技能包输出路径中的父级不是目录：' + current);
      if (index === parts.length - 1 && stat.isDirectory()) throw new Error('技能包目标路径是目录：' + current);
    }
  }

  function isProtectedRuntimePath(raw) {
    return Boolean(raw) && pathInside(runtimeState.rootDir, raw);
  }

  function createInternalApproval(scope) {
    const src = scope && typeof scope === 'object' ? scope : {};
    return {
      [INTERNAL_APPROVAL]: true,
      roots: Array.isArray(src.roots) ? src.roots.map((root) => realPathForCheck(root)) : null
    };
  }

  function internalApprovalAllows(scope, target) {
    if (!scope || scope[INTERNAL_APPROVAL] !== true || !target) return false;
    if (scope.roots == null) return permission.mode === 'draft';
    return scope.roots.some((root) => pathInside(root, target));
  }

  function permissionCheckPath(rawTarget) {
    if (!permission.roots.length) return false;
    const target = realPathForCheck(rawTarget);
    return permission.roots.some((root) => pathInside(root, target));
  }

  function permissionRequire(action, target, args, internalApproval, options = {}) {
    if (permission.paused) return { ok: false, error: 'MCP 权限处于 paused 状态，文件操作已暂停。调用 photo_set_permission_mode 可恢复。' };
    const abs = target ? path.resolve(target) : null;
    if (abs && isProtectedRuntimePath(abs)) {
      return { ok: false, error: '禁止通过 MCP 写入运行时状态目录：' + abs };
    }
    if (permission.mode === 'controlled' && abs && !permissionCheckPath(abs)) {
      return { ok: false, error: '受控编辑模式只允许写入已授权目录：' + permission.roots.join(', ') };
    }
    if (internalApproval && internalApproval[INTERNAL_APPROVAL] === true && abs && !internalApprovalAllows(internalApproval, abs)) {
      return { ok: false, error: '该内部步骤只能写入本次批准的输出范围：' + abs };
    }
    let approvalPath = null;
    if (permission.mode === 'approval') {
      if (!internalApprovalAllows(internalApproval, abs)) {
        if (options.approvalPath) {
          const approved = realPathForCheck(options.approvalPath);
          const derivedFrom = options.derivedFrom ? realPathForCheck(options.derivedFrom) : null;
          const targetReal = realPathForCheck(abs);
          if (!derivedFrom || derivedFrom !== approved || path.dirname(targetReal) !== path.dirname(approved)) {
            return { ok: false, error: '派生输出超出本次审批范围：' + abs };
          }
          approvalPath = path.resolve(options.approvalPath);
        } else {
          const tokenText = String((args && (args.approval_token || args.approvalToken)) || '');
          const token = tokenText ? permission.tokens.get(tokenText) : null;
          if (!token || token.expires_at_ms <= Date.now() || token.action !== action || (token.path && abs && realPathForCheck(token.path) !== realPathForCheck(abs))) {
            return { ok: false, error: '当前是 approval 模式：请先调用 photo_approve_action，并在本次操作传入 approval_token。' };
          }
          approvalPath = token.path ? path.resolve(token.path) : null;
          permission.tokens.delete(tokenText);
        }
      }
    }
    if (permission.mode === 'draft' && abs && permission.source_path && realPathForCheck(permission.source_path) === realPathForCheck(abs)) {
      return { ok: false, error: '草稿模式禁止覆盖原文件：' + abs + '。请换新路径，或切到 approval/controlled 并完成审批。' };
    }
    return { ok: true, approval_path: approvalPath };
  }

  function permissionRequireFresh(action, target, args, options = {}, internalApproval) {
    const abs = path.resolve(target);
    const perm = permissionRequire(action, abs, args, internalApproval, options);
    if (!perm.ok) return perm;
    let linkStat = null;
    try { linkStat = fs.lstatSync(abs); }
    catch (err) { if (!err || err.code !== 'ENOENT') return { ok: false, error: '无法安全检查输出路径：' + ((err && err.message) || err) }; }
    if (linkStat && linkStat.isSymbolicLink()) {
      return { ok: false, error: '输出路径不能是符号链接：' + abs };
    }
    if (linkStat && !linkStat.isFile()) {
      return { ok: false, error: '输出路径必须是普通文件：' + abs };
    }
    if (linkStat && options.rejectHardlink === true && linkStat.nlink > 1) {
      return { ok: false, error: '输出路径不能是硬链接：' + abs };
    }
    const exists = Boolean(linkStat);
    if (exists && options.allowExisting === true && args.overwrite !== true) {
      return { ok: true, exists: true, skipped: true, approval_path: perm.approval_path || null };
    }
    if (exists && args.overwrite !== true) {
      return { ok: false, error: '输出文件已存在；如需覆盖请显式传入 overwrite:true：' + abs };
    }
    if (exists && permission.mode === 'draft') {
      return { ok: false, error: '草稿模式禁止覆盖已有文件：' + abs + '。请换新路径，或切到 approval/controlled 并完成审批。' };
    }
    if (options.sourcePath && realPathForCheck(options.sourcePath) === realPathForCheck(abs) && permission.mode === 'draft') {
      return { ok: false, error: '草稿模式禁止覆盖源文件：' + abs };
    }
    return { ok: true, exists, approval_path: perm.approval_path || null };
  }

  function checkFreshTargets(targets, args) {
    for (const raw of Array.isArray(targets) ? targets : [targets]) {
      const target = path.resolve(raw);
      if (!fs.existsSync(target)) continue;
      if (args.overwrite !== true) {
        return { ok: false, error: '输出文件已存在；如需覆盖请显式传入 overwrite:true：' + target };
      }
      if (permission.mode === 'draft') {
        return { ok: false, error: '草稿模式禁止覆盖已有文件：' + target + '。请换新路径，或切到 approval/controlled 并完成审批。' };
      }
    }
    return { ok: true };
  }

  function networkPermission(action, args, context, internalApproval) {
    if (args.allow_network === false) return { ok: false, error: 'allow_network:false 已禁用本次生成后端连接。' };
    if (!context.local && args.allow_network !== true) {
      return {
        ok: false,
        error: '该端点位于网络地址（' + context.host + '），请求会离开本机。请确认后显式传入 allow_network:true。',
        safety: {
          local: false,
          dataPath: context.dataPath,
          privacyNotice: context.privacyNotice,
          licenseHint: context.licenseHint
        }
      };
    }
    const perm = permissionRequire(action, null, args);
    if (!perm.ok) return perm;
    return { ok: true };
  }

  async function loadRecipe(args, validationOptions = {}) {
    args = args || {};
    let recipe = args.recipe;
    if (typeof recipe === 'string') {
      const p = resolveUserPath(recipe);
      try { recipe = JSON.parse(await fsp.readFile(p, 'utf8')); }
      catch (err) { return { error: '无法读取配方文件：' + p + ' — ' + (err && err.message || err) }; }
    }
    if (!recipe && args.template_id) {
      const templateId = String(args.template_id);
      if (!/^[A-Za-z0-9._-]+$/.test(templateId)) return { error: 'template_id 格式无效：' + templateId };
      const p = path.join(__dirname, 'recipes', templateId + '.json');
      try { recipe = JSON.parse(await fsp.readFile(p, 'utf8')); }
      catch (err) { return { error: '找不到模板：' + args.template_id }; }
    }
    if (!recipe || !isObj(recipe)) return { error: '缺少 recipe（对象或 .psrecipe 文件路径）或 template_id。' };
    const checked = WorkflowPack.validateRecipe(recipe, validationOptions);
    if (!checked.ok) return { error: '配方校验失败：' + checked.errors.join('；'), validation: checked };
    const normalized = checked.recipe;
    const steps = Array.isArray(normalized.steps) ? normalized.steps : [];
    const outputs = Array.isArray(normalized.outputs) && normalized.outputs.length ? normalized.outputs : null;
    const vars = Object.assign({}, normalized.vars || {}, normalized.variables || {});
    return {
      name: normalized.name || null, description: normalized.description || '',
      steps, outputs, vars, recipe: normalized, validation: checked
    };
  }

  async function runRecipeAssertions(assertions, context) {
    const list = Array.isArray(assertions) ? assertions : [];
    if (!list.length) return { ok: true, passed: 0, failed: 0, checks: [] };
    const nativeTypes = new Set(['size', 'pixel', 'region_color', 'no_red_boxes', 'layer_exists', 'layer_count', 'history_contains']);
    const native = [];
    const generic = [];
    for (const assertion of list) {
      const type = String(assertion && assertion.type || '').toLowerCase();
      const isNative = nativeTypes.has(type) || (type === 'text_contains' && assertion.path == null && assertion.actual == null);
      if (isNative) native.push(assertion);
      else generic.push(assertion);
    }
    let nativeResult = null;
    if (native.length) {
      nativeResult = await callTool('photo_assert', { checks: native, rollback_on_fail: false });
    }
    const genericChecks = generic.map((assertion) => WorkflowPack.evaluateAssertion(assertion, context || {}));
    const checks = []
      .concat(nativeResult && Array.isArray(nativeResult.checks) ? nativeResult.checks : [])
      .concat(genericChecks);
    const failed = checks.filter((check) => check && check.ok === false).length
      + (nativeResult && nativeResult.ok === false && !(nativeResult.checks || []).some((check) => check.ok === false) ? 1 : 0);
    return {
      ok: failed === 0,
      passed: checks.filter((check) => check && check.ok !== false).length,
      failed,
      checks,
      native: nativeResult,
      generic: genericChecks
    };
  }

  async function waitForRenderer() {
    const start = Date.now();
    while (Date.now() - start < 60000) {
      if (!win || win.isDestroyed()) throw new Error('PhotoStudio 窗口已关闭。');
      try {
        const ok = await execute('Boolean(window.__photoStudioReady && window.PhotoStudioMcp)');
        if (ok) return true;
      } catch (_) { /* not loaded yet */ }
      await sleep(100);
    }
    throw new Error('PhotoStudio renderer 未在 60 秒内就绪。');
  }

  function ensureReady() {
    if (!readyPromise) {
      readyPromise = (async () => {
        await waitForRenderer();
        await execute('window.PhotoStudioMcp.resetWorkspace()');
        return true;
      })();
    }
    return readyPromise;
  }

  function getTools() {
    if (!toolsPromise) {
      toolsPromise = ensureReady().then(() => execute('window.PhotoStudioMcp.listTools()')).then((tools) => {
        const list = Array.isArray(tools) ? tools.slice() : [];
        const have = new Set(list.map((t) => t && t.name));
        for (const def of complianceLib.COMPLIANCE_TOOLS) if (!have.has(def.name)) list.push(def);
        for (const def of GENERATION_TASK_TOOLS) if (!have.has(def.name)) list.push(def);
        for (const def of ANNOTATION_PRIVACY_TOOLS) if (!have.has(def.name)) list.push(def);
        for (const def of catalogLib.CATALOG_TOOLS) if (!have.has(def.name)) list.push(def);
        return list.map((tool) => {
          const meta = toolCatalogMeta(tool);
          return Object.assign({}, tool, {
            annotations: Object.assign({}, tool.annotations || {}, {
              readOnlyHint: meta.readOnly,
              destructiveHint: meta.destructive,
              idempotentHint: meta.readOnly || tool.name === 'photo_export_image' || tool.name === 'photo_export_report',
              openWorldHint: tool.name === 'photo_probe_generation' || tool.name === 'photo_generate_layer'
            }),
            metadata: meta
          });
        });
      });
    }
    return toolsPromise;
  }

  /* ------------------------------------------------------------------ */
  /* 电商主图合规检查 / 一键修复（P0 · trbb0h）                            */
  /* 生成任务层：inpaint/outpaint/upscale/remove_object + 多模型并排      */
  /* 电商主图合规检查 / 一键修复（P0 · trbb0h）                            */
  /* 生成任务层：inpaint/outpaint/upscale/remove_object + 多模型并排      */
  /* 标注驱动 2.0 + 隐私体检（P1 · ta1z9l）                               */
  /* ------------------------------------------------------------------ */

  async function captureActivePng() {
    const exp = await execute('window.PhotoStudioMcp.exportData("png")');
    if (!exp || exp.ok === false || !exp.dataUrl) throw new Error((exp && exp.error) || '无法导出当前文档。');
    const m = String(exp.dataUrl).match(/^data:([^;,]+)?(?:;[^,]*)?;base64,(.*)$/s);
    if (!m) throw new Error('导出数据无效。');
    return Buffer.from(m[2], 'base64');
  }

  async function ecommerceOcrText(args) {
    if (args && args.ocr === false) return null;
    try {
      const r = await callTool('photo_detect_text', {});
      if (r && r.ok !== false && Array.isArray(r.lines)) return r.lines.map((l) => l.text || '').filter(Boolean);
    } catch (_) { /* OCR is optional */ }
    return null;
  }

  async function runEcommerceCompliance(args) {
    const buf = await captureActivePng();
    const { PNG } = require('pngjs');
    const png = PNG.sync.read(buf);
    const ocrText = await ecommerceOcrText(args);
    const report = complianceLib.checkEcommerceCompliance({
      width: png.width, height: png.height, rgba: png.data, ocrText,
      preset: args.preset, options: args,
      bytes: args.bytes, format: args.format
    });
    try {
      const st = await callTool('photo_get_document_state', {});
      if (st && st.ok !== false) report.document = st.name || null;
    } catch (_) { /* optional */ }
    report.ocr_ran = Array.isArray(ocrText);
    return report;
  }

  async function fixEcommerceCompliance(args) {
    const cfg = complianceLib.resolveConfig(args.preset, args);
    const size = Math.max(64, Math.min(4000, Math.round(Number(args.size) || cfg.targetSize)));
    const before = await runEcommerceCompliance(Object.assign({}, args, { ocr: true }));
    const actions = [];
    const whiteCheck = before.checks.find((c) => c.id === 'white_background');
    const transCheck = before.checks.find((c) => c.id === 'no_transparency');
    if ((whiteCheck && !whiteCheck.ok) || (transCheck && !transCheck.ok)) {
      // Remove the background (keeps the subject, makes the background transparent);
      // composeOnWhiteSquare below then composites it over pure white.
      const rm = await callTool('photo_remove_background', {});
      if (rm && rm.ok !== false) actions.push('photo_remove_background → 透明背景（随后合成到白底）');
      else actions.push('photo_remove_background 未能自动抠图（' + ((rm && rm.error) || 'unknown') + '）；继续按白底方图合成。');
    }
    const buf = await captureActivePng();
    const outBuf = complianceLib.composeOnWhiteSquare(buf, size, { margin: 0.04 });
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'photostudio-compliance-'));
    const tmpPath = path.join(tmpDir, 'ecommerce-square-' + size + '.png');
    await fsp.writeFile(tmpPath, outBuf);
    const opened = await callTool('photo_open_image', { path: tmpPath });
    if (!opened || opened.ok === false) {
      return { ok: false, error: (opened && opened.error) || '无法打开修复后的图片。', before, actions, output_path: tmpPath };
    }
    actions.push('白底方图合成 ' + size + '×' + size + '（4% 边距）');
    const after = await runEcommerceCompliance(Object.assign({}, args, { ocr: true }));
    return {
      ok: after.ok === true,
      fixed: after.ok === true,
      preset: cfg.key,
      size,
      before, after, actions,
      output_path: tmpPath,
      document: after.document || null
    };
  }

  async function importGeneratedArtifact(artifact, importArgs) {
    const mimeExt = /jpeg|jpg/i.test(artifact.mime) ? '.jpg' : /webp/i.test(artifact.mime) ? '.webp' : '.png';
    const target = path.join(os.tmpdir(), 'photostudio-gen-' + process.pid + '-' + crypto.randomBytes(5).toString('hex') + mimeExt);
    const parsed = dataUrlToBuffer(artifact.dataUrl);
    await writeFileAtomic(target, parsed.buf);
    const imported = await callTool('photo_import_generated_layer', Object.assign({ image_path: target }, importArgs));
    return { target, parsed, imported };
  }

  async function editGenerateTool(args) {
    let genMod;
    try { genMod = require('./generation-bridge'); } catch (err) { return { ok: false, error: '生成桥接模块不可用：' + ((err && err.message) || err) }; }
    let st = null;
    try { st = await callTool('photo_get_document_state', {}); } catch (_) { /* optional */ }
    const plan = generationTasks.planEditTask({
      task: args.task || 'edit', prompt: args.prompt, bbox: args.bbox,
      width: args.width, height: args.height,
      docWidth: st && st.width, docHeight: st && st.height,
      scale: args.scale, pad: args.pad
    });
    if (!plan.ok) return plan;
    let context;
    try { context = genMod.providerContext(args.provider, { baseUrl: args.base_url || undefined }); }
    catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    const perm = networkPermission('photo_edit_generate', args, context);
    if (!perm.ok) return perm;
    let image = args.image;
    let basePng = null;
    if (!image) {
      try { basePng = await captureActivePng(); image = 'data:image/png;base64,' + basePng.toString('base64'); }
      catch (err) { return { ok: false, error: '无法读取当前文档作为图生图输入：' + ((err && err.message) || err) }; }
    }
    let generated;
    try {
      generated = await genMod.submitGeneration(args.provider, {
        model: args.model, prompt: plan.prompt, workflow: args.workflow, image,
        width: plan.width, height: plan.height, steps: args.steps, seed: args.seed, clientId: args.client_id
      }, {
        baseUrl: args.base_url || undefined, apiKey: args.api_key, headers: args.headers,
        timeoutMs: args.timeout_ms, pollIntervalMs: args.poll_interval_ms, pollTimeoutMs: args.poll_timeout_ms
      });
    } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    if (!generated || generated.ok === false) return generated || { ok: false, error: '生成请求失败。' };
    if (!generated.artifacts || !generated.artifacts.length) {
      return Object.assign({}, generated, { ok: false, error: '后端响应成功，但没有返回可物化的图片。请检查模型是否支持图像输出，或调整 workflow。' });
    }
    const artifact = generated.artifacts[0];
    const imp = await importGeneratedArtifact(artifact, {
      name: args.name || ((args.model || args.provider) + ' · ' + plan.label),
      model: args.model || null, prompt: plan.prompt,
      seed: generated.requestSummary && generated.requestSummary.seed,
      license: generated.safety && generated.safety.licenseHint,
      fit: args.fit
    });
    let diff = null;
    if (basePng) { try { diff = generationTasks.diffCandidate(basePng, imp.parsed.buf); } catch (_) { /* optional */ } }
    const imported = imp.imported;
    return {
      ok: Boolean(imported && imported.ok !== false),
      task: plan.task, label: plan.label, plan,
      provider: generated.provider,
      output_path: imp.target,
      artifact: { mime: artifact.mime, bytes: artifact.bytes, sha256: artifact.sha256 },
      safety: generated.safety, request_summary: generated.requestSummary,
      diff,
      candidate_id: imported && imported.candidate_id,
      layer_id: imported && imported.layer_id,
      error: imported && imported.ok === false ? imported.error : undefined
    };
  }

  async function generateCandidatesTool(args) {
    let genMod;
    try { genMod = require('./generation-bridge'); } catch (err) { return { ok: false, error: '生成桥接模块不可用：' + ((err && err.message) || err) }; }
    const t = generationTasks.multiModelTargets(args);
    if (!t.ok) return t;
    const prompt = String(args.prompt == null ? '' : args.prompt).trim();
    if (!prompt) return { ok: false, error: '缺少 prompt。' };
    for (const target of t.targets) {
      try {
        const ctx = genMod.providerContext(target.provider, { baseUrl: target.base_url });
        const perm = networkPermission('photo_generate_candidates', target, ctx);
        if (!perm.ok) return perm;
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    }
    let basePng = null;
    try { basePng = await captureActivePng(); } catch (_) { /* no document is fine for text-to-image */ }
    let image = args.image;
    if (!image && basePng && args.with_document !== false) image = 'data:image/png;base64,' + basePng.toString('base64');
    const run = await generationTasks.runMultiModel(t.targets, {
      prompt, image, width: args.width, height: args.height, steps: args.steps, seed: args.seed
    }, { timeoutMs: args.timeout_ms, pollIntervalMs: args.poll_interval_ms, pollTimeoutMs: args.poll_timeout_ms });
    const results = [];
    for (const r of run.results) {
      if (!r.ok || !r.artifacts || !r.artifacts.length) {
        results.push({ name: r.name, provider: r.provider, model: r.model, ok: false, error: r.error || '后端未返回图片', duration_ms: r.duration_ms });
        continue;
      }
      const artifact = r.artifacts[0];
      const imp = await importGeneratedArtifact(artifact, {
        name: (r.model || r.provider) + ' 候选', model: r.model || null, prompt,
        seed: r.request_summary && r.request_summary.seed,
        license: r.safety && r.safety.licenseHint,
        fit: args.fit
      });
      const imported = imp.imported;
      const ok = Boolean(imported && imported.ok !== false);
      let diff = null;
      if (basePng) { try { diff = generationTasks.diffCandidate(basePng, imp.parsed.buf); } catch (_) { /* optional */ } }
      results.push({
        name: r.name, provider: r.provider, model: r.model, ok,
        candidate_id: ok ? imported.candidate_id : null,
        layer_id: ok ? imported.layer_id : null,
        output_path: imp.target,
        artifact: { mime: artifact.mime, bytes: artifact.bytes, sha256: artifact.sha256 },
        diff, duration_ms: r.duration_ms,
        error: ok ? undefined : ((imported && imported.error) || 'import failed')
      });
    }
    const succeeded = results.filter((r) => r.ok).length;
    return {
      ok: succeeded > 0,
      prompt,
      total: results.length, succeeded, failed: results.length - succeeded,
      results,
      comparison: results.filter((r) => r.ok).map((r) => ({
        candidate_id: r.candidate_id, layer_id: r.layer_id, provider: r.provider, model: r.model,
        changed_pixels: r.diff && r.diff.changed_pixels,
        changed_fraction: r.diff && r.diff.changed_fraction,
        bbox: r.diff && r.diff.bbox,
        size_changed: r.diff && r.diff.size_changed
      }))
    };
  }

  async function detectAnnotationsForActiveDoc(args) {
    const buf = await captureActivePng();
    const { PNG } = require('pngjs');
    const png = PNG.sync.read(buf);
    let ocrLines = null;
    if (args.ocr !== false) {
      try {
        const r = await callTool('photo_detect_text', {});
        if (r && r.ok !== false && Array.isArray(r.lines)) ocrLines = r.lines;
      } catch (_) { /* OCR optional */ }
    }
    const annotations = annotationV2.detectAnnotations({ width: png.width, height: png.height, rgba: png.data, ocrLines, min_pixels: args.min_pixels });
    return { annotations, ocrRan: Array.isArray(ocrLines), width: png.width, height: png.height };
  }

  async function detectAnnotationsTool(args) {
    try {
      const out = await detectAnnotationsForActiveDoc(args);
      return { ok: true, count: out.annotations.length, width: out.width, height: out.height, ocr_ran: out.ocrRan, annotations: out.annotations, guidance: annotationV2.guidance() };
    } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  }

  async function applyAnnotationsTool(args) {
    try {
      const detected = await detectAnnotationsForActiveDoc(args);
      if (!detected.annotations.length) return { ok: false, error: '未检测到彩色标注框/标记（支持红/橙/黄/绿/蓝/紫）。', annotations: [] };
      const plan = annotationV2.planActions(detected.annotations, args.actions);
      if (plan.errors && plan.errors.length) return { ok: false, error: plan.errors.join('；'), plan, annotations: detected.annotations };
      const results = [];
      for (const op of plan.ops) {
        let r;
        try { r = await callTool(op.tool, op.args); }
        catch (err) { r = { ok: false, error: (err && err.message) || String(err) }; }
        results.push({ annotation_id: op.annotation_id, color: op.color, action: op.action, target: op.target, tool: op.tool, ok: Boolean(r && r.ok !== false), error: r && r.ok === false ? r.error : undefined, result: r && r.ok !== false ? { layer_id: r.layer_id, redacted: r.redacted, history: r.history } : undefined });
      }
      const applied = results.filter((r) => r.ok).length;
      return {
        ok: applied > 0 && applied === results.length,
        detected: detected.annotations.length,
        applied, failed: results.length - applied,
        skipped: plan.skipped,
        results,
        annotations: detected.annotations
      };
    } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  }

  async function privacyContext(args) {
    let st = null;
    try { st = await callTool('photo_get_document_state', {}); } catch (_) { /* no doc */ }
    const docOpen = Boolean(st && st.ok !== false);
    const source = args.path ? resolveUserPath(args.path) : (docOpen ? (st.file_path || st.filePath || null) : null);
    let ocrText = null;
    if (docOpen && args.ocr !== false) {
      try {
        const r = await callTool('photo_detect_text', {});
        if (r && r.ok !== false && Array.isArray(r.lines)) ocrText = r.lines.map((l) => l.text || '').filter(Boolean);
      } catch (_) { /* OCR optional */ }
    }
    let md = null;
    if (source) {
      try {
        const metadataMod = require('./metadata');
        const info = await metadataMod.readMetadata(source);
        if (info && info.ok !== false) md = info;
      } catch (_) { /* metadata optional */ }
    }
    return { st, docOpen, source, ocrText, md };
  }

  function stripAuditHtml(report) {
    const copy = Object.assign({}, report);
    delete copy.html;
    return copy;
  }

  async function privacyAuditTool(args) {
    try {
      const ctx = await privacyContext(args);
      const report = privacyAudit.auditPrivacy({
        ocrText: ctx.ocrText, metadata: ctx.md, metadata_source: ctx.md && ctx.md.source,
        source: ctx.source, width: ctx.st && ctx.st.width, height: ctx.st && ctx.st.height
      });
      const out = stripAuditHtml(report);
      if (args.report_path) {
        const target = resolveUserPath(args.report_path);
        const perm = permissionRequireFresh('photo_privacy_audit', target, args);
        if (!perm.ok) return perm;
        await writeFileAtomic(target, report.html);
        out.report_path = target;
      }
      return out;
    } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  }

  async function privacyRedactTool(args) {
    try {
      const ctx = await privacyContext(args);
      const before = privacyAudit.auditPrivacy({
        ocrText: ctx.ocrText, metadata: ctx.md, metadata_source: ctx.md && ctx.md.source,
        source: ctx.source, width: ctx.st && ctx.st.width, height: ctx.st && ctx.st.height
      });
      const actions = [];
      let redacted = null;
      if (ctx.docOpen) {
        const r = await callTool('photo_redact_sensitive', { all: args.all !== false, block_size: args.block_size });
        redacted = r && r.ok !== false ? { redacted: r.redacted, matches: r.matches } : { redacted: 0, error: r && r.error };
        actions.push(r && r.ok !== false ? 'photo_redact_sensitive → 打码 ' + (r.redacted || 0) + ' 处' : 'photo_redact_sensitive 失败：' + ((r && r.error) || 'unknown'));
      } else {
        actions.push('未打开文档：跳过图片内文字打码（只处理元数据）。');
      }
      let stripped = null;
      if (ctx.source) {
        const r = await callTool('photo_strip_metadata', { path: ctx.source, output: args.output, overwrite: args.overwrite === true });
        stripped = r;
        actions.push(r && r.ok !== false ? 'photo_strip_metadata → ' + r.path : 'photo_strip_metadata 失败：' + ((r && r.error) || 'unknown'));
      } else {
        actions.push('没有源文件路径：跳过元数据剥离（可传 path）。');
      }
      // Re-audit: OCR again on the redacted document, read metadata from the stripped file.
      let afterOcr = null;
      if (ctx.docOpen) {
        try {
          const r = await callTool('photo_detect_text', {});
          if (r && r.ok !== false && Array.isArray(r.lines)) afterOcr = r.lines.map((l) => l.text || '').filter(Boolean);
        } catch (_) { /* optional */ }
      }
      let afterMd = null;
      const afterSource = stripped && stripped.ok !== false ? stripped.path : ctx.source;
      if (afterSource) {
        try {
          const metadataMod = require('./metadata');
          const info = await metadataMod.readMetadata(afterSource);
          if (info && info.ok !== false) afterMd = info;
        } catch (_) { /* optional */ }
      }
      const after = privacyAudit.auditPrivacy({
        ocrText: afterOcr, metadata: afterMd, metadata_source: afterMd && afterMd.source,
        source: afterSource, width: ctx.st && ctx.st.width, height: ctx.st && ctx.st.height
      });
      const out = {
        ok: after.safe === true || after.score >= before.score,
        improved: after.score > before.score,
        before: stripAuditHtml(before),
        after: stripAuditHtml(after),
        actions,
        redacted,
        stripped: stripped && stripped.ok !== false ? { path: stripped.path, bytes: stripped.bytes, stripped: stripped.stripped, sha256: stripped.sha256 } : stripped,
        output_path: afterSource || null
      };
      if (args.report_path) {
        const target = resolveUserPath(args.report_path);
        const perm = permissionRequireFresh('photo_privacy_redact', target, args);
        if (!perm.ok) return perm;
        await writeFileAtomic(target, after.html);
        out.report_path = target;
      }
      return out;
    } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  }

  /* ------------------------------------------------------------------ */
  /* 轻量目录 / 最近文件（P2 · todyvp）                                    */
  /* ------------------------------------------------------------------ */

  const recentStoreDir = options.app && typeof options.app.getPath === 'function' ? options.app.getPath('userData') : os.tmpdir();
  const recentStore = new catalogLib.RecentStore(path.join(recentStoreDir, 'recent-files.json'), 50);

  async function scanCatalogTool(args) {
    if (!args.dir) return { ok: false, error: 'photo_scan_catalog 需要 dir（绝对目录路径）。' };
    const dir = resolveUserPath(args.dir);
    return await catalogLib.scanFolder(dir, {
      recursive: args.recursive === true,
      limit: args.limit,
      include_raw: args.include_raw === true,
      include_other: args.include_other === true
    });
  }

  function recentFilesTool(args) {
    const action = String(args.action || 'list').trim().toLowerCase();
    if (action === 'add') {
      if (!args.path) return { ok: false, error: 'photo_recent_files add 需要 path。' };
      const p = resolveUserPath(args.path);
      recentStore.add(p);
      return { ok: true, action: 'add', count: recentStore.items.length, items: recentStore.list(args.limit) };
    }
    if (action === 'remove') {
      if (!args.path) return { ok: false, error: 'photo_recent_files remove 需要 path。' };
      recentStore.remove(resolveUserPath(args.path));
      return { ok: true, action: 'remove', count: recentStore.items.length, items: recentStore.list(args.limit) };
    }
    if (action === 'clear') {
      recentStore.clear();
      return { ok: true, action: 'clear', count: 0, items: [] };
    }
    if (action !== 'list') return { ok: false, error: '未知 action：' + action + '（可用 list / add / remove / clear）' };
    const items = recentStore.list(args.limit);
    return { ok: true, action: 'list', count: items.length, store: recentStore.file, items };
  }

  async function callTool(name, args, internalApproval) {
    await ensureReady();
    args = isObj(args) ? args : {};
    name = String(name || '');
    if (Object.prototype.hasOwnProperty.call(args, '_internal_approved')) {
      return { ok: false, error: '_internal_approved 是保留字段，不能由调用方传入。' };
    }
    syncSharedPermission();

    if (permission.paused && !['photo_permission_status', 'photo_set_permission_mode', 'photo_approve_action', 'photo_task_list', 'photo_task_status', 'photo_task_cancel', 'photo_search_tools', 'photo_get_guide'].includes(name)) {
      return { ok: false, error: 'MCP 权限处于 paused 状态。先调用 photo_set_permission_mode 恢复。' };
    }

    if (name === 'photo_check_ecommerce_compliance') return await runEcommerceCompliance(args);
    if (name === 'photo_fix_ecommerce_compliance') return await fixEcommerceCompliance(args);

    if (name === 'photo_permission_status') return Object.assign({ ok: true }, permissionPublic());

    if (name === 'photo_set_permission_mode') {
      const mode = String(args.mode || '').toLowerCase();
      if (!['draft', 'approval', 'controlled', 'paused'].includes(mode)) return { ok: false, error: 'mode 只能是 draft / approval / controlled / paused。' };
      let nextRoots = permission.roots.slice();
      if (Array.isArray(args.roots)) {
        try {
          nextRoots = Array.from(new Set(args.roots
            .map((root) => String(root == null ? '' : root).trim())
            .filter(Boolean)
            .map(resolvePermissionRoot))).slice(0, 50);
        }
        catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
      } else if (args.root) {
        try { nextRoots = [resolvePermissionRoot(args.root)]; }
        catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
      }
      permission.mode = mode;
      permission.paused = mode === 'paused';
      permission.roots = nextRoots;
      permission.tokens.clear();
      permission.updated_at = new Date().toISOString();
      permission.shared_updated_at = permission.updated_at;
      runtimeState.setPermission({
        mode: permission.mode,
        roots: permission.roots,
        updated_at: permission.updated_at
      });
      return Object.assign({ ok: true }, permissionPublic());
    }

    if (name === 'photo_approve_action') {
      const action = String(args.action || '').trim();
      if (!action) return { ok: false, error: 'photo_approve_action 需要 action，例如 photo_export_image / photo_save_project / photo_batch_apply。' };
      if (action === 'photo_batch_apply' && !args.path) {
        return { ok: false, error: 'photo_batch_apply 审批必须指定 path（输出目录或授权范围）。' };
      }
      const ttl = Math.max(1000, Math.min(3600000, Number(args.ttl_ms) || 600000));
      const token = crypto.randomBytes(18).toString('base64url');
      const target = args.path ? resolveUserPath(args.path) : null;
      const entry = { token, action, path: target, expires_at_ms: Date.now() + ttl, created_at: new Date().toISOString() };
      permission.tokens.set(token, entry);
      return { ok: true, approval_token: token, action, path: target, expires_at: new Date(entry.expires_at_ms).toISOString(), one_time: true };
    }

    if (name === 'photo_task_list') {
      const local = Array.from(batchTasks.values()).map(batchTaskSummary);
      const seen = new Set(local.map((task) => task.task_id));
      const stored = runtimeState.listTasks(50).filter((task) => !seen.has(task.task_id)).map(taskSummaryFromPublic);
      return {
        ok: true,
        tasks: local.concat(stored).sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || ''))).slice(0, 50)
      };
    }

    if (name === 'photo_task_status') {
      const task = batchTasks.get(String(args.task_id || ''));
      if (!task) {
        const stored = runtimeState.getTask(args.task_id);
        if (stored) return taskSummaryFromPublic(stored);
        return { ok: false, error: '找不到 task_id：' + (args.task_id || '') };
      }
      return batchTaskSummary(task);
    }

    if (name === 'photo_task_cancel') {
      const task = batchTasks.get(String(args.task_id || ''));
      if (!task) return { ok: false, error: '找不到 task_id：' + (args.task_id || '') };
      return await applyTaskAction(task, 'cancel', args);
    }

    if (name === 'photo_task_pause') {
      const task = batchTasks.get(String(args.task_id || ''));
      if (!task) return { ok: false, error: '找不到 task_id：' + (args.task_id || '') };
      return await applyTaskAction(task, 'pause', args);
    }

    if (name === 'photo_task_resume') {
      const task = batchTasks.get(String(args.task_id || ''));
      if (!task) return { ok: false, error: '找不到 task_id：' + (args.task_id || '') };
      return await applyTaskAction(task, 'resume', args);
    }

    if (name === 'photo_task_retry') {
      const task = batchTasks.get(String(args.task_id || ''));
      if (!task) return { ok: false, error: '找不到 task_id：' + (args.task_id || '') };
      return await applyTaskAction(task, 'retry', args);
    }

    if (name === 'photo_batch_report') {
      const task = batchTasks.get(String(args.task_id || ''));
      if (!task) return { ok: false, error: '找不到 task_id：' + (args.task_id || '') };
      if (args.directory) {
        const dir = resolveUserPath(args.directory);
        const perm = permissionRequire('photo_batch_report', dir, args, internalApproval);
        if (!perm.ok) return perm;
        try {
          const artifacts = await writeBatchReport(task, dir, null, { overwrite: args.overwrite === true });
          task.artifacts = artifacts;
          persistTask(task);
          return Object.assign({ ok: true }, batchTaskSummary(task), { artifacts });
        } catch (err) {
          return { ok: false, error: (err && err.message) || String(err) };
        }
      }
      return Object.assign({ ok: true }, batchTaskSummary(task));
    }

    if (name === 'photo_search_tools') {
      const query = String(args.query || '').trim().toLowerCase();
      const limit = Math.max(1, Math.min(30, Math.round(Number(args.limit) || 12)));
      const tools = await getTools();
      const terms = query.split(/[\s,，。;/]+/).filter(Boolean);
      const ranked = tools.map((tool) => {
        const hayName = String(tool.name || '').toLowerCase();
        const hayTitle = String(tool.title || '').toLowerCase();
        const hayDesc = String(tool.description || '').toLowerCase();
        let score = query ? 0 : 1;
        if (query && hayName.includes(query)) score += 12;
        if (query && hayTitle.includes(query)) score += 8;
        if (query && hayDesc.includes(query)) score += 4;
        for (const term of terms) {
          if (hayName.includes(term)) score += 7;
          if (hayTitle.includes(term)) score += 4;
          if (hayDesc.includes(term)) score += 2;
        }
        return { tool, score };
      }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name)).slice(0, limit);
      return {
        ok: true, query, count: ranked.length,
        tools: ranked.map(({ tool }) => ({
          name: tool.name, title: tool.title, description: tool.description,
          inputSchema: tool.inputSchema, annotations: tool.annotations, metadata: tool.metadata
        })),
        note: '找到工具后先看 metadata.preconditions；修改类任务建议按 preview → measure → edit → verify → rollback 循环执行。'
      };
    }

    if (name === 'photo_get_guide') {
      const task = String(args.task || '').trim().toLowerCase();
      const guides = [
        { match: /改字|文字|replace text|ocr/, title: '本地 OCR 改字 / 保版式复核', steps: ['photo_open_image', 'photo_detect_text', 'photo_snapshot', 'photo_replace_text', 'photo_assert(text_contains)', 'photo_edit_report', 'photo_export_report'] },
        { match: /脱敏|隐私|redact|privacy/, title: '发布前隐私脱敏', steps: ['photo_open_image', 'photo_privacy_preview', 'photo_detect_text', 'photo_redact_sensitive', 'photo_strip_metadata', 'photo_assert(text_contains)', 'photo_edit_report', 'photo_export_report'] },
        { match: /电商|白底|主图|合规|ecommerce/, title: '电商主图配方与验收', steps: ['photo_open_image', 'photo_list_templates', 'photo_apply_recipe(template_id=community-ecommerce-white-bg)', 'photo_inspect / photo_assert', 'photo_edit_report', 'photo_export_report'] },
        { match: /批量|batch|流水线|watch/, title: '可观测批量流水线', steps: ['photo_permission_status', 'photo_task_list', 'photo_batch_apply(async=true)', 'photo_task_status', 'photo_task_cancel / photo_task_retry', 'photo_batch_report'] },
        { match: /选片|best|pick|cull/, title: '选片 2.0', steps: ['photo_pick_best(preset=portrait)', 'photo_pick_best(blind=true)', 'photo_write_metadata', 'photo_export_metadata_manifest', 'photo_apply_recipe'] },
        { match: /证据|报告|receipt|verify|审计/, title: '可验证修改证据包', steps: ['photo_snapshot', '执行修改工具', 'photo_assert(rollback_on_fail=true)', 'photo_edit_report', 'photo_export_report', '失败时 photo_restore_snapshot / photo_goto_history'] },
        { match: /配方|技能|skill|recipe|workflow/, title: '配方 2.0 / 技能包', steps: ['photo_validate_recipe', 'photo_permission_status', 'photo_apply_recipe', 'photo_batch_apply', 'photo_export_skill_pack'] },
        { match: /raw|psd|lightroom|xmp|互通/, title: 'RAW / PSD / XMP 桥接', steps: ['photo_probe_raw_tools', 'photo_import_raw / photo_import_psd', 'photo_export_psd', 'photo_write_metadata', 'photo_read_metadata'] },
        { match: /生成|comfy|ollama|lm studio|文生图|重绘|generation/, title: '本机生成模型桥接', steps: ['photo_probe_generation', '确认 safety.local 与模型许可证', 'photo_generate_layer', 'photo_list_candidates', 'photo_compare_candidates', 'photo_select_candidate'] }
      ];
      const picked = guides.find((g) => g.match.test(task)) || { title: '可验证编辑标准循环', steps: ['photo_open_image', 'photo_get_document_state', 'photo_snapshot', '编辑工具', 'photo_inspect / photo_assert / photo_diff', 'photo_edit_report', 'photo_export_image', 'photo_export_report'] };
      return {
        ok: true, task, title: picked.title, recommended_steps: picked.steps,
        safety: [
          '默认 draft 模式不覆盖原文件；需要覆盖时先切 approval 并获取 approval_token。',
          '先预览/测量再修改；修改后用 photo_assert 验证，失败用 photo_restore_snapshot 或 photo_goto_history 回滚。',
          'AI 生成结果默认作为新图层/候选，不覆盖原始像素。'
        ],
        loop: ['preview', 'measure', 'edit', 'verify', 'report', 'rollback-if-needed']
      };
    }

    if (name === 'photo_open_image') {
      const p = resolveUserPath(args.path);
      const st = await fsp.stat(p).catch(() => null);
      if (!st || !st.isFile()) return { ok: false, error: '找不到图片文件：' + p };
      const ext = path.extname(p).toLowerCase();
      if (ext === '.pstudio') {
        let json;
        try { json = JSON.parse(await fsp.readFile(p, 'utf8')); } catch (err) { return { ok: false, error: '无法解析 .pstudio 项目：' + (err && err.message || err) }; }
      permission.source_path = p;
        try { recentStore.add(p); } catch (_) { /* best effort */ }
        return await execute('window.PhotoStudioMcp.openProjectData(' + JSON.stringify({ json, filePath: p, name: path.basename(p) }) + ')');
      }
      if (ext === '.psd') return await callTool('photo_import_psd', { path: p });
      const img = await fileToDataUrl(p);
      permission.source_path = p;
      try { recentStore.add(p); } catch (_) { /* best effort */ }
      return await execute('window.PhotoStudioMcp.openImage(' + JSON.stringify({ dataUrl: img.dataUrl, name: path.basename(p), filePath: p }) + ')');
    }

    if (name === 'photo_export_image') {
      const target = resolveUserPath(args.path);
      let fmt = String(args.format || '').toLowerCase();
      if (fmt === 'jpg') fmt = 'jpeg';
      if (!fmt) fmt = ['.jpg', '.jpeg'].includes(path.extname(target).toLowerCase()) ? 'jpeg' : 'png';
      if (fmt !== 'png' && fmt !== 'jpeg') return { ok: false, error: 'format 只能是 png 或 jpeg。' };
      let out = target;
      if (!path.extname(out)) out += fmt === 'jpeg' ? '.jpg' : '.png';
      const perm = permissionRequireFresh('photo_export_image', out, args, {}, internalApproval);
      if (!perm.ok) return perm;
      const data = await execute('window.PhotoStudioMcp.exportData(' + JSON.stringify(fmt) + ')');
      if (!data || data.ok === false) return data || { ok: false, error: '无法生成导出图片。' };
      const written = await writeDataUrl(out, data.dataUrl);
      return { ok: true, path: out, format: fmt, bytes: written.bytes, width: data.width, height: data.height };
    }

    if (name === 'photo_get_preview') {
      const res = await execute('window.PhotoStudioMcp.preview()');
      if (!res || res.ok === false) return res || { ok: false, error: '无法生成预览。' };
      const m = String(res.dataUrl || '').match(/^data:([^;,]+);base64,(.*)$/s);
      if (!m) return { ok: false, error: '预览数据无效。' };
      const ext = m[1].includes('png') ? 'png' : 'jpg';
      const previewPath = path.join(os.tmpdir(), 'photostudio-mcp-preview-' + process.pid + '.' + ext);
      try { await fsp.writeFile(previewPath, Buffer.from(m[2], 'base64')); } catch (_) { /* best effort */ }
      const meta = { ok: true, mimeType: m[1], preview_path: previewPath, width: res.width, height: res.height, note: '预览图已作为 MCP image content 附上；也可用 preview_path 查看。' };
      return { __mcpContent: [
        { type: 'text', text: JSON.stringify(meta) },
        { type: 'image', data: m[2], mimeType: m[1] }
      ] };
    }

    if (name === 'photo_replace_region_with_image' || name === 'photo_replace_red_boxes_with_image') {
      if (!args.image_path) return { ok: false, error: '缺少 image_path（要放入的本地图片的绝对路径）。' };
      const p = resolveUserPath(args.image_path);
      const img = await fileToDataUrl(p);
      const payload = Object.assign({}, args, {
        _imageDataUrl: img.dataUrl,
        _imageName: path.basename(p),
        _imagePath: p
      });
      delete payload.image_path;
      return await execute('window.PhotoStudioMcp.call(' + JSON.stringify(name) + ',' + JSON.stringify(payload) + ')');
    }

    if (name === 'photo_replace_background' && args.image_path) {
      const p = resolveUserPath(args.image_path);
      const img = await fileToDataUrl(p);
      const payload = Object.assign({}, args, { _imageDataUrl: img.dataUrl, _imageName: path.basename(p) });
      delete payload.image_path;
      return await execute('window.PhotoStudioMcp.call(' + JSON.stringify(name) + ',' + JSON.stringify(payload) + ')');
    }

    if (name === 'photo_import_generated_layer') {
      if (!args.image_path) return { ok: false, error: 'photo_import_generated_layer 需要 image_path（生成结果的本地图片路径）。' };
      const p = resolveUserPath(args.image_path);
      const img = await fileToDataUrl(p);
      const payload = Object.assign({}, args, { _imageDataUrl: img.dataUrl, _imageName: path.basename(p) });
      delete payload.image_path;
      return await execute('window.PhotoStudioMcp.call(' + JSON.stringify(name) + ',' + JSON.stringify(payload) + ')');
    }

    if (name === 'photo_new_document') {
      const payload = { name: args.name, width: args.width, height: args.height, background: args.background };
      return await execute('window.PhotoStudioMcp.newDocument(' + JSON.stringify(payload) + ')');
    }

    if (name === 'photo_close_document') {
      return await execute('window.PhotoStudioMcp.closeDocument(' + JSON.stringify(args.document_id == null ? null : String(args.document_id)) + ')');
    }

    if (name === 'photo_save_project') {
      if (!args.path) return { ok: false, error: 'photo_save_project 需要 path（.pstudio 的绝对路径）。' };
      let out = resolveUserPath(args.path);
      if (path.extname(out).toLowerCase() !== '.pstudio') out += '.pstudio';
      const perm = permissionRequireFresh('photo_save_project', out, args, {}, internalApproval);
      if (!perm.ok) return perm;
      const payload = await execute('window.PhotoStudioMcp.serializeActiveProject()');
      if (!payload || payload.ok === false) return payload || { ok: false, error: '无法序列化当前文档。' };
      await writeFileAtomic(out, payload.json);
      await execute('window.PhotoStudioMcp.noteProjectSaved(' + JSON.stringify({ path: out, name: path.basename(out) }) + ')');
      permission.source_path = out;
      return { ok: true, path: out, bytes: Buffer.byteLength(payload.json), width: payload.width, height: payload.height };
    }

    if (name === 'photo_import_psd') {
      if (!args.path) return { ok: false, error: 'photo_import_psd 需要 path。' };
      const p = resolveUserPath(args.path);
      permission.source_path = p;
      let mod; try { mod = require('./psd'); } catch (err) { return { ok: false, error: 'PSD 模块不可用：' + (err && err.message || err) }; }
      let r;
      try {
        r = await mod.readPsdFile(p, { preserveStructure: args.preserve_structure !== false });
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
      if (!r || r.ok === false) return r || { ok: false, error: 'PSD 读取失败。' };
      return await execute('window.PhotoStudioMcp.openPsdDocument(' + JSON.stringify(Object.assign({}, r, { filePath: p, fileName: path.basename(p) })) + ')');
    }

    if (name === 'photo_export_psd') {
      if (!args.path) return { ok: false, error: 'photo_export_psd 需要 path。' };
      const out = resolveUserPath(args.path);
      const perm = permissionRequireFresh('photo_export_psd', out, args, {}, internalApproval);
      if (!perm.ok) return perm;
      const payload = await execute('window.PhotoStudioMcp.exportPsdPayload()');
      if (!payload || payload.ok === false) return payload || { ok: false, error: '无法取得当前文档图层。' };
      if (args.preserve_structure === false) {
        delete payload.structure;
        payload.preserveStructure = false;
      }
      let mod; try { mod = require('./psd'); } catch (err) { return { ok: false, error: 'PSD 模块不可用：' + (err && err.message || err) }; }
      try { return await mod.writePsdFile(out, payload); } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    }

    if (name === 'photo_export_report') {
      if (!args.report_id) return { ok: false, error: 'photo_export_report 需要 report_id。' };
      if (!args.directory) return { ok: false, error: 'photo_export_report 需要 directory（绝对目录路径）。' };
      const dir = resolveUserPath(args.directory);
      const perm = permissionRequire('photo_export_report', dir, args, internalApproval);
      if (!perm.ok) return perm;
      const safeName = String(args.name || '').trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').slice(0, 80);
      const bundle = await execute('window.PhotoStudioMcp.exportEvidence(' + JSON.stringify(String(args.report_id)) + ')');
      if (!bundle || bundle.ok === false) return bundle || { ok: false, error: '无法读取证据包。' };
      const bundleName = String(bundle.filename || 'report').trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').slice(0, 80) || 'report';
      const baseName = safeName || bundleName;
      const suffixes = ['.json', '.html', '.before.png', '.after.png', '.diff.png'];
      const targets = suffixes.map((suffix) => path.join(dir, baseName + suffix));
      const fresh = checkFreshTargets(targets, args);
      if (!fresh.ok) return fresh;
      await fsp.mkdir(dir, { recursive: true });
      const files = [];
      const write = async (target, data, mime) => {
        await writeFileAtomic(target, data);
        const st = await fsp.stat(target);
        files.push({ path: target, bytes: st.size, mime });
        return target;
      };
      const jsonPath = await write(targets[0], bundle.json, 'application/json');
      const htmlPath = await write(targets[1], bundle.html, 'text/html');
      const beforePath = await write(targets[2], dataUrlToBuffer(bundle.images.before).buf, 'image/png');
      const afterPath = await write(targets[3], dataUrlToBuffer(bundle.images.after).buf, 'image/png');
      const diffPath = await write(targets[4], dataUrlToBuffer(bundle.images.diff).buf, 'image/png');
      return { ok: true, report_id: args.report_id, directory: dir, files, json: jsonPath, html: htmlPath, before: beforePath, after: afterPath, diff: diffPath };
    }

    if (name === 'photo_probe_raw_tools') {
      let raw;
      try { raw = require('./raw-bridge'); } catch (err) { return { ok: false, error: 'RAW 桥接模块不可用：' + ((err && err.message) || err) }; }
      try {
        return { ok: true, tools: await raw.probeTools(), guidance: raw.rawBridgeGuidance() };
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    }

    if (name === 'photo_import_raw') {
      if (!args.path) return { ok: false, error: 'photo_import_raw 需要 path（RAW 文件路径）。' };
      let raw;
      try { raw = require('./raw-bridge'); } catch (err) { return { ok: false, error: 'RAW 桥接模块不可用：' + ((err && err.message) || err) }; }
      const input = resolveUserPath(args.path);
      const toolId = String(args.tool || 'rawtherapee').toLowerCase();
      const format = String(args.format || (toolId === 'dcraw' ? 'tiff' : 'png')).toLowerCase();
      let plan;
      try {
        plan = raw.buildConversionPlan(toolId, {
          input,
          output: args.output ? resolveUserPath(args.output) : undefined,
          outputDir: args.output_dir ? resolveUserPath(args.output_dir) : undefined,
          format,
          profile: args.profile ? resolveUserPath(args.profile) : undefined,
          width: args.width,
          height: args.height,
          overwrite: args.overwrite === true
        });
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
      const perm = permissionRequireFresh('photo_import_raw', plan.output, args, { sourcePath: input }, internalApproval);
      if (!perm.ok) return perm;
      if (plan.sidecar && path.resolve(plan.sidecar.source) !== path.resolve(plan.sidecar.target)) {
        const sidecarPerm = permissionRequireFresh('photo_import_raw', plan.sidecar.target, args, {
          sourcePath: input,
          derivedFrom: plan.output,
          approvalPath: perm.approval_path,
          rejectHardlink: true,
          allowExisting: true
        }, internalApproval);
        if (!sidecarPerm.ok) return sidecarPerm;
      }
      let converted;
      try {
        const executableOverrides = args.tool_path
          ? { [toolId]: resolveUserPath(args.tool_path) }
          : undefined;
        converted = await raw.convertRaw({
          tool: toolId,
          input,
          output: plan.output,
          format: plan.format,
          profile: args.profile ? resolveUserPath(args.profile) : undefined,
          width: args.width,
          height: args.height,
          overwrite: args.overwrite === true,
          executableOverrides
        });
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
      if (!converted || converted.ok === false) return converted || { ok: false, error: 'RAW 转换失败。' };
      if (args.open === false) return converted;
      if (converted.format === 'tiff') {
        return Object.assign({}, converted, {
          opened: false,
          open_skipped: 'PhotoStudio 当前直接支持 PNG/JPEG/WebP/GIF/BMP；TIFF 已保留在磁盘，未自动打开。'
        });
      }
      const opened = await callTool('photo_open_image', { path: converted.output });
      return Object.assign({}, converted, { opened: opened && opened.ok !== false, document: opened });
    }

    if (name === 'photo_read_metadata') {
      if (!args.path) return { ok: false, error: 'photo_read_metadata 需要 path。' };
      let metadataMod;
      try { metadataMod = require('./metadata'); } catch (err) { return { ok: false, error: '元数据模块不可用：' + ((err && err.message) || err) }; }
      const p = resolveUserPath(args.path);
      try {
        const result = await metadataMod.readMetadata(p, {
          sidecarPath: args.sidecar_path ? resolveUserPath(args.sidecar_path) : undefined,
          embeddedOnly: args.embedded_only === true
        });
        const bytes = await fsp.readFile(p);
        return Object.assign({}, result, {
          imageSha256: crypto.createHash('sha256').update(bytes).digest('hex'),
          imageBytes: bytes.length
        });
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    }

    if (name === 'photo_write_metadata') {
      if (!args.path || !isObj(args.metadata)) return { ok: false, error: 'photo_write_metadata 需要 path 与 metadata 对象。' };
      let metadataMod;
      try { metadataMod = require('./metadata'); } catch (err) { return { ok: false, error: '元数据模块不可用：' + ((err && err.message) || err) }; }
      const source = resolveUserPath(args.path);
      const embed = args.embed === true;
      const target = embed
        ? (args.output ? resolveUserPath(args.output) : source)
        : (args.sidecar_path ? resolveUserPath(args.sidecar_path) : metadataMod.sidecarPathFor(source));
      const perm = permissionRequireFresh('photo_write_metadata', target, args, { sourcePath: source }, internalApproval);
      if (!perm.ok) return perm;
      try {
        return await metadataMod.writeMetadata(source, args.metadata, {
          embed,
          output: embed ? target : undefined,
          sidecarPath: embed ? undefined : target,
          overwrite: args.overwrite === true
        });
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    }

    if (name === 'photo_strip_metadata') {
      if (!args.path) return { ok: false, error: 'photo_strip_metadata 需要 path。' };
      let metadataMod;
      try { metadataMod = require('./metadata'); } catch (err) { return { ok: false, error: '元数据模块不可用：' + ((err && err.message) || err) }; }
      const source = resolveUserPath(args.path);
      const parsed = path.parse(source);
      const target = args.output
        ? resolveUserPath(args.output)
        : path.join(parsed.dir, parsed.name + '-privacy' + parsed.ext);
      const perm = permissionRequireFresh('photo_strip_metadata', target, args, { sourcePath: source }, internalApproval);
      if (!perm.ok) return perm;
      try {
        return await metadataMod.stripMetadata(source, { output: target, overwrite: args.overwrite === true });
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    }

    if (name === 'photo_privacy_preview') {
      let metadataValue = isObj(args.metadata) ? args.metadata : null;
      let source = null;
      let privacyFlags = null;
      let rawXmp = '';
      if (!metadataValue && args.path) {
        let metadataMod;
        try { metadataMod = require('./metadata'); } catch (err) { return { ok: false, error: '元数据模块不可用：' + ((err && err.message) || err) }; }
        const p = resolveUserPath(args.path);
        try {
          const read = await metadataMod.readMetadata(p);
          metadataValue = read.metadata;
          privacyFlags = read.privacy_flags;
          rawXmp = String(read.rawXmp || '');
          source = { path: p, metadataSource: read.source, sidecarPath: read.sidecarPath, privacy_flags: privacyFlags };
        } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
      }
      if (!metadataValue) return { ok: false, error: 'photo_privacy_preview 需要 metadata 对象或 path。' };
      const sanitized = Platform.privacyPreview(metadataValue);
      const removed = Object.keys(metadataValue).filter((key) => !(key in sanitized) && Platform.metadataHasValue(metadataValue[key]));
      const metadataKeys = Object.keys(metadataValue);
      if (!privacyFlags) {
        const hasField = (pattern) => metadataKeys.some((key) => pattern.test(key) && Platform.metadataHasValue(metadataValue[key]));
        privacyFlags = {
          format: 'metadata-object',
          metadata_present: metadataKeys.some((key) => Platform.metadataHasValue(metadataValue[key])),
          exif_present: hasField(/exif|device|serial|camera|makerNote|datetimeOriginal|software/i),
          gps_present: hasField(/gps|geo|location|city|country|address/i),
          xmp_present: Boolean(rawXmp),
          iptc_present: hasField(/iptc/i),
          comment_present: hasField(/comment/i),
          png_text_present: false
        };
      }
      const risk = Platform.metadataRiskSummary(metadataValue, Object.assign({}, privacyFlags, {
        xmp_present: Boolean(privacyFlags.xmp_present || rawXmp),
        iptc_present: Boolean(privacyFlags.iptc_present || /Iptc4xmp|iptc:/i.test(rawXmp))
      }));
      return {
        ok: true,
        source,
        privacy_flags: privacyFlags,
        preview: sanitized,
        removed_fields: removed,
        risk_summary: {
          sensitive_fields: removed.length,
          ...risk
        },
        note: '这是预览；实际剥离会移除所有 EXIF、GPS、XMP/IPTC、缩略图、注释与 PNG 文本块，请对图片副本调用 photo_strip_metadata。'
      };
    }

    if (name === 'photo_detect_annotations') return await detectAnnotationsTool(args);
    if (name === 'photo_apply_annotations') return await applyAnnotationsTool(args);
    if (name === 'photo_privacy_audit') return await privacyAuditTool(args);
    if (name === 'photo_privacy_redact') return await privacyRedactTool(args);
    if (name === 'photo_scan_catalog') return await scanCatalogTool(args);
    if (name === 'photo_recent_files') return recentFilesTool(args);

    if (name === 'photo_export_metadata_manifest') {
      if (!args.path) return { ok: false, error: 'photo_export_metadata_manifest 需要 path。' };
      let metadataMod;
      try { metadataMod = require('./metadata'); } catch (err) { return { ok: false, error: '元数据模块不可用：' + ((err && err.message) || err) }; }
      const target = resolveUserPath(args.path);
      const perm = permissionRequireFresh('photo_export_metadata_manifest', target, args, {}, internalApproval);
      if (!perm.ok) return perm;
      let items = Array.isArray(args.items) ? args.items.slice() : [];
      if (Array.isArray(args.paths) && args.paths.length) {
        for (const rawPath of args.paths) {
          const p = resolveUserPath(rawPath);
          const read = await metadataMod.readMetadata(p);
          items.push({ filePath: p, metadata: read.metadata });
        }
      }
      if (!items.length) return { ok: false, error: '需要 items 或 paths 至少一项。' };
      try {
        return await metadataMod.writeManifest(target, items, args.format);
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    }

    if (name === 'photo_probe_generation') {
      let gen;
      try { gen = require('./generation-bridge'); } catch (err) { return { ok: false, error: '生成桥接模块不可用：' + ((err && err.message) || err) }; }
      let context;
      try {
        context = gen.providerContext(args.provider, {
          baseUrl: args.base_url || undefined
        });
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
      const perm = networkPermission('photo_probe_generation', args, context, internalApproval);
      if (!perm.ok) return perm;
      return await gen.probeProvider(args.provider, {
        baseUrl: args.base_url || undefined,
        apiKey: args.api_key,
        headers: args.headers,
        timeoutMs: args.timeout_ms
      });
    }

    if (name === 'photo_edit_generate') return await editGenerateTool(args);
    if (name === 'photo_generate_candidates') return await generateCandidatesTool(args);

    if (name === 'photo_generate_layer') {
      let gen;
      try { gen = require('./generation-bridge'); } catch (err) { return { ok: false, error: '生成桥接模块不可用：' + ((err && err.message) || err) }; }
      let context;
      try {
        context = gen.providerContext(args.provider, {
          baseUrl: args.base_url || undefined
        });
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
      const perm = networkPermission('photo_generate_layer', args, context, internalApproval);
      if (!perm.ok) return perm;
      let generated;
      try {
        generated = await gen.submitGeneration(args.provider, {
          model: args.model,
          prompt: args.prompt,
          workflow: args.workflow,
          image: args.image,
          width: args.width,
          height: args.height,
          steps: args.steps,
          seed: args.seed,
          clientId: args.client_id
        }, {
          baseUrl: args.base_url || undefined,
          apiKey: args.api_key,
          headers: args.headers,
          timeoutMs: args.timeout_ms,
          pollIntervalMs: args.poll_interval_ms,
          pollTimeoutMs: args.poll_timeout_ms
        });
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
      if (!generated || generated.ok === false) return generated || { ok: false, error: '生成请求失败。' };
      if (!generated.artifacts || !generated.artifacts.length) {
        return Object.assign({}, generated, {
          ok: false,
          error: '后端响应成功，但没有返回可物化的图片。请检查模型是否支持图像输出，或调整 workflow。'
        });
      }
      const artifact = generated.artifacts[0];
      const mimeExt = /jpeg|jpg/i.test(artifact.mime) ? '.jpg' : /webp/i.test(artifact.mime) ? '.webp' : '.png';
      const target = args.output_path
        ? resolveUserPath(args.output_path)
        : path.join(os.tmpdir(), 'photostudio-generation-' + process.pid + '-' + crypto.randomBytes(6).toString('hex') + mimeExt);
      if (args.output_path) {
        const outPerm = permissionRequireFresh('photo_generate_layer', target, args, {}, internalApproval);
        if (!outPerm.ok) return outPerm;
      }
      const parsed = dataUrlToBuffer(artifact.dataUrl);
      await writeFileAtomic(target, parsed.buf);
      const imported = await callTool('photo_import_generated_layer', {
        image_path: target,
        name: args.name || (String(args.provider || 'AI') + ' 生成候选'),
        model: args.model || null,
        prompt: args.prompt,
        seed: generated.requestSummary && generated.requestSummary.seed,
        license: generated.safety && generated.safety.licenseHint,
        x: args.x, y: args.y, width: args.width, height: args.height,
        fit: args.fit, radius: args.radius
      });
      return {
        ok: imported && imported.ok !== false,
        provider: generated.provider,
        output_path: target,
        artifact: { mime: artifact.mime, bytes: artifact.bytes, sha256: artifact.sha256 },
        safety: generated.safety,
        request_summary: generated.requestSummary,
        imported
      };
    }

    if (name === 'photo_pick_best') {
      const rawPaths = Array.isArray(args.paths) ? args.paths : [];
      if (rawPaths.length < 2) return { ok: false, error: 'photo_pick_best 需要至少 2 个本地图片路径（paths 数组）。' };
      if (rawPaths.length > 30) return { ok: false, error: '一次最多比较 30 张照片。' };
      const photos = [];
      for (let i = 0; i < rawPaths.length; i++) {
        let p;
        try { p = resolveUserPath(rawPaths[i]); } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
        const st = await fsp.stat(p).catch(() => null);
        if (!st || !st.isFile()) return { ok: false, error: '找不到图片文件：' + p };
        if (st.size > MAX_IMAGE_BYTES) return { ok: false, error: '图片超过 100 MB 上限：' + p };
        let img;
        try { img = await fileToDataUrl(p); } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
        photos.push({ id: 'p' + (i + 1), name: path.basename(p), path: p, dataUrl: img.dataUrl });
      }
      const entries = [];
      for (const ph of photos) {
        const r = await execute('window.PhotoStudioMcp.bestPhotoAnalyze(' + JSON.stringify(ph) + ')');
        if (!r || r.ok === false) return r || { ok: false, error: '无法分析照片：' + ph.name };
        entries.push(r);
      }
      let SelectionV2 = null;
      try { SelectionV2 = require('./selection-v2'); } catch (_) { SelectionV2 = null; }
      const metadataByPhoto = {};
      if (Array.isArray(args.metadata)) {
        for (const item of args.metadata) if (item && item.id) metadataByPhoto[String(item.id)] = item;
      } else if (isObj(args.metadata)) {
        for (const key of Object.keys(args.metadata)) metadataByPhoto[String(key)] = args.metadata[key];
      }
      const v2Entries = entries.map((e) => ({
        id: e.id, name: e.name, path: e.path, analysis: e.analysis,
        faces: args.faces && (args.faces[e.id] || args.faces[e.name]) || undefined,
        metadata: Object.assign({}, e.metadata || {}, metadataByPhoto[e.id] || metadataByPhoto[e.name] || {})
      }));
      const ranked = SelectionV2 && args.legacy !== true
        ? SelectionV2.rankPhotos(v2Entries, {
            preset: args.preset || 'event',
            feedback: Array.isArray(args.feedback) ? args.feedback : [],
            priorWeights: args.prior_weights,
            styleWeights: args.style_weights,
            similarThreshold: args.similar_threshold
          })
        : await (async () => {
            const payload = { entries };
            if (args.similar_threshold != null) payload.similarThreshold = args.similar_threshold;
            return await execute('window.PhotoStudioMcp.bestPhotoRank(' + JSON.stringify(payload) + ')');
          })();
      if (!ranked || ranked.ok === false) return ranked || { ok: false, error: '无法排名照片。' };
      const best = ranked.ranking[0] || null;
      const blind = args.blind === true && SelectionV2 ? SelectionV2.createBlindReview(ranked.ranking, { seed: args.blind_seed || args.seed }) : null;
      let sidecars = null;
      if (args.write_sidecar === true) {
        let metadataMod = null;
        try { metadataMod = require('./metadata'); } catch (_) { metadataMod = null; }
        if (!metadataMod) return { ok: false, error: 'metadata 模块不可用，无法写 XMP sidecar。' };
        sidecars = [];
        const plans = ranked.ranking.map((r) => {
          const decision = r.recommendation || (r.total >= 70 ? 'keep' : r.total >= 50 ? 'review' : 'reject');
          const meta = Object.assign({}, metadataByPhoto[r.id] || {}, {
            rating: decision === 'keep' || decision === 'sequence_keep' ? 4 : decision === 'review' ? 2 : 1,
            label: decision === 'keep' || decision === 'sequence_keep' ? 'Green' : decision === 'review' ? 'Yellow' : 'Red',
            keywords: ['PhotoStudio', args.preset || 'event', decision],
            instructions: 'PhotoStudio selection v2: ' + decision
          });
          const target = metadataMod.sidecarPathFor(r.path);
          return { r, meta, target };
        });
        const fresh = checkFreshTargets(plans.map((plan) => plan.target), args);
        if (!fresh.ok) return fresh;
        for (const plan of plans) {
          const perm = permissionRequireFresh('photo_pick_best', plan.target, args, {}, internalApproval);
          if (!perm.ok) return perm;
          sidecars.push(await metadataMod.writeSidecar(plan.r.path, plan.meta, { sidecarPath: plan.target }));
        }
      }
      return {
        ok: true,
        count: ranked.ranking.length,
        preset: ranked.preset || args.preset || 'event',
        preset_label: ranked.presetLabel || null,
        best: best ? {
          id: best.id, path: best.path || (entries.find((e) => e.id === best.id) || {}).path || null, name: best.name, total: best.total,
          reasons: best.reasons, recommendation: best.recommendation || null,
          protected: Boolean(best.protected)
        } : null,
        summary: ranked.summary,
        ranking: ranked.ranking.map((r, i) => ({
          rank: i + 1, id: r.id, path: r.path || (entries.find((e) => e.id === r.id) || {}).path || null,
          name: r.name, total: r.total,
          scores: r.base && r.base.scores ? r.base.scores : r.scores,
          scores_v2: r.scores || null,
          reasons: r.reasons || [], warnings: r.warnings || [],
          recommendation: r.recommendation || null, protected: Boolean(r.protected),
          similar_to: r.similarTo || null, width: r.width || (r.base && r.base.width) || null,
          height: r.height || (r.base && r.base.height) || null, tags: r.tags || [],
          faces: r.faces || null, exposure: r.exposure || null,
          motion_blur_probability: r.motionBlurProbability == null ? null : r.motionBlurProbability,
          blur_type: r.blurType || null, issues: r.issues || []
        })),
        groups: ranked.sequences || ranked.groups || [],
        weights: ranked.weights,
        style: ranked.style || null,
        protected_ids: ranked.protectedIds || [],
        blind_review: blind,
        sidecars,
        next_step_hint: '可用 photo_apply_recipe 把保留照片送入批量处理，或用 photo_write_metadata 写回 XMP/IPTC。'
      };
    }

    if (name === 'photo_validate_recipe') {
      const runtimeVariables = Array.isArray(args.runtime_variables)
        ? args.runtime_variables.map(String)
        : [];
      const loaded = await loadRecipe(args, {
        strict: args.strict === true,
        runtimeVariables
      });
      if (loaded.error) {
        return {
          ok: false,
          error: loaded.error,
          validation: loaded.validation || null
        };
      }
      return {
        ok: true,
        name: loaded.name,
        description: loaded.description,
        schema_version: loaded.recipe.schema_version,
        recipe: loaded.recipe,
        steps: loaded.steps.length,
        outputs: loaded.outputs || [],
        migrated: Boolean(loaded.validation && loaded.validation.migrated),
        errors: loaded.validation ? loaded.validation.errors : [],
        warnings: loaded.validation ? loaded.validation.warnings : []
      };
    }

    if (name === 'photo_export_skill_pack') {
      if (!args.output_dir) return { ok: false, error: 'photo_export_skill_pack 需要 output_dir。' };
      const loaded = await loadRecipe(args);
      if (loaded.error) return { ok: false, error: loaded.error, validation: loaded.validation || null };
      const outDir = resolveUserPath(args.output_dir);
      const perm = permissionRequire('photo_export_skill_pack', outDir, args, internalApproval);
      if (!perm.ok) return perm;
      let pack;
      try {
        pack = WorkflowPack.createSkillPack({
          recipe: loaded.recipe,
          id: args.id,
          name: args.name || loaded.name,
          version: args.version,
          license: args.license,
          description: args.description || loaded.description,
          tutorial: args.tutorial,
          checklist: args.checklist,
          examples: args.examples,
          templates: args.templates
        });
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
      const planned = Object.keys(pack.files).map((relative) => ({
        relative,
        target: path.resolve(outDir, relative)
      }));
      for (const item of planned) {
        const rel = path.relative(outDir, item.target);
        if (!rel || rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel)) {
          return { ok: false, error: '技能包包含越界路径：' + item.relative };
        }
        try {
          await assertNoSymlinkComponents(outDir, rel);
        } catch (err) {
          return { ok: false, error: (err && err.message) || String(err) };
        }
        const resolvedOut = realPathForCheck(outDir);
        const resolvedTarget = realPathForCheck(item.target);
        const realRel = path.relative(resolvedOut, resolvedTarget);
        if (realRel.startsWith('..' + path.sep) || realRel === '..' || path.isAbsolute(realRel)) {
          return { ok: false, error: '技能包目标解析后越出输出目录：' + item.target };
        }
        if (isProtectedRuntimePath(item.target)) {
          return { ok: false, error: '技能包不能写入运行时状态目录：' + item.target };
        }
        if (permission.mode === 'controlled' && !permissionCheckPath(item.target)) {
          return { ok: false, error: '受控编辑模式只允许写入已授权目录：' + item.target };
        }
        if (perm.approval_path && !pathInside(perm.approval_path, item.target)) {
          return { ok: false, error: '技能包目标超出本次审批范围：' + item.target };
        }
        let targetStat = null;
        try { targetStat = fs.lstatSync(item.target); }
        catch (err) { if (!err || err.code !== 'ENOENT') return { ok: false, error: '无法安全检查技能包目标：' + ((err && err.message) || err) }; }
        if (targetStat && args.overwrite !== true) {
          return { ok: false, error: '技能包目标文件已存在：' + item.target + '；如需覆盖请传入 overwrite:true。' };
        }
        if (targetStat && permission.mode === 'draft') {
          return { ok: false, error: '草稿模式禁止覆盖已有技能包文件：' + item.target };
        }
      }
      await fsp.mkdir(outDir, { recursive: true });
      for (const item of planned) {
        try { await assertNoSymlinkComponents(outDir, item.relative); }
        catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
        await writeFileAtomic(item.target, pack.files[item.relative]);
      }
      return {
        ok: true,
        output_dir: outDir,
        manifest: pack.manifest,
        files: planned.map((item) => item.target),
        file_count: planned.length
      };
    }

    if (name === 'photo_validate_skill_pack') {
      let manifest = isObj(args.manifest) ? args.manifest : null;
      let files = isObj(args.files) ? args.files : null;
      let sourceDir = null;
      if (args.path) {
        const p = resolveUserPath(args.path);
        const stat = await fsp.stat(p).catch(() => null);
        if (!stat) return { ok: false, error: '技能包路径不存在：' + p };
        if (stat.isDirectory()) {
          sourceDir = p;
          const manifestPath = path.join(p, 'skill-pack.json');
          try { manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf8')); }
          catch (err) { return { ok: false, error: '无法读取 skill-pack.json：' + ((err && err.message) || err) }; }
        } else {
          try { manifest = JSON.parse(await fsp.readFile(p, 'utf8')); }
          catch (err) { return { ok: false, error: '无法读取技能包清单：' + ((err && err.message) || err) }; }
          sourceDir = path.dirname(p);
        }
      }
      if (!manifest) return { ok: false, error: '需要 path，或 manifest/files 对象。' };
      if (!files && sourceDir) {
        files = {};
        const declared = Array.isArray(manifest.files) ? manifest.files : [];
        for (const relative of declared) {
          const rel = String(relative || '');
          const target = path.resolve(sourceDir, rel);
          const check = path.relative(sourceDir, target);
          if (!rel || check.startsWith('..' + path.sep) || check === '..' || path.isAbsolute(check)) {
            return { ok: false, error: '技能包清单包含越界路径：' + rel };
          }
          try { files[rel] = await fsp.readFile(target, 'utf8'); }
          catch (_) { /* validateSkillPack will report the missing file */ }
        }
      }
      try {
        const checked = WorkflowPack.validateSkillPack({ manifest, files: files || {} });
        return Object.assign({ ok: checked.ok, path: sourceDir }, checked);
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    }

    if (name === 'photo_apply_recipe') {
      const loaded = await loadRecipe(args);
      if (loaded.error) return { ok: false, error: loaded.error };
      const recipe = loaded.recipe;
      const vars = Object.assign({}, loaded.vars, isObj(args.vars) ? args.vars : {});
      let st0 = null;
      try { st0 = await callTool('photo_get_document_state', {}, internalApproval); if (st0 && st0.ok !== false) { vars.doc_width = st0.width; vars.doc_height = st0.height; } } catch (_) { /* optional */ }
      if (st0 && recipe.inputs) {
        const inputCheck = WorkflowPack.validateInput(recipe.inputs, {
          input: {
            width: st0.width,
            height: st0.height,
            bytes: null,
            format: 'image'
          }
        });
        if (!inputCheck.ok) return { ok: false, error: '配方前置检查失败：' + inputCheck.errors.join('；'), validation: inputCheck };
      }
      const perms = recipe.permissions || {};
      const approvalRequired = recipeRequiresApproval(recipe, loaded.steps);
      if (approvalRequired && args.approved !== true) {
        return {
          ok: false, pending_approval: true,
          error: '该配方包含人工确认节点。审阅步骤后以 approved:true 重新运行。',
          recipe: loaded.name, approval: recipe.approval || { required: true },
          steps_preview: loaded.steps.map((s, i) => ({ i, tool: s.tool, args: s.args || {} }))
        };
      }
      let beforeSnapshot = null;
      if (st0 && (recipe.on_fail === 'rollback' || (recipe.assertions && recipe.assertions.length) || (recipe.report && recipe.report.enabled !== false))) {
        beforeSnapshot = await callTool('photo_snapshot', { name: '配方运行前 · ' + (loaded.name || '未命名') }, internalApproval);
      }
      const results = [];
      let rolledBack = false;
      const rollback = async () => {
        if (beforeSnapshot && beforeSnapshot.snapshot_id && !rolledBack) {
          const rr = await callTool('photo_restore_snapshot', { snapshot_id: beforeSnapshot.snapshot_id }, internalApproval);
          rolledBack = Boolean(rr && rr.ok !== false);
        }
      };
      for (let i = 0; i < loaded.steps.length; i++) {
        const rawStep = loaded.steps[i] || {};
        if (rawStep.when != null) {
          let run = true;
          try { run = WorkflowPack.evaluateCondition(String(rawStep.when), vars); }
          catch (_) { run = evalWorkflowCondition(rawStep.when, vars); }
          if (!run) { results.push({ i, tool: rawStep.tool || '', ok: true, skipped: true, reason: 'condition_false' }); continue; }
        }
        const st = WorkflowPack.interpolate(rawStep, vars) || {};
        const tool = String(st.tool || st.name || '');
        if (!tool) { results.push({ i, tool: '', ok: false, error: 'step 缺少 tool' }); if (recipe.on_fail === 'rollback') await rollback(); break; }
        const targs = isObj(st.args) ? st.args : {};
        const tname = tool.startsWith('photo_') ? tool : 'photo_' + tool;
        if (WorkflowPack.isControlPlaneTool(tname)) {
          results.push({ i, tool: tname, ok: false, error: '配方步骤不能调用控制面工具：' + tname });
          if (recipe.on_fail === 'rollback') await rollback();
          break;
        }
        if (Array.isArray(perms.deniedTools) && perms.deniedTools.includes(tname)) {
          results.push({ i, tool: tname, ok: false, error: '配方权限拒绝该工具：' + tname });
          if (recipe.on_fail === 'rollback') await rollback();
          break;
        }
        if (Array.isArray(perms.allowedTools) && perms.allowedTools.length && !perms.allowedTools.includes(tname)) {
          results.push({ i, tool: tname, ok: false, error: '工具不在配方允许列表：' + tname });
          if (recipe.on_fail === 'rollback') await rollback();
          break;
        }
        if (perms.network === false && ['photo_probe_generation', 'photo_generate_layer'].includes(tname)) {
          results.push({ i, tool: tname, ok: false, error: '配方声明 network:false，已拒绝联网生成工具：' + tname });
          if (recipe.on_fail === 'rollback') await rollback();
          break;
        }
        const fileWriteTools = new Set([
          'photo_export_image', 'photo_export_psd', 'photo_save_project', 'photo_export_report',
          'photo_batch_apply', 'photo_import_raw', 'photo_write_metadata', 'photo_strip_metadata',
          'photo_export_metadata_manifest', 'photo_generate_layer', 'photo_export_skill_pack'
        ]);
        if (perms.overwrite === false && fileWriteTools.has(tname)) {
          const explicitOverwrite = targs.overwrite === true;
          let targetExists = false;
          if (targs.path && typeof targs.path === 'string') {
            try { targetExists = fs.existsSync(resolveUserPath(targs.path)); } catch (_) { targetExists = false; }
          }
          if (explicitOverwrite || targetExists) {
            results.push({ i, tool: tname, ok: false, error: '配方声明 overwrite:false，拒绝覆盖已有目标或显式 overwrite:true。' });
            if (recipe.on_fail === 'rollback') await rollback();
            break;
          }
        }
        const callArgs = fileWriteTools.has(tname) && perms.overwrite === true && targs.overwrite == null
          ? Object.assign({}, targs, { overwrite: true })
          : targs;
        let r;
        try { r = await callTool(tname, callArgs, internalApproval); } catch (err) { r = { ok: false, error: (err && err.message) || String(err) }; }
        if (r && r.layer_id) vars.last_layer_id = r.layer_id;
        if (r && r.candidate_id) vars.last_candidate_id = r.candidate_id;
        const ok = !(r && r.ok === false);
        results.push({ i, tool: tname, ok, error: ok ? undefined : (r && r.error) || 'failed', result: ok ? r : undefined });
        if (ok && Array.isArray(st.assertions) && st.assertions.length) {
          const ar = await runRecipeAssertions(st.assertions, {
            vars, result: r, outputs: r && r.path ? [r] : [], steps: results
          });
          results[i].assertions = ar;
          if (ar && ar.ok === false) {
            results[i].ok = false;
            results[i].error = '步骤断言失败';
            if ((st.on_fail || recipe.on_fail) === 'rollback') await rollback();
            if ((st.on_fail || recipe.on_fail) !== 'continue') break;
          }
        }
        if (!ok) {
          const policy = st.on_fail || recipe.on_fail || (args.stop_on_error === false ? 'continue' : 'stop');
          if (policy === 'rollback') await rollback();
          if (policy !== 'continue') break;
        }
      }
      let assertions = null;
      let report = null;
      const failedStep = results.find((x) => x.ok === false);
      if (!failedStep && Array.isArray(recipe.assertions) && recipe.assertions.length) {
        assertions = await runRecipeAssertions(recipe.assertions, {
          vars,
          steps: results,
          outputs: results.map((x) => x.result && x.result.path).filter(Boolean)
        });
        if (assertions && assertions.ok === false && recipe.on_fail === 'rollback') await rollback();
      }
      if (st0 && recipe.report && recipe.report.enabled !== false && !rolledBack) {
        report = await callTool('photo_edit_report', {
          title: '配方报告 · ' + (loaded.name || '未命名'),
          history_step: st0.history_index + results.filter((x) => x.ok && !x.skipped).length
        }, internalApproval);
      }
      const ok = !failedStep && (!assertions || assertions.ok !== false);
      return {
        ok, recipe: loaded.name, schema_version: recipe.schema_version || 2,
        applied: results.filter((x) => x.ok && !x.skipped).length, total: loaded.steps.length,
        steps: results, assertions, report, rolled_back: rolledBack,
        permissions: perms, approval_required: approvalRequired
      };
    }

    if (name === 'photo_list_templates') {
      const dir = path.join(__dirname, 'recipes');
      const items = [];
      try {
        for (const f of (await fsp.readdir(dir)).sort()) {
          if (!f.endsWith('.json')) continue;
          try {
            const r = JSON.parse(await fsp.readFile(path.join(dir, f), 'utf8'));
            items.push({ template_id: f.replace(/\.json$/, ''), name: r.name || f, description: r.description || '', steps: (r.steps || []).length, outputs: r.outputs || null });
          } catch (_) { /* skip malformed template */ }
        }
      } catch (_) { /* recipes dir may be absent */ }
      return { ok: true, templates: items };
    }

    if (name === 'photo_batch_apply') {
      const loaded = await loadRecipe(args);
      if (loaded.error) return { ok: false, error: loaded.error };
      const approvalRequired = recipeRequiresApproval(loaded.recipe, loaded.steps);
      if (approvalRequired && args.approved !== true) {
        return {
          ok: false, pending_approval: true,
          error: '该配方包含人工确认节点。审阅步骤后以 approved:true 重新运行。',
          recipe: loaded.name, approval: loaded.recipe.approval || { required: true },
          steps_preview: loaded.steps.map((step, index) => ({ i: index, tool: step.tool, args: step.args || {} }))
        };
      }
      let inputs = [];
      if (Array.isArray(args.inputs) && args.inputs.length) inputs = args.inputs.map((p) => resolveUserPath(p));
      else if (args.input_dir) {
        const dir = resolveUserPath(args.input_dir);
        const names = await fsp.readdir(dir).catch(() => null);
        if (!names) return { ok: false, error: '找不到输入目录：' + dir };
        inputs = names.filter((f) => IMAGE_EXTENSIONS.includes(path.extname(f).toLowerCase())).sort().map((f) => path.join(dir, f));
      }
      if (!inputs.length) return { ok: false, error: '没有可处理的输入图片（inputs 或 input_dir）。' };
      if (!args.output_dir) return { ok: false, error: 'photo_batch_apply 需要 output_dir。' };
      const outDir = resolveUserPath(args.output_dir);
      const perm = permissionRequire('photo_batch_apply', outDir, args, internalApproval);
      if (!perm.ok) return perm;
      const perms = (loaded.recipe && loaded.recipe.permissions) || {};
      const writeOutsideOutput = perms.writeOutsideOutput === true;
      let internalRoots = [outDir];
      if (writeOutsideOutput) {
        const parentRoots = internalApproval && internalApproval[INTERNAL_APPROVAL] === true && Array.isArray(internalApproval.roots)
          ? internalApproval.roots.slice()
          : null;
        if (permission.mode === 'controlled') {
          const allowedRoots = permission.roots.slice();
          internalRoots = parentRoots
            ? parentRoots.filter((root) => allowedRoots.some((allowed) => pathInside(allowed, root)))
            : allowedRoots;
        } else if (parentRoots) {
          internalRoots = parentRoots;
        } else if (permission.mode === 'approval') {
          if (!perm.approval_path) {
            return { ok: false, error: 'approval 模式下启用 writeOutsideOutput 必须绑定明确的审批路径。' };
          }
          internalRoots = [path.resolve(perm.approval_path)];
        } else {
          internalRoots = null;
        }
      }
      const batchInternal = createInternalApproval({ roots: internalRoots });
      await fsp.mkdir(outDir, { recursive: true });
      const fmt = String(args.format || '').toLowerCase() === 'jpeg' || String(args.format || '').toLowerCase() === 'jpg' ? 'jpeg' : 'png';
      const outputs = Array.isArray(args.outputs) ? args.outputs : (Array.isArray(loaded.outputs) ? loaded.outputs : [{}]);
      const task = {
        id: 'task_' + (++batchTaskSeq).toString(36) + '_' + Date.now().toString(36),
        owner_id: instanceId,
        kind: 'batch_apply',
        status: 'queued',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        started_at: null,
        finished_at: null,
        paused: false,
        cancel_requested: false,
        running: false,
        output_dir: outDir,
        artifacts: null,
        args: Object.assign({}, args),
        loaded,
        internal_approval: batchInternal,
        fmt,
        outputs,
        inputs,
        items: []
      };
      for (let idx = 0; idx < inputs.length; idx++) {
        const inPath = inputs[idx];
        for (let oi = 0; oi < outputs.length; oi++) {
          task.items.push({
            id: 'item_' + (task.items.length + 1),
            input: inPath,
            input_index: idx,
            output_index: oi,
            output: null,
            out_spec: outputs[oi] || {},
            status: 'queued',
            attempts: 0,
            error: null,
            started_at: null,
            finished_at: null,
            width: null, height: null, bytes: null
          });
        }
      }
      batchTasks.set(task.id, task);
      persistTask(task);
      if (args.async === true || args.wait === false) {
        task.running = true;
        runBatchTask(task).catch((err) => {
          task.running = false;
          task.status = 'failed';
          task.error = (err && err.message) || String(err);
          task.finished_at = new Date().toISOString();
          task.updated_at = task.finished_at;
          persistTask(task);
        });
        return { ok: true, async: true, task_id: task.id, task: batchTaskSummary(task) };
      }
      task.running = true;
      await runBatchTask(task);
      const pub = batchTaskSummary(task);
      const results = task.items.map((i) => ({
        input: i.input, output: i.output, ok: i.status === 'succeeded',
        error: i.status === 'succeeded' ? undefined : (i.error || (i.status === 'skipped' ? 'skipped' : 'failed')),
        width: i.width, height: i.height, bytes: i.bytes
      }));
      return {
        ok: pub.progress.failed === 0 && pub.status !== 'cancelled' && pub.status !== 'failed',
        task_id: task.id, status: task.status, total: results.length,
        succeeded: pub.progress.succeeded, failed: pub.progress.failed + pub.progress.skipped,
        output_dir: outDir, results, artifacts: task.artifacts, task: pub,
        approval_required: approvalRequired
      };
    }

    return await execute('window.PhotoStudioMcp.call(' + JSON.stringify(name) + ',' + JSON.stringify(args) + ')');
  }

  async function runBatchTask(task) {
    task.running = true;
    task.started_at = task.started_at || new Date().toISOString();
    task.updated_at = new Date().toISOString();
    task.status = task.paused ? 'paused' : 'running';
    persistTask(task);
    const loaded = task.loaded;
    const args = task.args || {};
    const outDir = task.output_dir;
    const ext = task.fmt === 'jpeg' ? '.jpg' : '.png';
    const usedOutputs = new Set();
    const perms = (loaded.recipe && loaded.recipe.permissions) || {};
    const internalApproval = task.internal_approval;
    try {
      for (const item of task.items) {
        if (item.status !== 'queued') continue;
        while (task.paused && !task.cancel_requested) {
          if (task.status !== 'paused') {
            task.status = 'paused';
            task.updated_at = new Date().toISOString();
            persistTask(task);
          }
          await sleep(100);
        }
        if (task.cancel_requested) {
          item.status = 'skipped';
          item.error = 'cancelled';
          item.finished_at = new Date().toISOString();
          persistTask(task);
          continue;
        }
        task.status = 'running';
        item.status = 'running';
        item.attempts++;
        item.started_at = new Date().toISOString();
        item.error = null;
        task.updated_at = item.started_at;
        persistTask(task);
        const inPath = item.input;
        const stem = path.basename(inPath, path.extname(inPath));
        const outSpec = item.out_spec || {};
        const vars = Object.assign({}, loaded.vars, {
          name: stem, stem, filename: path.basename(inPath),
          index: item.input_index, output_index: item.output_index,
          suffix: outSpec.suffix || ''
        }, isObj(args.vars) ? args.vars : {});
        try {
          const opened = await callTool('photo_open_image', { path: inPath }, internalApproval);
          if (!opened || opened.ok === false) throw new Error((opened && opened.error) || '打开失败');
          vars.doc_width = opened.width;
          vars.doc_height = opened.height;
          if (loaded.recipe && loaded.recipe.inputs) {
            const inputStat = await fsp.stat(inPath);
            const inputFormat = path.extname(inPath).toLowerCase().replace(/^\./, '');
            const inputCheck = WorkflowPack.validateInput(loaded.recipe.inputs, {
              input: {
                width: opened.width,
                height: opened.height,
                bytes: inputStat.size,
                format: inputFormat,
                extension: inputFormat,
                metadata: {}
              }
            });
            if (!inputCheck.ok) throw new Error('配方前置检查失败：' + inputCheck.errors.join('；'));
          }
          for (const rawStep of loaded.steps) {
            const st = WorkflowPack.interpolate(rawStep, vars) || {};
            if (st.when != null) {
              let shouldRun = true;
              try { shouldRun = WorkflowPack.evaluateCondition(String(st.when), vars); }
              catch (_) { shouldRun = evalWorkflowCondition(st.when, vars); }
              if (!shouldRun) continue;
            }
            const tool = String(st.tool || st.name || '');
            if (!tool) throw new Error('recipe step 缺少 tool');
            const toolName = tool.startsWith('photo_') ? tool : 'photo_' + tool;
            const stepArgs = isObj(st.args) ? st.args : {};
            if (WorkflowPack.isControlPlaneTool(toolName)) {
              throw new Error('配方步骤不能调用控制面工具：' + toolName);
            }
            if (Array.isArray(perms.deniedTools) && perms.deniedTools.includes(toolName)) {
              throw new Error('配方权限拒绝该工具：' + toolName);
            }
            if (Array.isArray(perms.allowedTools) && perms.allowedTools.length && !perms.allowedTools.includes(toolName)) {
              throw new Error('工具不在配方允许列表：' + toolName);
            }
            if (perms.network === false && ['photo_probe_generation', 'photo_generate_layer'].includes(toolName)) {
              throw new Error('配方声明 network:false，已拒绝联网生成工具：' + toolName);
            }
            if (perms.overwrite === false && stepArgs.overwrite === true) {
              throw new Error('配方声明 overwrite:false，拒绝步骤中的 overwrite:true。');
            }
            const r = await callTool(toolName, stepArgs, internalApproval);
            if (r && r.layer_id) vars.last_layer_id = r.layer_id;
            if (r && r.candidate_id) vars.last_candidate_id = r.candidate_id;
            if (r && r.ok === false) throw new Error(r.error || 'step failed: ' + tool);
            if (Array.isArray(st.assertions) && st.assertions.length) {
              const checked = await runRecipeAssertions(st.assertions, {
                vars,
                result: r,
                outputs: r && r.path ? [r] : [],
                steps: []
              });
              if (!checked.ok) throw new Error('步骤断言失败：' + JSON.stringify(checked.checks || []).slice(0, 500));
            }
          }
          const recipeAssertions = [].concat(
            Array.isArray(loaded.recipe && loaded.recipe.assert) ? loaded.recipe.assert : [],
            Array.isArray(loaded.recipe && loaded.recipe.assertions) ? loaded.recipe.assertions : []
          );
          if (recipeAssertions.length) {
            const assertion = await runRecipeAssertions(recipeAssertions, {
              vars, steps: [], outputs: []
            });
            if (assertion && assertion.ok === false) throw new Error('配方验收失败：' + JSON.stringify(assertion.checks || []).slice(0, 500));
          }
          if (outSpec.width != null || outSpec.height != null) {
            const r = await callTool('photo_resize_document', { width: outSpec.width, height: outSpec.height, fit: outSpec.fit || 'stretch' }, internalApproval);
            if (r && r.ok === false) throw new Error(r.error || 'resize failed');
          }
          const baseTemplate = String(args.name_template || loaded.name_template || '{{stem}}{{suffix}}').replace(/\.(png|jpe?g)$/i, '');
          const outName = String(WorkflowPack.interpolate(baseTemplate, vars) || '') + ext;
          const outPath = path.resolve(outDir, outName);
          const outRel = path.relative(outDir, outPath);
          if (!outRel || outRel.startsWith('..' + path.sep) || outRel === '..' || path.isAbsolute(outRel)) {
            throw new Error('输出路径越界：' + outName);
          }
          if (usedOutputs.has(outPath)) throw new Error('多个批量项生成了相同输出路径：' + outPath);
          if (permission.mode === 'draft' && path.resolve(outPath) === path.resolve(inPath)) {
            throw new Error('草稿模式禁止覆盖输入原图：' + outPath);
          }
          if (fs.existsSync(outPath) && perms.overwrite === false) {
            throw new Error('配方声明 overwrite:false，拒绝覆盖已有输出：' + outPath);
          }
          const exp = await callTool('photo_export_image', {
            path: outPath,
            format: task.fmt,
            overwrite: perms.overwrite === true
          }, internalApproval);
          if (!exp || exp.ok === false) throw new Error((exp && exp.error) || '导出失败');
          usedOutputs.add(outPath);
          item.output = outPath;
          item.width = exp.width;
          item.height = exp.height;
          item.bytes = exp.bytes;
          item.status = 'succeeded';
          item.finished_at = new Date().toISOString();
        } catch (err) {
          item.status = 'failed';
          item.error = (err && err.message) || String(err);
          item.finished_at = new Date().toISOString();
          if (args.stop_on_error !== false) {
            for (const rest of task.items) {
              if (rest.status === 'queued') { rest.status = 'skipped'; rest.error = 'stopped after failure'; rest.finished_at = new Date().toISOString(); }
            }
            break;
          }
        } finally {
          try { await callTool('photo_close_document', {}, internalApproval); } catch (_) { /* ignore */ }
          task.updated_at = new Date().toISOString();
          persistTask(task);
        }
      }
      if (task.cancel_requested) task.status = 'cancelled';
      else if (task.items.some((i) => i.status === 'failed')) task.status = 'failed';
      else if (task.items.some((i) => i.status === 'skipped')) task.status = task.items.some((i) => i.status === 'succeeded') ? 'partial' : 'cancelled';
      else task.status = 'succeeded';
      task.finished_at = new Date().toISOString();
      task.updated_at = task.finished_at;
      task.running = false;
      if (args.report !== false) {
        try { task.artifacts = await writeBatchReport(task, outDir, internalApproval, { overwrite: args.overwrite === true }); }
        catch (err) { task.report_error = (err && err.message) || String(err); }
      }
      persistTask(task);
      return task;
    } catch (err) {
      task.status = 'failed';
      task.error = (err && err.message) || String(err);
      task.finished_at = new Date().toISOString();
      task.updated_at = task.finished_at;
      task.running = false;
      persistTask(task);
      return task;
    }
  }

  function evalWorkflowCondition(condition, vars) {
    if (typeof condition === 'boolean') return condition;
    const text = String(condition == null ? '' : condition).trim();
    if (!text) return true;
    if (text === 'true') return true;
    if (text === 'false') return false;
    const eq = text.match(/^\{\{\s*([A-Za-z0-9_]+)\s*\}\}\s*(==|!=)\s*(.+)$/);
    if (eq) {
      const actual = vars && vars[eq[1]] != null ? String(vars[eq[1]]) : '';
      const expected = String(eq[3] || '').trim().replace(/^['"]|['"]$/g, '');
      return eq[2] === '==' ? actual === expected : actual !== expected;
    }
    const truthy = text.match(/^\{\{\s*([A-Za-z0-9_]+)\s*\}\}$/);
    if (truthy) {
      const value = vars && vars[truthy[1]];
      return !(value == null || value === '' || value === false || value === 0 || value === 'false' || value === '0');
    }
    return Boolean(text);
  }

  function escapeHtmlText(value) {
    return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  async function writeBatchReport(task, targetDir, scope, options = {}) {
    const dir = path.resolve(targetDir || task.output_dir);
    if (isProtectedRuntimePath(dir)) throw new Error('批量报告不能写入运行时状态目录：' + dir);
    if (scope) {
      const perm = permissionRequire('photo_batch_report', dir, {}, scope);
      if (!perm.ok) throw new Error(perm.error);
    }
    const overwrite = options.overwrite === true;
    const jsonPath = path.join(dir, 'batch-report.json');
    const htmlPath = path.join(dir, 'batch-report.html');
    for (const reportPath of [jsonPath, htmlPath]) {
      let reportStat = null;
      try { reportStat = await fsp.lstat(reportPath); }
      catch (err) { if (!err || err.code !== 'ENOENT') throw err; }
      if (reportStat && reportStat.isSymbolicLink()) throw new Error('批量报告目标不能是符号链接：' + reportPath);
      if (reportStat && !overwrite) throw new Error('批量报告文件已存在：' + reportPath + '；如需覆盖请传入 overwrite:true。');
      if (reportStat && permission.mode === 'draft') throw new Error('草稿模式禁止覆盖已有批量报告：' + reportPath);
    }
    const assets = path.join(dir, 'batch-report-assets');
    let assetsStat = null;
    try { assetsStat = await fsp.lstat(assets); }
    catch (err) { if (!err || err.code !== 'ENOENT') throw err; }
    if (assetsStat && (assetsStat.isSymbolicLink() || !assetsStat.isDirectory())) {
      throw new Error('批量报告素材目录必须是普通目录：' + assets);
    }
    const plannedAssets = [];
    const plannedBefore = new Set();
    for (const item of task.items) {
      if (!plannedBefore.has(item.input_index)) {
        plannedBefore.add(item.input_index);
        const inExt = path.extname(item.input).toLowerCase() || '.img';
        plannedAssets.push(path.join(assets, 'before-' + item.input_index + inExt));
      }
      if (item.status === 'succeeded' && item.output) {
        const outExt = path.extname(item.output).toLowerCase() || '.png';
        plannedAssets.push(path.join(assets, 'after-' + item.id + outExt));
      }
    }
    for (const assetPath of plannedAssets) {
      let assetStat = null;
      try { assetStat = await fsp.lstat(assetPath); }
      catch (err) { if (!err || err.code !== 'ENOENT') throw err; }
      if (assetStat && assetStat.isSymbolicLink()) throw new Error('批量报告素材目标不能是符号链接：' + assetPath);
      if (assetStat && !overwrite) throw new Error('批量报告素材已存在：' + assetPath + '；如需覆盖请传入 overwrite:true。');
      if (assetStat && permission.mode === 'draft') throw new Error('草稿模式禁止覆盖已有批量报告素材：' + assetPath);
    }
    await fsp.mkdir(assets, { recursive: true });
    if (isProtectedRuntimePath(assets)) throw new Error('批量报告素材目录不能位于运行时状态目录：' + assets);
    const beforeCache = new Map();
    const rows = [];
    for (const item of task.items) {
      let beforeRel = null;
      if (!beforeCache.has(item.input_index)) {
        const inExt = path.extname(item.input).toLowerCase() || '.img';
        const beforeName = 'before-' + item.input_index + inExt;
        const beforePath = path.join(assets, beforeName);
        try { await copyFileAtomic(item.input, beforePath); beforeCache.set(item.input_index, beforeName); beforeRel = beforeName; }
        catch (_) { beforeCache.set(item.input_index, null); }
      } else beforeRel = beforeCache.get(item.input_index);
      let afterRel = null;
      if (item.status === 'succeeded' && item.output) {
        const outExt = path.extname(item.output).toLowerCase() || '.png';
        afterRel = 'after-' + item.id + outExt;
        try { await copyFileAtomic(item.output, path.join(assets, afterRel)); } catch (_) { afterRel = null; }
      }
      rows.push({
        id: item.id, input: item.input, output: item.output, status: item.status,
        attempts: item.attempts, error: item.error || null,
        width: item.width, height: item.height, bytes: item.bytes,
        before: beforeRel ? 'batch-report-assets/' + beforeRel : null,
        after: afterRel ? 'batch-report-assets/' + afterRel : null
      });
    }
    const summary = batchTaskPublic(task);
    const reportJson = {
      schema_version: '1.0', generated_at: new Date().toISOString(),
      task: summary, recipe: task.loaded.name || null,
      permission_mode: permission.mode, output_dir: dir, items: rows
    };
    const htmlRows = rows.map((r) => {
      const before = r.before ? `<img src="${escapeHtmlText(r.before)}" alt="修改前">` : '<span class="muted">无</span>';
      const after = r.after ? `<img src="${escapeHtmlText(r.after)}" alt="修改后">` : '<span class="muted">无</span>';
      const cls = r.status === 'succeeded' ? 'ok' : (r.status === 'failed' ? 'bad' : 'muted');
      return `<tr><td>${escapeHtmlText(r.id)}</td><td><code>${escapeHtmlText(path.basename(r.input))}</code></td><td class="${cls}">${escapeHtmlText(r.status)}</td><td>${r.width ? r.width + '×' + r.height : '—'}</td><td>${before}</td><td>${after}</td><td>${escapeHtmlText(r.error || '')}</td></tr>`;
    }).join('');
    const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>PhotoStudio 批量报告</title><style>body{font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0;background:#f6f7f9;color:#17191c}main{max-width:1400px;margin:auto;padding:28px 20px 60px}h1{margin:0 0 8px}h2{font-size:18px}.muted{color:#667085}.ok{color:#12805c}.bad{color:#d92d20}.card{background:#fff;border:1px solid #d9dde3;border-radius:12px;padding:16px;margin:14px 0}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.stat{border:1px solid #d9dde3;border-radius:9px;padding:10px}.stat strong{display:block;font-size:20px}table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:8px;border-bottom:1px solid #d9dde3;text-align:left;vertical-align:top}th{color:#667085}img{display:block;max-width:180px;max-height:120px;object-fit:contain;border:1px solid #d9dde3;border-radius:6px;background:#eee}</style></head><body><main>' +
      '<h1>PhotoStudio 批量处理报告</h1><p class="muted">任务 ' + escapeHtmlText(task.id) + ' · 配方 ' + escapeHtmlText(task.loaded.name || '未命名') + ' · 权限 ' + escapeHtmlText(permission.mode) + ' · ' + escapeHtmlText(reportJson.generated_at) + '</p>' +
      '<div class="card"><div class="stats"><div class="stat">状态<strong class="' + (task.status === 'succeeded' ? 'ok' : (task.status === 'failed' ? 'bad' : '')) + '">' + escapeHtmlText(task.status) + '</strong></div>' +
      '<div class="stat">总数<strong>' + summary.progress.total + '</strong></div><div class="stat">成功<strong>' + summary.progress.succeeded + '</strong></div>' +
      '<div class="stat">失败<strong>' + summary.progress.failed + '</strong></div><div class="stat">跳过<strong>' + summary.progress.skipped + '</strong></div></div></div>' +
      '<h2>逐项前后对照</h2><div class="card"><table><thead><tr><th>项</th><th>输入</th><th>状态</th><th>输出尺寸</th><th>修改前</th><th>修改后</th><th>错误</th></tr></thead><tbody>' + htmlRows + '</tbody></table></div>' +
      '<p class="muted">JSON 机器可读报告：<a href="batch-report.json">batch-report.json</a></p></main></body></html>';
    await writeFileAtomic(jsonPath, JSON.stringify(reportJson, null, 2));
    await writeFileAtomic(htmlPath, html);
    return { directory: dir, json: jsonPath, html: htmlPath, assets_dir: assets, self_contained_folder: true };
  }

  async function callToolContent(name, args) {
    try {
      const result = await callTool(name, args);
      if (result && result.__mcpContent) return { content: result.__mcpContent, isError: false };
      const ok = result && result.ok !== false;
      return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: !ok };
    } catch (err) {
      const msg = (err && err.message) ? err.message : String(err);
      return { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: msg }) }], isError: true };
    }
  }

  async function handleMessage(msg) {
    if (!isObj(msg)) return null;
    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id');
    const id = msg.id;
    const method = String(msg.method || '');
    const params = isObj(msg.params) ? msg.params : {};
    if (!method) return hasId ? { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request' } } : null;
    if (method.startsWith('notifications/')) return null;

    try {
      if (method === 'initialize') {
        return { jsonrpc: '2.0', id, result: {
          protocolVersion: typeof params.protocolVersion === 'string' && params.protocolVersion ? params.protocolVersion : PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS
        } };
      }
      if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
      if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: await getTools() } };
      if (method === 'tools/call') {
        if (!params.name) return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Missing tool name' } };
        return { jsonrpc: '2.0', id, result: await callToolContent(String(params.name), params.arguments || {}) };
      }
      if (method === 'resources/list') return { jsonrpc: '2.0', id, result: { resources: [] } };
      if (method === 'prompts/list') return { jsonrpc: '2.0', id, result: { prompts: [] } };
      if (method === 'logging/setLevel') return { jsonrpc: '2.0', id, result: {} };
      return hasId ? { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } } : null;
    } catch (err) {
      return hasId ? { jsonrpc: '2.0', id, error: { code: -32603, message: (err && err.message) ? err.message : String(err) } } : null;
    }
  }

  startTaskControlWatcher();
  return {
    handleMessage,
    callTool,
    callToolContent,
    getTools,
    ensureReady,
    stop() {
      if (controlTimer) {
        clearInterval(controlTimer);
        controlTimer = null;
      }
    }
  };
}

function startMcpServer(options) {
  const core = createMcpCore(options);
  let buffer = '';
  let queue = Promise.resolve();
  let stdinEnded = false;

  function send(obj) { try { process.stdout.write(JSON.stringify(obj) + '\n'); } catch (_) { /* client closed */ } }
  function enqueueLine(line) {
    let parsed;
    try { parsed = JSON.parse(line); }
    catch (err) { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    queue = queue.then(async () => {
      for (const item of items) {
        const resp = await core.handleMessage(item);
        if (resp) send(resp);
      }
    }).catch((err) => {
      process.stderr.write('MCP queue error: ' + ((err && err.stack) || err) + '\n');
    });
  }

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (line) enqueueLine(line);
    }
  });
  process.stdin.on('end', () => {
    stdinEnded = true;
    if (buffer.trim()) { enqueueLine(buffer.trim()); buffer = ''; }
    queue.finally(() => { try { options.app.quit(); } catch (_) {} });
  });
  process.stdin.on('error', () => { try { options.app.quit(); } catch (_) {} });
  process.stdout.on('error', () => {});
  process.stdin.resume();

  return { stop: () => { try { options.app.quit(); } catch (_) {} } };
}

module.exports = { startMcpServer, createMcpCore, resolveUserPath, substituteVars };
