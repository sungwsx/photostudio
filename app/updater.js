'use strict';

// PhotoStudio updater — runs in the Electron main process only. The renderer never touches
// the network: it asks main over IPC, and this module talks to GitHub Releases (or a mock
// server in tests). Electron main injects a net.request adapter so requests use the
// Chromium network stack and system proxy; pure Node tests fall back to http/https.
//
// Flow:
//   1. check()    — GET /repos/<repo>/releases/latest, semver-compare, pick an asset.
//   2. download() — fetch SHA256SUMS.txt + the asset into a temp dir, verify SHA-256.
//   3. install()  — re-verify, stage the archive, and spawn a detached helper that waits
//                   for this process to exit, swaps the app, and relaunches it.
//
// Development runs (not packaged) never install: install() only reports devMode.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { spawn, execFile } = require('node:child_process');

const REPO = 'sungwsx/photostudio';
const DEFAULT_API_BASE = 'https://api.github.com';
const CHECKSUMS_NAME = 'SHA256SUMS.txt';
const MAX_REDIRECTS = 5;
const USER_AGENT = 'PhotoStudio-Updater';
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const DEFAULT_RETRY_ATTEMPTS = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 300;
const RETRYABLE_HTTP_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

/* ------------------------------------------------------------------ */
/* Semver                                                              */
/* ------------------------------------------------------------------ */

function parseSemver(value) {
  const s = String(value == null ? '' : value).trim().replace(/^v/i, '');
  const m = s.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] || '' };
}

function comparePrerelease(a, b) {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const as = a.split('.');
  const bs = b.split('.');
  const len = Math.max(as.length, bs.length);
  for (let i = 0; i < len; i++) {
    const x = as[i];
    const y = bs[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) {
      const d = Number(x) - Number(y);
      if (d) return d < 0 ? -1 : 1;
    } else if (xn) {
      return -1;
    } else if (yn) {
      return 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

// Returns -1, 0, 1, or null when either side is not a valid semver.
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  return comparePrerelease(pa.pre, pb.pre);
}

function isNewerVersion(latest, current) {
  const cmp = compareSemver(latest, current);
  return cmp != null && cmp > 0;
}

/* ------------------------------------------------------------------ */
/* Release asset selection                                             */
/* ------------------------------------------------------------------ */

const PLATFORM_KEYS = { darwin: 'mac', win32: 'win', linux: 'linux' };

function selectAsset(release, { platform = process.platform, arch = process.arch } = {}) {
  const assets = Array.isArray(release && release.assets) ? release.assets : [];
  const platformKey = PLATFORM_KEYS[platform] || platform;
  const archKey = arch === 'x64' ? 'x64' : arch === 'arm64' ? 'arm64' : String(arch || '');
  let patterns;
  if (platformKey === 'mac') {
    // Prefer the zip (auto-installable) over the dmg (manual drag-to-Applications).
    patterns = [
      new RegExp(`-mac-${archKey}\\.zip$`, 'i'),
      new RegExp(`-mac-${archKey}\\.dmg$`, 'i')
    ];
  } else if (platformKey === 'win') {
    patterns = [new RegExp(`-win-${archKey}\\.zip$`, 'i')];
  } else {
    patterns = [];
  }
  for (const re of patterns) {
    const found = assets.find((a) => a && typeof a.name === 'string' && re.test(a.name));
    if (found) {
      const ext = path.extname(found.name).toLowerCase();
      return Object.assign({}, found, {
        platform: platformKey,
        arch: archKey,
        kind: ext === '.dmg' ? 'dmg' : 'zip',
        installable: ext !== '.dmg'
      });
    }
  }
  return null;
}

function findChecksumAsset(release) {
  const assets = Array.isArray(release && release.assets) ? release.assets : [];
  return assets.find((a) => a && typeof a.name === 'string' && new RegExp(`(^|/)${CHECKSUMS_NAME}$`, 'i').test(a.name)) || null;
}

function parseChecksums(text) {
  const map = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!m) continue;
    const name = m[2].trim().replace(/^\.\//, '').split('/').pop();
    if (name) map.set(name, m[1].toLowerCase());
  }
  return map;
}

/* ------------------------------------------------------------------ */
/* Checksums                                                           */
/* ------------------------------------------------------------------ */

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function verifyFile(filePath, expectedHex) {
  const expected = String(expectedHex || '').trim().toLowerCase();
  let actual = null;
  try {
    actual = await sha256File(filePath);
  } catch (err) {
    return { ok: false, actual: null, expected, error: err && err.message ? err.message : String(err) };
  }
  return { ok: Boolean(expected) && actual === expected, actual, expected };
}

/* ------------------------------------------------------------------ */
/* HTTP helpers (pure Node; no renderer involvement)                   */
/* ------------------------------------------------------------------ */

function isLoopbackHost(hostname) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';
}

function validateRequestUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_) {
    throw new Error('更新地址无效：' + String(url));
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname))) {
    throw Object.assign(new Error('更新地址必须使用 HTTPS。'), { code: 'INSECURE_URL' });
  }
  return parsed;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(err) {
  if (!err) return '';
  const message = String(err.message ? err.message : err);
  const cause = err.cause && err.cause.message ? String(err.cause.message) : '';
  return cause && !message.includes(cause) ? `${message} (${cause})` : message;
}

function errorCode(err) {
  const direct = err && (err.code || err.errno);
  if (direct) return String(direct);
  const cause = err && err.cause && (err.cause.code || err.cause.errno || err.cause.name);
  if (cause) return String(cause);
  const match = errorMessage(err).match(/\b(?:net::)?(ERR_[A-Z0-9_]+)\b/i);
  if (match) return match[1].toUpperCase();
  return String((err && err.name) || '');
}

function isTlsError(err) {
  if (!err) return false;
  return /EPROTO|ERR_SSL|ERR_CERT|TLS|SSL_|CERT_|handshake/i.test(errorCode(err) + ' ' + errorMessage(err));
}

function isProxyError(err) {
  if (!err) return false;
  return /ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED/i.test(errorCode(err) + ' ' + errorMessage(err));
}

function isOfflineError(err) {
  if (!err) return false;
  const offlineCodes = [
    'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT',
    'EHOSTUNREACH', 'ENETUNREACH', 'ECONNABORTED', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT',
    'EPROTO', 'ERR_CONNECTION_CLOSED', 'ERR_CONNECTION_RESET', 'ERR_TIMED_OUT',
    'ERR_CONNECTION_FAILED', 'ERR_CONNECTION_TIMED_OUT', 'ERR_ADDRESS_UNREACHABLE',
    'ERR_NETWORK', 'ERR_INTERNET_DISCONNECTED', 'ERR_PROXY_CONNECTION_FAILED',
    'ERR_TUNNEL_CONNECTION_FAILED', 'ERR_NAME_NOT_RESOLVED',
    'ERR_CONTENT_LENGTH_MISMATCH', 'ERR_EMPTY_RESPONSE',
    'UND_ERR_SOCKET', 'UND_ERR_CLOSED', 'UND_ERR_BODY_TIMEOUT'
  ];
  if (offlineCodes.includes(errorCode(err))) return true;
  return /socket hang up|network|timed? ?out|timeout|getaddrinfo|ERR_CONNECTION|ERR_PROXY|ERR_TUNNEL|ERR_NAME|ERR_INTERNET|ERR_ADDRESS|ERR_CONTENT_LENGTH|ERR_EMPTY_RESPONSE|ERR_SSL|TLSV1|handshake|UND_ERR_/i.test(errorMessage(err));
}

