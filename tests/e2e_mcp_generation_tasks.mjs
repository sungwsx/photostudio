// PhotoStudio 生成任务层 MCP E2E — real Electron --mcp + local mock generation server.
// Covers: tool list, multi-model candidates (2 models → 2 candidate layers + diff),
//         candidate list/select/compare, task edit (remove_object) with bbox plan,
//         inpaint bbox validation, per-target failure isolation, remote-endpoint
//         allow_network guard, and provider probe.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const outDir = path.join(root, 'tests', 'out', 'e2e-generation');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const appRequire = createRequire(path.join(appDir, 'package.json'));
const { PNG } = appRequire('pngjs');
const packagedExe = process.env.PHOTOSTUDIO_MCP_EXE || '';
const exe = packagedExe || appRequire('electron');
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
if (process.platform === 'win32') env.ELECTRON_NO_ATTACH_CONSOLE = '1';
const spawnArgs = packagedExe ? ['--mcp'] : (process.platform === 'linux' ? [appDir, '--mcp', '--no-sandbox', '--disable-gpu'] : [appDir, '--mcp']);

function writePng(file, w, h, fn) {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y) || [0, 0, 0, 255];
    const i = (y * w + x) * 4;
    png.data[i] = c[0]; png.data[i + 1] = c[1]; png.data[i + 2] = c[2]; png.data[i + 3] = c[3] == null ? 255 : c[3];
  }
  return PNG.sync.write(png);
}
function makePngBuffer(w, h, c) { return writePng(path.join(os.tmpdir(), 'tmp-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.png'), w, h, () => [c[0], c[1], c[2], 255]); }

// ---- mock OpenAI-compatible generation server (loopback) ----
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.method === 'POST' && req.url === '/v1/images/generations') {
      let j = {}; try { j = JSON.parse(body || '{}'); } catch (_) {}
      if (j.model === 'broken-model') { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'mock failure' })); return; }
      const color = j.model === 'model-b' ? [0, 180, 0] : [200, 30, 30];
      const png = makePngBuffer(400, 300, color);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }));
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'model-a' }, { id: 'model-b' }] })); return; }
    res.writeHead(404); res.end('{}');
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1';

