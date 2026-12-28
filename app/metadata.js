/* PhotoStudio — XMP/IPTC metadata and Lightroom/Capture One handoff.
 *
 * The writer updates only the fields PhotoStudio owns. Existing XMP properties
 * outside that set are kept verbatim, including their order and formatting.
 */
'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const XMP_HEADER = Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PNG_TEXT_BYTES = 1024 * 1024;

const EMPTY_METADATA = Object.freeze({
  title: '',
  description: '',
  creator: [],
  keywords: [],
  rating: null,
  label: '',
  source: '',
  headline: '',
  copyright: '',
  instructions: '',
  location: '',
  city: '',
  country: '',
  dateCreated: '',
  transmissionReference: ''
});

const NAMESPACES = Object.freeze({
  x: 'adobe:ns:meta/',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  xmp: 'http://ns.adobe.com/xap/1.0/',
  dc: 'http://purl.org/dc/elements/1.1/',
  photoshop: 'http://ns.adobe.com/photoshop/1.0/',
  Iptc4xmpCore: 'http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/'
});

function escapeXml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(value) {
  return String(value == null ? '' : value)
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function stripTags(value) {
  return unescapeXml(String(value || '').replace(/<[^>]+>/g, '')).trim();
}

function normalizeMetadata(value) {
  const input = value && typeof value === 'object' ? value : {};
  const keywords = Array.isArray(input.keywords)
    ? input.keywords
    : typeof input.keywords === 'string'
      ? input.keywords.split(/[,，\n]/)
      : [];
  const creator = Array.isArray(input.creator)
    ? input.creator
    : typeof input.creator === 'string' && input.creator
      ? [input.creator]
      : [];
  const ratingNumber = input.rating == null || input.rating === '' ? null : Number(input.rating);
  const rating = Number.isFinite(ratingNumber) && ratingNumber >= 0 && ratingNumber <= 5
    ? Math.round(ratingNumber)
    : null;
  const out = {};
  for (const key of Object.keys(EMPTY_METADATA)) {
    if (key === 'creator') out[key] = creator.map((item) => String(item).trim()).filter(Boolean);
    else if (key === 'keywords') out[key] = keywords.map((item) => String(item).trim()).filter(Boolean);
    else if (key === 'rating') out[key] = rating;
    else out[key] = input[key] == null ? '' : String(input[key]);
  }
  return out;
}

function emptyMetadata() {
  return normalizeMetadata({});
}

function readAttribute(xml, localName) {
  const escaped = localName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp('(?:^|\\s)(?:[A-Za-z0-9_]+:)?' + escaped + '\\s*=\\s*(["\'])([\\s\\S]*?)\\1', 'm');
  const match = pattern.exec(xml);
  return match ? unescapeXml(match[2]) : '';
}

function extractElement(xml, qname) {
  const escaped = qname.replace(':', '\\:');
  const pattern = new RegExp('<' + escaped + '\\b[^>]*>([\\s\\S]*?)<\\/' + escaped + '>', 'i');
  const match = pattern.exec(xml);
  return match ? match[1] : '';
}

function extractListItems(innerXml) {
  const items = [];
  const pattern = /<rdf:li\b[^>]*>([\s\S]*?)<\/rdf:li>/gi;
  let match;
  while ((match = pattern.exec(innerXml)) !== null) {
    const value = stripTags(match[1]);
    if (value) items.push(value);
  }
  return items;
}

function parseXmp(xml) {
  const text = String(xml == null ? '' : xml);
  const metadata = emptyMetadata();
  const descriptionMatches = text.match(/<rdf:Description\b[^>]*\/?>[\s\S]*?<\/rdf:Description>|<rdf:Description\b[^>]*\/>/gi) || [];
  const descriptions = descriptionMatches.join('\n');
  const all = descriptions || text;

  const rating = Number(readAttribute(all, 'Rating'));
  if (Number.isFinite(rating)) metadata.rating = Math.max(0, Math.min(5, Math.round(rating)));
  metadata.label = readAttribute(all, 'Label');
  metadata.source = readAttribute(all, 'Source') || stripTags(extractElement(text, 'photoshop:Source')) || stripTags(extractElement(text, 'dc:source'));
  metadata.headline = readAttribute(all, 'Headline') || stripTags(extractElement(text, 'photoshop:Headline'));
  metadata.instructions = readAttribute(all, 'Instructions') || stripTags(extractElement(text, 'photoshop:Instructions'));
  metadata.location = readAttribute(all, 'Location') || stripTags(extractElement(text, 'Iptc4xmpCore:Location'));
  metadata.city = readAttribute(all, 'City') || stripTags(extractElement(text, 'photoshop:City'));
  metadata.country = readAttribute(all, 'Country') || stripTags(extractElement(text, 'photoshop:Country'));
  metadata.dateCreated = readAttribute(all, 'DateCreated') || stripTags(extractElement(text, 'photoshop:DateCreated'));
  metadata.transmissionReference = readAttribute(all, 'TransmissionReference')
    || stripTags(extractElement(text, 'photoshop:TransmissionReference'));

  const title = extractListItems(extractElement(text, 'dc:title'));
  metadata.title = title[0] || readAttribute(all, 'title');
  const description = extractListItems(extractElement(text, 'dc:description'));
  metadata.description = description[0] || readAttribute(all, 'description');
  metadata.creator = extractListItems(extractElement(text, 'dc:creator'));
  metadata.keywords = extractListItems(extractElement(text, 'dc:subject'));
  const rights = extractListItems(extractElement(text, 'dc:rights'));
  metadata.copyright = rights[0] || readAttribute(all, 'rights');

  return {
    ...metadata,
    rawXmp: text,
    unknownPreserved: true
  };
}

function skeletonXmp(descriptionInner = '', descriptionAttrs = '') {
  return '<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
    + '<x:xmpmeta xmlns:x="' + NAMESPACES.x + '">\n'
    + ' <rdf:RDF xmlns:rdf="' + NAMESPACES.rdf + '">\n'
    + '  <rdf:Description rdf:about=""'
    + ' xmlns:xmp="' + NAMESPACES.xmp + '"'
    + ' xmlns:dc="' + NAMESPACES.dc + '"'
    + ' xmlns:photoshop="' + NAMESPACES.photoshop + '"'
    + ' xmlns:Iptc4xmpCore="' + NAMESPACES.Iptc4xmpCore + '"'
    + descriptionAttrs + '>'
    + descriptionInner
    + '</rdf:Description>\n'
    + ' </rdf:RDF>\n'
    + '</x:xmpmeta>\n'
    + '<?xpacket end="w"?>';
}

function ensureDescription(xml) {
  let out = String(xml || '').trim();
  if (!out || !/<rdf:Description\b/i.test(out)) {
    return skeletonXmp();
  }
  const selfClosing = /<rdf:Description\b([^>]*?)\/\s*>/i.exec(out);
  if (selfClosing) {
    out = out.slice(0, selfClosing.index)
      + '<rdf:Description' + selfClosing[1] + '></rdf:Description>'
      + out.slice(selfClosing.index + selfClosing[0].length);
  }
  const open = /<rdf:Description\b[^>]*>/i.exec(out);
  if (!open) return skeletonXmp();
  let tag = open[0];
  const additions = [];
  for (const [prefix, uri] of Object.entries(NAMESPACES)) {
    if (prefix === 'x' || prefix === 'rdf') continue;
    if (!new RegExp('\\bxmlns:' + prefix + '\\s*=', 'i').test(tag)) {
      additions.push(' xmlns:' + prefix + '="' + uri + '"');
    }
  }
  if (additions.length) {
    tag = tag.replace(/>$/, additions.join('') + '>');
    out = out.slice(0, open.index) + tag + out.slice(open.index + open[0].length);
  }
  return out;
}

function setDescriptionAttribute(xml, qname, value) {
  const open = /<rdf:Description\b[^>]*>/i.exec(xml);
  if (!open) return xml;
  const oldTag = open[0];
  let newTag = oldTag;
  const escapedName = qname.replace(':', '\\:');
  const pattern = new RegExp('(\\s+' + escapedName + '\\s*=\\s*)(["\'])[\\s\\S]*?\\2', 'i');
  if (value == null || value === '') {
    newTag = newTag.replace(pattern, '');
  } else if (pattern.test(newTag)) {
    newTag = newTag.replace(pattern, '$1"' + escapeXml(value) + '"');
  } else {
    newTag = newTag.replace(/\s*\/?>$/, ' ' + qname + '="' + escapeXml(value) + '">');
  }
  return xml.slice(0, open.index) + newTag + xml.slice(open.index + oldTag.length);
}

function replaceOrInsertElement(xml, qname, innerXml) {
  const escaped = qname.replace(':', '\\:');
  const pattern = new RegExp('<' + escaped + '\\b[^>]*>[\\s\\S]*?<\\/' + escaped + '>', 'i');
  if (pattern.test(xml)) return xml.replace(pattern, '<' + qname + '>' + innerXml + '</' + qname + '>');
  const close = /<\/rdf:Description>/i.exec(xml);
  if (!close) return xml;
  return xml.slice(0, close.index) + '<' + qname + '>' + innerXml + '</' + qname + '>' + xml.slice(close.index);
}

function altElement(qname, value) {
  return '<' + qname + '><rdf:Alt><rdf:li xml:lang="x-default">' + escapeXml(value) + '</rdf:li></rdf:Alt></' + qname + '>';
}

function listElement(qname, kind, values) {
  const items = (Array.isArray(values) ? values : []).map((value) => '<rdf:li>' + escapeXml(value) + '</rdf:li>').join('');
  return '<' + qname + '><rdf:' + kind + '>' + items + '</rdf:' + kind + '></' + qname + '>';
}

function serializeXmp(value, existingXml) {
  const metadata = normalizeMetadata(value);
  let xml = ensureDescription(existingXml);
  xml = setDescriptionAttribute(xml, 'xmp:Rating', metadata.rating == null ? '' : String(metadata.rating));
  xml = setDescriptionAttribute(xml, 'xmp:Label', metadata.label);
  xml = setDescriptionAttribute(xml, 'photoshop:Source', metadata.source);
  xml = setDescriptionAttribute(xml, 'photoshop:Headline', metadata.headline);
  xml = setDescriptionAttribute(xml, 'photoshop:Instructions', metadata.instructions);
  xml = setDescriptionAttribute(xml, 'Iptc4xmpCore:Location', metadata.location);
  xml = setDescriptionAttribute(xml, 'photoshop:City', metadata.city);
  xml = setDescriptionAttribute(xml, 'photoshop:Country', metadata.country);
  xml = setDescriptionAttribute(xml, 'photoshop:DateCreated', metadata.dateCreated);
  xml = setDescriptionAttribute(xml, 'photoshop:TransmissionReference', metadata.transmissionReference);

  xml = replaceOrInsertElement(xml, 'dc:title', '<rdf:Alt><rdf:li xml:lang="x-default">' + escapeXml(metadata.title) + '</rdf:li></rdf:Alt>');
  xml = replaceOrInsertElement(xml, 'dc:description', '<rdf:Alt><rdf:li xml:lang="x-default">' + escapeXml(metadata.description) + '</rdf:li></rdf:Alt>');
  xml = replaceOrInsertElement(xml, 'dc:creator', '<rdf:Seq>' + metadata.creator.map((item) => '<rdf:li>' + escapeXml(item) + '</rdf:li>').join('') + '</rdf:Seq>');
  xml = replaceOrInsertElement(xml, 'dc:subject', '<rdf:Bag>' + metadata.keywords.map((item) => '<rdf:li>' + escapeXml(item) + '</rdf:li>').join('') + '</rdf:Bag>');
  xml = replaceOrInsertElement(xml, 'dc:rights', '<rdf:Alt><rdf:li xml:lang="x-default">' + escapeXml(metadata.copyright) + '</rdf:li></rdf:Alt>');
  return xml;
}

function sidecarPathFor(imagePath) {
  const parsed = path.parse(path.resolve(imagePath));
  return path.join(parsed.dir, parsed.name + '.xmp');
}

function extractJpegXmp(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  const headerIndex = buffer.indexOf(XMP_HEADER);
  if (headerIndex < 4) return null;
  const lengthIndex = headerIndex - 2;
  const markerIndex = headerIndex - 4;
  if (buffer[markerIndex] !== 0xff || buffer[markerIndex + 1] !== 0xe1) return null;
  const length = buffer.readUInt16BE(lengthIndex);
  const end = markerIndex + 2 + length;
  if (!Number.isFinite(length) || length < 2 || end > buffer.length) return null;
  return buffer.subarray(headerIndex + XMP_HEADER.length, end).toString('utf8');
}

function extractPngXmp(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) return null;
    if (type === 'iTXt') {
      const data = buffer.subarray(dataStart, dataEnd);
      const zero = data.indexOf(0);
      if (zero > 0 && data.toString('latin1', 0, zero) === 'XML:com.adobe.xmp') {
        let cursor = zero + 1;
        const compressionFlag = data[cursor++];
        cursor++;
        const languageEnd = data.indexOf(0, cursor);
        if (languageEnd < 0) return null;
        cursor = languageEnd + 1;
        const translatedEnd = data.indexOf(0, cursor);
        if (translatedEnd < 0) return null;
        cursor = translatedEnd + 1;
        const payload = data.subarray(cursor);
        if (compressionFlag === 1) return zlib.inflateSync(payload).toString('utf8');
        return payload.toString('utf8');
      }
    }
    offset = dataEnd + 4;
    if (type === 'IEND') break;
  }
  return null;
}

