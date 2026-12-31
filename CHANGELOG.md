# Changelog

## [Unreleased]

### Fixed

- **Windows CI 与 Windows MCP stdio**：修复 Windows 纯 Node 权限测试硬编码 POSIX 路径、macOS 解压单测缺少 `unzip` 的跨平台失败，以及 UI E2E 在 1024 宽桌面误触发紧凑布局；Windows 新增 `mcp-stdio-bridge.js`，由同一个 `PhotoStudio.exe` 在 `ELECTRON_RUN_AS_NODE=1` 下启动隐藏的 loopback MCP 后端并转发 stdio JSON-RPC，绕开 Windows GUI 子系统无法稳定继承 stdin 管道的问题。App 配置向导、Windows 包示例、测试与 README / README.en / USER_MANUAL / MCP.md / DOUBAO_MCP_GUIDE.md 已同步。

## [1.6.0] — 2026-12-30

正式发布：[v1.6.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.6.0)。

### Added

- **自动保存、崩溃恢复与关闭保护**：`app/autosave.js` 以原子写入维护本机 `userData/autosave/session.json`，仅暂存 dirty 文档；最多 20 个文档、默认 256 MB / 7 天，校验 `.pstudio` 结构、拒绝 symlink 路径并隔离损坏文件。渲染层在编辑、历史切换、文档切换与保存后约 1 秒刷新暂存；下次启动可恢复全部未保存文档及其图层 / 像素 / 候选 / 评论状态（不恢复撤销历史），也可明确丢弃。
- **防误丢确认**：关闭未保存标签页时提供「保存并关闭 / 放弃更改 / 取消」；关闭窗口或退出时若有未保存文档，显示原生「暂存并退出 / 取消」保护，并在退出前等待暂存写入完成。`--mcp`、`--mcp-http`、`--batch`、`--watch`、`--selftest` 与 `--screenshot` 自动禁用，不影响自动化。
- **滤镜 `.cube` LUT 导入 + 滤镜包**：`app/filters.js` 新增 `.cube` 解析（1D / 3D、`TITLE`、`DOMAIN_MIN` / `DOMAIN_MAX`、`LUT_3D_INPUT_RANGE` / `LUT_1D_INPUT_RANGE`、`#` 注释、严格校验与中文报错）、3D 三线性插值 / 1D 线性插值与 0–100 强度混合；主进程把导入的 LUT 离线保存在 `userData/luts/*.cube`（`index.json` 保存显示名与类型，上限 64 个 / 单个 16 MB / 合计 128 MB，非法文件启动时跳过；目录、索引与 `.cube` 均 `lstat` 拒绝符号链接（导入、读取与移除一致），索引与 `.cube` 用临时文件 + rename 原子写入（覆盖已有 LUT 时若索引写入失败会恢复旧文件）；列表扫描同样受 64 个 / 128 MB 上限约束，旧 `{name}` 索引会解析一次并迁移为带类型 / 大小的缓存；长名称用「可读前缀 + hash」避免 40 字符截断碰撞，不同名同 slug 自动消歧，同名仍替换），`luts:list-sync` / `luts:list` 只返回元数据，单个 LUT 按需经 `luts:read` / `luts:read-sync` 读取并在渲染层首次使用时解析加载；`luts:import` / `luts:remove` 失败如实报错（仅 `ENOENT` 视为已移除），失败的 `lut_path` 调用回滚本次新导入（回滚失败时保留注册并在错误中说明），LUT 数据不可用时滤镜调整图层退化为原图；滤镜库新增「导入 .cube LUT…」按钮、LUT 分类标签、缩略图 / 实时预览 / 强度 / 滤镜调整图层（参数 `filter: "lut:<slug>"`）与「从库中移除」；AI `list_filters` / `apply_filter` 与 MCP `photo_list_filters` / `photo_apply_filter` 支持已导入 LUT 和 `lut_path`（一步导入并应用）；不新增工具数（MCP / 内置 AI / 模板仍为 102 / 51 / 18）。
- **配方断言与报告补全**：`photo_apply_recipe` 与批处理统一接受 `assertions` 的别名 `assert`（数组或单个对象，校验时归一化为 `assertions`，非法类型在 `photo_validate_recipe` 报错）；[RECIPES.md](RECIPES.md) 新增「断言与报告（配方 2.0 字段）」一节，说明 `assertions` / `on_fail` / `report`、批量 `batch-report.json` / `batch-report.html` 与 `photo_batch_report`、`photo_apply_recipe` 返回的 `assertions` / `report` / `rolled_back` 与证据包导出，并清理重复段落；不新增工具数（仍为 102 / 51 / 18）。

