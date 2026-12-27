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

const PROTOCOL_VERSION = '2025-06-18';
const PACKAGE_VERSION = require('./package.json').version;
const SERVER_INFO = { name: 'photostudio', version: PACKAGE_VERSION };
const MAX_IMAGE_BYTES = 100 * 1024 * 1024;
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'];

const INSTRUCTIONS = [
  'PhotoStudio 本地图像编辑器 MCP 服务。图片的打开、查看、修改和导出都在本机完成。',
  '常用流程：photo_open_image 打开绝对路径图片 → photo_get_document_state / photo_get_preview 查看 → 调用修改工具 → photo_export_image 导出到新的绝对路径（不要默认覆盖原图）。',
  '所有坐标是文档像素（左上角 0,0）。红框换图请直接把 image_path 传给 photo_replace_red_boxes_with_image；它同时支持 fit: cover/contain/stretch、remove_boxes、indexes。',
  '验证编辑：先 photo_snapshot 存快照 → 修改 → photo_inspect / photo_assert / photo_diff 检查 → 失败可用 photo_restore_snapshot 或 photo_assert(rollback_on_fail:true) 回滚。photo_get_document_state 现在返回每层 bbox、完整文字与 text_style。',
  '批处理：photo_apply_recipe 对当前文档执行配方；photo_batch_apply 对输入目录逐张执行并导出（配方 steps 是 {tool, args} 数组，支持 {{stem}} 等变量与 outputs 多尺寸）。',
  '本地 OCR：photo_detect_text 识别当前文档文字；photo_replace_text 原位改字；photo_redact_sensitive 隐私打码。抠图：photo_select_subject → photo_remove_background / photo_replace_background。',
  '每次编辑后可用 photo_get_preview 看效果，photo_undo 可撤销一步。PhotoStudio 窗口默认隐藏，无需用户手动操作界面。'
].join('\n');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function resolveUserPath(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) throw new Error('缺少文件路径。');
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
  if (s === '~') s = os.homedir();
  else if (s.startsWith('~/') || s.startsWith('~\\')) s = path.join(os.homedir(), s.slice(2));
  return path.resolve(s);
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

