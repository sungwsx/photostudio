'use strict';

/*
 * PhotoStudio 标注驱动编辑 2.0（P1 · ta1z9l）
 *
 * Pure Node module (pngjs-free core: operates on RGBA pixels). Detects colored
 * annotation boxes / marks (red, green, blue, yellow, orange, purple) drawn on
 * an image, resolves numbered labels from OCR lines, and maps per-annotation
 * actions (replace / redact / fill / skip) to concrete edit operations.
 *
 *   const A = require('./annotation-v2');
 *   const annotations = A.detectAnnotations({ width, height, rgba, ocrLines });
 *   const plan = A.planActions(annotations, [{ by: 'color', value: 'green', action: 'replace', image_path }]);
 */

const COLORS = {
  red: { name: '红', rgb: [220, 40, 40] },
  orange: { name: '橙', rgb: [240, 140, 30] },
  yellow: { name: '黄', rgb: [240, 200, 30] },
  green: { name: '绿', rgb: [40, 180, 60] },
  blue: { name: '蓝', rgb: [40, 90, 220] },
  purple: { name: '紫', rgb: [150, 70, 200] }
};

function colorFromRgb(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max < 110) return null;
  const sat = max === 0 ? 0 : (max - min) / max;
  if (sat < 0.45 || max - min < 70) return null;
  let h;
  const d = max - min;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h < 15 || h >= 345) return 'red';
  if (h < 45) return 'orange';
  if (h < 70) return 'yellow';
  if (h < 165) return 'green';
  if (h < 260) return 'blue';
  return 'purple';
}

function colorKey(value) {
  const s = String(value == null ? '' : value).trim().toLowerCase();
  if (COLORS[s]) return s;
  for (const key of Object.keys(COLORS)) if (COLORS[key].name === s) return key;
  return null;
}

/**
 * Detect colored annotation shapes in an RGBA buffer.
 * Returns annotations sorted top-to-bottom / left-to-right:
 *   { id, color, color_name, kind: 'box'|'mark', bbox, inner, number, pixels }
 */
