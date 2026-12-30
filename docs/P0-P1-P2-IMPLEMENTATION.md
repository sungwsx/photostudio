# P0/P1/P2 落地总览

本文对应当前 `main` 工作树（v1.6.0：自动保存与崩溃恢复、`.cube` LUT 滤镜库、配方断言补全），覆盖
`PhotoStudio-GitHub同类项目调研-2026-12-28.md` §7.1–7.10 的 P0、P1、P2 建议。
v1.4.0 与 v1.5.0 已发布；本文同时记录 P0/P1/P2 平台能力及 v1.6.0 的本地可靠性与滤镜扩展。

## 能力总表

| 层级 | 能力 | 应用内入口 | MCP / CLI 入口 |
| --- | --- | --- | --- |
| P0 | 可验证修改证据包 | AI 结果中的「修改证据」；下载 HTML / JSON / 前后图 / 差异图；一键回滚 | `photo_edit_report`、`photo_export_report`、`photo_goto_history` |
| P0 | 权限模型 | 顶栏「审阅 → 权限」；`draft` / `approval` / `controlled` / `paused` | `photo_permission_status`、`photo_set_permission_mode`、`photo_approve_action` |
| P0 | 工具发现与任务指南 | 供 Agent 按任务检索工具，避免一次塞入完整目录 | `photo_search_tools`、`photo_get_guide` |
| P0 | 可观测批量任务 | 顶栏「审阅 → 任务」；进度、失败项、暂停 / 继续 / 取消 / 重试 | `photo_batch_apply`、`photo_task_*`、`photo_batch_report`、`--batch --watch` |
| P0 | 发布前隐私体检 | 顶栏「审阅 → 隐私体检」；预览风险并导出隐私安全副本 | `photo_privacy_preview`、`photo_strip_metadata` |
| P0 | 安全配方执行 | 「场景模板与批处理」中的模板执行会校验、快照、审批、失败回滚并生成回执 | `photo_validate_recipe`、`photo_apply_recipe`、`photo_batch_apply` |
| P1 | 选片 2.0 | 「选最佳」题材预设、EXIF、逐脸提示、HDR 组保护、记住取舍、盲评校准、AI 精排 | `photo_pick_best`（preset / faces / metadata / feedback / style_weights / blind / similar_threshold / write_sidecar） |
| P1 | 候选方案审阅 | 「审阅 → 候选方案」；选择候选、比较差异 | `photo_list_candidates`、`photo_select_candidate`、`photo_compare_candidates` |
| P1 | 图层评论与选区交接 | 「审阅 → 图层评论」；添加 / 回复 / 解决评论，把选区交给 AI | `photo_add_comment`、`photo_list_comments`、`photo_resolve_comment`、`photo_get_selection_context`、`photo_focus_region` |
| P1 | 配方 2.0 / 技能包 / 品牌 profile | 模板对话框；技能包导出 | `photo_validate_recipe`、`photo_export_skill_pack`、`photo_validate_skill_pack` |
| P1 | 学—评—修闭环 | 教程示例图 / 断言 / 试一试、评估当前照片、问题到教程、安全一键修、前后对比与交付导出 | 离线 `learning-loop.js` + `quick-fix.js`；配方可再经 MCP 执行 |
| P1 | 社区配方 | 模板选择器列出全部 18 个模板 | `photo_list_templates`、`photo_apply_recipe` |
| P2 | RAW 桥接 | 「审阅 → 隐私体检」中的互操作说明 | `photo_probe_raw_tools`、`photo_import_raw` |
| P2 | XMP / IPTC 与选片交接 | 「审阅 → 隐私体检」中的互操作说明 | `photo_read_metadata`、`photo_write_metadata`、`photo_export_metadata_manifest` |
| P2 | 本地 / 显式远程生成桥接 | 生成结果进入候选方案，不覆盖原像素 | `photo_probe_generation`、`photo_generate_layer`、`photo_import_generated_layer` |
| P2 | PSD 保真往返 | 通过 MCP 导入 / 导出；未修改的 PSD 尽量保留结构 | `photo_import_psd`、`photo_export_psd` |

