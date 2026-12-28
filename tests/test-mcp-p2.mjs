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
    }
  }
};

const core = createMcpCore({
  app: { quit() {} },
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

  const stripped = await core.callTool('photo_strip_metadata', {
    path: metaSource,
    output: path.join(tmp, 'meta-clean.jpg')
  });
  checkEq('photo_strip_metadata 写入新图片', stripped.ok, true);
  const cleanBytes = fs.readFileSync(stripped.path);
  check('photo_strip_metadata 剥离 EXIF', !cleanBytes.includes(Buffer.from('Exif\0\0')));
  check('photo_strip_metadata 剥离注释', !cleanBytes.includes(Buffer.from('GPS!')));
  check('photo_strip_metadata 保留原图', fs.readFileSync(metaSource).includes(Buffer.from('Exif\0\0')));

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
  await core.callTool('photo_set_permission_mode', { mode: 'draft' });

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
