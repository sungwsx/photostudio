/* PhotoStudio engine — pure canvas / pixel helpers shared by the editor UI. */
(function (global) {
  'use strict';

  const PS = {};
  PS.MAX_HISTORY = 40;

  PS.BLEND_MODES = [
    { id: 'normal', label: '正常', composite: 'source-over' },
    { id: 'multiply', label: '正片叠底', composite: 'multiply' },
    { id: 'screen', label: '滤色', composite: 'screen' },
    { id: 'overlay', label: '叠加', composite: 'overlay' },
    { id: 'darken', label: '变暗', composite: 'darken' },
    { id: 'lighten', label: '变亮', composite: 'lighten' },
    { id: 'color-dodge', label: '颜色减淡', composite: 'color-dodge' },
    { id: 'color-burn', label: '颜色加深', composite: 'color-burn' },
    { id: 'hard-light', label: '强光', composite: 'hard-light' },
    { id: 'soft-light', label: '柔光', composite: 'soft-light' },
    { id: 'difference', label: '差值', composite: 'difference' },
    { id: 'exclusion', label: '排除', composite: 'exclusion' },
    { id: 'hue', label: '色相', composite: 'hue' },
    { id: 'saturation', label: '饱和度', composite: 'saturation' },
    { id: 'color', label: '颜色', composite: 'color' },
    { id: 'luminosity', label: '明度', composite: 'luminosity' }
  ];

  PS.blendToComposite = function (mode) {
    const found = PS.BLEND_MODES.find((m) => m.id === mode);
    return found ? found.composite : 'source-over';
  };

  PS.clamp = function (v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  };

  PS.createCanvas = function (w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  };

  PS.cloneCanvas = function (src) {
    const c = PS.createCanvas(src.width, src.height);
    c.getContext('2d').drawImage(src, 0, 0);
    return c;
  };

  /* Read pixels through a reusable willReadFrequently scratch canvas so frequent
     readbacks (eyedropper, bucket, sharpen) do not trigger Canvas2D warnings. */
  let _readCanvas = null;
  let _readCtx = null;
  PS.readPixels = function (src) {
    const W = src.width, H = src.height;
    if (!_readCanvas) {
      _readCanvas = document.createElement('canvas');
      _readCtx = _readCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (_readCanvas.width < W || _readCanvas.height < H) {
      _readCanvas.width = Math.max(W, _readCanvas.width);
      _readCanvas.height = Math.max(H, _readCanvas.height);
    }
    _readCtx.globalCompositeOperation = 'copy';
    _readCtx.drawImage(src, 0, 0);
    _readCtx.globalCompositeOperation = 'source-over';
    return _readCtx.getImageData(0, 0, W, H);
  };

  PS.hexToRgb = function (hex) {
    let h = String(hex || '#000000').trim();
    if (h[0] === '#') h = h.slice(1);
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6 || /[^0-9a-f]/i.test(h)) return { r: 0, g: 0, b: 0 };
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16)
    };
  };

  PS.rgbToHex = function (r, g, b) {
    const to = (v) => PS.clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
    return '#' + to(r) + to(g) + to(b);
  };

  PS.rgba = function (hex, alpha) {
    const c = PS.hexToRgb(hex);
    return `rgba(${c.r},${c.g},${c.b},${alpha})`;
  };

  /* ------------------------------------------------------------------ */
  /* Brush dabs                                                          */
  /* ------------------------------------------------------------------ */

  PS.drawDab = function (ctx, x, y, size, hardness, color) {
    const radius = Math.max(0.5, size / 2);
    if (hardness >= 0.985 || radius <= 0.75) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    const c = PS.hexToRgb(color);
    const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
    const stop = PS.clamp(hardness, 0.001, 0.98);
    g.addColorStop(0, `rgba(${c.r},${c.g},${c.b},1)`);
    g.addColorStop(stop, `rgba(${c.r},${c.g},${c.b},1)`);
    g.addColorStop(1, `rgba(${c.r},${c.g},${c.b},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  };

  /* ------------------------------------------------------------------ */
  /* Shapes & text                                                       */
  /* ------------------------------------------------------------------ */

  PS.normalizeRect = function (x, y, w, h) {
    const nx = w < 0 ? x + w : x;
    const ny = h < 0 ? y + h : y;
    return { x: nx, y: ny, w: Math.abs(w), h: Math.abs(h) };
  };

  function roundedRectPath(ctx, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r || 0, Math.abs(w) / 2, Math.abs(h) / 2));
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.lineTo(x, y + rr);
    ctx.arcTo(x, y, x + rr, y, rr);
    ctx.closePath();
  }

  PS.traceShape = function (ctx, shape) {
    const r = PS.normalizeRect(shape.x, shape.y, shape.w, shape.h);
    ctx.beginPath();
    if (shape.kind === 'ellipse') {
      ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2, Math.max(0.01, r.w / 2), Math.max(0.01, r.h / 2), 0, 0, Math.PI * 2);
    } else if (shape.kind === 'poly') {
      const pts = shape.points || [];
      if (!pts.length) return;
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
    } else {
      roundedRectPath(ctx, r.x, r.y, r.w, r.h, shape.radius || 0);
    }
  };

  PS.renderShape = function (canvas, shape) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    PS.traceShape(ctx, shape);
    if (shape.fill) {
      ctx.fillStyle = shape.fill;
      ctx.fill();
    }
    const sw = Number(shape.strokeWidth) || 0;
    if (sw > 0 && shape.stroke) {
      ctx.lineWidth = sw;
      ctx.strokeStyle = shape.stroke;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
  };

  PS.fontString = function (fontSize, family, bold, italic) {
    const fam = String(family || 'Helvetica Neue').replace(/"/g, '');
    return `${italic ? 'italic ' : ''}${bold ? '700' : '400'} ${Math.max(1, Number(fontSize) || 24)}px "${fam}", "Helvetica Neue", Arial, sans-serif`;
  };

  PS.textMetrics = function (ctx, textObj) {
    ctx.save();
    ctx.font = PS.fontString(textObj.fontSize, textObj.fontFamily, textObj.bold, textObj.italic);
    const lines = String(textObj.text == null ? '' : textObj.text).split('\n');
    const lineHeight = Math.max(1, Number(textObj.fontSize) || 24) * 1.22;
    let width = 1;
    for (const line of lines) {
      width = Math.max(width, ctx.measureText(line.length ? line : ' ').width);
    }
    ctx.restore();
    return { lines, lineHeight, width, height: Math.max(lineHeight, lines.length * lineHeight) };
  };

  PS.textBounds = function (textObj) {
    const m = PS.textMetrics(PS.createCanvas(4, 4).getContext('2d'), textObj);
    return { x: textObj.x, y: textObj.y, w: m.width, h: m.height };
  };

  PS.renderText = function (canvas, textObj) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const m = PS.textMetrics(ctx, textObj);
    ctx.font = PS.fontString(textObj.fontSize, textObj.fontFamily, textObj.bold, textObj.italic);
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillStyle = textObj.color || '#ffffff';
    m.lines.forEach((line, i) => {
      const lw = ctx.measureText(line).width;
      let lx = textObj.x;
      if (textObj.align === 'center') lx = textObj.x + (m.width - lw) / 2;
      else if (textObj.align === 'right') lx = textObj.x + (m.width - lw);
      ctx.fillText(line, lx, textObj.y + i * m.lineHeight);
    });
  };

  /* ------------------------------------------------------------------ */
  /* Selections                                                          */
  /* ------------------------------------------------------------------ */

  PS.createSelectionMask = function (docW, docH, shape, feather) {
    const mask = PS.createCanvas(docW, docH);
    const ctx = mask.getContext('2d');
    ctx.fillStyle = '#ffffff';
    const f = Math.max(0, Number(feather) || 0);
    if (f > 0) ctx.filter = `blur(${f}px)`;
    PS.traceShape(ctx, shape);
    ctx.fill();
    ctx.filter = 'none';
    return mask;
  };

  PS.combineSelectionMasks = function (existingMask, newMask, mode) {
    if (!existingMask || mode === 'new' || !mode) return newMask;
    const out = PS.cloneCanvas(existingMask);
    const ctx = out.getContext('2d');
    if (mode === 'add') ctx.globalCompositeOperation = 'source-over';
    else if (mode === 'subtract') ctx.globalCompositeOperation = 'destination-out';
    else if (mode === 'intersect') ctx.globalCompositeOperation = 'destination-in';
    else ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(newMask, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    return out;
  };

  PS.fullSelection = function (docW, docH) {
    const mask = PS.createCanvas(docW, docH);
    const ctx = mask.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, docW, docH);
    return PS.selectionFromMask(mask);
  };

  PS.invertSelection = function (selection, docW, docH) {
    if (!selection || !selection.mask) return null;
    const mask = PS.createCanvas(docW, docH);
    const ctx = mask.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, docW, docH);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(selection.mask, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    return PS.selectionFromMask(mask);
  };

  PS.selectionFromMask = function (mask) {
    const outline = PS.outlineFromMask(mask);
    if (outline.empty) return null;
    return { mask, d: outline.d, bounds: outline.bounds };
  };

  /* Trace the boundary between pixels with alpha >= 128 and the rest. */
  PS.outlineFromMask = function (mask) {
    const W = mask.width;
    const H = mask.height;
    const data = PS.readPixels(mask).data;
    const inside = new Uint8Array(W * H);
    let minX = W, minY = H, maxX = -1, maxY = -1;
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        if (data[(row + x) * 4 + 3] >= 128) {
          inside[row + x] = 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return { empty: true, d: '', bounds: null };

    const stride = W + 1;
    const edges = new Map();
    const addEdge = (x1, y1, x2, y2) => {
      const k = y1 * stride + x1;
      let arr = edges.get(k);
      if (!arr) { arr = []; edges.set(k, arr); }
      arr.push(y2 * stride + x2);
    };
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!inside[y * W + x]) continue;
        if (y === 0 || !inside[(y - 1) * W + x]) addEdge(x, y, x + 1, y);
        if (x === W - 1 || !inside[y * W + x + 1]) addEdge(x + 1, y, x + 1, y + 1);
        if (y === H - 1 || !inside[(y + 1) * W + x]) addEdge(x + 1, y + 1, x, y + 1);
        if (x === 0 || !inside[y * W + x - 1]) addEdge(x, y + 1, x, y);
      }
    }

    const parts = [];
    let guard = 0;
    while (edges.size > 0 && guard++ < 200000) {
      const start = edges.keys().next().value;
      let cur = start;
      const pts = [];
      let safety = 0;
      while (safety++ < 2000000) {
        const arr = edges.get(cur);
        if (!arr || !arr.length) break;
        const end = arr.pop();
        if (!arr.length) edges.delete(cur);
        const x = cur % stride;
        const y = (cur - x) / stride;
        pts.push([x, y]);
        if (end === start) break;
        cur = end;
      }
      if (pts.length < 2) continue;
      // Compress collinear runs.
      const kept = [];
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const p = pts[(i - 1 + n) % n];
        const c = pts[i];
        const q = pts[(i + 1) % n];
        const d1x = c[0] - p[0], d1y = c[1] - p[1];
        const d2x = q[0] - c[0], d2y = q[1] - c[1];
        if (d1x === d2x && d1y === d2y) continue;
        kept.push(c);
      }
      const use = kept.length ? kept : pts;
      parts.push('M' + use.map((p) => p[0] + ' ' + p[1]).join('L') + 'Z');
    }

    return {
      empty: false,
      d: parts.join(''),
      bounds: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
    };
  };

  /* ------------------------------------------------------------------ */
  /* Adjustments                                                         */
  /* ------------------------------------------------------------------ */

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return [h, s, l];
  }

  function hue2rgb(p, q, t) {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  }

  function hslToRgb(h, s, l) {
    if (s === 0) {
      const v = l * 255;
      return [v, v, v];
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return [hue2rgb(p, q, h + 1 / 3) * 255, hue2rgb(p, q, h) * 255, hue2rgb(p, q, h - 1 / 3) * 255];
  }

  function blurCopy(src, radius) {
    const out = PS.createCanvas(src.width, src.height);
    const ctx = out.getContext('2d');
    if (radius > 0) ctx.filter = `blur(${radius}px)`;
    ctx.drawImage(src, 0, 0);
    ctx.filter = 'none';
    return out;
  }

  PS.applyAdjustment = function (src, type, params) {
    params = params || {};
    const W = src.width, H = src.height;
    if (type === 'filter') {
      // Preset filter from filters.js (global.PhotoStudioFilters). Used by filter adjustment layers.
      // An unknown/missing filter is a no-op so a bad params object can never break rendering.
      const F = global.PhotoStudioFilters;
      const id = F && typeof F.resolve === 'function' ? F.resolve(params.filter != null ? params.filter : params.name) : null;
      if (!F || !id || typeof F.applyToCanvas !== 'function') return PS.cloneCanvas(src);
      const intensity = params.intensity == null ? 100 : Number(params.intensity);
      // A LUT whose .cube file is missing/corrupt must never break rendering: fall back to no-op.
      try { return F.applyToCanvas(src, id, intensity); } catch (_) { return PS.cloneCanvas(src); }
    }
    if (type === 'blur') {
      const r = Math.max(0, Number(params.radius) || 0);
      return blurCopy(src, r);
    }
    if (type === 'sharpen') {
      const amount = (Number(params.amount) || 0) / 100;
      const out = PS.createCanvas(W, H);
      if (amount <= 0) { out.getContext('2d').drawImage(src, 0, 0); return out; }
      const blurred = blurCopy(src, 1.2);
      const sd = PS.readPixels(src);
      const bd = PS.readPixels(blurred);
      const s = sd.data, b = bd.data;
      for (let i = 0; i < s.length; i += 4) {
        if (s[i + 3] === 0) continue;
        for (let k = 0; k < 3; k++) {
          const v = s[i + k] + (s[i + k] - b[i + k]) * amount;
          s[i + k] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
      }
      out.getContext('2d').putImageData(sd, 0, 0);
      return out;
    }

    const out = PS.createCanvas(W, H);
    const octx = out.getContext('2d');
    octx.drawImage(src, 0, 0);
    const image = PS.readPixels(out);
    const d = image.data;

    if (type === 'brightness-contrast') {
      const bOff = (Number(params.brightness) || 0) * 2.55;
      const factor = 1 + (Number(params.contrast) || 0) / 100 * 1.4;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        for (let k = 0; k < 3; k++) {
          const v = ((d[i + k] / 255 - 0.5) * factor + 0.5) * 255 + bOff;
          d[i + k] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
      }
    } else if (type === 'hue-saturation') {
      const hShift = (Number(params.hue) || 0) / 360;
      const sAmt = (Number(params.saturation) || 0) / 100;
      const lAmt = (Number(params.lightness) || 0) / 100;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        let hsl = rgbToHsl(d[i], d[i + 1], d[i + 2]);
        let h = hsl[0] + hShift;
        h = h - Math.floor(h);
        let s = hsl[1];
        s = sAmt >= 0 ? s + (1 - s) * sAmt : s * (1 + sAmt);
        let l = hsl[2];
        l = lAmt >= 0 ? l + (1 - l) * lAmt : l * (1 + lAmt);
        const rgb = hslToRgb(h, PS.clamp(s, 0, 1), PS.clamp(l, 0, 1));
        d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2];
      }
    } else if (type === 'invert') {
      const t = PS.clamp((params.amount == null ? 100 : Number(params.amount)) / 100, 0, 1);
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        d[i] += (255 - d[i] - d[i]) * t;
        d[i + 1] += (255 - d[i + 1] - d[i + 1]) * t;
        d[i + 2] += (255 - d[i + 2] - d[i + 2]) * t;
      }
    } else if (type === 'desaturate') {
      const t = PS.clamp((params.amount == null ? 100 : Number(params.amount)) / 100, 0, 1);
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        d[i] += (lum - d[i]) * t;
        d[i + 1] += (lum - d[i + 1]) * t;
        d[i + 2] += (lum - d[i + 2]) * t;
      }
    } else if (type === 'temperature') {
      const shift = PS.clamp(Number(params.warmth) || 0, -100, 100) / 100 * 58;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        d[i] = PS.clamp(d[i] + shift, 0, 255);
        d[i + 1] = PS.clamp(d[i + 1] + shift * 0.12, 0, 255);
        d[i + 2] = PS.clamp(d[i + 2] - shift, 0, 255);
      }
    }
    octx.putImageData(image, 0, 0);
    return out;
  };

  PS.applyOps = function (src, ops) {
    let cur = src;
    for (const op of ops || []) {
      cur = PS.applyAdjustment(cur, op.type, op);
    }
    return cur;
  };

  /* ------------------------------------------------------------------ */
  /* Paint bucket (flood fill)                                           */
  /* ------------------------------------------------------------------ */

  PS.floodFill = function (base, px, py, opts) {
    const W = base.width, H = base.height;
    const x0 = Math.floor(px), y0 = Math.floor(py);
    const out = PS.cloneCanvas(base);
    if (x0 < 0 || y0 < 0 || x0 >= W || y0 >= H) return { canvas: out, filled: 0 };
    const octx = out.getContext('2d');
    const image = PS.readPixels(out);
    const d = image.data;
    const orig = new Uint8ClampedArray(d);

    let maskData = null;
    if (opts.mask) {
      maskData = PS.readPixels(opts.mask).data;
      if (maskData[(y0 * W + x0) * 4 + 3] === 0) return { canvas: out, filled: 0 };
    }

    const ti = (y0 * W + x0) * 4;
    const tr = orig[ti], tg = orig[ti + 1], tb = orig[ti + 2], ta = orig[ti + 3];
    const tol = PS.clamp(Number(opts.tolerance) || 0, 0, 255);
    const matches = (i) => {
      const o = i * 4;
      return Math.abs(orig[o] - tr) <= tol && Math.abs(orig[o + 1] - tg) <= tol &&
        Math.abs(orig[o + 2] - tb) <= tol && Math.abs(orig[o + 3] - ta) <= tol;
    };
    const col = PS.hexToRgb(opts.color || '#000000');
    const opacity = PS.clamp(Number(opts.opacity == null ? 100 : opts.opacity) / 100, 0, 1);
    let filled = 0;

    const applyPixel = (i) => {
      const o = i * 4;
      const maskA = maskData ? maskData[o + 3] / 255 : 1;
      const sa = opacity * maskA;
      if (sa <= 0) return;
      const da = d[o + 3] / 255;
      const oa = sa + da * (1 - sa);
      if (oa <= 0) return;
      d[o] = (col.r * sa + d[o] * da * (1 - sa)) / oa;
      d[o + 1] = (col.g * sa + d[o + 1] * da * (1 - sa)) / oa;
      d[o + 2] = (col.b * sa + d[o + 2] * da * (1 - sa)) / oa;
      d[o + 3] = oa * 255;
      filled++;
    };

    if (opts.contiguous === false) {
      for (let i = 0; i < W * H; i++) {
        if (maskData && maskData[i * 4 + 3] === 0) continue;
        if (matches(i)) applyPixel(i);
      }
    } else {
      const visited = new Uint8Array(W * H);
      const stack = new Int32Array(W * H);
      let sp = 0;
      const start = y0 * W + x0;
      visited[start] = 1;
      stack[sp++] = start;
      while (sp > 0) {
        const i = stack[--sp];
        applyPixel(i);
        const x = i % W, y = (i - x) / W;
        if (x > 0) { const n = i - 1; if (!visited[n] && matches(n) && (!maskData || maskData[n * 4 + 3] > 0)) { visited[n] = 1; stack[sp++] = n; } }
        if (x < W - 1) { const n = i + 1; if (!visited[n] && matches(n) && (!maskData || maskData[n * 4 + 3] > 0)) { visited[n] = 1; stack[sp++] = n; } }
        if (y > 0) { const n = i - W; if (!visited[n] && matches(n) && (!maskData || maskData[n * 4 + 3] > 0)) { visited[n] = 1; stack[sp++] = n; } }
        if (y < H - 1) { const n = i + W; if (!visited[n] && matches(n) && (!maskData || maskData[n * 4 + 3] > 0)) { visited[n] = 1; stack[sp++] = n; } }
      }
    }

    if (filled > 0) octx.putImageData(image, 0, 0);
    return { canvas: out, filled };
  };

  global.PhotoStudioEngine = PS;
})(window);
