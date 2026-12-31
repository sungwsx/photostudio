// PhotoStudio autosave / crash-recovery / close-guard UI E2E.
// Runs offline with an isolated userData directory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ensureFullViewport } from './e2e-window.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const appPackage = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
const { _electron: electron } = require('playwright');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });

const checks = [];
function check(name, ok, detail = '') {
  const clean = String(detail).split(root).join('<repo>').slice(0, 600);
  checks.push({ name, ok: Boolean(ok), detail: clean });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

async function waitUntil(fn, arg = null, timeout = 30000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeout) {
    try {
      if (await fn(arg)) return true;
    } catch (error) {
      last = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw last || new Error('waitUntil timeout');
}

const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-ui-autosave-'));
const sessionFile = path.join(tempUserData, 'autosave', 'session.json');
const baseEnv = {
  ...process.env,
  PHOTOSTUDIO_USER_DATA_DIR: tempUserData,
  PHOTOSTUDIO_UPDATE_DISABLE: '1',
  PHOTOSTUDIO_UPDATE_AUTOCHECK: '0',
  PHOTOSTUDIO_E2E_HIDDEN: '1'
};
delete baseEnv.ELECTRON_RUN_AS_NODE;
const electronPath = require('electron');
const packagedExe = process.env.PHOTOSTUDIO_E2E_EXE || '';
const launchExe = packagedExe || electronPath;
const launchArgs = packagedExe ? [] : (process.platform === 'linux' ? [appDir, '--no-sandbox'] : [appDir]);
const launchCwd = packagedExe ? root : appDir;

function spawnSecondInstance(extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(launchExe, launchArgs, {
      cwd: launchCwd,
      env: { ...baseEnv, ...extraEnv },
      stdio: 'ignore'
    });
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch (_) { /* already gone */ }
      reject(new Error('second instance did not exit'));
    }, 10000);
    child.once('error', (err) => { clearTimeout(timer); reject(err); });
    child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
  });
}

async function launch(extraEnv = {}) {
  const app = await electron.launch({
    executablePath: launchExe,
    args: launchArgs,
    cwd: launchCwd,
    env: { ...baseEnv, ...extraEnv }
  });
  const page = await app.firstWindow();
  await waitUntil(() => page.evaluate(() => window.__photoStudioReady === true), null, 20000);
  await ensureFullViewport(page);
  return { app, page };
}

function sessionData() {
  return JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
}

async function seedRichDocument(page, label) {
  await page.evaluate((historyLabel) => {
    const D = window.PhotoStudioDebug;
    const PS = window.PhotoStudioEngine;
    const doc = D.activeDoc();
    const mask = PS.createSelectionMask(doc.width, doc.height, { kind: 'rect', x: 0, y: 0, w: Math.floor(doc.width / 2), h: doc.height }, 0);
    const selection = PS.selectionFromMask(mask);
    selection.kind = 'rect';
    doc.selection = selection;
    const base = doc.layers[0];
    base.mask = PS.cloneCanvas(mask);
    base.meta = { source: 'autosave-e2e', nested: { step: 7 } };
    const group = { id: 'group-autosave-e2e', name: '恢复组', visible: true, collapsed: false };
    doc.groups = [group];
    base.groupId = group.id;
    const adjustment = D.createLayer({
      name: '恢复调整',
      type: 'adjustment',
      canvas: PS.createCanvas(doc.width, doc.height),
      adjustment: { type: 'brightness-contrast', params: { brightness: -37, contrast: 12 } }
    });
    doc.layers.push(adjustment);
    doc.activeLayerId = adjustment.id;
    D.pushHistory(historyLabel);
  }, label);
}

let app1 = null;
let app2 = null;
let app3 = null;
let app4 = null;
let app5 = null;
let app6 = null;
let app7 = null;
let app8 = null;
let app1Page = null;
let app2Page = null;
let app3Page = null;
let app4Page = null;
let app5Page = null;
let app6Page = null;
let app7Page = null;
let app8Page = null;

