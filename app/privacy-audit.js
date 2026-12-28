'use strict';

/*
 * PhotoStudio 隐私体检（P1 · ta1z9l）
 *
 * Pure Node module: audits OCR text + image metadata (XMP sidecar / embedded)
 * for privacy risks, returns a risk list with severities and a safety score,
 * and renders a self-contained HTML report.
 *
 *   const P = require('./privacy-audit');
 *   const report = P.auditPrivacy({ ocrText, metadata, metadata_source, source });
 *   const html = P.renderPrivacyReportHtml(report);
 */

const SENSITIVE_PATTERNS = [
  { type: 'id_card', label: '身份证号', severity: 'high', re: /\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/, hint: '检测到疑似身份证号：用 photo_redact_sensitive 打码。' },
  { type: 'phone', label: '手机号', severity: 'high', re: /(?<!\d)1[3-9]\d{9}(?!\d)/, hint: '检测到手机号：用 photo_redact_sensitive 打码。' },
  { type: 'email', label: '邮箱', severity: 'medium', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, hint: '检测到邮箱地址：用 photo_redact_sensitive 打码。' },
  { type: 'bank_card', label: '银行卡/长数字', severity: 'high', re: /(?<!\d)(?:\d[ -]?){15,19}\d(?!\d)/, hint: '检测到疑似银行卡/长数字：用 photo_redact_sensitive 打码。' },
  { type: 'long_number', label: '长数字', severity: 'medium', re: /(?<!\d)\d{8,}(?!\d)/, hint: '检测到长数字（单号/账号等）：确认后用 photo_redact_sensitive 打码。' }
];

const SENSITIVE_KEYWORDS = [
  '身份证', '住址', '家庭住址', '手机号', '电话号码', '联系电话', '微信', 'QQ', '邮箱', '银行卡',
  '账号', '密码', '工资', '薪资', '合同', '内部', '机密', '保密', '未公开', '人事', '客户名单',
  '报价', '成本', '身份证号', '护照', '车牌', '社保', '病历', '诊断'
];
const WATERMARK_KEYWORDS = [
  '水印', '店铺', '淘宝', '天猫', '京东', '拼多多', '旺旺', '二维码', '扫码', '促销', '限时',
  '特价', '包邮', '热卖', '爆款', '旗舰店', '正品', '联系方式', '网址', '小红书', '抖音', '快手',
  '优惠', '折扣', '满减', '领券', '秒杀', '工厂直销', '一件代发', '批发', '客服', '订购', '热线'
];

const METADATA_RULES = [
  { key: 'location', type: 'gps_location', label: '地点（location）', severity: 'high', hint: '元数据含地点信息：发布前用 photo_strip_metadata 剥离。' },
  { key: 'city', type: 'gps_city', label: '城市（city）', severity: 'medium', hint: '元数据含城市信息：发布前剥离。' },
  { key: 'country', type: 'gps_country', label: '国家（country）', severity: 'low', hint: '元数据含国家信息：发布前剥离。' },
  { key: 'creator', type: 'author', label: '作者（creator）', severity: 'medium', hint: '元数据含作者/署名：确认是否可公开。' },
  { key: 'copyright', type: 'copyright', label: '版权（copyright）', severity: 'low', hint: '元数据含版权声明：确认是否可公开。' },
  { key: 'dateCreated', type: 'date_created', label: '拍摄/创建时间', severity: 'low', hint: '元数据含拍摄时间：如在意时间线可剥离。' },
  { key: 'source', type: 'source', label: '来源（source）', severity: 'medium', hint: '元数据含来源/内部系统名：发布前剥离。' },
  { key: 'instructions', type: 'instructions', label: '说明（instructions）', severity: 'medium', hint: '元数据含说明文字：确认是否含内部信息。' },
  { key: 'transmissionReference', type: 'transmission_reference', label: '传输参考号', severity: 'low', hint: '元数据含传输参考号：发布前剥离。' }
];

function normalizeOcr(ocrText) {
  if (!ocrText) return null;
  if (Array.isArray(ocrText)) {
    return ocrText.map((x) => (typeof x === 'string' ? { text: x } : { text: String((x && x.text) || ''), bbox: x && x.bbox })).filter((x) => x.text.trim());
  }
  if (typeof ocrText === 'string') return ocrText.split(/\r?\n/).map((t) => ({ text: t })).filter((x) => x.text.trim());
  return null;
}

