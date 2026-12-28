/* PhotoStudio — RAW bridge (Node main-process, CommonJS).
 *
 * This module deliberately does not implement a RAW decoder. It discovers
 * user-installed command-line tools, builds shell-free argv arrays, writes
 * to an atomic temporary output, and keeps the original file untouched.
 */
'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const RAW_EXTENSIONS = Object.freeze([
  '.3fr', '.ari', '.arw', '.bay', '.cap', '.cr2', '.cr3', '.crw', '.dcr',
  '.dng', '.erf', '.fff', '.iiq', '.k25', '.kdc', '.mef', '.mos', '.mrw',
  '.nef', '.nrw', '.orf', '.pef', '.raf', '.raw', '.rw2', '.rwl', '.rwz',
  '.sr2', '.srf', '.srw', '.x3f'
]);

const RAW_EXTENSION_SET = new Set(RAW_EXTENSIONS);

const TOOL_DEFINITIONS = Object.freeze([
  {
    id: 'rawtherapee',
    name: 'RawTherapee CLI',
    executable: 'rawtherapee-cli',
    capabilities: ['convert', 'profile', 'tiff', 'png', 'jpeg'],
    knownPaths: [
      '/Applications/RawTherapee.app/Contents/MacOS/rawtherapee-cli',
      '/opt/homebrew/bin/rawtherapee-cli',
      '/usr/local/bin/rawtherapee-cli',
      '/usr/bin/rawtherapee-cli'
    ],
    license: 'GPL-3.0-or-later',
    docs: 'https://rawpedia.rawtherapee.com/Command-Line_Options'
  },
  {
    id: 'dcraw',
    name: 'dcraw',
    executable: 'dcraw',
    capabilities: ['convert', 'inspect', 'tiff'],
    knownPaths: ['/opt/homebrew/bin/dcraw', '/usr/local/bin/dcraw', '/usr/bin/dcraw'],
    license: 'GPL-2.0-or-later',
    docs: 'https://www.dechifro.org/dcraw/'
  },
  {
    id: 'raw-identify',
    name: 'LibRaw raw-identify',
    executable: 'raw-identify',
    capabilities: ['inspect'],
    knownPaths: ['/opt/homebrew/bin/raw-identify', '/usr/local/bin/raw-identify', '/usr/bin/raw-identify'],
    license: 'LGPL-2.1 / CDDL-1.0 (LibRaw)',
    docs: 'https://www.libraw.org/docs'
  },
  {
    id: 'rawmakase',
    name: 'RAWmakase CLI',
    executable: 'rawmakase',
    capabilities: ['convert', 'profile', 'tiff', 'png', 'jpeg'],
    knownPaths: ['/opt/homebrew/bin/rawmakase', '/usr/local/bin/rawmakase', '/usr/bin/rawmakase'],
    license: 'MIT (verify the installed release)',
    docs: 'https://github.com/storytold/rawmakase'
  }
]);

const TOOL_BY_ID = new Map(TOOL_DEFINITIONS.map((tool) => [tool.id, tool]));
const OUTPUT_FORMATS = new Set(['tiff', 'tif', 'png', 'jpeg', 'jpg']);

function isRawFile(filePath) {
  return RAW_EXTENSION_SET.has(path.extname(String(filePath || '')).toLowerCase());
}

function normalizeToolId(value) {
  const key = String(value == null ? '' : value).trim().toLowerCase();
  if (key === 'rawtherapee-cli' || key === 'rt') return 'rawtherapee';
  if (key === 'libraw') return 'raw-identify';
  return key;
}

function splitPathList(value) {
  return String(value || '')
    .split(path.delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function isExecutableFile(candidate) {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32') fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch (_) {
    return false;
  }
}

function findExecutable(tool, options = {}) {
  const override = options.executableOverrides && options.executableOverrides[tool.id];
  if (override) {
    const resolved = path.resolve(String(override));
    return isExecutableFile(resolved) ? resolved : null;
  }

  const names = process.platform === 'win32'
    ? [tool.executable + '.exe', tool.executable + '.cmd', tool.executable + '.bat', tool.executable]
    : [tool.executable];
  const searchDirs = splitPathList(options.searchPath == null ? process.env.PATH : options.searchPath);
  const known = Array.isArray(options.knownPaths) ? options.knownPaths : tool.knownPaths;

  for (const dir of searchDirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  for (const candidate of known) {
    if (isExecutableFile(candidate)) return path.resolve(candidate);
  }
  return null;
}

function cleanVersionLine(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';
  const withNumber = lines.find((line) => /\d+\.\d+(?:\.\d+)?/.test(line));
  return (withNumber || lines[0]).slice(0, 200);
}

function defaultRunner(executable, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: options.env || process.env,
      shell: false,
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timeoutMs = Math.max(1000, Number(options.timeoutMs || 120000));
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      reject(new Error('RAW 工具执行超时（' + timeoutMs + ' ms）。'));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (stdout.length < 2 * 1024 * 1024) stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 2 * 1024 * 1024) stderr += chunk.toString();
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: code == null ? 1 : code, signal: signal || null, stdout, stderr });
    });
  });
}

