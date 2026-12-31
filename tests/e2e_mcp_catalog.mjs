// PhotoStudio 轻量目录 / 最近文件 MCP E2E — real Electron --mcp run (no LLM).
// Covers: tool list, folder catalog scan (dimensions, recursion, raw, limit),
//         recent files auto-recorded by photo_open_image, add/remove/clear.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const outDir = path.join(root, 'tests', 'out', 'e2e-catalog');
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
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail: String(detail).split(root).join('<repo>').split(os.tmpdir()).join('<tmp>').replace(/\/Users\/[^\s"'\]]+/g, '<home>').slice(0, 500) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail)); }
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
function writePng(file, w, h, c) {
  const png = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) { png.data[i * 4] = c[0]; png.data[i * 4 + 1] = c[1]; png.data[i * 4 + 2] = c[2]; png.data[i * 4 + 3] = 255; }
  fs.writeFileSync(file, PNG.sync.write(png));
}

const libDir = path.join(outDir, 'library');
fs.mkdirSync(path.join(libDir, 'sub'), { recursive: true });
writePng(path.join(libDir, 'one.png'), 40, 30, [200, 60, 60]);
writePng(path.join(libDir, 'two.png'), 20, 10, [60, 120, 200]);
writePng(path.join(libDir, 'sub', 'three.png'), 8, 6, [60, 200, 120]);
fs.writeFileSync(path.join(libDir, 'raw.dng'), 'raw-bytes');
fs.writeFileSync(path.join(libDir, 'note.txt'), 'not an image');

try {
  const init = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'photostudio-catalog-e2e', version: '1.4' } });
  check('initialize succeeds', Boolean(init.result && init.result.serverInfo));
  const list = await request('tools/list', {});
  const names = (list.result && list.result.tools || []).map((t) => t.name);
  check('tools/list includes catalog tools', names.includes('photo_scan_catalog') && names.includes('photo_recent_files'), names.filter((n) => /catalog|recent/.test(n)).join(','));
  check('tools/list keeps existing tools', names.includes('photo_open_image') && names.includes('photo_task_list'));

  // 1) scan catalog
  const s1 = await call('photo_scan_catalog', { dir: libDir });
  check('scan catalog lists 2 images with dimensions', s1.out.ok === true && s1.out.count === 2 && s1.out.items.map((i) => i.name).join(',') === 'one.png,two.png' && s1.out.items[0].width === 40 && s1.out.items[0].height === 30 && s1.out.items[1].width === 20 && s1.out.items[1].height === 10, JSON.stringify(s1.out).slice(0, 260));
  check('scan catalog skips non-images and reports sizes', s1.out.skipped >= 2 && s1.out.items.every((i) => i.size > 0 && i.mtime && i.kind === 'image'));
  const s2 = await call('photo_scan_catalog', { dir: libDir, recursive: true });
  check('recursive scan includes subfolder', s2.out.ok === true && s2.out.count === 3 && s2.out.items.some((i) => i.name === 'three.png' && i.width === 8), JSON.stringify(s2.out.items && s2.out.items.map((i) => i.name)));
  const s3 = await call('photo_scan_catalog', { dir: libDir, include_raw: true });
  check('include_raw adds the RAW file', s3.out.count === 3 && s3.out.items.some((i) => i.kind === 'raw' && i.width === null));
  const s4 = await call('photo_scan_catalog', { dir: libDir, limit: 1 });
  check('limit caps results and sets truncated', s4.out.count === 1 && s4.out.truncated === true);
  const s5 = await call('photo_scan_catalog', { dir: path.join(libDir, 'missing') });
  check('missing dir returns ok:false', s5.out.ok === false && /找不到目录/.test(s5.out.error || ''));

  // 2) recent files
  const clear0 = await call('photo_recent_files', { action: 'clear' });
  check('clear resets recent files', clear0.out.ok === true && clear0.out.count === 0);
  const one = path.join(libDir, 'one.png');
  const two = path.join(libDir, 'two.png');
  const open1 = await call('photo_open_image', { path: one });
  check('open first image', open1.out.ok === true);
  const r1 = await call('photo_recent_files', {});
  check('photo_open_image records recent file', r1.out.ok === true && r1.out.count === 1 && r1.out.items[0].path === one && r1.out.items[0].exists === true, JSON.stringify(r1.out).slice(0, 240));
  const open2 = await call('photo_open_image', { path: two });
  check('open second image', open2.out.ok === true);
  const r2 = await call('photo_recent_files', { action: 'list' });
  check('recent files newest first', r2.out.count === 2 && r2.out.items[0].path === two && r2.out.items[1].path === one, JSON.stringify(r2.out.items && r2.out.items.map((i) => i.name)));
  const add = await call('photo_recent_files', { action: 'add', path: one });
  check('add dedupes and moves to front', add.out.ok === true && add.out.count === 2 && add.out.items[0].path === one, JSON.stringify(add.out.items && add.out.items.map((i) => i.name)));
  const rm = await call('photo_recent_files', { action: 'remove', path: one });
  check('remove drops the entry', rm.out.ok === true && rm.out.count === 1 && rm.out.items[0].path === two);
  const lim = await call('photo_recent_files', { limit: 1 });
  check('limit works on list', lim.out.ok === true && lim.out.items.length === 1);
  const clr = await call('photo_recent_files', { action: 'clear' });
  check('clear empties recent files', clr.out.ok === true && clr.out.count === 0);
  const bad = await call('photo_recent_files', { action: 'nope' });
  check('unknown action returns ok:false', bad.out.ok === false && /未知 action/.test(bad.out.error || ''));
} catch (err) {
  check('e2e run completed without exceptions', false, (err && err.stack) || String(err));
} finally {
  try { child.stdin.end(); } catch (_) {}
  await new Promise((resolve) => { const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve(); }, 15000); child.on('close', () => { clearTimeout(t); resolve(); }); });
}

const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
fs.writeFileSync(path.join(root, 'tests', 'out', 'e2e-catalog-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
if (summary.failed) console.log('STDERR tail:', stderr.join('').slice(-400));
process.exitCode = summary.failed ? 1 : 0;
