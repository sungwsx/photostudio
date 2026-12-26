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

const packagedUpdater = mkUpdater({
  isPackaged: true,
  execPath: fakeExec,
  pid: 4242,
  spawnImpl: (...args) => { spawnCalls.push(args); return { on() {}, unref() {} }; }
});
await packagedUpdater.check({ manual: true });
const packagedDl = await packagedUpdater.download();
check('packaged updater downloads the mac zip', packagedDl.ok === true);
const prep = await packagedUpdater.prepareInstall();
check('macOS prepareInstall extracts the app bundle into staging', prep.ok === true && prep.staged === true && prep.platform === 'darwin' && fs.existsSync(path.join(prep.stagedApp, 'Contents', 'Info.plist')), JSON.stringify(prep));
check('macOS prepareInstall targets the running .app bundle', prep.targetApp === targetApp && prep.stagedApp.endsWith('PhotoStudio.app'), `${prep.targetApp} vs ${targetApp}`);
check('macOS helper script exists, is executable and swaps after exit', fs.existsSync(prep.helperPath) && (fs.statSync(prep.helperPath).mode & 0o111) !== 0 && /kill -0/.test(fs.readFileSync(prep.helperPath, 'utf8')) && /open /.test(fs.readFileSync(prep.helperPath, 'utf8')) && fs.readFileSync(prep.helperPath, 'utf8').includes('PID=4242'));
const spawnBefore = spawnCalls.length;
const installed = await packagedUpdater.install();
check('install() spawns the detached macOS helper', installed.ok === true && installed.installing === true && spawnCalls.length === spawnBefore + 1 && spawnCalls[spawnCalls.length - 1][0] === '/bin/bash', JSON.stringify(spawnCalls[spawnCalls.length - 1]));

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
mockMode = 'ok';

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
