/* PhotoStudio 1.3.1 — PSD 导入 / 导出模块（Node main-process，CommonJS，无 Electron 依赖）。
 *
 * 依赖：ag-psd@34.2.8（PSD 解析/写入）+ pngjs（图层 PNG 编解码）。
 * 不使用 node-canvas：ag-psd 的 useImageData 模式仍会调用内部的 createImageData 工厂，
 * 这里注册纯 JS 的 { width, height, data: Uint8ClampedArray } 工厂代替原生 canvas。
 *
 * 图层顺序约定（与 PhotoStudio doc.layers 的绘制顺序一致）：
 *   - PSD 的 children 是 Photoshop 的“从上到下”顺序；
 *   - readPsdFile 返回“绘制顺序”（底 → 顶）：PSD children 逆序，组内同样逆序；
 *   - writePsdFile 的 payload.layers 也按绘制顺序（底 → 顶）接收，写文件时反转成 PSD children。
 *
 * 图层 dataUrl 约定：readPsdFile 返回的 dataUrl 统一是文档尺寸（width×height）的 RGBA PNG，
 * 图层按其 left/top 偏移摆进文档画布（越界部分裁剪），与 PhotoStudio 的整幅 canvas 图层模型一致。
 *
 * 默认返回兼容的展平图层列表（组名进入图层名前缀，组不透明度折进子图层）。
 * 需要保真往返时使用 readPsdFile(path, {preserveStructure:true}) 与
 * writePsdFile(path, {preserveStructure:true, structure})：结构模式保留组、文字样式、
 * 蒙版、调整层、效果、剪贴关系和混合模式，并在 fidelityReport 中列出仍为 best-effort
 * 的矢量/智能对象等特性。不支持的特性不会抛异常，而是在 warnings 中说明。
 */
'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { PNG } = require('pngjs');
const agpsd = require('ag-psd');

const readPsd = agpsd.readPsd;
const writePsdBuffer = agpsd.writePsdBuffer;

async function writeBufferNoFollow(target, data) {
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW || 0);
  const handle = await fsp.open(target, flags, 0o666);
  try { await handle.writeFile(data); }
  finally { await handle.close(); }
}

