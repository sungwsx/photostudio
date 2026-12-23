'use strict';

/**
 * PhotoStudio 1.1.0 — local, offline OCR module for the Electron main process.
 *
 * Public API (CommonJS):
 *   const ocr = require('./ocr');
 *   const result = await ocr.recognizeImage(input, opts);
 *   await ocr.terminateOcr();
 *
 * recognizeImage(input, opts = {}) -> Promise<Result>
 *   input: Buffer (PNG or JPEG), Uint8Array, a base64 data URL string
 *          ("data:image/png;base64,..."), or (convenience) a local image path.
 *   opts.lang:           string | string[] — default 'chi_sim+eng'
 *   opts.minConfidence:  number 0..100 — lines below this confidence are dropped
 *                        from both lines[] and text (default 0 = keep everything)
 *   opts.timeoutMs:      number — whole-operation timeout (default 120000 ms)
 *
 *   Success: { ok: true, text, width, height, lines, confidence, totalLines,
 *              durationMs, lang }
 *   lines:   [{ text, bbox: { x, y, w, h }, confidence }]  (confidence 0..100,
 *             bbox in input-image pixels; sorted top-to-bottom then left-to-right)
 *   Failure: { ok: false, error, code }  (never throws for bad input / timeout)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const ASSETS_DIR = path.join(__dirname, 'assets', 'ocr');
const CACHE_DIR = path.join(os.tmpdir(), 'photostudio-ocr-cache');
const DEFAULT_LANG = 'chi_sim+eng';
const DEFAULT_TIMEOUT_MS = 120000;
const AVAILABLE_LANGS = ['chi_sim', 'eng'];
const CJK_CLASS = '\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff';

let tesseract = null;
let lastWorkerStderr = '';

/**
 * tesseract.js-core 7 bundles Tesseract 5.1, whose chi_sim traineddata asks
 * for the optional chi_sim_vert sublanguage. We only ship chi_sim + eng, so
 * Tesseract prints a garbled (use-after-free) warning to stderr while loading
 * languages — harmless, but noisy. Pipe the tesseract worker's stderr into
 * memory instead of the app console. The patched Worker class is captured by
 * tesseract.js at require time; worker_threads.Worker is restored immediately
 * afterwards so nothing else in the main process is affected.
 */
function patchWorkerStderr() {
  const wt = require('worker_threads');
  const OriginalWorker = wt.Worker;
  if (typeof OriginalWorker !== 'function') return null;

  class OcrWorker extends OriginalWorker {
    constructor(filename, options) {
      const isOcrWorker = typeof filename === 'string'
        && filename.includes('worker-script') && filename.includes('tesseract');
      if (!isOcrWorker) {
        super(filename, options);
        return;
      }
      super(filename, Object.assign({}, options || {}, { stderr: true }));
      if (this.stderr) {
        this.stderr.on('data', (chunk) => {
          lastWorkerStderr = (lastWorkerStderr + String(chunk)).slice(-4096);
        });
      }
    }
  }

  wt.Worker = OcrWorker;
  return () => { wt.Worker = OriginalWorker; };
}

/** Lazily require tesseract.js so loading this module is cheap. */
function getTesseract() {
  if (tesseract) return tesseract;
  let restoreWorker = null;
  try { restoreWorker = patchWorkerStderr(); } catch (_) { restoreWorker = null; }
  try {
    tesseract = require('tesseract.js');
  } finally {
    if (restoreWorker) restoreWorker();
  }
  return tesseract;
}

/* ------------------------------------------------------------------------- *
 * Worker singleton
 * ------------------------------------------------------------------------- */

let activeWorker = null;
let activeLang = null;
let initPromise = null;
let initLang = null;
let generation = 0;

/** Serialize recognize calls on the single worker. */
let queue = Promise.resolve();

function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.then(() => undefined, () => undefined);
  return run;
}

function resolveWorkerPath() {
  try {
    const entry = require.resolve('tesseract.js');
    const candidate = path.join(path.dirname(entry), 'worker-script', 'node', 'index.js');
    if (fs.existsSync(candidate)) return candidate;
  } catch (_) { /* fall through to tesseract.js default */ }
  return null;
}

let lastWorkerError = null;

