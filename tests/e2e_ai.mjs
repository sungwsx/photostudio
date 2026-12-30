// PhotoStudio AI Assistant independent E2E — OpenAI Agents SDK harness via real Magpie gateway.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, 'app');
const require = createRequire(path.join(root, 'app', 'package.json'));
const { _electron: electron } = require('playwright');
const outDir = path.join(root, 'tests', 'out');
fs.mkdirSync(outDir, { recursive: true });
const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 500) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + detail)); }
const env = { ...process.env, PHOTOSTUDIO_DISABLE_AUTOSAVE: '1' }; delete env.ELECTRON_RUN_AS_NODE;
const electronPath = require('electron');
const electronApp = await electron.launch({ executablePath: electronPath, args: process.platform === 'linux' ? [appDir, '--no-sandbox'] : [appDir], cwd: appDir, env });
const page = await electronApp.firstWindow();
async function waitUntil(fn, timeout = 20000, arg = null) { const start = Date.now(); let last; while (Date.now() - start < timeout) { try { if (await page.evaluate(fn, arg)) return true; } catch (e) { last = e; } await page.waitForTimeout(200); } throw last || new Error('waitUntil timeout'); }
const consoleErrors = []; const pageErrors = []; const requests = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('request', (r) => requests.push(r.url()));

