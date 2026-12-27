// PhotoStudio updater UI E2E — real Electron app via Playwright, mock GitHub Releases server.
// Run: node tests/e2e_ui_updater.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
// The mock release must be newer than the app under test, whatever its version is:
// The mock tag is always one patch above the current app version, so version bumps never require editing this test.
const appVersion = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')).version;
const nextVersion = appVersion.replace(/(\d+)$/, (n) => String(Number(n) + 1));
const nextTag = 'v' + nextVersion;
const require = createRequire(path.join(appDir, 'package.json'));
const { _electron: electron } = require('playwright');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });
const resultsPath = path.join(outDir, 'ui-updater-results.json');

const checks = [];
let failed = 0;
function check(name, ok, detail = '') {
  const clean = String(detail).split(root).join('<repo>').replace(/\/Users\/[^\s"'\]]+/g, '<home>').slice(0, 400);
  checks.push({ name, ok: Boolean(ok), detail: ok ? '' : clean });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + clean));
  if (!ok) failed++;
}

/* ---------- minimal STORE zip writer ---------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

/* ---------- mock GitHub Releases server ---------- */
const zipBuf = makeZip([
  ['PhotoStudio.app/Contents/Info.plist', `<plist><dict><key>CFBundleShortVersionString</key><string>${nextVersion}</string></dict></plist>`],
  ['PhotoStudio.app/Contents/MacOS/PhotoStudio', `#!/bin/sh\necho ${nextVersion}\n`]
]);
const winZipBuf = makeZip([
  ['PhotoStudio-win-x64/PhotoStudio.exe', 'MZ fake'],
  ['PhotoStudio-win-x64/README-Windows.txt', `PhotoStudio ${nextVersion}`]
]);
const dmgBuf = Buffer.from(`fake dmg payload ${nextVersion}`);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const goodZipHash = sha(zipBuf);
const winZipHash = sha(winZipBuf);
const dmgHash = sha(dmgBuf);
let mockMode = 'ok';
let baseUrl = '';
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/repos/sungwsx/photostudio/releases/latest') {
    let assets = [
      { name: 'SHA256SUMS.txt', size: 200, browser_download_url: `${baseUrl}/download/SHA256SUMS.txt` },
      { name: `PhotoStudio-${nextVersion}-mac-x64.zip`, size: zipBuf.length, browser_download_url: `${baseUrl}/download/PhotoStudio-${nextVersion}-mac-x64.zip` },
      { name: `PhotoStudio-${nextVersion}-mac-x64.dmg`, size: dmgBuf.length, browser_download_url: `${baseUrl}/download/PhotoStudio-${nextVersion}-mac-x64.dmg` },
      { name: `PhotoStudio-${nextVersion}-win-x64.zip`, size: winZipBuf.length, browser_download_url: `${baseUrl}/download/PhotoStudio-${nextVersion}-win-x64.zip` }
    ];
    if (mockMode === 'dmg-only') assets = assets.filter((a) => !/mac-x64\.zip$/.test(a.name));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      tag_name: nextTag,
      name: `PhotoStudio ${nextVersion}`,
      body: `## ${nextVersion}\n- 自动更新\n- 修复若干问题`,
      html_url: `https://github.com/sungwsx/photostudio/releases/tag/${nextTag}`,
      published_at: '2026-12-26T00:00:00Z',
      assets
    }));
    return;
  }
  if (url.pathname === '/download/SHA256SUMS.txt') {
    const body = mockMode === 'bad-checksum'
      ? `${'0'.repeat(64)}  PhotoStudio-${nextVersion}-mac-x64.zip\n${winZipHash}  PhotoStudio-${nextVersion}-win-x64.zip\n`
      : `${goodZipHash}  PhotoStudio-${nextVersion}-mac-x64.zip\n${winZipHash}  PhotoStudio-${nextVersion}-win-x64.zip\n${dmgHash}  PhotoStudio-${nextVersion}-mac-x64.dmg\n`;
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(body);
    return;
  }
  if (url.pathname === `/download/PhotoStudio-${nextVersion}-mac-x64.dmg`) {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': dmgBuf.length });
    res.end(dmgBuf);
    return;
  }
  if (url.pathname === `/download/PhotoStudio-${nextVersion}-mac-x64.zip`) {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': zipBuf.length });
    const half = Math.floor(zipBuf.length / 2);
    res.write(zipBuf.subarray(0, half));
    await new Promise((r) => setTimeout(r, 20));
    res.end(zipBuf.subarray(half));
    return;
  }
  if (url.pathname === `/download/PhotoStudio-${nextVersion}-win-x64.zip`) {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': winZipBuf.length });
    res.end(winZipBuf);
    return;
  }
  res.writeHead(404);
  res.end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
