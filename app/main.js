'use strict';

// Some shells and launchers export ELECTRON_RUN_AS_NODE=1 globally. The Electron binary then
// starts as plain Node instead of as an app, so `electron . --screenshot out.png` would fail
// before any of our code runs. Relaunch ourselves once with that variable removed and pass
// through the child's exit code (works whether Electron was started via the npm shim or directly).
if (process.env.ELECTRON_RUN_AS_NODE === '1' && !process.env.PHOTOSTUDIO_RELAUNCHED) {
  const { spawn } = require('node:child_process');
  const env = Object.assign({}, process.env, { PHOTOSTUDIO_RELAUNCHED: '1' });
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(process.execPath, process.argv.slice(1), { stdio: 'inherit', env });
  const forward = (signal) => { try { child.kill(signal); } catch (_) { /* already gone */ } };
  ['SIGINT', 'SIGTERM', 'SIGHUP'].forEach((sig) => process.on(sig, () => forward(sig)));
  child.on('error', () => process.exit(1));
  child.on('close', (code, signal) => process.exit(code == null ? (signal ? 1 : 0) : code));
  return;
}

const { app, BrowserWindow, ipcMain, dialog, Menu, nativeTheme, session, screen, shell, net } = require('electron');
const { registerAiHarness } = require('./ai-harness');
const { createUpdater, createElectronRequestFetch, shouldAutoDownloadUpdate } = require('./updater');
const RuntimeState = require('./runtime-state');
const Filters = require('./filters.js');
const Autosave = require('./autosave');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const fsp = require('node:fs/promises');

function parseArgs(argv) {
  const out = { screenshot: null, width: 1440, height: 900, sizeGiven: false, selftest: false, mcp: false, mcpHttp: false, mcpPort: 3845, batch: null, inDir: null, outDir: null, batchFormat: null, nameTemplate: null, watch: null };
  const takeSize = (value) => {
    const m = String(value || '').match(/^(\d+)\s*[xX,]\s*(\d+)$/);
    if (!m) return;
    out.width = Math.max(800, Math.min(3840, parseInt(m[1], 10)));
    out.height = Math.max(500, Math.min(2400, parseInt(m[2], 10)));
    out.sizeGiven = true;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--screenshot') {
      out.screenshot = argv[i + 1] || 'screenshot.png';
      i++;
    } else if (a.startsWith('--screenshot=')) {
      out.screenshot = a.slice('--screenshot='.length) || 'screenshot.png';
    } else if (a === '--size' || a === '--window-size') {
      takeSize(argv[i + 1]);
      i++;
    } else if (a.startsWith('--size=')) {
      takeSize(a.slice('--size='.length));
    } else if (a.startsWith('--window-size=')) {
      takeSize(a.slice('--window-size='.length));
    } else if (a === '--selftest') {
      out.selftest = true;
    } else if (a === '--mcp') {
      out.mcp = true;
    } else if (a === '--mcp-http') {
      out.mcpHttp = true;
    } else if (a === '--mcp-port') {
      out.mcpPort = Math.max(0, Math.min(65535, parseInt(argv[i + 1], 10) || 0)); i++;
    } else if (a.startsWith('--mcp-port=')) {
      out.mcpPort = Math.max(0, Math.min(65535, parseInt(a.slice('--mcp-port='.length), 10) || 0));
    } else if (a === '--batch') {
      out.batch = argv[i + 1] || null; i++;
    } else if (a.startsWith('--batch=')) {
      out.batch = a.slice('--batch='.length) || null;
    } else if (a === '--watch') {
      out.watch = argv[i + 1] || null; i++;
    } else if (a.startsWith('--watch=')) {
      out.watch = a.slice('--watch='.length) || null;
    } else if (a === '--recipe') {
      out.batch = argv[i + 1] || null; i++;
    } else if (a === '--in') {
      out.inDir = argv[i + 1] || null; i++;
    } else if (a.startsWith('--in=')) {
      out.inDir = a.slice('--in='.length) || null;
    } else if (a === '--out') {
      out.outDir = argv[i + 1] || null; i++;
    } else if (a.startsWith('--out=')) {
      out.outDir = a.slice('--out='.length) || null;
    } else if (a === '--format') {
      out.batchFormat = argv[i + 1] || null; i++;
    } else if (a.startsWith('--format=')) {
      out.batchFormat = a.slice('--format='.length) || null;
    } else if (a === '--name-template') {
      out.nameTemplate = argv[i + 1] || null; i++;
    } else if (a.startsWith('--name-template=')) {
      out.nameTemplate = a.slice('--name-template='.length) || null;
    }
  }
  if (process.env.PHOTOSTUDIO_SIZE) takeSize(process.env.PHOTOSTUDIO_SIZE);
  return out;
}

const args = parseArgs(process.argv.slice(1));
const isScreenshot = Boolean(args.screenshot);
const isSelfTest = args.selftest;
const isMcp = Boolean(args.mcp);
const isMcpHttp = Boolean(args.mcpHttp);
const isBatch = Boolean(args.batch);
const isWatch = Boolean(args.watch);
const windowDirtyState = new Map();
let quitRequested = false;
let programmaticQuit = false;

function autosaveEnabled() {
  return process.env.PHOTOSTUDIO_DISABLE_AUTOSAVE !== '1' &&
    !isScreenshot && !isSelfTest && !isMcp && !isMcpHttp && !isBatch && !isWatch;
}

function closePromptEnabled() {
  if (!autosaveEnabled()) return false;
  if (process.env.PHOTOSTUDIO_TEST_CLOSE_PROMPT === '1') return true;
  if (process.env.PHOTOSTUDIO_DISABLE_CLOSE_PROMPT === '1') return false;
  // Existing E2E suites isolate userData and close the app after edits; keep
  // their teardown non-blocking unless a test explicitly opts in.
  if (process.env.PHOTOSTUDIO_USER_DATA_DIR) return false;
  return true;
}

function processExists(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return !(err && err.code === 'ESRCH');
  }
}

