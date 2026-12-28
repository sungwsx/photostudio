/* PhotoStudio platform primitives — evidence bundles, permissions, tool
 * discovery and observable batch tasks.
 *
 * UMD-style: usable from the Electron renderer (window.PhotoStudioPlatform),
 * MCP helpers (require('./js/platform.js')) and plain Node tests.
 *
 * The module is deliberately independent of Electron and the DOM.  Image
 * helpers accept RGBA objects {width,height,data} and/or data URLs; callers
 * decide how to render or persist the returned structures.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.PhotoStudioPlatform = api;
  else if (root) root.PhotoStudioPlatform = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '1.0.0';
  const EVIDENCE_SCHEMA = 'photostudio.evidence.v1';
  const TASK_SCHEMA = 'photostudio.tasks.v1';

  let nodeCrypto = null;
  try {
    if (typeof require === 'function') nodeCrypto = require('node:crypto');
  } catch (_) { /* browser or a bundler without node:crypto */ }

  /* ------------------------------------------------------------------ */
  /* Hashing + canonical JSON                                            */
  /* ------------------------------------------------------------------ */

  function toBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (typeof value === 'string') {
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value);
      if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(value, 'utf8'));
      const out = unescape(encodeURIComponent(value));
      const bytes = new Uint8Array(out.length);
      for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i);
      return bytes;
    }
    throw new TypeError('sha256 expects a string, Uint8Array, ArrayBuffer or typed array.');
  }

  function concatBytes(parts) {
    let length = 0;
    for (const part of parts) length += part.length;
    const out = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  }

  function sha256Pure(bytes) {
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    const length = bytes.length;
    const bitLength = length * 8;
    const paddedLength = ((length + 9 + 63) >> 6) << 6;
    const padded = new Uint8Array(paddedLength);
    padded.set(bytes);
    padded[length] = 0x80;
    const hi = Math.floor(bitLength / 0x100000000);
    const lo = bitLength >>> 0;
    const lengthOffset = paddedLength - 8;
    padded[lengthOffset] = (hi >>> 24) & 255;
    padded[lengthOffset + 1] = (hi >>> 16) & 255;
    padded[lengthOffset + 2] = (hi >>> 8) & 255;
    padded[lengthOffset + 3] = hi & 255;
    padded[lengthOffset + 4] = (lo >>> 24) & 255;
    padded[lengthOffset + 5] = (lo >>> 16) & 255;
    padded[lengthOffset + 6] = (lo >>> 8) & 255;
    padded[lengthOffset + 7] = lo & 255;

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let offset = 0; offset < paddedLength; offset += 64) {
      for (let i = 0; i < 16; i++) {
        const j = offset + i * 4;
        w[i] = ((padded[j] << 24) | (padded[j + 1] << 16) | (padded[j + 2] << 8) | padded[j + 3]) >>> 0;
      }
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7]
      .map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
  }

  function sha256(value) {
    const bytes = toBytes(value);
    if (nodeCrypto) return nodeCrypto.createHash('sha256').update(bytes).digest('hex');
    return sha256Pure(bytes);
  }

  function canonicalize(value, seen) {
    if (value === null) return 'null';
    if (value === undefined) return 'null';
    if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
    if (typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
    if (typeof value === 'bigint') return JSON.stringify(value.toString());
    if (typeof value === 'function' || typeof value === 'symbol') return 'null';
    if (ArrayBuffer.isView(value)) {
      return JSON.stringify(Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)));
    }
    if (value instanceof ArrayBuffer) return JSON.stringify(Array.from(new Uint8Array(value)));
    if (Array.isArray(value)) return '[' + value.map((item) => canonicalize(item, seen)).join(',') + ']';
    if (typeof value === 'object') {
      const path = seen || new Set();
      if (path.has(value)) throw new TypeError('canonicalize does not support circular objects.');
      path.add(value);
      const keys = Object.keys(value).filter((key) => value[key] !== undefined && typeof value[key] !== 'function' && typeof value[key] !== 'symbol').sort();
      const body = keys.map((key) => JSON.stringify(key) + ':' + canonicalize(value[key], path)).join(',');
      path.delete(value);
      return '{' + body + '}';
    }
    return 'null';
  }

  function hashCanonical(value) { return sha256(canonicalize(value)); }

  /* ------------------------------------------------------------------ */
  /* Image + artifact helpers                                            */
  /* ------------------------------------------------------------------ */

  function asRgba(value) {
    if (!value) return null;
    if (value.rgba && value.rgba.data) value = value.rgba;
    if (!value.data || !Number.isFinite(value.width) || !Number.isFinite(value.height)) return null;
    const width = Math.max(1, Math.round(value.width));
    const height = Math.max(1, Math.round(value.height));
    if (value.data.length < width * height * 4) return null;
    return { width, height, data: value.data };
  }

  function bytesFromDataUrl(dataUrl) {
    const match = String(dataUrl || '').match(/^data:[^;,]*?(?:;[^,]*)?;base64,(.*)$/s);
    if (!match) return null;
    const encoded = match[1];
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(encoded, 'base64'));
    if (typeof atob === 'function') {
      const binary = atob(encoded);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
      return out;
    }
    return null;
  }

  function hashArtifact(value) {
    if (value == null) return { sha256: null, bytes: null, kind: 'none' };
    if (typeof value === 'string') {
      if (value.startsWith('data:')) {
        const bytes = bytesFromDataUrl(value);
        if (!bytes) throw new TypeError('Invalid base64 data URL.');
        return { sha256: sha256(bytes), bytes: bytes.length, kind: 'data_url' };
      }
      return { sha256: sha256(value), bytes: toBytes(value).length, kind: 'text' };
    }
    if (value.bytes || value.buffer || value instanceof Uint8Array || value instanceof ArrayBuffer) {
      const bytes = toBytes(value.bytes || value.buffer || value);
      return { sha256: sha256(bytes), bytes: bytes.length, kind: 'bytes' };
    }
    if (value.dataUrl || value.data_url) {
      const bytes = bytesFromDataUrl(value.dataUrl || value.data_url);
      if (!bytes) throw new TypeError('Invalid base64 data URL.');
      return { sha256: sha256(bytes), bytes: bytes.length, kind: 'data_url' };
    }
    if (value.sha256 || value.hash) {
      return { sha256: String(value.sha256 || value.hash).toLowerCase(), bytes: value.bytes == null ? null : Number(value.bytes), kind: value.kind || 'provided' };
    }
    const rgba = asRgba(value);
    if (rgba) {
      const header = toBytes(`rgba:${rgba.width}x${rgba.height}:`);
      return { sha256: sha256(concatBytes([header, toBytes(rgba.data)])), bytes: rgba.data.length, kind: 'rgba' };
    }
    throw new TypeError('Unsupported artifact: expected bytes, data URL, {sha256}, or RGBA image.');
  }

  function normalizeArtifact(value) {
    if (value == null) return null;
    const hash = hashArtifact(value);
    const rgba = asRgba(value);
    const dataUrl = typeof value === 'string' && value.startsWith('data:') ? value : (value.dataUrl || value.data_url || null);
    const out = {
      sha256: hash.sha256,
      bytes: hash.bytes,
      kind: hash.kind
    };
    if (dataUrl) out.data_url = dataUrl;
    if (rgba) { out.width = rgba.width; out.height = rgba.height; }
    else if (value.width != null && value.height != null) { out.width = Number(value.width); out.height = Number(value.height); }
    if (value.mime) out.mime = value.mime;
    if (value.path) out.path = String(value.path);
    if (value.name) out.name = String(value.name);
    return out;
  }

  function analyzeRgba(image) {
    const rgba = asRgba(image);
    if (!rgba) throw new TypeError('analyzeRgba expects {width,height,data}.');
    const { width, height, data } = rgba;
    const total = width * height;
    let opaque = 0, transparent = 0, semi = 0, alphaMin = 255, alphaMax = 0;
    let sumR = 0, sumG = 0, sumB = 0;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    const bins = new Int32Array(4096);
    const lumHistogram = new Array(16).fill(0);
    for (let i = 0, p = 0; p < total; p++, i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a === 255) opaque++;
      else if (a === 0) transparent++;
      else semi++;
      if (a < alphaMin) alphaMin = a;
      if (a > alphaMax) alphaMax = a;
      if (a > 0) {
        const x = p % width, y = Math.floor(p / width);
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        sumR += r; sumG += g; sumB += b;
        const bin = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        bins[bin]++;
        const lum = Math.round((0.2126 * r + 0.7152 * g + 0.0722 * b) / 16);
        lumHistogram[Math.max(0, Math.min(15, lum))]++;
      }
    }
    let dominantBin = -1, dominantCount = 0;
    for (let i = 0; i < bins.length; i++) if (bins[i] > dominantCount) { dominantCount = bins[i]; dominantBin = i; }
    const dominant = dominantBin < 0 ? null : {
      r: ((dominantBin >> 8) & 15) * 16 + 8,
      g: ((dominantBin >> 4) & 15) * 16 + 8,
      b: (dominantBin & 15) * 16 + 8,
      count: dominantCount
    };
    const visible = opaque + semi;
    return {
      width,
      height,
      pixels: total,
      opaque_pixels: opaque,
      semi_transparent_pixels: semi,
      transparent_pixels: transparent,
      alpha: { min: alphaMin, max: alphaMax },
      average_rgb: visible ? {
        r: Math.round(sumR / visible), g: Math.round(sumG / visible), b: Math.round(sumB / visible)
      } : null,
      dominant_color: dominant,
      bbox: maxX >= 0 ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null,
      luminance_histogram: lumHistogram
    };
  }

  function diffRgba(before, after, options) {
    const a = asRgba(before), b = asRgba(after);
    if (!a || !b) throw new TypeError('diffRgba expects two RGBA images.');
    const threshold = Math.max(0, Math.min(255, Number(options && options.threshold != null ? options.threshold : 0)));
    const width = Math.max(a.width, b.width), height = Math.max(a.height, b.height);
    const total = width * height;
    let changed = 0, maxDelta = 0, sumDelta = 0;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    const sizeChanged = a.width !== b.width || a.height !== b.height;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let delta;
        if (x >= a.width || y >= a.height || x >= b.width || y >= b.height) {
          delta = 255;
        } else {
          const ia = (y * a.width + x) * 4;
          const ib = (y * b.width + x) * 4;
          delta = Math.max(
            Math.abs(a.data[ia] - b.data[ib]),
            Math.abs(a.data[ia + 1] - b.data[ib + 1]),
            Math.abs(a.data[ia + 2] - b.data[ib + 2]),
            Math.abs(a.data[ia + 3] - b.data[ib + 3])
          );
        }
        if (delta > maxDelta) maxDelta = delta;
        sumDelta += delta;
        if (delta > threshold) {
          changed++;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    return {
      width, height, size_changed: sizeChanged, threshold,
      changed_pixels: changed,
      changed_fraction: total ? changed / total : 0,
      bbox: maxX >= 0 ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null,
      max_delta: maxDelta,
      mean_delta: total ? sumDelta / total : 0
    };
  }

  function makeDiffHeatmap(before, after, options) {
    const a = asRgba(before), b = asRgba(after);
    if (!a || !b || a.width !== b.width || a.height !== b.height) {
      throw new TypeError('makeDiffHeatmap expects two RGBA images with equal dimensions.');
    }
    const threshold = Math.max(0, Math.min(255, Number(options && options.threshold != null ? options.threshold : 0)));
    const width = a.width, height = a.height;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let p = 0; p < width * height; p++) {
      const i = p * 4;
      const delta = Math.max(
        Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]),
        Math.abs(a.data[i + 2] - b.data[i + 2]), Math.abs(a.data[i + 3] - b.data[i + 3])
      );
      if (delta <= threshold) {
        data[i] = 20; data[i + 1] = 20; data[i + 2] = 20; data[i + 3] = 255;
      } else {
        const intensity = Math.min(1, delta / 255);
        data[i] = 255;
        data[i + 1] = Math.round(220 * (1 - intensity));
        data[i + 2] = 20;
        data[i + 3] = 255;
      }
    }
    return { width, height, data };
  }

  /* ------------------------------------------------------------------ */
  /* Privacy helpers                                                     */
  /* ------------------------------------------------------------------ */

  const SENSITIVE_METADATA_KEY = /^(exif|gps|gpsinfo|location|geolocation|city|country|address|thumbnail|thumb|makerNote|serial|serialNumber|device|datetimeOriginal|software|userComment|comment)$/i;

  function metadataHasValue(value) {
    if (value == null) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (Array.isArray(value)) return value.some(metadataHasValue);
    if (typeof value === 'object') return Object.keys(value).some((key) => metadataHasValue(value[key]));
    return true;
  }

  function metadataRiskSummary(metadata, flags) {
    const source = metadata && typeof metadata === 'object' ? metadata : {};
    const container = flags && typeof flags === 'object' ? flags : {};
    const hasField = (pattern) => Object.keys(source).some((key) => pattern.test(key) && metadataHasValue(source[key]));
    return {
      has_location: Boolean(container.gps_present || hasField(/gps|geo|location|city|country|address/i)),
      has_device: Boolean(container.exif_present || hasField(/exif|device|serial|camera|makerNote|datetimeOriginal|software/i)),
      has_thumbnail: hasField(/thumb/i),
      has_xmp: Boolean(container.xmp_present || metadataHasValue(source.rawXmp)),
      has_iptc: Boolean(container.iptc_present || hasField(/iptc/i)),
      has_comment: Boolean(container.comment_present || hasField(/comment/i)),
      has_png_text: Boolean(container.png_text_present)
    };
  }

  function sanitizeMetadata(value, options) {
    const opts = Object.assign({ removeExif: true, removeGps: true, removeThumbnails: true }, options || {});
    const blocked = (key) => {
      if (opts.removeGps && /gps|location|geolocation|city|country|address/i.test(key)) return true;
      if (opts.removeThumbnails && /thumb/i.test(key)) return true;
      if (opts.removeExif && /^(exif|makerNote|datetimeOriginal|software|userComment|serial|serialNumber|device)$/i.test(key)) return true;
      return SENSITIVE_METADATA_KEY.test(key) && opts.removeExif !== false;
    };
    const walk = (v, seen) => {
      if (v === null || typeof v !== 'object') return v;
      if (seen.has(v)) return '[circular]';
      seen.add(v);
      if (Array.isArray(v)) return v.map((item) => walk(item, seen));
      const out = {};
      for (const [key, child] of Object.entries(v)) {
        if (!blocked(key)) out[key] = walk(child, seen);
      }
      seen.delete(v);
      return out;
    };
    return walk(value, new Set());
  }

  function privacyPreview(metadata, options) {
    return sanitizeMetadata(metadata, options);
  }

  class OriginalByteGuard {
    constructor() {
      this.entries = new Map();
    }

    capture(resource, bytes, metadata) {
      const input = toBytes(bytes);
      const copy = new Uint8Array(input.length);
      copy.set(input);
      const record = {
        resource: String(resource || ''),
        sha256: sha256(copy),
        bytes: copy.length,
        captured_at: Date.now(),
        metadata: metadata || {}
      };
      this.entries.set(record.resource, { record, copy });
      return Object.assign({}, record);
    }

    has(resource) { return this.entries.has(String(resource || '')); }

    get(resource) {
      const entry = this.entries.get(String(resource || ''));
      return entry ? Object.assign({}, entry.record) : null;
    }

    verify(resource, currentBytes) {
      const entry = this.entries.get(String(resource || ''));
      if (!entry) return { ok: false, error: 'No original bytes captured for this resource.' };
      const actual = sha256(toBytes(currentBytes));
      return { ok: actual === entry.record.sha256, expected: entry.record.sha256, actual };
    }

    restore(resource) {
      const entry = this.entries.get(String(resource || ''));
      if (!entry) throw new Error('No original bytes captured for this resource.');
      return entry.copy.slice();
    }

    list() { return Array.from(this.entries.values()).map((entry) => Object.assign({}, entry.record)); }
    drop(resource) { return this.entries.delete(String(resource || '')); }
  }

  function normalizeOutputPath(raw) {
    return String(raw || '').replace(/\\/g, '/').replace(/\/+/g, '/');
  }

  function splitOutputPath(raw) {
    const normalized = normalizeOutputPath(raw);
    const slash = normalized.lastIndexOf('/');
    const dir = slash >= 0 ? normalized.slice(0, slash + 1) : '';
    const base = slash >= 0 ? normalized.slice(slash + 1) : normalized;
    const dot = base.lastIndexOf('.');
    return { dir, base, stem: dot > 0 ? base.slice(0, dot) : base, ext: dot > 0 ? base.slice(dot) : '' };
  }

  function planOutputPath(options) {
    options = options || {};
    const source = normalizeOutputPath(options.source);
    const targetInput = options.target || (options.output_dir ? normalizeOutputPath(options.output_dir).replace(/\/?$/, '/') + (options.desired_name || splitOutputPath(source).base) : source);
    const target = normalizeOutputPath(targetInput);
    const existing = new Set((options.existing || []).map(normalizeOutputPath));
    if (options.read_only_source !== false && source && target === source) {
      return { ok: false, conflict: true, path: target, reason: 'Refusing to overwrite the read-only source path.' };
    }
    if (!existing.has(target)) return { ok: true, path: target, skipped: false, conflict: false };
    const policy = String(options.conflict || 'error').toLowerCase();
    if (policy === 'overwrite') return { ok: true, path: target, skipped: false, conflict: true, overwritten: true };
    if (policy === 'skip') return { ok: true, path: null, skipped: true, conflict: true };
    if (policy === 'rename') {
      const parts = splitOutputPath(target);
      for (let index = 1; index < 10000; index++) {
        const candidate = parts.dir + parts.stem + '-' + index + parts.ext;
        if (!existing.has(candidate) && candidate !== source) return { ok: true, path: candidate, skipped: false, conflict: true, renamed: true };
      }
      return { ok: false, conflict: true, path: target, reason: 'Could not find a free output name.' };
    }
    return { ok: false, conflict: true, path: target, reason: 'Output already exists.' };
  }

  /* ------------------------------------------------------------------ */
  /* Evidence bundle                                                     */
  /* ------------------------------------------------------------------ */

  function normalizeList(value) {
    if (value == null) return [];
    return Array.isArray(value) ? value.map((v) => (v && typeof v === 'object' ? v : { value: v })) : [{ value }];
  }

  function stripEvidenceHashes(bundle) {
    const copy = Object.assign({}, bundle);
    delete copy.bundle_hash;
    delete copy.evidence_hash;
    return copy;
  }

  function createEvidenceBundle(input) {
    input = input || {};
    const beforeRgba = asRgba(input.before) || asRgba(input.before_image);
    const afterRgba = asRgba(input.after) || asRgba(input.after_image);
    const before = normalizeArtifact(input.before || input.before_image || input.input || (input.before_hash ? { sha256: input.before_hash } : null));
    const after = normalizeArtifact(input.after || input.after_image || input.output || (input.after_hash ? { sha256: input.after_hash } : null));
    const beforeMetrics = beforeRgba ? analyzeRgba(beforeRgba) : (input.before_metrics || null);
    const afterMetrics = afterRgba ? analyzeRgba(afterRgba) : (input.after_metrics || null);
    const suppliedDiff = input.changed_pixels != null ? {
      changed_pixels: Number(input.changed_pixels),
      changed_fraction: input.changed_fraction == null ? null : Number(input.changed_fraction),
      bbox: input.bbox || null,
      max_delta: input.max_delta == null ? null : Number(input.max_delta),
      mean_delta: input.mean_delta == null ? null : Number(input.mean_delta)
    } : null;
    const diff = input.diff || suppliedDiff || (beforeRgba && afterRgba ? diffRgba(beforeRgba, afterRgba, { threshold: input.threshold }) : null);
    const previews = {
      before: input.preview_before || input.before_preview || (before && before.data_url) || null,
      after: input.preview_after || input.after_preview || (after && after.data_url) || null,
      diff_heatmap: input.diff_heatmap || input.diff_image || input.preview_diff || null
    };
    const documentInfo = Object.assign({}, input.document || input.doc || {});
    if (documentInfo.metadata) documentInfo.metadata = privacyPreview(documentInfo.metadata, input.privacy || {});
    const bundle = {
      schema_version: EVIDENCE_SCHEMA,
      id: input.id || null,
      created_at: input.created_at || input.at || new Date().toISOString(),
      document: documentInfo,
      input: input.input_meta || before,
      output: input.output_meta || after,
      final_output_sha256: input.final_output_sha256 || (input.output_meta && input.output_meta.sha256) || (after && after.sha256) || null,
      previews,
      metrics: {
        before: beforeMetrics,
        after: afterMetrics,
        diff
      },
      ocr: {
        before: input.ocr_before != null ? input.ocr_before : (input.ocr && input.ocr.before) || null,
        after: input.ocr_after != null ? input.ocr_after : (input.ocr && input.ocr.after) || null
      },
      tool_calls: normalizeList(input.tool_calls || input.tools),
      snapshots: normalizeList(input.snapshots),
      model: input.model || null,
      assertions: normalizeList(input.assertions),
      approvals: normalizeList(input.approvals),
      rollbacks: normalizeList(input.rollbacks),
      rollback: input.rollback || null,
      failures: normalizeList(input.failures),
      metadata: sanitizeMetadata(input.metadata || {}, input.privacy || {})
    };
    // Compatibility aliases for the schema sketched in the research report.
    bundle.at = bundle.created_at;
    bundle.doc = bundle.document;
    bundle.before_hash = bundle.input && bundle.input.sha256 || null;
    bundle.after_hash = bundle.output && bundle.output.sha256 || null;
    if (diff) {
      bundle.changed_pixels = diff.changed_pixels;
      bundle.changed_fraction = diff.changed_fraction;
      bundle.bbox = diff.bbox;
      bundle.max_delta = diff.max_delta;
      bundle.mean_delta = diff.mean_delta;
    }
    if (!bundle.id) {
      const seed = sha256(canonicalize({
        schema_version: bundle.schema_version,
        document: bundle.document,
        input: bundle.input,
        output: bundle.output,
        metrics: bundle.metrics,
        tool_calls: bundle.tool_calls,
        assertions: bundle.assertions,
        rollbacks: bundle.rollbacks
      }));
      bundle.id = 'ev_' + seed.slice(0, 16);
    }
    bundle.bundle_hash = hashCanonical(stripEvidenceHashes(bundle));
    bundle.evidence_hash = bundle.bundle_hash;
    return bundle;
  }

  function verifyEvidenceBundle(bundle) {
    if (!bundle || typeof bundle !== 'object') return { ok: false, error: 'Evidence bundle is missing.' };
    if (bundle.schema_version !== EVIDENCE_SCHEMA) return { ok: false, error: 'Unsupported evidence schema: ' + bundle.schema_version };
    const expected = bundle.evidence_hash || bundle.bundle_hash;
    if (!expected) return { ok: false, error: 'Evidence hash is missing.' };
    const actual = hashCanonical(stripEvidenceHashes(bundle));
    const ok = actual === expected;
    return { ok, expected, actual, error: ok ? null : 'Evidence content hash mismatch.' };
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function safeJsonForHtml(value) {
    return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  }

  function renderRows(items, render) {
    return (items || []).map((item, index) => '<tr><td>' + (index + 1) + '</td>' + render(item) + '</tr>').join('');
  }

  function exportEvidenceHtml(bundle, options) {
    const b = bundle || {};
    const title = escapeHtml((options && options.title) || ('PhotoStudio 修改证据包 · ' + (b.id || '未命名')));
    const img = (src, alt) => src
      ? '<figure><img src="' + escapeHtml(src) + '" alt="' + escapeHtml(alt) + '"><figcaption>' + escapeHtml(alt) + '</figcaption></figure>'
      : '<div class="empty">' + escapeHtml(alt) + ' 未提供预览</div>';
    const assertionRows = renderRows(b.assertions, (a) => {
      const passed = a.ok != null ? a.ok : (a.passed != null ? a.passed : a.success);
      const failed = passed === false || a.ok === false;
      return '<td>' + escapeHtml(a.name || a.type || a.check || 'check') + '</td><td class="' + (failed ? 'bad' : 'good') + '">' + (failed ? '失败' : '通过') + '</td><td>' + escapeHtml(a.detail || a.details || a.error || a.message || '') + '</td>';
    });
    const toolRows = renderRows(b.tool_calls, (t) => '<td>' + escapeHtml(t.tool || t.name || t.command || 'tool') + '</td><td><code>' + escapeHtml(JSON.stringify(t.args || t.arguments || t.params || {})) + '</code></td><td>' + escapeHtml(t.duration_ms == null ? '' : t.duration_ms + ' ms') + '</td>');
    const rollbackRows = renderRows(b.rollbacks, (r) => '<td>' + escapeHtml(r.reason || r.message || r.value || '') + '</td><td>' + escapeHtml(r.at || r.time || '') + '</td>');
    const approvalRows = renderRows(b.approvals, (a) => '<td>' + escapeHtml(a.action || a.value || '') + '</td><td>' + escapeHtml(a.approver || '') + '</td><td>' + escapeHtml(a.at || a.time || '') + '</td>');
    const json = safeJsonForHtml(b);
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">' +
      '<title>' + title + '</title><style>' +
      ':root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--fg:#17191c;--muted:#68707a;--line:#dfe3e8;--good:#16794a;--bad:#b42318}@media(prefers-color-scheme:dark){:root{--bg:#111317;--card:#1b1e23;--fg:#f2f4f7;--muted:#a5adb8;--line:#303640}}' +
      '*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.wrap{max-width:1120px;margin:0 auto;padding:28px 20px 60px}h1{font-size:26px;margin:0 0 6px}h2{font-size:18px;margin:28px 0 12px}.muted{color:var(--muted)}.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px;margin:12px 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.stat strong{display:block;font-size:20px;margin-top:4px}.compare{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}figure{margin:0}figure img,.empty{display:block;width:100%;min-height:120px;object-fit:contain;border:1px solid var(--line);border-radius:10px;background:#fff}.empty{display:flex;align-items:center;justify-content:center;color:var(--muted)}figcaption{color:var(--muted);margin-top:6px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--line);vertical-align:top}code{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere}.good{color:var(--good)}.bad{color:var(--bad)}details{margin-top:10px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bg);padding:12px;border-radius:10px}' +
      '</style></head><body><main class="wrap"><h1>' + title + '</h1><p class="muted">schema ' + escapeHtml(b.schema_version || '') + ' · ' + escapeHtml(b.created_at || '') + ' · id ' + escapeHtml(b.id || '') + '</p>' +
      '<section class="card grid"><div class="stat"><span class="muted">最终输出 SHA-256</span><strong><code>' + escapeHtml(b.final_output_sha256 || '—') + '</code></strong></div><div class="stat"><span class="muted">变更像素</span><strong>' + escapeHtml(b.metrics && b.metrics.diff ? b.metrics.diff.changed_pixels : '—') + '</strong></div><div class="stat"><span class="muted">变更比例</span><strong>' + (b.metrics && b.metrics.diff ? escapeHtml((b.metrics.diff.changed_fraction * 100).toFixed(2) + '%') : '—') + '</strong></div><div class="stat"><span class="muted">最大通道差</span><strong>' + escapeHtml(b.metrics && b.metrics.diff ? b.metrics.diff.max_delta : '—') + '</strong></div></section>' +
      '<h2>修改前后与差异</h2><section class="card compare">' + img(b.previews && b.previews.before, '修改前') + img(b.previews && b.previews.after, '修改后') + img(b.previews && b.previews.diff_heatmap, '差异热图') + '</section>' +
      '<h2>断言与审批</h2><section class="card"><table><thead><tr><th>#</th><th>检查</th><th>结果</th><th>详情</th></tr></thead><tbody>' + assertionRows + '</tbody></table>' +
      (b.approvals && b.approvals.length ? '<h2>人工审批</h2><table><thead><tr><th>#</th><th>动作</th><th>审批人</th><th>时间</th></tr></thead><tbody>' + approvalRows + '</tbody></table>' : '') +
      (b.rollbacks && b.rollbacks.length ? '<h2>回滚记录</h2><table><thead><tr><th>#</th><th>原因</th><th>时间</th></tr></thead><tbody>' + rollbackRows + '</tbody></table>' : '') + '</section>' +
      '<h2>操作轨迹</h2><section class="card"><table><thead><tr><th>#</th><th>工具</th><th>参数</th><th>耗时</th></tr></thead><tbody>' + toolRows + '</tbody></table></section>' +
      '<h2>哈希与机器可读数据</h2><section class="card"><p><strong>输入：</strong><code>' + escapeHtml(b.input && b.input.sha256 || '—') + '</code></p><p><strong>输出：</strong><code>' + escapeHtml(b.output && b.output.sha256 || '—') + '</code></p><p><strong>证据：</strong><code>' + escapeHtml(b.evidence_hash || b.bundle_hash || '—') + '</code></p><details><summary>查看 report.json</summary><pre>' + escapeHtml(JSON.stringify(b, null, 2)) + '</pre></details></section>' +
      '<script type="application/json" id="photostudio-evidence-json">' + json + '</script></main></body></html>';
  }

  function exportEvidenceJson(bundle, pretty) {
    return JSON.stringify(bundle, null, pretty === false ? 0 : 2);
  }

  /* ------------------------------------------------------------------ */
  /* Permission model                                                    */
  /* ------------------------------------------------------------------ */

  const PERMISSION_MODES = ['draft', 'approval', 'controlled', 'paused'];
  const SAFE_ACTIONS = new Set([
    'read', 'preview', 'inspect', 'snapshot', 'list', 'diff', 'assert', 'undo', 'redo',
    'create_layer', 'edit', 'rollback', 'status'
  ]);
  const RISKY_ACTIONS = new Set([
    'save', 'overwrite', 'export', 'export_new', 'batch_replace', 'delete', 'network', 'install', 'write'
  ]);

  function normalizePermissionAction(action) {
    return String(action || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  }

  function normalizeResource(context) {
    if (context == null) return '';
    if (typeof context === 'string') return context;
    return String(context.path || context.file || context.document || context.document_id || context.resource || '');
  }

  function pathScopeMatch(scope, resource) {
    if (!resource) return false;
    const clean = (s) => String(s || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const a = clean(scope), b = clean(resource);
    return a === b || b.startsWith(a + '/');
  }

  class PermissionManager {
    constructor(options) {
      options = options || {};
      this.mode = PERMISSION_MODES.includes(options.mode) ? options.mode : 'draft';
      this.previousMode = this.mode === 'paused' ? 'draft' : this.mode;
      this.scopes = { paths: [], documents: [], network: false };
      this.approvals = new Map();
      this.audit = [];
      this.clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
      this.idFactory = typeof options.idFactory === 'function' ? options.idFactory : (() => 'ap_' + Math.random().toString(36).slice(2, 10));
      this.approvalTtlMs = Number(options.approvalTtlMs) > 0 ? Number(options.approvalTtlMs) : 15 * 60 * 1000;
    }

    setMode(mode, actor) {
      if (!PERMISSION_MODES.includes(mode)) throw new Error('Unknown permission mode: ' + mode);
      if (this.mode !== 'paused') this.previousMode = this.mode;
      this.mode = mode;
      if (mode !== 'paused') this.previousMode = mode;
      this._audit('mode', { actor: actor || 'user', mode, allowed: true });
      return this.snapshot();
    }

    pause(actor) { return this.setMode('paused', actor || 'user'); }
    resume(actor) {
      const target = this.mode === 'paused' ? (this.previousMode || 'draft') : this.mode;
      this.mode = target;
      this._audit('resume', { actor: actor || 'user', mode: target, allowed: true });
      return this.snapshot();
    }

    grantScope(scope, options) {
      options = options || {};
      if (typeof scope === 'string') scope = { paths: [scope] };
      if (Array.isArray(scope)) scope = { paths: scope };
      for (const key of ['paths', 'documents']) {
        if (Array.isArray(scope[key])) for (const item of scope[key]) if (!this.scopes[key].includes(String(item))) this.scopes[key].push(String(item));
      }
      if (scope.network === true) this.scopes.network = true;
      this._audit('grant_scope', { actor: options.actor || 'user', allowed: true, resource: JSON.stringify(this.scopes) });
      return this.snapshot();
    }

    revokeScope(scope, options) {
      options = options || {};
      if (typeof scope === 'string') scope = { paths: [scope] };
      if (Array.isArray(scope)) scope = { paths: scope };
      for (const key of ['paths', 'documents']) {
        if (Array.isArray(scope[key])) this.scopes[key] = this.scopes[key].filter((item) => !scope[key].includes(item));
      }
      if (scope.network === true) this.scopes.network = false;
      this._audit('revoke_scope', { actor: options.actor || 'user', allowed: true });
      return this.snapshot();
    }

    _scopeAllowed(context) {
      const resource = normalizeResource(context);
      if (!resource) return true;
      if (this.scopes.documents.includes(resource)) return true;
      return this.scopes.paths.some((scope) => pathScopeMatch(scope, resource));
    }

    _isExpired(approval) {
      return approval.expires_at != null && this.clock() > approval.expires_at;
    }

    _findApproval(action, context, approvalId) {
      const resource = normalizeResource(context);
      if (approvalId) {
        const found = this.approvals.get(String(approvalId));
        return found && found.state === 'approved' && !found.used_at && found.action === action && !this._isExpired(found) && (found.resource === resource || !found.resource) ? found : null;
      }
      for (const item of this.approvals.values()) {
        if (item.state === 'approved' && item.action === action && (item.resource === resource || !item.resource) && !this._isExpired(item) && !item.used_at) return item;
      }
      return null;
    }

    _createApproval(action, context, reason, metadata) {
      const id = this.idFactory();
      const approval = {
        id, action, resource: normalizeResource(context), reason: reason || '', state: 'pending',
        requested_at: this.clock(), decided_at: null, approver: null, expires_at: null, used_at: null,
        metadata: metadata || {}
      };
      this.approvals.set(id, approval);
      return approval;
    }

    _findPendingApproval(action, context) {
      const resource = normalizeResource(context);
      for (const item of this.approvals.values()) {
        if (item.state === 'pending' && item.action === action && item.resource === resource && !this._isExpired(item)) return item;
      }
      return null;
    }

    requestApproval(action, context, reason, metadata) {
      action = normalizePermissionAction(action);
      const approval = this._createApproval(action, context, reason, metadata);
      this._audit('approval_requested', { action, resource: approval.resource, allowed: false, reason: reason || '', approval_id: approval.id });
      return approval;
    }

    approve(approvalId, approver) {
      const approval = this.approvals.get(String(approvalId));
      if (!approval) throw new Error('Unknown approval: ' + approvalId);
      if (approval.state !== 'pending') throw new Error('Approval is not pending: ' + approvalId);
      approval.state = 'approved';
      approval.approver = approver || 'user';
      approval.decided_at = this.clock();
      approval.expires_at = approval.decided_at + this.approvalTtlMs;
      this._audit('approval_approved', { action: approval.action, resource: approval.resource, allowed: true, approval_id: approval.id, actor: approval.approver });
      return approval;
    }

    deny(approvalId, approver, reason) {
      const approval = this.approvals.get(String(approvalId));
      if (!approval) throw new Error('Unknown approval: ' + approvalId);
      if (approval.state !== 'pending') throw new Error('Approval is not pending: ' + approvalId);
      approval.state = 'denied';
      approval.approver = approver || 'user';
      approval.decided_at = this.clock();
      approval.reason = reason || approval.reason;
      this._audit('approval_denied', { action: approval.action, resource: approval.resource, allowed: false, approval_id: approval.id, actor: approval.approver });
      return approval;
    }

    authorize(action, context, options) {
      action = normalizePermissionAction(action);
      context = context || {};
      options = options || {};
      const resource = normalizeResource(context);
      const risky = RISKY_ACTIONS.has(action);
      const known = SAFE_ACTIONS.has(action) || risky || action === 'status';
      const deny = (reason, extra) => {
        const result = Object.assign({ allowed: false, mode: this.mode, action, resource, reason }, extra || {});
        this._audit('authorize', { action, resource, allowed: false, reason });
        return result;
      };
      if (!known) return deny('Unknown action: ' + action);
      if (action === 'status') return { allowed: true, mode: this.mode, action, resource };
      if (this.mode === 'paused') return deny('Agent access is paused.');

      if (this.mode === 'draft') {
        if (risky) return deny('Draft mode allows in-memory layers/snapshots only; file writes and network need an approved mode.');
        return { allowed: true, mode: this.mode, action, resource };
      }

      if (this.mode === 'approval') {
        if (!risky) return { allowed: true, mode: this.mode, action, resource };
        const approved = this._findApproval(action, context, options.approval_id || options.approvalId);
        if (approved) {
          approved.used_at = this.clock();
          this._audit('authorize', { action, resource, allowed: true, reason: 'approved', approval_id: approved.id });
          return { allowed: true, mode: this.mode, action, resource, approval_id: approved.id };
        }
        const pending = this._findPendingApproval(action, context) || this._createApproval(action, context, options.reason || 'Risky action needs approval.', options.metadata);
        this._audit('authorize', { action, resource, allowed: false, reason: 'approval_required', approval_id: pending.id });
        return { allowed: false, mode: this.mode, action, resource, requires_approval: true, approval_id: pending.id, reason: 'User approval is required.' };
      }

      // controlled
      if (!this._scopeAllowed(context)) return deny('Resource is outside the granted scope.');
      if (action === 'network' && !this.scopes.network) return deny('Network access is not granted.');
      if (risky) {
        const approved = this._findApproval(action, context, options.approval_id || options.approvalId);
        if (approved) approved.used_at = this.clock();
      }
      this._audit('authorize', { action, resource, allowed: true, reason: 'controlled_scope' });
      return { allowed: true, mode: this.mode, action, resource };
    }

    _audit(type, data) {
      this.audit.push(Object.assign({ at: this.clock(), type }, data));
      if (this.audit.length > 2000) this.audit.splice(0, this.audit.length - 2000);
    }

    snapshot() {
      return {
        mode: this.mode,
        previous_mode: this.previousMode,
        scopes: { paths: this.scopes.paths.slice(), documents: this.scopes.documents.slice(), network: this.scopes.network },
        approvals: Array.from(this.approvals.values()).map((a) => Object.assign({}, a)),
        audit_count: this.audit.length
      };
    }

    exportState() {
      return { schema_version: 'photostudio.permissions.v1', mode: this.mode, previous_mode: this.previousMode, scopes: this.snapshot().scopes, approvals: this.snapshot().approvals, audit: this.audit.slice(-200) };
    }

    importState(state) {
      if (!state || state.schema_version !== 'photostudio.permissions.v1') throw new Error('Unsupported permission state.');
      this.mode = PERMISSION_MODES.includes(state.mode) ? state.mode : 'draft';
      this.previousMode = PERMISSION_MODES.includes(state.previous_mode) ? state.previous_mode : this.mode;
      this.scopes = { paths: [], documents: [], network: false, ...(state.scopes || {}) };
      this.approvals = new Map((state.approvals || []).map((a) => [a.id, Object.assign({}, a)]));
      this.audit = Array.isArray(state.audit) ? state.audit.slice() : [];
      return this.snapshot();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Tool catalog                                                        */
  /* ------------------------------------------------------------------ */

  const TOOL_TASKS = {
    evidence: { tags: ['evidence', 'report', 'diff', 'assert', 'snapshot'], tools: ['photo_edit_report', 'photo_export_report', 'photo_assert', 'photo_diff', 'photo_snapshot'], steps: ['photo_snapshot', '修改', 'photo_diff', 'photo_assert', 'photo_export_report'] },
    edit: { tags: ['edit', 'pixel', 'ocr', 'text', 'layer'], tools: ['photo_replace_text', 'photo_redact_sensitive', 'photo_select_subject', 'photo_remove_background', 'photo_replace_background'], steps: ['photo_get_document_state', 'photo_snapshot', '执行编辑', 'photo_get_preview', 'photo_diff'] },
    select: { tags: ['select', 'best', 'score', 'cull'], tools: ['photo_pick_best', 'photo_get_selection', 'photo_set_selection'], steps: ['photo_pick_best', '检查分组', '确认保留项', '交给配方'] },
    batch: { tags: ['batch', 'recipe', 'queue', 'task'], tools: ['photo_batch_apply', 'photo_apply_recipe', 'photo_list_templates', 'photo_run_workflow'], steps: ['选择配方', 'photo_batch_apply', '查看任务报告', '重试失败项'] },
    recipe: { tags: ['recipe', 'workflow', 'template', 'skill'], tools: ['photo_apply_recipe', 'photo_list_templates', 'photo_run_workflow'], steps: ['校验配方', '预览计划', '执行', '生成报告'] },
    layer: { tags: ['layer', 'candidate', 'mask', 'compare'], tools: ['photo_add_layer', 'photo_set_layer_properties', 'photo_list_layers', 'photo_compare_candidates'], steps: ['创建新图层', '保留候选', '并排比较', '选择或合并'] },
    tutorial: { tags: ['tutorial', 'learn', 'practice', 'feedback'], tools: ['photo_list_tutorials', 'photo_get_tutorial', 'photo_check_tutorial'], steps: ['选择课程', '打开示例图', '完成练习', '自动检查', '继续学习'] },
    raw: { tags: ['raw', 'bridge', 'develop', 'xmp'], tools: ['photo_raw_info', 'photo_raw_develop', 'photo_export_xmp'], steps: ['探测 RAW 引擎', '预览显影', '回写 XMP', '导入图层'] }
  };

  function normalizeTool(tool) {
    tool = tool || {};
    const name = String(tool.name || tool.tool || '').trim();
    if (!name) throw new Error('Tool name is required.');
    const text = [name, tool.title, tool.description, ...(tool.tags || [])].join(' ');
    const destructive = tool.destructive != null ? Boolean(tool.destructive) : /save|overwrite|delete|remove|redact|replace|batch|restore|reset|export/i.test(name);
    const undoable = tool.undoable != null ? Boolean(tool.undoable) : !/export|save|install|network/i.test(name);
    return {
      name,
      title: tool.title || name,
      description: tool.description || '',
      inputSchema: tool.inputSchema || tool.input_schema || { type: 'object', properties: {} },
      examples: Array.isArray(tool.examples) ? tool.examples : (tool.example ? [tool.example] : []),
      preconditions: Array.isArray(tool.preconditions) ? tool.preconditions : [],
      destructive,
      undoable,
      requiresApproval: tool.requiresApproval != null ? Boolean(tool.requiresApproval) : destructive,
      category: tool.category || 'general',
      tags: Array.from(new Set([...(tool.tags || []), ...(text.match(/[A-Za-z0-9_]+|[\u4e00-\u9fff]{2,}/g) || []).map((s) => s.toLowerCase())]))
    };
  }

  function tokenize(text) {
    return Array.from(new Set(String(text || '').toLowerCase().match(/[a-z0-9_]+|[\u4e00-\u9fff]/g) || []));
  }

  class ToolCatalog {
    constructor(tools) {
      this.tools = new Map();
      this.registerMany(tools || []);
    }

    register(tool) {
      const normalized = normalizeTool(tool);
      this.tools.set(normalized.name, normalized);
      return normalized;
    }

    registerMany(tools) {
      for (const tool of tools || []) this.register(tool);
      return this;
    }

    get(name) { return this.tools.get(String(name || '')) || null; }
    has(name) { return this.tools.has(String(name || '')); }
    list(options) {
      options = options || {};
      let list = Array.from(this.tools.values());
      if (options.category) list = list.filter((t) => t.category === options.category);
      if (options.tag) list = list.filter((t) => t.tags.includes(String(options.tag)));
      if (options.destructive != null) list = list.filter((t) => t.destructive === Boolean(options.destructive));
      if (options.undoable != null) list = list.filter((t) => t.undoable === Boolean(options.undoable));
      return list.slice(0, options.limit == null ? undefined : Number(options.limit));
    }

    search(query, options) {
      options = options || {};
      const terms = tokenize(query);
      if (!terms.length) return this.list(options).map((t) => Object.assign({ score: 0 }, t));
      const results = [];
      for (const tool of this.tools.values()) {
        const hay = [tool.name, tool.title, tool.description, tool.category, tool.tags.join(' ')].join(' ').toLowerCase();
        let score = 0;
        for (const term of terms) {
          if (tool.name.toLowerCase() === term) score += 20;
          else if (tool.name.toLowerCase().includes(term)) score += 8;
          if (tool.tags.some((tag) => tag === term)) score += 6;
          if (hay.includes(term)) score += 2;
        }
        if (score > 0) results.push(Object.assign({ score }, tool));
      }
      results.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
      return results.slice(0, options.limit == null ? 12 : Number(options.limit));
    }

    getGuide(task) {
      const key = String(task || '').toLowerCase();
      const spec = TOOL_TASKS[key] || TOOL_TASKS.edit;
      const names = spec.tools || [];
      return {
        task: key,
        loop: ['preview', 'measure', 'edit', 'verify', 'report_or_rollback'],
        steps: spec.steps.slice(),
        tools: names.filter((name) => this.has(name)).map((name) => this.get(name))
      };
    }

    recommend(task, options) {
      options = options || {};
      const key = String(task || '').toLowerCase();
      const spec = TOOL_TASKS[key];
      const byName = (spec ? spec.tools : []).map((name) => this.get(name)).filter(Boolean);
      const bySearch = this.search(task, { limit: options.limit == null ? 8 : options.limit });
      const merged = [];
      const seen = new Set();
      for (const tool of byName.concat(bySearch)) {
        if (seen.has(tool.name)) continue;
        seen.add(tool.name);
        merged.push(tool);
      }
      const limit = options.limit == null ? 8 : Number(options.limit);
      return { task: key, guide: this.getGuide(key), tools: merged.slice(0, limit) };
    }

    contactSheet(task, options) {
      const result = this.recommend(task, options);
      return {
        task: result.task,
        guide: result.guide.loop,
        tools: result.tools.map((t) => ({
          name: t.name, title: t.title, description: t.description,
          destructive: t.destructive, undoable: t.undoable,
          example: t.examples[0] || null
        }))
      };
    }

    validateArgs(name, args) {
      const tool = this.get(name);
      if (!tool) return { ok: false, errors: ['Unknown tool: ' + name] };
      const schema = tool.inputSchema || {};
      const value = args == null ? {} : args;
      const errors = [];
      if (schema.type === 'object' && (value === null || typeof value !== 'object' || Array.isArray(value))) {
        return { ok: false, errors: ['Arguments must be an object.'] };
      }
      for (const key of schema.required || []) if (value[key] === undefined || value[key] === null) errors.push('Missing required field: ' + key);
      for (const [key, rule] of Object.entries(schema.properties || {})) {
        if (value[key] === undefined) continue;
        const actual = value[key], type = rule.type;
        if (type === 'string' && typeof actual !== 'string') errors.push(key + ' must be a string');
        if (type === 'number' && (typeof actual !== 'number' || !Number.isFinite(actual))) errors.push(key + ' must be a number');
        if (type === 'integer' && !Number.isInteger(actual)) errors.push(key + ' must be an integer');
        if (type === 'boolean' && typeof actual !== 'boolean') errors.push(key + ' must be a boolean');
        if (type === 'array' && !Array.isArray(actual)) errors.push(key + ' must be an array');
        if (type === 'object' && (actual === null || typeof actual !== 'object' || Array.isArray(actual))) errors.push(key + ' must be an object');
        if (rule.enum && !rule.enum.includes(actual)) errors.push(key + ' must be one of: ' + rule.enum.join(', '));
        if (typeof rule.minimum === 'number' && actual < rule.minimum) errors.push(key + ' must be >= ' + rule.minimum);
        if (typeof rule.maximum === 'number' && actual > rule.maximum) errors.push(key + ' must be <= ' + rule.maximum);
        if (typeof rule.minLength === 'number' && typeof actual === 'string' && actual.length < rule.minLength) errors.push(key + ' must have length >= ' + rule.minLength);
      }
      return { ok: errors.length === 0, errors };
    }

    static fromMcpTools(tools) { return new ToolCatalog(tools); }
  }

  /* ------------------------------------------------------------------ */
  /* Observable task store                                               */
  /* ------------------------------------------------------------------ */

  const TASK_STATES = ['queued', 'running', 'paused', 'succeeded', 'failed', 'skipped', 'canceled', 'rolled_back'];

  class ObservableTaskStore {
    constructor(options) {
      options = options || {};
      this.tasks = new Map();
      this.order = [];
      this.events = [];
      this.listeners = new Map();
      this.clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
      this.idFactory = typeof options.idFactory === 'function' ? options.idFactory : (() => 'task_' + Math.random().toString(36).slice(2, 10));
      this.concurrency = Math.max(1, Number(options.concurrency) || 1);
      this.autoRetry = Boolean(options.autoRetry);
      this._running = 0;
      this._pausedAll = false;
      this._executor = null;
      this._idleWaiters = [];
      this._stopReasons = new Map();
      this._abortControllers = new Map();
    }

    on(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(listener);
      return () => this.off(type, listener);
    }

    off(type, listener) {
      if (this.listeners.has(type)) this.listeners.get(type).delete(listener);
    }

    _emit(type, payload) {
      const event = Object.assign({ type, at: this.clock() }, payload || {});
      this.events.push(event);
      if (this.events.length > 5000) this.events.splice(0, this.events.length - 5000);
      for (const listener of this.listeners.get(type) || []) listener(event);
      for (const listener of this.listeners.get('*') || []) listener(event);
      return event;
    }

    _task(id) {
      const task = this.tasks.get(String(id));
      if (!task) throw new Error('Unknown task: ' + id);
      return task;
    }

    add(task) {
      task = task || {};
      const id = String(task.id || this.idFactory());
      if (this.tasks.has(id)) throw new Error('Duplicate task id: ' + id);
      const now = this.clock();
      const record = {
        id, name: task.name || id, input: task.input == null ? null : task.input,
        metadata: task.metadata || {}, state: 'queued', progress: 0, attempts: 0,
        max_attempts: Math.max(1, Number(task.max_attempts) || 1), priority: Number(task.priority) || 0,
        created_at: now, started_at: null, finished_at: null, duration_ms: null,
        result: null, error: null, output_hash: null, logs: [], order: this.order.length
      };
      this.tasks.set(id, record);
      this.order.push(id);
      this._emit('task_added', { task_id: id, state: record.state });
      return record;
    }

    enqueue(task) { return this.add(task); }
    get(id) { return this.tasks.get(String(id)) || null; }
    list(options) {
      options = options || {};
      let list = this.order.map((id) => this.tasks.get(id)).filter(Boolean);
      if (options.state) list = list.filter((t) => t.state === options.state);
      if (options.includeLogs === false) list = list.map((t) => { const copy = Object.assign({}, t); delete copy.logs; return copy; });
      return list;
    }

    log(id, message, level) {
      const task = this._task(id);
      const entry = { at: this.clock(), level: level || 'info', message: String(message == null ? '' : message) };
      task.logs.push(entry);
      this._emit('task_log', { task_id: task.id, entry });
      return entry;
    }

    reportProgress(id, progress, message) {
      const task = this._task(id);
      task.progress = Math.max(0, Math.min(100, Number(progress) || 0));
      if (message) this.log(id, message, 'progress');
      this._emit('task_progress', { task_id: task.id, progress: task.progress, message: message || '' });
      return task.progress;
    }

    _setState(task, state, extra) {
      task.state = state;
      if (state === 'running' && !task.started_at) task.started_at = this.clock();
      if (['succeeded', 'failed', 'skipped', 'canceled', 'rolled_back'].includes(state)) task.finished_at = this.clock();
      if (task.started_at && task.finished_at) task.duration_ms = Math.max(0, task.finished_at - task.started_at);
      this._emit('task_state', Object.assign({ task_id: task.id, state, progress: task.progress }, extra || {}));
      return task;
    }

    async run(id, runner) {
      const task = this._task(id);
      if (task.state === 'running') throw new Error('Task is already running: ' + id);
      if (typeof runner !== 'function') throw new Error('Task runner must be a function.');
      const controller = new AbortController();
      this._abortControllers.set(task.id, controller);
      this._stopReasons.delete(task.id);
      task.attempts++;
      task.error = null;
      task.finished_at = null;
      task.duration_ms = null;
      this._setState(task, 'running');
      this._running++;
      const context = {
        task,
        signal: controller.signal,
        report: (progress, message) => this.reportProgress(task.id, progress, message),
        log: (message, level) => this.log(task.id, message, level),
        store: this
      };
      try {
        const result = await runner(task, context);
        const stopReason = this._stopReasons.get(task.id);
        if (stopReason === 'cancel') {
          this._setState(task, 'canceled');
        } else if (stopReason === 'pause') {
          this._setState(task, 'paused');
        } else {
          task.result = result === undefined ? null : result;
          task.output_hash = result && (result.output_hash || result.sha256) || null;
          task.progress = 100;
          this._setState(task, 'succeeded');
        }
        return result;
      } catch (error) {
        const stopReason = this._stopReasons.get(task.id);
        if (stopReason === 'cancel') {
          this._setState(task, 'canceled');
        } else if (stopReason === 'pause') {
          this._setState(task, 'paused');
        } else {
          task.error = { message: error && error.message ? error.message : String(error), name: error && error.name || 'Error' };
          this.log(task.id, task.error.message, 'error');
          const canRetry = this.autoRetry && task.attempts < task.max_attempts;
          this._setState(task, canRetry ? 'queued' : 'failed', { error: task.error });
          if (canRetry) this._schedulePump();
        }
        throw error;
      } finally {
        this._running = Math.max(0, this._running - 1);
        this._abortControllers.delete(task.id);
        this._stopReasons.delete(task.id);
        this._notifyIdle();
        this._schedulePump();
      }
    }

    _schedulePump() {
      if (!this._executor || this._pausedAll) return;
      queueMicrotask(() => this._pump());
    }

    _pump() {
      if (!this._executor || this._pausedAll) return;
      while (this._running < this.concurrency) {
        const next = this.list({ state: 'queued', includeLogs: false })
          .sort((a, b) => b.priority - a.priority || a.order - b.order)[0];
        if (!next) break;
        const task = this._task(next.id);
        const runner = this._executor;
        this.run(task.id, runner).catch(() => {});
      }
    }

    start(executor, options) {
      if (typeof executor !== 'function') throw new Error('start expects a task executor function.');
      options = options || {};
      this._executor = executor;
      if (options.concurrency) this.concurrency = Math.max(1, Number(options.concurrency));
      this._pausedAll = false;
      this._schedulePump();
      return this.waitForIdle(options.timeoutMs);
    }

    pauseAll() {
      this._pausedAll = true;
      this._emit('store_paused', {});
      return this.snapshot();
    }

    resumeAll() {
      this._pausedAll = false;
      this._emit('store_resumed', {});
      this._schedulePump();
      return this.snapshot();
    }

    pause(id) {
      const task = this._task(id);
      if (task.state === 'queued') this._setState(task, 'paused');
      else if (task.state === 'running') {
        this._stopReasons.set(task.id, 'pause');
        const controller = this._abortControllers.get(task.id);
        if (controller) controller.abort(new Error('Task paused.'));
        this._setState(task, 'paused');
      }
      return task;
    }

    resume(id) {
      const task = this._task(id);
      if (task.state !== 'paused') throw new Error('Task is not paused: ' + id);
      this._setState(task, 'queued');
      this._schedulePump();
      return task;
    }

    cancel(id, reason) {
      const task = this._task(id);
      if (['succeeded', 'failed', 'canceled', 'rolled_back', 'skipped'].includes(task.state)) return task;
      if (task.state === 'running') {
        this._stopReasons.set(task.id, 'cancel');
        const controller = this._abortControllers.get(task.id);
        if (controller) controller.abort(new Error(reason || 'Task canceled.'));
      }
      task.error = reason ? { message: String(reason), name: 'Canceled' } : task.error;
      this._setState(task, 'canceled');
      return task;
    }

    retry(id) {
      const task = this._task(id);
      if (!['failed', 'canceled', 'rolled_back'].includes(task.state)) throw new Error('Only failed/canceled/rolled-back tasks can be retried: ' + id);
      task.error = null;
      task.result = null;
      task.output_hash = null;
      task.progress = 0;
      task.finished_at = null;
      task.duration_ms = null;
      this._setState(task, 'queued');
      this._schedulePump();
      return task;
    }

    retryFailed() {
      const retried = [];
      for (const task of this.tasks.values()) if (task.state === 'failed') { this.retry(task.id); retried.push(task.id); }
      return retried;
    }

    async rollback(id, rollbackFn, reason) {
      const task = this._task(id);
      if (!['succeeded', 'failed'].includes(task.state)) throw new Error('Only succeeded/failed tasks can be rolled back: ' + id);
      let result = null;
      if (typeof rollbackFn === 'function') result = await rollbackFn(task);
      task.result = { ...(task.result && typeof task.result === 'object' ? task.result : {}), rollback: result == null ? null : result };
      this.log(task.id, reason || 'Task rolled back.', 'rollback');
      this._setState(task, 'rolled_back');
      return task;
    }

    markRolledBack(id, reason) { return this.rollback(id, null, reason); }

    summary() {
      const counts = Object.fromEntries(TASK_STATES.map((s) => [s, 0]));
      let totalAttempts = 0, totalDuration = 0;
      for (const task of this.tasks.values()) {
        counts[task.state] = (counts[task.state] || 0) + 1;
        totalAttempts += task.attempts;
        totalDuration += task.duration_ms || 0;
      }
      return { total: this.tasks.size, counts, total_attempts: totalAttempts, total_duration_ms: totalDuration, running: this._running, paused_all: this._pausedAll };
    }

    failures() {
      return this.list({ state: 'failed' }).map((t) => ({ id: t.id, name: t.name, error: t.error, attempts: t.attempts, logs: t.logs }));
    }

    _notifyIdle() {
      const idle = this._running === 0 && !this.list({ state: 'queued', includeLogs: false }).length;
      if (!idle) return;
      const waiters = this._idleWaiters.splice(0);
      for (const waiter of waiters) waiter.resolve(this.summary());
    }

    waitForIdle(timeoutMs) {
      const idle = this._running === 0 && !this.list({ state: 'queued', includeLogs: false }).length;
      if (idle) return Promise.resolve(this.summary());
      return new Promise((resolve, reject) => {
        const waiter = { resolve, reject };
        this._idleWaiters.push(waiter);
        if (timeoutMs != null) {
          waiter.timer = setTimeout(() => {
            const index = this._idleWaiters.indexOf(waiter);
            if (index >= 0) this._idleWaiters.splice(index, 1);
            reject(new Error('Timed out waiting for tasks to become idle.'));
          }, Number(timeoutMs));
          const original = waiter.resolve;
          waiter.resolve = (value) => { clearTimeout(waiter.timer); original(value); };
        }
      });
    }

    snapshot() {
      return {
        schema_version: TASK_SCHEMA,
        saved_at: this.clock(),
        concurrency: this.concurrency,
        paused_all: this._pausedAll,
        tasks: this.list({ includeLogs: true }).map((t) => JSON.parse(JSON.stringify(t))),
        summary: this.summary()
      };
    }

    toJSON() { return this.snapshot(); }

    restore(snapshot) {
      if (!snapshot || snapshot.schema_version !== TASK_SCHEMA) throw new Error('Unsupported task snapshot.');
      this.tasks.clear();
      this.order = [];
      for (const raw of snapshot.tasks || []) {
        const task = JSON.parse(JSON.stringify(raw));
        if (task.state === 'running') {
          task.state = 'queued';
          task.finished_at = null;
          task.duration_ms = null;
          task.logs.push({ at: this.clock(), level: 'warn', message: 'Recovered from interrupted checkpoint.' });
        }
        this.tasks.set(task.id, task);
        this.order.push(task.id);
      }
      this.concurrency = Math.max(1, Number(snapshot.concurrency) || this.concurrency);
      this._pausedAll = Boolean(snapshot.paused_all);
      this._emit('store_restored', { tasks: this.tasks.size });
      return this.snapshot();
    }

    report() {
      return {
        schema_version: 'photostudio.task-report.v1',
        generated_at: this.clock(),
        summary: this.summary(),
        tasks: this.list({ includeLogs: true }).map((t) => ({
          id: t.id, name: t.name, state: t.state, attempts: t.attempts,
          progress: t.progress, duration_ms: t.duration_ms, error: t.error,
          output_hash: t.output_hash, result: t.result, logs: t.logs
        }))
      };
    }

    exportReportJson(pretty) { return JSON.stringify(this.report(), null, pretty === false ? 0 : 2); }

    exportReportHtml(options) {
      options = options || {};
      const report = this.report();
      const rows = report.tasks.map((t) => '<tr><td>' + escapeHtml(t.name) + '</td><td>' + escapeHtml(t.state) + '</td><td>' + escapeHtml(t.progress + '%') + '</td><td>' + escapeHtml(t.error && t.error.message || '') + '</td><td><code>' + escapeHtml(t.output_hash || '') + '</code></td></tr>').join('');
      return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>' + escapeHtml(options.title || 'PhotoStudio 批量任务报告') + '</title><style>body{font:14px/1.5 system-ui,sans-serif;padding:24px;background:#f6f7f9;color:#17191c}table{width:100%;border-collapse:collapse;background:#fff}th,td{padding:8px;border-bottom:1px solid #dfe3e8;text-align:left}code{overflow-wrap:anywhere}</style></head><body><h1>' + escapeHtml(options.title || 'PhotoStudio 批量任务报告') + '</h1><p>任务 ' + report.summary.total + ' · 成功 ' + report.summary.counts.succeeded + ' · 失败 ' + report.summary.counts.failed + ' · 回滚 ' + report.summary.counts.rolled_back + '</p><table><thead><tr><th>任务</th><th>状态</th><th>进度</th><th>错误</th><th>输出哈希</th></tr></thead><tbody>' + rows + '</tbody></table><script type="application/json" id="photostudio-task-report">' + safeJsonForHtml(report) + '</script></body></html>';
    }
  }

  function buildTaskReportHtml(store, options) {
    return store instanceof ObservableTaskStore ? store.exportReportHtml(options) : new ObservableTaskStore().exportReportHtml(options);
  }

  return {
    VERSION,
    EVIDENCE_SCHEMA,
    TASK_SCHEMA,
    PERMISSION_MODES,
    SAFE_ACTIONS: Array.from(SAFE_ACTIONS),
    RISKY_ACTIONS: Array.from(RISKY_ACTIONS),
    TASK_STATES: TASK_STATES.slice(),
    sha256,
    sha256Pure,
    canonicalize,
    hashCanonical,
    hashArtifact,
    analyzeRgba,
    diffRgba,
    makeDiffHeatmap,
    sanitizeMetadata,
    privacyPreview,
    metadataHasValue,
    metadataRiskSummary,
    OriginalByteGuard,
    planOutputPath,
    createEvidenceBundle,
    verifyEvidenceBundle,
    exportEvidenceJson,
    exportEvidenceHtml,
    PermissionManager,
    ToolCatalog,
    ObservableTaskStore,
    buildTaskReportHtml
  };
});
