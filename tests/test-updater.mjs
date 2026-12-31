#!/usr/bin/env node
/* PhotoStudio updater tests — pure Node (no Electron, no real network).
 *
 * Run: node tests/test-updater.mjs
 * Covers: semver comparison, platform/arch asset selection, SHA256SUMS parsing,
 *         check/download against a local mock HTTP server, progress reporting,
 *         checksum mismatch refusal, skip-version persistence, dev-mode prompt,
 *         staged macOS install (helper script) and Windows helper generation.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const U = require(path.join(appDir, 'updater.js'));
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });
const resultsPath = path.join(outDir, 'updater-results.json');

const checks = [];
let failed = 0;
function check(name, cond, detail = '') {
  const ok = Boolean(cond);
  if (!ok) failed++;
  checks.push({ name, ok, detail: ok ? '' : String(detail).slice(0, 400) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + String(detail).slice(0, 300)));
}
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/* ------------------------------------------------------------------ */
/* Minimal STORE zip writer (no external zip tool needed)              */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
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
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

/* ------------------------------------------------------------------ */
/* Mock GitHub Releases server                                         */
/* ------------------------------------------------------------------ */

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-updater-test-'));
const zipBuf = makeZip([
  ['PhotoStudio.app/Contents/Info.plist', '<?xml version="1.0"?><plist><dict><key>CFBundleShortVersionString</key><string>1.2.0</string></dict></plist>'],
  ['PhotoStudio.app/Contents/MacOS/PhotoStudio', '#!/bin/sh\necho PhotoStudio 1.2.0\n']
]);
const winZipBuf = makeZip([
  ['PhotoStudio-win-x64/PhotoStudio.exe', 'MZ fake exe'],
  ['PhotoStudio-win-x64/README-Windows.txt', 'PhotoStudio 1.2.0']
]);
const dmgBuf = Buffer.from('fake dmg payload 1.2.0');
const goodZipHash = sha256(zipBuf);
const winZipHash = sha256(winZipBuf);
const dmgHash = sha256(dmgBuf);

let mockMode = 'ok';
let baseUrl = '';
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/repos/sungwsx/photostudio/releases/latest') {
    if (mockMode === '404') { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"message":"Not Found"}'); return; }
    if (mockMode === '500') { res.writeHead(500); res.end('boom'); return; }
    if (mockMode === 'badjson') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('not json'); return; }
    const assets = [
      { name: 'SHA256SUMS.txt', size: 300, browser_download_url: `${baseUrl}/download/SHA256SUMS.txt` },
      { name: 'PhotoStudio-1.2.0-mac-x64.zip', size: zipBuf.length, browser_download_url: `${baseUrl}/download/PhotoStudio-1.2.0-mac-x64.zip` },
      { name: 'PhotoStudio-1.2.0-mac-x64.dmg', size: dmgBuf.length, browser_download_url: `${baseUrl}/download/PhotoStudio-1.2.0-mac-x64.dmg` },
      { name: 'PhotoStudio-1.2.0-win-x64.zip', size: winZipBuf.length, browser_download_url: `${baseUrl}/download/PhotoStudio-1.2.0-win-x64.zip` }
    ];
    const filtered = mockMode === 'no-checksums' ? assets.filter((a) => a.name !== 'SHA256SUMS.txt')
      : mockMode === 'dmg-only' ? assets.filter((a) => !/mac-x64\.zip$/.test(a.name))
      : assets;
    const release = {
      tag_name: 'v1.2.0',
      name: 'PhotoStudio 1.2.0',
      body: '## 1.2.0\n- 自动更新\n- 修复若干问题',
      html_url: 'https://github.com/sungwsx/photostudio/releases/tag/v1.2.0',
      published_at: '2026-12-26T00:00:00Z',
      assets: filtered
    };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(release));
    return;
  }
  if (url.pathname === '/download/SHA256SUMS.txt') {
    const body = mockMode === 'bad-checksum'
      ? `${'0'.repeat(64)}  PhotoStudio-1.2.0-mac-x64.zip\n${winZipHash}  PhotoStudio-1.2.0-win-x64.zip\n`
      : mockMode === 'missing-entry'
      ? `${winZipHash}  PhotoStudio-1.2.0-win-x64.zip\n`
      : `${goodZipHash}  PhotoStudio-1.2.0-mac-x64.zip\n${winZipHash}  PhotoStudio-1.2.0-win-x64.zip\n${dmgHash}  PhotoStudio-1.2.0-mac-x64.dmg\n`;
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(body);
    return;
  }
  if (url.pathname.startsWith('/download/')) {
    const name = decodeURIComponent(url.pathname.slice('/download/'.length));
    let buf = null;
    if (name === 'PhotoStudio-1.2.0-mac-x64.zip') buf = zipBuf;
    else if (name === 'PhotoStudio-1.2.0-win-x64.zip') buf = winZipBuf;
    else if (name === 'PhotoStudio-1.2.0-mac-x64.dmg') buf = dmgBuf;
    if (!buf) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': buf.length });
    // Stream in two chunks so progress callbacks fire before the final event.
    const half = Math.floor(buf.length / 2);
    res.write(buf.subarray(0, half));
    await new Promise((r) => setTimeout(r, 15));
    res.end(buf.subarray(half));
    return;
  }
  res.writeHead(404);
  res.end();
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
baseUrl = `http://127.0.0.1:${server.address().port}`;

const mkUpdater = (overrides = {}) => U.createUpdater(Object.assign({
  currentVersion: '1.1.0',
  platform: 'darwin',
  arch: 'x64',
  apiBase: baseUrl,
  repo: 'sungwsx/photostudio',
  configDir: path.join(tempRoot, 'config-' + crypto.randomBytes(4).toString('hex')),
  tempRoot,
  isPackaged: false
}, overrides));

/* ================================================================== */
/* 1. Semver                                                          */
/* ================================================================== */

const parsed = U.parseSemver('v1.2.3-beta.1+build7');
check('parseSemver parses v-prefixed prerelease + build metadata', parsed && parsed.major === 1 && parsed.minor === 2 && parsed.patch === 3 && parsed.pre === 'beta.1', JSON.stringify(parsed));
check('parseSemver rejects incomplete versions', U.parseSemver('1.2') === null && U.parseSemver('abc') === null);
check('compareSemver: 1.2.0 > 1.1.9', U.compareSemver('1.2.0', '1.1.9') === 1);
check('compareSemver: 1.10.0 > 1.9.0 (numeric, not lexical)', U.compareSemver('1.10.0', '1.9.0') === 1);
check('compareSemver: v-prefix and build metadata ignored', U.compareSemver('v1.1.0+build5', '1.1.0') === 0);
check('compareSemver: prerelease sorts before release', U.compareSemver('1.2.0-beta.1', '1.2.0') === -1);
check('compareSemver: prerelease numeric ordering', U.compareSemver('1.2.0-beta.2', '1.2.0-beta.10') === -1);
check('compareSemver: invalid input returns null', U.compareSemver('nope', '1.0.0') === null);
check('isNewerVersion true for newer, false for same/older/invalid',
  U.isNewerVersion('1.2.0', '1.1.0') === true &&
  U.isNewerVersion('1.1.0', '1.1.0') === false &&
  U.isNewerVersion('1.0.9', '1.1.0') === false &&
  U.isNewerVersion('x', '1.1.0') === false);

/* ================================================================== */
/* 2. Asset selection + SHA256SUMS parsing                            */
/* ================================================================== */

