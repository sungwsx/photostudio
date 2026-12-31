'use strict';

/*
 * Windows stdio bridge for PhotoStudio MCP.
 *
 * Windows GUI-subsystem Electron does not reliably inherit the parent's stdin
 * pipe. MCP clients launch this script through the same PhotoStudio.exe with
 * ELECTRON_RUN_AS_NODE=1. The bridge starts a hidden GUI instance with
 * `--mcp-http --mcp-port 0` and proxies newline-delimited JSON-RPC between
 * stdin/stdout and the loopback HTTP endpoint.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const DEFAULT_STARTUP_TIMEOUT_MS = 60000;
const SHUTDOWN_GRACE_MS = 3000;
const BRIDGE_MAX_BODY_BYTES = 160 * 1024 * 1024;
const URL_LINE_RE = /^PHOTOSTUDIO_MCP_HTTP_URL (http:\/\/127\.0\.0\.1:\d+\/mcp)$/;

function parseArgs(argv) {
  const out = { appDir: null, startupTimeoutMs: DEFAULT_STARTUP_TIMEOUT_MS, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      out.help = true;
    } else if (arg === '--app-dir') {
      out.appDir = argv[++i] || null;
    } else if (arg.startsWith('--app-dir=')) {
      out.appDir = arg.slice('--app-dir='.length) || null;
    } else if (arg === '--startup-timeout-ms') {
      const value = Number(argv[++i]);
      if (Number.isFinite(value) && value > 0) out.startupTimeoutMs = value;
    } else if (arg.startsWith('--startup-timeout-ms=')) {
      const value = Number(arg.slice('--startup-timeout-ms='.length));
      if (Number.isFinite(value) && value > 0) out.startupTimeoutMs = value;
    }
  }
  return out;
}

function buildBackendLaunch(execPath, appDir, parentEnv) {
  const args = [];
  if (appDir) args.push(appDir);
  args.push('--mcp-http', '--mcp-port', '0');
  const env = Object.assign({}, parentEnv);
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === 'ELECTRON_RUN_AS_NODE') delete env[key];
  }
  env.ELECTRON_NO_ATTACH_CONSOLE = '1';
  env.PHOTOSTUDIO_MCP_BRIDGE_PARENT_PID = String(process.pid);
  env.PHOTOSTUDIO_MCP_HTTP_MAX_BODY_BYTES = String(BRIDGE_MAX_BODY_BYTES);
  delete env.PHOTOSTUDIO_RELAUNCHED;
  return { command: execPath, args, env };
}

function requestIdFromLine(line) {
  try {
    const parsed = JSON.parse(line);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.prototype.hasOwnProperty.call(parsed, 'id')
      ? parsed.id
      : null;
  } catch (_) {
    return null;
  }
}

function sendJson(value) {
  process.stdout.write(JSON.stringify(value) + '\n');
}

async function run() {
  if (!process.versions.electron) {
    throw new Error('mcp-stdio-bridge.js must be launched by PhotoStudio/Electron with ELECTRON_RUN_AS_NODE=1.');
  }

  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write('Usage: PhotoStudio.exe mcp-stdio-bridge.js [--app-dir <PhotoStudio app directory>]\n');
    return 0;
  }

  const appDir = options.appDir ? path.resolve(options.appDir) : null;
  if (appDir) {
    let stat;
    try { stat = fs.statSync(appDir); }
    catch (_) { throw new Error('PhotoStudio app directory does not exist: ' + appDir); }
    if (!stat.isDirectory()) throw new Error('PhotoStudio app path is not a directory: ' + appDir);
  }

  const launch = buildBackendLaunch(process.execPath, appDir, process.env);
  const backend = spawn(launch.command, launch.args, {
    env: launch.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });

  let backendExited = false;
  let backendExit = null;
  let stopping = false;
  let sessionId = '';
  let mcpUrl = '';
  let readyResolve;
  let readyReject;
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });

  const startupTimer = setTimeout(() => {
    readyReject(new Error('timed out waiting for PhotoStudio MCP HTTP endpoint after ' + options.startupTimeoutMs + ' ms'));
  }, options.startupTimeoutMs);
  startupTimer.unref();

  backend.stderr.on('data', (chunk) => process.stderr.write(chunk));
  backend.stdout.setEncoding('utf8');
  let backendStdout = '';
  backend.stdout.on('data', (chunk) => {
    backendStdout += chunk;
    let newline;
    while ((newline = backendStdout.indexOf('\n')) >= 0) {
      const line = backendStdout.slice(0, newline).replace(/\r$/, '');
      backendStdout = backendStdout.slice(newline + 1);
      const match = URL_LINE_RE.exec(line);
      if (match && !mcpUrl) {
        mcpUrl = match[1];
        readyResolve(mcpUrl);
      } else if (line.trim()) {
        process.stderr.write('PhotoStudio MCP backend: ' + line + '\n');
      }
    }
  });

  backend.once('error', (err) => {
    backendExited = true;
    readyReject(err);
  });
  backend.once('exit', (code, signal) => {
    backendExited = true;
    backendExit = { code, signal };
    if (!mcpUrl) {
      readyReject(new Error('PhotoStudio MCP backend exited before startup (code=' + code + ', signal=' + signal + ')'));
      return;
    }
    if (!stopping) {
      const detail = 'PhotoStudio MCP backend exited unexpectedly (code=' + code + ', signal=' + signal + ')\n';
      process.stderr.write(detail, () => process.exit(code == null ? 1 : code));
    }
  });

  const finish = (exitCode, force = false) => {
    if (stopping) return;
    stopping = true;
    clearTimeout(startupTimer);
    const killBackend = () => {
      if (!backendExited) {
        try { backend.kill('SIGTERM'); } catch (_) { /* already gone */ }
      }
    };
    killBackend();
    const hardStop = setTimeout(() => {
      if (!backendExited) {
        try { backend.kill('SIGKILL'); } catch (_) { /* already gone */ }
      }
    }, SHUTDOWN_GRACE_MS);
    hardStop.unref();
    const wait = backendExited
      ? Promise.resolve()
      : new Promise((resolve) => backend.once('exit', resolve));
    Promise.race([
      wait,
      new Promise((resolve) => setTimeout(resolve, SHUTDOWN_GRACE_MS + 1000).unref())
    ]).finally(() => {
      if (force || !backendExited) process.exit(exitCode);
      process.exitCode = exitCode;
    });
  };

  process.once('SIGINT', () => finish(0, true));
  process.once('SIGTERM', () => finish(0, true));
  process.stdout.on('error', () => finish(0, true));
  process.stdin.on('error', () => finish(0, true));

  try {
    await ready;
    clearTimeout(startupTimer);
  } catch (err) {
    process.stderr.write('PhotoStudio MCP bridge failed: ' + ((err && err.stack) || err) + '\n');
    finish(1, true);
    return 1;
  }

  function postMcp(body) {
    return new Promise((resolve, reject) => {
      const target = new URL(mcpUrl);
      const headers = {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body)
      };
      if (sessionId) headers['Mcp-Session-Id'] = sessionId;
      const req = http.request({
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: 'POST',
        headers,
        agent: false
      }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const nextSession = res.headers['mcp-session-id'];
          if (nextSession) sessionId = String(nextSession);
          resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') });
        });
        res.on('error', reject);
      });
      req.on('error', reject);
      req.end(body);
    });
  }

  async function forwardLine(line) {
    try { JSON.parse(line); }
    catch (_) {
      sendJson({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    let response;
    try {
      response = await postMcp(line);
    } catch (err) {
      sendJson({
        jsonrpc: '2.0',
        id: requestIdFromLine(line),
        error: { code: -32000, message: 'MCP bridge request failed: ' + ((err && err.message) || String(err)) }
      });
      return;
    }
    if (response.status === 202 || !response.body.trim()) return;
    if (response.status === 200 || response.status === 400) {
      let parsed = null;
      try { parsed = JSON.parse(response.body); } catch (_) { /* forward raw body below */ }
      if (Array.isArray(parsed)) {
        for (const item of parsed) process.stdout.write(JSON.stringify(item) + '\n');
      } else {
        process.stdout.write(response.body.endsWith('\n') ? response.body : response.body + '\n');
      }
      return;
    }
    let parsed = null;
    try { parsed = JSON.parse(response.body); } catch (_) { /* wrap non-JSON errors */ }
    if (parsed && parsed.jsonrpc === '2.0') {
      process.stdout.write(JSON.stringify(parsed) + '\n');
      return;
    }
    sendJson({
      jsonrpc: '2.0',
      id: requestIdFromLine(line),
      error: {
        code: -32000,
        message: 'MCP bridge HTTP ' + response.status + ': ' + response.body.slice(0, 300)
      }
    });
  }

  let buffer = '';
  let queue = Promise.resolve();
  function enqueue(line) {
    queue = queue.then(() => forwardLine(line)).catch((err) => {
      process.stderr.write('PhotoStudio MCP bridge queue error: ' + ((err && err.stack) || err) + '\n');
    });
  }

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) enqueue(line);
    }
  });
  process.stdin.on('end', () => {
    if (buffer.trim()) {
      enqueue(buffer.trim());
      buffer = '';
    }
    queue.finally(() => finish(0, false));
  });
  process.stdin.resume();
  return null;
}

if (require.main === module) {
  run().then((code) => {
    if (typeof code === 'number') process.exitCode = code;
  }).catch((err) => {
    process.stderr.write('PhotoStudio MCP bridge failed: ' + ((err && err.stack) || err) + '\n');
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, buildBackendLaunch };