function createWorkerInstance(lang) {
  const T = getTesseract();
  try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch (_) { /* cache is optional */ }

  const options = {
    langPath: ASSETS_DIR,       // local .traineddata.gz directory — never a URL
    cachePath: CACHE_DIR,        // os.tmpdir(), not node_modules
    gzip: true,
    logger: () => {},
    // tesseract.js v7 re-throws worker errors from the message handler when no
    // errorHandler is given; capture it instead so a failed job cannot crash main.
    errorHandler: (err) => { lastWorkerError = toMessage(err); },
  };

  // tesseract.js v7 defaults workerPath to node_modules/tesseract.js/... ; pass
  // it explicitly so resolution does not depend on cwd or Electron packaging.
  // (For Node, tesseract.js-core's getCore() ignores corePath and requires the
  // installed tesseract.js-core package directly, so no corePath is needed.)
  const workerPath = resolveWorkerPath();
  if (workerPath) options.workerPath = workerPath;

  return T.createWorker(lang, 1 /* OEM.LSTM_ONLY */, options);
}

/** Create (or return the cached) worker for lang. Calls are serialized. */
async function ensureWorker(lang) {
  if (activeWorker && activeLang === lang) return activeWorker;

  if (activeWorker || initPromise) await terminateOcr();

  const epoch = ++generation;
  initLang = lang;
  let p;
  p = createWorkerInstance(lang).then((worker) => {
    if (epoch !== generation) {
      try { worker.terminate(); } catch (_) { /* ignore */ }
      throw new Error('OCR worker was terminated during startup');
    }
    activeWorker = worker;
    activeLang = lang;
    if (initPromise === p) { initPromise = null; initLang = null; }
    return worker;
  }, (err) => {
    if (initPromise === p) { initPromise = null; initLang = null; }
    throw err;
  });
  initPromise = p;
  return p;
}

/**
 * Terminate the OCR worker and clear the singleton. Safe to call at any time,
 * including when no worker exists. The next recognizeImage() lazily creates a
 * fresh worker. Call this when the Electron app quits.
 * @returns {Promise<void>}
 */
async function terminateOcr() {
  generation += 1;
  const worker = activeWorker;
  activeWorker = null;
  activeLang = null;
  initPromise = null;
  initLang = null;
  if (worker) {
    try { await worker.terminate(); } catch (_) { /* already gone */ }
  }
}

/* ------------------------------------------------------------------------- *
 * Input handling / image size
 * ------------------------------------------------------------------------- */

function badImage(message) {
  const err = new Error(message);
  err.code = 'OCR_BAD_IMAGE';
  return err;
}

function decodeDataUrl(value) {
  const comma = value.indexOf(',');
  if (comma < 0) throw badImage('Invalid data URL: missing comma');
  const header = value.slice(0, comma);
  if (!/;base64(?:;|$)/i.test(header)) throw badImage('Invalid data URL: expected base64 payload');
  const b64 = value.slice(comma + 1).replace(/\s+/g, '');
  if (!b64) throw badImage('Invalid data URL: empty payload');
  return Buffer.from(b64, 'base64');
}

function decodeInput(input) {
  let buffer;
  if (Buffer.isBuffer(input)) {
    buffer = input;
  } else if (input instanceof Uint8Array) {
    buffer = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  } else if (typeof input === 'string') {
    const value = input.trim();
    if (!value) throw badImage('Empty image input');
    if (/^data:/i.test(value)) {
      buffer = decodeDataUrl(value);
    } else {
      // Convenience: allow a local file path as well as a data URL.
      try {
        buffer = fs.readFileSync(value);
      } catch (err) {
        throw badImage('Image input is neither a data URL nor a readable file: ' + (err && err.message ? err.message : String(err)));
      }
    }
  } else {
    throw badImage('Unsupported image input: expected a Buffer, Uint8Array, data URL string or file path');
  }

  if (!buffer || buffer.length === 0) throw badImage('Empty image input');
  const size = readImageSize(buffer);
  if (!size) throw badImage('Unsupported or invalid image: expected a PNG or JPEG buffer/data URL');
  return { buffer, width: size.width, height: size.height };
}

