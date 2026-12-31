'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const electron = require('electron');

const appDir = path.resolve(__dirname, '..');
const env = Object.assign({}, process.env);
let args;

if (process.platform === 'win32') {
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === 'ELECTRON_RUN_AS_NODE') delete env[key];
  }
  env.ELECTRON_RUN_AS_NODE = '1';
  args = [path.join(appDir, 'mcp-stdio-bridge.js'), '--app-dir', appDir];
} else {
  delete env.ELECTRON_RUN_AS_NODE;
  args = [appDir, '--mcp'];
}

const child = spawn(electron, args, { cwd: appDir, env, stdio: 'inherit' });
const forward = (signal) => { try { child.kill(signal); } catch (_) { /* already gone */ } };
['SIGINT', 'SIGTERM', 'SIGHUP'].forEach((signal) => process.on(signal, () => forward(signal)));
child.on('error', (err) => {
  process.stderr.write('PhotoStudio MCP launcher failed: ' + ((err && err.stack) || err) + '\n');
  process.exit(1);
});
child.on('close', (code, signal) => process.exit(code == null ? (signal ? 1 : 0) : code));
