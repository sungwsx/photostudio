'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const VALID_PERMISSION_MODES = new Set(['draft', 'approval', 'controlled', 'paused']);
const VALID_TASK_CONTROLS = new Set(['pause', 'resume', 'cancel', 'retry']);
const TASK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const OWNER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const COMMAND_ID_RE = /^control_[a-z0-9]+_[a-f0-9]{10}$/;
const CONTROL_TTL_MS = 10 * 60 * 1000;
const CONTROL_CLOCK_SKEW_MS = 30 * 1000;
const PERMISSION_POLICY = {
  draft: '可编辑画布和生成新文件；禁止覆盖原文件或已有目标。',
  approval: '保存、导出、覆盖、批量写入需先调用 photo_approve_action 获取 approval_token。',
  controlled: '仅允许写入 roots 指定目录。',
  paused: '暂停 MCP 文件写入与编辑工具，仅保留状态/恢复工具。'
};

function resolveUserDataDir(app) {
  if (process.env.PHOTOSTUDIO_USER_DATA_DIR) return path.resolve(process.env.PHOTOSTUDIO_USER_DATA_DIR);
  if (app && typeof app.getPath === 'function') {
    try {
      const value = app.getPath('userData');
      if (value) return path.resolve(value);
    } catch (_) { /* fall through to the platform default */ }
  }
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'PhotoStudio');
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'PhotoStudio');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'PhotoStudio');
}

function writeJsonAtomic(target, value) {
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temporary = target + '.tmp-' + process.pid + '-' + crypto.randomBytes(6).toString('hex');
  const data = JSON.stringify(value, null, 2) + '\n';
  try {
    fs.writeFileSync(temporary, data, { encoding: 'utf8', mode: 0o600 });
    try {
      fs.renameSync(temporary, target);
    } catch (error) {
      if (!['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(error && error.code)) throw error;
      fs.rmSync(target, { force: true });
      fs.renameSync(temporary, target);
    }
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch (_) { /* best effort */ }
    throw error;
  }
}

function readJson(filePath) {
  let fd = null;
  try {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
    fd = fs.openSync(filePath, flags);
    const opened = fs.fstatSync(fd);
    const linked = fs.lstatSync(filePath);
    if (!opened.isFile() || !linked.isFile() || linked.isSymbolicLink() || opened.nlink !== 1 || linked.nlink !== 1) return null;
    if (opened.dev !== linked.dev || opened.ino !== linked.ino) return null;
    return JSON.parse(fs.readFileSync(fd, 'utf8'));
  } catch (error) {
    return null;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch (_) { /* best effort */ }
    }
  }
}

function normalizeTaskId(value) {
  const id = String(value == null ? '' : value).trim();
  if (!TASK_ID_RE.test(id)) throw new Error('无效的 task_id。');
  return id;
}

  function normalizeOwnerId(value) {
    const owner = String(value == null ? '' : value).trim();
    if (!OWNER_ID_RE.test(owner)) throw new Error('无效的 owner_id。');
    return owner;
  }

function normalizePermissionRoot(value) {
  let root = String(value == null ? '' : value).trim();
  if (!root || root.length > 4096) throw new Error('授权目录路径无效。');
  if (root === '~') root = os.homedir();
  else if (root.startsWith('~/') || root.startsWith('~\\')) root = path.join(os.homedir(), root.slice(2));
  if (!path.isAbsolute(root)) throw new Error('授权目录必须是绝对路径或以 ~ 开头：' + root);
  return path.resolve(root);
}

function normalizePermission(input) {
  const source = input;
  if (!source || typeof source !== 'object' || Array.isArray(source)
      || (Object.getPrototypeOf(source) !== Object.prototype && Object.getPrototypeOf(source) !== null)) {
    throw new Error('权限状态必须是普通对象。');
  }
  if (typeof source.mode !== 'string' || !source.mode.trim()) throw new Error('权限状态缺少 mode。');
  const mode = source.mode.trim().toLowerCase();
  if (!VALID_PERMISSION_MODES.has(mode)) throw new Error('mode 只能是 draft / approval / controlled / paused。');
  if (!Array.isArray(source.roots)) throw new Error('权限状态缺少 roots 数组。');
  if (typeof source.paused !== 'boolean') throw new Error('权限状态缺少 paused 布尔值。');
  if (source.paused !== (mode === 'paused')) throw new Error('权限状态的 paused 与 mode 不一致。');
  if (typeof source.updated_at !== 'string' || !source.updated_at.trim()
      || !Number.isFinite(Date.parse(source.updated_at))) throw new Error('权限状态缺少有效的 updated_at。');
  const roots = Array.from(new Set(source.roots.map((root) => String(root == null ? '' : root).trim()).filter(Boolean).map(normalizePermissionRoot))).slice(0, 50);
  return {
    mode,
    paused: source.paused,
    roots,
    updated_at: source.updated_at
  };
}

function normalizePermissionInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)) {
    throw new Error('权限配置必须是普通对象。');
  }
  const mode = typeof input.mode === 'string' ? input.mode.trim().toLowerCase() : '';
  return normalizePermission({
    mode,
    roots: Array.isArray(input.roots) ? input.roots : [],
    paused: typeof input.paused === 'boolean' ? input.paused : mode === 'paused',
    updated_at: typeof input.updated_at === 'string' && input.updated_at.trim()
      ? input.updated_at
      : new Date().toISOString()
  });
}

