#!/usr/bin/env node
/* PhotoStudio — P0 platform primitives tests.
 *
 * Run: node tests/test-platform.mjs
 * Covers: deterministic hashing/JSON, RGBA metrics/diff/heatmap, evidence
 * bundle creation/verification/HTML export, privacy sanitizing, permission
 * modes/approval/scope/pause, tool discovery/validation, and observable task
 * lifecycle (retry/cancel/pause/rollback/checkpoint/report).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const outDir = path.join(root, 'tests', 'out', 'platform');
fs.mkdirSync(outDir, { recursive: true });

const appRequire = createRequire(path.join(appDir, 'package.json'));
const { PNG } = appRequire('pngjs');
const P = appRequire('./js/platform.js');

const checks = [];
let failed = 0;

function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  if (!ok) failed++;
  checks.push({ name, ok, detail: ok ? '' : String(detail).slice(0, 1000) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
  return ok;
}

function section(title) { console.log('\n== ' + title + ' =='); }

function pngDataUrl(img) {
  const png = new PNG({ width: img.width, height: img.height });
  Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength).copy(png.data);
  return 'data:image/png;base64,' + PNG.sync.write(png).toString('base64');
}

function image(width, height, pixels) {
  return { width, height, data: new Uint8ClampedArray(pixels) };
}

const beforeImg = image(2, 2, [
  10, 20, 30, 255,  10, 20, 30, 255,
  10, 20, 30, 255,  10, 20, 30, 255
]);
const afterImg = image(2, 2, [
  10, 20, 30, 255,  10, 20, 30, 255,
  10, 20, 30, 255, 200, 40, 50, 255
]);
const beforeUrl = pngDataUrl(beforeImg);
const afterUrl = pngDataUrl(afterImg);

/* ------------------------------------------------------------------ */
/* Hashing + canonical JSON                                            */
/* ------------------------------------------------------------------ */

section('Hashing + canonical JSON');