async function probeTools(options = {}) {
  const runner = options.runner || defaultRunner;
  const timeoutMs = Number(options.timeoutMs || 4000);
  const results = [];

  for (const tool of TOOL_DEFINITIONS) {
    const executable = findExecutable(tool, options);
    if (!executable) {
      results.push({
        id: tool.id,
        name: tool.name,
        executable: null,
        available: false,
        version: null,
        capabilities: tool.capabilities.slice(),
        license: tool.license,
        docs: tool.docs
      });
      continue;
    }

    let version = '';
    let available = true;
    let error = '';
    try {
      const result = await runner(executable, ['--version'], { timeoutMs });
      const code = Number(result && result.code);
      const output = [result && result.stdout, result && result.stderr].filter(Boolean).join('\n');
      version = cleanVersionLine(output);
      if (code !== 0 && !version) {
        available = false;
        error = (result && result.stderr || '版本探测失败').trim().slice(0, 300);
      }
    } catch (err) {
      available = false;
      error = err && err.message ? err.message : String(err);
    }

    results.push({
      id: tool.id,
      name: tool.name,
      executable,
      available,
      version: version || null,
      capabilities: tool.capabilities.slice(),
      license: tool.license,
      docs: tool.docs,
      ...(error ? { error } : {})
    });
  }
  return results;
}

function validateOutputPath(inputPath, outputPath) {
  const input = path.resolve(inputPath);
  const output = path.resolve(outputPath);
  if (input === output) throw new Error('RAW 输出不能覆盖原始文件：' + input);
  if (!outputPath || !path.basename(output)) throw new Error('输出路径无效。');
  return { input, output };
}

function sidecarPathFor(filePath) {
  const parsed = path.parse(path.resolve(filePath));
  return path.join(parsed.dir, parsed.name + '.xmp');
}

function sourceSidecarFor(inputPath) {
  const parsed = path.parse(path.resolve(inputPath));
  const candidates = [
    path.join(parsed.dir, parsed.name + '.xmp'),
    path.join(parsed.dir, parsed.name + '.XMP')
  ];
  return candidates.find((candidate) => {
    try { return fs.statSync(candidate).isFile(); } catch (_) { return false; }
  }) || null;
}

function normalizeOutputFormat(value) {
  const raw = String(value || 'tiff').toLowerCase();
  if (raw === 'tif') return 'tiff';
  if (raw === 'jpg') return 'jpeg';
  if (!OUTPUT_FORMATS.has(raw)) throw new Error('RAW 输出格式只能是 tiff、png 或 jpeg。');
  return raw;
}

function extensionForFormat(format) {
  if (format === 'jpeg') return '.jpg';
  if (format === 'png') return '.png';
  return '.tif';
}