function createRuntimeState(app, options = {}) {
  const userDataDir = options.userDataDir ? path.resolve(options.userDataDir) : resolveUserDataDir(app);
  const rootDir = path.join(userDataDir, 'runtime-state');
  const tasksDir = path.join(rootDir, 'tasks');
  const controlsDir = path.join(rootDir, 'controls');
  const permissionPath = path.join(rootDir, 'permission.json');

  function ensureRoot() {
    fs.mkdirSync(rootDir, { recursive: true, mode: 0o700 });
  }

  function writeTask(snapshot) {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw new Error('任务快照必须是对象。');
    const taskId = normalizeTaskId(snapshot.task_id || snapshot.id);
    const value = JSON.parse(JSON.stringify(Object.assign({}, snapshot, { task_id: taskId })));
    ensureRoot();
    const target = path.join(tasksDir, taskId + '.json');
    writeJsonAtomic(target, value);
    return { path: target, task: value };
  }

  function listTasks(limit = 50) {
    let names = [];
    try { names = fs.readdirSync(tasksDir).filter((name) => name.endsWith('.json')); } catch (_) { return []; }
    const tasks = [];
    for (const name of names) {
      const value = readJson(path.join(tasksDir, name));
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      if (!TASK_ID_RE.test(String(value.task_id || ''))) continue;
      tasks.push(value);
    }
    tasks.sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')));
    return tasks.slice(0, Math.max(1, Math.min(200, Math.round(Number(limit) || 50))));
  }

  function getTask(taskId) {
    let id;
    try { id = normalizeTaskId(taskId); } catch (_) { return null; }
    const value = readJson(path.join(tasksDir, id + '.json'));
    if (!value || value.task_id !== id) return null;
    return value;
  }

  function writeControl(taskId, action, payload, options) {
    const id = normalizeTaskId(taskId);
    const normalizedAction = String(action || '').toLowerCase();
    if (!VALID_TASK_CONTROLS.has(normalizedAction)) throw new Error('action 只能是 pause / resume / cancel / retry。');
    const opts = options && typeof options === 'object' ? options : {};
    const ownerId = normalizeOwnerId(opts.owner_id);
    const ttl = opts.ttl_ms == null ? CONTROL_TTL_MS : Math.max(-1000, Math.min(CONTROL_TTL_MS, Number(opts.ttl_ms) || 0));
    const now = Date.now();
    const command = {
      command_id: 'control_' + Date.now().toString(36) + '_' + crypto.randomBytes(5).toString('hex'),
      task_id: id,
      action: normalizedAction,
      payload: payload && typeof payload === 'object' && !Array.isArray(payload) ? JSON.parse(JSON.stringify(payload)) : {},
      owner_id: ownerId,
      created_at: new Date(now).toISOString(),
      expires_at: new Date(now + ttl).toISOString()
    };
    ensureRoot();
    const target = path.join(controlsDir, command.command_id + '.json');
    writeJsonAtomic(target, command);
    return Object.assign({ file: path.basename(target), path: target }, command);
  }

  function listControls() {
    let names = [];
    try { names = fs.readdirSync(controlsDir).filter((name) => /^control_[a-z0-9]+_[a-f0-9]{10}\.json$/.test(name)); } catch (_) { return []; }
    const commands = [];
    for (const name of names) {
      const value = readJson(path.join(controlsDir, name));
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      if (!VALID_TASK_CONTROLS.has(String(value.action || ''))) continue;
      const commandId = name.slice(0, -'.json'.length);
      if (!COMMAND_ID_RE.test(commandId) || value.command_id !== commandId) continue;
      if (!OWNER_ID_RE.test(String(value.owner_id || ''))) continue;
      try { normalizeTaskId(value.task_id); } catch (_) { continue; }
      const createdAt = Date.parse(String(value.created_at || ''));
      const expiresAt = Date.parse(String(value.expires_at || ''));
      if (!Number.isFinite(createdAt) || !Number.isFinite(expiresAt)) continue;
      const now = Date.now();
      if (createdAt > now + CONTROL_CLOCK_SKEW_MS) continue;
      if (expiresAt < createdAt || expiresAt > now + CONTROL_TTL_MS || expiresAt - createdAt > CONTROL_TTL_MS) continue;
      if (!value.payload || typeof value.payload !== 'object' || Array.isArray(value.payload)) continue;
      commands.push(Object.assign({ file: name, path: path.join(controlsDir, name) }, value));
    }
    commands.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    return commands;
  }

  function removeControl(fileName) {
    const base = path.basename(String(fileName || ''));
    if (!base || base !== String(fileName || '') || !/^control_[a-z0-9]+_[a-f0-9]{10}\.json$/.test(base)) return false;
    try {
      fs.rmSync(path.join(controlsDir, base), { force: true });
      return true;
    } catch (_) {
      return false;
    }
  }

  function getPermission() {
    let permissionStat = null;
    try { permissionStat = fs.lstatSync(permissionPath); }
    catch (err) {
      if (err && err.code === 'ENOENT') return { mode: 'draft', paused: false, roots: [], updated_at: null };
      return { mode: 'paused', paused: true, roots: [], updated_at: 'invalid-permission-state' };
    }
    if (!permissionStat || !permissionStat.isFile() || permissionStat.isSymbolicLink()) {
      return { mode: 'paused', paused: true, roots: [], updated_at: 'invalid-permission-state' };
    }
    const value = readJson(permissionPath);
    if (!value) return { mode: 'paused', paused: true, roots: [], updated_at: 'invalid-permission-state' };
    try { return normalizePermission(value); } catch (_) { return { mode: 'paused', paused: true, roots: [], updated_at: 'invalid-permission-state' }; }
  }

  function setPermission(input) {
    const normalized = normalizePermissionInput(input);
    ensureRoot();
    writeJsonAtomic(permissionPath, normalized);
    return normalized;
  }

  ensureRoot();

  return {
    userDataDir,
    rootDir,
    tasksDir,
    controlsDir,
    permissionPath,
    writeTask,
    listTasks,
    getTask,
    writeControl,
    listControls,
    removeControl,
    getPermission,
    setPermission
  };
}

module.exports = {
  VALID_PERMISSION_MODES,
  VALID_TASK_CONTROLS,
  PERMISSION_POLICY,
  resolveUserDataDir,
  normalizePermissionRoot,
  normalizePermission,
  createRuntimeState,
  writeJsonAtomic
};