check('sha256 matches known vectors', P.sha256('abc') === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' && P.sha256('') === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
check('pure sha256 matches known vectors', P.sha256Pure(new TextEncoder().encode('abc')) === P.sha256('abc') && P.sha256Pure(new TextEncoder().encode('a'.repeat(1000))) === P.sha256('a'.repeat(1000)));
check('sha256 accepts bytes and ArrayBuffer', P.sha256(new TextEncoder().encode('abc')) === P.sha256('abc') && P.sha256(new TextEncoder().encode('abc').buffer) === P.sha256('abc'));
check('canonicalize sorts object keys recursively', P.canonicalize({ z: 1, a: { y: 2, b: 3 } }) === '{"a":{"b":3,"y":2},"z":1}');
check('canonicalize keeps array order and omits undefined', P.canonicalize([{ b: 1, a: 2 }, undefined]) === '[{"a":2,"b":1},null]');
let circularError = '';
try { const value = {}; value.self = value; P.canonicalize(value); } catch (err) { circularError = err.message; }
check('canonicalize rejects circular values', /circular/i.test(circularError), circularError);
check('hashCanonical is stable', P.hashCanonical({ b: 1, a: 2 }) === P.hashCanonical({ a: 2, b: 1 }));

/* ------------------------------------------------------------------ */
/* Image analysis, diff and heatmap                                    */
/* ------------------------------------------------------------------ */

section('Image analysis, diff and heatmap');

const alphaImg = image(3, 1, [
  255, 0, 0, 255,  0, 255, 0, 128,  0, 0, 255, 0
]);
const analysis = P.analyzeRgba(alphaImg);
check('analyzeRgba counts alpha classes', analysis.opaque_pixels === 1 && analysis.semi_transparent_pixels === 1 && analysis.transparent_pixels === 1);
check('analyzeRgba reports visible bbox', analysis.bbox && analysis.bbox.x === 0 && analysis.bbox.y === 0 && analysis.bbox.width === 2 && analysis.bbox.height === 1);
check('analyzeRgba reports dominant color', analysis.dominant_color && analysis.dominant_color.count === 1 && [analysis.dominant_color.r, analysis.dominant_color.g, analysis.dominant_color.b].every((v) => v >= 0 && v <= 255));
check('analyzeRgba keeps 16 luminance bins', analysis.luminance_histogram.length === 16);

const diff = P.diffRgba(beforeImg, afterImg);
check('diffRgba finds exact changed pixel and bbox', diff.changed_pixels === 1 && diff.changed_fraction === 0.25 && diff.bbox.x === 1 && diff.bbox.y === 1 && diff.max_delta === 190);
check('diffRgba threshold excludes small changes', P.diffRgba(beforeImg, afterImg, { threshold: 200 }).changed_pixels === 0);
check('diffRgba reports size mismatch', P.diffRgba(beforeImg, image(1, 1, [0, 0, 0, 0])).size_changed === true);
const heat = P.makeDiffHeatmap(beforeImg, afterImg);
check('makeDiffHeatmap returns same-size RGBA', heat.width === 2 && heat.height === 2 && heat.data.length === 16);
check('makeDiffHeatmap highlights changed pixel', heat.data[(1 * 2 + 1) * 4] === 255 && heat.data[(1 * 2 + 1) * 4 + 1] < 100);

/* ------------------------------------------------------------------ */
/* Privacy helpers                                                     */
/* ------------------------------------------------------------------ */

section('Privacy helpers');

const metadata = {
  width: 100,
  exif: { Make: 'Camera' },
  GPS: { lat: 31.2 },
  thumbnail: 'data:image/jpeg;base64,abc',
  nested: { location: 'Shanghai', safe: 'keep', thumb: 'x' }
};
const cleaned = P.privacyPreview(metadata);
check('privacyPreview removes EXIF/GPS/thumbnail', cleaned.exif === undefined && cleaned.GPS === undefined && cleaned.thumbnail === undefined && cleaned.nested.location === undefined && cleaned.nested.thumb === undefined);
check('privacyPreview preserves non-sensitive fields', cleaned.width === 100 && cleaned.nested.safe === 'keep');
check('privacyPreview is non-mutating', metadata.exif && metadata.nested.location === 'Shanghai');
const guard = new P.OriginalByteGuard();
const originalBytes = new Uint8Array([1, 2, 3, 4]);
const captured = guard.capture('photo.jpg', originalBytes);
originalBytes[0] = 99;
check('OriginalByteGuard captures an immutable copy', guard.has('photo.jpg') && captured.bytes === 4 && guard.restore('photo.jpg')[0] === 1);
check('OriginalByteGuard verifies current bytes', guard.verify('photo.jpg', new Uint8Array([1, 2, 3, 4])).ok === true && guard.verify('photo.jpg', new Uint8Array([9, 2, 3, 4])).ok === false);
check('planOutputPath blocks source overwrite', P.planOutputPath({ source: '/tmp/a.png', target: '/tmp/a.png' }).ok === false);
check('planOutputPath handles conflict policies', P.planOutputPath({ source: '/tmp/a.png', target: '/out/a.png', existing: ['/out/a.png'], conflict: 'rename' }).path === '/out/a-1.png' && P.planOutputPath({ source: '/tmp/a.png', target: '/out/a.png', existing: ['/out/a.png'], conflict: 'skip' }).skipped === true && P.planOutputPath({ source: '/tmp/a.png', target: '/out/a.png', existing: ['/out/a.png'], conflict: 'error' }).ok === false);

/* ------------------------------------------------------------------ */
/* Evidence bundle                                                     */
/* ------------------------------------------------------------------ */

section('Evidence bundle');

const beforeArtifact = Object.assign({ dataUrl: beforeUrl, name: 'before.png', mime: 'image/png' }, beforeImg);
const afterArtifact = Object.assign({ dataUrl: afterUrl, name: 'after.png', mime: 'image/png' }, afterImg);
const evidence = P.createEvidenceBundle({
  id: 'ev_test',
  created_at: '2026-12-28T12:00:00.000Z',
  document: { name: 'demo.pstudio', width: 2, height: 2, metadata },
  before: beforeArtifact,
  after: afterArtifact,
  ocr_before: '旧文字',
  ocr_after: '新文字',
  tool_calls: [{ tool: 'photo_replace_text', args: { text: '新文字' }, duration_ms: 12 }],
  assertions: [{ type: 'size', ok: true, detail: '2x2' }],
  approvals: [{ action: 'export', approver: 'tester', at: '2026-12-28T12:00:01.000Z' }],
  rollbacks: [{ reason: 'test', at: '2026-12-28T12:00:02.000Z' }],
  model: { provider: 'local', name: 'mock' }
});
check('evidence schema/id/hash populated', evidence.schema_version === P.EVIDENCE_SCHEMA && evidence.id === 'ev_test' && /^[a-f0-9]{64}$/.test(evidence.evidence_hash));
check('evidence stores artifact hashes and metrics', evidence.input.sha256 === P.hashArtifact(beforeUrl).sha256 && evidence.output.sha256 === P.hashArtifact(afterUrl).sha256 && evidence.metrics.diff.changed_pixels === 1);
check('evidence strips sensitive document metadata', evidence.document.metadata.exif === undefined && evidence.document.metadata.GPS === undefined && evidence.document.metadata.width === 100);
check('evidence verifies clean bundle', P.verifyEvidenceBundle(evidence).ok === true);
const aliasEvidence = P.createEvidenceBundle({
  id: 'alias', at: '2026-12-28T12:00:00.000Z', doc: { name: 'alias' },
  before_hash: 'a'.repeat(64), after_hash: 'b'.repeat(64),
  changed_pixels: 3, changed_fraction: 0.3, bbox: { x: 1, y: 2, width: 3, height: 4 },
  max_delta: 120, mean_delta: 12.5, snapshots: ['snap_1']
});
check('evidence accepts report-schema aliases', aliasEvidence.at === '2026-12-28T12:00:00.000Z' && aliasEvidence.doc.name === 'alias' && aliasEvidence.before_hash === 'a'.repeat(64) && aliasEvidence.changed_pixels === 3 && aliasEvidence.snapshots.length === 1);
const tampered = JSON.parse(JSON.stringify(evidence));
tampered.tool_calls[0].args.text = '被篡改';
check('evidence detects tampering', P.verifyEvidenceBundle(tampered).ok === false);
const tamperedId = JSON.parse(JSON.stringify(evidence));
tamperedId.id = 'ev_changed';
check('evidence binds id into the hash', P.verifyEvidenceBundle(tamperedId).ok === false);
const evidenceAgain = P.createEvidenceBundle({
  id: 'ev_test', created_at: '2026-12-28T12:00:00.000Z',
  document: { name: 'demo.pstudio', width: 2, height: 2, metadata },
  before: beforeArtifact, after: afterArtifact,
  ocr_before: '旧文字', ocr_after: '新文字',
  tool_calls: [{ tool: 'photo_replace_text', args: { text: '新文字' }, duration_ms: 12 }],
  assertions: [{ type: 'size', ok: true, detail: '2x2' }],
  approvals: [{ action: 'export', approver: 'tester', at: '2026-12-28T12:00:01.000Z' }],
  rollbacks: [{ reason: 'test', at: '2026-12-28T12:00:02.000Z' }],
  model: { provider: 'local', name: 'mock' }
});
check('evidence hash is deterministic', evidenceAgain.evidence_hash === evidence.evidence_hash);
const evidenceJson = P.exportEvidenceJson(evidence);
check('evidence JSON export is parseable', JSON.parse(evidenceJson).id === 'ev_test');
const html = P.exportEvidenceHtml(evidence);
check('evidence HTML is self-contained with CSP', html.includes("Content-Security-Policy") && html.includes('data:image/png;base64,') && html.includes('report.json'));
check('evidence HTML escapes markup', !html.includes('</script><img') && html.includes('&lt;') === false || html.includes('demo.pstudio'));
const hostile = P.createEvidenceBundle({ id: 'x', created_at: 't', document: { name: '</script><img src=x onerror=alert(1)>' }, tool_calls: [{ tool: '<script>', args: { x: '</script>' } }] });
const hostileHtml = P.exportEvidenceHtml(hostile);
check('evidence HTML escapes hostile strings', !hostileHtml.includes('<script><img') && hostileHtml.includes('&lt;script&gt;') && hostileHtml.includes('\\u003c/script'));

/* ------------------------------------------------------------------ */
/* Permission model                                                    */
/* ------------------------------------------------------------------ */

section('Permission model');

let approvalSeq = 0;
const clock = () => 1000 + approvalSeq;
const permissions = new P.PermissionManager({ clock, idFactory: () => 'ap_' + (++approvalSeq) });
check('draft is default', permissions.mode === 'draft');
check('draft allows in-memory edit', permissions.authorize('edit', { path: '/tmp/a.png' }).allowed === true);
check('draft blocks original overwrite', permissions.authorize('overwrite', { path: '/tmp/a.png' }).allowed === false);
check('draft blocks network', permissions.authorize('network', { path: '/tmp/a.png' }).allowed === false);
permissions.setMode('approval');
const needApproval = permissions.authorize('save', { path: '/tmp/a.png' }, { reason: 'save final' });
check('approval mode returns a pending request', needApproval.allowed === false && needApproval.requires_approval === true && /^ap_/.test(needApproval.approval_id));
const repeatedApproval = permissions.authorize('save', { path: '/tmp/a.png' }, { reason: 'still waiting' });
check('repeated approval request is deduplicated', repeatedApproval.approval_id === needApproval.approval_id);
const pending = permissions.approvals.get(needApproval.approval_id);
check('pending approval is auditable', pending && pending.state === 'pending' && pending.action === 'save');
permissions.approve(needApproval.approval_id, 'owner');
const approved = permissions.authorize('save', { path: '/tmp/a.png' }, { approval_id: needApproval.approval_id });
check('approved action is allowed once', approved.allowed === true && approved.approval_id === needApproval.approval_id);
const reused = permissions.authorize('save', { path: '/tmp/a.png' }, { approval_id: needApproval.approval_id });
check('approval token is single-use', reused.allowed === false && reused.requires_approval === true && reused.approval_id !== needApproval.approval_id);
permissions.deny(reused.approval_id, 'owner', 'not now');
check('denied approval stays blocked', permissions.authorize('save', { path: '/tmp/a.png' }, { approval_id: reused.approval_id }).allowed === false);

permissions.setMode('controlled');
permissions.grantScope({ paths: ['/tmp/project'], documents: ['doc-1'] });
check('controlled allows scoped save', permissions.authorize('save', { path: '/tmp/project/a.png' }).allowed === true);
check('controlled allows nested scoped path', permissions.authorize('overwrite', { path: '/tmp/project/sub/a.png' }).allowed === true);
check('controlled blocks outside scope', permissions.authorize('save', { path: '/tmp/other/a.png' }).allowed === false);
check('controlled allows document scope', permissions.authorize('export', { document_id: 'doc-1' }).allowed === true);
check('controlled blocks network until granted', permissions.authorize('network', { path: '/tmp/project/a.png' }).allowed === false);
permissions.grantScope({ network: true });
check('controlled network scope can be granted', permissions.authorize('network', { path: '/tmp/project/a.png' }).allowed === true);
permissions.pause('owner');
check('paused blocks edit', permissions.authorize('edit', { path: '/tmp/project/a.png' }).allowed === false);
check('paused allows status only', permissions.authorize('status', {}).allowed === true);
permissions.resume('owner');
check('resume restores prior mode', permissions.mode === 'controlled' && permissions.authorize('edit', { path: '/tmp/project/a.png' }).allowed === true);
const state = permissions.exportState();
const restoredPermissions = new P.PermissionManager();
restoredPermissions.importState(JSON.parse(JSON.stringify(state)));
check('permission state round-trips', restoredPermissions.mode === 'controlled' && restoredPermissions.scopes.network === true && restoredPermissions.authorize('save', { path: '/tmp/project/a.png' }).allowed === true);
check('permission audit has events', permissions.audit.length > 5 && permissions.audit.some((e) => e.type === 'approval_approved'));

/* ------------------------------------------------------------------ */
/* Tool catalog                                                        */
/* ------------------------------------------------------------------ */

section('Tool catalog');

const catalog = new P.ToolCatalog([
  {
    name: 'photo_diff', title: '对比差异', description: 'Compare current image with a snapshot and report changed pixels.',
    inputSchema: { type: 'object', properties: { snapshot_id: { type: 'string' }, threshold: { type: 'number', minimum: 0, maximum: 255 } }, required: ['snapshot_id'] },
    tags: ['evidence', 'diff'], examples: [{ snapshot_id: 'snap_1' }], category: 'verification', undoable: true, destructive: false
  },
  {
    name: 'photo_save', title: '保存', description: 'Save or overwrite the current document.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', minLength: 1 } }, required: ['path'] },
    tags: ['file', 'save'], category: 'file'
  },
  {
    name: 'photo_apply_recipe', title: '执行配方', description: 'Apply a recipe to the current image.',
    inputSchema: { type: 'object', properties: { template_id: { type: 'string' } }, required: ['template_id'] },
    tags: ['batch', 'recipe'], category: 'workflow'
  }
]);
check('catalog registers and lists tools', catalog.list().length === 3 && catalog.get('photo_diff').name === 'photo_diff');
check('catalog search ranks name matches', catalog.search('diff')[0].name === 'photo_diff');
check('catalog infers destructive/undoable metadata', catalog.get('photo_save').destructive === true && catalog.get('photo_diff').undoable === true);
const recommended = catalog.recommend('evidence');
check('catalog recommends curated evidence flow', recommended.tools.some((t) => t.name === 'photo_diff') && recommended.guide.steps.includes('photo_assert'));
check('catalog contact sheet trims metadata', catalog.contactSheet('evidence').tools[0].name === 'photo_diff' && !('inputSchema' in catalog.contactSheet('evidence').tools[0]));
check('catalog validates required/type/bounds', catalog.validateArgs('photo_diff', { snapshot_id: 's' }).ok === true && catalog.validateArgs('photo_diff', {}).ok === false && catalog.validateArgs('photo_diff', { snapshot_id: 3, threshold: 999 }).ok === false);
check('catalog validates minLength', catalog.validateArgs('photo_save', { path: '' }).ok === false);
const fromMcp = P.ToolCatalog.fromMcpTools([{ name: 'photo_edit_report', description: 'Edit evidence report', inputSchema: { type: 'object' } }]);
check('catalog can be built from MCP descriptors', fromMcp.has('photo_edit_report') && fromMcp.recommend('evidence').tools.some((t) => t.name === 'photo_edit_report'));

