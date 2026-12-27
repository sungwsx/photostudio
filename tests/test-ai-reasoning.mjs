// PhotoStudio — AI thinking depth (reasoning effort) unit tests (pure Node, no Electron).
// Covers the harness helpers, the ai:list-models passthrough and a real @openai/agents run
// against a local fake Magpie server that records the outgoing chat completions request.
// Run: node tests/test-ai-reasoning.mjs
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'app', 'package.json'));
const harness = require(path.join(root, 'app', 'ai-harness.js'));
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });
const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 400) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail)); }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ------------------------- 1. pure helpers ------------------------- */

check('aiNormalizeReasoningEffort accepts the SDK effort names, case-insensitively', harness.aiNormalizeReasoningEffort('high') === 'high' && harness.aiNormalizeReasoningEffort(' HIGH ') === 'high' && harness.aiNormalizeReasoningEffort('xhigh') === 'xhigh' && harness.aiNormalizeReasoningEffort('none') === 'none' && harness.aiNormalizeReasoningEffort('minimal') === 'minimal' && harness.aiNormalizeReasoningEffort('max') === 'max');
check('aiNormalizeReasoningEffort rejects unknown or empty values', harness.aiNormalizeReasoningEffort('bogus') === '' && harness.aiNormalizeReasoningEffort('') === '' && harness.aiNormalizeReasoningEffort(null) === '' && harness.aiNormalizeReasoningEffort(undefined) === '' && harness.aiNormalizeReasoningEffort(42) === '' && harness.aiNormalizeReasoningEffort({}) === '');

check('aiNormalizeReasoningLevels reads reasoning_levels, de-dupes, drops junk and sorts canonically', same(harness.aiNormalizeReasoningLevels({ reasoning_levels: ['high', 'low', 'max', 'low', 'bogus', 7, null, 'HIGH'] }), ['low', 'high', 'max']), JSON.stringify(harness.aiNormalizeReasoningLevels({ reasoning_levels: ['high', 'low', 'max', 'low', 'bogus', 7, null, 'HIGH'] })));
check('aiNormalizeReasoningLevels reads supported_reasoning_levels objects', same(harness.aiNormalizeReasoningLevels({ supported_reasoning_levels: [{ effort: 'high' }, { effort: 'xhigh' }, { effort: 'bogus' }, { effort: 'low' }] }), ['low', 'high', 'xhigh']));
check('aiNormalizeReasoningLevels keeps none → max order and empty declarations', same(harness.aiNormalizeReasoningLevels({ reasoning_levels: ['max', 'none', 'medium', 'low', 'high', 'minimal', 'xhigh'] }), ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']) && same(harness.aiNormalizeReasoningLevels({ reasoning_levels: [] }), []) && same(harness.aiNormalizeReasoningLevels({}), []) && same(harness.aiNormalizeReasoningLevels(null), []));
check('an explicit empty reasoning_levels list wins over supported_reasoning_levels', same(harness.aiNormalizeReasoningLevels({ reasoning_levels: [], supported_reasoning_levels: [{ effort: 'high' }] }), []));

const glmRaw = { id: 'auto/glm-5.2', display_name: 'GLM-5.2', owned_by: 'litellm-local', context_length: 1000000, modalities: { input: ['text', 'image'] }, tool_call: true, reasoning: true, reasoning_levels: ['low', 'high', 'max'], supported_parameters: ['tools', 'tool_choice', 'reasoning'] };
const glm = harness.aiNormalizeModel(glmRaw);
check('aiNormalizeModel keeps the model capabilities and its reasoning levels', glm.id === 'auto/glm-5.2' && glm.displayName === 'GLM-5.2' && glm.ownedBy === 'litellm-local' && glm.context === 1000000 && glm.vision === true && glm.tools === true && glm.reasoning === true && same(glm.reasoningLevels, ['low', 'high', 'max']), JSON.stringify(glm));
const plain = harness.aiNormalizeModel({ id: 'plain/text', owned_by: 'other' });
check('models without reasoning metadata default to no levels', plain.reasoning === false && same(plain.reasoningLevels, []) && plain.vision === false && plain.tools === false && plain.context === null, JSON.stringify(plain));
const levelsOnly = harness.aiNormalizeModel({ id: 'm/levels', supported_reasoning_levels: [{ effort: 'high' }] });
check('declared levels imply reasoning even without the reasoning flag', levelsOnly.reasoning === true && same(levelsOnly.reasoningLevels, ['high']), JSON.stringify(levelsOnly));
const flaggedOnly = harness.aiNormalizeModel({ id: 'm/flag', reasoning: true, reasoning_levels: [] });
check('a reasoning flag with no levels stays on with an empty level list', flaggedOnly.reasoning === true && same(flaggedOnly.reasoningLevels, []), JSON.stringify(flaggedOnly));

check('aiAgentModelSettings maps a valid depth to Agent modelSettings', same(harness.aiAgentModelSettings('high'), { reasoning: { effort: 'high' } }) && same(harness.aiAgentModelSettings(' HIGH '), { reasoning: { effort: 'high' } }) && same(harness.aiAgentModelSettings('none'), { reasoning: { effort: 'none' } }));
check('aiAgentModelSettings leaves the model default alone for empty or unknown depths', harness.aiAgentModelSettings('') === undefined && harness.aiAgentModelSettings(null) === undefined && harness.aiAgentModelSettings(undefined) === undefined && harness.aiAgentModelSettings('bogus') === undefined);

/* ------------------------- 2. harness + fake gateway ------------------------- */

const requests = [];
const gatewayModels = [
  { id: 'auto/glm-5.2', display_name: 'GLM-5.2', owned_by: 'litellm-local', context_length: 1000000, modalities: { input: ['text', 'image'] }, tool_call: true, reasoning: true, reasoning_levels: ['low', 'high', 'max'], supported_parameters: ['tools', 'tool_choice', 'reasoning'] },
  { id: 'other/vision', display_name: 'Other Vision', owned_by: 'other', context_length: 128000, modalities: { input: ['text', 'image'] }, tool_call: true },
  { id: 'plain/text', owned_by: 'other' }
];
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: gatewayModels }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let body = null;
      try { body = JSON.parse(raw || '{}'); } catch (_) { body = null; }
      requests.push(body);
      const id = 'chatcmpl-test-' + requests.length;
      const created = Math.floor(Date.now() / 1000);
      const model = (body && body.model) || 'auto/glm-5.2';
      const chunk = (obj) => 'data: ' + JSON.stringify(obj) + '\n\n';
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(chunk({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: { role: 'assistant', content: 'OK' }, finish_reason: null }] }));
      res.write(chunk({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 } }));
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not found' } }));
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
process.env.PHOTOSTUDIO_AI_BASE_URL = 'http://127.0.0.1:' + port + '/v1';
process.env.PHOTOSTUDIO_AI_KEY = 'test-key';

