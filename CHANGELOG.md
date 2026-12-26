# Changelog

## [Unreleased]

### Added — 自动更新

- New main-process updater module (`app/updater.js`): queries the latest GitHub Release for
  `sungwsx/photostudio`, compares versions with semver, selects the asset for the current
  platform / architecture (`mac-x64` zip or dmg, `win-x64` zip), downloads it into a temp
  directory with progress events, and verifies the archive against the release's
  `SHA256SUMS.txt`. A checksum mismatch deletes the file and refuses installation.
- Packaged macOS installs stage the `.app` and spawn a detached helper that waits for the
  app to exit, swaps the bundle and relaunches it. Windows writes a PowerShell helper that
  waits, expands the zip, replaces the app folder and restarts. Development runs
  (`npm start`) only report “dev mode” and never replace the app.
- Delayed auto-check after launch (8 s, disabled in screenshot / selftest / MCP / batch
  modes), persisted “跳过此版本” (`updater.json` in `userData`), and manual
  “帮助 → 检查更新…” in both the native menu and the in-app Help menu.
- Update dialog (`#dialog-update`): current / latest version, release notes, download
  progress, 下载更新 / 立即安装并重启 / 跳过此版本 / 稍后 / 打开发布页. Offline and
  checksum failures show readable Chinese messages instead of throwing.
- IPC bridge (`updater:state` / `check` / `download` / `install` / `skip` /
  `open-release` plus the `updater:event` stream) in `main.js` and `preload.js`. The
  renderer makes 0 network requests — all GitHub access happens in the main process.
- Tests: `tests/test-updater.mjs` (63 pure-Node checks against a mock HTTP server) and
  `tests/e2e_ui_updater.mjs` (20 Playwright Electron checks with a mock Releases server);
  the in-app selftest grows to 369 / 374 checks (wide / compact) with update-dialog checks.

## [1.1.0] — 2026-12-24

The "verified agent editing" release. MCP grows from 22 to **52 tools**; the in-app
AI assistant can call 37 of them.

### Added — document model and verification

- `photo_get_document_state` now returns per-layer `index` and `bbox`, full text plus
  `text_style` (font, size, colour, alignment, anchor), `has_mask`, `group_id`,
  `adjustment`, `layer_count` and `groups`.
- Verified editing: `photo_snapshot`, `photo_list_snapshots`, `photo_restore_snapshot`,
  `photo_inspect` (mean colour, alpha coverage, content bbox, top colours, point
  samples, optional 16-bin histogram), `photo_assert` (size / pixel / region_color /
  no_red_boxes / layer_exists / layer_count / text_contains / history_contains, with
  `rollback_on_fail`), and `photo_diff` (against snapshot, previous or saved state).
- `photo_update_text` edits an existing text layer in place; `photo_resize_document`
  resizes (stretch keeps layers; cover / contain flatten).

### Added — layers, masks and groups

- Non-destructive **adjustment layers** (`photo_add_adjustment_layer`,
  `photo_update_adjustment_layer`; the adjust dialog has a “创建为调整图层” checkbox and
  the properties panel has “编辑调整…”).
- **Layer masks** from the current selection (`photo_add_mask`, `photo_remove_mask`;
  layer-actions mask button; properties actions).
- **Layer groups** (`photo_create_group`, `photo_set_group_properties`,
  `photo_set_layer_group`, `photo_remove_group`; group header rows with visibility and
  collapse; group selector in the properties panel).

### Added — local intelligence

- **Local OCR** (tesseract.js 7, chi_sim + eng traineddata bundled): `photo_detect_text`,
  `photo_replace_text` (in-place cover + matched text patch layer), `photo_redact_sensitive`
  (phone / ID / e-mail / long-number patterns, custom regex / keywords / all, pixelation
  on a “隐私打码” layer), and the in-app **OCR 改字** dialog + **隐私打码** command.
- **Local subject selection / background** (`photo_select_subject`, `photo_remove_background`,
  `photo_replace_background` with colour or image; border-colour flood fill, fully offline).
- **PSD import / export** (`photo_import_psd`, `photo_export_psd`, ag-psd + pngjs;
  16 blend modes, layers, visibility, opacity, groups flattened, composite written).

### Added — recipes, batch and integrations

- **Recipes**: `photo_apply_recipe`, `photo_list_templates`, `photo_batch_apply`;
  `app/recipes/*.json` ships six scene templates (ecommerce multi-size, WeChat cover,
  watermark, ID-photo background, privacy redaction, screenshot title bar). Supports
  `{{stem}}`, `{{doc_width}}`, `{{doc_height}}`, `{{last_layer_id}}`, `{{suffix}}`, custom vars.