### Tests

- `tests/test-mcp-p2.mjs` **98 / 98**（+3：`assert` 别名校验归一化、`photo_apply_recipe` 经别名成功执行、别名断言失败触发回滚）。
- `tests/test-filters.mjs` **89 / 89**（+40：LUT 检查含解析 / 错误输入 / 1D 与 3D 插值 / DOMAIN / 强度 / alpha / 确定性 / 注册移除，以及长名称 hash slug、元数据桩 + 按需加载 / 同步 loader、未加载时报错）；`tests/e2e_filters.mjs` **80 / 80**（+32：LUT 导入拒绝与保存、LUT 分类 / 缩略图 / 实时预览、LUT 调整图层 + 编辑 + 撤销、AI / MCP `lut_path`、元数据列表与按需读取、LUT 库安全（长名碰撞、同 slug 消歧、符号链接目录 / 索引 / 文件拒绝（含移除）、只读目录移除失败、失败 `lut_path` 不留库、旧索引迁移、列表 64 个上限）、移除与恢复 25 款滤镜）。
- `tests/test-autosave.mjs` **16 / 16**、`tests/e2e_ui_autosave.mjs` **21 / 21**，并接入 Linux / Windows CI；新增 [docs/AUTOSAVE.md](docs/AUTOSAVE.md)，README / README.en / USER_MANUAL 同步行为与边界。

## [1.5.0] — 2026-12-29

正式发布：[v1.5.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.5.0)。

### Added

- **选片 2.0 深化**：上传 JPEG 时本地解析拍摄时间、快门、光圈、ISO 与曝光补偿；没有外部人脸事实时，用纯离线肤色连通域与明暗启发式输出最多 5 张脸的闭眼 / 表情 / 质量提示，并明确说明不是人脸识别模型。HDR / 包围曝光 / 全景组按 `sequenceId` 隔离并默认整组保留；快门 / 光圈 / ISO 优先于 `ExposureBias=0`，`similar_threshold` 会实际传入 Selection v2。
- **选片 → 修图 → 交付**：问题卡片可打开对应教程；安全且输入完整的问题提供「一键修」，在扁平副本上执行并展示前后评分、变化像素与平均亮度变化，可导出 PNG；曝光修复按实测 EV 自适应，并检查目标是否仍存在或引入新高光 / 曝光 / 阴影阻断问题。「修图并交付首选…」处理排名最高的保留照片并进入同一对比流程，原图与原始文档保持不变。
- **教程示例与验收**：9 篇教程各有离线原创 SVG 示例图、可访问描述和 `evaluation.assertions`；「试一试：打开示例图」会创建真实可编辑文档。曝光示例刻意偏暗，可演示断言失败 → 一键修 → 原图不变 → 导出。
- **安全边界**：自动修仅开放偏暗 / 偏亮、暗部剪切、轻微失焦等可验证像素动作；运动模糊、严重高光溢出、闭眼、构图、降噪、隐私脱敏与输入不完整的文字 / 色偏任务明确要求换帧、补参数或人工复核。

### Tests

- `tests/test-p1.mjs` **61 / 61**、`tests/test-tutorials.mjs` **18 / 18**、`tests/e2e_best_photo.mjs` **43 / 43**、`tests/e2e_ui_enhancements.mjs` **21 / 21**、`tests/e2e_mcp_v11.mjs` **55 / 55**。MCP / 内置 AI / 模板数量保持 **102 / 51 / 18**，未新增工具或模板。

## [1.4.0] — 2026-12-29

正式发布：[v1.4.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.4.0)。

### Added

