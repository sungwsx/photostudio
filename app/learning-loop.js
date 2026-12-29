/* PhotoStudio — offline “learn → assess → fix” loop for built-in tutorials. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PhotoStudioLearningLoop = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '1.0.0';

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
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

  function resolvePath(context, pathValue) {
    if (!pathValue) return context;
    const parts = String(pathValue).replace(/^\$\.?/, '').split('.').filter(Boolean);
    let current = context;
    for (const part of parts) {
      if (current == null) return undefined;
      current = /^\d+$/.test(part) ? current[Number(part)] : current[part];
    }
    return current;
  }

  function createLearningStore(options) {
    const opts = options || {};
    const key = String(opts.key || 'photostudio.learning.v1');
    const storage = opts.storage && typeof opts.storage.getItem === 'function' ? opts.storage : null;
    let state = {
      version: 1,
      updatedAt: new Date().toISOString(),
      tutorials: {}
    };
    if (opts.initialState) state = clone(opts.initialState);
    else if (storage) {
      try {
        const saved = JSON.parse(storage.getItem(key) || 'null');
        if (saved && isObject(saved) && isObject(saved.tutorials)) state = saved;
      } catch (_) { /* corrupt progress never blocks learning */ }
    }
    function persist() {
      state.updatedAt = new Date().toISOString();
      if (storage && typeof storage.setItem === 'function') {
        try { storage.setItem(key, JSON.stringify(state)); } catch (_) { /* storage may be full or disabled */ }
      }
      return state;
    }
    function entry(tutorialId) {
      const id = String(tutorialId || '');
      if (!id) throw new Error('缺少 tutorialId。');
      if (!state.tutorials[id]) {
        state.tutorials[id] = {
          tutorialId: id,
          startedAt: null,
          lastActiveAt: null,
          completedSections: [],
          attempts: [],
          bestScore: 0,
          passed: false,
          practiceCompleted: false
        };
      }
      return state.tutorials[id];
    }
    return {
      key,
      start(tutorialId) {
        const item = entry(tutorialId);
        const now = new Date().toISOString();
        item.startedAt = item.startedAt || now;
        item.lastActiveAt = now;
        persist();
        return clone(item);
      },
      completeSection(tutorialId, sectionIndex) {
        const item = entry(tutorialId);
        const index = Math.max(0, Math.floor(Number(sectionIndex)));
        if (!item.completedSections.includes(index)) item.completedSections.push(index);
        item.completedSections.sort((a, b) => a - b);
        item.lastActiveAt = new Date().toISOString();
        persist();
        return clone(item);
      },
      recordAttempt(tutorialId, assessment) {
        const item = entry(tutorialId);
        const result = clone(assessment || {});
        const now = new Date().toISOString();
        item.attempts.push({
          at: now,
          score: Number(result.score) || 0,
          passed: Boolean(result.passed),
          findings: Array.isArray(result.findings) ? result.findings.map((finding) => ({
            code: finding.code,
            severity: finding.severity,
            message: finding.message
          })) : []
        });
        item.attempts = item.attempts.slice(-50);
        item.bestScore = Math.max(Number(item.bestScore) || 0, Number(result.score) || 0);
        item.passed = item.passed || Boolean(result.passed);
        item.lastActiveAt = now;
        persist();
        return clone(item);
      },
      markPracticeComplete(tutorialId) {
        const item = entry(tutorialId);
        item.practiceCompleted = true;
        item.lastActiveAt = new Date().toISOString();
        persist();
        return clone(item);
      },
      get(tutorialId) {
        return state.tutorials[String(tutorialId)] ? clone(state.tutorials[String(tutorialId)]) : null;
      },
      getAll() {
        return clone(state.tutorials);
      },
      summary() {
        const items = Object.values(state.tutorials);
        return {
          started: items.length,
          passed: items.filter((item) => item.passed).length,
          practiceCompleted: items.filter((item) => item.practiceCompleted).length,
          averageBestScore: items.length ? round(items.reduce((sum, item) => sum + Number(item.bestScore || 0), 0) / items.length, 1) : 0,
          updatedAt: state.updatedAt
        };
      },
      reset(tutorialId) {
        if (tutorialId == null) {
          state = { version: 1, updatedAt: new Date().toISOString(), tutorials: {} };
        } else delete state.tutorials[String(tutorialId)];
        persist();
        return clone(state);
      },
      snapshot() {
        return clone(state);
      }
    };
  }

  const ISSUE_FIXES = {
    exposure_dark: {
      title: '提亮并保留高光',
      automatic: true,
      tools: ['photo_apply_adjustment'],
      recipe: 'exposure-recovery',
      tutorialIds: ['exposure-triangle'],
      steps: [
        { tool: 'photo_apply_adjustment', args: { type: 'brightness-contrast', brightness: 18, contrast: 3 } },
        { tool: 'photo_assert', args: { type: 'max', path: 'document.highlight_clip', value: 0.06 } }
      ]
    },
    exposure_bright: {
      title: '压低曝光并找回层次',
      automatic: true,
      tools: ['photo_apply_adjustment'],
      recipe: 'highlight-recovery',
      tutorialIds: ['exposure-triangle'],
      steps: [
        { tool: 'photo_apply_adjustment', args: { type: 'brightness-contrast', brightness: -16, contrast: 5 } },
        { tool: 'photo_assert', args: { type: 'min', path: 'document.mean_luminance', value: 95 } }
      ]
    },
    highlight_clip: {
      title: '高光溢出：先换帧，再考虑局部恢复',
      automatic: false,
      tools: [],
      recipe: null,
      tutorialIds: ['exposure-triangle'],
      steps: []
    },
    shadow_clip: {
      title: '暗部死黑：先检查是否还能恢复',
      automatic: true,
      tools: ['photo_apply_adjustment'],
      recipe: 'shadow-recovery',
      tutorialIds: ['exposure-triangle', 'light-direction-quality'],
      steps: [
        { tool: 'photo_apply_adjustment', args: { type: 'brightness-contrast', brightness: 12, contrast: 2 } },
        { tool: 'photo_assert', args: { type: 'max', path: 'document.shadow_clip', value: 0.10 } }
      ]
    },
    motion_blur: {
      title: '运动模糊不能靠锐化救回，优先换更清晰帧',
      automatic: false,
      tools: [],
      recipe: null,
      tutorialIds: ['focus-and-depth'],
      steps: []
    },
    defocus: {
      title: '失焦：轻微锐化可收尾，严重失焦需重拍',
      automatic: true,
      tools: ['photo_apply_filter'],
      recipe: 'sharpness-review',
      tutorialIds: ['focus-and-depth'],
      steps: [
        { tool: 'photo_apply_filter', args: { filter: 'sharpen', intensity: 35 } },
        { tool: 'photo_assert', args: { type: 'min', path: 'document.sharpness', value: 45 } }
      ]
    },
    noise: {
      title: '降噪与细节的平衡',
      automatic: false,
      tools: [],
      recipe: null,
      tutorialIds: ['exposure-triangle'],
      steps: []
    },
    composition: {
      title: '裁切与边缘清理',
      automatic: false,
      tools: [],
      recipe: null,
      tutorialIds: ['composition-foundations'],
      steps: []
    },
    face_eyes: {
      title: '闭眼或表情不佳：优先换同组另一张',
      automatic: false,
      tools: [],
      recipe: null,
      tutorialIds: ['portrait-practice'],
      steps: []
    },
    text_missing: {
      title: '文字缺失或错误：OCR 定位后原位重绘',
      automatic: false,
      tools: ['photo_detect_text', 'photo_replace_text'],
      recipe: 'smart-text-edit',
      tutorialIds: ['editing-workflow'],
      steps: [
        { tool: 'photo_detect_text', args: {} },
        { tool: 'photo_replace_text', args: { match: '{{input.expectedText}}', text: '{{input.expectedText}}' } },
        { tool: 'photo_assert', args: { type: 'text_contains', expected: '{{input.expectedText}}' } }
      ]
    },
    privacy_risk: {
      title: '发布前脱敏与元数据清理',
      automatic: false,
      tools: ['photo_redact_sensitive'],
      recipe: 'privacy-redact',
      tutorialIds: ['export-backup'],
      steps: [
        { tool: 'photo_redact_sensitive', args: { types: ['phone', 'id', 'email', 'long_number'] } },
        { tool: 'photo_assert', args: { type: 'truthy', path: 'privacy.clean' } }
      ]
    },
    color_cast: {
      title: '校正白平衡与色彩',
      automatic: false,
      tools: ['photo_apply_adjustment'],
      recipe: 'white-balance',
      tutorialIds: ['light-direction-quality'],
      steps: [
        { tool: 'photo_apply_adjustment', args: { type: 'hue-saturation', hue: 0, saturation: 2, lightness: 0 } }
      ]
    }
  };

  function issueToFix(code, details) {
    const key = String(code || '');
    let effectiveKey = key;
    if (key === 'exposure_bias') {
      const verdict = details && details.exposure && details.exposure.verdict;
      if (verdict === 'underexposed') effectiveKey = 'exposure_dark';
      else if (verdict === 'overexposed') effectiveKey = 'exposure_bright';
    }
    const template = ISSUE_FIXES[effectiveKey] || null;
    if (!template) {
      return {
        code: key,
        title: '按原片事实人工复核',
        automatic: false,
        explanation: details && details.message ? String(details.message) : '当前问题没有安全的自动修复配方。',
        tools: [],
        recipe: null,
        tutorialIds: [],
        steps: []
      };
    }
    return {
      code: key,
      effectiveCode: effectiveKey,
      title: template.title,
      automatic: template.automatic === true,
      explanation: details && details.message ? String(details.message) : template.title,
      tools: template.tools.slice(),
      recipe: template.recipe,
      tutorialIds: template.tutorialIds.slice(),
      steps: clone(template.steps)
    };
  }

  function checkAssertion(assertion, context) {
    const src = isObject(assertion) ? assertion : {};
    const actual = src.path != null ? resolvePath(context, src.path) : src.actual;
    const expected = src.expected !== undefined ? src.expected : src.value;
    let ok = false;
    switch (src.type || src.op) {
      case 'truthy': ok = Boolean(actual); break;
      case 'falsy': ok = !actual; break;
      case 'exists': ok = actual != null; break;
      case 'equals':
      case 'equal': ok = actual === expected || String(actual) === String(expected); break;
      case 'not_equals':
      case 'not_equal': ok = !(actual === expected || String(actual) === String(expected)); break;
      case 'contains': ok = Array.isArray(actual) ? actual.includes(expected) : String(actual == null ? '' : actual).includes(String(expected)); break;
      case 'text_contains': ok = String(context.text || context.ocrText || '').includes(String(expected)); break;
      case 'min': ok = Number(actual) >= Number(expected); break;
      case 'max': ok = Number(actual) <= Number(expected); break;
      case 'range': ok = Number(actual) >= Number(src.min) && Number(actual) <= Number(src.max); break;
      case 'regex': ok = new RegExp(String(expected)).test(String(actual == null ? '' : actual)); break;
      default: ok = false;
    }
    return { ok, type: src.type || src.op || 'unknown', path: src.path || null, expected, actual, message: src.message || ('断言失败：' + (src.type || src.op || '未知')) };
  }

  function defaultFindings(tutorial, metrics) {
    const findings = [];
    const m = isObject(metrics) ? metrics : {};
    const ev = Number(m.exposureErrorStops);
    if (Number.isFinite(ev)) {
      if (ev <= -0.65) findings.push({ code: 'exposure_dark', severity: 'warning', message: '画面偏暗约 ' + Math.abs(round(ev, 2)) + ' EV', exposureErrorStops: round(ev, 2) });
      if (ev >= 0.65) findings.push({ code: 'exposure_bright', severity: 'warning', message: '画面偏亮约 ' + round(ev, 2) + ' EV', exposureErrorStops: round(ev, 2) });
    }
    if (Number(m.highlightClip) >= 0.08) findings.push({ code: 'highlight_clip', severity: 'warning', message: '高光溢出比例 ' + round(Number(m.highlightClip) * 100, 1) + '%' });
    if (Number(m.shadowClip) >= 0.10) findings.push({ code: 'shadow_clip', severity: 'warning', message: '暗部死黑比例 ' + round(Number(m.shadowClip) * 100, 1) + '%' });
    if (Number.isFinite(Number(m.motionBlurProbability)) && Number(m.motionBlurProbability) >= 0.62) findings.push({ code: 'motion_blur', severity: 'error', message: '方向性运动模糊概率较高，锐化只能收尾，不能替代重拍' });
    else if (Number.isFinite(Number(m.sharpness)) && Number(m.sharpness) < 40) findings.push({ code: 'defocus', severity: 'warning', message: '主体细节不足，检查对焦与快门' });
    if (Number.isFinite(Number(m.noise)) && Number(m.noise) < 45) findings.push({ code: 'noise', severity: 'warning', message: '噪点偏高，避免继续过度锐化' });
    if (Number.isFinite(Number(m.composition)) && Number(m.composition) < 45) findings.push({ code: 'composition', severity: 'warning', message: '主体靠近边缘或视觉重心不稳' });
    if (Number.isFinite(Number(m.colorCast)) && Math.abs(Number(m.colorCast)) > 18) findings.push({ code: 'color_cast', severity: 'warning', message: '画面存在明显色偏' });
    const requiredText = m.expectedText != null ? String(m.expectedText) : null;
    if (requiredText && !String(m.text || m.ocrText || '').includes(requiredText)) findings.push({ code: 'text_missing', severity: 'error', message: '未检测到预期文字：' + requiredText });
    if (m.privacyRisk === true) findings.push({ code: 'privacy_risk', severity: 'error', message: '检测到未脱敏的个人信息或元数据风险' });
    const evaluation = tutorial && tutorial.evaluation;
    if (isObject(evaluation) && Array.isArray(evaluation.assertions)) {
      for (const assertion of evaluation.assertions) {
        const checked = checkAssertion(assertion, {
          metrics: m,
          document: m,
          text: m.text || m.ocrText || '',
          ocrText: m.ocrText || ''
        });
        if (!checked.ok) {
          const next = {
          code: assertion.issueCode || ('assertion_' + (assertion.type || assertion.op || 'failed')),
          severity: assertion.severity || 'warning',
          message: assertion.message || checked.message
          };
          const existing = findings.findIndex((finding) => finding.code === next.code);
          if (existing >= 0) findings[existing] = Object.assign({}, findings[existing], next);
          else findings.push(next);
        }
      }
    }
    return findings;
  }

  function assessSubmission(tutorial, submission, options) {
    const opts = options || {};
    const input = isObject(submission) ? submission : {};
    const metrics = isObject(input.metrics) ? input.metrics : input;
    const findings = defaultFindings(tutorial, metrics);
    if (Array.isArray(input.findings)) {
      for (const finding of input.findings) {
        if (finding && finding.code && !findings.some((item) => item.code === finding.code)) findings.push({
          code: String(finding.code),
          severity: finding.severity || 'warning',
          message: String(finding.message || '')
        });
      }
    }
    const checklist = Array.isArray(input.checklist) ? input.checklist : [];
    const passedChecks = checklist.filter((item) => item === true || item && item.ok === true).length;
    const checklistScore = checklist.length ? passedChecks / checklist.length * 20 : 14;
    const exposurePenalty = Math.min(25, Math.abs(Number(metrics.exposureErrorStops) || 0) * 12 +
      Math.min(15, (Number(metrics.highlightClip) || 0) * 40) +
      Math.min(15, (Number(metrics.shadowClip) || 0) * 30));
    const sharpnessScore = Number.isFinite(Number(metrics.sharpness)) ? clamp(Number(metrics.sharpness), 0, 100) * 0.20 : 12;
    const compositionScore = Number.isFinite(Number(metrics.composition)) ? clamp(Number(metrics.composition), 0, 100) * 0.20 : 12;
    const noiseScore = Number.isFinite(Number(metrics.noise)) ? clamp(Number(metrics.noise), 0, 100) * 0.15 : 9;
    const raw = Math.max(0, 25 - exposurePenalty) + sharpnessScore + compositionScore + noiseScore + checklistScore;
    const errorPenalty = findings.filter((finding) => finding.severity === 'error').length * 8;
    const warningPenalty = findings.filter((finding) => finding.severity === 'warning').length * 2;
    const score = round(clamp(raw - errorPenalty - warningPenalty, 0, 100), 1);
    const critical = findings.some((finding) => finding.severity === 'error');
    const passed = score >= Number(opts.passScore == null ? 70 : opts.passScore) && !critical;
    const fixes = findings.map((finding) => issueToFix(finding.code, finding));
    const nextTutorialIds = Array.from(new Set(fixes.flatMap((fix) => fix.tutorialIds || [])));
    return {
      version: VERSION,
      tutorialId: tutorial && tutorial.id || null,
      score,
      passed,
      grade: score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 55 ? 'D' : 'E',
      findings: findings.map((finding) => {
        const fix = issueToFix(finding.code, finding);
        return Object.assign({}, finding, {
          why: fix.explanation,
          nextAction: fix.title,
          recipe: fix.recipe,
          tutorialIds: fix.tutorialIds
        });
      }),
      fixes,
      nextTutorialIds,
      summary: passed
        ? '达标：主要问题已解决，可以继续下一节或提交作品。'
        : findings.length
          ? '还差一步：先处理 ' + findings.slice(0, 2).map((finding) => finding.message).join('；')
          : '尚未达标，请补充检查项或重新拍摄后复测。'
    };
  }

  function createPracticeRecipe(tutorial, assessment, options) {
    const opts = options || {};
    const fixes = assessment && Array.isArray(assessment.fixes) ? assessment.fixes : [];
    const steps = [];
    const seen = new Set();
    for (const fix of fixes) {
      for (const step of fix.steps || []) {
        const key = JSON.stringify(step);
        if (seen.has(key)) continue;
        seen.add(key);
        steps.push(clone(step));
      }
    }
    if (!steps.length) {
      const practice = tutorial && tutorial.practice ? tutorial.practice : {};
      steps.push({
        tool: 'photo_get_document_state',
        args: { reason: 'review', practice: practice.title || (tutorial && tutorial.title) || '' }
      });
    }
    const tutorialId = tutorial && tutorial.id || 'tutorial';
    return {
      schema_version: 2,
      id: String(opts.id || ('learn-fix-' + tutorialId)),
      name: String(opts.name || ((tutorial && tutorial.title ? tutorial.title : '教程练习') + ' · 学评修')),
      description: '由 PhotoStudio 学-评-修闭环生成；先审阅步骤，再在新文件上执行。',
      version: '1.0.0',
      author: 'PhotoStudio Learning Loop',
      license: 'MIT',
      variables: {
        input: { width: 0, height: 0, expectedText: '' }
      },
      inputs: { accept: ['png', 'jpg', 'jpeg', 'webp'] },
      permissions: { network: false, overwrite: false, writeOutsideOutput: false, maxFiles: 10 },
      approval: { required: true, before: ['export', 'save', 'overwrite', 'batch'], note: '练习配方会修改副本；导出前请确认结果。' },
      steps,
      outputs: [{ suffix: '_learned', format: 'png' }],
      assertions: Array.isArray(opts.assertions) ? opts.assertions : [],
      report: { enabled: true, includeHtml: true, includeJson: true },
      on_fail: 'rollback',
      learning: {
        tutorialId,
        objective: tutorial && Array.isArray(tutorial.objectives) ? tutorial.objectives.slice(0, 3) : [],
        checklist: tutorial && tutorial.practice && Array.isArray(tutorial.practice.checklist) ? tutorial.practice.checklist.slice() : []
      }
    };
  }

  function nextLesson(tutorials, progress, currentId) {
    const list = Array.isArray(tutorials) ? tutorials : [];
    const state = progress && typeof progress.get === 'function' ? progress.getAll() : (progress || {});
    const currentIndex = list.findIndex((tutorial) => tutorial.id === currentId);
    const ordered = currentIndex >= 0 ? list.slice(currentIndex + 1).concat(list.slice(0, currentIndex + 1)) : list;
    for (const tutorial of ordered) {
      const item = state[tutorial.id];
      if (!item || !item.passed) return tutorial;
    }
    return list[0] || null;
  }

  function summarizeLearning(tutorials, store) {
    const list = Array.isArray(tutorials) ? tutorials : [];
    const progress = store && typeof store.getAll === 'function' ? store.getAll() : {};
    const total = list.length;
    const started = list.filter((tutorial) => progress[tutorial.id]).length;
    const passed = list.filter((tutorial) => progress[tutorial.id] && progress[tutorial.id].passed).length;
    const weak = list.filter((tutorial) => progress[tutorial.id] && progress[tutorial.id].bestScore < 70)
      .map((tutorial) => ({ id: tutorial.id, title: tutorial.title, score: progress[tutorial.id].bestScore }));
    return {
      total,
      started,
      passed,
      completionPercent: total ? round(passed / total * 100, 1) : 0,
      weak,
      next: nextLesson(list, progress, list.find((tutorial) => progress[tutorial.id] && !progress[tutorial.id].passed)?.id)
    };
  }

  return {
    VERSION,
    ISSUE_FIXES,
    createLearningStore,
    issueToFix,
    assessSubmission,
    createPracticeRecipe,
    nextLesson,
    summarizeLearning
  };
});