- **Batch CLI**: `PhotoStudio --batch app/recipes/<name>.json --in <dir> --out <dir>`
  prints a `PHOTOSTUDIO_BATCH {...}` JSON summary.
- **Loopback Streamable HTTP MCP**: `--mcp-http --mcp-port 3845` (POST /mcp, GET /health;
  loopback-only, Host/Origin checked, session id header). Stdio remains the default.
- **MCP onboarding dialog** (top-bar “接入 MCP” button) with tabs for 豆包 / Claude Desktop /
  Cursor / Codex / HTTP, generated command and config, copy buttons.
- **Scene template dialog** with apply-to-current-document.
- New document tools: `photo_new_document`, `photo_close_document`, `photo_save_project`.

### Changed

- MCP tool count 22 → 52; in-app AI tool count 15 → 37 (all new tools available to the
  in-app agent too).
- New dependencies: tesseract.js 7 / tesseract.js-core 7 / chi_sim + eng traineddata,
  ag-psd 34.2.8, pngjs 7.0.0. Third-party notices updated.
- Version 1.1.0 (app, MCP serverInfo, macOS bundle, Windows package).
- README, MCP.md, USER_MANUAL and test docs updated; added RECIPES.md and
  docs/VERIFICATION-1.1.md.

### Tests (all green)

- In-app selftest 366/366 (1440) and 371/371 (1040); QA E2E 39/39.
- MCP: original 18/18, v1.1 feature suite **50/50**, loopback HTTP E2E **8/8**,
  HTTP unit 13/13, batch CLI **5/5**, UI v1.1 **14/14**, offline 4/4.
- OCR 42/42; PSD 111/111; real Magpie AI 28/28 and upload 16/16.

### Known limitations

- Local OCR is Tesseract — accurate on clean UI text, weaker on handwriting, tiny text,
  rotation or busy backgrounds. In-place replacement is best on flat-colour backgrounds.
- Subject selection is a border-colour flood fill (no neural matting): clean product
  shots work best; complex photos may need a manual selection or the eraser.
- PSD: RGB 8-bit regular layers; groups flattened, text becomes raster, masks/layer
  styles/vector shapes are not round-tripped.
- Adjustment layers apply to everything below them; they do not yet have per-layer masks
  or clipping.
- Windows build is still cross-built and not verified on Windows hardware.
- MCP HTTP is loopback-only and POST-only (no SSE GET stream).

## [1.0.0] — 2026-12-23

First public release.

### Added

- PhotoStudio: local, offline, Chinese-first Photoshop-style image editor built on
  Electron 45 + plain HTML/CSS/JS.
- Canvas engine: layers, selections (rectangle / ellipse / lasso), brush, eraser,
  bucket, text and shape layers, six adjustments, 40-step history, PNG/JPG export,
  `.pstudio` project format.
- Built-in AI assistant via OpenAI Agents SDK + local Magpie gateway: streaming,
  tool calls, approval for destructive edits, per-turn undo, context compaction,
  image/text attachments, red-box image replacement.
- MCP stdio server (`--mcp`) with 22 `photo_*` tools for Doubao, Claude Desktop,
  Cursor, Codex and other MCP clients.
- macOS x64 and Windows x64 builds (Windows cross-built, not yet tested on a real
  Windows machine).
- Chinese user manual (Markdown, HTML, PDF), Doubao setup guide, MCP protocol
  reference and AI harness architecture notes.
- Tests: in-app selftest 366/371, QA E2E 39, real Magpie E2E 28, upload E2E 16,
  offline 4, MCP E2E 18 (dev and packaged).
- Open-source repository files: MIT license, contribution guide, code of conduct,
  security policy, issue templates, CI workflow, link checker.

### Changed

- Test scripts now resolve the repository root from `import.meta.url` and use
  local devDependencies (Playwright, Electron) instead of machine-specific paths.
- Sample screenshot fixture replaced with a fully synthetic sample board (fictional
  print collection); replacement cover is a synthetic STARFALL print.

### Known limitations

- Not a full Photoshop: no PSD, layer masks, channels, paths, Camera Raw or
  generative fill.
- AI assistant calls editing tools only; it does not generate new imagery.
- MCP is stdio only; no HTTP/SSE transport.
- No autosave; closing a tab does not prompt to save.
- Windows build has not been verified on Windows hardware.