- **P0 电商主图合规检查器（`feat/compliance`）**：`app/compliance.js` + MCP `photo_check_ecommerce_compliance` / `photo_fix_ecommerce_compliance`（最小边 / 1:1 / 白底 / 主体占比与居中 / 透明 / OCR 水印·促销文字 / 文件大小·格式；预设 generic·taobao·jd·amazon；一键修复 remove_background → 白底方图 contain 合成 → 复检）。测试 30/30、17/17。
- **P1 本地生成任务 + 多模型并排（`feat/generation-tasks`）**：`app/generation-tasks.js` + MCP `photo_edit_generate`（edit/inpaint/remove_object/outpaint/upscale）与 `photo_generate_candidates`（2–6 targets 并排候选 + 对比表）；结果作为新候选图层，不覆盖原图。测试 28/28、20/20。
- **P1 标注驱动 2.0 + 隐私体检（`feat/annotations-privacy`）**：`app/annotation-v2.js`（六色框/标记检测、inner、OCR 编号、replace/redact/fill/skip）+ `app/privacy-audit.js`（OCR 敏感文字 + 元数据风险 + 0–100 评分 + HTML 报告）；MCP `photo_detect_annotations` / `photo_apply_annotations` / `photo_privacy_audit` / `photo_privacy_redact`。测试 24/24、28/28、24/24。
- **P2 轻量目录 / 最近文件（`feat/catalog`）**：`app/catalog.js` + MCP `photo_scan_catalog` / `photo_recent_files`（尺寸解析、递归扫描、最近文件持久化）。测试 27/27、19/19。
- 工具总数：MCP **102 个**，内置 AI **51 个**，场景模板 **18 个**；README / README.en / MCP.md / app/package.json 同步。
- **P0 智能改字 / 锁版式改稿（`feat/smart-text`）**：新增 `app/js/text-style.js`（文字样式分析：投影扫描倾斜角 + 字簇精修、整行 NCC 候选字体排序（含带空格文本）、字号 / 字重 / 颜色 / 字距 / 竖向渐变背景估计、逐字 bbox、推荐字体优先同字重）；MCP 新增只读工具 **`photo_analyze_text_style`**（MCP **91 → 92**）；`photo_replace_text` 智能模式 `auto_style` / `keep_layout`（逐字排版到原字中心与基线，锁住版式）+ 自动校验（像素 diff 必须落在目标文字区域 ± 容差 + OCR 回读，`ocr:false` 可降级）+ 失败自动回滚；配方 **`smart-replace-text`**（模板 17 → 18）；UI：全功能 **文字 → 智能改字…**（「更多」菜单同项）、极简快捷操作「改字」、OCR 对话框「智能改字」开关；内置 AI 工具 **50 → 51**。测试 `tests/e2e_mcp_smart_text.mjs` **31 / 31**（4 张合成 fixture：不同字体 / 颜色 / 渐变背景 / 倾斜 / 渐变字 + 真实 7700 展板回归：样式分析、diff、`photo_assert text_contains`、配方与批处理）；selftest 406 / 406（1440）、411 / 411（1040）。
- **P0/P1/P2 平台基础（commit 5707926）**：`app/js/platform.js`（证据包、权限、工具发现、可观测批量任务）、`app/metadata.js`（EXIF/GPS/缩略图读取与剥离）、`app/raw-bridge.js`（RAW 桥接）、`app/generation-bridge.js`（本地生成模型桥接）、`app/selection-v2.js`（选片 2.0）、`app/learning-loop.js`（学-评-修）、`app/workflow-pack.js`（配方 2.0 / 技能包 / 品牌 profile）、`app/js/agent-bridge.js`（双向选择桥）、10 个 community 配方、`app/skills/photostudio-workflows/` 技能包、`docs/P0-PLATFORM.md` / `docs/P1-INTELLIGENCE.md` / `docs/COMMUNITY_TEMPLATES.md` / `docs/ENGLISH.md`。MCP 工具 **55 → 91**（证据包 `photo_edit_report`/`photo_export_report`、权限 `photo_permission_*`/`photo_approve_action`、工具发现 `photo_search_tools`/`photo_get_guide`、批量任务 `photo_task_*`/`photo_batch_report`、隐私 `photo_privacy_preview`/`photo_strip_metadata`、配方 2.0、候选、RAW/元数据/生成桥接等）；`--watch` 监听目录、`--batch` 写 `batch-report.json/html`。
- **P0/P1/P2 交互与安全闭环（Unreleased 本轮）**：
  - **P0**：证据包 UI 补全 HTML / JSON / before / after / diff 下载与回滚；新增 `app/runtime-state.js` 与 IPC，实现主窗口和 MCP 共享的权限、任务快照与控制命令；顶栏「审阅与隐私工作台」提供候选、评论、隐私、任务、权限五个页签；JPEG / PNG 容器级扫描覆盖 EXIF、GPS IFD、XMP、APP13 IPTC、注释与 PNG 文本块；模板执行改走安全配方引擎（校验、权限、快照、审批、失败回滚、回执）；新建图层自动暴露 `{{last_layer_id}}`。
  - **P1**：选最佳照片接入 Selection v2，新增题材预设、本机个人风格学习、逐张隐藏评分的盲评校准与分歧摘要；评论可锚定图层 / 选区并交给 AI；候选图层与评论随项目保存；教程新增「评估当前照片 → 生成练习配方 → 交给 AI 审阅」的学—评—修闭环；应用内 AI 工具 **39 → 50**。
  - **P2**：隐私体检显示检测到的风险标签并可导出安全副本；工作台提供 RAW、XMP / IPTC、Lightroom / Capture One、PSD 保真与生成模型桥接说明（实际调用经 MCP）；生成结果始终进入候选图层，不覆盖原像素。
  - **安全收紧**：配方审批节点统一作用于 `photo_apply_recipe` / `photo_batch_apply`；批处理内部能力带 `output_dir` / 审批路径范围，不能绕过草稿源文件保护、受控目录、覆盖策略或审批路径边界；直接导出 / 保存项目 / 导出 PSD 在草稿模式不覆盖已有目标。
  - 当前能力规模：**91 个 MCP 工具**、**50 个应用内 AI 工具**、**17 个场景模板（6 内置 + 11 社区）**；详细入口与边界见 `docs/P0-P1-P2-IMPLEMENTATION.md`。