const releaseFixture = {
  assets: [
    { name: 'SHA256SUMS.txt', browser_download_url: 'https://example.test/SHA256SUMS.txt' },
    { name: 'PhotoStudio-1.2.0-mac-x64.zip', browser_download_url: 'https://example.test/mac.zip' },
    { name: 'PhotoStudio-1.2.0-mac-x64.dmg', browser_download_url: 'https://example.test/mac.dmg' },
    { name: 'PhotoStudio-1.2.0-mac-arm64.zip', browser_download_url: 'https://example.test/mac-arm64.zip' },
    { name: 'PhotoStudio-1.2.0-win-x64.zip', browser_download_url: 'https://example.test/win.zip' }
  ]
};
const macAsset = U.selectAsset(releaseFixture, { platform: 'darwin', arch: 'x64' });
check('darwin/x64 selects the mac zip (preferred over dmg)', macAsset && macAsset.name === 'PhotoStudio-1.2.0-mac-x64.zip' && macAsset.kind === 'zip' && macAsset.installable === true, JSON.stringify(macAsset));
const armAsset = U.selectAsset(releaseFixture, { platform: 'darwin', arch: 'arm64' });
check('darwin/arm64 selects the arm64 asset when published', armAsset && armAsset.name === 'PhotoStudio-1.2.0-mac-arm64.zip');
const winAsset = U.selectAsset(releaseFixture, { platform: 'win32', arch: 'x64' });
check('win32/x64 selects the Windows zip', winAsset && winAsset.name === 'PhotoStudio-1.2.0-win-x64.zip' && winAsset.kind === 'zip');
check('unsupported platform/arch returns null', U.selectAsset(releaseFixture, { platform: 'linux', arch: 'x64' }) === null && U.selectAsset(releaseFixture, { platform: 'darwin', arch: 'ia32' }) === null);
const dmgOnly = U.selectAsset({ assets: [{ name: 'PhotoStudio-1.2.0-mac-x64.dmg', browser_download_url: 'https://example.test/mac.dmg' }] }, { platform: 'darwin', arch: 'x64' });
check('mac dmg is selected as fallback and marked non-installable', dmgOnly && dmgOnly.kind === 'dmg' && dmgOnly.installable === false);
check('findChecksumAsset finds SHA256SUMS.txt', Boolean(U.findChecksumAsset(releaseFixture)) && U.findChecksumAsset({ assets: [{ name: 'other.txt' }] }) === null);
const sums = U.parseChecksums([
  '# comment',
  `${'a'.repeat(64)}  PhotoStudio-1.2.0-mac-x64.zip`,
  `${'B'.repeat(64)} *dist/PhotoStudio-1.2.0-win-x64.zip`,
  'not-a-checksum  ignored.bin'
].join('\n'));
check('parseChecksums parses plain, starred and path-prefixed lines (lowercased)', sums.get('PhotoStudio-1.2.0-mac-x64.zip') === 'a'.repeat(64) && sums.get('PhotoStudio-1.2.0-win-x64.zip') === 'b'.repeat(64) && !sums.has('ignored.bin') && sums.size === 2, JSON.stringify([...sums.entries()]));

/* ================================================================== */
/* 3. check() against the mock server                                 */
/* ================================================================== */

const events = [];
const updater = mkUpdater({ onEvent: (ev) => events.push(ev) });
const checkRes = await updater.check({ manual: true });
check('check() reports an available update with notes and asset', checkRes.ok === true && checkRes.status === 'update-available' && checkRes.latestVersion === '1.2.0' && /自动更新/.test(checkRes.releaseNotes) && checkRes.asset.name === 'PhotoStudio-1.2.0-mac-x64.zip' && checkRes.canInstall === true, JSON.stringify(checkRes));
check('update-available payload carries devMode and autoOpenDialog flags', checkRes.devMode === true && checkRes.autoOpenDialog === false, JSON.stringify({ devMode: checkRes.devMode, autoOpenDialog: checkRes.autoOpenDialog }));
check('check() emits checking then update-available events', events.some((e) => e.type === 'checking') && events.some((e) => e.type === 'update-available' && e.manual === true));
check('check() records release metadata in state', updater.getState().releaseUrl.includes('releases/tag/v1.2.0') && updater.getState().checksumAvailable === true);
const packagedFlag = await mkUpdater({ isPackaged: true }).check({ manual: true });
check('packaged updater enables autoOpenDialog and disables devMode', packagedFlag.devMode === false && packagedFlag.autoOpenDialog === true, JSON.stringify({ devMode: packagedFlag.devMode, autoOpenDialog: packagedFlag.autoOpenDialog }));

const upToDate = await mkUpdater({ currentVersion: '1.2.0' }).check({ manual: true });
check('check() reports up-to-date when current >= latest', upToDate.ok === true && upToDate.status === 'up-to-date', JSON.stringify(upToDate));
const newerLocal = await mkUpdater({ currentVersion: '1.3.0' }).check({ manual: true });
check('check() reports up-to-date when local build is ahead', newerLocal.status === 'up-to-date');

const offline = await mkUpdater({ apiBase: 'http://127.0.0.1:1' }).check({ manual: true });
check('offline check fails gracefully with an offline status and Chinese hint', offline.ok === false && offline.status === 'offline' && /无法连接更新服务器/.test(offline.error), JSON.stringify(offline));

mockMode = '404';
const notFound = await mkUpdater().check({ manual: true });
check('404 from the release API becomes a readable error', notFound.ok === false && notFound.status === 'error' && notFound.code === 'NO_RELEASE', JSON.stringify(notFound));
mockMode = 'badjson';
const badJson = await mkUpdater().check({ manual: true });
check('malformed release JSON becomes a readable error', badJson.ok === false && /JSON/.test(badJson.error), JSON.stringify(badJson));
mockMode = 'ok';

const linux = await mkUpdater({ platform: 'linux', arch: 'x64' }).check({ manual: true });
check('unsupported platform reports "unsupported" instead of crashing', linux.ok === false && linux.status === 'unsupported' && /没有可用的更新包/.test(linux.error), JSON.stringify(linux));

mockMode = 'no-checksums';
const noSumsUpdater = mkUpdater();
const noSums = await noSumsUpdater.check({ manual: true });
check('release without SHA256SUMS.txt disables automatic install', noSums.ok === true && noSums.checksumAvailable === false && noSums.canInstall === false, JSON.stringify(noSums));
const noSumsDl = await noSumsUpdater.download();
check('download without a checksum asset is refused', noSumsDl.ok === false && /没有可下载的更新/.test(noSumsDl.error), JSON.stringify(noSumsDl));
mockMode = 'ok';

/* skip version (auto check) */
const skipConfigDir1 = path.join(tempRoot, 'config-skip-auto');
const skipUpdater = mkUpdater({ configDir: skipConfigDir1 });
await skipUpdater.check({ manual: true });
const skipped = skipUpdater.skipVersion('1.2.0');
const skipCfg = JSON.parse(fs.readFileSync(path.join(skipConfigDir1, 'updater.json'), 'utf8'));
check('skipVersion persists to updater.json', skipped.ok === true && skipCfg.skippedVersion === '1.2.0', JSON.stringify(skipCfg));
const autoAfterSkip = await skipUpdater.check({ manual: false });
check('auto check honors the skipped version', autoAfterSkip.ok === true && autoAfterSkip.status === 'skipped', JSON.stringify(autoAfterSkip));
const manualAfterSkip = await skipUpdater.check({ manual: true });
check('manual check still shows a skipped version', manualAfterSkip.ok === true && manualAfterSkip.status === 'update-available');

/* ================================================================== */
/* 4. download() + checksum verification                              */
/* ================================================================== */