async function writeBufferAtomic(target, data) {
  const tmp = target + '.tmp-' + process.pid + '-' + crypto.randomBytes(6).toString('hex');
  try {
    await writeBufferNoFollow(tmp, data);
    try { await fsp.rename(tmp, target); }
    catch (err) {
      if (!['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(err && err.code)) throw err;
      await fsp.rm(target, { force: true });
      await fsp.rename(tmp, target);
    }
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

/* ag-psd 的 useImageData 路径不会碰 canvas，但它的 createImageData 默认需要 node-canvas。
 * initializeCanvas 是 ag-psd 官方提供的注入点：这里只提供纯 JS 的 ImageData 工厂。
 * createCanvas 仅在读取缩略图等被跳过的路径中可能被调用，给一个可读的报错即可。 */
agpsd.initializeCanvas(
  function createCanvasUnavailable() {
    throw new Error('PhotoStudio PSD 模块不初始化 canvas：请使用 useImageData:true 并跳过缩略图。');
  },
  function createImageData(width, height) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }
);

/* ------------------------------------------------------------------ */
/* Blend mode mapping (engine.js PS.BLEND_MODES ids <-> ag-psd strings) */
/* ------------------------------------------------------------------ */

const BLEND_TO_PSD = Object.freeze({
  normal: 'normal',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  'color-dodge': 'color dodge',
  'color-burn': 'color burn',
  'hard-light': 'hard light',
  'soft-light': 'soft light',
  difference: 'difference',
  exclusion: 'exclusion',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity'
});

/** PhotoStudio engine.js PS.BLEND_MODES 的 id 列表（顺序与 engine.js 一致）。 */
const BLEND_MODES = Object.freeze(Object.keys(BLEND_TO_PSD));

/** ag-psd BlendMode 字符串 → PhotoStudio id（只含 16 个受支持的模式）。 */
const PSD_TO_BLEND_MODE = Object.freeze(
  Object.fromEntries(Object.entries(BLEND_TO_PSD).map(([id, psdName]) => [psdName, id]))
);

function normalizeBlendKey(value) {
  return String(value == null ? '' : value).trim().toLowerCase().replace(/[\s_-]+/g, '');
}

/* 同时接受 PhotoStudio id（color-dodge）与 PSD 写法（color dodge）。 */
const BLEND_LOOKUP = new Map();
for (const [id, psdName] of Object.entries(BLEND_TO_PSD)) {
  BLEND_LOOKUP.set(normalizeBlendKey(id), id);
  BLEND_LOOKUP.set(normalizeBlendKey(psdName), id);
}

function blendModeFromValue(value) {
  return BLEND_LOOKUP.get(normalizeBlendKey(value)) || null;
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function createWarningCollector(limit = 200) {
  const list = [];
  let omitted = 0;
  return {
    warn(message) {
      if (list.length < limit) list.push(String(message));
      else omitted++;
    },
    finish() {
      if (omitted > 0) list.push('…另有 ' + omitted + ' 条警告未列出。');
      return list;
    }
  };
}

function cloneJsonSafe(value, depth = 0) {
  if (depth > 20) return undefined;
  if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.map((item) => cloneJsonSafe(item, depth + 1)).filter((item) => item !== undefined);
  }
  if (typeof value !== 'object') return undefined;
  if (value instanceof Uint8Array || value instanceof Uint8ClampedArray || value instanceof Uint16Array || value instanceof Float32Array) {
    return Array.from(value);
  }
  if (value instanceof Date) return value.toISOString();
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === 'imageData' || key === 'canvas' || key === 'rawData' || key === 'children') continue;
    const cloned = cloneJsonSafe(item, depth + 1);
    if (cloned !== undefined) out[key] = cloned;
  }
  return out;
}

function maskToModel(mask, warn) {
  if (!mask || typeof mask !== 'object') return undefined;
  const out = cloneJsonSafe(mask) || {};
  if (mask.imageData) {
    const rgba = imageDataToRgba(mask.imageData);
    if (rgba) {
      try {
        out.dataUrl = encodePngDataUrl(mask.imageData.width, mask.imageData.height, rgba);
        out.width = mask.imageData.width;
        out.height = mask.imageData.height;
      } catch (err) {
        warn('蒙版像素无法编码，已仅保留蒙版参数：' + (err && err.message ? err.message : String(err)));
      }
    }
  }
  return out;
}

function modelToMask(mask, warn) {
  if (!mask || typeof mask !== 'object') return undefined;
  const out = cloneJsonSafe(mask) || {};
  if (mask.dataUrl) {
    try {
      const png = decodePngDataUrl(mask.dataUrl);
      out.imageData = { width: png.width, height: png.height, data: png.data };
      delete out.dataUrl;
      delete out.width;
      delete out.height;
    } catch (err) {
      warn('结构中的蒙版 dataUrl 无效，已忽略蒙版像素：' + (err && err.message ? err.message : String(err)));
      delete out.dataUrl;
    }
  }
  return out;
}

function normalizedStructureOpacity(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return clamp01(n > 1 ? n / 100 : n);
}

function blendModeForStructure(value) {
  if (value == null || value === '') return 'normal';
  return blendModeFromValue(value) || String(value);
}

function buildPreservedStructure(psd, docWidth, docHeight, warn) {
  const counts = {
    nodes: 0,
    groups: 0,
    pixelLayers: 0,
    textLayers: 0,
    adjustmentLayers: 0,
    maskedLayers: 0,
    effectsLayers: 0,
    vectorLayers: 0,
    smartObjects: 0
  };

  function visit(children) {
    if (!Array.isArray(children)) return [];
    const out = [];
    // PSD children are top -> bottom; structure is drawing order (bottom -> top).
    for (let i = children.length - 1; i >= 0; i--) {
      const layer = children[i];
      if (!layer || typeof layer !== 'object') continue;
      counts.nodes++;
      const name = typeof layer.name === 'string' && layer.name.length ? layer.name : '未命名图层';
      const common = {
        name,
        hidden: layer.hidden === true,
        opacity: layer.opacity == null ? 1 : clamp01(Number(layer.opacity)),
        psdBlendMode: layer.blendMode || 'normal',
        blendMode: blendModeForStructure(layer.blendMode),
        clipping: layer.clipping === true,
        left: Number.isFinite(layer.left) ? Math.trunc(layer.left) : 0,
        top: Number.isFinite(layer.top) ? Math.trunc(layer.top) : 0
      };
      if (layer.fillOpacity != null) common.fillOpacity = Number(layer.fillOpacity);
      if (layer.opened != null) common.opened = Boolean(layer.opened);
      if (layer.layerColor != null) common.layerColor = cloneJsonSafe(layer.layerColor);
      if (layer.protected != null) common.protected = cloneJsonSafe(layer.protected);
      if (layer.effects) {
        counts.effectsLayers++;
        common.effects = cloneJsonSafe(layer.effects);
      }
      if (layer.mask || layer.realMask) {
        counts.maskedLayers++;
        if (layer.mask) common.mask = maskToModel(layer.mask, warn);
        if (layer.realMask) common.realMask = maskToModel(layer.realMask, warn);
      }
      if (layer.vectorMask || layer.vectorFill || layer.vectorStroke) {
        counts.vectorLayers++;
        if (layer.vectorMask) common.vectorMask = cloneJsonSafe(layer.vectorMask);
        if (layer.vectorFill) common.vectorFill = cloneJsonSafe(layer.vectorFill);
        if (layer.vectorStroke) common.vectorStroke = cloneJsonSafe(layer.vectorStroke);
      }
      if (layer.placedLayer) {
        counts.smartObjects++;
        common.placedLayer = cloneJsonSafe(layer.placedLayer);
      }

      if (Array.isArray(layer.children)) {
        counts.groups++;
        out.push({
          ...common,
          kind: 'group',
          children: visit(layer.children)
        });
        continue;
      }

      if (layer.adjustment) {
        counts.adjustmentLayers++;
        out.push({
          ...common,
          kind: 'adjustment',
          adjustment: cloneJsonSafe(layer.adjustment)
        });
        continue;
      }

      const isText = !!(layer.text && typeof layer.text === 'object');
      let dataUrl = null;
      let bounds = null;
      if (layer.imageData) {
        const rgba = imageDataToRgba(layer.imageData);
        if (rgba) {
          try {
            dataUrl = encodePngDataUrl(layer.imageData.width, layer.imageData.height, rgba);
            bounds = {
              left: Number.isFinite(layer.left) ? Math.trunc(layer.left) : 0,
              top: Number.isFinite(layer.top) ? Math.trunc(layer.top) : 0,
              width: layer.imageData.width,
              height: layer.imageData.height
            };
          } catch (err) {
            warn('图层“' + name + '”的像素无法编码，保真结构仅保留元数据：' + (err && err.message ? err.message : String(err)));
          }
        }
      }

      if (isText) {
        counts.textLayers++;
        out.push({
          ...common,
          kind: 'text',
          type: 'text',
          text: cloneJsonSafe(layer.text),
          textStyle: cloneJsonSafe(layer.text.style || null),
          dataUrl,
          bounds
        });
      } else {
        counts.pixelLayers++;
        out.push({
          ...common,
          kind: 'raster',
          type: 'raster',
          dataUrl,
          bounds
        });
      }
    }
    return out;
  }

  return { tree: visit(psd.children || []), counts };
}

function fidelityReportFor(counts, preserveStructure, warnings) {
  const preserved = preserveStructure
    ? ['groups', 'textStyle', 'masks', 'adjustmentLayers', 'effects', 'blendModes', 'layerBounds']
    : ['pixelContent', 'layerOrder', 'visibility', 'opacity', 'blendModes', 'textContent'];
  const downgraded = preserveStructure
    ? [
        ...(counts.vectorLayers ? ['vectorAttributesBestEffort'] : []),
        ...(counts.smartObjects ? ['smartObjectLinksBestEffort'] : []),
        ...(warnings.length ? ['otherWarnings'] : [])
      ]
    : [
        ...(counts.groups ? ['groupsFlattened'] : []),
        ...(counts.adjustmentLayers ? ['adjustmentLayersSkipped'] : []),
        ...(counts.textLayers ? ['textStyleRasterized'] : []),
        ...(counts.maskedLayers ? ['masksIgnored'] : []),
        ...(counts.effectsLayers ? ['effectsIgnored'] : []),
        ...(counts.vectorLayers ? ['vectorAttributesDropped'] : []),
        ...(counts.smartObjects ? ['smartObjectLinksDropped'] : [])
      ];
  return {
    version: 1,
    mode: preserveStructure ? 'preserved' : 'flattened',
    preserved,
    downgraded,
    counts: { ...counts },
    warnings: warnings.slice(),
    note: preserveStructure
      ? '结构模式保留组、文字样式、蒙版、调整层、效果与混合模式；矢量/智能对象链接仍以 ag-psd 可写字段为限。'
      : '默认模式保持 PhotoStudio 展平图层兼容性；需要保真往返请使用 preserveStructure:true。'
  };
}

function resolvePathArg(filePath, fnName) {
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    throw new Error(fnName + ': 需要一个非空的 PSD 文件路径（字符串）。');
  }
  return path.resolve(filePath);
}

