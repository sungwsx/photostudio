// PhotoStudio batch CLI E2E — real Electron --batch run with the built-in template.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const outDir = path.join(root, 'tests', 'out', 'batch-cli');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const inDir = path.join(outDir, 'in');
const outDir2 = path.join(outDir, 'out');
fs.mkdirSync(inDir, { recursive: true });
const appRequire = createRequire(path.join(appDir, 'package.json'));
const { PNG } = appRequire('pngjs');
const exe = appRequire('electron');
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
if (process.platform === 'win32') env.ELECTRON_NO_ATTACH_CONSOLE = '1';
function writePng(file, w, h, c) {
  const png = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) { png.data[i * 4] = c[0]; png.data[i * 4 + 1] = c[1]; png.data[i * 4 + 2] = c[2]; png.data[i * 4 + 3] = 255; }
  fs.writeFileSync(file, PNG.sync.write(png));
}
writePng(path.join(inDir, 'one.png'), 90, 60, [40, 90, 160]);
writePng(path.join(inDir, 'two.png'), 90, 60, [160, 90, 40]);
const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 400) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail)); }
const args = ['--batch', path.join(appDir, 'recipes', 'ecommerce-multi-size.json'), '--in', inDir, '--out', outDir2];
if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu');
const child = spawn(exe, [appDir, ...args], { cwd: appDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = ''; let stderr = '';
child.stdout.on('data', (d) => { stdout += d; });
child.stderr.on('data', (d) => { stderr += d; });
const code = await new Promise((resolve) => { const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve('timeout'); }, 180000); child.on('close', (c) => { clearTimeout(t); resolve(c); }); });
check('--batch exits with code 0', code === 0, 'exit=' + code + ' stderr=' + stderr.slice(-300));
const m = stdout.match(/PHOTOSTUDIO_BATCH (\{.*\})/s);
let result = null; try { result = m ? JSON.parse(m[1].trim()) : null; } catch (_) {}
check('--batch prints a PHOTOSTUDIO_BATCH JSON result with 6 outputs', Boolean(result) && result.ok === true && result.total === 6 && result.succeeded === 6, JSON.stringify(result && { total: result.total, succeeded: result.succeeded, failed: result.failed }).slice(0, 200));
const expected = ['one_1080x1080.png', 'one_800x800.png', 'one_1200x628.png', 'two_1080x1080.png', 'two_800x800.png', 'two_1200x628.png'];
const present = expected.filter((f) => fs.existsSync(path.join(outDir2, f)));
check('all six named outputs exist', present.length === 6, 'present=' + present.length + ' files=' + (fs.existsSync(outDir2) ? fs.readdirSync(outDir2).join(',') : 'missing'));
if (present.length === 6) {
  const b = fs.readFileSync(path.join(outDir2, 'one_1080x1080.png'));
  check('output dimensions match the template (1080×1080)', b.readUInt32BE(16) === 1080 && b.readUInt32BE(20) === 1080, b.readUInt32BE(16) + 'x' + b.readUInt32BE(20));
  const b2 = fs.readFileSync(path.join(outDir2, 'two_1200x628.png'));
  check('second template size is 1200×628', b2.readUInt32BE(16) === 1200 && b2.readUInt32BE(20) === 628, b2.readUInt32BE(16) + 'x' + b2.readUInt32BE(20));
}
const summary = { at: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length, total: checks.length, checks };
fs.writeFileSync(path.join(root, 'tests', 'out', 'batch-cli-results.json'), JSON.stringify(summary, null, 2));
console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
process.exitCode = summary.failed ? 1 : 0;