- **Windows 验证**：新增 `.github/workflows/windows.yml`（`windows-latest` 四个 job：unit / selftest / mcp / ui）、`scripts/windows-smoke.ps1`（Windows 本机 `-Quick` / 默认 / `-Full` 冒烟）与 `docs/VERIFICATION-WINDOWS.md`（CI 说明、本机步骤、打包版手动验收清单、已知限制）。
- **打包修复**：macOS 打包脚本改为自动复制 `app/*.js`，Windows 交叉构建文档同步要求复制全部顶层模块，避免新增的 `runtime-state`、配方、互操作、合规与生成任务模块从安装包遗漏。
- 文档同步：README / README.en / MCP.md / DOUBAO_MCP_GUIDE.md / app/README.md 同步工具数 91、应用内工具 50、模板 17 与 P0/P1/P2 能力；新增 `docs/P0-P1-P2-IMPLEMENTATION.md`，`docs/P0-PLATFORM.md` 增加 Windows 验证链接。

## [1.3.1] — 2026-12-27

正式发布：[v1.3.1 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.3.1)。

### Fixed

- **自动更新下载链路**：主进程改用 Electron `net.request`（Chromium 网络栈），会遵循系统代理与平台 TLS 配置，并逐跳校验重定向地址，修复 GitHub Release 资产跳转到 `release-assets.githubusercontent.com` 后出现 `TLSV1_ALERT_INTERNAL_ERROR` 的问题。API、`SHA256SUMS.txt` 与安装包下载遇到可重试的临时网络 / TLS / HTTP 错误时最多尝试 3 次（指数退避）；下载中断会删除半包后重试，TLS / 代理 / 连接中断错误会显示可操作的中文提示。更新地址仍强制 HTTPS（仅测试用 loopback HTTP 例外）。
- **后台自动下载与重启确认**：打包版启动后的自动检查发现可安装新版本时，会在后台下载并校验；校验通过后才弹窗询问是否「重启并安装」，不会自动退出或替换应用。选择「稍后重启」会保留已下载并校验的安装包，之后可从「帮助 → 检查更新…」直接继续安装；下载或校验失败不会显示重启确认，并保留重试入口。
- 自动更新测试扩至 **99 / 99**（纯 Node）与 **29 / 29**（真实 Electron UI E2E），覆盖系统代理网络栈注入、Electron `net.request` 重定向 / 流式响应 / 响应体超时 / 取消适配器、并发检查 / 下载合并及 check/download 竞争、重试、TLS / 代理错误映射、HTTPS 重定向拒绝、自动下载、重启确认、稍后保留与重新打开、安装幂等、异步 helper 失败与 spawn 超时、安装准备失败恢复、跳过期间在途下载丢弃与跳过版本；真实 Electron `net.request` 已对 v1.3.0 资产完成 GitHub 下载并通过 SHA-256 校验，见 [docs/VERIFICATION-UPDATER.md](docs/VERIFICATION-UPDATER.md) 与 [docs/VERIFICATION-1.3.1.md](docs/VERIFICATION-1.3.1.md)。
- 兼容性：v1.3.0 及更早版本自带旧更新器，无法通过本次修复自更新；在 DNS / 系统代理导致旧 TLS 链路失败的机器上，需要手动安装一次 v1.3.1。系统代理完全不可用或 GitHub 被网络封禁时仍会下载失败，但会显示明确中文提示并保留重试 / 发布页入口。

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