function detectAnnotations(input) {
  const src = input && typeof input === 'object' ? input : {};
  const width = Math.round(Number(src.width)), height = Math.round(Number(src.height));
  if (!(width >= 1 && height >= 1)) throw new Error('无效的图片尺寸。');
  const rgba = src.rgba;
  if (!rgba || rgba.length < width * height * 4) throw new Error('rgba 像素数据长度与尺寸不匹配。');
  const minPixels = Math.max(12, Math.round(Number(src.min_pixels) || 30));

  // Classify annotation pixels once.
  const labels = new Uint8Array(width * height); // 0 = none, 1..6 = color index
  const colorKeys = Object.keys(COLORS);
  const keyToIndex = {};
  colorKeys.forEach((k, i) => { keyToIndex[k] = i + 1; });
  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    if (rgba[p + 3] < 128) continue;
    const c = colorFromRgb(rgba[p], rgba[p + 1], rgba[p + 2]);
    if (c) labels[i] = keyToIndex[c];
  }

  // Connected components (4-neighbour) per color.
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const raw = [];
  for (let start = 0; start < width * height; start++) {
    if (!labels[start] || seen[start]) continue;
    const colorIdx = labels[start];
    let sp = 0; stack[sp++] = start; seen[start] = 1;
    let x0 = width, y0 = height, x1 = -1, y1 = -1, count = 0;
    while (sp > 0) {
      const idx = stack[--sp];
      const x = idx % width, y = (idx - x) / width;
      count++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0) { const n = idx - 1; if (labels[n] === colorIdx && !seen[n]) { seen[n] = 1; stack[sp++] = n; } }
      if (x < width - 1) { const n = idx + 1; if (labels[n] === colorIdx && !seen[n]) { seen[n] = 1; stack[sp++] = n; } }
      if (y > 0) { const n = idx - width; if (labels[n] === colorIdx && !seen[n]) { seen[n] = 1; stack[sp++] = n; } }
      if (y < height - 1) { const n = idx + width; if (labels[n] === colorIdx && !seen[n]) { seen[n] = 1; stack[sp++] = n; } }
    }
    if (count < minPixels) continue;
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw < 6 || bh < 6) continue;
    // Rectangularity: fraction of the bbox perimeter that carries this color.
    let perTotal = 0, perHit = 0;
    for (let x = x0; x <= x1; x++) { perTotal += 2; if (labels[y0 * width + x] === colorIdx) perHit++; if (bh > 1 && labels[y1 * width + x] === colorIdx) perHit++; }
    for (let y = y0 + 1; y < y1; y++) { perTotal += 2; if (labels[y * width + x0] === colorIdx) perHit++; if (bw > 1 && labels[y * width + x1] === colorIdx) perHit++; }
    const perimeterHit = perTotal ? perHit / perTotal : 0;
    let kind = 'mark';
    let inner = null;
    if (perimeterHit >= 0.55 && bw >= 12 && bh >= 12) {
      kind = 'box';
      // Estimate border thickness from each side.
      const isC = (x, y) => labels[y * width + x] === colorIdx;
      let tLeft = 0, tRight = 0, tTop = 0, tBottom = 0;
      const maxT = Math.floor(Math.min(bw, bh) / 3);
      const midY = Math.floor((y0 + y1) / 2), midX = Math.floor((x0 + x1) / 2);
      while (tLeft < maxT && isC(x0 + tLeft, midY)) tLeft++;
      while (tRight < maxT && isC(x1 - tRight, midY)) tRight++;
      while (tTop < maxT && isC(midX, y0 + tTop)) tTop++;
      while (tBottom < maxT && isC(midX, y1 - tBottom)) tBottom++;
      const ix = x0 + Math.max(1, tLeft), iy = y0 + Math.max(1, tTop);
      const iw = bw - Math.max(1, tLeft) - Math.max(1, tRight);
      const ih = bh - Math.max(1, tTop) - Math.max(1, tBottom);
      if (iw >= 4 && ih >= 4) {
        // A hollow box has an interior mostly free of the border color; a solid
        // block (fillRect) has the same color inside → treat it as a mark.
        let insideTotal = 0, insideColored = 0;
        const step = Math.max(1, Math.floor(Math.min(iw, ih) / 12));
        for (let y = iy; y < iy + ih; y += step) for (let x = ix; x < ix + iw; x += step) {
          insideTotal++;
          if (labels[y * width + x] === colorIdx) insideColored++;
        }
        const insideFraction = insideTotal ? insideColored / insideTotal : 0;
        if (insideFraction <= 0.5) inner = { x: ix, y: iy, w: iw, h: ih };
        else { kind = 'mark'; inner = null; }
      }
    }
    raw.push({
      color: colorKeys[colorIdx - 1],
      color_name: COLORS[colorKeys[colorIdx - 1]].name,
      kind,
      bbox: { x: x0, y: y0, w: bw, h: bh },
      inner,
      pixels: count,
      perimeter_hit: Math.round(perimeterHit * 1000) / 1000
    });
  }

  // Sort top-to-bottom, then left-to-right.
  raw.sort((a, b) => (a.bbox.y - b.bbox.y) || (a.bbox.x - b.bbox.x) || (a.bbox.w * a.bbox.h - b.bbox.w * b.bbox.h));

  // Numbered labels from OCR: digit-only lines near a box's top-left corner.
  const ocrLines = Array.isArray(src.ocrLines) ? src.ocrLines : [];
  const digitLines = ocrLines
    .map((l) => ({ text: String(l && l.text || '').trim(), bbox: l && l.bbox }))
    .filter((l) => l.bbox && /^\d{1,2}$/.test(l.text))
    .map((l) => ({ number: parseInt(l.text, 10), bbox: l.bbox, used: false }));
  for (const ann of raw) {
    ann.number = null;
    if (ann.kind !== 'box') continue;
    const b = ann.bbox;
    const near = digitLines
      .filter((d) => !d.used)
      .map((d) => {
        const cx = d.bbox.x + d.bbox.w / 2, cy = d.bbox.y + d.bbox.h / 2;
        const inside = cx >= b.x - 8 && cx <= b.x + b.w + 8 && cy >= b.y - 8 && cy <= b.y + b.h + 8;
        if (!inside) return null;
        const cornerDist = Math.hypot(cx - b.x, cy - b.y);
        return { d, cornerDist };
      })
      .filter(Boolean)
      .sort((a, b2) => a.cornerDist - b2.cornerDist)[0];
    if (near) { ann.number = near.d.number; near.d.used = true; }
  }
  raw.forEach((a, i) => { a.id = 'a' + (i + 1); });
  return raw;
}

/**
 * Resolve annotation actions.
 * action spec: { by?: 'all'|'color'|'number'|'index'|'kind', value?, action: 'replace'|'redact'|'fill'|'skip', image_path?, fill?, fit?, radius? }
 */