function extractEmbeddedXmp(buffer) {
  return extractJpegXmp(buffer) || extractPngXmp(buffer);
}

function emptyPrivacyFlags(format) {
  return {
    format: format || 'unknown',
    metadata_present: false,
    exif_present: false,
    gps_present: false,
    xmp_present: false,
    iptc_present: false,
    comment_present: false,
    png_text_present: false
  };
}

function tiffHasGps(tiff) {
  if (!Buffer.isBuffer(tiff) || tiff.length < 8) return false;
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  const big = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!little && !big) return false;
  const readU16 = (offset) => little ? tiff.readUInt16LE(offset) : tiff.readUInt16BE(offset);
  const readU32 = (offset) => little ? tiff.readUInt32LE(offset) : tiff.readUInt32BE(offset);
  if (readU16(2) !== 42) return false;
  const rootOffset = readU32(4);
  const seen = new Set();
  function visit(ifdOffset, depth) {
    if (depth > 4 || seen.has(ifdOffset) || ifdOffset < 8 || ifdOffset + 2 > tiff.length) return false;
    seen.add(ifdOffset);
    const declared = readU16(ifdOffset);
    const available = Math.floor((tiff.length - ifdOffset - 2) / 12);
    const count = Math.min(declared, available);
    for (let index = 0; index < count; index++) {
      const entry = ifdOffset + 2 + index * 12;
      const tag = readU16(entry);
      if (tag === 0x8825) return true;
      const type = readU16(entry + 2);
      const valueCount = readU32(entry + 4);
      if (tag === 0x8769 && valueCount > 0 && (type === 4 || type === 13)) {
        if (visit(readU32(entry + 8), depth + 1)) return true;
      }
    }
    return false;
  }
  return visit(rootOffset, 0);
}