function isRetryableNetworkError(err) {
  if (!err) return false;
  if (err.statusCode != null) return RETRYABLE_HTTP_STATUS.has(Number(err.statusCode));
  return isOfflineError(err) || isTlsError(err) ||
    /ERR_CONNECTION|ERR_TIMED_OUT|ERR_NETWORK|ERR_PROXY|ERR_TUNNEL|ERR_NAME|ERR_INTERNET|ERR_ADDRESS|ECONN|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_/i.test(errorCode(err) + ' ' + errorMessage(err));
}

function classifyNetworkError(err, action) {
  const raw = errorMessage(err);
  const code = errorCode(err);
  const prefix = `${action}失败：`;
  const detail = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  if (/更新地址必须使用 HTTPS/.test(raw)) {
    return { status: 'error', code: 'INSECURE_URL', message: `${prefix}${detail}` };
  }
  if (isTlsError(err) && !/更新地址必须使用 HTTPS/.test(raw)) {
    return {
      status: 'offline',
      code: 'TLS_FAILED',
      message: `${prefix}无法连接更新服务器（TLS 握手失败）。请检查系统代理或网络连接后重试。`
    };
  }
  if (isProxyError(err)) {
    return {
      status: 'offline',
      code: 'PROXY_FAILED',
      message: `${prefix}无法连接更新服务器（系统代理不可用）。请检查系统代理或 VPN 后重试。`
    };
  }
  if (/ERR_CONNECTION_CLOSED|ERR_CONNECTION_RESET|ECONNRESET|ECONNREFUSED|EPIPE|socket hang up/i.test(code + ' ' + raw)) {
    return {
      status: 'offline',
      code: 'CONNECTION_FAILED',
      message: `${prefix}无法连接更新服务器（连接被中断）。请检查系统代理或网络连接后重试。`
    };
  }
  if (isOfflineError(err)) {
    return {
      status: 'offline',
      code: 'OFFLINE',
      message: `${prefix}无法连接更新服务器，请检查网络连接后重试。`
    };
  }
  return { status: 'error', code: code || 'FAILED', message: `${prefix}${detail}` };
}

async function withRetries(fn, opts = {}) {
  const attempts = Math.max(1, Number(opts.attempts) || DEFAULT_RETRY_ATTEMPTS);
  const baseDelayMs = Number.isFinite(Number(opts.baseDelayMs))
    ? Math.max(0, Number(opts.baseDelayMs))
    : DEFAULT_RETRY_BASE_DELAY_MS;
  const shouldRetry = typeof opts.shouldRetry === 'function' ? opts.shouldRetry : isRetryableNetworkError;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= attempts || !shouldRetry(err, attempt)) throw err;
      await sleep(Math.min(5000, baseDelayMs * Math.pow(2, attempt - 1)));
    }
  }
  throw lastError;
}

function createInactivityController(timeoutMs) {
  const controller = new AbortController();
  const ms = Number(timeoutMs) > 0 ? Number(timeoutMs) : 0;
  let timer = null;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const reset = () => {
    clear();
    if (ms > 0) timer = setTimeout(() => controller.abort(), ms);
  };
  reset();
  return { signal: controller.signal, reset, clear };
}

