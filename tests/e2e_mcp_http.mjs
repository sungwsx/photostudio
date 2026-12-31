// PhotoStudio MCP loopback HTTP E2E — real Electron --mcp-http process.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });
const appRequire = createRequire(path.join(appDir, 'package.json'));
const appVersion = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')).version;
const packagedExe = process.env.PHOTOSTUDIO_MCP_HTTP_EXE || '';
const exe = packagedExe || appRequire('electron');
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
if (process.platform === 'win32') env.ELECTRON_NO_ATTACH_CONSOLE = '1';
const spawnArgs = packagedExe ? ['--mcp-http', '--mcp-port', '0'] : (process.platform === 'linux' ? [appDir, '--mcp-http', '--mcp-port', '0', '--no-sandbox', '--disable-gpu'] : [appDir, '--mcp-http', '--mcp-port', '0']);
const resultPath = process.env.PHOTOSTUDIO_MCP_HTTP_RESULT || path.join(outDir, 'mcp-http-e2e-results.json');
const child = spawn(exe, spawnArgs, { cwd: appDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 400) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail)); }
let stdout = ''; let stderr = '';
child.stdout.on('data', (d) => { stdout += d; });
child.stderr.on('data', (d) => { stderr += d; });
function waitUrl(timeout = 60000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const t = setInterval(() => {
      const m = stdout.match(/PHOTOSTUDIO_MCP_HTTP_URL (http:\/\/[^\s]+)/);
      if (m) { clearInterval(t); resolve(m[1]); return; }
      if (Date.now() - t0 > timeout) { clearInterval(t); reject(new Error('timeout waiting for HTTP URL: ' + stderr.slice(-300))); }
    }, 100);
  });
}
let srvUrl = '';
try {
  srvUrl = await waitUrl(60000);
  const base = srvUrl.replace(/\/mcp$/, '');
  check('--mcp-http starts a loopback server and prints PHOTOSTUDIO_MCP_HTTP_URL', /^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(srvUrl), srvUrl);
  let r = await fetch(base + '/health');
  let d = await r.json();
  check('GET /health reports streamable-http', r.status === 200 && d.ok === true && d.transport === 'streamable-http', JSON.stringify(d));

  r = await fetch(srvUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'http-e2e', version: '1.1' } } }) });
  d = await r.json();
  const sid = r.headers.get('mcp-session-id');
  check('initialize over HTTP returns serverInfo ' + appVersion + ' and a session id', r.status === 200 && d.result.serverInfo.name === 'photostudio' && d.result.serverInfo.version === appVersion && Boolean(sid), JSON.stringify({ sid, si: d.result && d.result.serverInfo }));

  r = await fetch(srvUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) });
  d = await r.json();
  check('tools/list over HTTP returns the 102 tools', r.status === 200 && d.result.tools.length === 102 && ['photo_assert', 'photo_edit_report', 'photo_task_list', 'photo_analyze_text_style', 'photo_pick_best', 'photo_list_filters', 'photo_apply_filter'].every((n) => d.result.tools.some((t) => t.name === n)), 'count=' + (d.result && d.result.tools && d.result.tools.length));

  r = await fetch(srvUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'photo_new_document', arguments: { name: 'http-doc', width: 123, height: 77, background: 'white' } } }) });
  d = await r.json();
  const out = JSON.parse(d.result.content[0].text);
  check('tools/call photo_new_document over HTTP creates a real document', d.result.isError === false && out.ok === true && out.width === 123 && out.height === 77, JSON.stringify(out).slice(0, 200));

  r = await fetch(srvUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'photo_assert', arguments: { checks: [{ type: 'size', width: 123, height: 77 }, { type: 'pixel', x: 1, y: 1, color: '#ffffff' }] } } }) });
  d = await r.json();
  const out2 = JSON.parse(d.result.content[0].text);
  check('tools/call photo_assert over HTTP passes against the new document', d.result.isError === false && out2.ok === true && out2.passed === 2, JSON.stringify(out2).slice(0, 200));

  r = await fetch(srvUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  check('notification over HTTP returns 202', r.status === 202, r.status);

  r = await fetch(srvUrl, { method: 'GET' });
  check('GET /mcp returns 405 (POST-only transport)', r.status === 405, r.status);
} catch (err) {
  check('HTTP E2E threw', false, err && err.stack || err);
} finally {
  try { child.kill('SIGTERM'); } catch (_) {}
  await new Promise((res) => { const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} res(); }, 5000); child.on('close', () => { clearTimeout(t); res(); }); });
}
const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
fs.writeFileSync(resultPath, JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
process.exitCode = summary.failed ? 1 : 0;