function buildConversionPlan(toolId, options = {}) {
  const id = normalizeToolId(toolId);
  const tool = TOOL_BY_ID.get(id);
  if (!tool) throw new Error('未知 RAW 工具：' + toolId);
  if (!tool.capabilities.includes('convert')) throw new Error(tool.name + ' 只能读取元数据，不能转换 RAW。');

  const inputRaw = String(options.input || '').trim();
  if (!inputRaw) throw new Error('缺少 input（RAW 文件路径）。');
  if (!isRawFile(inputRaw)) throw new Error('输入不是受支持的 RAW 文件：' + inputRaw);
  const input = path.resolve(inputRaw);

  const format = normalizeOutputFormat(options.format);
  if (id === 'dcraw' && format !== 'tiff') {
    throw new Error('dcraw 桥接只直接输出 TIFF；PNG/JPEG 请使用 RawTherapee CLI 或 RAWmakase。');
  }

  let output;
  if (options.output) output = path.resolve(String(options.output));
  else {
    const outputDir = path.resolve(String(options.outputDir || path.dirname(input)));
    const parsed = path.parse(input);
    output = path.join(outputDir, parsed.name + '-developed' + extensionForFormat(format));
  }
  if (!path.extname(output)) output += extensionForFormat(format);
  validateOutputPath(input, output);

  const warnings = [];
  const args = [];
  let expectedOutputArg;

  if (id === 'rawtherapee') {
    args.push('-o', output);
    if (options.profile) args.push('-p', path.resolve(String(options.profile)));
    if (options.overwrite) args.push('-c');
    args.push(input);
    expectedOutputArg = output;
    if (options.width != null || options.height != null) {
      warnings.push('RawTherapee 的裁切与缩放由 PP3 profile 控制；width/height 不会作为命令行参数注入。');
    }
  } else if (id === 'dcraw') {
    args.push('-T', '-w', '-q', '3', '-o', '1', '-O', output, input);
    expectedOutputArg = output;
    if (options.width != null || options.height != null) {
      warnings.push('dcraw 桥接不会重采样；width/height 已忽略。');
    }
  } else if (id === 'rawmakase') {
    args.push('develop', input, '--output', output);
    if (options.profile) args.push('--profile', path.resolve(String(options.profile)));
    if (options.width != null) args.push('--width', String(Math.max(1, Math.round(Number(options.width)))));
    if (options.height != null) args.push('--height', String(Math.max(1, Math.round(Number(options.height)))));
    expectedOutputArg = output;
    warnings.push('RAWmakase CLI 参数随版本可能变化；执行前请用安装版本运行 --help 核对。');
  }

  if (args.some((arg) => /[\0\r\n]/.test(String(arg)))) throw new Error('命令行参数包含非法控制字符。');

  const sourceSidecar = options.preserveSidecar === false ? null : sourceSidecarFor(input);
  return {
    toolId: id,
    toolName: tool.name,
    executable: options.executable ? path.resolve(String(options.executable)) : null,
    input,
    output,
    format,
    args,
    expectedOutputArg,
    overwrite: options.overwrite === true,
    sidecar: sourceSidecar ? { source: sourceSidecar, target: sidecarPathFor(output) } : null,
    warnings,
    license: tool.license,
    shell: false
  };
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const handle = await fsp.open(filePath, 'r');
  try {
    for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk);
  } finally {
    await handle.close();
  }
  return hash.digest('hex');
}