try {
  await waitUntil(() => window.__photoStudioReady === true, 30000);
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('photostudio.ai.')) localStorage.removeItem(k); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitUntil(() => window.__photoStudioReady === true, 30000);

  await page.locator('[data-testid="ai-open"]').click();
  await page.waitForTimeout(200);
  check('Agent tab opens the right-sidebar Agent view', await page.locator('[data-testid="ai-panel"]').isVisible());
  await waitUntil(() => window.PhotoStudioDebug.ai.state.status !== 'checking', 20000);
  const st = await page.evaluate(() => { const a = window.PhotoStudioDebug.ai.state; const p = document.getElementById('ai-panel'); const rp = document.getElementById('right-panel'); return { status: a.status, model: a.model, count: a.models.length, statusLabel: document.getElementById('ai-status').getAttribute('aria-label') || '', meta: document.getElementById('ai-model-meta').textContent, ctx: document.getElementById('ai-context').textContent, options: Array.from(document.querySelectorAll('#ai-model option')).map(o => o.value), inRight: rp.contains(p), panelW: Math.round(p.getBoundingClientRect().width), rightW: Math.round(rp.getBoundingClientRect().width) }; });
  check('Magpie connected via main-process IPC', st.status === 'connected' && /已连接/.test(st.statusLabel), JSON.stringify({ status: st.status, label: st.statusLabel }));
  check('model list populated from Magpie and defaults to auto/glm-5.2', st.count > 0 && st.model === 'auto/glm-5.2' && st.options.includes('auto/glm-5.2'), JSON.stringify({ count: st.count, model: st.model, first: st.options.slice(0, 3) }));
  check('Agent view is in-flow inside the 292px right sidebar', st.inRight && Math.abs(st.panelW - 292) <= 2 && Math.abs(st.rightW - 292) <= 2, JSON.stringify({ panelW: st.panelW, rightW: st.rightW }));
  check('AI context includes current document, layer, screenshot', /星云演示/.test(st.ctx) && /辉光/.test(st.ctx) && /截图/.test(st.ctx), st.ctx);
  await page.screenshot({ path: path.join(outDir, 'ai_panel_initial.png') });

  const before = await page.evaluate(() => { const D = window.PhotoStudioDebug; const d = D.activeDoc(); return { layers: d.layers.map(l => ({ name: l.name, type: l.type })), hist: d.history.map(h => h.label), histIndex: d.historyIndex }; });

  const prompt = "Brighten the image by about 25 and add a large centered title 'AURORA' near the top in white";
  await page.fill('[data-testid="ai-input"]', prompt);
  await page.click('[data-testid="ai-send"]');
  await waitUntil(() => window.PhotoStudioDebug.ai.state.running === true, 5000);
  check('send enters running state and shows Stop', await page.locator('[data-testid="ai-stop"]').isVisible());
  let sawStreaming = false;
  try { await waitUntil(() => { const a = window.PhotoStudioDebug.ai.state; const b = document.querySelector('[data-testid="ai-message-assistant"] .ai-bubble'); return a.running === true && b && b.textContent.trim().length > 0; }, 60000); sawStreaming = true; } catch (_) { sawStreaming = false; }
  check('assistant text streams in before the turn completes', sawStreaming);
  await waitUntil(() => window.PhotoStudioDebug.ai.state.running === false, 180000);
  await page.waitForTimeout(500);

  const after = await page.evaluate(() => { const D = window.PhotoStudioDebug; const d = D.activeDoc(); const tl = d.layers.find(l => l.type === 'text'); const tb = tl ? window.PhotoStudioEngine.textBounds(tl.text) : null; const msgs = D.ai.state.sessions.find(s => s.id === D.ai.state.sessionId)?.messages || []; const asst = msgs.filter(m => m.role === 'assistant'); const toolEls = Array.from(document.querySelectorAll('[data-testid="ai-tool-activity"]')); return { layers: d.layers.map(l => ({ name: l.name, type: l.type, text: l.text ? { text: l.text.text, x: l.text.x, y: l.text.y, align: l.text.align, fontSize: l.text.fontSize } : undefined })), hist: d.history.slice(0, d.historyIndex + 1).map(h => h.label), active: D.activeLayer().name, textCenter: tb ? tb.x + tb.w / 2 : null, textBounds: tb, assistantCount: asst.length, lastText: asst.length ? asst[asst.length - 1].text : '', tools: toolEls.length, toolOk: toolEls.every(e => e.dataset.ok === 'true'), ctx: document.getElementById('ai-context').textContent, statusLine: document.getElementById('ai-status-line').textContent, undo: Boolean(document.querySelector('[data-testid="ai-undo-turn"]')) }; });
  check('AI made real document changes through Agents SDK tool calls', after.layers.length === 3 && after.layers.some(l => l.type === 'text' && l.text && l.text.text === 'AURORA') && after.hist.includes('AI: 亮度/对比度') && after.hist.includes('AI: 添加文字'), JSON.stringify(after.layers));
  check('title is centred at document midpoint x=800', after.textCenter != null && Math.abs(after.textCenter - 800) < 3, JSON.stringify({ center: after.textCenter, bounds: after.textBounds }));
  check('tool activity rendered in chat', after.tools >= 2 && after.toolOk, String(after.tools));
  check('assistant final reply is present', after.assistantCount >= 1 && after.lastText.length > 10, after.lastText.slice(0, 200));
  check('context chip follows the new active text layer', /AURORA/.test(after.ctx) && /截图/.test(after.ctx), after.ctx);
  check('status line returns to idle after response', /本地网关/.test(after.statusLine), after.statusLine);
  check('history has both AI steps', after.hist.filter(x => x.startsWith('AI:')).length >= 2, JSON.stringify(after.hist));
  check('assistant message offers an Undo this turn checkpoint', after.undo);
  await page.screenshot({ path: path.join(outDir, 'ai_panel_after_edit.png') });

  // settings popover + step budget persistence
  await page.click('[data-testid="ai-settings"]');
  await page.waitForTimeout(120);
  const settings = await page.evaluate(() => { const a = window.PhotoStudioDebug.ai.state; const m = a.models.find((x) => x.id === a.model); const r = document.getElementById('ai-reasoning'); return { hidden: document.getElementById('ai-settings-menu').hidden, steps: document.getElementById('ai-max-steps').value, usage: document.getElementById('ai-context-usage').textContent, meta: document.getElementById('ai-model-meta').textContent, ownedBy: m ? m.ownedBy : '', levels: m ? m.reasoningLevels : [], depth: r ? { disabled: r.disabled, value: r.value, options: Array.from(r.options).map((o) => o.value) } : null }; });
  check('Run settings shows step budget, context usage and model meta', settings.hidden === false && settings.steps === '8' && /%/.test(settings.usage) && Boolean(settings.ownedBy) && settings.meta.includes('提供方 ' + settings.ownedBy), JSON.stringify(settings));
  check('thinking depth select lists the levels declared by the live gateway for the selected model', Boolean(settings.depth) && settings.levels.length > 0 && settings.depth.disabled === false && settings.depth.value === '' && settings.depth.options.join(',') === ['', ...settings.levels].join(','), JSON.stringify(settings.depth) + ' levels=' + settings.levels.join(','));
  if (settings.levels.length) {
    const pick = settings.levels[settings.levels.length - 1];
    await page.selectOption('[data-testid="ai-reasoning"]', pick);
    await page.waitForTimeout(100);
    const depthState = await page.evaluate(() => { const a = window.PhotoStudioDebug.ai.state; const r = document.getElementById('ai-reasoning'); const sel = document.getElementById('ai-model'); return { chosen: a.reasoning[a.model] || '', stored: JSON.parse(localStorage.getItem('photostudio.ai.reasoning.v1') || '{}')[a.model] || '', value: r.value, meta: document.getElementById('ai-model-meta').textContent, label: sel.options[sel.selectedIndex].textContent }; });
    check('choosing a thinking depth persists per model and shows in the model meta and option label', depthState.chosen === pick && depthState.stored === pick && depthState.value === pick && /思考 /.test(depthState.meta) && /思考 /.test(depthState.label), JSON.stringify(depthState));
    await page.selectOption('[data-testid="ai-reasoning"]', '');
    await page.waitForTimeout(100);
    const cleared = await page.evaluate(() => { const a = window.PhotoStudioDebug.ai.state; return { inState: Object.prototype.hasOwnProperty.call(a.reasoning, a.model), stored: localStorage.getItem('photostudio.ai.reasoning.v1') || '{}' }; });
    check('resetting the thinking depth to default clears the saved choice', cleared.inState === false && !cleared.stored.includes('"auto/glm-5.2"'), JSON.stringify(cleared));
  }
  await page.selectOption('[data-testid="ai-max-steps"]', '4');
  await page.waitForTimeout(100);
  const stepState = await page.evaluate(() => ({ steps: window.PhotoStudioDebug.ai.state.maxSteps, stored: localStorage.getItem('photostudio.ai.steps.v1') }));
  check('step budget is adjustable and persisted', stepState.steps === 4 && stepState.stored === '4', JSON.stringify(stepState));
  await page.selectOption('[data-testid="ai-max-steps"]', '8');
  await page.click('[data-testid="ai-settings"]');
  await page.waitForTimeout(100);

  // full screen chat
  await page.click('[data-testid="ai-expand"]');
  await page.waitForTimeout(200);
  const full = await page.evaluate(() => { const r = document.getElementById('right-panel').getBoundingClientRect(); return { expanded: window.PhotoStudioDebug.ai.state.expanded, w: Math.round(r.width), iw: innerWidth }; });
  check('Full screen chat expands over the workspace', full.expanded === true && full.w >= full.iw - 2, JSON.stringify(full));
  await page.click('[data-testid="ai-expand"]');
  await page.waitForTimeout(200);

  // new chat / history round-trip
  await page.locator('[data-testid="ai-new-chat"]').click();
  await page.waitForTimeout(200);
  check('New chat shows empty state', await page.locator('[data-testid="ai-empty"]').isVisible());
  await page.locator('[data-testid="ai-history"]').click();
  await page.waitForTimeout(200);
  const histItems = await page.locator('[data-testid="ai-history-item"]').count();
  check('History lists the past conversation', histItems >= 1, String(histItems));
  if (histItems) { await page.locator('[data-testid="ai-history-item"]').first().click(); await page.waitForTimeout(200); }
  const restored = await page.evaluate(() => document.querySelectorAll('[data-testid="ai-message-assistant"]').length);
  check('History restores the conversation', restored >= 1, String(restored));

  // per-turn Undo checkpoint
  await page.locator('[data-testid="ai-undo-turn"]').click();
  await page.waitForTimeout(300);
  const undone = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { histIndex: d.historyIndex, layers: d.layers.map(l => l.name), undo: Boolean(document.querySelector('[data-testid="ai-undo-turn"]')) }; });
  check('Undo this turn reverts the whole AI edit', undone.histIndex === before.histIndex && undone.layers.length === before.layers.length && !undone.undo, JSON.stringify(undone));
  await page.evaluate(() => { const D = window.PhotoStudioDebug; D.redo(); D.redo(); D.ai.renderChat(); });
  await page.waitForTimeout(200);

  // real destructive-tool approval flow
  await page.locator('[data-testid="ai-new-chat"]').click();
  await page.waitForTimeout(200);
  await page.fill('[data-testid="ai-input"]', 'Delete the Glow layer.');
  await page.click('[data-testid="ai-send"]');
  await waitUntil(() => !document.getElementById('dialog-ai-approval').hidden, 120000);
  const approval = await page.evaluate(() => ({ desc: document.getElementById('ai-approval-desc').textContent, args: document.getElementById('ai-approval-args').textContent, name: window.PhotoStudioDebug.ai.state.approval && window.PhotoStudioDebug.ai.state.approval.name }));
  check('destructive tool pauses for approval with a clear description', approval.name === 'delete_layer' && /删除图层“辉光”/.test(approval.desc) && /layer_id/.test(approval.args), JSON.stringify(approval));
  await page.screenshot({ path: path.join(outDir, 'ai_approval_modal.png') });
  await page.click('[data-testid="ai-approval-allow"]');
  await waitUntil(() => window.PhotoStudioDebug.ai.state.running === false, 180000);
  await page.waitForTimeout(500);
  const approved = await page.evaluate(() => { const d = window.PhotoStudioDebug.activeDoc(); return { layers: d.layers.map(l => l.name), hist: d.history.slice(0, d.historyIndex + 1).map(h => h.label), dialogHidden: document.getElementById('dialog-ai-approval').hidden }; });
  check('approval resumes and deletes the layer', !approved.layers.includes("辉光") && approved.hist.includes('AI: 删除图层') && approved.dialogHidden, JSON.stringify(approved));
  await page.screenshot({ path: path.join(outDir, 'ai_approval_after.png') });

  // compact layout with the Agent view open
  await electronApp.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setMinimumSize(800,500); w.setContentSize(1040,615); });
  await page.waitForTimeout(700);
  const compact = await page.evaluate(() => { const a = document.querySelector('[data-testid="ai-panel"]').getBoundingClientRect(); const s = window.PhotoStudioDebug.state; return { compact: s.compact, compactPanel: s.compactPanel, w: innerWidth, h: innerHeight, panelLeft: Math.round(a.left), panelRight: Math.round(a.right), panelW: Math.round(a.width), sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight }; });
  check('AI panel fits the 1040×615 compact window as a drawer', compact.compact === true && compact.compactPanel === 'agent' && compact.panelLeft >= 0 && compact.panelRight <= compact.w + 1 && compact.panelW <= 341 && compact.sw <= compact.w && compact.sh <= compact.h, JSON.stringify(compact));
  await page.screenshot({ path: path.join(outDir, 'ai_panel_1040.png') });

  // external network / error checks
  const ext = requests.filter(u => /^https?:/i.test(u));
  check('renderer made no HTTP(S) requests (AI traffic goes through main)', ext.length === 0, ext.join(', '));
  check('no page errors during AI flow', pageErrors.length === 0, pageErrors.join(' | '));
  check('no console errors during AI flow', consoleErrors.length === 0, consoleErrors.join(' | '));

  const summary = { at: new Date().toISOString(), passed: checks.filter(c=>c.ok).length, failed: checks.filter(c=>!c.ok).length, total: checks.length, checks, consoleErrors, pageErrors, externalRequests: ext };
  fs.writeFileSync(path.join(outDir, 'ai-e2e-results.json'), JSON.stringify(summary, null, 2));
  console.log('SUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
  process.exitCode = summary.failed ? 1 : 0;
} catch (err) {
  console.error('AI E2E THREW', err && err.stack || err);
  fs.writeFileSync(path.join(outDir, 'ai-e2e-results.json'), JSON.stringify({ checks, consoleErrors, pageErrors, requests, error: String(err && err.stack || err) }, null, 2));
  process.exitCode = 2;
} finally {
  await electronApp.close();
}