async function writeDataUrl(target, dataUrl) {
  const parsed = dataUrlToBuffer(dataUrl);
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(target, parsed.buf);
  return { bytes: parsed.buf.length, mime: parsed.mime };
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
    if (!toolsPromise) toolsPromise = ensureReady().then(() => execute('window.PhotoStudioMcp.listTools()'));
    return toolsPromise;
  }

  async function loadRecipe(args) {
    args = args || {};
    let recipe = args.recipe;
    if (typeof recipe === 'string') {
      const p = resolveUserPath(recipe);
      try { recipe = JSON.parse(await fsp.readFile(p, 'utf8')); }
      catch (err) { return { error: '无法读取配方文件：' + p + ' — ' + (err && err.message || err) }; }
    }
    if (!recipe && args.template_id) {
      const p = path.join(__dirname, 'recipes', String(args.template_id) + '.json');
      try { recipe = JSON.parse(await fsp.readFile(p, 'utf8')); }
      catch (err) { return { error: '找不到模板：' + args.template_id }; }
    }
    if (!recipe || !isObj(recipe)) return { error: '缺少 recipe（对象或 .psrecipe 文件路径）或 template_id。' };
    const steps = Array.isArray(recipe.steps) ? recipe.steps : [];
    const outputs = Array.isArray(recipe.outputs) ? recipe.outputs : null;
    return { name: recipe.name || null, description: recipe.description || '', steps, outputs, vars: recipe.vars || {}, recipe };
  }

  async function callTool(name, args) {
    await ensureReady();
    args = isObj(args) ? args : {};
    name = String(name || '');

    if (name === 'photo_open_image') {
      const p = resolveUserPath(args.path);
      const st = await fsp.stat(p).catch(() => null);
      if (!st || !st.isFile()) return { ok: false, error: '找不到图片文件：' + p };
      const ext = path.extname(p).toLowerCase();
      if (ext === '.pstudio') {
        let json;
        try { json = JSON.parse(await fsp.readFile(p, 'utf8')); } catch (err) { return { ok: false, error: '无法解析 .pstudio 项目：' + (err && err.message || err) }; }
        return await execute('window.PhotoStudioMcp.openProjectData(' + JSON.stringify({ json, filePath: p, name: path.basename(p) }) + ')');
      }
      if (ext === '.psd') return await callTool('photo_import_psd', { path: p });
      const img = await fileToDataUrl(p);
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
      const payload = await execute('window.PhotoStudioMcp.serializeActiveProject()');
      if (!payload || payload.ok === false) return payload || { ok: false, error: '无法序列化当前文档。' };
      await fsp.mkdir(path.dirname(out), { recursive: true });
      await fsp.writeFile(out, payload.json, 'utf8');
      await execute('window.PhotoStudioMcp.noteProjectSaved(' + JSON.stringify({ path: out, name: path.basename(out) }) + ')');
      return { ok: true, path: out, bytes: Buffer.byteLength(payload.json), width: payload.width, height: payload.height };
    }

    if (name === 'photo_import_psd') {
      if (!args.path) return { ok: false, error: 'photo_import_psd 需要 path。' };
      const p = resolveUserPath(args.path);
      let mod; try { mod = require('./psd'); } catch (err) { return { ok: false, error: 'PSD 模块不可用：' + (err && err.message || err) }; }
      let r;
      try { r = await mod.readPsdFile(p); } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
      if (!r || r.ok === false) return r || { ok: false, error: 'PSD 读取失败。' };
      return await execute('window.PhotoStudioMcp.openPsdDocument(' + JSON.stringify(Object.assign({}, r, { filePath: p, fileName: path.basename(p) })) + ')');
    }

    if (name === 'photo_export_psd') {
      if (!args.path) return { ok: false, error: 'photo_export_psd 需要 path。' };
      const out = resolveUserPath(args.path);
      const payload = await execute('window.PhotoStudioMcp.exportPsdPayload()');
      if (!payload || payload.ok === false) return payload || { ok: false, error: '无法取得当前文档图层。' };
      let mod; try { mod = require('./psd'); } catch (err) { return { ok: false, error: 'PSD 模块不可用：' + (err && err.message || err) }; }
      try { return await mod.writePsdFile(out, payload); } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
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
      const payload = { entries };
      if (args.similar_threshold != null) payload.similarThreshold = args.similar_threshold;
      const ranked = await execute('window.PhotoStudioMcp.bestPhotoRank(' + JSON.stringify(payload) + ')');
      if (!ranked || ranked.ok === false) return ranked || { ok: false, error: '无法排名照片。' };
      const best = ranked.ranking[0] || null;
      return {
        ok: true,
        count: ranked.count,
        best: best ? { id: best.id, path: best.path, name: best.name, total: best.total, reasons: best.reasons } : null,
        summary: ranked.summary,
        ranking: ranked.ranking.map((r) => ({
          rank: r.rank, id: r.id, path: r.path, name: r.name, total: r.total,
          scores: r.scores, reasons: r.reasons, warnings: r.warnings,
          similar_to: r.similarTo, width: r.width, height: r.height, tags: r.tags
        })),
        groups: ranked.groups,
        weights: ranked.weights
      };
    }

    if (name === 'photo_apply_recipe') {
      const loaded = await loadRecipe(args);
      if (loaded.error) return { ok: false, error: loaded.error };
      const vars = Object.assign({}, loaded.vars, isObj(args.vars) ? args.vars : {});
      try { const st0 = await callTool('photo_get_document_state', {}); if (st0 && st0.ok !== false) { vars.doc_width = st0.width; vars.doc_height = st0.height; } } catch (_) { /* optional */ }
      const results = [];
      for (let i = 0; i < loaded.steps.length; i++) {
        const st = substituteVars(loaded.steps[i] || {}, vars) || {};
        const tool = String(st.tool || st.name || '');
        if (!tool) { results.push({ i, tool: '', ok: false, error: 'step 缺少 tool' }); break; }
        const targs = isObj(st.args) ? st.args : {};
        const tname = tool.startsWith('photo_') ? tool : 'photo_' + tool;
        let r;
        try { r = await callTool(tname, targs); } catch (err) { r = { ok: false, error: (err && err.message) || String(err) }; }
        if (r && r.layer_id) vars.last_layer_id = r.layer_id;
        const ok = !(r && r.ok === false);
        results.push({ i, tool: tname, ok, error: ok ? undefined : (r && r.error) || 'failed' });
        if (!ok && args.stop_on_error !== false) break;
      }
      return { ok: results.every((x) => x.ok), recipe: loaded.name, applied: results.filter((x) => x.ok).length, total: loaded.steps.length, steps: results };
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
      await fsp.mkdir(outDir, { recursive: true });
      const fmt = String(args.format || '').toLowerCase() === 'jpeg' || String(args.format || '').toLowerCase() === 'jpg' ? 'jpeg' : 'png';
      const ext = fmt === 'jpeg' ? '.jpg' : '.png';
      const outputs = Array.isArray(args.outputs) ? args.outputs : (Array.isArray(loaded.outputs) ? loaded.outputs : [{}]);
      const results = [];
      let succeeded = 0, failed = 0;
      for (let idx = 0; idx < inputs.length; idx++) {
        const inPath = inputs[idx];
        const stem = path.basename(inPath, path.extname(inPath));
        for (let oi = 0; oi < outputs.length; oi++) {
          const outSpec = outputs[oi] || {};
          const vars = Object.assign({}, loaded.vars, { name: stem, stem, filename: path.basename(inPath), index: idx, output_index: oi, suffix: outSpec.suffix || '' }, isObj(args.vars) ? args.vars : {});
          let failure = null;
          try {
            const opened = await callTool('photo_open_image', { path: inPath });
            if (!opened || opened.ok === false) throw new Error((opened && opened.error) || '打开失败');
            vars.doc_width = opened.width; vars.doc_height = opened.height;
            for (const rawStep of loaded.steps) {
              const st = substituteVars(rawStep, vars) || {};
              const tool = String(st.tool || st.name || '');
              if (!tool) throw new Error('recipe step 缺少 tool');
              const r = await callTool(tool.startsWith('photo_') ? tool : 'photo_' + tool, isObj(st.args) ? st.args : {});
              if (r && r.layer_id) vars.last_layer_id = r.layer_id;
              if (r && r.ok === false) throw new Error(r.error || 'step failed: ' + tool);
            }
            if (outSpec.width != null || outSpec.height != null) {
              const r = await callTool('photo_resize_document', { width: outSpec.width, height: outSpec.height, fit: outSpec.fit || 'stretch' });
              if (r && r.ok === false) throw new Error(r.error || 'resize failed');
            }
            const baseTemplate = String(args.name_template || loaded.name_template || '{{stem}}{{suffix}}').replace(/\.(png|jpe?g)$/i, '');
            const outName = substituteVars(baseTemplate, vars) + ext;
            const outPath = path.join(outDir, outName);
            const exp = await callTool('photo_export_image', { path: outPath, format: fmt });
            if (!exp || exp.ok === false) throw new Error((exp && exp.error) || '导出失败');
            results.push({ input: inPath, output: outPath, ok: true, width: exp.width, height: exp.height, bytes: exp.bytes });
            succeeded++;
          } catch (err) {
            failure = (err && err.message) || String(err);
            results.push({ input: inPath, output: null, ok: false, error: failure });
            failed++;
          }
          try { await callTool('photo_close_document', {}); } catch (_) { /* ignore */ }
        }
      }
      return { ok: failed === 0, total: results.length, succeeded, failed, output_dir: outDir, results };
    }

    return await execute('window.PhotoStudioMcp.call(' + JSON.stringify(name) + ',' + JSON.stringify(args) + ')');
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

  return { handleMessage, callTool, callToolContent, getTools, ensureReady };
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
