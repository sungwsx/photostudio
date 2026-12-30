/* PhotoStudio — workflow pack, safe conditions, brand profiles and skill packs. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PhotoStudioWorkflowPack = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '2.0.0';
  const SCHEMA_VERSION = 2;
  const TOOL_RE = /^[a-z][a-z0-9_]*$/;
  const ON_FAIL = new Set(['rollback', 'stop', 'continue']);
  const CONTROL_PLANE_TOOLS = new Set([
    'photo_set_permission_mode',
    'photo_approve_action',
    'photo_task_pause',
    'photo_task_resume',
    'photo_task_cancel',
    'photo_task_retry'
  ]);

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function canonicalToolName(tool) {
    const value = String(tool == null ? '' : tool);
    return value.startsWith('photo_') ? value : 'photo_' + value;
  }

  function isControlPlaneTool(tool) {
    return CONTROL_PLANE_TOOLS.has(canonicalToolName(tool));
  }

  function clamp(value, min, max) {
    const n = Number(value);
    if (!Number.isFinite(n)) return min;
    return Math.max(min, Math.min(max, n));
  }

  function round(value, digits) {
    const scale = Math.pow(10, digits == null ? 1 : digits);
    return Math.round(Number(value || 0) * scale) / scale;
  }

  function normalizePermissions(input) {
    const src = isObject(input) ? input : {};
    const rawMaxFiles = src.maxFiles;
    const maxFiles = rawMaxFiles == null || rawMaxFiles === ''
      ? null
      : (Number.isFinite(Number(rawMaxFiles)) ? Math.max(1, Math.floor(Number(rawMaxFiles))) : null);
    return {
      network: src.network === true,
      overwrite: src.overwrite === true,
      writeOutsideOutput: src.writeOutsideOutput === true,
      allowedTools: Array.isArray(src.allowedTools) ? src.allowedTools.map(String) : [],
      deniedTools: Array.isArray(src.deniedTools) ? src.deniedTools.map(String) : [],
      maxFiles
    };
  }

  function normalizeApproval(input) {
    if (input === true) return { required: true, before: ['export', 'save', 'overwrite', 'batch'] };
    if (!isObject(input)) return { required: false, before: [] };
    return {
      required: input.required === true,
      before: Array.isArray(input.before) ? input.before.map(String) : [],
      note: input.note == null ? null : String(input.note).slice(0, 1000)
    };
  }

  function migrateRecipe(input) {
    const src = clone(isObject(input) ? input : {});
    const wasVersion = Number(src.schema_version || src.schemaVersion || 1);
    const recipe = Object.assign({}, src, {
      schema_version: SCHEMA_VERSION,
      id: src.id != null ? String(src.id) : null,
      name: src.name != null ? String(src.name) : '未命名配方',
      description: src.description == null ? '' : String(src.description),
      variables: isObject(src.variables) ? src.variables : (isObject(src.vars) ? src.vars : {}),
      inputs: isObject(src.inputs) ? src.inputs : {},
      permissions: normalizePermissions(src.permissions),
      approval: normalizeApproval(src.approval),
      steps: Array.isArray(src.steps) ? src.steps.map((step) => {
        const next = isObject(step) ? Object.assign({}, step) : { tool: '', args: {} };
        next.args = isObject(next.args) ? next.args : {};
        return next;
      }) : [],
      outputs: Array.isArray(src.outputs) ? src.outputs : [],
      assertions: Array.isArray(src.assertions) ? src.assertions : (Array.isArray(src.assert) ? src.assert : (isObject(src.assert) ? [src.assert] : [])),
      report: src.report == null ? { enabled: true, includeHtml: true, includeJson: true } : (src.report === false ? { enabled: false } : (isObject(src.report) ? Object.assign({ enabled: true }, src.report) : { enabled: true })),
      on_fail: ON_FAIL.has(src.on_fail) ? src.on_fail : 'rollback'
    });
    delete recipe.schemaVersion;
    return { recipe, migrated: wasVersion < SCHEMA_VERSION, fromVersion: wasVersion };
  }

  function collectVariableRefs(value, refs) {
    if (typeof value === 'string') {
      const pattern = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;
      let match;
      while ((match = pattern.exec(value))) refs.add(match[1]);
    } else if (Array.isArray(value)) {
      for (const item of value) collectVariableRefs(item, refs);
    } else if (isObject(value)) {
      for (const item of Object.values(value)) collectVariableRefs(item, refs);
    }
    return refs;
  }

  function validateRecipe(input, options) {
    const opts = options || {};
    const migration = migrateRecipe(input);
    const recipe = migration.recipe;
    const errors = [];
    const warnings = [];
    if (migration.migrated) warnings.push('已从 v' + migration.fromVersion + ' 迁移到 v' + SCHEMA_VERSION + '；默认禁止联网与覆盖。');
    if (!recipe.name) errors.push('缺少 name。');
    if (!Array.isArray(recipe.steps)) errors.push('steps 必须是数组。');
    const stepIds = new Set();
    recipe.steps.forEach((step, index) => {
      const prefix = 'steps[' + index + ']';
      if (!isObject(step)) {
        errors.push(prefix + ' 必须是对象。');
        return;
      }
      if (step.id != null) {
        const id = String(step.id);
        if (stepIds.has(id)) errors.push(prefix + '.id 重复：' + id);
        stepIds.add(id);
      }
      if (typeof step.tool !== 'string' || !TOOL_RE.test(step.tool)) errors.push(prefix + '.tool 缺失或格式无效。');
      else if (isControlPlaneTool(step.tool)) errors.push(prefix + '.tool 不能调用控制面工具：' + canonicalToolName(step.tool));
      if (step.args != null && !isObject(step.args)) errors.push(prefix + '.args 必须是对象。');
      if (step.on_fail != null && !ON_FAIL.has(step.on_fail)) errors.push(prefix + '.on_fail 只能是 rollback/stop/continue。');
      if (step.assertions != null && !Array.isArray(step.assertions)) errors.push(prefix + '.assertions 必须是数组。');
      if (step.approval != null && typeof step.approval !== 'boolean' && !isObject(step.approval)) errors.push(prefix + '.approval 必须是布尔值或对象。');
      if (opts.toolCatalog) {
        const catalog = Array.isArray(opts.toolCatalog) ? opts.toolCatalog : [];
        if (catalog.length && !catalog.some((tool) => (tool.name || tool) === step.tool)) warnings.push(prefix + ' 使用了工具目录中未列出的工具：' + step.tool);
      }
    });
    recipe.outputs.forEach((output, index) => {
      const prefix = 'outputs[' + index + ']';
      if (!isObject(output)) {
        errors.push(prefix + ' 必须是对象。');
        return;
      }
      for (const key of ['width', 'height']) {
        if (output[key] != null && !(Number(output[key]) > 0)) errors.push(prefix + '.' + key + ' 必须大于 0。');
      }
      if (output.format != null && !['png', 'jpeg', 'jpg', 'webp', 'tiff'].includes(String(output.format).toLowerCase())) errors.push(prefix + '.format 不受支持。');
    });
    if (recipe.permissions.maxFiles != null && recipe.steps.length > recipe.permissions.maxFiles) errors.push('steps 数量超过 permissions.maxFiles。');
    if (recipe.assert != null && !Array.isArray(recipe.assert) && !isObject(recipe.assert)) errors.push('assert 必须是数组或对象。');
    const refs = collectVariableRefs({ steps: recipe.steps, outputs: recipe.outputs, assertions: recipe.assertions }, new Set());
    const allowedRuntime = new Set(opts.runtimeVariables || []);
    for (const ref of refs) {
      const rootName = ref.split('.')[0];
      if (!(rootName in recipe.variables) && !allowedRuntime.has(rootName)) warnings.push('变量 {{' + ref + '}} 未在 variables 或运行时上下文中声明。');
    }
    if (opts.strict && warnings.length) {
      for (const warning of warnings) errors.push('strict: ' + warning);
    }
    return { ok: errors.length === 0, errors, warnings, recipe, migrated: migration.migrated };
  }

  function resolvePath(context, pathValue) {
    if (!pathValue) return context;
    const parts = String(pathValue).replace(/^\$\.?/, '').split('.').filter(Boolean);
    let current = context;
    for (const part of parts) {
      if (current == null) return undefined;
      if (/^\d+$/.test(part)) current = current[Number(part)];
      else current = current[part];
    }
    return current;
  }

  function interpolate(value, variables) {
    if (typeof value === 'string') {
      const exact = value.match(/^\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}$/);
      if (exact) {
        const resolved = resolvePath(variables || {}, exact[1]);
        return resolved === undefined ? value : clone(resolved);
      }
      return value.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (match, key) => {
        const resolved = resolvePath(variables || {}, key);
        return resolved === undefined ? match : (isObject(resolved) || Array.isArray(resolved) ? JSON.stringify(resolved) : String(resolved));
      });
    }
    if (Array.isArray(value)) return value.map((item) => interpolate(item, variables));
    if (isObject(value)) {
      const out = {};
      for (const key of Object.keys(value)) out[key] = interpolate(value[key], variables);
      return out;
    }
    return value;
  }

  function tokenizeCondition(text) {
    const tokens = [];
    const input = String(text || '');
    let index = 0;
    const operators = ['===', '!==', '>=', '<=', '==', '!=', '&&', '||', '>', '<', '!', '(', ')'];
    while (index < input.length) {
      if (/\s/.test(input[index])) { index++; continue; }
      const operator = operators.find((candidate) => input.startsWith(candidate, index));
      if (operator) {
        tokens.push({ type: 'op', value: operator === '===' ? '==' : operator === '!==' ? '!=' : operator });
        index += operator.length;
        continue;
      }
      const quote = input[index];
      if (quote === '"' || quote === "'") {
        let value = '';
        index++;
        while (index < input.length && input[index] !== quote) {
          if (input[index] === '\\' && index + 1 < input.length) {
            index++;
            value += input[index++];
          } else value += input[index++];
        }
        if (input[index] !== quote) throw new Error('条件字符串未闭合。');
        index++;
        tokens.push({ type: 'literal', value });
        continue;
      }
      const number = input.slice(index).match(/^-?(?:\d+\.?\d*|\.\d+)/);
      if (number) {
        tokens.push({ type: 'literal', value: Number(number[0]) });
        index += number[0].length;
        continue;
      }
      const ident = input.slice(index).match(/^[A-Za-z_][A-Za-z0-9_.-]*/);
      if (ident) {
        const raw = ident[0];
        const literal = raw === 'true' ? true : raw === 'false' ? false : raw === 'null' ? null : undefined;
        tokens.push(literal === undefined ? { type: 'ident', value: raw } : { type: 'literal', value: literal });
        index += raw.length;
        continue;
      }
      throw new Error('条件包含不支持的字符：' + input[index]);
    }
    return tokens;
  }

  function parseCondition(text, context) {
    const tokens = tokenizeCondition(text);
    let position = 0;
    const peek = () => tokens[position] || null;
    const take = (value) => {
      const token = peek();
      if (!token || token.value !== value) throw new Error('条件缺少 ' + value);
      position++;
      return token;
    };
    const parseValue = () => {
      const token = peek();
      if (!token) throw new Error('条件缺少值。');
      if (token.type === 'op' && token.value === '(') {
        position++;
        const value = parseOr();
        take(')');
        return value;
      }
      if (token.type === 'op' && token.value === '!') {
        position++;
        return !parseValue();
      }
      position++;
      return token.type === 'ident' ? resolvePath(context, token.value) : token.value;
    };
    const compare = () => {
      const left = parseValue();
      const operator = peek();
      if (!operator || !['==', '!=', '>', '<', '>=', '<='].includes(operator.value)) return left;
      position++;
      const right = parseValue();
      switch (operator.value) {
        case '==': return left === right || (left != null && right != null && String(left) === String(right));
        case '!=': return !(left === right || (left != null && right != null && String(left) === String(right)));
        case '>': return Number(left) > Number(right);
        case '<': return Number(left) < Number(right);
        case '>=': return Number(left) >= Number(right);
        case '<=': return Number(left) <= Number(right);
        default: return false;
      }
    };
    const parseAnd = () => {
      let value = compare();
      while (peek() && peek().value === '&&') {
        position++;
        const right = compare();
        value = Boolean(value) && Boolean(right);
      }
      return value;
    };
    const parseOr = () => {
      let value = parseAnd();
      while (peek() && peek().value === '||') {
        position++;
        const right = parseAnd();
        value = Boolean(value) || Boolean(right);
      }
      return value;
    };
    const value = parseOr();
    if (position !== tokens.length) throw new Error('条件包含多余内容。');
    return Boolean(value);
  }

  function evaluateCondition(condition, context) {
    if (condition == null || condition === '') return true;
    if (typeof condition === 'boolean') return condition;
    if (typeof condition === 'string') return parseCondition(condition, context || {});
    if (Array.isArray(condition)) return condition.every((item) => evaluateCondition(item, context));
    if (isObject(condition)) {
      if (Array.isArray(condition.all)) return condition.all.every((item) => evaluateCondition(item, context));
      if (Array.isArray(condition.any)) return condition.any.some((item) => evaluateCondition(item, context));
      if (condition.not !== undefined) return !evaluateCondition(condition.not, context);
      if (condition.left !== undefined || condition.path !== undefined) {
        const left = condition.left !== undefined ? interpolate(condition.left, context) : resolvePath(context, condition.path);
        const right = interpolate(condition.right, context);
        switch (condition.op || '==') {
          case '==': return left === right || String(left) === String(right);
          case '!=': return !(left === right || String(left) === String(right));
          case '>': return Number(left) > Number(right);
          case '<': return Number(left) < Number(right);
          case '>=': return Number(left) >= Number(right);
          case '<=': return Number(left) <= Number(right);
          case 'contains': return Array.isArray(left) ? left.includes(right) : String(left == null ? '' : left).includes(String(right));
          case 'matches': return new RegExp(String(right)).test(String(left == null ? '' : left));
          case 'in': return Array.isArray(right) ? right.includes(left) : String(right).split(',').map((value) => value.trim()).includes(String(left));
          default: throw new Error('不支持的条件操作符：' + condition.op);
        }
      }
    }
    return false;
  }

  function validateInput(recipe, context) {
    const rules = recipe.inputs || {};
    const input = context && context.input ? context.input : {};
    const errors = [];
    const warnings = [];
    if (rules.accept && rules.accept.length) {
      const ext = String(input.extension || input.format || '').toLowerCase().replace(/^\./, '');
      const accept = rules.accept.map((item) => String(item).toLowerCase().replace(/^\./, ''));
      if (!accept.includes(ext)) errors.push('输入格式 ' + (ext || '未知') + ' 不在允许列表：' + accept.join(', '));
    }
    for (const [key, value] of [['bytes', input.bytes], ['size', input.bytes], ['width', input.width], ['height', input.height]]) {
      const limit = Number(rules['max' + key[0].toUpperCase() + key.slice(1)]);
      if (Number.isFinite(limit) && Number(value) > limit) errors.push('输入 ' + key + ' 超过上限 ' + limit + '。');
    }
    for (const key of ['width', 'height']) {
      const limit = Number(rules['min' + key[0].toUpperCase() + key.slice(1)]);
      if (Number.isFinite(limit) && Number(input[key]) < limit) errors.push('输入 ' + key + ' 小于下限 ' + limit + '。');
    }
    if (Array.isArray(rules.requiredMetadata)) {
      for (const key of rules.requiredMetadata) if (input.metadata == null || input.metadata[key] == null) errors.push('输入缺少必需元数据：' + key + '。');
    }
    if (rules.maxBytes != null && Number(input.bytes) > Number(rules.maxBytes)) errors.push('输入文件超过 maxBytes。');
    return { ok: errors.length === 0, errors, warnings };
  }

  function evaluateAssertion(assertion, state) {
    const src = isObject(assertion) ? assertion : { type: String(assertion || '') };
    const type = String(src.type || src.op || '').toLowerCase();
    const actual = src.path != null ? resolvePath(state, src.path) : (src.actual !== undefined ? src.actual : undefined);
    const expected = src.expected !== undefined ? src.expected : src.value;
    const label = src.label || src.message || type;
    let ok = false;
    let message = '';
    switch (type) {
      case 'truthy': ok = Boolean(actual); message = label + ' 应为真值'; break;
      case 'falsy': ok = !actual; message = label + ' 应为假值'; break;
      case 'exists': ok = actual !== undefined && actual !== null; message = label + ' 应存在'; break;
      case 'equals':
      case 'equal': ok = actual === expected || String(actual) === String(expected); message = label + ' 应等于 ' + JSON.stringify(expected); break;
      case 'not_equals':
      case 'not_equal': ok = !(actual === expected || String(actual) === String(expected)); message = label + ' 不应等于 ' + JSON.stringify(expected); break;
      case 'contains': ok = Array.isArray(actual) ? actual.includes(expected) : String(actual == null ? '' : actual).includes(String(expected)); message = label + ' 应包含 ' + JSON.stringify(expected); break;
      case 'text_contains': {
        const text = src.path != null ? actual : (state.ocrText || actual || '');
        ok = String(text == null ? '' : text).includes(String(expected == null ? '' : expected));
        message = label + ' 的 OCR 文本应包含 ' + JSON.stringify(expected);
        break;
      }
      case 'min': ok = Number(actual) >= Number(expected); message = label + ' 应不小于 ' + expected; break;
      case 'max': ok = Number(actual) <= Number(expected); message = label + ' 应不大于 ' + expected; break;
      case 'range': ok = Number(actual) >= Number(src.min != null ? src.min : expected) && Number(actual) <= Number(src.max != null ? src.max : expected); message = label + ' 应在范围内'; break;
      case 'length_min': ok = (Array.isArray(actual) || typeof actual === 'string') && actual.length >= Number(expected); message = label + ' 长度应不小于 ' + expected; break;
      case 'length_max': ok = (Array.isArray(actual) || typeof actual === 'string') && actual.length <= Number(expected); message = label + ' 长度应不大于 ' + expected; break;
      case 'regex': ok = new RegExp(String(expected)).test(String(actual == null ? '' : actual)); message = label + ' 应匹配正则 ' + expected; break;
      default: ok = false; message = '不支持的断言类型：' + (type || '(空)');
    }
    return { ok, type, path: src.path || null, expected, actual, message, label };
  }

  function catalogEntry(context, tool) {
    const catalog = context && context.toolCatalog;
    const list = Array.isArray(catalog) ? catalog : (catalog && typeof catalog === 'object' ? Object.values(catalog) : []);
    return list.find((item) => item && (item.name === tool || item.id === tool)) || null;
  }

  function permissionCheck(recipe, context, tool, step) {
    const permissions = recipe.permissions;
    const meta = catalogEntry(context, tool);
    if (permissions.deniedTools.includes(tool)) return { ok: false, reason: '工具被配方显式禁止：' + tool };
    if (permissions.allowedTools.length && !permissions.allowedTools.includes(tool)) return { ok: false, reason: '工具不在 allowedTools 中：' + tool };
    if (permissions.network === false && meta && meta.network === true) return { ok: false, reason: '配方禁止联网，但工具需要网络：' + tool };
    if (permissions.overwrite === false && (meta && meta.overwrite === true || step && step.overwrite === true)) return { ok: false, reason: '配方禁止覆盖原文件：' + tool };
    if (permissions.maxFiles != null && context && context.batchIndex != null && context.batchIndex >= permissions.maxFiles) return { ok: false, reason: '超过 maxFiles 限制。' };
    return { ok: true, reason: null };
  }

  function requiresApproval(recipe, step) {
    if (step.approval === true) return true;
    if (isObject(step.approval) && step.approval.required !== false) return true;
    if (!recipe.approval.required) return false;
    const action = String(step.action || step.tool || '');
    return !recipe.approval.before.length || recipe.approval.before.some((token) => action.includes(token));
  }

  function simpleHash(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return ('00000000' + (hash >>> 0).toString(16)).slice(-8);
  }

  async function maybeRollback(context, snapshotId, stepIndex) {
    if (typeof context.rollback !== 'function') return { ok: false, reason: '未提供 rollback 回调。' };
    try {
      const result = await context.rollback(snapshotId, { stepIndex });
      return { ok: result !== false, result };
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : String(error) };
    }
  }

  async function runWorkflow(input, context, executor) {
    const opts = isObject(context) ? context : {};
    const validation = validateRecipe(input, { runtimeVariables: ['input', 'env', 'run', 'outputs'] });
    const started = opts.now || new Date().toISOString();
    const run = {
      id: opts.runId || 'run_' + simpleHash(JSON.stringify(input) + started),
      schema: 'photostudio.workflow-run/v1',
      recipeId: validation.recipe.id,
      recipeName: validation.recipe.name,
      startedAt: started,
      finishedAt: null,
      status: 'running',
      dryRun: opts.dryRun === true,
      validation: { ok: validation.ok, errors: validation.errors, warnings: validation.warnings },
      preflight: null,
      steps: [],
      assertions: [],
      snapshots: [],
      outputs: [],
      logs: [],
      rollback: null,
      receipt: null
    };
    if (!validation.ok) {
      run.status = 'invalid';
      run.finishedAt = opts.now || new Date().toISOString();
      run.receipt = { id: 'receipt_' + run.id, status: run.status, hash: simpleHash(JSON.stringify(run)) };
      return run;
    }
    const recipe = validation.recipe;
    const preflight = validateInput(recipe, opts);
    run.preflight = preflight;
    if (!preflight.ok) {
      run.status = 'preflight_failed';
      run.finishedAt = opts.now || new Date().toISOString();
      run.receipt = { id: 'receipt_' + run.id, status: run.status, hash: simpleHash(JSON.stringify(run)) };
      return run;
    }
    const variables = Object.assign({}, recipe.variables, opts.vars || {}, {
      input: opts.input || {},
      env: opts.env || {},
      run
    });
    const exec = typeof executor === 'function' ? executor : null;
    if (!exec) {
      run.status = 'failed';
      run.logs.push({ level: 'error', message: '缺少 executor。' });
      run.finishedAt = opts.now || new Date().toISOString();
      return run;
    }
    const emit = typeof opts.emit === 'function' ? opts.emit : () => {};
    let rollbackRequired = false;
    let lastSnapshotId = null;
    for (let index = 0; index < recipe.steps.length; index++) {
      const step = recipe.steps[index];
      const stepRun = {
        index,
        id: step.id != null ? String(step.id) : 'step_' + (index + 1),
        tool: step.tool,
        name: step.name || step.tool,
        status: 'pending',
        startedAt: opts.now || new Date().toISOString(),
        finishedAt: null,
        args: null,
        result: null,
        assertions: [],
        snapshotId: null,
        error: null
      };
      if (opts.signal && opts.signal.aborted) {
        stepRun.status = 'cancelled';
        stepRun.error = '运行已取消。';
        run.steps.push(stepRun);
        run.status = 'cancelled';
        break;
      }
      try {
        if (!evaluateCondition(step.when, variables)) {
          stepRun.status = 'skipped';
          stepRun.finishedAt = opts.now || new Date().toISOString();
          run.steps.push(stepRun);
          continue;
        }
        const permission = permissionCheck(recipe, opts, step.tool, step);
        if (!permission.ok) throw new Error(permission.reason);
        if (requiresApproval(recipe, step)) {
          if (typeof opts.requestApproval !== 'function') throw new Error('该步骤需要人工审批，但没有 requestApproval 回调。');
          const approved = await opts.requestApproval({ step: clone(step), index, recipe: { id: recipe.id, name: recipe.name, approval: recipe.approval } });
          if (!approved) {
            const error = new Error('用户拒绝执行审批节点。');
            error.code = 'approval_denied';
            throw error;
          }
        }
        const catalogMeta = catalogEntry(opts, step.tool);
        const autoSnapshot = step.snapshot === true || (step.snapshot !== false &&
          step.tool !== 'photo_snapshot' &&
          (!catalogMeta || catalogMeta.destructive === true || catalogMeta.undoable === true || catalogMeta.mutating === true));
        if (typeof opts.snapshot === 'function' && autoSnapshot) {
          const snapshot = await opts.snapshot('before:' + stepRun.id);
          lastSnapshotId = snapshot && (snapshot.id || snapshot.snapshotId || snapshot) || null;
          stepRun.snapshotId = lastSnapshotId == null ? null : String(lastSnapshotId);
          if (stepRun.snapshotId) run.snapshots.push(stepRun.snapshotId);
        }
        stepRun.args = interpolate(step.args || {}, variables);
        stepRun.status = 'running';
        emit({ type: 'step-start', runId: run.id, step: stepRun });
        if (opts.dryRun) {
          stepRun.result = { ok: true, dryRun: true };
        } else {
          const result = await exec(step.tool, stepRun.args, {
            step: clone(step),
            stepIndex: index,
            recipe: clone(recipe),
            variables: clone(variables),
            run: clone(run),
            permissions: clone(recipe.permissions),
            signal: opts.signal || null
          });
          stepRun.result = result;
          if (result === false || result && result.ok === false) {
            const error = new Error(result.error || result.message || '工具返回失败。');
            error.result = result;
            throw error;
          }
          if (result && result.outputs) run.outputs = run.outputs.concat(Array.isArray(result.outputs) ? result.outputs : [result.outputs]);
          else if (result && result.path) run.outputs.push(result);
          variables.step = Object.assign({}, variables.step, { [stepRun.id]: result });
          if (result && result.layer_id != null) variables.last_layer_id = result.layer_id;
        }
        const assertions = Array.isArray(step.assertions) ? step.assertions : [];
        for (const assertion of assertions) {
          const checked = evaluateAssertion(assertion, Object.assign({}, variables, { result: stepRun.result, outputs: run.outputs }));
          stepRun.assertions.push(checked);
          if (!checked.ok) {
            const error = new Error(checked.message);
            error.code = 'assertion_failed';
            error.assertion = checked;
            throw error;
          }
        }
        stepRun.status = 'success';
      } catch (error) {
        stepRun.error = {
          code: error && error.code || 'step_failed',
          message: error && error.message ? error.message : String(error)
        };
        stepRun.status = 'failed';
        const policy = step.on_fail || recipe.on_fail;
        run.logs.push({ level: 'error', step: stepRun.id, message: stepRun.error.message });
        if (policy === 'rollback') {
          rollbackRequired = true;
          const rolled = await maybeRollback(opts, lastSnapshotId, index);
          run.rollback = Object.assign({ required: true, snapshotId: lastSnapshotId }, rolled);
          run.status = rolled.ok === false ? 'failed' : 'rolled_back';
        } else if (policy === 'continue') {
          stepRun.status = 'failed_continued';
        } else {
          run.status = 'failed';
        }
        run.steps.push(stepRun);
        stepRun.finishedAt = opts.now || new Date().toISOString();
        emit({ type: 'step-finish', runId: run.id, step: stepRun });
        if (policy !== 'continue') break;
        continue;
      }
      stepRun.finishedAt = opts.now || new Date().toISOString();
      run.steps.push(stepRun);
      emit({ type: 'step-finish', runId: run.id, step: stepRun });
    }
    if (!['failed', 'cancelled'].includes(run.status) && !rollbackRequired) {
      for (const assertion of recipe.assertions) {
        const checked = evaluateAssertion(assertion, Object.assign({}, variables, { outputs: run.outputs, steps: run.steps }));
        run.assertions.push(checked);
        if (!checked.ok) {
          run.logs.push({ level: 'error', message: checked.message });
          rollbackRequired = true;
          break;
        }
      }
      if (rollbackRequired) {
        const rolled = await maybeRollback(opts, lastSnapshotId, recipe.steps.length - 1);
        run.rollback = Object.assign({ required: true, snapshotId: lastSnapshotId }, rolled);
        run.status = rolled.ok === false ? 'failed' : 'rolled_back';
      } else {
        run.status = run.steps.some((step) => step.status === 'failed_continued') ? 'completed_with_errors' : 'completed';
      }
    }
    run.finishedAt = opts.now || new Date().toISOString();
    const receiptBody = {
      id: 'receipt_' + run.id,
      runId: run.id,
      recipeId: recipe.id,
      recipeVersion: recipe.version || null,
      status: run.status,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      input: opts.input || null,
      outputs: run.outputs,
      assertions: run.assertions.concat(...run.steps.map((step) => step.assertions)),
      snapshots: run.snapshots,
      rollback: run.rollback,
      permissions: recipe.permissions,
      approval: recipe.approval
    };
    receiptBody.hash = simpleHash(JSON.stringify(receiptBody));
    run.receipt = receiptBody;
    return run;
  }

  const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

  function normalizeHex(value) {
    const text = String(value || '').trim();
    if (!HEX_RE.test(text)) return null;
    if (text.length === 4) return '#' + text[1] + text[1] + text[2] + text[2] + text[3] + text[3];
    return text.toUpperCase();
  }

  function hexRgb(value) {
    const hex = normalizeHex(value);
    if (!hex) return null;
    return { r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) };
  }

  function colorDistance(a, b) {
    const x = hexRgb(a);
    const y = hexRgb(b);
    if (!x || !y) return 1;
    return Math.sqrt((x.r - y.r) ** 2 + (x.g - y.g) ** 2 + (x.b - y.b) ** 2) / 441.673;
  }

  function relativeLuminance(value) {
    const rgb = hexRgb(value);
    if (!rgb) return null;
    const channel = (n) => {
      const s = n / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
  }

  function contrastRatio(a, b) {
    const l1 = relativeLuminance(a);
    const l2 = relativeLuminance(b);
    if (l1 == null || l2 == null) return null;
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  function normalizeBrandProfile(input) {
    const src = isObject(input) ? clone(input) : {};
    const palette = Array.isArray(src.palette) ? src.palette.map(normalizeHex).filter(Boolean) : [];
    const fonts = isObject(src.fonts) ? {
      heading: Array.isArray(src.fonts.heading) ? src.fonts.heading.map(String) : (src.fonts.heading ? [String(src.fonts.heading)] : []),
      body: Array.isArray(src.fonts.body) ? src.fonts.body.map(String) : (src.fonts.body ? [String(src.fonts.body)] : []),
      all: Array.isArray(src.fonts.all) ? src.fonts.all.map(String) : []
    } : { heading: [], body: [], all: [] };
    const forbidden = isObject(src.forbidden) ? {
      words: Array.isArray(src.forbidden.words) ? src.forbidden.words.map(String) : [],
      colors: Array.isArray(src.forbidden.colors) ? src.forbidden.colors.map(normalizeHex).filter(Boolean) : []
    } : { words: [], colors: [] };
    const logo = isObject(src.logo) ? {
      safeZonePercent: clamp(src.logo.safeZonePercent == null ? 5 : src.logo.safeZonePercent, 0, 45),
      minWidthPercent: clamp(src.logo.minWidthPercent == null ? 4 : src.logo.minWidthPercent, 0, 100),
      allowedPositions: Array.isArray(src.logo.allowedPositions) ? src.logo.allowedPositions.map(String) : []
    } : { safeZonePercent: 5, minWidthPercent: 4, allowedPositions: [] };
    return {
      schema_version: 1,
      id: src.id != null ? String(src.id) : 'brand',
      name: src.name != null ? String(src.name) : '品牌规范',
      palette,
      fonts,
      logo,
      forbidden,
      rules: isObject(src.rules) ? Object.assign({
        minContrast: 4.5,
        maxColors: 4,
        minFontSize: 12,
        maxFonts: 2,
        marginPercent: 3,
        paletteTolerance: 0.18
      }, src.rules) : { minContrast: 4.5, maxColors: 4, minFontSize: 12, maxFonts: 2, marginPercent: 3, paletteTolerance: 0.18 }
    };
  }

  function validateBrandProfile(input) {
    const profile = normalizeBrandProfile(input);
    const errors = [];
    const warnings = [];
    if (!profile.palette.length) warnings.push('未定义品牌色板，颜色项将只检查禁用色。');
    if (!profile.fonts.all.length && !profile.fonts.heading.length && !profile.fonts.body.length) warnings.push('未定义品牌字体。');
    if (profile.palette.some((color) => !color)) errors.push('存在无效的品牌色。');
    if (!(Number(profile.rules.minContrast) >= 1)) errors.push('rules.minContrast 必须不小于 1。');
    if (!(Number(profile.rules.maxColors) >= 1)) errors.push('rules.maxColors 必须不小于 1。');
    return { ok: errors.length === 0, errors, warnings, profile };
  }

  function brandFitScore(inputProfile, designInput) {
    const profile = normalizeBrandProfile(inputProfile);
    const design = isObject(designInput) ? designInput : {};
    const issues = [];
    const metrics = {};
    let score = 100;
    const width = Number(design.width) || 0;
    const height = Number(design.height) || 0;
    const texts = Array.isArray(design.texts) ? design.texts : [];
    const allowedFonts = new Set([].concat(profile.fonts.all, profile.fonts.heading, profile.fonts.body));
    const usedFonts = Array.from(new Set(texts.map((text) => text && text.font).filter(Boolean)));
    const invalidFonts = usedFonts.filter((font) => allowedFonts.size && !allowedFonts.has(font));
    metrics.fontsUsed = usedFonts.length;
    if (invalidFonts.length) {
      const deduction = Math.min(25, invalidFonts.length * 10);
      score -= deduction;
      issues.push({ code: 'font_not_allowed', severity: 'error', message: '使用了品牌规范外字体：' + invalidFonts.join('、'), deduction });
    }
    if (usedFonts.length > Number(profile.rules.maxFonts)) {
      const deduction = Math.min(15, (usedFonts.length - Number(profile.rules.maxFonts)) * 5);
      score -= deduction;
      issues.push({ code: 'too_many_fonts', severity: 'warning', message: '字体数量超过上限 ' + profile.rules.maxFonts, deduction });
    }
    const designColors = Array.isArray(design.colors) && design.colors.length
      ? design.colors
      : Array.from(new Set(texts.map((text) => text && text.color).filter(Boolean)));
    const invalidColors = [];
    const forbiddenColors = [];
    for (const rawColor of designColors) {
      const color = normalizeHex(rawColor);
      if (!color) {
        invalidColors.push(String(rawColor));
        continue;
      }
      if (profile.forbidden.colors.some((blocked) => colorDistance(color, blocked) <= 0.06)) forbiddenColors.push(color);
      else if (profile.palette.length && !profile.palette.some((allowed) => colorDistance(color, allowed) <= Number(profile.rules.paletteTolerance))) invalidColors.push(color);
    }
    metrics.colorsUsed = designColors.length;
    if (invalidColors.length) {
      const deduction = Math.min(24, invalidColors.length * 8);
      score -= deduction;
      issues.push({ code: 'color_off_brand', severity: 'warning', message: '颜色偏离品牌色板：' + invalidColors.join('、'), deduction });
    }
    if (forbiddenColors.length) {
      const deduction = Math.min(30, forbiddenColors.length * 15);
      score -= deduction;
      issues.push({ code: 'color_forbidden', severity: 'error', message: '使用了禁用色：' + forbiddenColors.join('、'), deduction });
    }
    if (designColors.length > Number(profile.rules.maxColors)) {
      const deduction = Math.min(12, (designColors.length - Number(profile.rules.maxColors)) * 4);
      score -= deduction;
      issues.push({ code: 'too_many_colors', severity: 'warning', message: '颜色数量超过上限 ' + profile.rules.maxColors, deduction });
    }
    const allText = texts.map((text) => text && text.text || '').join('\n');
    for (const word of profile.forbidden.words) {
      if (word && allText.toLowerCase().includes(word.toLowerCase())) {
        score -= 20;
        issues.push({ code: 'forbidden_word', severity: 'error', message: '文案包含禁用词：' + word, deduction: 20 });
      }
    }
    const smallText = texts.filter((text) => text && text.size != null && Number(text.size) < Number(profile.rules.minFontSize));
    if (smallText.length) {
      const deduction = Math.min(15, smallText.length * 5);
      score -= deduction;
      issues.push({ code: 'font_too_small', severity: 'warning', message: '存在小于 ' + profile.rules.minFontSize + 'px 的文字', deduction });
    }
    const background = normalizeHex(design.backgroundColor);
    if (background) {
      let minRatio = Infinity;
      for (const text of texts) {
        const ratio = contrastRatio(text && text.color, background);
        if (ratio != null) minRatio = Math.min(minRatio, ratio);
      }
      if (Number.isFinite(minRatio)) {
        metrics.minContrast = round(minRatio, 2);
        if (minRatio < Number(profile.rules.minContrast)) {
          const deduction = Math.min(25, Math.round((Number(profile.rules.minContrast) - minRatio) * 8));
          score -= deduction;
          issues.push({ code: 'contrast_low', severity: 'error', message: '文字与背景对比度 ' + round(minRatio, 2) + ':1，低于 ' + profile.rules.minContrast + ':1', deduction });
        }
      }
    }
    const logo = design.logo && typeof design.logo === 'object' ? design.logo : null;
    if (logo && width > 0 && height > 0) {
      const x = Number(logo.x) || 0;
      const y = Number(logo.y) || 0;
      const w = Number(logo.w || logo.width) || 0;
      const h = Number(logo.h || logo.height) || 0;
      const marginX = width * profile.logo.safeZonePercent / 100;
      const marginY = height * profile.logo.safeZonePercent / 100;
      const insideSafeZone = x >= marginX && y >= marginY && x + w <= width - marginX && y + h <= height - marginY;
      const widthPercent = w / width * 100;
      metrics.logoWidthPercent = round(widthPercent, 2);
      if (!insideSafeZone) {
        score -= 12;
        issues.push({ code: 'logo_safe_zone', severity: 'warning', message: 'Logo 超出安全区（四周 ' + profile.logo.safeZonePercent + '%）', deduction: 12 });
      }
      if (widthPercent < Number(profile.logo.minWidthPercent)) {
        score -= 8;
        issues.push({ code: 'logo_too_small', severity: 'warning', message: 'Logo 宽度低于最小占比 ' + profile.logo.minWidthPercent + '%', deduction: 8 });
      }
    }
    score = Math.max(0, Math.min(100, score));
    return {
      ok: issues.every((issue) => issue.severity !== 'error'),
      score,
      grade: score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : 'D',
      issues,
      metrics
    };
  }

  function markdownList(values) {
    return (Array.isArray(values) ? values : []).map((value) => '- ' + String(value)).join('\n');
  }

  function createSkillPack(input) {
    const src = isObject(input) ? input : {};
    const validation = validateRecipe(src.recipe);
    if (!validation.ok) throw new Error('技能包配方无效：' + validation.errors.join('；'));
    const recipe = validation.recipe;
    const id = String(src.id || recipe.id || recipe.name).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, '-').replace(/^-+|-+$/g, '') || 'workflow';
    const version = String(src.version || '1.0.0');
    const license = String(src.license || 'MIT');
    const manifest = {
      schema_version: 1,
      id,
      name: String(src.name || recipe.name),
      version,
      license,
      description: String(src.description || recipe.description || ''),
      recipe: 'recipe.psrecipe.json',
      files: ['SKILL.md', 'README.md', 'checklist.md', 'LICENSE.txt', 'recipe.psrecipe.json'],
      examples: [],
      templates: [],
      tutorial: src.tutorial ? 'tutorial.md' : null,
      createdWith: 'PhotoStudio Workflow Pack ' + VERSION
    };
    const files = {};
    files['recipe.psrecipe.json'] = JSON.stringify(recipe, null, 2) + '\n';
    files['SKILL.md'] = '# ' + manifest.name + '\n\n' +
      'Use PhotoStudio MCP to run the bundled workflow. Read `recipe.psrecipe.json`, validate it, run with explicit permissions and report the receipt.\n\n' +
      '## Required loop\n\n' +
      '1. Open the input file.\n2. Snapshot before editing.\n3. Run the recipe or call its tools.\n4. Check every assertion.\n5. Export a new file and report the receipt.\n6. Roll back on failure.\n\n' +
      '## Boundaries\n\n' +
      '- Network: ' + (recipe.permissions.network ? 'allowed' : 'disabled') + '\n' +
      '- Overwrite: ' + (recipe.permissions.overwrite ? 'allowed' : 'disabled') + '\n' +
      '- Failure policy: ' + recipe.on_fail + '\n';
    files['README.md'] = '# ' + manifest.name + '\n\n' + (manifest.description || 'PhotoStudio workflow pack.') + '\n\n' +
      '## Inputs\n\n```json\n' + JSON.stringify(recipe.inputs || {}, null, 2) + '\n```\n\n' +
      '## Outputs\n\n```json\n' + JSON.stringify(recipe.outputs || [], null, 2) + '\n```\n';
    files['checklist.md'] = '# 交付检查清单\n\n' +
      markdownList(src.checklist || [
        '输入格式和尺寸符合预检规则',
        '原文件保持只读',
        '每一步有成功/失败状态',
        '验收断言全部通过',
        '输出为新文件且哈希已记录',
        '失败时已回滚'
      ]) + '\n';
    files['LICENSE.txt'] = license + '\n';
    const examples = Array.isArray(src.examples) ? src.examples : [];
    examples.forEach((example, index) => {
      const name = 'examples/' + String(example.name || ('example-' + (index + 1))).replace(/[^a-zA-Z0-9._-]+/g, '-');
      const fileName = /\.(png|jpg|jpeg|json|md|txt)$/i.test(name) ? name : name + '.md';
      manifest.examples.push(fileName);
      files[fileName] = example.content != null ? String(example.content) : JSON.stringify(example, null, 2) + '\n';
    });
    const templates = Array.isArray(src.templates) ? src.templates : [];
    templates.forEach((template, index) => {
      const name = 'templates/' + String(template.name || ('template-' + (index + 1))).replace(/[^a-zA-Z0-9._-]+/g, '-');
      const fileName = /\.(json|md|txt|html)$/i.test(name) ? name : name + '.json';
      manifest.templates.push(fileName);
      files[fileName] = template.content != null ? String(template.content) : JSON.stringify(template, null, 2) + '\n';
    });
    if (src.tutorial) {
      files['tutorial.md'] = '# 使用教程\n\n' + String(src.tutorial).trim() + '\n';
      manifest.files.push('tutorial.md');
    }
    manifest.files = manifest.files.concat(manifest.examples, manifest.templates);
    files['skill-pack.json'] = JSON.stringify(manifest, null, 2) + '\n';
    manifest.files.push('skill-pack.json');
    return { manifest, files };
  }

  function validateSkillPack(input) {
    const src = isObject(input) ? input : {};
    const manifest = isObject(src.manifest) ? src.manifest : src;
    const files = isObject(src.files) ? src.files : {};
    const errors = [];
    const warnings = [];
    if (!manifest.id) errors.push('缺少 id。');
    if (!manifest.name) errors.push('缺少 name。');
    if (!manifest.version) errors.push('缺少 version。');
    if (!manifest.license) errors.push('缺少 license。');
    if (!files['recipe.psrecipe.json']) errors.push('缺少 recipe.psrecipe.json。');
    else {
      try {
        const parsed = JSON.parse(files['recipe.psrecipe.json']);
        const checked = validateRecipe(parsed);
        if (!checked.ok) errors.push(...checked.errors.map((error) => 'recipe: ' + error));
        warnings.push(...checked.warnings.map((warning) => 'recipe: ' + warning));
      } catch (error) {
        errors.push('recipe.psrecipe.json 不是有效 JSON。');
      }
    }
    for (const file of manifest.files || []) if (!files[file]) errors.push('清单文件缺失：' + file);
    return { ok: errors.length === 0, errors, warnings, manifest };
  }

  return {
    VERSION,
    SCHEMA_VERSION,
    isControlPlaneTool,
    migrateRecipe,
    validateRecipe,
    interpolate,
    evaluateCondition,
    validateInput,
    evaluateAssertion,
    requiresApproval,
    runWorkflow,
    normalizeBrandProfile,
    validateBrandProfile,
    brandFitScore,
    contrastRatio,
    createSkillPack,
    validateSkillPack
  };
});
