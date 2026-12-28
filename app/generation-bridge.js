/* PhotoStudio — generation backend bridge (Node main-process, CommonJS).
 *
 * Bridges ComfyUI, Ollama, LM Studio and OpenAI-compatible image endpoints
 * without embedding a node graph engine or storing credentials. Requests are
 * explicit about whether data stays on the local machine.
 */
'use strict';

const crypto = require('node:crypto');

const PROVIDERS = Object.freeze({
  comfyui: {
    id: 'comfyui',
    label: 'ComfyUI',
    defaultBaseUrl: 'http://127.0.0.1:8188',
    probePath: '/system_stats',
    licenseHint: 'ComfyUI 为 GPL-3.0；具体模型许可证以 workflow 中加载的模型为准',
    docs: 'https://docs.comfy.org/development/comfyui-server/comms_routes'
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama',
    defaultBaseUrl: 'http://127.0.0.1:11434',
    probePath: '/api/tags',
    licenseHint: 'Ollama 本身为 MIT；模型许可证随模型（如 Llama、Qwen）变化',
    docs: 'https://github.com/ollama/ollama/blob/main/docs/api.md'
  },
  lmstudio: {
    id: 'lmstudio',
    label: 'LM Studio',
    defaultBaseUrl: 'http://127.0.0.1:1234/v1',
    probePath: '/models',
    licenseHint: 'LM Studio 客户端与模型各有许可；仅使用已获授权的本地模型',
    docs: 'https://lmstudio.ai/docs/api'
  },
  'openai-compatible': {
    id: 'openai-compatible',
    label: 'OpenAI-compatible endpoint',
    defaultBaseUrl: null,
    probePath: '/models',
    licenseHint: '端点与模型由用户配置；请自行核对服务条款、数据路径和模型许可证',
    docs: 'https://platform.openai.com/docs/api-reference'
  }
});

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);

function normalizeProvider(value) {
  const id = String(value == null ? '' : value).trim().toLowerCase();
  const aliases = {
    'openai': 'openai-compatible',
    'openai_compatible': 'openai-compatible',
    'lm-studio': 'lmstudio',
    'comfy': 'comfyui'
  };
  const normalized = aliases[id] || id;
  if (!PROVIDERS[normalized]) throw new Error('未知生成后端：' + value + '（支持 comfyui、ollama、lmstudio、openai-compatible）。');
  return PROVIDERS[normalized];
}

function isPrivateIPv4(host) {
  const parts = host.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  if (parts[0] === 10) return true;
  if (parts[0] === 127) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  return false;
}

function isLocalHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (LOOPBACK_HOSTS.has(host) || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host.includes(':')) {
    return host === '::1' || /^f[cd][0-9a-f]{2}:/i.test(host) || host.startsWith('fe80:');
  }
  return isPrivateIPv4(host);
}

function normalizeBaseUrl(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) throw new Error('缺少 baseUrl。');
  let url;
  try { url = new URL(raw); } catch (_) { throw new Error('baseUrl 不是有效 URL：' + raw); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('baseUrl 只允许 http 或 https。');
  if (url.username || url.password) throw new Error('baseUrl 不应包含用户名或密码；请通过独立的 headers 传递令牌。');
  if (url.search || url.hash) throw new Error('baseUrl 不应包含 query 或 fragment。');
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/+$/, '');
}

function joinApiUrl(baseUrl, suffix) {
  const base = normalizeBaseUrl(baseUrl);
  const cleanSuffix = String(suffix || '').startsWith('/') ? String(suffix) : '/' + String(suffix || '');
  const parsed = new URL(base);
  if (cleanSuffix.startsWith('/v1/') && parsed.pathname.endsWith('/v1')) {
    return base + cleanSuffix.slice(3);
  }
  return base + cleanSuffix;
}

