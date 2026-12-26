/* PhotoStudio — Best Photo selection engine.
 *
 * Pure, deterministic, offline analysis of a burst of photos: no DOM, no canvas,
 * no network, no dependencies. Works in the Electron renderer (window.BestPhoto)
 * and in plain Node (require('./best-photo.js')) so it can be unit-tested.
 *
 * Input is always RGBA pixel data ({ width, height, data }) — the renderer
 * downscales each photo to a small working canvas before calling in.
 *
 * Metrics (each normalised to 0..100):
 *   sharpness   variance of the Laplacian of luminance (focus / motion blur)
 *   exposure    mean luminance near mid-grey, penalised for clipped highlights/shadows
 *   contrast    luminance spread (std dev + p5..p95 range)
 *   color       Hasler–Süsstrunk colourfulness
 *   composition saliency centroid near centre / rule-of-thirds, border clipping
 *   noise       residual sigma in flat regions
 *
 * rankPhotos() / rankAnalyses() add a within-batch relative sharpness term
 * (same-scene bursts differ mostly in focus), detect near-duplicate bursts with
 * a 64-bit difference hash, optionally blend AI scores, and write short
 * human-readable Chinese reasons and warnings for every photo.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BestPhoto = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '1.0.0';

  // Absolute-quality weights (sum = 1).
  const WEIGHTS = {
    sharpness: 0.32,
    exposure: 0.20,
    composition: 0.14,
    color: 0.14,
    noise: 0.10,
    contrast: 0.10
  };
  const RELATIVE_SHARPNESS_WEIGHT = 0.30; // ±points for within-batch sharpness (median = 0)
  const RELATIVE_SHARPNESS_SCALE = 0.5;   // log10(lapVar) difference that saturates the bonus
  const AI_WEIGHT = 0.60;                 // blend of AI (Magpie) score when present (AI is the holistic judge)
  const SIMILAR_MAX_DISTANCE = 6;         // dHash Hamming distance (0..64)
  const SKIN_MIN_RATIO = 0.04;            // heuristic portrait hint

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function round1(v) { return Math.round(v * 10) / 10; }
  function round3(v) { return Math.round(v * 1000) / 1000; }
  function pct(v) { return (Math.round(v * 1000) / 10) + '%'; }

  function percentileFromHist(hist, total, p) {
    const target = Math.max(1, Math.round(total * p));
    let acc = 0;
    for (let i = 0; i < hist.length; i++) {
      acc += hist[i];
      if (acc >= target) return i;
    }
    return hist.length - 1;
  }

  /* 64-bit difference hash: 9×8 grey samples, 8×8 left→right comparisons. */
  function computeDhash(lum, W, H) {
    const gw = 9, gh = 8;
    const cells = new Float64Array(gw * gh);
    const counts = new Uint32Array(gw * gh);
    for (let y = 0; y < H; y++) {
      const gy = Math.min(gh - 1, Math.floor(y * gh / H));
      for (let x = 0; x < W; x++) {
        const gx = Math.min(gw - 1, Math.floor(x * gw / W));
        const c = gy * gw + gx;
        cells[c] += lum[y * W + x];
        counts[c]++;
      }
    }
    const grid = new Float64Array(gw * gh);
    for (let i = 0; i < grid.length; i++) grid[i] = counts[i] ? cells[i] / counts[i] : 0;
    let hex = '';
    let nibble = 0, bits = 0;
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < 8; gx++) {
        const bit = grid[gy * gw + gx] > grid[gy * gw + gx + 1] ? 1 : 0;
        nibble = (nibble << 1) | bit;
        bits++;
        if (bits === 4) { hex += nibble.toString(16); nibble = 0; bits = 0; }
      }
    }
    return hex;
  }

  function hammingDistance(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) return 64;
    let d = 0;
    for (let i = 0; i < a.length; i++) {
      let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
      if (!Number.isFinite(x)) return 64;
      while (x) { d += x & 1; x >>= 1; }
    }
    return d;
  }

  function analyzeImageData(image) {
    if (!image || typeof image !== 'object') throw new Error('analyzeImageData: 缺少图像数据。');
    const W = Math.floor(Number(image.width) || 0);
    const H = Math.floor(Number(image.height) || 0);
    const data = image.data;
    if (!(W > 0 && H > 0)) throw new Error('analyzeImageData: 图像尺寸无效。');
    if (!data || data.length < W * H * 4) throw new Error('analyzeImageData: 需要 RGBA 像素数据。');
    const N = W * H;
    const lum = new Float32Array(N);
    const sat = new Float32Array(N);
    const hist = new Uint32Array(256);
    const residualHist = new Uint32Array(129);
    let sumLum = 0, over = 0, under = 0, sumSat = 0;
    let sumRg = 0, sumYb = 0, sumRg2 = 0, sumYb2 = 0;
    let skinCount = 0, skinSumX = 0, skinSumY = 0;

    for (let y = 0, i = 0, p = 0; y < H; y++) {
      for (let x = 0; x < W; x++, i++, p += 4) {
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        lum[i] = l;
        const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
        const s = mx > 0 ? (mx - mn) / mx : 0;
        sat[i] = s;
        sumSat += s;
        hist[Math.round(l)]++;
        sumLum += l;
        if (l >= 250) over++;
        else if (l <= 5) under++;
        const rg = r - g;
        const yb = 0.5 * (r + g) - b;
        sumRg += rg; sumYb += yb;
        sumRg2 += rg * rg; sumYb2 += yb * yb;
        // Skin-tone heuristic (YCbCr) — only used as a soft portrait hint.
        if (l > 60) {
          const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          if (cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173) { skinCount++; skinSumX += x; skinSumY += y; }
        }
      }
    }

    const meanLum = sumLum / N;
    let varLum = 0;
    for (let i = 0; i < N; i++) { const d = lum[i] - meanLum; varLum += d * d; }
    varLum /= N;
    const stdLum = Math.sqrt(varLum);
    const p5 = percentileFromHist(hist, N, 0.05);
    const p95 = percentileFromHist(hist, N, 0.95);

    // Laplacian variance (interior pixels).
    let lapSum = 0, lapSum2 = 0, lapCount = 0;
    for (let y = 1; y < H - 1; y++) {
      const row = y * W;
      for (let x = 1; x < W - 1; x++) {
        const i = row + x;
        const lap = 4 * lum[i] - lum[i - 1] - lum[i + 1] - lum[i - W] - lum[i + W];
        lapSum += lap; lapSum2 += lap * lap; lapCount++;
      }
    }
    const lapMean = lapCount ? lapSum / lapCount : 0;
    const lapVar = lapCount ? Math.max(0, lapSum2 / lapCount - lapMean * lapMean) : 0;

    // Noise: residual against the local 5-pixel average, measured in flat areas.
    let flatSum2 = 0, flatCount = 0, interior = 0;
    const edge = new Float32Array(N);
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        const localMean = (lum[i - 1] + lum[i + 1] + lum[i - W] + lum[i + W] + lum[i]) / 5;
        const gx = lum[i + 1] - lum[i - 1];
        const gy = lum[i + W] - lum[i - W];
        const grad = Math.abs(gx) + Math.abs(gy);
        edge[i] = grad;
        const residual = lum[i] - localMean;
        interior++;
        const absR = Math.min(128, Math.round(Math.abs(residual)));
        residualHist[absR]++;
        if (grad < 10) { flatSum2 += residual * residual; flatCount++; }
      }
    }
    let noiseSigma = 0;
    if (flatCount >= Math.max(16, N * 0.01)) {
      // residual variance for white noise is 0.8·σ² with this 5-tap average
      noiseSigma = Math.sqrt(flatSum2 / flatCount / 0.8);
    } else if (interior > 0) {
      // Busy image with no flat area: robust lower-quartile of |residual|.
      const q = percentileFromHist(residualHist, interior, 0.25);
      noiseSigma = q * 1.4826;
    }

    // Saliency weight: edges above the noise floor, boosted where colour is saturated.
    // The floor keeps random sensor noise from scattering the saliency centroid.
    let sw = 0, swx = 0, swy = 0, borderW = 0;
    const bx = Math.max(1, Math.round(W * 0.05));
    const by = Math.max(1, Math.round(H * 0.05));
    const edgeNoiseFloor = 3.5 * noiseSigma;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        const e = edge[i] - edgeNoiseFloor;
        if (e <= 0) continue;
        const w = e * (0.35 + sat[i]);
        sw += w; swx += w * x; swy += w * y;
        if (x < bx || x >= W - bx || y < by || y >= H - by) borderW += w;
      }
    }

    const skinRatio = skinCount / N;

    // White noise adds ~20·σ² to the Laplacian variance (lap = 4c − Σ4 neighbours).
    // Subtract that expected contribution so a noisy frame cannot masquerade as sharp.
    const noiseLapContribution = 20 * noiseSigma * noiseSigma;
    const lapVarSignal = Math.max(0, lapVar - noiseLapContribution);

    // ---- subscores (0..100) ----
    const sharpness = clamp((Math.log10(lapVarSignal + 1) - 0.8) / 2.4, 0, 1) * 100;

    const meanPenalty = Math.abs(meanLum - 128) / 128;
    const clipPenalty = Math.min(1, (over / N + under / N) / 0.20);
    const exposure = clamp(1 - 0.75 * meanPenalty - 0.35 * clipPenalty, 0, 1) * 100;

    // Noise inflates both the standard deviation and the percentile range; remove
    // the expected noise contribution before scoring contrast.
    const stdSignal = Math.sqrt(Math.max(0, varLum - noiseSigma * noiseSigma));
    const rangeSignal = Math.max(0, (p95 - p5) - 2.56 * noiseSigma);
    const contrast = clamp(0.55 * clamp(stdSignal / 60, 0, 1) + 0.45 * clamp(rangeSignal / 200, 0, 1), 0, 1) * 100;

    const meanRg = sumRg / N, meanYb = sumYb / N;
    const varRg = Math.max(0, sumRg2 / N - meanRg * meanRg);
    const varYb = Math.max(0, sumYb2 / N - meanYb * meanYb);
    const colorfulness = Math.sqrt(varRg + varYb) + 0.3 * Math.sqrt(meanRg * meanRg + meanYb * meanYb);
    const color = clamp(colorfulness / 70, 0, 1) * 100;

    const noise = clamp(1 - noiseSigma / 12, 0, 1) * 100;

    // Composition from the saliency centroid.
    let composition = 50;
    let salX = 0.5, salY = 0.5, idealLabel = 'none';
    let subject = 'none';
    if (sw > 1e-6 && W > 2 && H > 2) {
      salX = swx / sw / (W - 1);
      salY = swy / sw / (H - 1);
      if (skinRatio >= SKIN_MIN_RATIO) {
        // Portrait: blend in the skin-region centroid so the person anchors the frame.
        const sx = skinSumX / skinCount / (W - 1);
        const sy = skinSumY / skinCount / (H - 1);
        salX = 0.5 * salX + 0.5 * sx;
        salY = 0.5 * salY + 0.5 * sy;
      }
      const ideals = [
        { x: 0.5, y: 0.5, label: '中心' },
        { x: 1 / 3, y: 1 / 3, label: '三分线' },
        { x: 2 / 3, y: 1 / 3, label: '三分线' },
        { x: 1 / 3, y: 2 / 3, label: '三分线' },
        { x: 2 / 3, y: 2 / 3, label: '三分线' }
      ];
      let bestD = Infinity;
      for (const p of ideals) {
        const d = Math.hypot(salX - p.x, salY - p.y);
        if (d < bestD) { bestD = d; idealLabel = p.label; }
      }
      const proximity = clamp(1 - bestD / 0.30, 0, 1);
      const borderFrac = sw > 0 ? borderW / sw : 0;
      composition = clamp(100 * proximity - 25 * clamp(borderFrac / 0.25, 0, 1), 0, 100);
      subject = salX < 0.38 ? 'left' : salX > 0.62 ? 'right' : salY < 0.38 ? 'top' : salY > 0.62 ? 'bottom' : 'center';
    }

    const scores = {
      sharpness: round1(sharpness),
      exposure: round1(exposure),
      composition: round1(composition),
      color: round1(color),
      noise: round1(noise),
      contrast: round1(contrast)
    };
    const total = round1(
      WEIGHTS.sharpness * scores.sharpness +
      WEIGHTS.exposure * scores.exposure +
      WEIGHTS.composition * scores.composition +
      WEIGHTS.color * scores.color +
      WEIGHTS.noise * scores.noise +
      WEIGHTS.contrast * scores.contrast
    );

    const tags = [];
    if (skinRatio >= SKIN_MIN_RATIO) tags.push('人像');
    if (over / N > 0.08) tags.push('高光溢出');
    if (under / N > 0.08) tags.push('暗部死黑');

    return {
      version: VERSION,
      width: W,
      height: H,
      scores,
      metrics: {
        lapVar: round3(lapVar),
        lapVarSignal: round3(lapVarSignal),
        meanLum: round1(meanLum),
        overRatio: round3(over / N),
        underRatio: round3(under / N),
        stdLum: round1(stdLum),
        p5,
        p95,
        colorfulness: round1(colorfulness),
        meanSaturation: round3(sumSat / N),
        noiseSigma: round1(noiseSigma),
        saliencyX: round3(salX),
        saliencyY: round3(salY),
        subject,
        ideal: idealLabel,
        skinRatio: round3(skinRatio)
      },
      total,
      tags,
      dhash: computeDhash(lum, W, H)
    };
  }

  function normalizeEntries(entries) {
    if (!Array.isArray(entries)) throw new Error('rankAnalyses: 需要照片数组。');
    return entries.map((e, i) => {
      const src = e && typeof e === 'object' ? e : {};
      return {
        id: String(src.id != null && src.id !== '' ? src.id : ('photo-' + (i + 1))),
        name: String(src.name || src.id || ('照片 ' + (i + 1))),
        path: src.path || null,
        analysis: src.analysis
      };
    });
  }

  function normalizeAiScores(ai) {
    const out = new Map();
    if (!ai) return out;
    const list = Array.isArray(ai) ? ai : (typeof ai === 'object' ? Object.keys(ai).map((k) => (ai[k] && typeof ai[k] === 'object' ? Object.assign({ id: k }, ai[k]) : { id: k, score: ai[k] })) : []);
    for (const item of list) {
      if (!item || item.id == null) continue;
      const score = Number(item.score);
      if (!Number.isFinite(score)) continue;
      out.set(String(item.id), {
        score: round1(clamp(score, 0, 100)),
        reason: String(item.reason || item.comment || '').slice(0, 240)
      });
    }
    return out;
  }

  function buildGroups(entries, threshold) {
    const parent = entries.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra; };
    const maxDist = threshold == null ? SIMILAR_MAX_DISTANCE : Number(threshold);
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const a = entries[i].analysis, b = entries[j].analysis;
        if (!a || !b || !a.dhash || !b.dhash) continue;
        if (hammingDistance(a.dhash, b.dhash) <= maxDist) union(i, j);
      }
    }
    const byRoot = new Map();
    for (let i = 0; i < entries.length; i++) {
      const r = find(i);
      if (!byRoot.has(r)) byRoot.set(r, []);
      byRoot.get(r).push(i);
    }
    return Array.from(byRoot.values()).filter((g) => g.length > 1).map((g) => g.map((i) => entries[i].id));
  }

  function buildReasons(entry, ctx) {
    const a = entry.analysis;
    const s = a.scores, m = a.metrics;
    const reasons = [];
    const warnings = [];
    const isMaxSharp = ctx.maxLap > 0 && m.lapVarSignal >= ctx.maxLap - 1e-9;
    if (s.sharpness >= 70) reasons.push('清晰度高（细节 ' + Math.round(s.sharpness) + ' 分' + (isMaxSharp ? '，组内最清晰' : '') + '）');
    else if (isMaxSharp) reasons.push('组内最清晰（细节 ' + Math.round(s.sharpness) + ' 分）');
    if (s.exposure >= 75) reasons.push('曝光均衡（平均亮度 ' + Math.round(m.meanLum / 2.55) + '%，过曝 ' + pct(m.overRatio) + '）');
    if (s.composition >= 70) reasons.push('构图稳（主体靠近' + (m.ideal === 'none' ? '画面主体' : m.ideal) + '）');
    if (s.color >= 70) reasons.push('色彩丰富');
    if (s.noise >= 75) reasons.push('画面干净（噪点低）');
    if (s.contrast >= 70) reasons.push('对比度适中');
    if (!reasons.length) reasons.push('各项指标均衡');

    if (s.sharpness < 40) warnings.push('偏模糊');
    if (s.exposure < 50) warnings.push(m.meanLum < 110 ? '偏暗' : m.meanLum > 150 ? '偏亮' : '曝光欠佳');
    if (m.overRatio > 0.08) warnings.push('高光过曝 ' + pct(m.overRatio));
    if (m.underRatio > 0.08) warnings.push('暗部死黑 ' + pct(m.underRatio));
    if (s.noise < 45) warnings.push('噪点偏多');
    if (s.contrast < 35) warnings.push('对比不足（发灰）');
    if (s.color < 20) warnings.push('色彩偏淡');
    if (s.composition < 40) warnings.push('主体偏边 / 构图散');
    return { reasons, warnings };
  }

  function rankAnalyses(entries, options) {
    const opts = options || {};
    const list = normalizeEntries(entries);
    if (!list.length) throw new Error('rankAnalyses: 至少需要 1 张照片。');
    for (const e of list) {
      if (!e.analysis || !e.analysis.scores || !e.analysis.metrics) throw new Error('rankAnalyses: 照片 "' + e.name + '" 缺少分析结果。');
    }
    const ids = new Set();
    for (const e of list) { if (ids.has(e.id)) throw new Error('rankAnalyses: 照片 id 重复：' + e.id); ids.add(e.id); }

    const sharpRaw = list.map((e) => Math.log10((e.analysis.metrics.lapVarSignal != null ? e.analysis.metrics.lapVarSignal : e.analysis.metrics.lapVar || 0) + 1));
    const sortedRaw = sharpRaw.slice().sort((a, b) => a - b);
    const mid = Math.floor(sortedRaw.length / 2);
    const medianRaw = sortedRaw.length % 2 ? sortedRaw[mid] : (sortedRaw[mid - 1] + sortedRaw[mid]) / 2;
    const maxLap = Math.max.apply(null, list.map((e) => e.analysis.metrics.lapVarSignal != null ? e.analysis.metrics.lapVarSignal : e.analysis.metrics.lapVar || 0));
    const aiMap = normalizeAiScores(opts.aiScores || opts.ai);

    const items = list.map((e, i) => {
      const a = e.analysis;
      // 50 = batch median sharpness; a 3× lapVar difference (±0.5 log10) saturates at 0/100.
      const relSharp = clamp(50 + (sharpRaw[i] - medianRaw) / RELATIVE_SHARPNESS_SCALE * 50, 0, 100);
      const localTotal = list.length > 1
        ? clamp(a.total + RELATIVE_SHARPNESS_WEIGHT * (relSharp - 50), 0, 100)
        : a.total;
      const ai = aiMap.get(e.id) || null;
      const total = ai ? (1 - AI_WEIGHT) * localTotal + AI_WEIGHT * ai.score : localTotal;
      return {
        id: e.id, name: e.name, path: e.path,
        total: round1(total),
        localTotal: round1(localTotal),
        relativeSharpness: round1(relSharp),
        scores: a.scores,
        metrics: a.metrics,
        tags: a.tags || [],
        dhash: a.dhash,
        width: a.width, height: a.height,
        ai: ai ? { score: ai.score, reason: ai.reason } : null
      };
    });

    items.sort((a, b) => {
      if (b.total !== a.total) return b.total - a.total;
      const al = a.metrics.lapVarSignal != null ? a.metrics.lapVarSignal : a.metrics.lapVar;
      const bl = b.metrics.lapVarSignal != null ? b.metrics.lapVarSignal : b.metrics.lapVar;
      if (bl !== al) return bl - al;
      return String(a.name).localeCompare(String(b.name), 'zh-CN') || String(a.id).localeCompare(String(b.id));
    });

    const groupsIdx = buildGroups(list, opts.similarThreshold);
    // Map group membership to ranked ids for readable warnings.
    const rankOf = new Map(items.map((it, idx) => [it.id, idx + 1]));
    const groupById = new Map();
    const groups = groupsIdx.map((idsInGroup) => {
      const ranked = idsInGroup.slice().sort((a, b) => (rankOf.get(a) || 999) - (rankOf.get(b) || 999));
      const g = { ids: ranked, names: ranked.map((id) => (items.find((it) => it.id === id) || {}).name || id), bestId: ranked[0] };
      ranked.forEach((id) => groupById.set(id, g));
      return g;
    });

    const ctx = { maxLap };
    const ranking = items.map((it, idx) => {
      const rank = idx + 1;
      const { reasons, warnings } = buildReasons({ analysis: it }, ctx);
      const g = groupById.get(it.id);
      const similarTo = g ? g.ids.filter((id) => id !== it.id).map((id) => {
        const other = items.find((x) => x.id === id) || {};
        return { id, name: other.name || id, rank: rankOf.get(id) || null };
      }) : [];
      if (similarTo.length) warnings.push('与 ' + similarTo.map((o) => '#' + o.rank + '「' + o.name + '」').join('、') + ' 高度相似（连拍重复）');
      const entry = {
        rank,
        id: it.id,
        name: it.name,
        path: it.path,
        total: it.total,
        localTotal: it.localTotal,
        relativeSharpness: it.relativeSharpness,
        scores: it.scores,
        metrics: it.metrics,
        tags: it.tags,
        reasons,
        warnings,
        similarTo,
        ai: it.ai,
        dhash: it.dhash,
        width: it.width,
        height: it.height
      };
      return entry;
    });

    const best = ranking[0];
    const bestGroup = groupById.get(best.id);
    let summary = '推荐「' + best.name + '」（' + best.total + ' 分）：' + best.reasons.slice(0, 2).join('，');
    if (bestGroup) summary += '；另有 ' + (bestGroup.ids.length - 1) + ' 张与最佳高度相似，建议只保留最佳一张。';
    if (aiMap.size) summary += '（已结合 AI 精排）';

    return {
      ok: true,
      count: ranking.length,
      bestId: best.id,
      bestName: best.name,
      bestScore: best.total,
      ranking,
      groups,
      summary,
      aiApplied: aiMap.size > 0,
      weights: Object.assign({}, WEIGHTS),
      similarThreshold: opts.similarThreshold == null ? SIMILAR_MAX_DISTANCE : Number(opts.similarThreshold)
    };
  }

  /* items: [{ id, name, width, height, data, path? }] with raw RGBA data. */
  function rankPhotos(items, options) {
    if (!Array.isArray(items) || !items.length) throw new Error('rankPhotos: 至少需要 1 张照片。');
    const analyzed = items.map((it, i) => {
      const src = it && typeof it === 'object' ? it : {};
      let analysis;
      try { analysis = analyzeImageData({ width: src.width, height: src.height, data: src.data }); }
      catch (err) { throw new Error('无法分析照片「' + (src.name || src.id || ('#' + (i + 1))) + '」：' + (err && err.message ? err.message : String(err))); }
      return {
        id: src.id != null && src.id !== '' ? String(src.id) : ('photo-' + (i + 1)),
        name: src.name || src.id || ('照片 ' + (i + 1)),
        path: src.path || null,
        analysis
      };
    });
    return rankAnalyses(analyzed, options);
  }

  function explainAnalysis(analysis) {
    if (!analysis || !analysis.scores) return '';
    const s = analysis.scores;
    return '综合 ' + analysis.total + ' 分 · 清晰 ' + Math.round(s.sharpness) + ' · 曝光 ' + Math.round(s.exposure) +
      ' · 构图 ' + Math.round(s.composition) + ' · 色彩 ' + Math.round(s.color) +
      ' · 噪点 ' + Math.round(s.noise) + ' · 对比 ' + Math.round(s.contrast);
  }

  return {
    VERSION,
    WEIGHTS,
    RELATIVE_SHARPNESS_WEIGHT,
    RELATIVE_SHARPNESS_SCALE,
    AI_WEIGHT,
    SIMILAR_MAX_DISTANCE,
    analyzeImageData,
    rankPhotos,
    rankAnalyses,
    dhash: (image) => {
      const a = analyzeImageData(image);
      return a.dhash;
    },
    hammingDistance,
    explainAnalysis
  };
});
