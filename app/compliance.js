'use strict';

/*
 * PhotoStudio 电商主图合规检查器（P0 · trbb0h）
 *
 * Pure Node module (no Electron, no network). Checks a raster image (RGBA
 * pixels) against common Chinese e-commerce main-image rules and returns a
 * structured report plus one-click fix suggestions.
 *
 *   const C = require('./compliance');
 *   const report = C.checkEcommerceCompliance({ width, height, rgba, ocrText, bytes, format, preset: 'taobao' });
 *   report.ok, report.checks, report.suggestions
 *
 * Presets: generic / taobao / jd / amazon. Every threshold can be overridden
 * through `options` (min_edge, white_threshold, border_fraction,
 * min_subject_ratio, max_subject_ratio, max_bytes, allowed_ratio, forbid_text).
 */

const PRESETS = {
  generic: {
    label: '通用电商主图', minEdge: 800, targetSize: 1000, whiteThreshold: 250, borderFraction: 0.85,
    minSubjectRatio: 0.55, maxSubjectRatio: 0.98, allowedRatio: 1, ratioTolerance: 0.02,
    maxBytes: 3 * 1024 * 1024, maxCenterOffset: 0.1
  },
  taobao: {
    label: '淘宝 / 天猫主图', minEdge: 800, targetSize: 800, whiteThreshold: 250, borderFraction: 0.85,
    minSubjectRatio: 0.6, maxSubjectRatio: 0.98, allowedRatio: 1, ratioTolerance: 0.02,
    maxBytes: 3 * 1024 * 1024, maxCenterOffset: 0.1
  },
  jd: {
    label: '京东主图', minEdge: 800, targetSize: 800, whiteThreshold: 250, borderFraction: 0.85,
    minSubjectRatio: 0.6, maxSubjectRatio: 0.98, allowedRatio: 1, ratioTolerance: 0.02,
    maxBytes: 3 * 1024 * 1024, maxCenterOffset: 0.1
  },
  amazon: {
    label: 'Amazon 主图', minEdge: 1600, targetSize: 1600, whiteThreshold: 252, borderFraction: 0.9,
    minSubjectRatio: 0.85, maxSubjectRatio: 0.98, allowedRatio: 1, ratioTolerance: 0.02,
    maxBytes: 10 * 1024 * 1024, maxCenterOffset: 0.1
  }
};

const WATERMARK_KEYWORDS = [
  '水印', '店铺', '微信', '威信', '加v', '加微', 'vx', '淘宝', '天猫', '京东', '拼多多', '旺旺',
  '二维码', '扫码', '促销', '限时', '特价', '包邮', '热卖', '爆款', '旗舰店', '官方', '正品',
  '假一赔十', '联系方式', '电话', '手机', '网址', '小红书', '抖音', '快手', '优惠', '折扣',
  '满减', '领券', '秒杀', '清仓', '工厂直销', '一件代发', '批发', '客服', '订购', '热线'
];
const WATERMARK_PATTERNS = [
  /1[3-9]\d{9}/,                       // 手机号
  /(?:https?:\/\/|www\.)\S+/i,          // 网址
  /(?:QQ|qq|VX|vx|v信|微信)\s*[:：]?\s*[A-Za-z0-9_-]{4,}/ // 联系方式
];

function normalizePreset(name) {
  const key = String(name || 'generic').trim().toLowerCase();
  if (PRESETS[key]) return { key, ...PRESETS[key] };
  return { key: 'generic', ...PRESETS['generic'] };
}

function resolveConfig(preset, options) {
  const cfg = normalizePreset(preset);
  const o = options && typeof options === 'object' ? options : {};
  const num = (v, fallback) => (v == null || !Number.isFinite(Number(v)) ? fallback : Number(v));
  cfg.minEdge = num(o.min_edge, cfg.minEdge);
  cfg.targetSize = num(o.target_size, cfg.targetSize);
  cfg.whiteThreshold = num(o.white_threshold, cfg.whiteThreshold);
  cfg.borderFraction = num(o.border_fraction, cfg.borderFraction);
  cfg.minSubjectRatio = num(o.min_subject_ratio, cfg.minSubjectRatio);
  cfg.maxSubjectRatio = num(o.max_subject_ratio, cfg.maxSubjectRatio);
  cfg.allowedRatio = num(o.allowed_ratio, cfg.allowedRatio);
  cfg.ratioTolerance = num(o.ratio_tolerance, cfg.ratioTolerance);
  cfg.maxBytes = num(o.max_bytes, cfg.maxBytes);
  cfg.maxCenterOffset = num(o.max_center_offset, cfg.maxCenterOffset);
  cfg.forbidText = Array.isArray(o.forbid_text) ? o.forbid_text.map((s) => String(s)).filter(Boolean) : [];
  return cfg;
}