function providerContext(providerValue, options = {}) {
  const provider = normalizeProvider(providerValue);
  const baseUrl = normalizeBaseUrl(options.baseUrl || provider.defaultBaseUrl || '');
  const url = new URL(baseUrl);
  const local = isLocalHostname(url.hostname);
  return {
    provider: provider.id,
    label: provider.label,
    baseUrl,
    host: url.hostname,
    local,
    dataPath: local ? '本机（' + url.host + '）' : '网络端点（' + url.host + '）',
    privacyNotice: local
      ? '请求发往本机/局域网端点；PhotoStudio 不另行上传图片。'
      : '请求会离开本机并发送到该网络端点；请确认服务条款与数据合规。',
    licenseHint: provider.licenseHint,
    docs: provider.docs
  };
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timeoutMs = Math.max(500, Number(options.timeoutMs || 5000));
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.body,
      signal: controller.signal
    });
    const text = await response.text();
    let json = null;
    if (text) {
      try { json = JSON.parse(text); } catch (_) { json = null; }
    }
    return { ok: response.ok, status: response.status, json, text: text.slice(0, 20000) };
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('请求超时（' + timeoutMs + ' ms）。');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBinary(url, options = {}) {
  const controller = new AbortController();
  const timeoutMs = Math.max(500, Number(options.timeoutMs || 120000));
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const maxBytes = Math.max(1, Number(options.maxBytes || 100 * 1024 * 1024));
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: options.headers || {},
      signal: controller.signal
    });
    if (!response.ok) throw new Error('图片下载失败：HTTP ' + response.status);
    const mime = String(response.headers.get('content-type') || 'image/png').split(';')[0].trim();
    if (!mime.startsWith('image/')) throw new Error('生成结果不是图片内容：' + mime);
    const length = Number(response.headers.get('content-length') || 0);
    if (length > maxBytes) throw new Error('生成结果超过大小上限：' + length + ' bytes');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) throw new Error('生成结果超过大小上限：' + buffer.length + ' bytes');
    return { buffer, mime, bytes: buffer.length };
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('图片下载超时（' + timeoutMs + ' ms）。');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function imageDataUrl(value, fallbackMime = 'image/png') {
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim();
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(text)) return text;
  if (/^https?:\/\//i.test(text)) return null;
  return 'data:' + fallbackMime + ';base64,' + text;
}

function artifactFromDataUrl(dataUrl, provider, source) {
  const match = dataUrl.match(/^data:([^;,]+);base64,(.*)$/s);
  if (!match) return null;
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length) return null;
  return {
    dataUrl,
    mime: match[1],
    bytes: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    provider,
    source
  };
}

function collectInlineArtifacts(provider, payload) {
  const artifacts = [];
  const add = (value, source, mime) => {
    const dataUrl = imageDataUrl(value, mime || 'image/png');
    if (!dataUrl) return false;
    const artifact = artifactFromDataUrl(dataUrl, provider, source);
    if (artifact) artifacts.push(artifact);
    return Boolean(artifact);
  };
  const data = payload && Array.isArray(payload.data) ? payload.data : [];
  for (const item of data) {
    if (typeof item === 'string') add(item, 'response.data');
    else if (item && typeof item === 'object') {
      if (!add(item.b64_json || item.base64 || item.image, 'response.data.b64_json', item.mimeType || 'image/png')) {
        if (item.url) artifacts.push({ url: String(item.url), provider, source: 'response.data.url', mime: null, bytes: null });
      }
    }
  }
  for (const key of ['images', 'image']) {
    const value = payload && payload[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string') add(item, 'response.' + key);
        else if (item && typeof item === 'object') add(item.b64_json || item.base64 || item.image, 'response.' + key, item.mimeType || 'image/png');
      }
    } else if (typeof value === 'string') add(value, 'response.' + key);
  }
  return artifacts;
}

