#!/usr/bin/env node
/* PhotoStudio 生成任务层单测 — pure Node (no Electron).
 *
 * Run: node tests/test-generation-tasks.mjs
 * Covers: edit-task planning (inpaint/remove_object/outpaint/upscale/edit),
 *         bbox normalization, multi-model targets, candidate pixel diff,
 *         and runMultiModel against a local mock OpenAI-compatible server
 *         (including per-target failure isolation).
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const GT = require(path.join(appDir, 'generation-tasks.js'));
const { PNG } = require('pngjs');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });

const checks = [];
let failed = 0;
function check(name, cond, detail = '') {
  const ok = Boolean(cond);
  if (!ok) failed++;
  checks.push({ name, ok, detail: ok ? '' : String(detail).slice(0, 400) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + String(detail).slice(0, 300)));
}
function makePng(w, h, fn) {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y) || [255, 255, 255, 255];
    const i = (y * w + x) * 4;
    png.data[i] = c[0]; png.data[i + 1] = c[1]; png.data[i + 2] = c[2]; png.data[i + 3] = c[3] == null ? 255 : c[3];
  }
  return PNG.sync.write(png);
}

/* ---------------- planEditTask ---------------- */
const base = { docWidth: 400, docHeight: 300 };
const p1 = GT.planEditTask({ ...base, task: 'edit', prompt: '把背景换成纯白' });
check('edit plan keeps doc size and includes user prompt', p1.ok && p1.task === 'edit' && p1.width === 400 && p1.height === 300 && p1.prompt.includes('把背景换成纯白') && p1.needs_image === true);
const p2 = GT.planEditTask({ ...base, task: 'inpaint', prompt: '补成蓝天', bbox: { x: 50, y: 40, w: 120, h: 80 } });
check('inpaint plan embeds bbox and region-only instruction', p2.ok && p2.bbox.x === 50 && p2.bbox.y === 40 && p2.bbox.w === 120 && p2.bbox.h === 80 && /x=50, y=40, w=120, h=80/.test(p2.prompt) && /区域外/.test(p2.prompt));
const p2b = GT.planEditTask({ ...base, task: 'inpaint', prompt: '补成蓝天' });
check('inpaint without bbox is rejected', p2b.ok === false && /bbox/.test(p2b.error));
const p3 = GT.planEditTask({ ...base, task: 'remove_object', prompt: '去掉水印', bbox: { x: 10, y: 10, w: 60, h: 40 } });
check('remove_object plan uses removal instruction + bbox', p3.ok && p3.task === 'remove_object' && /移除/.test(p3.prompt) && /x=10, y=10, w=60, h=40/.test(p3.prompt));
const p3b = GT.planEditTask({ ...base, task: 'remove_object', bbox: { x: 10, y: 10, w: 60, h: 40 } });
check('remove_object without prompt uses default prompt', p3b.ok && p3b.prompt.includes('移除指定区域内的物体'));
const p4 = GT.planEditTask({ ...base, task: 'outpaint', prompt: '补全边缘' });
check('outpaint expands target size (25% per side)', p4.ok && p4.width === 600 && p4.height === 450 && /600×450/.test(p4.prompt));
const p5 = GT.planEditTask({ ...base, task: 'upscale', scale: 2 });
check('upscale doubles target size with default prompt', p5.ok && p5.width === 800 && p5.height === 600 && p5.prompt.includes('超分辨率'));
const p6 = GT.planEditTask({ ...base, task: 'nope', prompt: 'x' });
check('unknown task is rejected with task list', p6.ok === false && /未知生成任务/.test(p6.error) && /inpaint/.test(p6.error));
const p7 = GT.planEditTask({ ...base, task: 'inpaint', prompt: '', bbox: { x: 0, y: 0, w: 10, h: 10 } });
check('inpaint with empty prompt warns + default prompt', p7.ok && p7.warnings.length === 1 && p7.prompt.includes('重绘该区域'));

/* ---------------- normalizeBbox ---------------- */
check('normalizeBbox clamps out-of-range values', JSON.stringify(GT.normalizeBbox({ x: -20, y: 280, w: 100, h: 100 }, 400, 300)) === JSON.stringify({ x: 0, y: 280, w: 80, h: 20 }));
check('normalizeBbox accepts width/height aliases', JSON.stringify(GT.normalizeBbox({ x: 5, y: 6, width: 30, height: 20 }, 400, 300)) === JSON.stringify({ x: 5, y: 6, w: 30, h: 20 }));
check('normalizeBbox rejects invalid boxes', GT.normalizeBbox({ x: 0, y: 0, w: 0, h: 10 }, 400, 300) === null && GT.normalizeBbox(null, 400, 300) === null);