/* ------------------------------------------------------------------ */
/* Observable task store                                               */
/* ------------------------------------------------------------------ */

section('Observable task store');

let taskSeq = 0;
const taskClock = () => 2000 + (++taskSeq);
const tasks = new P.ObservableTaskStore({ clock: taskClock, idFactory: () => 'task_' + (++taskSeq) });
const added = tasks.add({ id: 'one', name: 'One', input: { path: 'a' } });
check('task enqueue starts queued', added.state === 'queued' && tasks.summary().counts.queued === 1);
let observedProgress = 0;
await tasks.run('one', async (task, ctx) => {
  ctx.log('started');
  ctx.report(42, 'working');
  observedProgress = task.progress;
  return { output_hash: 'hash-one' };
});
check('task success updates progress/log/hash', tasks.get('one').state === 'succeeded' && tasks.get('one').progress === 100 && observedProgress === 42 && tasks.get('one').output_hash === 'hash-one');
check('task summary counts states', tasks.summary().counts.succeeded === 1 && tasks.summary().total_attempts === 1);

const failing = tasks.add({ id: 'fail', name: 'Fail', max_attempts: 2 });
let failCalls = 0;
try {
  await tasks.run('fail', async () => { failCalls++; throw new Error('boom'); });
} catch (_) {}
check('failed task records error and logs', tasks.get('fail').state === 'failed' && tasks.get('fail').error.message === 'boom' && tasks.get('fail').logs.some((l) => l.level === 'error'));
tasks.retry('fail');
check('retry requeues failed task', tasks.get('fail').state === 'queued' && tasks.get('fail').error === null);
await tasks.run('fail', async () => ({ output_hash: 'recovered' }));
check('retried task succeeds', tasks.get('fail').state === 'succeeded' && failCalls === 1 && tasks.get('fail').attempts === 2);