async function verifyImageSignature(filePath, format) {
  const handle = await fsp.open(filePath, 'r');
  let head;
  try {
    const buffer = Buffer.alloc(8);
    const { bytesRead } = await handle.read(buffer, 0, 8, 0);
    head = buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
  if (format === 'png') {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (!head || head.length < 8 || !head.equals(signature)) throw new Error('RAW 工具输出不是有效 PNG。');
    return 'png';
  }
  if (format === 'tiff') {
    const little = head && head.length >= 4 && head[0] === 0x49 && head[1] === 0x49 && head[2] === 0x2a && head[3] === 0x00;
    const big = head && head.length >= 4 && head[0] === 0x4d && head[1] === 0x4d && head[2] === 0x00 && head[3] === 0x2a;
    if (!little && !big) throw new Error('RAW 工具输出不是有效 TIFF。');
    return 'tiff';
  }
  if (format === 'jpeg') {
    if (!head || head.length < 3 || head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) {
      throw new Error('RAW 工具输出不是有效 JPEG。');
    }
    return 'jpeg';
  }
  return null;
}

function replaceOutputArgument(args, originalOutput, temporaryOutput) {
  const next = args.slice();
  const index = next.indexOf(originalOutput);
  if (index < 0) throw new Error('内部错误：RAW 命令中没有找到输出参数。');
  next[index] = temporaryOutput;
  return next;
}

async function inspectSidecarTarget(sidecar, overwrite) {
  if (!sidecar) return { skip: true };
  if (path.resolve(sidecar.source) === path.resolve(sidecar.target)) return { skip: true };
  const sourceStat = await fsp.lstat(sidecar.source).catch(() => null);
  if (!sourceStat || sourceStat.isSymbolicLink() || !sourceStat.isFile()) {
    throw new Error('sidecar 源必须是普通文件：' + sidecar.source);
  }
  let targetStat = null;
  try { targetStat = await fsp.lstat(sidecar.target); }
  catch (err) { if (!err || err.code !== 'ENOENT') throw err; }
  if (targetStat && targetStat.isSymbolicLink()) throw new Error('sidecar 目标不能是符号链接：' + sidecar.target);
  if (targetStat && !targetStat.isFile()) throw new Error('sidecar 目标必须是普通文件：' + sidecar.target);
  if (targetStat && targetStat.nlink > 1) throw new Error('sidecar 目标不能是硬链接：' + sidecar.target);
  if (!overwrite && targetStat) {
    return { skip: true, skipped: '目标 sidecar 已存在' };
  }
  return { skip: false, targetStat };
}

async function copySidecar(sidecar, overwrite) {
  if (!sidecar) return null;
  if (path.resolve(sidecar.source) === path.resolve(sidecar.target)) return { path: sidecar.target, copied: false };
  const inspected = await inspectSidecarTarget(sidecar, overwrite);
  if (inspected.skip) {
    return { path: sidecar.target, copied: false, skipped: inspected.skipped || '源与目标 sidecar 相同' };
  }
  await fsp.mkdir(path.dirname(sidecar.target), { recursive: true });
  const temporary = sidecar.target + '.partial-' + process.pid + '-' + crypto.randomBytes(6).toString('hex');
  try {
    await fsp.copyFile(sidecar.source, temporary, fs.constants.COPYFILE_EXCL || 0);
    let currentStat = null;
    try { currentStat = await fsp.lstat(sidecar.target); }
    catch (err) { if (!err || err.code !== 'ENOENT') throw err; }
    if (currentStat && (currentStat.isSymbolicLink() || !currentStat.isFile() || currentStat.nlink > 1)) {
      throw new Error('sidecar 目标在复制期间变成了不安全的文件：' + sidecar.target);
    }
    if (currentStat && !overwrite) {
      await fsp.rm(temporary, { force: true }).catch(() => {});
      return { path: sidecar.target, copied: false, skipped: '目标 sidecar 已存在' };
    }
    try {
      await fsp.rename(temporary, sidecar.target);
    } catch (err) {
      if (!overwrite || !['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(err && err.code)) throw err;
      await fsp.rm(sidecar.target, { force: true });
      await fsp.rename(temporary, sidecar.target);
    }
  } catch (err) {
    await fsp.rm(temporary, { force: true }).catch(() => {});
    throw err;
  }
  return { path: sidecar.target, copied: true };
}

async function runConversion(plan, options = {}) {
  if (!plan || typeof plan !== 'object') throw new Error('runConversion 需要 buildConversionPlan 返回的计划。');
  const executable = plan.executable || (options.tool && options.tool.executable);
  if (!executable) throw new Error('未找到可执行的 RAW 工具：' + plan.toolId);
  if (!isExecutableFile(executable)) throw new Error('RAW 工具不可执行：' + executable);

  const inputStat = await fsp.stat(plan.input).catch(() => null);
  if (!inputStat || !inputStat.isFile()) throw new Error('RAW 输入文件不存在：' + plan.input);
  if (!plan.overwrite && fs.existsSync(plan.output)) {
    throw new Error('输出文件已存在（未启用 overwrite）：' + plan.output);
  }
  await inspectSidecarTarget(plan.sidecar, plan.overwrite);

  await fsp.mkdir(path.dirname(plan.output), { recursive: true });
  const parsed = path.parse(plan.output);
  const nonce = crypto.randomBytes(6).toString('hex');
  const temporaryOutput = path.join(parsed.dir, '.' + parsed.name + '.partial-' + process.pid + '-' + nonce + parsed.ext);
  const args = replaceOutputArgument(plan.args, plan.expectedOutputArg, temporaryOutput);
  const runner = options.runner || defaultRunner;

  try {
    const result = await runner(executable, args, {
      timeoutMs: options.timeoutMs,
      cwd: options.cwd || path.dirname(plan.input),
      env: options.env || process.env
    });
    if (!result || Number(result.code) !== 0) {
      const detail = [result && result.stderr, result && result.stdout].filter(Boolean).join('\n').trim().slice(0, 1000);
      throw new Error('RAW 转换失败（exit ' + (result && result.code) + '）' + (detail ? '：' + detail : ''));
    }
    const stat = await fsp.stat(temporaryOutput).catch(() => null);
    if (!stat || !stat.isFile() || stat.size === 0) throw new Error('RAW 工具没有生成输出文件。');
    const verifiedFormat = await verifyImageSignature(temporaryOutput, plan.format);
    const hash = await sha256File(temporaryOutput);
    try {
      await fsp.rename(temporaryOutput, plan.output);
    } catch (err) {
      if (!plan.overwrite || !['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(err && err.code)) throw err;
      await fsp.rm(plan.output, { force: true });
      await fsp.rename(temporaryOutput, plan.output);
    }
    const sidecar = await copySidecar(plan.sidecar, plan.overwrite);
    return {
      ok: true,
      input: plan.input,
      output: plan.output,
      format: verifiedFormat,
      bytes: stat.size,
      sha256: hash,
      sidecar,
      sourceUntouched: true,
      tool: plan.toolId,
      args,
      warnings: plan.warnings.slice()
    };
  } catch (err) {
    await fsp.rm(temporaryOutput, { force: true }).catch(() => {});
    throw err;
  }
}

async function inspectRawFile(filePath, options = {}) {
  const input = path.resolve(String(filePath || ''));
  if (!isRawFile(input)) throw new Error('输入不是受支持的 RAW 文件：' + filePath);
  const stat = await fsp.stat(input).catch(() => null);
  if (!stat || !stat.isFile()) throw new Error('RAW 文件不存在：' + input);

  let tool;
  if (options.tool) tool = options.tool;
  else {
    const tools = await probeTools(options);
    tool = tools.find((item) => item.id === 'raw-identify' && item.available)
      || tools.find((item) => item.id === 'dcraw' && item.available);
  }
  if (!tool || !tool.executable) {
    return {
      ok: false,
      input,
      bytes: stat.size,
      error: '未找到 raw-identify 或 dcraw；请安装 LibRaw / dcraw，或使用 RawTherapee 查看元数据。',
      install: ['macOS: brew install libraw', 'Debian/Ubuntu: sudo apt install libraw-bin', 'Windows: 安装 LibRaw 或 RawTherapee']
    };
  }
  const args = tool.id === 'raw-identify' ? ['-v', input] : ['-i', '-v', input];
  const runner = options.runner || defaultRunner;
  const result = await runner(tool.executable, args, { timeoutMs: options.timeoutMs || 15000 });
  const text = [result && result.stdout, result && result.stderr].filter(Boolean).join('\n').trim();
  return {
    ok: Number(result && result.code) === 0,
    input,
    bytes: stat.size,
    tool: tool.id,
    metadata: text.slice(0, 20000),
    ...(Number(result && result.code) !== 0 ? { error: text.slice(0, 1000) || 'RAW 元数据探测失败。' } : {})
  };
}

async function convertRaw(options = {}) {
  const tools = await probeTools(options);
  const id = normalizeToolId(options.tool || 'rawtherapee');
  const tool = tools.find((item) => item.id === id);
  if (!tool || !tool.available) {
    const available = tools.filter((item) => item.available).map((item) => item.id);
    return {
      ok: false,
      error: '未找到可用的 RAW 转换工具：' + id,
      available,
      guidance: rawBridgeGuidance()
    };
  }
  const plan = buildConversionPlan(id, { ...options, executable: tool.executable });
  return runConversion(plan, options);
}

function rawBridgeGuidance() {
  return {
    summary: 'PhotoStudio 通过本机外部 CLI 桥接 RAW，不自带 RAW 色彩科学，也不会修改原始文件。',
    install: {
      rawtherapee: 'macOS: brew install --cask rawtherapee；Windows: 安装 RawTherapee 后把 rawtherapee-cli.exe 加入 PATH',
      dcraw: 'macOS: brew install dcraw；Debian/Ubuntu: sudo apt install dcraw',
      libraw: 'macOS: brew install libraw；Debian/Ubuntu: sudo apt install libraw-bin',
      rawmakase: '从项目 Releases 安装 rawmakase，并把可执行文件加入 PATH'
    },
    recommended: ['rawtherapee', 'rawmakase'],
    safety: [
      '输入文件只读，输出永远写到新路径',
      '先写同目录临时文件，成功并校验签名后原子重命名',
      '默认不覆盖已有输出；overwrite=true 才替换输出',
      '原图旁同名 .xmp sidecar 默认复制到输出旁',
      '所有命令均使用 argv 数组 + shell:false，不拼接 shell 字符串'
    ]
  };
}

module.exports = {
  RAW_EXTENSIONS,
  TOOL_DEFINITIONS,
  isRawFile,
  probeTools,
  buildConversionPlan,
  runConversion,
  inspectRawFile,
  convertRaw,
  rawBridgeGuidance,
  sidecarPathFor,
  sha256File
};
