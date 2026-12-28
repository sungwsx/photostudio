/*
 * PhotoStudio selection v2.
 *
 * Pure, deterministic, offline helpers layered on top of best-photo.js. The
 * module accepts already-decoded RGBA pixels and lightweight face/EXIF facts so
 * the renderer, CLI and tests share one implementation without a model server.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./best-photo.js'));
  else root.PhotoStudioSelectionV2 = factory(root.BestPhoto);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (BestPhoto) {
'use strict';

if (!BestPhoto) throw new Error('PhotoStudio Selection v2 需要先加载 best-photo.js。');

const VERSION = '2.0.0';

const PRESETS = Object.freeze({
  portrait: {
    label: '人像',
    weights: { quality: 0.18, face: 0.24, eyes: 0.18, expression: 0.12, motionBlur: 0.12, exposure: 0.10, noise: 0.06 }
  },
  event: {
    label: '活动',
    weights: { quality: 0.20, face: 0.16, eyes: 0.12, expression: 0.16, motionBlur: 0.16, exposure: 0.12, noise: 0.08 }
  },
  landscape: {
    label: '风光',
    weights: { quality: 0.26, face: 0.02, eyes: 0.02, expression: 0.02, motionBlur: 0.12, exposure: 0.34, noise: 0.22 }
  },
  wildlife: {
    label: '鸟/生态',
    weights: { quality: 0.26, face: 0.06, eyes: 0.12, expression: 0.06, motionBlur: 0.26, exposure: 0.12, noise: 0.12 }
  },
  product: {
    label: '商品图',
    weights: { quality: 0.38, face: 0.00, eyes: 0.00, expression: 0.00, motionBlur: 0.08, exposure: 0.30, noise: 0.24 }
  }
});

const DEFAULT_FACE = Object.freeze({
  closedEyeProbability: 0,
  squintProbability: 0,
  expressionScore: 70,
  quality: 70,
  smile: 0.5,
  eyesOpen: null,
  confidence: 1
});

function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function round(value, digits) {
  const scale = Math.pow(10, digits == null ? 1 : digits);
  return Math.round(Number(value || 0) * scale) / scale;
}

function mean(values) {
  const list = (values || []).map(Number).filter(Number.isFinite);
  return list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : 0;
}

function normalizeFace(face, index) {
  const src = face && typeof face === 'object' ? face : {};
  const closed = clamp(src.closedEyeProbability != null ? src.closedEyeProbability : (src.eyesOpen === false ? 1 : DEFAULT_FACE.closedEyeProbability), 0, 1);
  const squint = clamp(src.squintProbability != null ? src.squintProbability : 0, 0, 1);
  const expression = clamp(src.expressionScore != null ? src.expressionScore : DEFAULT_FACE.expressionScore, 0, 100);
  const quality = clamp(src.quality != null ? src.quality : DEFAULT_FACE.quality, 0, 100);
  const smile = clamp(src.smile != null ? src.smile : DEFAULT_FACE.smile, 0, 1);
  const confidence = clamp(src.confidence != null ? src.confidence : DEFAULT_FACE.confidence, 0, 1);
  return {
    index: index == null ? 0 : index,
    bbox: src.bbox || null,
    confidence,
    closedEyeProbability: round(closed, 3),
    squintProbability: round(squint, 3),
    expressionScore: round(expression, 1),
    quality: round(quality, 1),
    smile: round(smile, 3),
    eyesOpen: closed < 0.5,
    warning: closed >= 0.65 ? '疑似闭眼' : (squint >= 0.75 ? '疑似眯眼' : null)
  };
}

function aggregateFaces(faces) {
  const normalized = (Array.isArray(faces) ? faces : []).map(normalizeFace);
  if (!normalized.length) {
    return {
      count: 0,
      faces: [],
      closedEyes: 0,
      squintFaces: 0,
      quality: 70,
      expression: 70,
      eyes: 85,
      warning: null
    };
  }
  const visible = normalized.filter((face) => face.confidence >= 0.35);
  const active = visible.length ? visible : normalized;
  const closedEyes = active.filter((face) => face.closedEyeProbability >= 0.5).length;
  const squintFaces = active.filter((face) => face.squintProbability >= 0.75).length;
  const faceQuality = mean(active.map((face) => face.quality));
  const expression = mean(active.map((face) => face.expressionScore));
  const openEyes = 100 * (1 - mean(active.map((face) => face.closedEyeProbability)));
  const eyes = clamp(openEyes - squintFaces * 5, 0, 100);
  let warning = null;
  if (closedEyes > 0) warning = closedEyes + ' 张人脸疑似闭眼';
  else if (squintFaces > 0) warning = squintFaces + ' 张人脸疑似眯眼';
  return {
    count: normalized.length,
    visibleCount: visible.length,
    faces: normalized,
    closedEyes,
    squintFaces,
    quality: round(faceQuality, 1),
    expression: round(expression, 1),
    eyes: round(eyes, 1),
    warning
  };
}

function directionalEnergy(image) {
  if (!image || !image.data || !(image.width > 2 && image.height > 2)) return null;
  const width = Math.floor(image.width);
  const height = Math.floor(image.height);
  const data = image.data;
  let horizontal = 0;
  let vertical = 0;
  let diagonalA = 0;
  let diagonalB = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = (y * width + x) * 4;
      const center = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      const leftP = p - 4;
      const rightP = p + 4;
      const upP = p - width * 4;
      const downP = p + width * 4;
      const left = 0.299 * data[leftP] + 0.587 * data[leftP + 1] + 0.114 * data[leftP + 2];
      const right = 0.299 * data[rightP] + 0.587 * data[rightP + 1] + 0.114 * data[rightP + 2];
      const up = 0.299 * data[upP] + 0.587 * data[upP + 1] + 0.114 * data[upP + 2];
      const down = 0.299 * data[downP] + 0.587 * data[downP + 1] + 0.114 * data[downP + 2];
      const gx = right - left;
      const gy = down - up;
      const lapH = 2 * center - left - right;
      const lapV = 2 * center - up - down;
      const d1P = p - (width + 1) * 4;
      const d2P = p + (width + 1) * 4;
      const d3P = p - (width - 1) * 4;
      const d4P = p + (width - 1) * 4;
      const d1 = 0.299 * data[d1P] + 0.587 * data[d1P + 1] + 0.114 * data[d1P + 2];
      const d2 = 0.299 * data[d2P] + 0.587 * data[d2P + 1] + 0.114 * data[d2P + 2];
      const d3 = 0.299 * data[d3P] + 0.587 * data[d3P + 1] + 0.114 * data[d3P + 2];
      const d4 = 0.299 * data[d4P] + 0.587 * data[d4P + 1] + 0.114 * data[d4P + 2];
      horizontal += gx * gx + lapH * lapH;
      vertical += gy * gy + lapV * lapV;
      diagonalA += Math.pow(d2 - d1, 2);
      diagonalB += Math.pow(d4 - d3, 2);
      count++;
    }
  }
  if (!count) return null;
  const h = horizontal / count;
  const v = vertical / count;
  const total = h + v + 1e-9;
  const anisotropy = Math.abs(h - v) / total;
  const dominant = h >= v ? 'horizontal' : 'vertical';
  return {
    horizontalEnergy: round(h, 3),
    verticalEnergy: round(v, 3),
    diagonalEnergy: round((diagonalA + diagonalB) / (2 * count), 3),
    anisotropy: round(anisotropy, 3),
    dominantDirection: dominant
  };
}

function exposureStops(analysis, metadata) {
  const metrics = analysis && analysis.metrics ? analysis.metrics : {};
  const meta = metadata && typeof metadata === 'object' ? metadata : {};
  const target = Number(meta.targetMeanLum) || 128;
  const meanLum = Number(metrics.meanLum);
  const evErrorStops = Number.isFinite(meanLum) && meanLum > 0 ? Math.log2(meanLum / target) : null;
  const highlightClip = Number(metrics.overRatio) || 0;
  const shadowClip = Number(metrics.underRatio) || 0;
  let verdict = 'balanced';
  if (highlightClip >= 0.08) verdict = 'clipped_highlights';
  else if (shadowClip >= 0.10) verdict = 'clipped_shadows';
  else if (evErrorStops != null && evErrorStops <= -0.75) verdict = 'underexposed';
  else if (evErrorStops != null && evErrorStops >= 0.75) verdict = 'overexposed';
  return {
    evErrorStops: evErrorStops == null ? null : round(evErrorStops, 2),
    highlightClip: round(highlightClip, 3),
    shadowClip: round(shadowClip, 3),
    verdict
  };
}

function analyzeFrame(entry) {
  const src = entry && typeof entry === 'object' ? entry : {};
  let base = src.analysis || null;
  let directional = src.directional || null;
  if (!base && src.image) base = BestPhoto.analyzeImageData(src.image);
  if (!directional && src.image) directional = directionalEnergy(src.image);
  if (!base) {
    base = {
      scores: {
        sharpness: clamp(src.scores && src.scores.sharpness != null ? src.scores.sharpness : 60, 0, 100),
        exposure: clamp(src.scores && src.scores.exposure != null ? src.scores.exposure : 60, 0, 100),
        noise: clamp(src.scores && src.scores.noise != null ? src.scores.noise : 60, 0, 100),
        contrast: clamp(src.scores && src.scores.contrast != null ? src.scores.contrast : 60, 0, 100),
        composition: clamp(src.scores && src.scores.composition != null ? src.scores.composition : 60, 0, 100),
        color: clamp(src.scores && src.scores.color != null ? src.scores.color : 60, 0, 100)
      },
      metrics: src.metrics || {},
      total: clamp(src.total != null ? src.total : 60, 0, 100),
      tags: src.tags || [],
      dhash: src.dhash || null,
      width: src.width || 0,
      height: src.height || 0
    };
  }
  const faces = aggregateFaces(src.faces);
  const exposure = exposureStops(base, src.metadata);
  const sharpness = clamp(base.scores && base.scores.sharpness, 0, 100);
  const noise = clamp(base.scores && base.scores.noise, 0, 100);
  const anisotropy = directional ? directional.anisotropy : 0;
  const lowDetail = sharpness < 48;
  const motionBlurProbability = clamp((lowDetail ? 0.45 : 0.08) + anisotropy * (lowDetail ? 0.5 : 0.18), 0, 1);
  const blurType = motionBlurProbability >= 0.62
    ? 'motion'
    : (sharpness < 42 ? 'defocus' : 'none');
  const motionBlurScore = round(clamp(100 - motionBlurProbability * 85, 0, 100), 1);
  const noiseScore = round(noise, 1);
  const sharpnessScore = round(sharpness, 1);
  const exposureScore = round(clamp((base.scores && base.scores.exposure) - Math.max(0, Math.abs(exposure.evErrorStops || 0) - 0.25) * 8, 0, 100), 1);
  const issues = [];
  if (faces.warning) issues.push({ code: 'face_eyes', severity: faces.closedEyes ? 'error' : 'warning', message: faces.warning });
  if (blurType === 'motion') issues.push({ code: 'motion_blur', severity: 'error', message: '检测到明显方向性运动模糊，优先换一张更清晰的连拍' });
  else if (blurType === 'defocus') issues.push({ code: 'defocus', severity: 'warning', message: '整体细节不足，画面偏模糊或可能失焦' });
  if (exposure.verdict === 'clipped_highlights') issues.push({ code: 'highlight_clip', severity: 'warning', message: '高光过曝，检查是否需要降低曝光或换包围曝光帧' });
  if (exposure.verdict === 'clipped_shadows') issues.push({ code: 'shadow_clip', severity: 'warning', message: '暗部死黑，必要时用曝光包围/HDR 组恢复' });
  if (exposure.verdict === 'underexposed' || exposure.verdict === 'overexposed') issues.push({ code: 'exposure_bias', severity: 'warning', message: exposure.verdict === 'underexposed' ? '画面偏暗约 ' + Math.abs(exposure.evErrorStops) + ' EV' : '画面偏亮约 ' + Math.abs(exposure.evErrorStops) + ' EV' });
  if (noiseScore < 45) issues.push({ code: 'noise', severity: 'warning', message: '噪点偏高，保留细节与降噪之间需要权衡' });
  return {
    id: String(src.id != null ? src.id : (base.id || '')),
    name: String(src.name || src.id || ''),
    path: src.path || base.path || null,
    base,
    faces,
    exposure,
    directional: directional || { anisotropy: 0, dominantDirection: null },
    motionBlurProbability: round(motionBlurProbability, 3),
    scores: Object.assign({}, base.scores || {}, {
      quality: round(base.total != null ? base.total : mean(Object.values(base.scores || {})), 1),
      face: faces.quality,
      eyes: faces.eyes,
      expression: faces.expression,
      motionBlur: motionBlurScore,
      sharpness: sharpnessScore,
      exposure: exposureScore,
      noise: noiseScore
    }),
    blurType,
    issues,
    metadata: src.metadata || {},
    metrics: base.metrics || {},
    tags: base.tags || [],
    dhash: base.dhash || null,
    width: base.width || src.width || 0,
    height: base.height || src.height || 0
  };
}

function captureGapMs(a, b) {
  const ta = Date.parse((a && a.metadata && (a.metadata.timestamp || a.metadata.captureTime)) || '');
  const tb = Date.parse((b && b.metadata && (b.metadata.timestamp || b.metadata.captureTime)) || '');
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return null;
  return Math.abs(ta - tb);
}

function exposureValue(entry) {
  const meta = entry && entry.metadata ? entry.metadata : {};
  const bias = Number(meta.exposureBias);
  if (Number.isFinite(bias)) return bias;
  const shutter = Number(meta.shutterSeconds || meta.exposureTime);
  const aperture = Number(meta.fNumber || meta.aperture);
  const iso = Number(meta.iso || meta.ISO);
  if (shutter > 0 && aperture > 0 && iso > 0) return Math.log2((aperture * aperture) / shutter) - Math.log2(iso / 100);
  return null;
}

function aspectRatio(entry) {
  const width = Number(entry && (entry.width || entry.base && entry.base.width));
  const height = Number(entry && (entry.height || entry.base && entry.base.height));
  return width > 0 && height > 0 ? width / height : null;
}

function classifySequences(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const groups = [];
  const used = new Set();
  for (let i = 0; i < list.length; i++) {
    if (used.has(i)) continue;
    const seed = list[i];
    const members = [i];
    used.add(i);
    const seedMeta = seed.metadata || {};
    const explicit = String(seedMeta.sequenceType || seedMeta.captureMode || '').toLowerCase();
    for (let j = i + 1; j < list.length; j++) {
      if (used.has(j)) continue;
      const other = list[j];
      const gap = captureGapMs(seed, other);
      const sameScene = seed.base && other.base && seed.base.dhash && other.base.dhash
        ? BestPhoto.hammingDistance(seed.base.dhash, other.base.dhash) <= 8
        : false;
      const evA = exposureValue(seed);
      const evB = exposureValue(other);
      const evGap = evA != null && evB != null ? Math.abs(evA - evB) : 0;
      const arA = aspectRatio(seed);
      const arB = aspectRatio(other);
      const sameAspect = arA && arB ? Math.abs(arA - arB) < 0.04 : false;
      const explicitMatch = explicit && String((other.metadata || {}).sequenceType || (other.metadata || {}).captureMode || '').toLowerCase() === explicit;
      const nearInTime = gap != null && gap <= 15000;
      const isBracket = explicitMatch && /bracket|hdr|exposure/.test(explicit) || (nearInTime && sameScene && evGap >= 0.5);
      const isPanorama = explicitMatch && /panorama|pano/.test(explicit) || (nearInTime && /panorama|pano/.test(explicit) && sameAspect);
      const isSimilar = explicitMatch || (nearInTime && sameScene && sameAspect && evGap < 0.5);
      if (isBracket || isPanorama || isSimilar) {
        members.push(j);
        used.add(j);
      }
    }
    if (members.length > 1) {
      const evs = members.map((idx) => exposureValue(list[idx])).filter((value) => value != null);
      const evRange = evs.length ? Math.max.apply(null, evs) - Math.min.apply(null, evs) : 0;
      let kind = 'similar';
      if (explicit && /panorama|pano/.test(explicit)) kind = 'panorama';
      else if (/hdr/.test(explicit)) kind = 'hdr';
      else if (/bracket/.test(explicit)) kind = 'exposure_bracket';
      else if (evRange >= 2) kind = 'hdr';
      else if (evRange >= 0.5) kind = 'exposure_bracket';
      groups.push({
        id: 'seq_' + (groups.length + 1),
        kind,
        protected: kind === 'panorama' || kind === 'hdr' || kind === 'exposure_bracket',
        ids: members.map((idx) => list[idx].id),
        exposureRangeStops: round(evRange, 2),
        advice: kind === 'hdr' ? '保留整个 HDR 组，不要按单张得分淘汰' :
          kind === 'exposure_bracket' ? '保留包围曝光组，交给后续合成或选最佳曝光' :
            kind === 'panorama' ? '保留全景序列，按拍摄顺序合并' :
              '相似连拍建议只保留最佳一张，其余标记为备选'
      });
    }
  }
  return groups;
}

function normalizePreset(name) {
  const key = String(name || 'event').toLowerCase();
  return PRESETS[key] ? { id: key, label: PRESETS[key].label, weights: Object.assign({}, PRESETS[key].weights) } : null;
}

function normalizeWeights(weights) {
  const out = {};
  const keys = Object.keys(PRESETS.event.weights);
  let total = 0;
  for (const key of keys) {
    const value = Math.max(0, Number(weights && weights[key]) || 0);
    out[key] = value;
    total += value;
  }
  if (!total) return normalizeWeights(PRESETS.event.weights);
  for (const key of keys) out[key] = round(out[key] / total, 6);
  return out;
}

function learnStyleWeights(feedback, options) {
  const opts = options || {};
  const preset = normalizePreset(opts.preset || 'event') || normalizePreset('event');
  const prior = normalizeWeights(opts.priorWeights || preset.weights);
  const strength = clamp(opts.strength == null ? 0.5 : opts.strength, 0, 0.85);
  const rows = (Array.isArray(feedback) ? feedback : []).filter((row) => row && row.features && ['keep', 'reject', 'star'].includes(row.decision));
  if (!rows.length) {
    return {
      weights: prior,
      confidence: 0,
      samples: 0,
      kept: 0,
      rejected: 0,
      notes: ['尚无足够反馈，继续使用题材预设']
    };
  }
  const keys = Object.keys(prior);
  const keepRows = rows.filter((row) => row.decision !== 'reject');
  const rejectRows = rows.filter((row) => row.decision === 'reject');
  const raw = {};
  for (const key of keys) {
    const keptMean = mean(keepRows.map((row) => clamp(row.features[key], 0, 100)));
    const rejectedMean = mean(rejectRows.map((row) => clamp(row.features[key], 0, 100)));
    const separation = rejectRows.length && keepRows.length ? (keptMean - rejectedMean) / 100 : 0;
    const priorWeight = prior[key];
    raw[key] = Math.max(0.001, priorWeight * (1 + separation * 1.8));
  }
  const learned = normalizeWeights(raw);
  const confidence = clamp(rows.length / 20, 0.08, 0.92);
  const blend = confidence * strength;
  const blended = {};
  for (const key of keys) blended[key] = round(prior[key] * (1 - blend) + learned[key] * blend, 6);
  return {
    weights: normalizeWeights(blended),
    confidence: round(confidence, 2),
    samples: rows.length,
    kept: keepRows.length,
    rejected: rejectRows.length,
    notes: ['个人风格只调整权重，不改变画面事实与安全保护']
  };
}

function scoreFrame(frame, weights) {
  const normalized = normalizeWeights(weights);
  let total = 0;
  for (const key of Object.keys(normalized)) total += normalized[key] * clamp(frame.scores[key], 0, 100);
  return round(total, 1);
}

function applyStyleAndRank(entries, options) {
  const opts = options || {};
  const preset = normalizePreset(opts.preset || 'event') || normalizePreset('event');
  const learned = opts.styleWeights || learnStyleWeights(opts.feedback || [], { preset: preset.id, priorWeights: opts.priorWeights });
  const weights = normalizeWeights(learned.weights || preset.weights);
  const analyzed = (Array.isArray(entries) ? entries : []).map(analyzeFrame);
  const sequences = classifySequences(analyzed);
  const protectedIds = new Set();
  for (const group of sequences) if (group.protected) group.ids.forEach((id) => protectedIds.add(id));
  const aiRaw = opts.aiScores || opts.ai || {};
  const aiById = new Map();
  if (Array.isArray(aiRaw)) {
    for (const item of aiRaw) if (item && item.id != null) aiById.set(String(item.id), item);
  } else if (aiRaw && typeof aiRaw === 'object') {
    for (const key of Object.keys(aiRaw)) {
      const item = aiRaw[key];
      aiById.set(String(key), item && typeof item === 'object' ? Object.assign({ id: key }, item) : { id: key, score: item });
    }
  }
  const aiWeight = Number(BestPhoto && BestPhoto.AI_WEIGHT);
  const blendAi = Number.isFinite(aiWeight) ? clamp(aiWeight, 0, 0.5) : 0.25;
  const ranked = analyzed.map((frame) => {
    const localTotal = scoreFrame(frame, weights);
    const ai = aiById.get(String(frame.id)) || null;
    const aiScore = ai && Number.isFinite(Number(ai.score)) ? clamp(Number(ai.score), 0, 100) : null;
    const score = aiScore == null ? localTotal : round((1 - blendAi) * localTotal + blendAi * aiScore, 1);
    const warnings = frame.issues.map((issue) => issue.message);
    const isProtected = protectedIds.has(frame.id);
    return Object.assign({}, frame, {
      total: score,
      localTotal,
      ai: aiScore == null ? null : {
        score: aiScore,
        reason: String(ai.reason || ai.comment || '').slice(0, 240)
      },
      protected: isProtected,
      reasons: buildReasons(frame, score),
      warnings,
      recommendation: isProtected ? 'sequence_keep' : (score >= 70 ? 'keep' : score >= 50 ? 'review' : 'reject')
    });
  }).sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    return String(a.name || a.id).localeCompare(String(b.name || b.id), 'zh-CN') || String(a.id).localeCompare(String(b.id));
  });
  ranked.forEach((item, index) => { item.rank = index + 1; });
  return {
    ok: true,
    version: VERSION,
    preset: preset.id,
    presetLabel: preset.label,
    weights,
    style: {
      confidence: learned.confidence || 0,
      samples: learned.samples || 0,
      notes: learned.notes || []
    },
    ranking: ranked,
    bestId: ranked.length ? ranked[0].id : null,
    sequences,
    groups: sequences.map((group) => group.ids.slice()),
    protectedIds: Array.from(protectedIds),
    summary: ranked.length ? '按「' + preset.label + '」标准推荐「' + (ranked[0].name || ranked[0].id) + '」' : '没有可分析的照片'
  };
}

function buildReasons(frame, score) {
  const reasons = [];
  if (frame.scores.quality >= 72) reasons.push('整体质量稳定');
  if (frame.faces.count && frame.faces.eyes >= 85 && !frame.faces.closedEyes) reasons.push('人脸眼睛状态正常');
  if (frame.faces.count && frame.scores.expression >= 75) reasons.push('表情自然');
  if (frame.motionBlurProbability < 0.25) reasons.push('没有明显运动模糊');
  if (frame.exposure.evErrorStops != null && Math.abs(frame.exposure.evErrorStops) <= 0.35) reasons.push('曝光接近目标');
  if (frame.scores.noise >= 70) reasons.push('噪点控制良好');
  if (!reasons.length) reasons.push('综合得分 ' + score + '，建议结合原始尺寸复核');
  return reasons;
}

function blindOrder(items, seed) {
  const seedText = String(seed || 'photostudio');
  return (Array.isArray(items) ? items : []).map((item, index) => {
    const key = seedText + '|' + String(item.id != null ? item.id : index);
    let hash = 2166136261;
    for (let i = 0; i < key.length; i++) {
      hash ^= key.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return { item, key: hash >>> 0, index };
  }).sort((a, b) => a.key - b.key || a.index - b.index).map((entry) => entry.item);
}

function createBlindReview(items, options) {
  const opts = options || {};
  const ordered = blindOrder(items, opts.seed);
  return {
    id: String(opts.id || 'blind_' + Date.now().toString(36)),
    createdAt: opts.now || new Date().toISOString(),
    seed: String(opts.seed || 'photostudio'),
    rounds: ordered.map((item, index) => ({
      position: index + 1,
      photoId: String(item.id),
      modelScore: item.total != null ? Number(item.total) : null,
      modelDecision: item.recommendation || (item.total >= 70 ? 'keep' : 'reject'),
      userDecision: null,
      reason: ''
    }))
  };
}

function submitBlindReview(review, position, decision, reason) {
  const next = JSON.parse(JSON.stringify(review || {}));
  const normalized = ['keep', 'reject', 'skip'].includes(decision) ? decision : 'skip';
  const round = (next.rounds || []).find((item) => item.position === Number(position));
  if (!round) throw new Error('盲评轮次不存在：' + position);
  round.userDecision = normalized;
  round.reason = String(reason || '').slice(0, 500);
  round.reviewedAt = new Date().toISOString();
  return next;
}

function summarizeBlindReview(review) {
  const rounds = (review && Array.isArray(review.rounds) ? review.rounds : []).filter((round) => round.userDecision && round.userDecision !== 'skip');
  let agreed = 0;
  const disagreements = [];
  for (const round of rounds) {
    const modelKeep = ['keep', 'sequence_keep'].includes(round.modelDecision);
    const userKeep = round.userDecision === 'keep';
    if (modelKeep === userKeep) agreed++;
    else disagreements.push({
      photoId: round.photoId,
      modelDecision: round.modelDecision,
      userDecision: round.userDecision,
      modelScore: round.modelScore,
      reason: round.reason || ''
    });
  }
  return {
    total: rounds.length,
    agreed,
    disagreed: disagreements.length,
    agreementRate: rounds.length ? round(agreed / rounds.length * 100, 1) : 0,
    disagreements,
    calibrationHint: disagreements.length
      ? '用分歧样本调整题材预设或个人风格权重，不要直接降低安全阈值'
      : '当前模型判断与盲评一致，可继续积累反馈'
  };
}

function xmlEscape(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
}

function xmlUnescape(value) {
  return String(value || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function normalizeMetadata(input) {
  const src = input && typeof input === 'object' ? input : {};
  const keywords = Array.isArray(src.keywords) ? src.keywords.map(String) : String(src.keywords || '').split(/[,;，；]/).map((value) => value.trim()).filter(Boolean);
  const rating = src.rating == null ? null : Math.round(clamp(src.rating, 0, 5));
  return {
    rating,
    label: src.label == null ? null : String(src.label).slice(0, 64),
    title: src.title == null ? null : String(src.title).slice(0, 256),
    headline: src.headline == null ? null : String(src.headline).slice(0, 256),
    description: src.description == null ? null : String(src.description).slice(0, 2000),
    caption: src.caption == null ? null : String(src.caption).slice(0, 2000),
    creator: src.creator == null ? null : String(src.creator).slice(0, 256),
    rights: src.rights == null ? null : String(src.rights).slice(0, 1000),
    instructions: src.instructions == null ? null : String(src.instructions).slice(0, 1000),
    city: src.city == null ? null : String(src.city).slice(0, 128),
    country: src.country == null ? null : String(src.country).slice(0, 128),
    keywords: Array.from(new Set(keywords)).slice(0, 64)
  };
}

function buildXmpPacket(input) {
  const meta = normalizeMetadata(input);
  const attrs = [];
  const elements = [];
  if (meta.rating != null) attrs.push('xmp:Rating="' + meta.rating + '"');
  if (meta.label) attrs.push('xmp:Label="' + xmlEscape(meta.label) + '"');
  if (meta.creator) elements.push('<dc:creator><rdf:Seq><rdf:li>' + xmlEscape(meta.creator) + '</rdf:li></rdf:Seq></dc:creator>');
  if (meta.title) elements.push('<dc:title><rdf:Alt><rdf:li xml:lang="x-default">' + xmlEscape(meta.title) + '</rdf:li></rdf:Alt></dc:title>');
  if (meta.description || meta.caption) elements.push('<dc:description><rdf:Alt><rdf:li xml:lang="x-default">' + xmlEscape(meta.description || meta.caption) + '</rdf:li></rdf:Alt></dc:description>');
  if (meta.headline) elements.push('<photoshop:Headline>' + xmlEscape(meta.headline) + '</photoshop:Headline>');
  if (meta.rights) elements.push('<dc:rights><rdf:Alt><rdf:li xml:lang="x-default">' + xmlEscape(meta.rights) + '</rdf:li></rdf:Alt></dc:rights>');
  if (meta.instructions) elements.push('<photoshop:Instructions>' + xmlEscape(meta.instructions) + '</photoshop:Instructions>');
  if (meta.city) elements.push('<photoshop:City>' + xmlEscape(meta.city) + '</photoshop:City>');
  if (meta.country) elements.push('<photoshop:Country>' + xmlEscape(meta.country) + '</photoshop:Country>');
  if (meta.keywords.length) {
    elements.push('<dc:subject><rdf:Bag>' + meta.keywords.map((word) => '<rdf:li>' + xmlEscape(word) + '</rdf:li>').join('') + '</rdf:Bag></dc:subject>');
  }
  return '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="PhotoStudio Selection v2">\n' +
    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/">\n' +
    '  <rdf:Description rdf:about="" ' + attrs.join(' ') + '>\n' +
    elements.map((element) => '   ' + element).join('\n') + (elements.length ? '\n' : '') +
    '  </rdf:Description>\n' +
    ' </rdf:RDF>\n' +
    '</x:xmpmeta>\n' +
    '<?xpacket end="w"?>';
}

function extractTag(text, pattern) {
  const match = String(text || '').match(pattern);
  return match ? xmlUnescape(match[1]).trim() : null;
}

function extractXmpMetadata(xmp) {
  const text = String(xmp || '');
  const keywordsBlock = (text.match(/<dc:subject>[\s\S]*?<\/dc:subject>/i) || [''])[0];
  const keywords = [];
  const keywordPattern = /<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/gi;
  let keywordMatch;
  while ((keywordMatch = keywordPattern.exec(keywordsBlock))) keywords.push(xmlUnescape(keywordMatch[1]).trim());
  const ratingRaw = extractTag(text, /xmp:Rating="([^"]+)"/i);
  return normalizeMetadata({
    rating: ratingRaw == null ? null : Number(ratingRaw),
    label: extractTag(text, /xmp:Label="([^"]+)"/i),
    title: extractTag(text, /<dc:title>[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i),
    description: extractTag(text, /<dc:description>[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i),
    headline: extractTag(text, /<photoshop:Headline>([\s\S]*?)<\/photoshop:Headline>/i),
    creator: extractTag(text, /<dc:creator>[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i) || extractTag(text, /dc:creator="([^"]+)"/i),
    rights: extractTag(text, /<dc:rights>[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i),
    instructions: extractTag(text, /<photoshop:Instructions>([\s\S]*?)<\/photoshop:Instructions>/i),
    city: extractTag(text, /<photoshop:City>([\s\S]*?)<\/photoshop:City>/i),
    country: extractTag(text, /<photoshop:Country>([\s\S]*?)<\/photoshop:Country>/i),
    keywords
  });
}

function mergeXmpMetadata(existingXmp, patch) {
  const base = extractXmpMetadata(existingXmp);
  const next = normalizeMetadata(Object.assign({}, base, patch || {}));
  return { metadata: next, xmp: buildXmpPacket(next) };
}

function csvEscape(value) {
  const text = String(value == null ? '' : value);
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function selectionManifestCsv(entries) {
  const rows = [['id', 'name', 'decision', 'score', 'rating', 'keywords', 'notes']];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const decision = entry.decision || entry.recommendation || (entry.keep === true ? 'keep' : entry.keep === false ? 'reject' : '');
    const meta = normalizeMetadata(entry.metadata || {});
    rows.push([
      entry.id || '',
      entry.name || '',
      decision,
      entry.total != null ? entry.total : '',
      meta.rating == null ? '' : meta.rating,
      meta.keywords.join(';'),
      entry.notes || ''
    ]);
  }
  return rows.map((row) => row.map(csvEscape).join(',')).join('\r\n') + '\r\n';
}

function buildLightroomHandoff(entries, options) {
  const opts = options || {};
  const list = Array.isArray(entries) ? entries : [];
  const sidecars = list.map((entry) => {
    const decision = entry.decision || entry.recommendation || (entry.keep === true ? 'keep' : entry.keep === false ? 'reject' : '');
    const rating = entry.metadata && entry.metadata.rating != null
      ? entry.metadata.rating
      : decision === 'keep' || decision === 'sequence_keep' ? 4 : decision === 'review' ? 2 : decision === 'reject' ? 1 : 0;
    const label = entry.metadata && entry.metadata.label
      ? entry.metadata.label
      : decision === 'keep' || decision === 'sequence_keep' ? 'Green' : decision === 'reject' ? 'Red' : 'Yellow';
    const xmp = buildXmpPacket(Object.assign({}, entry.metadata || {}, {
      rating,
      label,
      instructions: 'PhotoStudio selection: ' + decision
    }));
    return {
      photoId: String(entry.id),
      fileName: String(entry.name || entry.id).replace(/\.[^.]+$/, '') + '.xmp',
      rating,
      label,
      xmp
    };
  });
  return {
    format: 'photostudio-lightroom-handoff-v1',
    generatedAt: opts.now || new Date().toISOString(),
    sidecars,
    csv: selectionManifestCsv(list)
  };
}

return {
  VERSION,
  PRESETS,
  analyzeFrame,
  analyzeImage: (image, options) => analyzeFrame(Object.assign({ image }, options || {})),
  directionalEnergy,
  exposureStops,
  classifySequences,
  learnStyleWeights,
  rankPhotos: applyStyleAndRank,
  rankAnalyses: applyStyleAndRank,
  createBlindReview,
  submitBlindReview,
  summarizeBlindReview,
  buildXmpPacket,
  extractXmpMetadata,
  mergeXmpMetadata,
  selectionManifestCsv,
  buildLightroomHandoff
};
});