const dlEvents = [];
const dlUpdater = mkUpdater({ onEvent: (ev) => dlEvents.push(ev) });
await dlUpdater.check({ manual: true });
const dl = await dlUpdater.download();
check('download() saves the asset into a temp dir and reports success', dl.ok === true && dl.status === 'downloaded' && dl.sha256 === goodZipHash && dl.bytes === zipBuf.length && fs.existsSync(dl.filePath), JSON.stringify(dl));
check('download() writes under the configured temp root', path.resolve(dl.filePath).startsWith(path.resolve(tempRoot)), dl.filePath);
check('download() emits progress events and a final 100%', dlEvents.some((e) => e.type === 'progress' && e.percent > 0 && e.percent <= 100) && dlEvents.some((e) => e.type === 'progress' && e.percent === 100) && dlEvents.some((e) => e.type === 'downloaded'), JSON.stringify(dlEvents.map((e) => e.type)));
check('download() keeps the verified sha256 in state', dlUpdater.getState().downloaded && dlUpdater.getState().downloaded.sha256 === goodZipHash);
const verified = await U.verifyFile(dl.filePath, goodZipHash);
check('verifyFile() confirms the downloaded file', verified.ok === true && verified.actual === goodZipHash);
const wrongVerify = await U.verifyFile(dl.filePath, 'f'.repeat(64));
check('verifyFile() rejects a wrong checksum', wrongVerify.ok === false && wrongVerify.actual === goodZipHash);

mockMode = 'bad-checksum';
const badTemp = path.join(tempRoot, 'bad-temp');
fs.mkdirSync(badTemp, { recursive: true });
const badDlUpdater = mkUpdater({ tempRoot: badTemp });
await badDlUpdater.check({ manual: true });
const badDl = await badDlUpdater.download();
check('checksum mismatch refuses the download', badDl.ok === false && badDl.code === 'CHECKSUM_MISMATCH' && badDl.status === 'checksum-failed' && /校验失败/.test(badDl.error), JSON.stringify(badDl));
check('checksum mismatch deletes the downloaded archive', fs.readdirSync(badTemp).length === 0 && badDlUpdater.getState().downloaded === null && badDlUpdater.getState().status === 'checksum-failed', JSON.stringify(fs.readdirSync(badTemp)));
check('checksum mismatch is reported in events', badDlUpdater.getState().error.includes('SHA256'));
mockMode = 'ok';

/* checksum file without an entry for the selected asset */
mockMode = 'missing-entry';
const missingEntryUpdater = mkUpdater();
await missingEntryUpdater.check({ manual: true });
const missingEntryDl = await missingEntryUpdater.download();
check('missing SHA256SUMS entry refuses the download', missingEntryDl.ok === false && missingEntryDl.code === 'CHECKSUM_MISSING' && /没有.*校验值/.test(missingEntryDl.error), JSON.stringify(missingEntryDl));
mockMode = 'ok';

/* ================================================================== */
/* 5. Staged install, dev mode, helper scripts                        */
/* ================================================================== */

let spawnCalls = [];
const devUpdater = mkUpdater({ isPackaged: false, spawnImpl: (...args) => { spawnCalls.push(args); return { on() {}, unref() {} }; } });
await devUpdater.check({ manual: true });
const devDl = await devUpdater.download();
check('dev mode can download and verify an update', devDl.ok === true);
const devInstall = await devUpdater.install();
check('dev mode install only prompts and does not spawn a helper', devInstall.ok === true && devInstall.devMode === true && devInstall.staged === false && /开发模式/.test(devInstall.message) && spawnCalls.length === 0, JSON.stringify(devInstall));

const fakeAppRoot = path.join(tempRoot, 'FakeApps');
const targetApp = path.join(fakeAppRoot, 'PhotoStudio.app');
fs.mkdirSync(path.join(targetApp, 'Contents', 'MacOS'), { recursive: true });
fs.writeFileSync(path.join(targetApp, 'Contents', 'Info.plist'), 'old');
const fakeExec = path.join(targetApp, 'Contents', 'MacOS', 'PhotoStudio');
const fakeMacExtract = async (_archivePath, stageDir) => {
  const stagedContents = path.join(stageDir, 'PhotoStudio.app', 'Contents');
  await fsp.mkdir(stagedContents, { recursive: true });
  await fsp.writeFile(path.join(stagedContents, 'Info.plist'), 'new');
  return { ok: true };
};
const macInstallOptions = process.platform === 'win32' ? { appPath: targetApp, extractImpl: fakeMacExtract } : {};

const packagedUpdater = mkUpdater({
  isPackaged: true,
  execPath: fakeExec,
  pid: 4242,
  spawnImpl: (...args) => { spawnCalls.push(args); return { on() {}, unref() {} }; },
  ...macInstallOptions
});
await packagedUpdater.check({ manual: true });
const packagedDl = await packagedUpdater.download();
check('packaged updater downloads the mac zip', packagedDl.ok === true);
const prep = await packagedUpdater.prepareInstall();
check('macOS prepareInstall extracts the app bundle into staging', prep.ok === true && prep.staged === true && prep.platform === 'darwin' && fs.existsSync(path.join(prep.stagedApp, 'Contents', 'Info.plist')), JSON.stringify(prep));
check('macOS prepareInstall targets the running .app bundle', prep.targetApp === targetApp && prep.stagedApp.endsWith('PhotoStudio.app'), `${prep.targetApp} vs ${targetApp}`);
const macHelperExecutable = process.platform === 'win32' || (fs.statSync(prep.helperPath).mode & 0o111) !== 0;
check('macOS helper script exists, is executable and swaps after exit', fs.existsSync(prep.helperPath) && macHelperExecutable && /kill -0/.test(fs.readFileSync(prep.helperPath, 'utf8')) && /open /.test(fs.readFileSync(prep.helperPath, 'utf8')) && fs.readFileSync(prep.helperPath, 'utf8').includes('PID=4242'));
const spawnBefore = spawnCalls.length;
const [installed, installedAgain] = await Promise.all([packagedUpdater.install(), packagedUpdater.install()]);
check('install() is idempotent and spawns the detached macOS helper once',
  installed.ok === true && installedAgain.ok === true && installed.installing === true &&
  spawnCalls.length === spawnBefore + 1 && spawnCalls[spawnCalls.length - 1][0] === '/bin/bash',
  JSON.stringify({ installed, installedAgain, spawnCount: spawnCalls.length - spawnBefore }));

const spawnErrorUpdater = mkUpdater({
  isPackaged: true,
  execPath: fakeExec,
  pid: 5151,
  ...macInstallOptions,
  spawnImpl: () => {
    const child = new EventEmitter();
    process.nextTick(() => child.emit('error', Object.assign(new Error('spawn helper ENOENT'), { code: 'ENOENT' })));
    return child;
  }
});
await spawnErrorUpdater.check({ manual: true });
await spawnErrorUpdater.download();
const spawnErrorInstall = await spawnErrorUpdater.install();
check('asynchronous spawn errors reject install and leave the app in an error state',
  spawnErrorInstall.ok === false && spawnErrorInstall.code === 'HELPER_FAILED' &&
  spawnErrorUpdater.getState().status === 'error' && /ENOENT/.test(spawnErrorInstall.error),
  JSON.stringify({ spawnErrorInstall, state: spawnErrorUpdater.getState() }));