function assertValidDocumentSize(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    throw new Error('PSD 画布尺寸无效：' + width + '×' + height + '。');
  }
}

const COLOR_MODE_NAMES = {
  0: 'Bitmap',
  1: 'Grayscale',
  2: 'Indexed',
  3: 'RGB',
  4: 'CMYK',
  7: 'Multichannel',
  8: 'Duotone',
  9: 'Lab'
};

function describeColorMode(mode) {
  return COLOR_MODE_NAMES[mode] || ('未知模式 ' + mode);
}

/* ------------------------------------------------------------------ */
/* PNG <-> RGBA (pngjs)                                                */
/* ------------------------------------------------------------------ */

/** Uint8ClampedArray RGBA → data:image/png;base64,... */
function encodePngDataUrl(width, height, rgba) {
  if (!(rgba instanceof Uint8ClampedArray) || rgba.length !== width * height * 4) {
    throw new Error('PNG 编码输入不是有效的 RGBA 像素数组。');
  }
  const png = new PNG({ width, height });
  png.data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  const buffer = PNG.sync.write(png);
  return 'data:image/png;base64,' + buffer.toString('base64');
}

/** data:image/png;base64,... → { width, height, data: Uint8ClampedArray } */
function decodePngDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') throw new Error('dataUrl 必须是字符串。');
  const text = dataUrl.trim();
  const comma = text.indexOf(',');
  if (comma < 0) throw new Error('不是 data URL（缺少逗号）。');
  const header = text.slice(0, comma).toLowerCase();
  if (!header.startsWith('data:image/png')) throw new Error('只支持 data:image/png;base64,... 形式的 PNG data URL。');
  if (!header.includes(';base64')) throw new Error('PNG data URL 必须使用 base64 编码。');
  const base64 = text.slice(comma + 1).replace(/\s+/g, '');
  if (!base64) throw new Error('PNG data URL 的 base64 内容为空。');
  let buffer;
  try {
    buffer = Buffer.from(base64, 'base64');
  } catch (err) {
    throw new Error('PNG data URL 的 base64 无法解码：' + err.message);
  }
  let png;
  try {
    png = PNG.sync.read(buffer);
  } catch (err) {
    throw new Error('PNG 解码失败：' + (err && err.message ? err.message : String(err)));
  }
  if (!png || !(png.width > 0) || !(png.height > 0)) throw new Error('PNG 没有有效像素。');
  const data = new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.byteLength);
  if (data.length !== png.width * png.height * 4) throw new Error('PNG 解码后的像素长度异常。');
  return { width: png.width, height: png.height, data };
}

/* ------------------------------------------------------------------ */
/* PixelData helpers                                                    */
/* ------------------------------------------------------------------ */

/** ag-psd PixelData（8/16/32-bit RGBA）→ 8-bit Uint8ClampedArray；失败返回 null。 */
function imageDataToRgba(imageData) {
  if (!imageData || !imageData.data) return null;
  const width = imageData.width | 0;
  const height = imageData.height | 0;
  if (width <= 0 || height <= 0) return null;
  const n = width * height * 4;
  const src = imageData.data;
  if (!src || src.length !== n) return null;
  if (src instanceof Uint8ClampedArray) return src;
  if (src instanceof Uint8Array) {
    return new Uint8ClampedArray(src.buffer, src.byteOffset, src.byteLength);
  }
  const out = new Uint8ClampedArray(n);
  if (src instanceof Uint16Array) {
    for (let i = 0; i < n; i++) out[i] = Math.round((src[i] * 255) / 65535);
    return out;
  }
  if (src instanceof Float32Array) {
    for (let i = 0; i < n; i += 4) {
      out[i] = Math.round(Math.pow(clamp01(src[i]), 1 / 2.2) * 255);
      out[i + 1] = Math.round(Math.pow(clamp01(src[i + 1]), 1 / 2.2) * 255);
      out[i + 2] = Math.round(Math.pow(clamp01(src[i + 2]), 1 / 2.2) * 255);
      out[i + 3] = Math.round(clamp01(src[i + 3]) * 255);
    }
    return out;
  }
  // 其它数值数组：直接按 0..255 截断（保守兜底）。
  for (let i = 0; i < n; i++) {
    const v = Number(src[i]);
    out[i] = Number.isFinite(v) ? Math.max(0, Math.min(255, Math.round(v))) : 0;
  }
  return out;
}

/**
 * 把 width×height 的 RGBA 图层放到 docWidth×docHeight 的透明画布上（左上角对齐 offset）。
 * 返回 { data, clipped }；clipped 表示有像素落在文档外被裁掉。
 */
function placeInDocument(rgba, width, height, left, top, docWidth, docHeight) {
  if (left === 0 && top === 0 && width === docWidth && height === docHeight) {
    return { data: rgba, clipped: false };
  }
  const out = new Uint8ClampedArray(docWidth * docHeight * 4);
  const srcX0 = Math.max(0, -left);
  const srcY0 = Math.max(0, -top);
  const dstX0 = Math.max(0, left);
  const dstY0 = Math.max(0, top);
  const copyW = Math.min(width - srcX0, docWidth - dstX0);
  const copyH = Math.min(height - srcY0, docHeight - dstY0);
  if (copyW > 0 && copyH > 0) {
    for (let y = 0; y < copyH; y++) {
      const s = ((srcY0 + y) * width + srcX0) * 4;
      const d = ((dstY0 + y) * docWidth + dstX0) * 4;
      out.set(rgba.subarray(s, s + copyW * 4), d);
    }
  }
  const clipped = left < 0 || top < 0 || left + width > docWidth || top + height > docHeight;
  return { data: out, clipped };
}

/* ------------------------------------------------------------------ */
/* Read: PSD → PhotoStudio layer list                                   */
/* ------------------------------------------------------------------ */

function resolutionFromPsd(psd, warn) {
  const info = psd.imageResources && psd.imageResources.resolutionInfo;
  if (!info) return undefined;
  const toPpi = (value, unit) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return NaN;
    return String(unit || 'PPI').toUpperCase() === 'PPCM' ? n * 2.54 : n;
  };
  const h = toPpi(info.horizontalResolution, info.horizontalResolutionUnit);
  const v = toPpi(info.verticalResolution, info.verticalResolutionUnit);
  if (!Number.isFinite(h) && !Number.isFinite(v)) return undefined;
  if (Number.isFinite(h) && Number.isFinite(v) && Math.abs(h - v) > 0.05) {
    warn('PSD 水平与垂直分辨率不一致（' + Math.round(h * 100) / 100 + ' / ' + Math.round(v * 100) / 100 + ' PPI），已取水平值。');
  }
  const ppi = Number.isFinite(h) ? h : v;
  return Math.round(ppi * 100) / 100;
}

