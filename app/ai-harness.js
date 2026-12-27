'use strict';

/* ------------------------------------------------------------------ */
/* PhotoStudio AI harness — OpenAI Agents SDK in the Electron main     */
/* process. All network traffic stays here; the sandboxed renderer     */
/* only receives streamed events and asks for tool execution.          */
/* ------------------------------------------------------------------ */

const AI_DEFAULTS = {
  baseUrl: 'http://127.0.0.1:3425/v1',
  key: 'magpie',
  model: 'auto/glm-5.2'
};
const AI_MODELS_TIMEOUT_MS = 15000;
const AI_SUMMARIZE_TIMEOUT_MS = 60000;
const AI_RANK_TIMEOUT_MS = 90000;
const AI_RANK_MAX_PHOTOS = 12;
const AI_TOOL_TIMEOUT_MS = 120000;
const AI_DEFAULT_MAX_TURNS = 8;
const AI_DEFAULT_MAX_TOOL_CALLS = 20;
// Thinking depth (OpenAI Chat Completions `reasoning_effort`) values the Agents SDK accepts.
const AI_REASONING_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

let sdkPromise = null;
function loadAgentsSdk() {
  if (!sdkPromise) sdkPromise = import('@openai/agents');
  return sdkPromise;
}

function aiResolveConfig() {
  let baseUrl = String(process.env.PHOTOSTUDIO_AI_BASE_URL || AI_DEFAULTS.baseUrl).trim();
  if (!/^https?:\/\//i.test(baseUrl)) baseUrl = AI_DEFAULTS.baseUrl;
  baseUrl = baseUrl.replace(/\/+$/, '');
  const key = String(process.env.PHOTOSTUDIO_AI_KEY || AI_DEFAULTS.key);
  const defaultModel = String(process.env.PHOTOSTUDIO_AI_MODEL || AI_DEFAULTS.model).trim() || AI_DEFAULTS.model;
  return { baseUrl, key, defaultModel };
}

function aiHostOf(baseUrl) {
  try { return new URL(baseUrl).host || String(baseUrl); } catch (_) { return String(baseUrl || ''); }
}

function aiConnectionError(host) {
  return 'Magpie 网关未连接（' + host + '）— 请确认 magpie gateway 在跑';
}

function aiErrorFromException(err, cfg, timeoutMs) {
  const host = aiHostOf(cfg.baseUrl);
  if (err && (err.name === 'TimeoutError' || err.code === 'AI_TIMEOUT')) {
    return { ok: false, timeout: true, error: 'Magpie 网关响应超时（' + host + '，' + Math.round(timeoutMs / 1000) + 's）— 请稍后重试' };
  }
  const cause = err && err.cause ? err.cause : null;
  const code = String((cause && cause.code) || (err && err.code) || '');
  const msg = String((err && err.message) || err || '');
  if (['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET', 'EPIPE'].includes(code) || /fetch failed|ECONNREFUSED|socket hang up/i.test(msg)) {
    return { ok: false, error: aiConnectionError(host) };
  }
  return { ok: false, error: 'Magpie 请求失败（' + host + '）：' + (msg || '未知错误') };
}

function aiHumanError(err, cfg) {
  const host = aiHostOf(cfg.baseUrl);
  const name = String((err && err.name) || '');
  const msg = String((err && err.message) || err || '未知错误');
  const cause = err && err.cause ? err.cause : null;
  const code = String((cause && cause.code) || (err && err.code) || '');
  if (name === 'APIConnectionError' || name === 'APIConnectionTimeoutError' ||
      ['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET', 'EPIPE'].includes(code) ||
      /connection error|fetch failed|ECONNREFUSED|socket hang up/i.test(msg)) {
    return aiConnectionError(host);
  }
  if (name === 'APIUserAbortError' || name === 'AbortError') return '已停止';
  if (/timeout|timed out/i.test(msg)) return 'Magpie 网关响应超时（' + host + '）— 请稍后重试';
  return 'AI 请求失败（' + host + '）：' + msg.slice(0, 500);
}

function aiNormalizeReasoningEffort(value) {
  const v = String(value == null ? '' : value).trim().toLowerCase();
  return AI_REASONING_LEVELS.includes(v) ? v : '';
}

/* Magpie lists the thinking-depth levels a model accepts as `reasoning_levels` (or
 * `supported_reasoning_levels: [{ effort }]`). Keep only known efforts, de-duplicated and
 * in canonical order from none → max. */
function aiNormalizeReasoningLevels(raw) {
  const m = raw && typeof raw === 'object' ? raw : {};
  const declared = Array.isArray(m.reasoning_levels) ? m.reasoning_levels
    : (Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : []);
  const levels = [];
  for (const item of declared) {
    const v = aiNormalizeReasoningEffort(typeof item === 'string' ? item : (item && typeof item === 'object' ? item.effort : ''));
    if (v && !levels.includes(v)) levels.push(v);
  }
  levels.sort((a, b) => AI_REASONING_LEVELS.indexOf(a) - AI_REASONING_LEVELS.indexOf(b));
  return levels;
}

/* Agent modelSettings for a chosen thinking depth; undefined leaves the model default alone. */
function aiAgentModelSettings(reasoning) {
  const effort = aiNormalizeReasoningEffort(reasoning);
  return effort ? { reasoning: { effort } } : undefined;
}

function aiNormalizeModel(raw) {
  const m = raw && typeof raw === 'object' ? raw : {};
  const id = String(m.id || '');
  const inputs = m.modalities && Array.isArray(m.modalities.input) ? m.modalities.input : [];
  const contextRaw = m.context_length || m.context_window || (m.top_provider && m.top_provider.context_length) || (m.meta && m.meta.context_length) || 0;
  const context = Number(contextRaw) > 0 ? Math.round(Number(contextRaw)) : null;
  const reasoningLevels = aiNormalizeReasoningLevels(m);
  return {
    id,
    displayName: String(m.display_name || m.displayName || m.name || id),
    ownedBy: String(m.owned_by || m.ownedBy || ''),
    context,
    vision: inputs.includes('image'),
    tools: m.tool_call === true,
    reasoning: Boolean(m.reasoning) || reasoningLevels.length > 0,
    reasoningLevels
  };
}

function aiInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function aiParseArgs(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch (_) { return {}; }
}

/* ---- best-photo AI ranking ---- */

function aiExtractJsonValue(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  const candidates = [s];
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidates.push(fence[1].trim());
  const firstBrace = s.indexOf('{'), lastBrace = s.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) candidates.push(s.slice(firstBrace, lastBrace + 1));
  const firstBracket = s.indexOf('['), lastBracket = s.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) candidates.push(s.slice(firstBracket, lastBracket + 1));
  for (const c of candidates) {
    try { const v = JSON.parse(c); if (v != null) return v; } catch (_) { /* try next candidate */ }
  }
  return null;
}