const spawnTimeoutUpdater = mkUpdater({
  isPackaged: true,
  execPath: fakeExec,
  pid: 5252,
  spawnWaitMs: 20,
  ...macInstallOptions,
  spawnImpl: () => new EventEmitter()
});
await spawnTimeoutUpdater.check({ manual: true });
await spawnTimeoutUpdater.download();
const spawnTimeoutInstall = await spawnTimeoutUpdater.install();
check('a helper that never emits spawn or error fails instead of reporting success',
  spawnTimeoutInstall.ok === false &&
  spawnTimeoutInstall.code === 'HELPER_FAILED' &&
  spawnTimeoutUpdater.getState().status === 'error' &&
  /超时/.test(spawnTimeoutInstall.error),
  JSON.stringify({ spawnTimeoutInstall, state: spawnTimeoutUpdater.getState() }));

/* tampered download is refused at install time */
const tamperedUpdater = mkUpdater({ isPackaged: true, execPath: fakeExec, pid: 1, spawnImpl: () => ({ on() {}, unref() {} }) });
await tamperedUpdater.check({ manual: true });
const tamperedDl = await tamperedUpdater.download();
fs.appendFileSync(tamperedDl.filePath, 'tampered');
const tamperedInstall = await tamperedUpdater.prepareInstall();
check('install re-verifies SHA-256 and refuses a tampered file', tamperedInstall.ok === false && tamperedInstall.code === 'CHECKSUM_MISMATCH' && /校验失败/.test(tamperedInstall.error), JSON.stringify(tamperedInstall));
const tamperedFull = await tamperedUpdater.install();
check('install() never spawns a helper for a tampered file', tamperedFull.ok === false && tamperedFull.code === 'CHECKSUM_MISMATCH');

/* dmg-only release */
mockMode = 'dmg-only';
const dmgUpdater = mkUpdater({ isPackaged: true, execPath: fakeExec, pid: 1 });
await dmgUpdater.check({ manual: true });
const dmgDl = await dmgUpdater.download();
check('dmg fallback asset downloads and verifies', dmgDl.ok === true && dmgDl.installable === false, JSON.stringify(dmgDl));
const dmgInstall = await dmgUpdater.prepareInstall();
check('dmg install is refused with a manual-install hint', dmgInstall.ok === false && dmgInstall.code === 'NOT_INSTALLABLE' && /手动/.test(dmgInstall.error), JSON.stringify(dmgInstall));
const dmgFullInstall = await dmgUpdater.install();
const dmgStateAfterFailure = dmgUpdater.getState().status;
mockMode = 'ok';
const dmgRetryCheck = await dmgUpdater.check({ manual: true });
check('install() marks non-verification preparation failures as error and permits a fresh check',
  dmgFullInstall.ok === false &&
  dmgFullInstall.code === 'NOT_INSTALLABLE' &&
  dmgStateAfterFailure === 'error' &&
  dmgRetryCheck.ok === true &&
  dmgRetryCheck.status === 'update-available' &&
  dmgRetryCheck.asset.name === 'PhotoStudio-1.2.0-mac-x64.zip',
  JSON.stringify({ dmgFullInstall, dmgStateAfterFailure, dmgRetryCheck }));

/* Windows helper generation */
const winUpdater = mkUpdater({ platform: 'win32', arch: 'x64', isPackaged: true, appPath: 'C:\\PhotoStudio\\PhotoStudio-win-x64', pid: 777 });
await winUpdater.check({ manual: true });
const winDl = await winUpdater.download();
check('Windows updater downloads the win-x64 zip', winDl.ok === true && winDl.fileName === 'PhotoStudio-1.2.0-win-x64.zip', JSON.stringify(winDl));
const winPrep = await winUpdater.prepareInstall();
const ps1Text = winPrep.ok ? fs.readFileSync(winPrep.ps1Path, 'utf8') : '';
check('Windows prepareInstall writes a .cmd + PowerShell helper', winPrep.ok === true && winPrep.prepared === true && winPrep.helperPath.endsWith('install.cmd') && fs.existsSync(winPrep.helperPath) && fs.existsSync(winPrep.ps1Path), JSON.stringify(winPrep));
check('Windows helper waits for exit, expands, swaps and restarts', /Expand-Archive/.test(ps1Text) && /Move-Item/.test(ps1Text) && /Start-Process/.test(ps1Text) && /\$pidToWait = 777/.test(ps1Text) && ps1Text.includes('PhotoStudio-win-x64'), ps1Text.slice(0, 200));
check('Windows cmd wrapper invokes PowerShell with the script path', /powershell/i.test(fs.readFileSync(winPrep.helperPath, 'utf8')) && fs.readFileSync(winPrep.helperPath, 'utf8').includes('install.ps1'));

/* script quoting */
const macScript = U.buildMacInstallScript({ pid: 9, stagedApp: "/tmp/My App's/PhotoStudio.app", targetApp: "/Applications/My App's.app" });
check('macOS helper script quotes paths with spaces and apostrophes', macScript.includes("'/tmp/My App'\\''s/PhotoStudio.app'") && macScript.includes("'/Applications/My App'\\''s.app'"), macScript.slice(0, 200));
const winScript = U.buildWindowsInstallScript({ pid: 9, archivePath: "C:\\Temp\\O'Brien\\update.zip", targetDir: 'C:\\Program Files\\PhotoStudio', stagingDir: 'C:\\Temp\\stage' });
check('Windows helper script quotes paths with spaces and apostrophes', winScript.includes("'C:\\Temp\\O''Brien\\update.zip'") && winScript.includes("'C:\\Program Files\\PhotoStudio'"), winScript.slice(0, 200));

/* resolveAppTarget */
check('resolveAppTarget finds the .app bundle from the mac executable path', U.resolveAppTarget({ platform: 'darwin', execPath: '/Applications/PhotoStudio.app/Contents/MacOS/PhotoStudio' }) === '/Applications/PhotoStudio.app');
check('resolveAppTarget returns the exe directory on Windows', U.resolveAppTarget({ platform: 'win32', execPath: 'C:\\PhotoStudio\\PhotoStudio.exe' }) === 'C:\\PhotoStudio');

/* skip persistence file check */
const skipConfigDir = path.join(tempRoot, 'config-skip');
const skipCheckUpdater = mkUpdater({ configDir: skipConfigDir });
skipCheckUpdater.skipVersion('1.2.0');
const cfg = JSON.parse(fs.readFileSync(path.join(skipConfigDir, 'updater.json'), 'utf8'));
check('skipVersion writes skippedVersion into updater.json', cfg.skippedVersion === '1.2.0', JSON.stringify(cfg));
const reloaded = mkUpdater({ configDir: skipConfigDir });
check('skipped version is loaded from disk on the next run', reloaded.getState().skippedVersion === '1.2.0' && reloaded.isSkipped('v1.2.0') === true);

/* ================================================================== */
/* 6. Injected fetch, retries, auto propagation, TLS error mapping     */
/* ================================================================== */

const autoBase = { ok: true, status: 'update-available', canInstall: true, devMode: false, autoOpenDialog: true };
check('shouldAutoDownloadUpdate allows a packaged, installable, auto-open update',
  U.shouldAutoDownloadUpdate(autoBase, {}) === true);
check('shouldAutoDownloadUpdate allows devMode when autoOpenDialog is explicitly enabled',
  U.shouldAutoDownloadUpdate({ ...autoBase, devMode: true }, {}) === true);
check('shouldAutoDownloadUpdate honors PHOTOSTUDIO_UPDATE_AUTODOWNLOAD=0',
  U.shouldAutoDownloadUpdate(autoBase, { PHOTOSTUDIO_UPDATE_AUTODOWNLOAD: '0' }) === false);
