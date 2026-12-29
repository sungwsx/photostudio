/*
 * PhotoStudio — safe, reversible one-click fixes for learn → assess → fix and
 * selection issue cards. Every fix runs on a flattened copy so the source
 * document stays untouched.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./learning-loop.js'), require('./best-photo.js'));
  } else {
    root.PhotoStudioQuickFix = factory(root.PhotoStudioLearningLoop, root.BestPhoto);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (LearningLoop, BestPhoto) {
  'use strict';

  const VERSION = '1.0.0';
  const TOOL_MAP = Object.freeze({
    photo_apply_adjustment: 'apply_adjustment',
    photo_apply_filter: 'apply_filter',
    photo_redact_sensitive: 'redact_sensitive',
    photo_detect_text: 'detect_text',
    photo_replace_text: 'replace_text',
    photo_crop_document: 'crop_document'
  });

  function clamp(value, min, max) {
    const number = Number(value);
    if (!Number.isFinite(number)) return min;
    return Math.max(min, Math.min(max, number));
  }

  function round(value, digits) {
    const scale = Math.pow(10, digits == null ? 2 : digits);
    return Math.round(Number(value || 0) * scale) / scale;
  }

  function safeName(value) {
    return String(value || 'photo').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || 'photo';
  }

  function fixForFinding(finding) {
    if (!LearningLoop || typeof LearningLoop.issueToFix !== 'function') {
      throw new Error('学—评—修模块未加载。');
    }
    const src = finding && typeof finding === 'object' ? finding : { code: String(finding || '') };
    return LearningLoop.issueToFix(src.code, src);
  }

  function isAutomatic(finding) {
    const fix = fixForFinding(finding);
    return Boolean(fix.automatic && Array.isArray(fix.steps) && fix.steps.some((step) => step && TOOL_MAP[step.tool]));
  }

  function executableSteps(finding) {
    const source = finding && typeof finding === 'object' ? finding : { code: String(finding || '') };
    const fix = fixForFinding(source);
    if (!fix.automatic) return [];
    const code = fix.effectiveCode || source.code;
    const exposure = source.exposure || {};
    const ev = Number(source.exposureErrorStops != null ? source.exposureErrorStops : exposure.evErrorStops);
    return (fix.steps || [])
      .filter((step) => step && TOOL_MAP[step.tool])
      .map((step) => {
        const args = Object.assign({}, step.args || {});
        if ((code === 'exposure_dark' || code === 'exposure_bright') && args.type === 'brightness-contrast') {
          if (Number.isFinite(ev)) {
            const currentMean = 128 * Math.pow(2, ev);
            const targetMean = code === 'exposure_dark' ? 104 : 144;
            const targetDelta = targetMean - currentMean;
            args.brightness = clamp(Math.round(targetDelta / 2.55), -60, 60);
            if (code === 'exposure_dark') args.brightness = Math.max(8, args.brightness);
            else args.brightness = Math.min(-8, args.brightness);
          }
          args.contrast = 0;
        }
        return { tool: TOOL_MAP[step.tool], args };
      });
  }

  function analysisMetrics(analysis) {
    const metrics = analysis && analysis.metrics ? analysis.metrics : {};
    const scores = analysis && analysis.scores ? analysis.scores : {};
    const meanLum = Number(metrics.meanLum);
    return {
      sharpness: Number(scores.sharpness) || 0,
      composition: Number(scores.composition) || 0,
      noise: Number(scores.noise) || 0,
      exposureErrorStops: Number.isFinite(meanLum) && meanLum > 0 ? Math.log2(meanLum / 128) : 0,
      highlightClip: Number(metrics.overRatio) || 0,
      shadowClip: Number(metrics.underRatio) || 0,
      colorCast: Number(metrics.colorCast) || 0,
      motionBlurProbability: 0
    };
  }

  function thumbnailCanvas(debug, source, maxEdge) {
    const edge = maxEdge || 256;
    const scale = Math.min(1, edge / Math.max(source.width, source.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const context = canvas.getContext('2d');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function capture(debug) {
    const doc = debug && typeof debug.activeDoc === 'function' ? debug.activeDoc() : null;
    if (!doc || typeof debug.composeDoc !== 'function') throw new Error('没有可分析的当前文档。');
    const merged = debug.composeDoc(doc, doc.width, doc.height, { noPreview: true });
    const thumb = thumbnailCanvas(debug, merged, 256);
    const image = thumb.getContext('2d').getImageData(0, 0, thumb.width, thumb.height);
    const analysis = BestPhoto && typeof BestPhoto.analyzeImageData === 'function'
      ? BestPhoto.analyzeImageData(image)
      : { scores: {}, metrics: {} };
    return {
      docId: doc.id,
      name: doc.name,
      width: doc.width,
      height: doc.height,
      dataUrl: merged.toDataURL('image/png'),
      imageData: { width: image.width, height: image.height, data: Array.from(image.data) },
      metrics: analysisMetrics(analysis),
      analysis
    };
  }

  function compareImageData(before, after) {
    if (!before || !after || !before.data || !after.data || before.width !== after.width || before.height !== after.height) {
      return { changedPixels: 0, changedRatio: 0, meanDelta: 0 };
    }
    let changedPixels = 0;
    let deltaSum = 0;
    const pixels = before.width * before.height;
    for (let index = 0; index < before.data.length; index += 4) {
      const delta = (
        Math.abs(before.data[index] - after.data[index]) +
        Math.abs(before.data[index + 1] - after.data[index + 1]) +
        Math.abs(before.data[index + 2] - after.data[index + 2])
      ) / 3;
      deltaSum += delta;
      if (delta >= 3) changedPixels++;
    }
    return {
      changedPixels,
      changedRatio: pixels ? round(changedPixels / pixels, 4) : 0,
      meanDelta: pixels ? round(deltaSum / pixels, 2) : 0
    };
  }

  function normalizeCode(code, finding) {
    if (code !== 'exposure_bias') return code;
    const verdict = finding && finding.exposure && finding.exposure.verdict;
    if (verdict === 'underexposed') return 'exposure_dark';
    if (verdict === 'overexposed') return 'exposure_bright';
    return code;
  }

  function findingStillPresent(assessment, finding) {
    const expected = normalizeCode(String(finding && finding.code || ''), finding);
    const codes = new Set((assessment && Array.isArray(assessment.findings) ? assessment.findings : []).map((item) => {
      if (item.code === 'exposure_dark' && item.message && item.message.includes('偏亮')) return 'exposure_bright';
      return normalizeCode(String(item.code || ''), finding);
    }));
    return codes.has(expected);
  }

  async function applyFinding(debug, finding, options) {
    const opts = options || {};
    const source = finding && typeof finding === 'object' ? Object.assign({}, finding) : { code: String(finding || '') };
    const fix = fixForFinding(source);
    const steps = executableSteps(source);
    if (!fix.automatic || !steps.length) {
      return {
        ok: false,
        automatic: false,
        code: source.code,
        error: fix.title || '这个问题没有安全的自动修复步骤，请按教程换帧或人工处理。',
        tutorialIds: fix.tutorialIds || [],
        manual: true
      };
    }
    if (!debug || !debug.ai || typeof debug.ai.runTool !== 'function') {
      return { ok: false, automatic: true, code: source.code, error: 'AI 工具执行器未加载。' };
    }
    let before;
    try {
      before = capture(debug);
    } catch (error) {
      return { ok: false, automatic: true, code: source.code, error: error && error.message ? error.message : String(error) };
    }
    const originalDocId = before.docId;
    const copyName = safeName(before.name) + (opts.copyLabel || ' · 修复副本') + '.png';
    try {
      await debug.openImageDataUrl(before.dataUrl, copyName, null);
    } catch (error) {
      return { ok: false, automatic: true, code: source.code, error: '无法创建修复副本：' + (error && error.message ? error.message : String(error)) };
    }
    const actions = [];
    for (const step of steps) {
      const result = await debug.ai.runTool(step.tool, step.args);
      actions.push({ tool: step.tool, args: step.args, ok: Boolean(result && result.ok), result });
      if (!result || result.ok === false) {
        return {
          ok: false,
          automatic: true,
          code: source.code,
          title: fix.title,
          error: ((result && result.error) || '自动修复步骤执行失败。') + ' 原图未改动；部分修改副本保留在当前窗口，可关闭。',
          actions,
          originalDocId,
          tutorialIds: fix.tutorialIds || []
        };
      }
    }
    let after;
    try {
      after = capture(debug);
    } catch (error) {
      return { ok: false, automatic: true, code: source.code, error: '修复后无法生成对比图：' + (error && error.message ? error.message : String(error)), actions };
    }
    const diff = compareImageData(before.imageData, after.imageData);
    const beforeAssessment = LearningLoop.assessSubmission(null, { metrics: before.metrics });
    const afterAssessment = LearningLoop.assessSubmission(null, { metrics: after.metrics });
    const beforeCodes = new Set((beforeAssessment.findings || []).map((item) => item.code));
    const introduced = (afterAssessment.findings || []).filter((item) => !beforeCodes.has(item.code));
    const blockingIntroduced = introduced.filter((item) => item.severity === 'error' || ['highlight_clip', 'exposure_bright', 'exposure_dark', 'shadow_clip'].includes(item.code));
    const resolved = !findingStillPresent(afterAssessment, source) && blockingIntroduced.length === 0;
    return {
      ok: true,
      version: VERSION,
      code: source.code,
      effectiveCode: fix.effectiveCode || source.code,
      title: fix.title,
      automatic: true,
      tutorialIds: fix.tutorialIds || [],
      originalDocId,
      docId: after.docId,
      before: { dataUrl: before.dataUrl, width: before.width, height: before.height, metrics: before.metrics },
      after: { dataUrl: after.dataUrl, width: after.width, height: after.height, metrics: after.metrics },
      diff,
      actions,
      resolved,
      introducedFindings: introduced,
      assessment: afterAssessment,
      beforeScore: beforeAssessment.score,
      afterScore: afterAssessment.score
    };
  }

  async function exportResult(result, options) {
    const opts = options || {};
    if (!result || result.ok === false || !result.after || !result.after.dataUrl) {
      return { ok: false, error: '没有可导出的修复结果。' };
    }
    if (!window.photoStudio || typeof window.photoStudio.exportImage !== 'function') {
      return { ok: false, error: '当前环境不支持导出。' };
    }
    const payload = {
      dataUrl: result.after.dataUrl,
      format: 'png',
      defaultName: safeName(result.title || 'quick-fix') + '-修复对比.png'
    };
    if (opts.filePath) payload.filePath = String(opts.filePath);
    const exported = await window.photoStudio.exportImage(payload);
    if (!exported || exported.canceled) return { ok: false, canceled: true };
    if (exported.error) return { ok: false, error: exported.error };
    return { ok: true, filePath: exported.filePath, name: exported.name };
  }

  return {
    VERSION,
    TOOL_MAP,
    fixForFinding,
    isAutomatic,
    executableSteps,
    analysisMetrics,
    capture,
    compareImageData,
    applyFinding,
    exportResult
  };
});
