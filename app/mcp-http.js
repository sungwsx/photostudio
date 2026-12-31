'use strict';

/*
 * PhotoStudio MCP — loopback Streamable HTTP transport (MCP 2025-06-18 style).
 *
 * The stdio transport (mcp-server.js) remains the default. This module adds a
 * local-only HTTP endpoint for clients that only accept a URL:
 *
 *     PhotoStudio --mcp-http --mcp-port 3845
 *     POST http://127.0.0.1:3845/mcp
 *
 * core = {
 *   handleMessage(msg) -> Promise<JSON-RPC response | null>   // null for notifications
 * }
 *
 * Only loopback connections and loopback Host/Origin values are accepted.
 */

const http = require('node:http');
const crypto = require('node:crypto');
const PACKAGE_VERSION = require('./package.json').version;

const MAX_BODY_BYTES = 16 * 1024 * 1024;
const HARD_MAX_BODY_BYTES = 256 * 1024 * 1024;
const ALLOWED_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;

function isLoopbackOrigin(origin) {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  } catch (_) { return false; }
}

function isLoopbackRemote(addr) {
  const a = String(addr || '');
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

function readBody(req, maxBodyBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const cleanup = () => {
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
    };
    const fail = () => {
      if (settled) return;
      settled = true;
      cleanup();
      req.on('error', () => {});
      req.resume();
      reject(new Error('request body too large'));
    };
    const onData = (c) => {
      if (settled) return;
      size += c.length;
      if (size > maxBodyBytes) {
        chunks.length = 0;
        fail();
        return;
      }
      chunks.push(c);
    };
    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const onError = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    if (Number(req.headers['content-length']) > maxBodyBytes) fail();
  });
}

function createMcpHttpServer(options) {
  options = options || {};
  const core = options.core;
  if (!core || typeof core.handleMessage !== 'function') throw new Error('createMcpHttpServer requires core.handleMessage(msg)');
  const host = options.host || '127.0.0.1';
  const requestedPort = Number.isFinite(Number(options.port)) ? Number(options.port) : 3845;
  const requestedMaxBody = Number(options.maxBodyBytes);
  const maxBodyBytes = Number.isFinite(requestedMaxBody) && requestedMaxBody > 0
    ? Math.min(Math.floor(requestedMaxBody), HARD_MAX_BODY_BYTES)
    : MAX_BODY_BYTES;
  const sessions = new Set();
  let queue = Promise.resolve();

  const server = http.createServer((req, res) => {
    queue = queue.then(() => handleRequest(req, res)).catch((err) => {
      try {
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: String(err && err.message || err) } }));
      } catch (_) { /* socket may be gone */ }
    });
  });

  async function handleRequest(req, res) {
    const hostHeader = String(req.headers.host || '');
    if (hostHeader && !ALLOWED_HOST_RE.test(hostHeader)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'forbidden host' })); return;
    }
    if (!isLoopbackRemote(req.socket && req.socket.remoteAddress)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'loopback only' })); return;
    }
    const origin = req.headers.origin;
    if (origin && !isLoopbackOrigin(origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'forbidden origin' })); return;
    }
    const cors = {
      'Access-Control-Allow-Origin': origin || 'null',
      'Vary': 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, DELETE',
      'Access-Control-Allow-Headers': 'Content-Type, Mcp-Session-Id, MCP-Protocol-Version, Authorization',
      'Access-Control-Expose-Headers': 'Mcp-Session-Id'
    };
    const url = new URL(req.url || '/', 'http://' + (hostHeader || (host + ':' + server.address().port)));
    const path = url.pathname;

    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    if (req.method === 'GET' && path === '/health') {
      res.writeHead(200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors));
      res.end(JSON.stringify({ ok: true, name: 'photostudio', version: options.version || PACKAGE_VERSION, transport: 'streamable-http', mcp_endpoint: '/mcp' }));
      return;
    }
    if (path !== '/mcp' && path !== '/') {
      res.writeHead(404, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors));
      res.end(JSON.stringify({ error: 'not found' })); return;
    }
    if (req.method === 'GET') {
      res.writeHead(405, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Allow': 'POST, OPTIONS, DELETE' }, cors));
      res.end(JSON.stringify({ error: 'Streamable HTTP MCP uses POST /mcp. GET SSE is not offered.' })); return;
    }
    if (req.method === 'DELETE') {
      const sid = String(req.headers['mcp-session-id'] || '');
      if (sid) sessions.delete(sid);
      res.writeHead(204, cors); res.end(); return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Allow': 'POST, OPTIONS, DELETE' }, cors));
      res.end(JSON.stringify({ error: 'method not allowed' })); return;
    }

    let text;
    try { text = await readBody(req, maxBodyBytes); }
    catch (err) {
      res.writeHead(413, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Connection': 'close' }, cors));
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'request body too large' } })); return;
    }
    let parsed;
    try { parsed = JSON.parse(text); }
    catch (_) {
      res.writeHead(400, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors));
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })); return;
    }

    const batch = Array.isArray(parsed);
    const messages = batch ? parsed : [parsed];
    const responses = [];
    let sawInitialize = false;
    for (const msg of messages) {
      if (msg && typeof msg === 'object' && msg.method === 'initialize') sawInitialize = true;
      try {
        const out = await core.handleMessage(msg);
        if (out) responses.push(out);
      } catch (err) {
        if (msg && Object.prototype.hasOwnProperty.call(msg, 'id')) {
          responses.push({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String(err && err.message || err) } });
        }
      }
    }

    const headers = Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors);
    const sidHeader = String(req.headers['mcp-session-id'] || '');
    if (sidHeader && sessions.has(sidHeader)) headers['Mcp-Session-Id'] = sidHeader;
    if (sawInitialize) {
      const sid = crypto.randomUUID();
      sessions.add(sid);
      headers['Mcp-Session-Id'] = sid;
    }
    if (!responses.length) { res.writeHead(202, headers); res.end(); return; }
    res.writeHead(200, headers);
    res.end(JSON.stringify(batch ? responses : responses[0]));
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      const addr = server.address();
      const actualPort = addr.port;
      resolve({
        url: 'http://' + host + ':' + actualPort + '/mcp',
        healthUrl: 'http://' + host + ':' + actualPort + '/health',
        host,
        port: actualPort,
        close: () => new Promise((res2) => {
          try { if (typeof server.closeAllConnections === 'function') server.closeAllConnections(); } catch (_) {}
          server.close(() => res2());
        })
      });
    });
  });
}

module.exports = { createMcpHttpServer, isLoopbackOrigin, isLoopbackRemote };
