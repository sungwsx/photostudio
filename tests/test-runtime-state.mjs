#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const RuntimeState = require('./runtime-state.js');
const { createMcpCore } = require('./mcp-server.js');

const checks = [];
let failed = 0;
function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  if (!ok) failed++;
  checks.push({ name, ok, detail: ok ? '' : String(detail).slice(0, 1000) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-runtime-state-'));
try {
  const state = RuntimeState.createRuntimeState(null, { userDataDir: temp });
  check('runtime state creates its canonical root directory on startup', fs.existsSync(state.rootDir));
  const first = state.writeTask({
    task_id: 'task_first',
    status: 'running',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:01:00.000Z',
    items: []
  });
  const second = state.writeTask({
    task_id: 'task_second',
    status: 'succeeded',
    created_at: '2026-01-02T00:00:00.000Z',
    updated_at: '2026-01-02T00:01:00.000Z',
    items: []
  });
  check('task snapshots are written atomically with no temporary leftovers',
    fs.existsSync(first.path) && fs.existsSync(second.path) &&
    !fs.readdirSync(state.tasksDir).some((name) => name.includes('.tmp-')),
    fs.readdirSync(state.tasksDir).join(', '));
  const listed = state.listTasks(10);
  check('task list is sorted by newest update first', listed.length === 2 && listed[0].task_id === 'task_second' && listed[1].task_id === 'task_first', JSON.stringify(listed));
  check('task lookup rejects traversal-like identifiers', state.getTask('../permission') === null);
  let invalidTaskRejected = false;
  try { state.writeTask({ task_id: '../bad', items: [] }); } catch (_) { invalidTaskRejected = true; }
  check('task writes reject unsafe identifiers', invalidTaskRejected);

  const control = state.writeControl('task_first', 'pause', { ignored: true }, { owner_id: 'mcp_test' });
  const controls = state.listControls();
  check('task controls are persisted and readable', controls.length === 1 && controls[0].command_id === control.command_id && controls[0].action === 'pause', JSON.stringify(controls));
  check('processed controls can be removed by basename', state.removeControl(control.file) && state.listControls().length === 0);
  let invalidControlRejected = false;
  try { state.writeControl('task_first', 'delete-all', {}, { owner_id: 'mcp_test' }); } catch (_) { invalidControlRejected = true; }
  check('unsupported task controls are rejected', invalidControlRejected);
  let missingOwnerRejected = false;
  try { state.writeControl('task_first', 'pause'); } catch (_) { missingOwnerRejected = true; }
  check('task controls require an owner id', missingOwnerRejected);
  fs.writeFileSync(path.join(state.controlsDir, 'recipe.psrecipe.json'), JSON.stringify({
    command_id: 'control_fake_0000000000',
    task_id: 'task_first',
    action: 'pause',
    owner_id: 'mcp_test',
    payload: {},
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 60000).toISOString()
  }));
  check('non-control JSON files are ignored by the control channel', state.listControls().length === 0);
  fs.writeFileSync(path.join(state.controlsDir, 'control_future_0000000000.json'), JSON.stringify({
    command_id: 'control_future_0000000000',
    task_id: 'task_first',
    action: 'pause',
    owner_id: 'mcp_test',
    payload: {},
    created_at: new Date().toISOString(),
    expires_at: '2099-01-01T00:00:00.000Z'
  }));
  check('control commands beyond the maximum TTL are ignored', state.listControls().length === 0);
  fs.writeFileSync(path.join(state.controlsDir, 'control_futurecreated_0000000000.json'), JSON.stringify({
    command_id: 'control_futurecreated_0000000000',
    task_id: 'task_first',
    action: 'pause',
    owner_id: 'mcp_test',
    payload: {},
    created_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    expires_at: new Date(Date.now() + 6 * 60 * 1000).toISOString()
  }));
  check('control commands created too far in the future are ignored', state.listControls().length === 0);
  fs.writeFileSync(path.join(state.controlsDir, 'control_earlier_0000000000.json'), JSON.stringify({
    command_id: 'control_earlier_0000000000',
    task_id: 'task_first',
    action: 'pause',
    owner_id: 'mcp_test',
    payload: {},
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() - 1000).toISOString()
  }));
  check('control commands that expire before creation are ignored', state.listControls().length === 0);
  if (process.platform !== 'win32') {
    const externalControl = path.join(temp, 'external-control.json');
    fs.writeFileSync(externalControl, JSON.stringify({
      command_id: 'control_symlink_0000000000',
      task_id: 'task_first',
      action: 'pause',
      owner_id: 'mcp_test',
      payload: {},
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 60000).toISOString()
    }));
    fs.symlinkSync(externalControl, path.join(state.controlsDir, 'control_symlink_0000000000.json'));
    check('symlinked control files are ignored', state.listControls().length === 0);
    fs.rmSync(path.join(state.controlsDir, 'control_symlink_0000000000.json'), { force: true });
  }

  const initialPermission = state.getPermission();
  check('permission defaults to draft with no roots', initialPermission.mode === 'draft' && initialPermission.paused === false && initialPermission.roots.length === 0, JSON.stringify(initialPermission));
  const controlled = state.setPermission({
    mode: 'controlled',
    roots: [path.join(temp, 'a'), path.join(temp, 'a'), path.join(temp, 'b')]
  });
  const reloaded = RuntimeState.createRuntimeState(null, { userDataDir: temp }).getPermission();
  check('permission state persists, normalizes roots and derives paused', controlled.mode === 'controlled' && controlled.paused === false && controlled.roots.length === 2 && reloaded.mode === 'controlled' && reloaded.roots.length === 2, JSON.stringify(reloaded));
  let invalidModeRejected = false;
  try { state.setPermission({ mode: 'root' }); } catch (_) { invalidModeRejected = true; }
  check('unsupported permission modes are rejected', invalidModeRejected);
  for (const invalid of [[], {}, { mode: 'controlled' }, { mode: 'controlled', roots: [], paused: false }, { mode: 'paused', roots: [], paused: false, updated_at: new Date().toISOString() }]) {
    let rejected = false;
    try { RuntimeState.normalizePermission(invalid); } catch (_) { rejected = true; }
    check('permission normalization rejects incomplete or inconsistent state: ' + JSON.stringify(invalid), rejected);
  }
  const corruptTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-runtime-corrupt-'));
  try {
    const corruptState = RuntimeState.createRuntimeState(null, { userDataDir: corruptTemp });
    fs.mkdirSync(corruptState.rootDir, { recursive: true });
    for (const raw of ['{not-json', '[]', '{}', '{"mode":"controlled"}']) {
      fs.writeFileSync(corruptState.permissionPath, raw);
      const corruptPermission = corruptState.getPermission();
      check('corrupt permission state fails closed as paused: ' + raw,
        corruptPermission.mode === 'paused' && corruptPermission.paused === true,
        JSON.stringify(corruptPermission));
    }
    if (process.platform !== 'win32') {
      fs.writeFileSync(corruptState.permissionPath, JSON.stringify({
        mode: 'controlled',
        paused: false,
        roots: ['/tmp/allowed'],
        updated_at: new Date().toISOString()
      }));
      fs.linkSync(corruptState.permissionPath, path.join(corruptTemp, 'permission-hardlink.json'));
      const hardlinkedPermission = corruptState.getPermission();
      check('hardlinked permission state fails closed as paused',
        hardlinkedPermission.mode === 'paused' && hardlinkedPermission.paused === true,
        JSON.stringify(hardlinkedPermission));
    }
  } finally {
    fs.rmSync(corruptTemp, { recursive: true, force: true });
  }

  const fakeApp = { getPath: () => temp };
  const fakeWindow = {
    isDestroyed: () => false,
    webContents: {
      executeJavaScript: async (expression) => {
        if (expression.includes('Boolean(')) return true;
        if (expression.includes('resetWorkspace')) return { ok: true };
        return { ok: true };
      }
    }
  };
  const core = createMcpCore({ app: fakeApp, window: fakeWindow });
  try {
    const sharedRoot = path.join(temp, 'shared');
    state.setPermission({ mode: 'controlled', roots: [sharedRoot] });
    const synced = await core.callTool('photo_permission_status', {});
    check('MCP core syncs permission changes written by the app', synced.ok && synced.mode === 'controlled' && synced.roots[0] === sharedRoot, JSON.stringify(synced));
    const mcpRoot = path.join(temp, 'from-mcp');
    const updated = await core.callTool('photo_set_permission_mode', { mode: 'approval', root: mcpRoot });
    const written = state.getPermission();
    check('MCP permission changes are written back to shared state', updated.ok && updated.mode === 'approval' && written.mode === 'approval' && written.roots[0] === mcpRoot, JSON.stringify({ updated, written }));
    const forged = await core.callTool('photo_export_image', {
      path: path.join(temp, 'forged.png'),
      _internal_approved: true
    });
    check('the internal approval field cannot be supplied by an MCP caller',
      forged.ok === false && /保留字段/.test(forged.error || ''), JSON.stringify(forged));

    const relativeRoot = await core.callTool('photo_set_permission_mode', {
      mode: 'controlled',
      root: 'relative/output'
    });
    check('permission roots must be absolute or start with ~',
      relativeRoot.ok === false && /绝对路径/.test(relativeRoot.error || ''), JSON.stringify(relativeRoot));

    const allowedDir = path.join(temp, 'allowed');
    const outsideDir = path.join(temp, 'outside');
    fs.mkdirSync(allowedDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.symlinkSync(outsideDir, path.join(allowedDir, 'escape'), 'dir');
    await core.callTool('photo_set_permission_mode', { mode: 'controlled', roots: [allowedDir] });
    const escaped = await core.callTool('photo_export_image', {
      path: path.join(allowedDir, 'escape', 'escaped.png')
    });
    check('controlled mode rejects writes through a symlink outside an authorized root',
      escaped.ok === false && /受控编辑模式/.test(escaped.error || ''), JSON.stringify(escaped));

    const taskList = await core.callTool('photo_task_list', {});
    const taskStatus = await core.callTool('photo_task_status', { task_id: 'task_second' });
    check('task tools fall back to persisted snapshots when memory is empty', taskList.ok && taskList.tasks.length === 2 && taskStatus.ok && taskStatus.task_id === 'task_second', JSON.stringify({ taskList, taskStatus }));

    const pending = state.writeControl('unknown_task', 'cancel', {}, { owner_id: 'another_mcp_core' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    check('an MCP core does not steal a control command owned by another core', fs.existsSync(pending.path));
    state.removeControl(pending.file);
    const expired = state.writeControl('unknown_task', 'cancel', {}, { owner_id: 'mcp_test', ttl_ms: 0 });
    await new Promise((resolve) => setTimeout(resolve, 400));
    check('expired control commands for dead tasks are cleaned up', !fs.existsSync(expired.path));
  } finally {
    core.stop();
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

console.log('\n' + (failed ? 'FAILED' : 'OK') + ': ' + (checks.length - failed) + '/' + checks.length + ' checks passed');
if (failed) process.exitCode = 1;