function flattenPsdLayers(psd, docWidth, docHeight, warn) {
  const layers = [];
  let unnamed = 0;

  function visit(children, groupPath, parentVisible, parentOpacity) {
    if (!Array.isArray(children)) return;
    // PSD children 是 上 → 下；倒序遍历 = 绘制顺序（底 → 顶）。
    for (let i = children.length - 1; i >= 0; i--) {
      const layer = children[i];
      if (!layer || typeof layer !== 'object') continue;

      const ownName = typeof layer.name === 'string' && layer.name.length > 0 ? layer.name : '';
      const displayName = ownName || ('未命名图层 ' + ++unnamed);
      const fullName = groupPath.length ? groupPath.join(' / ') + ' / ' + displayName : displayName;

      if (Array.isArray(layer.children)) {
        // ---- group: 展平，不产生图层；组名进入前缀 ----
        const groupOpacity = Number.isFinite(layer.opacity) ? clamp01(layer.opacity) : 1;
        if (groupOpacity < 1) {
          warn('组“' + fullName + '”的不透明度 ' + Math.round(groupOpacity * 100) + '% 已折算进其子图层的不透明度。');
        }
        if (layer.blendMode && layer.blendMode !== 'pass through' && layer.blendMode !== 'normal') {
          warn('组“' + fullName + '”的混合模式“' + layer.blendMode + '”在展平后无法保留，已忽略（子图层按自身混合模式导入）。');
        }
        if (layer.mask || layer.realMask) warn('组“' + fullName + '”的蒙版未导入（已忽略）。');
        if (layer.effects) warn('组“' + fullName + '”的图层样式/效果未导入（已忽略）。');
        if (layer.clipping) warn('组“' + fullName + '”的剪贴关系未导入（已忽略）。');
        visit(layer.children, groupPath.concat(displayName), parentVisible && !layer.hidden, parentOpacity * groupOpacity);
        continue;
      }

      // ---- leaf layer ----
      if (layer.adjustment) {
        const kind = layer.adjustment && layer.adjustment.type ? '（' + layer.adjustment.type + '）' : '';
        warn('图层“' + fullName + '”是调整图层' + kind + '，没有可导入的像素，已跳过。');
        continue;
      }

      if (layer.placedLayer) warn('图层“' + fullName + '”是智能对象，已按预渲染像素导入（智能对象/链接信息未保留）。');
      if (layer.vectorMask || layer.vectorFill || layer.vectorStroke) {
        warn('图层“' + fullName + '”是矢量/形状图层，已按像素导入（矢量属性未保留）。');
      }
      if (layer.mask) warn('图层“' + fullName + '”的图层蒙版未导入（已忽略，仅保留原始像素）。');
      if (layer.realMask) warn('图层“' + fullName + '”的实色蒙版未导入（已忽略）。');
      if (layer.effects) warn('图层“' + fullName + '”的图层样式/效果未导入（已忽略）。');
      if (layer.clipping) warn('图层“' + fullName + '”的剪贴蒙版未导入（已忽略）。');
      if (layer.filterMask || layer.filterEffectsMasks) warn('图层“' + fullName + '”的滤镜蒙版未导入（已忽略）。');
      if (layer.fillOpacity != null && layer.fillOpacity < 1) {
        warn('图层“' + fullName + '”的填充不透明度 ' + Math.round(layer.fillOpacity * 100) + '% 未单独保留。');
      }

      const isText = !!(layer.text && typeof layer.text === 'object');
      const img = layer.imageData;
      const isBarePlaceholder = !ownName && !isText && !layer.placedLayer && !layer.vectorMask &&
        !layer.vectorFill && !layer.vectorStroke && !layer.mask && !layer.effects;

      if (!img || !img.data || !(img.width > 0) || !(img.height > 0)) {
        if (!isBarePlaceholder) warn('图层“' + fullName + '”没有可用的像素数据（空图层或特殊图层），已跳过。');
        continue;
      }

      const rgba = imageDataToRgba(img);
      if (!rgba) {
        warn('图层“' + fullName + '”的像素数据长度异常，已跳过。');
        continue;
      }

      const left = Number.isFinite(layer.left) ? Math.trunc(layer.left) : 0;
      const top = Number.isFinite(layer.top) ? Math.trunc(layer.top) : 0;
      const placed = placeInDocument(rgba, img.width, img.height, left, top, docWidth, docHeight);
      if (placed.clipped) warn('图层“' + fullName + '”超出画布边界的像素已裁剪。');

      let type = 'raster';
      let text;
      if (isText) {
        type = 'text';
        text = typeof layer.text.text === 'string' ? layer.text.text : String(layer.text.text == null ? '' : layer.text.text);
        warn('文字图层“' + fullName + '”已按像素导入并保留 text 文本内容；字体、字号等样式未保留。');
      }

      const rawBlend = layer.blendMode == null ? 'normal' : layer.blendMode;
      let blendMode = blendModeFromValue(rawBlend);
      if (!blendMode) {
        warn('图层“' + fullName + '”的混合模式“' + rawBlend + '”在 PhotoStudio 中没有对应项，已回退为 normal。');
        blendMode = 'normal';
      }

      const ownOpacity = layer.opacity == null ? 1 : Number(layer.opacity);
      const effectiveOpacity = clamp01((Number.isFinite(ownOpacity) ? ownOpacity : 1) * parentOpacity);
      const opacity = Math.round(effectiveOpacity * 100);
      const visible = parentVisible && !layer.hidden;

      let dataUrl;
      try {
        dataUrl = encodePngDataUrl(docWidth, docHeight, placed.data);
      } catch (err) {
        throw new Error('无法为图层“' + fullName + '”编码 PNG：' + (err && err.message ? err.message : String(err)));
      }

      const outLayer = { name: fullName, dataUrl, visible, opacity, blendMode, type };
      if (text !== undefined) outLayer.text = text;
      layers.push(outLayer);
    }
  }

  visit(psd.children || [], [], true, 1);
  return layers;
}