const child = spawn(exe, spawnArgs, { cwd: appDir, env, stdio: ['pipe', 'pipe', 'pipe'] });
const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail: String(detail).split(root).join('<repo>').split(os.tmpdir()).join('<tmp>').slice(0, 500) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail)); }
let nextId = 1;
let buf = '';
const pending = new Map();
const stderr = [];
child.stderr.on('data', (d) => stderr.push(String(d)));
child.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch (_) { continue; }
    if (msg.id !== undefined && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); p.resolve(msg); }
  }
});
function request(method, params = {}, timeout = 180000) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { pending.delete(id); reject(new Error('timeout: ' + method)); }, timeout);
    pending.set(id, { resolve: (m) => { clearTimeout(t); resolve(m); } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
function resultText(resp) {
  const c = resp && resp.result && Array.isArray(resp.result.content) ? resp.result.content : [];
  const t = c.find((x) => x && x.type === 'text');
  try { return t ? JSON.parse(t.text) : null; } catch (_) { return { raw: t && t.text }; }
}
async function call(name, args = {}) {
  const resp = await request('tools/call', { name, arguments: args });
  return { resp, out: resultText(resp) || {}, isError: Boolean(resp.result && resp.result.isError) };
}

try {
  const init = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'photostudio-gen-e2e', version: '1.4' } });
  check('initialize succeeds', Boolean(init.result && init.result.serverInfo));
  const list = await request('tools/list', {});
  const names = (list.result && list.result.tools || []).map((t) => t.name);
  check('tools/list includes generation task tools', names.includes('photo_edit_generate') && names.includes('photo_generate_candidates'), names.filter((n) => /generate|edit_generate/.test(n)).join(','));
  check('tools/list keeps generation bridge tools', names.includes('photo_probe_generation') && names.includes('photo_generate_layer') && names.includes('photo_list_candidates'));

  // probe the mock endpoint
  const probe = await call('photo_probe_generation', { provider: 'openai-compatible', base_url: baseUrl });
  check('probe detects local mock models', probe.out.ok === true && Array.isArray(probe.out.models) && probe.out.models.includes('model-a'), JSON.stringify(probe.out).slice(0, 200));

  // open fixture document
  const fixture = path.join(outDir, 'doc.png');
  fs.writeFileSync(fixture, writePng(fixture, 400, 300, (x, y) => (x >= 150 && x < 250 && y >= 100 && y < 200 ? [40, 90, 170, 255] : [245, 245, 245, 255])));
  const open = await call('photo_open_image', { path: fixture });
  check('open fixture document', open.out.ok === true && open.out.width === 400 && open.out.height === 300, JSON.stringify(open.out).slice(0, 300));

  // 1) multi-model candidates: model-a (red) vs model-b (green)
  const multi = await call('photo_generate_candidates', {
    targets: [
      { provider: 'openai-compatible', model: 'model-a', base_url: baseUrl, name: 'Model A' },
      { provider: 'openai-compatible', model: 'model-b', base_url: baseUrl, name: 'Model B' }
    ],
    prompt: '把背景换成纯色',
    width: 400, height: 300, steps: 4, seed: 7
  });
  check('multi-model generation succeeds for both models', multi.out.ok === true && multi.out.total === 2 && multi.out.succeeded === 2 && multi.out.failed === 0, JSON.stringify(multi.out).slice(0, 300));
  check('both candidates get ids + output files', multi.out.results.every((r) => r.ok && r.candidate_id && r.layer_id && fs.existsSync(r.output_path) && r.artifact && r.artifact.sha256), JSON.stringify(multi.out.results.map((r) => ({ ok: r.ok, c: r.candidate_id, l: r.layer_id }))));
  check('comparison table has per-candidate diff metrics', multi.out.comparison.length === 2 && multi.out.comparison.every((c) => c.candidate_id && c.changed_pixels > 0 && c.changed_fraction > 0 && c.bbox), JSON.stringify(multi.out.comparison));
  check('candidates differ from each other (red vs green)', (() => { const a = multi.out.results[0], b = multi.out.results[1]; return a.artifact.sha256 !== b.artifact.sha256; })());

  // 2) candidate tools work with the imported layers
  const candList = await call('photo_list_candidates', {});
  check('photo_list_candidates lists the 2 new candidates', candList.out.ok === true && candList.out.count >= 2, JSON.stringify({ count: candList.out.count }));
  const chosen = await call('photo_select_candidate', { candidate_id: multi.out.results[0].candidate_id });
  check('photo_select_candidate selects one candidate', chosen.out.ok === true, JSON.stringify(chosen.out).slice(0, 200));
  const cmp = await call('photo_compare_candidates', {});
  check('photo_compare_candidates compares candidates', cmp.out.ok === true && Array.isArray(cmp.out.candidates) && cmp.out.candidates.length >= 2, JSON.stringify(cmp.out).slice(0, 200));

  // 3) task edit: remove_object with bbox
  const edit = await call('photo_edit_generate', {
    task: 'remove_object', prompt: '去掉水印', bbox: { x: 20, y: 20, w: 120, h: 80 },
    provider: 'openai-compatible', model: 'model-b', base_url: baseUrl, steps: 4
  });
  check('photo_edit_generate remove_object succeeds', edit.out.ok === true && edit.out.task === 'remove_object' && edit.out.candidate_id && edit.out.layer_id, JSON.stringify(edit.out).slice(0, 300));
  check('edit plan embeds task prefix + bbox in the prompt', edit.out.plan && /移除/.test(edit.out.plan.prompt) && /x=20, y=20, w=120, h=80/.test(edit.out.plan.prompt), edit.out.plan && edit.out.plan.prompt);
  check('edit returns diff metrics vs the document', edit.out.diff && edit.out.diff.changed_pixels > 0 && edit.out.diff.changed_fraction > 0, JSON.stringify(edit.out.diff));
  const stAfter = await call('photo_get_document_state', {});
  check('original document size is unchanged after generated edits', stAfter.out.ok === true && stAfter.out.width === 400 && stAfter.out.height === 300);

  // 4) inpaint without bbox is rejected
  const badInpaint = await call('photo_edit_generate', { task: 'inpaint', prompt: '补全', provider: 'openai-compatible', model: 'model-a', base_url: baseUrl });
  check('inpaint without bbox is rejected with a clear error', badInpaint.out.ok === false && /bbox/.test(badInpaint.out.error || ''), badInpaint.out.error);

  // 5) per-target failure isolation
  const partial = await call('photo_generate_candidates', {
    targets: [
      { provider: 'openai-compatible', model: 'broken-model', base_url: baseUrl },
      { provider: 'openai-compatible', model: 'model-a', base_url: baseUrl }
    ],
    prompt: 'x', width: 400, height: 300, steps: 2
  });
  check('one failing model does not lose the other candidate', partial.out.ok === true && partial.out.total === 2 && partial.out.succeeded === 1 && partial.out.failed === 1 && partial.out.results.some((r) => !r.ok && r.error), JSON.stringify(partial.out.results.map((r) => ({ ok: r.ok, err: r.error && r.error.slice(0, 50) }))));

  // 6) remote endpoint requires allow_network:true
  const remote = await call('photo_generate_candidates', {
    targets: [
      { provider: 'openai-compatible', model: 'model-a', base_url: 'http://203.0.113.10:1234/v1' },
      { provider: 'openai-compatible', model: 'model-b', base_url: 'http://203.0.113.10:1234/v1' }
    ],
    prompt: 'x'
  });
  check('remote endpoints are blocked without allow_network', remote.out.ok === false && /allow_network/.test(remote.out.error || ''), JSON.stringify(remote.out).slice(0, 300));

  // 7) outpaint / upscale plan sizing (unit-level via edit_generate with mock)
  const up = await call('photo_edit_generate', { task: 'upscale', scale: 2, provider: 'openai-compatible', model: 'model-a', base_url: baseUrl });
  check('upscale plan targets 2x dimensions', up.out.ok === true && up.out.plan && up.out.plan.width === 800 && up.out.plan.height === 600, JSON.stringify(up.out).slice(0, 240));
} catch (err) {
  check('e2e run completed without exceptions', false, (err && err.stack) || String(err));
} finally {
  try { child.stdin.end(); } catch (_) {}
  await new Promise((resolve) => { const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve(); }, 15000); child.on('close', () => { clearTimeout(t); resolve(); }); });
  try { server.close(); } catch (_) {}
}

const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
fs.writeFileSync(path.join(root, 'tests', 'out', 'e2e-generation-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
if (summary.failed) console.log('STDERR tail:', stderr.join('').slice(-400));
process.exitCode = summary.failed ? 1 : 0;