function isWhite(r, g, b, t) { return r >= t && g >= t && b >= t; }

function normalizeOcrText(ocrText) {
  if (!ocrText) return null;
  if (Array.isArray(ocrText)) return ocrText.map((x) => (typeof x === 'string' ? x : (x && x.text) || '')).map((s) => s.trim()).filter(Boolean);
  if (typeof ocrText === 'string') return ocrText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return null;
}

function analyzePixels(width, height, rgba, cfg) {
  const w = Math.round(width), h = Math.round(height);
  if (!(w >= 1 && h >= 1)) throw new Error('无效的图片尺寸。');
  if (!rgba || rgba.length < w * h * 4) throw new Error('rgba 像素数据长度与尺寸不匹配。');
  const t = cfg.whiteThreshold;
  let transparent = 0;
  // Border samples: top / bottom rows + left / right columns (step so <= ~8000 samples).
  let borderTotal = 0, borderWhite = 0, sr = 0, sg = 0, sb = 0;
  const stepX = Math.max(1, Math.floor(w / 400)), stepY = Math.max(1, Math.floor(h / 400));
  const sample = (x, y) => {
    const i = (y * w + x) * 4;
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], a = rgba[i + 3];
    borderTotal++; sr += r; sg += g; sb += b;
    if (a >= 128 && isWhite(r, g, b, t)) borderWhite++;
  };
  for (let x = 0; x < w; x += stepX) { sample(x, 0); if (h > 1) sample(x, h - 1); }
  for (let y = 0; y < h; y += stepY) { sample(0, y); if (w > 1) sample(w - 1, y); }
  // Subject bbox + transparency scan.
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  const tBg = Math.max(0, t - 4);
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      const i = row + x * 4;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], a = rgba[i + 3];
      if (a < 128) { transparent++; continue; }
      if (!isWhite(r, g, b, tBg)) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  const hasSubject = x1 >= 0;
  const bbox = hasSubject ? { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : null;
  const subjectRatio = bbox ? Math.max(bbox.w / w, bbox.h / h) : 0;
  const centerOffset = bbox ? Math.max(Math.abs((bbox.x + bbox.w / 2) - w / 2) / w, Math.abs((bbox.y + bbox.h / 2) - h / 2) / h) : 1;
  return {
    border_white_fraction: borderTotal ? borderWhite / borderTotal : 0,
    mean_border_rgb: borderTotal ? [Math.round(sr / borderTotal), Math.round(sg / borderTotal), Math.round(sb / borderTotal)] : null,
    bbox, subject_ratio: Math.round(subjectRatio * 10000) / 10000,
    center_offset: Math.round(centerOffset * 10000) / 10000,
    transparent_fraction: Math.round((transparent / (w * h)) * 10000) / 10000,
    white_threshold: t
  };
}

function detectWatermarkText(ocrText, cfg) {
  const lines = normalizeOcrText(ocrText);
  if (!lines) return { ran: false, found: [], lines: [] };
  const found = [];
  for (const line of lines) {
    const lower = line.toLowerCase();
    let hit = null;
    for (const kw of WATERMARK_KEYWORDS) {
      if (lower.includes(kw.toLowerCase())) { hit = kw; break; }
    }
    if (!hit) {
      for (const re of WATERMARK_PATTERNS) {
        const m = line.match(re);
        if (m) { hit = m[0]; break; }
      }
    }
    if (!hit) {
      for (const kw of cfg.forbidText) {
        if (lower.includes(kw.toLowerCase())) { hit = kw; break; }
      }
    }
    if (hit) found.push({ text: line.slice(0, 120), keyword: hit });
  }
  return { ran: true, found, lines };
}

/**
 * Check one image for e-commerce main-image compliance.
 * @param {object} input { width, height, rgba, ocrText?, bytes?, format?, preset?, options? }
 */
