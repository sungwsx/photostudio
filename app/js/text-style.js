/* PhotoStudio — 文字样式分析 + 智能改字渲染（P0 智能改字 / 锁版式改稿）。
 *
 * 纯本地像素分析，不联网、不改 DOM。由 js/app.js 的 analyze_text_style / replace_text
 * (auto_style / keep_layout) 调用；也可以直接在浏览器控制台或测试里用。
 *
 * 暴露 window.PhotoStudioTextStyle：
 *   analyze(img, bbox, { text })       → 估计 字号/字重/颜色/字间距/倾斜/背景/候选字体
 *   layoutPerChar(text, style, opts)   → 逐字排版计划（保持原字心与基线）
 *   drawStyledText(ctx, text, opts)    → 整行按估计样式绘制（字距/倾斜/宽度自适应）
 *   drawPerCharText(ctx, plan)         → 按逐字计划绘制（锁版式）
 *   fillBackground(ctx, cover, bg)     → 纯色或上下渐变背景
 *   summarize(style)                   → 一行中文摘要
 *   fontString(weight, size, family, italic)
 *
 * img = { data: Uint8ClampedArray RGBA, width, height }（ImageData 即可）。
 */
(function (global) {
  'use strict';

  const CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;
  const REF_SIZE = 48; // 候选字体匹配时的参考字号（px）

  // 笔画粗细比（stroke_px / font_size）→ 字重。校准自 macOS 系统字体 48px 渲染：
  // 400: 0.070–0.095 · 500: 0.108–0.124 · 600/700: 0.117–0.156（CJK 偏细、拉丁/数字偏粗）
  const WEIGHT_BOUNDS = [0.099, 0.113, 0.127];
  const STROKE_BIAS_PX = 0.35; // 抗锯齿/模糊会把阈值掩膜撑宽约半个像素，估算笔画时扣掉

  // cjk: 字体本身是否带中文字形（不带中文的字体渲染中文会回退到系统字体，候选匹配时要排除）
  const MAC_FONTS = [
    { family: 'PingFang SC', weights: [400, 500, 600], cjk: true },
    { family: 'Hiragino Sans GB', weights: [400, 600], cjk: true },
    { family: 'Heiti SC', weights: [400], cjk: true },
    { family: 'Songti SC', weights: [400, 700], cjk: true },
    { family: 'Arial Unicode MS', weights: [400], cjk: true },
    { family: 'Helvetica Neue', weights: [400, 700], cjk: false },
    { family: 'Arial', weights: [400, 700], cjk: false },
    { family: 'Menlo', weights: [400], cjk: false }
  ];
  const WIN_FONTS = [
    { family: 'Microsoft YaHei', weights: [400, 700], cjk: true },
    { family: 'DengXian', weights: [400, 700], cjk: true },
    { family: 'SimHei', weights: [400], cjk: true },
    { family: 'SimSun', weights: [400, 700], cjk: true },
    { family: 'KaiTi', weights: [400], cjk: true },
    { family: 'Segoe UI', weights: [400, 700], cjk: false },
    { family: 'Arial', weights: [400, 700], cjk: false },
    { family: 'Consolas', weights: [400], cjk: false }
  ];

  /* ---- small helpers ---- */

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function round(v, d) { const m = Math.pow(10, d == null ? 2 : d); return Math.round(v * m) / m; }
  function hex2(n) { n = clamp(Math.round(n), 0, 255); return (n < 16 ? '0' : '') + n.toString(16); }
  function rgbToHex(c) { return '#' + hex2(c.r) + hex2(c.g) + hex2(c.b); }
  function hexToRgb(hex) {
    let h = String(hex || '#000000').trim().replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h, 16);
    if (!isFinite(n)) return { r: 0, g: 0, b: 0 };
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  function median(arr) {
    if (!arr.length) return 0;
    const s = Array.prototype.slice.call(arr).sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function medianColor(list) {
    if (!list.length) return null;
    const rs = [], gs = [], bs = [];
    for (let i = 0; i < list.length; i++) { rs.push(list[i][0]); gs.push(list[i][1]); bs.push(list[i][2]); }
    return { r: Math.round(median(rs)), g: Math.round(median(gs)), b: Math.round(median(bs)) };
  }
  function colorDist(a, b) { return Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b)); }
  function compactText(text) {
    const s = String(text == null ? '' : text).replace(/\r?\n/g, '');
    return CJK_RE.test(s) ? s.replace(/\s+/g, '') : s;
  }
  function weightLabel(v) {
    if (v <= 400) return 'Regular';
    if (v <= 500) return 'Medium';
    if (v <= 600) return 'Semibold';
    return 'Bold';
  }
  function weightFromRatio(ratio) {
    if (ratio < WEIGHT_BOUNDS[0]) return 400;
    if (ratio < WEIGHT_BOUNDS[1]) return 500;
    if (ratio < WEIGHT_BOUNDS[2]) return 600;
    return 700;
  }
  function fontString(weight, size, family, italic) {
    const fam = String(family || 'Helvetica Neue').replace(/"/g, '');
    const w = clamp(Math.round(Number(weight) || 400), 100, 900);
    return (italic ? 'italic ' : '') + w + ' ' + Math.max(1, Number(size) || 24) + 'px "' + fam + '", "Helvetica Neue", Arial, sans-serif';
  }
  function defaultCreateCanvas(w, h) {
    if (typeof document !== 'undefined' && document.createElement) {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      return c;
    }
    throw new Error('没有可用的 canvas（请在浏览器/Electron 渲染进程里调用）。');
  }

  /* ---- background model (solid or vertical gradient) ---- */

  function bandPixels(img, x0, y0, x1, y1) {
    const data = img.data, W = img.width, H = img.height;
    const out = [];
    const ax = Math.max(0, x0), bx = Math.min(W, x1), ay = Math.max(0, y0), by = Math.min(H, y1);
    for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) {
      const i = (y * W + x) * 4;
      if (data[i + 3] < 128) continue;
      out.push([data[i], data[i + 1], data[i + 2]]);
    }
    return out;
  }

  function sampleBackground(img, b) {
    const band = clamp(Math.round(b.h * 0.22), 2, 8);
    const top = medianColor(bandPixels(img, b.x, b.y - band, b.x + b.w, b.y));
    const bottom = medianColor(bandPixels(img, b.x, b.y + b.h, b.x + b.w, b.y + b.h + band));
    const left = medianColor(bandPixels(img, b.x - band, b.y, b.x, b.y + b.h));
    const right = medianColor(bandPixels(img, b.x + b.w, b.y, b.x + b.w + band, b.y + b.h));
    let y0, y1, topC, botC;
    if (top && bottom) { y0 = b.y - band / 2; y1 = b.y + b.h + band / 2; topC = top; botC = bottom; }
    else if (top) { y0 = b.y - band / 2; y1 = b.y + b.h; topC = top; botC = top; }
    else if (bottom) { y0 = b.y; y1 = b.y + b.h + band / 2; topC = bottom; botC = bottom; }
    else {
      let side = null;
      if (left && right) side = { r: Math.round((left.r + right.r) / 2), g: Math.round((left.g + right.g) / 2), b: Math.round((left.b + right.b) / 2) };
      else side = left || right || { r: 255, g: 255, b: 255 };
      y0 = b.y; y1 = b.y + b.h; topC = side; botC = side;
    }
    const delta = colorDist(topC, botC);
    const gradient = delta >= 6;
    const mid = gradient
      ? { r: Math.round((topC.r + botC.r) / 2), g: Math.round((topC.g + botC.g) / 2), b: Math.round((topC.b + botC.b) / 2) }
      : topC;
    return {
      type: gradient ? 'gradient' : 'solid',
      top: rgbToHex(topC), bottom: rgbToHex(botC), color: rgbToHex(mid),
      delta: Math.round(delta), y0: round(y0, 1), y1: round(y1, 1)
    };
  }

  function bgColorAt(bg, y) {
    const a = hexToRgb(bg.top), b = hexToRgb(bg.bottom);
    const span = Math.max(1e-6, bg.y1 - bg.y0);
    const t = clamp((y - bg.y0) / span, 0, 1);
    return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
  }

  function fillBackground(ctx, cover, bg) {
    if (bg && bg.type === 'gradient' && bg.delta >= 6 && bg.top && bg.bottom) {
      const a = bgColorAt(bg, cover.y), b = bgColorAt(bg, cover.y + cover.h);
      const g = ctx.createLinearGradient(0, cover.y, 0, cover.y + cover.h);
      g.addColorStop(0, rgbToHex(a));
      g.addColorStop(1, rgbToHex(b));
      ctx.fillStyle = g;
    } else {
      ctx.fillStyle = (bg && bg.color) || '#ffffff';
    }
    ctx.fillRect(cover.x, cover.y, cover.w, cover.h);
  }

  /* ---- histogram / line fit / correlation ---- */

  function otsu(hist, total) {
    if (!total) return 0;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = -1, bestT = 0;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; bestT = t; }
    }
    return bestT;
  }

  function theilSen(points, key) {
    const n = points.length;
    if (n < 4) return null;
    let pts = points;
    if (n > 80) {
      pts = [];
      for (let i = 0; i < 80; i++) pts.push(points[Math.round(i * (n - 1) / 79)]);
    }
    const slopes = [];
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[j].x - pts[i].x;
      if (dx > 0) slopes.push((pts[j][key] - pts[i][key]) / dx);
    }
    if (!slopes.length) return null;
    const slope = median(slopes);
    const intercept = median(pts.map((p) => p[key] - slope * p.x));
    const mad = median(pts.map((p) => Math.abs(p[key] - (slope * p.x + intercept))));
    return { slope, intercept, mad };
  }

  function pickLineFit(botFit, topFit) {
    if (!botFit && !topFit) return null;
    if (botFit && topFit) {
      if (Math.abs(botFit.slope - topFit.slope) <= 0.05) return botFit;
      return botFit.mad <= topFit.mad * 1.5 + 0.5 ? botFit : topFit;
    }
    return botFit || topFit;
  }

  function ncc(a, b) {
    const n = a.length;
    if (!n || b.length !== n) return 0;
    let sa = 0, sb = 0;
    for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; }
    const ma = sa / n, mb = sb / n;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
    if (da <= 0 || db <= 0) return 0;
    return num / Math.sqrt(da * db);
  }

  function resampleAlpha(alpha, sw, sh, dw, dh) {
    const out = new Float32Array(dw * dh);
    if (!sw || !sh || !dw || !dh) return out;
    for (let y = 0; y < dh; y++) {
      const fy = (y + 0.5) * sh / dh - 0.5;
      const y0 = clamp(Math.floor(fy), 0, sh - 1), y1 = clamp(y0 + 1, 0, sh - 1);
      const wy = clamp(fy - y0, 0, 1);
      for (let x = 0; x < dw; x++) {
        const fx = (x + 0.5) * sw / dw - 0.5;
        const x0 = clamp(Math.floor(fx), 0, sw - 1), x1 = clamp(x0 + 1, 0, sw - 1);
        const wx = clamp(fx - x0, 0, 1);
        const a = alpha[y0 * sw + x0] * (1 - wx) + alpha[y0 * sw + x1] * wx;
        const b = alpha[y1 * sw + x0] * (1 - wx) + alpha[y1 * sw + x1] * wx;
        out[y * dw + x] = a * (1 - wy) + b * wy;
      }
    }
    return out;
  }

  function hashAlpha(alpha) {
    let h = 2166136261;
    for (let i = 0; i < alpha.length; i++) { h ^= Math.round(alpha[i] * 255); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  /* ---- font rendering helpers ---- */

  function inkOfAlpha(data, cw, ch) {
    let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
    for (let y = 0; y < ch; y++) {
      const row = y * cw * 4;
      for (let x = 0; x < cw; x++) {
        if (data[row + x * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
    }
    if (x1 < 0) return null;
    return { x0, y0, x1: x1 + 1, y1: y1 + 1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  // 把 text 渲染到离屏画布，返回墨迹 alpha 位图与相对笔位（pen origin，alphabetic 基线）的偏移。
  function renderInk(text, family, weight, size, ls, italic, createCanvas, align) {
    const n = Math.max(1, Array.from(String(text)).length);
    const pad = Math.ceil(size * 0.5) + 4;
    const cw = Math.min(6000, Math.ceil(size * (n * 1.25 + 2) + Math.abs(ls) * n + pad * 2));
    const ch = Math.min(1200, Math.ceil(size * 2.4 + pad * 2));
    const c = createCanvas(cw, ch);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, cw, ch);
    ctx.font = fontString(weight, size, family, italic);
    if ('letterSpacing' in ctx) ctx.letterSpacing = (Number(ls) || 0) + 'px';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = align === 'center' ? 'center' : 'left';
    ctx.fillStyle = '#000';
    const ox = align === 'center' ? Math.round(cw / 2) : pad;
    const oy = Math.round(pad + size * 1.4);
    ctx.fillText(String(text), ox, oy);
    const img = ctx.getImageData(0, 0, cw, ch);
    const b = inkOfAlpha(img.data, cw, ch);
    if (!b) return null;
    const alpha = new Float32Array(b.w * b.h);
    for (let y = 0; y < b.h; y++) {
      for (let x = 0; x < b.w; x++) alpha[y * b.w + x] = img.data[((b.y0 + y) * cw + (b.x0 + x)) * 4 + 3] / 255;
    }
    const adv = ctx.measureText(String(text)).width;
    return { alpha, w: b.w, h: b.h, x0: b.x0 - ox, y0: b.y0 - oy, x1: b.x1 - ox, y1: b.y1 - oy, adv };
  }

  const availabilityCache = new Map();
  function fontAvailable(family, createCanvas) {
    if (availabilityCache.has(family)) return availabilityCache.get(family);
    createCanvas = createCanvas || defaultCreateCanvas;
    let ok = false;
    try {
      const c = createCanvas(16, 16);
      const ctx = c.getContext('2d');
      const probe = 'mmmwwwiiii1111东永ABC';
      for (const base of ['monospace', 'serif', 'sans-serif']) {
        ctx.font = '72px ' + base;
        const w0 = ctx.measureText(probe).width;
        ctx.font = '72px "' + family + '", ' + base;
        const w1 = ctx.measureText(probe).width;
        if (Math.abs(w0 - w1) > 0.5) { ok = true; break; }
      }
    } catch (_) { ok = false; }
    availabilityCache.set(family, ok);
    return ok;
  }

  function defaultCandidates(createCanvas, hasCjk) {
    const out = [], seen = new Set();
    for (const f of MAC_FONTS.concat(WIN_FONTS)) {
      if (hasCjk && f.cjk === false) continue;
      if (!fontAvailable(f.family, createCanvas)) continue;
      for (const w of f.weights) {
        const key = f.family + '|' + w;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ font_family: f.family, weight: w, cjk: f.cjk !== false });
      }
    }
    return out;
  }

  /* ---- analyze ---- */

  function sampleDistBilinear(dist, rw, rh, ex0, ey0, px, py) {
    const fx = clamp(px - ex0 - 0.5, 0, rw - 1), fy = clamp(py - ey0 - 0.5, 0, rh - 1);
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = Math.min(rw - 1, x0 + 1), y1 = Math.min(rh - 1, y0 + 1);
    const wx = fx - x0, wy = fy - y0;
    const a = dist[y0 * rw + x0] * (1 - wx) + dist[y0 * rw + x1] * wx;
    const b = dist[y1 * rw + x0] * (1 - wx) + dist[y1 * rw + x1] * wx;
    return a * (1 - wy) + b * wy;
  }

  function analyze(img, bboxIn, opts) {
    opts = opts || {};
    if (!img || !img.data || !img.width || !img.height) return { ok: false, error: '缺少图像数据。' };
    const W = img.width, H = img.height;
    const src = bboxIn || {};
    const bx = clamp(Math.round(Number(src.x) || 0), 0, W - 1);
    const by = clamp(Math.round(Number(src.y) || 0), 0, H - 1);
    const bw = clamp(Math.round(Number(src.w == null ? src.width : src.w) || 0), 1, W - bx);
    const bh = clamp(Math.round(Number(src.h == null ? src.height : src.h) || 0), 1, H - by);
    const b = { x: bx, y: by, w: bw, h: bh };
    const text = String(opts.text == null ? '' : opts.text);
    const compact = compactText(text);
    const nChars = Array.from(compact).length;

    const bg = sampleBackground(img, b);

    // 分析区域：bbox 外扩一点，容纳 OCR 框没包住的笔画/抗锯齿；有相邻文字行（neighbors）时不越过它们
    const m = Math.max(2, Math.round(b.h * 0.2));
    let ex0 = Math.max(0, b.x - m), ey0 = Math.max(0, b.y - m);
    let ex1 = Math.min(W, b.x + b.w + m), ey1 = Math.min(H, b.y + b.h + m);
    if (Array.isArray(opts.neighbors)) {
      for (const nb0 of opts.neighbors) {
        if (!nb0) continue;
        const nw = Number(nb0.w == null ? nb0.width : nb0.w), nh = Number(nb0.h == null ? nb0.height : nb0.h);
        if (!(nw > 0 && nh > 0)) continue;
        const nx0 = Number(nb0.x) || 0, ny0 = Number(nb0.y) || 0;
        if (nx0 === b.x && ny0 === b.y) continue;
        const ncx = nx0 + nw / 2, ncy = ny0 + nh / 2;
        const overlapsX = nx0 < b.x + b.w && nx0 + nw > b.x;
        const overlapsY = ny0 < b.y + b.h && ny0 + nh > b.y;
        if (overlapsX && ncy < b.y) ey0 = Math.max(ey0, Math.min(b.y, Math.round(ny0 + nh) + 1));
        if (overlapsX && ncy > b.y + b.h) ey1 = Math.min(ey1, Math.max(b.y + b.h, Math.round(ny0) - 1));
        if (overlapsY && ncx < b.x) ex0 = Math.max(ex0, Math.min(b.x, Math.round(nx0 + nw) + 1));
        if (overlapsY && ncx > b.x + b.w) ex1 = Math.min(ex1, Math.max(b.x + b.w, Math.round(nx0) - 1));
      }
    }
    const rw = ex1 - ex0, rh = ey1 - ey0;
    if (rw < 3 || rh < 3) return { ok: false, error: '区域太小，无法分析。' };

    const dist = new Float32Array(rw * rh);
    const hist = new Uint32Array(256);
    let total = 0, dmax = 0;
    for (let y = ey0; y < ey1; y++) {
      const bgc = bgColorAt(bg, y);
      const row = (y - ey0) * rw;
      for (let x = ex0; x < ex1; x++) {
        const i = (y * W + x) * 4;
        let d = 0;
        if (img.data[i + 3] >= 128) {
          d = Math.max(Math.abs(img.data[i] - bgc.r), Math.abs(img.data[i + 1] - bgc.g), Math.abs(img.data[i + 2] - bgc.b));
        }
        dist[row + (x - ex0)] = d;
        if (d > dmax) dmax = d;
        if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) { hist[Math.min(255, Math.round(d))]++; total++; }
      }
    }
    if (dmax < 20) return { ok: false, error: '区域对比度太低（最大色差 ' + Math.round(dmax) + '），无法分析文字样式。' };
    const otsuT = otsu(hist, total);
    const thr = Math.max(16, Math.min(Math.max(otsuT, dmax * 0.28), dmax * 0.6));

    const mask = new Uint8Array(rw * rh);
    let A = 0, ix0 = ex1, iy0 = ey1, ix1 = -1, iy1 = -1;
    for (let y = ey0; y < ey1; y++) {
      const row = (y - ey0) * rw;
      for (let x = ex0; x < ex1; x++) {
        if (dist[row + (x - ex0)] > thr) {
          mask[row + (x - ex0)] = 1;
          A++;
          if (x < ix0) ix0 = x; if (x > ix1) ix1 = x; if (y < iy0) iy0 = y; if (y > iy1) iy1 = y;
        }
      }
    }
    if (ix1 < 0 || A < 12) return { ok: false, error: '区域里没有检测到文字像素。' };
    const inkW = ix1 - ix0 + 1, inkH = iy1 - iy0 + 1;
    if (inkH < 5 || inkW < 4) return { ok: false, error: '文字太小，无法分析（墨迹 ' + inkW + '×' + inkH + ' px）。' };
    const frac = A / Math.max(1, bw * bh);
    if (frac > 0.8) return { ok: false, error: '选中的区域几乎全是前景像素，不像一行文字。' };

    // 文字颜色 = 与背景色差最大的 30% 像素的逐通道中位数（取笔画核心，避开抗锯齿边缘）
    const cand = [];
    for (let y = ey0; y < ey1; y++) {
      const row = (y - ey0) * rw;
      for (let x = ex0; x < ex1; x++) {
        const k = row + (x - ex0);
        if (!mask[k]) continue;
        const i = (y * W + x) * 4;
        cand.push({ d: dist[k], r: img.data[i], g: img.data[i + 1], b: img.data[i + 2] });
      }
    }
    cand.sort((p, q) => q.d - p.d);
    const takeN = Math.max(4, Math.round(cand.length * 0.3));
    const top = cand.slice(0, takeN);
    const textColor = {
      r: Math.round(median(top.map((p) => p.r))),
      g: Math.round(median(top.map((p) => p.g))),
      b: Math.round(median(top.map((p) => p.b)))
    };

    // 倾斜角：先逐列取墨迹上下包络做 Theil–Sen 稳健拟合；分簇后在去倾斜空间里用字簇底边再精修一次。
    const cols = [];
    for (let x = ix0; x <= ix1; x++) {
      let topY = -1, botY = -1, cnt = 0;
      for (let y = iy0; y <= iy1; y++) {
        if (mask[(y - ey0) * rw + (x - ex0)]) { if (topY < 0) topY = y; botY = y; cnt++; }
      }
      if (cnt > 0) cols.push({ x, top: topY, bot: botY, cnt });
    }
    const envFit = pickLineFit(theilSen(cols, 'bot'), theilSen(cols, 'top')) || { slope: 0, intercept: iy1, mad: 0 };
    const envAngle = clamp(Math.atan(envFit.slope) * 180 / Math.PI, -20, 20);
    const xc0 = (ix0 + ix1 + 1) / 2;
    const yc0 = envFit.slope * xc0 + envFit.intercept;

    // 倾斜角主估计：投影锐度扫描。逐列包络 Theil–Sen 容易被单字形状带偏（短行/粗体尤甚），
    // 所以沿候选角度的法线方向把墨迹投影到行上（线性分摊到相邻行，避免像素栅格对齐伪峰），
    // 正确去倾斜角让行投影最集中（Σ行计数² / 总数² 最大）；0° 已最优或提升不足 6% 时判为不倾斜。
    const projEnergy = (aDeg) => {
      const s = Math.tan(aDeg * Math.PI / 180), nn = Math.sqrt(1 + s * s);
      const nxs = -s / nn, nys = 1 / nn;
      const bins = new Float64Array(Math.ceil(Math.sqrt(rw * rw + rh * rh)) + 4);
      const off = bins.length >> 1;
      for (let y = iy0; y <= iy1; y++) {
        const row = (y - ey0) * rw;
        for (let x = ix0; x <= ix1; x++) {
          if (!mask[row + (x - ex0)]) continue;
          const v = (x + 0.5 - xc0) * nxs + (y + 0.5 - yc0) * nys;
          const k = Math.floor(v), f = v - k;
          bins[off + k] += 1 - f; bins[off + k + 1] += f;
        }
      }
      let e = 0, tot = 0;
      for (let i = 0; i < bins.length; i++) { const c = bins[i]; if (c > 0) { e += c * c; tot += c; } }
      return e / Math.max(1, tot * tot);
    };
    const eZero = projEnergy(0);
    let scanAngle = 0, scanBestE = eZero;
    for (let a = -20; a <= 20.001; a += 1) {
      if (a === 0) continue;
      const e = projEnergy(a);
      if (e > scanBestE) { scanBestE = e; scanAngle = a; }
    }
    const coarse = scanAngle;
    for (let d = -0.75; d <= 0.751; d += 0.25) {
      if (d === 0) continue;
      const e = projEnergy(coarse + d);
      if (e > scanBestE) { scanBestE = e; scanAngle = coarse + d; }
    }
    if (Math.abs(scanAngle) < 0.5 || scanBestE < eZero * 1.06) scanAngle = 0;
    const angle0 = clamp(scanAngle, -20, 20);

    // 去倾斜坐标：u 沿基线方向、v 垂直基线向下（v=0 即拟合基线）。后续分析都在 work 空间做，
    // 这样字号、笔画粗细、字距、分簇、候选字体相关度都不受倾斜影响。
    const buildWork = (angleDegVal, interceptVal) => {
      const sl = Math.tan(angleDegVal * Math.PI / 180);
      const nrm = Math.sqrt(1 + sl * sl);
      const dx = 1 / nrm, dy = sl / nrm, nx = -sl / nrm, ny = 1 / nrm;
      let W0, H0, uMin, vMin, wMask, wDist;
      if (angleDegVal === 0) {
        W0 = inkW; H0 = inkH; uMin = ix0; vMin = iy0 - interceptVal;
        wMask = new Uint8Array(W0 * H0); wDist = new Float32Array(W0 * H0);
        for (let y = 0; y < H0; y++) for (let x = 0; x < W0; x++) { const k = (iy0 + y - ey0) * rw + (ix0 + x - ex0); wMask[y * W0 + x] = mask[k]; wDist[y * W0 + x] = dist[k]; }
      } else {
        let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
        for (let y = iy0; y <= iy1; y++) for (let x = ix0; x <= ix1; x++) {
          if (!mask[(y - ey0) * rw + (x - ex0)]) continue;
          const px = x + 0.5, py = y + 0.5 - interceptVal;
          const u = px * dx + py * dy, v = px * nx + py * ny;
          if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
        }
        uMin = Math.floor(u0); vMin = Math.floor(v0);
        W0 = Math.max(1, Math.ceil(u1) - uMin + 1); H0 = Math.max(1, Math.ceil(v1) - vMin + 1);
        wMask = new Uint8Array(W0 * H0); wDist = new Float32Array(W0 * H0);
        for (let j = 0; j < H0; j++) {
          const v = vMin + j + 0.5;
          for (let i = 0; i < W0; i++) {
            const u = uMin + i + 0.5;
            const dv = sampleDistBilinear(dist, rw, rh, ex0, ey0, u * dx + v * nx, interceptVal + u * dy + v * ny);
            wDist[j * W0 + i] = dv;
            if (dv > thr) wMask[j * W0 + i] = 1;
          }
        }
      }
      // 笔画粗细：阈值掩膜面积 A 与 4 邻域腐蚀后面积 E → stroke_px ≈ 2A/(A−E)
      let Aw = 0, E = 0;
      for (let i = 0; i < W0 * H0; i++) if (wMask[i]) Aw++;
      for (let y = 1; y < H0 - 1; y++) { const row = y * W0; for (let x = 1; x < W0 - 1; x++) if (wMask[row + x] && wMask[row + x - 1] && wMask[row + x + 1] && wMask[row + x - W0] && wMask[row + x + W0]) E++; }
      const strokePx = 2 * Aw / Math.max(1, Aw - E);
      // 字号初估（之后由候选字体的实际墨迹高度精修）
      const hasCjk = CJK_RE.test(compact);
      const fs0 = clamp(hasCjk ? H0 / 0.95 : H0 / 0.75, 4, 600);
      // 字符分簇：列投影 → 连通段 → 合并小间隙 → 贪心合并到字数
      const colCnt = new Int32Array(W0);
      for (let y = 0; y < H0; y++) { const row = y * W0; for (let x = 0; x < W0; x++) if (wMask[row + x]) colCnt[x]++; }
      const runs = [];
      { let st = -1; for (let i = 0; i <= W0; i++) { const on = i < W0 && colCnt[i] > 0; if (on && st < 0) st = i; if (!on && st >= 0) { runs.push({ a: st, b: i - 1 }); st = -1; } } }
      const mergeGap = Math.max(1, Math.round(fs0 * 0.05));
      const merged = [];
      for (const r of runs) { const last = merged[merged.length - 1]; if (last && r.a - last.b - 1 <= mergeGap) last.b = r.b; else merged.push({ a: r.a, b: r.b }); }
      const clusterInfo = (a, bb) => {
        let sx = 0, sw = 0, top = H0, bot = -1;
        for (let i = a; i <= bb; i++) { const c = colCnt[i]; if (c > 0) { sx += c * (i + 0.5); sw += c; } }
        for (let y = 0; y < H0; y++) { const row = y * W0; for (let x = a; x <= bb; x++) if (wMask[row + x]) { if (y < top) top = y; if (y > bot) bot = y; } }
        return { x0: a, x1: bb, cx: sw ? sx / sw : (a + bb + 1) / 2, top, bottom: bot, w: bb - a + 1 };
      };
      const clusters = merged.map((r) => clusterInfo(r.a, r.b));
      if (nChars && clusters.length > nChars) {
        while (clusters.length > nChars) {
          let bi = 0, bgap = Infinity;
          for (let i = 0; i + 1 < clusters.length; i++) { const gap = clusters[i + 1].x0 - clusters[i].x1; if (gap < bgap) { bgap = gap; bi = i; } }
          const a = clusters[bi], c = clusters[bi + 1];
          clusters.splice(bi, 2, clusterInfo(a.x0, c.x1));
        }
      }
      // 簇数对上字数还不够：贪心合并可能把相邻两字并成一簇、把一个字拆成几笔（如“小”）。
      // 每簇的宽高要和字高 H0 相符才认为分字可信，否则退回整行匹配。
      let clustersOk = nChars > 0 && clusters.length === nChars;
      if (clustersOk) {
        for (const c of clusters) {
          const ch = c.bottom - c.top + 1, cw = c.x1 - c.x0 + 1;
          if (ch < 0.5 * H0 || cw > 1.4 * H0 || cw < 2) { clustersOk = false; break; }
        }
      }
      return { angleDeg: angleDegVal, slope: sl, intercept: interceptVal, dx, dy, nx, ny, W0, H0, uMin, vMin, wMask, wDist, strokePx, fs0, hasCjk, clusters, clustersOk, clusterDims: clusters.map((c) => [c.x1 - c.x0 + 1, c.bottom - c.top + 1]), useClusters: clustersOk };
    };

    let work = buildWork(angle0, yc0 - Math.tan(angle0 * Math.PI / 180) * xc0);
    const dbg = opts.debug ? { env_angle: round(envAngle, 2), env_mad: round(envFit.mad, 2), scan_angle: round(angle0, 2), scan_gain: round(scanBestE / Math.max(1e-9, eZero), 2), passes: 1, cluster_corr: null, cluster_slopes: null } : null;
    // 投影扫描已给出倾斜角时，再用字簇底边/顶边同向精修一次。
    // 扫描判平（angle 0）时不让字簇拟合另起一个角度：数字与汉字的字高/底边差会把直行带偏 ~1°。
    if (work.useClusters && work.clusters.length >= 3 && Math.abs(work.angleDeg) >= 0.5) {
      const pts = work.clusters.map((c) => ({ x: c.cx, bot: work.vMin + c.bottom + 0.5, top: work.vMin + c.top + 0.5 }));
      const cfBot = theilSen(pts, 'bot'), cfTop = theilSen(pts, 'top');
      const cf = pickLineFit(cfBot, cfTop);
      if (cf) {
        const corr = Math.atan(cf.slope) * 180 / Math.PI;
        if (dbg) { dbg.cluster_corr = round(corr, 2); dbg.cluster_slopes = [cfBot ? round(cfBot.slope, 4) : null, cfTop ? round(cfTop.slope, 4) : null]; }
        if (Math.abs(corr) >= 0.8 && corr * work.angleDeg > 0) {
          let a2 = clamp(work.angleDeg + corr, -20, 20);
          if (Math.abs(a2) < 0.4) a2 = 0;
          if (Math.abs(a2 - work.angleDeg) >= 0.6) {
            const sl2 = Math.tan(a2 * Math.PI / 180);
            const intercept2 = work.intercept + cf.intercept * work.ny - sl2 * cf.intercept * work.nx;
            work = buildWork(a2, intercept2);
            if (dbg) dbg.passes = 2;
          }
        }
      }
    }
    const { W0, H0, uMin, vMin, wMask, wDist, strokePx, fs0, hasCjk, clusters, useClusters } = work;
    const dx = work.dx, dy = work.dy, nx = work.nx, ny = work.ny;
    const angleDeg = work.angleDeg;
    const fit = { slope: work.slope, intercept: work.intercept, mad: envFit.mad };
    const baselineAt = (x) => fit.slope * x + fit.intercept;

    // 候选字体：渲染每个候选 → 缩放到原墨迹（work 空间）→ 与原软掩膜做 NCC；
    // 簇数与字数一致时，再对整行得分最高的 6 个候选做逐字 NCC 精修（不受字距/词间空格影响）。
    let candidates = [];
    let recommended = null;
    let fontSize = fs0;
    let spacingPx = 0;
    let needsManual = true;
    let weightValue = 400;
    let ratio = 0;
    const createCanvas = opts.createCanvas || defaultCreateCanvas;
    const glyphs = Array.from(compact);
    if (nChars > 0) {
      const soft = new Float32Array(W0 * H0);
      const lo = thr * 0.6, hi = Math.max(thr + 1, dmax);
      for (let i = 0; i < W0 * H0; i++) soft[i] = clamp((wDist[i] - lo) / (hi - lo), 0, 1);
      const list = (Array.isArray(opts.candidates) && opts.candidates.length) ? opts.candidates : defaultCandidates(createCanvas, hasCjk);
      // 原文带空格（如“限时特惠 2026”）时，紧凑串整行渲染会丢空格宽度 → 整行 NCC 整体错位。
      // 紧凑串与保留空格的原文各渲染一次，取相关度更高的那个。
      const rawNorm = text.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
      const renderTexts = rawNorm && rawNorm !== compact ? [compact, rawNorm] : [compact];
      const seenHash = new Set();
      for (const cd of list) {
        let bestInk = null, bestScore = -1, compactW = 0;
        for (const rt of renderTexts) {
          let ink = null;
          try { ink = renderInk(rt, cd.font_family, cd.weight, REF_SIZE, 0, false, createCanvas); } catch (_) { ink = null; }
          if (!ink) continue;
          if (rt === compact) compactW = ink.w;
          const scaled = resampleAlpha(ink.alpha, ink.w, ink.h, W0, H0);
          const score = ncc(soft, scaled);
          if (score > bestScore) { bestScore = score; bestInk = ink; }
        }
        if (!bestInk) continue;
        const ink = bestInk;
        const h = hashAlpha(ink.alpha);
        if (seenHash.has(h)) continue;
        seenHash.add(h);
        const score = bestScore;
        candidates.push({
          font_family: cd.font_family, weight: cd.weight, bold: cd.weight >= 600,
          score: round(score, 3), font_size: round(REF_SIZE * H0 / ink.h, 1),
          _w: ink.w, _wCompact: compactW || ink.w, _h: ink.h, _lineScore: score, _lineSize: REF_SIZE * H0 / ink.h
        });
      }
      if (useClusters && candidates.length) {
        const boxes = clusters.map((c) => {
          const cw = Math.max(1, c.x1 - c.x0 + 1), chh = Math.max(1, c.bottom - c.top + 1);
          const sub = new Float32Array(cw * chh);
          for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) sub[y * cw + x] = soft[(c.top + y) * W0 + (c.x0 + x)];
          return { cw, chh, sub };
        });
        const refine = candidates.slice().sort((a, b) => b._lineScore - a._lineScore).slice(0, 6);
        if (dbg) { dbg.perchar = []; dbg.boxes = boxes.map((b) => [b.cw, b.chh]); }
        for (const cd of refine) {
          let sum = 0, cnt = 0; const sizes = []; const per = [];
          for (let i = 0; i < glyphs.length; i++) {
            if (/\s/.test(glyphs[i])) continue;
            const gb = boxes[i];
            let gi = null;
            try { gi = measureChar(glyphs[i], cd.font_family, cd.weight, REF_SIZE, false, createCanvas); } catch (_) { gi = null; }
            if (!gi) continue;
            const cn = ncc(gb.sub, resampleAlpha(gi.alpha, gi.w, gi.h, gb.cw, gb.chh));
            sum += cn; per.push([round(cn, 2), gi.w, gi.h, gi.adv == null ? null : round(gi.adv, 1)]);
            cnt++;
            sizes.push(REF_SIZE * gb.chh / gi.h);
          }
          if (dbg) dbg.perchar.push({ f: cd.font_family, w: cd.weight, line: round(cd._lineScore, 3), per });
          if (cnt >= Math.max(1, Math.ceil(glyphs.length * 0.5))) {
            cd.score = round(sum / cnt, 3);
            sizes.sort((a, b) => a - b);
            cd.font_size = round(sizes[Math.floor(sizes.length / 2)], 1);
          }
        }
      }
      candidates.sort((a, b) => b.score - a.score);
      const topC = candidates[0] || null;
      const fsForRatio = topC ? topC.font_size : fs0;
      ratio = clamp((strokePx - STROKE_BIAS_PX) / Math.max(1, fsForRatio), 0.02, 0.3);
      weightValue = weightFromRatio(ratio);
      if (topC) {
        const same = candidates.filter((c) => c.weight === weightValue);
        // 同字重里最好的候选；但如果整行/逐字相关度明显更高的是另一个字重（如宋体粗体的笔画本身就细），以相关度为准
        recommended = (same.length && topC.score - same[0].score <= 0.08) ? same[0] : topC;
        fontSize = recommended.font_size;
        needsManual = recommended.score < (opts.min_font_score == null ? 0.4 : Number(opts.min_font_score));
        if (nChars >= 2) {
          const k = fontSize / REF_SIZE;
          let spacingKnown = false;
          if (useClusters) {
            // 相邻字簇中心距 − 两字实际度量 → 字距（中位数，抗个别词间空格）
            const deltas = [];
            for (let i = 0; i + 1 < glyphs.length; i++) {
              const ma = measureChar(glyphs[i], recommended.font_family, recommended.weight, REF_SIZE, false, createCanvas);
              const mb = measureChar(glyphs[i + 1], recommended.font_family, recommended.weight, REF_SIZE, false, createCanvas);
              if (!ma || !mb) continue;
              const cxa = (ma.x0 + ma.x1) / 2, cxb = (mb.x0 + mb.x1) / 2;
              deltas.push((clusters[i + 1].cx - clusters[i].cx) - (ma.adv / 2 + mb.adv / 2 + cxb - cxa) * k);
            }
            if (deltas.length) { spacingPx = median(deltas); spacingKnown = true; }
          }
          if (!spacingKnown) {
            const rendered = (recommended._wCompact || recommended._w) * k;
            spacingPx = (W0 - rendered) / (nChars - 1);
          }
          if (Math.abs(spacingPx) < 0.05 * fontSize) spacingPx = 0;
        }
      }
    } else {
      ratio = clamp((strokePx - STROKE_BIAS_PX) / Math.max(1, fs0), 0.02, 0.3);
      weightValue = weightFromRatio(ratio);
    }

    // 逐字版式（字心 / 基线）：簇可用时用簇中心；否则按推荐字体的字宽做比例排布，再不行等距
    let layoutChars = null;
    if (nChars > 0) {
      if (useClusters) {
        layoutChars = glyphs.map((ch, i) => {
          const c = clusters[i];
          const u = uMin + c.cx;
          const cx = u * dx;
          const base = baselineAt(cx);
          return {
            ch, cx: round(cx, 2),
            x0: round((uMin + c.x0) * dx, 2), x1: round((uMin + c.x1 + 1) * dx, 2),
            top: round(base + (vMin + c.top + 0.5) * ny, 2), bottom: round(base, 2)
          };
        });
      } else if (recommended) {
        const adv = [], off = [];
        let sum = 0;
        for (const ch of glyphs) {
          const mc = /\s/.test(ch) ? null : measureChar(ch, recommended.font_family, recommended.weight, REF_SIZE, false, createCanvas);
          const a = mc && mc.adv ? mc.adv : REF_SIZE * 0.5;
          adv.push(a); sum += a;
          off.push(mc ? (mc.x0 + mc.x1) / 2 : 0);
        }
        const k = sum > 0 ? W0 / sum : 1;
        let acc = 0;
        layoutChars = glyphs.map((ch, i) => {
          const u = uMin + (acc + adv[i] / 2 + off[i]) * k;
          acc += adv[i];
          const cx = u * dx;
          return { ch, cx: round(cx, 2), x0: round((u - adv[i] * k / 2) * dx, 2), x1: round((u + adv[i] * k / 2) * dx, 2), top: round(baselineAt(cx) + (vMin + 0.5) * ny, 2), bottom: round(baselineAt(cx), 2) };
        });
      } else {
        const pitch = W0 / nChars;
        layoutChars = glyphs.map((ch, i) => {
          const u = uMin + (i + 0.5) * pitch;
          const cx = u * dx;
          return { ch, cx: round(cx, 2), x0: round((u - pitch / 2) * dx, 2), x1: round((u + pitch / 2) * dx, 2), top: round(baselineAt(cx) + (vMin + 0.5) * ny, 2), bottom: round(baselineAt(cx), 2) };
        });
      }
    }

    const pub = candidates.slice(0, 6).map((c) => ({ font_family: c.font_family, weight: c.weight, bold: c.bold, score: c.score, font_size: c.font_size }));
    const out = {
      ok: true,
      text: compact,
      text_raw: text,
      chars: nChars,
      bbox: b,
      ink_bbox: { x: ix0, y: iy0, w: inkW, h: inkH },
      ink_size: { w: W0, h: H0 },
      font_size: round(fontSize, 1),
      weight: { value: weightValue, label: weightLabel(weightValue), bold: weightValue >= 600, stroke_px: round(strokePx, 2), ratio: round(ratio, 3) },
      color: rgbToHex(textColor),
      color_rgb: textColor,
      contrast: Math.round(dmax),
      letter_spacing: { px: round(spacingPx, 2), em: round(spacingPx / Math.max(1, fontSize), 3) },
      angle_deg: round(angleDeg, 2),
      baseline: { slope: round(fit.slope, 4), intercept: round(fit.intercept, 2) },
      background: bg,
      candidates: pub,
      recommended: recommended ? { font_family: recommended.font_family, weight: recommended.weight, bold: recommended.bold, score: recommended.score, font_size: recommended.font_size } : null,
      needs_manual_font: needsManual,
      layout_chars: layoutChars,
      quality: {
        ink_pixels: A, ink_fraction: round(frac, 3), threshold: Math.round(thr), otsu: otsuT,
        max_delta: Math.round(dmax), clusters: clusters.length, clusters_matched: useClusters, deskewed: angleDeg !== 0
      }
    };
    if (!recommended && nChars > 0) out.note = '没有匹配到可用候选字体，请手动传 font_family。';
    if (dbg) { dbg.W0 = W0; dbg.H0 = H0; dbg.nChars = nChars; dbg.clusters = clusters.length; dbg.clusterDims = work.clusterDims; out.debug = dbg; }
    return out;
  }

  /* ---- layout + drawing ---- */

  function layoutPerChar(text, style, opts) {
    opts = opts || {};
    const glyphs = Array.from(String(text == null ? '' : text));
    const baseSize = clamp(Number(opts.fontSize) || Number(style.font_size) || 16, 4, 500);
    const ink = style.ink_bbox || { x: style.bbox.x, y: style.bbox.y, w: style.bbox.w, h: style.bbox.h };
    const base = style.baseline || { slope: 0, intercept: ink.y + ink.h };
    const baselineAt = (x) => base.intercept + base.slope * x;
    const orig = Array.isArray(style.layout_chars) && style.layout_chars.length ? style.layout_chars : null;
    const nNew = glyphs.length;
    const nOrig = orig ? orig.length : 0;
    let items = [], scale = 1, uniform = true;
    if (orig && nOrig === nNew) {
      items = glyphs.map((ch, i) => ({ ch, cx: orig[i].cx, bottom: baselineAt(orig[i].cx) }));
      uniform = false;
    } else {
      const lineCentre = ink.x + ink.w / 2;
      const origPitch = nOrig > 0 ? ink.w / nOrig : ink.w;
      const pitch = (nOrig > 0 && nNew > nOrig) ? ink.w / Math.max(1, nNew) : origPitch;
      if (nOrig > 0 && nNew > nOrig) scale = nOrig / nNew;
      const start = lineCentre - (nNew - 1) * pitch / 2;
      items = glyphs.map((ch, i) => { const cx = start + i * pitch; return { ch, cx, bottom: baselineAt(cx) }; });
    }
    return {
      items,
      fontSize: baseSize * scale,
      fontFamily: opts.fontFamily || (style.recommended && style.recommended.font_family) || 'Helvetica Neue',
      fontWeight: opts.fontWeight || (style.weight && style.weight.value) || 400,
      color: opts.color || style.color || '#000000',
      angleDeg: opts.angleDeg != null ? (Number(opts.angleDeg) || 0) : (Number(style.angle_deg) || 0),
      italic: opts.italic === true,
      uniform,
      ink_bbox: ink
    };
  }

  const charInkCache = new Map();
  function measureChar(ch, family, weight, size, italic, createCanvas) {
    const key = ch + '|' + family + '|' + weight + '|' + size + '|' + (italic ? 1 : 0);
    if (charInkCache.has(key)) return charInkCache.get(key);
    let ink = null;
    try { ink = renderInk(ch, family, weight, size, 0, italic, createCanvas, 'center'); } catch (_) { ink = null; }
    charInkCache.set(key, ink);
    return ink;
  }

  function drawPerCharText(ctx, plan) {
    if (!plan || !plan.items || !plan.items.length) return { drawn: 0 };
    const createCanvas = plan.createCanvas || defaultCreateCanvas;
    const size = clamp(Number(plan.fontSize) || 16, 4, 500);
    const refSize = Math.min(size, 96);
    const k = size / refSize;
    const angle = Number(plan.angleDeg) || 0;
    let drawn = 0;
    ctx.save();
    ctx.fillStyle = plan.color || '#000000';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';
    for (const it of plan.items) {
      if (!it.ch || /\s/.test(it.ch)) continue;
      const m = measureChar(it.ch, plan.fontFamily, plan.fontWeight, refSize, plan.italic, createCanvas);
      if (!m) continue;
      const ax = -((m.x0 + m.x1) / 2) * k;
      const ay = -m.y1 * k;
      ctx.save();
      ctx.translate(it.cx, it.bottom);
      if (angle) ctx.rotate(angle * Math.PI / 180);
      ctx.font = fontString(plan.fontWeight, size, plan.fontFamily, plan.italic);
      ctx.fillText(it.ch, ax, ay);
      ctx.restore();
      drawn++;
    }
    ctx.restore();
    return { drawn };
  }

  function measureLine(text, family, weight, size, ls, italic, createCanvas) {
    const ref = Math.min(size, 96);
    const k = size / ref;
    const ink = renderInk(text, family, weight, ref, ls / k, italic, createCanvas);
    if (!ink) return null;
    return { x0: ink.x0 * k, x1: ink.x1 * k, y0: ink.y0 * k, y1: ink.y1 * k, w: ink.w * k, h: ink.h * k };
  }

  function drawStyledText(ctx, text, opts) {
    opts = opts || {};
    const createCanvas = opts.createCanvas || defaultCreateCanvas;
    const family = opts.fontFamily || 'Helvetica Neue';
    const weight = opts.fontWeight || 400;
    const italic = opts.italic === true;
    const angle = Number(opts.angleDeg) || 0;
    let size = clamp(Number(opts.fontSize) || 16, 4, 500);
    let ls = Number(opts.letterSpacing) || 0;
    let ink = measureLine(text, family, weight, size, ls, italic, createCanvas);
    if (!ink) return { fontSize: size, inkWidth: 0, inkHeight: 0 };
    if (opts.maxWidth && ink.w > opts.maxWidth) {
      const k = opts.maxWidth / ink.w;
      size = Math.max(4, size * k);
      ls = ls * k;
      ink = measureLine(text, family, weight, size, ls, italic, createCanvas);
      if (!ink) return { fontSize: size, inkWidth: 0, inkHeight: 0 };
    }
    const cx = (ink.x0 + ink.x1) / 2, cy = (ink.y0 + ink.y1) / 2;
    ctx.save();
    ctx.translate(opts.centerX, opts.centerY);
    if (angle) ctx.rotate(angle * Math.PI / 180);
    ctx.translate(-cx, -cy);
    ctx.font = fontString(weight, size, family, italic);
    if ('letterSpacing' in ctx) ctx.letterSpacing = ls + 'px';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = opts.color || '#000000';
    ctx.fillText(String(text), 0, 0);
    ctx.restore();
    return { fontSize: round(size, 2), inkWidth: round(ink.w, 2), inkHeight: round(ink.h, 2), letterSpacing: round(ls, 2) };
  }

  function summarize(s) {
    if (!s) return '';
    const parts = [];
    const fam = s.font_family || (s.recommended && s.recommended.font_family);
    const wl = (s.weight && s.weight.label) || (s.font_weight != null ? weightLabel(Number(s.font_weight)) : '');
    if (fam) parts.push(fam + (wl ? ' ' + wl : ''));
    if (s.font_size != null) parts.push(round(Number(s.font_size), 1) + 'px');
    if (s.color) parts.push(s.color);
    const ls = (s.letter_spacing && typeof s.letter_spacing === 'object') ? s.letter_spacing.px : s.letter_spacing_px;
    if (ls != null && Math.abs(ls) >= 0.05) parts.push('字距 ' + round(ls, 1) + 'px');
    if (s.angle_deg != null && Math.abs(s.angle_deg) >= 0.5) parts.push('倾斜 ' + round(s.angle_deg, 1) + '°');
    if (s.background && s.background.type === 'gradient') parts.push('渐变背景');
    return parts.join(' · ');
  }

  const TS = {
    analyze,
    layoutPerChar,
    drawPerCharText,
    drawStyledText,
    fillBackground,
    summarize,
    fontString,
    bgColorAt,
    fontAvailable,
    defaultCandidates,
    weightLabel,
    weightFromRatio,
    _internals: { theilSen, otsu, ncc, resampleAlpha, renderInk, measureLine, measureChar, compactText, hashAlpha }
  };

  global.PhotoStudioTextStyle = TS;
  if (typeof module !== 'undefined' && module.exports) module.exports = TS;
})(typeof window !== 'undefined' ? window : globalThis);
