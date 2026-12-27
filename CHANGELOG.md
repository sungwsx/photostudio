# Changelog

## [1.3.0] — 2026-12-27

### Added

- **思考深度（reasoning effort）**：AI 助手「运行设置」新增「思考深度」下拉，按所选模型在 Magpie `/v1/models` 声明的 `reasoning_levels`（或 `supported_reasoning_levels`）列出可选档位（关闭 / 极低 / 低 / 中 / 高 / 超高 / 最高），默认「默认（模型自动）」不发送；按模型记住（`photostudio.ai.reasoning.v1`）。`ai:run` 把 `reasoning` 经 `Agent.modelSettings.reasoning.effort` 透传，Chat Completions 请求体带 `reasoning_effort`；未声明档位或不支持思考的模型禁用该下拉，运行中禁用。选中的档位显示在模型信息与模型下拉选项（`· 思考 高`）。`ai:summarize` 与 `ai:rank-photos` 保持模型默认。测试：`tests/test-ai-reasoning.mjs`（19 项，含真实 Agents SDK 对本地假网关请求体的 `reasoning_effort` 断言）、应用内 selftest 新增 8 项（**397 / 402**，1440 / 1040）、`tests/e2e_ai.mjs` 扩至 31 项（真实 Magpie 档位列表、按模型持久化与重置）。
- **极简 / 全功能界面风格**：顶栏新增可持久化的布局切换器（1040 紧凑宽度下全功能模式在文档标签栏右侧也有切换入口；「视图」菜单与原生菜单同样可切换）。极简模式只保留画布与 AI 助手，隐藏 Photoshop 风格的菜单、工具栏和面板，顶栏只留「打开 / 新建 / 导出 / 撤销 / 重做」最少入口，并提供打开照片、自然语言快捷指令、教程入口和导出引导；另有一排**离线可用的本地规则快捷调整**（更亮 / 更暗 / 更多对比 / 黑白 / 暖色 / 锐化 / 反相 / 撤销），不依赖 Magpie；全功能模式恢复完整工作区。
- **内置摄影教程**：新增离线教程阅读器（`app/tutorials.js` + `app/js/feature-tutorials.js`），包含 5 个分类、9 节原创中文教程，覆盖曝光三要素、对焦景深、构图、光线、色彩、人像、风光、后期工作流和导出备份；支持按标题与正文全文搜索，每节带练习、检查清单与 Adobe / Nikon / Canon / Cambridge in Colour 权威来源。
- 教程入口：顶栏「教程」、应用内「帮助 → 摄影教程…」和原生帮助菜单。教程完全内嵌，不打开外部页面。
- 测试：`tests/test-tutorials.mjs`（13 项）、`tests/e2e_ui_workspace_tutorials.mjs`（21 项）与 `tests/e2e_ui_modes.mjs`（25 项：界面风格 1440 / 1040、重载持久化、引导折叠与聊天区高度、AI 状态恢复、离线本地快捷调整、无外网请求）；应用内 selftest 扩至 **397 / 402**（1440 / 1040），新增「interface style」「tutorials」与思考深度断言。

## [1.2.0] — 2026-12-26

Three new capabilities: in-app auto-update from GitHub Releases, an AI best-photo
picker for bursts / same-scene shots, and a 25-filter offline filter gallery with
non-destructive filter adjustment layers. MCP grows to **55 tools** and the in-app
AI assistant to **39 tools**.

### Added — filter gallery (滤镜库)

- **25 offline preset filters** in `app/filters.js` (classic: vintage, sepia, noir, fade; film: film, lomo, polaroid; color: warm, cool, vivid, teal-orange, cyberpunk; artistic: sketch, comic, oil, posterize, halftone, emboss; fx: pixelate, mosaic, vignette, grain, soft-focus, sharpen, negative). Pure JS, deterministic, alpha-preserving; usable from Node (`require`) for unit tests.
- **滤镜 → 滤镜库…** dialog (`app/js/feature-filters.js`): category tabs, thumbnail grid, live dialog + canvas preview, 0–100 intensity slider, 当前图层 / 所有图层 scope, “创建为滤镜图层” non-destructive filter adjustment layer, cancel restores, apply pushes one undo step.
- Filter adjustment layers (`adjustment: { type: "filter", params: { filter, intensity } }`) render through `PS.applyAdjustment`, can be hidden / faded and re-edited from the properties panel (“编辑调整…”).
- AI tools `list_filters` / `apply_filter`; MCP tools `photo_list_filters` / `photo_apply_filter` (with `photo_pick_best`: MCP 52 → 55 tools, in-app 37 → 39).
- Tests: `tests/test-filters.mjs` (49 pure-Node checks) and `tests/e2e_filters.mjs` (48 Electron checks).
- Review fixes: filter card labels no longer clipped (`.filters-grid { grid-auto-rows: max-content }`); reopening a filter adjustment layer whose intensity is 0 keeps 0 instead of the filter default; E2E now asserts card-label visibility in the default and a compact window.

### Added — AI 选最佳照片

- **AI 选最佳照片（需求 2）**：一次选 2–30 张同场景照片，本机逐张评分并选出最佳保留。
  - `app/best-photo.js`：纯 JS / 离线 / 确定性评分引擎——清晰度（拉普拉斯方差，扣除噪声贡献）、曝光（平均亮度 + 过曝 / 死黑占比）、对比度、色彩丰富度（Hasler–Süsstrunk）、构图（显著性质心靠近中心 / 三分线 + 贴边惩罚 + 人像肤色提示）、噪点（平坦区残差）；同批相对清晰度加成；dHash 64 位连拍相似分组；可融合 AI 分数（60% AI + 40% 本地）；输出中文理由与警告。
  - UI：顶栏 **选最佳** 入口 + 文件菜单「选最佳照片…」+ `dialog-best-photo` 对话框：多选 / 拖入照片、缩略图卡片（排名、六项分数、理由、警告、AI 评语）、勾选保留、**AI 精排（Magpie）**（经主进程 IPC `ai:rank-photos` 调本机视觉模型，离线自动降级）、**打开保留为文档**、**另存保留照片…**（主进程 `photos:save-copies`，不覆盖同名文件）。
  - MCP：新增 **`photo_pick_best`**（与滤镜库合计 55 个工具）：`paths` 传 2–30 个本地图片绝对路径，只读不打开 / 不修改文档，返回 `best`、`ranking`（分数 / 理由 / 警告 / 相似照片）、`groups`。
  - 测试：`tests/test-best-photo.mjs` **44 / 44**；`tests/e2e_best_photo.mjs` **31 / 31**（真实 Electron，含假 Magpie AI 精排与离线降级）；MCP v1.1 E2E 增加 4 项 `photo_pick_best` 检查（**54 / 54**）。
  - 文档：README、MCP.md、USER_MANUAL.md、app/README.md、tests/README.md 更新。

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