function checkEcommerceCompliance(input) {
  const src = input && typeof input === 'object' ? input : {};
  const cfg = resolveConfig(src.preset, src.options);
  const width = Math.round(Number(src.width));
  const height = Math.round(Number(src.height));
  const a = analyzePixels(width, height, src.rgba, cfg);
  const ocr = detectWatermarkText(src.ocrText, cfg);
  const checks = [];
  const add = (id, name, ok, detail, hint, skipped) => {
    checks.push({ id, name, ok: Boolean(ok), ...(skipped ? { skipped: true } : {}), detail, ...(ok ? {} : { hint }) });
  };

  // 1. min edge
  const minEdge = Math.min(width, height);
  add('min_edge', '最小边 ≥ ' + cfg.minEdge + 'px', minEdge >= cfg.minEdge,
    { width, height, min_edge: minEdge, expected_min_edge: cfg.minEdge },
    '尺寸太小：用 photo_resize_document 放大到至少 ' + cfg.targetSize + '×' + cfg.targetSize + '（或套用电商多尺寸配方）。');

  // 2. aspect ratio (main image is usually square)
  const ratio = width / height;
  const ratioOk = Math.abs(ratio - cfg.allowedRatio) <= cfg.ratioTolerance;
  add('aspect_ratio', '主图比例 ' + cfg.allowedRatio + ':1', ratioOk,
    { ratio: Math.round(ratio * 10000) / 10000, expected: cfg.allowedRatio, tolerance: cfg.ratioTolerance },
    '主图应为 1:1 方图：photo_resize_document { width: ' + cfg.targetSize + ', height: ' + cfg.targetSize + ', fit: "contain" } 后补白底。');

  // 3. white background (border pixels)
  const whiteOk = a.border_white_fraction >= cfg.borderFraction;
  add('white_background', '白底（边界像素 ≥ ' + Math.round(cfg.borderFraction * 100) + '% 为近白）', whiteOk,
    { border_white_fraction: Math.round(a.border_white_fraction * 10000) / 10000, expected_min: cfg.borderFraction, white_threshold: cfg.whiteThreshold, mean_border_rgb: a.mean_border_rgb },
    '背景不是纯白：photo_remove_background → photo_replace_background { color: "#ffffff" }（或套用配方 community-ecommerce-white-bg）。');

  // 4. subject ratio
  const subOk = a.bbox && a.subject_ratio >= cfg.minSubjectRatio && a.subject_ratio <= cfg.maxSubjectRatio;
  add('subject_ratio', '主体占比 ' + Math.round(cfg.minSubjectRatio * 100) + '%–' + Math.round(cfg.maxSubjectRatio * 100) + '%', subOk,
    { bbox: a.bbox, subject_ratio: a.subject_ratio, expected_min: cfg.minSubjectRatio, expected_max: cfg.maxSubjectRatio },
    a.bbox ? '主体占比不在范围：裁剪或重新构图（photo_crop_document / photo_resize_document），让商品占画面 ' + Math.round(cfg.minSubjectRatio * 100) + '%–' + Math.round(cfg.maxSubjectRatio * 100) + '%。' : '未检测到主体（整张图接近纯白）：请检查图片内容。');

  // 5. subject centered
  const centerOk = a.bbox && a.center_offset <= cfg.maxCenterOffset;
  add('subject_centered', '主体居中（偏移 ≤ ' + Math.round(cfg.maxCenterOffset * 100) + '%）', centerOk,
    { center_offset: a.center_offset, expected_max: cfg.maxCenterOffset, bbox: a.bbox },
    '主体偏边：把商品居中摆放后再导出。');

  // 6. no transparency
  const alphaOk = a.transparent_fraction <= 0.01;
  add('no_transparency', '无透明背景（透明像素 ≤ 1%）', alphaOk,
    { transparent_fraction: a.transparent_fraction },
    '含透明区域：导出 JPEG 或铺白底（photo_replace_background { color: "#ffffff" }）。');

  // 7. no watermark / promo text (OCR optional)
  if (!ocr.ran) {
    add('no_watermark_text', '无 水印/促销文字（OCR）', true, { skipped: true, reason: '未提供 OCR 文本（可先运行 photo_detect_text，或传 ocr:true）' }, '', true);
  } else {
    add('no_watermark_text', '无 水印/促销文字（OCR）', ocr.found.length === 0,
      { found: ocr.found, ocr_line_count: ocr.lines.length },
      'OCR 检出疑似水印/促销文字：用 photo_redact_sensitive 或 photo_replace_text 清除后复检。');
  }

  // 8. file size / format (optional)
  if (src.bytes != null && Number.isFinite(Number(src.bytes))) {
    const bytes = Number(src.bytes);
    add('max_file_bytes', '文件大小 ≤ ' + (cfg.maxBytes / 1024 / 1024).toFixed(0) + 'MB', bytes <= cfg.maxBytes,
      { bytes, expected_max_bytes: cfg.maxBytes },
      '文件过大：导出 JPEG 或降低尺寸/质量。');
  }
  if (src.format) {
    const fmt = String(src.format).toLowerCase();
    const fmtOk = ['jpeg', 'jpg', 'png', 'webp'].includes(fmt);
    add('format', '格式为 JPG/PNG/WebP', fmtOk, { format: fmt },
      '不支持的格式：导出 JPG/PNG。');
  }

  const failed = checks.filter((c) => !c.ok && !c.skipped);
  const report = {
    ok: failed.length === 0,
    preset: cfg.key,
    preset_label: cfg.label,
    width, height,
    passed: checks.filter((c) => c.ok && !c.skipped).length,
    failed: failed.length,
    skipped: checks.filter((c) => c.skipped).length,
    total: checks.length,
    checks,
    metrics: {
      border_white_fraction: Math.round(a.border_white_fraction * 10000) / 10000,
      mean_border_rgb: a.mean_border_rgb,
      bbox: a.bbox,
      subject_ratio: a.subject_ratio,
      center_offset: a.center_offset,
      transparent_fraction: a.transparent_fraction
    },
    suggestions: [],
    checked_at: new Date().toISOString()
  };
  report.suggestions = failed.map((c) => c.hint).filter(Boolean);
  return report;
}