/**
 * 读取 PSD 文件并展平为 PhotoStudio 图层数组。
 *
 * @param {string} filePath 相对（相对 process.cwd()）或绝对路径
 * @param {{preserveStructure?: boolean}} [options]
 * @returns {Promise<{ok:true,width:number,height:number,resolution?:number,layers:Array, warnings:string[]}>}
 *   layers 为绘制顺序（底 → 顶）；每层 {name,dataUrl,visible,opacity,blendMode,type,text?}；
 *   dataUrl 为文档尺寸的 RGBA PNG data URL。损坏 / 不存在 / 非 PSD 时抛出可读的 Error。
 */
async function readPsdFile(filePath, options = {}) {
  const abs = resolvePathArg(filePath, 'readPsdFile');
  const preserveStructure = options.preserveStructure === true;

  let stat;
  try {
    stat = await fsp.stat(abs);
  } catch (err) {
    if (err && err.code === 'ENOENT') throw new Error('PSD 文件不存在：' + abs);
    throw new Error('无法读取 PSD 文件：' + abs + '（' + (err && err.message ? err.message : String(err)) + '）');
  }
  if (!stat.isFile()) throw new Error('PSD 路径不是文件：' + abs);

  let buffer;
  try {
    buffer = await fsp.readFile(abs);
  } catch (err) {
    throw new Error('无法读取 PSD 文件：' + abs + '（' + (err && err.message ? err.message : String(err)) + '）');
  }
  if (buffer.length === 0) throw new Error('PSD 文件为空：' + abs);
  if (buffer.length < 26 || buffer.toString('latin1', 0, 4) !== '8BPS') {
    throw new Error('不是有效的 PSD 文件（缺少 8BPS 文件头）：' + abs);
  }

  let psd;
  try {
    psd = readPsd(buffer, { useImageData: true, skipThumbnail: true, skipLinkedFilesData: true });
  } catch (err) {
    throw new Error('无法解析 PSD 文件（已损坏或格式不受支持）：' + abs + ' — ' + (err && err.message ? err.message : String(err)));
  }

  const width = Number(psd.width) | 0;
  const height = Number(psd.height) | 0;
  assertValidDocumentSize(width, height);

  const wc = createWarningCollector();
  const warn = (message) => wc.warn(message);

  const colorMode = psd.colorMode == null ? 3 : psd.colorMode;
  const bits = psd.bitsPerChannel == null ? 8 : psd.bitsPerChannel;
  if (colorMode !== 3) {
    warn('PSD 色彩模式为 ' + describeColorMode(colorMode) + '（' + colorMode + '），不是 RGB；已尽力按 ag-psd 转换后的 RGBA 像素导入，颜色可能有偏差。');
  }
  if (bits !== 8) {
    warn('PSD 位深为 ' + bits + '-bit，仅完整支持 8-bit；已转换为 8-bit 导入，精度可能降低。');
  }
  if (psd.channels > 4) {
    warn('PSD 含 ' + (psd.channels - 4) + ' 个额外通道（alpha/专色），未导入。');
  }

  const resolution = resolutionFromPsd(psd, warn);
  const preserved = buildPreservedStructure(psd, width, height, warn);
  // The compatibility layer list is still produced in both modes. In
  // preserve mode its flattening warnings would contradict the preserved
  // structure report, so keep that report's warnings focused on real losses.
  const flattenWarn = preserveStructure ? () => {} : warn;
  let layers = flattenPsdLayers(psd, width, height, flattenWarn);

  // 平铺 PSD（没有真实图层）或所有图层都被跳过时：用合成图作为“背景”兜底。
  if (layers.length === 0 && psd.imageData) {
    const composite = imageDataToRgba(psd.imageData);
    if (composite && psd.imageData.width === width && psd.imageData.height === height) {
      let dataUrl;
      try {
        dataUrl = encodePngDataUrl(width, height, composite);
      } catch (err) {
        throw new Error('无法编码 PSD 合成图：' + (err && err.message ? err.message : String(err)));
      }
      layers = [{ name: '背景', dataUrl, visible: true, opacity: 100, blendMode: 'normal', type: 'raster' }];
      warn('PSD 没有可用的像素图层，已将合成图作为“背景”图层导入。');
    }
  }
  if (layers.length === 0) warn('PSD 中没有可导入的像素图层。');

  const result = { ok: true, width, height };
  if (resolution !== undefined) result.resolution = resolution;
  result.layers = layers;
  const warnings = wc.finish();
  result.warnings = warnings;
  result.fidelityReport = fidelityReportFor(preserved.counts, preserveStructure, warnings);
  if (preserveStructure) result.structure = preserved.tree;
  return result;
}

/* ------------------------------------------------------------------ */
/* Composite (for PSD's merged image preview)                          */
/* ------------------------------------------------------------------ */

function blendSeparable(mode, cb, cs) {
  switch (mode) {
    case 'normal': return cs;
    case 'multiply': return cb * cs;
    case 'screen': return cb + cs - cb * cs;
    case 'overlay': return cb <= 0.5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs);
    case 'darken': return Math.min(cb, cs);
    case 'lighten': return Math.max(cb, cs);
    case 'color-dodge':
      if (cb === 0) return 0;
      if (cs === 1) return 1;
      return Math.min(1, cb / (1 - cs));
    case 'color-burn':
      if (cb === 1) return 1;
      if (cs === 0) return 0;
      return 1 - Math.min(1, (1 - cb) / cs);
    case 'hard-light': return cs <= 0.5 ? 2 * cs * cb : 1 - 2 * (1 - cs) * (1 - cb);
    case 'soft-light': {
      if (cs <= 0.5) return cb - (1 - 2 * cs) * cb * (1 - cb);
      const d = cb <= 0.25 ? ((16 * cb - 12) * cb + 4) * cb : Math.sqrt(cb);
      return cb + (2 * cs - 1) * (d - cb);
    }
    case 'difference': return Math.abs(cb - cs);
    case 'exclusion': return cb + cs - 2 * cb * cs;
    default: return cs;
  }
}

function lumOf(c) {
  return 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
}

function satOf(c) {
  return Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
}

function clipColor(c) {
  const l = lumOf(c);
  const n = Math.min(c[0], c[1], c[2]);
  const x = Math.max(c[0], c[1], c[2]);
  let out = c;
  if (n < 0) out = out.map((v) => l + ((v - l) * l) / (l - n));
  if (x > 1) out = out.map((v) => l + ((v - l) * (1 - l)) / (x - l));
  return out;
}

function setLum(c, l) {
  const d = l - lumOf(c);
  return clipColor(c.map((v) => v + d));
}

function setSat(c, s) {
  const idx = [0, 1, 2].sort((a, b) => c[a] - c[b]);
  const min = c[idx[0]];
  const mid = c[idx[1]];
  const max = c[idx[2]];
  const out = [0, 0, 0];
  if (max > min) {
    out[idx[1]] = ((mid - min) * s) / (max - min);
    out[idx[2]] = s;
  }
  return out;
}

