// PhotoStudio MCP stdio E2E — real Electron --mcp process, no LLM.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });
const packagedExe = process.env.PHOTOSTUDIO_MCP_EXE || '';
const appRequire = createRequire(path.join(appDir, 'package.json'));
const exe = packagedExe || appRequire('electron');
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
if (process.platform === 'win32') env.ELECTRON_NO_ATTACH_CONSOLE = '1';
const spawnArgs = packagedExe ? ['--mcp'] : (process.platform === 'linux' ? [appDir, '--mcp', '--no-sandbox', '--disable-gpu'] : [appDir, '--mcp']);
const child = spawn(exe, spawnArgs, { cwd: appDir, env, stdio: ['pipe', 'pipe', 'pipe'] });
const resultPath = process.env.PHOTOSTUDIO_MCP_RESULT || path.join(outDir, 'mcp-results.json');

const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail: String(detail).split(root).join('<repo>').split(os.tmpdir()).join('<tmp>').slice(0, 500) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail)); }
let nextId = 1;
let buf = '';
const pending = new Map();
const stdoutJunk = [];
const stderr = [];
child.stderr.on('data', (d) => stderr.push(String(d)));
child.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (_) { stdoutJunk.push(line.slice(0, 200)); continue; }
    if (msg.id !== undefined && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); p.resolve(msg); }
  }
});
function request(method, params = {}, timeout = 120000) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { pending.delete(id); reject(new Error('timeout: ' + method)); }, timeout);
    pending.set(id, { resolve: (m) => { clearTimeout(t); resolve(m); } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
function notify(method, params = {}) { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n'); }
function resultText(resp) {
  const c = resp && resp.result && Array.isArray(resp.result.content) ? resp.result.content : [];
  const t = c.find((x) => x && x.type === 'text');
  try { return t ? JSON.parse(t.text) : null; } catch (_) { return { raw: t && t.text }; }
}
async function call(name, args = {}) {
  const resp = await request('tools/call', { name, arguments: args });
  const out = resultText(resp) || {};
  return { resp, out, isError: Boolean(resp.result && resp.result.isError) };
}
function pngSize(file) { const b = fs.readFileSync(file); return { magic: b.slice(0, 8).toString('hex'), w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length }; }
function sha(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

try {
  const init = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'photostudio-mcp-e2e', version: '1.0' } });
  check('initialize handshake returns protocol, server info and instructions', init.result && init.result.protocolVersion === '2025-06-18' && init.result.serverInfo && init.result.serverInfo.name === 'photostudio' && init.result.capabilities.tools && /photo_open_image/.test(init.result.instructions || ''), JSON.stringify(init.result).slice(0, 300));
  notify('notifications/initialized');

  const tl = await request('tools/list');
  const tools = (tl.result && tl.result.tools) || [];
  const names = tools.map((t) => t.name);
  const expectNames = ['photo_open_image', 'photo_list_documents', 'photo_get_document_state', 'photo_get_preview', 'photo_export_image', 'photo_undo', 'photo_redo', 'photo_find_red_boxes', 'photo_replace_red_boxes_with_image', 'photo_replace_region_with_image', 'photo_apply_adjustment', 'photo_add_text', 'photo_add_shape', 'photo_add_layer', 'photo_snapshot', 'photo_inspect', 'photo_assert', 'photo_diff', 'photo_edit_report', 'photo_export_report', 'photo_permission_status', 'photo_set_permission_mode', 'photo_search_tools', 'photo_get_guide', 'photo_task_list', 'photo_list_candidates', 'photo_select_candidate', 'photo_probe_raw_tools', 'photo_import_raw', 'photo_privacy_preview', 'photo_strip_metadata', 'photo_probe_generation', 'photo_generate_layer', 'photo_validate_recipe', 'photo_export_skill_pack', 'photo_update_text', 'photo_add_adjustment_layer', 'photo_add_mask', 'photo_create_group', 'photo_detect_text', 'photo_replace_text', 'photo_analyze_text_style', 'photo_select_subject', 'photo_remove_background', 'photo_import_psd', 'photo_export_psd', 'photo_apply_recipe', 'photo_batch_apply', 'photo_new_document', 'photo_save_project', 'photo_list_filters', 'photo_apply_filter', 'photo_pick_best'];
  check('tools/list returns the 102 PhotoStudio tools', tools.length === 102 && expectNames.every((n) => names.includes(n)) && new Set(names).size === names.length, names.join(', '));
  check('tool input schemas are MCP object schemas; image_path is required for red-box replacement', tools.every((t) => t.inputSchema && t.inputSchema.type === 'object') && tools.find((t) => t.name === 'photo_replace_red_boxes_with_image').inputSchema.required.includes('image_path') && tools.find((t) => t.name === 'photo_open_image').inputSchema.required.includes('path'));

  const docs0 = await call('photo_list_documents');
  check('fresh MCP server starts with no documents', docs0.isError === false && docs0.out.ok === true && docs0.out.documents.length === 0, JSON.stringify(docs0.out).slice(0, 200));

  const shotPath = path.join(root, 'tests', 'fixtures', 'sample_board_red_boxes.png');
  const productPath = path.join(root, 'tests', 'fixtures', 'sample_replacement.png');
  const open = await call('photo_open_image', { path: shotPath });
  check('photo_open_image opens the 1333×604 screenshot as active document', open.out.ok === true && open.out.width === 1333 && open.out.height === 604 && open.out.layers.length === 1 && open.out.document_id, JSON.stringify(open.out).slice(0, 300));
  const shotDocId = open.out.document_id;

  const st = await call('photo_get_document_state');
  check('photo_get_document_state returns document id, file path, size, layers and history', st.out.ok === true && st.out.document_id === shotDocId && st.out.file_path === shotPath && st.out.width === 1333 && st.out.layers.length === 1 && st.out.history.includes('打开图片'), JSON.stringify(st.out).slice(0, 300));

  const pv1 = await call('photo_get_preview');
  const pv1Img = pv1.resp.result.content.find((c) => c.type === 'image');
  const pv1Meta = JSON.parse(pv1.resp.result.content.find((c) => c.type === 'text').text);
  fs.writeFileSync(path.join(outDir, 'mcp_preview_before.jpg'), Buffer.from(pv1Img.data, 'base64'));
  check('photo_get_preview returns an MCP image content block and a preview_path', pv1Img && pv1Img.mimeType === 'image/jpeg' && pv1Img.data.length > 1000 && pv1Meta.ok === true && fs.existsSync(pv1Meta.preview_path) && pv1Meta.width === 1333, JSON.stringify(pv1Meta).slice(0, 300));

  const det = await call('photo_find_red_boxes');
  check('photo_find_red_boxes finds both red boxes (69×69, 41×41 inner)', det.out.ok === true && det.out.count === 2 && det.out.boxes.map((b) => b.inner.w + '×' + b.inner.h).join(',') === '69×69,41×41', JSON.stringify(det.out).slice(0, 300));

  const rep = await call('photo_replace_red_boxes_with_image', { image_path: productPath });
  check('photo_replace_red_boxes_with_image replaces both thumbnails from a local image path', rep.out.ok === true && rep.out.replaced === 2 && rep.out.history === 'AI: 替换红框图片' && rep.out.layer_id, JSON.stringify(rep.out).slice(0, 300));

  const st2 = await call('photo_get_document_state');
  check('after replacement the document has 2 layers and the AI history step', st2.out.layers.length === 2 && st2.out.history.includes('AI: 替换红框图片') && st2.out.history_index === 1, JSON.stringify({ layers: st2.out.layers, history: st2.out.history }).slice(0, 300));

  const pv2 = await call('photo_get_preview');
  const pv2Img = pv2.resp.result.content.find((c) => c.type === 'image');
  const pv2Meta = JSON.parse(pv2.resp.result.content.find((c) => c.type === 'text').text);
  const beforeHash = sha(fs.readFileSync(path.join(outDir, 'mcp_preview_before.jpg')));
  const afterBuf = Buffer.from(pv2Img.data, 'base64');
  fs.writeFileSync(path.join(outDir, 'mcp_preview_after.jpg'), afterBuf);
  check('photo_get_preview shows a changed image after replacement', pv2Img && sha(afterBuf) !== beforeHash && pv2Meta.ok === true, JSON.stringify(pv2Meta).slice(0, 200));

  const exportPath = path.join(outDir, 'mcp_export_after.png');
  try { fs.unlinkSync(exportPath); } catch (_) {}
  const exp = await call('photo_export_image', { path: exportPath });
  const png = fs.existsSync(exportPath) ? pngSize(exportPath) : null;
  check('photo_export_image writes a valid full-size PNG to an absolute path', exp.out.ok === true && png && png.magic === '89504e470d0a1a0a' && png.w === 1333 && png.h === 604 && png.bytes > 100000, JSON.stringify(exp.out).slice(0, 300) + ' ' + JSON.stringify(png));

  const un = await call('photo_undo');
  const re = await call('photo_redo');
  check('photo_undo / photo_redo move through the document history', un.out.ok === true && un.out.layers.length === 1 && re.out.ok === true && re.out.layers.length === 2, JSON.stringify({ un: un.out.layers.length, re: re.out.layers.length }));

  const adj = await call('photo_apply_adjustment', { type: 'desaturate', amount: 100, layer_id: 'all' });
  const st3 = await call('photo_get_document_state');
  check('generic editing tools are reachable through the photo_ prefix (apply_adjustment)', adj.out.ok === true && st3.out.history[st3.out.history.length - 1] === 'AI: 黑白', JSON.stringify(adj.out).slice(0, 200) + ' ' + JSON.stringify(st3.out.history));

  const open2 = await call('photo_open_image', { path: productPath });
  const docs2 = await call('photo_list_documents');
  const sel = await call('photo_select_document', { document_id: shotDocId });
  check('multiple documents can be opened, listed and switched', open2.out.ok === true && docs2.out.documents.length === 2 && sel.out.ok === true && sel.out.document_id === shotDocId, JSON.stringify(docs2.out).slice(0, 300));

  const missing = await call('photo_open_image', { path: path.join(root, 'tests', 'fixtures', 'nope-xyz.png') });
  const unknown = await call('photo_no_such_tool', {});
  check('missing files and unknown tools return isError instead of crashing', missing.isError === true && /找不到图片/.test(missing.out.error || '') && unknown.isError === true && /未知工具/.test(unknown.out.error || ''), JSON.stringify({ missing: missing.out, unknown: unknown.out }).slice(0, 300));

  check('MCP stdout contained only JSON-RPC lines', stdoutJunk.length === 0, stdoutJunk.slice(0, 3).join(' | '));

  child.stdin.end();
  const code = await new Promise((resolve) => { const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve('timeout'); }, 15000); child.on('close', (c) => { clearTimeout(t); resolve(c); }); });
  check('server exits cleanly after stdin closes', code === 0, 'exit=' + code + ' stderr=' + stderr.join('').slice(-200));

  const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
  fs.writeFileSync(resultPath, JSON.stringify(summary, null, 2));
  console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
  process.exitCode = summary.failed ? 1 : 0;
} catch (e) {
  console.error('E2E THREW', e && e.stack || e);
  try { child.kill('SIGKILL'); } catch (_) {}
  console.error('STDERR TAIL', stderr.join('').slice(-1000));
  process.exitCode = 1;
}