/** Read pixel dimensions from a PNG or JPEG header. Returns null if unknown. */
function readImageSize(buffer) {
  if (buffer.length >= 24
      && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
      && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height };
    return null;
  }

  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let i = 2;
    while (i + 3 < buffer.length) {
      if (buffer[i] !== 0xff) { i += 1; continue; }
      let marker = buffer[i + 1];
      while (marker === 0xff && i + 2 < buffer.length) { i += 1; marker = buffer[i + 1]; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      if (marker === 0xda || marker === 0xd9) break; // start of scan / end of image
      if (i + 4 > buffer.length) break;
      const length = buffer.readUInt16BE(i + 2);
      if (length < 2) break;
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        if (i + 9 > buffer.length) break;
        const height = buffer.readUInt16BE(i + 5);
        const width = buffer.readUInt16BE(i + 7);
        if (width > 0 && height > 0) return { width, height };
        return null;
      }
      i += 2 + length;
    }
  }
  return null;
}

/* ------------------------------------------------------------------------- *
 * Result shaping
 * ------------------------------------------------------------------------- */

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function roundConfidence(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(clamp(n, 0, 100) * 10) / 10;
}

/**
 * Tesseract (chi_sim) puts spaces between Chinese characters; collapse those
 * for readability while leaving Latin word spacing intact.
 */
function tidyText(value) {
  let text = String(value == null ? '' : value).replace(/\r/g, '').replace(/\u00a0/g, ' ');
  text = text.replace(/[ \t]+/g, ' ');
  text = text.replace(new RegExp('([' + CJK_CLASS + ']) +(?=[' + CJK_CLASS + '])', 'g'), '$1');
  text = text.replace(/ +([,.;:!?，。；：！？])/g, '$1');
  return text.trim();
}

/**
 * Sort lines top-to-bottom, left-to-right within a visual row. Lines whose
 * vertical overlap is at least half the shorter line's height share a row.
 */
function sortLines(lines) {
  if (lines.length < 2) return lines;
  const indexed = lines.map((line, index) => ({ line, index }));
  indexed.sort((a, b) => {
    const ay = a.line.bbox.y + a.line.bbox.h / 2;
    const by = b.line.bbox.y + b.line.bbox.h / 2;
    return ay - by || a.line.bbox.x - b.line.bbox.x || a.index - b.index;
  });

  const rows = [];
  for (const item of indexed) {
    const top = item.line.bbox.y;
    const bottom = top + item.line.bbox.h;
    const row = rows[rows.length - 1];
    if (row) {
      const overlap = Math.min(row.bottom, bottom) - Math.max(row.top, top);
      const shorter = Math.max(1, Math.min(row.bottom - row.top, bottom - top));
      if (overlap >= shorter * 0.5) {
        row.items.push(item);
        row.top = Math.min(row.top, top);
        row.bottom = Math.max(row.bottom, bottom);
        continue;
      }
    }
    rows.push({ top, bottom, items: [item] });
  }

  const out = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.line.bbox.x - b.line.bbox.x || a.index - b.index);
    for (const item of row.items) out.push(item.line);
  }
  return out;
}

function extractLines(data, width, height) {
  const lines = [];
  const blocks = Array.isArray(data && data.blocks) ? data.blocks : [];

  for (const block of blocks) {
    const paragraphs = block && Array.isArray(block.paragraphs) ? block.paragraphs : [];
    for (const paragraph of paragraphs) {
      const paraLines = paragraph && Array.isArray(paragraph.lines) ? paragraph.lines : [];
      for (const line of paraLines) {
        if (!line) continue;
        const text = tidyText(line.text);
        if (!text) continue;

        const b = line.bbox || {};
        const x0 = clamp(Math.round(Number(b.x0) || 0), 0, width);
        const y0 = clamp(Math.round(Number(b.y0) || 0), 0, height);
        const x1 = clamp(Math.round(Number(b.x1) || 0), x0, width);
        const y1 = clamp(Math.round(Number(b.y1) || 0), y0, height);

        lines.push({
          text,
          bbox: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
          confidence: roundConfidence(line.confidence),
        });
      }
    }
  }

  return sortLines(lines);
}

function toMessage(err) {
  if (err == null) return 'Unknown OCR error';
  if (typeof err === 'string') return err;
  if (err.message) return String(err.message);
  try { return String(err); } catch (_) { return 'Unknown OCR error'; }
}