async function flushRendererAutosave(win) {
  if (!win || win.isDestroyed()) return { ok: false, error: 'WINDOW_DESTROYED' };
  try {
    const outcome = await win.webContents.executeJavaScript(
      'window.PhotoStudioAutosave && window.PhotoStudioAutosave.flush ? window.PhotoStudioAutosave.flush() : Promise.resolve({ ok: false, error: "AUTOSAVE_UNAVAILABLE" })',
      true
    );
    return outcome || { ok: false, error: 'AUTOSAVE_NO_RESULT' };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
}

// Tests can isolate updater settings / localStorage by pointing userData elsewhere.
if (process.env.PHOTOSTUDIO_USER_DATA_DIR) {
  try { app.setPath('userData', process.env.PHOTOSTUDIO_USER_DATA_DIR); } catch (_) { /* ignore */ }
}
const autosaveSingleInstance = autosaveEnabled() ? app.requestSingleInstanceLock() : true;
if (!autosaveSingleInstance) app.quit();

if (isScreenshot) {
  // Keep the captured window at 1x so the PNG matches the requested content size.
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
}
// A window that is covered or unfocused should keep painting for --screenshot.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

let mainWindow = null;
let aiHarness = null;
let updater = null;
let captureStarted = false;
const runtimeIssues = { console: [], network: [] };

// ---- Imported .cube LUT library (stored under userData/luts, never bundled) ----
const MAX_LUT_LIBRARY = 64;
const MAX_LUT_LIBRARY_BYTES = 128 * 1024 * 1024;
function lutsDir() { return path.join(app.getPath('userData'), 'luts'); }
function lutsDirUnsafeError() { return new Error('LUT 库目录不是普通目录（拒绝符号链接）。'); }
function checkLutsDirStat(st) {
  if (st && (st.isSymbolicLink() || !st.isDirectory())) throw lutsDirUnsafeError();
}
function lutsDirReadySync() {
  const dir = lutsDir();
  let st = null;
  try { st = fs.lstatSync(dir); } catch (_) { st = null; }
  if (st) { checkLutsDirStat(st); return dir; }
  fs.mkdirSync(dir, { recursive: true });
  checkLutsDirStat(fs.lstatSync(dir));
  return dir;
}
async function lutsDirReady() {
  const dir = lutsDir();
  let st = null;
  try { st = await fsp.lstat(dir); } catch (_) { st = null; }
  if (st) { checkLutsDirStat(st); return dir; }
  await fsp.mkdir(dir, { recursive: true });
  checkLutsDirStat(await fsp.lstat(dir));
  return dir;
}
// For operations that must not create the library: returns the dir when it exists and is a real
// directory, null when it is missing, and throws when it is a symlink or not a directory.
async function lutsDirExisting() {
  const dir = lutsDir();
  let st = null;
  try { st = await fsp.lstat(dir); } catch (_) { st = null; }
  if (!st) return null;
  checkLutsDirStat(st);
  return dir;
}
function lutMetaPath() { return path.join(lutsDir(), 'index.json'); }
function lutMetaUnsafe() {
  let st = null;
  try { st = fs.lstatSync(lutMetaPath()); } catch (_) { return false; }
  return st.isSymbolicLink() || !st.isFile();
}
function readLutMeta() {
  try {
    if (lutMetaUnsafe()) return {};
    const meta = JSON.parse(fs.readFileSync(lutMetaPath(), 'utf8'));
    return meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
  } catch (_) { return {}; }
}
function atomicWriteSync(fp, data) {
  const tmp = path.join(path.dirname(fp), '.' + path.basename(fp) + '.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 8) + '.tmp');
  try {
    fs.writeFileSync(tmp, data, { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(tmp, fp);
  } catch (err) { try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ } throw err; }
}
async function atomicWrite(fp, data) {
  const tmp = path.join(path.dirname(fp), '.' + path.basename(fp) + '.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 8) + '.tmp');
  try {
    await fsp.writeFile(tmp, data, { encoding: 'utf8', flag: 'wx' });
    await fsp.rename(tmp, fp);
  } catch (err) { try { await fsp.unlink(tmp); } catch (_) { /* ignore */ } throw err; }
}
function writeLutMeta(meta) {
  lutsDirReadySync();
  if (lutMetaUnsafe()) throw new Error('LUT 索引不是普通文件（拒绝符号链接）。');
  atomicWriteSync(lutMetaPath(), JSON.stringify(meta, null, 2));
}
// Metadata only (id / name / file / bytes / type / size) — .cube text is never sent in the list;
// renderer reads a single LUT through luts:read / luts:read-sync when it actually needs the data.
function readLutLibraryMeta() {
  const dir = lutsDir();
  const luts = [];
  let entries = [];
  try {
    const dirStat = fs.lstatSync(dir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return { ok: true, luts };
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) { return { ok: true, luts }; }
  const meta = readLutMeta();
  let metaChanged = false;
  let totalBytes = 0;
  const files = entries.filter((e) => e.isFile() && /\.cube$/i.test(e.name)).map((e) => e.name).sort();
  for (const f of files) {
    if (luts.length >= MAX_LUT_LIBRARY) break;
    try {
      const fp = path.join(dir, f);
      const st = fs.lstatSync(fp);
      if (st.isSymbolicLink() || !st.isFile() || st.size > Filters.MAX_LUT_TEXT) continue;
      if (totalBytes + st.size > MAX_LUT_LIBRARY_BYTES) break;
      const slug = f.replace(/\.cube$/i, '');
      const m = meta[slug] && typeof meta[slug] === 'object' ? meta[slug] : {};
      let type = m.type === '1d' || m.type === '3d' ? m.type : '';
      let size = Number.isInteger(m.size) && m.size > 0 ? m.size : 0;
      let title = typeof m.title === 'string' ? m.title : '';
      if (!type || !size) {
        // index entries written by older builds lack cached metadata: parse this one file
        const parsed = Filters.parseCube(fs.readFileSync(fp, 'utf8'));
        type = parsed.type; size = parsed.size; title = parsed.title || title;
      }
      const metaName = m.name ? String(m.name).trim() : '';
      const name = (metaName || title || slug).slice(0, 60) || '导入的 LUT';
      if (m.name !== name || m.type !== type || m.size !== size || m.title !== title || m.bytes !== st.size) {
        meta[slug] = Object.assign({}, m, { name, type, size, title, bytes: st.size });
        metaChanged = true;
      }
      totalBytes += st.size;
      luts.push({ id: 'lut:' + Filters.lutSlug(slug), name, file: f, bytes: st.size, type, size });
    } catch (_) { /* skip malformed files */ }
  }
  // Best-effort migration so legacy / missing index entries are parsed only once.
  if (metaChanged) { try { writeLutMeta(meta); } catch (_) { /* read-only or unsafe index: keep listing */ } }
  return { ok: true, luts };
}
function readLutText(payload) {
  try {
    const id = payload && payload.id != null ? String(payload.id).trim().toLowerCase() : '';
    const m = id.match(/^lut:(.+)$/);
    if (!m) return { ok: false, error: '无效的 LUT id。' };
    const slug = Filters.lutSlug(m[1]);
    if ('lut:' + slug !== id) return { ok: false, error: '无效的 LUT id。' };
    const dir = lutsDir();
    const dirStat = fs.lstatSync(dir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return { ok: false, error: 'LUT 库目录不是普通目录（拒绝符号链接）。' };
    const fp = path.join(dir, slug + '.cube');
    const st = fs.lstatSync(fp);
    if (st.isSymbolicLink() || !st.isFile()) return { ok: false, error: 'LUT 文件不是普通文件（拒绝符号链接）。' };
    if (st.size > Filters.MAX_LUT_TEXT) return { ok: false, error: 'LUT 文件过大（上限 16 MB）。' };
    const text = fs.readFileSync(fp, 'utf8');
    const parsed = Filters.parseCube(text);
    const meta = readLutMeta();
    const metaName = meta[slug] && meta[slug].name ? String(meta[slug].name).trim() : '';
    const name = (metaName || parsed.title || slug).slice(0, 60) || '导入的 LUT';
    return { ok: true, lut: { id: 'lut:' + slug, name, text, type: parsed.type, size: parsed.size, bytes: st.size } };
  } catch (err) {
    return { ok: false, error: '读取 LUT 失败：' + (err && err.message ? err.message : String(err)) };
  }
}
// A slug that is free for this display name: the same name may replace its own entry, but a
// different name that happens to normalize to the same slug gets a hashed variant instead.
function uniqueLutSlug(name, meta, existingFiles) {
  const norm = (s) => String(s == null ? '' : s).trim().toLowerCase();
  const sameName = (slug) => Boolean(meta[slug] && norm(meta[slug].name) === norm(name));
  const free = (slug) => {
    const file = slug + '.cube';
    if (existingFiles.includes(file) && !sameName(slug)) return false;
    if (meta[slug] && meta[slug].name && !sameName(slug)) return false;
    return true;
  };
  const slug = Filters.lutSlug(name);
  if (free(slug)) return slug;
  for (let i = 0; i < 16; i++) {
    const candidate = Filters.lutSlug(name + ' ' + Filters.lutShortHash(norm(name) + '#' + i));
    if (free(candidate)) return candidate;
  }
  return Filters.lutSlug(name + ' ' + Filters.lutShortHash(norm(name) + '#' + Date.now()));
}

if (autosaveSingleInstance) {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (process.env.PHOTOSTUDIO_E2E_HIDDEN === '1') return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

function sendCommand(id, payload) {
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  if (win && !win.isDestroyed()) {
    win.webContents.send('menu:command', id, payload || null);
  }
}

function sendUpdaterEvent(event) {
  const win = mainWindow;
  if (win && !win.isDestroyed()) win.webContents.send('updater:event', event);
}

function buildMenu() {
  const cmd = (id) => (menuItem, browserWindow) => {
    const win = browserWindow && !browserWindow.isDestroyed() ? browserWindow : mainWindow;
    if (win && !win.isDestroyed()) win.webContents.send('menu:command', id);
  };
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{
      label: app.name || 'PhotoStudio',
      submenu: [
        { label: "关于 PhotoStudio", click: cmd('about') },
        { label: "检查更新…", click: cmd('check-updates') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide', label: "隐藏 PhotoStudio" },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: "退出 PhotoStudio" }
      ]
    }] : []),
    {
      label: "文件",
      submenu: [
        { label: "新建…", accelerator: 'CmdOrCtrl+N', click: cmd('new-document') },
        { label: "打开…", accelerator: 'CmdOrCtrl+O', click: cmd('open-image') },
        { label: "选最佳照片…", click: cmd('best-photo-dialog') },
        { type: 'separator' },
        { label: "保存项目", accelerator: 'CmdOrCtrl+S', click: cmd('save-project') },
        { label: "另存项目…", accelerator: 'Shift+CmdOrCtrl+S', click: cmd('save-project-as') },
        { type: 'separator' },
        { label: "导出为 PNG…", accelerator: 'Shift+CmdOrCtrl+E', click: cmd('export-png') },
        { label: "导出为 JPG…", click: cmd('export-jpg') },
        { type: 'separator' },
        { label: "关闭标签页", accelerator: 'CmdOrCtrl+W', click: cmd('close-document') },
        ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit' }])
      ]
    },
    {
      label: "编辑",
      submenu: [
        { label: "撤销", accelerator: 'CmdOrCtrl+Z', click: cmd('undo') },
        { label: "重做", accelerator: 'Shift+CmdOrCtrl+Z', click: cmd('redo') },
        { type: 'separator' },
        { label: "全选", accelerator: 'CmdOrCtrl+A', click: cmd('select-all') },
        { label: "取消选择", accelerator: 'CmdOrCtrl+D', click: cmd('deselect') },
        { label: "反选", accelerator: 'Shift+CmdOrCtrl+I', click: cmd('invert-selection') },
        { type: 'separator' },
        { label: "清除选中像素", accelerator: 'Delete', click: cmd('clear-selection') }
      ]
    },
    {
      label: "图像",
      submenu: [
        {
          label: "调整",
          submenu: [
            { label: "亮度/对比度…", click: cmd('adjust-brightness') },
            { label: "色相/饱和度…", click: cmd('adjust-hue') },
            { type: 'separator' },
            { label: "反相…", click: cmd('adjust-invert') },
            { label: "黑白…", click: cmd('adjust-desaturate') },
            { type: 'separator' },
            { label: "高斯模糊…", click: cmd('adjust-blur') },
            { label: "锐化…", click: cmd('adjust-sharpen') }
          ]
        },
        { type: 'separator' },
        { label: "裁剪到选区", click: cmd('crop-to-selection') },
        { label: "裁掉透明边缘", click: cmd('trim-transparent') }
      ]
    },
    {
      label: "图层",
      submenu: [
        { label: "新建图层", accelerator: 'Shift+CmdOrCtrl+N', click: cmd('new-layer') },
        { label: "复制图层", accelerator: 'CmdOrCtrl+J', click: cmd('duplicate-layer') },
        { label: "删除图层", click: cmd('delete-layer') },
        { type: 'separator' },
        { label: "上移一层", accelerator: 'CmdOrCtrl+]', click: cmd('layer-up') },
        { label: "下移一层", accelerator: 'CmdOrCtrl+[', click: cmd('layer-down') },
        { type: 'separator' },
        { label: "重命名图层", click: cmd('rename-layer') }
      ]
    },
    {
      label: "选择",
      submenu: [
        { label: "全部", accelerator: 'CmdOrCtrl+A', click: cmd('select-all') },
        { label: "取消选择", accelerator: 'CmdOrCtrl+D', click: cmd('deselect') },
        { label: "反选", accelerator: 'Shift+CmdOrCtrl+I', click: cmd('invert-selection') }
      ]
    },
    {
      label: "滤镜",
      submenu: [
        { label: "滤镜库…", click: cmd('filter-gallery') },
        { type: 'separator' },
        { label: "高斯模糊…", click: cmd('adjust-blur') },
        { label: "锐化…", click: cmd('adjust-sharpen') },
        { type: 'separator' },
        { label: "神经网络滤镜…", click: cmd('demo-neural-filters') }
      ]
    },
    {
      label: 'AI',
      submenu: [
        { label: "AI 助手", click: cmd('ai-toggle') },
        { label: "新对话", click: cmd('ai-new-chat') },
        { type: 'separator' },
        { label: "接入 MCP…", click: cmd('mcp-dialog') },
        { label: "OCR 改字…", click: cmd('ocr-dialog') },
        { label: "隐私打码（本地 OCR）", click: cmd('privacy-redact') },
        { label: "移除背景", click: cmd('remove-bg') }
      ]
    },
    {
      label: "视图",
      submenu: [
        { label: "适合屏幕", accelerator: 'CmdOrCtrl+0', click: cmd('view-fit') },
        { label: '100%', accelerator: 'CmdOrCtrl+1', click: cmd('view-100') },
        { label: "放大", accelerator: 'CmdOrCtrl+=', click: cmd('zoom-in') },
        { label: "缩小", accelerator: 'CmdOrCtrl+-', click: cmd('zoom-out') },
        { type: 'separator' },
        { label: "隐藏 / 显示面板", click: cmd('toggle-panels') },
        { type: 'separator' },
        { label: "界面风格：极简（AI 自然语言）", click: cmd('layout-minimal') },
        { label: "界面风格：全功能", click: cmd('layout-full') }
      ]
    },
    {
      label: "窗口",
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [{ type: 'separator' }, { role: 'front' }] : [{ role: 'close' }])
      ]
    },
    {
      label: "帮助",
      submenu: [
        { label: "摄影教程…", click: cmd('tutorials-dialog') },
        { label: "键盘快捷键", click: cmd('shortcuts') },
        { label: "检查更新…", click: cmd('check-updates') },
        { label: "关于 PhotoStudio", click: cmd('about') }
      ]
    }
  ];
  return Menu.buildFromTemplate(template);
}

function registerIpc() {
  ipcMain.handle('autosave:load', async () => {
    if (!autosaveEnabled()) return { ok: true, enabled: false, session: null, reason: 'disabled' };
    try {
      const result = await Autosave.readSession(app.getPath('userData'));
      return Object.assign({ enabled: true }, result);
    } catch (err) {
      return { ok: false, enabled: true, session: null, error: (err && err.message) || String(err) };
    }
  });

  ipcMain.handle('autosave:write', async (_event, payload) => {
    if (!autosaveEnabled()) return { ok: true, enabled: false, skipped: true };
    try {
      const input = Object.assign({}, payload && typeof payload === 'object' ? payload : {}, { app_version: app.getVersion() });
      const result = await Autosave.writeSession(app.getPath('userData'), input);
      return Object.assign({ enabled: true }, result);
    } catch (err) {
      return { ok: false, enabled: true, error: (err && err.code) || (err && err.message) || String(err), detail: (err && err.message) || String(err) };
    }
  });

  ipcMain.handle('autosave:clear', async () => {
    if (!autosaveEnabled()) return { ok: true, enabled: false, cleared: false };
    try {
      const result = await Autosave.clearSession(app.getPath('userData'));
      return Object.assign({ enabled: true }, result);
    } catch (err) {
      return { ok: false, enabled: true, error: (err && err.message) || String(err) };
    }
  });

  ipcMain.on('autosave:set-dirty', (event, payload) => {
    const count = Math.max(0, Number(payload && payload.count) || 0);
    windowDirtyState.set(event.sender.id, {
      dirty: Boolean(payload && payload.dirty) && count > 0,
      count,
      updated_at: Date.now()
    });
  });

  ipcMain.handle('asset:demo', async () => {
    const file = path.join(__dirname, 'assets', 'demo-nebula.jpg');
    const buf = await fsp.readFile(file);
    return 'data:image/jpeg;base64,' + buf.toString('base64');
  });

  ipcMain.handle('dialog:open-file', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const result = await dialog.showOpenDialog(win, {
      title: "打开图片或 PhotoStudio 项目",
      buttonLabel: "打开",
      properties: ['openFile'],
      filters: [
        { name: "图片与 PhotoStudio 项目", extensions: ['png', 'jpg', 'jpeg', 'webp', 'pstudio'] },
        { name: "图片", extensions: ['png', 'jpg', 'jpeg', 'webp'] },
        { name: "PhotoStudio 项目", extensions: ['pstudio'] }
      ]
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };
    const filePath = result.filePaths[0];
    const name = path.basename(filePath);
    const ext = path.extname(filePath).toLowerCase();
    try {
      if (ext === '.pstudio') {
        const text = await fsp.readFile(filePath, 'utf8');
        return { canceled: false, filePath, name, kind: 'project', text };
      }
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const buf = await fsp.readFile(filePath);
      return { canceled: false, filePath, name, kind: 'image', dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
    } catch (err) {
      return { canceled: false, error: err && err.message ? err.message : "无法读取文件。" };
    }
  });

  ipcMain.handle('dialog:save-project', async (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const json = String(payload && payload.json ? payload.json : '');
    let filePath = payload && payload.filePath ? payload.filePath : null;
    if (!filePath) {
      const defaultName = payload && payload.defaultName ? payload.defaultName : 'untitled.pstudio';
      const result = await dialog.showSaveDialog(win, {
        title: "保存 PhotoStudio 项目",
        buttonLabel: "保存",
        defaultPath: path.join(app.getPath('documents'), defaultName),
        filters: [{ name: "PhotoStudio 项目", extensions: ['pstudio'] }]
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      filePath = result.filePath;
    }
    if (path.extname(filePath).toLowerCase() !== '.pstudio') filePath += '.pstudio';
    try {
      await fsp.writeFile(filePath, json, 'utf8');
      return { canceled: false, filePath, name: path.basename(filePath) };
    } catch (err) {
      return { canceled: false, error: err && err.message ? err.message : "无法保存项目。" };
    }
  });

  ipcMain.handle('dialog:export-image', async (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const format = payload && payload.format === 'jpeg' ? 'jpeg' : 'png';
    const ext = format === 'jpeg' ? 'jpg' : 'png';
    // Optional explicit path (used by the automated self-test); the UI always shows the dialog.
    let filePath = payload && payload.filePath ? String(payload.filePath) : null;
    if (!filePath) {
      const result = await dialog.showSaveDialog(win, {
        title: format === 'jpeg' ? "导出为 JPG" : "导出为 PNG",
        buttonLabel: "导出",
        defaultPath: path.join(app.getPath('documents'), (payload && payload.defaultName) || `photostudio-export.${ext}`),
        filters: [format === 'jpeg'
          ? { name: "JPEG 图片", extensions: ['jpg', 'jpeg'] }
          : { name: "PNG 图片", extensions: ['png'] }]
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      filePath = result.filePath;
    }
    const curExt = path.extname(filePath).toLowerCase();
    const okExt = format === 'jpeg' ? ['.jpg', '.jpeg'] : ['.png'];
    if (!okExt.includes(curExt)) filePath += '.' + ext;
    try {
      const dataUrl = String(payload && payload.dataUrl ? payload.dataUrl : '');
      const comma = dataUrl.indexOf(',');
      if (comma < 0) throw new Error("图片数据无效。");
      const buf = Buffer.from(dataUrl.slice(comma + 1), 'base64');
      await fsp.writeFile(filePath, buf);
      return { canceled: false, filePath, name: path.basename(filePath) };
    } catch (err) {
      return { canceled: false, error: err && err.message ? err.message : "无法导出图片。" };
    }
  });

  ipcMain.handle('photos:save-copies', async (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const p = payload && typeof payload === 'object' ? payload : {};
    const photos = Array.isArray(p.photos) ? p.photos : [];
    if (!photos.length) return { canceled: false, error: "没有要保存的照片。" };
    let dir = p.dir ? String(p.dir) : null;
    if (!dir) {
      const result = await dialog.showOpenDialog(win, {
        title: "选择保存保留照片的文件夹",
        buttonLabel: "保存到这里",
        properties: ['openDirectory', 'createDirectory']
      });
      if (result.canceled || !result.filePaths.length) return { canceled: true };
      dir = result.filePaths[0];
    }
    try {
      await fsp.mkdir(dir, { recursive: true });
      const saved = [];
      const errors = [];
      for (const photo of photos) {
        const dataUrl = String(photo && photo.dataUrl ? photo.dataUrl : '');
        const comma = dataUrl.indexOf(',');
        if (comma < 0) { errors.push(String(photo && photo.name ? photo.name : '照片') + "：数据无效"); continue; }
        let base = path.basename(String(photo.name || 'photo')).replace(/[\\/:*?"<>|]/g, '_') || 'photo';
        if (!/\.[a-z0-9]+$/i.test(base)) base += '.png';
        let target = path.join(dir, base);
        let n = 1;
        while (fs.existsSync(target)) {
          const ext = path.extname(base);
          target = path.join(dir, path.basename(base, ext) + '-' + (++n) + ext);
        }
        await fsp.writeFile(target, Buffer.from(dataUrl.slice(comma + 1), 'base64'));
        saved.push(target);
      }
      return { canceled: false, dir, saved, errors };
    } catch (err) {
      return { canceled: false, error: err && err.message ? err.message : String(err) };
    }
  });

  ipcMain.handle('privacy:preview', async (_event, payload) => {
    try {
      const metadata = require('./metadata');
      const Platform = require('./js/platform');
      const rawPath = payload && typeof payload.path === 'string' ? payload.path.trim() : '';
      if (!rawPath) return { ok: false, error: '缺少图片路径。' };
      const source = path.resolve(rawPath);
      const info = await metadata.readMetadata(source);
      const before = info.metadata || {};
      const after = Platform.privacyPreview(before);
      const beforeKeys = Object.keys(before);
      const afterKeys = Object.keys(after);
      const removedKeys = beforeKeys.filter((key) => !afterKeys.includes(key));
      const privacyFlags = info.privacy_flags || {};
      const meaningfulRemovedKeys = removedKeys.filter((key) => Platform.metadataHasValue(before[key]));
      const risk = Platform.metadataRiskSummary(before, Object.assign({}, privacyFlags, {
        xmp_present: Boolean(privacyFlags.xmp_present || info.rawXmp),
        iptc_present: Boolean(privacyFlags.iptc_present || /Iptc4xmp|iptc:/i.test(String(info.rawXmp || '')))
      }));
      return {
        ok: true,
        path: info.imagePath,
        source: info.source,
        sidecar_path: info.sidecarPath,
        privacy_flags: privacyFlags,
        before_keys: beforeKeys,
        after_keys: afterKeys,
        removed_keys: meaningfulRemovedKeys,
        before,
        after,
        risk_summary: {
          sensitive_fields: meaningfulRemovedKeys.length,
          ...risk
        },
        note: '预览只读取元数据，不会改动原图；导出隐私副本时会移除 EXIF、GPS、XMP/IPTC、缩略图、注释和文本块，并保留 ICC 色彩配置。'
      };
    } catch (err) {
      return { ok: false, error: '隐私预览失败：' + (err && err.message ? err.message : String(err)) };
    }
  });

  ipcMain.handle('privacy:strip', async (_event, payload) => {
    try {
      const metadata = require('./metadata');
      const rawPath = payload && typeof payload.path === 'string' ? payload.path.trim() : '';
      if (!rawPath) return { ok: false, error: '缺少图片路径。' };
      const source = path.resolve(rawPath);
      const parsed = path.parse(source);
      const defaultPath = path.join(parsed.dir, parsed.name + '-privacy' + parsed.ext);
      const picked = await dialog.showSaveDialog(mainWindow, {
        title: '保存隐私安全副本',
        defaultPath,
        filters: [parsed.ext.toLowerCase() === '.png'
          ? { name: 'PNG 图片', extensions: ['png'] }
          : { name: 'JPEG 图片', extensions: ['jpg', 'jpeg'] }]
      });
      if (picked.canceled || !picked.filePath) return { canceled: true };
      return await metadata.stripMetadata(source, { output: picked.filePath, overwrite: false });
    } catch (err) {
      return { ok: false, error: '隐私副本导出失败：' + (err && err.message ? err.message : String(err)) };
    }
  });

  const runtimeState = RuntimeState.createRuntimeState(app);
  const expandPermissionRoot = (value) => {
    let root = String(value == null ? '' : value).trim();
    if (!root || root.length > 4096) throw new Error('授权目录路径无效。');
    if (root === '~') root = os.homedir();
    else if (root.startsWith('~/') || root.startsWith('~\\')) root = path.join(os.homedir(), root.slice(2));
    if (!path.isAbsolute(root)) throw new Error('授权目录必须是绝对路径或以 ~ 开头：' + root);
    return path.resolve(root);
  };

  ipcMain.handle('tasks:list', async (_event, payload) => {
    try {
      const limit = payload && payload.limit != null ? Number(payload.limit) : 50;
      return { ok: true, tasks: runtimeState.listTasks(limit) };
    } catch (err) {
      return { ok: false, error: '无法读取任务列表：' + (err && err.message ? err.message : String(err)) };
    }
  });

  ipcMain.handle('tasks:status', async (_event, payload) => {
    try {
      const taskId = payload && typeof payload.task_id === 'string' ? payload.task_id.trim() : '';
      if (!taskId) return { ok: false, error: '缺少 task_id。' };
      const task = runtimeState.getTask(taskId);
      if (!task) return { ok: false, error: '找不到 task_id：' + taskId };
      return { ok: true, task };
    } catch (err) {
      return { ok: false, error: '无法读取任务状态：' + (err && err.message ? err.message : String(err)) };
    }
  });

  ipcMain.handle('tasks:control', async (_event, payload) => {
    try {
      const taskId = payload && typeof payload.task_id === 'string' ? payload.task_id.trim() : '';
      const action = payload && typeof payload.action === 'string' ? payload.action.trim().toLowerCase() : '';
      if (!taskId) return { ok: false, error: '缺少 task_id。' };
      const task = runtimeState.getTask(taskId);
      if (!task) return { ok: false, error: '找不到 task_id：' + taskId };
      if (!task.owner_id) return { ok: false, error: '任务缺少 owner_id，无法发送控制命令；请重新创建任务。' };
      const command = runtimeState.writeControl(taskId, action, { wait: false, async: true }, { owner_id: task.owner_id });
      return {
        ok: true,
        queued: true,
        command: {
          command_id: command.command_id,
          task_id: command.task_id,
          action: command.action,
          created_at: command.created_at
        }
      };
    } catch (err) {
      return { ok: false, error: '无法发送任务控制命令：' + (err && err.message ? err.message : String(err)) };
    }
  });

  ipcMain.handle('permissions:get', async () => {
    try {
      return Object.assign({ ok: true }, runtimeState.getPermission(), { policy: Object.assign({}, RuntimeState.PERMISSION_POLICY) });
    } catch (err) {
      return { ok: false, error: '无法读取 MCP 权限状态：' + (err && err.message ? err.message : String(err)) };
    }
  });

  ipcMain.handle('permissions:set', async (_event, payload) => {
    try {
      const current = runtimeState.getPermission();
      const mode = payload && typeof payload.mode === 'string' ? payload.mode.trim().toLowerCase() : '';
      if (!RuntimeState.VALID_PERMISSION_MODES.has(mode)) {
        return { ok: false, error: 'mode 只能是 draft / approval / controlled / paused。' };
      }
      let roots = current.roots;
      if (payload && Object.prototype.hasOwnProperty.call(payload, 'roots')) {
        if (!Array.isArray(payload.roots) || payload.roots.length > 50) return { ok: false, error: 'roots 必须是最多 50 项的目录数组。' };
        roots = Array.from(new Set(payload.roots.map((root) => String(root == null ? '' : root).trim()).filter(Boolean).map(expandPermissionRoot)));
      }
      const saved = runtimeState.setPermission({ mode, roots, updated_at: new Date().toISOString() });
      return Object.assign({ ok: true }, saved, { policy: Object.assign({}, RuntimeState.PERMISSION_POLICY) });
    } catch (err) {
      return { ok: false, error: '无法保存 MCP 权限状态：' + (err && err.message ? err.message : String(err)) };
    }
  });

  ipcMain.handle('ocr:recognize', async (event, payload) => {
    try {
      const mod = require('./ocr');
      const dataUrl = payload && payload.dataUrl ? String(payload.dataUrl) : '';
      if (!dataUrl) return { ok: false, error: '缺少 dataUrl。' };
      const opts = {};
      if (payload && payload.minConfidence != null) opts.minConfidence = payload.minConfidence;
      return await mod.recognizeImage(dataUrl, opts);
    } catch (err) {
      return { ok: false, error: 'OCR 失败：' + (err && err.message ? err.message : String(err)) };
    }
  });

  ipcMain.handle('recipes:list', async () => {
    try {
      const dir = path.join(__dirname, 'recipes');
      const files = (await fsp.readdir(dir)).filter((f) => f.endsWith('.json')).sort();
      const templates = [];
      for (const f of files) {
        try {
          const r = JSON.parse(await fsp.readFile(path.join(dir, f), 'utf8'));
          templates.push(Object.assign({ template_id: f.replace(/\.json$/, ''), file: f }, r));
        } catch (_) { /* skip malformed */ }
      }
      return { ok: true, templates };
    } catch (err) { return { ok: false, error: '无法读取模板：' + (err && err.message ? err.message : String(err)) }; }
  });

  // ---- Imported .cube LUT library (userData/luts/*.cube + index.json with display names) ----
  ipcMain.on('luts:list-sync', (event) => { event.returnValue = readLutLibraryMeta(); });
  ipcMain.handle('luts:list', async () => readLutLibraryMeta());
  ipcMain.on('luts:read-sync', (event, payload) => { event.returnValue = readLutText(payload); });
  ipcMain.handle('luts:read', async (_event, payload) => readLutText(payload));

  ipcMain.handle('luts:import', async (event, payload) => {
    try {
      payload = payload && typeof payload === 'object' ? payload : {};
      let text = null;
      let sourceName = '';
      const tooBig = () => ({ ok: false, error: '导入失败：.cube LUT 文件过大（上限 16 MB）。' });
      if (payload.dialog) {
        const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
        const result = await dialog.showOpenDialog(win, {
          title: '导入 .cube LUT',
          buttonLabel: '导入',
          properties: ['openFile'],
          filters: [{ name: 'Cube LUT', extensions: ['cube'] }]
        });
        if (result.canceled || !result.filePaths.length) return { canceled: true };
        const fp = result.filePaths[0];
        const st = await fsp.stat(fp);
        if (st.size > Filters.MAX_LUT_TEXT) return tooBig();
        text = await fsp.readFile(fp, 'utf8');
        sourceName = path.basename(fp);
      } else if (payload.path) {
        const fp = String(payload.path);
        const st = await fsp.stat(fp);
        if (!st.isFile()) return { ok: false, error: '导入失败：不是文件。' };
        if (st.size > Filters.MAX_LUT_TEXT) return tooBig();
        text = await fsp.readFile(fp, 'utf8');
        sourceName = path.basename(fp);
      } else if (typeof payload.text === 'string') {
        text = payload.text;
        sourceName = String(payload.name || '').trim() || '导入的 LUT';
      } else {
        return { ok: false, error: '导入失败：缺少 LUT 内容。' };
      }
      let parsed;
      try { parsed = Filters.parseCube(text); } catch (err) {
        return { ok: false, error: '无效的 .cube LUT：' + (err && err.message ? err.message : String(err)) };
      }
      const baseName = (payload.name ? String(payload.name) : sourceName).replace(/\.cube$/i, '').trim().slice(0, 60);
      const name = baseName || parsed.title || '导入的 LUT';
      const dir = await lutsDirReady();
      if (lutMetaUnsafe()) return { ok: false, error: '导入失败：LUT 索引不是普通文件（拒绝符号链接）。' };
      const meta = readLutMeta();
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const existing = entries.filter((e) => e.isFile() && /\.cube$/i.test(e.name)).map((e) => e.name);
      const slug = uniqueLutSlug(name, meta, existing);
      const id = 'lut:' + slug;
      const file = slug + '.cube';
      const existed = existing.includes(file);
      if (!existed && existing.length >= MAX_LUT_LIBRARY) {
        return { ok: false, error: '滤镜库已满（上限 ' + MAX_LUT_LIBRARY + ' 个 LUT），请先移除不用的 LUT。' };
      }
      const target = path.join(dir, file);
      const targetStat = await fsp.lstat(target).catch(() => null);
      if (targetStat && (targetStat.isSymbolicLink() || !targetStat.isFile())) {
        return { ok: false, error: '导入失败：目标 LUT 文件不是普通文件（拒绝符号链接）。' };
      }
      let otherBytes = 0;
      for (const e of entries) {
        if (!e.isFile() || !/\.cube$/i.test(e.name) || e.name === file) continue;
        try { otherBytes += (await fsp.lstat(path.join(dir, e.name))).size; } catch (_) { /* ignore */ }
      }
      const prevText = existed ? await fsp.readFile(target, 'utf8').catch(() => null) : null;
      const bytes = Buffer.byteLength(text);
      if (otherBytes + bytes > MAX_LUT_LIBRARY_BYTES) {
        return { ok: false, error: '滤镜库总大小已满（上限 ' + Math.round(MAX_LUT_LIBRARY_BYTES / (1024 * 1024)) + ' MB），请先移除不用的 LUT。' };
      }
      await atomicWrite(target, text);
      meta[slug] = { name, type: parsed.type, size: parsed.size, title: parsed.title || '', bytes };
      try { writeLutMeta(meta); } catch (err) {
        // Index write failed: undo the file write so the library on disk stays consistent.
        if (!existed) { try { await fsp.unlink(target); } catch (_) { /* ignore */ } }
        else if (prevText != null) { try { await atomicWrite(target, prevText); } catch (_) { /* ignore */ } }
        throw err;
      }
      return { ok: true, existed, lut: { id, name, file, bytes, type: parsed.type, size: parsed.size, text } };
    } catch (err) {
      return { ok: false, error: '导入 LUT 失败：' + (err && err.message ? err.message : String(err)) };
    }
  });

  ipcMain.handle('luts:remove', async (_event, payload) => {
    try {
      const id = payload && payload.id ? String(payload.id).trim().toLowerCase() : '';
      const m = id.match(/^lut:(.+)$/);
      if (!m) return { ok: false, error: '无效的 LUT id。' };
      const slug = Filters.lutSlug(m[1]);
      if ('lut:' + slug !== id) return { ok: false, error: '无效的 LUT id。' };
      // Never touch the library through a symlinked directory: lutsDirExisting() returns null when
      // the directory is missing and throws when it is a symlink / not a directory.
      const dir = await lutsDirExisting();
      if (!dir) return { ok: true, id, removed: false };
      let removed = false;
      const fp = path.join(dir, slug + '.cube');
      let st = null;
      try { st = await fsp.lstat(fp); } catch (_) { st = null; }
      if (st) {
        if (st.isSymbolicLink() || !st.isFile()) return { ok: false, error: '移除 LUT 失败：LUT 文件不是普通文件（拒绝符号链接）。' };
        try { await fsp.unlink(fp); removed = true; }
        catch (err) {
          if (!err || err.code !== 'ENOENT') return { ok: false, error: '移除 LUT 失败：' + (err && err.message ? err.message : String(err)) };
        }
      }
      const meta = readLutMeta();
      if (meta[slug]) {
        delete meta[slug];
        try { writeLutMeta(meta); } catch (_) { /* stale name entry is harmless: files are the source of truth */ }
      }
      return { ok: true, id, removed };
    } catch (err) {
      return { ok: false, error: '移除 LUT 失败：' + (err && err.message ? err.message : String(err)) };
    }
  });

  ipcMain.handle('app:info', async () => {
    const isWindows = process.platform === 'win32';
    const appPath = app.getAppPath();
    const devArgs = app.isPackaged ? ['--mcp'] : [app.getAppPath(), '--mcp'];
    const bridgePath = path.join(appPath, 'mcp-stdio-bridge.js');
    const stdioArgs = isWindows
      ? (app.isPackaged ? [bridgePath] : [bridgePath, '--app-dir', appPath])
      : devArgs;
    return {
      platform: process.platform,
      isPackaged: app.isPackaged,
      version: app.getVersion(),
      execPath: process.execPath,
      appPath,
      home: os.homedir(),
      mcpCommand: process.execPath,
      mcpArgs: stdioArgs,
      mcpEnv: isWindows ? { ELECTRON_RUN_AS_NODE: '1' } : {},
      mcpHttpCommand: process.execPath,
      mcpHttpArgs: devArgs.map((x) => x === '--mcp' ? '--mcp-http' : x)
    };
  });

  ipcMain.handle('updater:state', async () => {
    return updater ? updater.getState() : { status: 'error', error: '更新模块未初始化。' };
  });

  ipcMain.handle('updater:check', async (_event, payload) => {
    if (!updater) return { ok: false, status: 'error', error: '更新模块未初始化。' };
    const manual = !payload || payload.manual !== false;
    return await updater.check({ manual });
  });

  ipcMain.handle('updater:download', async () => {
    if (!updater) return { ok: false, status: 'error', error: '更新模块未初始化。' };
    return await updater.download();
  });

  ipcMain.handle('updater:install', async () => {
    if (!updater) return { ok: false, status: 'error', error: '更新模块未初始化。' };
    const result = await updater.install();
    if (result && result.ok && result.installing) {
      programmaticQuit = true;
      await flushRendererAutosave(mainWindow);
      setTimeout(() => { try { app.quit(); } catch (_) { /* ignore */ } }, 400);
    }
    return result;
  });

  ipcMain.handle('updater:skip', async (_event, payload) => {
    if (!updater) return { ok: false, error: '更新模块未初始化。' };
    return updater.skipVersion(payload && payload.version);
  });

  ipcMain.handle('updater:open-release', async () => {
    const state = updater ? updater.getState() : null;
    const url = state && state.releaseUrl;
    if (!url || !/^https:\/\//i.test(url)) return { ok: false, error: '没有可打开的发布页。' };
    try {
      await shell.openExternal(url);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });
}

/* AI harness (OpenAI Agents SDK) lives in ai-harness.js and is registered in app.whenReady(). */

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForRendererReady(win, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (win.isDestroyed()) return false;
    try {
      const ready = await win.webContents.executeJavaScript('window.__photoStudioReady === true', true);
      if (ready) return true;
    } catch (_) {
      // The page may still be loading.
    }
    await sleep(100);
  }
  return false;
}

async function captureAndExit(win, outPath) {
  try {
    await waitForRendererReady(win, 8000);
    // Let fonts, the demo image and the first composited frame settle.
    await sleep(2000);
    let png = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const image = await win.webContents.capturePage();
      if (image && !image.isEmpty()) {
        // capturePage can return Retina (2x) pixels; normalize to the requested CSS size
        // so screenshots are directly comparable (1440x900, 1040x615, ...).
        const size = image.getSize();
        const normalized = (size.width !== args.width || size.height !== args.height) && size.width >= args.width && size.height >= args.height
          ? image.resize({ width: args.width, height: args.height, quality: 'best' })
          : image;
        png = normalized.toPNG();
        if (png && png.length > 1000) break;
      }
      await sleep(500);
    }
    if (!png) throw new Error('capturePage returned an empty image.');
    const resolved = path.resolve(outPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, png);
    process.stdout.write(`PhotoStudio screenshot saved: ${resolved} (${png.length} bytes)\n`);
    if (runtimeIssues.console.length) {
      process.stderr.write('Renderer console issues: ' + JSON.stringify(runtimeIssues.console.slice(0, 10)) + '\n');
    }
    app.exit(0);
  } catch (err) {
    process.stderr.write(`PhotoStudio screenshot failed: ${err && err.stack ? err.stack : err}\n`);
    app.exit(1);
  }
}

async function runSelfTest(win) {
  try {
    await waitForRendererReady(win, 8000);
    await sleep(600);
    // Dev runs keep their artefacts in app/shots; a packaged bundle writes to a temp folder.
    const artifactsDir = app.isPackaged ? path.join(os.tmpdir(), 'photostudio-selftest') : path.join(__dirname, 'shots');
    try { fs.mkdirSync(artifactsDir, { recursive: true }); } catch (_) { /* ignore */ }
    await win.webContents.executeJavaScript(`window.__photoStudioArtifactsDir = ${JSON.stringify(artifactsDir)};`, true);
    const result = await win.webContents.executeJavaScript('window.__photoStudioSelfTest ? window.__photoStudioSelfTest() : Promise.resolve({ok:false, error:"no selftest hook"})', true) || { ok: false };
    // Give late async work (toasts, image decodes) a moment to report console issues.
    await sleep(300);
    const artifacts = [];
    for (const p of (Array.isArray(result.artifacts) ? result.artifacts : [])) {
      try {
        const st = fs.statSync(p);
        artifacts.push({ path: p, size: st.size, ok: st.size > 100 });
      } catch (err) {
        artifacts.push({ path: p, ok: false, error: String(err && err.message || err) });
      }
    }
    const consoleErrors = runtimeIssues.console.filter((i) => i.level === 'error');
    result.runtime = {
      consoleIssues: runtimeIssues.console.slice(0, 20),
      consoleErrors: consoleErrors.slice(0, 20),
      networkRequests: runtimeIssues.network.slice(0, 20),
      artifacts
    };
    result.ok = Boolean(result.ok) && consoleErrors.length === 0 && runtimeIssues.network.length === 0 && artifacts.every((a) => a.ok);
    process.stdout.write('PHOTOSTUDIO_SELFTEST ' + JSON.stringify(result) + '\n');
    app.exit(result.ok ? 0 : 1);
  } catch (err) {
    process.stderr.write(`PhotoStudio selftest failed: ${err && err.stack ? err.stack : err}\n`);
    app.exit(1);
  }
}

let updaterAutoCheckScheduled = false;
function scheduleUpdaterAutoCheck() {
  if (updaterAutoCheckScheduled) return;
  updaterAutoCheckScheduled = true;
  const interactive = !isScreenshot && !isSelfTest && !isMcp && !isMcpHttp && !isBatch;
  if (!interactive || process.env.PHOTOSTUDIO_UPDATE_AUTOCHECK === '0') return;
  const rawDelay = Number(process.env.PHOTOSTUDIO_UPDATE_DELAY_MS);
  const delayMs = Number.isFinite(rawDelay) ? Math.max(0, rawDelay) : 8000;
  const timer = setTimeout(async () => {
    if (!updater) return;
    try {
      const result = await updater.check({ manual: false });
      if (shouldAutoDownloadUpdate(result, process.env) && !updater.isSkipped(result.latestVersion)) {
        await updater.download({ auto: true });
      }
    } catch (_) {
      /* check/download events already report errors to the renderer */
    }
  }, delayMs);
  if (timer && typeof timer.unref === 'function') timer.unref();
}

function createWindow() {
  // A normal launch must fit inside the display work area (this Mac is 1440×900, work area 1440×818).
  // --screenshot / --selftest and explicit --size keep the requested content size even when it is
  // taller than the screen (Windows CI uses a smaller desktop, while UI tests target 1440×900).
  const normal = !isScreenshot && !isSelfTest && !isMcp && !isMcpHttp && !isBatch;
  const fitToScreen = normal && !args.sizeGiven;
  const wa = screen.getPrimaryDisplay().workArea;
  const titleBarH = 28; // default macOS title bar above the content
  const width = fitToScreen ? Math.min(args.width, wa.width) : args.width;
  const height = fitToScreen ? Math.min(args.height, wa.height - titleBarH) : args.height;
  const minWidth = args.sizeGiven ? 800 : Math.min(1100, width);
  const minHeight = args.sizeGiven ? 500 : Math.min(700, height);
  const win = new BrowserWindow({
    width,
    height,
    minWidth,
    minHeight,
    useContentSize: true,
    center: fitToScreen,
    // Allow the requested capture size even on smaller displays (e.g. 1440x900 on a 1440x900 desktop).
    enableLargerThanScreen: !fitToScreen,
    show: false,
    skipTaskbar: isMcp || isMcpHttp || isBatch,
    focusable: !isScreenshot,
    backgroundColor: '#1e1e1e',
    title: 'PhotoStudio',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: false,
      webSecurity: true
    }
  });
  mainWindow = win;
  const webContentsId = win.webContents.id;
  let allowClose = false;
  let closePromptOpen = false;

  win.on('close', (event) => {
    if (allowClose || programmaticQuit || !closePromptEnabled()) return;
    const dirty = windowDirtyState.get(webContentsId);
    const hasDirty = Boolean(dirty && dirty.dirty);
    event.preventDefault();
    if (closePromptOpen) return;
    closePromptOpen = true;
    const finishClose = () => {
      closePromptOpen = false;
      if (win.isDestroyed()) return;
      allowClose = true;
      if (quitRequested) app.quit();
      else win.close();
    };
    if (!hasDirty) {
      flushRendererAutosave(win).then(finishClose, finishClose);
      return;
    }
    dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['暂存并退出', '取消'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
      title: 'PhotoStudio',
      message: '有未保存的更改',
      detail: 'PhotoStudio 会保留一份本机自动暂存（包含 ' + dirty.count + ' 个未保存文档），下次启动时可恢复。仍要退出吗？'
    }).then(async (result) => {
      if (!result || result.response !== 0) {
        closePromptOpen = false;
        quitRequested = false;
        return;
      }
      const outcome = await flushRendererAutosave(win);
      const saved = Boolean(outcome && outcome.ok !== false);
      if (!saved) {
        closePromptOpen = false;
        quitRequested = false;
        await dialog.showMessageBox(win, {
          type: 'error',
          buttons: ['返回'],
          defaultId: 0,
          title: 'PhotoStudio',
          message: '自动暂存失败',
          detail: '无法保存自动恢复文件：' + ((outcome && (outcome.detail || outcome.error)) || '未知错误') + '。请先保存项目，再退出。'
        });
        return;
      }
      finishClose();
    }).catch(() => {
      closePromptOpen = false;
      quitRequested = false;
    });
  });

  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    if (isMcp || isMcpHttp || isBatch) return;
    if (isScreenshot) {
      win.showInactive();
    } else if (process.env.PHOTOSTUDIO_E2E_HIDDEN !== '1') {
      if (fitToScreen) win.center();
      win.show();
    }
  });

  win.webContents.on('did-finish-load', () => {
    if (isScreenshot && !captureStarted) {
      captureStarted = true;
      captureAndExit(win, args.screenshot);
    } else if (isSelfTest && !captureStarted) {
      captureStarted = true;
      runSelfTest(win);
    }
    // Start the delayed auto-check only after the renderer has loaded, otherwise a
    // short delay (tests use 600 ms) can fire before the window listens for updater events.
    scheduleUpdaterAutoCheck();
  });

  // Single-parameter listener: Electron 45 passes a details object (the legacy positional
  // arguments are deprecated and print a notice to stderr).
  win.webContents.on('console-message', (event) => {
    const lvl = event.level;
    const isProblem = lvl === 'error' || lvl === 'warning';
    if (isProblem) runtimeIssues.console.push({ level: String(lvl), message: String(event.message), source: String(event.sourceId || ''), line: event.lineNumber });
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.on('closed', () => {
    if (aiHarness) aiHarness.abortAll();
    windowDirtyState.delete(webContentsId);
    if (mainWindow === win) mainWindow = null;
  });

  win.loadFile(path.join(__dirname, 'index.html'));
  return win;
}

app.whenReady().then(async () => {
  if (!autosaveSingleInstance) return;
  nativeTheme.themeSource = 'dark';
  app.setName('PhotoStudio');
  if ((isScreenshot || isMcp || isMcpHttp || isBatch) && app.dock) {
    try { app.dock.hide(); } catch (_) { /* dock may be unavailable */ }
  }
  // Record any external network attempt (the app itself never makes one).
  try {
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      if (/^(https?|wss?):\/\//i.test(details.url)) runtimeIssues.network.push(details.url);
      callback({});
    });
  } catch (_) { /* ignore */ }
  updater = createUpdater({
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    // Test seams: the updater E2E runs on Linux CI but the mock release only ships
    // macOS / Windows assets, so it pins the simulated platform via env.
    platform: process.env.PHOTOSTUDIO_UPDATE_PLATFORM || process.platform,
    arch: process.env.PHOTOSTUDIO_UPDATE_ARCH || process.arch,
    execPath: process.execPath,
    configDir: app.getPath('userData'),
    tempRoot: os.tmpdir(),
    apiBase: process.env.PHOTOSTUDIO_UPDATE_API_BASE || undefined,
    repo: process.env.PHOTOSTUDIO_UPDATE_REPO || undefined,
    autoOpenDialog: app.isPackaged || process.env.PHOTOSTUDIO_UPDATE_AUTOOPEN === '1',
    fetchImpl: createElectronRequestFetch(net),
    onEvent: sendUpdaterEvent
  });
  registerIpc();
  aiHarness = registerAiHarness({
    ipcMain,
    getWindow: () => mainWindow,
    windowFromEvent: (event) => BrowserWindow.fromWebContents(event.sender)
  });
  Menu.setApplicationMenu(buildMenu());
  createWindow();
  if (isMcp) {
    try {
      const { startMcpServer } = require('./mcp-server');
      startMcpServer({ app, window: mainWindow });
    } catch (err) {
      process.stderr.write('PhotoStudio MCP failed to start: ' + (err && err.stack ? err.stack : err) + '\n');
      app.exit(1);
    }
  }
  if (isMcpHttp) {
    try {
      const { createMcpCore } = require('./mcp-server');
      const { createMcpHttpServer } = require('./mcp-http');
      const core = createMcpCore({ app, window: mainWindow });
      const maxBodyBytes = Number(process.env.PHOTOSTUDIO_MCP_HTTP_MAX_BODY_BYTES);
      const srv = await createMcpHttpServer({
        core,
        port: args.mcpPort,
        version: app.getVersion(),
        maxBodyBytes: Number.isFinite(maxBodyBytes) && maxBodyBytes > 0 ? maxBodyBytes : undefined
      });
      const bridgeParentPid = Number(process.env.PHOTOSTUDIO_MCP_BRIDGE_PARENT_PID);
      const bridgeWatch = Number.isInteger(bridgeParentPid) && bridgeParentPid > 0
        ? setInterval(() => {
            if (!processExists(bridgeParentPid)) {
              try { app.quit(); } catch (_) { /* already quitting */ }
            }
          }, 1000)
        : null;
      if (bridgeWatch && typeof bridgeWatch.unref === 'function') bridgeWatch.unref();
      process.stdout.write('PHOTOSTUDIO_MCP_HTTP_URL ' + srv.url + '\n');
      process.stderr.write('PhotoStudio MCP HTTP listening on ' + srv.url + ' (health: ' + srv.healthUrl + ')\n');
      app.on('before-quit', () => {
        if (bridgeWatch) clearInterval(bridgeWatch);
        try { srv.close(); } catch (_) {}
      });
    } catch (err) {
      process.stderr.write('PhotoStudio MCP HTTP failed to start: ' + (err && err.stack ? err.stack : err) + '\n');
      app.exit(1);
    }
  }
  if (isBatch) {
    try {
      if (!args.inDir || !args.outDir) {
        process.stderr.write('PhotoStudio batch: 需要 --in <输入目录> 和 --out <输出目录>（配方用 --batch <recipe.json>）。\n');
        app.exit(2); return;
      }
      const { createMcpCore } = require('./mcp-server');
      const core = createMcpCore({ app, window: mainWindow });
      const payload = { recipe: args.batch, input_dir: args.inDir, output_dir: args.outDir };
      if (args.batchFormat) payload.format = args.batchFormat;
      if (args.nameTemplate) payload.name_template = args.nameTemplate;
      const res = await core.callTool('photo_batch_apply', payload);
      process.stdout.write('PHOTOSTUDIO_BATCH ' + JSON.stringify(res) + '\n');
      app.exit(res && res.ok ? 0 : 1);
    } catch (err) {
      process.stderr.write('PhotoStudio batch failed: ' + (err && err.stack ? err.stack : err) + '\n');
      app.exit(1);
    }
  }
  if (isWatch) {
    try {
      if (!args.batch || !args.outDir) {
        process.stderr.write('PhotoStudio watch: 需要 --watch <输入目录> --recipe <配方> --out <输出目录>。\n');
        app.exit(2); return;
      }
      const watchDir = path.resolve(args.watch);
      const outDir = path.resolve(args.outDir);
      const recipePath = path.resolve(args.batch);
      const watchStat = fs.statSync(watchDir, { throwIfNoEntry: false });
      if (!watchStat || !watchStat.isDirectory()) {
        process.stderr.write('PhotoStudio watch: 输入目录不存在：' + watchDir + '\n');
        app.exit(2); return;
      }
      fs.mkdirSync(outDir, { recursive: true });
      const { createMcpCore } = require('./mcp-server');
      const core = createMcpCore({ app, window: mainWindow });
      const extensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
      const seen = new Map();
      const pending = new Set();
      let chain = Promise.resolve();
      let closed = false;
      const insideOutput = (file) => {
        const rel = path.relative(outDir, path.resolve(file));
        return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
      };
      const processFile = (file) => {
        const abs = path.resolve(file);
        if (closed || insideOutput(abs) || !extensions.has(path.extname(abs).toLowerCase())) return;
        let st;
        try { st = fs.statSync(abs); } catch (_) { return; }
        if (!st.isFile()) return;
        const signature = st.size + ':' + st.mtimeMs;
        if (seen.get(abs) === signature || pending.has(abs)) return;
        seen.set(abs, signature);
        pending.add(abs);
        chain = chain.then(async () => {
          const payload = { recipe: recipePath, inputs: [abs], output_dir: outDir, report: true };
          if (args.batchFormat) payload.format = args.batchFormat;
          if (args.nameTemplate) payload.name_template = args.nameTemplate;
          let res;
          try { res = await core.callTool('photo_batch_apply', payload); }
          catch (err) { res = { ok: false, error: (err && err.message) || String(err) }; }
          process.stdout.write('PHOTOSTUDIO_WATCH ' + JSON.stringify({ at: new Date().toISOString(), input: abs, result: res }) + '\n');
          pending.delete(abs);
        }).catch((err) => {
          pending.delete(abs);
          process.stderr.write('PhotoStudio watch task error: ' + ((err && err.stack) || err) + '\n');
        });
      };
      for (const name of fs.readdirSync(watchDir).sort()) processFile(path.join(watchDir, name));
      const watcher = fs.watch(watchDir, { persistent: true }, (_event, filename) => {
        if (!filename) return;
        const name = String(filename);
        setTimeout(() => processFile(path.join(watchDir, name)), 250);
      });
      process.stdout.write('PHOTOSTUDIO_WATCH_READY ' + JSON.stringify({ input_dir: watchDir, output_dir: outDir, recipe: recipePath }) + '\n');
      const stop = () => {
        if (closed) return;
        closed = true;
        try { watcher.close(); } catch (_) {}
        chain.finally(() => app.quit());
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      app.on('before-quit', () => { closed = true; try { watcher.close(); } catch (_) {} });
    } catch (err) {
      process.stderr.write('PhotoStudio watch failed: ' + (err && err.stack ? err.stack : err) + '\n');
      app.exit(1);
    }
  }
  app.on('activate', () => {
    if (!isMcp && !isMcpHttp && !isBatch && !isWatch && BrowserWindow.getAllWindows().length === 0 && !isScreenshot && !isSelfTest) createWindow();
  });
});

app.on('before-quit', () => {
  quitRequested = true;
  try {
    const ocr = require('./ocr');
    if (ocr && typeof ocr.terminateOcr === 'function') ocr.terminateOcr().catch(() => {});
  } catch (_) { /* OCR module is optional at quit time */ }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || isScreenshot || isSelfTest || isMcp || isMcpHttp || isBatch || isWatch) app.quit();
});
