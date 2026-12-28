# P0 Platform Module

`app/js/platform.js` is the dependency-free core for the P0 work in
`PhotoStudio-GitHub同类项目调研-2026-12-28.md` §7.1–7.4.

## Load

- Renderer: include `js/platform.js` after `js/engine.js`; use
  `window.PhotoStudioPlatform`.
- Node/MCP: `const Platform = require('./js/platform.js')`.

## Evidence bundle

```js
const bundle = Platform.createEvidenceBundle({
  document: { name: doc.name, width: doc.width, height: doc.height },
  before: { dataUrl: beforePng, data: beforeRgba.data, width, height },
  after: { dataUrl: afterPng, data: afterRgba.data, width, height },
  ocr_before: beforeText,
  ocr_after: afterText,
  tool_calls: calls,
  assertions: assertionResults,
  approvals,
  rollbacks
});
const check = Platform.verifyEvidenceBundle(bundle);
const json = Platform.exportEvidenceJson(bundle);
const html = Platform.exportEvidenceHtml(bundle);
```

For MCP, `photo_snapshot` / `photo_diff` feed the snapshot data directly into
`photo_edit_report` and `photo_export_report`. The HTML export is self-contained
and uses a strict CSP; previews are data URLs. The in-app evidence UI can
download HTML, JSON, `before.png`, `after.png` and `diff.png`, or roll back to
the captured history point.

## Permissions

```js
const permissions = new Platform.PermissionManager({ mode: 'draft' });
const decision = permissions.authorize('photo_export_image', {
  path: targetPath
});
if (!decision.allowed) {
  // return decision.approval_id to the UI; call approve() after user confirmation
}
```

The MCP server checks this manager before `photo_export_image`,
`photo_save_project`, `photo_batch_apply`, generation network access and
overwrite paths. Draft mode is the default; approval mode creates a single-use
approval token; controlled mode enforces granted paths; paused mode blocks agent
access. `app/runtime-state.js` persists the shared mode and roots so the main
window and MCP processes see the same policy; one-time approval tokens remain
in the MCP process that issued them.

`privacyPreview()` removes EXIF/GPS/thumbnail fields, and
`OriginalByteGuard` keeps an immutable original-byte copy for restore/hash
checks. `planOutputPath()` implements read-only-source and
`error/overwrite/rename/skip` conflict policies.

## Tool discovery

```js
const catalog = Platform.ToolCatalog.fromMcpTools(mcpTools);
const sheet = catalog.contactSheet('evidence');
const check = catalog.validateArgs('photo_diff', args);
```

Use `recommend()`/`contactSheet()` for context-trimmed tool discovery instead
of sending every tool to a model. `getGuide()` returns the
preview → measure → edit → verify → report/rollback loop.

## Observable batch tasks

```js
const store = new Platform.ObservableTaskStore({ concurrency: 2 });
store.add({ id: 'photo-1', name: 'photo-1', input: { path } });
await store.start(async (task, { signal, report, log }) => {
  report(20, 'opening');
  // run the batch step, honoring signal
  return { output_hash: hash };
});
const checkpoint = store.snapshot();
const reportHtml = store.exportReportHtml();
```

`pause()`, `cancel()`, `retry()`, `retryFailed()`, `rollback()` and
`restore()` cover the task lifecycle. The same state backs the loopback HTTP /
MCP worker and the UI task center. Task snapshots and UI control commands are
persisted atomically in `runtime-state.js`; live MCP processes poll control
commands. Historical tasks remain readable after the process exits, but
retrying them requires the live task context.

## Test

```bash
node tests/test-platform.mjs
```

## Windows verification

See [VERIFICATION-WINDOWS.md](VERIFICATION-WINDOWS.md): GitHub Actions `windows.yml` (unit / selftest / MCP + batch E2E / UI E2E) and the local `scripts/windows-smoke.ps1`.
