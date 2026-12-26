'use strict';

// PhotoStudio updater — runs in the Electron main process only. The renderer never touches
// the network: it asks main over IPC, and this module talks to GitHub Releases (or a mock
// server in tests) using Node's http/https modules.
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
const { spawn, execFile } = require('node:child_process');

const REPO = 'sungwsx/photostudio';
const DEFAULT_API_BASE = 'https://api.github.com';
const CHECKSUMS_NAME = 'SHA256SUMS.txt';
const MAX_REDIRECTS = 5;
const USER_AGENT = 'PhotoStudio-Updater';
const MAX_JSON_BYTES = 2 * 1024 * 1024;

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

function isOfflineError(err) {
  if (!err) return false;
  const offlineCodes = [
    'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT',
    'EHOSTUNREACH', 'ENETUNREACH', 'ECONNABORTED', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT'
  ];
  if (offlineCodes.includes(err.code)) return true;
  return /socket hang up|network|timed? ?out|timeout|getaddrinfo/i.test(String(err.message || ''));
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
      u = new URL(url);
    } catch (err) {
      reject(new Error('更新地址无效：' + String(url)));
      return;
    }
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopbackHost(u.hostname))) {
      reject(Object.assign(new Error('更新地址必须使用 HTTPS。'), { code: 'EPROTO' }));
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

async function fetchBuffer(url, opts = {}) {
  const maxBytes = opts.maxBytes || MAX_JSON_BYTES;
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

function downloadFile(url, destPath, opts = {}) {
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
    onEvent = null
  } = options;

  const emitter = new EventEmitter();
  const configPath = path.join(configDir, 'updater.json');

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
      downloaded: state.downloaded
        ? { fileName: path.basename(state.downloaded.filePath), bytes: state.downloaded.bytes, sha256: state.downloaded.sha256, version: state.downloaded.version }
        : null
    };
  }

  function fail(status, message, code) {
    state.status = status;
    state.error = message;
    emit(status === 'offline' ? 'offline' : 'error', { status, error: message, code: code || null });
    return { ok: false, status, error: message, code: code || null, currentVersion: state.currentVersion };
  }

  async function check(opts = {}) {
    const manual = opts.manual !== false;
    state.status = 'checking';
    state.error = null;
    emit('checking', { manual });
    const url = `${String(apiBase).replace(/\/+$/, '')}/repos/${repo}/releases/latest`;
    let release;
    try {
      release = await fetchJson(url, { timeoutMs: opts.timeoutMs || 15000 });
    } catch (err) {
      if (isOfflineError(err)) {
        return fail('offline', '无法连接更新服务器，请检查网络连接后重试。', 'OFFLINE');
      }
      if (err && err.statusCode === 404) {
        return fail('error', '找不到 PhotoStudio 的发布信息。', 'NO_RELEASE');
      }
      return fail('error', '检查更新失败：' + (err && err.message ? err.message : String(err)), 'CHECK_FAILED');
    }
    if (Array.isArray(release)) release = release.find((r) => r && !r.draft) || release[0] || null;
    if (!release || typeof release !== 'object') {
      return fail('error', '更新服务器返回了空的发布信息。', 'EMPTY_RELEASE');
    }
    const latestRaw = release.tag_name || release.name || '';
    const latestVersion = String(latestRaw).trim().replace(/^v/i, '');
    if (!parseSemver(latestVersion)) {
      return fail('error', `无法识别最新版本号：${latestRaw || '(空)'}`, 'BAD_VERSION');
    }
    state.latestVersion = latestVersion;
    state.releaseNotes = typeof release.body === 'string' ? release.body : '';
    state.releaseUrl = release.html_url || '';
    state.publishedAt = release.published_at || null;
    state.lastCheckedAt = Date.now();
    state.asset = null;
    state.checksumAsset = null;
    state.checksumAvailable = false;
    state.canInstall = false;
    state.progress = null;
    state.downloaded = null;
    if (!isNewerVersion(latestVersion, state.currentVersion)) {
      state.status = 'up-to-date';
      emit('up-to-date', { currentVersion: state.currentVersion, latestVersion });
      return { ok: true, status: 'up-to-date', currentVersion: state.currentVersion, latestVersion };
    }
    if (!manual && state.skippedVersion === latestVersion) {
      state.status = 'skipped';
      emit('skipped', { latestVersion });
      return { ok: true, status: 'skipped', currentVersion: state.currentVersion, latestVersion };
    }
    const asset = selectAsset(release, { platform, arch });
    if (!asset) {
      return fail('unsupported', `当前平台（${platform}/${arch}）没有可用的更新包。`, 'NO_ASSET');
    }
    const checksumAsset = findChecksumAsset(release);
    state.asset = asset;
    state.checksumAsset = checksumAsset;
    state.checksumAvailable = Boolean(checksumAsset);
    state.canInstall = Boolean(checksumAsset && asset.installable);
    state.status = 'update-available';
    const payload = {
      currentVersion: state.currentVersion,
      latestVersion,
      releaseNotes: state.releaseNotes,
      releaseUrl: state.releaseUrl,
      publishedAt: state.publishedAt,
      asset: publicAsset(asset),
      checksumAvailable: state.checksumAvailable,
      canInstall: state.canInstall,
      devMode: state.devMode,
      platform: state.platform,
      arch: state.arch,
      autoOpenDialog: state.autoOpenDialog
    };
    emit('update-available', Object.assign({ manual }, payload));
    return Object.assign({ ok: true, status: 'update-available' }, payload);
  }

  async function download() {
    if (!state.asset || !state.checksumAsset) {
      return fail('error', '没有可下载的更新。请先检查更新。', 'NOTHING_TO_DOWNLOAD');
    }
    if (state.status === 'downloading') {
      return { ok: false, status: 'downloading', error: '正在下载中。' };
    }
    state.status = 'downloading';
    state.error = null;
    state.progress = { received: 0, total: state.asset.size || 0, percent: 0 };
    emit('downloading', { asset: publicAsset(state.asset) });
    let expected;
    try {
      const sumsText = await fetchText(state.checksumAsset.browser_download_url, { timeoutMs: 15000 });
      const sums = parseChecksums(sumsText);
      expected = sums.get(state.asset.name);
      if (!expected) {
        return fail('error', `${CHECKSUMS_NAME} 中没有 ${state.asset.name} 的校验值，已拒绝下载。`, 'CHECKSUM_MISSING');
      }
    } catch (err) {
      if (isOfflineError(err)) return fail('offline', '无法连接更新服务器，请检查网络连接后重试。', 'OFFLINE');
      return fail('error', '获取校验文件失败：' + (err && err.message ? err.message : String(err)), 'CHECKSUM_FETCH_FAILED');
    }
    let workDir;
    try {
      workDir = await fsp.mkdtemp(path.join(tempRoot, `photostudio-update-${state.latestVersion}-`));
    } catch (err) {
      return fail('error', '无法创建临时目录：' + (err && err.message ? err.message : String(err)), 'TEMP_DIR_FAILED');
    }
    const destPath = path.join(workDir, state.asset.name);
    try {
      await downloadFile(state.asset.browser_download_url, destPath, {
        onProgress: (p) => {
          state.progress = p;
          emit('progress', p);
        }
      });
    } catch (err) {
      if (isOfflineError(err)) return fail('offline', '下载中断：无法连接更新服务器，请检查网络后重试。', 'OFFLINE');
      return fail('error', '下载更新包失败：' + (err && err.message ? err.message : String(err)), 'DOWNLOAD_FAILED');
    }
    const actual = await sha256File(destPath).catch(() => null);
    if (!actual || actual !== expected) {
      try { await fsp.rm(workDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
      state.progress = null;
      state.status = 'checksum-failed';
      state.error = '更新包校验失败（SHA256 不匹配），已拒绝安装。';
      emit('checksum-failed', { expected, actual, error: state.error });
      return { ok: false, status: 'checksum-failed', code: 'CHECKSUM_MISMATCH', error: state.error, expected, actual };
    }
    const stat = await fsp.stat(destPath);
    state.downloaded = {
      filePath: destPath,
      bytes: stat.size,
      sha256: actual,
      asset: state.asset,
      version: state.latestVersion,
      workDir
    };
    state.status = 'downloaded';
    state.progress = { received: stat.size, total: stat.size, percent: 100 };
    const payload = {
      filePath: destPath,
      fileName: state.asset.name,
      bytes: stat.size,
      sha256: actual,
      version: state.latestVersion,
      installable: Boolean(state.asset.installable)
    };
    emit('downloaded', payload);
    return Object.assign({ ok: true, status: 'downloaded' }, payload);
  }

  function skipVersion(version) {
    const v = String(version || state.latestVersion || '').trim().replace(/^v/i, '');
    if (!v) return { ok: false, error: '没有可跳过的版本。' };
    writeConfig({ skippedVersion: v });
    state.skippedVersion = v;
    emit('skipped', { latestVersion: v });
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
      emit('error', { status: 'error', error: message, code: verification.actual == null ? 'MISSING_FILE' : 'CHECKSUM_MISMATCH' });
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
      const extracted = await extractZip(filePath, stageDir);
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

  async function install() {
    const prep = await prepareInstall();
    if (!prep.ok) return prep;
    if (prep.devMode) {
      state.status = 'dev-mode';
      emit('dev-mode', { message: prep.message, filePath: prep.filePath });
      return prep;
    }
    state.status = 'installing';
    state.error = null;
    emit('installing', { platform: prep.platform, willRestart: true });
    let child;
    try {
      if (prep.platform === 'win32') {
        child = spawnImpl('cmd.exe', ['/c', prep.helperPath], { detached: true, stdio: 'ignore', windowsHide: true });
      } else {
        child = spawnImpl('/bin/bash', [prep.helperPath], { detached: true, stdio: 'ignore' });
      }
      if (child && typeof child.on === 'function') {
        child.on('error', () => { /* helper failed to start; the app keeps running */ });
      }
      if (child && typeof child.unref === 'function') child.unref();
    } catch (err) {
      return fail('error', '无法启动安装助手：' + (err && err.message ? err.message : String(err)), 'HELPER_FAILED');
    }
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
  parseSemver,
  compareSemver,
  isNewerVersion,
  selectAsset,
  findChecksumAsset,
  parseChecksums,
  sha256File,
  verifyFile,
  isOfflineError,
  isLoopbackHost,
  resolveAppTarget,
  buildMacInstallScript,
  buildWindowsInstallScript,
  buildWindowsCmdWrapper,
  createUpdater
};