function auditPrivacy(input) {
  const src = input && typeof input === 'object' ? input : {};
  const ocr = normalizeOcr(src.ocrText);
  const metadata = src.metadata && typeof src.metadata === 'object' ? src.metadata : null;
  const risks = [];
  let seq = 0;
  const addRisk = (category, type, label, severity, value, hint, bbox) => {
    risks.push({ id: 'r' + (++seq), category, type, label, severity, value: value == null ? '' : String(value).slice(0, 200), hint: hint || '', ...(bbox ? { bbox } : {}) });
  };

  // 1) OCR text risks
  const ocrHits = [];
  if (ocr) {
    for (const line of ocr) {
      const text = String(line.text || '').trim();
      if (!text) continue;
      const spans = [];
      for (const rule of SENSITIVE_PATTERNS) {
        const m = text.match(rule.re);
        if (!m) continue;
        const idx = text.indexOf(m[0]);
        // Avoid double-counting the same substring (e.g. a phone number also
        // matching the generic long-number rule, or an 18-digit ID matching bank card).
        if (spans.some(([s0, e0]) => idx < e0 && idx + m[0].length > s0)) continue;
        spans.push([idx, idx + m[0].length]);
        const hit = { type: rule.type, label: rule.label, severity: rule.severity, text, match: m[0], hint: rule.hint, bbox: line.bbox || null };
        ocrHits.push(hit);
        addRisk('ocr', rule.type, rule.label, rule.severity, m[0], rule.hint, line.bbox || null);
      }
      const lower = text.toLowerCase();
      const kw = SENSITIVE_KEYWORDS.find((k) => lower.includes(k.toLowerCase()));
      if (kw) {
        ocrHits.push({ type: 'sensitive_keyword', label: '敏感词：' + kw, severity: 'medium', text, match: kw, hint: 'OCR 命中敏感词：确认是否要打码或替换文字（photo_redact_sensitive / photo_replace_text）。', bbox: line.bbox || null });
        addRisk('ocr', 'sensitive_keyword', '敏感词「' + kw + '」', 'medium', text, 'OCR 命中敏感词：确认是否打码或替换文字。', line.bbox || null);
      }
      const wm = WATERMARK_KEYWORDS.find((k) => lower.includes(k.toLowerCase()));
      if (wm) {
        addRisk('watermark', 'watermark_text', '疑似水印/促销文字「' + wm + '」', 'low', text, '可能是水印或促销文字：发布前可用 photo_redact_sensitive 清除。', line.bbox || null);
      }
    }
  }

  // 2) metadata risks
  let metadataSource = src.metadata_source || (src.metadata && src.metadata.source) || null;
  if (metadata) {
    const raw = metadata.metadata && typeof metadata.metadata === 'object' ? metadata.metadata : metadata;
    const metaSource = metadata.source || metadataSource || null;
    if (metaSource && metaSource !== 'none') {
      addRisk('metadata', 'embedded_metadata', '存在可携带信息的元数据（' + metaSource + '）', 'medium', metaSource, '元数据可能包含作者/地点/设备信息：发布前用 photo_strip_metadata 剥离。');
      for (const rule of METADATA_RULES) {
        const v = raw[rule.key];
        const text = Array.isArray(v) ? v.filter(Boolean).join(', ') : (v == null ? '' : String(v).trim());
        if (text) addRisk('metadata', rule.type, rule.label, rule.severity, text, rule.hint);
      }
      for (const field of ['title', 'description', 'keywords']) {
        const v = raw[field];
        const text = Array.isArray(v) ? v.join(', ') : (v == null ? '' : String(v).trim());
        if (!text) continue;
        const lower = text.toLowerCase();
        const kw = SENSITIVE_KEYWORDS.find((k) => lower.includes(k.toLowerCase()));
        if (kw) addRisk('metadata', 'metadata_' + field, '元数据「' + field + '」含敏感词「' + kw + '」', 'medium', text, '元数据字段可能泄露内部信息：发布前剥离或清空。');
      }
    }
  }

  const counts = { high: risks.filter((r) => r.severity === 'high').length, medium: risks.filter((r) => r.severity === 'medium').length, low: risks.filter((r) => r.severity === 'low').length };
  let score = 100;
  for (const r of risks) score -= r.severity === 'high' ? 20 : r.severity === 'medium' ? 8 : 3;
  score = Math.max(0, Math.min(100, score));
  const suggestions = [];
  if (ocrHits.length) suggestions.push('用 photo_redact_sensitive（或 photo_replace_text）处理 OCR 检出的 ' + ocrHits.length + ' 处敏感文字。');
  if (risks.some((r) => r.category === 'metadata')) suggestions.push('用 photo_strip_metadata 剥离 XMP/元数据（输出到新文件，原图不动）。');
  if (risks.some((r) => r.category === 'watermark')) suggestions.push('确认水印/促销文字是否需要清除（photo_redact_sensitive / photo_replace_text）。');
  if (!ocr) suggestions.push('未提供 OCR 文本：先运行 photo_detect_text 再体检，可覆盖图片内文字风险。');
  if (!metadata || !metadataSource || metadataSource === 'none') suggestions.push('未发现 XMP 元数据（或未提供 path）：如需检查 EXIF/XMP 请传 path。');

  const report = {
    ok: true,
    safe: risks.length === 0,
    score,
    level: score >= 90 ? 'safe' : score >= 70 ? 'review' : 'risky',
    counts,
    total: risks.length,
    risks,
    ocr_hits: ocrHits,
    ocr_ran: Boolean(ocr),
    metadata_source: metadataSource,
    source: src.source || null,
    width: src.width || null,
    height: src.height || null,
    suggestions,
    checked_at: new Date().toISOString()
  };
  report.html = renderPrivacyReportHtml(report);
  return report;
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const REPORT_CSS = `
:root{--ink:#18212b;--muted:#5d6b7a;--line:#dbe3ec;--bg:#f4f6fa;--card:#fff;--ok:#1a7f37;--bad:#c0392b;--warn:#9a6700}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;line-height:1.7}
.hero{background:linear-gradient(135deg,#0d1a2a 0%,#173552 60%,#1e4f80 100%);color:#eef4ff;padding:32px 0 26px}
.wrap{width:min(960px,calc(100% - 36px));margin:0 auto}.hero h1{margin:0 0 6px;font-size:26px}.hero p{margin:0;color:#c8dcf5;font-size:13.5px}
main.wrap{padding:22px 0 56px}.card{background:var(--card);border-radius:14px;padding:18px 22px;margin:14px 0;box-shadow:0 6px 24px rgba(15,30,50,.07)}
h2{font-size:17px;margin:0 0 10px}table{border-collapse:collapse;width:100%;font-size:13.5px}th,td{border:1px solid var(--line);padding:6px 9px;text-align:left;vertical-align:top}
th{background:#f2f6fb;color:#324a63;font-weight:600}.badge{display:inline-block;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:600}
.badge.high{background:#fdecea;color:var(--bad)}.badge.medium{background:#fff5e0;color:var(--warn)}.badge.low{background:#eef3f9;color:#1d4f8f}
.badge.ok{background:#e6f6ea;color:var(--ok)}.badge.bad{background:#fdecea;color:var(--bad)}
.kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.kv .cell{background:#f7f9fc;border:1px solid var(--line);border-radius:10px;padding:9px 12px}
.kv .k{font-size:12px;color:var(--muted)}.kv .v{font-size:15px;font-weight:600}ul{margin:6px 0 0 18px;padding:0}li{margin:3px 0}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}.muted{color:var(--muted);font-size:12.5px}.foot{color:var(--muted);font-size:12px;text-align:center;margin-top:18px}
`;

function renderPrivacyReportHtml(report) {
  const r = report || {};
  const risks = Array.isArray(r.risks) ? r.risks : [];
  const rows = risks.map((x) => '<tr><td>' + escapeHtml(x.id) + '</td><td>' + escapeHtml(x.category) + '</td><td>' + escapeHtml(x.label || x.type) + '</td><td><span class="badge ' + escapeHtml(x.severity) + '">' + escapeHtml(x.severity) + '</span></td><td><code>' + escapeHtml(x.value) + '</code></td><td>' + escapeHtml(x.hint) + '</td></tr>').join('');
  const suggestions = Array.isArray(r.suggestions) && r.suggestions.length ? '<ul>' + r.suggestions.map((s) => '<li>' + escapeHtml(s) + '</li>').join('') + '</ul>' : '<p class="muted">无。</p>';
  const levelBadge = r.level === 'safe' ? '<span class="badge ok">安全</span>' : (r.level === 'review' ? '<span class="badge medium">需复核</span>' : '<span class="badge high">有风险</span>');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>PhotoStudio 隐私体检报告</title>
<style>${REPORT_CSS}</style>
</head>
<body>
<div class="hero"><div class="wrap"><h1>PhotoStudio 隐私体检报告</h1><p>${escapeHtml(r.checked_at || '')} · 完全离线生成 · 不包含网络请求</p></div></div>
<main class="wrap">
  <div class="card">
    <h2>摘要 ${levelBadge}</h2>
    <div class="kv">
      <div class="cell"><div class="k">安全评分</div><div class="v">${escapeHtml(r.score)} / 100</div></div>
      <div class="cell"><div class="k">风险总数</div><div class="v">${escapeHtml(r.total)}</div></div>
      <div class="cell"><div class="k">高 / 中 / 低</div><div class="v">${escapeHtml(r.counts && r.counts.high)} / ${escapeHtml(r.counts && r.counts.medium)} / ${escapeHtml(r.counts && r.counts.low)}</div></div>
      <div class="cell"><div class="k">OCR</div><div class="v">${r.ocr_ran ? '已运行' : '未运行'}</div></div>
      <div class="cell"><div class="k">元数据来源</div><div class="v">${escapeHtml(r.metadata_source || '无')}</div></div>
      <div class="cell"><div class="k">文件</div><div class="v">${escapeHtml(r.source || '—')}</div></div>
    </div>
  </div>
  <div class="card">
    <h2>风险清单</h2>
    ${risks.length ? '<table><thead><tr><th>#</th><th>类别</th><th>类型</th><th>级别</th><th>内容</th><th>建议</th></tr></thead><tbody>' + rows + '</tbody></table>' : '<p class="muted">未发现明显隐私风险。</p>'}
  </div>
  <div class="card">
    <h2>处理建议</h2>
    ${suggestions}
    <p class="muted">一键处理：<code>photo_privacy_redact</code>（OCR 打码 + 元数据剥离 + 复检）。</p>
  </div>
  <p class="foot">由 PhotoStudio 隐私体检（photostudio.privacy-audit.v1）离线生成</p>
</main>
</body>
</html>`;
}

const PRIVACY_AUDIT_TOOLS = [
  {
    name: 'photo_privacy_audit',
    title: '隐私体检',
    description: 'Audit the active document and/or a local image file for privacy risks and return a structured report: OCR-sensitive text (ID card / phone / email / bank card / long numbers / sensitive keywords / watermark text), metadata risks (location, city, country, author, copyright, dates, source, instructions, sensitive words in title/description/keywords) plus a 0–100 safety score, risk list and fix suggestions. Optionally write a self-contained HTML report with report_path. Local and offline.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Local image file path to read metadata from (defaults to the active document file).' },
        ocr: { type: 'boolean', description: 'Run local OCR on the active document (default true when a document is open).' },
        report_path: { type: 'string', description: 'Optional absolute .html path: write the self-contained privacy report there.' },
        overwrite: { type: 'boolean' }
      }
    }
  },
  {
    name: 'photo_privacy_redact',
    title: '一键隐私脱敏',
    description: 'One-click privacy cleanup: redact all OCR-sensitive text on the active document (photo_redact_sensitive all:true), strip metadata from the source image to a new file (photo_strip_metadata), then re-audit and return before/after reports. Original image bytes are never overwritten unless overwrite:true is explicitly passed.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Source image file path for metadata stripping (defaults to the active document file).' },
        output: { type: 'string', description: 'Output path for the metadata-stripped image (default: <name>-privacy.<ext> next to the source).' },
        all: { type: 'boolean', description: 'Redact all OCR-sensitive matches (default true).' },
        block_size: { type: 'number', description: 'Pixelation block size for redaction (default 12).' },
        report_path: { type: 'string', description: 'Optional absolute .html path for the final privacy report.' },
        overwrite: { type: 'boolean' }
      }
    }
  }
];

module.exports = {
  SENSITIVE_PATTERNS,
  SENSITIVE_KEYWORDS,
  WATERMARK_KEYWORDS,
  METADATA_RULES,
  PRIVACY_AUDIT_TOOLS,
  auditPrivacy,
  renderPrivacyReportHtml,
  escapeHtml
};