function xmpHasIptc(xml) {
  const text = String(xml || '');
  return /<\/?(?:Iptc4xmpCore|Iptc4xmpExt|iptc):[A-Za-z]/i.test(text)
    || /\s(?:Iptc4xmpCore|Iptc4xmpExt|iptc):[A-Za-z0-9_.-]+\s*=/i.test(text);
}

function hasIptcResource(payload) {
  if (!Buffer.isBuffer(payload)) return false;
  let cursor = payload.indexOf('8BIM');
  while (cursor >= 0 && cursor + 12 <= payload.length) {
    const resourceId = payload.readUInt16BE(cursor + 4);
    if (resourceId === 0x0404) return true;
    const nameLength = payload[cursor + 6];
    let sizeOffset = cursor + 7 + nameLength;
    if ((1 + nameLength) % 2) sizeOffset += 1;
    if (sizeOffset + 4 > payload.length) return false;
    const size = payload.readUInt32BE(sizeOffset);
    const next = sizeOffset + 4 + size + (size % 2);
    if (next <= cursor) return false;
    cursor = payload.indexOf('8BIM', next);
  }
  return false;
}

function scanJpegPrivacy(buffer) {
  const flags = emptyPrivacyFlags('jpeg');
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return flags;
  let offset = 2;
  while (offset + 1 < buffer.length) {
    if (buffer[offset] !== 0xff) break;
    while (offset < buffer.length && buffer[offset] === 0xff) offset++;
    if (offset >= buffer.length) break;
    const marker = buffer[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > buffer.length) break;
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > buffer.length) break;
    const payload = buffer.subarray(offset + 2, offset + length);
    if (marker === 0xe1) {
      if (payload.subarray(0, 6).toString('latin1') === 'Exif\0\0') {
        flags.exif_present = true;
        if (tiffHasGps(payload.subarray(6))) flags.gps_present = true;
      } else if (payload.subarray(0, XMP_HEADER.length).equals(XMP_HEADER)) {
        flags.xmp_present = true;
        if (xmpHasIptc(payload.subarray(XMP_HEADER.length).toString('utf8'))) flags.iptc_present = true;
      } else if (payload.subarray(0, 35).toString('latin1') === 'http://ns.adobe.com/xmp/extension/\0') {
        flags.xmp_present = true;
      }
    } else if (marker === 0xed) {
      if (hasIptcResource(payload)) flags.iptc_present = true;
    } else if (marker === 0xfe) {
      flags.comment_present = true;
    }
    offset += length;
  }
  flags.metadata_present = Boolean(flags.exif_present || flags.gps_present || flags.xmp_present
    || flags.iptc_present || flags.comment_present);
  return flags;
}