function normalizeLang(lang) {
  if (lang == null) return DEFAULT_LANG;
  let value = Array.isArray(lang) ? lang.join('+') : lang;
  if (typeof value !== 'string') throw new Error('Invalid lang option: expected string or string[]');
  value = value.trim();
  if (!value) return DEFAULT_LANG;

  const tokens = value.split('+').map((s) => s.trim()).filter(Boolean);
  if (!tokens.length) throw new Error('Invalid lang option: no language names given');
  for (const token of tokens) {
    if (!/^[a-z0-9_]+$/i.test(token)) throw new Error('Invalid language name: ' + JSON.stringify(token));
    if (!AVAILABLE_LANGS.includes(token)) {
      throw new Error('Unsupported OCR language "' + token + '" (available: ' + AVAILABLE_LANGS.join(', ') + ')');
    }
    if (!fs.existsSync(path.join(ASSETS_DIR, token + '.traineddata.gz'))) {
      throw new Error('Missing local OCR language data: ' + token + '.traineddata.gz');
    }
  }
  return tokens.join('+');
}

function normalizeMinConfidence(value) {
  if (value == null) return 0;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error('Invalid minConfidence option: expected a number 0..100');
  return clamp(n, 0, 100);
}

function normalizeTimeout(value) {
  if (value == null) return DEFAULT_TIMEOUT_MS;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new Error('Invalid timeoutMs option: expected a positive number');
  return n;
}

/* ------------------------------------------------------------------------- *
 * Main entry point
 * ------------------------------------------------------------------------- */

async function recognizeImageInner(input, opts) {
  const startedAt = Date.now();
  const options = opts && typeof opts === 'object' ? opts : {};

  const lang = normalizeLang(options.lang);
  const minConfidence = normalizeMinConfidence(options.minConfidence);
  const timeoutMs = normalizeTimeout(options.timeoutMs);
  const { buffer, width, height } = decodeInput(input);

  let timer = null;
  const timeoutError = new Error('OCR timed out after ' + timeoutMs + ' ms');
  timeoutError.code = 'OCR_TIMEOUT';
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(timeoutError), timeoutMs);
  });

  lastWorkerError = null;
  lastWorkerStderr = '';

  try {
    const data = await Promise.race([runRecognition(buffer, lang), timeoutPromise]);
    const allLines = extractLines(data, width, height);
    const lines = minConfidence > 0
      ? allLines.filter((line) => line.confidence >= minConfidence)
      : allLines;
    const text = lines.map((line) => line.text).join('\n');
    const overall = Number(data && data.confidence);

    return {
      ok: true,
      text,
      width,
      height,
      lines,
      confidence: Number.isFinite(overall) ? roundConfidence(overall) : null,
      totalLines: allLines.length,
      durationMs: Date.now() - startedAt,
      lang,
    };
  } catch (err) {
    if (err && err.code === 'OCR_TIMEOUT') {
      // A stuck job would poison the worker: drop it so the next call starts clean.
      await terminateOcr().catch(() => {});
      return { ok: false, error: timeoutError.message, code: 'OCR_TIMEOUT' };
    }
    const message = toMessage(err) || lastWorkerError || 'OCR failed';
    await terminateOcr().catch(() => {});
    return {
      ok: false,
      error: message,
      code: err && err.code ? err.code : 'OCR_ERROR',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runRecognition(buffer, lang) {
  const worker = await ensureWorker(lang);
  // tesseract.js v7: the 3rd argument selects output formats. blocks is the
  // array of blocks -> paragraphs -> lines (each with bbox/text/confidence).
  const result = await worker.recognize(buffer, {}, { blocks: true, text: true });
  return result && result.data ? result.data : result;
}

/**
 * Recognize text in a PNG/JPEG image with the local Tesseract worker.
 *
 * @param {Buffer|Uint8Array|string} input Buffer, data URL, or local file path.
 * @param {{lang?: string|string[], minConfidence?: number, timeoutMs?: number}} [opts]
 * @returns {Promise<object>} { ok:true, text, width, height, lines, ... } or
 *                            { ok:false, error, code }
 */
function recognizeImage(input, opts) {
  return enqueue(async () => {
    try {
      return await recognizeImageInner(input, opts);
    } catch (err) {
      return { ok: false, error: toMessage(err), code: err && err.code ? err.code : 'OCR_ERROR' };
    }
  });
}

module.exports = {
  recognizeImage,
  terminateOcr,
  DEFAULT_LANG,
  DEFAULT_TIMEOUT_MS,
};