/* Parse a model's ranking reply into [{id, name, score 0..100, reason}], tolerant of
 * fenced JSON, prose around the JSON, {ranking:[...]} / [...] / {id: score} shapes,
 * 0..10 scales, and ids given as index / name / photo_id. Exported for unit tests. */
function aiParseRanking(text, photos) {
  const list = Array.isArray(photos) ? photos : [];
  const byId = new Map(list.map((p) => [String(p.id), p]));
  const byName = new Map(list.map((p) => [String(p.name || '').toLowerCase(), p]));
  const parsed = aiExtractJsonValue(text);
  let arr = null;
  if (Array.isArray(parsed)) arr = parsed;
  else if (parsed && typeof parsed === 'object') {
    arr = parsed.ranking || parsed.photos || parsed.results || parsed.scores || parsed.items || null;
    if (!Array.isArray(arr)) {
      const keys = Object.keys(parsed).filter((k) => byId.has(k));
      if (keys.length) arr = keys.map((k) => (parsed[k] && typeof parsed[k] === 'object' ? Object.assign({ id: k }, parsed[k]) : { id: k, score: parsed[k] }));
    }
  }
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  arr.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object') return;
    let photo = null;
    const rawId = raw.id != null ? String(raw.id) : (raw.photo_id != null ? String(raw.photo_id) : '');
    if (rawId && byId.has(rawId)) photo = byId.get(rawId);
    if (!photo && raw.name && byName.has(String(raw.name).toLowerCase())) photo = byName.get(String(raw.name).toLowerCase());
    if (!photo && raw.index != null) {
      const n = Number(raw.index);
      if (Number.isFinite(n) && n >= 1 && n <= list.length) photo = list[n - 1];
    }
    if (!photo && rawId && /^\d+$/.test(rawId)) {
      const n = Number(rawId);
      if (n >= 1 && n <= list.length) photo = list[n - 1];
    }
    if (!photo && !rawId && raw.index == null && idx < list.length) photo = list[idx];
    if (!photo || seen.has(photo.id)) return;
    let score = Number(raw.score != null ? raw.score : (raw.rating != null ? raw.rating : raw.value));
    if (!Number.isFinite(score)) return;
    if (score <= 10) score *= 10;
    score = Math.max(0, Math.min(100, Math.round(score * 10) / 10));
    seen.add(photo.id);
    out.push({ id: String(photo.id), name: photo.name || '', score, reason: String(raw.reason || raw.comment || raw.why || '').slice(0, 240) });
  });
  out.sort((a, b) => b.score - a.score);
  return out;
}

