#!/usr/bin/env node
/* PhotoStudio — P2 interop tests (RAW bridge, generation bridge, XMP/IPTC). */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const appRequire = createRequire(path.join(appDir, 'package.json'));
const raw = appRequire('./raw-bridge.js');
const gen = appRequire('./generation-bridge.js');
const meta = appRequire('./metadata.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'photostudio-interop-'));
const checks = [];
let failed = 0;

function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  if (!ok) failed++;
  checks.push({ name, ok, detail: ok ? '' : String(detail).slice(0, 1000) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail));
}

function checkEq(name, actual, expected) {
  return check(name, Object.is(actual, expected), 'actual=' + JSON.stringify(actual) + ' expected=' + JSON.stringify(expected));
}

function checkDeep(name, actual, expected) {
  return check(name, JSON.stringify(actual) === JSON.stringify(expected), 'actual=' + JSON.stringify(actual) + ' expected=' + JSON.stringify(expected));
}

function makeExecutable(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, '#!/bin/sh\nexit 0\n');
  if (process.platform !== 'win32') fs.chmodSync(filePath, 0o755);
}

function tiffWithGps() {
  const tiff = Buffer.alloc(44);
  tiff.write('II', 0, 2, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x8825, 10);
  tiff.writeUInt16LE(4, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt32LE(0, 22);
  tiff.writeUInt16LE(1, 26);
  tiff.writeUInt16LE(0x0001, 28);
  tiff.writeUInt16LE(2, 30);
  tiff.writeUInt32LE(2, 32);
  tiff.write('N\0\0\0', 36, 4, 'latin1');
  tiff.writeUInt32LE(0, 40);
  return tiff;
}

function jpegSegment(marker, payload) {
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = marker;
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

async function main() {
  console.log('\n── 1. RAW bridge ──');
  const sourceRaw = path.join(os.tmpdir(), 'source.dng');
  const outputTiff = path.join(os.tmpdir(), 'out.tif');
  const neutralProfile = path.join(os.tmpdir(), 'neutral.pp3');
  check('识别 DNG', raw.isRawFile(path.join(os.tmpdir(), 'a.DNG')));
  check('识别 CR3', raw.isRawFile(path.join(os.tmpdir(), 'a.cr3')));
  check('不把 JPEG 当 RAW', !raw.isRawFile(path.join(os.tmpdir(), 'a.jpg')));
  check('只读输入路径校验', raw.buildConversionPlan('rawtherapee', {
    input: sourceRaw, output: outputTiff, profile: neutralProfile
  }).args.includes(sourceRaw));

  let samePathError = '';
  try { raw.buildConversionPlan('rawtherapee', { input: sourceRaw, output: sourceRaw }); }
  catch (err) { samePathError = err.message; }
  check('拒绝覆盖 RAW 原图', /不能覆盖/.test(samePathError), samePathError);

  let dcrawPngError = '';
  try { raw.buildConversionPlan('dcraw', { input: sourceRaw, output: path.join(os.tmpdir(), 'out.png'), format: 'png' }); }
  catch (err) { dcrawPngError = err.message; }
  check('dcraw 的 PNG 降级提示', /只直接输出 TIFF/.test(dcrawPngError), dcrawPngError);

  const fakeExe = path.join(tmp, 'bin', 'rawtherapee-cli');
  makeExecutable(fakeExe);
  const probed = await raw.probeTools({
    executableOverrides: { rawtherapee: fakeExe },
    runner: async (exe, args) => ({ code: 0, stdout: 'RawTherapee 5.11\n', stderr: '' })
  });
  const rt = probed.find((item) => item.id === 'rawtherapee');
  checkEq('probeTools 找到注入的 RawTherapee', rt && rt.available, true);
  check('probeTools 解析版本', rt && /5\.11/.test(rt.version), rt && rt.version);

  const input = path.join(tmp, 'source.dng');
  const output = path.join(tmp, 'out', 'source-developed.tif');
  const sidecar = path.join(tmp, 'source.xmp');
  fs.writeFileSync(input, Buffer.from('fake-raw-bytes'));
  fs.writeFileSync(sidecar, '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmp:Rating="4" xmlns:xmp="http://ns.adobe.com/xap/1.0/"/></rdf:RDF></x:xmpmeta>');
  const plan = raw.buildConversionPlan('rawtherapee', { input, output, executable: fakeExe });
  checkEq('计划声明 shell=false', plan.shell, false);
  check('计划保留原图 sidecar', plan.sidecar && plan.sidecar.source === sidecar);

  const originalHash = await raw.sha256File(input);
  let fakeCalls = 0;
  const result = await raw.runConversion(plan, {
    runner: async (exe, args) => {
      fakeCalls++;
      const out = args[args.indexOf('-o') + 1];
      fs.writeFileSync(out, Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0, 0, 0, 0]));
      return { code: 0, stdout: '', stderr: '' };
    }
  });
  checkEq('RAW 转换成功', result.ok, true);
  checkEq('RAW 转换只调用一次外部工具', fakeCalls, 1);
  check('输出 TIFF 存在', fs.existsSync(output));
  check('输入文件字节未改动', await raw.sha256File(input) === originalHash);
  check('sidecar 复制到输出旁', fs.existsSync(path.join(tmp, 'out', 'source-developed.xmp')));

  let existsError = '';
  try { await raw.runConversion(plan, { runner: async () => ({ code: 0, stdout: '', stderr: '' }) }); }
  catch (err) { existsError = err.message; }
  check('默认不覆盖已有输出', /已存在/.test(existsError), existsError);

  if (process.platform !== 'win32') {
    const hardlinkOutput = path.join(tmp, 'out-hardlink', 'source-developed.tif');
    const hardlinkSidecar = path.join(tmp, 'out-hardlink', 'source-developed.xmp');
    const hardlinkSentinel = path.join(tmp, 'out-hardlink', 'sentinel.xmp');
    fs.mkdirSync(path.dirname(hardlinkOutput), { recursive: true });
    fs.writeFileSync(hardlinkSentinel, 'keep-sidecar-sentinel');
    fs.linkSync(hardlinkSentinel, hardlinkSidecar);
    const hardlinkPlan = raw.buildConversionPlan('rawtherapee', {
      input,
      output: hardlinkOutput,
      executable: fakeExe,
      overwrite: true
    });
    let hardlinkError = '';
    let hardlinkCalls = 0;
    try {
      await raw.runConversion(hardlinkPlan, {
        runner: async () => {
          hardlinkCalls++;
          return { code: 0, stdout: '', stderr: '' };
        }
      });
    } catch (err) {
      hardlinkError = err.message;
    }
    check('RAW sidecar 目标硬链接在转换前被拒绝',
      /硬链接/.test(hardlinkError)
      && hardlinkCalls === 0
      && fs.readFileSync(hardlinkSentinel, 'utf8') === 'keep-sidecar-sentinel'
      && !fs.existsSync(hardlinkOutput),
      JSON.stringify({ hardlinkError, hardlinkCalls }));
  }

  const inspected = await raw.inspectRawFile(input, {
    tool: { id: 'raw-identify', executable: fakeExe },
    runner: async () => ({ code: 0, stdout: 'Make: Test\nModel: Camera\n', stderr: '' })
  });
  checkEq('RAW 元数据探测成功', inspected.ok, true);
  check('RAW 元数据包含 Make', /Make: Test/.test(inspected.metadata));
  check('RAW 指南说明不重造色彩科学', /不自带 RAW 色彩科学/.test(raw.rawBridgeGuidance().summary));

  console.log('\n── 2. Generation bridge ──');
  const localCtx = gen.providerContext('ollama');
  const remoteCtx = gen.providerContext('openai-compatible', { baseUrl: 'https://api.example.test/v1' });
  checkEq('Ollama 判定为本机', localCtx.local, true);
  checkEq('远程端点判定为非本机', remoteCtx.local, false);
  check('远程端点提示数据离开本机', /离开本机/.test(remoteCtx.privacyNotice));

  const ollamaReq = gen.buildGenerationRequest('ollama', {
    model: 'qwen-local', prompt: 'replace sky', seed: 42, width: 512, height: 256, image: 'data:image/png;base64,AAA'
  });
  checkEq('Ollama URL', ollamaReq.url, 'http://127.0.0.1:11434/api/generate');
  checkDeep('Ollama 携带图片和 seed', [ollamaReq.body.images[0], ollamaReq.body.options.seed], ['data:image/png;base64,AAA', 42]);

  const comfyReq = gen.buildGenerationRequest('comfyui', {
    prompt: 'make it blue', seed: 7, width: 64, height: 32,
    workflow: { '1': { inputs: { text: '{{prompt}}', seed: '{{seed}}', width: '{{width}}' } } }
  });
  checkEq('ComfyUI 模板替换 prompt', comfyReq.body.prompt['1'].inputs.text, 'make it blue');
  checkEq('ComfyUI 模板替换 seed', comfyReq.body.prompt['1'].inputs.seed, '7');
  checkEq('ComfyUI URL', comfyReq.url, 'http://127.0.0.1:8188/prompt');

  const lmReq = gen.buildGenerationRequest('lmstudio', { model: 'local-image', prompt: 'redraw', width: 128, height: 64 });
  checkEq('LM Studio OpenAI-compatible endpoint', lmReq.url, 'http://127.0.0.1:1234/v1/images/generations');
  checkEq('LM Studio safety.local', lmReq.safety.local, true);

  const generatedPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1uQAAAAASUVORK5CYII=', 'base64');
  const server = http.createServer((req, res) => {
    if (req.url === '/system_stats') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ system: { os: 'test' }, devices: [] }));
    } else if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'local-model' }] }));
    } else if (req.url === '/v1/images/generations') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: generatedPng.toString('base64') }] }));
    } else if (req.url === '/prompt') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ prompt_id: 'job-1' }));
    } else if (req.url === '/history/job-1') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 'job-1': { outputs: { '9': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] } } } }));
    } else if (req.url && req.url.startsWith('/view?')) {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(generatedPng);
    } else {
      res.writeHead(404); res.end('not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const comfyProbe = await gen.probeProvider('comfyui', { baseUrl: 'http://127.0.0.1:' + port });
    checkEq('ComfyUI 能力探测成功', comfyProbe.available, true);
    checkEq('ComfyUI 探测结果本机', comfyProbe.safety.local, true);
    const lmProbe = await gen.probeProvider('lmstudio', { baseUrl: 'http://127.0.0.1:' + port + '/v1', apiKey: 'secret-not-returned' });
    checkEq('LM Studio 模型探测', lmProbe.models[0], 'local-model');
    check('探测结果不回显 API key', !JSON.stringify(lmProbe).includes('secret-not-returned'));
    const rootProbe = await gen.probeProvider('openai-compatible', { baseUrl: 'http://127.0.0.1:' + port, apiKey: 'secret-not-returned' });
    checkEq('OpenAI-compatible 根地址自动补 /v1/models', rootProbe.endpoint, 'http://127.0.0.1:' + port + '/v1/models');
    checkEq('OpenAI-compatible 根地址探测成功', rootProbe.models[0], 'local-model');
    const generated = await gen.submitGeneration('lmstudio', {
      model: 'local-image', prompt: 'make a pixel', width: 1, height: 1
    }, { baseUrl: 'http://127.0.0.1:' + port + '/v1', apiKey: 'secret-not-returned' });
    checkEq('OpenAI-compatible 生成结果被物化为 data URL', generated.artifacts && generated.artifacts[0] && generated.artifacts[0].dataUrl.startsWith('data:image/png;base64,'), true);
    check('生成结果不回显 API key', !JSON.stringify(generated).includes('secret-not-returned'));
    const comfyGenerated = await gen.submitGeneration('comfyui', {
      prompt: 'make a pixel', workflow: { '9': { inputs: { text: '{{prompt}}' } } }
    }, { baseUrl: 'http://127.0.0.1:' + port, pollIntervalMs: 20, pollTimeoutMs: 2000 });
    checkEq('ComfyUI 轮询历史并下载图片', comfyGenerated.artifacts && comfyGenerated.artifacts.length, 1);
    check('ComfyUI 结果带 SHA-256', /^[a-f0-9]{64}$/.test(comfyGenerated.artifacts[0].sha256));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('\n── 3. XMP / IPTC / manifests ──');
  const existingXml = '<?xpacket begin="\ufeff"?><x:xmpmeta xmlns:x="adobe:ns:meta/">'
    + '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    + '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" '
    + 'xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" xmlns:custom="urn:custom" xmp:Rating="3" custom:Keep="yes">'
    + '<dc:subject><rdf:Bag><rdf:li>old</rdf:li></rdf:Bag></dc:subject>'
    + '<custom:Unknown><rdf:li>keep me</rdf:li></custom:Unknown>'
    + '</rdf:Description></rdf:RDF></x:xmpmeta>';
  const parsed = meta.parseXmp(existingXml);
  checkEq('读取 XMP rating', parsed.rating, 3);
  checkDeep('读取 XMP keywords', parsed.keywords, ['old']);
  check('读取保留 rawXmp', parsed.rawXmp === existingXml);

  const updatedXml = meta.serializeXmp({
    title: '新标题',
    description: '说明 & <safe>',
    creator: ['摄影人'],
    keywords: ['新标签', 'xmp'],
    rating: 5,
    label: '绿色',
    source: 'PhotoStudio',
    location: '上海',
    city: '上海',
    country: '中国',
    dateCreated: '2026-12-28'
  }, existingXml);
  check('写回保留未知 custom:Keep 属性', /custom:Keep="yes"/.test(updatedXml));
  check('写回保留未知 custom:Unknown 元素', /<custom:Unknown><rdf:li>keep me<\/rdf:li><\/custom:Unknown>/.test(updatedXml));
  check('写回更新 rating', /xmp:Rating="5"/.test(updatedXml));
  check('写回保留 XML 转义', /说明 &amp; &lt;safe&gt;/.test(updatedXml));
  const reparsed = meta.parseXmp(updatedXml);
  checkEq('重读新标题', reparsed.title, '新标题');
  checkDeep('重读新关键词', reparsed.keywords, ['新标签', 'xmp']);
  checkEq('重读新位置', reparsed.location, '上海');

  const selfClosingXml = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="2"/></rdf:RDF></x:xmpmeta>';
  const selfClosingUpdated = meta.serializeXmp({ rating: 4, title: 'self closing' }, selfClosingXml);
  check('自闭合 rdf:Description 可展开', /<rdf:Description[^>]*><dc:title>/.test(selfClosingUpdated), selfClosingUpdated);
  check('自闭合 Description 写回后 rating 正确', meta.parseXmp(selfClosingUpdated).rating === 4);

  const imagePath = path.join(tmp, 'photo.jpg');
  fs.writeFileSync(imagePath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const sidecarWrite = await meta.writeSidecar(imagePath, {
    title: 'Sidecar title', keywords: ['a', 'b'], rating: 4, source: 'PhotoStudio'
  });
  checkEq('写入 XMP sidecar', sidecarWrite.ok, true);
  check('sidecar 使用 .xmp 后缀', sidecarWrite.path.endsWith('photo.xmp'));
  const sidecarRead = await meta.readMetadata(imagePath);
  checkEq('读取 sidecar 来源', sidecarRead.source, 'sidecar');
  checkEq('读取 sidecar rating', sidecarRead.metadata.rating, 4);
  checkDeep('读取 sidecar keywords', sidecarRead.metadata.keywords, ['a', 'b']);

  const jpegOut = path.join(tmp, 'embedded.jpg');
  const embeddedWrite = await meta.writeEmbeddedJpeg(imagePath, {
    title: 'Embedded title', keywords: ['embedded'], rating: 5
  }, { output: jpegOut });
  checkEq('写 JPEG 内嵌 XMP', embeddedWrite.embeddedXmp, true);
  const embeddedRead = await meta.readMetadata(jpegOut, { embeddedOnly: true });
  checkEq('读取 JPEG 内嵌 XMP 来源', embeddedRead.source, 'embedded');
  checkEq('读取 JPEG 内嵌 title', embeddedRead.metadata.title, 'Embedded title');
  checkDeep('读取 JPEG 内嵌 keywords', embeddedRead.metadata.keywords, ['embedded']);
  checkEq('JPEG 隐私扫描识别内嵌 XMP', embeddedRead.privacy_flags.xmp_present, true);
  const iptcJpeg = path.join(tmp, 'embedded-iptc.jpg');
  await meta.writeEmbeddedJpeg(imagePath, { location: '上海' }, { output: iptcJpeg });
  const iptcJpegRead = await meta.readMetadata(iptcJpeg, { embeddedOnly: true });
  check('JPEG 隐私扫描识别 XMP 中的 IPTC 字段', iptcJpegRead.privacy_flags.iptc_present);
  const app13Iptc = jpegSegment(0xed, Buffer.concat([
    Buffer.from('Photoshop 3.0\0', 'latin1'),
    Buffer.from('8BIM', 'latin1'),
    Buffer.from([0x04, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
  ]));
  const iptcResourceJpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8]), app13Iptc,
    Buffer.from([0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9])
  ]);
  const iptcResourceFlags = meta.scanPrivacyMetadata(iptcResourceJpeg);
  check('JPEG 隐私扫描识别 APP13 IPTC 资源', iptcResourceFlags.iptc_present
    && !iptcResourceFlags.xmp_present);
  const dispatchOut = path.join(tmp, 'dispatch.jpg');
  const dispatchWrite = await meta.writeMetadata(jpegOut, { rating: 3 }, { embed: true, output: dispatchOut });
  checkEq('writeMetadata(embed:true) 分派到 JPEG 内嵌', dispatchWrite.embeddedXmp, true);

  const privacyJpeg = path.join(tmp, 'privacy-source.jpg');
  const gpsTiff = tiffWithGps();
  const app1Exif = jpegSegment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), gpsTiff]));
  const app2Icc = Buffer.concat([Buffer.from([0xff, 0xe2, 0x00, 0x18]), Buffer.from('ICC_PROFILE\0'), Buffer.alloc(10, 1)]);
  const comment = Buffer.concat([Buffer.from([0xff, 0xfe, 0x00, 0x06]), Buffer.from('GPS!')]);
  const privacyJpegBytes = Buffer.concat([
    Buffer.from([0xff, 0xd8]), app1Exif, app2Icc, comment,
    Buffer.from([0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9])
  ]);
  fs.writeFileSync(privacyJpeg, privacyJpegBytes);
  const privacyJpegRead = await meta.readMetadata(privacyJpeg, { embeddedOnly: true });
  check('JPEG 隐私扫描识别 EXIF', privacyJpegRead.privacy_flags.exif_present);
  check('JPEG 隐私扫描解析 EXIF GPS IFD', privacyJpegRead.privacy_flags.gps_present);
  check('JPEG 隐私扫描识别注释段', privacyJpegRead.privacy_flags.comment_present);
  const privacyJpegOut = path.join(tmp, 'privacy-clean.jpg');
  const privacyJpegResult = await meta.stripMetadata(privacyJpeg, { output: privacyJpegOut });
  const privacyJpegClean = fs.readFileSync(privacyJpegOut);
  checkEq('JPEG 元数据剥离成功', privacyJpegResult.ok, true);
  check('JPEG 剥离 EXIF 与注释', privacyJpegResult.stripped.includes('APP1') && privacyJpegResult.stripped.includes('COM'));
  check('JPEG 保留 ICC 色彩配置', privacyJpegClean.includes(Buffer.from('ICC_PROFILE\0')));
  check('JPEG 原图保持不变', fs.readFileSync(privacyJpeg).equals(privacyJpegBytes));
  const privacyJpegCleanFlags = meta.scanPrivacyMetadata(privacyJpegClean);
  check('JPEG 剥离后 EXIF/GPS/注释检测消失', !privacyJpegCleanFlags.exif_present
    && !privacyJpegCleanFlags.gps_present && !privacyJpegCleanFlags.comment_present);

  const pngChunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 4, 'latin1');
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  const privacyPng = path.join(tmp, 'privacy-source.png');
  const privacyPngBytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', Buffer.alloc(13)),
    pngChunk('eXIf', gpsTiff),
    pngChunk('tEXt', Buffer.from('Author\0Private')),
    pngChunk('tEXt', Buffer.from('Comment\0Private note')),
    pngChunk('iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta/>')),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
  fs.writeFileSync(privacyPng, privacyPngBytes);
  const privacyPngRead = await meta.readMetadata(privacyPng, { embeddedOnly: true });
  check('PNG 隐私扫描识别 eXIf', privacyPngRead.privacy_flags.exif_present);
  check('PNG 隐私扫描解析 eXIf GPS', privacyPngRead.privacy_flags.gps_present);
  check('PNG 隐私扫描识别文本块', privacyPngRead.privacy_flags.png_text_present
    && privacyPngRead.privacy_flags.comment_present);
  check('PNG 隐私扫描识别 XMP 文本块', privacyPngRead.privacy_flags.xmp_present);
  const privacyPngResult = await meta.stripMetadata(privacyPng, { output: path.join(tmp, 'privacy-clean.png') });
  const privacyPngClean = fs.readFileSync(privacyPngResult.path);
  check('PNG 剥离文本与 XMP 数据块', privacyPngResult.stripped.includes('tEXt') && privacyPngResult.stripped.includes('iTXt'));
  check('PNG 保留像素与结束数据块', privacyPngClean.includes(Buffer.from('IHDR')) && privacyPngClean.includes(Buffer.from('IEND')));
  const privacyPngCleanFlags = meta.scanPrivacyMetadata(privacyPngClean);
  check('PNG 剥离后 EXIF/GPS/文本/XMP 检测消失', !privacyPngCleanFlags.exif_present
    && !privacyPngCleanFlags.gps_present && !privacyPngCleanFlags.png_text_present
    && !privacyPngCleanFlags.comment_present && !privacyPngCleanFlags.xmp_present);
  const compressedBomb = zlib.deflateSync(Buffer.alloc(2 * 1024 * 1024, 0x41));
  const bombPng = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', Buffer.alloc(13)),
    pngChunk('zTXt', Buffer.concat([Buffer.from('Comment\0\0', 'latin1'), compressedBomb])),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
  const bombFlags = meta.scanPrivacyMetadata(bombPng);
  check('compressed PNG text chunks are bounded and still reported as text metadata',
    bombFlags.png_text_present === true && bombFlags.comment_present === true);

  const manifestItems = [
    { filePath: '/photos/a.jpg', metadata: { rating: 5, label: '绿色', keywords: ['人像', '户外'], title: 'A', description: '说明', creator: ['我'], source: 'PhotoStudio' } },
    { filePath: '/photos/b.jpg', metadata: { rating: 2, keywords: ['x,y'] } }
  ];
  const jsonManifest = JSON.parse(meta.toManifest(manifestItems, 'lightroom-json'));
  checkEq('Lightroom JSON 条目数', jsonManifest.length, 2);
  checkEq('Lightroom JSON 保留 rating', jsonManifest[0].rating, 5);
  const csvManifest = meta.toManifest(manifestItems, 'capture-one');
  check('Capture One CSV 含表头', csvManifest.startsWith('"FileName","Rating","ColorLabel"'));
  check('Capture One CSV 正确转义逗号', /"x,y"/.test(csvManifest));
  const manifestPath = path.join(tmp, 'manifest.json');
  const manifestWrite = await meta.writeManifest(manifestPath, manifestItems, 'json');
  checkEq('写入 Lightroom manifest', manifestWrite.ok, true);
  check('manifest 文件存在', fs.existsSync(manifestPath));

  console.log('\n── 4. Community recipe pack ──');
  const recipeDir = path.join(appDir, 'recipes');
  const communityFiles = fs.readdirSync(recipeDir).filter((name) => name.startsWith('community-') && name.endsWith('.json')).sort();
  check('社区配方至少 8 个', communityFiles.length >= 8, String(communityFiles.length));
  const knownRecipeTools = new Set([
    'photo_select_subject', 'photo_replace_background', 'photo_detect_text', 'photo_replace_text',
    'photo_redact_sensitive', 'photo_add_shape', 'photo_add_text', 'photo_apply_adjustment',
    'photo_set_layer_properties'
  ]);
  let recipeValid = true;
  for (const file of communityFiles) {
    let recipe;
    try { recipe = JSON.parse(fs.readFileSync(path.join(recipeDir, file), 'utf8')); }
    catch (err) { recipeValid = false; check('配方 JSON 可解析：' + file, false, err.message); continue; }
    if (recipe.schema_version !== 2 || !Array.isArray(recipe.steps) || recipe.steps.length === 0 || !recipe.author || !recipe.license) recipeValid = false;
    for (const step of Array.isArray(recipe.steps) ? recipe.steps : []) {
      if (!step || !knownRecipeTools.has(step.tool)) recipeValid = false;
    }
  }
  check('所有社区配方 schema/工具/署名完整', recipeValid);

  const passed = checks.length - failed;
  console.log('\n' + (failed === 0 ? 'PASS' : 'FAIL') + ' — interop tests: ' + passed + ' passed, ' + failed + ' failed, ' + checks.length + ' total');
  if (failed > 0) process.exitCode = 1;
}

main().finally(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});