当前目录规模（v1.6.0）：**102 个 MCP 工具**、**51 个应用内 AI 工具**、**18 个场景模板**
（6 个内置 + 11 个社区）。

## P0：可信执行与可验证结果

### 1. 证据包

- 记录修改前后状态、像素差异、变化区域、工具调用轨迹、断言与回滚点。
- 应用内生成后可以下载自包含 HTML、JSON、`before.png`、`after.png` 与
  `diff.png`，也可以直接回滚到修改前。
- MCP 通过 `photo_edit_report` 生成报告，再用 `photo_export_report` 写入目录。
- HTML 报告不加载外部脚本或资源，适合离线归档和人工复核。

### 2. 权限与共享状态

- `draft`：默认模式；允许编辑画布和写新文件，不覆盖原图或已有目标。
- `approval`：覆盖、导出、保存、批量写入前需要一次性批准令牌。
- `controlled`：只允许写入配置的授权目录。
- `paused`：暂停编辑与写入，只保留状态、任务和恢复入口。
- 主窗口与 MCP 通过 `runtime-state.js` 共享权限和任务状态；运行中的 MCP
  在下一次工具调用前同步权限变更。
- 权限目录在主进程展开 `~` 并解析为绝对路径；UI 保存的目录会去重并限制数量。

### 3. 工具发现与任务指南

- `photo_search_tools` 按任务或关键词返回精简 schema，以及只读 / 可撤销 /
  破坏性 / 前置条件等元数据。
- `photo_get_guide` 为改字、隐私脱敏、电商主图、批处理、选片、证据包、
  配方 / 技能包、RAW / PSD / XMP 等任务给出推荐工具序列。
- 应用内 AI 工具目录同步扩展到 51 个，新增候选、评论、选区桥接与证据工具。

### 4. 可观测批量任务

- 批量任务逐项记录 `queued` / `running` / `succeeded` / `failed` /
  `skipped` 等状态、输出路径、错误与报告产物。
- 任务快照原子写入共享状态文件；主窗口「任务」页签每 2 秒刷新，可查看最近
  50 个任务并发起暂停、继续、取消或重试。
- `--batch --watch` 可监听输入目录；`photo_batch_report` / CLI 可导出可移植的
  JSON + HTML 报告。
- 边界：任务控制命令由仍存活的 MCP / CLI 进程消费；进程退出后历史任务仍可
  查看，但没有完整配方上下文，不能真正重试。

### 5. 隐私体检

- JPEG 容器扫描覆盖 EXIF、GPS IFD、XMP、APP13 IPTC、COM 注释。
- PNG 容器扫描覆盖 `eXIf`、XMP 文本块、`tEXt` / `zTXt` / `iTXt`、注释和
  IPTC 文本块。
- 预览返回结构化 `privacy_flags` 与风险摘要；隐私副本移除上述元数据、缩略图
  和文本块，保留像素与 ICC 色彩配置，并且不修改原图或其 sidecar。
- 边界：当前预览与剥离针对 JPEG / PNG；其他格式需先另存为 JPEG / PNG。

### 6. 模板与配方安全

- UI 执行模板不再直接循环调用工具，而是走配方校验、工具权限检查、条件执行、
  修改前快照、审批回调、失败回滚和运行回执。
- 旧版 `vars` 配方会自动迁移；新建图层的 `layer_id` 会暴露为
  `{{last_layer_id}}`。
- 配方声明可以限制网络、覆盖、破坏性操作与断言；技能包带 manifest、
  checklist、license 和可选教程 / 示例。
- `photo_apply_recipe` 与 `photo_batch_apply` 都会执行 `approval` 节点；
  未传入 `approved:true` 时只返回步骤预览，不启动批处理。批处理内部的写入
  只继承本次 `output_dir` / 审批路径范围；跨出该范围会失败，`controlled`、
  草稿源文件保护与 `overwrite:false` 均不会被内部步骤绕过。
- 配方步骤不能调用 `photo_set_permission_mode`、`photo_approve_action` 或
  `photo_task_*` 控制工具；`writeOutsideOutput:true` 在 `controlled` 模式下
  仍只允许授权根目录，在 `approval` 模式下必须绑定明确的审批路径。