function blendNonSeparable(mode, cb, cs) {
  switch (mode) {
    case 'hue': return setLum(setSat(cs, satOf(cb)), lumOf(cb));
    case 'saturation': return setLum(setSat(cb, satOf(cs)), lumOf(cb));
    case 'color': return setLum(cs, lumOf(cb));
    case 'luminosity': return setLum(cb, lumOf(cs));
    default: return cs;
  }
}

/**
 * 用 W3C 合成/混合公式把各图层合成为 PSD 的 composite imageData。
 * entries 按绘制顺序（底 → 顶），每项 { data: Uint8ClampedArray, opacity: 0..100, blendMode, visible }。
 */
function compositeLayers(width, height, entries) {
  const out = new Uint8ClampedArray(width * height * 4);
  const pixelCount = width * height;

  for (const entry of entries) {
    if (!entry.visible || entry.opacity <= 0) continue;
    const src = entry.data;
    const alphaScale = entry.opacity / 100;
    const mode = entry.blendMode || 'normal';
    const nonSep = mode === 'hue' || mode === 'saturation' || mode === 'color' || mode === 'luminosity';

    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      const sA = src[p + 3];
      if (sA === 0) continue;
      const sa = (sA / 255) * alphaScale;
      if (sa <= 0) continue;

      const dA = out[p + 3];
      if (dA === 0) {
        out[p] = src[p];
        out[p + 1] = src[p + 1];
        out[p + 2] = src[p + 2];
        out[p + 3] = Math.round(sa * 255);
        continue;
      }

      const ab = dA / 255;
      const ao = sa + ab * (1 - sa);

      if (mode === 'normal') {
        for (let c = 0; c < 3; c++) {
          const cs = src[p + c] / 255;
          const cb = out[p + c] / 255;
          out[p + c] = Math.round(clamp01((sa * cs + (1 - sa) * ab * cb) / ao) * 255);
        }
      } else if (nonSep) {
        const cb = [out[p] / 255, out[p + 1] / 255, out[p + 2] / 255];
        const cs = [src[p] / 255, src[p + 1] / 255, src[p + 2] / 255];
        const b = blendNonSeparable(mode, cb, cs);
        for (let c = 0; c < 3; c++) {
          const co = (sa * (1 - ab) * cs[c] + sa * ab * b[c] + (1 - sa) * ab * cb[c]) / ao;
          out[p + c] = Math.round(clamp01(co) * 255);
        }
      } else {
        for (let c = 0; c < 3; c++) {
          const cb = out[p + c] / 255;
          const cs = src[p + c] / 255;
          const b = blendSeparable(mode, cb, cs);
          const co = (sa * (1 - ab) * cs + sa * ab * b + (1 - sa) * ab * cb) / ao;
          out[p + c] = Math.round(clamp01(co) * 255);
        }
      }
      out[p + 3] = Math.round(ao * 255);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Write: PhotoStudio layer list → PSD                                  */
/* ------------------------------------------------------------------ */

function readDimension(value, name) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
    throw new Error('writePsdFile: ' + name + ' 必须是正整数（收到 ' + JSON.stringify(value) + '）。');
  }
  return n;
}

function countStructureNodes(nodes) {
  let nodesCount = 0;
  let leaves = 0;
  function visit(list) {
    for (const node of Array.isArray(list) ? list : []) {
      nodesCount++;
      if (node && Array.isArray(node.children)) visit(node.children);
      else leaves++;
    }
  }
  visit(nodes);
  return { nodes: nodesCount, leaves };
}

function structureBlendMode(node, warn) {
  const raw = node.psdBlendMode != null ? node.psdBlendMode : node.blendMode;
  if (raw == null || raw === '') return 'normal';
  const mapped = blendModeFromValue(raw);
  if (mapped) return BLEND_TO_PSD[mapped];
  if (typeof raw === 'string' && /^[a-z ]+$/i.test(raw)) return raw.toLowerCase();
  warn('图层“' + (node.name || '未命名') + '”的混合模式“' + raw + '”无法识别，已按 normal 写入。');
  return 'normal';
}

function decodeStructureLayer(node, warn) {
  if (!node || typeof node !== 'object') return null;
  if (!node.dataUrl) return null;
  let png;
  try {
    png = decodePngDataUrl(node.dataUrl);
  } catch (err) {
    warn('图层“' + (node.name || '未命名') + '”的 dataUrl 无效，已跳过：' + (err && err.message ? err.message : String(err)));
    return null;
  }
  const bounds = node.bounds && typeof node.bounds === 'object' ? node.bounds : null;
  const left = bounds && Number.isFinite(Number(bounds.left)) ? Math.trunc(Number(bounds.left)) : (Number.isFinite(Number(node.left)) ? Math.trunc(Number(node.left)) : 0);
  const top = bounds && Number.isFinite(Number(bounds.top)) ? Math.trunc(Number(bounds.top)) : (Number.isFinite(Number(node.top)) ? Math.trunc(Number(node.top)) : 0);
  return { png, left, top };
}

function commonPsdLayerProps(node, warn) {
  const out = {
    name: node.name == null ? '未命名图层' : String(node.name),
    hidden: node.hidden === true,
    opacity: normalizedStructureOpacity(node.opacity),
    blendMode: structureBlendMode(node, warn)
  };
  if (node.clipping) out.clipping = true;
  if (node.fillOpacity != null && Number.isFinite(Number(node.fillOpacity))) out.fillOpacity = clamp01(Number(node.fillOpacity));
  if (node.opened != null) out.opened = Boolean(node.opened);
  if (node.layerColor) out.layerColor = cloneJsonSafe(node.layerColor);
  if (node.protected) out.protected = cloneJsonSafe(node.protected);
  if (node.effects) out.effects = cloneJsonSafe(node.effects);
  if (node.mask) out.mask = modelToMask(node.mask, warn);
  if (node.realMask) out.realMask = modelToMask(node.realMask, warn);
  if (node.vectorMask) out.vectorMask = cloneJsonSafe(node.vectorMask);
  if (node.vectorFill) out.vectorFill = cloneJsonSafe(node.vectorFill);
  if (node.vectorStroke) out.vectorStroke = cloneJsonSafe(node.vectorStroke);
  return out;
}