const handlers = {};
const ipcMain = { handle(channel, fn) { handlers[channel] = fn; } };
const harnessApi = harness.registerAiHarness({ ipcMain, getWindow: () => null });

try {
  const list = await handlers['ai:list-models']();
  const listedGlm = list && list.ok && list.models.find((m) => m.id === 'auto/glm-5.2');
  const listedOther = list && list.ok && list.models.find((m) => m.id === 'other/vision');
  check('ai:list-models passes reasoning levels from the gateway through to the renderer', list && list.ok === true && listedGlm && listedGlm.reasoning === true && same(listedGlm.reasoningLevels, ['low', 'high', 'max']), JSON.stringify(listedGlm || list));
  check('ai:list-models marks models without reasoning metadata as unsupported', listedOther && listedOther.reasoning === false && same(listedOther.reasoningLevels, []), JSON.stringify(listedOther));

  const input = [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Say OK' }] }];
  let runSeq = 0;
  const run = (reasoning) => {
    const payload = { runId: 'reasoning-test-' + (++runSeq), model: 'auto/glm-5.2', systemPrompt: 'You are a test.', input, maxTurns: 2, tools: [] };
    if (reasoning !== undefined) payload.reasoning = reasoning;
    return handlers['ai:run']({}, payload);
  };

  let res = await run('high');
  let req = requests[requests.length - 1];
  check('ai:run with a thinking depth finishes and reports the depth it used', res && res.ok === true && res.stopReason === 'done' && res.reasoning === 'high' && /OK/.test(res.finalText || ''), JSON.stringify({ ok: res && res.ok, stopReason: res && res.stopReason, reasoning: res && res.reasoning, finalText: res && res.finalText, error: res && res.error }));
  check('the Agents SDK sends reasoning_effort in the streaming chat completions request', req && req.reasoning_effort === 'high' && req.model === 'auto/glm-5.2' && req.stream === true, JSON.stringify({ reasoning_effort: req && req.reasoning_effort, model: req && req.model, stream: req && req.stream }));

  res = await run(undefined);
  req = requests[requests.length - 1];
  check('without a thinking depth the request carries no reasoning_effort and the run still works', res && res.ok === true && res.reasoning === undefined && req && !('reasoning_effort' in req) && req.model === 'auto/glm-5.2', JSON.stringify({ reasoning: res && res.reasoning, reasoning_effort: req && req.reasoning_effort, keys: req && Object.keys(req) }));

  res = await run('bogus');
  req = requests[requests.length - 1];
  check('an unknown thinking depth is ignored instead of being forwarded to the gateway', res && res.ok === true && res.reasoning === undefined && req && !('reasoning_effort' in req), JSON.stringify({ reasoning: res && res.reasoning, reasoning_effort: req && req.reasoning_effort }));

  res = await run('low');
  req = requests[requests.length - 1];
  check('a different depth is forwarded as-is (low)', res && res.ok === true && res.reasoning === 'low' && req && req.reasoning_effort === 'low', JSON.stringify({ reasoning: res && res.reasoning, reasoning_effort: req && req.reasoning_effort }));

  harnessApi.abortAll();
} finally {
  await new Promise((resolve) => server.close(resolve));
}

const passed = checks.filter((c) => c.ok).length;
const result = { suite: 'ai-reasoning', passed, total: checks.length, checks, finishedAt: new Date().toISOString() };
fs.writeFileSync(path.join(outDir, 'ai-reasoning-results.json'), JSON.stringify(result, null, 2));
console.log(`\n${passed} / ${checks.length} passed`);
process.exit(passed === checks.length ? 0 : 1);