function openRequest(url, opts = {}) {
  const {
    method = 'GET',
    headers = {},
    timeoutMs = 15000,
    maxRedirects = MAX_REDIRECTS
  } = opts;
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = validateRequestUrl(url);
    } catch (err) {
      reject(err);
      return;
    }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, { method, headers: Object.assign({ 'User-Agent': USER_AGENT }, headers) }, (res) => {
      const status = res.statusCode || 0;
      const location = res.headers && res.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location && maxRedirects > 0) {
        res.resume();
        const nextUrl = new URL(location, u).toString();
        openRequest(nextUrl, Object.assign({}, opts, { method, headers, timeoutMs, maxRedirects: maxRedirects - 1 }))
          .then(resolve, reject);
        return;
      }
      resolve({ res, url: u.toString(), status });
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(Object.assign(new Error('连接更新服务器超时。'), { code: 'ETIMEDOUT' }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function fetchBufferNode(url, opts = {}) {
  const maxBytes = Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : MAX_JSON_BYTES;
  const { res, status } = await openRequest(url, opts);
  if (status < 200 || status >= 300) {
    res.resume();
    const err = new Error(`更新服务器返回 HTTP ${status}。`);
    err.statusCode = status;
    throw err;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (size > maxBytes) {
      res.destroy();
      throw new Error('更新服务器响应过大。');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function cancelResponseBody(res) {
  try {
    const body = res && res.body;
    if (!body) return;
    if (typeof body.cancel === 'function') await body.cancel();
    else if (typeof body.destroy === 'function') body.destroy();
    else if (typeof body.resume === 'function') body.resume();
  } catch (_) { /* ignore */ }
}

async function fetchFollowingRedirects(fetchImpl, url, init = {}, maxRedirects = MAX_REDIRECTS) {
  let currentUrl = validateRequestUrl(url).toString();
  let method = init.method || 'GET';
  for (let redirects = 0; ; redirects++) {
    const res = await fetchImpl(currentUrl, Object.assign({}, init, { method, redirect: 'manual' }));
    const status = Number(res && res.status) || 0;
    if (![301, 302, 303, 307, 308].includes(status)) {
      return { res, status, url: currentUrl };
    }
    const headers = res && res.headers;
    const location = headers && typeof headers.get === 'function'
      ? headers.get('location')
      : (headers && (headers.location || headers.Location));
    if (!location) return { res, status, url: currentUrl };
    await cancelResponseBody(res);
    if (redirects >= maxRedirects) {
      throw new Error('更新地址重定向次数过多。');
    }
    currentUrl = validateRequestUrl(new URL(location, currentUrl).toString()).toString();
    if (status === 303 && method !== 'HEAD') method = 'GET';
  }
}

async function fetchBufferWithFetch(url, opts = {}) {
  validateRequestUrl(url);
  const maxBytes = Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : MAX_JSON_BYTES;
  const controller = new AbortController();
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 15000;
  let timer = null;
  const armTimeout = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), timeoutMs);
  };
  armTimeout();
  try {
    const { res, status } = await fetchFollowingRedirects(opts.fetchImpl, url, {
      method: opts.method || 'GET',
      headers: Object.assign({ 'User-Agent': USER_AGENT }, opts.headers || {}),
      signal: controller.signal
    }, opts.maxRedirects);
    if (status < 200 || status >= 300) {
      await cancelResponseBody(res);
      const err = new Error(`更新服务器返回 HTTP ${status}。`);
      err.statusCode = status;
      throw err;
    }
    const chunks = [];
    let size = 0;
    if (res && res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        armTimeout();
        const chunk = Buffer.from(value);
        size += chunk.length;
        if (size > maxBytes) {
          try { await reader.cancel(); } catch (_) { /* ignore */ }
          throw new Error('更新服务器响应过大。');
        }
        chunks.push(chunk);
      }
    } else if (res && res.body && typeof res.body[Symbol.asyncIterator] === 'function') {
      for await (const value of res.body) {
        armTimeout();
        const chunk = Buffer.from(value);
        size += chunk.length;
        if (size > maxBytes) throw new Error('更新服务器响应过大。');
        chunks.push(chunk);
      }
    } else if (res && typeof res.arrayBuffer === 'function') {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > maxBytes) throw new Error('更新服务器响应过大。');
      return buf;
    }
    return Buffer.concat(chunks);
  } catch (err) {
    if (controller.signal.aborted) throw Object.assign(new Error('连接更新服务器超时。'), { code: 'ETIMEDOUT' });
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchBuffer(url, opts = {}) {
  const attempts = Math.max(1, Number(opts.attempts || opts.retryAttempts) || DEFAULT_RETRY_ATTEMPTS);
  const baseDelayMs = Number.isFinite(Number(opts.retryBaseDelayMs))
    ? Math.max(0, Number(opts.retryBaseDelayMs))
    : DEFAULT_RETRY_BASE_DELAY_MS;
  return withRetries(
    () => (typeof opts.fetchImpl === 'function' ? fetchBufferWithFetch(url, opts) : fetchBufferNode(url, opts)),
    { attempts, baseDelayMs }
  );
}

async function fetchText(url, opts = {}) {
  return (await fetchBuffer(url, opts)).toString('utf8');
}

async function fetchJson(url, opts = {}) {
  const text = await fetchText(url, Object.assign({ headers: { Accept: 'application/vnd.github+json' } }, opts));
  try {
    return JSON.parse(text);
  } catch (_) {
    throw new Error('更新服务器返回了无法解析的 JSON。');
  }
}

function createElectronRequestFetch(netApi) {
  if (!netApi || typeof netApi.request !== 'function') return null;
  return function electronRequestFetch(input, init = {}) {
    const url = typeof input === 'string' ? input : (input && input.url);
    try {
      validateRequestUrl(url);
    } catch (err) {
      return Promise.reject(err);
    }
    const signal = init.signal;
    if (signal && signal.aborted) {
      const err = new Error('请求已中止。');
      err.name = 'AbortError';
      return Promise.reject(err);
    }
    const requestHeaders = {};
    const inputHeaders = init.headers || {};
    if (typeof inputHeaders.forEach === 'function') {
      inputHeaders.forEach((value, key) => { requestHeaders[key] = String(value); });
    } else {
      Object.keys(inputHeaders).forEach((key) => {
        const value = inputHeaders[key];
        if (value !== undefined && value !== null) requestHeaders[key] = String(value);
      });
    }
    return new Promise((resolve, reject) => {
      let request = null;
      let rawResponse = null;
      let responseBody = null;
      let settled = false;
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onAbort);
        }
      };
      const rejectOnce = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      const resolveOnce = (response) => {
        if (settled) return;
        settled = true;
        resolve(response);
      };
      const onAbort = () => {
        const err = new Error('请求已中止。');
        err.name = 'AbortError';
        if (request) {
          try { request.abort(); } catch (_) { /* ignore */ }
        }
        if (responseBody) {
          try { responseBody.destroy(err); } catch (_) { /* ignore */ }
        }
        if (rawResponse && rawResponse !== responseBody) {
          try { rawResponse.destroy(); } catch (_) { /* ignore */ }
        }
        rejectOnce(err);
      };
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      try {
        request = netApi.request({
          method: init.method || 'GET',
          url,
          headers: requestHeaders,
          redirect: 'manual',
          credentials: 'omit',
          useSessionCookies: false,
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          bypassCustomProtocolHandlers: true
        });
      } catch (err) {
        rejectOnce(err);
        return;
      }
      request.on('redirect', (statusCode, _method, redirectUrl, responseHeaders) => {
        const headers = new Map();
        Object.keys(responseHeaders || {}).forEach((key) => {
          const value = responseHeaders[key];
          headers.set(key.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value));
        });
        headers.set('location', String(redirectUrl));
        resolveOnce({
          status: Number(statusCode) || 0,
          ok: false,
          headers: { get: (name) => headers.get(String(name).toLowerCase()) || null },
          body: null
        });
        cleanup();
      });
      request.on('response', (response) => {
        rawResponse = response;
        const bridge = new PassThrough();
        responseBody = bridge;
        response.on('error', (err) => { bridge.destroy(err); });
        response.on('aborted', () => {
          bridge.destroy(Object.assign(new Error('更新服务器响应中断。'), { code: 'ERR_CONNECTION_CLOSED' }));
        });
        bridge.once('close', () => {
          cleanup();
          if (response && typeof response.destroy === 'function' && !response.destroyed) {
            try { response.destroy(); } catch (_) { /* ignore */ }
          }
        });
        response.pipe(bridge);
        const headers = new Map();
        Object.keys(response.headers || {}).forEach((key) => {
          const value = response.headers[key];
          headers.set(key.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value));
        });
        resolveOnce({
          status: Number(response.statusCode) || 0,
          ok: Number(response.statusCode) >= 200 && Number(response.statusCode) < 300,
          headers: { get: (name) => headers.get(String(name).toLowerCase()) || null },
          body: bridge
        });
      });
      request.on('error', (err) => {
        if (!settled) rejectOnce(err);
        else if (responseBody) {
          responseBody.destroy(err);
          if (rawResponse && rawResponse !== responseBody) rawResponse.destroy();
        }
      });
      request.end();
    });
  };
}

function downloadFileOnceNode(url, destPath, opts = {}) {
  const { onProgress = null, timeoutMs = 60000 } = opts;
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { fs.rmSync(destPath, { force: true }); } catch (_) { /* ignore */ }
      reject(err);
    };
    openRequest(url, { timeoutMs }).then(({ res, status }) => {
      if (status < 200 || status >= 300) {
        res.resume();
        const err = new Error(`下载更新包失败：HTTP ${status}。`);
        err.statusCode = status;
        fail(err);
        return;
      }
      const total = Number(res.headers['content-length']) || 0;
      let received = 0;
      const out = fs.createWriteStream(destPath);
      const report = () => {
        if (typeof onProgress !== 'function') return;
        const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
        try { onProgress({ received, total, percent }); } catch (_) { /* ignore listener errors */ }
      };
      out.on('error', fail);
      out.on('finish', () => {
        if (settled) return;
        settled = true;
        report();
        resolve({ filePath: destPath, bytes: received, total });
      });
      res.on('error', fail);
      res.on('data', (chunk) => {
        received += chunk.length;
        report();
      });
      res.pipe(out);
    }, fail);
  });
}

