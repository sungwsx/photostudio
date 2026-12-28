'use strict';

/*
 * PhotoStudio 轻量目录 / 最近文件（P2 · todyvp）
 *
 * Pure Node module (no Electron, no network): scans a folder of images into a
 * lightweight catalog (name, path, size, mtime, dimensions, kind) and keeps a
 * small persistent "recent files" list. Batch task queues are exposed by the
 * existing observable task tools (photo_task_list / photo_task_status).
 *
 *   const C = require('./catalog');
 *   const res = C.scanFolder('~/Pictures', { recursive: false, limit: 200 });
 *   const store = new C.RecentStore(filePath, 50);
 *   store.add('/abs/photo.jpg'); store.list();
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'];
const RAW_EXTENSIONS = ['.dng', '.cr2', '.cr3', '.arw', '.nef', '.rw2', '.raf', '.orf', '.pef', '.srw', '.3fr', '.iiq'];
const OTHER_EXTENSIONS = ['.psd', '.psb', '.pstudio'];

function kindForExt(ext) {
  ext = String(ext || '').toLowerCase();
  if (IMAGE_EXTENSIONS.includes(ext)) return 'image';
  if (RAW_EXTENSIONS.includes(ext)) return 'raw';
  if (OTHER_EXTENSIONS.includes(ext)) return 'other';
  return null;
}

/** Read image dimensions from a header buffer (PNG / JPEG / GIF / BMP / WebP / PSD). */
function imageDimensions(buf) {
  if (!buf || buf.length < 8) return null;
  // PNG: 8-byte signature + IHDR (width at 16, height at 20, big-endian)
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), format: 'png' };
  }
  // GIF: "GIF87a"/"GIF89a", little-endian at 6/8
  if (buf.length >= 10 && buf.slice(0, 3).toString('ascii') === 'GIF') {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), format: 'gif' };
  }
  // BMP: "BM", little-endian int32 at 18/22
  if (buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4d) {
    return { width: buf.readInt32LE(18), height: Math.abs(buf.readInt32LE(22)), format: 'bmp' };
  }
  // PSD: "8BPS" + version(2) + reserved(6) + channels(2) + height(4) + width(4), big-endian
  if (buf.length >= 26 && buf.slice(0, 4).toString('ascii') === '8BPS') {
    return { width: buf.readUInt32BE(18), height: buf.readUInt32BE(14), format: 'psd' };
  }
  // WebP: RIFF....WEBP + VP8 / VP8L / VP8X
  if (buf.length >= 30 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') {
    const chunk = buf.slice(12, 16).toString('ascii');
    if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3), format: 'webp' };
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, format: 'webp' };
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1, format: 'webp' };
    }
    return { width: null, height: null, format: 'webp' };
  }
  // JPEG: scan segments for SOF0/SOF1/SOF2 (0xFFC0..0xFFC3, 0xFFC5..0xFFC7, 0xFFC9..0xFFCB, 0xFFCD..0xFFCF)
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) { off++; continue; }
      const marker = buf[off + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
      const len = buf.readUInt16BE(off + 2);
      const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
      if (isSof && off + 9 < buf.length) {
        return { width: buf.readUInt16BE(off + 7), height: buf.readUInt16BE(off + 5), format: 'jpeg' };
      }
      if (marker === 0xda || marker === 0xd9) break; // SOS / EOI
      if (len < 2) break;
      off += 2 + len;
    }
    return { width: null, height: null, format: 'jpeg' };
  }
  return null;
}

function readHeader(filePath, bytes = 64 * 1024) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.slice(0, n);
  } finally {
    try { fs.closeSync(fd); } catch (_) { /* ignore */ }
  }
}

/**
 * Scan a folder for images (lightweight catalog; no thumbnails, no writes).
 * @param {string} dir absolute folder
 * @param {object} options { recursive?, limit?, include_raw?, include_other? }
 */