check('shouldAutoDownloadUpdate rejects missing checksum, no auto-open and non-update states',
  U.shouldAutoDownloadUpdate({ ...autoBase, canInstall: false }, {}) === false &&
  U.shouldAutoDownloadUpdate({ ...autoBase, autoOpenDialog: false }, {}) === false &&
  U.shouldAutoDownloadUpdate({ ...autoBase, status: 'up-to-date' }, {}) === false &&
  U.shouldAutoDownloadUpdate({ ...autoBase, ok: false }, {}) === false);

let injectedCalls = { api: 0, sums: 0, asset: 0 };
const retryingFetch = async (url, init) => {
  if (url.includes('/releases/latest')) {
    injectedCalls.api++;
    if (injectedCalls.api < 3) {
      throw Object.assign(new Error('net::ERR_CONNECTION_CLOSED'), { code: 'ERR_CONNECTION_CLOSED' });
    }
  } else if (url.endsWith('/SHA256SUMS.txt')) {
    injectedCalls.sums++;
    if (injectedCalls.sums < 2) {
      throw Object.assign(new Error('write EPROTO TLSV1_ALERT_INTERNAL_ERROR'), { code: 'EPROTO' });
    }
  } else if (url.endsWith('/PhotoStudio-1.2.0-mac-x64.zip')) {
    injectedCalls.asset++;
    if (injectedCalls.asset < 2) {
      throw Object.assign(new Error('net::ERR_CONNECTION_CLOSED'), { code: 'ERR_CONNECTION_CLOSED' });
    }
  }
  return fetch(url, init);
};

const autoEvents = [];
let autoSpawnCalls = 0;
const autoUpdater = mkUpdater({
  isPackaged: true,
  fetchImpl: retryingFetch,
  retryAttempts: 3,
  retryBaseDelayMs: 1,
  onEvent: (ev) => autoEvents.push(ev),
  spawnImpl: (...args) => { autoSpawnCalls++; return { on() {}, unref() {} }; }
});
const injectedCheck = await autoUpdater.check({ manual: false });
check('injected fetch retries transient API failures and succeeds',
  injectedCheck.ok === true && injectedCheck.status === 'update-available' && injectedCalls.api === 3,
  JSON.stringify(injectedCalls));

const autoDownload = await autoUpdater.download({ auto: true });
const autoState = autoUpdater.getState();
check('download({auto:true}) retries checksum + asset and streams progress with auto=true',
  autoDownload.ok === true && autoDownload.auto === true &&
  autoState.auto === true && autoState.downloaded && autoState.downloaded.auto === true &&
  injectedCalls.sums === 2 && injectedCalls.asset === 2 &&
  autoEvents.some((e) => e.type === 'downloading' && e.auto === true) &&
  autoEvents.some((e) => e.type === 'progress' && e.auto === true && e.percent > 0) &&
  autoEvents.some((e) => e.type === 'downloaded' && e.auto === true),
  JSON.stringify({ autoDownload, autoState, injectedCalls }));
check('auto download stops at downloaded and never spawns the install helper',
  autoState.status === 'downloaded' && autoSpawnCalls === 0);

const autoDownloadAgain = await autoUpdater.download({ auto: true });
check('repeating download({auto:true}) reuses the verified archive without downloading again',
  autoDownloadAgain.ok === true && autoDownloadAgain.auto === true && injectedCalls.asset === 2,
  JSON.stringify({ autoDownloadAgain, injectedCalls }));

let tlsAttempts = 0;
const tlsUpdater = mkUpdater({
  fetchImpl: async () => {
    tlsAttempts++;
    throw Object.assign(new Error('write EPROTO TLSV1_ALERT_INTERNAL_ERROR'), { code: 'EPROTO' });
  },
  retryAttempts: 3,
  retryBaseDelayMs: 1
});
const tlsFailure = await tlsUpdater.check({ manual: false });
check('TLS/EPROTO failures retry then map to a clear Chinese proxy/network hint',
  tlsAttempts === 3 && tlsFailure.ok === false && tlsFailure.status === 'offline' &&
  tlsFailure.code === 'TLS_FAILED' && /TLS 握手失败/.test(tlsFailure.error) &&
  /系统代理/.test(tlsFailure.error) && !/EPROTO/.test(tlsFailure.error),
  JSON.stringify({ tlsAttempts, tlsFailure }));

let closedAttempts = 0;
const closedUpdater = mkUpdater({
  fetchImpl: async () => {
    closedAttempts++;
    throw Object.assign(new Error('net::ERR_CONNECTION_CLOSED'), { code: 'ERR_CONNECTION_CLOSED' });
  },
  retryAttempts: 2,
  retryBaseDelayMs: 1
});
const closedFailure = await closedUpdater.check({ manual: false });
check('ERR_CONNECTION_CLOSED retries then maps to a clear Chinese interruption hint',
  closedAttempts === 2 && closedFailure.ok === false && closedFailure.status === 'offline' &&
  closedFailure.code === 'CONNECTION_FAILED' && /连接被中断/.test(closedFailure.error) &&
  /系统代理/.test(closedFailure.error),
  JSON.stringify({ closedAttempts, closedFailure }));

let insecureFetchCalls = 0;
const insecureUpdater = mkUpdater({
  apiBase: 'http://updates.example.test',
  fetchImpl: async (url, init) => {
    insecureFetchCalls++;
    return fetch(url, init);
  },
  retryAttempts: 1,
  retryBaseDelayMs: 1
});
const insecureResult = await insecureUpdater.check({
  manual: true,
  timeoutMs: 1000
});
check('injected fetch path rejects non-loopback HTTP update URLs before networking',
  insecureFetchCalls === 0 && insecureResult.ok === false && insecureResult.status === 'error' &&
  insecureResult.code === 'INSECURE_URL' && /HTTPS/.test(insecureResult.error),
  JSON.stringify({ insecureFetchCalls, insecureResult }));

let overlappingCheckCalls = 0;
let releaseOverlappingCheck;
const overlappingCheckGate = new Promise((resolve) => { releaseOverlappingCheck = resolve; });
const overlappingUpdater = mkUpdater({
  retryAttempts: 1,
  fetchImpl: async (url, init) => {
    overlappingCheckCalls++;
    await overlappingCheckGate;
    return fetch(url, init);
  }
});
const overlappingAuto = overlappingUpdater.check({ manual: false });
const overlappingManual = overlappingUpdater.check({ manual: true });
releaseOverlappingCheck();
const [overlappingAutoResult, overlappingManualResult] = await Promise.all([overlappingAuto, overlappingManual]);
check('overlapping automatic and manual checks share one in-flight request',
  overlappingCheckCalls === 1 &&
  overlappingAutoResult.ok === true &&
  overlappingManualResult.ok === true &&
  overlappingAutoResult.status === 'update-available' &&
  overlappingManualResult.status === 'update-available',
  JSON.stringify({ overlappingCheckCalls, overlappingAutoResult, overlappingManualResult }));