function waitForDrain(stream) {
  return new Promise((resolve, reject) => {
    const onDrain = () => { cleanup(); resolve(); };
    const onError = (err) => { cleanup(); reject(err); };
    const cleanup = () => {
      stream.off('drain', onDrain);
      stream.off('error', onError);
    };
    stream.once('drain', onDrain);
    stream.once('error', onError);
  });
}

async function downloadFileOnceFetch(url, destPath, opts = {}) {
  validateRequestUrl(url);
  const { onProgress = null, timeoutMs = 60000 } = opts;
  const ctl = createInactivityController(timeoutMs);
  let out = null;
  let reader = null;
  try {
    const { res, status } = await fetchFollowingRedirects(opts.fetchImpl, url, {
      method: 'GET',
      headers: Object.assign({ 'User-Agent': USER_AGENT }, opts.headers || {}),
      signal: ctl.signal
    }, opts.maxRedirects);
    if (status < 200 || status >= 300) {
      await cancelResponseBody(res);
      const err = new Error(`下载更新包失败：HTTP ${status}。`);
      err.statusCode = status;
      throw err;
    }
    ctl.reset();
    const headerLen = res && res.headers && typeof res.headers.get === 'function'
      ? res.headers.get('content-length')
      : (res && res.headers ? res.headers['content-length'] : null);
    const total = Number(headerLen) || 0;
    let received = 0;
    const report = () => {
      if (typeof onProgress !== 'function') return;
      const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
      try { onProgress({ received, total, percent }); } catch (_) { /* ignore listener errors */ }
    };
    out = fs.createWriteStream(destPath);
    let outError = null;
    out.on('error', (err) => { outError = err; });
    const write = async (chunk) => {
      if (outError) throw outError;
      if (!out.write(chunk)) {
        if (outError) throw outError;
        await waitForDrain(out);
      }
      if (outError) throw outError;
    };
    const finish = () => new Promise((resolve, reject) => {
      const onError = (err) => { cleanup(); reject(err); };
      const onFinish = () => { cleanup(); resolve(); };
      const cleanup = () => { out.off('error', onError); out.off('finish', onFinish); };
      out.once('error', onError);
      out.once('finish', onFinish);
      out.end();
    });
    if (res && res.body && typeof res.body.getReader === 'function') {
      reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        ctl.reset();
        const chunk = Buffer.from(value);
        received += chunk.length;
        report();
        await write(chunk);
      }
    } else if (res && res.body && typeof res.body[Symbol.asyncIterator] === 'function') {
      for await (const value of res.body) {
        ctl.reset();
        const chunk = Buffer.from(value);
        received += chunk.length;
        report();
        await write(chunk);
      }
    } else if (res && typeof res.arrayBuffer === 'function') {
      const chunk = Buffer.from(await res.arrayBuffer());
      received += chunk.length;
      report();
      await write(chunk);
    }
    if (outError) throw outError;
    await finish();
    out = null;
    report();
    return { filePath: destPath, bytes: received, total };
  } catch (err) {
    if (reader) { try { await reader.cancel(); } catch (_) { /* ignore */ } }
    if (out) { try { out.destroy(); } catch (_) { /* ignore */ } }
    try { fs.rmSync(destPath, { force: true }); } catch (_) { /* ignore */ }
    if (ctl.signal.aborted) throw Object.assign(new Error('连接更新服务器超时。'), { code: 'ETIMEDOUT' });
    throw err;
  } finally {
    ctl.clear();
  }
}

async function downloadFile(url, destPath, opts = {}) {
  const attempts = Math.max(1, Number(opts.attempts || opts.retryAttempts) || DEFAULT_RETRY_ATTEMPTS);
  const baseDelayMs = Number.isFinite(Number(opts.retryBaseDelayMs))
    ? Math.max(0, Number(opts.retryBaseDelayMs))
    : DEFAULT_RETRY_BASE_DELAY_MS;
  return withRetries(async (attempt) => {
    try { fs.rmSync(destPath, { force: true }); } catch (_) { /* ignore */ }
    if (attempt > 1 && typeof opts.onProgress === 'function') {
      try { opts.onProgress({ received: 0, total: 0, percent: 0, retry: attempt - 1 }); } catch (_) { /* ignore */ }
    }
    return typeof opts.fetchImpl === 'function'
      ? downloadFileOnceFetch(url, destPath, opts)
      : downloadFileOnceNode(url, destPath, opts);
  }, { attempts, baseDelayMs });
}

/* ------------------------------------------------------------------ */
/* Platform install helpers                                            */
/* ------------------------------------------------------------------ */

function shQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

function psQuote(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

function resolveAppTarget({ platform = process.platform, execPath = process.execPath } = {}) {
  if (platform === 'darwin') {
    const p = path.posix;
    let dir = p.dirname(execPath);
    for (let i = 0; i < 6; i++) {
      if (dir.toLowerCase().endsWith('.app')) return dir;
      const parent = p.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    return null;
  }
  if (platform === 'win32') return path.win32.dirname(execPath);
  return null;
}

function buildMacInstallScript({ pid, stagedApp, targetApp }) {
  return `#!/bin/bash
# PhotoStudio updater helper — waits for the app to exit, swaps the bundle, relaunches.
set -u
PID=${Number(pid) || 0}
TARGET=${shQuote(targetApp)}
STAGED=${shQuote(stagedApp)}
for _ in $(seq 1 600); do
  if [ "$PID" -le 0 ] || ! kill -0 "$PID" 2>/dev/null; then break; fi
  sleep 0.2
done
sleep 0.4
BACKUP="\${TARGET}.old-$$"
rm -rf "$BACKUP"
if ! mv "$TARGET" "$BACKUP" 2>/dev/null; then
  exit 1
fi
if mv "$STAGED" "$TARGET"; then
  rm -rf "$BACKUP"
  open "$TARGET"
else
  rm -rf "$TARGET"
  mv "$BACKUP" "$TARGET"
  exit 1
fi
`;
}

function buildWindowsInstallScript({ pid, archivePath, targetDir, stagingDir, exeName = 'PhotoStudio.exe' }) {
  return `$ErrorActionPreference = 'Stop'
# PhotoStudio updater helper — waits for the app to exit, extracts, swaps and relaunches.
$pidToWait = ${Number(pid) || 0}
$archive = ${psQuote(archivePath)}
$target = ${psQuote(targetDir)}
$staging = ${psQuote(stagingDir)}
$exeName = ${psQuote(exeName)}
for ($i = 0; $i -lt 600; $i++) {
  if ($pidToWait -le 0) { break }
  $p = Get-Process -Id $pidToWait -ErrorAction SilentlyContinue
  if (-not $p) { break }
  Start-Sleep -Milliseconds 200
}
Start-Sleep -Milliseconds 400
if (Test-Path $staging) { Remove-Item -Recurse -Force $staging -ErrorAction SilentlyContinue }
New-Item -ItemType Directory -Force -Path $staging | Out-Null
Expand-Archive -LiteralPath $archive -DestinationPath $staging -Force
$exe = Get-ChildItem -Path $staging -Recurse -Filter $exeName | Select-Object -First 1
if (-not $exe) { exit 1 }
$newDir = $exe.Directory.FullName
$backup = $target + '.old'
if (Test-Path $backup) { Remove-Item -Recurse -Force $backup -ErrorAction SilentlyContinue }
try {
  Move-Item -LiteralPath $target -Destination $backup
  Move-Item -LiteralPath $newDir -Destination $target
  Remove-Item -Recurse -Force $backup -ErrorAction SilentlyContinue
  Start-Process -FilePath (Join-Path $target $exeName)
} catch {
  if (Test-Path $target) { Remove-Item -Recurse -Force $target -ErrorAction SilentlyContinue }
  if (Test-Path $backup) { Move-Item -LiteralPath $backup -Destination $target }
  exit 1
}
`;
}

function buildWindowsCmdWrapper(ps1Path) {
  return `@echo off\r\npowershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${String(ps1Path).replace(/"/g, '""')}"\r\n`;
}

function extractZip(archivePath, destDir) {
  return new Promise((resolve) => {
    execFile('unzip', ['-q', '-o', archivePath, '-d', destDir], { maxBuffer: 16 * 1024 * 1024 }, (err) => {
      if (!err) { resolve({ ok: true }); return; }
      if (err.code === 'ENOENT') {
        resolve({ ok: false, code: 'NO_UNZIP', error: '系统缺少 unzip 命令，无法自动解压更新包。' });
        return;
      }
      resolve({ ok: false, code: 'EXTRACT_FAILED', error: '解压更新包失败：' + (err.message || String(err)) });
    });
  });
}

function findDirectory(rootDir, predicate) {
  const stack = [rootDir];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (ent.name === '__MACOSX') continue;
      const full = path.join(dir, ent.name);
      if (predicate(ent.name, full)) return full;
      stack.push(full);
    }
  }
  return null;
}

