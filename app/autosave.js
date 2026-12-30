'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');

const SCHEMA_VERSION = 1;
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_MAX_BYTES = 256 * 1024 * 1024;
const MAX_DOCS = 20;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function autosaveDir(userDataDir) {
  if (!userDataDir || typeof userDataDir !== 'string') throw new Error('缺少用户数据目录。');
  return path.join(path.resolve(userDataDir), 'autosave');
}

function sessionPath(userDataDir) {
  return path.join(autosaveDir(userDataDir), 'session.json');
}

function corruptPath(userDataDir) {
  return path.join(autosaveDir(userDataDir), 'session.corrupt.json');
}

function normalizeDoc(raw, index) {
  if (!isPlainObject(raw)) throw new Error('第 ' + (index + 1) + ' 个恢复文档格式无效。');
  if (typeof raw.name !== 'string' || !raw.name.trim()) throw new Error('第 ' + (index + 1) + ' 个恢复文档缺少名称。');
  if (!isPlainObject(raw.project)) throw new Error('第 ' + (index + 1) + ' 个恢复文档缺少项目数据。');
  const project = raw.project;
  if (project.format !== 'pstudio' || !Array.isArray(project.layers)) throw new Error('第 ' + (index + 1) + ' 个恢复文档不是有效的 .pstudio 项目。');
  const width = Math.round(Number(project.width));
  const height = Math.round(Number(project.height));
  if (!(width > 0 && width <= 8000 && height > 0 && height <= 8000)) throw new Error('第 ' + (index + 1) + ' 个恢复文档尺寸无效。');
  return {
    name: raw.name.trim().slice(0, 160),
    file_path: typeof raw.file_path === 'string' && raw.file_path ? raw.file_path.slice(0, 4096) : null,
    dirty: raw.dirty !== false,
    project
  };
}

function normalizeSession(input, options = {}) {
  if (!isPlainObject(input)) throw new Error('自动暂存内容无效。');
  if (input.schema_version != null && Number(input.schema_version) !== SCHEMA_VERSION) throw new Error('自动暂存版本不受支持。');
  const docs = Array.isArray(input.docs) ? input.docs : [];
  if (!docs.length) throw new Error('自动暂存没有可恢复文档。');
  if (docs.length > MAX_DOCS) throw new Error('自动暂存文档数量超过上限。');
  const now = new Date(options.now == null ? Date.now() : options.now);
  const savedAt = new Date(input.saved_at || now.toISOString());
  if (!Number.isFinite(savedAt.getTime())) throw new Error('自动暂存时间无效。');
  const activeIndex = Number.isInteger(Number(input.active_index)) ? Number(input.active_index) : 0;
  return {
    schema_version: SCHEMA_VERSION,
    saved_at: savedAt.toISOString(),
    app_version: typeof input.app_version === 'string' ? input.app_version.slice(0, 80) : null,
    active_index: Math.max(0, Math.min(docs.length - 1, activeIndex)),
    docs: docs.map((doc, index) => normalizeDoc(doc, index))
  };
}

