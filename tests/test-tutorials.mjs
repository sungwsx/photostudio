#!/usr/bin/env node
/* PhotoStudio — 内置摄影教程数据测试（app/tutorials.js）。
 *
 * 运行：node tests/test-tutorials.mjs
 * 覆盖：数据形状、分类引用、内容深度、练习、权威来源白名单与离线安全。
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appRequire = createRequire(path.join(root, 'app', 'package.json'));
const data = appRequire('./tutorials.js');
const LearningLoop = appRequire('./learning-loop.js');

let failed = 0;
const checks = [];
function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  if (!ok) failed++;
  checks.push({ name, ok, detail: ok ? '' : String(detail).slice(0, 800) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

const categories = Array.isArray(data.categories) ? data.categories : [];
const tutorials = Array.isArray(data.tutorials) ? data.tutorials : [];
const categoryIds = new Set(categories.map((category) => category.id));
const tutorialIds = tutorials.map((tutorial) => tutorial.id);
const allowedHosts = new Set([
  'www.adobe.com',
  'www.cambridgeincolour.com',
  'www.nikonusa.com',
  'www.canon.co.uk'
]);

check('exports title, description and version', data && typeof data.title === 'string' && typeof data.description === 'string' && /^\d+\.\d+\.\d+$/.test(data.version || ''));
check('has at least 5 categories with unique ids', categories.length >= 5 && new Set(categories.map((category) => category.id)).size === categories.length, `categories=${categories.length}`);
check('has 8–10 substantive tutorials', tutorials.length >= 8 && tutorials.length <= 10, `tutorials=${tutorials.length}`);
check('tutorial ids are unique and URL-safe', tutorialIds.every((id) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id || '')) && new Set(tutorialIds).size === tutorialIds.length, tutorialIds.join(','));
check('every tutorial belongs to a declared category', tutorials.every((tutorial) => categoryIds.has(tutorial.category)));
check('every tutorial has summary, objectives, level and reading time', tutorials.every((tutorial) =>
  typeof tutorial.title === 'string' && tutorial.title.length >= 8 &&
  typeof tutorial.summary === 'string' && tutorial.summary.length >= 40 &&
  Array.isArray(tutorial.objectives) && tutorial.objectives.length >= 2 &&
  typeof tutorial.level === 'string' && tutorial.level.length > 0 &&
  Number.isFinite(tutorial.minutes) && tutorial.minutes >= 5
));
check('every tutorial has multiple sections with real paragraphs and key points', tutorials.every((tutorial) =>
  Array.isArray(tutorial.sections) && tutorial.sections.length >= 2 &&
  tutorial.sections.every((section) =>
    typeof section.heading === 'string' && section.heading.length >= 4 &&
    Array.isArray(section.paragraphs) && section.paragraphs.length >= 2 &&
    section.paragraphs.every((paragraph) => typeof paragraph === 'string' && paragraph.length >= 50) &&
    Array.isArray(section.keyPoints) && section.keyPoints.length >= 2 &&
    section.keyPoints.every((point) => typeof point === 'string' && point.length >= 8)
  )
));
check('every tutorial has a concrete practice and checklist', tutorials.every((tutorial) =>
  tutorial.practice && typeof tutorial.practice.title === 'string' && tutorial.practice.title.length >= 4 &&
  Array.isArray(tutorial.practice.steps) && tutorial.practice.steps.length >= 2 &&
  tutorial.practice.steps.every((step) => typeof step === 'string' && step.length >= 12) &&
  Array.isArray(tutorial.practice.checklist) && tutorial.practice.checklist.length >= 2
));
check('every tutorial cites at least two authoritative https sources', tutorials.every((tutorial) =>
  Array.isArray(tutorial.references) && tutorial.references.length >= 2 &&
  tutorial.references.every((reference) => {
    if (!reference || typeof reference.name !== 'string' || typeof reference.title !== 'string' || typeof reference.url !== 'string') return false;
    let parsed;
    try { parsed = new URL(reference.url); } catch { return false; }
    return parsed.protocol === 'https:' && allowedHosts.has(parsed.hostname) && reference.title.length >= 4;
  })
));

const exampleFiles = [];
check('every tutorial has an offline local example image with accessible copy', tutorials.every((tutorial) => {
  const example = tutorial.example;
  if (!example || typeof example.src !== 'string' || typeof example.alt !== 'string' || typeof example.caption !== 'string') return false;
  if (example.src.includes('..') || example.src.includes('\\') || !/^assets\/tutorials\/[a-z0-9-]+\.svg$/.test(example.src)) return false;
  const file = path.join(root, 'app', example.src);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  exampleFiles.push({ tutorialId: tutorial.id, file });
  return example.alt.length >= 12 && example.caption.length >= 16;
}));

check('example SVGs exist and contain safe, self-contained artwork', exampleFiles.length === tutorials.length && exampleFiles.every(({ file }) => {
  const svg = fs.readFileSync(file, 'utf8');
  const withoutNamespace = svg.replace('xmlns="http://www.w3.org/2000/svg"', '');
  return /^<svg\b/.test(svg.trim()) && /<title\b/.test(svg) && /<desc\b/.test(svg) &&
    !/<script\b|<foreignObject\b|<iframe\b|<image\b|<a\b|(?:href|src)\s*=|\bon[a-z]+\s*=|javascript:|data:|https?:\/\//i.test(withoutNamespace);
}), exampleFiles.map(({ tutorialId }) => tutorialId).join(','));

const assertionTypes = new Set(['truthy', 'falsy', 'exists', 'equals', 'equal', 'not_equals', 'not_equal', 'contains', 'text_contains', 'min', 'max', 'range', 'regex']);
check('every tutorial provides valid executable evaluation assertions', tutorials.every((tutorial) =>
  tutorial.evaluation && Array.isArray(tutorial.evaluation.assertions) && tutorial.evaluation.assertions.length >= 1 &&
  tutorial.evaluation.assertions.every((assertion) =>
    assertion && assertionTypes.has(assertion.type) &&
    (assertion.path != null || assertion.actual !== undefined) &&
    (assertion.expected !== undefined || assertion.value !== undefined || assertion.min !== undefined || assertion.max !== undefined) &&
    typeof assertion.message === 'string' && assertion.message.length >= 10
  )
));
check('tutorial assertions execute through the learning loop and distinguish dark from fixed exposure', (() => {
  const exposure = tutorials.find((tutorial) => tutorial.id === 'exposure-triangle');
  if (!exposure) return false;
  const allExecutable = tutorials.every((tutorial) => {
    const result = LearningLoop.assessSubmission(tutorial, {
      metrics: { exposureErrorStops: 0, highlightClip: 0.02, shadowClip: 0.04, sharpness: 70, composition: 70 },
      text: '',
      ocrText: ''
    });
    return result && typeof result.passed === 'boolean' && Array.isArray(result.findings);
  });
  const dark = LearningLoop.assessSubmission(exposure, {
    metrics: { exposureErrorStops: -1.1, highlightClip: 0.02, shadowClip: 0.04, sharpness: 70, composition: 70 }
  });
  const fixed = LearningLoop.assessSubmission(exposure, {
    metrics: { exposureErrorStops: -0.1, highlightClip: 0.02, shadowClip: 0.04, sharpness: 70, composition: 70 }
  });
  return allExecutable && !dark.passed && dark.findings.some((finding) => finding.code === 'exposure_dark') && fixed.passed;
})());
check('exposure practice example is intentionally dark for learn-assess-fix', (() => {
  const exposure = tutorials.find((tutorial) => tutorial.id === 'exposure-triangle');
  if (!exposure || !exposure.example) return false;
  const svg = fs.readFileSync(path.join(root, 'app', exposure.example.src), 'utf8');
  return /#111827|#0f172a|#1f2937/i.test(svg) && /偏暗|暗室/.test(svg);
})());

const serialized = JSON.stringify(data);
check('data is offline-safe (no scripts, iframes, javascript: or http:)', !/<script|<iframe|javascript:|http:\/\//i.test(serialized));
const rendererSource = fs.readFileSync(path.join(root, 'app', 'js', 'feature-tutorials.js'), 'utf8');
check('tutorial renderer cannot navigate externally or open network connections', !/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(|window\.open\s*\(|location\.(?:href|assign|replace)\b|<a\b|href\s*=/i.test(rendererSource));
check('tutorial prose is original Chinese and not a link dump', tutorials.every((tutorial) => {
  const prose = [tutorial.summary, ...tutorial.sections.flatMap((section) => [section.heading, ...section.paragraphs, ...section.keyPoints])].join('');
  const links = tutorial.references.map((reference) => reference.url).join('');
  return /[\u4e00-\u9fff]/.test(prose) && prose.length >= 400 && links.length < prose.length;
}));
check('topic coverage includes exposure, composition, light, portrait, landscape, colour and workflow', (() => {
  const all = `${tutorialIds.join(' ')} ${tutorials.map((tutorial) => tutorial.title).join(' ')}`;
  return ['exposure', 'composition', 'light', 'portrait', 'landscape', 'color', 'workflow', 'export'].every((word) => all.includes(word));
})());

if (failed) {
  console.error(`\n${failed} tutorial checks failed.`);
  process.exit(1);
}
console.log(`\nAll ${checks.length} tutorial checks passed (${tutorials.length} tutorials, ${categories.length} categories).`);