/**
 * Compose an image (PNG buffer) onto a white square canvas of `size`×`size`,
 * scaled to fit (contain) with equal white padding. Returns a PNG buffer.
 */
function composeOnWhiteSquare(pngBuffer, size, options = {}) {
  const { PNG } = require('pngjs');
  const src = PNG.sync.read(pngBuffer);
  const S = Math.max(1, Math.round(size));
  const margin = Math.max(0, Math.min(0.2, Number(options.margin) || 0.04)); // 4% total margin so the product never touches the edge
  const out = new PNG({ width: S, height: S });
  for (let i = 0; i < S * S; i++) { out.data[i * 4] = 255; out.data[i * 4 + 1] = 255; out.data[i * 4 + 2] = 255; out.data[i * 4 + 3] = 255; }
  const scale = Math.min(S / src.width, S / src.height) * (1 - margin);
  const dw = Math.max(1, Math.round(src.width * scale));
  const dh = Math.max(1, Math.round(src.height * scale));
  const ox = Math.floor((S - dw) / 2), oy = Math.floor((S - dh) / 2);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(src.height - 1, Math.floor(y / scale));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(src.width - 1, Math.floor(x / scale));
      const si = (sy * src.width + sx) * 4;
      const di = ((oy + y) * S + (ox + x)) * 4;
      const a = src.data[si + 3] / 255;
      // Composite the source pixel over white.
      out.data[di] = Math.round(src.data[si] * a + 255 * (1 - a));
      out.data[di + 1] = Math.round(src.data[si + 1] * a + 255 * (1 - a));
      out.data[di + 2] = Math.round(src.data[si + 2] * a + 255 * (1 - a));
      out.data[di + 3] = 255;
    }
  }
  return PNG.sync.write(out);
}

const COMPLIANCE_TOOLS = [
  {
    name: 'photo_check_ecommerce_compliance',
    title: '电商主图合规检查',
    description: 'Check the active document against e-commerce main-image rules and return a structured report: min edge, 1:1 aspect ratio, pure white background (border pixels), subject ratio / centering, transparency, watermark / promo text (OCR), optional file size. Presets: generic / taobao / jd / amazon. All checks are local and offline. Returns checks[], metrics{}, suggestions[] and ok.',
    inputSchema: {
      type: 'object',
      properties: {
        preset: { type: 'string', enum: ['generic', 'taobao', 'jd', 'amazon'], description: 'Rule preset (default generic).' },
        ocr: { type: 'boolean', description: 'Run local OCR to detect watermark / promo text (default true).' },
        min_edge: { type: 'number', description: 'Override minimum edge in px.' },
        white_threshold: { type: 'number', description: 'RGB value at/above which a pixel counts as white (default 250).' },
        border_fraction: { type: 'number', description: 'Minimum fraction of white border pixels (default 0.85).' },
        min_subject_ratio: { type: 'number', description: 'Minimum subject coverage on the longest side (default 0.55).' },
        max_subject_ratio: { type: 'number', description: 'Maximum subject coverage on the longest side (default 0.98).' },
        max_bytes: { type: 'number', description: 'Maximum file size in bytes (optional check).' },
        forbid_text: { type: 'array', items: { type: 'string' }, description: 'Extra forbidden OCR keywords.' }
      }
    }
  },
  {
    name: 'photo_fix_ecommerce_compliance',
    title: '电商主图一键修复',
    description: 'One-click fix for e-commerce main images: replace the background with pure white when needed, then compose the product onto a white square canvas (contain, centered) at the preset target size, reopen the result as the active document, and re-run the compliance check. Returns before/after reports, actions[] and the new document state. Set preset (generic/taobao/jd/amazon) or size.',
    inputSchema: {
      type: 'object',
      properties: {
        preset: { type: 'string', enum: ['generic', 'taobao', 'jd', 'amazon'], description: 'Rule preset (default generic).' },
        size: { type: 'number', description: 'Square output size in px (default: preset targetSize, e.g. 1000 generic / 1600 amazon).' },
        white: { type: 'string', description: 'Background color (default #ffffff).' }
      }
    }
  }
];

module.exports = {
  PRESETS,
  WATERMARK_KEYWORDS,
  COMPLIANCE_TOOLS,
  normalizePreset,
  resolveConfig,
  detectWatermarkText,
  checkEcommerceCompliance,
  composeOnWhiteSquare
};