async function materializeUrlArtifact(artifact, options = {}) {
  const target = new URL(artifact.url);
  const base = options.baseUrl ? new URL(options.baseUrl) : null;
  const headers = base && target.origin === base.origin ? authHeaders(options) : { Accept: 'image/*' };
  const fetched = await fetchBinary(target.toString(), {
    headers,
    timeoutMs: options.timeoutMs,
    maxBytes: options.maxBytes
  });
  const dataUrl = 'data:' + fetched.mime + ';base64,' + fetched.buffer.toString('base64');
  return {
    dataUrl,
    mime: fetched.mime,
    bytes: fetched.bytes,
    sha256: crypto.createHash('sha256').update(fetched.buffer).digest('hex'),
    provider: artifact.provider,
    source: artifact.source
  };
}

async function materializeArtifacts(provider, payload, options = {}) {
  const inline = collectInlineArtifacts(provider, payload);
  const out = [];
  for (const artifact of inline) {
    if (artifact.dataUrl) out.push(artifact);
    else if (artifact.url) out.push(await materializeUrlArtifact(artifact, options));
  }
  return out;
}

function authHeaders(options = {}) {
  const headers = { Accept: 'application/json' };
  if (options.apiKey) headers.Authorization = 'Bearer ' + String(options.apiKey);
  if (options.headers && typeof options.headers === 'object') {
    for (const [key, value] of Object.entries(options.headers)) {
      if (!key || value == null) continue;
      if (/^(authorization|cookie|set-cookie)$/i.test(key)) continue;
      headers[key] = String(value);
    }
  }
  return headers;
}

function modelIdsFromPayload(provider, json) {
  if (!json || typeof json !== 'object') return [];
  if (provider === 'ollama') {
    const list = Array.isArray(json.models) ? json.models : [];
    return list.map((item) => item && (item.name || item.model)).filter(Boolean).map(String);
  }
  const list = Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : [];
  return list.map((item) => {
    if (typeof item === 'string') return item;
    return item && (item.id || item.name || item.model);
  }).filter(Boolean).map(String);
}

async function probeProvider(providerValue, options = {}) {
  const provider = normalizeProvider(providerValue);
  const context = providerContext(provider.id, options);
  const basePath = new URL(context.baseUrl).pathname.replace(/\/+$/, '');
  const probePath = provider.id === 'openai-compatible' && !basePath.endsWith('/v1')
    ? '/v1/models'
    : provider.probePath;
  const probeUrl = joinApiUrl(context.baseUrl, probePath);
  try {
    const response = await fetchJson(probeUrl, {
      timeoutMs: options.timeoutMs,
      headers: authHeaders(options)
    });
    const models = modelIdsFromPayload(provider.id, response.json);
    const extra = provider.id === 'comfyui' && response.json ? {
      system: response.json.system || null,
      devices: Array.isArray(response.json.devices) ? response.json.devices : []
    } : {};
    return {
      ok: response.ok,
      provider: provider.id,
      label: provider.label,
      endpoint: probeUrl,
      status: response.status,
      available: response.ok,
      models,
      modelCount: models.length,
      ...extra,
      safety: {
        local: context.local,
        dataPath: context.dataPath,
        privacyNotice: context.privacyNotice,
        licenseHint: context.licenseHint,
        credentialsIncludedInResult: false
      }
    };
  } catch (err) {
    return {
      ok: false,
      provider: provider.id,
      label: provider.label,
      endpoint: probeUrl,
      available: false,
      models: [],
      modelCount: 0,
      error: err && err.message ? err.message : String(err),
      safety: {
        local: context.local,
        dataPath: context.dataPath,
        privacyNotice: context.privacyNotice,
        licenseHint: context.licenseHint,
        credentialsIncludedInResult: false
      }
    };
  }
}

function readInteger(value, name, min, max, fallback) {
  if (value == null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(name + ' 必须是 ' + min + '..' + max + ' 的整数。');
  }
  return number;
}

function substituteTemplate(value, vars) {
  if (typeof value === 'string') {
    return value.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
      return Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match;
    });
  }
  if (Array.isArray(value)) return value.map((item) => substituteTemplate(item, vars));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = substituteTemplate(item, vars);
    return out;
  }
  return value;
}

