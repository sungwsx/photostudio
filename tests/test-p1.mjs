// PhotoStudio — P1 selection, bridge, workflow-pack and learning-loop tests.
// Run: node tests/test-p1.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const SelectionV2 = require(path.join(root, 'app', 'selection-v2.js'));
const AgentBridge = require(path.join(root, 'app', 'js', 'agent-bridge.js'));
const WorkflowPack = require(path.join(root, 'app', 'workflow-pack.js'));
const LearningLoop = require(path.join(root, 'app', 'learning-loop.js'));
const QuickFix = require(path.join(root, 'app', 'quick-fix.js'));
const Tutorials = require(path.join(root, 'app', 'tutorials.js'));

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 500) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

function makeImage(width, height, fn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const color = fn(x, y, width, height);
      data[p] = color[0];
      data[p + 1] = color[1];
      data[p + 2] = color[2];
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeHeuristicFace(closedEyes) {
  const width = 160;
  const height = 120;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let color = [35, 65, 105];
      const dx = (x - 80) / 42;
      const dy = (y - 56) / 54;
      if (dx * dx + dy * dy < 1) color = [220, 174, 148];
      if (!closedEyes && y >= 44 && y <= 48 && ((x >= 57 && x <= 61) || (x >= 98 && x <= 102))) color = [25, 20, 20];
      if (closedEyes && y >= 45 && y <= 46 && ((x >= 55 && x <= 64) || (x >= 95 && x <= 104))) color = [25, 20, 20];
      if (y >= 76 && y <= 78 && x >= 67 && x <= 93) color = [125, 45, 45];
      const offset = (y * width + x) * 4;
      data[offset] = color[0];
      data[offset + 1] = color[1];
      data[offset + 2] = color[2];
      data[offset + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeExifJpeg() {
  const tiff = Buffer.alloc(180);
  tiff.write('II', 0, 2, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  const ifd0 = 8;
  tiff.writeUInt16LE(2, ifd0);
  const entry0 = ifd0 + 2;
  tiff.writeUInt16LE(0x0132, entry0);
  tiff.writeUInt16LE(2, entry0 + 2);
  tiff.writeUInt32LE(20, entry0 + 4);
  tiff.writeUInt32LE(40, entry0 + 8);
  const entry1 = entry0 + 12;
  tiff.writeUInt16LE(0x8769, entry1);
  tiff.writeUInt16LE(4, entry1 + 2);
  tiff.writeUInt32LE(1, entry1 + 4);
  tiff.writeUInt32LE(64, entry1 + 8);
  tiff.writeUInt32LE(0, entry1 + 12);
  tiff.write('2026:12:29 10:00:00\0', 40, 20, 'latin1');
  const exif = 64;
  tiff.writeUInt16LE(5, exif);
  const entries = [
    [0x829a, 5, 1, 132],
    [0x829d, 5, 1, 140],
    [0x8827, 3, 1, 400],
    [0x9204, 10, 1, 148],
    [0x9003, 2, 20, 156]
  ];
  entries.forEach(([tag, type, count, value], index) => {
    const offset = exif + 2 + index * 12;
    tiff.writeUInt16LE(tag, offset);
    tiff.writeUInt16LE(type, offset + 2);
    tiff.writeUInt32LE(count, offset + 4);
    if (type === 3) tiff.writeUInt16LE(value, offset + 8);
    else tiff.writeUInt32LE(value, offset + 8);
  });
  tiff.writeUInt32LE(1, 132);
  tiff.writeUInt32LE(125, 136);
  tiff.writeUInt32LE(28, 140);
  tiff.writeUInt32LE(10, 144);
  tiff.writeInt32LE(-2, 148);
  tiff.writeInt32LE(1, 152);
  tiff.write('2026:12:29 10:00:00\0', 156, 20, 'latin1');
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const segment = Buffer.alloc(payload.length + 4);
  segment[0] = 0xff;
  segment[1] = 0xe1;
  segment.writeUInt16BE(payload.length + 2, 2);
  payload.copy(segment, 4);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), segment, Buffer.from([0xff, 0xd9])]);
}

/* ----------------------------- selection v2 ----------------------------- */

const invalidHints = SelectionV2.detectFaceHints({ width: 10, height: 10, data: [] });
check('offline face hints reject malformed image data safely', invalidHints.ok === false && invalidHints.count === 0 && invalidHints.faces.length === 0, JSON.stringify(invalidHints));
const emptyHints = SelectionV2.detectFaceHints(makeImage(80, 60, () => [30, 60, 110]));
check('offline face hints return no faces for a featureless scene', emptyHints.ok === true && emptyHints.count === 0 && emptyHints.faces.length === 0, JSON.stringify(emptyHints));
const openFaceHints = SelectionV2.detectFaceHints(makeHeuristicFace(false));
const closedFaceHints = SelectionV2.detectFaceHints(makeHeuristicFace(true));
check('offline face hints detect one synthetic face with explicit heuristic metadata',
  openFaceHints.ok && openFaceHints.count === 1 && openFaceHints.faces[0].method === 'offline-skin-dark-heuristic-v1' && /不是人脸识别模型/.test(openFaceHints.note) && openFaceHints.faces[0].bbox.width > 0,
  JSON.stringify(openFaceHints));
check('offline per-face hints separate open and closed eyes',
  openFaceHints.faces[0].eyesDetected === true && closedFaceHints.faces[0].eyesDetected === true &&
  openFaceHints.faces[0].closedEyeProbability < 0.25 && closedFaceHints.faces[0].closedEyeProbability > 0.65 &&
  openFaceHints.faces[0].expressionScore >= 35 && openFaceHints.faces[0].expressionScore <= 96,
  JSON.stringify({ open: openFaceHints.faces[0], closed: closedFaceHints.faces[0] }));
const autoAnalyzed = SelectionV2.analyzeImage(makeHeuristicFace(true), { id: 'auto-closed', metadata: { timestamp: '2026-12-28T10:00:00.000Z' } });
check('image analysis automatically attaches offline face hints', autoAnalyzed.faceSource === 'offline_heuristic' && autoAnalyzed.faces.count === 1 && autoAnalyzed.faces.closedEyes === 1 && autoAnalyzed.issues.some((item) => item.code === 'face_eyes'), JSON.stringify({ source: autoAnalyzed.faceSource, faces: autoAnalyzed.faces }));
const explicitOverride = SelectionV2.analyzeImage(makeHeuristicFace(true), {
  id: 'explicit-open',
  faces: [{ closedEyeProbability: 0.02, expressionScore: 90, quality: 88, confidence: 0.99 }],
  metadata: { timestamp: '2026-12-28T10:00:00.000Z' }
});
check('explicit face facts override offline heuristics', explicitOverride.faceSource === 'provided' && explicitOverride.faces.closedEyes === 0 && explicitOverride.faces.faces[0].closedEyeProbability === 0.02, JSON.stringify(explicitOverride.faces));
const embeddedFaceAnalysis = SelectionV2.analyzeFrame({
  id: 'embedded-face',
  analysis: Object.assign({}, autoAnalyzed.base, { faces: closedFaceHints })
});
check('analysis objects retain embedded offline face hints when no explicit faces are passed',
  embeddedFaceAnalysis.faceSource === 'offline_heuristic' && embeddedFaceAnalysis.faces.count === 1 &&
  embeddedFaceAnalysis.faces.closedEyes === 1 && /不是人脸识别模型/.test(embeddedFaceAnalysis.faceDetection.note || ''),
  JSON.stringify({ source: embeddedFaceAnalysis.faceSource, faces: embeddedFaceAnalysis.faces, detection: embeddedFaceAnalysis.faceDetection }));

const portrait = makeImage(96, 72, (x, y, width, height) => {
  const dx = x - width / 2;
  const dy = y - height / 2;
  const r = Math.sqrt(dx * dx + dy * dy);
  if (r < 22) return [225, 180, 155];
  return [50 + x, 80 + y, 130];
});
const analysis = SelectionV2.analyzeImage(portrait, {
  id: 'p1',
  name: 'portrait.jpg',
  faces: [
    { closedEyeProbability: 0.08, expressionScore: 88, quality: 85, confidence: 0.99 },
    { closedEyeProbability: 0.81, expressionScore: 48, quality: 70, confidence: 0.95 }
  ],
  metadata: { exposureBias: 0, timestamp: '2026-12-28T10:00:00.000Z' }
});
const parsedExif = SelectionV2.parseJpegExif(makeExifJpeg());
check('JPEG EXIF parser extracts capture time, shutter, aperture, ISO and exposure bias',
  parsedExif.source === 'exif' && parsedExif.timestamp === '2026-12-29T10:00:00' &&
  Math.abs(parsedExif.shutterSeconds - 0.008) < 1e-6 && parsedExif.fNumber === 2.8 &&
  parsedExif.iso === 400 && parsedExif.exposureBias === -2,
  JSON.stringify(parsedExif));
check('JPEG EXIF parser rejects malformed bytes without throwing',
  Object.keys(SelectionV2.parseJpegExif(new Uint8Array([1, 2, 3]))).length === 0);
check('selection v2 analyzes pixels and faces together', analysis.base && analysis.base.scores && analysis.faces.count === 2);
check('closed eyes are detected and explained', analysis.faces.closedEyes === 1 && /闭眼/.test(analysis.faces.warning || '') && analysis.issues.some((item) => item.code === 'face_eyes'));
check('motion-blur probability and score are finite', Number.isFinite(analysis.motionBlurProbability) && Number.isFinite(analysis.scores.motionBlur));
check('exposure verdict is present', analysis.exposure && typeof analysis.exposure.verdict === 'string');

const bracketA = Object.assign({}, analysis, {
  id: 'bracket-a',
  metadata: { timestamp: '2026-12-28T10:00:00.000Z', exposureBias: -2, sequenceType: 'exposure_bracket' },
  base: Object.assign({}, analysis.base, { dhash: '0123456789abcdef' })
});
const bracketB = Object.assign({}, analysis, {
  id: 'bracket-b',
  metadata: { timestamp: '2026-12-28T10:00:00.800Z', exposureBias: 1, sequenceType: 'exposure_bracket' },
  base: Object.assign({}, analysis.base, { dhash: '0123456789abcdee' })
});
const sequences = SelectionV2.classifySequences([bracketA, bracketB]);
check('exposure brackets are grouped and protected', sequences.length === 1 && sequences[0].protected === true && sequences[0].kind === 'exposure_bracket', JSON.stringify(sequences));
const triadA = SelectionV2.analyzeFrame({
  id: 'triad-a',
  analysis: Object.assign({}, analysis.base, { dhash: '2222222222222222' }),
  metadata: { timestamp: '2026-12-28T10:06:00.000Z', exposureBias: 0, shutterSeconds: 1 / 1000, fNumber: 8, iso: 100 }
});
const triadB = SelectionV2.analyzeFrame({
  id: 'triad-b',
  analysis: Object.assign({}, analysis.base, { dhash: '2222222222222223' }),
  metadata: { timestamp: '2026-12-28T10:06:00.500Z', exposureBias: 0, shutterSeconds: 1 / 30, fNumber: 8, iso: 100 }
});
const triadSequences = SelectionV2.classifySequences([triadA, triadB]);
check('shutter/aperture/ISO drive HDR protection even when EXIF exposure bias is zero',
  triadSequences.length === 1 && triadSequences[0].kind === 'hdr' && triadSequences[0].protected &&
  triadSequences[0].exposureRangeStops > 5,
  JSON.stringify(triadSequences));
const similarA = SelectionV2.analyzeFrame({
  id: 'similar-a',
  analysis: Object.assign({}, analysis.base, { dhash: '0000000000000000' }),
  metadata: { timestamp: '2026-12-28T10:07:00.000Z', exposureBias: 0 }
});
const similarB = SelectionV2.analyzeFrame({
  id: 'similar-b',
  analysis: Object.assign({}, analysis.base, { dhash: '00000000000003ff' }),
  metadata: { timestamp: '2026-12-28T10:07:01.000Z', exposureBias: 0 }
});
check('similar-sequence threshold is honored by Selection v2 ranking',
  SelectionV2.classifySequences([similarA, similarB]).length === 0 &&
  SelectionV2.classifySequences([similarA, similarB], { similarThreshold: 12 }).length === 1,
  JSON.stringify({
    strict: SelectionV2.classifySequences([similarA, similarB]),
    loose: SelectionV2.classifySequences([similarA, similarB], { similarThreshold: 12 })
  }));
const hdrLow = Object.assign({}, analysis, {
  id: 'hdr-low',
  name: 'hdr-low.jpg',
  metadata: { timestamp: '2026-12-28T10:05:00.000Z', exposureBias: -2, sequenceType: 'hdr', sequenceId: 'set-a' },
  analysis: Object.assign({}, analysis.base, { dhash: '1111111111111111', total: 44 })
});
const hdrMid = Object.assign({}, analysis, {
  id: 'hdr-mid',
  name: 'hdr-mid.jpg',
  metadata: { timestamp: '2026-12-28T10:05:00.500Z', exposureBias: 0, sequenceType: 'hdr', sequenceId: 'set-a' },
  analysis: Object.assign({}, analysis.base, { dhash: '1111111111111110', total: 72 })
});
const hdrHigh = Object.assign({}, analysis, {
  id: 'hdr-high',
  name: 'hdr-high.jpg',
  metadata: { timestamp: '2026-12-28T10:05:01.000Z', exposureBias: 2, sequenceType: 'hdr', sequenceId: 'set-a' },
  analysis: Object.assign({}, analysis.base, { dhash: '1111111111111101', total: 91 })
});
const hdrRanked = SelectionV2.rankPhotos([
  hdrLow,
  {
    id: 'solo',
    name: 'solo.jpg',
    analysis: Object.assign({}, analysis.base, { dhash: '0000000000000000', total: 98 }),
    metadata: { timestamp: '2026-12-28T10:05:30.000Z', exposureBias: 0 }
  },
  hdrMid,
  hdrHigh
], { preset: 'landscape' });
const hdrItems = hdrRanked.ranking.filter((item) => item.id.startsWith('hdr-'));
check('HDR sets stay grouped and protected during ranking',
  hdrRanked.sequences.some((group) => group.kind === 'hdr' && group.protected && group.ids.length === 3) &&
  hdrItems.length === 3 && hdrItems.every((item) => item.protected && item.recommendation === 'sequence_keep' && item.sequenceGroupIds.length === 1) &&
  new Set(hdrItems.flatMap((item) => item.sequenceGroupIds)).size === 1,
  JSON.stringify({ groups: hdrRanked.sequences, items: hdrItems.map((item) => [item.id, item.protected, item.recommendation, item.sequenceGroupIds]) }));

const style = SelectionV2.learnStyleWeights([
  { decision: 'keep', features: { quality: 88, face: 90, eyes: 95, expression: 90, motionBlur: 92, exposure: 85, noise: 82 } },
  { decision: 'keep', features: { quality: 84, face: 88, eyes: 92, expression: 86, motionBlur: 90, exposure: 80, noise: 78 } },
  { decision: 'reject', features: { quality: 45, face: 30, eyes: 20, expression: 35, motionBlur: 40, exposure: 55, noise: 50 } }
], { preset: 'portrait' });
check('personal style learning returns normalized weights', Math.abs(Object.values(style.weights).reduce((sum, value) => sum + value, 0) - 1) < 1e-5 && style.confidence > 0.08);
check('style learning raises eye/face weights after feedback', style.weights.eyes > style.weights.noise, JSON.stringify(style.weights));

const ranked = SelectionV2.rankPhotos([
  { id: 'closed', name: 'closed.jpg', analysis, faces: [{ closedEyeProbability: 0.9, expressionScore: 40, quality: 60 }], metadata: { timestamp: '2026-12-28T10:00:00.000Z' } },
  { id: 'open', name: 'open.jpg', analysis, faces: [{ closedEyeProbability: 0.05, expressionScore: 90, quality: 88 }], metadata: { timestamp: '2026-12-28T10:00:01.000Z' } }
], { preset: 'portrait' });
check('selection v2 ranks open-eye portrait above closed-eye frame', ranked.bestId === 'open' && ranked.ranking[0].total > ranked.ranking[1].total, JSON.stringify(ranked.ranking.map((item) => [item.id, item.total])));

const blind = SelectionV2.createBlindReview(ranked.ranking, { seed: 'calibration-1', id: 'blind-test' });
check('blind review shuffles deterministically and hides no ids', blind.rounds.length === 2 && SelectionV2.createBlindReview(ranked.ranking, { seed: 'calibration-1' }).rounds[0].photoId === blind.rounds[0].photoId);
let reviewed = SelectionV2.submitBlindReview(blind, 1, 'keep', '眼神更好');
reviewed = SelectionV2.submitBlindReview(reviewed, 2, 'reject', '闭眼');
const reviewSummary = SelectionV2.summarizeBlindReview(reviewed);
check('blind review computes agreement and disagreements', reviewSummary.total === 2 && reviewSummary.agreementRate >= 0 && Array.isArray(reviewSummary.disagreements));
const sequenceReview = SelectionV2.summarizeBlindReview({
  rounds: [
    { photoId: 'bracket-a', modelDecision: 'sequence_keep', modelScore: 80, userDecision: 'keep', reason: '' },
    { photoId: 'bracket-b', modelDecision: 'sequence_keep', modelScore: 78, userDecision: 'skip', reason: '' }
  ]
});
check('blind review treats sequence_keep as a model keep and excludes skipped rounds',
  sequenceReview.total === 1 && sequenceReview.agreed === 1 && sequenceReview.disagreements.length === 0,
  JSON.stringify(sequenceReview));

const meta = {
  rating: 5,
  label: 'Green',
  title: '产品主图 & 细节',
  description: '白底 <主图>',
  creator: 'PhotoStudio',
  keywords: ['产品', '电商', '产品'],
  rights: '© PhotoStudio'
};
const xmp = SelectionV2.buildXmpPacket(meta);
const parsedMeta = SelectionV2.extractXmpMetadata(xmp);
check('XMP packet is well-formed enough for round trip', xmp.includes('<rdf:RDF') && parsedMeta.title === meta.title && parsedMeta.rating === 5, JSON.stringify(parsedMeta));
check('XMP keywords are deduplicated and escaped', parsedMeta.keywords.length === 2 && xmp.includes('&lt;主图&gt;'));
const merged = SelectionV2.mergeXmpMetadata(xmp, { label: 'Red', rating: 1 });
check('XMP merge preserves existing fields', merged.metadata.title === meta.title && merged.metadata.rating === 1 && merged.metadata.label === 'Red');
const handoff = SelectionV2.buildLightroomHandoff([{ id: 'a', name: 'a.jpg', recommendation: 'keep', total: 91 }, { id: 'b', name: 'b.jpg', recommendation: 'reject', total: 35 }]);
check('Lightroom handoff creates XMP sidecars and CSV', handoff.sidecars.length === 2 && handoff.sidecars[0].rating === 4 && handoff.csv.includes('a.jpg'));

/* ----------------------------- agent bridge ----------------------------- */

const events = [];
let highlighted = null;
const bridge = AgentBridge.createAgentBridge({
  documentId: 'doc-1',
  document: { id: 'doc-1', name: 'test.pstudio', width: 1200, height: 800, activeLayerId: 'layer-2', layers: [{ id: 'layer-2', name: '标题' }], selection: { kind: 'rect', x: 10, y: 20, w: 300, h: 100 } },
  highlight: async (targets) => { highlighted = targets; return targets; },
  snapshot: async (name) => ({ id: 'snap-1', name }),
  restore: async (id) => ({ ok: true, id }),
  undo: async () => ({ ok: true, action: 'undo' }),
  redo: async () => ({ ok: true, action: 'redo' })
});
bridge.subscribe((event) => events.push(event));
bridge.captureDocumentSelection();
const payload = bridge.toAgentPayload({ goal: '改标题' });
check('selection bridge packages document, layer and selection', payload.documentId === 'doc-1' && payload.selection.layerId === 'layer-2' && payload.selection.bounds.w === 300, JSON.stringify(payload.selection));
const comment = bridge.addComment({ body: '把标题改成“新品发布”', target: payload.selection });
const editRequest = bridge.createEditRequest(comment.id, '只改文字，不动背景');
check('comment creates a structured edit request', editRequest.commentId === comment.id && editRequest.target.kind === 'region' && editRequest.context.comments.length === 1);
const routed = await bridge.applyAgentResult({ id: 'res-1', commentId: comment.id, summary: '已修改标题', reply: '已完成', snapshotId: 'snap-1', highlights: [{ kind: 'region', bounds: { x: 10, y: 20, w: 300, h: 100 }, label: '标题' }] });
check('agent result routes highlight and reply', highlighted && highlighted[0].label === '标题' && routed.result.summary === '已修改标题' && events.some((event) => event.type === 'agent-result'));
check('agent reply is attached to the comment thread', bridge.getContext().comments[0].replies.length === 1 && bridge.getContext().comments[0].replies[0].body === '已完成');
const snapshot = await bridge.createSnapshot('before edit');
const undone = await bridge.sharedUndo();
const restored = await bridge.restoreSnapshot(snapshot.id);
check('bridge shares snapshot, undo and restore hooks', snapshot.id === 'snap-1' && undone.ok && restored.ok);
bridge.setPhotos([{ id: 'photo-1', name: '1.jpg', total: 88 }, { id: 'photo-2', name: '2.jpg', total: 40 }]);
bridge.setPhotoSelection(['photo-1']);
check('photo selection can be sent as Agent context', bridge.toAgentPayload().selectedPhotos.length === 1 && bridge.getContext().selection.photoIds[0] === 'photo-1');
const savedBridge = bridge.snapshot();
const bridge2 = AgentBridge.createAgentBridge({});
bridge2.restore(savedBridge);
check('bridge state can be serialized and restored', bridge2.getContext().comments.length === 1 && bridge2.getContext().selection.photoIds[0] === 'photo-1');

/* ----------------------------- workflow pack ----------------------------- */

const migrated = WorkflowPack.migrateRecipe({ name: '旧配方', steps: [{ tool: 'photo_open_image', args: { path: '{{input.path}}' } }] });
check('v1 recipe migrates to schema v2 with safe defaults', migrated.recipe.schema_version === 2 && migrated.recipe.permissions.network === false && migrated.recipe.permissions.overwrite === false);
const legacyVars = WorkflowPack.migrateRecipe({ name: '旧变量', vars: { title: '旧标题' }, steps: [] });
check('legacy vars are preserved as workflow variables', legacyVars.recipe.variables.title === '旧标题');
let layerIdSeen = null;
const legacyLayerRun = await WorkflowPack.runWorkflow({
  schema_version: 2,
  name: '图层变量兼容',
  vars: { title: '标题' },
  steps: [
    { id: 'text', tool: 'photo_add_text', args: { text: '{{title}}' } },
    { id: 'opacity', tool: 'photo_set_layer_properties', args: { layer_id: '{{last_layer_id}}', opacity: 60 } }
  ],
  permissions: { network: false, overwrite: false }
}, { input: { extension: 'png' } }, async (tool, args) => {
  if (tool === 'photo_add_text') return { ok: true, layer_id: 'layer-new' };
  if (tool === 'photo_set_layer_properties') { layerIdSeen = args.layer_id; return { ok: true }; }
  return { ok: true };
});
check('workflow exposes the last created layer to later steps', legacyLayerRun.status === 'completed' && layerIdSeen === 'layer-new', JSON.stringify(legacyLayerRun.steps));
check('condition evaluator handles safe boolean expressions', WorkflowPack.evaluateCondition('input.width >= 1000 && input.format == "jpeg"', { input: { width: 1600, format: 'jpeg' } }) === true);
check('condition evaluator rejects arbitrary code', (() => { try { WorkflowPack.evaluateCondition('process.exit()', {}); return false; } catch (_) { return true; } })());
check('nested variable interpolation preserves exact values', WorkflowPack.interpolate('{{ input.width }}', { input: { width: 1600 } }) === 1600 && WorkflowPack.interpolate('w={{input.width}}', { input: { width: 1600 } }) === 'w=1600');

const validRecipe = {
  schema_version: 2,
  id: 'product-main',
  name: '商品主图',
  variables: { brand: 'PhotoStudio' },
  inputs: { accept: ['png', 'jpeg'], minWidth: 800 },
  permissions: { network: false, overwrite: false },
  approval: { required: false, before: [] },
  steps: [
    { id: 'snap', tool: 'photo_snapshot', args: { name: 'before' } },
    { id: 'export', tool: 'photo_export_image', args: { path: '{{input.outputPath}}', format: 'png' } }
  ],
  outputs: [{ suffix: '_main', format: 'png' }],
  assertions: [{ type: 'equals', path: 'outputs.0.ok', expected: true }],
  report: { enabled: true },
  on_fail: 'rollback'
};
const validated = WorkflowPack.validateRecipe(validRecipe);
check('valid recipe v2 passes schema validation', validated.ok && validated.errors.length === 0, JSON.stringify(validated.errors));
const snapshotCalls = [];
let rollbackCalls = 0;
const run = await WorkflowPack.runWorkflow(validRecipe, {
  input: { extension: 'png', width: 1200, height: 1200, outputPath: '/tmp/out.png' },
  snapshot: async (name) => { snapshotCalls.push(name); return { id: 'snap-' + snapshotCalls.length }; },
  rollback: async () => { rollbackCalls++; return { ok: true }; }
}, async (tool, args) => {
  if (tool === 'photo_snapshot') return { ok: true, snapshot_id: 'snap-inner' };
  if (tool === 'photo_export_image') return { ok: true, path: args.path };
  return { ok: true };
});
check('workflow executes steps, assertions and produces a receipt', run.status === 'completed' && run.steps.length === 2 && run.receipt && run.receipt.hash && rollbackCalls === 0, JSON.stringify({ status: run.status, errors: run.logs }));
check('workflow snapshots before mutating steps', snapshotCalls.length === 1 && run.snapshots.length === 1, JSON.stringify(snapshotCalls));

const blocked = await WorkflowPack.runWorkflow(Object.assign({}, validRecipe, {
  permissions: { network: false, overwrite: false, allowedTools: [], deniedTools: ['photo_export_image'] }
}), { input: { extension: 'png', width: 1200 }, snapshot: async () => ({ id: 's1' }), rollback: async () => ({ ok: true }) }, async () => ({ ok: true }));
check('denied tools are blocked before execution', blocked.status !== 'completed' && blocked.steps.some((step) => step.error && /禁止/.test(step.error.message)), JSON.stringify(blocked.steps));

const approvalRun = await WorkflowPack.runWorkflow(Object.assign({}, validRecipe, {
  approval: { required: true, before: ['export'] }
}), { input: { extension: 'png', width: 1200 }, snapshot: async () => ({ id: 's1' }), rollback: async () => ({ ok: true }), requestApproval: async () => false }, async () => ({ ok: true }));
check('approval denial stops the workflow with an explicit error', approvalRun.status !== 'completed' && approvalRun.steps.some((step) => step.error && step.error.code === 'approval_denied'), JSON.stringify(approvalRun.steps));

const failing = await WorkflowPack.runWorkflow({
  schema_version: 2,
  name: '失败回滚',
  steps: [{ id: 's1', tool: 'photo_edit', args: {} }],
  assertions: [{ type: 'equals', path: 'result.ok', expected: true }],
  permissions: { network: false, overwrite: false },
  on_fail: 'rollback'
}, { input: { extension: 'png' }, snapshot: async () => ({ id: 'snap-fail' }), rollback: async () => ({ ok: true }) }, async () => ({ ok: false, error: '故意失败' }));
check('failed step triggers rollback and does not report success', ['rolled_back', 'failed'].includes(failing.status) && failing.rollback && failing.rollback.required === true, JSON.stringify(failing));

const pack = WorkflowPack.createSkillPack({
  recipe: validRecipe,
  id: 'product-main-pack',
  examples: [{ name: 'sample.json', content: '{"sample":true}' }],
  templates: [{ name: 'brand.json', content: '{"palette":["#112233"]}' }],
  tutorial: '把商品图导出为统一尺寸。',
  checklist: ['白底正确', '尺寸正确']
});
const packCheck = WorkflowPack.validateSkillPack(pack);
check('skill pack exports manifest, recipe, examples, templates and tutorial', packCheck.ok && pack.files['SKILL.md'] && pack.files['examples/sample.json'] && pack.files['tutorial.md'], JSON.stringify(packCheck.errors));
const bundledRecipe = JSON.parse(fs.readFileSync(path.join(root, 'app', 'skills', 'photostudio-workflows', 'recipe.psrecipe.json'), 'utf8'));
const bundledBrand = JSON.parse(fs.readFileSync(path.join(root, 'app', 'skills', 'photostudio-workflows', 'brand-profile.json'), 'utf8'));
check('bundled Agent skill recipe and brand profile validate cleanly',
  WorkflowPack.validateRecipe(bundledRecipe, { runtimeVariables: ['input'] }).ok && WorkflowPack.validateBrandProfile(bundledBrand).ok);

const brand = {
  id: 'studio',
  name: 'Studio',
  palette: ['#FFFFFF', '#111111', '#D62828'],
  fonts: { heading: ['PingFang SC'], body: ['PingFang SC'] },
  logo: { safeZonePercent: 5, minWidthPercent: 5 },
  forbidden: { words: ['全网最低'], colors: ['#00FF00'] },
  rules: { minContrast: 4.5, maxColors: 3, minFontSize: 16, maxFonts: 1 }
};
const goodDesign = {
  width: 1080,
  height: 1080,
  backgroundColor: '#FFFFFF',
  colors: ['#111111', '#D62828'],
  texts: [{ text: '新品发布', font: 'PingFang SC', size: 64, color: '#111111' }],
  logo: { x: 80, y: 80, w: 120, h: 40 }
};
const goodFit = WorkflowPack.brandFitScore(brand, goodDesign);
const badFit = WorkflowPack.brandFitScore(brand, Object.assign({}, goodDesign, {
  texts: [{ text: '全网最低', font: 'Comic Sans MS', size: 10, color: '#00FF00' }],
  logo: { x: 0, y: 0, w: 20, h: 10 }
}));
check('brand profile scores compliant design highly', goodFit.score >= 90 && goodFit.ok, JSON.stringify(goodFit));
check('brand profile flags forbidden word, font, color, contrast and logo issues', badFit.score < goodFit.score && badFit.issues.some((issue) => issue.code === 'forbidden_word') && badFit.issues.some((issue) => issue.code === 'font_not_allowed') && badFit.issues.some((issue) => issue.code === 'logo_safe_zone'), JSON.stringify(badFit.issues));

/* ----------------------------- learning loop ----------------------------- */

const memory = new Map();
const storage = { getItem: (key) => memory.get(key) || null, setItem: (key, value) => memory.set(key, value) };
const store = LearningLoop.createLearningStore({ storage, key: 'test-learning' });
const tutorial = Tutorials.tutorials[0];
store.start(tutorial.id);
store.completeSection(tutorial.id, 0);
const darkAssessment = LearningLoop.assessSubmission(tutorial, {
  metrics: { exposureErrorStops: -1.2, highlightClip: 0.01, shadowClip: 0.22, sharpness: 65, composition: 72, noise: 68 },
  checklist: [true, true, false]
});
check('learning assessment finds exposure and shadow issues with fixes', darkAssessment.score < 85 && darkAssessment.findings.some((item) => item.code === 'exposure_dark') && darkAssessment.fixes.some((fix) => fix.recipe === 'exposure-recovery'), JSON.stringify(darkAssessment.findings));
check('generic findings and tutorial assertions are deduplicated',
  darkAssessment.findings.filter((item) => item.code === 'exposure_dark').length === 1 &&
  darkAssessment.findings.find((item) => item.code === 'exposure_dark').exposureErrorStops === -1.2,
  JSON.stringify(darkAssessment.findings));
const goodAssessment = LearningLoop.assessSubmission(tutorial, {
  metrics: { exposureErrorStops: 0.1, highlightClip: 0.01, shadowClip: 0.02, sharpness: 82, composition: 80, noise: 80 },
  checklist: [true, true, true]
});
check('learning assessment passes a compliant practice', goodAssessment.passed && goodAssessment.score >= 80, JSON.stringify(goodAssessment));
const practiceRecipe = LearningLoop.createPracticeRecipe(tutorial, darkAssessment);
const practiceValidation = WorkflowPack.validateRecipe(practiceRecipe);
check('learning loop generates a valid v2 practice recipe', practiceValidation.ok && practiceRecipe.permissions.network === false && practiceRecipe.approval.required === true, JSON.stringify(practiceValidation.errors));
store.recordAttempt(tutorial.id, goodAssessment);
store.markPracticeComplete(tutorial.id);
const progress = store.get(tutorial.id);
check('learning store records attempts, best score and completion', progress.passed === true && progress.bestScore >= 80 && progress.practiceCompleted === true && progress.completedSections.includes(0));
const progressSummary = LearningLoop.summarizeLearning(Tutorials.tutorials, store);
check('learning summary reports progress and next lesson', progressSummary.total === Tutorials.tutorials.length && progressSummary.started === 1 && progressSummary.passed === 1 && progressSummary.next && progressSummary.next.id !== tutorial.id, JSON.stringify(progressSummary));
const darkFix = { code: 'exposure_dark', message: '偏暗' };
const blurFix = { code: 'motion_blur', message: '运动模糊' };
check('one-click fix exposes safe exposure repair and rejects unsafe motion-blur sharpening',
  QuickFix.isAutomatic(darkFix) === true && QuickFix.executableSteps(darkFix)[0].tool === 'apply_adjustment' &&
  QuickFix.isAutomatic(blurFix) === false && QuickFix.executableSteps(blurFix).length === 0,
  JSON.stringify({ dark: QuickFix.executableSteps(darkFix), blur: QuickFix.executableSteps(blurFix) }));
check('one-click fix keeps unresolved text, privacy, colour and clipping tasks manual',
  QuickFix.isAutomatic({ code: 'text_missing', expectedText: 'NEW' }) === false &&
  QuickFix.isAutomatic({ code: 'privacy_risk' }) === false &&
  QuickFix.isAutomatic({ code: 'color_cast' }) === false &&
  QuickFix.isAutomatic({ code: 'highlight_clip' }) === false,
  JSON.stringify(['text_missing', 'privacy_risk', 'color_cast', 'highlight_clip'].map((code) => [code, QuickFix.isAutomatic({ code })])));
const adaptiveDark = QuickFix.executableSteps({ code: 'exposure_dark', exposureErrorStops: -1.2 })[0];
check('exposure repair adapts brightness to the measured EV error',
  adaptiveDark.tool === 'apply_adjustment' && adaptiveDark.args.brightness > 18 &&
  adaptiveDark.args.brightness <= 60 && adaptiveDark.args.contrast === 0,
  JSON.stringify(adaptiveDark));
const fixDiff = QuickFix.compareImageData(
  { width: 2, height: 1, data: [10, 10, 10, 255, 20, 20, 20, 255] },
  { width: 2, height: 1, data: [10, 10, 10, 255, 40, 40, 40, 255] }
);
check('one-click fix comparison reports changed pixels and mean delta', fixDiff.changedPixels === 1 && fixDiff.changedRatio === 0.5 && fixDiff.meanDelta === 10, JSON.stringify(fixDiff));
const darkMetric = QuickFix.analysisMetrics({
  scores: { sharpness: 60, composition: 70, noise: 80 },
  metrics: { meanLum: 64, overRatio: 0, underRatio: 0.2 }
});
check('quick-fix metrics translate mean luminance into exposure stops', darkMetric.exposureErrorStops === -1 && darkMetric.shadowClip === 0.2, JSON.stringify(darkMetric));

const passed = checks.filter((item) => item.ok).length;
const result = { suite: 'p1-intelligence', passed, total: checks.length, checks, finishedAt: new Date().toISOString() };
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'p1-results.json'), JSON.stringify(result, null, 2));
console.log(`\n${passed} / ${checks.length} passed`);
process.exit(passed === checks.length ? 0 : 1);