baseUrl = `http://127.0.0.1:${server.address().port}`;

/* ---------- Electron launch helpers ---------- */
const electronPath = require('electron');
function launch(extraEnv) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  Object.assign(env, {
    PHOTOSTUDIO_E2E_HIDDEN: '1',
    PHOTOSTUDIO_UPDATE_AUTOCHECK: '0',
    // The mock release carries macOS + Windows assets only; pin the simulated
    // platform so the same UI flow runs on Linux CI (where no linux asset exists).
    PHOTOSTUDIO_UPDATE_PLATFORM: 'darwin',
    PHOTOSTUDIO_UPDATE_ARCH: 'x64'
  }, extraEnv);
  return electron.launch({
    executablePath: electronPath,
    args: process.platform === 'linux' ? [appDir, '--no-sandbox'] : [appDir],
    cwd: appDir,
    env
  });
}

async function waitUntil(page, fn, arg = null, timeout = 20000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeout) {
    try { if (await page.evaluate(fn, arg)) return true; } catch (e) { last = e; }
    await page.waitForTimeout(100);
  }
  throw last || new Error('waitUntil timeout');
}

function trackRendererNetwork(page) {
  const requests = [];
  page.on('request', (r) => { if (/^https?:\/\//i.test(r.url())) requests.push(r.url()); });
  return requests;
}

let electronApp = null;
try {
  /* ================================================================ */
  /* Scenario A: manual check, download, dev-mode install, skip, bad  */
  /* ================================================================ */
  const userDataA = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-updater-e2e-a-'));
  electronApp = await launch({
    PHOTOSTUDIO_UPDATE_API_BASE: baseUrl,
    PHOTOSTUDIO_USER_DATA_DIR: userDataA
  });
  let page = await electronApp.firstWindow();
  const consoleErrorsA = [];
  const pageErrorsA = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrorsA.push(m.text()); });
  page.on('pageerror', (e) => pageErrorsA.push(String(e)));
  const rendererNetA = trackRendererNetwork(page);
  await waitUntil(page, () => window.__photoStudioReady === true, null, 20000);

  // Help menu lists the manual entry.
  await page.click('[data-menu="help"]');
  await waitUntil(page, () => document.querySelector('#menu-dropdown').textContent.includes('检查更新'));
  check('Help menu lists 检查更新…', await page.evaluate(() => document.querySelector('#menu-dropdown').textContent.includes('检查更新…')));
  await page.keyboard.press('Escape');

  // Manual check via the same dispatcher the native menu uses.
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('check-updates'));
  await waitUntil(page, () => document.querySelector('[data-testid="dialog-update"]').hidden === false && window.PhotoStudioDebug.updaterUi.state && window.PhotoStudioDebug.updaterUi.state.status === 'update-available');
  const initial = await page.evaluate(() => ({
    current: document.querySelector('[data-testid="update-current"]').textContent,
    latest: document.querySelector('[data-testid="update-latest"]').textContent,
    status: document.querySelector('[data-testid="update-status"]').textContent,
    notes: document.querySelector('[data-testid="update-notes"]').textContent,
    notesHidden: document.querySelector('#update-notes-wrap').hidden,
    downloadVisible: document.querySelector('[data-testid="update-download"]').hidden === false,
    skipVisible: document.querySelector('[data-testid="update-skip"]').hidden === false,
    installHidden: document.querySelector('[data-testid="update-install"]').hidden === true,
    modal: window.PhotoStudioDebug.state.modal
  }));
  check('update dialog shows current and latest versions', /^v\d+\.\d+\.\d+$/.test(initial.current) && initial.latest === nextTag, JSON.stringify(initial));
  check('update dialog shows release notes from the release', initial.notesHidden === false && initial.notes.includes('自动更新') && initial.notes.includes('修复若干问题'), initial.notes);
  check('update dialog offers download + skip, and hides install before download', initial.downloadVisible && initial.skipVisible && initial.installHidden && initial.modal === 'dialog-update', JSON.stringify(initial));
  check('status explains an available update', new RegExp('发现新版本 v' + nextVersion.replace(/\./g, '\\.')).test(initial.status), initial.status);

  // Download with progress + checksum verification.
  await page.click('[data-testid="update-download"]');
  await waitUntil(page, () => {
    const s = window.PhotoStudioDebug.updaterUi.state;
    return s && s.status === 'downloaded';
  }, null, 20000);
  const downloaded = await page.evaluate(() => ({
    status: document.querySelector('[data-testid="update-status"]').textContent,
    progressHidden: document.querySelector('[data-testid="update-progress"]').hidden,
    barWidth: document.querySelector('#update-progress-bar').style.width,
    progressText: document.querySelector('#update-progress-text').textContent,
    installVisible: document.querySelector('[data-testid="update-install"]').hidden === false,
    downloadHidden: document.querySelector('[data-testid="update-download"]').hidden === true,
    state: window.PhotoStudioDebug.updaterUi.state
  }));
  check('download completes with 100% progress and a verified checksum', /校验通过/.test(downloaded.status) && downloaded.progressHidden === false && downloaded.barWidth === '100%' && /100%/.test(downloaded.progressText) && downloaded.state.sha256 === goodZipHash, JSON.stringify(downloaded).slice(0, 300));
  check('after download the install button replaces the download button', downloaded.installVisible && downloaded.downloadHidden);

  // Dev mode: install only prompts, never replaces or exits.
  await page.click('[data-testid="update-install"]');
  await waitUntil(page, () => window.PhotoStudioDebug.updaterUi.state && window.PhotoStudioDebug.updaterUi.state.status === 'dev-mode', null, 10000);
  const devMode = await page.evaluate(() => ({
    status: document.querySelector('[data-testid="update-status"]').textContent,
    installHidden: document.querySelector('[data-testid="update-install"]').hidden === true,
    state: window.PhotoStudioDebug.updaterUi.state
  }));
  check('development mode only prompts and never installs', /开发模式/.test(devMode.status) && devMode.state.devMode === true && devMode.installHidden, JSON.stringify(devMode).slice(0, 300));

  // Skip this version → dialog closes, choice persisted.
  await page.click('[data-testid="update-check"]');
  await waitUntil(page, () => window.PhotoStudioDebug.updaterUi.state && window.PhotoStudioDebug.updaterUi.state.status === 'update-available', null, 10000);
  await page.click('[data-testid="update-skip"]');
  await waitUntil(page, () => document.querySelector('[data-testid="dialog-update"]').hidden === true);
  const userDataDirA = await electronApp.evaluate(({ app }) => app.getPath('userData'));
  const skipCfg = JSON.parse(fs.readFileSync(path.join(userDataDirA, 'updater.json'), 'utf8'));
  check('跳过此版本 closes the dialog and persists skippedVersion', skipCfg.skippedVersion === nextVersion, JSON.stringify(skipCfg));

  // DMG-only release: download is allowed, install is not (manual drag-to-Applications).
  mockMode = 'dmg-only';
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('check-updates'));
  await waitUntil(page, () => window.PhotoStudioDebug.updaterUi.state && window.PhotoStudioDebug.updaterUi.state.status === 'update-available' && document.querySelector('[data-testid="dialog-update"]').hidden === false, null, 10000);
  await page.click('[data-testid="update-download"]');
  await waitUntil(page, () => window.PhotoStudioDebug.updaterUi.state && window.PhotoStudioDebug.updaterUi.state.status === 'downloaded', null, 15000);
  const dmgOnly = await page.evaluate(() => ({
    status: document.querySelector('[data-testid="update-status"]').textContent,
    installHidden: document.querySelector('[data-testid="update-install"]').hidden === true,
    hint: document.querySelector('#update-hint').textContent
  }));
  check('DMG-only release downloads but keeps install hidden with a manual hint', /校验通过/.test(dmgOnly.status) && dmgOnly.installHidden && /手动/.test(dmgOnly.hint), JSON.stringify(dmgOnly));

  // Checksum failure refuses install in the UI.
  mockMode = 'bad-checksum';
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('check-updates'));
  await waitUntil(page, () => window.PhotoStudioDebug.updaterUi.state && window.PhotoStudioDebug.updaterUi.state.status === 'update-available' && document.querySelector('[data-testid="dialog-update"]').hidden === false, null, 10000);
  await page.click('[data-testid="update-download"]');
  await waitUntil(page, () => window.PhotoStudioDebug.updaterUi.state && window.PhotoStudioDebug.updaterUi.state.status === 'checksum-failed', null, 15000);
  const badChecksum = await page.evaluate(() => ({
    status: document.querySelector('[data-testid="update-status"]').textContent,
    errorClass: document.querySelector('[data-testid="update-status"]').classList.contains('error'),
    installHidden: document.querySelector('[data-testid="update-install"]').hidden === true,
    state: window.PhotoStudioDebug.updaterUi.state
  }));
  check('checksum mismatch shows an error and keeps install hidden', /校验失败/.test(badChecksum.status) && badChecksum.errorClass && badChecksum.installHidden && badChecksum.state.downloaded === null, JSON.stringify(badChecksum).slice(0, 300));

  // 稍后 closes the dialog.
  await page.click('#update-later');
  await waitUntil(page, () => document.querySelector('[data-testid="dialog-update"]').hidden === true && window.PhotoStudioDebug.state.modal === null);
  check('稍后 closes the update dialog', true);

  check('renderer made 0 external HTTP(S) requests during updater flows', rendererNetA.length === 0, rendererNetA.join(', '));
  check('no renderer console errors or page errors', consoleErrorsA.length === 0 && pageErrorsA.length === 0, [...consoleErrorsA, ...pageErrorsA].join(' | '));
  await electronApp.close();
  electronApp = null;
  mockMode = 'ok';

  /* ================================================================ */
  /* Scenario B: offline server → graceful message                    */
  /* ================================================================ */
  const userDataB = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-updater-e2e-b-'));
  electronApp = await launch({
    PHOTOSTUDIO_UPDATE_API_BASE: 'http://127.0.0.1:1',
    PHOTOSTUDIO_USER_DATA_DIR: userDataB
  });
  page = await electronApp.firstWindow();
  const rendererNetB = trackRendererNetwork(page);
  const pageErrorsB = [];
  page.on('pageerror', (e) => pageErrorsB.push(String(e)));
  await waitUntil(page, () => window.__photoStudioReady === true, null, 20000);
  await page.evaluate(() => window.PhotoStudioDebug.dispatchCommand('check-updates'));
  await waitUntil(page, () => window.PhotoStudioDebug.updaterUi.state && window.PhotoStudioDebug.updaterUi.state.status === 'offline', null, 20000);
  const offline = await page.evaluate(() => ({
    status: document.querySelector('[data-testid="update-status"]').textContent,
    errorClass: document.querySelector('[data-testid="update-status"]').classList.contains('error'),
    checkDisabled: document.querySelector('[data-testid="update-check"]').disabled,
    modal: window.PhotoStudioDebug.state.modal
  }));
  check('offline check shows a graceful Chinese message', /无法连接更新服务器/.test(offline.status) && offline.errorClass && offline.modal === 'dialog-update', JSON.stringify(offline));
  check('offline check leaves the dialog usable (check button enabled)', offline.checkDisabled === false);
  check('offline scenario made 0 renderer HTTP(S) requests', rendererNetB.length === 0 && pageErrorsB.length === 0, rendererNetB.join(', '));
  await electronApp.close();
  electronApp = null;

  /* ================================================================ */
  /* Scenario C: delayed auto check opens dialog; skip is remembered  */
  /* ================================================================ */
  const userDataC = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-updater-e2e-c-'));
  electronApp = await launch({
    PHOTOSTUDIO_UPDATE_API_BASE: baseUrl,
    PHOTOSTUDIO_USER_DATA_DIR: userDataC,
    PHOTOSTUDIO_UPDATE_AUTOCHECK: '1',
    PHOTOSTUDIO_UPDATE_AUTOOPEN: '1',
    PHOTOSTUDIO_UPDATE_DELAY_MS: '1200'
  });
  page = await electronApp.firstWindow();
  const rendererNetC = trackRendererNetwork(page);
  await waitUntil(page, () => window.__photoStudioReady === true, null, 20000);
  await waitUntil(page, () => document.querySelector('[data-testid="dialog-update"]').hidden === false && window.PhotoStudioDebug.updaterUi.state && window.PhotoStudioDebug.updaterUi.state.status === 'update-available', null, 15000);
  const auto = await page.evaluate(() => ({
    latest: document.querySelector('[data-testid="update-latest"]').textContent,
    modal: window.PhotoStudioDebug.state.modal
  }));
  check('delayed auto check opens the update dialog when a new version exists', auto.latest === nextTag && auto.modal === 'dialog-update', JSON.stringify(auto));
  check('auto-check scenario made 0 renderer HTTP(S) requests', rendererNetC.length === 0, rendererNetC.join(', '));
  await page.click('[data-testid="update-skip"]');
  await waitUntil(page, () => document.querySelector('[data-testid="dialog-update"]').hidden === true);
  await electronApp.close();
  electronApp = null;

  // Relaunch with the same userData: skipped version must not pop the dialog again.
  electronApp = await launch({
    PHOTOSTUDIO_UPDATE_API_BASE: baseUrl,
    PHOTOSTUDIO_USER_DATA_DIR: userDataC,
    PHOTOSTUDIO_UPDATE_AUTOCHECK: '1',
    PHOTOSTUDIO_UPDATE_AUTOOPEN: '1',
    PHOTOSTUDIO_UPDATE_DELAY_MS: '1200'
  });
  page = await electronApp.firstWindow();
  await waitUntil(page, () => window.__photoStudioReady === true, null, 20000);
  await waitUntil(page, () => window.PhotoStudioDebug.updaterUi.state && window.PhotoStudioDebug.updaterUi.state.status === 'skipped', null, 15000);
  await page.waitForTimeout(400);
  const remembered = await page.evaluate(() => ({
    dialogHidden: document.querySelector('[data-testid="dialog-update"]').hidden,
    modal: window.PhotoStudioDebug.state.modal,
    state: window.PhotoStudioDebug.updaterUi.state.status
  }));
  check('remembered 跳过此版本 suppresses the auto-check dialog on the next launch', remembered.dialogHidden === true && remembered.modal === null && remembered.state === 'skipped', JSON.stringify(remembered));
  await electronApp.close();
  electronApp = null;
} catch (err) {
  check('UI e2e completed without throwing', false, (err && err.stack) || String(err));
} finally {
  if (electronApp) { try { await electronApp.close(); } catch (_) { /* ignore */ } }
  server.close();
}

const passed = checks.length - failed;
const summary = { ok: failed === 0, passed, failed, total: checks.length, checks };
fs.writeFileSync(resultsPath, JSON.stringify(summary, null, 2));
console.log('\n' + (failed === 0 ? 'PASS' : 'FAIL') + ' — updater UI E2E: ' + passed + ' passed, ' + failed + ' failed, ' + checks.length + ' total');
console.log('结果 JSON：' + path.relative(root, resultsPath));
if (failed > 0) process.exitCode = 1;
