# PhotoStudio

**中文** · [English](README.en.md)

**本地、离线、中文优先、可被 Agent 调用的图像编辑器**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platform: macOS · Windows](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-2f7cf6)](#platforms)
[![MCP: 102 tools](https://img.shields.io/badge/MCP-102%20tools-8b5cf6)](MCP.md)
[![CI](https://github.com/sungwsx/photostudio/actions/workflows/ci.yml/badge.svg)](https://github.com/sungwsx/photostudio/actions/workflows/ci.yml)
[![Windows CI](https://github.com/sungwsx/photostudio/actions/workflows/windows.yml/badge.svg)](https://github.com/sungwsx/photostudio/actions/workflows/windows.yml)

PhotoStudio 是一个用 **Electron + 原生 HTML / CSS / JavaScript** 写的 Photoshop 风格图像编辑器：有真实的图层、选区、画笔、文字、形状、调整和历史记录；同时把同一套画布能力暴露成 **102 个 MCP 工具**，让豆包、Claude Desktop、Cursor、Codex 等 Agent 在对话里直接打开、编辑、验证、导出本地图片。

> 不是 Photoshop 的替代品，也不是图像生成器——它是一个**本地优先、可被 Agent 操作的图像工作台**。  
> 中文主用户界面；本仓库同时提供 [English README](README.en.md) 和完整中文[使用手册](USER_MANUAL.html)。

![PhotoStudio 主界面](review/photoStudio_1440x900.png)

## 为什么值得看

- **真的能编辑，不是只回一张图。** 图层、选区、画笔 / 橡皮 / 油漆桶、文字、矩形 / 椭圆、6 种调整、40 步历史、PNG / JPG 导出、`.pstudio` 项目格式。
- **Agent 原生。** `--mcp` 启动 stdio MCP server，**102 个 `photo_*` 工具**；另有 `--mcp-http` 本机 loopback Streamable HTTP。工具调用真实改动画布；隐藏窗口、无内嵌模型、无网络。
- **可验证的编辑。** 文档状态给出每层 bbox 与完整文字样式；`photo_snapshot` → 修改 → `photo_inspect` / `photo_assert` / `photo_diff`，断言失败可自动回滚。不是「改完说好了」，是「验过才算好」。
- **本地智能。** 离线 OCR（chi_sim + eng）识别 / 原位改字 / 隐私打码；本地主体选择、移除 / 替换背景；PSD 导入导出。全部在本机完成。
- **非破坏编辑。** 调整图层、图层蒙版、图层组；改完随时隐藏、调不透明度或再编辑。
- **AI 选最佳照片 2.0。** 一次选 2–30 张同场景照片，支持活动 / 人像 / 风光 / 鸟兽 / 商品题材；本机分析清晰度、运动模糊、EXIF 曝光、噪点、构图、逐脸闭眼 / 表情提示与连拍 / HDR / 包围序列保护；可「记住我的取舍」、做逐张隐藏评分的「盲评校准」，也可点「AI 精排」让本机 Magpie 视觉模型复评（离线自动降级）。问题卡片可直接查看对应教程、在独立副本上执行安全的一键修并比较前后像素，或进入「修图并交付」导出修复图。
- **25 款离线滤镜 + `.cube` LUT。** 滤镜 → 滤镜库…：缩略图实时预览、强度滑杆、应用到当前 / 所有图层，或存成非破坏滤镜调整图层；可导入 `.cube` LUT（1D / 3D，三线性插值，离线保存在本机 `userData/luts`，可随时移除，也能直接用作滤镜调整图层）；`photo_list_filters` / `photo_apply_filter`（支持已导入 LUT 与 `lut_path`）。
- **自动更新。** 打包版启动约 8 秒后静默检查 GitHub Releases（`sungwsx/photostudio`）；发现可安装新版本后通过系统代理在后台自动下载，`SHA256SUMS.txt` 校验通过才弹窗询问是否重启安装。也可「帮助 → 检查更新…」手动检查；macOS 退出后替换 `.app` 并重启、Windows 退出后解压替换并重启；支持「跳过此版本」。
- **配方与批处理。** 18 个场景模板（6 个内置 + 11 个社区 + 智能改字）+ `.psrecipe` 配方 2.0 + `--batch` CLI：AI 写一次配方，100 张图批量出；应用内执行模板会校验、审批、快照、失败回滚并生成回执。
- **可验证与可控。** 修改证据包可下载 HTML / JSON / 前后图 / 差异图并一键回滚；权限支持草稿 / 需批准 / 受控目录 / 暂停；任务中心可查看进度并暂停、继续、取消或重试批量任务。
- **审阅与隐私工作台。** 顶栏「审阅」集中提供候选方案比较、图层评论与 AI 交接、EXIF / GPS / XMP / IPTC 隐私体检、批量任务和共享权限；发布前可导出保留像素与 ICC 的隐私安全副本。
- **中文用户 / 豆包友好。** 全中文界面与文档，App 内「接入 MCP」向导覆盖豆包 / Claude Desktop / Cursor / Codex / HTTP；也带豆包分步接入指南。
- **内置 AI 助手。** OpenAI Agents SDK harness + 本机 Magpie 网关；流式、工具调用、破坏性操作审批、整轮撤销、上下文压缩。
- **两种界面风格。** 顶栏可随时切换「极简 / 全功能」：极简模式只保留画布和 AI 自然语言对话，适合不想学 Photoshop 操作的人；全功能模式保留完整工具栏、菜单和面板。
- **内置摄影教程。** 9 节原创中文教程，覆盖曝光、对焦、构图、光线、色彩、人像、风光、后期与导出；每节带本地示例图、可执行验收断言、「试一试」入口和全文搜索，在 App 内直接阅读，不跳转，参考 Adobe、Nikon、Canon、Cambridge in Colour 等权威来源。
- **学—评—修。** 教程内可对当前画布做本地分析，给出清晰度 / 曝光 / 构图 / 噪点评分、问题原因与修正建议；安全的问题可在独立副本上一键修并查看前后对比，运动模糊、闭眼、构图与降噪会明确提示换帧或人工复核，练习配方仍可交给 AI 审阅。
- **自动保存与崩溃恢复。** 编辑后约 1 秒将未保存文档原子写入本机 `userData/autosave/session.json`；下次启动若发现残留会话，会列出文档并让你选择恢复全部或丢弃。关闭未保存标签页会询问保存 / 放弃 / 取消；关闭窗口或退出前可「暂存并退出」，再启动继续恢复。自动暂存最多 20 个文档、默认保留 7 天，不保存撤销历史，也不上传任何内容。
- **开箱即用。** macOS 与 Windows x64 安装包、中文手册、截图、验证脚本；不要求用户装 Node。

## v1.6.0 新增：自动保存与崩溃恢复 · `.cube` LUT · 配方断言补全

- **自动保存与崩溃恢复**：`app/autosave.js` 原子维护 `userData/autosave/session.json`，最多暂存 20 个未保存文档、总大小默认 256 MB、保留 7 天；恢复图层、像素、文字 / 形状属性、蒙版、调整层、候选和评论，不恢复撤销历史。关闭未保存标签页时可保存 / 放弃 / 取消；关闭窗口或退出时可「暂存并退出」，并等待暂存写入完成。
- **`.cube` LUT 导入 + 本地滤镜库**：支持 1D / 3D、`DOMAIN_MIN/MAX`、`LUT_3D_INPUT_RANGE` / `LUT_1D_INPUT_RANGE`、三线性 / 线性插值与 0–100 强度混合；离线保存到 `userData/luts`，上限 64 个 / 单个 16 MB / 合计 128 MB，拒绝符号链接并使用原子写入。渲染层按需读取 LUT 元数据；失败 `lut_path` 会回滚新导入，不可用的滤镜调整层退化为原图。
- **配方断言与报告**：`photo_apply_recipe` 和批处理接受 `assertions` 的 `assert` 别名，校验时归一化；`RECIPES.md` 补全断言、失败策略、批量报告与证据包字段说明。
- **测试**：`tests/test-autosave.mjs` **16 / 16**、`tests/e2e_ui_autosave.mjs` **21 / 21**、`tests/test-filters.mjs` **89 / 89**、`tests/e2e_filters.mjs` **80 / 80**、`tests/test-mcp-p2.mjs` **98 / 98**；工具数保持 **102 MCP / 51 应用内 / 18 模板**。

## v1.5.0 新增：选片 2.0 深化与学—评—修闭环

- **选片 2.0 深化**：上传 JPEG 时在本机解析拍摄时间、快门、光圈、ISO 与曝光补偿；未提供外部人脸事实时，用纯离线肤色连通域与明暗启发式给出最多 5 张脸的闭眼 / 表情 / 质量提示，并明确标注「不是人脸识别模型」；显式传入的人脸事实始终优先。HDR / 包围曝光 / 全景组按 `sequenceId` 隔离并默认整组保留，不会因单张分数低而被淘汰。
- **从评分到交付**：每张照片的问题可跳转到对应教程，只有可安全执行的问题才显示「一键修」；修复在扁平副本上进行，原图与原始文档像素保持不变，并输出前后评分、像素变化与 PNG 导出。保留照片可走「修图并交付首选…」，直接处理排名最高的保留照片并进入修复副本和对比面板。
- **教程示例与验收**：9 篇教程各有离线原创 SVG 示例图、可访问描述和 `evaluation.assertions`；点击「试一试」会打开为真实可编辑文档。曝光示例刻意偏暗，可稳定演示「断言失败 → 一键修 → 原图不变 → 导出」。
- **安全边界**：自动修只开放偏暗 / 偏亮、暗部剪切、轻微失焦等可验证像素动作；运动模糊、严重高光溢出、闭眼、构图、降噪、隐私脱敏与输入不完整的文字 / 色偏任务不伪装成一键修，明确提示换帧、补参数或人工复核。
- **测试**：`tests/test-p1.mjs` **61 / 61**、`tests/test-tutorials.mjs` **18 / 18**、`tests/e2e_best_photo.mjs` **43 / 43**、`tests/e2e_ui_enhancements.mjs` **21 / 21**、`tests/e2e_mcp_v11.mjs` **55 / 55**。

## v1.4.0 新增：P0/P1/P2 平台与差异化能力

把海报 / 展板 / 截图里的旧文字原位换成新文字，自动沿用原来的版式：

- **样式分析（`photo_analyze_text_style`，只读）**：从 OCR 行的像素估计字号、字重、颜色、字距、倾斜角、背景（纯色或竖向渐变）和候选系统字体（按字形相关性 NCC 排序并给出推荐字体）；`min_font_score` 低于阈值时标记 `needs_manual_font`。可传 `index` / `match`（先 `photo_detect_text`）或 `bbox` + `text`。
- **智能替换（`photo_replace_text` 的 `auto_style: true` / `keep_layout: true`）**：按估计的字体 / 字号 / 字重 / 颜色 / 字距 / 倾斜 / 背景重绘；`keep_layout` 把每个新字放到原字中心与基线上，版式不变。字体、字号、颜色、字距、角度等仍可用参数覆盖。
- **自动校验与回滚**：替换后自动做像素 diff（改动必须落在目标文字区域 ± 容差内）和 OCR 回读（`ocr: false` 跳过 OCR，只保留 diff 校验）；校验失败自动回滚，返回 `ok:false, rolled_back:true`。
- **UI 入口**：全功能模式 **文字 → 智能改字…**（「更多」菜单同项）；极简模式快捷操作「改字」；OCR 改字对话框也有「智能改字（匹配样式与版式 + 自动校验）」开关。
- **批量配方**：`app/recipes/smart-replace-text.json`（`photo_apply_recipe` / `photo_batch_apply` / `--batch`），`vars.match` 指定旧文字、`vars.text` 是新文字。
- **回归案例**：展板照片「6000 万 → 7700 万用户」（`tests/e2e_mcp_smart_text.mjs`，**31 / 31**）：真实 OCR 行 → 样式分析（PingFang SC 600 / 32px / 字距 6.45 / 倾斜 -0.75° / 渐变背景）→ 逐字排版替换 → diff 校验（目标区域外 0 像素改动）→ `photo_assert text_contains` 复检 → 配方 / 批处理；合成图另覆盖不同字体、颜色、渐变背景、倾斜与渐变文字。

本轮在 v1.3.1 基础上补齐了从「能改图」到「可验证、可协作、可扩展」的闭环，已随 **v1.4.0** 发布：

- **P0 可信平台**：修改证据包、四档权限模型、工具发现 / 任务指南、可观测批量任务与任务中心、JPEG / PNG 容器级隐私体检、隐私副本导出、安全配方执行与回滚。
- **P1 智能协作**：选片 2.0（题材预设、个人风格学习、盲评校准）、候选方案比较、图层评论与选区交给 AI、配方 2.0 / 技能包、社区模板、教程「学—评—修」。
- **P2 互通桥接**：RAW 本机 CLI 显影、XMP / IPTC 与 Lightroom / Capture One 交接、ComfyUI / Ollama / LM Studio / OpenAI 兼容生成桥接、PSD 结构保真往返。
- 当前能力规模：**102 个 MCP 工具**、**51 个应用内 AI 工具**、**18 个场景模板**。
- 详细实现、入口与边界见 [docs/P0-P1-P2-IMPLEMENTATION.md](docs/P0-P1-P2-IMPLEMENTATION.md)。

## 1.3.1 新增：自动更新下载修复

- **修复 TLS / 系统代理下载失败**：主进程改用 Electron `net.request`（Chromium 网络栈），让更新检查、校验文件和安装包下载遵循系统代理，并逐跳校验重定向地址；API、`SHA256SUMS.txt` 和安装包下载遇到可重试的临时网络 / TLS / HTTP 错误时最多尝试 3 次（指数退避），TLS / 代理 / 连接中断会显示明确中文提示。
- **后台自动下载 + 重启确认**：自动检查发现可安装的新版本后会在后台下载并校验；校验通过才弹窗询问是否「重启并安装」，确认前不会退出或替换应用。「稍后重启」会保留已验证安装包。
- **兼容性**：v1.3.0 及更早版本仍带旧更新器，无法通过本次修复自更新；受本机 DNS / 代理影响时需要手动安装一次 v1.3.1 或更新版本（v1.4.0），或先修复系统代理 / DNS。验证记录见 [docs/VERIFICATION-1.3.1.md](<docs/VERIFICATION-1.3.1.md>)。

## 1.3.0 新增：极简界面 · 摄影教程 · 模型思考深度

- **极简 / 全功能界面切换**：顶栏的「极简 / 全功能」开关会记住选择（1040 紧凑宽度下，全功能模式在文档标签栏右侧也有切换入口）。极简模式隐藏 Photoshop 风格的工具栏、菜单和面板，自动展开 AI 助手，只保留「打开 / 新建 / 导出 / 撤销 / 重做」最少入口，并提供「打开照片 → 直接说需求 → 导出」的新手引导、自然语言快捷指令、教程入口，以及一排**本地快速调整**（更亮 / 更暗 / 更多对比 / 黑白 / 暖色 / 锐化 / 反相 / 撤销）——走本地规则，**Magpie 离线时也能用**；全功能模式恢复完整工作区。视图菜单也有「界面风格：极简 / 全功能」。
- **摄影教程模块**：顶栏「教程」或「帮助 → 摄影教程…」打开 App 内阅读器，包含 5 个分类、9 节原创中文教程、全文搜索、练习与检查清单，以及可核对的权威参考来源。内容随应用离线提供，不打开外部页面、不发起网络请求。
- **模型思考深度**：AI 助手「运行设置 → 思考深度」按所选模型在 Magpie 声明的档位动态列项，默认由模型自动决定；每个模型分别记住选择，并通过 Agents SDK 透传为 `reasoning_effort`。
- 测试：`tests/test-tutorials.mjs`（13 项）、`tests/test-ai-reasoning.mjs`（19 项）、`tests/e2e_ui_workspace_tutorials.mjs`（21 项）、`tests/e2e_ui_modes.mjs`（25 项）与 `tests/e2e_ai.mjs`（31 项）。

## 1.2.0 新增：自动更新 · AI 选最佳照片 · 滤镜库

- **自动更新**：启动约 8 秒后静默检查 GitHub Releases（`sungwsx/photostudio`），也可「帮助 → 检查更新…」手动检查；下载进度、`SHA256SUMS.txt` 校验，macOS 退出后替换 `.app` 并重启、Windows 退出后解压替换并重启；支持「跳过此版本」。
- **AI 选最佳照片**：一次选 2–30 张同场景照片，本机六项评分排序 + 中文理由 / 警告 + 连拍相似分组；可选本机 Magpie「AI 精排」（离线自动降级）；MCP `photo_pick_best`。
- **滤镜库**：25 款离线滤镜（经典 / 胶片 / 色彩 / 艺术 / 特效），实时预览、0–100 强度、当前 / 所有图层，或保存为非破坏滤镜调整图层；MCP `photo_list_filters` / `photo_apply_filter`。
- 1.2.0 发布时工具总数为 MCP **55 个**、内置 AI 助手 **39 个**；当前 main 已扩展到 MCP **102 个**、内置 AI 助手 **51 个**（含证据包/权限/任务/工具发现/配方 2.0/选片 2.0/RAW·元数据·生成桥接）。完整清单见 [MCP.md](MCP.md) 与 [CHANGELOG.md](CHANGELOG.md)。

## 1.1.0 新增：可验证的 Agent 编辑

- **文档模型**：`photo_get_document_state` 现在返回每层 `index` / `bbox`、完整 `text` + `text_style`、`has_mask`、`group_id`、`adjustment`、`layer_count` 与 `groups`。
- **可验证编辑**：`photo_snapshot` / `photo_list_snapshots` / `photo_restore_snapshot`；`photo_inspect`（平均色、alpha 覆盖、内容 bbox、主色、采样点、直方图）；`photo_assert`（size / pixel / region_color / no_red_boxes / layer_exists / layer_count / text_contains / history_contains，`rollback_on_fail`）；`photo_diff`。
- **非破坏图层**：调整图层（`photo_add_adjustment_layer` / `photo_update_adjustment_layer`）；蒙版（`photo_add_mask` / `photo_remove_mask`）；图层组（`photo_create_group` / `photo_set_group_properties` / `photo_set_layer_group` / `photo_remove_group`）。
- **本地智能**：`photo_detect_text` / `photo_replace_text` / `photo_redact_sensitive`；`photo_select_subject` / `photo_remove_background` / `photo_replace_background`；`photo_import_psd` / `photo_export_psd`。
- **配方 / 批处理 / HTTP**：`photo_apply_recipe` / `photo_list_templates` / `photo_batch_apply`；`PhotoStudio --batch`；`--mcp-http`；App 内「接入 MCP」与「场景模板与批处理…」对话框。
- 详细清单与测试结果见 [CHANGELOG.md](CHANGELOG.md) 与 [docs/VERIFICATION-1.1.md](docs/VERIFICATION-1.1.md)。

## AI 选最佳照片（1.2.0 新增）

连拍 / 多角度拍了十几张，不知道留哪张？

1. 点右上角 **选最佳**（或 文件 → 选最佳照片…），一次选择 2–30 张同场景照片，也可以直接把照片拖进对话框。
2. 本机逐张评分（0–100）并排序，第一名标 **推荐保留**：清晰度（拉普拉斯方差，扣掉噪点贡献）、曝光（平均亮度 + 过曝 / 死黑占比，JPEG 还会读取 EXIF 曝光事实）、对比度、色彩丰富度、构图（主体是否靠近中心 / 三分线、是否贴边）、噪点；每张卡片给出六项分数、中文理由、问题与修复入口。若画面中检测到肤色候选区域，还会显示逐脸闭眼 / 表情启发式提示——它只作参考，不是人脸识别模型。
3. 可选 **AI 精排（Magpie）**：把候选缩略图经本机 Magpie 视觉模型复评（只走主进程 IPC，不上传云端），与本地评分合并（AI 60% + 本地 40%）；Magpie 不在线时自动保留本地评分并提示，不影响使用。
4. 每张卡片的问题可点 **查看教程**；只有可安全执行的问题才提供 **一键修**。修复会在独立副本上运行，显示前后评分、变化像素与平均亮度变化，并可导出修复 PNG。勾选要保留的照片后，可 **打开保留为文档**、**修图并交付首选…** 或 **另存保留照片…**（复制原图到所选文件夹，不覆盖已有文件）。默认只勾选最佳一张；HDR / 包围曝光 / 全景组会整组保护，相似连拍则分组提示。

评分引擎 `app/best-photo.js` 是纯 JS、完全离线、确定性函数，可单独跑单元测试；同样的能力也通过 MCP 工具 **`photo_pick_best`** 暴露给 Agent（传本地路径数组，只读不打开文档）：

```json
{ "name": "photo_pick_best", "arguments": { "paths": ["/Users/me/Pictures/burst-1.jpg", "/Users/me/Pictures/burst-2.jpg", "/Users/me/Pictures/burst-3.jpg"] } }
```

返回 `best`（推荐保留的照片 + 分数 + 理由）、`ranking`（每张的六项分数、理由、警告、相似照片）与 `groups`。详见 [MCP.md](MCP.md)。

## 两种主要玩法

### 1）手动编辑 / 内置 AI 助手

打开 App → 打开一张 PNG / JPG / WebP → 在左侧工具或右侧 AI 助手修改 → 导出 PNG / JPG。

- 手动编辑不需要网络、不需要模型。
- 内置 AI 助手需要本机 **Magpie** 网关（默认 `127.0.0.1:3425`，默认模型 `auto/glm-5.2`）；它会读取当前画布截图并调用 PhotoStudio 工具。
- 详见 [AI_HARNESS.md](AI_HARNESS.md) 和 [USER_MANUAL.md](USER_MANUAL.md)（或 [HTML 阅读版](USER_MANUAL.html)）。

### 2）豆包 / Claude / Cursor / Codex 通过 MCP 调用

```bash
# macOS（打包后）
./PhotoStudio.app/Contents/MacOS/PhotoStudio --mcp

# Windows（PowerShell，解压后）
$env:ELECTRON_RUN_AS_NODE = "1"; & "C:\PhotoStudio\PhotoStudio-win-x64\PhotoStudio.exe" "C:\PhotoStudio\PhotoStudio-win-x64\resources\app\mcp-stdio-bridge.js"

# 源码目录
cd app && npm run mcp
```

然后在支持 stdio MCP 的客户端里使用下面配置（macOS 用 `--mcp`；Windows 用随包附带的 `mcp-stdio-bridge.js`）：

```json
{
  "mcpServers": {
    "photostudio": {
      "command": "C:\\PhotoStudio\\PhotoStudio-win-x64\\PhotoStudio.exe",
      "args": ["C:\\PhotoStudio\\PhotoStudio-win-x64\\resources\\app\\mcp-stdio-bridge.js"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1"
      }
    }
  }
}
```

Windows GUI Electron 不能稳定继承客户端的 stdin 管道。`ELECTRON_RUN_AS_NODE=1` 让同一个 `PhotoStudio.exe` 运行内置桥接脚本，再启动隐藏的 loopback MCP 后端并转发 JSON-RPC；不需要另装 Node。App 的「接入 MCP」向导会自动生成完整配置。

豆包详细步骤（不同版本菜单名不同）见 [DOUBAO_MCP_GUIDE.md](DOUBAO_MCP_GUIDE.md)；协议、102 个工具、返回格式见 [MCP.md](MCP.md)。  
也可以用本机 HTTP：`PhotoStudio --mcp-http --mcp-port 3845` → `http://127.0.0.1:3845/mcp`（仅 loopback）。App 右上角 **接入 MCP** 有各客户端向导。

### 3）配方 / 批处理

```bash
# macOS（打包后）——6 个内置场景模板见 app/recipes/
./PhotoStudio.app/Contents/MacOS/PhotoStudio --batch app/recipes/ecommerce-multi-size.json \
  --in ~/Pictures/in --out ~/Pictures/out
```

配方 = JSON 步骤数组（`{tool, args}`）+ 可选多尺寸 outputs + `{{stem}}` 等变量。  
详见 [RECIPES.md](RECIPES.md)：电商主图三尺寸、公众号封面、批量水印、证件照换底、截图隐私打码、截图标题栏。

## 功能一览

| 模块 | 内容 |
| --- | --- |
| 图层 | 新建、复制、删除、重命名、显隐、不透明度、16 种混合模式、上移/下移 |
| 选区 | 矩形 / 椭圆 / 套索；新建 / 添加 / 减去 / 交叉；羽化；抗锯齿；反选；清除选中像素；裁剪到选区 |
| 工具 | 移动、选框、套索、裁剪、吸管、画笔、橡皮擦、油漆桶、文字、矩形/椭圆、抓手、缩放 |
| 调整 | 亮度/对比度、色相/饱和度、反相、黑白、高斯模糊、锐化；当前图层 / 所有图层 |
| 滤镜库 | 25 款离线滤镜（经典 / 胶片 / 色彩 / 艺术 / 特效）；强度 0–100；缩略图 + 实时预览；当前图层 / 所有图层 / 滤镜调整图层；导入 `.cube` LUT（1D / 3D，本机滤镜库，上限 64 个 / 合计 128 MB，可移除） |
| 文字 / 形状 | 独立可编辑文字图层（字体、字号、粗斜体、颜色、对齐）；矩形 / 椭圆形状层 |
| 文件 | PNG / JPG / WebP 打开；PNG / JPG 导出；`.pstudio` 项目保存 / 另存 / 打开；拖拽打开 |
| 历史 | 最多 40 步；点击跳转；撤销 / 重做；AI 轮次 checkpoint「撤销本轮」 |
| 内置 AI | 上传图片 / 文本（最多 6 个）；红框换图；审批；上下文压缩；步数预算；按模型设定思考深度；51 个工具可用 |
| 可验证编辑 | `photo_snapshot` / `photo_inspect` / `photo_assert` / `photo_diff`；断言失败可回滚；文档状态含 bbox / text_style |
| 非破坏编辑 | 调整图层；从选区创建图层蒙版；图层组（显隐 / 折叠 / 分组） |
| 选最佳照片 | 2–30 张同场景照片评分（清晰度 / 运动模糊 / 曝光 / 噪点 / 构图 / 人脸 / 连拍保护）、题材预设、记住取舍、盲评校准、连拍相似分组、AI 精排（本机 Magpie，离线降级）、保留勾选 / 另存副本 / 打开为文档 |
| 审阅与隐私 | 候选方案比较；图层评论与选区交给 AI；JPEG / PNG EXIF / GPS / XMP / IPTC 风险预览与隐私副本；任务进度与控制；共享权限模式与受控目录 |
| 本地智能 | 离线 OCR（chi_sim + eng）识别 / 原位改字 / 隐私打码；主体选择、移除背景、替换背景 |
| PSD | 导入 / 导出分层 PSD；未编辑导入保留原结构（组、文字、蒙版、调整图层、效果与混合模式），编辑后默认安全展平 |
| 配方 / 批处理 | `.psrecipe` 配方 2.0、18 个场景模板（6 内置 + 11 社区 + 智能改字）、安全校验 / 审批 / 回滚 / 回执、`photo_apply_recipe` / `photo_batch_apply`、`--batch` CLI |
| MCP | 102 个 `photo_*` 工具（含智能改字 / 电商合规 / 生成任务 / 标注隐私 / 目录）；stdio + 本机 loopback Streamable HTTP（`--mcp-http`）；App 内接入向导 |
| 自动更新 | 检查 GitHub Releases 最新版本（semver 比较）、按平台 / 架构选包、系统代理下载、自动重试、`SHA256SUMS.txt` 校验、校验后询问是否重启安装；可“跳过此版本” |

## 安装 / 运行

### 下载安装包

预编译包在 [GitHub Releases · v1.6.0](https://github.com/sungwsx/photostudio/releases/tag/v1.6.0)（本仓库不提交二进制文件）：

- macOS 13+（Intel x64）：`PhotoStudio-1.6.0-mac-x64.dmg` 或 `...zip`
- Windows 10/11 x64：`PhotoStudio-1.6.0-win-x64.zip`
- 旧版仍在 [v1.5.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.5.0)、[v1.4.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.4.0)、[v1.3.1 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.3.1)、[v1.3.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.3.0)、[v1.2.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.2.0)、[v1.1.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.1.0) 和 [v1.0.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.0.0)。

> Windows 包仍是从 macOS 交叉构建的，但已新增 **Windows CI（`windows.yml`，`windows-latest`）与本机冒烟脚本 `scripts/windows-smoke.ps1`**；首次真机运行结果待补（见 [docs/VERIFICATION-WINDOWS.md](docs/VERIFICATION-WINDOWS.md)）。首次运行可能被 SmartScreen 拦（更多信息 → 仍要运行）。macOS 包为 ad-hoc 签名，首次可能需右键 → 打开。

打包版内置更新器：启动约 8 秒后自动检查一次（可在“帮助 → 检查更新…”手动检查），发现可安装的新版本后会通过系统代理在后台下载；`SHA256SUMS.txt` 校验通过后才弹窗询问是否“重启并安装”，确认前不会退出或替换应用。“稍后重启”会保留已下载安装包，“跳过此版本”会被记住。更新器只在主进程访问 GitHub，渲染层不发起任何网络请求；`npm start` 开发模式下只下载校验并提示，不会替换应用。

### 从源码运行

需要 Node.js ≥22.12（测试环境为 Node 24）与 npm。

```bash
cd app
npm ci
npm start
```

> 如果 shell 全局导出了 `ELECTRON_RUN_AS_NODE=1`，`npm install` 的 postinstall 会 patch Electron shim 去掉它（见 `app/scripts/patch-electron-env.js`）。否则 Electron 会被当成 Node 启动。
>
> 如果 `npm ci` 后 `node_modules/electron/dist` 不存在（网络或 npm 脚本策略问题）：运行 `node node_modules/electron/install.js`；GitHub 不通时可加 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 再运行。

打包 macOS 应用：

```bash
cd app
npm run package   # → app/dist/PhotoStudio.app
```

Windows 安装包目前通过 macOS 上的 Electron win32-x64 运行时交叉打包；步骤见 [docs/PUBLISHING.md](docs/PUBLISHING.md)。

## 验证与测试

| 测试 | 结果 | 说明 |
| --- | --- | --- |
| 应用内 selftest（1440 / 1040） | **406 / 406** · **411 / 411** | 真实 Electron 窗口，UI + 画布 + 工具 + 附件 + AI fake（含思考深度）+ 更新对话框 + 极简界面 + 教程阅读器（分类 / 切换 / 搜索 / 离线来源 / Esc） |
| 打包版 selftest（1.6.0） | **406 / 406** | packaged macOS app（1440×900） |
| 打包版 selftest（1.5.0） | **406 / 406** | packaged macOS app（1440×900） |
| 打包版 selftest（1.4.0） | **406 / 406** | packaged macOS app（1440×900） |
| 打包版 selftest（1.3.1） | **397 / 397** | packaged macOS app（1440×900） |
| 打包版 MCP E2E（1.6.0） | **18 / 18** · **55 / 55** · **8 / 8** | packaged macOS app：原流程 + v1.1 + HTTP |
| 打包版 MCP E2E（1.5.0） | **18 / 18** · **55 / 55** · **8 / 8** | packaged macOS app：原流程 + v1.1 + HTTP |
| 打包版 MCP E2E（1.4.0） | **18 / 18** · **54 / 54** · **8 / 8** | packaged macOS app：原流程 + v1.1 + HTTP |
| QA E2E | **39 / 39** | 原功能：打开、图层、选区、调整、文字、导出等 |
| 真实 Magpie AI E2E | **31 / 31** | 需要本机 Magpie（`127.0.0.1:3425`）；含思考深度档位与按模型持久化 |
| 思考深度单测 | **19 / 19** | 纯 Node：档位归一化、`ai:list-models` 透传、真实 Agents SDK 请求体 `reasoning_effort` |
| 上传 + 红框换图 E2E | **16 / 16** | 真实 Magpie；全合成样例看板 + STARFALL 替换图 |
| AI 离线路径 | **4 / 4** | Magpie 不可达时优雅降级 |
| MCP stdio E2E | **18 / 18** | 原 22 工具流程；无 LLM |
| **MCP v1.1 新功能 E2E** | **55 / 55** | 文档模型、快照 / 断言 / 差异、调整图层、蒙版、组、OCR、抠图、PSD、配方 / 批处理、选最佳照片与 JPEG EXIF HDR 保护 |
| **MCP loopback HTTP E2E** | **8 / 8** | 真实 `--mcp-http` 进程：initialize / tools/list / tools/call / health |
| **UI v1.1 E2E** | **14 / 14** | MCP 向导、模板、调整图层复选框、蒙版 / 组按钮、OCR 改字对话框 |
| **批处理 CLI E2E** | **5 / 5** | `--batch` + `--in` + `--out`，6 个输出尺寸校验 |
| **OCR 单测** | **42 / 42** | tesseract.js 真实识别中文 / 英文 fixture；坏图 / 超时 / 恢复 |
| **PSD 单测** | **134 / 134** | ag-psd 往返：图层、混合模式、alpha、保真结构、组与蒙版、异常输入 |
| **MCP HTTP 单测** | **14 / 14** | 协议 / 批处理 / CORS / Host / Origin / 错误码 / 请求体上限 |
| **滤镜库单测** | **89 / 89** | `app/filters.js` 纯 Node：25 款滤镜、强度混合、确定性、alpha 保持、异常输入；`.cube` LUT 解析（1D / 3D、DOMAIN、错误输入）、三线性插值、强度混合、注册 / 解析 / 移除；长名称 hash slug、元数据桩 + 按需加载（同步 / 异步 loader）、未加载时报错 |
| **滤镜库 UI E2E** | **80 / 80** | 真实 Electron：滤镜库对话框、卡片名称可见性（默认 / 紧凑窗口）、分类、实时预览、强度、取消恢复、当前 / 所有图层 + 撤销、滤镜调整图层 + 编辑、AI + MCP 工具；LUT 导入 / 拒绝 / 移除、LUT 分类与缩略图、LUT 调整图层 + 编辑、AI / MCP `lut_path`、元数据列表与按需读取、LUT 库安全（长名碰撞、同 slug 消歧、符号链接目录 / 索引 / 文件拒绝（含移除）、只读目录移除失败、失败 `lut_path` 不留库、旧索引迁移、列表 64 个上限） |
| **选最佳照片单测** | **44 / 44** | `app/best-photo.js` 纯 Node：清晰 / 模糊、曝光、噪点、色彩、对比、构图、dHash 去重、AI 融合、30 张批量、异常输入 |
| **选最佳照片 UI E2E** | **43 / 43** | 真实 Electron：多选上传、评分卡片、题材预设、记住取舍、盲评校准、逐脸提示、HDR 组保护、问题到教程、一键修与前后对比、交付导出、AI 精排（假 Magpie）、离线降级、打开为文档、另存副本 |
| **自动更新单测** | **99 / 99** | 纯 Node + mock HTTP：semver、资产选择、校验和、代理感知 fetch、Electron net.request 适配器（重定向 / 流式响应 / 响应体超时 / 取消）、并发检查 / 下载合并与 check/download 竞争、最多 3 次指数退避、HTTPS 重定向拒绝、自动下载、安装幂等、spawn 超时、安装准备失败恢复、跳过期间在途下载丢弃、跳过版本、暂存安装 / 助手脚本 |
| **自动更新 UI E2E** | **29 / 29** | 真实 Electron + mock Releases：后台自动下载 / 重启确认 / 稍后保留与重新打开 / 手动下载恢复 / 开发模式提示 / 校验失败拒绝安装 / DMG-only / 离线提示 / 跳过版本 / 渲染层 0 外网请求 |
| **摄影教程数据测试** | **18 / 18** | 纯 Node：分类 / 章节深度、练习与检查清单、9 张本地示例图、可执行断言、权威 https 来源白名单、离线安全 |
| **极简界面 / 教程 UI E2E** | **21 / 21** | 真实 Electron：极简 / 全功能切换与持久化、AI 面板、快捷指令、教程全文搜索 / 注入转义 / 焦点陷阱、1040×615 适配、0 外网请求 |
| **界面风格 UI E2E** | **25 / 25** | 真实 Electron + 离线 Magpie：默认全功能、极简最少入口、引导折叠与 1040×615 聊天区、AI 展开状态恢复、本地规则快捷调整、重载持久化、0 外网请求 |
| **平台单测** | **84 / 84** | 证据包、权限、工具目录、批量任务、隐私预览、冲突路径与字节保护 |
| **P1 智能单测** | **61 / 61** | 选片 2.0、EXIF、离线逐脸提示、HDR 组保护、盲评、个人风格、选区桥、配方 2.0、技能包、学习闭环、断言去重、一键修安全边界 |
| **互操作单测** | **89 / 89** | JPEG / PNG EXIF·GPS·XMP·IPTC 容器扫描、剥离、sidecar、硬链接防护与元数据往返 |
| **MCP P2 单测** | **98 / 98** | 权限、任务、配方、路径解析、RAW / 生成桥接、元数据与候选流程 |
| **共享任务 / 权限单测** | **35 / 35** | 原子持久化、任务快照与控制命令、权限同步、损坏状态 fail-closed |
| **自动暂存单测** | **16 / 16** | 纯 Node：原子写入 / 覆盖 / `0600`、schema 与项目校验、20 文档与 256 MB 读写上限、7 天过期、损坏文件隔离、symlink 拒绝、清除 |
| **自动暂存 UI E2E** | **21 / 21** | 真实 Electron：单实例保护、dirty / 仅评论暂存、重启恢复蒙版·调整层·组·选区、关闭标签保护、原生 `app.quit` 退出保护、干净退出清旧暂存、损坏会话全有或全无保留 |

完整 1.6.0 验证记录（测试矩阵、打包校验、发布资产哈希）：[docs/VERIFICATION-1.6.0.md](docs/VERIFICATION-1.6.0.md)；完整 1.5.0 验证记录：[docs/VERIFICATION-1.5.0.md](docs/VERIFICATION-1.5.0.md)；完整 1.4.0 验证记录：[docs/VERIFICATION-1.4.0.md](docs/VERIFICATION-1.4.0.md)；完整 1.3.1 验证记录：[docs/VERIFICATION-1.3.1.md](<docs/VERIFICATION-1.3.1.md>)；1.3.0 功能验证见 [docs/VERIFICATION-1.3.md](<docs/VERIFICATION-1.3.md>)。

```bash
# 从仓库根目录
node tests/e2e_photostudio.mjs     # 39
node tests/e2e_mcp.mjs             # 18
node tests/e2e_mcp_v11.mjs         # 55
node tests/e2e_mcp_http.mjs        # 8（真实 Electron --mcp-http）
node tests/e2e_batch_cli.mjs       # 5
node tests/e2e_ui_v11.mjs          # 14（Playwright Electron）
node tests/test-mcp-http.mjs       # 14（纯 Node）
node tests/test-filters.mjs        # 89（纯 Node，滤镜引擎 + .cube LUT）
node tests/e2e_filters.mjs         # 80（Playwright Electron，滤镜库 UI + LUT）
node tests/test-best-photo.mjs     # 44（纯 Node，评分引擎）
node tests/e2e_best_photo.mjs      # 43（Playwright Electron，选最佳照片 UI）
node tests/test-platform.mjs       # 84（P0 平台）
node tests/test-runtime-state.mjs  # 35（共享任务 / 权限状态）
node tests/test-p1.mjs             # 61（P1 智能模块）
node tests/test-interop.mjs        # 89（P2 元数据与隐私）
node tests/test-mcp-p2.mjs         # 98（MCP P2 集成）
node tests/test-ocr.mjs            # 42
node tests/test-psd.mjs            # 134
node tests/test-updater.mjs        # 99（纯 Node，mock HTTP）
node tests/e2e_ui_updater.mjs      # 29（Playwright Electron + mock Releases）
node tests/test-tutorials.mjs      # 18（纯 Node，教程数据 / 示例 / 断言 / 安全）
node tests/test-ai-reasoning.mjs   # 19（纯 Node，思考深度 / reasoning_effort）
node tests/e2e_ui_workspace_tutorials.mjs  # 21（Playwright Electron，极简界面 + 教程）
node tests/e2e_ui_modes.mjs        # 25（Playwright Electron，界面风格：极简 / 全功能）
node tests/e2e_ai_offline.mjs      # 4
node tests/e2e_ai.mjs              # 31，需要本机 Magpie
node tests/e2e_ai_upload.mjs       # 16，需要本机 Magpie

# 应用内 selftest（1440 / 1040）
cd app && npm run selftest && npm run selftest -- --size=1040x615
```

完整证据与产物见 [docs/VERIFICATION-1.1.md](docs/VERIFICATION-1.1.md)。

测试说明与已知环境要求见 [tests/README.md](tests/README.md)。  
测试夹具是**全新合成样例**：`sample_board_red_boxes.png` 是虚构的印刷品看板（所有名称/价格都是假的），`sample_replacement.png` 是合成的 STARFALL 封面；不含真实订单或用户数据。

## 仓库结构

```text
app/                  Electron 应用
  main.js             main process：窗口、IPC、--mcp / --mcp-http / --batch 入口
  updater.js          main process：GitHub Releases 检查 / 下载 / SHA256 校验 / 退出后替换助手
  preload.js          contextBridge：window.photoStudio
  index.html          UI（全中文）
  styles.css
  js/engine.js        画布 / 图层 / 选区 / 调整 / 历史
  filters.js          25 款纯 JS 离线滤镜 + .cube LUT 解析 / 三线性插值（UMD，可在 Node 里 require 单测）
  best-photo.js       选最佳照片评分引擎（纯 JS、离线、可单测）
  js/app.js           UI 事件 + 51 个 AI 工具 + MCP bridge
  js/platform.js      P0 证据包、权限、工具发现与可观测任务核心
  js/agent-bridge.js  选区、候选与评论的双向 Agent 桥
  js/feature-enhancements.js 审阅与隐私工作台（候选 / 评论 / 隐私 / 任务 / 权限）
  runtime-state.js    主窗口与 MCP 共享的任务 / 权限状态
  selection-v2.js     选片 2.0
  learning-loop.js    学—评—修闭环
  workflow-pack.js    配方 2.0、技能包与品牌 profile
  raw-bridge.js       RAW 本机 CLI 桥接
  generation-bridge.js 本地 / 显式远程生成桥接
  js/feature-filters.js 滤镜库对话框：缩略图 / 实时预览 / 强度 / 应用 / 滤镜调整图层 / LUT 导入与移除
  js/selftest.js      应用内 selftest
  ai-harness.js       OpenAI Agents SDK harness
  mcp-server.js       MCP JSON-RPC core + stdio transport
  mcp-http.js         loopback Streamable HTTP transport
  autosave.js         自动暂存、校验、TTL 与损坏文件隔离
  ocr.js              本地 OCR（tesseract.js）
  psd.js              PSD 导入 / 导出（ag-psd）
  recipes/            18 个场景模板（6 内置 + 11 社区 + 智能改字）
  assets/ocr/         chi_sim + eng traineddata（gzip）
  scripts/            macOS 打包 / Electron env 修补
  assets/             app 图标、demo 星云
tests/                Playwright / Electron E2E + fixtures + results
review/               README / 手册截图
USER_MANUAL.*         中文使用手册（MD / HTML / PDF）
MCP.md                MCP 协议、102 工具、验证
RECIPES.md            配方 / 批处理 / 场景模板
DOUBAO_MCP_GUIDE.md   豆包本地 MCP 接入步骤
AI_HARNESS.md         内置 AI 助手架构
AI_DESIGN.md          设计笔记
DESIGN.md
docs/                 发布、维护说明、VERIFICATION-1.1.md / 1.3.0 / 1.3.1 / 1.4.0 / 1.5.0 / 1.6.0
scripts/              仓库检查脚本
```

## 已知限制

- 不是完整 Photoshop：无通道、路径、Camera Raw、内置生成式填充；PSD 保真最适合未编辑导入的往返，编辑后默认安全展平，复杂智能对象、样式和专有特性仍可能降级。
- 本地 OCR 是 Tesseract：清晰 UI 文字表现好；手写、极小字、旋转、复杂背景会弱。原位改字最适合纯色背景。
- 主体选择是边界颜色 flood fill（不是神经抠图）：干净背景的商品图最好，复杂照片需手动选区 / 橡皮。
- 调整图层作用于其下所有图层；暂不支持调整图层专属蒙版 / 剪贴；图层组为单层分组，不支持嵌套。
- AI 助手只调用编辑工具，不直接生成新画面；它可以导入外部生成结果作为候选图层，每轮最多 20 次工具调用。
- Windows 包为交叉构建；已加 Windows CI（`windows.yml`）+ 本机冒烟脚本，真机结果待补（[docs/VERIFICATION-WINDOWS.md](docs/VERIFICATION-WINDOWS.md)）；macOS 包为 Intel x64（Apple Silicon 需 Rosetta 2）。
- MCP HTTP 为 loopback-only、POST-only（不提供 SSE GET 流）；同一时间一个工作区。
- 自动更新：开发模式（`npm start`）只下载校验并提示，不替换应用；发布缺少 `SHA256SUMS.txt` 时拒绝自动安装；DMG 需手动拖入“应用程序”；Windows 更新助手与 Windows 包一样尚未在 Windows 实机验证。v1.3.0 及更早版本自带旧更新器，在受本机 DNS / 代理影响的机器上无法自更新，需要手动安装一次 v1.3.1；系统代理完全不可用或 GitHub 被封时，v1.3.1 仍会失败，但会给出中文提示与重试 / 发布页入口。
- 自动暂存只覆盖本机当前会话中仍为未保存状态的文档（最多 20 个、默认 7 天），不保存撤销 / 重做历史；超过 256 MB 或写入失败时会提示，仍需手动保存 `.pstudio`。它不等于云备份，也不替代正常保存。
- 选最佳照片是本地启发式评分（清晰度 / 曝光 / 对比度 / 色彩 / 构图 / 噪点 + dHash 连拍相似），不是人脸识别或审美模型；AI 精排需要本机 Magpie 视觉模型，离线时自动只用本地评分；一次最多 30 张，AI 精排只送本地前 12 张。
- 选片 2.0 的逐脸闭眼 / 表情提示是离线肤色连通域与明暗启发式，不是人脸识别或生物识别模型；显式传入的本地检测事实始终优先，复杂场景、侧脸、遮挡与低分辨率照片必须人工确认。个人风格与盲评反馈只存本机，只影响排序权重。
- 一键修只覆盖可验证且安全的像素调整，并且始终在独立副本上执行；运动模糊、闭眼、严重高光溢出、构图与降噪不能靠自动修真正解决，会明确要求换帧或人工处理。修复图导出不覆盖原图。
- RAW、生成模型、XMP 清单与 PSD 保真主要通过 MCP 桥接；RAW 需要本机已安装 RawTherapee / dcraw / RAWmakase，生成远程端点必须显式 `allow_network:true`。应用内提供候选审阅与互操作说明，不内置模型或 RAW 转换器。
- 批量任务控制由创建任务的 MCP / CLI 进程消费；进程退出后历史任务可查看，但不能重试。任务中心不是常驻后台调度器。
- 隐私体检当前支持 JPEG / PNG，检查的是元数据与文本块，不代表内容或法律合规；发布前仍需人工检查人脸、倒影与屏幕内容。
- 所有测试在本机 macOS 13 / Electron 45.8.2 上跑过；CI 覆盖语法、链接 / 卫生、selftest、MCP 与 OCR / PSD 子集，见 `.github/workflows/ci.yml`。

## 安全与隐私

- 渲染层不发起任何外网请求。只有两处由主进程联网：AI 助手发消息时经本机 Magpie 网关发送提示词、文档摘要、画布 JPEG（可关）和上传附件；更新器检查 / 下载 GitHub Releases（`api.github.com` / `github.com`）。
- MCP 模式不调用模型、不联网；它只会读写调用方传入的本地路径。请只让 Agent 处理可信文件。
- 没有账号、遥测或云同步。
- 漏洞报告方式见 [SECURITY.md](SECURITY.md)。

## 参与贡献

欢迎 issue / PR：先读 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。  
适合上手的点：Windows 实机验证、Linux 构建、更多形状、滤镜配方、英文化、文档、截图、MCP 客户端适配。

## 文档

- [使用手册 · HTML](USER_MANUAL.html) · [Markdown](USER_MANUAL.md) · [PDF](USER_MANUAL.pdf)
- [MCP.md](MCP.md) — 协议、102 个工具、验证
- [docs/ECOMMERCE_COMPLIANCE.md](docs/ECOMMERCE_COMPLIANCE.md) — 电商主图合规检查器（白底/主体占比/最小边/水印 OCR + 一键修复）
- [docs/GENERATION_TASKS.md](docs/GENERATION_TASKS.md) — 本地生成式编辑（inpaint/扩图/超分/去物）+ 多模型并排候选
- [docs/ANNOTATIONS_PRIVACY.md](docs/ANNOTATIONS_PRIVACY.md) — 标注驱动 2.0（多色框/编号）+ 隐私体检与一键脱敏
- [docs/CATALOG.md](docs/CATALOG.md) — 轻量目录扫描与最近文件
- [RECIPES.md](RECIPES.md) — 配方 / 批处理 / 场景模板
- [docs/P0-P1-P2-IMPLEMENTATION.md](docs/P0-P1-P2-IMPLEMENTATION.md) — P0/P1/P2 落地总览与边界
- [docs/P0-PLATFORM.md](docs/P0-PLATFORM.md) · [docs/P1-INTELLIGENCE.md](docs/P1-INTELLIGENCE.md) · [docs/COMMUNITY_TEMPLATES.md](docs/COMMUNITY_TEMPLATES.md) — 模块与社区模板
- [docs/VERIFICATION-1.6.0.md](docs/VERIFICATION-1.6.0.md) — 1.6.0 验证记录（测试矩阵 + 打包 + 资产哈希）
- [docs/VERIFICATION-1.5.0.md](docs/VERIFICATION-1.5.0.md) — 1.5.0 验证记录（测试矩阵 + 打包 + 资产哈希）
- [docs/VERIFICATION-1.4.0.md](docs/VERIFICATION-1.4.0.md) — 1.4.0 验证记录（测试矩阵 + 打包 + 资产哈希）
- [docs/VERIFICATION-1.3.1.md](docs/VERIFICATION-1.3.1.md) — 1.3.1 自动更新修复验证证据
- [docs/VERIFICATION-1.3.md](docs/VERIFICATION-1.3.md) — 1.3.0 功能验证证据
- [docs/VERIFICATION-1.1.md](docs/VERIFICATION-1.1.md) — 1.1.0 验证证据
- [DOUBAO_MCP_GUIDE.md](DOUBAO_MCP_GUIDE.md) — 豆包 Agent 接入
- [AI_HARNESS.md](AI_HARNESS.md) — Agents SDK harness
- [AI_DESIGN.md](AI_DESIGN.md) · [DESIGN.md](DESIGN.md)
- [CHANGELOG.md](CHANGELOG.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md)
- [docs/PUBLISHING.md](docs/PUBLISHING.md) — 发布与仓库维护

## License

[MIT](LICENSE) © 2026 PhotoStudio contributors.

PhotoStudio 是独立项目，与 Adobe Inc. 无关联，也不包含 Adobe 的代码、图标或截图素材。「Photoshop」是 Adobe Inc. 的商标，仅用于说明界面风格参照。  
第三方组件（Electron、@openai/agents、Zod、Playwright）与 demo 图片来源见 [NOTICE](NOTICE) / [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