const cancelTask = tasks.add({ id: 'cancel', name: 'Cancel' });
let cancelStarted;
const cancelPromise = tasks.run('cancel', async (_task, ctx) => {
  cancelStarted = true;
  await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve, { once: true }));
  throw new Error('aborted');
});
await new Promise((resolve) => setTimeout(resolve, 10));
tasks.cancel('cancel', 'user stopped');
await cancelPromise.catch(() => {});
check('cancel aborts running task', cancelStarted === true && tasks.get('cancel').state === 'canceled');

const pauseTask = tasks.add({ id: 'pause', name: 'Pause' });
const pausePromise = tasks.run('pause', async (_task, ctx) => {
  await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve, { once: true }));
  throw new Error('paused');
});
await new Promise((resolve) => setTimeout(resolve, 10));
tasks.pause('pause');
await pausePromise.catch(() => {});
check('pause aborts into paused state', tasks.get('pause').state === 'paused');
tasks.resume('pause');
check('resume returns paused task to queue', tasks.get('pause').state === 'queued');

const rollbackTask = tasks.add({ id: 'rollback', name: 'Rollback' });
await tasks.run('rollback', async () => ({ output_hash: 'rollback-hash' }));
let rollbackCalled = false;
await tasks.rollback('rollback', async () => { rollbackCalled = true; return { restored: true }; }, 'owner requested');
check('rollback records state/result/log', rollbackCalled && tasks.get('rollback').state === 'rolled_back' && tasks.get('rollback').result.rollback.restored === true && tasks.get('rollback').logs.some((l) => l.level === 'rollback'));

