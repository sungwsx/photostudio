// PhotoStudio 电商主图合规检查器 MCP E2E — real Electron --mcp run (no LLM).
// Covers: tool list, compliance report on a non-compliant image, one-click fix
// (white background + square compose), re-check after fix, clean image passes.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const outDir = path.join(root, 'tests', 'out', 'e2e-compliance');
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
    const c = fn(x, y) || [0, 0, 0, 255];
    const i = (y * w + x) * 4;
    png.data[i] = c[0]; png.data[i + 1] = c[1]; png.data[i + 2] = c[2]; png.data[i + 3] = c[3] == null ? 255 : c[3];
  }
  fs.writeFileSync(file, PNG.sync.write(png));
}

try {
  const init = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'photostudio-compliance-e2e', version: '1.4' } });
  check('initialize succeeds', Boolean(init.result && init.result.serverInfo));
  const list = await request('tools/list', {});
  const names = (list.result && list.result.tools || []).map((t) => t.name);
  check('tools/list includes compliance tools', names.includes('photo_check_ecommerce_compliance') && names.includes('photo_fix_ecommerce_compliance'), names.filter((n) => /compliance/.test(n)).join(','));
  check('tools/list keeps existing tools', names.includes('photo_assert') && names.includes('photo_edit_report') && names.includes('photo_batch_apply'));

  // 1) clean white-bg square image passes (ocr:false for speed)
  const goodFile = path.join(outDir, 'good.png');
  writePng(goodFile, 1000, 1000, (x, y) => (x >= 150 && x < 850 && y >= 150 && y < 850 ? [40, 90, 170, 255] : [255, 255, 255, 255]));
  const open1 = await call('photo_open_image', { path: goodFile });
  check('open good image', open1.out.ok === true && open1.out.width === 1000);
  const c1 = await call('photo_check_ecommerce_compliance', { preset: 'generic', ocr: false });
  check('good image passes compliance', c1.out.ok === true && c1.out.failed === 0 && c1.out.preset === 'generic' && c1.out.metrics.subject_ratio === 0.7, JSON.stringify(c1.out.checks && c1.out.checks.filter((c) => !c.ok)));
  check('report exposes checks + metrics + suggestions', Array.isArray(c1.out.checks) && c1.out.checks.length >= 6 && Array.isArray(c1.out.suggestions) && typeof c1.out.metrics === 'object' && c1.out.document === 'good', JSON.stringify({ n: c1.out.checks && c1.out.checks.length }));

  // 2) non-compliant image (off-white bg, 0.6 subject) fails white_background
  const badFile = path.join(outDir, 'bad.png');
  writePng(badFile, 1200, 1200, (x, y) => (x >= 240 && x < 960 && y >= 240 && y < 960 ? [200, 70, 60, 255] : [242, 240, 235, 255]));
  const open2 = await call('photo_open_image', { path: badFile });
  check('open off-white image', open2.out.ok === true);
  const c2 = await call('photo_check_ecommerce_compliance', { preset: 'generic', ocr: false });
  check('off-white image fails white_background with suggestion', c2.out.ok === false && c2.out.checks.find((c) => c.id === 'white_background' && c.ok === false) && c2.out.suggestions.some((s) => /replace_background/.test(s)), JSON.stringify(c2.out.checks && c2.out.checks.filter((c) => !c.ok)));

  // 3) one-click fix → white square 1000 → re-check passes
  const fix = await call('photo_fix_ecommerce_compliance', { preset: 'generic', size: 1000 });
  check('fix succeeds', fix.out.ok === true && fix.out.fixed === true, JSON.stringify(fix.out).slice(0, 400));
  check('fix reports before/after and actions', fix.out.before && fix.out.after && fix.out.after.ok === true && Array.isArray(fix.out.actions) && fix.out.actions.length >= 1 && fix.out.size === 1000, JSON.stringify(fix.out.actions));
  check('fixed document is 1000x1000 and opened', Boolean(fix.out.output_path) && fs.existsSync(fix.out.output_path) && fix.out.after.width === 1000 && fix.out.after.height === 1000, fix.out.output_path);
  if (fix.out.output_path && fs.existsSync(fix.out.output_path)) {
    const outPng = PNG.sync.read(fs.readFileSync(fix.out.output_path));
    const corner = (0 * outPng.width + 0) * 4;
    check('fixed image corners are pure white and 1000x1000', outPng.width === 1000 && outPng.height === 1000 && outPng.data[corner] === 255 && outPng.data[corner + 1] === 255 && outPng.data[corner + 2] === 255);
    const center = (500 * outPng.width + 500) * 4;
    check('fixed image center keeps the product color', outPng.data[center] === 200 && outPng.data[center + 1] === 70 && outPng.data[center + 2] === 60, [outPng.data[center], outPng.data[center + 1], outPng.data[center + 2]].join(','));
  }
  const st = await call('photo_get_document_state', {});
  check('active document after fix is the new square image', st.out.ok === true && st.out.width === 1000 && st.out.height === 1000);
  const c3 = await call('photo_check_ecommerce_compliance', { preset: 'generic', ocr: false });
  check('re-check after fix passes', c3.out.ok === true && c3.out.failed === 0, JSON.stringify(c3.out.checks && c3.out.checks.filter((c) => !c.ok)));

  // 4) preset overrides + amazon preset on small image
  const c4 = await call('photo_check_ecommerce_compliance', { preset: 'amazon', ocr: false });
  check('amazon preset fails min_edge on 1000px image', c4.out.ok === false && c4.out.preset === 'amazon' && c4.out.checks.find((c) => c.id === 'min_edge' && c.ok === false), JSON.stringify(c4.out.checks && c4.out.checks.filter((c) => !c.ok).map((c) => c.id)));
  const c5 = await call('photo_check_ecommerce_compliance', { preset: 'generic', ocr: false, min_edge: 500, min_subject_ratio: 0.3 });
  check('threshold overrides are applied', c5.out.ok === true, JSON.stringify(c5.out.checks && c5.out.checks.filter((c) => !c.ok)));
} catch (err) {
  check('e2e run completed without exceptions', false, (err && err.stack) || String(err));
} finally {
  try { child.stdin.end(); } catch (_) {}
  await new Promise((resolve) => { const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve(); }, 15000); child.on('close', () => { clearTimeout(t); resolve(); }); });
}

const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
fs.writeFileSync(path.join(root, 'tests', 'out', 'e2e-compliance-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
if (summary.failed) console.log('STDERR tail:', stderr.join('').slice(-400));
process.exitCode = summary.failed ? 1 : 0;
