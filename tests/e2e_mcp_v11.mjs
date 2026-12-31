// PhotoStudio 1.1.0 MCP E2E — new document model, verification, masks,
// adjustment layers, OCR, background, PSD, recipes and batch. No LLM.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const outDir = path.join(root, 'tests', 'out', 'e2e-v11');
fs.mkdirSync(outDir, { recursive: true });
const appRequire = createRequire(path.join(appDir, 'package.json'));
const appVersion = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')).version;
const { PNG } = appRequire('pngjs');
const packagedExe = process.env.PHOTOSTUDIO_MCP_EXE || '';
const exe = packagedExe || appRequire('electron');
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
if (process.platform === 'win32') env.ELECTRON_NO_ATTACH_CONSOLE = '1';
const spawnArgs = packagedExe ? ['--mcp'] : (process.platform === 'linux' ? [appDir, '--mcp', '--no-sandbox', '--disable-gpu'] : [appDir, '--mcp']);
const resultPath = process.env.PHOTOSTUDIO_MCP_RESULT || path.join(root, 'tests', 'out', 'mcp-v11-results.json');
const child = spawn(exe, spawnArgs, { cwd: appDir, env, stdio: ['pipe', 'pipe', 'pipe'] });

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
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch (_) { stdoutJunk.push(line.slice(0, 200)); continue; }
    if (msg.id !== undefined && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); p.resolve(msg); }
  }
});
function request(method, params = {}, timeout = 180000) {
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
function writePng(file, w, h, fn) {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y) || [0, 0, 0, 255];
    const i = (y * w + x) * 4;
    png.data[i] = c[0]; png.data[i + 1] = c[1]; png.data[i + 2] = c[2]; png.data[i + 3] = c[3] == null ? 255 : c[3];
  }
  fs.writeFileSync(file, PNG.sync.write(png));
}
function pngSize(file) { const b = fs.readFileSync(file); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length }; }
function findLayer(st, pred) { return (st.layers || []).find(pred); }
function near(actual, expected, tol = 3) { return Math.abs(actual - expected) <= tol; }
function withExifJpeg(source, meta) {
  const tiff = Buffer.alloc(180);
  tiff.write('II', 0, 2, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  const ifd = 8;
  tiff.writeUInt16LE(5, ifd);
  const entries = [
    [0x829a, 5, 1, 130],
    [0x829d, 5, 1, 138],
    [0x8827, 3, 1, meta.iso],
    [0x9204, 10, 1, 146],
    [0x9003, 2, 20, 154]
  ];
  entries.forEach(([tag, type, count, value], index) => {
    const offset = ifd + 2 + index * 12;
    tiff.writeUInt16LE(tag, offset);
    tiff.writeUInt16LE(type, offset + 2);
    tiff.writeUInt32LE(count, offset + 4);
    if (type === 3) tiff.writeUInt16LE(value, offset + 8);
    else tiff.writeUInt32LE(value, offset + 8);
  });
  tiff.writeUInt32LE(1, 130);
  tiff.writeUInt32LE(Math.max(1, Math.round(1 / meta.shutterSeconds)), 134);
  tiff.writeUInt32LE(Math.round(meta.fNumber * 10), 138);
  tiff.writeUInt32LE(10, 142);
  tiff.writeInt32LE(Math.round((meta.exposureBias || 0) * 10), 146);
  tiff.writeInt32LE(10, 150);
  tiff.write(meta.timestamp, 154, 19, 'latin1');
  tiff[173] = 0;
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const segment = Buffer.alloc(payload.length + 4);
  segment[0] = 0xff;
  segment[1] = 0xe1;
  segment.writeUInt16BE(payload.length + 2, 2);
  payload.copy(segment, 4);
  return Buffer.concat([source.subarray(0, 2), segment, source.subarray(2)]);
}

try {
  const init = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'photostudio-v11-e2e', version: '1.1' } });
  check('initialize reports serverInfo photostudio ' + appVersion, init.result && init.result.serverInfo && init.result.serverInfo.name === 'photostudio' && init.result.serverInfo.version === appVersion, JSON.stringify(init.result && init.result.serverInfo));
  notify('notifications/initialized');
  const tl = await request('tools/list');
  const tools = (tl.result && tl.result.tools) || [];
  const names = tools.map((t) => t.name);
  check('tools/list exposes 102 tools including verification, P1/P2 and smart-text additions', tools.length === 102 && ['photo_assert', 'photo_inspect', 'photo_diff', 'photo_edit_report', 'photo_permission_status', 'photo_search_tools', 'photo_task_list', 'photo_list_candidates', 'photo_probe_raw_tools', 'photo_privacy_preview', 'photo_probe_generation', 'photo_validate_recipe', 'photo_update_text', 'photo_add_adjustment_layer', 'photo_add_mask', 'photo_create_group', 'photo_detect_text', 'photo_replace_text', 'photo_analyze_text_style', 'photo_redact_sensitive', 'photo_select_subject', 'photo_remove_background', 'photo_replace_background', 'photo_import_psd', 'photo_export_psd', 'photo_apply_recipe', 'photo_list_templates', 'photo_batch_apply', 'photo_new_document', 'photo_save_project', 'photo_list_filters', 'photo_apply_filter', 'photo_pick_best'].every((n) => names.includes(n)), 'count=' + tools.length);
  check('all 102 tool schemas are object schemas and names are unique', tools.every((t) => t.inputSchema && t.inputSchema.type === 'object') && new Set(names).size === 102);

  // ---------- A. document model, snapshot/diff, update_text ----------
  const shot = path.join(root, 'tests', 'fixtures', 'sample_board_red_boxes.png');
  const open = await call('photo_open_image', { path: shot });
  check('photo_open_image still works after refactor', open.out.ok === true && open.out.width === 1333 && open.out.height === 604 && open.out.layers.length === 1);
  const st0 = await call('photo_get_document_state');
  const bg0 = st0.out.layers && st0.out.layers[0];
  check('document state now includes per-layer index and bbox', bg0 && bg0.index === 0 && bg0.bbox && bg0.bbox.x === 0 && bg0.bbox.y === 0 && bg0.bbox.w === 1333 && bg0.bbox.h === 604, JSON.stringify(bg0 && bg0.bbox));
  check('document state includes layer_count and groups', st0.out.layer_count === 1 && Array.isArray(st0.out.groups));

  const addT = await call('photo_add_text', { text: '验证 EDIT 123', align: 'center', font_size: 40, color: '#ff0000', y: 10 });
  const st1 = await call('photo_get_document_state');
  const tl1 = findLayer(st1.out, (l) => l.type === 'text');
  check('text layer state carries full text, text_style and bbox', addT.out.ok === true && tl1 && tl1.text === '验证 EDIT 123' && tl1.text_style && tl1.text_style.fontSize === 40 && tl1.text_style.color === '#ff0000' && tl1.text_style.align === 'center' && tl1.bbox && tl1.bbox.w > 0 && tl1.bbox.h > 0, JSON.stringify(tl1 && { text: tl1.text, style: tl1.text_style, bbox: tl1.bbox }).slice(0, 300));
  const snap = await call('photo_snapshot', { name: 'before-edit' });
  check('photo_snapshot returns a snapshot_id', snap.out.ok === true && /^snap_/.test(snap.out.snapshot_id || ''), JSON.stringify(snap.out).slice(0, 200));
  const snaps = await call('photo_list_snapshots');
  check('photo_list_snapshots lists the saved snapshot', snaps.out.ok === true && snaps.out.snapshots.some((s) => s.snapshot_id === snap.out.snapshot_id));
  const diff0 = await call('photo_diff', { snapshot_id: snap.out.snapshot_id });
  check('photo_diff against an unchanged snapshot reports zero changed pixels', diff0.out.ok === true && diff0.out.changed_pixels === 0 && diff0.out.changed_fraction === 0, JSON.stringify(diff0.out).slice(0, 200));

  const upd = await call('photo_update_text', { layer_id: tl1.id, text: '改后文字 456', font_size: 30, color: '#00ff00' });
  const st2 = await call('photo_get_document_state');
  const tl2 = findLayer(st2.out, (l) => l.id === tl1.id);
  check('photo_update_text changes text, size and colour and records history', upd.out.ok === true && tl2.text === '改后文字 456' && tl2.text_style.fontSize === 30 && tl2.text_style.color === '#00ff00' && st2.out.history.includes('AI: 修改文字'), JSON.stringify(upd.out).slice(0, 250));
  const diff1 = await call('photo_diff', { snapshot_id: snap.out.snapshot_id });
  check('photo_diff after update reports changed pixels and a bbox', diff1.out.ok === true && diff1.out.changed_pixels > 0 && diff1.out.bbox && diff1.out.changed_fraction > 0, JSON.stringify({ n: diff1.out.changed_pixels, b: diff1.out.bbox }).slice(0, 250));

  const insp = await call('photo_inspect', { points: [{ x: 10, y: 10 }, { x: 666, y: 300 }], top_colors: 3, histogram: true });
  check('photo_inspect returns mean colour, alpha coverage, content bbox, points and histogram', insp.out.ok === true && insp.out.width === 1333 && insp.out.alpha_coverage > 0.99 && insp.out.content_bbox && insp.out.points.length === 2 && insp.out.points[0].hex && Array.isArray(insp.out.histogram) && insp.out.histogram.length === 16 && insp.out.top_colors.length === 3, JSON.stringify(insp.out).slice(0, 300));

  const passA = await call('photo_assert', { checks: [{ type: 'size', width: 1333, height: 604 }, { type: 'layer_count', equals: 2 }, { type: 'layer_exists', name: '验证 EDIT 123' }, { type: 'history_contains', text: '修改文字' }] });
  check('photo_assert passes a mixed set of checks', passA.out.ok === true && passA.out.passed === 4 && passA.out.failed === 0 && passA.isError === false, JSON.stringify(passA.out).slice(0, 250));
  const failA = await call('photo_assert', { checks: [{ type: 'size', width: 1 }] });
  check('photo_assert failure returns ok=false and isError=true with details', failA.out.ok === false && failA.isError === true && failA.out.checks[0].ok === false && failA.out.checks[0].detail, JSON.stringify(failA.out).slice(0, 250));
  const textA = await call('photo_assert', { checks: [{ type: 'text_contains', text: 'Starlight' }] });
  check('photo_assert text_contains uses local OCR on the composited image', textA.out.ok === true && textA.out.checks[0].ok === true, JSON.stringify(textA.out).slice(0, 300));

  const restored = await call('photo_restore_snapshot', { snapshot_id: snap.out.snapshot_id });
  const stR = await call('photo_get_document_state');
  const tlR = findLayer(stR.out, (l) => l.id === tl1.id);
  check('photo_restore_snapshot restores the pre-edit text', restored.out.ok === true && tlR && tlR.text === '验证 EDIT 123' && stR.out.history.includes('AI: 恢复快照'), JSON.stringify(restored.out).slice(0, 200));

  // ---------- B. new document, inspect/assert pixel tests, rollback ----------
  const nd = await call('photo_new_document', { name: 'v11-blank', width: 200, height: 120, background: 'white' });
  check('photo_new_document creates a white 200×120 document', nd.out.ok === true && nd.out.width === 200 && nd.out.height === 120 && nd.out.layers.length === 1 && nd.out.layers[0].bbox.w === 200, JSON.stringify(nd.out).slice(0, 200));
  const insW = await call('photo_inspect', { points: [{ x: 5, y: 5 }], top_colors: 2 });
  check('photo_inspect on a white document reports #ffffff and alpha_coverage 1', insW.out.ok === true && insW.out.points[0].hex === '#ffffff' && insW.out.alpha_coverage === 1 && insW.out.top_colors[0].hex === '#ffffff', JSON.stringify(insW.out).slice(0, 200));
  const passW = await call('photo_assert', { checks: [{ type: 'size', width: 200, height: 120 }, { type: 'pixel', x: 5, y: 5, color: '#ffffff' }, { type: 'region_color', x: 0, y: 0, width: 200, height: 120, color: '#ffffff', threshold: 1 }, { type: 'no_red_boxes' }, { type: 'layer_count', equals: 1 }] });
  check('photo_assert pixel/region_color/no_red_boxes checks pass on white', passW.out.ok === true && passW.out.passed === 5, JSON.stringify(passW.out).slice(0, 300));
  const failW = await call('photo_assert', { checks: [{ type: 'pixel', x: 5, y: 5, color: '#000000', tolerance: 5 }] });
  check('photo_assert pixel mismatch fails with actual/expected detail', failW.out.ok === false && failW.out.checks[0].detail.actual === '#ffffff' && failW.out.checks[0].detail.expected === '#000000', JSON.stringify(failW.out).slice(0, 200));

  const shape = await call('photo_add_shape', { kind: 'rect', x: 0, y: 0, width: 100, height: 100, fill: '#ff0000' });
  check('photo_add_shape adds a red 100×100 layer', shape.out.ok === true && shape.out.shape.w === 100, JSON.stringify(shape.out).slice(0, 150));
  const dshape = await call('photo_diff', { against: 'previous' });
  check('photo_diff against the previous state sees the new shape bbox', dshape.out.ok === true && dshape.out.changed_pixels > 0 && dshape.out.bbox && dshape.out.bbox.x === 0 && dshape.out.bbox.y === 0 && dshape.out.bbox.w === 100 && dshape.out.bbox.h === 100, JSON.stringify(dshape.out).slice(0, 250));
  const rb = await call('photo_assert', { checks: [{ type: 'pixel', x: 50, y: 50, color: '#00ff00' }], rollback_on_fail: true });
  const stRb = await call('photo_get_document_state');
  check('photo_assert rollback_on_fail undoes the failed edit', rb.out.ok === false && rb.out.rolled_back === true && stRb.out.layers.length === 1 && stRb.out.history_index === stRb.out.history.length - 1, JSON.stringify({ rb: rb.out.rolled_back, n: stRb.out.layers.length }).slice(0, 200));

  const adj = await call('photo_add_adjustment_layer', { type: 'brightness-contrast', brightness: -100, name: '压黑' });
  const stAdj = await call('photo_get_document_state');
  const adjLayer = stAdj.out.layers.find((l) => l.type === 'adjustment');
  const insAdj = await call('photo_inspect', { points: [{ x: 5, y: 5 }] });
  check('photo_add_adjustment_layer creates a non-destructive adjustment layer and affects pixels', adj.out.ok === true && adjLayer && adjLayer.adjustment.type === 'brightness-contrast' && insAdj.out.points[0].hex === '#000000', JSON.stringify({ adj: adj.out.adjustment, px: insAdj.out.points && insAdj.out.points[0] }).slice(0, 250));
  const hideAdj = await call('photo_set_layer_properties', { layer_id: adjLayer.id, visible: false });
  const insHidden = await call('photo_inspect', { points: [{ x: 5, y: 5 }] });
  const showAdj = await call('photo_set_layer_properties', { layer_id: adjLayer.id, visible: true });
  const insShown = await call('photo_inspect', { points: [{ x: 5, y: 5 }] });
  check('hiding an adjustment layer restores the original pixels (non-destructive)', hideAdj.out.ok === true && insHidden.out.points[0].hex === '#ffffff' && showAdj.out.ok === true && insShown.out.points[0].hex === '#000000', JSON.stringify([insHidden.out.points[0].hex, insShown.out.points[0].hex]));
  const adjUpd = await call('photo_update_adjustment_layer', { layer_id: adjLayer.id, brightness: -50 });
  const insAdj2 = await call('photo_inspect', { points: [{ x: 5, y: 5 }] });
  check('photo_update_adjustment_layer changes the adjustment without new layers', adjUpd.out.ok === true && insAdj2.out.points[0].hex !== '#000000' && insAdj2.out.points[0].hex !== '#ffffff', insAdj2.out.points[0].hex);

  // ---------- C. masks, groups, resize ----------
  const nd2 = await call('photo_new_document', { name: 'v11-mask', width: 200, height: 120, background: 'white' });
  await call('photo_add_layer', { name: 'red', fill: '#ff0000' });
  await call('photo_set_selection', { shape: 'rect', x: 0, y: 0, width: 100, height: 120 });
  const mask = await call('photo_add_mask', {});
  const insMask1 = await call('photo_inspect', { points: [{ x: 50, y: 60 }, { x: 150, y: 60 }] });
  check('photo_add_mask from a selection masks the layer (left red, right white)', mask.out.ok === true && mask.out.has_mask === true && insMask1.out.points[0].hex === '#ff0000' && insMask1.out.points[1].hex === '#ffffff', JSON.stringify(insMask1.out.points).slice(0, 250));
  const unmask = await call('photo_remove_mask', {});
  const insMask2 = await call('photo_inspect', { points: [{ x: 150, y: 60 }] });
  check('photo_remove_mask restores the masked pixels', unmask.out.ok === true && insMask2.out.points[0].hex === '#ff0000', insMask2.out.points[0].hex);

  const grp = await call('photo_create_group', { name: '红组' });
  const stG = await call('photo_get_document_state');
  const gLayer = stG.out.layers.find((l) => l.id === grp.out.layer_ids[0]);
  check('photo_create_group creates a group and assigns the active layer', grp.out.ok === true && stG.out.groups.length === 1 && stG.out.groups[0].name === '红组' && gLayer.group_id === stG.out.groups[0].id, JSON.stringify(stG.out.groups).slice(0, 200));
  await call('photo_set_group_properties', { group_id: stG.out.groups[0].id, visible: false });
  const insG1 = await call('photo_inspect', { points: [{ x: 50, y: 60 }] });
  await call('photo_set_group_properties', { group_id: stG.out.groups[0].id, visible: true });
  const insG2 = await call('photo_inspect', { points: [{ x: 50, y: 60 }] });
  check('group visibility hides and shows all its layers', insG1.out.points[0].hex === '#ffffff' && insG2.out.points[0].hex === '#ff0000', JSON.stringify([insG1.out.points[0].hex, insG2.out.points[0].hex]));
  const rmG = await call('photo_remove_group', { group_id: stG.out.groups[0].id });
  check('photo_remove_group ungroups layers without deleting them', rmG.out.ok === true && (await call('photo_get_document_state')).out.groups.length === 0);

  const rs = await call('photo_resize_document', { width: 100, height: 60, fit: 'stretch' });
  const stRs = await call('photo_get_document_state');
  check('photo_resize_document stretch resizes the document and keeps layers', rs.out.ok === true && stRs.out.width === 100 && stRs.out.height === 60 && stRs.out.layers.length === 2, JSON.stringify({ w: stRs.out.width, h: stRs.out.height, n: stRs.out.layers.length }));

  // ---------- D. save project / close document ----------
  const projPath = path.join(outDir, 'v11-saved.pstudio');
  const saved = await call('photo_save_project', { path: projPath });
  const savedJson = fs.existsSync(projPath) ? JSON.parse(fs.readFileSync(projPath, 'utf8')) : null;
  check('photo_save_project writes a valid .pstudio file', saved.out.ok === true && savedJson && savedJson.format === 'pstudio' && savedJson.width === 100 && savedJson.layers.length === 2 && fs.statSync(projPath).size > 1000, JSON.stringify(saved.out).slice(0, 200));
  const closed = await call('photo_close_document', {});
  check('photo_close_document closes the active document', closed.out.ok === true && closed.out.closed_document_id === nd2.out.document_id, JSON.stringify(closed.out).slice(0, 200));

  // ---------- E. OCR detect / replace / redact ----------
  const ocrPath = path.join(root, 'tests', 'fixtures', 'ocr_sample_zh.png');
  await call('photo_open_image', { path: ocrPath });
  const det = await call('photo_detect_text', {});
  check('photo_detect_text returns Chinese OCR lines with bboxes', det.out.ok === true && det.out.count >= 4 && /文字|识别|测试/.test(det.out.text) && det.out.lines.every((l) => l.bbox && l.bbox.w > 0), JSON.stringify({ n: det.out.count, t: String(det.out.text).slice(0, 80) }));
  const ocrAssert = await call('photo_assert', { checks: [{ type: 'text_contains', text: '文字识别' }] });
  check('photo_assert text_contains passes on OCR-readable Chinese text', ocrAssert.out.ok === true, JSON.stringify(ocrAssert.out).slice(0, 200));
  const rep = await call('photo_replace_text', { index: 0, text: 'HELLO 123' });
  const stRep = await call('photo_get_document_state');
  const repLayer = stRep.out.layers.find((l) => l.name && l.name.startsWith('改字'));
  const repDiff = await call('photo_diff', { against: 'previous' });
  check('photo_replace_text adds a patch layer and changes pixels', rep.out.ok === true && repLayer && repDiff.out.changed_pixels > 0 && repDiff.out.bbox, JSON.stringify(rep.out).slice(0, 200));
  const det2 = await call('photo_detect_text', {});
  check('OCR after in-place text replacement sees the new text', det2.out.ok === true && /HELLO/i.test(det2.out.text), String(det2.out.text).slice(0, 120));
  const red = await call('photo_redact_sensitive', { all: true });
  const stRed = await call('photo_get_document_state');
  check('photo_redact_sensitive pixelates OCR regions on a new 隐私打码 layer', red.out.ok === true && red.out.redacted >= 1 && stRed.out.layers.some((l) => l.name === '隐私打码'), JSON.stringify({ n: red.out.redacted }).slice(0, 150));

  // ---------- F. subject selection / background ----------
  const subj = path.join(outDir, 'subject.png');
  writePng(subj, 120, 120, (x, y) => (x >= 30 && x < 90 && y >= 30 && y < 90) ? [255, 0, 0, 255] : [255, 255, 255, 255]);
  await call('photo_open_image', { path: subj });
  const sel = await call('photo_select_subject', { tolerance: 32 });
  const sb = sel.out.bbox || {};
  check('photo_select_subject finds the 60×60 red square on white', sel.out.ok === true && near(sb.x, 30, 2) && near(sb.y, 30, 2) && near(sb.w, 60, 2) && near(sb.h, 60, 2), JSON.stringify(sel.out).slice(0, 200));
  const rem = await call('photo_remove_background', {});
  const insRem = await call('photo_inspect', { points: [{ x: 5, y: 5 }, { x: 60, y: 60 }] });
  check('photo_remove_background makes outside pixels transparent', rem.out.ok === true && insRem.out.points[0].rgba[3] === 0 && insRem.out.points[1].rgba[3] === 255 && insRem.out.alpha_coverage < 0.5, JSON.stringify(insRem.out.points).slice(0, 200));
  const repl = await call('photo_replace_background', { color: '#00ff00' });
  const insRepl = await call('photo_inspect', { points: [{ x: 5, y: 5 }, { x: 60, y: 60 }] });
  check('photo_replace_background adds a green background behind the subject', repl.out.ok === true && insRepl.out.points[0].hex === '#00ff00' && insRepl.out.points[1].hex === '#ff0000', JSON.stringify(insRepl.out.points).slice(0, 200));

  // ---------- G. PSD round trip ----------
  const psdPath = path.join(outDir, 'v11-export.psd');
  const pexp = await call('photo_export_psd', { path: psdPath });
  check('photo_export_psd writes a non-trivial PSD file', pexp.out.ok === true && fs.existsSync(psdPath) && fs.statSync(psdPath).size > 500, JSON.stringify(pexp.out).slice(0, 200));
  const pimp = await call('photo_import_psd', { path: psdPath });
  check('photo_import_psd reads the PSD back with dimensions and layers', pimp.out.ok === true && pimp.out.width === 120 && pimp.out.height === 120 && pimp.out.layers.length >= 2 && pimp.out.imported_psd === true, JSON.stringify({ w: pimp.out.width, h: pimp.out.height, n: pimp.out.layers && pimp.out.layers.length }));

  // ---------- H. templates, apply_recipe, batch_apply ----------
  const tlT = await call('photo_list_templates');
  check('photo_list_templates returns all built-in and community scene templates', tlT.out.ok === true && tlT.out.templates.length >= 17 && ['ecommerce-multi-size', 'community-ecommerce-white-bg', 'community-privacy-redact-all'].every((id) => tlT.out.templates.some((t) => t.template_id === id)), JSON.stringify(tlT.out.templates.map((t) => t.template_id)));
  const tpl = await call('photo_new_document', { name: 'v11-template', width: 300, height: 200, background: 'white' });
  const ar = await call('photo_apply_recipe', { template_id: 'screenshot-title-bar', vars: { title: '我的标题' } });
  const stAr = await call('photo_get_document_state');
  check('photo_apply_recipe applies a built-in template with doc-size variables', ar.out.ok === true && ar.out.applied === 2 && stAr.out.layers.some((l) => l.type === 'text' && l.text === '我的标题') && stAr.out.layers.some((l) => l.type === 'shape'), JSON.stringify(ar.out).slice(0, 200));

  const binDir = path.join(outDir, 'batch-in');
  const boutDir = path.join(outDir, 'batch-out');
  fs.rmSync(binDir, { recursive: true, force: true }); fs.rmSync(boutDir, { recursive: true, force: true });
  fs.mkdirSync(binDir, { recursive: true });
  writePng(path.join(binDir, 'alpha.png'), 64, 48, () => [30, 90, 160, 255]);
  writePng(path.join(binDir, 'beta.png'), 64, 48, () => [160, 90, 30, 255]);
  const batch = await call('photo_batch_apply', {
    recipe: { name: 'batch-test', steps: [{ tool: 'photo_add_text', args: { text: '{{stem}}', align: 'left', x: 4, y: 4, font_size: 14, color: '#ffffff' } }], outputs: [{ suffix: '_sq', width: 32, height: 32, fit: 'cover' }] },
    input_dir: binDir, output_dir: boutDir, format: 'png'
  });
  const b1 = path.join(boutDir, 'alpha_sq.png'), b2 = path.join(boutDir, 'beta_sq.png');
  check('photo_batch_apply processes both inputs and writes 32×32 outputs', batch.out.ok === true && batch.out.succeeded === 2 && batch.out.failed === 0 && fs.existsSync(b1) && fs.existsSync(b2) && pngSize(b1).w === 32 && pngSize(b1).h === 32 && pngSize(b2).w === 32, JSON.stringify(batch.out));

  // ---------- I. photo_pick_best (local best-photo selection) ----------
  const pickDir = path.join(outDir, 'pick-best');
  fs.rmSync(pickDir, { recursive: true, force: true });
  fs.mkdirSync(pickDir, { recursive: true });
  const PW = 200, PH = 150;
  const sceneFn = (x, y) => {
    const u = x / PW, v = y / PH;
    let r = 70 + 90 * u, g = 100 + 80 * v, b = 150 + 60 * (1 - v);
    if (Math.abs(x - PW * 0.5) < PW * 0.22 && Math.abs(y - PH * 0.48) < PH * 0.22) {
      const s = ((x + y) % 12 < 6) ? 235 : 35;
      r = s; g = Math.round(s * 0.65); b = 255 - s;
    }
    return [r, g, b, 255];
  };
  const sharpPath = path.join(pickDir, 'sharp.png');
  const blurPath = path.join(pickDir, 'blur.png');
  const overPath = path.join(pickDir, 'over.png');
  writePng(sharpPath, PW, PH, sceneFn);
  {
    // 3×3 box blur written as its own PNG
    const W = PW, H = PH;
    const src = new PNG({ width: W, height: H });
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = sceneFn(x, y); const i = (y * W + x) * 4; src.data[i] = c[0]; src.data[i + 1] = c[1]; src.data[i + 2] = c[2]; src.data[i + 3] = 255; }
    const out = new PNG({ width: W, height: H });
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      for (let k = 0; k < 3; k++) {
        let sum = 0, n = 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; sum += src.data[(yy * W + xx) * 4 + k]; n++; }
        out.data[(y * W + x) * 4 + k] = Math.round(sum / n);
      }
      out.data[(y * W + x) * 4 + 3] = 255;
    }
    fs.writeFileSync(blurPath, PNG.sync.write(out));
  }
  writePng(overPath, PW, PH, (x, y) => { const c = sceneFn(x, y); return [Math.min(255, c[0] + 130), Math.min(255, c[1] + 130), Math.min(255, c[2] + 130), 255]; });
  const docsBeforePick = await call('photo_list_documents');
  const pick = await call('photo_pick_best', { paths: [blurPath, overPath, sharpPath] });
  const docsAfterPick = await call('photo_list_documents');
  check('photo_pick_best ranks the sharp photo first with reasons and warnings', pick.out.ok === true && pick.out.count === 3 && pick.out.best && pick.out.best.path === sharpPath && pick.out.ranking[0].rank === 1 && pick.out.ranking[0].reasons.length > 0 && pick.out.ranking.every((r) => typeof r.total === 'number' && r.scores && r.scores.sharpness >= 0), JSON.stringify(pick.out).slice(0, 300));
  check('photo_pick_best flags the blurred and over-exposed photos', (pick.out.ranking.find((r) => r.name === 'blur.png') || {}).warnings && pick.out.ranking.find((r) => r.name === 'blur.png').warnings.some((w) => /模糊|失焦/.test(w)) && pick.out.ranking.find((r) => r.name === 'over.png').warnings.some((w) => /过曝|偏亮|高光溢出/.test(w)), JSON.stringify(pick.out.ranking.map((r) => [r.name, r.total, r.warnings])).slice(0, 300));
  check('photo_pick_best does not open or modify documents', Array.isArray(docsBeforePick.out.documents) && docsBeforePick.out.documents.length === docsAfterPick.out.documents.length && docsBeforePick.out.active_document_id === docsAfterPick.out.active_document_id && JSON.stringify(docsBeforePick.out.documents.map((d) => d.id)) === JSON.stringify(docsAfterPick.out.documents.map((d) => d.id)), JSON.stringify({ before: docsBeforePick.out.documents.length, after: docsAfterPick.out.documents.length }));
  const pickBad = await call('photo_pick_best', { paths: [sharpPath] });
  check('photo_pick_best rejects fewer than 2 paths', pickBad.out.ok === false && pickBad.isError === true && /至少 2/.test(pickBad.out.error || ''), JSON.stringify(pickBad.out).slice(0, 200));
  const demoJpeg = fs.readFileSync(path.join(appDir, 'assets', 'demo-nebula.jpg'));
  const exifA = path.join(pickDir, 'exif-a.jpg');
  const exifB = path.join(pickDir, 'exif-b.jpg');
  fs.writeFileSync(exifA, withExifJpeg(demoJpeg, {
    shutterSeconds: 1 / 125, fNumber: 8, iso: 100, exposureBias: 0, timestamp: '2026:12:29 10:00:00'
  }));
  fs.writeFileSync(exifB, withExifJpeg(demoJpeg, {
    shutterSeconds: 1 / 8, fNumber: 8, iso: 100, exposureBias: 0, timestamp: '2026:12:29 10:00:01'
  }));
  const pickExif = await call('photo_pick_best', { paths: [exifA, exifB] });
  const exifGroup = (pickExif.out.groups || [])[0] || null;
  check('photo_pick_best reads JPEG EXIF and protects an exposure bracket even when ExposureBias is zero',
    pickExif.out.ok === true && pickExif.out.count === 2 && exifGroup && exifGroup.kind === 'hdr' &&
    exifGroup.protected === true && exifGroup.exposureRangeStops > 3 &&
    pickExif.out.ranking.every((item) => item.protected === true && item.recommendation === 'sequence_keep'),
    JSON.stringify({ groups: pickExif.out.groups, ranking: pickExif.out.ranking && pickExif.out.ranking.map((item) => [item.name, item.protected, item.recommendation]) }));

  check('MCP stdout contained only JSON-RPC lines', stdoutJunk.length === 0, stdoutJunk.slice(0, 3).join(' | '));
  child.stdin.end();
  const code = await new Promise((resolve) => { const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve('timeout'); }, 20000); child.on('close', (c) => { clearTimeout(t); resolve(c); }); });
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