function readPngTextChunk(type, data) {
  if (type === 'tEXt') {
    const zero = data.indexOf(0);
    if (zero < 0) return { keyword: '', text: null };
    return {
      keyword: data.toString('latin1', 0, zero),
      text: data.subarray(zero + 1, zero + 1 + MAX_PNG_TEXT_BYTES).toString('utf8')
    };
  }
  if (type === 'zTXt') {
    const zero = data.indexOf(0);
    if (zero < 0 || zero + 2 > data.length) return { keyword: '', text: null };
    const keyword = data.toString('latin1', 0, zero);
    try {
      return { keyword, text: zlib.inflateSync(data.subarray(zero + 2), { maxOutputLength: MAX_PNG_TEXT_BYTES }).toString('utf8') };
    } catch (_) {
      return { keyword, text: null };
    }
  }
  if (type === 'iTXt') {
    const zero = data.indexOf(0);
    if (zero < 0 || zero + 3 > data.length) return { keyword: '', text: null };
    const keyword = data.toString('latin1', 0, zero);
    const compressionFlag = data[zero + 1];
    let cursor = zero + 3;
    const languageEnd = data.indexOf(0, cursor);
    if (languageEnd < 0) return { keyword, text: null };
    cursor = languageEnd + 1;
    const translatedEnd = data.indexOf(0, cursor);
    if (translatedEnd < 0) return { keyword, text: null };
    const payload = data.subarray(translatedEnd + 1);
    try {
      const text = compressionFlag === 1
        ? zlib.inflateSync(payload, { maxOutputLength: MAX_PNG_TEXT_BYTES }).toString('utf8')
        : payload.subarray(0, MAX_PNG_TEXT_BYTES).toString('utf8');
      return { keyword, text };
    } catch (_) {
      return { keyword, text: null };
    }
  }
  return { keyword: '', text: null };
}