function cloneJson(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function buildGenerationRequest(providerValue, request = {}, options = {}) {
  const provider = normalizeProvider(providerValue);
  const context = providerContext(provider.id, options);
  const prompt = String(request.prompt == null ? '' : request.prompt).trim();
  if (!prompt) throw new Error('缺少 prompt。');
  if (prompt.length > 20000) throw new Error('prompt 超过 20000 字符上限。');
  const model = String(request.model == null ? '' : request.model).trim();
  if (!model && provider.id !== 'comfyui') throw new Error(provider.label + ' 请求需要 model。');
  const width = readInteger(request.width, 'width', 1, 8192, 1024);
  const height = readInteger(request.height, 'height', 1, 8192, 1024);
  const steps = readInteger(request.steps, 'steps', 1, 300, 20);
  const seed = request.seed == null || request.seed === ''
    ? crypto.randomInt(0, 2147483647)
    : readInteger(request.seed, 'seed', 0, 4294967295, 0);
  const image = request.image == null ? '' : String(request.image);
  const headers = { ...authHeaders(options), 'Content-Type': 'application/json' };
  const safety = {
    local: context.local,
    dataPath: context.dataPath,
    privacyNotice: context.privacyNotice,
    licenseHint: context.licenseHint,
    modelLicense: model ? '请核对模型“' + model + '”的许可证与用途限制。' : '请在 ComfyUI workflow 内核对模型许可证。',
    promptMayContainPrivateData: true
  };

  if (provider.id === 'comfyui') {
    if (!request.workflow || typeof request.workflow !== 'object' || Array.isArray(request.workflow)) {
      throw new Error('ComfyUI 请求需要 workflow 对象（可含 {{prompt}} / {{seed}} / {{width}} / {{height}} / {{image}} 占位符）。');
    }
    const vars = { prompt, model, seed, width, height, image };
    const workflow = substituteTemplate(cloneJson(request.workflow), vars);
    return {
      provider: provider.id,
      url: joinApiUrl(context.baseUrl, '/prompt'),
      method: 'POST',
      headers,
      body: {
        prompt: workflow,
        client_id: request.clientId || crypto.randomUUID()
      },
      safety,
      requestSummary: { width, height, steps, seed, model: model || null, hasImage: Boolean(image) }
    };
  }

  if (provider.id === 'ollama') {
    const body = {
      model,
      prompt,
      stream: false,
      options: { seed, num_predict: steps }
    };
    if (image) body.images = [image];
    if (width) body.options.width = width;
    if (height) body.options.height = height;
    return {
      provider: provider.id,
      url: joinApiUrl(context.baseUrl, '/api/generate'),
      method: 'POST',
      headers,
      body,
      safety,
      requestSummary: { width, height, steps, seed, model, hasImage: Boolean(image) }
    };
  }

  const endpoint = joinApiUrl(context.baseUrl, '/v1/images/generations');
  const body = {
    model,
    prompt,
    n: 1,
    size: width + 'x' + height,
    response_format: 'b64_json',
    seed,
    steps
  };
  if (image) body.image = image;
  return {
    provider: provider.id,
    url: endpoint,
    method: 'POST',
    headers,
    body,
    safety,
    warnings: image
      ? ['OpenAI-compatible 图像编辑请求格式因服务端而异；若端点不接受 image 字段，请改用其原生 edit 接口。']
      : [],
    requestSummary: { width, height, steps, seed, model, hasImage: Boolean(image) }
  };
}

async function submitGeneration(providerValue, request = {}, options = {}) {
  const built = buildGenerationRequest(providerValue, request, options);
  const response = await fetchJson(built.url, {
    method: built.method,
    headers: built.headers,
    body: JSON.stringify(built.body),
    timeoutMs: options.timeoutMs || 120000
  });
  if (!response.ok) {
    return {
      ok: false,
      provider: built.provider,
      status: response.status,
      error: response.text.slice(0, 1000) || '生成后端返回 HTTP ' + response.status,
      safety: built.safety,
      requestSummary: built.requestSummary
    };
  }
  let result = response.json;
  let artifacts = [];
  if (built.provider === 'comfyui') {
    const promptId = result && result.prompt_id;
    if (!promptId) {
      return {
        ok: false,
        provider: built.provider,
        status: response.status,
        error: 'ComfyUI 响应缺少 prompt_id，无法取得生成结果。',
        result,
        safety: built.safety,
        requestSummary: built.requestSummary
      };
    }
    const baseUrl = new URL(built.url).origin;
    const deadline = Date.now() + Math.max(1000, Number(options.pollTimeoutMs || options.timeoutMs || 120000));
    const interval = Math.max(50, Number(options.pollIntervalMs || 500));
    let history = null;
    while (Date.now() < deadline) {
      const polled = await fetchJson(baseUrl + '/history/' + encodeURIComponent(promptId), {
        timeoutMs: Math.min(30000, Math.max(500, deadline - Date.now())),
        headers: authHeaders(options)
      });
      const entry = polled.json && polled.json[promptId];
      if (entry && entry.outputs && Object.keys(entry.outputs).length) {
        history = entry;
        break;
      }
      if (entry && entry.status && entry.status.status_str === 'error') {
        return {
          ok: false,
          provider: built.provider,
          status: response.status,
          error: 'ComfyUI 生成失败：' + JSON.stringify(entry.status).slice(0, 1000),
          result,
          safety: built.safety,
          requestSummary: built.requestSummary
        };
      }
      await new Promise((resolve) => setTimeout(resolve, interval));
    }
    if (!history) {
      return {
        ok: false,
        provider: built.provider,
        status: response.status,
        error: '等待 ComfyUI 生成结果超时。',
        result,
        safety: built.safety,
        requestSummary: built.requestSummary
      };
    }
    result = { prompt_id: promptId, history };
    for (const output of Object.values(history.outputs || {})) {
      for (const image of (output && Array.isArray(output.images) ? output.images : [])) {
        if (!image || !image.filename) continue;
        const view = new URL('/view', baseUrl);
        view.searchParams.set('filename', image.filename);
        if (image.subfolder) view.searchParams.set('subfolder', image.subfolder);
        view.searchParams.set('type', image.type || 'output');
        artifacts.push(await materializeUrlArtifact({
          url: view.toString(), provider: built.provider, source: 'comfyui.history.outputs'
        }, { baseUrl, ...options }));
      }
    }
  } else {
    artifacts = await materializeArtifacts(built.provider, result, {
      baseUrl: new URL(built.url).origin,
      ...options
    });
  }
  return {
    ok: true,
    provider: built.provider,
    status: response.status,
    result,
    artifacts,
    imageDataUrl: artifacts[0] ? artifacts[0].dataUrl : null,
    safety: built.safety,
    requestSummary: built.requestSummary
  };
}

function generationBridgeGuidance() {
  return {
    summary: 'PhotoStudio 只做生成后端桥接与能力探测，不自建节点图或模型运行时。',
    providers: Object.values(PROVIDERS).map((provider) => ({
      id: provider.id,
      label: provider.label,
      defaultBaseUrl: provider.defaultBaseUrl,
      probePath: provider.probePath,
      licenseHint: provider.licenseHint,
      docs: provider.docs
    })),
    safety: [
      '端点与模型由用户显式配置；不在日志或返回值中回显 API key',
      '默认端点均为 loopback；远程端点会明确提示数据离开本机',
      '生成结果应作为新图层/候选保留，不覆盖原图',
      '模型许可证和商业使用限制由用户核对'
    ]
  };
}

module.exports = {
  PROVIDERS,
  normalizeProvider,
  normalizeBaseUrl,
  isLocalHostname,
  providerContext,
  probeProvider,
  buildGenerationRequest,
  submitGeneration,
  collectInlineArtifacts,
  materializeArtifacts,
  generationBridgeGuidance
};