const autoFirstSkipDir = path.join(tempRoot, 'config-auto-first-skip');
mkUpdater({ configDir: autoFirstSkipDir }).skipVersion('1.2.0');
let autoFirstSkipCalls = { api: 0, download: 0 };
const autoFirstSkipUpdater = mkUpdater({
  configDir: autoFirstSkipDir,
  retryAttempts: 1,
  fetchImpl: async (url, init) => {
    if (url.includes('/releases/latest')) autoFirstSkipCalls.api++;
    else autoFirstSkipCalls.download++;
    return fetch(url, init);
  }
});
const autoFirstSkipAuto = autoFirstSkipUpdater.check({ manual: false });
const autoFirstSkipManual = autoFirstSkipUpdater.check({ manual: true });
const [autoFirstSkipAutoResult, autoFirstSkipManualResult] = await Promise.all([
  autoFirstSkipAuto,
  autoFirstSkipManual
]);
const autoFirstSkipDownload = await autoFirstSkipUpdater.download();
check('auto-first concurrent check preserves skip for auto while manual sees the update and can download it',
  autoFirstSkipCalls.api === 1 &&
  autoFirstSkipCalls.download === 2 &&
  autoFirstSkipAutoResult.status === 'skipped' &&
  autoFirstSkipManualResult.status === 'update-available' &&
  autoFirstSkipManualResult.auto === false &&
  autoFirstSkipDownload.ok === true &&
  autoFirstSkipDownload.status === 'downloaded',
  JSON.stringify({
    autoFirstSkipCalls,
    autoFirstSkipAutoResult,
    autoFirstSkipManualResult,
    autoFirstSkipDownload
  }));

const manualFirstSkipDir = path.join(tempRoot, 'config-manual-first-skip');
mkUpdater({ configDir: manualFirstSkipDir }).skipVersion('1.2.0');
let manualFirstSkipCalls = 0;
const manualFirstSkipUpdater = mkUpdater({
  configDir: manualFirstSkipDir,
  retryAttempts: 1,
  fetchImpl: async (url, init) => {
    manualFirstSkipCalls++;
    return fetch(url, init);
  }
});
const manualFirstSkipManual = manualFirstSkipUpdater.check({ manual: true });
const manualFirstSkipAuto = manualFirstSkipUpdater.check({ manual: false });
const [manualFirstSkipManualResult, manualFirstSkipAutoResult] = await Promise.all([
  manualFirstSkipManual,
  manualFirstSkipAuto
]);
check('manual-first concurrent check keeps skipped auto result and never auto-downloads a skipped version',
  manualFirstSkipCalls === 1 &&
  manualFirstSkipManualResult.status === 'update-available' &&
  manualFirstSkipAutoResult.status === 'skipped' &&
  U.shouldAutoDownloadUpdate(manualFirstSkipAutoResult, {}) === false &&
  manualFirstSkipUpdater.getState().status === 'update-available',
  JSON.stringify({
    manualFirstSkipCalls,
    manualFirstSkipManualResult,
    manualFirstSkipAutoResult
  }));

let gatedDownloadCalls = { api: 0, sums: 0, asset: 0 };
let releaseGatedDownload;
const gatedDownloadGate = new Promise((resolve) => { releaseGatedDownload = resolve; });
const gatedDownloadUpdater = mkUpdater({
  retryAttempts: 1,
  fetchImpl: async (url, init) => {
    if (url.includes('/releases/latest')) gatedDownloadCalls.api++;
    else if (url.endsWith('/SHA256SUMS.txt')) gatedDownloadCalls.sums++;
    else if (url.endsWith('/PhotoStudio-1.2.0-mac-x64.zip')) {
      gatedDownloadCalls.asset++;
      if (gatedDownloadCalls.asset === 1) await gatedDownloadGate;
    }
    return fetch(url, init);
  }
});
await gatedDownloadUpdater.check({ manual: true });
const pendingManualDownload = gatedDownloadUpdater.download({ auto: false });
const autoCheckDuringDownload = await gatedDownloadUpdater.check({ manual: false });
const autoDownloadDuringManual = gatedDownloadUpdater.download({ auto: true });
const sharedDownloadPromise = autoDownloadDuringManual === pendingManualDownload;
releaseGatedDownload();
const [manualDownloadResult, joinedDownloadResult] = await Promise.all([
  pendingManualDownload,
  autoDownloadDuringManual
]);
check('automatic check/download during a manual download shares the active download without extra requests',
  gatedDownloadCalls.api === 1 &&
  gatedDownloadCalls.sums === 1 &&
  gatedDownloadCalls.asset === 1 &&
  autoCheckDuringDownload.status === 'downloading' &&
  sharedDownloadPromise &&
  manualDownloadResult.ok === true &&
  joinedDownloadResult.ok === true &&
  joinedDownloadResult.auto === false,
  JSON.stringify({
    gatedDownloadCalls,
    autoCheckDuringDownload,
    sharedDownloadPromise,
    manualDownloadResult,
    joinedDownloadResult
  }));

async function nakedNetworkFailure(message) {
  let attempts = 0;
  const updater = mkUpdater({
    fetchImpl: async () => {
      attempts++;
      throw new Error(message);
    },
    retryAttempts: 3,
    retryBaseDelayMs: 1
  });
  const result = await updater.check({ manual: false });
  return { attempts, result };
}
const tunnelFailure = await nakedNetworkFailure('net::ERR_TUNNEL_CONNECTION_FAILED');
check('bare Electron net::ERR_TUNNEL_CONNECTION_FAILED retries and maps to a proxy hint',
  tunnelFailure.attempts === 3 &&
  tunnelFailure.result.status === 'offline' &&
  tunnelFailure.result.code === 'PROXY_FAILED' &&
  /系统代理/.test(tunnelFailure.result.error),
  JSON.stringify(tunnelFailure));
const dnsFailure = await nakedNetworkFailure('net::ERR_NAME_NOT_RESOLVED');
check('bare Electron DNS failures retry and map to the offline state',
  dnsFailure.attempts === 3 &&
  dnsFailure.result.status === 'offline' &&
  dnsFailure.result.code === 'OFFLINE',
  JSON.stringify(dnsFailure));
const disconnectedFailure = await nakedNetworkFailure('net::ERR_INTERNET_DISCONNECTED');
check('bare Electron disconnected-network failures retry and map to the offline state',
  disconnectedFailure.attempts === 3 &&
  disconnectedFailure.result.status === 'offline' &&
  disconnectedFailure.result.code === 'OFFLINE',
  JSON.stringify(disconnectedFailure));
const lengthMismatchFailure = await nakedNetworkFailure('net::ERR_CONTENT_LENGTH_MISMATCH');
check('bare Electron content-length mismatches retry and map to the offline state',
  lengthMismatchFailure.attempts === 3 &&
  lengthMismatchFailure.result.status === 'offline' &&
  lengthMismatchFailure.result.code === 'OFFLINE',
  JSON.stringify(lengthMismatchFailure));
const emptyResponseFailure = await nakedNetworkFailure('net::ERR_EMPTY_RESPONSE');
check('bare Electron empty responses retry and map to the offline state',
  emptyResponseFailure.attempts === 3 &&
  emptyResponseFailure.result.status === 'offline' &&
  emptyResponseFailure.result.code === 'OFFLINE',
  JSON.stringify(emptyResponseFailure));

let redirectCheckCalls = 0;
const redirectCheckUpdater = mkUpdater({
  apiBase: 'https://updates.example.test',
  retryAttempts: 3,
  retryBaseDelayMs: 1,
  fetchImpl: async () => {
    redirectCheckCalls++;
    return new Response(null, {
      status: 302,
      headers: { location: 'http://insecure.example.test/release.json' }
    });
  }
});
const redirectCheckResult = await redirectCheckUpdater.check({ manual: false });
check('fetch redirects from HTTPS to plain HTTP are rejected before following and are not retried',
  redirectCheckCalls === 1 &&
  redirectCheckResult.ok === false &&
  redirectCheckResult.status === 'error' &&
  redirectCheckResult.code === 'INSECURE_URL' &&
  /HTTPS/.test(redirectCheckResult.error),
  JSON.stringify({ redirectCheckCalls, redirectCheckResult }));