async function scanFolder(dir, options = {}) {
  const root = path.resolve(String(dir || ''));
  const limit = Math.max(1, Math.min(5000, Math.round(Number(options.limit) || 500)));
  const recursive = options.recursive === true;
  const includeRaw = options.include_raw === true;
  const includeOther = options.include_other === true;
  let stat;
  try { stat = await fsp.stat(root); } catch (_) { return { ok: false, error: '找不到目录：' + root }; }
  if (!stat.isDirectory()) return { ok: false, error: '不是目录：' + root };
  const items = [];
  let skipped = 0, totalBytes = 0, truncated = false;
  async function walk(current, depth) {
    let names;
    try { names = await fsp.readdir(current); } catch (_) { return; }
    names.sort();
    for (const name of names) {
      if (items.length >= limit) { truncated = true; return; }
      if (name.startsWith('.')) continue;
      const full = path.join(current, name);
      let st;
      try { st = await fsp.stat(full); } catch (_) { skipped++; continue; }
      if (st.isDirectory()) {
        if (recursive && depth < 2) await walk(full, depth + 1);
        continue;
      }
      if (!st.isFile()) { skipped++; continue; }
      const ext = path.extname(name).toLowerCase();
      const kind = kindForExt(ext);
      if (!kind || (kind === 'raw' && !includeRaw) || (kind === 'other' && !includeOther)) { skipped++; continue; }
      let dims = null;
      if (kind === 'image' || kind === 'other') {
        try { dims = imageDimensions(readHeader(full)); } catch (_) { dims = null; }
      }
      items.push({
        name,
        path: full,
        ext,
        kind,
        size: st.size,
        mtime: new Date(st.mtimeMs).toISOString(),
        width: dims && dims.width != null ? dims.width : null,
        height: dims && dims.height != null ? dims.height : null,
        format: dims && dims.format ? dims.format : (kind === 'raw' ? 'raw' : ext.replace('.', ''))
      });
      totalBytes += st.size;
      if (items.length >= limit) { truncated = true; return; }
    }
  }
  await walk(root, 0);
  return {
    ok: true,
    dir: root,
    count: items.length,
    truncated,
    total_bytes: totalBytes,
    skipped,
    items
  };
}

/** Small persistent recent-files list (newest first, deduped, bounded). */
class RecentStore {
  constructor(filePath, max = 50) {
    this.file = path.resolve(String(filePath || path.join(os.tmpdir(), 'photostudio-recent.json')));
    this.max = Math.max(1, Math.min(500, Math.round(Number(max) || 50)));
    this.items = [];
    this.load();
  }
  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.items) ? parsed.items : []);
      this.items = list.filter((x) => x && typeof x.path === 'string').slice(0, this.max);
    } catch (_) { this.items = []; }
    return this.items;
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp-' + process.pid + '-' + Date.now();
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, items: this.items }, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
      return true;
    } catch (_) { return false; }
  }
  add(filePath) {
    const abs = path.resolve(String(filePath || ''));
    if (!abs) return this.list();
    let st = null;
    try { st = fs.statSync(abs); } catch (_) { st = null; }
    const entry = {
      path: abs,
      name: path.basename(abs),
      size: st && st.isFile() ? st.size : null,
      exists: Boolean(st && st.isFile()),
      opened_at: new Date().toISOString()
    };
    this.items = [entry].concat(this.items.filter((x) => x.path !== abs)).slice(0, this.max);
    this.save();
    return this.list();
  }
  remove(filePath) {
    const abs = path.resolve(String(filePath || ''));
    this.items = this.items.filter((x) => x.path !== abs);
    this.save();
    return this.list();
  }
  clear() { this.items = []; this.save(); return []; }
  list(limit) {
    const n = Math.max(1, Math.min(this.max, Math.round(Number(limit) || this.max)));
    return this.items.slice(0, n);
  }
}

const CATALOG_TOOLS = [
  {
    name: 'photo_scan_catalog',
    title: '扫描图片目录',
    description: 'Lightweight local catalog: scan a folder for images (PNG/JPG/WebP/GIF/BMP, optional PSD/PSD/RAW) and return name, path, size, mtime, width, height, format and kind. Read-only; no thumbnails, no writes. Use recursive:true for up to 2 levels, limit to bound results.',
    inputSchema: {
      type: 'object',
      properties: {
        dir: { type: 'string', description: 'Absolute folder path.' },
        recursive: { type: 'boolean', description: 'Also scan subfolders (max depth 2).' },
        limit: { type: 'number', description: 'Max items (default 500, max 5000).' },
        include_raw: { type: 'boolean', description: 'Include RAW files (DNG/CR2/CR3/ARW/NEF/RW2/RAF…).' },
        include_other: { type: 'boolean', description: 'Include PSD/PSB/.pstudio files.' }
      },
      required: ['dir']
    }
  },
  {
    name: 'photo_recent_files',
    title: '最近文件',
    description: 'List, add or clear the lightweight recent-files list (newest first, deduped, max 50). Images opened with photo_open_image are recorded automatically.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'remove', 'clear'], description: 'Default list.' },
        path: { type: 'string', description: 'File path for add/remove.' },
        limit: { type: 'number', description: 'Max entries for list (default 50).' }
      }
    }
  }
];

module.exports = { IMAGE_EXTENSIONS, RAW_EXTENSIONS, OTHER_EXTENSIONS, CATALOG_TOOLS, kindForExt, imageDimensions, scanFolder, RecentStore };