function scanPngPrivacy(buffer) {
  const flags = emptyPrivacyFlags('png');
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return flags;
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) break;
    const data = buffer.subarray(dataStart, dataEnd);
    if (type === 'eXIf') {
      flags.exif_present = true;
      const tiff = data.subarray(0, 6).toString('latin1') === 'Exif\0\0' ? data.subarray(6) : data;
      if (tiffHasGps(tiff)) flags.gps_present = true;
    } else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      flags.png_text_present = true;
      const parsed = readPngTextChunk(type, data);
      const keyword = String(parsed.keyword || '').toLowerCase();
      if (keyword === 'comment') flags.comment_present = true;
      if (keyword === 'raw profile type exif') flags.exif_present = true;
      if (keyword === 'raw profile type iptc') flags.iptc_present = true;
      if (keyword === 'xml:com.adobe.xmp') {
        flags.xmp_present = true;
        if (xmpHasIptc(parsed.text)) flags.iptc_present = true;
      }
    }
    offset = dataEnd + 4;
    if (type === 'IEND') break;
  }
  flags.metadata_present = Boolean(flags.exif_present || flags.gps_present || flags.xmp_present
    || flags.iptc_present || flags.comment_present || flags.png_text_present);
  return flags;
}

function scanPrivacyMetadata(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xd8) return scanJpegPrivacy(buffer);
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return scanPngPrivacy(buffer);
  return emptyPrivacyFlags();
}