function redirectRelease(prefix) {
  return {
    tag_name: 'v1.2.0',
    name: 'PhotoStudio 1.2.0',
    body: '',
    html_url: 'https://github.com/sungwsx/photostudio/releases/tag/v1.2.0',
    assets: [
      {
        name: 'SHA256SUMS.txt',
        browser_download_url: `${prefix}/SHA256SUMS.txt`
      },
      {
        name: 'PhotoStudio-1.2.0-mac-x64.zip',
        browser_download_url: `${prefix}/PhotoStudio-1.2.0-mac-x64.zip`
      }
    ]
  };
}
const jsonResponse = (value) => new Response(JSON.stringify(value), {
  status: 200,
  headers: { 'content-type': 'application/json' }
});

let checksumRedirectCalls = { api: 0, sums: 0, asset: 0 };
const checksumRedirectUpdater = mkUpdater({
  apiBase: 'https://updates.example.test',
  tempRoot: path.join(tempRoot, 'redirect-checksum'),
  retryAttempts: 3,
  retryBaseDelayMs: 1,
  fetchImpl: async (url) => {
    if (url.includes('/releases/latest')) {
      checksumRedirectCalls.api++;
      return jsonResponse(redirectRelease('https://updates.example.test'));
    }
    if (url.endsWith('/SHA256SUMS.txt')) {
      checksumRedirectCalls.sums++;
      return new Response(null, {
        status: 302,
        headers: { location: 'http://insecure.example.test/SHA256SUMS.txt' }
      });
    }
    checksumRedirectCalls.asset++;
    throw new Error('asset should not be requested');
  }
});
await checksumRedirectUpdater.check({ manual: true });
const checksumRedirectResult = await checksumRedirectUpdater.download();
check('checksum download rejects an HTTPS-to-HTTP redirect without retrying or fetching the asset',
  checksumRedirectCalls.api === 1 &&
  checksumRedirectCalls.sums === 1 &&
  checksumRedirectCalls.asset === 0 &&
  checksumRedirectResult.ok === false &&
  checksumRedirectResult.code === 'INSECURE_URL' &&
  /HTTPS/.test(checksumRedirectResult.error),
  JSON.stringify({ checksumRedirectCalls, checksumRedirectResult }));

let assetRedirectCalls = { api: 0, sums: 0, asset: 0 };
const assetRedirectUpdater = mkUpdater({
  apiBase: 'https://updates.example.test',
  tempRoot: path.join(tempRoot, 'redirect-asset'),
  retryAttempts: 3,
  retryBaseDelayMs: 1,
  fetchImpl: async (url) => {
    if (url.includes('/releases/latest')) {
      assetRedirectCalls.api++;
      return jsonResponse(redirectRelease('https://updates.example.test'));
    }
    if (url.endsWith('/SHA256SUMS.txt')) {
      assetRedirectCalls.sums++;
      return new Response(`${goodZipHash}  PhotoStudio-1.2.0-mac-x64.zip\n`, { status: 200 });
    }
    if (url.endsWith('/PhotoStudio-1.2.0-mac-x64.zip')) {
      assetRedirectCalls.asset++;
      return new Response(null, {
        status: 302,
        headers: { location: 'http://insecure.example.test/PhotoStudio-1.2.0-mac-x64.zip' }
      });
    }
    throw new Error('unexpected URL: ' + url);
  }
});
fs.mkdirSync(path.join(tempRoot, 'redirect-asset'), { recursive: true });
await assetRedirectUpdater.check({ manual: true });
const assetRedirectResult = await assetRedirectUpdater.download();
check('asset download rejects an HTTPS-to-HTTP redirect without retrying the download',
  assetRedirectCalls.api === 1 &&
  assetRedirectCalls.sums === 1 &&
  assetRedirectCalls.asset === 1 &&
  assetRedirectResult.ok === false &&
  assetRedirectResult.code === 'INSECURE_URL' &&
  /HTTPS/.test(assetRedirectResult.error),
  JSON.stringify({ assetRedirectCalls, assetRedirectResult }));

check('createElectronRequestFetch returns null when Electron net.request is unavailable',
  U.createElectronRequestFetch(null) === null &&
  U.createElectronRequestFetch({}) === null);

let electronRedirectOptions = null;
const electronRedirectRequest = new EventEmitter();
electronRedirectRequest.end = () => {
  process.nextTick(() => electronRedirectRequest.emit(
    'redirect',
    302,
    'GET',
    'https://release-assets.example.test/next.zip',
    { location: ['https://release-assets.example.test/next.zip'] }
  ));
};
electronRedirectRequest.abort = () => {};
const electronRedirectFetch = U.createElectronRequestFetch({
  request: (options) => {
    electronRedirectOptions = options;
    return electronRedirectRequest;
  }
});
const electronRedirectResponse = await electronRedirectFetch('https://api.example.test/releases/latest', {
  headers: { 'X-Test': 'yes' },
  redirect: 'follow'
});
check('Electron net.request adapter forces manual redirects and exposes the redirect target',
  electronRedirectOptions.redirect === 'manual' &&
  electronRedirectOptions.credentials === 'omit' &&
  electronRedirectOptions.headers['X-Test'] === 'yes' &&
  electronRedirectResponse.status === 302 &&
  electronRedirectResponse.headers.get('location') === 'https://release-assets.example.test/next.zip',
  JSON.stringify({ electronRedirectOptions, electronRedirectResponse }).slice(0, 500));

const electronResponseBody = new PassThrough();
electronResponseBody.statusCode = 200;
electronResponseBody.headers = {
  'content-type': ['text/plain'],
  'content-length': ['5']
};
const electronResponseRequest = new EventEmitter();
electronResponseRequest.end = () => {
  process.nextTick(() => {
    electronResponseRequest.emit('response', electronResponseBody);
    electronResponseBody.end('hello');
  });
};
electronResponseRequest.abort = () => {};
const electronResponseFetch = U.createElectronRequestFetch({
  request: () => electronResponseRequest
});
const electronResponse = await electronResponseFetch('https://api.example.test/releases/latest');
const electronChunks = [];
for await (const chunk of electronResponse.body) electronChunks.push(Buffer.from(chunk));
check('Electron net.request adapter streams response bodies and normalizes headers',
  electronResponse.status === 200 &&
  electronResponse.headers.get('content-length') === '5' &&
  Buffer.concat(electronChunks).toString() === 'hello',
  JSON.stringify({ status: electronResponse.status, length: electronResponse.headers.get('content-length') }));

const preAbortedController = new AbortController();
preAbortedController.abort();
let preAbortedRequests = 0;
const preAbortedFetch = U.createElectronRequestFetch({
  request: () => {
    preAbortedRequests++;
    return new EventEmitter();
  }
});
let preAbortedError = null;
try {
  await preAbortedFetch('https://api.example.test/releases/latest', { signal: preAbortedController.signal });
} catch (err) {
  preAbortedError = err;
}
check('Electron net.request adapter rejects an already-aborted signal before networking',
  preAbortedRequests === 0 && preAbortedError && preAbortedError.name === 'AbortError',
  JSON.stringify({ preAbortedRequests, preAbortedError: preAbortedError && preAbortedError.name }));

