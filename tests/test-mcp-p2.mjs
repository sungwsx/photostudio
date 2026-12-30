#!/usr/bin/env node
/* PhotoStudio — MCP core integration tests for P0/P1/P2 tool bridges. */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const appRequire = createRequire(path.join(appDir, 'package.json'));
const { createMcpCore } = appRequire('./mcp-server.js');
const psd = appRequire('./psd.js');
const { PNG } = appRequire('pngjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-mcp-p2-'));
const checks = [];
let failed = 0;
function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  if (!ok) failed++;
  checks.push({ name, ok, detail: ok ? '' : String(detail).slice(0, 1200) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}
function checkEq(name, actual, expected) {
  check(name, Object.is(actual, expected), 'actual=' + JSON.stringify(actual) + ' expected=' + JSON.stringify(expected));
}
function checkDeep(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), 'actual=' + JSON.stringify(actual) + ' expected=' + JSON.stringify(expected));
}

const png = new PNG({ width: 1, height: 1 });
png.data[0] = 32;
png.data[1] = 96;
png.data[2] = 160;
png.data[3] = 255;
const pngBytes = PNG.sync.write(png);
const onePixelPng = 'data:image/png;base64,' + pngBytes.toString('base64');

const state = {
  calls: [],
  doc: {
    ok: true,
    document_id: 'doc-1',
    file_path: null,
    name: 'test',
    width: 64,
    height: 48,
    zoom: 1,
    active_layer_id: 'layer-1',
    layers: [{ id: 'layer-1', name: '背景', type: 'raster', visible: true, opacity: 100, blendMode: 'normal' }],
    groups: [],
    selection: null,
    history: ['打开图片'],
    history_index: 0
  },
  restored: false,
  snapshots: [],
  psdPayload: null,
  exportPayload: null,
  candidate: null
};

const fakeWindow = {
  __photoStudioReady: true,
  PhotoStudioMcp: {
    resetWorkspace() {
      state.calls.length = 0;
      state.restored = false;
      return { ok: true };
    },
    listTools() {
      return [
        { name: 'photo_get_document_state', title: 'state', description: 'state', inputSchema: { type: 'object', properties: {} } },
        { name: 'photo_add_text', title: 'text', description: 'text', inputSchema: { type: 'object', properties: {} } },
        { name: 'photo_export_image', title: 'export', description: 'export', inputSchema: { type: 'object', properties: {} } }
      ];
    },
    call(name, args) {
      state.calls.push({ name, args });
      if (name === 'photo_get_document_state') return { ...state.doc };
      if (name === 'photo_snapshot') {
        const id = 'snap-' + (state.snapshots.length + 1);
        state.snapshots.push({ id, name: args.name });
        return { ok: true, snapshot_id: id };
      }
      if (name === 'photo_restore_snapshot') {
        state.restored = true;
        return { ok: true, snapshot_id: args.snapshot_id };
      }
      if (name === 'photo_add_text') return { ok: true, layer_id: 'text-layer' };
      if (name === 'photo_export_image') return { ok: true, path: args.path, width: 64, height: 48, bytes: 123 };
      if (name === 'photo_assert') {
        const bad = (args.checks || []).find((item) => item && item.expected === false && item.type === 'equals');
        return { ok: !bad, passed: bad ? 0 : (args.checks || []).length, failed: bad ? 1 : 0, checks: [] };
      }
      if (name === 'photo_edit_report') return { ok: true, report_id: 'report-1', report: { title: args.title } };
      if (name === 'photo_import_generated_layer') {
        state.candidate = { id: 'cand-1', layer_id: 'gen-layer', ...args };
        return { ok: true, candidate_id: 'cand-1', layer_id: 'gen-layer' };
      }
      if (name === 'photo_open_image') {
        state.doc.file_path = args.path;
        return { ...state.doc, file_path: args.path };
      }
      if (name === 'photo_close_document') return { ok: true };
      if (name === 'photo_resize_document') return { ok: true, width: args.width, height: args.height };
      return { ok: false, error: 'fake renderer does not implement ' + name };
    },
    openPsdDocument(payload) {
      state.psdPayload = payload;
      return {
        ok: true,
        document_id: 'psd-doc',
        width: payload.width,
        height: payload.height,
        layers: payload.layers,
        imported_psd: true,
        structure_preserved: Boolean(payload.structure)
      };
    },
    openImage(payload) {
      state.doc.file_path = payload.filePath || null;
      state.doc.name = payload.name || 'image';
      return { ...state.doc, file_path: payload.filePath || null };
    },
    exportPsdPayload() {
      return state.exportPayload;
    },
    exportData() {
      return { ok: true, dataUrl: onePixelPng, width: 64, height: 48 };
    },
    exportEvidence() {
      return {
        ok: true,
        filename: 'evidence',
        json: '{"ok":true}',
        html: '<!doctype html><title>evidence</title>',
        images: { before: onePixelPng, after: onePixelPng, diff: onePixelPng }
      };
    },
    bestPhotoAnalyze(payload) {
      return { ok: true, id: payload.id, name: payload.name, path: payload.path, analysis: {} };
    },
    bestPhotoRank(payload) {
      return {
        ok: true,
        summary: 'mock ranking',
        ranking: (payload.entries || []).map((entry, index) => ({
          id: entry.id,
          name: entry.name,
          path: entry.path,
          total: 90 - index * 10,
          recommendation: index === 0 ? 'keep' : 'review',
          scores: {},
          reasons: ['mock'],
          warnings: []
        }))
      };
    }
  }
};

const core = createMcpCore({
  app: { quit() {}, getPath() { return tmp; } },
  window: {
    isDestroyed: () => false,
    webContents: {
      executeJavaScript(expression) {
        return vm.runInNewContext(expression, { window: fakeWindow, JSON, Date, Math });
      }
    }
  }
});