/* ---------------- multiModelTargets ---------------- */
const t1 = GT.multiModelTargets({ targets: [{ provider: 'ollama', model: 'qwen-image' }, { provider: 'openai-compatible', model: 'flux-kontext', base_url: 'http://127.0.0.1:1234/v1' }] });
check('multiModelTargets accepts 2 targets', t1.ok && t1.targets.length === 2 && t1.targets[1].provider === 'openai-compatible' && t1.targets[1].base_url === 'http://127.0.0.1:1234/v1' && t1.targets[0].name === 'qwen-image #1');
const t2 = GT.multiModelTargets({ targets: [{ provider: 'ollama', model: 'a' }] });
check('single target is rejected', t2.ok === false && /至少 2 个/.test(t2.error));
const t3 = GT.multiModelTargets({ provider: 'openai-compatible', models: ['m1', 'm2', 'm3'], base_url: 'http://127.0.0.1:9999/v1' });
check('models shorthand expands to targets', t3.ok && t3.targets.length === 3 && t3.targets.every((t) => t.provider === 'openai-compatible' && t.base_url === 'http://127.0.0.1:9999/v1'));
const t4 = GT.multiModelTargets({ targets: [{ provider: 'ollama' }, { provider: 'ollama', model: 'b' }] });
check('missing model for ollama is rejected', t4.ok === false && /需要 model/.test(t4.error));
const t5 = GT.multiModelTargets({ targets: [{ provider: 'unknown', model: 'x' }, { provider: 'ollama', model: 'y' }] });
check('unknown provider is rejected', t5.ok === false);
const t6 = GT.multiModelTargets({ targets: Array.from({ length: 7 }, (_, i) => ({ provider: 'ollama', model: 'm' + i })) });
check('more than 6 targets is rejected', t6.ok === false && /最多对比 6/.test(t6.error));

/* ---------------- diffCandidate ---------------- */
const imgA = makePng(40, 30, () => [255, 255, 255, 255]);
const imgB = makePng(40, 30, (x, y) => (x >= 10 && x < 20 && y >= 5 && y < 15 ? [200, 0, 0, 255] : [255, 255, 255, 255]));
const d1 = GT.diffCandidate(imgA, imgB);
check('diffCandidate computes changed pixels + bbox', d1.size_changed === false && d1.changed_pixels === 100 && d1.bbox.x === 10 && d1.bbox.y === 5 && d1.bbox.w === 10 && d1.bbox.h === 10 && d1.max_delta === 255, JSON.stringify(d1));
const d2 = GT.diffCandidate(imgA, imgA);
check('identical candidate has zero diff', d2.changed_pixels === 0 && d2.bbox === null && d2.changed_fraction === 0);
const d3 = GT.diffCandidate(imgA, makePng(80, 60, () => [0, 0, 0, 255]));
check('different-size candidate reports size_changed', d3.size_changed === true && d3.base_size.width === 40 && d3.candidate_size.width === 80);

/* ---------------- runMultiModel with mock server ---------------- */
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.method === 'POST' && req.url === '/v1/images/generations') {
      let j = {};
      try { j = JSON.parse(body || '{}'); } catch (_) {}
      if (j.model === 'broken-model') { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'mock failure' })); return; }
      const color = j.model === 'model-b' ? [0, 180, 0] : [200, 30, 30];
      const png = makePng(40, 30, () => [color[0], color[1], color[2], 255]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }));
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'model-a' }, { id: 'model-b' }] })); return; }
    res.writeHead(404); res.end('{}');
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const baseUrl = 'http://127.0.0.1:' + port + '/v1';
const run = await GT.runMultiModel(
  [
    { index: 0, name: 'A', provider: 'openai-compatible', model: 'model-a', base_url: baseUrl },
    { index: 1, name: 'B', provider: 'openai-compatible', model: 'model-b', base_url: baseUrl },
    { index: 2, name: 'bad', provider: 'openai-compatible', model: 'broken-model', base_url: baseUrl },
    { index: 3, name: 'offline', provider: 'openai-compatible', model: 'model-a', base_url: 'http://127.0.0.1:1/v1' }
  ],
  { prompt: 'a red apple', width: 40, height: 30, steps: 4 },
  { timeoutMs: 4000 }
);
check('runMultiModel: 2 good targets succeed, 2 bad targets fail gracefully', run.ok === true && run.total === 4 && run.succeeded === 2 && run.failed === 2, JSON.stringify(run.results.map((r) => ({ n: r.name, ok: r.ok, e: r.error && r.error.slice(0, 60) }))));
const goodA = run.results[0], goodB = run.results[1];
check('good targets return artifacts + safety + summary', goodA.ok && goodA.artifacts.length === 1 && goodA.artifacts[0].dataUrl.startsWith('data:image/png;base64,') && goodA.safety && goodA.safety.local === true && goodA.request_summary.model === 'model-a' && typeof goodA.duration_ms === 'number');
check('model-b returns a different image (green vs red)', (() => { const a = PNG.sync.read(Buffer.from(goodA.artifacts[0].dataUrl.split(',')[1], 'base64')); const b = PNG.sync.read(Buffer.from(goodB.artifacts[0].dataUrl.split(',')[1], 'base64')); return a.data[0] === 200 && b.data[1] === 180; })());
check('broken target reports HTTP error', run.results[2].ok === false && /500|mock failure|失败/.test(run.results[2].error || ''), run.results[2].error);
check('offline target reports connection error', run.results[3].ok === false && Boolean(run.results[3].error), run.results[3].error);
const runAllBad = await GT.runMultiModel([{ index: 0, provider: 'openai-compatible', model: 'broken-model', base_url: baseUrl }], { prompt: 'x' }, { timeoutMs: 3000 });
check('runMultiModel ok=false when every target fails', runAllBad.ok === false && runAllBad.succeeded === 0 && runAllBad.failed === 1);
server.close();

/* ---------------- guidance ---------------- */
const g = GT.taskGuidance();
check('taskGuidance lists all 5 tasks + loop', g.tasks.length === 5 && ['edit', 'inpaint', 'remove_object', 'outpaint', 'upscale'].every((id) => g.tasks.some((t) => t.id === id)) && g.loop.includes('photo_edit_generate / photo_generate_candidates'));

const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
fs.writeFileSync(path.join(outDir, 'generation-tasks-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
process.exitCode = summary.failed ? 1 : 0;