async function readMetadata(imagePath, options = {}) {
  const abs = path.resolve(String(imagePath || ''));
  const sidecar = options.sidecarPath ? path.resolve(String(options.sidecarPath)) : sidecarPathFor(abs);
  let imageBuffer = null;
  let imageReadError = null;
  try {
    imageBuffer = await fsp.readFile(abs);
  } catch (err) {
    imageReadError = err;
  }
  const privacyFlags = imageBuffer ? scanPrivacyMetadata(imageBuffer) : emptyPrivacyFlags();
  if (!options.embeddedOnly) {
    try {
      const xml = await fsp.readFile(sidecar, 'utf8');
      return {
        ok: true,
        imagePath: abs,
        sidecarPath: sidecar,
        source: 'sidecar',
        metadata: parseXmp(xml),
        rawXmp: xml,
        privacy_flags: privacyFlags
      };
    } catch (err) {
      if (err && err.code !== 'ENOENT') throw new Error('无法读取 XMP sidecar：' + sidecar + ' — ' + err.message);
    }
  }
  if (imageReadError && imageReadError.code !== 'ENOENT') {
    throw new Error('无法读取图片内嵌 XMP：' + abs + ' — ' + imageReadError.message);
  }
  try {
    const xml = imageBuffer ? extractEmbeddedXmp(imageBuffer) : null;
    if (xml) {
      return {
        ok: true,
        imagePath: abs,
        sidecarPath: sidecar,
        source: 'embedded',
        metadata: parseXmp(xml),
        rawXmp: xml,
        privacy_flags: privacyFlags
      };
    }
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw new Error('无法解析图片内嵌 XMP：' + abs + ' — ' + err.message);
  }
  return {
    ok: true,
    imagePath: abs,
    sidecarPath: sidecar,
    source: 'none',
    metadata: emptyMetadata(),
    rawXmp: '',
    privacy_flags: privacyFlags
  };
}

