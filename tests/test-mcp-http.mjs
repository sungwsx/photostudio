// PhotoStudio MCP loopback HTTP transport test — fake core, no Electron.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'app', 'package.json'));
const { createMcpHttpServer } = require(path.join(root, 'app', 'mcp-http.js'));
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });
const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 400) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail)); }

const core = {
  async handleMessage(msg) {
    if (!msg || !msg.method) return { jsonrpc: '2.0', id: msg && msg.id, error: { code: -32600, message: 'Invalid Request' } };
    if (msg.method.startsWith('notifications/')) return null;
    if (msg.method === 'initialize') return { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'photostudio', version: '1.1.0' } } };
    if (msg.method === 'tools/list') return { jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'photo_echo', inputSchema: { type: 'object' } }] } };
    if (msg.method === 'tools/call') return { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, echo: msg.params.arguments }) }], isError: false } };
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } };
  }
};

const srv = await createMcpHttpServer({ core, port: 0 });
const base = 'http://127.0.0.1:' + srv.port;
const j = (r) => r.json();
let r, d;
try {
  r = await fetch(base + '/health'); d = await j(r);
  check('GET /health reports the local MCP endpoint', r.status === 200 && d.ok === true && d.name === 'photostudio' && d.transport === 'streamable-http', JSON.stringify(d));

  r = await fetch(srv.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) });
  d = await j(r);
  const sid = r.headers.get('mcp-session-id');
  check('POST /mcp initialize returns JSON-RPC result and a session id header', r.status === 200 && d.result.serverInfo.name === 'photostudio' && Boolean(sid), JSON.stringify({ sid, d }));

  r = await fetch(srv.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) });
  d = await j(r);
  check('tools/list works over HTTP', r.status === 200 && d.result.tools[0].name === 'photo_echo' && r.headers.get('mcp-session-id') === sid, JSON.stringify(d));

  r = await fetch(srv.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'photo_echo', arguments: { hello: '世界' } } }) });
  d = await j(r);
  check('tools/call round-trips JSON arguments', r.status === 200 && JSON.parse(d.result.content[0].text).echo.hello === '世界', JSON.stringify(d));

  r = await fetch(srv.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  check('notification-only POST returns 202 with an empty body', r.status === 202 && (await r.text()) === '', r.status);

  r = await fetch(srv.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([{ jsonrpc: '2.0', id: 10, method: 'tools/list' }, { jsonrpc: '2.0', id: 11, method: 'ping' }]) });
  d = await j(r);
  check('JSON-RPC batch returns an array of responses', r.status === 200 && Array.isArray(d) && d.length === 2 && d[0].id === 10, JSON.stringify(d).slice(0, 200));

  r = await fetch(srv.url, { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000' } });
  check('OPTIONS answers CORS preflight for a localhost origin', r.status === 204 && r.headers.get('access-control-allow-origin') === 'http://localhost:3000' && /Mcp-Session-Id/.test(r.headers.get('access-control-allow-headers') || ''), r.status + ' ' + r.headers.get('access-control-allow-origin'));

  r = await fetch(srv.url, { method: 'GET' });
  check('GET /mcp is rejected with 405', r.status === 405, r.status);

  r = await fetch(base + '/nope');
  check('unknown paths return 404', r.status === 404, r.status);

  r = await fetch(srv.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' });
  d = await j(r);
  check('malformed JSON returns 400 JSON-RPC parse error', r.status === 400 && d.error && d.error.code === -32700, JSON.stringify(d));

  r = await fetch(srv.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'ping' }) });
  check('non-loopback Origin is rejected', r.status === 403, r.status);

  // Host header must be loopback too (DNS rebinding guard).
  const hostStatus = await new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: srv.port, path: '/health', method: 'GET', headers: { Host: 'evil.example' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject); req.end();
  });
  check('non-loopback Host header is rejected', hostStatus === 403, hostStatus);

  r = await fetch(srv.url, { method: 'DELETE', headers: { 'Mcp-Session-Id': sid } });
  check('DELETE /mcp ends the session with 204', r.status === 204, r.status);
} catch (err) {
  check('HTTP test threw', false, err && err.stack || err);
}
await srv.close();

const limited = await createMcpHttpServer({ core, port: 0, maxBodyBytes: 1024 });
try {
  const early = await new Promise((resolve, reject) => {
    let settled = false;
    let req;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(new Error('server waited for the oversized request to end'));
    }, 3000);
    req = http.request({
      hostname: '127.0.0.1',
      port: limited.port,
      path: '/mcp',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' }
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        req.destroy();
        resolve({ status: res.statusCode, body });
      });
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    req.write('x'.repeat(2048));
  });
  d = JSON.parse(early.body);
  check('custom maxBodyBytes returns JSON-RPC 413 before the oversized body ends', early.status === 413 && d.error && d.error.code === -32600 && /too large/.test(d.error.message), early.status + ' ' + JSON.stringify(d));
} finally {
  await limited.close();
}

const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
fs.writeFileSync(path.join(outDir, 'mcp-http-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
process.exitCode = summary.failed ? 1 : 0;