try {
  /* ---------- 1. autosave a dirty document ---------- */
  ({ app: app1, page: app1Page } = await launch());
  const initial = await app1Page.evaluate(() => ({
    bridge: Boolean(window.photoStudio && window.photoStudio.autosave),
    state: window.PhotoStudioAutosave.state(),
    docs: window.PhotoStudioDebug.state.docs.length,
    dirty: window.PhotoStudioDebug.state.docs.some((doc) => doc.dirty)
  }));
  check('autosave bridge and state initialize in interactive mode', initial.bridge && initial.state.enabled === true && initial.state.suspended === false && initial.state.pending === false, JSON.stringify(initial));
  check('a clean launch does not create an autosave file', initial.docs === 1 && initial.dirty === false && !fs.existsSync(sessionFile), JSON.stringify(initial));

  const second = await spawnSecondInstance();
  const firstStillAlive = await app1Page.evaluate(() => ({
    ready: window.__photoStudioReady === true,
    docs: window.PhotoStudioDebug.state.docs.length
  }));
  check('a second interactive instance exits and leaves the session owner untouched',
    second.code === 0 && firstStillAlive.ready && firstStillAlive.docs === 1,
    JSON.stringify({ second, firstStillAlive }));

  await app1Page.evaluate(async () => {
    const res = await window.PhotoStudioDebug.aiRunTool('add_comment', { text: '自动暂存评论', author: 'user' });
    if (!res || res.ok === false) throw new Error((res && res.error) || 'add_comment failed');
  });
  await waitUntil(() => fs.existsSync(sessionFile), null, 10000);
  const commentSaved = sessionData();
  check('a comment-only change marks the document dirty and is autosaved',
    commentSaved.docs.length === 1 && commentSaved.docs[0].project.comments.length === 1 &&
    commentSaved.docs[0].project.comments[0].text === '自动暂存评论' &&
    await app1Page.evaluate(() => window.PhotoStudioDebug.activeDoc().dirty === true),
    JSON.stringify(commentSaved.docs[0].project.comments));

  await seedRichDocument(app1Page, 'E2E 自动暂存结构');
  await waitUntil(() => {
    try {
      const project = sessionData().docs[0] && sessionData().docs[0].project;
      return Boolean(project && project.layers.length === 3 && project.groups && project.groups.length === 1 && project.selection && project.selection.maskDataUrl);
    } catch (_) {
      return false;
    }
  }, null, 10000);
  const saved = sessionData();
  const afterEdit = await app1Page.evaluate(() => ({
    state: window.PhotoStudioAutosave.state(),
    dirty: window.PhotoStudioDebug.activeDoc().dirty,
    name: window.PhotoStudioDebug.activeDoc().name
  }));
  check('a dirty edit is written atomically to the isolated userData autosave file',
    saved.schema_version === 1 && saved.app_version === appPackage.version && saved.docs.length === 1 && saved.docs[0].dirty === true &&
    saved.docs[0].name === afterEdit.name && saved.docs[0].project.format === 'pstudio' && saved.docs[0].project.layers.length === 3 &&
    Boolean(saved.docs[0].project.layers[0].maskDataUrl) &&
    saved.docs[0].project.layers[0].groupId === 'group-autosave-e2e' &&
    saved.docs[0].project.layers[0].meta.source === 'autosave-e2e' &&
    saved.docs[0].project.layers[2].adjustment.type === 'brightness-contrast' &&
    saved.docs[0].project.layers[2].adjustment.params.brightness === -37 &&
    saved.docs[0].project.groups[0].name === '恢复组' &&
    Boolean(saved.docs[0].project.selection.maskDataUrl) &&
    afterEdit.dirty === true && afterEdit.state.last_saved_at, JSON.stringify({ saved, afterEdit }));

  await app1.close();
  app1 = null;
  check('closing after autosave leaves the recovery file in place', fs.existsSync(sessionFile));

  /* ---------- 2. restore on next launch and guard a dirty tab close ---------- */
  ({ app: app2, page: app2Page } = await launch());
  await waitUntil(() => app2Page.evaluate(() => !document.getElementById('dialog-recovery').hidden), null, 10000);
  const recovery = await app2Page.evaluate(() => ({
    state: window.PhotoStudioAutosave.state(),
    summary: document.getElementById('recovery-summary').textContent,
    list: Array.from(document.querySelectorAll('#recovery-list li')).map((li) => li.textContent),
    restoreLabel: document.getElementById('recovery-restore').textContent.trim(),
    discardLabel: document.getElementById('recovery-discard').textContent.trim()
  }));
  check('next launch presents the recovery dialog with document summary', recovery.state.pending === true && /1 个未保存/.test(recovery.summary) && recovery.list.length === 1 && /星云演示/.test(recovery.list[0]) && recovery.restoreLabel === '恢复全部' && recovery.discardLabel === '丢弃', JSON.stringify(recovery));

  const blocked = await app2Page.evaluate(() => {
    window.PhotoStudioDebug.dispatchCommand('new-document');
    return {
      modal: window.PhotoStudioDebug.state.modal,
      newHidden: document.getElementById('dialog-new').hidden
    };
  });
  check('the recovery dialog blocks native/menu commands from opening another modal',
    blocked.modal === 'dialog-recovery' && blocked.newHidden === true,
    JSON.stringify(blocked));

  await app2Page.click('#recovery-restore');
  await waitUntil(() => app2Page.evaluate(() => document.getElementById('dialog-recovery').hidden && window.PhotoStudioDebug.state.docs.length === 1 && window.PhotoStudioDebug.activeDoc().dirty === true), null, 15000);
  const restored = await app2Page.evaluate(() => ({
    state: window.PhotoStudioAutosave.state(),
    doc: {
      name: window.PhotoStudioDebug.activeDoc().name,
      dirty: window.PhotoStudioDebug.activeDoc().dirty,
      layers: window.PhotoStudioDebug.activeDoc().layers.length,
      historyLabel: window.PhotoStudioDebug.activeDoc().history[0].label,
      historyLength: window.PhotoStudioDebug.activeDoc().history.length
    },
    modal: window.PhotoStudioDebug.state.modal
  }));
  check('restore recreates the dirty document, layers and recovery marker', restored.state.pending === false && restored.state.suspended === false && restored.doc.dirty === true && restored.doc.layers === 3 && restored.doc.historyLabel === '恢复自动暂存' && restored.doc.historyLength === 1 && restored.modal === null, JSON.stringify(restored));

  const restoredStructure = await app2Page.evaluate(() => {
    const doc = window.PhotoStudioDebug.activeDoc();
    const base = doc.layers[0];
    const adjustment = doc.layers[2];
    return {
      mask: Boolean(base.mask),
      maskWidth: base.mask ? base.mask.width : 0,
      groupId: base.groupId,
      groups: doc.groups,
      meta: base.meta,
      adjustment: adjustment.adjustment,
      selection: Boolean(doc.selection && doc.selection.mask),
      selectionKind: doc.selection && doc.selection.kind,
      comments: doc.comments.map((comment) => comment.text)
    };
  });
  check('restore preserves masks, adjustment layers, groups, metadata, selection and comments',
    restoredStructure.mask && restoredStructure.maskWidth === 1600 &&
    restoredStructure.groupId === 'group-autosave-e2e' &&
    restoredStructure.groups.length === 1 && restoredStructure.groups[0].name === '恢复组' &&
    restoredStructure.meta.source === 'autosave-e2e' && restoredStructure.meta.nested.step === 7 &&
    restoredStructure.adjustment.type === 'brightness-contrast' && restoredStructure.adjustment.params.brightness === -37 &&
    restoredStructure.selection && restoredStructure.selectionKind === 'rect' &&
    restoredStructure.comments[0] === '自动暂存评论',
    JSON.stringify(restoredStructure));

  await app2Page.click('.tab-close');
  await waitUntil(() => app2Page.evaluate(() => !document.getElementById('dialog-unsaved').hidden), null, 5000);
  const unsaved = await app2Page.evaluate(() => ({
    name: document.getElementById('unsaved-doc-name').textContent,
    note: document.getElementById('unsaved-doc-note').textContent,
    actions: Array.from(document.querySelectorAll('[data-unsaved-action]')).map((button) => button.dataset.unsavedAction)
  }));
  check('closing a dirty tab opens the save/discard/cancel guard', unsaved.name === '星云演示' && /保存|放弃/.test(unsaved.note) && unsaved.actions.join(',') === 'cancel,discard,save', JSON.stringify(unsaved));

  await app2Page.click('[data-unsaved-action="cancel"]');
  await waitUntil(() => app2Page.evaluate(() => document.getElementById('dialog-unsaved').hidden && window.PhotoStudioDebug.state.docs.length === 1), null, 5000);
  check('cancel keeps the dirty document open', await app2Page.evaluate(() => window.PhotoStudioDebug.state.docs.length === 1 && window.PhotoStudioDebug.activeDoc().dirty === true));

  await app2Page.click('.tab-close');
  await waitUntil(() => app2Page.evaluate(() => !document.getElementById('dialog-unsaved').hidden), null, 5000);
  await app2Page.click('[data-unsaved-action="discard"]');
  await waitUntil(() => app2Page.evaluate(() => document.getElementById('dialog-unsaved').hidden && window.PhotoStudioDebug.state.docs.length === 0), null, 5000);
  await waitUntil(() => !fs.existsSync(sessionFile), null, 10000);
  check('discarding the only dirty tab clears the autosave recovery file', await app2Page.evaluate(() => window.PhotoStudioDebug.state.docs.length === 0) && !fs.existsSync(sessionFile));

  await app2.close();
  app2 = null;

  /* ---------- 3. a clean shutdown does not prompt or recover ---------- */
  ({ app: app3, page: app3Page } = await launch());
  const cleanLaunch = await app3Page.evaluate(() => ({
    modal: window.PhotoStudioDebug.state.modal,
    docs: window.PhotoStudioDebug.state.docs.length,
    pending: window.PhotoStudioAutosave.state().pending
  }));
  check('clean shutdown opens no recovery dialog', cleanLaunch.modal === null && cleanLaunch.docs === 1 && cleanLaunch.pending === false, JSON.stringify(cleanLaunch));
  await app3.close();
  app3 = null;

  /* ---------- 4. app-close guard asks before exiting with dirty work ---------- */
  ({ app: app4, page: app4Page } = await launch({ PHOTOSTUDIO_TEST_CLOSE_PROMPT: '1' }));
  await app4.evaluate(({ dialog }) => {
    globalThis.__closePrompts = [];
    globalThis.__closePromptResponse = 1;
    dialog.showMessageBox = async (...args) => {
      globalThis.__closePrompts.push(args);
      return { response: globalThis.__closePromptResponse };
    };
  });
  await app4Page.evaluate(() => window.PhotoStudioDebug.pushHistory('E2E 退出保护'));
  await waitUntil(() => fs.existsSync(sessionFile), null, 10000);
  fs.rmSync(sessionFile, { force: true });
  await app4.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.close();
  });
  await waitUntil(() => app4.evaluate(() => globalThis.__closePrompts && globalThis.__closePrompts.length === 1), null, 5000);
  const prompt = await app4.evaluate(({ BrowserWindow }) => ({
    count: globalThis.__closePrompts.length,
    windows: BrowserWindow.getAllWindows().length,
    args: globalThis.__closePrompts[0].map((value) => typeof value === 'string' ? value : (value && value.message ? value.message : typeof value))
  }));
  check('closing the window with dirty work shows the native exit guard', prompt.count === 1 && prompt.windows === 1 && prompt.args.includes('有未保存的更改'), JSON.stringify(prompt));
  check('cancelling the native guard does not flush or close the window', !fs.existsSync(sessionFile) && prompt.windows === 1);

  await app4.evaluate(() => { globalThis.__closePromptResponse = 0; });
  const quitClosed = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('app.quit did not exit after confirmation')), 10000);
    app4.once('close', () => { clearTimeout(timer); resolve(); });
  });
  await app4.evaluate(({ app }) => { app.quit(); });
  await quitClosed;
  app4 = null;
  check('confirming a real app.quit flushes autosave and exits the process',
    fs.existsSync(sessionFile) && sessionData().docs.length === 1);

  /* ---------- 5. the exit-guard flush remains recoverable ---------- */
  ({ app: app5, page: app5Page } = await launch());
  await waitUntil(() => app5Page.evaluate(() => !document.getElementById('dialog-recovery').hidden), null, 10000);
  const recoveredAfterExit = await app5Page.evaluate(() => ({
    pending: window.PhotoStudioAutosave.state().pending,
    summary: document.getElementById('recovery-summary').textContent
  }));
  check('the exit-guard autosave is offered for recovery on the next launch', recoveredAfterExit.pending === true && /1 个未保存/.test(recoveredAfterExit.summary), JSON.stringify(recoveredAfterExit));

  await app5Page.click('#recovery-restore');
  await waitUntil(() => app5Page.evaluate(() => document.getElementById('dialog-recovery').hidden && window.PhotoStudioDebug.state.docs.length === 1), null, 10000);
  await seedRichDocument(app5Page, 'E2E 保存结构');
  const guardSavePath = path.join(tempUserData, 'saved-from-guard.pstudio');
  await app5Page.evaluate((filePath) => {
    window.PhotoStudioDebug.activeDoc().filePath = filePath;
  }, guardSavePath);
  await app5Page.click('.tab-close');
  await waitUntil(() => app5Page.evaluate(() => !document.getElementById('dialog-unsaved').hidden), null, 5000);
  await app5Page.click('[data-unsaved-action="save"]');
  await waitUntil(() => fs.existsSync(guardSavePath), null, 10000);
  await waitUntil(() => app5Page.evaluate(() => window.PhotoStudioDebug.state.docs.length === 0), null, 5000);
  await waitUntil(() => !fs.existsSync(sessionFile), null, 10000);
  const savedGuard = JSON.parse(fs.readFileSync(guardSavePath, 'utf8'));
  check('save-and-close writes a valid project and clears the recovery file',
    savedGuard.format === 'pstudio' && savedGuard.layers.length === 3 &&
    Boolean(savedGuard.layers[0].maskDataUrl) &&
    savedGuard.layers[2].adjustment.type === 'brightness-contrast' &&
    savedGuard.groups.length === 1 && savedGuard.groups[0].id === 'group-autosave-e2e' &&
    Boolean(savedGuard.selection && savedGuard.selection.maskDataUrl) &&
    !fs.existsSync(sessionFile),
    JSON.stringify({ format: savedGuard.format, layers: savedGuard.layers.length }));
  await app5.close();
  app5 = null;

  /* ---------- 6. a clean close clears a stale recovery file ---------- */
  ({ app: app6, page: app6Page } = await launch({ PHOTOSTUDIO_TEST_CLOSE_PROMPT: '1' }));
  await app6Page.evaluate(() => window.PhotoStudioDebug.pushHistory('E2E 干净退出'));
  await waitUntil(() => fs.existsSync(sessionFile), null, 10000);
  const staleSession = fs.readFileSync(sessionFile, 'utf8');
  const cleanSavePath = path.join(tempUserData, 'clean-before-exit.pstudio');
  await app6Page.evaluate(async (filePath) => {
    const doc = window.PhotoStudioDebug.activeDoc();
    doc.filePath = filePath;
    const saved = await window.PhotoStudioDebug.saveProject(false, doc);
    if (!saved) throw new Error('saveProject failed');
  }, cleanSavePath);
  await waitUntil(() => fs.existsSync(cleanSavePath) && !fs.existsSync(sessionFile), null, 10000);
  fs.writeFileSync(sessionFile, staleSession, 'utf8');
  const cleanClosed = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('clean app.quit did not exit')), 10000);
    app6.once('close', () => { clearTimeout(timer); resolve(); });
  });
  await app6.evaluate(({ app }) => { app.quit(); });
  await cleanClosed;
  app6 = null;
  const staleClearedOnExit = !fs.existsSync(sessionFile);

  ({ app: app7, page: app7Page } = await launch());
  const cleanExitState = await app7Page.evaluate(() => ({
    modal: window.PhotoStudioDebug.state.modal,
    pending: window.PhotoStudioAutosave.state().pending,
    docs: window.PhotoStudioDebug.state.docs.length
  }));
  check('a clean exit clears a stale recovery file before the next launch',
    staleClearedOnExit && cleanExitState.modal === null && cleanExitState.pending === false && cleanExitState.docs === 1 && !fs.existsSync(sessionFile),
    JSON.stringify({ staleClearedOnExit, cleanExitState }));
  await app7.close();
  app7 = null;

  /* ---------- 7. a partially unreadable session is preserved all-or-nothing ---------- */
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=';
  const makeProject = (name, dataUrl) => ({
    format: 'pstudio',
    version: 1,
    name,
    width: 8,
    height: 8,
    resolution: 300,
    activeLayerId: 'layer-1',
    layers: [{
      id: 'layer-1',
      name: '背景',
      type: 'raster',
      visible: true,
      opacity: 100,
      blendMode: 'normal',
      dataUrl
    }]
  });
  fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
  fs.writeFileSync(sessionFile, JSON.stringify({
    schema_version: 1,
    saved_at: new Date().toISOString(),
    active_index: 0,
    docs: [
      { name: '可读文档', file_path: null, dirty: true, project: makeProject('可读文档', tinyPng) },
      { name: '损坏文档', file_path: null, dirty: true, project: makeProject('损坏文档', 'data:image/png;base64,AAAA') }
    ]
  }), 'utf8');
  ({ app: app8, page: app8Page } = await launch());
  await waitUntil(() => app8Page.evaluate(() => !document.getElementById('dialog-recovery').hidden), null, 10000);
  await app8Page.click('#recovery-restore');
  await waitUntil(() => app8Page.evaluate(() => /暂存已保留/.test(document.getElementById('toast').textContent)), null, 10000);
  const partialFailure = await app8Page.evaluate(() => ({
    modal: window.PhotoStudioDebug.state.modal,
    pending: window.PhotoStudioAutosave.state().pending,
    docs: window.PhotoStudioDebug.state.docs.length,
    restoring: window.PhotoStudioDebug.autosave.restoring,
    toast: document.getElementById('toast').textContent
  }));
  check('a partially unreadable recovery session restores nothing and preserves the full file',
    partialFailure.modal === 'dialog-recovery' && partialFailure.pending === true &&
    partialFailure.docs === 1 && partialFailure.restoring === false &&
    /暂存已保留/.test(partialFailure.toast) && sessionData().docs.length === 2,
    JSON.stringify(partialFailure));
  await app8.close();
  app8 = null;
} finally {
  for (const entry of [app1, app2, app3, app4, app5, app6, app7, app8]) {
    if (entry) { try { await entry.close(); } catch (_) { /* already closed */ } }
  }
  fs.rmSync(tempUserData, { recursive: true, force: true });
}

const summary = {
  at: new Date().toISOString(),
  passed: checks.filter((c) => c.ok).length,
  failed: checks.filter((c) => !c.ok).length,
  total: checks.length,
  checks
};
fs.writeFileSync(path.join(outDir, 'ui-autosave-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
process.exitCode = summary.failed ? 1 : 0;