async function atomicWrite(target, data) {
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const temporary = target + '.tmp-' + process.pid + '-' + crypto.randomBytes(5).toString('hex');
  try {
    await fsp.writeFile(temporary, data);
    try {
      await fsp.rename(temporary, target);
    } catch (err) {
      if (!['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(err && err.code)) throw err;
      await fsp.rm(target, { force: true });
      await fsp.rename(temporary, target);
    }
  } catch (err) {
    await fsp.rm(temporary, { force: true }).catch(() => {});
    throw err;
  }
}

async function writeSidecar(imagePath, metadata, options = {}) {
  const abs = path.resolve(String(imagePath || ''));
  const target = options.sidecarPath ? path.resolve(String(options.sidecarPath)) : sidecarPathFor(abs);
  let existing = '';
  try {
    existing = await fsp.readFile(target, 'utf8');
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw new Error('无法读取现有 XMP sidecar：' + target + ' — ' + err.message);
  }
  if (!existing && options.preserveEmbedded !== false) {
    try { existing = extractEmbeddedXmp(await fsp.readFile(abs)) || ''; } catch (_) { /* optional */ }
  }
  const xml = serializeXmp(metadata, existing);
  await atomicWrite(target, xml);
  const buffer = Buffer.from(xml, 'utf8');
  return {
    ok: true,
    imagePath: abs,
    path: target,
    bytes: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    preservedExistingFields: Boolean(existing),
    metadata: parseXmp(xml)
  };
}

async function writeEmbeddedJpeg(imagePath, metadata, options = {}) {
  const abs = path.resolve(String(imagePath || ''));
  const original = await fsp.readFile(abs);
  if (original.length < 4 || original[0] !== 0xff || original[1] !== 0xd8) throw new Error('不是 JPEG 文件：' + abs);
  const existing = extractJpegXmp(original) || '';
  const xml = serializeXmp(metadata, existing);
  const xmlBuffer = Buffer.from(xml, 'utf8');
  if (xmlBuffer.length + XMP_HEADER.length + 2 > 65535) throw new Error('XMP 数据过大，无法写入单个 JPEG APP1 段。');
  const payload = Buffer.concat([XMP_HEADER, xmlBuffer]);
  const segment = Buffer.alloc(payload.length + 4);
  segment[0] = 0xff;
  segment[1] = 0xe1;
  segment.writeUInt16BE(payload.length + 2, 2);
  payload.copy(segment, 4);

  const headerIndex = original.indexOf(XMP_HEADER);
  let output;
  if (headerIndex >= 4 && original[headerIndex - 4] === 0xff && original[headerIndex - 3] === 0xe1) {
    const markerIndex = headerIndex - 4;
    const length = original.readUInt16BE(headerIndex - 2);
    const end = markerIndex + 2 + length;
    if (end <= original.length) output = Buffer.concat([original.subarray(0, markerIndex), segment, original.subarray(end)]);
    else throw new Error('JPEG 现有 XMP APP1 段长度异常。');
  } else {
    let insertAt = 2;
    if (original.length >= 6 && original[2] === 0xff && original[3] === 0xe0) {
      const app0Length = original.readUInt16BE(4);
      if (app0Length >= 2 && 4 + app0Length <= original.length) insertAt = 4 + app0Length;
    }
    output = Buffer.concat([original.subarray(0, insertAt), segment, original.subarray(insertAt)]);
  }

  const target = options.output ? path.resolve(String(options.output)) : abs;
  if (!options.overwrite && target === abs) throw new Error('写回 JPEG 需要 overwrite=true 或指定新 output。');
  if (!options.overwrite && fs.existsSync(target)) throw new Error('输出文件已存在：' + target);
  await atomicWrite(target, output);
  return {
    ok: true,
    input: abs,
    path: target,
    bytes: output.length,
    sha256: crypto.createHash('sha256').update(output).digest('hex'),
    embeddedXmp: true,
    originalUntouched: target !== abs
  };
}

async function writeMetadata(imagePath, metadata, options = {}) {
  if (options.embed === true || options.embedJpeg === true) {
    const ext = path.extname(String(imagePath || '')).toLowerCase();
    if (ext !== '.jpg' && ext !== '.jpeg') {
      throw new Error('当前只支持把 XMP 内嵌到 JPEG；PNG 或其他格式请使用 sidecar（embed:false）。');
    }
    return writeEmbeddedJpeg(imagePath, metadata, options);
  }
  return writeSidecar(imagePath, metadata, options);
}

function stripJpegMetadata(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    throw new Error('不是有效的 JPEG 文件。');
  }
  const chunks = [buffer.subarray(0, 2)];
  const stripped = [];
  let offset = 2;
  while (offset < buffer.length) {
    const markerStart = offset;
    if (buffer[offset] !== 0xff) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    while (offset < buffer.length && buffer[offset] === 0xff) offset++;
    if (offset >= buffer.length) {
      chunks.push(buffer.subarray(markerStart));
      break;
    }
    const marker = buffer[offset++];
    if (marker === 0xd9) {
      chunks.push(buffer.subarray(markerStart));
      break;
    }
    if (marker === 0xda) {
      chunks.push(buffer.subarray(markerStart));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(buffer.subarray(markerStart, offset));
      continue;
    }
    if (offset + 2 > buffer.length) throw new Error('JPEG 段长度缺失。');
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > buffer.length) throw new Error('JPEG 段长度异常。');
    const end = offset + length;
    const segment = buffer.subarray(markerStart, end);
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const isComment = marker === 0xfe;
    const isIcc = marker === 0xe2 && segment.subarray(4, 16).toString('latin1') === 'ICC_PROFILE\0';
    const keep = !isComment && (!isApp || marker === 0xe0 || marker === 0xee || isIcc);
    if (keep) chunks.push(segment);
    else stripped.push(isComment ? 'COM' : 'APP' + (marker - 0xe0));
    offset = end;
  }
  return { buffer: Buffer.concat(chunks), stripped: Array.from(new Set(stripped)) };
}