function shouldAutoDownloadUpdate(result, env = process.env) {
  return Boolean(
    result &&
    result.ok === true &&
    result.status === 'update-available' &&
    result.canInstall === true &&
    result.autoOpenDialog === true &&
    (!env || env.PHOTOSTUDIO_UPDATE_AUTODOWNLOAD !== '0')
  );
}

/* ------------------------------------------------------------------ */
/* Updater instance                                                    */
/* ------------------------------------------------------------------ */

function createUpdater(options = {}) {
  const {
    currentVersion = '0.0.0',
    platform = process.platform,
    arch = process.arch,
    apiBase = process.env.PHOTOSTUDIO_UPDATE_API_BASE || DEFAULT_API_BASE,
    repo = process.env.PHOTOSTUDIO_UPDATE_REPO || REPO,
    configDir = path.join(os.tmpdir(), 'photostudio-updater-config'),
    tempRoot = os.tmpdir(),
    isPackaged = false,
    execPath = process.execPath,
    appPath = null,
    pid = process.pid,
    spawnImpl = spawn,
    autoOpenDialog = isPackaged,
    fetchImpl = null,
    retryAttempts = DEFAULT_RETRY_ATTEMPTS,
    retryBaseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS,
    spawnWaitMs = 1500,
    extractImpl = extractZip,
    onEvent = null
  } = options;

  const emitter = new EventEmitter();
  const configPath = path.join(configDir, 'updater.json');
  let activeCheck = null;
  let activeDownload = null;
  let activeInstall = null;
  let skipGeneration = 0;
  const httpFetch = typeof fetchImpl === 'function' ? fetchImpl : null;
  const retryCount = Number.isFinite(Number(retryAttempts))
    ? Math.max(1, Math.floor(Number(retryAttempts)))
    : DEFAULT_RETRY_ATTEMPTS;
  const retryDelay = Number.isFinite(Number(retryBaseDelayMs))
    ? Math.max(0, Number(retryBaseDelayMs))
    : DEFAULT_RETRY_BASE_DELAY_MS;
  const spawnWait = Number.isFinite(Number(spawnWaitMs))
    ? Math.max(0, Number(spawnWaitMs))
    : 1500;

  function readConfig() {
    try { return JSON.parse(fs.readFileSync(configPath, 'utf8')) || {}; } catch (_) { return {}; }
  }

  function writeConfig(patch) {
    const next = Object.assign({}, readConfig(), patch);
    try {
      fs.mkdirSync(configDir, { recursive: true });
      fs.writeFileSync(configPath, JSON.stringify(next, null, 2));
    } catch (_) { /* persistence is best-effort */ }
    return next;
  }

  const state = {
    status: 'idle',
    currentVersion: String(currentVersion),
    latestVersion: null,
    releaseNotes: '',
    releaseUrl: '',
    publishedAt: null,
    asset: null,
    checksumAsset: null,
    checksumAvailable: false,
    canInstall: false,
    progress: null,
    error: null,
    skippedVersion: readConfig().skippedVersion || null,
    devMode: !isPackaged,
    platform,
    arch,
    lastCheckedAt: null,
    downloaded: null,
    auto: false,
    autoOpenDialog: Boolean(autoOpenDialog)
  };

  function emit(type, payload) {
    const event = Object.assign({ type, at: Date.now() }, payload || {});
    try { emitter.emit('event', event); } catch (_) { /* ignore listener errors */ }
    if (typeof onEvent === 'function') {
      try { onEvent(event); } catch (_) { /* ignore listener errors */ }
    }
  }

  function publicAsset(asset) {
    if (!asset) return null;
    return {
      name: asset.name,
      size: asset.size || 0,
      kind: asset.kind || 'zip',
      installable: asset.installable !== false,
      platform: asset.platform,
      arch: asset.arch,
      browser_download_url: asset.browser_download_url
    };
  }

  function snapshot() {
    const auto = Boolean(state.auto || (state.downloaded && state.downloaded.auto));
    return {
      status: state.status,
      currentVersion: state.currentVersion,
      latestVersion: state.latestVersion,
      releaseNotes: state.releaseNotes,
      releaseUrl: state.releaseUrl,
      publishedAt: state.publishedAt,
      asset: publicAsset(state.asset),
      checksumAvailable: state.checksumAvailable,
      canInstall: state.canInstall,
      progress: state.progress,
      error: state.error,
      skippedVersion: state.skippedVersion,
      devMode: state.devMode,
      platform: state.platform,
      arch: state.arch,
      autoOpenDialog: state.autoOpenDialog,
      lastCheckedAt: state.lastCheckedAt,
      auto,
      downloaded: state.downloaded
        ? {
            fileName: path.basename(state.downloaded.filePath),
            bytes: state.downloaded.bytes,
            sha256: state.downloaded.sha256,
            version: state.downloaded.version,
            auto: Boolean(state.downloaded.auto)
          }
        : null
    };
  }

  function fail(status, message, code, auto = Boolean(state.auto)) {
    state.status = status;
    state.error = message;
    state.progress = null;
    state.auto = Boolean(auto);
    emit(status === 'offline' ? 'offline' : 'error', { status, error: message, code: code || null, auto });
    return { ok: false, status, error: message, code: code || null, currentVersion: state.currentVersion, auto };
  }

  function currentUpdateActivity() {
    const status = activeDownload ? 'downloading' : state.status;
    if (activeDownload || status === 'downloading' || status === 'installing' || (status === 'downloaded' && state.downloaded)) {
      return Object.assign({ ok: true }, snapshot(), { status });
    }
    return null;
  }

  function evaluateRelease(rawRelease, manual) {
    const auto = !manual;
    let release = rawRelease;
    if (Array.isArray(release)) release = release.find((r) => r && !r.draft) || release[0] || null;
    if (!release || typeof release !== 'object') {
      return {
        release: null,
        result: { ok: false, status: 'error', error: '更新服务器返回了空的发布信息。', code: 'EMPTY_RELEASE', currentVersion: state.currentVersion, auto }
      };
    }
    const latestRaw = release.tag_name || release.name || '';
    const latestVersion = String(latestRaw).trim().replace(/^v/i, '');
    if (!parseSemver(latestVersion)) {
      return {
        release: null,
        result: { ok: false, status: 'error', error: `无法识别最新版本号：${latestRaw || '(空)'}`, code: 'BAD_VERSION', currentVersion: state.currentVersion, auto }
      };
    }
    const meta = {
      latestVersion,
      releaseNotes: typeof release.body === 'string' ? release.body : '',
      releaseUrl: release.html_url || '',
      publishedAt: release.published_at || null
    };
    if (!isNewerVersion(latestVersion, state.currentVersion)) {
      return {
        release,
        meta,
        result: { ok: true, status: 'up-to-date', currentVersion: state.currentVersion, latestVersion, auto }
      };
    }
    if (!manual && state.skippedVersion === latestVersion) {
      return {
        release,
        meta,
        result: { ok: true, status: 'skipped', currentVersion: state.currentVersion, latestVersion, auto: true }
      };
    }
    const asset = selectAsset(release, { platform, arch });
    if (!asset) {
      return {
        release,
        meta,
        result: {
          ok: false,
          status: 'unsupported',
          error: `当前平台（${platform}/${arch}）没有可用的更新包。`,
          code: 'NO_ASSET',
          currentVersion: state.currentVersion,
          latestVersion,
          auto
        }
      };
    }
    const checksumAsset = findChecksumAsset(release);
    const checksumAvailable = Boolean(checksumAsset);
    const canInstall = Boolean(checksumAsset && asset.installable);
    const payload = {
      currentVersion: state.currentVersion,
      latestVersion,
      releaseNotes: meta.releaseNotes,
      releaseUrl: meta.releaseUrl,
      publishedAt: meta.publishedAt,
      asset: publicAsset(asset),
      checksumAvailable,
      canInstall,
      devMode: state.devMode,
      platform: state.platform,
      arch: state.arch,
      autoOpenDialog: state.autoOpenDialog
    };
    return {
      release,
      meta,
      asset,
      checksumAsset,
      payload,
      result: Object.assign({ ok: true, status: 'update-available', auto }, payload)
    };
  }

  function applyEvaluation(evaluation, manual) {
    const auto = !manual;
    state.error = null;
    state.progress = null;
    state.downloaded = null;
    state.asset = null;
    state.checksumAsset = null;
    state.checksumAvailable = false;
    state.canInstall = false;
    state.auto = auto;
    if (evaluation.meta) {
      state.latestVersion = evaluation.meta.latestVersion;
      state.releaseNotes = evaluation.meta.releaseNotes;
      state.releaseUrl = evaluation.meta.releaseUrl;
      state.publishedAt = evaluation.meta.publishedAt;
      state.lastCheckedAt = Date.now();
    }
    const result = evaluation.result;
    if (!result.ok) return fail(result.status, result.error, result.code, auto);
    if (result.status === 'up-to-date') {
      state.status = 'up-to-date';
      emit('up-to-date', { currentVersion: state.currentVersion, latestVersion: state.latestVersion, auto: false });
      return result;
    }
    if (result.status === 'skipped') {
      state.status = 'skipped';
      emit('skipped', { latestVersion: state.latestVersion, auto: true });
      return result;
    }
    state.asset = evaluation.asset;
    state.checksumAsset = evaluation.checksumAsset;
    state.checksumAvailable = Boolean(evaluation.checksumAsset);
    state.canInstall = Boolean(evaluation.checksumAsset && evaluation.asset.installable);
    state.status = 'update-available';
    emit('update-available', Object.assign({ manual, auto }, evaluation.payload));
    return result;
  }

  function check(opts = {}) {
    const manual = opts.manual !== false;
    const activity = currentUpdateActivity();
    if (activity) return Promise.resolve(activity);
    if (activeCheck) {
      const pending = activeCheck;
      return pending.promise.then((checked) => {
        if (pending.manual === manual || !checked.release) {
          return Object.assign({}, checked.result, { auto: !manual });
        }
        const evaluation = evaluateRelease(checked.release, manual);
        if (manual) return applyEvaluation(evaluation, true);
        return evaluation.result;
      });
    }
    const entry = { manual, promise: null };
    entry.promise = runCheck(opts).finally(() => {
      if (activeCheck === entry) activeCheck = null;
    });
    activeCheck = entry;
    return entry.promise.then((checked) => checked.result);
  }

  async function runCheck(opts = {}) {
    const manual = opts.manual !== false;
    const auto = !manual;
    state.status = 'checking';
    state.error = null;
    state.auto = auto;
    emit('checking', { manual, auto });
    const url = `${String(apiBase).replace(/\/+$/, '')}/repos/${repo}/releases/latest`;
    let release;
    try {
      release = await fetchJson(url, {
        timeoutMs: opts.timeoutMs || 15000,
        fetchImpl: httpFetch,
        attempts: retryCount,
        retryBaseDelayMs: retryDelay
      });
    } catch (err) {
      if (err && err.statusCode === 404) {
        const result = fail('error', '找不到 PhotoStudio 的发布信息。', 'NO_RELEASE', auto);
        return { result, release: null };
      }
      const info = classifyNetworkError(err, '检查更新');
      const code = ['TLS_FAILED', 'PROXY_FAILED', 'CONNECTION_FAILED', 'OFFLINE', 'INSECURE_URL'].includes(info.code)
        ? info.code
        : 'CHECK_FAILED';
      const result = fail(info.status, info.message, code, auto);
      return { result, release: null };
    }
    const evaluation = evaluateRelease(release, manual);
    const result = applyEvaluation(evaluation, manual);
    return { result, release: evaluation.release };
  }

  function existingDownloadResult() {
    if (state.status === 'skipped') {
      return { ok: false, status: 'skipped', error: '已跳过此版本。', auto: false };
    }
    if (state.status === 'downloaded' && state.downloaded) {
      const downloaded = state.downloaded;
      return {
        ok: true,
        status: 'downloaded',
        auto: Boolean(downloaded.auto),
        filePath: downloaded.filePath,
        fileName: path.basename(downloaded.filePath),
        bytes: downloaded.bytes,
        sha256: downloaded.sha256,
        version: downloaded.version,
        installable: Boolean(downloaded.asset && downloaded.asset.installable)
      };
    }
    if (state.status === 'installing') {
      return { ok: false, status: 'installing', error: '安装助手已启动，请等待应用退出。', auto: Boolean(state.auto) };
    }
    return null;
  }

  function download(opts = {}) {
    if (activeDownload) return activeDownload;
    if (activeCheck) {
      const auto = Boolean(opts && opts.auto);
      return Promise.resolve({
        ok: false,
        status: 'checking',
        error: '正在检查更新，请稍候再下载。',
        auto
      });
    }
    const existing = existingDownloadResult();
    if (existing) return Promise.resolve(existing);
    const auto = Boolean(opts && opts.auto);
    activeDownload = runDownload(auto).finally(() => { activeDownload = null; });
    return activeDownload;
  }

  async function runDownload(auto) {
    state.auto = auto;
    if (state.status === 'skipped') {
      return { ok: false, status: 'skipped', error: '已跳过此版本。', auto };
    }
    const asset = state.asset;
    const checksumAsset = state.checksumAsset;
    const version = state.latestVersion;
    const skipGenerationAtStart = skipGeneration;
    if (!asset || !checksumAsset) {
      return fail('error', '没有可下载的更新。请先检查更新。', 'NOTHING_TO_DOWNLOAD', auto);
    }
    if (auto && state.skippedVersion === version) {
      state.status = 'skipped';
      state.progress = null;
      return { ok: false, status: 'skipped', error: '已跳过此版本。', auto };
    }
    if (state.status === 'downloading') {
      return { ok: false, status: 'downloading', error: '正在下载中。', auto };
    }
    if (state.status === 'downloaded' && state.downloaded) {
      return existingDownloadResult();
    }
    state.status = 'downloading';
    state.error = null;
    state.progress = { received: 0, total: asset.size || 0, percent: 0 };
    emit('downloading', { asset: publicAsset(asset), auto });
    let expected;
    try {
      const sumsText = await fetchText(checksumAsset.browser_download_url, {
        timeoutMs: 15000,
        fetchImpl: httpFetch,
        attempts: retryCount,
        retryBaseDelayMs: retryDelay
      });
      const sums = parseChecksums(sumsText);
      expected = sums.get(asset.name);
      if (!expected) {
        return fail('error', `${CHECKSUMS_NAME} 中没有 ${asset.name} 的校验值，已拒绝下载。`, 'CHECKSUM_MISSING', auto);
      }
    } catch (err) {
      const info = classifyNetworkError(err, '获取校验文件');
      const code = info.status === 'offline' || info.code === 'INSECURE_URL' ? info.code : 'CHECKSUM_FETCH_FAILED';
      return fail(info.status, info.message, code, auto);
    }
    if (skipGeneration !== skipGenerationAtStart) {
      state.status = 'skipped';
      state.progress = null;
      return { ok: false, status: 'skipped', error: '已跳过此版本。', auto };
    }
    let workDir;
    try {
      workDir = await fsp.mkdtemp(path.join(tempRoot, `photostudio-update-${version}-`));
    } catch (err) {
      return fail('error', '无法创建临时目录：' + (err && err.message ? err.message : String(err)), 'TEMP_DIR_FAILED', auto);
    }
    const destPath = path.join(workDir, asset.name);
    try {
      await downloadFile(asset.browser_download_url, destPath, {
        timeoutMs: 60000,
        fetchImpl: httpFetch,
        attempts: retryCount,
        retryBaseDelayMs: retryDelay,
        onProgress: (p) => {
          const progress = Object.assign({}, p, { auto });
          state.progress = progress;
          emit('progress', progress);
        }
      });
    } catch (err) {
      const info = classifyNetworkError(err, '下载更新包');
      const code = info.status === 'offline' || info.code === 'INSECURE_URL' ? info.code : 'DOWNLOAD_FAILED';
      return fail(info.status, info.message, code, auto);
    }
    if (skipGeneration !== skipGenerationAtStart) {
      try { await fsp.rm(workDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
      state.status = 'skipped';
      state.progress = null;
      return { ok: false, status: 'skipped', error: '已跳过此版本。', auto };
    }
    const actual = await sha256File(destPath).catch(() => null);
    if (!actual || actual !== expected) {
      try { await fsp.rm(workDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
      state.progress = null;
      state.status = 'checksum-failed';
      state.error = '更新包校验失败（SHA256 不匹配），已拒绝安装。';
      emit('checksum-failed', { expected, actual, error: state.error, auto });
      return { ok: false, status: 'checksum-failed', code: 'CHECKSUM_MISMATCH', error: state.error, expected, actual, auto };
    }
    const stat = await fsp.stat(destPath);
    state.downloaded = {
      filePath: destPath,
      bytes: stat.size,
      sha256: actual,
      asset,
      version,
      workDir,
      auto
    };
    state.status = 'downloaded';
    state.progress = { received: stat.size, total: stat.size, percent: 100 };
    const payload = {
      filePath: destPath,
      fileName: asset.name,
      bytes: stat.size,
      sha256: actual,
      version,
      installable: Boolean(asset.installable),
      auto
    };
    emit('downloaded', payload);
    return Object.assign({ ok: true, status: 'downloaded' }, payload);
  }

  function skipVersion(version) {
    const v = String(version || state.latestVersion || '').trim().replace(/^v/i, '');
    if (!v) return { ok: false, error: '没有可跳过的版本。' };
    writeConfig({ skippedVersion: v });
    state.skippedVersion = v;
    skipGeneration++;
    if (!activeDownload && state.status !== 'installing') {
      state.status = 'skipped';
      state.progress = null;
      state.error = null;
    }
    emit('skipped', { latestVersion: v, auto: false });
    return { ok: true, skippedVersion: v };
  }

  async function prepareInstall(opts = {}) {
    const targetPlatform = opts.platform || platform;
    const targetArch = opts.arch || arch;
    const devMode = opts.isPackaged != null ? !opts.isPackaged : !isPackaged;
    const downloaded = state.downloaded;
    const filePath = opts.filePath || (downloaded && downloaded.filePath);
    const expected = String(opts.sha256 || (downloaded && downloaded.sha256) || '').toLowerCase();
    if (!filePath) return { ok: false, code: 'NOT_DOWNLOADED', error: '还没有下载更新包。' };
    if (!expected) return { ok: false, code: 'NO_CHECKSUM', error: '缺少校验值，已拒绝安装。' };
    const verification = await verifyFile(filePath, expected);
    if (!verification.ok) {
      const message = verification.actual == null
        ? '更新包已不存在，请重新下载。'
        : '更新包校验失败（SHA256 不匹配），已拒绝安装。';
      state.status = 'error';
      state.error = message;
      emit('error', { status: 'error', error: message, code: verification.actual == null ? 'MISSING_FILE' : 'CHECKSUM_MISMATCH', auto: Boolean(state.auto) });
      return { ok: false, code: verification.actual == null ? 'MISSING_FILE' : 'CHECKSUM_MISMATCH', error: message, expected, actual: verification.actual };
    }
    if (devMode) {
      return {
        ok: true,
        devMode: true,
        staged: false,
        filePath,
        message: '当前为开发模式，不会自动替换应用。请手动安装已下载的更新包。'
      };
    }
    const kind = (downloaded && downloaded.asset && downloaded.asset.kind) || opts.kind || 'zip';
    if (kind === 'dmg') {
      return { ok: false, code: 'NOT_INSTALLABLE', error: 'DMG 安装包需要手动拖入“应用程序”安装。', filePath };
    }
    const version = (downloaded && downloaded.version) || opts.version || 'update';
    const workDir = await fsp.mkdtemp(path.join(tempRoot, `photostudio-update-${version}-`));
    if (targetPlatform === 'darwin') {
      const stageDir = path.join(workDir, 'staging');
      await fsp.mkdir(stageDir, { recursive: true });
      const extracted = await extractImpl(filePath, stageDir);
      if (!extracted.ok) return Object.assign({ filePath }, extracted);
      const stagedApp = findDirectory(stageDir, (name) => /\.app$/i.test(name));
      if (!stagedApp) return { ok: false, code: 'BAD_ARCHIVE', error: '更新包中找不到 PhotoStudio.app。', filePath };
      const targetApp = opts.appPath || appPath || resolveAppTarget({ platform: targetPlatform, execPath });
      if (!targetApp || !/\.app$/i.test(targetApp)) {
        return { ok: false, code: 'NO_TARGET', error: '无法确定要替换的应用位置。', filePath };
      }
      const helperPath = path.join(workDir, 'install.sh');
      await fsp.writeFile(helperPath, buildMacInstallScript({ pid, stagedApp, targetApp }), { mode: 0o755 });
      return {
        ok: true,
        staged: true,
        platform: 'darwin',
        arch: targetArch,
        helperPath,
        targetApp,
        stagedApp,
        workDir,
        version
      };
    }
    if (targetPlatform === 'win32') {
      const targetDir = opts.appPath || appPath || resolveAppTarget({ platform: targetPlatform, execPath });
      if (!targetDir) return { ok: false, code: 'NO_TARGET', error: '无法确定要替换的应用位置。', filePath };
      const stagingDir = path.join(workDir, 'staging');
      const ps1Path = path.join(workDir, 'install.ps1');
      const cmdPath = path.join(workDir, 'install.cmd');
      await fsp.writeFile(ps1Path, buildWindowsInstallScript({
        pid,
        archivePath: filePath,
        targetDir,
        stagingDir,
        exeName: opts.exeName || 'PhotoStudio.exe'
      }), 'utf8');
      await fsp.writeFile(cmdPath, buildWindowsCmdWrapper(ps1Path), 'utf8');
      return {
        ok: true,
        staged: false,
        prepared: true,
        platform: 'win32',
        arch: targetArch,
        helperPath: cmdPath,
        ps1Path,
        targetDir,
        archivePath: filePath,
        stagingDir,
        workDir,
        version
      };
    }
    return { ok: false, code: 'UNSUPPORTED', error: `不支持的平台：${targetPlatform}` };
  }

  function waitForChildSpawn(child, timeoutMs = 1500) {
    if (!child || typeof child.once !== 'function') return Promise.resolve({ ok: true });
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (typeof child.off === 'function') {
          child.off('spawn', onSpawn);
          child.off('error', onError);
        } else if (typeof child.removeListener === 'function') {
          child.removeListener('spawn', onSpawn);
          child.removeListener('error', onError);
        }
        resolve(result);
      };
      const onSpawn = () => finish({ ok: true });
      const onError = (err) => finish({ ok: false, error: err });
      timer = setTimeout(() => finish({
        ok: false,
        error: Object.assign(new Error('等待安装助手启动超时。'), { code: 'ETIMEDOUT' })
      }), timeoutMs);
      child.once('spawn', onSpawn);
      child.once('error', onError);
    });
  }

  function install() {
    if (activeInstall) return activeInstall;
    if (state.status === 'installing') {
      return Promise.resolve({ ok: false, status: 'installing', error: '安装助手已启动，请等待应用退出。' });
    }
    activeInstall = runInstall().finally(() => { activeInstall = null; });
    return activeInstall;
  }

  async function runInstall() {
    let prep;
    try {
      prep = await prepareInstall();
    } catch (err) {
      return fail(
        'error',
        '准备安装失败：' + (err && err.message ? err.message : String(err)),
        'PREPARE_FAILED',
        Boolean(state.auto)
      );
    }
    if (!prep.ok) {
      if (state.status === 'error') return prep;
      const failed = fail('error', prep.error || '准备安装失败。', prep.code || 'PREPARE_FAILED', Boolean(state.auto));
      return Object.assign({}, prep, failed);
    }
    if (prep.devMode) {
      state.status = 'dev-mode';
      emit('dev-mode', { message: prep.message, filePath: prep.filePath, auto: Boolean(state.auto) });
      return prep;
    }
    state.status = 'installing';
    state.error = null;
    emit('installing', { platform: prep.platform, willRestart: true, auto: Boolean(state.auto) });
    let child;
    try {
      if (prep.platform === 'win32') {
        child = spawnImpl('cmd.exe', ['/c', prep.helperPath], { detached: true, stdio: 'ignore', windowsHide: true });
      } else {
        child = spawnImpl('/bin/bash', [prep.helperPath], { detached: true, stdio: 'ignore' });
      }
    } catch (err) {
      return fail('error', '无法启动安装助手：' + (err && err.message ? err.message : String(err)), 'HELPER_FAILED', Boolean(state.auto));
    }
    const spawned = await waitForChildSpawn(child, spawnWait);
    if (!spawned.ok) {
      return fail('error', '无法启动安装助手：' + (spawned.error && spawned.error.message ? spawned.error.message : String(spawned.error)), 'HELPER_FAILED', Boolean(state.auto));
    }
    if (child && typeof child.on === 'function') {
      child.on('error', () => { /* late helper error must not crash the running app */ });
    }
    if (child && typeof child.unref === 'function') child.unref();
    return Object.assign({ ok: true, installing: true, willRestart: true }, prep);
  }

  const api = Object.assign(emitter, {
    check,
    download,
    install,
    prepareInstall,
    skipVersion,
    getState: snapshot,
    getDownloaded: () => (state.downloaded ? Object.assign({}, state.downloaded) : null),
    isSkipped: (version) => Boolean(version) && state.skippedVersion === String(version).replace(/^v/i, ''),
    get platform() { return platform; },
    get arch() { return arch; },
    get isPackaged() { return isPackaged; }
  });
  return api;
}

module.exports = {
  REPO,
  DEFAULT_API_BASE,
  CHECKSUMS_NAME,
  DEFAULT_RETRY_ATTEMPTS,
  DEFAULT_RETRY_BASE_DELAY_MS,
  parseSemver,
  compareSemver,
  isNewerVersion,
  selectAsset,
  findChecksumAsset,
  parseChecksums,
  sha256File,
  verifyFile,
  isTlsError,
  isOfflineError,
  isRetryableNetworkError,
  classifyNetworkError,
  withRetries,
  validateRequestUrl,
  isLoopbackHost,
  createElectronRequestFetch,
  resolveAppTarget,
  buildMacInstallScript,
  buildWindowsInstallScript,
  buildWindowsCmdWrapper,
  shouldAutoDownloadUpdate,
  createUpdater
};