function aiSafeHistory(stream) {
  try {
    if (stream && Array.isArray(stream.history)) return stream.history;
  } catch (_) { /* ignore */ }
  return null;
}

function aiExtractFinalText(stream, accumulated) {
  try {
    if (stream && typeof stream.finalOutput === 'string' && stream.finalOutput.trim()) return stream.finalOutput.trim();
  } catch (_) { /* ignore */ }
  return String(accumulated || '').trim();
}

function registerAiHarness(options) {
  const ipcMain = options.ipcMain;
  const getWindow = options.getWindow || (() => null);
  const runs = new Map();
  let tracingConfigured = false;

  function send(run, event) {
    try {
      if (!run || !run.win || run.win.isDestroyed()) return;
      run.win.webContents.send('ai:event', Object.assign({ runId: run.id }, event));
    } catch (_) { /* window went away */ }
  }

  function abortRun(run) {
    if (!run || run.aborted) return;
    run.aborted = true;
    try { run.controller.abort(); } catch (_) { /* ignore */ }
    for (const p of Array.from(run.pendingTools.values())) { try { p.cancel(); } catch (_) { /* ignore */ } }
    for (const p of Array.from(run.pendingApprovals.values())) { try { p.cancel(); } catch (_) { /* ignore */ } }
  }

  function waitForToolResult(run, callId) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        run.pendingTools.delete(callId);
        resolve(result);
      };
      const timer = setTimeout(() => finish({ ok: false, error: '工具执行超时（' + Math.round(AI_TOOL_TIMEOUT_MS / 1000) + ' 秒）。' }), AI_TOOL_TIMEOUT_MS);
      run.pendingTools.set(callId, {
        resolve: finish,
        cancel: () => finish({ ok: false, error: '用户已取消。' })
      });
    });
  }

  function waitForApproval(run, approvalId) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        run.pendingApprovals.delete(approvalId);
        try { run.controller.signal.removeEventListener('abort', onAbort); } catch (_) { /* ignore */ }
        resolve(value);
      };
      const onAbort = () => finish(null);
      run.pendingApprovals.set(approvalId, { resolve: finish, cancel: onAbort });
      try { run.controller.signal.addEventListener('abort', onAbort, { once: true }); } catch (_) { /* ignore */ }
    });
  }

  function buildTools(sdk, run, defs, approvalTools) {
    const tools = [];
    for (const def of Array.isArray(defs) ? defs : []) {
      const name = String((def && def.name) || '').trim();
      if (!name) continue;
      const parameters = def.parameters && typeof def.parameters === 'object' ? def.parameters : { type: 'object', properties: {} };
      const spec = {
        name,
        description: String(def.description || ''),
        parameters,
        strict: false,
        execute: async (args, _context, details) => {
          const callId = (details && details.toolCall && details.toolCall.callId) || ('call_' + (++run.seq));
          if (run.aborted || run.controller.signal.aborted) {
            return JSON.stringify({ ok: false, error: '用户已取消。' });
          }
          run.toolCalls += 1;
          if (run.toolCalls > run.maxToolCalls) {
            run.toolLimitHit = true;
            send(run, { type: 'tool-limit', limit: run.maxToolCalls });
            return JSON.stringify({ ok: false, error: '已跳过 — 本条消息的 ' + run.maxToolCalls + ' 次工具调用上限已到。' });
          }
          const safeArgs = args && typeof args === 'object' ? args : {};
          send(run, { type: 'tool-call', callId, name, args: safeArgs });
          const result = await waitForToolResult(run, callId);
          send(run, { type: 'tool-result', callId, name, args: safeArgs, result });
          return JSON.stringify(result);
        }
      };
      if (approvalTools.has(name)) spec.needsApproval = true;
      tools.push(sdk.tool(spec));
    }
    return tools;
  }

  async function consumeStream(stream, run, maxTurns) {
    let text = '';
    let lastTurn = 0;
    try {
      for await (const ev of stream) {
        if (run.aborted || run.controller.signal.aborted) break;
        if (ev && ev.type === 'raw_model_stream_event') {
          const d = ev.data;
          if (d && d.type === 'output_text_delta' && typeof d.delta === 'string' && d.delta) {
            text += d.delta;
            send(run, { type: 'text-delta', delta: d.delta });
          }
        }
        const turn = Number(stream.currentTurn) || 0;
        if (turn && turn !== lastTurn) {
          lastTurn = turn;
          send(run, { type: 'step', turn, maxTurns });
        }
      }
      await stream.completed;
    } catch (err) {
      if (run.aborted || run.controller.signal.aborted || (err && (err.name === 'APIUserAbortError' || err.name === 'AbortError'))) {
        run.aborted = true;
        return { text, aborted: true };
      }
      throw err;
    }
    return { text, aborted: false };
  }

  function safeApprovalItems(stream) {
    try { return Array.isArray(stream.interruptions) ? stream.interruptions.slice() : []; } catch (_) { return []; }
  }

  ipcMain.handle('ai:config', async () => {
    const cfg = aiResolveConfig();
    return { baseUrl: cfg.baseUrl, defaultModel: cfg.defaultModel, host: aiHostOf(cfg.baseUrl) };
  });

  ipcMain.handle('ai:list-models', async () => {
    const cfg = aiResolveConfig();
    const host = aiHostOf(cfg.baseUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AI_MODELS_TIMEOUT_MS);
    try {
      const res = await fetch(cfg.baseUrl + '/models', {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + cfg.key, Accept: 'application/json' },
        signal: controller.signal
      });
      if (!res.ok) {
        let detail = '';
        try { const j = await res.json(); detail = (j && j.error && (j.error.message || j.error)) || ''; } catch (_) { /* not JSON */ }
        return { ok: false, status: res.status, error: 'Magpie 返回 HTTP ' + res.status + (detail ? '：' + String(detail).slice(0, 200) : '') };
      }
      const json = await res.json();
      const list = Array.isArray(json) ? json : (json && Array.isArray(json.data) ? json.data : []);
      const models = list.map(aiNormalizeModel).filter((m) => m.id);
      return { ok: true, models, baseUrl: cfg.baseUrl, host };
    } catch (err) {
      if (controller.signal.aborted) {
        return { ok: false, timeout: true, error: 'Magpie 网关响应超时（' + host + '，' + (AI_MODELS_TIMEOUT_MS / 1000) + 's）— 请确认 magpie gateway 在跑' };
      }
      return aiErrorFromException(err, cfg, AI_MODELS_TIMEOUT_MS);
    } finally {
      clearTimeout(timer);
    }
  });

  ipcMain.handle('ai:run', async (event, payload) => {
    const cfg = aiResolveConfig();
    const p = payload && typeof payload === 'object' ? payload : {};
    const runId = String(p.runId || ('run_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)));
    if (runs.has(runId)) return { ok: false, error: '该运行已在进行中。' };
    if (!Array.isArray(p.input) || !p.input.length) return { ok: false, error: 'ai:run 需要非空的 input 数组。' };
    const model = String(p.model || cfg.defaultModel);
    const maxTurns = aiInt(p.maxTurns, AI_DEFAULT_MAX_TURNS, 1, 60);
    const maxToolCalls = aiInt(p.maxToolCalls, AI_DEFAULT_MAX_TOOL_CALLS, 1, 200);
    const approvalTools = new Set(Array.isArray(p.approvalTools) ? p.approvalTools.map(String) : []);
    const modelSettings = aiAgentModelSettings(p.reasoning);
    const win = (options.windowFromEvent && options.windowFromEvent(event)) || getWindow();
    const run = {
      id: runId, win, controller: new AbortController(), aborted: false,
      pendingTools: new Map(), pendingApprovals: new Map(),
      toolCalls: 0, maxToolCalls, seq: 0, toolLimitHit: false, startedAt: Date.now()
    };
    runs.set(runId, run);

    let stream = null;
    let accumulated = '';
    let stopReason = 'done';
    let errorText = null;
    let note = '';
    try {
      const sdk = await loadAgentsSdk();
      if (!tracingConfigured) {
        try { if (typeof sdk.setTracingDisabled === 'function') sdk.setTracingDisabled(true); } catch (_) { /* ignore */ }
        tracingConfigured = true;
      }
      const provider = new sdk.OpenAIProvider({ apiKey: cfg.key, baseURL: cfg.baseUrl, useResponses: false });
      const runner = new sdk.Runner({ modelProvider: provider, tracingDisabled: true });
      const tools = buildTools(sdk, run, p.tools, approvalTools);
      const agentOptions = {
        name: 'PhotoStudio AI',
        instructions: String(p.systemPrompt || 'You are the AI editor inside PhotoStudio.'),
        model,
        tools
      };
      if (modelSettings) agentOptions.modelSettings = modelSettings;
      const agent = new sdk.Agent(agentOptions);
      stream = await runner.run(agent, p.input, { stream: true, maxTurns, signal: run.controller.signal });
      let consumed = await consumeStream(stream, run, maxTurns);
      accumulated += consumed.text;
      while (!run.aborted && !run.controller.signal.aborted) {
        const interruptions = safeApprovalItems(stream);
        if (!interruptions.length) break;
        for (const it of interruptions) {
          if (run.aborted || run.controller.signal.aborted) break;
          const raw = (it && it.rawItem) || {};
          const callId = raw.callId || ('approval_' + (++run.seq));
          const approvalId = callId;
          const args = aiParseArgs(raw.arguments);
          send(run, { type: 'approval-request', approvalId, callId, name: String(raw.name || 'tool'), args });
          const decision = await waitForApproval(run, approvalId);
          if (decision == null || run.aborted || run.controller.signal.aborted) { run.aborted = true; break; }
          try {
            if (decision) stream.state.approve(it);
            else stream.state.reject(it, { message: '用户拒绝了这个操作。除非用户要求，否则不要重复。' });
          } catch (err) {
            send(run, { type: 'approval-error', approvalId, error: String(err && err.message || err) });
            throw err;
          }
          send(run, { type: 'approval-resolved', approvalId, callId, approved: Boolean(decision) });
        }
        if (run.aborted || run.controller.signal.aborted) break;
        stream = await runner.run(agent, stream.state, { stream: true, maxTurns, signal: run.controller.signal });
        consumed = await consumeStream(stream, run, maxTurns);
        accumulated += consumed.text;
      }
      if (run.aborted || run.controller.signal.aborted) stopReason = 'aborted';
      if (run.toolLimitHit) note = '已停止：达到 ' + maxToolCalls + ' 次工具调用上限。';
    } catch (err) {
      const nm = String(err && err.name || '');
      if (run.aborted || run.controller.signal.aborted || nm === 'APIUserAbortError' || nm === 'AbortError') {
        stopReason = 'aborted';
      } else if (nm === 'MaxTurnsExceededError' || /max.?turns/i.test(String(err && err.message || ''))) {
        stopReason = 'max-turns';
        note = '已达到步数预算（' + maxTurns + ' 步）。发送“继续”即可接着做。';
      } else {
        stopReason = 'error';
        errorText = aiHumanError(err, cfg);
      }
    } finally {
      for (const p of Array.from(run.pendingTools.values())) { try { p.cancel(); } catch (_) { /* ignore */ } }
      for (const p of Array.from(run.pendingApprovals.values())) { try { p.cancel(); } catch (_) { /* ignore */ } }
      runs.delete(runId);
    }

    const history = aiSafeHistory(stream);
    const finalText = aiExtractFinalText(stream, accumulated);
    return {
      ok: stopReason !== 'error',
      aborted: stopReason === 'aborted',
      stopReason,
      error: errorText || undefined,
      note: note || undefined,
      history: history || p.input,
      finalText,
      toolCalls: run.toolCalls,
      maxTurns,
      reasoning: modelSettings ? modelSettings.reasoning.effort : undefined
    };
  });

  ipcMain.handle('ai:abort', async (_event, payload) => {
    const runId = typeof payload === 'string' ? payload : (payload && payload.runId ? String(payload.runId) : '');
    const run = runId ? runs.get(runId) : null;
    if (!run) return { ok: true, aborted: false, runId };
    abortRun(run);
    return { ok: true, aborted: true, runId };
  });

  ipcMain.handle('ai:approve', async (_event, payload) => {
    const p = payload && typeof payload === 'object' ? payload : {};
    const run = runs.get(String(p.runId || ''));
    const waiter = run && run.pendingApprovals.get(String(p.approvalId || ''));
    if (!waiter) return { ok: false, error: '找不到审批请求（可能已过期）。' };
    waiter.resolve(Boolean(p.approved));
    return { ok: true };
  });

  ipcMain.handle('ai:tool-result', async (_event, payload) => {
    const p = payload && typeof payload === 'object' ? payload : {};
    const run = runs.get(String(p.runId || ''));
    const waiter = run && run.pendingTools.get(String(p.callId || ''));
    if (!waiter) return { ok: false, error: '找不到工具请求（可能已过期）。' };
    waiter.resolve(p.result);
    return { ok: true };
  });

  ipcMain.handle('ai:summarize', async (_event, payload) => {
    const cfg = aiResolveConfig();
    const p = payload && typeof payload === 'object' ? payload : {};
    const text = String(p.text || '');
    if (!text.trim()) return { ok: false, error: '没有可总结的内容。' };
    const model = String(p.model || cfg.defaultModel);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AI_SUMMARIZE_TIMEOUT_MS);
    try {
      const res = await fetch(cfg.baseUrl + '/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + cfg.key, 'Content-Type': 'application/json', Accept: 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: aiInt(p.maxTokens, 900, 64, 2000),
          messages: [
            { role: 'system', content: 'You are compacting the conversation history of PhotoStudio, a local image editor. Summarize the older conversation for the same AI editor so it can continue working without the full transcript. Keep: the user’s goals and preferences, what edits were made (layer names, adjustments and exact numbers), what remains open or was denied, and the current document state. Do not invent actions. Reply in the user’s language. Be concise — one short paragraph or a few bullets, at most 300 words.' },
            { role: 'user', content: text }
          ]
        })
      });
      const raw = await res.text();
      let json = null;
      try { json = raw ? JSON.parse(raw) : null; } catch (_) { json = null; }
      if (!res.ok) {
        const detail = json && json.error ? (typeof json.error === 'string' ? json.error : json.error.message || JSON.stringify(json.error)) : raw;
        return { ok: false, status: res.status, error: 'Magpie 返回 HTTP ' + res.status + (detail ? '：' + String(detail).slice(0, 300) : '') };
      }
      const choice = json && Array.isArray(json.choices) ? json.choices[0] : null;
      let content = choice && choice.message ? choice.message.content : '';
      if (Array.isArray(content)) content = content.map((c) => (typeof c === 'string' ? c : (c && (c.text || c.content)) || '')).join('');
      const summary = String(content || '').trim();
      if (!summary) return { ok: false, error: '摘要模型返回了空摘要。' };
      return { ok: true, summary };
    } catch (err) {
      if (controller.signal.aborted) return { ok: false, timeout: true, error: 'Magpie 摘要请求超时（' + aiHostOf(cfg.baseUrl) + '）' };
      return aiErrorFromException(err, cfg, AI_SUMMARIZE_TIMEOUT_MS);
    } finally {
      clearTimeout(timer);
    }
  });

  ipcMain.handle('ai:rank-photos', async (_event, payload) => {
    const cfg = aiResolveConfig();
    const p = payload && typeof payload === 'object' ? payload : {};
    const photos = (Array.isArray(p.photos) ? p.photos : [])
      .filter((x) => x && x.id != null && typeof x.dataUrl === 'string' && /^data:image\//i.test(x.dataUrl))
      .slice(0, AI_RANK_MAX_PHOTOS)
      .map((x, i) => ({ id: String(x.id), name: String(x.name || ('照片 ' + (i + 1))).slice(0, 120), dataUrl: x.dataUrl }));
    if (photos.length < 2) return { ok: false, error: 'AI 精排至少需要 2 张有效照片。' };
    const model = String(p.model || cfg.defaultModel);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AI_RANK_TIMEOUT_MS);
    try {
      const content = [
        { type: 'text', text: '你是摄影选片师。下面是同一组连拍/同场景照片，每张都带一个 id 和缩略图。请综合清晰度（对焦/运动模糊）、曝光、构图、表情/姿态、主体完整性，选出最适合保留的一张并给每张打分。只输出 JSON：{"ranking":[{"id":"照片 id","score":0-100,"reason":"中文，不超过40字"}]}。score 必须体现相对优劣（最佳接近 90-100，最差明显更低），reason 写具体原因（例如“面部清晰、曝光准确”“轻微运动模糊”“背景过曝”）。' },
        ...photos.flatMap((ph) => ([
          { type: 'text', text: '照片 id=' + ph.id + '，文件名=' + ph.name },
          { type: 'image_url', image_url: { url: ph.dataUrl } }
        ]))
      ];
      const res = await fetch(cfg.baseUrl + '/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + cfg.key, 'Content-Type': 'application/json', Accept: 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: aiInt(p.maxTokens, 1600, 200, 4000),
          messages: [
            { role: 'system', content: 'You are a careful photo editor ranking a burst of photos. Reply with strict JSON only — no markdown and no prose outside the JSON.' },
            { role: 'user', content }
          ]
        })
      });
      const raw = await res.text();
      let json = null;
      try { json = raw ? JSON.parse(raw) : null; } catch (_) { json = null; }
      if (!res.ok) {
        const detail = json && json.error ? (typeof json.error === 'string' ? json.error : json.error.message || JSON.stringify(json.error)) : raw;
        return { ok: false, status: res.status, error: 'Magpie 返回 HTTP ' + res.status + (detail ? '：' + String(detail).slice(0, 300) : '') };
      }
      const choice = json && Array.isArray(json.choices) ? json.choices[0] : null;
      let contentText = choice && choice.message ? choice.message.content : '';
      if (Array.isArray(contentText)) contentText = contentText.map((c) => (typeof c === 'string' ? c : (c && (c.text || c.content)) || '')).join('');
      const ranking = aiParseRanking(String(contentText || ''), photos);
      if (!ranking.length) return { ok: false, error: 'AI 没有返回可解析的排名（模型可能不支持图片或输出格式异常）。' };
      return { ok: true, ranking, model, count: ranking.length };
    } catch (err) {
      if (controller.signal.aborted) return { ok: false, timeout: true, error: 'Magpie 精排请求超时（' + aiHostOf(cfg.baseUrl) + '，' + Math.round(AI_RANK_TIMEOUT_MS / 1000) + 's）' };
      return aiErrorFromException(err, cfg, AI_RANK_TIMEOUT_MS);
    } finally {
      clearTimeout(timer);
    }
  });

  return {
    abortAll() {
      for (const run of Array.from(runs.values())) abortRun(run);
    }
  };
}

module.exports = { registerAiHarness, aiResolveConfig, aiParseRanking, aiNormalizeModel, aiNormalizeReasoningEffort, aiNormalizeReasoningLevels, aiAgentModelSettings };