function structureNodeToPsd(node, context) {
  const { warn } = context;
  if (!node || typeof node !== 'object') throw new Error('writePsdFile: preserveStructure 中存在无效节点。');
  const props = commonPsdLayerProps(node, warn);

  if (Array.isArray(node.children)) {
    return {
      ...props,
      children: node.children.slice().reverse().map((child) => structureNodeToPsd(child, context))
    };
  }

  if (node.adjustment) {
    return {
      ...props,
      adjustment: cloneJsonSafe(node.adjustment)
    };
  }

  if (node.placedLayer) {
    warn('图层“' + props.name + '”的智能对象链接未写回；已按可用的像素/文字内容降级。');
  }

  const decoded = decodeStructureLayer(node, warn);
  if (!decoded) {
    if (node.kind === 'adjustment') return { ...props, adjustment: cloneJsonSafe(node.adjustment || {}) };
    if (node.kind === 'text' && node.text) {
      const transparent = new Uint8ClampedArray(4);
      warn('文字图层“' + props.name + '”没有预览像素，已写入 1×1 透明占位预览。');
      return {
        ...props,
        text: cloneJsonSafe(node.text),
        top: Number.isFinite(Number(node.top)) ? Math.trunc(Number(node.top)) : 0,
        left: Number.isFinite(Number(node.left)) ? Math.trunc(Number(node.left)) : 0,
        imageData: { width: 1, height: 1, data: transparent }
      };
    }
    throw new Error('writePsdFile: preserveStructure 中图层“' + props.name + '”缺少 dataUrl。');
  }

  const imageData = { width: decoded.png.width, height: decoded.png.height, data: decoded.png.data };
  if (node.kind === 'text' || node.text) {
    if (!node.text) warn('图层“' + props.name + '”标记为文字但没有 text 数据，已按像素图层写入。');
    return {
      ...props,
      ...(node.text ? { text: cloneJsonSafe(node.text) } : {}),
      left: decoded.left,
      top: decoded.top,
      imageData
    };
  }
  return { ...props, left: decoded.left, top: decoded.top, imageData };
}

function collectStructureComposite(nodes, context, parentVisible, parentOpacity, entries) {
  const { width, height, warn } = context;
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node !== 'object') continue;
    const ownVisible = parentVisible && node.hidden !== true;
    const ownOpacity = parentOpacity * normalizedStructureOpacity(node.opacity);
    if (Array.isArray(node.children)) {
      collectStructureComposite(node.children, context, ownVisible, ownOpacity, entries);
      continue;
    }
    if (node.adjustment) {
      warn('合成预览未计算调整图层“' + (node.name || '未命名') + '”；PSD 图层本身会保留，Photoshop 中按调整层显示。');
      continue;
    }
    const decoded = decodeStructureLayer(node, warn);
    if (!decoded) continue;
    const placed = placeInDocument(decoded.png.data, decoded.png.width, decoded.png.height, decoded.left, decoded.top, width, height);
    entries.push({
      data: placed.data,
      opacity: Math.round(clamp01(ownOpacity) * 100),
      blendMode: blendModeForStructure(node.psdBlendMode != null ? node.psdBlendMode : node.blendMode),
      visible: ownVisible
    });
  }
}

async function writePreservedPsdFile(abs, payload, width, height, resolution, warn) {
  const structure = payload.structure;
  if (!Array.isArray(structure) || structure.length === 0) {
    throw new Error('writePsdFile: preserveStructure=true 时 payload.structure 必须是非空数组。');
  }
  const context = { width, height, warn };
  const children = structure.slice().reverse().map((node) => structureNodeToPsd(node, context));
  const compositeEntries = [];
  collectStructureComposite(structure, context, true, 1, compositeEntries);
  const composite = compositeLayers(width, height, compositeEntries);
  const psd = {
    width,
    height,
    children,
    imageData: { width, height, data: composite },
    imageResources: {
      versionInfo: { hasRealMergedData: true, writerName: 'PhotoStudio 1.3.1', readerName: 'PhotoStudio 1.3.1', fileVersion: 1 }
    }
  };
  if (resolution !== undefined) {
    psd.imageResources.resolutionInfo = {
      horizontalResolution: resolution,
      horizontalResolutionUnit: 'PPI',
      widthUnit: 'Inches',
      verticalResolution: resolution,
      verticalResolutionUnit: 'PPI',
      heightUnit: 'Inches'
    };
  }

  let buffer;
  try {
    buffer = writePsdBuffer(psd, { noBackground: true });
  } catch (err) {
    throw new Error('writePsdFile: 生成保真 PSD 数据失败：' + (err && err.message ? err.message : String(err)));
  }
  try {
    await writeBufferAtomic(abs, buffer);
  } catch (err) {
    throw new Error('writePsdFile: 无法写入 PSD 文件：' + abs + '（' + (err && err.message ? err.message : String(err)) + '）');
  }

  let check;
  try {
    check = await readPsdFile(abs, { preserveStructure: true });
  } catch (err) {
    throw new Error('writePsdFile: PSD 已写入但保真校验读取失败：' + (err && err.message ? err.message : String(err)));
  }
  if (check.width !== width || check.height !== height) {
    throw new Error('writePsdFile: 校验失败 — 读回尺寸 ' + check.width + '×' + check.height + '，期望 ' + width + '×' + height + '。');
  }
  const counts = countStructureNodes(check.structure || []);
  const expected = countStructureNodes(structure);
  if (counts.nodes !== expected.nodes) {
    throw new Error('writePsdFile: 保真校验失败 — 读回 ' + counts.nodes + ' 个节点，期望 ' + expected.nodes + ' 个。');
  }
  return {
    ok: true,
    bytes: buffer.length,
    layers: counts.leaves,
    nodes: counts.nodes,
    warnings: warn.finish ? warn.finish() : [],
    verified: true,
    fidelityReport: check.fidelityReport
  };
}

/**
 * 写入 PSD 文件，并在写入后调用 readPsdFile 校验可读。
 *
 * @param {string} filePath 相对（相对 process.cwd()）或绝对路径
 * @param {{width:number,height:number,resolution?:number,layers?:Array,preserveStructure?:boolean,structure?:Array}} payload
 *   layers 按绘制顺序（底 → 顶）：{name, visible, opacity(0-100), blendMode, dataUrl, type?}
 *   dataUrl 为 PNG data URL；尺寸与文档不同时按左上角对齐并补透明 / 裁剪。
 * @returns {Promise<{ok:true,bytes:number,layers:number,warnings:string[],verified:true}>}
 */