async function ensureSafeDirectory(dir) {
  let stat = null;
  try {
    stat = await fsp.lstat(dir);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  if (stat) {
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('自动暂存目录不是安全目录。');
    return;
  }
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  stat = await fsp.lstat(dir);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('自动暂存目录不是安全目录。');
}

async function ensureSafeTarget(target) {
  let stat = null;
  try {
    stat = await fsp.lstat(target);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  if (stat && (stat.isSymbolicLink() || !stat.isFile())) throw new Error('自动暂存文件不是普通文件。');
}

async function quarantineCorrupt(userDataDir) {
  const target = sessionPath(userDataDir);
  const quarantined = corruptPath(userDataDir);
  try {
    const old = await fsp.lstat(quarantined);
    if (old.isSymbolicLink() || !old.isFile()) throw new Error('自动暂存隔离目标不是普通文件。');
    await fsp.unlink(quarantined);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  await fsp.rename(target, quarantined);
  return quarantined;
}

async function writeSession(userDataDir, input, options = {}) {
  const dir = autosaveDir(userDataDir);
  await ensureSafeDirectory(dir);
  const target = sessionPath(userDataDir);
  await ensureSafeTarget(target);
  const now = options.now == null ? Date.now() : options.now;
  const session = normalizeSession(Object.assign({}, input, {
    schema_version: SCHEMA_VERSION,
    saved_at: new Date(now).toISOString()
  }), { now });
  const text = JSON.stringify(session);
  const bytes = Buffer.byteLength(text, 'utf8');
  const maxBytes = Number.isFinite(Number(options.maxBytes)) ? Number(options.maxBytes) : DEFAULT_MAX_BYTES;
  if (bytes > maxBytes) {
    const err = new Error('自动暂存超过大小上限（' + bytes + ' > ' + maxBytes + ' 字节）。');
    err.code = 'AUTOSAVE_TOO_LARGE';
    throw err;
  }
  const tmp = target + '.' + process.pid + '.' + now + '.' + Math.random().toString(16).slice(2) + '.tmp';
  try {
    await fsp.writeFile(tmp, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await fsp.rename(tmp, target);
    try { await fsp.chmod(target, 0o600); } catch (_) { /* Windows may ignore POSIX modes. */ }
  } catch (err) {
    try { await fsp.unlink(tmp); } catch (_) { /* Best effort. */ }
    throw err;
  }
  return { ok: true, path: target, bytes, saved_at: session.saved_at, docs: session.docs.length };
}

async function readSession(userDataDir, options = {}) {
  const dir = autosaveDir(userDataDir);
  let dirStat = null;
  try {
    dirStat = await fsp.lstat(dir);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
    return { ok: true, session: null, reason: 'missing' };
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return { ok: false, session: null, error: 'AUTOSAVE_UNSAFE_PATH' };
  const target = sessionPath(userDataDir);
  let stat = null;
  try {
    stat = await fsp.lstat(target);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
    return { ok: true, session: null, reason: 'missing' };
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return { ok: false, session: null, error: 'AUTOSAVE_UNSAFE_PATH' };
  const maxBytes = Number.isFinite(Number(options.maxBytes)) ? Number(options.maxBytes) : DEFAULT_MAX_BYTES;
  if (stat.size > maxBytes) {
    let quarantined = false;
    try { await quarantineCorrupt(userDataDir); quarantined = true; } catch (_) { /* Preserve the original on quarantine failure. */ }
    return {
      ok: false,
      session: null,
      error: 'AUTOSAVE_TOO_LARGE',
      corrupt: true,
      quarantined,
      detail: '自动暂存超过大小上限（' + stat.size + ' > ' + maxBytes + ' 字节）。'
    };
  }
  let text;
  try {
    text = await fsp.readFile(target, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, session: null, reason: 'missing' };
    throw err;
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (_) {
    try { await quarantineCorrupt(userDataDir); } catch (_) { /* Preserve the original on quarantine failure. */ }
    return { ok: false, session: null, error: 'AUTOSAVE_CORRUPT', corrupt: true };
  }
  let session;
  try {
    session = normalizeSession(raw, options);
  } catch (err) {
    try { await quarantineCorrupt(userDataDir); } catch (_) { /* Preserve the original on quarantine failure. */ }
    return { ok: false, session: null, error: 'AUTOSAVE_INVALID', corrupt: true, detail: err.message };
  }
  const now = options.now == null ? Date.now() : Number(options.now);
  const ttlMs = Number.isFinite(Number(options.ttlMs)) ? Number(options.ttlMs) : DEFAULT_TTL_MS;
  const age = now - Date.parse(session.saved_at);
  if (!Number.isFinite(age) || age > ttlMs) {
    await clearSession(userDataDir);
    return { ok: true, session: null, reason: 'expired' };
  }
  return { ok: true, session, reason: 'ok' };
}

async function clearSession(userDataDir) {
  const dir = autosaveDir(userDataDir);
  let dirStat = null;
  try {
    dirStat = await fsp.lstat(dir);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
    return { ok: true, cleared: false };
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return { ok: false, error: 'AUTOSAVE_UNSAFE_PATH' };
  const target = sessionPath(userDataDir);
  let stat = null;
  try {
    stat = await fsp.lstat(target);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
    return { ok: true, cleared: false };
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return { ok: false, error: 'AUTOSAVE_UNSAFE_PATH' };
  await fsp.unlink(target);
  return { ok: true, cleared: true };
}

module.exports = {
  SCHEMA_VERSION,
  DEFAULT_TTL_MS,
  DEFAULT_MAX_BYTES,
  MAX_DOCS,
  autosaveDir,
  sessionPath,
  corruptPath,
  normalizeSession,
  writeSession,
  readSession,
  clearSession
};
