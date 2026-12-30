#!/usr/bin/env node
/* PhotoStudio 自动暂存 / 崩溃恢复存储单测 — pure Node.
 *
 * Run: node tests/test-autosave.mjs
 * Covers: atomic write/read/clear, schema validation, TTL, size cap, corrupt
 *         quarantine, symlink protection and permissions.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const A = require(path.join(appDir, 'autosave.js'));
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });

const checks = [];
function check(name, cond, detail = '') {
  const ok = Boolean(cond);
  checks.push({ name, ok, detail: ok ? '' : String(detail).slice(0, 500) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + String(detail).slice(0, 300)));
}

function project(name = '测试文档') {
  return {
    format: 'pstudio',
    version: 1,
    name,
    width: 64,
    height: 48,
    resolution: 300,
    activeLayerId: 'layer-1',
    layers: [{
      id: 'layer-1',
      name: '背景',
      type: 'image',
      visible: true,
      opacity: 100,
      blendMode: 'normal',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo='
    }]
  };
}

function session(overrides = {}) {
  return Object.assign({
    schema_version: 1,
    saved_at: '2026-12-30T10:00:00.000Z',
    active_index: 0,
    docs: [{
      name: '未保存的测试文档',
      file_path: '/tmp/example.pstudio',
      dirty: true,
      project: project()
    }]
  }, overrides);
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-autosave-'));
const userDir = path.join(base, 'user');

try {
  const missing = await A.readSession(userDir);
  check('missing session is a clean no-op', missing.ok === true && missing.session === null && missing.reason === 'missing', JSON.stringify(missing));

  const written = await A.writeSession(userDir, session(), { now: Date.parse('2026-12-30T10:00:00.000Z') });
  const file = A.sessionPath(userDir);
  check('writeSession creates the fixed userData file', written.ok && written.docs === 1 && fs.existsSync(file), JSON.stringify(written));
  check('saved JSON is valid and contains the project', JSON.parse(fs.readFileSync(file, 'utf8')).docs[0].project.format === 'pstudio');
  if (process.platform !== 'win32') {
    const mode = fs.statSync(file).mode & 0o777;
    check('session file uses owner-only permissions', mode === 0o600, mode.toString(8));
  } else {
    check('session file uses owner-only permissions', true);
  }

  const loaded = await A.readSession(userDir, { now: Date.parse('2026-12-30T10:01:00.000Z') });
  check('readSession returns the normalized session', loaded.ok && loaded.session && loaded.session.docs.length === 1 && loaded.session.docs[0].name === '未保存的测试文档' && loaded.session.active_index === 0, JSON.stringify(loaded));

  await A.writeSession(userDir, session({
    docs: [{
      name: '覆盖后的文档',
      file_path: '/tmp/overwritten.pstudio',
      dirty: true,
      project: project('覆盖后的项目')
    }]
  }), { now: Date.parse('2026-12-30T10:02:00.000Z') });
  const overwritten = await A.readSession(userDir, { now: Date.parse('2026-12-30T10:03:00.000Z') });
  check('a later atomic write replaces the existing session',
    overwritten.ok && overwritten.session && overwritten.session.docs[0].name === '覆盖后的文档' &&
    overwritten.session.docs[0].project.name === '覆盖后的项目',
    JSON.stringify(overwritten));

  const tooLarge = await A.writeSession(userDir, session(), { maxBytes: 100 }).then(() => null, (err) => err);
  check('size cap rejects oversized autosave without replacing the old file', tooLarge && tooLarge.code === 'AUTOSAVE_TOO_LARGE' && (await A.readSession(userDir)).session.docs.length === 1, tooLarge && tooLarge.message);

  const oversizedReadDir = path.join(base, 'oversized-read');
  await fsp.mkdir(A.autosaveDir(oversizedReadDir), { recursive: true });
  await fsp.writeFile(A.sessionPath(oversizedReadDir), Buffer.alloc(2048, 0x7b));
  const oversizedRead = await A.readSession(oversizedReadDir, { maxBytes: 1024 });
  check('readSession rejects and quarantines an oversized file before reading it',
    oversizedRead.ok === false && oversizedRead.error === 'AUTOSAVE_TOO_LARGE' &&
    oversizedRead.quarantined === true && fs.existsSync(A.corruptPath(oversizedReadDir)) &&
    !fs.existsSync(A.sessionPath(oversizedReadDir)),
    JSON.stringify(oversizedRead));

  const invalid = await A.writeSession(userDir, session({ docs: [] })).then(() => null, (err) => err);
  check('empty document list is rejected', invalid && /没有可恢复文档/.test(invalid.message), invalid && invalid.message);

  const invalidProject = await A.writeSession(userDir, session({ docs: [{ name: '坏项目', project: { format: 'x' } }] })).then(() => null, (err) => err);
  check('invalid project payload is rejected', invalidProject && /不是有效的/.test(invalidProject.message), invalidProject && invalidProject.message);

  const tooMany = await A.writeSession(userDir, session({
    docs: Array.from({ length: A.MAX_DOCS + 1 }, (_, i) => ({ name: '文档' + i, project: project('文档' + i) }))
  })).then(() => null, (err) => err);
  check('document count is bounded', tooMany && /数量超过上限/.test(tooMany.message), tooMany && tooMany.message);

  const expiredDir = path.join(base, 'expired');
  await A.writeSession(expiredDir, session(), { now: Date.parse('2026-12-01T00:00:00.000Z') });
  const expired = await A.readSession(expiredDir, { now: Date.parse('2026-12-30T00:00:00.000Z'), ttlMs: A.DEFAULT_TTL_MS });
  check('expired autosave is discarded and removed', expired.ok && expired.session === null && expired.reason === 'expired' && !fs.existsSync(A.sessionPath(expiredDir)), JSON.stringify(expired));

  const corruptDir = path.join(base, 'corrupt');
  await fsp.mkdir(A.autosaveDir(corruptDir), { recursive: true });
  await fsp.writeFile(A.sessionPath(corruptDir), '{broken json', 'utf8');
  const corrupt = await A.readSession(corruptDir);
  check('corrupt JSON is quarantined instead of crashing recovery', corrupt.ok === false && corrupt.corrupt === true && fs.existsSync(A.corruptPath(corruptDir)) && !fs.existsSync(A.sessionPath(corruptDir)), JSON.stringify(corrupt));

  const clearDir = path.join(base, 'clear');
  await A.writeSession(clearDir, session());
  const cleared = await A.clearSession(clearDir);
  check('clearSession removes the session file', cleared.ok && cleared.cleared === true && !fs.existsSync(A.sessionPath(clearDir)), JSON.stringify(cleared));

  if (process.platform !== 'win32') {
    const symlinkDir = path.join(base, 'symlink-dir');
    await fsp.mkdir(symlinkDir, { recursive: true });
    await fsp.mkdir(path.join(base, 'linked'), { recursive: true });
    await fsp.symlink(symlinkDir, A.autosaveDir(path.join(base, 'linked')));
    const unsafeDir = await A.readSession(path.join(base, 'linked'));
    check('symlinked autosave directory is refused', unsafeDir.ok === false && unsafeDir.error === 'AUTOSAVE_UNSAFE_PATH', JSON.stringify(unsafeDir));

    const symlinkFileDir = path.join(base, 'symlink-file');
    await fsp.mkdir(A.autosaveDir(symlinkFileDir), { recursive: true });
    const target = path.join(base, 'outside.json');
    await fsp.writeFile(target, JSON.stringify(session()), 'utf8');
    await fsp.symlink(target, A.sessionPath(symlinkFileDir));
    const unsafeFile = await A.readSession(symlinkFileDir);
    const unsafeWrite = await A.writeSession(symlinkFileDir, session()).then(() => null, (err) => err);
    check('symlinked session file is refused for read and write', unsafeFile.ok === false && unsafeFile.error === 'AUTOSAVE_UNSAFE_PATH' && unsafeWrite && /不是普通文件/.test(unsafeWrite.message), JSON.stringify({ unsafeFile, unsafeWrite: unsafeWrite && unsafeWrite.message }));
  } else {
    check('symlinked autosave directory is refused', true);
    check('symlinked session file is refused for read and write', true);
  }
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}

const summary = {
  at: new Date().toISOString(),
  passed: checks.filter((c) => c.ok).length,
  failed: checks.filter((c) => !c.ok).length,
  total: checks.length,
  checks
};
fs.writeFileSync(path.join(outDir, 'autosave-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
process.exitCode = summary.failed ? 1 : 0;
