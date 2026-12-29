// PhotoStudio P0/P1/P2 UI E2E — review workbench, privacy, tasks, permissions and learn-assess-fix.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const { _electron: electron } = require('playwright');

const checks = [];
function check(name, ok, detail = '') {
  const clean = String(detail)
    .split(root).join('<repo>')
    .replace(/\/Users\/[^\s"'\]]+/g, '<home>')
    .replace(/\/(?:private\/)?var\/folders\/[^\s"'\]]+/g, '<tmp>')
    .replace(/\/private\/tmp\/[^\s"'\]]+/g, '<tmp>')
    .replace(/\/tmp\/[^\s"'\]]+/g, '<tmp>')
    .slice(0, 500);
  checks.push({ name, ok: Boolean(ok), detail: clean });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

function jpegSegment(marker, payload) {
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = marker;
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

function tiffWithGps() {
  const tiff = Buffer.alloc(44);
  tiff.write('II', 0, 2, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x8825, 10);
  tiff.writeUInt16LE(4, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt32LE(0, 22);
  tiff.writeUInt16LE(1, 26);
  tiff.writeUInt16LE(0x0001, 28);
  tiff.writeUInt16LE(2, 30);
  tiff.writeUInt32LE(2, 32);
  tiff.write('N\0\0\0', 36, 4, 'latin1');
  tiff.writeUInt32LE(0, 40);
  return tiff;
}

function makePrivacyJpeg(sourceBytes) {
  if (sourceBytes[0] !== 0xff || sourceBytes[1] !== 0xd8) {
    throw new Error('demo JPEG 缺少 SOI 标记。');
  }
  const exif = jpegSegment(0xe1, Buffer.concat([
    Buffer.from('Exif\0\0', 'latin1'),
    tiffWithGps()
  ]));
  const comment = jpegSegment(0xfe, Buffer.from('E2E GPS metadata'));
  return Buffer.concat([sourceBytes.subarray(0, 2), exif, comment, sourceBytes.subarray(2)]);
}

const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-ui-enhancements-'));
const runtimeDir = path.join(tempUserData, 'runtime-state');
const tasksDir = path.join(runtimeDir, 'tasks');
const controlsDir = path.join(runtimeDir, 'controls');
const permissionPath = path.join(runtimeDir, 'permission.json');
const allowedDir = path.join(tempUserData, 'allowed-output');
fs.mkdirSync(tasksDir, { recursive: true });
fs.mkdirSync(allowedDir, { recursive: true });

const persistedTask = {
  task_id: 'e2e-persisted-task',
  owner_id: 'mcp_e2e_fixture',
  kind: '批量导出测试',
  status: 'running',
  created_at: '2026-12-28T08:00:00.000Z',
  updated_at: '2026-12-28T08:01:00.000Z',
  output_dir: allowedDir,
  progress: { total: 3, succeeded: 1, failed: 0, skipped: 0 },
  items: [
    { id: 'photo-1', status: 'succeeded' },
    { id: 'photo-2', status: 'running' },
    { id: 'photo-3', status: 'queued' }
  ]
};
fs.writeFileSync(path.join(tasksDir, persistedTask.task_id + '.json'), JSON.stringify(persistedTask, null, 2));

const sourceJpeg = fs.readFileSync(path.join(appDir, 'assets', 'demo-nebula.jpg'));
const privacyBytes = makePrivacyJpeg(sourceJpeg);
const privacySource = path.join(tempUserData, 'privacy-source.jpg');
fs.writeFileSync(privacySource, privacyBytes);

const env = {
  ...process.env,
  PHOTOSTUDIO_USER_DATA_DIR: tempUserData,
  PHOTOSTUDIO_UPDATE_DISABLE: '1',
  PHOTOSTUDIO_UPDATE_AUTOCHECK: '0'
};
delete env.ELECTRON_RUN_AS_NODE;

const electronPath = require('electron');
const electronApp = await electron.launch({
  executablePath: electronPath,
  args: process.platform === 'linux' ? [appDir, '--no-sandbox'] : [appDir],
  cwd: appDir,
  env
});
const page = await electronApp.firstWindow();
const consoleErrors = [];
const pageErrors = [];
const externalRequests = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => pageErrors.push(String(error)));
page.on('request', (request) => {
  if (/^https?:\/\//i.test(request.url())) externalRequests.push(request.url());
});

async function waitUntil(fn, arg = null, timeout = 30000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeout) {
    try {
      if (await page.evaluate(fn, arg)) return true;
    } catch (error) {
      last = error;
    }
    await page.waitForTimeout(100);
  }
  throw last || new Error('waitUntil timeout');
}

try {
  await waitUntil(() => window.__photoStudioReady === true, null, 20000);
  await waitUntil(() => document.querySelector('[data-testid="enhancements-open"]'));

  const loaded = await page.evaluate(() => ({
    enhancements: Boolean(window.PhotoStudioEnhancements),
    tutorials: Boolean(window.PhotoStudioTutorialsUI),
    tasksList: typeof window.photoStudio.tasksList === 'function',
    taskControl: typeof window.photoStudio.taskControl === 'function',
    permissionsGet: typeof window.photoStudio.permissionsGet === 'function',
    permissionsSet: typeof window.photoStudio.permissionsSet === 'function',
    privacyPreview: typeof window.photoStudio.privacyPreview === 'function'
  }));
  check('enhancement and tutorial modules plus runtime bridges load in the renderer',
    Object.values(loaded).every(Boolean), JSON.stringify(loaded));

  const privacyDataUrl = 'data:image/jpeg;base64,' + privacyBytes.toString('base64');
  await page.evaluate(async ({ dataUrl, filePath }) => {
    await window.PhotoStudioDebug.openImageDataUrl(dataUrl, 'privacy-source.jpg', filePath);
  }, { dataUrl: privacyDataUrl, filePath: privacySource });
  await waitUntil((filePath) => {
    const doc = window.PhotoStudioDebug.activeDoc();
    return Boolean(doc && doc.filePath === filePath && doc.layers.length === 1);
  }, privacySource);

  await page.click('[data-testid="enhancements-open"]');
  await waitUntil(() => document.querySelector('[data-testid="dialog-enhancements"]').hidden === false);
  const workbench = await page.evaluate(() => ({
    title: document.querySelector('#enhance-title')?.textContent || '',
    tabs: Array.from(document.querySelectorAll('[data-enhance-tab]')).map((tab) => ({
      id: tab.dataset.enhanceTab,
      label: tab.textContent.trim(),
      selected: tab.getAttribute('aria-selected')
    }))
  }));
  check('review workbench opens with all five tabs and the candidates tab selected',
    workbench.title.includes('审阅与隐私工作台') &&
    workbench.tabs.map((tab) => tab.id).join(',') === 'candidates,comments,privacy,tasks,permissions' &&
    workbench.tabs[0].selected === 'true',
    JSON.stringify(workbench));

  await page.click('[data-enhance-tab="comments"]');
  await waitUntil(() => document.querySelector('#enhance-comment-text'));
  const commentText = 'E2E：只修改标题，背景保持不变';
  await page.fill('#enhance-comment-text', commentText);
  await page.click('[data-enhance-action="add-comment"]');
  await waitUntil((text) => {
    const card = document.querySelector('.enhance-comment-list .enhance-card');
    return Boolean(card && card.textContent.includes(text));
  }, commentText);
  const addedComment = await page.evaluate(() => {
    const doc = window.PhotoStudioDebug.activeDoc();
    return {
      count: doc.comments.length,
      text: doc.comments[0]?.text || '',
      layerId: doc.comments[0]?.layer_id || '',
      activeLayerId: doc.activeLayerId,
      cards: document.querySelectorAll('.enhance-comment-list .enhance-card').length
    };
  });
  check('layer comments can be anchored to the active layer and listed in the workbench',
    addedComment.count === 1 && addedComment.text === commentText &&
    addedComment.layerId === addedComment.activeLayerId && addedComment.cards === 1,
    JSON.stringify(addedComment));

  const replyText = '已完成标题修改，背景未动';
  await page.fill('[data-comment-reply]', replyText);
  await page.click('[data-enhance-action="resolve-comment"]');
  await waitUntil(() => document.querySelector('.enhance-comment-list .enhance-card.resolved'));
  const resolvedComment = await page.evaluate(() => {
    const doc = window.PhotoStudioDebug.activeDoc();
    const card = document.querySelector('.enhance-comment-list .enhance-card.resolved');
    return {
      resolved: doc.comments[0]?.resolved === true,
      replies: doc.comments[0]?.replies?.map((reply) => reply.text) || [],
      cardText: card?.textContent || '',
      resolveButtons: document.querySelectorAll('[data-enhance-action="resolve-comment"]').length,
      status: document.querySelector('#enhance-status')?.textContent || ''
    };
  });
  check('resolving a comment records the reply and removes its resolve action',
    resolvedComment.resolved && resolvedComment.replies.includes(replyText) &&
    resolvedComment.cardText.includes(replyText) && resolvedComment.resolveButtons === 0 &&
    resolvedComment.status.includes('评论已解决'),
    JSON.stringify(resolvedComment));

  await page.click('[data-enhance-tab="privacy"]');
  await waitUntil(() => document.querySelector('[data-enhance-action="privacy-preview"]:not([disabled])'));
  await page.click('[data-enhance-action="privacy-preview"]');
  await waitUntil(() => document.querySelector('#enhance-status')?.textContent.includes('隐私预览完成'));
  const privacy = await page.evaluate(() => {
    const state = window.PhotoStudioEnhancements.state.privacy || {};
    return {
      flags: state.privacy_flags || {},
      risks: state.risk_summary || {},
      pills: Array.from(document.querySelectorAll('.risk-pill')).map((pill) => pill.textContent.trim()),
      bodyText: document.querySelector('#enhance-body')?.textContent || '',
      status: document.querySelector('#enhance-status')?.textContent || ''
    };
  });
  check('privacy preview detects real JPEG EXIF and GPS metadata with a risk summary',
    privacy.flags.exif_present === true && privacy.flags.gps_present === true &&
    privacy.risks.has_device === true && privacy.risks.has_location === true &&
    privacy.pills.some((label) => label.includes('EXIF')) &&
    privacy.pills.some((label) => label.includes('GPS')) &&
    privacy.bodyText.includes('位置风险：有') && privacy.bodyText.includes('设备信息：有'),
    JSON.stringify(privacy));
  check('privacy preview leaves the source JPEG byte-for-byte unchanged',
    fs.readFileSync(privacySource).equals(privacyBytes));

  await page.click('[data-enhance-tab="tasks"]');
  await waitUntil(() => document.querySelector('.enhance-task-card[data-task-id="e2e-persisted-task"]'));
  const taskState = await page.evaluate(() => {
    const card = document.querySelector('.enhance-task-card[data-task-id="e2e-persisted-task"]');
    const progress = card.querySelector('[role="progressbar"]');
    return {
      text: card.textContent,
      progress: progress?.getAttribute('aria-valuenow'),
      pause: Boolean(card.querySelector('[data-task-control="pause"]')),
      cancel: Boolean(card.querySelector('[data-task-control="cancel"]')),
      timerPending: Boolean(window.PhotoStudioEnhancements.state.taskTimer)
    };
  });
  check('tasks tab reads a persisted batch task and renders progress plus controls',
    taskState.text.includes('e2e-persisted-task') && taskState.text.includes('批量导出测试') &&
    taskState.text.includes('1 / 3') && taskState.progress === '33' &&
    taskState.pause && taskState.cancel && taskState.timerPending,
    JSON.stringify(taskState));

  await page.click('[data-enhance-action="task-control"][data-task-id="e2e-persisted-task"][data-task-control="pause"]');
  await waitUntil(() => document.querySelector('#enhance-status')?.textContent.includes('已提交控制请求'));
  let controlFiles = [];
  for (let i = 0; i < 40; i++) {
    controlFiles = fs.existsSync(controlsDir)
      ? fs.readdirSync(controlsDir).filter((name) => name.endsWith('.json'))
      : [];
    if (controlFiles.length) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const control = controlFiles.length
    ? JSON.parse(fs.readFileSync(path.join(controlsDir, controlFiles[0]), 'utf8'))
    : null;
  check('task control writes a persistent pause command for the MCP/CLI worker',
    control && control.task_id === persistedTask.task_id && control.action === 'pause',
    JSON.stringify(control));

  await page.click('[data-enhance-tab="permissions"]');
  await waitUntil(() => document.querySelectorAll('input[name="permission-mode"]').length === 4);
  const initialPermission = await page.evaluate(() => ({
    checked: document.querySelector('input[name="permission-mode"]:checked')?.value,
    roots: document.querySelector('#permission-roots')?.value || ''
  }));
  await page.check('input[name="permission-mode"][value="controlled"]');
  await page.fill('#permission-roots', allowedDir);
  await page.click('[data-enhance-action="permission-save"]');
  await waitUntil(() => document.querySelector('#enhance-status')?.textContent.includes('权限设置已保存'));
  await waitUntil((expected) => document.querySelector('#permission-roots')?.value === expected, allowedDir);
  const permissionUi = await page.evaluate(async () => ({
    checked: document.querySelector('input[name="permission-mode"]:checked')?.value,
    roots: document.querySelector('#permission-roots')?.value || '',
    intro: document.querySelector('.enhance-permission-intro')?.textContent || '',
    status: document.querySelector('#enhance-status')?.textContent || '',
    ipc: await window.photoStudio.permissionsGet()
  }));
  const permissionFile = fs.existsSync(permissionPath)
    ? JSON.parse(fs.readFileSync(permissionPath, 'utf8'))
    : null;
  check('permission workbench saves controlled mode and roots through shared runtime state',
    initialPermission.checked === 'draft' &&
    permissionUi.checked === 'controlled' &&
    permissionUi.roots === allowedDir &&
    permissionUi.intro.includes('当前模式：controlled') &&
    permissionUi.ipc.ok === true && permissionUi.ipc.mode === 'controlled' &&
    permissionUi.ipc.roots.length === 1 && permissionUi.ipc.roots[0] === path.resolve(allowedDir) &&
    permissionFile && permissionFile.mode === 'controlled' &&
    permissionFile.roots[0] === path.resolve(allowedDir),
    JSON.stringify({ initialPermission, permissionUi, permissionFile }));

  await page.click('[data-enhance-tab="candidates"]');
  await waitUntil(() => document.querySelector('#enhance-body')?.textContent.includes('暂无候选方案'));
  const candidateTab = await page.evaluate(() => ({
    selected: document.querySelector('[data-enhance-tab="candidates"]')?.getAttribute('aria-selected'),
    text: document.querySelector('#enhance-body')?.textContent || ''
  }));
  check('candidates tab remains usable after switching through all workbench sections',
    candidateTab.selected === 'true' && candidateTab.text.includes('暂无候选方案'),
    JSON.stringify(candidateTab));

  await page.locator('#dialog-enhancements [data-close]').first().click();
  await waitUntil(() => document.querySelector('[data-testid="dialog-enhancements"]').hidden === true);

  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 240;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await window.PhotoStudioDebug.openImageDataUrl(canvas.toDataURL('image/png'), 'overexposed-e2e.png', null);
  });
  await waitUntil(() => {
    const doc = window.PhotoStudioDebug.activeDoc();
    return Boolean(doc && doc.name === 'overexposed-e2e' && doc.width === 320 && doc.height === 240);
  });

  await page.click('[data-testid="tutorials-open"]');
  await waitUntil(() => document.querySelector('#dialog-tutorials').hidden === false);
  await waitUntil(() => document.querySelector('[data-learning-action="assess"]'));
  await waitUntil(() => {
    const image = document.querySelector('#tutorials-content .tutorial-example img');
    return Boolean(image && image.complete && image.naturalWidth > 0);
  });
  const tutorialExample = await page.evaluate(() => ({
    image: document.querySelector('#tutorials-content .tutorial-example img')?.getAttribute('src') || '',
    imageWidth: document.querySelector('#tutorials-content .tutorial-example img')?.naturalWidth || 0,
    tryButton: document.querySelector('[data-learning-action="try-example"]')?.textContent.trim() || '',
    assertions: document.querySelectorAll('[data-testid="tutorial-assertions"] li').length,
    caption: document.querySelector('.tutorial-example figcaption')?.textContent || ''
  }));
  check('tutorial article renders its offline example image, try button and executable assertions',
    /assets\/tutorials\/exposure-triangle\.svg$/.test(tutorialExample.image) &&
    tutorialExample.imageWidth > 0 && tutorialExample.tryButton.includes('试一试') &&
    tutorialExample.assertions >= 2 && tutorialExample.caption.length > 0,
    JSON.stringify(tutorialExample));
  const beforeAssess = await page.evaluate(() => ({
    progress: document.querySelector('.tutorial-learning-progress')?.textContent || '',
    title: document.querySelector('.tutorial-article-head h2')?.textContent || ''
  }));
  await page.click('[data-learning-action="assess"]');
  await waitUntil(() => document.querySelector('[data-testid="learning-result"]'));
  const assessed = await page.evaluate(() => {
    const result = document.querySelector('[data-testid="learning-result"]');
    return {
      score: result.querySelector('.tutorial-learning-score strong')?.textContent || '',
      summary: result.querySelector('.tutorial-learning-score span')?.textContent || '',
      findings: result.querySelectorAll('ul li').length,
      createRecipe: Boolean(result.querySelector('[data-learning-action="create-recipe"]')),
      progress: document.querySelector('.tutorial-learning-progress')?.textContent || '',
      resultText: result.textContent || ''
    };
  });
  check('tutorial learn-assess-fix evaluates the active photo and shows findings plus progress',
    beforeAssess.title.length > 0 && beforeAssess.progress.includes('尚未评估') &&
    /\d/.test(assessed.score) && assessed.findings > 0 && assessed.createRecipe &&
    assessed.progress.includes('已练习 1 次') &&
    (assessed.resultText.includes('曝光') || assessed.resultText.includes('高光')),
    JSON.stringify({ beforeAssess, assessed }));

  await page.click('[data-learning-action="create-recipe"]');
  await waitUntil(() => document.querySelector('[data-learning-action="send-recipe"]'));
  const recipe = await page.evaluate(() => {
    const details = document.querySelector('.tutorial-recipe');
    const raw = details?.querySelector('pre')?.textContent || '';
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch (_) { parsed = null; }
    return {
      summary: details?.querySelector('summary')?.textContent || '',
      parsed,
      sendButton: Boolean(details?.querySelector('[data-learning-action="send-recipe"]'))
    };
  });
  check('tutorial assessment creates an executable practice recipe for the agent',
    recipe.summary.includes('查看练习配方') && recipe.sendButton &&
    recipe.parsed && recipe.parsed.schema_version === 2 &&
    Array.isArray(recipe.parsed.steps) && recipe.parsed.steps.length > 0 &&
    recipe.parsed.learning && recipe.parsed.learning.tutorialId,
    JSON.stringify(recipe));

  await page.click('[data-learning-action="try-example"]');
  await waitUntil(() => document.getElementById('dialog-tutorials').hidden === true &&
    window.PhotoStudioDebug.activeDoc()?.name === '教程示例-exposure-triangle', null, 15000);
  const exampleDocument = await page.evaluate(() => {
    const doc = window.PhotoStudioDebug.activeDoc();
    return {
      id: doc?.id || '',
      name: doc?.name || '',
      width: doc?.width || 0,
      height: doc?.height || 0,
      docs: window.PhotoStudioDebug.state.docs.length
    };
  });
  check('try-this-example opens the local tutorial image as a real editable document',
    exampleDocument.name === '教程示例-exposure-triangle' &&
    exampleDocument.width > 100 && exampleDocument.height > 100 && exampleDocument.docs >= 3,
    JSON.stringify(exampleDocument));

  await page.evaluate(() => window.PhotoStudioTutorialsUI.open('exposure-triangle'));
  await waitUntil(() => document.getElementById('dialog-tutorials').hidden === false);
  await page.click('[data-learning-action="assess"]');
  await waitUntil(() => document.querySelector('[data-learning-action="quick-fix"]'));
  const tutorialFixReady = await page.evaluate(() => {
    const result = document.querySelector('[data-testid="learning-result"]');
    const state = window.PhotoStudioTutorialsUI.state().learningResults['exposure-triangle'];
    return {
      findings: state?.assessment?.findings?.map((item) => item.code) || [],
      fixButton: result?.querySelector('[data-learning-action="quick-fix"]')?.textContent.trim() || '',
      original: (() => {
        const doc = window.PhotoStudioDebug.state.docs.find((item) => item.id === window.PhotoStudioDebug.activeDoc()?.id);
        return { id: doc?.id || '', dataUrl: doc ? window.PhotoStudioDebug.composeDoc(doc, doc.width, doc.height, { noPreview: true }).toDataURL('image/png') : '' };
      })()
    };
  });
  check('the deliberately dark example fails its exposure assertion and exposes a safe one-click fix',
    tutorialFixReady.findings.includes('exposure_dark') && tutorialFixReady.fixButton === '一键修',
    JSON.stringify({ findings: tutorialFixReady.findings, fixButton: tutorialFixReady.fixButton }));

  const originalDocId = tutorialFixReady.original.id;
  await page.click('[data-learning-action="quick-fix"]');
  await waitUntil(() => document.querySelector('[data-testid="quick-fix-result"]'), null, 30000);
  const tutorialFix = await page.evaluate((docId) => {
    const result = document.querySelector('[data-testid="quick-fix-result"]');
    const images = Array.from(result.querySelectorAll('.quick-fix-pair img')).map((image) => image.src);
    const state = window.PhotoStudioTutorialsUI.state().learningResults['exposure-triangle'];
    const original = window.PhotoStudioDebug.state.docs.find((doc) => doc.id === docId);
    return {
      beforeSrc: images[0] || '',
      afterSrc: images[1] || '',
      status: result.querySelector('.quick-fix-status')?.textContent || '',
      resultText: result.textContent || '',
      originalStillThere: Boolean(original),
      originalData: original ? window.PhotoStudioDebug.composeDoc(original, original.width, original.height, { noPreview: true }).toDataURL('image/png') : '',
      activeId: window.PhotoStudioDebug.activeDoc()?.id || '',
      docs: window.PhotoStudioDebug.state.docs.length,
      result: state?.fixResult || null
    };
  }, originalDocId);
  check('one-click fix runs on a copy, changes pixels and renders a before/after comparison',
    tutorialFix.beforeSrc.startsWith('data:image/png;base64,') &&
    tutorialFix.afterSrc.startsWith('data:image/png;base64,') &&
    tutorialFix.beforeSrc !== tutorialFix.afterSrc &&
    tutorialFix.originalStillThere && tutorialFix.originalData === tutorialFixReady.original.dataUrl &&
    tutorialFix.activeId !== originalDocId && tutorialFix.docs === exampleDocument.docs + 1 &&
    tutorialFix.result && tutorialFix.result.resolved === true && tutorialFix.result.diff.changedPixels > 0 &&
    tutorialFix.resultText.includes('修复前') && tutorialFix.resultText.includes('修复后'),
    JSON.stringify({
      before: tutorialFix.beforeSrc.slice(0, 32),
      after: tutorialFix.afterSrc.slice(0, 32),
      originalUnchanged: tutorialFix.originalData === tutorialFixReady.original.dataUrl,
      docs: tutorialFix.docs,
      diff: tutorialFix.result && tutorialFix.result.diff,
      resolved: tutorialFix.result && tutorialFix.result.resolved,
      introduced: tutorialFix.result && tutorialFix.result.introducedFindings,
      beforeMetrics: tutorialFix.result && tutorialFix.result.before && tutorialFix.result.before.metrics,
      afterMetrics: tutorialFix.result && tutorialFix.result.after && tutorialFix.result.after.metrics
    }));

  const tutorialExportPath = path.join(tempUserData, 'tutorial-quick-fix.png');
  const tutorialExport = await page.evaluate(async (filePath) => {
    const result = window.PhotoStudioTutorialsUI.state().learningResults['exposure-triangle'].fixResult;
    return await window.PhotoStudioQuickFix.exportResult(result, { filePath });
  }, tutorialExportPath);
  check('the repaired comparison image can be exported as a delivery file',
    tutorialExport.ok === true && fs.existsSync(tutorialExportPath) &&
    fs.statSync(tutorialExportPath).size > 1000 &&
    fs.readFileSync(tutorialExportPath).subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    JSON.stringify({ tutorialExport, size: fs.existsSync(tutorialExportPath) ? fs.statSync(tutorialExportPath).size : 0 }));

  await page.locator('#dialog-tutorials [data-close]').first().click();
  await waitUntil(() => document.querySelector('#dialog-tutorials').hidden === true);

  check('renderer makes no external network requests during enhancement flows',
    externalRequests.length === 0, externalRequests.slice(0, 3).join(' | '));
  check('no page errors during the enhancement UI flow',
    pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  check('no console errors during the enhancement UI flow',
    consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  check('document body has no horizontal overflow',
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    await page.evaluate(() => document.documentElement.scrollWidth + '>' + window.innerWidth));

  const passed = checks.filter((item) => item.ok).length;
  const failed = checks.filter((item) => !item.ok).length;
  console.log('SUMMARY', JSON.stringify({ passed, failed, total: checks.length }));
  await electronApp.close();
  try { fs.rmSync(tempUserData, { recursive: true, force: true }); } catch (_) {}
  process.exitCode = failed ? 1 : 0;
} catch (error) {
  console.error('UI ENHANCEMENT E2E THREW', error && error.stack || error);
  try { await electronApp.close(); } catch (_) {}
  try { fs.rmSync(tempUserData, { recursive: true, force: true }); } catch (_) {}
  process.exitCode = 1;
}