- MCP 文件工具不能写入应用运行时状态目录；控制命令必须是带有效 owner、
  TTL 和 `control_*` 文件名的普通文件，损坏、软链或硬链权限状态按 `paused`
  失败关闭。路径校验按 POSIX 顺序解析 `symlink/..`、规范化大小写别名，
  skill-pack 子目录、批量报告和 RAW sidecar 也会拒绝符号链接、硬链接及越界
  写入；草稿模式不会覆盖已有报告或 sidecar。

## P1：智能选片、协作与学习闭环

### 1. 选片 2.0

- 题材预设：活动、人像、风光、鸟 / 生态、商品图。
- 评分覆盖清晰度、方向性运动模糊、曝光 EV、噪声、构图、人脸 / 眼睛 / 表情
  聚合、连拍 / 包围曝光 / HDR 序列保护与 dHash 相似分组。
- 上传 JPEG 时在本机解析 EXIF 拍摄时间、快门、光圈、ISO 与曝光补偿；上传
  接口未提供外部人脸事实时，以纯离线肤色连通域与明暗启发式输出最多 5 张脸的
  闭眼 / 表情 / 质量提示，并明确说明不是人脸识别模型；显式事实始终优先。
- 连拍、HDR、包围曝光与全景序列按 `sequenceId` 隔离；HDR / 包围 / 全景默认
  整组保留，普通相似连拍才推荐保留最佳一张。
- 个人风格学习：本机记住保留 / 淘汰取舍，只调整排序权重，不绕过安全保护；
  数据保存在 `localStorage`，最多保留 80 条样本。
- 盲评校准：逐张隐藏文件名与模型评分，用户先做保留 / 淘汰判断，再显示与模型
  的一致率和分歧样本。
- 可选 `write_sidecar` 将评分写回 XMP；`photo_export_metadata_manifest` 可导出
  Lightroom JSON 或 Capture One CSV。
- 每张卡片的问题可打开对应教程；安全且输入完整的问题才显示「一键修」。修复
  在扁平副本上执行，显示前后评分、像素差异并可导出 PNG；曝光修复会按 EV 误差
  自适应，并检查目标问题是否仍存在或是否引入新的阻断问题。「修图并交付首选…」会
  处理排名最高的保留照片并进入同一对比流程，其余保留照片可用另存副本交付；
  原图与原始文档保持不变。

### 2. 候选方案与评论

- AI 生成、换图或导入的结果成为候选图层，带模型、提示词、seed、时长与许可
  等来源信息；可选择某个候选并比较像素差异。
- 评论可锚定图层与文档区域，支持 Agent 回复、解决状态和把当前选区上下文
  交给应用内 AI。
- 候选、评论随 `.pstudio` 项目保存，不会静默覆盖原图层。

### 3. 学—评—修

- 教程阅读器可对当前画布做本地分析：清晰度、曝光偏差、高光 / 暗部剪切、
  构图与噪点。
- 9 篇教程各有离线原创 SVG 示例图、可访问描述和 `evaluation.assertions`；
  「试一试：打开示例图」会创建真实可编辑文档，曝光示例可稳定演示断言失败。
- 结果给出分数、等级、问题原因和下一步；学习进度与尝试次数保存在本机。
- 安全的问题可在副本上一键修并查看前后对比；运动模糊、闭眼、严重高光溢出、
  构图、降噪、隐私脱敏与输入不完整的文字 / 色偏任务不伪装成自动修复，明确要求换帧或
  人工复核。练习配方仍可交给 AI 审阅，执行时走安全配方流程，不覆盖原图。

### 4. 社区模板

- 模板总数 17：6 个内置模板 + 11 个社区模板，覆盖截图改字、电商白底 /
  主图、证件照、隐私打码、社交卡片、扫描件清理、水印、播客封面和海报标题条。
- 社区模板包含 `schema_version`、`author`、`license`、`tags` 等元数据，适合
  通过技能包校验、导出与分享。

## P2：互通桥接

### 1. RAW

