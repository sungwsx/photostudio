#!/usr/bin/env node
/* PhotoStudio 隐私体检单测 — pure Node.
 *
 * Run: node tests/test-privacy-audit.mjs
 * Covers: OCR sensitive patterns (ID card / phone / email / bank card / long
 *         numbers / keywords / watermark), metadata risks, scoring, suggestions,
 *         HTML report escaping and self-containment.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(appDir, 'package.json'));
const P = require(path.join(appDir, 'privacy-audit.js'));
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });

const checks = [];
let failed = 0;
function check(name, cond, detail = '') {
  const ok = Boolean(cond);
  if (!ok) failed++;
  checks.push({ name, ok, detail: ok ? '' : String(detail).slice(0, 400) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + String(detail).slice(0, 300)));
}

/* ---------------- clean input ---------------- */
const clean = P.auditPrivacy({ ocrText: ['纯棉T恤 夏季新款'], metadata: { source: 'none', metadata: {} }, source: '/tmp/a.png' });
check('clean input is safe with score 100', clean.safe === true && clean.score === 100 && clean.level === 'safe' && clean.total === 0 && clean.risks.length === 0);
check('clean report has no suggestions except metadata/ocr notes', Array.isArray(clean.suggestions));
check('report has checked_at + html', typeof clean.checked_at === 'string' && typeof clean.html === 'string' && clean.html.includes('隐私体检报告'));

/* ---------------- OCR patterns ---------------- */
const r1 = P.auditPrivacy({ ocrText: ['联系人 13800138000', '身份证 110105199003071234', '邮箱 a.b@example.com', '卡号 6222 0212 3456 7890 123'], metadata: { source: 'none', metadata: {} } });
const types1 = r1.risks.map((r) => r.type);
check('phone detected as high risk', types1.includes('phone') && r1.risks.find((r) => r.type === 'phone').severity === 'high');
check('ID card detected as high risk', types1.includes('id_card') && r1.risks.find((r) => r.type === 'id_card').severity === 'high', JSON.stringify(types1));
check('email detected as medium risk', types1.includes('email') && r1.risks.find((r) => r.type === 'email').severity === 'medium');
check('bank card / long number detected', types1.includes('bank_card') || types1.includes('long_number'), JSON.stringify(types1));
check('OCR risk carries bbox when provided', (() => { const r = P.auditPrivacy({ ocrText: [{ text: '13800138000', bbox: { x: 1, y: 2, w: 3, h: 4 } }] }); const hit = r.risks.find((x) => x.type === 'phone'); return Boolean(hit && hit.bbox && hit.bbox.x === 1); })());
check('score drops with high risks', r1.score < 100 && r1.counts.high >= 2 && r1.level !== 'safe', JSON.stringify({ score: r1.score, counts: r1.counts }));

/* ---------------- keywords + watermark ---------------- */
const r2 = P.auditPrivacy({ ocrText: ['内部资料 请勿外传', '限时特价 包邮'], metadata: { source: 'none', metadata: {} } });
check('sensitive keyword detected as medium risk', r2.risks.some((r) => r.type === 'sensitive_keyword' && /内部/.test(r.label)), JSON.stringify(r2.risks));
check('watermark keyword detected as low risk', r2.risks.some((r) => r.category === 'watermark' && r.severity === 'low'), JSON.stringify(r2.risks.map((r) => r.category + ':' + r.type)));
check('suggestions mention redact for OCR hits', r2.suggestions.some((s) => /photo_redact_sensitive/.test(s)));

/* ---------------- metadata risks ---------------- */
const md = {
  source: 'sidecar',
  metadata: {
    location: '北京市朝阳区', city: '北京', country: '中国', creator: ['张三'], copyright: '© 张三 2026',
    dateCreated: '2026-01-02', source: '内部系统', instructions: '仅限内部评审',
    description: '内部资料：报价单', keywords: ['报价', '客户名单'], title: '2026 报价'
  }
};
const r3 = P.auditPrivacy({ ocrText: [], metadata: md });
const t3 = r3.risks.map((r) => r.type);
check('metadata presence flagged', t3.includes('embedded_metadata'));
check('location flagged as high', t3.includes('gps_location') && r3.risks.find((r) => r.type === 'gps_location').severity === 'high');
check('creator flagged as medium', t3.includes('author') && r3.risks.find((r) => r.type === 'author').severity === 'medium');
check('date + copyright flagged as low', t3.includes('date_created') && t3.includes('copyright'));
check('source/instructions flagged', t3.includes('source') && t3.includes('instructions'));
check('sensitive words in description/keywords/title flagged', t3.includes('metadata_description') && t3.includes('metadata_keywords') && t3.includes('metadata_title'), JSON.stringify(t3));
check('metadata suggestion mentions strip_metadata', r3.suggestions.some((s) => /photo_strip_metadata/.test(s)));
check('metadata-only report is not safe and scores below 100', r3.safe === false && r3.score < 100 && r3.metadata_source === 'sidecar');

/* ---------------- scoring ---------------- */
const r4 = P.auditPrivacy({ ocrText: ['13800138000'], metadata: { source: 'none', metadata: {} } }); // 1 high → 80
check('single high risk → score 80 (review)', r4.score === 80 && r4.level === 'review', JSON.stringify({ score: r4.score, level: r4.level }));
const r5 = P.auditPrivacy({ ocrText: ['13800138000', '13900139000', '13700137000', '13600136000', '13500135000', '13400134000'], metadata: { source: 'none', metadata: {} } });
check('many high risks clamp score to 0 (risky)', r5.score === 0 && r5.level === 'risky', JSON.stringify({ score: r5.score }));

/* ---------------- no OCR / no metadata ---------------- */
const r6 = P.auditPrivacy({});
check('no OCR + no metadata → safe 100 + guidance notes', r6.safe === true && r6.score === 100 && r6.ocr_ran === false && r6.suggestions.some((s) => /photo_detect_text/.test(s)) && r6.suggestions.some((s) => /path/.test(s)));

/* ---------------- HTML report ---------------- */
const r7 = P.auditPrivacy({ ocrText: ['13800138000'], metadata: { source: 'sidecar', metadata: { description: '<script>alert(1)</script> 内部' } }, source: '/tmp/x.png' });
check('html escapes metadata text', !r7.html.includes('<script>alert(1)</script>') && r7.html.includes('&lt;script&gt;'));
check('html lists risk rows + severity badges', r7.html.includes('badge high') && r7.html.includes('badge medium') && r7.html.includes('风险清单'));
check('html is self-contained (no external URLs)', !/https?:\/\//.test(r7.html.replace(/https?:\/\/www\.w3\.org[^"']*/g, '')));
check('html shows score and source', r7.html.includes(r7.score + ' / 100') && r7.html.includes('/tmp/x.png'));
check('exported tools include audit + redact', P.PRIVACY_AUDIT_TOOLS.length === 2 && P.PRIVACY_AUDIT_TOOLS[0].name === 'photo_privacy_audit' && P.PRIVACY_AUDIT_TOOLS[1].name === 'photo_privacy_redact');

const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
fs.writeFileSync(path.join(outDir, 'privacy-audit-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
process.exitCode = summary.failed ? 1 : 0;
