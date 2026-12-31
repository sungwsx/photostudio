// PhotoStudio 标注驱动 2.0 + 隐私体检 MCP E2E — real Electron --mcp run (no LLM).
// Covers: colored box detection, per-annotation replace/redact, privacy audit
// with metadata sidecar, one-click privacy redact (OCR redact + metadata strip)
// and HTML report export.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const outDir = path.join(root, 'tests', 'out', 'e2e-annotations');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const appRequire = createRequire(path.join(appDir, 'package.json'));
const { PNG } = appRequire('pngjs');
const packagedExe = process.env.PHOTOSTUDIO_MCP_EXE || '';
const exe = packagedExe || appRequire('electron');
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
if (process.platform === 'win32') env.ELECTRON_NO_ATTACH_CONSOLE = '1';
const spawnArgs = packagedExe ? ['--mcp'] : (process.platform === 'linux' ? [appDir, '--mcp', '--no-sandbox', '--disable-gpu'] : [appDir, '--mcp']);
const child = spawn(exe, spawnArgs, { cwd: appDir, env, stdio: ['pipe', 'pipe', 'pipe'] });

const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail: String(detail).split(root).join('<repo>').split(os.tmpdir()).join('<tmp>').slice(0, 500) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail)); }
let nextId = 1;
let buf = '';
const pending = new Map();
const stderr = [];
child.stderr.on('data', (d) => stderr.push(String(d)));
child.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch (_) { continue; }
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
function resultText(resp) {
  const c = resp && resp.result && Array.isArray(resp.result.content) ? resp.result.content : [];
  const t = c.find((x) => x && x.type === 'text');
  try { return t ? JSON.parse(t.text) : null; } catch (_) { return { raw: t && t.text }; }
}
async function call(name, args = {}) {
  const resp = await request('tools/call', { name, arguments: args });
  return { resp, out: resultText(resp) || {}, isError: Boolean(resp.result && resp.result.isError) };
}
function writePng(file, w, h, fn) {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y) || [255, 255, 255, 255];
    const i = (y * w + x) * 4;
    png.data[i] = c[0]; png.data[i + 1] = c[1]; png.data[i + 2] = c[2]; png.data[i + 3] = c[3] == null ? 255 : c[3];
  }
  fs.writeFileSync(file, PNG.sync.write(png));
}
function readPng(file) { return PNG.sync.read(fs.readFileSync(file)); }
function px(png, x, y) { const i = (y * png.width + x) * 4; return [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]]; }