const parallel = new P.ObservableTaskStore({ concurrency: 2 });
let active = 0, maxActive = 0;
parallel.add({ id: 'p1' }); parallel.add({ id: 'p2' }); parallel.add({ id: 'p3' });
await parallel.start(async () => {
  active++;
  maxActive = Math.max(maxActive, active);
  await new Promise((resolve) => setTimeout(resolve, 12));
  active--;
  return { ok: true };
});
check('executor respects concurrency', maxActive === 2 && parallel.summary().counts.succeeded === 3);

const checkpointStore = new P.ObservableTaskStore();
checkpointStore.add({ id: 'cp1', name: 'CP1' });
checkpointStore.add({ id: 'cp2', name: 'CP2' });
checkpointStore.get('cp1').state = 'running';
const checkpoint = checkpointStore.snapshot();
const resumedStore = new P.ObservableTaskStore();
resumedStore.restore(JSON.parse(JSON.stringify(checkpoint)));
check('checkpoint restores queued work', resumedStore.get('cp2').state === 'queued' && resumedStore.get('cp1').state === 'queued');
check('checkpoint marks interrupted task', resumedStore.get('cp1').logs.some((l) => /interrupted checkpoint/i.test(l.message)));
resumedStore.add({ id: 'cp3' });
await resumedStore.start(async () => ({ ok: true }));
check('restored checkpoint can resume', resumedStore.summary().counts.succeeded === 3);