const streamingBody = new PassThrough();
streamingBody.statusCode = 200;
streamingBody.headers = {};
let streamingAbortCalls = 0;
const streamingRequest = new EventEmitter();
streamingRequest.end = () => {
  process.nextTick(() => streamingRequest.emit('response', streamingBody));
};
streamingRequest.abort = () => { streamingAbortCalls++; };
const streamingFetch = U.createElectronRequestFetch({
  request: () => streamingRequest
});
const streamingController = new AbortController();
const streamingResponse = await streamingFetch('https://api.example.test/releases/latest', {
  signal: streamingController.signal
});
let streamingError = null;
const consumeStreamingBody = (async () => {
  try {
    for await (const _chunk of streamingResponse.body) { /* wait for abort */ }
  } catch (err) {
    streamingError = err;
  }
})();
streamingController.abort();
await consumeStreamingBody;
check('Electron net.request adapter aborts and destroys an in-flight response body',
  streamingAbortCalls === 1 && streamingError && streamingError.name === 'AbortError',
  JSON.stringify({ streamingAbortCalls, streamingError: streamingError && streamingError.name }));

const stubbornSource = new Readable({
  read() {},
  destroy(_err, callback) { callback(); }
});
stubbornSource.statusCode = 200;
stubbornSource.headers = {};
const stubbornRequest = new EventEmitter();
stubbornRequest.end = () => {
  process.nextTick(() => stubbornRequest.emit('response', stubbornSource));
};
stubbornRequest.abort = () => {};
const stubbornFetch = U.createElectronRequestFetch({
  request: () => stubbornRequest
});
const stubbornController = new AbortController();
const stubbornResponse = await stubbornFetch('https://api.example.test/releases/latest', {
  signal: stubbornController.signal
});
let stubbornError = null;
const consumeStubbornBody = (async () => {
  try {
    for await (const _chunk of stubbornResponse.body) { /* wait for abort */ }
  } catch (err) {
    stubbornError = err;
  }
})();
await new Promise((resolve) => setTimeout(resolve, 10));
stubbornController.abort();
await Promise.race([
  consumeStubbornBody,
  new Promise((resolve) => setTimeout(resolve, 300))
]);
try { stubbornSource.destroy(); } catch (_) { /* ignore */ }
check('Electron net.request adapter times out response bodies even when the source ignores destroy errors',
  stubbornError &&
  stubbornError.name === 'AbortError',
  JSON.stringify({ stubbornError: stubbornError && stubbornError.name }));

let pendingAbortCalls = 0;
const pendingAbortRequest = new EventEmitter();
pendingAbortRequest.end = () => {
  process.nextTick(() => pendingAbortRequest.emit('close'));
};
pendingAbortRequest.abort = () => { pendingAbortCalls++; };
const pendingAbortFetch = U.createElectronRequestFetch({
  request: () => pendingAbortRequest
});
const pendingAbortController = new AbortController();
const pendingAbortPromise = pendingAbortFetch('https://api.example.test/releases/latest', {
  signal: pendingAbortController.signal
});
await new Promise((resolve) => setTimeout(resolve, 10));
pendingAbortController.abort();
let pendingAbortError = null;
try {
  await pendingAbortPromise;
} catch (err) {
  pendingAbortError = err;
}
check('Electron net.request adapter keeps the abort listener active after an early request close',
  pendingAbortCalls === 1 &&
  pendingAbortError &&
  pendingAbortError.name === 'AbortError',
  JSON.stringify({ pendingAbortCalls, pendingAbortError: pendingAbortError && pendingAbortError.name }));

const notFoundBody = new PassThrough();
notFoundBody.statusCode = 404;
notFoundBody.headers = {};
const notFoundRequest = new EventEmitter();
notFoundRequest.end = () => {
  process.nextTick(() => notFoundRequest.emit('response', notFoundBody));
};
notFoundRequest.abort = () => {};
const notFoundUpdater = mkUpdater({
  fetchImpl: U.createElectronRequestFetch({ request: () => notFoundRequest }),
  retryAttempts: 1
});
const notFoundThroughAdapter = await notFoundUpdater.check({ manual: true });
await new Promise((resolve) => setImmediate(resolve));
check('Electron net.request adapter destroys non-2xx bodies and preserves HTTP error status',
  notFoundBody.destroyed === true &&
  notFoundThroughAdapter.ok === false &&
  notFoundThroughAdapter.code === 'NO_RELEASE',
  JSON.stringify({ destroyed: notFoundBody.destroyed, result: notFoundThroughAdapter }));

let earlyDownloadCalls = { api: 0, sums: 0, asset: 0 };
let releaseEarlyDownloadCheck;
const earlyDownloadGate = new Promise((resolve) => { releaseEarlyDownloadCheck = resolve; });
const earlyDownloadUpdater = mkUpdater({
  retryAttempts: 1,
  fetchImpl: async (url, init) => {
    if (url.includes('/releases/latest')) {
      earlyDownloadCalls.api++;
      await earlyDownloadGate;
    } else if (url.endsWith('/SHA256SUMS.txt')) {
      earlyDownloadCalls.sums++;
    } else if (url.endsWith('/PhotoStudio-1.2.0-mac-x64.zip')) {
      earlyDownloadCalls.asset++;
    }
    return fetch(url, init);
  }
});
const earlyDownloadCheck = earlyDownloadUpdater.check({ manual: true });
const earlyDownloadResult = await earlyDownloadUpdater.download();
releaseEarlyDownloadCheck();
const earlyDownloadCheckResult = await earlyDownloadCheck;
const downloadAfterCheck = await earlyDownloadUpdater.download();
check('download() refuses to race an in-flight check, then succeeds after the check finishes',
  earlyDownloadResult.ok === false &&
  earlyDownloadResult.status === 'checking' &&
  earlyDownloadCheckResult.ok === true &&
  earlyDownloadCheckResult.status === 'update-available' &&
  downloadAfterCheck.ok === true &&
  earlyDownloadCalls.api === 1 &&
  earlyDownloadCalls.sums === 1 &&
  earlyDownloadCalls.asset === 1,
  JSON.stringify({
    earlyDownloadResult,
    earlyDownloadCheckResult,
    downloadAfterCheck,
    earlyDownloadCalls
  }));

let skipDownloadGateRelease;
const skipDownloadGate = new Promise((resolve) => { skipDownloadGateRelease = resolve; });
let skipDownloadAssetCalls = 0;
const skipDownloadUpdater = mkUpdater({
  retryAttempts: 1,
  fetchImpl: async (url, init) => {
    if (url.endsWith('/PhotoStudio-1.2.0-mac-x64.zip')) {
      skipDownloadAssetCalls++;
      await skipDownloadGate;
    }
    return fetch(url, init);
  }
});
await skipDownloadUpdater.check({ manual: true });
const skippedDownload = skipDownloadUpdater.download();
while (skipDownloadAssetCalls === 0) {
  await new Promise((resolve) => setTimeout(resolve, 5));
}
skipDownloadUpdater.skipVersion('1.2.0');
skipDownloadGateRelease();
const skippedDownloadResult = await skippedDownload;
check('skipping during a download discards the package and never marks it downloaded',
  skipDownloadAssetCalls === 1 &&
  skippedDownloadResult.ok === false &&
  skippedDownloadResult.status === 'skipped' &&
  skipDownloadUpdater.getState().status === 'skipped' &&
  skipDownloadUpdater.getState().downloaded === null,
  JSON.stringify({ skipDownloadAssetCalls, skippedDownloadResult, state: skipDownloadUpdater.getState() }));

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

server.close();
try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch (_) { /* ignore */ }
const passed = checks.length - failed;
const summary = { ok: failed === 0, passed, failed, total: checks.length, checks };
fs.writeFileSync(resultsPath, JSON.stringify(summary, null, 2));
console.log('\n' + (failed === 0 ? 'PASS' : 'FAIL') + ' — updater tests: ' + passed + ' passed, ' + failed + ' failed, ' + checks.length + ' total');
console.log('结果 JSON：' + path.relative(root, resultsPath));
if (failed > 0) process.exitCode = 1;
