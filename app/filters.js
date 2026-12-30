/* PhotoStudio filters — pure, deterministic pixel filters shared by the UI, the AI tools and MCP.
 *
 * UMD-style: `module.exports` in Node (unit tests), `window.PhotoStudioFilters` in the browser.
 * No DOM access here except the optional `applyToCanvas` helper, so everything can be unit-tested
 * with plain ImageData-like objects {data, width, height}.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.PhotoStudioFilters = api;
  else if (root) root.PhotoStudioFilters = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '1.1.0';

  const CATEGORIES = [
    { id: 'classic', name: '经典' },
    { id: 'film', name: '胶片' },
    { id: 'color', name: '色彩' },
    { id: 'artistic', name: '艺术' },
    { id: 'fx', name: '特效' }
  ];

  /* ------------------------------------------------------------------ */
  /* Small math helpers (all deterministic — no Math.random anywhere)     */
  /* ------------------------------------------------------------------ */

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lum(r, g, b) { return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
  function smoothstep(a, b, x) {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }

  // Integer hash → 0..1. Used for film grain so the result is identical on every run.
  function hash2(x, y, seed) {
    let n = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    n = n ^ (n >>> 16);
    return (n >>> 0) / 4294967296;
  }

  // 1 at the centre → 1 - strength at the corners (smooth falloff).
  function vignetteAt(x, y, w, h, strength, start) {
    const dx = (x + 0.5) / w - 0.5;
    const dy = (y + 0.5) / h - 0.5;
    const d = Math.sqrt(dx * dx + dy * dy) / 0.7071067811865476;
    return 1 - strength * smoothstep(start == null ? 0.35 : start, 1, d);
  }

  function grayArray(src, w, h) {
    const n = w * h;
    const gray = new Float32Array(n);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      gray[p] = lum(src[i], src[i + 1], src[i + 2]);
    }
    return gray;
  }

  // Separable box blur on premultiplied RGBA (alpha-aware, so transparent edges don't bleed black).
  function blurPremult(src, w, h, radius) {
    const r = Math.max(1, Math.round(radius));
    const win = 2 * r + 1;
    const n = w * h;
    const tmp = new Float32Array(n * 4); // premultiplied r,g,b + alpha
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sr = 0, sg = 0, sb = 0, sa = 0;
      for (let k = -r; k <= r; k++) {
        const i = (row + clamp(k, 0, w - 1)) * 4;
        const a = src[i + 3];
        const f = a / 255;
        sr += src[i] * f; sg += src[i + 1] * f; sb += src[i + 2] * f; sa += a;
      }
      for (let x = 0; x < w; x++) {
        const o = (row + x) * 4;
        tmp[o] = sr; tmp[o + 1] = sg; tmp[o + 2] = sb; tmp[o + 3] = sa;
        const iOut = (row + clamp(x - r, 0, w - 1)) * 4;
        const iIn = (row + clamp(x + r + 1, 0, w - 1)) * 4;
        const aOut = src[iOut + 3] / 255, aIn = src[iIn + 3] / 255;
        sr += src[iIn] * aIn - src[iOut] * aOut;
        sg += src[iIn + 1] * aIn - src[iOut + 1] * aOut;
        sb += src[iIn + 2] * aIn - src[iOut + 2] * aOut;
        sa += src[iIn + 3] - src[iOut + 3];
      }
    }
    const out = new Uint8ClampedArray(src.length);
    for (let x = 0; x < w; x++) {
      let sr = 0, sg = 0, sb = 0, sa = 0;
      for (let k = -r; k <= r; k++) {
        const o = (clamp(k, 0, h - 1) * w + x) * 4;
        sr += tmp[o]; sg += tmp[o + 1]; sb += tmp[o + 2]; sa += tmp[o + 3];
      }
      for (let y = 0; y < h; y++) {
        const oi = (y * w + x) * 4;
        const a = sa / win;
        if (a > 0.0001) {
          out[oi] = (sr / win) * 255 / a;
          out[oi + 1] = (sg / win) * 255 / a;
          out[oi + 2] = (sb / win) * 255 / a;
        }
        out[oi + 3] = a;
        const oOut = (clamp(y - r, 0, h - 1) * w + x) * 4;
        const oIn = (clamp(y + r + 1, 0, h - 1) * w + x) * 4;
        sr += tmp[oIn] - tmp[oOut];
        sg += tmp[oIn + 1] - tmp[oOut + 1];
        sb += tmp[oIn + 2] - tmp[oOut + 2];
        sa += tmp[oIn + 3] - tmp[oOut + 3];
      }
    }
    return out;
  }

  // Sobel gradient magnitude of the luminance channel.
  function sobelMagnitude(gray, w, h) {
    const mag = new Float32Array(w * h);
    const at = (x, y) => gray[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const tl = at(x - 1, y - 1), tc = at(x, y - 1), tr = at(x + 1, y - 1);
        const ml = at(x - 1, y), mr = at(x + 1, y);
        const bl = at(x - 1, y + 1), bc = at(x, y + 1), br = at(x + 1, y + 1);
        const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
        const gy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
        mag[y * w + x] = Math.sqrt(gx * gx + gy * gy);
      }
    }
    return mag;
  }

  /* ------------------------------------------------------------------ */
  /* Filter implementations: fn(src, w, h, def) → new Uint8ClampedArray   */
  /* (full strength; the public API blends it with the source by         */
  /*  intensity and keeps the source alpha).                             */
  /* ------------------------------------------------------------------ */

  function fxVintage(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, a = src[i + 3];
        if (a === 0) continue;
        let r = src[i], g = src[i + 1], b = src[i + 2];
        const l = lum(r, g, b);
        r = l + (r - l) * 0.82; g = l + (g - l) * 0.82; b = l + (b - l) * 0.82;
        r = 14 + (r * 1.06 + 14) * 0.9;
        g = 12 + (g * 1.0 + 6) * 0.9;
        b = 10 + (b * 0.84 + 2) * 0.88;
        const v = vignetteAt(x, y, w, h, 0.26, 0.4);
        out[i] = r * v; out[i + 1] = g * v; out[i + 2] = b * v; out[i + 3] = a;
      }
    }
    return out;
  }

  function fxSepia(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      const r = src[i], g = src[i + 1], b = src[i + 2];
      const nr = 0.393 * r + 0.769 * g + 0.189 * b;
      const ng = 0.349 * r + 0.686 * g + 0.168 * b;
      const nb = 0.272 * r + 0.534 * g + 0.131 * b;
      out[i] = 128 + (nr - 128) * 1.06;
      out[i + 1] = 128 + (ng - 128) * 1.06;
      out[i + 2] = 128 + (nb - 128) * 1.06;
      out[i + 3] = a;
    }
    return out;
  }

  function fxNoir(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      const g = lum(src[i], src[i + 1], src[i + 2]);
      const v = 128 + (g - 128) * 1.6;
      out[i] = v; out[i + 1] = v; out[i + 2] = v; out[i + 3] = a;
    }
    return out;
  }

  function fxFade(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      const r = src[i], g = src[i + 1], b = src[i + 2];
      const l = lum(r, g, b);
      const sr = l + (r - l) * 0.68, sg = l + (g - l) * 0.68, sb = l + (b - l) * 0.68;
      out[i] = sr * 0.84 + 26;
      out[i + 1] = sg * 0.84 + 26;
      out[i + 2] = sb * 0.84 + 32;
      out[i + 3] = a;
    }
    return out;
  }

  function fxFILM(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, a = src[i + 3];
        if (a === 0) continue;
        let r = 128 + (src[i] - 128) * 1.16;
        let g = 128 + (src[i + 1] - 128) * 1.16;
        let b = 128 + (src[i + 2] - 128) * 1.16;
        const l0 = lum(r, g, b);
        r = l0 + (r - l0) * 1.08; g = l0 + (g - l0) * 1.08; b = l0 + (b - l0) * 1.08;
        const l = clamp(lum(r, g, b) / 255, 0, 1);
        r += 10 * l - 5 * (1 - l);
        g += 3 * l + 3 * (1 - l);
        b += -10 * l + 9 * (1 - l);
        const n = (hash2(x, y, 7) - 0.5) * 16;
        const v = vignetteAt(x, y, w, h, 0.2, 0.38);
        out[i] = (r + n) * v; out[i + 1] = (g + n) * v; out[i + 2] = (b + n) * v; out[i + 3] = a;
      }
    }
    return out;
  }

  function fxLomo(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, a = src[i + 3];
        if (a === 0) continue;
        let r = 128 + (src[i] - 128) * 1.3;
        let g = 128 + (src[i + 1] - 128) * 1.3;
        let b = 128 + (src[i + 2] - 128) * 1.3;
        const l = lum(r, g, b);
        r = l + (r - l) * 1.5; g = l + (g - l) * 1.5; b = l + (b - l) * 1.5;
        r = r * 1.05 + 4; b = b * 0.94;
        const v = vignetteAt(x, y, w, h, 0.62, 0.28);
        out[i] = r * v; out[i + 1] = g * v; out[i + 2] = b * v; out[i + 3] = a;
      }
    }
    return out;
  }

  function fxPolaroid(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, a = src[i + 3];
        if (a === 0) continue;
        let r = (src[i] - 128) * 0.94 + 128;
        let g = (src[i + 1] - 128) * 0.94 + 128;
        let b = (src[i + 2] - 128) * 0.94 + 128;
        const l = lum(r, g, b);
        r = l + (r - l) * 1.04; g = l + (g - l) * 1.04; b = l + (b - l) * 1.04;
        const t = clamp(l / 255, 0, 1);
        r = r * 0.9 + 22 + 8 * t;
        g = g * 0.9 + 22 + 3 * t;
        b = b * 0.9 + 22 + 10 * (1 - t) - 4 * t;
        const v = vignetteAt(x, y, w, h, 0.14, 0.45);
        out[i] = r * v; out[i + 1] = g * v; out[i + 2] = b * v; out[i + 3] = a;
      }
    }
    return out;
  }

  function fxWarm(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      let r = src[i] * 1.1 + 14, g = src[i + 1] * 1.04 + 5, b = src[i + 2] * 0.82;
      const l = lum(r, g, b);
      r = l + (r - l) * 1.1; g = l + (g - l) * 1.1; b = l + (b - l) * 1.1;
      out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = a;
    }
    return out;
  }

  function fxCooL(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      let r = (src[i] * 0.86 - 128) * 1.06 + 128;
      let g = ((src[i + 1] + 2) - 128) * 1.06 + 128;
      let b = ((src[i + 2] * 1.12 + 12) - 128) * 1.06 + 128;
      const l = lum(r, g, b);
      r = l + (r - l) * 0.96; g = l + (g - l) * 0.96; b = l + (b - l) * 0.96;
      out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = a;
    }
    return out;
  }

  function fxVivid(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      let r = 128 + (src[i] - 128) * 1.12;
      let g = 128 + (src[i + 1] - 128) * 1.12;
      let b = 128 + (src[i + 2] - 128) * 1.12;
      const l = lum(r, g, b);
      r = l + (r - l) * 1.55; g = l + (g - l) * 1.55; b = l + (b - l) * 1.55;
      out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = a;
    }
    return out;
  }

  function fxTealOrange(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      let r = 128 + (src[i] - 128) * 1.14;
      let g = 128 + (src[i + 1] - 128) * 1.14;
      let b = 128 + (src[i + 2] - 128) * 1.14;
      const l0 = lum(r, g, b);
      r = l0 + (r - l0) * 1.1; g = l0 + (g - l0) * 1.1; b = l0 + (b - l0) * 1.1;
      const l = clamp(lum(r, g, b) / 255, 0, 1);
      out[i] = r + 16 * l - 8 * (1 - l);
      out[i + 1] = g + 5 * l + 6 * (1 - l);
      out[i + 2] = b - 12 * l + 18 * (1 - l);
      out[i + 3] = a;
    }
    return out;
  }

  function fxCyberpunk(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      let r = 128 + (src[i] - 128) * 1.28;
      let g = 128 + (src[i + 1] - 128) * 1.28;
      let b = 128 + (src[i + 2] - 128) * 1.28;
      const l0 = lum(r, g, b);
      r = l0 + (r - l0) * 1.4; g = l0 + (g - l0) * 1.4; b = l0 + (b - l0) * 1.4;
      const l = clamp(lum(r, g, b) / 255, 0, 1);
      out[i] = r + 36 * l + 2 * (1 - l);
      out[i + 1] = g - 8 * l + 10 * (1 - l);
      out[i + 2] = b + 30 * l + 40 * (1 - l);
      out[i + 3] = a;
    }
    return out;
  }

  function fxSketch(src, w, h) {
    const gray = grayArray(src, w, h);
    const mag = sobelMagnitude(gray, w, h);
    const out = new Uint8ClampedArray(src.length);
    for (let p = 0, i = 0; p < w * h; p++, i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      const e = clamp(mag[p] / 800, 0, 1);
      const paper = 236 + (gray[p] / 255) * 19;
      const v = paper * (1 - 0.94 * e);
      out[i] = v; out[i + 1] = v * 0.99; out[i + 2] = v * 0.96; out[i + 3] = a;
    }
    return out;
  }

  function fxComic(src, w, h) {
    const gray = grayArray(src, w, h);
    const mag = sobelMagnitude(gray, w, h);
    const out = new Uint8ClampedArray(src.length);
    const step = 255 / 4;
    for (let p = 0, i = 0; p < w * h; p++, i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      const l = lum(src[i], src[i + 1], src[i + 2]);
      const edge = clamp(mag[p] / 420, 0, 1);
      const f = 1 - 0.9 * edge;
      out[i] = Math.round((l + (src[i] - l) * 1.5) / step) * step * f;
      out[i + 1] = Math.round((l + (src[i + 1] - l) * 1.5) / step) * step * f;
      out[i + 2] = Math.round((l + (src[i + 2] - l) * 1.5) / step) * step * f;
      out[i + 3] = a;
    }
    return out;
  }

  function fxOil(src, w, h) {
    const R = 2;
    const gray = grayArray(src, w, h);
    const out = new Uint8ClampedArray(src.length);
    const at = (x, y) => clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let bestVar = Infinity, br = 0, bg = 0, bb = 0;
        for (let q = 0; q < 4; q++) {
          const x0 = x - R + (q & 1) * R, x1 = x0 + R;
          const y0 = y - R + (q >> 1) * R, y1 = y0 + R;
          let sl = 0, sl2 = 0, sr = 0, sg = 0, sb = 0, sw = 0;
          for (let yy = y0; yy <= y1; yy++) {
            for (let xx = x0; xx <= x1; xx++) {
              const ii = at(xx, yy);
              const l = gray[ii];
              sl += l; sl2 += l * l;
              const p = ii * 4, wa = src[p + 3] / 255;
              sr += src[p] * wa; sg += src[p + 1] * wa; sb += src[p + 2] * wa; sw += wa;
            }
          }
          const cnt = (R + 1) * (R + 1);
          const mean = sl / cnt;
          const varr = sl2 / cnt - mean * mean;
          if (varr < bestVar) {
            bestVar = varr;
            if (sw > 0) { br = sr / sw; bg = sg / sw; bb = sb / sw; }
            else { br = src[(y * w + x) * 4]; bg = src[(y * w + x) * 4 + 1]; bb = src[(y * w + x) * 4 + 2]; }
          }
        }
        const i = (y * w + x) * 4, a = src[i + 3];
        if (a === 0) continue;
        out[i] = br; out[i + 1] = bg; out[i + 2] = bb; out[i + 3] = a;
      }
    }
    return out;
  }

  function fxPosterize(src, w, h) {
    const step = 255 / 4;
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      out[i] = Math.round(src[i] / step) * step;
      out[i + 1] = Math.round(src[i + 1] / step) * step;
      out[i + 2] = Math.round(src[i + 2] / step) * step;
      out[i + 3] = a;
    }
    return out;
  }

  function fxHalftone(src, w, h) {
    const cell = clamp(Math.round(Math.min(w, h) / 90), 4, 24);
    const cw = Math.ceil(w / cell), ch = Math.ceil(h / cell);
    const grid = new Float32Array(cw * ch);
    const gray = grayArray(src, w, h);
    for (let gy = 0; gy < ch; gy++) {
      for (let gx = 0; gx < cw; gx++) {
        let s = 0, n = 0;
        const y1 = Math.min(h, (gy + 1) * cell), x1 = Math.min(w, (gx + 1) * cell);
        for (let yy = gy * cell; yy < y1; yy++) {
          for (let xx = gx * cell; xx < x1; xx++) { s += gray[yy * w + xx]; n++; }
        }
        grid[gy * cw + gx] = n ? s / n : 0;
      }
    }
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < h; y++) {
      const gy = Math.floor(y / cell);
      const cy = gy * cell + cell / 2;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, a = src[i + 3];
        if (a === 0) continue;
        const gx = Math.floor(x / cell);
        const cx = gx * cell + cell / 2;
        const d = Math.sqrt((x + 0.5 - cx) * (x + 0.5 - cx) + (y + 0.5 - cy) * (y + 0.5 - cy));
        const rad = cell * 0.56 * Math.sqrt(1 - grid[gy * cw + gx] / 255);
        const m = clamp(rad - d + 0.5, 0, 1); // dot coverage
        out[i] = 247 + (src[i] * 0.3 - 247) * m;
        out[i + 1] = 244 + (src[i + 1] * 0.3 - 244) * m;
        out[i + 2] = 236 + (src[i + 2] * 0.3 - 236) * m;
        out[i + 3] = a;
      }
    }
    return out;
  }

  function fxEmboss(src, w, h) {
    const gray = grayArray(src, w, h);
    const at = (x, y) => gray[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, a = src[i + 3];
        if (a === 0) continue;
        const v = 128 + (at(x - 1, y - 1) - at(x + 1, y + 1)) * 1.9 + (at(x - 1, y) - at(x + 1, y)) * 0.45;
        out[i] = v + 6; out[i + 1] = v + 2; out[i + 2] = v - 8; out[i + 3] = a;
      }
    }
    return out;
  }

  function fxPixelate(src, w, h, def) {
    const frac = def && def.block ? def.block : 0.035;
    const block = clamp(Math.round(Math.min(w, h) * frac), 4, 64);
    const out = new Uint8ClampedArray(src.length);
    for (let by = 0; by < h; by += block) {
      const y1 = Math.min(h, by + block);
      for (let bx = 0; bx < w; bx += block) {
        const x1 = Math.min(w, bx + block);
        // Alpha-weighted block mean so transparent pixels never darken the fringe;
        // the per-pixel alpha silhouette is preserved.
        let sr = 0, sg = 0, sb = 0, sw = 0;
        for (let y = by; y < y1; y++) {
          for (let x = bx; x < x1; x++) {
            const i = (y * w + x) * 4, wa = src[i + 3] / 255;
            sr += src[i] * wa; sg += src[i + 1] * wa; sb += src[i + 2] * wa; sw += wa;
          }
        }
        const r = sw > 0 ? sr / sw : 0, g = sw > 0 ? sg / sw : 0, b = sw > 0 ? sb / sw : 0;
        for (let y = by; y < y1; y++) {
          for (let x = bx; x < x1; x++) {
            const i = (y * w + x) * 4;
            out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = src[i + 3];
          }
        }
      }
    }
    return out;
  }

  function fxVignette(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, a = src[i + 3];
        if (a === 0) continue;
        const v = vignetteAt(x, y, w, h, 0.68, 0.3);
        out[i] = src[i] * v; out[i + 1] = src[i + 1] * v; out[i + 2] = src[i + 2] * v; out[i + 3] = a;
      }
    }
    return out;
  }

  function fxGrain(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, a = src[i + 3];
        if (a === 0) continue;
        const n = (hash2(x, y, 11) - 0.5) * 86;
        out[i] = src[i] + n; out[i + 1] = src[i + 1] + n; out[i + 2] = src[i + 2] + n; out[i + 3] = a;
      }
    }
    return out;
  }

  function fxSoftFocus(src, w, h) {
    const radius = clamp(Math.round(Math.min(w, h) / 40), 2, 24);
    const blur = blurPremult(src, w, h, radius);
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      out[i] = 255 - (255 - src[i]) * (255 - blur[i]) / 255;
      out[i + 1] = 255 - (255 - src[i + 1]) * (255 - blur[i + 1]) / 255;
      out[i + 2] = 255 - (255 - src[i + 2]) * (255 - blur[i + 2]) / 255;
      out[i + 3] = a;
    }
    return out;
  }

  function fxSharpen(src, w, h) {
    const blur = blurPremult(src, w, h, 1);
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      out[i] = src[i] + (src[i] - blur[i]) * 1.6;
      out[i + 1] = src[i + 1] + (src[i + 1] - blur[i + 1]) * 1.6;
      out[i + 2] = src[i + 2] + (src[i + 2] - blur[i + 2]) * 1.6;
      out[i + 3] = a;
    }
    return out;
  }

  function fxNegative(src) {
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      if (a === 0) continue;
      out[i] = 255 - src[i]; out[i + 1] = 255 - src[i + 1]; out[i + 2] = 255 - src[i + 2]; out[i + 3] = a;
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Registry                                                            */
  /* ------------------------------------------------------------------ */

  const FILTERS = [
    { id: 'vintage', name: '复古', en: 'Vintage', category: 'classic', defaultIntensity: 85, description: '暖黄偏色、低饱和与轻微暗角，怀旧老照片质感。', fn: fxVintage },
    { id: 'sepia', name: '棕褐', en: 'Sepia', category: 'classic', defaultIntensity: 90, description: '经典棕褐色调，柔和统一。', fn: fxSepia },
    { id: 'noir', name: '黑白', en: 'Noir', category: 'classic', defaultIntensity: 90, description: '高对比黑白，暗部更深、亮部更亮。', fn: fxNoir },
    { id: 'fade', name: '褪色', en: 'Fade', category: 'classic', defaultIntensity: 90, description: '抬起黑位、降低饱和，褪色胶片感。', fn: fxFade },
    { id: 'film', name: '胶片', en: 'Film', category: 'film', defaultIntensity: 85, description: '胶片曲线、分离色调、颗粒与轻暗角。', fn: fxFILM },
    { id: 'lomo', name: 'LOMO', en: 'LOMO', category: 'film', defaultIntensity: 90, description: '高饱和、高对比、浓重暗角的 LOMO 风格。', fn: fxLomo },
    { id: 'polaroid', name: '拍立得', en: 'Polaroid', category: 'film', defaultIntensity: 90, description: '提亮阴影、暖色偏移的拍立得相纸色调。', fn: fxPolaroid },
    { id: 'warm', name: '暖阳', en: 'Warm', category: 'color', defaultIntensity: 100, description: '整体加暖、提亮暖色，像午后阳光。', fn: fxWarm },
    { id: 'cool', name: '冷调', en: 'Cool', category: 'color', defaultIntensity: 100, description: '偏蓝青的冷色氛围，适合夜景与雪景。', fn: fxCooL },
    { id: 'vivid', name: '鲜艳', en: 'Vivid', category: 'color', defaultIntensity: 100, description: '提升饱和度与对比度，色彩更通透。', fn: fxVivid },
    { id: 'teal-orange', name: '青橙', en: 'Teal & Orange', category: 'color', defaultIntensity: 100, description: '暗部偏青、亮部偏橙的电影调色。', fn: fxTealOrange },
    { id: 'cyberpunk', name: '赛博朋克', en: 'Cyberpunk', category: 'color', defaultIntensity: 85, description: '霓虹洋红高光 + 蓝紫暗部的赛博朋克调色。', fn: fxCyberpunk },
    { id: 'sketch', name: '素描', en: 'Sketch', category: 'artistic', defaultIntensity: 100, description: 'Sobel 边缘提取，白纸上的铅笔线稿。', fn: fxSketch },
    { id: 'comic', name: '漫画', en: 'Comic', category: 'artistic', defaultIntensity: 100, description: '色阶压缩 + 饱和度增强 + 描边，卡通漫画风。', fn: fxComic },
    { id: 'oil', name: '油画', en: 'Oil Paint', category: 'artistic', defaultIntensity: 100, description: 'Kuwahara 滤镜，笔触般的色块涂抹。', fn: fxOil, heavy: true },
    { id: 'posterize', name: '海报化', en: 'Posterize', category: 'artistic', defaultIntensity: 100, description: '把每个通道压缩为 5 级色阶，海报/丝网印刷感。', fn: fxPosterize },
    { id: 'halftone', name: '半色调', en: 'Halftone', category: 'artistic', defaultIntensity: 100, description: '网点印刷效果：暗部网点大、亮部网点小。', fn: fxHalftone },
    { id: 'emboss', name: '浮雕', en: 'Emboss', category: 'artistic', defaultIntensity: 100, description: '方向性边缘差值，形成浮雕凸起效果。', fn: fxEmboss },
    { id: 'pixelate', name: '像素化', en: 'Pixelate', category: 'fx', defaultIntensity: 100, description: '按小块取平均色，马赛克像素风。', fn: fxPixelate, block: 0.035 },
    { id: 'mosaic', name: '马赛克', en: 'Mosaic', category: 'fx', defaultIntensity: 100, description: '更大的色块马赛克，适合遮挡与抽象化。', fn: fxPixelate, block: 0.08 },
    { id: 'vignette', name: '暗角', en: 'Vignette', category: 'fx', defaultIntensity: 80, description: '四周平滑压暗，把视线聚到画面中心。', fn: fxVignette },
    { id: 'grain', name: '颗粒', en: 'Grain', category: 'fx', defaultIntensity: 70, description: '确定性噪点颗粒，模拟高感光度胶片。', fn: fxGrain },
    { id: 'soft-focus', name: '柔焦', en: 'Soft Focus', category: 'fx', defaultIntensity: 80, description: '模糊层与锐利层滤色叠加，柔和的梦幻光晕。', fn: fxSoftFocus },
    { id: 'sharpen', name: '锐化', en: 'Sharpen', category: 'fx', defaultIntensity: 70, description: 'USM 反锐化遮罩，强化边缘细节。', fn: fxSharpen },
    { id: 'negative', name: '负片', en: 'Negative', category: 'fx', defaultIntensity: 100, description: 'RGB 反相，底片效果。', fn: fxNegative }
  ];

  /* ------------------------------------------------------------------ */
  /* Imported .cube LUTs (1D / 3D) — offline, deterministic              */
  /* ------------------------------------------------------------------ */

  const LUTS = new Map();
  const MAX_LUT_TEXT = 16 * 1024 * 1024;
  const MAX_LUT_3D_SIZE = 129;
  const MAX_LUT_1D_SIZE = 65536;

  function lutShortHash(value) {
    const s = String(value == null ? '' : value);
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36).slice(0, 6);
  }

  // Stable slug for a LUT id ("lut:<slug>"). ASCII letters/digits survive; other names get a short hash.
  // Names longer than 40 characters keep a readable prefix plus a hash of the full name, so two
  // long names that share the same prefix never collapse into one id (and never overwrite each other).
  function lutSlug(value) {
    const raw = String(value == null ? '' : value).trim().replace(/\.cube$/i, '');
    const full = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!full) return 'lut-' + lutShortHash(raw || 'cube');
    if (full.length <= 40) return full;
    const prefix = full.slice(0, 33).replace(/-+$/g, '');
    return prefix + '-' + lutShortHash(raw.toLowerCase());
  }

  // Parses the Adobe .cube text format (TITLE, LUT_3D_SIZE / LUT_1D_SIZE, DOMAIN_MIN / DOMAIN_MAX,
  // LUT_3D_INPUT_RANGE / LUT_1D_INPUT_RANGE, # comments). Data rows are "r g b" floats.
  // 3D ordering follows the spec: red changes fastest, then green, then blue.
  function parseCube(text) {
    if (typeof text !== 'string') throw new Error('.cube LUT 必须是文本内容。');
    if (text.length > MAX_LUT_TEXT) throw new Error('.cube LUT 文件过大（上限 16 MB）。');
    if (!text.trim()) throw new Error('.cube LUT 文件为空。');
    const lines = text.split(/\r\n|\n|\r/);
    let title = '';
    let type = null;
    let size = 0;
    let domainMin = [0, 0, 0];
    let domainMax = [1, 1, 1];
    const values = [];
    let contentLines = 0;
    const num = (tok) => {
      const n = Number(tok);
      if (!Number.isFinite(n)) throw new Error('无效的数字：' + JSON.stringify(tok));
      return n;
    };
    for (let li = 0; li < lines.length; li++) {
      let line = lines[li];
      const hash = line.indexOf('#');
      if (hash >= 0) line = line.slice(0, hash);
      line = line.trim();
      if (!line) continue;
      contentLines++;
      const parts = line.split(/\s+/);
      const key = parts[0].toUpperCase();
      if (key === 'TITLE') {
        let rest = line.slice(parts[0].length).trim();
        if (rest.length >= 2 && rest[0] === '"' && rest[rest.length - 1] === '"') rest = rest.slice(1, -1);
        title = rest.slice(0, 120);
      } else if (key === 'LUT_3D_SIZE' || key === 'LUT_1D_SIZE') {
        if (type) throw new Error('LUT 只能声明一次 LUT_3D_SIZE 或 LUT_1D_SIZE。');
        const want = key === 'LUT_3D_SIZE' ? '3d' : '1d';
        const max = want === '3d' ? MAX_LUT_3D_SIZE : MAX_LUT_1D_SIZE;
        const n = Number(parts[1]);
        if (!Number.isInteger(n) || n < 2 || n > max) throw new Error(key + ' 必须是 2..' + max + ' 的整数（收到 ' + (parts[1] || '空') + '）。');
        type = want;
        size = n;
      } else if (key === 'DOMAIN_MIN' || key === 'DOMAIN_MAX') {
        if (parts.length < 4) throw new Error(key + ' 需要 3 个数字。');
        const v = [num(parts[1]), num(parts[2]), num(parts[3])];
        if (key === 'DOMAIN_MIN') domainMin = v; else domainMax = v;
      } else if (key === 'LUT_3D_INPUT_RANGE' || key === 'LUT_1D_INPUT_RANGE') {
        if (parts.length < 3) throw new Error(key + ' 需要 2 个数字。');
        const lo = num(parts[1]);
        const hi = num(parts[2]);
        if (!(hi > lo)) throw new Error(key + ' 上限必须大于下限。');
        domainMin = [lo, lo, lo];
        domainMax = [hi, hi, hi];
      } else if (/^[+-]?(\d|\.\d)/.test(parts[0])) {
        if (parts.length !== 3) throw new Error('第 ' + (li + 1) + ' 行应为 3 个数字（RGB）。');
        values.push(num(parts[0]), num(parts[1]), num(parts[2]));
      } else {
        throw new Error('无法识别的 .cube 指令：' + parts[0]);
      }
    }
    if (!contentLines) throw new Error('.cube LUT 文件为空。');
    if (!type) throw new Error('缺少 LUT_3D_SIZE 或 LUT_1D_SIZE。');
    for (let c = 0; c < 3; c++) {
      if (!(domainMax[c] > domainMin[c])) throw new Error('DOMAIN_MAX 必须大于 DOMAIN_MIN。');
    }
    const rows = type === '3d' ? size * size * size : size;
    if (values.length !== rows * 3) {
      throw new Error('LUT 数据行数不匹配：需要 ' + rows + ' 行，实际 ' + (values.length / 3) + ' 行。');
    }
    const data = new Float32Array(values.length);
    for (let i = 0; i < values.length; i++) data[i] = values[i];
    return { title, type, size, domainMin, domainMax, data };
  }

  function applyLutRaw(src, w, h, lut) {
    const out = new Uint8ClampedArray(src.length);
    const { type, size, data } = lut;
    const dmin = lut.domainMin;
    const span = [lut.domainMax[0] - dmin[0], lut.domainMax[1] - dmin[1], lut.domainMax[2] - dmin[2]];
    const n = size;
    const last = n - 1;
    const toOut = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255));
    if (type === '3d') {
      for (let i = 0; i < src.length; i += 4) {
        const a = src[i + 3];
        if (a === 0) continue;
        let r = (src[i] / 255 - dmin[0]) / span[0];
        let g = (src[i + 1] / 255 - dmin[1]) / span[1];
        let b = (src[i + 2] / 255 - dmin[2]) / span[2];
        r = r < 0 ? 0 : r > 1 ? 1 : r;
        g = g < 0 ? 0 : g > 1 ? 1 : g;
        b = b < 0 ? 0 : b > 1 ? 1 : b;
        const fr = r * last, fg = g * last, fb = b * last;
        const ir0 = Math.floor(fr), ig0 = Math.floor(fg), ib0 = Math.floor(fb);
        const ir1 = ir0 >= last ? last : ir0 + 1;
        const ig1 = ig0 >= last ? last : ig0 + 1;
        const ib1 = ib0 >= last ? last : ib0 + 1;
        const tr = fr - ir0, tg = fg - ig0, tb = fb - ib0;
        const row00 = (ib0 * n + ig0) * n;
        const row10 = (ib0 * n + ig1) * n;
        const row01 = (ib1 * n + ig0) * n;
        const row11 = (ib1 * n + ig1) * n;
        for (let c = 0; c < 3; c++) {
          const c000 = data[(row00 + ir0) * 3 + c];
          const c100 = data[(row00 + ir1) * 3 + c];
          const c010 = data[(row10 + ir0) * 3 + c];
          const c110 = data[(row10 + ir1) * 3 + c];
          const c001 = data[(row01 + ir0) * 3 + c];
          const c101 = data[(row01 + ir1) * 3 + c];
          const c011 = data[(row11 + ir0) * 3 + c];
          const c111 = data[(row11 + ir1) * 3 + c];
          const c00 = c000 + (c100 - c000) * tr;
          const c10 = c010 + (c110 - c010) * tr;
          const c01 = c001 + (c101 - c001) * tr;
          const c11 = c011 + (c111 - c011) * tr;
          const c0 = c00 + (c10 - c00) * tg;
          const c1 = c01 + (c11 - c01) * tg;
          out[i + c] = toOut(c0 + (c1 - c0) * tb);
        }
        out[i + 3] = a;
      }
    } else {
      for (let i = 0; i < src.length; i += 4) {
        const a = src[i + 3];
        if (a === 0) continue;
        for (let c = 0; c < 3; c++) {
          let t = (src[i + c] / 255 - dmin[c]) / span[c];
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const f = t * last;
          const i0 = Math.floor(f);
          const i1 = i0 >= last ? last : i0 + 1;
          const w1 = f - i0;
          const v = data[i0 * 3 + c] + (data[i1 * 3 + c] - data[i0 * 3 + c]) * w1;
          out[i + c] = toOut(v);
        }
        out[i + 3] = a;
      }
    }
    return out;
  }

  // Registers (or replaces) an imported LUT from raw .cube text. Returns its public info.
  function registerLut(input) {
    if (!input || typeof input !== 'object') throw new Error('registerLut 需要 { id?, name?, cube }。');
    const cubeText = input.cube != null ? input.cube : input.text;
    const parsed = parseCube(cubeText);
    const displayName = String(input.name || parsed.title || '').trim().slice(0, 60) || '导入的 LUT';
    const id = 'lut:' + lutSlug(String(input.id || displayName).replace(/^lut:/i, ''));
    const def = {
      id,
      name: displayName,
      en: String(input.en || 'LUT').trim().slice(0, 60) || 'LUT',
      category: 'lut',
      defaultIntensity: 100,
      description: String(input.description || '').trim().slice(0, 240) ||
        ('导入的 .cube LUT（' + (parsed.type === '3d' ? parsed.size + '³ 3D' : parsed.size + ' 点 1D') + ' · 离线本地）'),
      heavy: true,
      imported: true,
      lut: parsed,
      fn: function (src, w, h, d) { return applyLutRaw(src, w, h, d.lut); }
    };
    LUTS.set(id, def);
    return publicInfo(def);
  }

  // Optional synchronous loader for .cube text (set by the renderer, backed by a single-file IPC read).
  // Lets a LUT be listed from metadata alone and only read/parsed when it is actually used.
  let lutLoader = null;
  function setLutLoader(fn) {
    lutLoader = typeof fn === 'function' ? fn : null;
  }

  function ensureLutData(def) {
    if (!def || !def.lut) return false;
    if (def.lut.data) return true;
    if (typeof lutLoader !== 'function') return false;
    try {
      const text = lutLoader(def.id);
      if (typeof text !== 'string') return false;
      def.lut = parseCube(text);
      def.pending = false;
      return true;
    } catch (_) { return false; }
  }

  // Registers a metadata-only LUT entry (no .cube text yet). Its data is loaded on first use through
  // the loader, or replaced by a later registerLut() with the text. Keeps already-loaded entries.
  function registerLutStub(input) {
    if (!input || typeof input !== 'object') throw new Error('registerLutStub 需要 { id, name, type, size }。');
    const displayName = String(input.name || '').trim().slice(0, 60) || '导入的 LUT';
    const id = 'lut:' + lutSlug(String(input.id || displayName).replace(/^lut:/i, ''));
    const cur = LUTS.get(id);
    if (cur && cur.lut && cur.lut.data) {
      if (input.name) cur.name = displayName;
      return publicInfo(cur);
    }
    const type = input.type === '1d' ? '1d' : '3d';
    const size = Number.isInteger(input.size) && input.size > 0 ? input.size : 0;
    const def = {
      id,
      name: displayName,
      en: 'LUT',
      category: 'lut',
      defaultIntensity: 100,
      description: String(input.description || '').trim().slice(0, 240) ||
        ('导入的 .cube LUT（' + (type === '3d' ? (size || '?') + '³ 3D' : (size || '?') + ' 点 1D') + ' · 离线本地）'),
      heavy: true,
      imported: true,
      pending: true,
      lut: { type, size, title: String(input.title || '').slice(0, 120), domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: null },
      fn: function (src, w, h, d) { return applyLutRaw(src, w, h, d.lut); }
    };
    LUTS.set(id, def);
    return publicInfo(def);
  }

  function isLutLoaded(query) {
    const id = resolveLutId(query);
    const def = id ? LUTS.get(id) : null;
    return Boolean(def && def.lut && def.lut.data);
  }

  function resolveLutId(query) {
    if (query == null) return null;
    const raw = String(query).trim().toLowerCase();
    if (!raw) return null;
    if (LUTS.has(raw)) return raw;
    if (raw.startsWith('lut:')) {
      const id = 'lut:' + lutSlug(raw.slice(4));
      if (LUTS.has(id)) return id;
    }
    const slugId = 'lut:' + lutSlug(raw);
    for (const def of LUTS.values()) {
      if (def.id === slugId || def.name.toLowerCase() === raw || def.en.toLowerCase() === raw) return def.id;
    }
    return null;
  }

  function unregisterLut(query) {
    const id = resolveLutId(query);
    if (!id) return null;
    const def = LUTS.get(id);
    LUTS.delete(id);
    return publicInfo(def);
  }

  function listLuts() {
    return Array.from(LUTS.values()).map(publicInfo);
  }

  function clearLuts() {
    LUTS.clear();
  }

  const BY_ID = new Map(FILTERS.map((f) => [f.id, f]));
  const CATEGORY_NAME = new Map(CATEGORIES.map((c) => [c.id, c.name]));

  function publicInfo(def) {
    const info = {
      id: def.id, name: def.name, en: def.en, category: def.category,
      category_name: CATEGORY_NAME.get(def.category) || (def.category === 'lut' ? 'LUT' : def.category),
      description: def.description, default_intensity: def.defaultIntensity,
      heavy: Boolean(def.heavy)
    };
    if (def.imported) {
      info.imported = true;
      info.lut = { type: def.lut.type, size: def.lut.size, title: def.lut.title || '' };
    }
    return info;
  }

  function list() {
    return FILTERS.map(publicInfo).concat(Array.from(LUTS.values()).map(publicInfo));
  }

  function get(id) {
    const raw = String(id == null ? '' : id).trim().toLowerCase();
    const def = BY_ID.get(raw) || LUTS.get(raw);
    if (def) return publicInfo(def);
    const lutId = resolveLutId(id);
    return lutId ? publicInfo(LUTS.get(lutId)) : null;
  }

  // Accepts an id ("teal-orange"), English name ("Teal & Orange"), Chinese name ("青橙"),
  // a loose spelling ("teal orange", "TEAL_ORANGE"), or an imported LUT id/name.
  // Returns the canonical id or null.
  function resolve(query) {
    if (query == null) return null;
    const raw = String(query).trim().toLowerCase();
    if (!raw) return null;
    if (BY_ID.has(raw)) return raw;
    const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
    const key = norm(raw);
    for (const def of FILTERS) {
      if (def.name.toLowerCase() === raw) return def.id;
      if (norm(def.en) === key || norm(def.id) === key) return def.id;
    }
    return resolveLutId(query);
  }

  /* ------------------------------------------------------------------ */
  /* Public pixel API                                                    */
  /* ------------------------------------------------------------------ */

  // imageData: ImageData or {data: Uint8ClampedArray, width, height}.
  // Returns a NEW {data, width, height} — the input is never mutated.
  // intensity: 0..100 (0 → exact copy of the input, 100 → full effect, in-between → linear blend).
  function applyToImageData(imageData, id, intensity) {
    if (!imageData || !imageData.data || !imageData.width || !imageData.height) {
      throw new Error('applyToImageData 需要 {data, width, height} 图像数据。');
    }
    const rawId = String(id == null ? '' : id).trim().toLowerCase();
    const def = BY_ID.get(rawId) || LUTS.get(rawId);
    if (!def) throw new Error('未知滤镜：' + JSON.stringify(id) + '。可用：' + FILTERS.concat(Array.from(LUTS.values())).map((f) => f.id).join(', '));
    if (def.imported && !ensureLutData(def)) throw new Error('LUT 数据不可用：' + def.id + '（.cube 文件可能已被移除或损坏）。');
    const w = imageData.width | 0, h = imageData.height | 0;
    const src = imageData.data;
    if (src.length < w * h * 4) throw new Error('图像数据长度与宽高不匹配。');
    const raw = intensity === undefined || intensity === null ? 100 : Number(intensity);
    if (!Number.isFinite(raw)) throw new Error('滤镜强度必须是 0..100 的数字（收到 ' + JSON.stringify(intensity) + '）。');
    const t = clamp(raw, 0, 100) / 100;
    const out = new Uint8ClampedArray(src.length);
    if (t <= 0) { out.set(src); return { data: out, width: w, height: h }; }
    const full = def.fn(src, w, h, def);
    if (t >= 1) { out.set(full); return { data: out, width: w, height: h }; }
    for (let i = 0; i < src.length; i += 4) {
      out[i] = src[i] + (full[i] - src[i]) * t;
      out[i + 1] = src[i + 1] + (full[i + 1] - src[i + 1]) * t;
      out[i + 2] = src[i + 2] + (full[i + 2] - src[i + 2]) * t;
      out[i + 3] = src[i + 3] + (full[i + 3] - src[i + 3]) * t;
    }
    return { data: out, width: w, height: h };
  }

  // Browser helper: returns a NEW canvas with the filter applied. The source canvas is untouched.
  function applyToCanvas(canvas, id, intensity) {
    if (typeof document === 'undefined') throw new Error('applyToCanvas 只能在浏览器环境使用。');
    if (!canvas || !canvas.width || !canvas.height) throw new Error('applyToCanvas 需要有效的 canvas。');
    const w = canvas.width, h = canvas.height;
    const ctx = canvas.getContext('2d');
    const img = ctx.getImageData(0, 0, w, h);
    const res = applyToImageData(img, id, intensity);
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const octx = out.getContext('2d');
    const outImg = octx.createImageData(w, h);
    outImg.data.set(res.data);
    octx.putImageData(outImg, 0, 0);
    return out;
  }

  return {
    VERSION,
    CATEGORIES: CATEGORIES.map((c) => ({ ...c })),
    FILTERS: FILTERS.map(publicInfo),
    list,
    get,
    resolve,
    applyToImageData,
    applyToCanvas,
    // Imported .cube LUTs (1D/3D). Not part of the built-in FILTERS/CATEGORIES lists.
    LUT_CATEGORY: { id: 'lut', name: 'LUT' },
    MAX_LUT_TEXT,
    lutSlug,
    lutShortHash,
    parseCube,
    registerLut,
    registerLutStub,
    isLutLoaded,
    setLutLoader,
    unregisterLut,
    listLuts,
    clearLuts,
    resolveLutId
  };
});
