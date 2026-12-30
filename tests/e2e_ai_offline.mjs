// PhotoStudio AI Assistant offline E2E — unreachable Magpie gateway must degrade cleanly.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(root, 'app', 'package.json'));
const { _electron: electron } = require('playwright');
const env = { ...process.env, PHOTOSTUDIO_AI_BASE_URL: 'http://127.0.0.1:9/v1', PHOTOSTUDIO_DISABLE_AUTOSAVE: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const checks = [];
const check = (name, ok, detail='') => { checks.push({name, ok:!!ok, detail:String(detail).slice(0,300)}); console.log((ok?'PASS ':'FAIL ')+name+(ok?'':' | '+detail)); };
const electronPath = require('electron');
const app = await electron.launch({ executablePath: electronPath, args: process.platform === 'linux' ? [appDir, '--no-sandbox'] : [appDir], cwd: appDir, env });
const page = await app.firstWindow();
async function waitUntil(fn, timeout=15000) { const t=Date.now(); while(Date.now()-t<timeout){ try { if(await page.evaluate(fn)) return true; } catch{} await page.waitForTimeout(200);} return false; }
try {
  await waitUntil(() => window.__photoStudioReady === true, 30000);
  await page.locator('[data-testid="ai-open"]').click();
  const ok = await waitUntil(() => window.PhotoStudioDebug.ai.state.status === 'offline', 20000);
  const info = await page.evaluate(() => ({ status: window.PhotoStudioDebug.ai.state.status, label: document.getElementById('ai-status').getAttribute('aria-label') || '', bannerHidden: document.getElementById('ai-offline').hidden, msg: document.getElementById('ai-offline-msg').textContent, inputDisabled: document.getElementById('ai-input').disabled }));
  check('unreachable gateway shows Magpie offline', ok && info.status === 'offline' && /未连接/.test(info.label), JSON.stringify(info));
  check('offline banner is visible with a helpful message', info.bannerHidden === false && /Magpie|gateway|未连接|reachable/i.test(info.msg), info.msg);
  check('composer stays usable while offline', info.inputDisabled === false);
  await page.fill('[data-testid="ai-input"]', 'make it brighter');
  await page.click('[data-testid="ai-send"]');
  await waitUntil(() => { const a = window.PhotoStudioDebug.ai.state; return a.running === false && document.querySelector('[data-testid="ai-message-error"]'); }, 30000);
  const err = await page.evaluate(() => ({ running: window.PhotoStudioDebug.ai.state.running, errText: document.querySelector('[data-testid="ai-message-error"]')?.textContent || '', errCount: document.querySelectorAll('[data-testid="ai-message-error"]').length }));
  check('offline send shows an error message and returns idle', err.running === false && err.errCount >= 1 && err.errText.length > 10, JSON.stringify(err));
  console.log('SUMMARY', JSON.stringify({passed: checks.filter(c=>c.ok).length, failed: checks.filter(c=>!c.ok).length, total: checks.length}));
  const summary = { at: new Date().toISOString(), passed: checks.filter(c=>c.ok).length, failed: checks.filter(c=>!c.ok).length, total: checks.length, checks };
  fs.writeFileSync(path.join(root,'tests','out','ai-offline-results.json'), JSON.stringify(summary, null, 2));
  process.exitCode = checks.some(c=>!c.ok) ? 1 : 0;
} finally { await app.close(); }
