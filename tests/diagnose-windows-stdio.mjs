import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const electronPath = require('electron');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });

const probePath = path.join(outDir, 'windows-stdio-probe.js');
const bridgeProbePath = path.join(outDir, 'windows-stdio-bridge-probe.js');
fs.writeFileSync(probePath, [
  "process.stdin.setEncoding('utf8');",
  "process.stdin.on('data', (chunk) => { process.stdout.write('ECHO ' + chunk); });",
  "process.stdout.write('READY\\n');"
].join('\n'));
fs.writeFileSync(bridgeProbePath, `
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const appDir = process.argv[2];
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.ELECTRON_NO_ATTACH_CONSOLE = '1';
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
});
const get = (url) => new Promise((resolve) => {
  const req = http.get(url, (res) => { res.resume(); resolve(res.statusCode === 200); });
  req.on('error', () => resolve(false));
  req.setTimeout(1000, () => req.destroy());
});
(async () => {
  const port = await freePort();
  const child = spawn(process.execPath, [appDir, '--mcp-http', '--mcp-port', String(port)], { env, stdio: 'ignore' });
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    await new Promise((r) => setTimeout(r, 250));
    ready = await get('http://127.0.0.1:' + port + '/health');
  }
  if (!ready) { child.kill(); process.exit(2); }
  process.stdout.write('BRIDGE_READY ' + port + '\\n');
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => process.stdout.write('BRIDGE_ECHO ' + chunk));
  const stop = () => { try { child.kill(); } catch (_) {} process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  process.stdin.on('end', stop);
})().catch((err) => { console.error(err && err.stack || err); process.exit(1); });
`);

function spawnCase(label, exe, args, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  const child = spawn(exe, args, { cwd: appDir, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  let exited = null;
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.on('exit', (code, signal) => { exited = { code, signal }; });
  child.on('error', (err) => { stderr += '\nSPAWN_ERROR ' + (err && err.stack || err); });
  return {
    label,
    child,
    write(text) { child.stdin.write(text); },
    end() { child.stdin.end(); },
    state() { return { stdout, stderr, exited }; },
    async waitFor(pattern, timeout = 15000) {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        if (pattern.test(stdout)) return true;
        if (exited) return false;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return false;
    },
    async stop() {
      if (!exited) {
        try { child.stdin.end(); } catch (_) {}
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch (_) {}
            resolve();
          }, 3000);
          child.once('exit', () => { clearTimeout(timer); resolve(); });
        });
      }
    }
  };
}

async function report(label, pattern, args, extraEnv, input) {
  const test = spawnCase(label, electronPath, args, extraEnv);
  if (input) test.write(input);
  const ok = await test.waitFor(pattern);
  const state = test.state();
  console.log(JSON.stringify({
    label,
    ok,
    exited: state.exited,
    stdout: state.stdout.slice(0, 1000),
    stderr: state.stderr.slice(0, 1000)
  }));
  await test.stop();
}

await report('run-as-node', /READY/, [probePath], { ELECTRON_RUN_AS_NODE: '1' });
await report('mcp-stdio', /"protocolVersion"/, [appDir, '--mcp'], { ELECTRON_NO_ATTACH_CONSOLE: '1' },
  JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'diag', version: '1' } } }) + '\n');
await report('mcp-http', /PHOTOSTUDIO_MCP_HTTP_URL/, [appDir, '--mcp-http', '--mcp-port', '0'], { ELECTRON_NO_ATTACH_CONSOLE: '1' });
await report('run-as-node-bridge', /BRIDGE_READY/, [bridgeProbePath, appDir], { ELECTRON_RUN_AS_NODE: '1' }, 'PING\n');