async function writePsdFile(filePath, payload) {
  const abs = resolvePathArg(filePath, 'writePsdFile');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('writePsdFile: payload 必须是对象。');
  }

  const width = readDimension(payload.width, 'width');
  const height = readDimension(payload.height, 'height');
  if (width > 30000 || height > 30000) {
    throw new Error('writePsdFile: PSD 画布最大 30000×30000 像素（收到 ' + width + '×' + height + '）。');
  }

  const preserveStructure = payload.preserveStructure === true;
  if (preserveStructure) {
    if (!Array.isArray(payload.structure) || payload.structure.length === 0) {
      throw new Error('writePsdFile: preserveStructure=true 时 payload.structure 必须是非空数组。');
    }
  } else if (!Array.isArray(payload.layers) || payload.layers.length === 0) {
    throw new Error('writePsdFile: payload.layers 必须是非空数组。');
  }

  const wc = createWarningCollector();
  const warn = (message) => wc.warn(message);

  // 允许调用方（如 app.js 的导出 payload）把自己产生的 warnings 带进来，一并回传。
  if (Array.isArray(payload.warnings)) {
    for (const message of payload.warnings) {
      if (message != null) warn(String(message));
    }
  }

  let resolution;
  if (payload.resolution != null) {
    const r = Number(payload.resolution);
    if (!Number.isFinite(r) || r <= 0 || r > 30000) {
      throw new Error('writePsdFile: resolution 必须是 0–30000 之间的正数（收到 ' + JSON.stringify(payload.resolution) + '）。');
    }
    resolution = r;
  }

  if (preserveStructure) {
    const finishWarnings = wc.finish.bind(wc);
    const preserveWarn = (message) => warn(message);
    const result = await writePreservedPsdFile(abs, payload, width, height, resolution, Object.assign(preserveWarn, { finish: finishWarnings }));
    return result;
  }

  const prepared = [];
  for (let i = 0; i < payload.layers.length; i++) {
    const raw = payload.layers[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('writePsdFile: 第 ' + (i + 1) + ' 层不是对象。');
    }

    const name = raw.name == null ? '图层 ' + (i + 1) : String(raw.name);
    if (typeof raw.dataUrl !== 'string' || raw.dataUrl.trim() === '') {
      throw new Error('writePsdFile: 第 ' + (i + 1) + ' 层“' + name + '”缺少 dataUrl。');
    }

    let png;
    try {
      png = decodePngDataUrl(raw.dataUrl);
    } catch (err) {
      throw new Error('writePsdFile: 第 ' + (i + 1) + ' 层“' + name + '”的 dataUrl 无效：' + (err && err.message ? err.message : String(err)));
    }

    let data;
    if (png.width === width && png.height === height) {
      data = png.data;
    } else {
      const placed = placeInDocument(png.data, png.width, png.height, 0, 0, width, height);
      data = placed.data;
      warn('图层“' + name + '”的 dataUrl 尺寸为 ' + png.width + '×' + png.height + '，与文档 ' + width + '×' + height + ' 不一致，已按左上角对齐并补透明 / 裁剪。');
    }

    const rawBlend = raw.blendMode == null ? 'normal' : raw.blendMode;
    let blendMode = blendModeFromValue(rawBlend);
    if (!blendMode) {
      warn('图层“' + name + '”的 blendMode“' + rawBlend + '”无法识别，已按 normal 写入。');
      blendMode = 'normal';
    }

    let opacity = raw.opacity == null ? 100 : Number(raw.opacity);
    if (!Number.isFinite(opacity)) {
      warn('图层“' + name + '”的 opacity 不是数字，已按 100 写入。');
      opacity = 100;
    }
    opacity = Math.max(0, Math.min(100, opacity));

    const visible = raw.visible !== false;

    if (raw.type && raw.type !== 'raster' && raw.type !== 'image') {
      warn('图层“' + name + '”的 type=' + raw.type + ' 将以普通像素图层写入（不保留可编辑的文字/矢量等属性）。');
    }

    prepared.push({ name, data, visible, opacity, blendMode });
  }

  // 合成图（PSD 的 merged image data）。隐藏图层不参与。
  const composite = compositeLayers(width, height, prepared);

  const children = prepared.slice().reverse().map((layer) => ({
    name: layer.name,
    top: 0,
    left: 0,
    blendMode: BLEND_TO_PSD[layer.blendMode],
    opacity: layer.opacity / 100,
    hidden: !layer.visible,
    imageData: { width, height, data: layer.data }
  }));

  const psd = {
    width,
    height,
    children,
    imageData: { width, height, data: composite },
    imageResources: {
      versionInfo: { hasRealMergedData: true, writerName: 'PhotoStudio 1.3.1', readerName: 'PhotoStudio 1.3.1', fileVersion: 1 }
    }
  };
  if (resolution !== undefined) {
    psd.imageResources.resolutionInfo = {
      horizontalResolution: resolution,
      horizontalResolutionUnit: 'PPI',
      widthUnit: 'Inches',
      verticalResolution: resolution,
      verticalResolutionUnit: 'PPI',
      heightUnit: 'Inches'
    };
  }

  let buffer;
  try {
    // noBackground:true 让最底层也保持普通图层（带透明通道），不会变成被锁定的“背景”。
    buffer = writePsdBuffer(psd, { noBackground: true });
  } catch (err) {
    throw new Error('writePsdFile: 生成 PSD 数据失败：' + (err && err.message ? err.message : String(err)));
  }

  try {
    await writeBufferAtomic(abs, buffer);
  } catch (err) {
    throw new Error('writePsdFile: 无法写入 PSD 文件：' + abs + '（' + (err && err.message ? err.message : String(err)) + '）');
  }

  // 写完后立刻用 readPsdFile 验证可读（要求：writePsdFile 必须能读回）。
  let check;
  try {
    check = await readPsdFile(abs);
  } catch (err) {
    throw new Error('writePsdFile: PSD 已写入但校验读取失败：' + (err && err.message ? err.message : String(err)));
  }
  if (check.width !== width || check.height !== height) {
    throw new Error('writePsdFile: 校验失败 — 读回尺寸 ' + check.width + '×' + check.height + '，期望 ' + width + '×' + height + '。');
  }
  if (check.layers.length !== prepared.length) {
    throw new Error('writePsdFile: 校验失败 — 读回 ' + check.layers.length + ' 层，期望 ' + prepared.length + ' 层。');
  }
  for (let i = 0; i < prepared.length; i++) {
    if (check.layers[i].name !== prepared[i].name) {
      warn('校验提示：第 ' + (i + 1) + ' 层名称读回为“' + check.layers[i].name + '”，写入时为“' + prepared[i].name + '”。');
      break;
    }
  }

  return { ok: true, bytes: buffer.length, layers: prepared.length, warnings: wc.finish(), verified: true };
}

module.exports = {
  readPsdFile,
  writePsdFile,
  BLEND_MODES,
  BLEND_TO_PSD,
  PSD_TO_BLEND_MODE
};