const fixture = path.join(outDir, 'annotated.png');
writePng(fixture, 400, 200, (x, y) => {
  // red box (20,20,100,60) border 4, interior striped black/white
  if (x >= 20 && x < 120 && y >= 20 && y < 80) {
    if (x < 24 || x >= 116 || y < 24 || y >= 76) return [220, 40, 40, 255];
    return ((Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0) ? [20, 20, 20, 255] : [240, 240, 240, 255];
  }
  // green box (200,20,80,50) border 3, interior white
  if (x >= 200 && x < 280 && y >= 20 && y < 70) {
    if (x < 203 || x >= 277 || y < 23 || y >= 67) return [40, 180, 60, 255];
    return [255, 255, 255, 255];
  }
  return [250, 250, 250, 255];
});
const replacement = path.join(outDir, 'replacement.png');
writePng(replacement, 40, 40, () => [150, 60, 200, 255]);

try {
  const init = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'photostudio-annotations-e2e', version: '1.4' } });
  check('initialize succeeds', Boolean(init.result && init.result.serverInfo));
  const list = await request('tools/list', {});
  const names = (list.result && list.result.tools || []).map((t) => t.name);
  check('tools/list includes annotation + privacy tools', ['photo_detect_annotations', 'photo_apply_annotations', 'photo_privacy_audit', 'photo_privacy_redact'].every((n) => names.includes(n)), names.filter((n) => /annotation|privacy/.test(n)).join(','));
  check('tools/list keeps existing tools', names.includes('photo_assert') && names.includes('photo_edit_report') && names.includes('photo_redact_sensitive'));

  const open = await call('photo_open_image', { path: fixture });
  check('open annotated fixture', open.out.ok === true && open.out.width === 400 && open.out.height === 200);

  // 1) detect colored annotations
  const det = await call('photo_detect_annotations', { ocr: false });
  check('detects the red and green boxes', det.out.ok === true && det.out.count === 2 && det.out.annotations.some((a) => a.color === 'red' && a.kind === 'box') && det.out.annotations.some((a) => a.color === 'green' && a.kind === 'box'), JSON.stringify(det.out.annotations));
  const redAnn = det.out.annotations.find((a) => a.color === 'red');
  const greenAnn = det.out.annotations.find((a) => a.color === 'green');
  check('inner rects computed (border inset)', redAnn.inner.x === 24 && redAnn.inner.y === 24 && redAnn.inner.w === 92 && redAnn.inner.h === 52 && greenAnn.inner.x === 203 && greenAnn.inner.y === 23 && greenAnn.inner.w === 74 && greenAnn.inner.h === 44, JSON.stringify([redAnn.inner, greenAnn.inner]));
  check('guidance returned (colors/actions/selectors)', det.out.guidance && det.out.guidance.colors.length === 6);

  // 2) replace green box interior with a local image
  const rep = await call('photo_apply_annotations', { ocr: false, actions: [{ by: 'color', value: 'green', action: 'replace', image_path: replacement, fit: 'cover' }] });
  check('replace action succeeds for green box', rep.out.ok === true && rep.out.applied === 1 && rep.out.failed === 0 && rep.out.results[0].action === 'replace', JSON.stringify(rep.out).slice(0, 300));
  const exp1 = path.join(outDir, 'after-replace.png');
  await call('photo_export_image', { path: exp1 });
  const p1 = readPng(exp1);
  check('green box interior now shows the replacement color', px(p1, 240, 45).slice(0, 3).join(',') === '150,60,200', px(p1, 240, 45).join(','));
  check('red box is untouched by the replace action', px(p1, 22, 22).slice(0, 3).join(',') === '220,40,40', px(p1, 22, 22).join(','));

  // 3) redact red box interior (striped pattern → pixelated)
  const beforeCenter = px(p1, 70, 50);
  const red2 = await call('photo_apply_annotations', { ocr: false, actions: { by: 'color', value: 'red', action: 'redact', block_size: 12, padding: 0 } });
  check('redact action succeeds for red box', red2.out.ok === true && red2.out.applied === 1 && red2.out.results[0].action === 'redact', JSON.stringify(red2.out).slice(0, 300));
  const exp2 = path.join(outDir, 'after-redact.png');
  await call('photo_export_image', { path: exp2 });
  const p2 = readPng(exp2);
  const afterCenter = px(p2, 70, 50);
  check('red box interior was pixelated (pixel value changed)', Math.abs(afterCenter[0] - beforeCenter[0]) > 10 || Math.abs(afterCenter[1] - beforeCenter[1]) > 10, 'before=' + beforeCenter.join(',') + ' after=' + afterCenter.join(','));
  check('red box outer border and green replacement remain', px(p2, 21, 21).slice(0, 3).join(',') === '220,40,40' && px(p2, 240, 45).slice(0, 3).join(',') === '150,60,200' && px(p2, 10, 10).slice(0, 3).join(',') === '250,250,250', [px(p2, 21, 21).join(','), px(p2, 240, 45).join(','), px(p2, 10, 10).join(',')].join(' | '));

  // 4) privacy audit with metadata sidecar
  const meta = await call('photo_write_metadata', { path: fixture, metadata: { location: '北京市朝阳区', creator: ['张三'], description: '内部资料：报价单', keywords: ['报价'] } });
  check('write metadata sidecar', meta.out.ok === true, JSON.stringify(meta.out).slice(0, 200));
  const audit = await call('photo_privacy_audit', { path: fixture, ocr: false, report_path: path.join(outDir, 'privacy-before.html') });
  const riskTypes = (audit.out.risks || []).map((r) => r.type);
  check('privacy audit detects metadata risks', audit.out.ok === true && riskTypes.includes('gps_location') && riskTypes.includes('author') && riskTypes.includes('metadata_description'), JSON.stringify(riskTypes));
  check('privacy audit gives a score below 100 and suggestions', audit.out.score < 100 && audit.out.safe === false && audit.out.suggestions.some((s) => /photo_strip_metadata/.test(s)), JSON.stringify({ score: audit.out.score, suggestions: audit.out.suggestions }));
  check('privacy audit writes an HTML report', Boolean(audit.out.report_path) && fs.existsSync(audit.out.report_path) && fs.readFileSync(audit.out.report_path, 'utf8').includes('隐私体检报告'));
  check('audit response does not inline the whole HTML', audit.out.html === undefined);

  // 5) one-click privacy redact: strip metadata + OCR redact + re-audit
  const outFile = path.join(outDir, 'fixture-privacy.png');
  const redact = await call('photo_privacy_redact', { path: fixture, output: outFile, ocr: true, report_path: path.join(outDir, 'privacy-after.html') });
  check('privacy redact succeeds and improves the score', redact.out.ok === true && redact.out.after.score > redact.out.before.score, JSON.stringify({ ok: redact.out.ok, before: redact.out.before && redact.out.before.score, after: redact.out.after && redact.out.after.score }).slice(0, 200));
  check('metadata-stripped file exists and no metadata remains', Boolean(redact.out.stripped && redact.out.stripped.path) && fs.existsSync(outFile) && redact.out.after.metadata_source === 'none', JSON.stringify({ stripped: redact.out.stripped, src: redact.out.after.metadata_source }).slice(0, 240));
  check('after-audit has no metadata risks left', !(redact.out.after.risks || []).some((r) => r.category === 'metadata'), JSON.stringify((redact.out.after.risks || []).map((r) => r.type)));
  check('redact returns actions + output path + html report', Array.isArray(redact.out.actions) && redact.out.actions.length >= 2 && redact.out.output_path === outFile && fs.existsSync(path.join(outDir, 'privacy-after.html')));
  check('source fixture is untouched (original metadata sidecar still exists)', fs.existsSync(fixture) && fs.existsSync(path.join(outDir, 'privacy-before.html')));

  // 6) audit on clean stripped file
  const cleanAudit = await call('photo_privacy_audit', { path: outFile, ocr: false });
  check('audit of stripped file is safe (metadata none)', cleanAudit.out.ok === true && !(cleanAudit.out.risks || []).some((r) => r.category === 'metadata') && cleanAudit.out.metadata_source === 'none', JSON.stringify({ score: cleanAudit.out.score, risks: cleanAudit.out.risks }).slice(0, 200));
} catch (err) {
  check('e2e run completed without exceptions', false, (err && err.stack) || String(err));
} finally {
  try { child.stdin.end(); } catch (_) {}
  await new Promise((resolve) => { const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve(); }, 15000); child.on('close', () => { clearTimeout(t); resolve(); }); });
}

const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
fs.writeFileSync(path.join(root, 'tests', 'out', 'e2e-annotations-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
if (summary.failed) console.log('STDERR tail:', stderr.join('').slice(-400));
process.exitCode = summary.failed ? 1 : 0;