- `photo_probe_raw_tools` 只探测本机 RawTherapee、dcraw、LibRaw
  `raw-identify` 或 RAWmakase，不自动安装软件。
- `photo_import_raw` 调用已安装的本地 CLI 显影到新文件，校验格式签名与
  SHA-256 后再打开；原 RAW 保持只读。
- 边界：没有本地 RAW 工具时会返回安装指引，不会改用云端转换。

### 2. XMP / IPTC / Lightroom / Capture One

- 支持读取 / 写入 XMP sidecar 或嵌入 JPEG / PNG 的 XMP，保留未知字段。
- 默认 `draft` 模式不覆盖源文件或已有目标；选片结果可写 sidecar 或导出
  Lightroom / Capture One 清单。

### 3. 本地 / 显式远程生成

- 支持 ComfyUI、Ollama、LM Studio 与 OpenAI 兼容图像端点。
- 远程端点必须显式传入 `allow_network: true`；API key 不回显。
- 生成结果始终导入为新的候选图层，保留模型、提示词、seed、时长与许可信息，
  不覆盖原始像素。
- 边界：生成能力主要通过 MCP 桥接；应用内工作台提供候选审阅与互操作指引。

### 4. PSD

- 未修改的 PSD 导入后尽量保留原结构（组、文字、蒙版、调整图层、效果与混合
  模式）再导出；发生编辑后默认按当前像素安全展平，可用
  `preserve_structure:false` 强制展平。
- 边界：它不是完整的 Photoshop 兼容层；复杂智能对象、样式和未知专有特性
  仍可能降级。

## 入口与工作台

- 顶栏 **审阅** 打开「审阅与隐私工作台」，包含 5 个页签：
  候选方案、图层评论、隐私体检、任务、权限。
- 顶栏 **选最佳** 提供题材、EXIF、逐脸提示、HDR 组保护、问题到教程、一键修、
  「修图并交付首选」、记住取舍、盲评校准与 AI 精排。
- 顶栏 **教程** 的每节提供示例图、「试一试」、验收断言、「评估当前照片 →
  安全一键修 / 前后对比 / 生成练习配方 → 交给 AI 审阅」。
- **场景模板与批处理** 对话框列出 18 个模板；应用内执行走安全配方引擎。

## 验证入口

```bash
npm --prefix app run build
npm --prefix app run selftest
node tests/test-platform.mjs
node tests/test-runtime-state.mjs
node tests/test-p1.mjs
node tests/test-interop.mjs
node tests/test-mcp-p2.mjs
node tests/e2e_mcp.mjs
node tests/e2e_mcp_v11.mjs
node tests/e2e_mcp_http.mjs
node tests/e2e_batch_cli.mjs
node tests/e2e_ui_v11.mjs
node tests/e2e_best_photo.mjs
node tests/e2e_ui_enhancements.mjs
```

当前已验证：`test-platform.mjs` **84 / 84**、`test-runtime-state.mjs` **35 / 35**、
`test-p1.mjs` **61 / 61**、`test-tutorials.mjs` **18 / 18**、
`test-interop.mjs` **89 / 89**、`test-mcp-p2.mjs` **98 / 98**、
`e2e_best_photo.mjs` **43 / 43**、`e2e_ui_enhancements.mjs` **21 / 21**。

各测试的最近结果记录在 `tests/out/`、`CHANGELOG.md` 与根 README 的测试表；
发布前应在目标平台重新跑完整回归，并保持已发布 v1.5.0 安装包不变，直到完成
v1.6.0 的版本号、发布说明和资产校验。

## 明确边界

- RAW、生成模型、XMP 清单和 PSD 保真主要面向 MCP / CLI 工作流；应用内提供
  互操作说明、候选审阅与隐私预览，不把所有桥接配置塞进主画布。
- 生成模型不会替换原图；结果始终先成为候选图层。
- 盲评与个人风格权重只影响排序，不能跳过安全保护或覆盖人工保留项。
- 隐私体检是技术性元数据检查，不构成法律或内容合规保证；人脸、倒影、屏幕
  内容等仍需人工复核。
- 任务暂停、继续、取消与重试依赖创建任务的 MCP / CLI 进程仍然存活。