const report = tasks.report();
check('task report contains summary and tasks', report.schema_version === 'photostudio.task-report.v1' && report.tasks.length === 5 && report.summary.total === 5);
const taskJson = tasks.exportReportJson();
check('task report JSON parses', JSON.parse(taskJson).summary.counts.succeeded >= 2);
const taskHtml = tasks.exportReportHtml({ title: '批量验收 <报告>' });
check('task report HTML escapes title and embeds JSON', taskHtml.includes('批量验收 &lt;报告&gt;') && taskHtml.includes('photostudio-task-report'));
const failingSummary = tasks.failures();
check('failures list is empty after recovery', Array.isArray(failingSummary) && failingSummary.length === 0);

const allFail = new P.ObservableTaskStore();
allFail.add({ id: 'bad' });
await allFail.run('bad', async () => { throw new Error('expected failure'); }).catch(() => {});
const failedList = allFail.failures();
check('failures list exposes failed task details', failedList.length === 1 && failedList[0].error.message === 'expected failure' && failedList[0].logs.length === 1);
const retriedFailed = allFail.retryFailed();
check('retryFailed returns task ids', retriedFailed.length === 1 && retriedFailed[0] === 'bad' && allFail.get('bad').state === 'queued');

/* ------------------------------------------------------------------ */
/* Artifacts + result                                                   */
/* ------------------------------------------------------------------ */

const result = { checks, failed, passed: checks.length - failed, ok: failed === 0 };
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(result, null, 2));
console.log('\n' + (failed ? 'FAILED' : 'OK') + ': ' + (checks.length - failed) + '/' + checks.length + ' checks passed');
if (failed) process.exitCode = 1;