function stripPngMetadata(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('不是有效的 PNG 文件。');
  }
  const chunks = [buffer.subarray(0, 8)];
  const stripped = [];
  const metadataChunks = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > buffer.length) throw new Error('PNG 数据块长度异常。');
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    if (metadataChunks.has(type)) stripped.push(type);
    else chunks.push(buffer.subarray(offset, end));
    offset = end;
    if (type === 'IEND') break;
  }
  if (offset < buffer.length) chunks.push(buffer.subarray(offset));
  return { buffer: Buffer.concat(chunks), stripped: Array.from(new Set(stripped)) };
}

async function stripMetadata(imagePath, options = {}) {
  const input = path.resolve(String(imagePath || ''));
  const ext = path.extname(input).toLowerCase();
  if (!['.jpg', '.jpeg', '.png'].includes(ext)) {
    throw new Error('隐私元数据剥离当前支持 JPEG 与 PNG；其他格式请先转存为 JPEG/PNG。');
  }
  const original = await fsp.readFile(input);
  const result = ext === '.png' ? stripPngMetadata(original) : stripJpegMetadata(original);
  const parsed = path.parse(input);
  const target = options.output
    ? path.resolve(String(options.output))
    : path.join(parsed.dir, parsed.name + '-privacy' + parsed.ext);
  if (target === input && !options.overwrite) throw new Error('剥离元数据写回原文件需要 overwrite=true；建议输出到新文件。');
  if (target !== input && !options.overwrite && fs.existsSync(target)) throw new Error('输出文件已存在：' + target);
  await atomicWrite(target, result.buffer);
  return {
    ok: true,
    input,
    path: target,
    format: ext === '.png' ? 'png' : 'jpeg',
    bytes: result.buffer.length,
    originalBytes: original.length,
    sha256: crypto.createHash('sha256').update(result.buffer).digest('hex'),
    originalUntouched: target !== input,
    stripped: result.stripped,
    sidecarRemoved: false,
    note: '只处理输出图片字节；原图及其旁路 .xmp 不会被修改或删除。'
  };
}

function csvCell(value) {
  const text = Array.isArray(value) ? value.join('; ') : value == null ? '' : String(value);
  return '"' + text.replace(/"/g, '""') + '"';
}

function manifestRows(items) {
  return (Array.isArray(items) ? items : []).map((item) => {
    const meta = normalizeMetadata(item && item.metadata ? item.metadata : item);
    const filePath = item && (item.filePath || item.path || item.file || item.imagePath) || '';
    return { file: String(filePath), ...meta };
  });
}

function toManifest(items, format = 'json') {
  const rows = manifestRows(items);
  const normalized = String(format || 'json').toLowerCase();
  if (normalized === 'json' || normalized === 'lightroom-json') {
    return JSON.stringify(rows, null, 2);
  }
  const captureOne = normalized === 'capture-one' || normalized === 'captureone' || normalized === 'csv';
  if (captureOne) {
    const columns = ['FileName', 'Rating', 'ColorLabel', 'Keywords', 'Caption', 'Title', 'Creator', 'Source', 'Copyright', 'DateCreated'];
    const lines = [columns.map(csvCell).join(',')];
    for (const row of rows) {
      lines.push([
        row.file,
        row.rating == null ? '' : row.rating,
        row.label,
        row.keywords,
        row.description,
        row.title,
        row.creator,
        row.source,
        row.copyright,
        row.dateCreated
      ].map(csvCell).join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }
  throw new Error('未知 manifest 格式：' + format + '（支持 json、lightroom-json、capture-one、csv）。');
}

async function writeManifest(filePath, items, format) {
  const target = path.resolve(String(filePath || ''));
  const inferred = format || (path.extname(target).toLowerCase() === '.csv' ? 'csv' : 'json');
  const content = toManifest(items, inferred);
  await atomicWrite(target, content);
  return { ok: true, path: target, format: inferred, items: Array.isArray(items) ? items.length : 0, bytes: Buffer.byteLength(content) };
}

module.exports = {
  NAMESPACES,
  XMP_HEADER,
  emptyMetadata,
  normalizeMetadata,
  parseXmp,
  serializeXmp,
  extractEmbeddedXmp,
  extractJpegXmp,
  extractPngXmp,
  scanPrivacyMetadata,
  sidecarPathFor,
  readMetadata,
  writeSidecar,
  writeEmbeddedJpeg,
  writeMetadata,
  stripMetadata,
  toManifest,
  writeManifest
};