async function main() {
  const validRecipe = {
    name: 'generic assertion workflow',
    schema_version: 2,
    steps: [{ id: 'text', tool: 'photo_add_text', args: { text: 'hello' } }],
    assertions: [{ type: 'equals', path: 'steps.0.ok', expected: true }],
    permissions: { overwrite: false, network: false },
    report: { enabled: false },
    on_fail: 'rollback'
  };
  const validated = await core.callTool('photo_validate_recipe', { recipe: validRecipe });
  checkEq('photo_validate_recipe 接受 v2 配方', validated.ok, true);
  checkEq('photo_validate_recipe 返回步数', validated.steps, 1);

  const migrated = await core.callTool('photo_validate_recipe', {
    recipe: { name: 'v1', steps: [{ tool: 'photo_add_text', args: { text: 'x' } }] }
  });
  checkEq('photo_validate_recipe 迁移 v1 到 v2', migrated.recipe.schema_version, 2);
  check('photo_validate_recipe 返回迁移提示', migrated.migrated && migrated.warnings.length > 0);

  const applied = await core.callTool('photo_apply_recipe', { recipe: validRecipe });
  checkEq('photo_apply_recipe 支持 WorkflowPack 通用断言', applied.ok, true);
  checkEq('通用断言读取 steps.0.ok', applied.assertions.generic[0].actual, true);
  checkEq('通用断言通过计数', applied.assertions.failed, 0);

  const failingRecipe = {
    ...validRecipe,
    assertions: [{ type: 'equals', path: 'steps.0.ok', expected: false }]
  };
  const failedRun = await core.callTool('photo_apply_recipe', { recipe: failingRecipe });
  checkEq('通用断言失败会令配方失败', failedRun.ok, false);
  checkEq('通用断言失败触发 rollback', failedRun.rolled_back, true);
  check('rollback 确实调用 photo_restore_snapshot', state.restored);

  const aliasRecipe = {
    name: 'assert alias workflow',
    schema_version: 2,
    steps: [{ id: 'text', tool: 'photo_add_text', args: { text: 'hello' } }],
    assert: [{ type: 'equals', path: 'steps.0.ok', expected: true }],
    permissions: { overwrite: false, network: false },
    report: false
  };
  const aliasValidated = await core.callTool('photo_validate_recipe', { recipe: aliasRecipe });
  check('photo_validate_recipe 接受 assert 别名并归一化为 assertions',
    aliasValidated.ok === true && Array.isArray(aliasValidated.recipe.assertions) && aliasValidated.recipe.assertions.length === 1,
    JSON.stringify(aliasValidated));
  const aliasApplied = await core.callTool('photo_apply_recipe', { recipe: aliasRecipe });
  check('photo_apply_recipe 支持 assert 别名', aliasApplied.ok === true && aliasApplied.assertions && aliasApplied.assertions.failed === 0,
    JSON.stringify(aliasApplied));
  state.restored = false;
  const aliasFailedRun = await core.callTool('photo_apply_recipe', {
    recipe: { ...aliasRecipe, assert: [{ type: 'equals', path: 'steps.0.ok', expected: false }] }
  });
  check('assert 别名失败会令配方失败并 rollback',
    aliasFailedRun.ok === false && aliasFailedRun.rolled_back === true && state.restored === true,
    JSON.stringify(aliasFailedRun));

  const existingOut = path.join(tmp, 'existing.png');
  fs.writeFileSync(existingOut, pngBytes);
  const exportCallBefore = state.calls.filter((call) => call.name === 'photo_export_image').length;
  const blockedExport = await core.callTool('photo_apply_recipe', {
    recipe: {
      name: 'no overwrite',
      steps: [{ tool: 'photo_export_image', args: { path: existingOut } }],
      permissions: { overwrite: false, network: false },
      report: { enabled: false }
    }
  });
  checkEq('overwrite:false 会拒绝覆盖已有输出', blockedExport.ok, false);
  check('被拒绝的导出没有调用渲染器', state.calls.filter((call) => call.name === 'photo_export_image').length === exportCallBefore);

  const sourceDir = path.join(tmp, 'batch-source');
  fs.mkdirSync(sourceDir, { recursive: true });
  const sourceInput = path.join(sourceDir, 'source.png');
  fs.writeFileSync(sourceInput, pngBytes);
  const approvalBatch = await core.callTool('photo_batch_apply', {
    recipe: {
      name: 'batch approval',
      approval: { required: true, before: [] },
      steps: [{ tool: 'photo_add_text', args: { text: 'hello' } }],
      report: false
    },
    inputs: [sourceInput],
    output_dir: path.join(tmp, 'batch-approval-out')
  });
  check('photo_batch_apply refuses recipes with approval nodes until approved',
    approvalBatch.ok === false && approvalBatch.pending_approval === true,
    JSON.stringify(approvalBatch));

  const recipeApproval = await core.callTool('photo_apply_recipe', {
    recipe: {
      name: 'recipe approval',
      approval: true,
      steps: [{ tool: 'photo_add_text', args: { text: 'hello' } }],
      report: false
    }
  });
  check('photo_apply_recipe preserves recipe-level approval.required semantics',
    recipeApproval.ok === false && recipeApproval.pending_approval === true,
    JSON.stringify(recipeApproval));

  const approvalVariants = [
    ['boolean approval', true, [{ tool: 'photo_add_text', args: { text: 'hello' } }]],
    ['export action approval', { required: true, before: ['export'] }, [{ tool: 'photo_add_text', args: { text: 'hello' } }]],
    ['batch action approval', { required: true, before: ['batch'] }, [{ tool: 'photo_add_text', args: { text: 'hello' } }]],
    ['empty-step approval', { required: true, before: [] }, []]
  ];
  for (const [label, approval, steps] of approvalVariants) {
    const variant = await core.callTool('photo_batch_apply', {
      recipe: { name: label, approval, steps, report: false },
      inputs: [sourceInput],
      output_dir: path.join(tmp, 'batch-' + label.replace(/[^a-z]+/g, '-'))
    });
    check('photo_batch_apply requires approval for ' + label,
      variant.ok === false && variant.pending_approval === true,
      JSON.stringify(variant));
  }

  const stepApproval = await core.callTool('photo_apply_recipe', {
    recipe: {
      name: 'step approval',
      steps: [{ tool: 'photo_add_text', approval: { required: true }, args: { text: 'hello' } }],
      report: false
    }
  });
  check('photo_apply_recipe honors object-form step approval requirements',
    stepApproval.ok === false && stepApproval.pending_approval === true,
    JSON.stringify(stepApproval));
  const stepApproved = await core.callTool('photo_apply_recipe', {
    recipe: {
      name: 'step approval',
      steps: [{ tool: 'photo_add_text', approval: { required: true }, args: { text: 'hello' } }],
      report: false
    },
    approved: true
  });
  check('approved:true unlocks an object-form step approval', stepApproved.ok === true, JSON.stringify(stepApproved));

  const sourceBefore = fs.readFileSync(sourceInput);
  const sourceOverwrite = await core.callTool('photo_batch_apply', {
    recipe: {
      name: 'draft source protection',
      permissions: { overwrite: true },
      steps: [{ tool: 'photo_export_image', args: { path: sourceInput, overwrite: true } }],
      report: false
    },
    inputs: [sourceInput],
    output_dir: sourceDir
  });
  check('batch recipe steps cannot bypass draft source-file protection',
    sourceOverwrite.ok === false && sourceOverwrite.failed >= 1
    && fs.readFileSync(sourceInput).equals(sourceBefore),
    JSON.stringify({ result: sourceOverwrite, unchanged: fs.readFileSync(sourceInput).equals(sourceBefore) }));

  const existingDraftTarget = path.join(tmp, 'draft-existing.png');
  fs.writeFileSync(existingDraftTarget, pngBytes);
  const draftExportOverwrite = await core.callTool('photo_export_image', {
    path: existingDraftTarget,
    overwrite: true
  });
  check('draft mode refuses to overwrite an existing export even with overwrite:true',
    draftExportOverwrite.ok === false && /草稿模式/.test(draftExportOverwrite.error || ''),
    JSON.stringify(draftExportOverwrite));

  const reportDir = path.join(tmp, 'report-draft');
  fs.mkdirSync(reportDir, { recursive: true });
  const existingEvidence = path.join(reportDir, 'evidence.json');
  fs.writeFileSync(existingEvidence, '{"original":true}');
  const reportOverwrite = await core.callTool('photo_export_report', {
    report_id: 'report-1',
    directory: reportDir,
    overwrite: true
  });
  check('draft mode refuses to overwrite an existing evidence bundle',
    reportOverwrite.ok === false && /草稿模式/.test(reportOverwrite.error || '')
    && fs.readFileSync(existingEvidence, 'utf8') === '{"original":true}',
    JSON.stringify(reportOverwrite));

  const draftReportOut = path.join(tmp, 'batch-report-draft');
  const draftReportTask = await core.callTool('photo_batch_apply', {
    recipe: {
      name: 'draft report task',
      steps: [{ tool: 'photo_add_text', args: { text: 'report' } }],
      permissions: { overwrite: false, network: false },
      report: false
    },
    inputs: [sourceInput],
    output_dir: draftReportOut,
    report: false
  });
  const draftReportSentinel = path.join(draftReportOut, 'batch-report.json');
  fs.writeFileSync(draftReportSentinel, '{"sentinel":true}');
  const draftReportOverwrite = await core.callTool('photo_batch_report', {
    task_id: draftReportTask.task_id,
    directory: draftReportOut
  });
  check('draft mode refuses to overwrite an existing batch report',
    draftReportTask.ok === true && draftReportOverwrite.ok === false
    && /已存在/.test(draftReportOverwrite.error || '')
    && fs.readFileSync(draftReportSentinel, 'utf8') === '{"sentinel":true}'
    && !fs.existsSync(path.join(draftReportOut, 'batch-report.html')),
    JSON.stringify({ task: draftReportTask, report: draftReportOverwrite }));

  const pickDir = path.join(tmp, 'pick-draft');
  fs.mkdirSync(pickDir, { recursive: true });
  const pickA = path.join(pickDir, 'pick-a.png');
  const pickB = path.join(pickDir, 'pick-b.png');
  fs.writeFileSync(pickA, pngBytes);
  fs.writeFileSync(pickB, pngBytes);
  const existingSidecar = path.join(pickDir, 'pick-a.xmp');
  fs.writeFileSync(existingSidecar, 'old-xmp');
  const sidecarOverwrite = await core.callTool('photo_pick_best', {
    paths: [pickA, pickB],
    write_sidecar: true,
    overwrite: true,
    legacy: true
  });
  check('draft mode refuses to overwrite an existing XMP sidecar',
    sidecarOverwrite.ok === false && /草稿模式/.test(sidecarOverwrite.error || '')
    && fs.readFileSync(existingSidecar, 'utf8') === 'old-xmp'
    && !fs.existsSync(path.join(pickDir, 'pick-b.xmp')),
    JSON.stringify(sidecarOverwrite));

  const metaSource = path.join(tmp, 'meta-source.jpg');
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, 0x08]), Buffer.from('Exif\0\0')]);
  const comment = Buffer.concat([Buffer.from([0xff, 0xfe, 0x00, 0x06]), Buffer.from('GPS!')]);
  fs.writeFileSync(metaSource, Buffer.concat([
    Buffer.from([0xff, 0xd8]), app1, comment,
    Buffer.from([0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9])
  ]));
  const sidecar = path.join(tmp, 'meta-source.xmp');
  const wroteMeta = await core.callTool('photo_write_metadata', {
    path: metaSource,
    metadata: { title: '测试标题', rating: 5, keywords: ['隐私', '测试'], location: '上海' },
    sidecar_path: sidecar
  });
  checkEq('photo_write_metadata 写入新 sidecar', wroteMeta.ok, true);
  const readMeta = await core.callTool('photo_read_metadata', { path: metaSource });
  checkEq('photo_read_metadata 读回 sidecar', readMeta.source, 'sidecar');
  checkEq('photo_read_metadata 读回 rating', readMeta.metadata.rating, 5);
  check('photo_read_metadata 返回图片 SHA-256', /^[a-f0-9]{64}$/.test(readMeta.imageSha256));

  const privacy = await core.callTool('photo_privacy_preview', { metadata: readMeta.metadata });
  checkEq('photo_privacy_preview 成功', privacy.ok, true);
  check('photo_privacy_preview 识别位置敏感字段', privacy.risk_summary.has_location === true);
  check('photo_privacy_preview 移除位置字段', !('location' in privacy.preview));
  const privacyPath = await core.callTool('photo_privacy_preview', { path: metaSource });
  checkEq('photo_privacy_preview(path) 成功', privacyPath.ok, true);
  check('photo_privacy_preview(path) 读取容器 EXIF', privacyPath.privacy_flags.exif_present === true);
  check('photo_privacy_preview(path) 识别注释段', privacyPath.privacy_flags.comment_present === true);
  check('photo_privacy_preview(path) 风险汇总包含设备与注释',
    privacyPath.risk_summary.has_device === true && privacyPath.risk_summary.has_comment === true);
  const cleanPngPath = path.join(tmp, 'privacy-clean.png');
  fs.writeFileSync(cleanPngPath, pngBytes);
  const cleanPreview = await core.callTool('photo_privacy_preview', { path: cleanPngPath });
  check('a clean PNG does not report a location risk or removed fields',
    cleanPreview.ok && cleanPreview.risk_summary.has_location === false
    && cleanPreview.removed_fields.length === 0, JSON.stringify(cleanPreview.risk_summary));
  const cityPreview = await core.callTool('photo_privacy_preview', { metadata: { city: '上海' } });
  check('city-only metadata is detected and removed',
    cityPreview.ok && cityPreview.risk_summary.has_location === true
    && !('city' in cityPreview.preview) && cityPreview.removed_fields.includes('city'),
    JSON.stringify({ summary: cityPreview.risk_summary, removed: cityPreview.removed_fields }));

  const stripped = await core.callTool('photo_strip_metadata', {
    path: metaSource,
    output: path.join(tmp, 'meta-clean.jpg')
  });
  checkEq('photo_strip_metadata 写入新图片', stripped.ok, true);
  const cleanBytes = fs.readFileSync(stripped.path);
  check('photo_strip_metadata 剥离 EXIF', !cleanBytes.includes(Buffer.from('Exif\0\0')));
  check('photo_strip_metadata 剥离注释', !cleanBytes.includes(Buffer.from('GPS!')));
  check('photo_strip_metadata 保留原图', fs.readFileSync(metaSource).includes(Buffer.from('Exif\0\0')));
  const privacyClean = await core.callTool('photo_privacy_preview', { path: stripped.path });
  check('photo_privacy_preview 检测到剥离后的容器已清理',
    privacyClean.ok && !privacyClean.privacy_flags.exif_present && !privacyClean.privacy_flags.comment_present);

  const duplicateStrip = await core.callTool('photo_strip_metadata', {
    path: metaSource,
    output: stripped.path
  });
  checkEq('默认拒绝覆盖已有隐私副本', duplicateStrip.ok, false);
  const draftOverwrite = await core.callTool('photo_strip_metadata', {
    path: metaSource,
    output: stripped.path,
    overwrite: true
  });
  checkEq('draft 模式仍拒绝 overwrite:true', draftOverwrite.ok, false);

  await core.callTool('photo_set_permission_mode', { mode: 'approval' });
  const forgedApproval = await core.callTool('photo_export_image', {
    path: path.join(tmp, 'forged-approval.png'),
    _internal_approved: true
  });
  check('the reserved internal approval field cannot bypass approval mode',
    forgedApproval.ok === false && /保留字段/.test(forgedApproval.error || ''), JSON.stringify(forgedApproval));
  const approval = await core.callTool('photo_approve_action', {
    action: 'photo_strip_metadata',
    path: stripped.path
  });
  const approvedOverwrite = await core.callTool('photo_strip_metadata', {
    path: metaSource,
    output: stripped.path,
    overwrite: true,
    approval_token: approval.approval_token
  });
  checkEq('approval 模式一次性 token 可覆盖输出', approvedOverwrite.ok, true);
  const reused = await core.callTool('photo_strip_metadata', {
    path: metaSource,
    output: stripped.path,
    overwrite: true,
    approval_token: approval.approval_token
  });
  checkEq('一次性审批 token 不能重复使用', reused.ok, false);

  const approvalInput = path.join(tmp, 'approval-batch-input.png');
  fs.writeFileSync(approvalInput, pngBytes);
  const approvedOut = path.join(tmp, 'approved-out');
  const outsideStepOutput = path.join(tmp, 'outside-step-output.png');
  const batchToken = await core.callTool('photo_approve_action', {
    action: 'photo_batch_apply',
    path: approvedOut
  });
  const outsideBatch = await core.callTool('photo_batch_apply', {
    recipe: {
      name: 'outside output attempt',
      permissions: { overwrite: false, network: false },
      steps: [{ tool: 'photo_export_image', args: { path: outsideStepOutput } }],
      report: false
    },
    inputs: [approvalInput],
    output_dir: approvedOut,
    approval_token: batchToken.approval_token
  });
  check('batch approval for output_dir does not authorize writes outside it',
    outsideBatch.ok === false && outsideBatch.failed >= 1 && !fs.existsSync(outsideStepOutput),
    JSON.stringify(outsideBatch));

  const approvedOut2 = path.join(tmp, 'approved-out-2');
  const batchToken2 = await core.callTool('photo_approve_action', {
    action: 'photo_batch_apply',
    path: approvedOut2
  });
  const insideBatch = await core.callTool('photo_batch_apply', {
    recipe: {
      name: 'inside output',
      permissions: { overwrite: false, network: false },
      steps: [{ tool: 'photo_add_text', args: { text: 'approved' } }],
      report: false
    },
    inputs: [approvalInput],
    output_dir: approvedOut2,
    approval_token: batchToken2.approval_token
  });
  check('batch approval allows scoped writes inside the approved output_dir',
    insideBatch.ok === true && insideBatch.succeeded === 1
    && fs.existsSync(path.join(approvedOut2, 'approval-batch-input.png')),
    JSON.stringify(insideBatch));

  const approvedExisting = path.join(tmp, 'approval-existing.png');
  fs.writeFileSync(approvedExisting, pngBytes);
  const exportToken = await core.callTool('photo_approve_action', {
    action: 'photo_export_image',
    path: approvedExisting
  });
  const approvedExportOverwrite = await core.callTool('photo_export_image', {
    path: approvedExisting,
    overwrite: true,
    approval_token: exportToken.approval_token
  });
  check('approval token plus overwrite:true permits an approved export overwrite',
    approvedExportOverwrite.ok === true && fs.existsSync(approvedExisting),
    JSON.stringify(approvedExportOverwrite));

  const noPathBatchApproval = await core.callTool('photo_approve_action', {
    action: 'photo_batch_apply'
  });
  check('photo_batch_apply approval requires an explicit path',
    noPathBatchApproval.ok === false && /必须指定 path/.test(noPathBatchApproval.error || ''),
    JSON.stringify(noPathBatchApproval));

  const approvalOutside = path.join(tmp, 'approval-write-outside.png');
  const approvalOutsideOut = path.join(tmp, 'approval-write-outside-out');
  const approvalOutsideToken = await core.callTool('photo_approve_action', {
    action: 'photo_batch_apply',
    path: approvalOutsideOut
  });
  const approvalOutsideBatch = await core.callTool('photo_batch_apply', {
    recipe: {
      name: 'approval outside write',
      permissions: { writeOutsideOutput: true, overwrite: true },
      steps: [{ tool: 'photo_export_image', args: { path: approvalOutside, overwrite: true } }],
      report: false
    },
    inputs: [approvalInput],
    output_dir: approvalOutsideOut,
    approval_token: approvalOutsideToken.approval_token
  });
  check('batch approval with writeOutsideOutput remains bounded to its path',
    approvalOutsideBatch.ok === false && !fs.existsSync(approvalOutside),
    JSON.stringify(approvalOutsideBatch));

  const forbiddenRecipe = await core.callTool('photo_validate_recipe', {
    recipe: {
      name: 'control plane step',
      steps: [{ tool: 'photo_set_permission_mode', args: { mode: 'draft' } }]
    }
  });
  check('recipes reject permission control-plane tools',
    forbiddenRecipe.ok === false && /控制面工具/.test(forbiddenRecipe.error || ''),
    JSON.stringify(forbiddenRecipe));

  await core.callTool('photo_set_permission_mode', { mode: 'draft' });
  const runtimeRoot = path.join(tmp, 'runtime-state');
  const runtimeControlTarget = path.join(runtimeRoot, 'controls', 'control_injected_0000000000.json');
  const runtimeWrite = await core.callTool('photo_export_image', {
    path: runtimeControlTarget
  });
  check('MCP tools cannot write into the runtime-state directory',
    runtimeWrite.ok === false && /运行时状态目录/.test(runtimeWrite.error || '')
    && !fs.existsSync(runtimeControlTarget),
    JSON.stringify(runtimeWrite));

  const runtimePermissionPath = path.join(runtimeRoot, 'permission.json');
  const runtimePermissionBefore = fs.readFileSync(runtimePermissionPath, 'utf8');
  const runtimeTamper = await core.callTool('photo_export_metadata_manifest', {
    path: runtimePermissionPath,
    items: [{ filePath: sourceInput, metadata: { rating: 5 } }],
    format: 'lightroom-json',
    overwrite: true
  });
  check('metadata export cannot overwrite the shared permission state',
    runtimeTamper.ok === false && /运行时状态目录/.test(runtimeTamper.error || '')
    && fs.readFileSync(runtimePermissionPath, 'utf8') === runtimePermissionBefore,
    JSON.stringify(runtimeTamper));
  const caseProbe = path.join(tmp, 'case-probe');
  fs.writeFileSync(caseProbe, 'probe');
  const caseInsensitiveFs = fs.existsSync(path.join(tmp, 'CASE-PROBE'));
  if (caseInsensitiveFs) {
    const runtimeCaseAliasTarget = path.join(
      runtimeRoot.toUpperCase(),
      'CONTROLS',
      'control_case_alias_0000000000.json'
    );
    const runtimeCaseAlias = await core.callTool('photo_export_metadata_manifest', {
      path: runtimeCaseAliasTarget,
      items: [{ filePath: sourceInput, metadata: { rating: 5 } }],
      format: 'lightroom-json'
    });
    check('runtime-state protection rejects case-insensitive path aliases',
      runtimeCaseAlias.ok === false && /运行时状态目录/.test(runtimeCaseAlias.error || '')
      && !fs.existsSync(runtimeCaseAliasTarget),
      JSON.stringify(runtimeCaseAlias));
  }

  const injectedPack = await core.callTool('photo_export_skill_pack', {
    recipe: Object.assign({}, validRecipe, {
      task_id: 'task_injected',
      owner_id: 'mcp_injected',
      action: 'pause'
    }),
    output_dir: path.join(runtimeRoot, 'controls'),
    id: 'injected-pack'
  });
  check('skill-pack export cannot write into the control channel',
    injectedPack.ok === false && /运行时状态目录/.test(injectedPack.error || ''),
    JSON.stringify(injectedPack));

  const controlledRoot = path.join(tmp, 'controlled-root');
  const controlledOther = path.join(tmp, 'controlled-other');
  const dotdotRoot = path.join(tmp, 'dotdot-root');
  const dotdotOutside = path.join(tmp, 'dotdot-outside');
  fs.mkdirSync(controlledRoot, { recursive: true });
  fs.mkdirSync(controlledOther, { recursive: true });
  fs.mkdirSync(path.join(dotdotOutside, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(dotdotOutside, 'targetdir'), { recursive: true });
  fs.mkdirSync(dotdotRoot, { recursive: true });
  fs.symlinkSync('../dotdot-outside/sub', path.join(dotdotRoot, 'link2'), 'dir');
  fs.symlinkSync('link2/../targetdir', path.join(dotdotRoot, 'link1'), 'dir');
  const controlledInput = path.join(controlledRoot, 'controlled-input.png');
  fs.writeFileSync(controlledInput, pngBytes);
  const controlledOutside = path.join(tmp, 'controlled-outside.png');
  await core.callTool('photo_set_permission_mode', {
    mode: 'controlled',
    roots: [controlledRoot, controlledOther, dotdotRoot]
  });
  const dotdotEscapeTarget = path.join(dotdotRoot, 'link1', 'escaped.png');
  const dotdotEscape = await core.callTool('photo_export_image', {
    path: dotdotEscapeTarget
  });
  check('controlled mode resolves symlink/.. targets in POSIX order',
    dotdotEscape.ok === false && /受控编辑模式/.test(dotdotEscape.error || '')
    && !fs.existsSync(path.join(dotdotOutside, 'targetdir', 'escaped.png')),
    JSON.stringify(dotdotEscape));

  const skillEscapeOutside = path.join(tmp, 'skill-pack-outside');
  const skillEscapeRoot = path.join(controlledRoot, 'skill-pack-symlink');
  fs.mkdirSync(skillEscapeOutside, { recursive: true });
  fs.mkdirSync(skillEscapeRoot, { recursive: true });
  fs.symlinkSync(skillEscapeOutside, path.join(skillEscapeRoot, 'examples'), 'dir');
  const skillEscape = await core.callTool('photo_export_skill_pack', {
    recipe: validRecipe,
    output_dir: skillEscapeRoot,
    id: 'skill-symlink-escape',
    examples: [{ name: 'escaped.json', content: '{"escaped":true}\n' }]
  });
  check('skill-pack rejects symlinked output subdirectories',
    skillEscape.ok === false && /符号链接/.test(skillEscape.error || '')
    && fs.readdirSync(skillEscapeOutside).length === 0,
    JSON.stringify(skillEscape));

  const runtimeSkillRoot = path.join(controlledRoot, 'skill-pack-runtime');
  fs.mkdirSync(runtimeSkillRoot, { recursive: true });
  fs.symlinkSync(runtimeRoot, path.join(runtimeSkillRoot, 'examples'), 'dir');
  const runtimePermissionBeforeAttack = fs.readFileSync(runtimePermissionPath, 'utf8');
  const runtimePermissionAttack = await core.callTool('photo_export_skill_pack', {
    recipe: validRecipe,
    output_dir: runtimeSkillRoot,
    id: 'skill-permission-attack',
    examples: [{ name: 'permission.json', content: '{"mode":"controlled"}\n' }]
  });
  const permissionAfterAttack = await core.callTool('photo_permission_status', {});
  const outsideAfterAttack = await core.callTool('photo_export_image', {
    path: controlledOutside
  });
  check('skill-pack cannot corrupt permission state and escape controlled mode',
    runtimePermissionAttack.ok === false
    && fs.readFileSync(runtimePermissionPath, 'utf8') === runtimePermissionBeforeAttack
    && permissionAfterAttack.mode === 'controlled'
    && permissionAfterAttack.paused === false
    && outsideAfterAttack.ok === false
    && !fs.existsSync(controlledOutside),
    JSON.stringify({ skill: runtimePermissionAttack, permission: permissionAfterAttack, export: outsideAfterAttack }));

  if (process.platform !== 'win32') {
    const rawAttackTool = path.join(tmp, 'raw-hardlink-tool');
    fs.writeFileSync(rawAttackTool, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then echo "RawTherapee 5.11"; exit 0; fi',
      'out=""',
      'while [ $# -gt 0 ]; do',
      '  if [ "$1" = "-o" ]; then out="$2"; shift 2; else shift; fi',
      'done',
      'node -e "require(\'fs\').writeFileSync(process.argv[1],Buffer.from(\'' + pngBytes.toString('base64') + '\',\'base64\'))" "$out"'
    ].join('\n'));
    fs.chmodSync(rawAttackTool, 0o755);
    const rawAttackInput = path.join(controlledRoot, 'raw-hardlink-input.dng');
    const rawAttackSourceSidecar = path.join(controlledRoot, 'raw-hardlink-input.xmp');
    const rawAttackOutput = path.join(controlledRoot, 'raw-hardlink-victim.png');
    const rawAttackTargetSidecar = path.join(controlledRoot, 'raw-hardlink-victim.xmp');
    const rawAttackSentinel = path.join(controlledRoot, 'raw-hardlink-sentinel.xmp');
    fs.writeFileSync(rawAttackInput, 'fake raw input');
    fs.writeFileSync(rawAttackSourceSidecar, '<x:xmpmeta xmlns:x="adobe:ns:meta/"/>');
    fs.writeFileSync(rawAttackSentinel, 'keep-raw-sidecar-sentinel');
    fs.linkSync(rawAttackSentinel, rawAttackTargetSidecar);
    const rawHardlinkAttack = await core.callTool('photo_import_raw', {
      path: rawAttackInput,
      tool_path: rawAttackTool,
      output: rawAttackOutput,
      format: 'png',
      overwrite: true
    });
    check('RAW import rejects a hardlinked sidecar target',
      rawHardlinkAttack.ok === false && /硬链接/.test(rawHardlinkAttack.error || '')
      && fs.readFileSync(rawAttackSentinel, 'utf8') === 'keep-raw-sidecar-sentinel'
      && !fs.existsSync(rawAttackOutput),
      JSON.stringify(rawHardlinkAttack));
  }

  const escapeRecipe = {
    name: 'switch permission then escape',
    permissions: { writeOutsideOutput: true, overwrite: true },
    steps: [
      { tool: 'photo_set_permission_mode', args: { mode: 'draft', roots: [] } },
      { tool: 'photo_export_image', args: { path: controlledOutside, overwrite: true } }
    ],
    report: false
  };
  const blockedApplyEscape = await core.callTool('photo_apply_recipe', { recipe: escapeRecipe });
  const permissionAfterApply = await core.callTool('photo_permission_status', {});
  check('recipe steps cannot switch permission mode and escape controlled roots',
    blockedApplyEscape.ok === false && !fs.existsSync(controlledOutside)
    && permissionAfterApply.mode === 'controlled'
    && permissionAfterApply.roots.includes(controlledRoot),
    JSON.stringify({ result: blockedApplyEscape, permission: permissionAfterApply }));
  const blockedBatchEscape = await core.callTool('photo_batch_apply', {
    recipe: escapeRecipe,
    inputs: [controlledInput],
    output_dir: path.join(controlledRoot, 'blocked-batch')
  });
  check('batch steps cannot switch permission mode and escape controlled roots',
    blockedBatchEscape.ok === false && !fs.existsSync(controlledOutside),
    JSON.stringify(blockedBatchEscape));

  const directControlledEscape = await core.callTool('photo_batch_apply', {
    recipe: {
      name: 'controlled direct escape',
      permissions: { writeOutsideOutput: true, overwrite: true },
      steps: [{ tool: 'photo_export_image', args: { path: controlledOutside, overwrite: true } }],
      report: false
    },
    inputs: [controlledInput],
    output_dir: path.join(controlledRoot, 'controlled-out')
  });
  check('controlled mode keeps writeOutsideOutput inside authorized roots',
    directControlledEscape.ok === false && !fs.existsSync(controlledOutside),
    JSON.stringify(directControlledEscape));

  const controlledAllowedTarget = path.join(controlledOther, 'allowed.png');
  const controlledAllowedBatch = await core.callTool('photo_batch_apply', {
    recipe: {
      name: 'controlled authorized write',
      permissions: { writeOutsideOutput: true, overwrite: true },
      steps: [{ tool: 'photo_export_image', args: { path: controlledAllowedTarget, overwrite: true } }],
      report: false
    },
    inputs: [controlledInput],
    output_dir: path.join(controlledRoot, 'controlled-allowed-out')
  });
  check('controlled writeOutsideOutput still permits another authorized root',
    controlledAllowedBatch.ok === true && fs.existsSync(controlledAllowedTarget),
    JSON.stringify(controlledAllowedBatch));

  const reportEscapeDir = path.join(tmp, 'batch-report-escape');
  const reportOut = path.join(controlledRoot, 'batch-report-out');
  fs.mkdirSync(reportEscapeDir, { recursive: true });
  fs.mkdirSync(reportOut, { recursive: true });
  fs.symlinkSync(reportEscapeDir, path.join(reportOut, 'batch-report-assets'));
  const reportSymlinkBatch = await core.callTool('photo_batch_apply', {
    recipe: {
      name: 'report assets symlink',
      permissions: { overwrite: true, network: false },
      steps: [{ tool: 'photo_add_text', args: { text: 'report' } }],
      report: true
    },
    inputs: [controlledInput],
    output_dir: reportOut
  });
  check('batch report refuses a symlinked assets directory',
    reportSymlinkBatch.ok === true
    && /普通目录/.test(reportSymlinkBatch.task && reportSymlinkBatch.task.report_error || '')
    && fs.readdirSync(reportEscapeDir).length === 0,
    JSON.stringify(reportSymlinkBatch));

  const danglingLink = path.join(controlledRoot, 'dangling.png');
  fs.symlinkSync(controlledOutside, danglingLink);
  const danglingDirect = await core.callTool('photo_export_image', {
    path: danglingLink
  });
  check('controlled mode rejects dangling symlink targets',
    danglingDirect.ok === false && !fs.existsSync(controlledOutside),
    JSON.stringify(danglingDirect));
  const danglingBatch = await core.callTool('photo_batch_apply', {
    recipe: {
      name: 'dangling symlink batch',
      permissions: { writeOutsideOutput: true, overwrite: true },
      steps: [{ tool: 'photo_export_image', args: { path: danglingLink, overwrite: true } }],
      report: false
    },
    inputs: [controlledInput],
    output_dir: path.join(controlledRoot, 'dangling-out')
  });
  check('controlled batch rejects dangling symlink targets',
    danglingBatch.ok === false && !fs.existsSync(controlledOutside),
    JSON.stringify(danglingBatch));

  const danglingApprovalRoot = path.join(tmp, 'dangling-approval-root');
  fs.mkdirSync(danglingApprovalRoot, { recursive: true });
  const danglingApprovalTarget = path.join(tmp, 'dangling-approval-target.png');
  const danglingApprovalLink = path.join(danglingApprovalRoot, 'escape.png');
  fs.symlinkSync(danglingApprovalTarget, danglingApprovalLink);
  const danglingApprovalInput = path.join(danglingApprovalRoot, 'input.png');
  fs.writeFileSync(danglingApprovalInput, pngBytes);
  await core.callTool('photo_set_permission_mode', { mode: 'approval' });
  const danglingApprovalToken = await core.callTool('photo_approve_action', {
    action: 'photo_batch_apply',
    path: danglingApprovalRoot
  });
  const danglingApprovalBatch = await core.callTool('photo_batch_apply', {
    recipe: {
      name: 'approval dangling symlink batch',
      permissions: { writeOutsideOutput: true, overwrite: true },
      steps: [{ tool: 'photo_export_image', args: { path: danglingApprovalLink, overwrite: true } }],
      report: false
    },
    inputs: [danglingApprovalInput],
    output_dir: danglingApprovalRoot,
    approval_token: danglingApprovalToken.approval_token
  });
  check('approval batch rejects dangling symlink targets',
    danglingApprovalBatch.ok === false && !fs.existsSync(danglingApprovalTarget),
    JSON.stringify(danglingApprovalBatch));

  await core.callTool('photo_set_permission_mode', { mode: 'draft' });
  const draftDangling = await core.callTool('photo_export_image', {
    path: danglingLink
  });
  check('draft mode also refuses to follow a dangling symlink',
    draftDangling.ok === false && /符号链接/.test(draftDangling.error || '')
    && !fs.existsSync(controlledOutside),
    JSON.stringify(draftDangling));

  const manifestPath = path.join(tmp, 'selection.json');
  const manifest = await core.callTool('photo_export_metadata_manifest', {
    path: manifestPath,
    items: [{ filePath: metaSource, metadata: readMeta.metadata }],
    format: 'lightroom-json'
  });
  checkEq('photo_export_metadata_manifest 写出 Lightroom JSON', manifest.ok, true);
  checkEq('manifest 保留选片 rating', JSON.parse(fs.readFileSync(manifestPath, 'utf8'))[0].rating, 5);

  const skillDir = path.join(tmp, 'skill-pack');
  const exportedSkill = await core.callTool('photo_export_skill_pack', {
    recipe: validRecipe,
    output_dir: skillDir,
    id: 'test-skill',
    version: '1.0.0',
    license: 'MIT'
  });
  checkEq('photo_export_skill_pack 导出技能包', exportedSkill.ok, true);
  check('技能包包含 recipe 与 manifest', fs.existsSync(path.join(skillDir, 'recipe.psrecipe.json')) && fs.existsSync(path.join(skillDir, 'skill-pack.json')));
  const validatedSkill = await core.callTool('photo_validate_skill_pack', { path: skillDir });
  checkEq('photo_validate_skill_pack 读回并验证目录', validatedSkill.ok, true);
  const duplicateSkill = await core.callTool('photo_export_skill_pack', {
    recipe: validRecipe,
    output_dir: skillDir,
    id: 'test-skill'
  });
  checkEq('技能包默认拒绝覆盖已有目录文件', duplicateSkill.ok, false);

  if (process.platform !== 'win32') {
    const fakeTool = path.join(tmp, 'rawtherapee-cli');
    fs.writeFileSync(fakeTool, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then echo "RawTherapee 5.11"; exit 0; fi',
      'out=""',
      'while [ $# -gt 0 ]; do',
      '  if [ "$1" = "-o" ]; then out="$2"; shift 2; else shift; fi',
      'done',
      'node -e "require(\'fs\').writeFileSync(process.argv[1],Buffer.from(\'' + pngBytes.toString('base64') + '\',\'base64\'))" "$out"'
    ].join('\n'));
    fs.chmodSync(fakeTool, 0o755);
    const rawInput = path.join(tmp, 'camera.dng');
    fs.writeFileSync(rawInput, Buffer.from('fake raw'));
    const rawOut = path.join(tmp, 'camera-developed.png');
    const rawResult = await core.callTool('photo_import_raw', {
      path: rawInput,
      tool_path: fakeTool,
      output: rawOut,
      format: 'png'
    });
    checkEq('photo_import_raw 调用本地 RAW CLI', rawResult.ok, true);
    check('photo_import_raw 生成 PNG', fs.existsSync(rawOut) && fs.readFileSync(rawOut).subarray(0, 8).toString('hex') === '89504e470d0a1a0a');
    checkEq('photo_import_raw 自动打开输出', rawResult.opened, true);
    checkEq('photo_import_raw 保持原 RAW 不变', fs.readFileSync(rawInput, 'utf8'), 'fake raw');
    const rawExistingInput = path.join(tmp, 'camera-existing.dng');
    const rawExistingSourceSidecar = path.join(tmp, 'camera-existing.xmp');
    const rawExistingOutput = path.join(tmp, 'camera-existing-output.png');
    const rawExistingTargetSidecar = path.join(tmp, 'camera-existing-output.xmp');
    fs.writeFileSync(rawExistingInput, Buffer.from('fake raw with sidecar'));
    fs.writeFileSync(rawExistingSourceSidecar, '<x:xmpmeta xmlns:x="adobe:ns:meta/"><source/></x:xmpmeta>');
    fs.writeFileSync(rawExistingTargetSidecar, 'KEEP_EXISTING');
    const rawExistingResult = await core.callTool('photo_import_raw', {
      path: rawExistingInput,
      tool_path: fakeTool,
      output: rawExistingOutput,
      format: 'png'
    });
    check('RAW import skips an existing sidecar when overwrite is false',
      rawExistingResult.ok === true
      && fs.existsSync(rawExistingOutput)
      && fs.readFileSync(rawExistingTargetSidecar, 'utf8') === 'KEEP_EXISTING'
      && rawExistingResult.sidecar && rawExistingResult.sidecar.copied === false,
      JSON.stringify(rawExistingResult));
  }

  const genServer = http.createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'local-image' }] }));
    } else if (req.url === '/v1/images/generations') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: pngBytes.toString('base64') }] }));
    } else {
      res.writeHead(404); res.end('not found');
    }
  });
  await new Promise((resolve) => genServer.listen(0, '127.0.0.1', resolve));
  const genPort = genServer.address().port;
  try {
    const probe = await core.callTool('photo_probe_generation', {
      provider: 'lmstudio',
      base_url: 'http://127.0.0.1:' + genPort + '/v1'
    });
    checkEq('photo_probe_generation 探测本机 LM Studio', probe.available, true);
    checkEq('photo_probe_generation 返回模型', probe.models[0], 'local-image');
    const generated = await core.callTool('photo_generate_layer', {
      provider: 'lmstudio',
      base_url: 'http://127.0.0.1:' + genPort + '/v1',
      model: 'local-image',
      prompt: 'one pixel',
      width: 1,
      height: 1,
      output_path: path.join(tmp, 'generated.png')
    });
    checkEq('photo_generate_layer 生成并导入候选图层', generated.ok, true);
    check('生成结果作为候选而非覆盖原图', state.candidate && state.candidate.candidate_id === undefined && state.candidate.prompt === 'one pixel');
    check('生成结果落盘且带哈希', fs.existsSync(generated.output_path) && /^[a-f0-9]{64}$/.test(generated.artifact.sha256));
    const remoteBlocked = await core.callTool('photo_generate_layer', {
      provider: 'openai-compatible',
      base_url: 'https://api.example.test/v1',
      model: 'remote-image',
      prompt: 'should not leave the machine'
    });
    checkEq('远程生成端点默认被拒绝', remoteBlocked.ok, false);
    check('拒绝原因提示数据离开本机', /离开本机/.test(remoteBlocked.error || ''));
  } finally {
    await new Promise((resolve) => genServer.close(resolve));
  }

  const psdInput = path.join(tmp, 'input.psd');
  const psdWrite = await psd.writePsdFile(psdInput, {
    width: 1,
    height: 1,
    layers: [{ name: '背景', visible: true, opacity: 100, blendMode: 'normal', dataUrl: onePixelPng }]
  });
  checkEq('测试 PSD 准备完成', psdWrite.ok, true);
  const importedPsd = await core.callTool('photo_import_psd', { path: psdInput });
  checkEq('photo_import_psd 保真读取成功', importedPsd.ok, true);
  check('photo_import_psd 默认传递 structure', Array.isArray(state.psdPayload.structure) && state.psdPayload.structure.length === 1);
  state.exportPayload = {
    ok: true,
    width: 1,
    height: 1,
    resolution: 72,
    layers: [{ name: '背景', visible: true, opacity: 100, blendMode: 'normal', dataUrl: onePixelPng }],
    warnings: [],
    preserveStructure: true,
    structure: state.psdPayload.structure
  };
  const psdOutput = path.join(tmp, 'output.psd');
  const exportedPsd = await core.callTool('photo_export_psd', { path: psdOutput });
  checkEq('photo_export_psd 保真导出成功', exportedPsd.ok, true);
  checkEq('photo_export_psd 返回 preserved 模式', exportedPsd.fidelityReport && exportedPsd.fidelityReport.mode, 'preserved');
  const readBack = await psd.readPsdFile(psdOutput, { preserveStructure: true });
  checkEq('保真导出可再次读回', readBack.ok, true);

  const summary = {
    at: new Date().toISOString(),
    passed: checks.filter((item) => item.ok).length,
    failed,
    total: checks.length,
    checks
  };
  const outPath = path.join(root, 'tests', 'out', 'mcp-p2-results.json');
  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  await fsp.writeFile(outPath, JSON.stringify(summary, null, 2));
  console.log('\nSUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
  process.exitCode = failed ? 1 : 0;
}

main().catch((err) => {
  console.error(err && err.stack || err);
  process.exitCode = 1;
});