function planActions(annotations, actions) {
  const list = Array.isArray(annotations) ? annotations : [];
  const specs = Array.isArray(actions) ? actions : (actions && typeof actions === 'object' ? [actions] : []);
  if (!specs.length) return { ok: false, error: '需要 actions（数组或单个对象），例如 [{ "by": "color", "value": "green", "action": "replace", "image_path": "/abs/x.png" }]。' };
  const ops = [];
  const skipped = [];
  const errors = [];
  const usedIds = new Set();
  for (let si = 0; si < specs.length; si++) {
    const spec = specs[si] && typeof specs[si] === 'object' ? specs[si] : {};
    const action = String(spec.action || '').trim().toLowerCase();
    if (!['replace', 'redact', 'fill', 'skip'].includes(action)) { errors.push('actions[' + si + '] 未知 action：' + spec.action + '（可用 replace / redact / fill / skip）'); continue; }
    const by = String(spec.by || 'all').trim().toLowerCase();
    let targets = [];
    if (by === 'all') targets = list.slice();
    else if (by === 'color') { const ck = colorKey(spec.value); if (!ck) { errors.push('actions[' + si + '] 未知颜色：' + spec.value); continue; } targets = list.filter((a) => a.color === ck); }
    else if (by === 'number') { const n = Number(spec.value); targets = list.filter((a) => a.number === n); }
    else if (by === 'index') { const i = Number(spec.value); targets = list.filter((a, idx) => (i >= 1 ? idx === i - 1 : i < 0 ? idx === list.length + i : false)); }
    else if (by === 'kind') targets = list.filter((a) => a.kind === String(spec.value || '').toLowerCase());
    else { errors.push('actions[' + si + '] 未知 by：' + by + '（可用 all / color / number / index / kind）'); continue; }
    if (!targets.length) { skipped.push({ action_spec: si, reason: '没有匹配的标注' }); continue; }
    for (const ann of targets) {
      if (usedIds.has(ann.id)) { skipped.push({ annotation_id: ann.id, reason: '已被前面的 action 处理' }); continue; }
      if (action === 'skip') { usedIds.add(ann.id); skipped.push({ annotation_id: ann.id, reason: 'skip' }); continue; }
      if (action === 'replace') {
        if (!spec.image_path) { errors.push('actions[' + si + '] replace 需要 image_path。'); continue; }
        if (!ann.inner) { skipped.push({ annotation_id: ann.id, reason: '不是矩形框（mark），无法 replace' }); continue; }
        usedIds.add(ann.id);
        ops.push({ annotation_id: ann.id, color: ann.color, action: 'replace', target: ann.inner, tool: 'photo_replace_region_with_image', args: { image_path: spec.image_path, x: ann.inner.x, y: ann.inner.y, width: ann.inner.w, height: ann.inner.h, fit: spec.fit || 'cover', radius: spec.radius, remove_annotation: true, annotation_bbox: ann.bbox } });
      } else if (action === 'redact') {
        usedIds.add(ann.id);
        const box = ann.inner || ann.bbox;
        ops.push({ annotation_id: ann.id, color: ann.color, action: 'redact', target: box, tool: 'photo_redact_sensitive', args: { boxes: [box], block_size: spec.block_size, ...(spec.padding != null ? { padding: spec.padding } : {}) } });
      } else if (action === 'fill') {
        usedIds.add(ann.id);
        const box = ann.inner || ann.bbox;
        ops.push({ annotation_id: ann.id, color: ann.color, action: 'fill', target: box, tool: 'photo_add_shape', args: { kind: 'rect', x: box.x, y: box.y, width: box.w, height: box.h, fill: spec.fill || '#ffffff', stroke: 'none' } });
      }
    }
  }
  return { ok: errors.length === 0 && ops.length > 0, ops, skipped, errors, matched: ops.length, total_annotations: list.length };
}

function guidance() {
  return {
    colors: Object.keys(COLORS).map((k) => ({ id: k, name: COLORS[k].name, rgb: COLORS[k].rgb })),
    actions: ['replace (image_path)', 'redact (pixelate)', 'fill (color)', 'skip'],
    selectors: ['all', 'color', 'number', 'index (1-based)', 'kind (box|mark)'],
    notes: [
      '支持多色框（红/橙/黄/绿/蓝/紫）与彩色标记（箭头/涂鸦等非矩形 → kind=mark）。',
      '编号来自 OCR 数字行（框左上角附近）；未运行 OCR 时 number 为 null。',
      'replace 只作用于矩形框内部（inner），红/彩色框线会保留；需要去掉框线请用 fill 覆盖或手动修补。'
    ]
  };
}

module.exports = { COLORS, colorKey, colorFromRgb, detectAnnotations, planActions, guidance };
