# PhotoStudio MCP server（stdio + loopback HTTP）

2026-12-29 · PhotoStudio v1.5.0 · 给电脑上的外部 Agent（豆包 Agent 等）调用

## 结论

PhotoStudio 可以以 **本地 stdio MCP server** 启动：`PhotoStudio.exe --mcp`（macOS 同样 `PhotoStudio --mcp`）。外部 Agent 通过 `initialize` → `tools/list` → `tools/call` 就能在对话中直接让 PhotoStudio **打开本地图片、查看状态/预览、调色、加文字/形状/图层、红框换图、导出**，使用 **验证 / 快照 / 差异、调整图层、蒙版、组、OCR 改字、抠图、PSD、配方 / 批处理**，以及 **选片 2.0、证据包、权限、任务、隐私、RAW / XMP / 生成桥接**。MCP 默认**不内嵌大模型、不调用 Magpie、不访问网络**——豆包等外部 Agent 就是规划者；仅显式调用生成桥接且设置 `allow_network:true` 时才可能访问配置的远程端点。

- **102 个 `photo_*` 工具**（1.0 的 22 个 + 1.1.0 的 30 个 + 选最佳照片 + 滤镜库 + 智能改字 `photo_analyze_text_style` + 电商合规 `photo_check_ecommerce_compliance` / `photo_fix_ecommerce_compliance` + 生成任务 `photo_edit_generate` / `photo_generate_candidates` + 标注/隐私 `photo_detect_annotations` / `photo_apply_annotations` / `photo_privacy_audit` / `photo_privacy_redact` + 目录 `photo_scan_catalog` / `photo_recent_files` + P0/P1/P2 平台：证据包 `photo_edit_report` / `photo_export_report`、权限 `photo_permission_status` / `photo_set_permission_mode` / `photo_approve_action`、工具发现 `photo_search_tools` / `photo_get_guide`、批量任务 `photo_task_*` / `photo_batch_report`、隐私 `photo_privacy_preview` / `photo_strip_metadata`、配方 2.0 `photo_validate_recipe` / `photo_export_skill_pack`、候选 `photo_list_candidates` / `photo_compare_candidates` / `photo_select_candidate`、RAW/元数据/生成桥接 `photo_probe_raw_tools` / `photo_import_raw` / `photo_read_metadata` / `photo_probe_generation` / `photo_generate_layer` 等）；也支持本机 loopback Streamable HTTP：`PhotoStudio --mcp-http --mcp-port 3845` → `http://127.0.0.1:3845/mcp`。
- Windows x64 包：GitHub Releases 里的 `PhotoStudio-1.3.1-win-x64.zip`（仓库不提交二进制）
- 豆包接入步骤：[DOUBAO_MCP_GUIDE.md](<DOUBAO_MCP_GUIDE.md>)
- 独立协议 E2E：`tests/e2e_mcp.mjs` → **18 / 18**；`tests/e2e_mcp_v11.mjs` → **54 / 54**；HTTP E2E → **8 / 8**；批处理 CLI → **5 / 5**；P2 集成单测 `tests/test-mcp-p2.mjs` → **50 / 50**；智能改字 `e2e_mcp_smart_text` → **31 / 31**；合规 `e2e_mcp_compliance` → **17 / 17**；生成任务 `e2e_mcp_generation_tasks` → **20 / 20**；标注/隐私 `e2e_mcp_annotations_privacy` → **24 / 24**；目录 `e2e_mcp_catalog` → **19 / 19**。

## 启动方式

| 平台 | 命令 |
| --- | --- |
| Windows（解压后） | `C:\...\PhotoStudio-win-x64\PhotoStudio.exe --mcp` |
| macOS dev | `./node_modules/.bin/electron . --mcp` |
| macOS packaged | `./PhotoStudio.app/Contents/MacOS/PhotoStudio --mcp` |
| HTTP（三平台） | `PhotoStudio --mcp-http --mcp-port 3845`（默认 3845；`--mcp-port 0` 自动选端口） |

`--mcp` 会打开一个 **隐藏的 BrowserWindow**（不弹窗口、不上任务栏），加载同一套 renderer / 引擎；启动后清空工作区（0 个文档），等外部 Agent 调 `photo_open_image`。stdin 关闭时进程正常退出（exit 0）。**不需要安装 Node**：Electron 运行时、`@openai/agents` 等都已经在包内。

### Loopback Streamable HTTP（1.1.0）

```bash
PhotoStudio --mcp-http --mcp-port 3845
# stdout: PHOTOSTUDIO_MCP_HTTP_URL http://127.0.0.1:3845/mcp
curl http://127.0.0.1:3845/health
```

- `POST /mcp`：JSON-RPC 2.0（单条或 batch）；`initialize` 响应带 `Mcp-Session-Id` 头，后续请求可回带。通知返回 202 空 body。
- `GET /health`：`{ok:true,name:"photostudio",version:"1.3.1",transport:"streamable-http"}`。
- 只监听 127.0.0.1；只接受 loopback 连接与 loopback `Host` / `Origin`（防 DNS rebinding）。CORS 允许 localhost 来源。
- `GET /mcp` → 405；`DELETE /mcp` → 204 结束会话；无 SSE GET 流。
- App 右上角 **接入 MCP → HTTP 模式** 会显示可直接复制的命令和 URL。

## 豆包接入（简述）

豆包桌面版 → **工作模式 → 本地电脑** → 连接器入口（常见叫法“技能 · 连接器 · 伙伴”/“连接器管理”）→ 手动添加连接器 → **本地命令 / stdio**：

| 字段 | 值 |
| --- | --- |
| 名称 | PhotoStudio |
| 命令 | `C:\...\PhotoStudio-win-x64\PhotoStudio.exe`（绝对路径） |
| 参数 | `--mcp` |
| 环境变量 | 留空 |

不同豆包版本的菜单名/入口可能不同；若入口只接受远程 URL、没有本地命令/stdio，则这个版本不支持本地 MCP。完整说明与示例见 [DOUBAO_MCP_GUIDE.md](<DOUBAO_MCP_GUIDE.md>)。参考：<https://open.czur.com/ai/mcp/doubao> · <https://docs.volcengine.com/docs/zh/agent-toolkit/installation-and-configuration.md>。

## 架构（请求路径）

1. `main.js` 解析 `--mcp` → 创建隐藏窗口（`show:false`、`skipTaskbar:true`），仍是原来的 `index.html` + `js/app.js` + `js/engine.js`。
2. `mcp-server.js` 监听 stdin：**newline-delimited JSON-RPC 2.0**。stdout 只写 JSON-RPC 响应；诊断写 stderr。
3. `initialize` → 回 `protocolVersion`（回显客户端请求）、`capabilities:{tools:{}}`、`serverInfo:{name:'photostudio',version:'1.3.1'}`、`instructions`（中文工作流说明）。
4. `tools/list` → 从 renderer 的 `window.PhotoStudioMcp.listTools()` 取 102 个 MCP 工具（JSON Schema），并附加权限/工具发现/任务/报告等元数据。
5. `tools/call` → `window.PhotoStudioMcp.call(name,args)` 在 renderer 中调用原来的 `AI_TOOL_HANDLERS`（同一套像素引擎/历史）；工具调用按队列串行执行。
6. 文件路径操作在 main：`photo_open_image` 读文件为 data URL → renderer `mcpOpenImage`；`photo_replace_*_with_image` 把 `image_path` 读成 data URL → 临时 attachment → 调 `replace_red_boxes_with_image` / `replace_region_with_image`；`photo_export_image` 从 renderer 取合成 data URL → main 写文件。
7. 每次工具调用返回 MCP 结果：`{content:[{type:'text', text:JSON.stringify(result)}], isError:boolean}`。`photo_get_preview` 额外返回 `{type:'image', data:base64, mimeType:'image/jpeg'}`，并把预览写到 `%TEMP%/photostudio-mcp-preview-<pid>.jpg`（文本里有 `preview_path`）。
8. stdin 结束 → 等队列收尾 → `app.quit()`。

stdio 模式没有监听端口；`--mcp-http` 仅监听 127.0.0.1。两种模式都没有外部网络请求；没有内置 LLM 调用。

## 协议细节

- 消息：每行一个 JSON-RPC 2.0 对象（`jsonrpc`、`id`、`method`、`params`）。
- 支持：`initialize`、`notifications/initialized`（忽略）、`ping`、`tools/list`、`tools/call`；`resources/list` 与 `prompts/list` 返回空列表；`logging/setLevel` 回空对象。
- `tools/list` 返回 `{tools:[{name,title,description,inputSchema}]}`。
- `tools/call` 返回 `{content:[...],isError}`；错误也返回 JSON 文本并置 `isError:true`（不会 crash）。
- 请求按顺序串行；同一时刻一个文档窗口。
- 示例：见 `tests/e2e_mcp.mjs` 的原始 JSON-RPC 客户端。

## 102 个工具（1.0 原有 22 个 + 1.1 新增 30 个 + 选最佳照片 1 个 + 滤镜库 2 个 + P0/P1/P2 平台 36 个 + 智能改字 1 个 + 电商合规/生成任务/标注隐私/目录 10 个）

| 工具 | 说明 |
| --- | --- |
| `photo_open_image` | 打开本地图片（PNG/JPG/JPEG/WebP/GIF/BMP）或 `.pstudio`；`path` 绝对路径；同路径已打开则切回它 |
| `photo_list_documents` | 列出打开文档（id、name、尺寸、层数、file_path、active） |
| `photo_select_document` | 用 `document_id` 切换当前文档 |
| `photo_get_document_state` | document_id、file_path、尺寸、zoom、layers、selection、history、history_index |
| `photo_get_preview` | 当前效果 JPEG（≤900 边）作为 MCP image content + preview_path |
| `photo_export_image` | 导出 PNG/JPG 到绝对路径（默认按扩展名/PNG；返回 path、bytes、width、height） |
| `photo_undo` / `photo_redo` | 一步撤销 / 重做 |
| `photo_apply_adjustment` | brightness-contrast / hue-saturation / invert / desaturate / blur / sharpen |
| `photo_set_layer_properties` | name / opacity / visible / blend_mode（含中文混合模式名） |
| `photo_select_layer` / `photo_add_layer` / `photo_duplicate_layer` / `photo_delete_layer` | 图层操作 |
| `photo_add_text` / `photo_add_shape` / `photo_move_layer` | 文字 / 形状 / 移动 |
| `photo_crop_document` / `photo_set_selection` | 裁剪 / 选区（矩形、椭圆、全选、反选、none） |
| `photo_find_red_boxes` | 只读：红色连通域检测，返回 outer / border / inner / background / border_color（按 x 排序） |
| `photo_replace_red_boxes_with_image` | 红框换图：`image_path` 绝对路径；`fit` cover/contain/stretch；`indexes`、`remove_boxes`（默认 true）、`radius`、`name` |
| `photo_replace_region_with_image` | 通用矩形换图：`image_path`、`x`、`y`、`width`、`height`、`fit`… |

所有内部坐标是文档像素，左上角 (0,0)。原 AI 工具里的 `attachment_id` 在 MCP 替换工具中换成了 **`image_path`**（外部 Agent 直接传本地图片路径即可）。


### 1.1.0 新增的 30 个工具

**文档 / 可验证编辑（10）**

| 工具 | 说明 |
| --- | --- |
| `photo_snapshot` / `photo_list_snapshots` / `photo_restore_snapshot` | 内存快照（最多 24 个）：保存 / 列出 / 恢复（恢复会加一个可撤销的历史步骤） |
| `photo_inspect` | 只读像素检查：区域平均色、alpha 覆盖、内容 bbox、主色、亮度、采样点、16 桶直方图 |
| `photo_assert` | 声明式断言：`size` / `pixel` / `region_color` / `no_red_boxes` / `layer_exists` / `layer_count` / `text_contains`（OCR）/ `history_contains`；`rollback_on_fail` 可自动撤销 |
| `photo_diff` | 与快照 / 上一历史状态 / 已保存状态对比：changed_pixels、changed_fraction、bbox、max_delta、mean_delta |
| `photo_update_text` | 原位改文字图层的 text / font_size / font_family / color / bold / italic / align / x / y |
| `photo_resize_document` | 缩放文档：stretch 保留图层；cover / contain 展平 |
| `photo_new_document` / `photo_close_document` / `photo_save_project` | 新建空白文档 / 关闭文档 / 保存 `.pstudio` |

**非破坏图层（8）**

| 工具 | 说明 |
| --- | --- |
| `photo_add_adjustment_layer` / `photo_update_adjustment_layer` | 调整图层：作用于其下所有图层，可显隐、调不透明度、改参数 |
| `photo_add_mask` / `photo_remove_mask` | 从当前选区创建 / 移除图层蒙版（白色显示，黑色隐藏） |
| `photo_create_group` / `photo_set_group_properties` / `photo_set_layer_group` / `photo_remove_group` | 图层组：新建、改名 / 显隐 / 折叠、移入移出、移除 |

**本地智能（6）**

| 工具 | 说明 |
| --- | --- |
| `photo_detect_text` | 本地离线 OCR（tesseract.js chi_sim+eng）→ text + lines（bbox、confidence） |
| `photo_replace_text` | 用 index / match / bbox 定位 OCR 行 → 采样背景色覆盖 → 匹配字号颜色画新文字层 |
| `photo_redact_sensitive` | OCR 找手机号 / 身份证 / 邮箱 / 长数字（可自定义 patterns / keywords / all / boxes）→ 像素化新图层“隐私打码” |
| `photo_select_subject` | 边界颜色 flood fill 找主体 → 设为选区（tolerance 可调） |
| `photo_remove_background` / `photo_replace_background` | 用选区 / 主体蒙版去掉背景；替换为纯色或本地图片背景 |

**PSD / 配方 / 模板（6）**

| 工具 | 说明 |
| --- | --- |
| `photo_import_psd` / `photo_export_psd` | ag-psd 读 / 写分层 PSD；未编辑导入默认保留组、文字、蒙版、调整图层、效果与混合模式；编辑后默认安全展平，`preserve_structure:false` 可强制展平 |
| `photo_apply_recipe` | 对当前文档执行配方 steps（`{{var}}` 替换）；返回逐步骤结果 |
| `photo_list_templates` | 列出 `app/recipes/` 的 18 个场景模板（6 个内置 + 11 个社区 + `smart-replace-text`） |
| `photo_batch_apply` | 对 inputs / input_dir 逐张执行配方并按 outputs 导出多尺寸；返回逐条结果 |

> 配方格式、内置模板与 CLI 用法见 [RECIPES.md](<RECIPES.md>)。

### 选片 2.0（1）

| 工具 | 说明 |
| --- | --- |
| `photo_pick_best` | 对 2–30 张同场景 / 连拍照片做本机离线评分：`paths` = 本地图片绝对路径数组；可选 `preset`（event / portrait / landscape / wildlife / product）、`faces`、`metadata`、`feedback`、`style_weights`、`similar_threshold`（dHash 相似阈值 0–64，默认 8）、`blind` / `blind_seed`、`write_sidecar`、`legacy`。上传 JPEG 时自动读取本地 EXIF 拍摄事实；未提供 `faces` 时用离线逐脸启发式给出闭眼 / 表情提示（不是人脸识别模型）；HDR / 包围曝光 / 全景组按时间、dHash 与 `sequenceId` 分组并默认整组保护。默认只读且不打开文档；`write_sidecar:true` 会按共享权限写 XMP sidecar。返回 `best`、`ranking`（基础六项 `scores` 与 `scores_v2`、人脸 / 曝光 / 运动模糊 / 问题 / 序列保护）、`groups`、`style`、`blind_review`、`sidecars`。 |

```json
{ "name": "photo_pick_best",
  "arguments": { "paths": ["/Users/me/Pictures/burst-1.jpg", "/Users/me/Pictures/burst-2.jpg", "/Users/me/Pictures/burst-3.jpg"] } }
```

返回示例（节选）：

```json
{ "ok": true, "count": 3,
  "best": { "name": "burst-2.jpg", "total": 88.4, "reasons": ["清晰度高（细节 91 分，组内最清晰）", "曝光均衡（平均亮度 49%，过曝 0.4%）"] },
  "summary": "推荐「burst-2.jpg」（88.4 分）：…",
  "ranking": [
    { "rank": 1, "name": "burst-2.jpg", "total": 88.4, "scores": { "sharpness": 91, "exposure": 86, "composition": 78, "color": 70, "noise": 84, "contrast": 72 }, "reasons": ["…"], "warnings": [], "similar_to": [] },
    { "rank": 2, "name": "burst-1.jpg", "total": 71.2, "scores": { "…": 0 }, "reasons": ["…"], "warnings": ["与 #1「burst-2.jpg」高度相似（连拍重复）"], "similar_to": [{ "name": "burst-2.jpg", "rank": 1 }] }
  ],
  "groups": [{ "ids": ["p2", "p1"], "names": ["burst-2.jpg", "burst-1.jpg"], "bestId": "p2" }] }
```

### 滤镜库新增的 2 个工具

| 工具 | 说明 |
| --- | --- |
| `photo_list_filters` | 只读：列出 25 款内置离线滤镜 + 已导入的 `.cube` LUT（id、中文名、英文名、分类、说明、默认强度；导入的 LUT 带 `imported: true` 与 `lut: {type, size, title}`），另附 `luts` 列表；不需要打开文档 |
| `photo_apply_filter` | 应用滤镜或 `.cube` LUT：`filter`（id / 中文名 / `lut:<slug>`，如 `vintage` / `复古`）、或 `lut_path`（`.cube` 1D/3D 绝对路径，一步导入本机滤镜库并应用，覆盖 `filter`）、`intensity` 0..100（省略 = 默认强度）、`layer_id`（省略 = 当前图层；`"all"` = 所有非调整图层）、`as_layer: true` 新建非破坏滤镜调整图层（`name` 可命名）；历史步骤 `AI: 滤镜 · <名称>` |

### P0/P1/P2 平台与互操作新增的 36 个工具

**证据、权限、工具发现与任务（15）**

| 工具 | 说明 |
| --- | --- |
| `photo_edit_report` | 生成修改证据包：比较 before/after 快照或历史状态，记录 SHA-256、像素差异、bbox、工具轨迹与断言；返回 `report_id` 与完整 JSON |
| `photo_export_report` | 将证据包写入目录：`report.json`、自包含 `report.html`、`before.png`、`after.png`、`diff.png` |
| `photo_goto_history` | 跳转到已有历史状态，不删除后续重做记录；可用于确定性回滚 |
| `photo_permission_status` | 查看当前权限模式、授权目录与未过期的一次性批准 |
| `photo_set_permission_mode` | 设置 `draft` / `approval` / `controlled` / `paused`；受控模式可传 `root` / `roots` |
| `photo_approve_action` | 为指定动作和目标路径签发一次性批准令牌，供对应工具调用的 `approval_token` 使用 |
| `photo_search_tools` | 按任务 / 关键词搜索精简工具目录，并返回只读、破坏性、可撤销与前置条件元数据 |
| `photo_get_guide` | 返回改字、隐私、电商、批处理、选片、证据、配方或 RAW / PSD / XMP 等任务的推荐步骤 |
| `photo_task_list` / `photo_task_status` | 查看最近任务或单个任务的状态机与逐项结果；进程重启后仍可读取历史快照 |
| `photo_task_pause` / `photo_task_resume` / `photo_task_cancel` | 暂停、继续或取消批量任务 |
| `photo_task_retry` | 重置失败 / 跳过项后重试；`wait:false` 可后台执行 |
| `photo_batch_report` | 返回批量报告，或写入可移植的 `batch-report.html` / `.json` 与前后素材目录 |

配方步骤禁止调用权限 / 审批 / 任务控制面工具。`photo_batch_apply` 的批准
令牌必须绑定明确的 `path`；即使配方声明 `writeOutsideOutput:true`，
`controlled` 模式仍受授权根目录约束，`approval` 模式仍受审批路径约束。
MCP 文件工具禁止写入 `runtime-state`；控制命令要求有效 `owner_id`、过期
时间与 `control_*` 文件名，损坏的权限状态按 `paused` 失败关闭，悬空软链
按真实目标解析，软链输出目标会被拒绝。

**审阅、候选与选区交接（9）**

| 工具 | 说明 |
| --- | --- |
| `photo_list_candidates` / `photo_select_candidate` / `photo_compare_candidates` | 列出 AI / 生成 / 换图候选，切换显示并比较相对文档的像素差异 |
| `photo_add_comment` / `photo_list_comments` / `photo_resolve_comment` | 给图层与选区添加评论，由 Agent 回复并标记解决 |
| `photo_get_selection_context` / `photo_focus_region` | 获取当前选区、候选、可见图层与评论上下文；在画布上高亮并选中指定区域 |
| `photo_import_generated_layer` | 将生成或外部结果作为新候选图层导入，不覆盖原像素；记录模型、提示词、seed、时长与许可 |

**隐私、元数据、RAW 与生成桥接（12）**

| 工具 | 说明 |
| --- | --- |
| `photo_privacy_preview` | 对元数据对象或本地 JPEG / PNG 做发布前预览，返回 `privacy_flags` 与风险摘要，不修改文件 |
| `photo_strip_metadata` | 写隐私副本：移除 EXIF、GPS、XMP/IPTC、缩略图、注释和文本块，保留像素与 ICC；原图和 sidecar 不动 |
| `photo_read_metadata` / `photo_write_metadata` | 读取或写入 XMP / IPTC sidecar，或嵌入 JPEG / PNG；保留未知字段，遵守覆盖权限 |
| `photo_export_metadata_manifest` | 导出 Lightroom JSON 或 Capture One CSV 选片清单 |
| `photo_probe_raw_tools` / `photo_import_raw` | 探测本机 RawTherapee / dcraw / RAWmakase；用本地 CLI 显影到新文件并校验后打开，原 RAW 只读 |
| `photo_probe_generation` / `photo_generate_layer` | 探测或调用 ComfyUI / Ollama / LM Studio / OpenAI 兼容端点；远程端点需 `allow_network:true`，结果导入为候选图层 |
| `photo_validate_recipe` / `photo_validate_skill_pack` / `photo_export_skill_pack` | 校验 / 迁移配方 2.0，校验技能包，或把配方导出为含 manifest、README、checklist、license、教程与示例的可移植技能包 |

> `photo_pick_best` 也已升级到选片 2.0；它保留在上一节，因此以上新增计数合计 36 个。

### 完整工具名（102）

`photo_open_image`, `photo_list_documents`, `photo_select_document`, `photo_get_document_state`, `photo_get_preview`, `photo_export_image`, `photo_undo`, `photo_redo`, `photo_replace_region_with_image`, `photo_replace_red_boxes_with_image`, `photo_new_document`, `photo_close_document`, `photo_save_project`, `photo_import_psd`, `photo_export_psd`, `photo_apply_recipe`, `photo_list_templates`, `photo_batch_apply`, `photo_apply_adjustment`, `photo_set_layer_properties`, `photo_select_layer`, `photo_add_layer`, `photo_duplicate_layer`, `photo_delete_layer`, `photo_add_text`, `photo_add_shape`, `photo_move_layer`, `photo_crop_document`, `photo_set_selection`, `photo_find_red_boxes`, `photo_snapshot`, `photo_list_snapshots`, `photo_restore_snapshot`, `photo_inspect`, `photo_assert`, `photo_diff`, `photo_update_text`, `photo_resize_document`, `photo_add_adjustment_layer`, `photo_update_adjustment_layer`, `photo_add_mask`, `photo_remove_mask`, `photo_create_group`, `photo_set_group_properties`, `photo_set_layer_group`, `photo_remove_group`, `photo_select_subject`, `photo_remove_background`, `photo_replace_background`, `photo_detect_text`, `photo_replace_text`, `photo_redact_sensitive`, `photo_pick_best`, `photo_list_filters`, `photo_apply_filter`, `photo_edit_report`, `photo_export_report`, `photo_goto_history`, `photo_permission_status`, `photo_set_permission_mode`, `photo_approve_action`, `photo_search_tools`, `photo_get_guide`, `photo_task_list`, `photo_task_status`, `photo_task_pause`, `photo_task_resume`, `photo_task_cancel`, `photo_task_retry`, `photo_batch_report`, `photo_list_candidates`, `photo_select_candidate`, `photo_compare_candidates`, `photo_add_comment`, `photo_list_comments`, `photo_resolve_comment`, `photo_get_selection_context`, `photo_focus_region`, `photo_import_generated_layer`, `photo_privacy_preview`, `photo_strip_metadata`, `photo_read_metadata`, `photo_write_metadata`, `photo_export_metadata_manifest`, `photo_probe_raw_tools`, `photo_import_raw`, `photo_probe_generation`, `photo_generate_layer`, `photo_validate_recipe`, `photo_validate_skill_pack`, `photo_export_skill_pack`.

`photo_get_document_state` 的 layers 每项现在包含：`id`, `name`, `type`, `visible`, `opacity`, `blendMode`, `index`, `bbox`, `has_mask`, `group_id`, `adjustment`；text 层还有完整 `text` 与 `text_style`（fontFamily / fontSize / bold / italic / color / align / anchor_x / anchor_y），shape 层有 `shape`。顶层还有 `groups`、`layer_count`。

`photo_assert` 的 checks 例子：

```json
{ "checks": [
  { "type": "size", "width": 1080, "height": 1080 },
  { "type": "region_color", "x": 0, "y": 0, "width": 1080, "height": 80, "color": "#111827", "threshold": 0.98 },
  { "type": "no_red_boxes" },
  { "type": "text_contains", "text": "替换成功" }
], "rollback_on_fail": true }
```


## 文件路径与安全

- `path` / `image_path` 用绝对路径（支持 `~` 展开与引号包裹）；相对路径按进程 cwd 解析。
- 图片读取上限 100 MB；`photo_open_image` 不接受非图片/项目文件。
- 导出/预览路径由调用方给出；建议导出到**新文件**，不要覆盖原图。
- 默认 MCP 模式不内嵌模型、不访问网络；仅显式调用 `photo_probe_generation` / `photo_generate_layer` 才会访问配置的生成端点，远程端点必须 `allow_network:true`。RAW 工具只调用本机已安装 CLI，不会自动安装软件。
- 写入行为受共享权限模式约束：`draft` 默认不覆盖源文件或已有目标，`approval` 需要一次性令牌，`controlled` 仅允许授权目录，`paused` 拒绝编辑与写入。主窗口「审阅 → 权限」与 MCP 共享该状态。
- 没有 `delete file`、执行命令、任意文件读之类的工具（只有图片/项目读、导出写、预览临时文件写，以及显式 RAW / 生成桥接）。`photo_pick_best` 默认只读；只有 `write_sidecar:true` 才会按权限写 XMP sidecar。
- `photo_privacy_preview` 只读取元数据；`photo_strip_metadata` 写新副本，不修改原图或 sidecar。隐私检查不能替代人工内容审核。

## 验证

```bash
# dev Electron (macOS)
node tests/e2e_mcp.mjs

# packaged app
PHOTOSTUDIO_MCP_EXE="$PWD/PhotoStudio.app/Contents/MacOS/PhotoStudio" \
PHOTOSTUDIO_MCP_RESULT="$PWD/tests/out/mcp-results-packaged.json" \
node tests/e2e_mcp.mjs
```

结果：**18 / 18**（dev 与 packaged 都过）— `tests/out/mcp-results.json`、`tests/out/mcp-results-packaged.json`。

覆盖：initialize 握手/instructions、102 工具与 schema、空工作区、`photo_open_image`（1333×604 合成样例看板）、`photo_get_document_state`（含 history）、`photo_get_preview`（MCP image content + preview_path）、`photo_find_red_boxes`（2 个红框，69×69/41×41）、`photo_replace_red_boxes_with_image`（image_path → replaced 2）、预览前后变化、`photo_export_image`（PNG 1333×604）、`photo_undo`/`photo_redo`、`photo_apply_adjustment`（黑白）、多文档 open/list/select、缺失文件与未知工具错误、stdout 只有 JSON-RPC、stdin 关闭后 exit 0。

1.1.0 新功能 E2E（`tests/e2e_mcp_v11.mjs`）**54 / 54**：文档 bbox / text_style、snapshot / inspect / assert / diff / restore、update_text、resize、调整图层显隐与更新、蒙版、组、save / close、OCR detect / replace / redact、subject / remove / replace background、PSD 往返、模板 / apply_recipe / batch_apply、**`photo_pick_best`（3 张合成图排序、模糊 / 过曝警告、不改文档、参数校验）**。

选最佳照片另有两套独立测试：纯 Node 评分引擎单测（`tests/test-best-photo.mjs`）**44 / 44**；真实 Electron UI E2E（`tests/e2e_best_photo.mjs`）**36 / 36**（多选上传、题材预设、评分卡片、记住取舍、盲评校准、勾选保留、假 Magpie 的 AI 精排、离线降级、打开为文档、另存副本）。

HTTP E2E（`tests/e2e_mcp_http.mjs`）**8 / 8**；纯 Node HTTP 单测（`tests/test-mcp-http.mjs`）**13 / 13**；批处理 CLI E2E（`tests/e2e_batch_cli.mjs`）**5 / 5**。P0/P1/P2 集成与状态测试：`node tests/test-platform.mjs`（84）、`node tests/test-runtime-state.mjs`（35）、`node tests/test-p1.mjs`（43）、`node tests/test-interop.mjs`（89）、`node tests/test-mcp-p2.mjs`（95）。1.3.1 的当前版本验证见 [docs/VERIFICATION-1.3.1.md](<docs/VERIFICATION-1.3.1.md>)；P0/P1/P2 实现与边界见 [docs/P0-P1-P2-IMPLEMENTATION.md](<docs/P0-P1-P2-IMPLEMENTATION.md>)；历史证据与产物见 [docs/VERIFICATION-1.1.md](<docs/VERIFICATION-1.1.md>)。

滤镜库 E2E（`tests/e2e_filters.mjs`）**80 / 80**：滤镜库对话框、缩略图与卡片名称可见性（默认 / 紧凑窗口）、分类、实时预览、强度、取消恢复、当前图层 / 所有图层 + 撤销、滤镜调整图层 + 编辑 + 撤销、AI `list_filters` / `apply_filter`、MCP `photo_list_filters` / `photo_apply_filter`；`.cube` LUT 导入 / 拒绝 / 移除、LUT 分类与缩略图、LUT 调整图层 + 编辑、AI / MCP `lut_path`、元数据列表与按需读取、LUT 库安全（长名碰撞、同 slug 消歧、符号链接目录 / 索引 / 文件拒绝（含移除）、只读目录移除失败、失败 `lut_path` 不留库、旧索引迁移、列表 64 个上限）。纯 Node 滤镜单测（`tests/test-filters.mjs`）**89 / 89**：25 款滤镜的像素变化、强度 0 不变、确定性、alpha 保持、边界与跨进程确定性；`.cube` 解析（1D / 3D、DOMAIN、错误输入）、三线性插值、强度混合、注册 / 解析 / 移除、长名称 hash slug、元数据桩 + 按需加载 / 同步 loader、未加载时报错。

产物：[review/mcp_preview_after.jpg](<review/mcp_preview_after.jpg>)、[review/mcp_export_after.png](<review/mcp_export_after.png>)、[review/mcp_preview_before.jpg](<review/mcp_preview_before.jpg>)。

### 智能改字 / 锁版式改稿（`photo_analyze_text_style` + `photo_replace_text` 智能模式）

```json
// 1) 分析一行文字的样式（只读）
{ "name": "photo_analyze_text_style", "arguments": { "index": 0 } }
// 或 { "index": 0, "min_font_score": 0.5 } / { "match": "6000" } / { "bbox": {"x":185,"y":1080,"w":535,"h":48}, "text": "东风汽车感恩6000万…" }

// 2) 按原样式替换并锁住版式（自动校验，失败自动回滚）
{ "name": "photo_replace_text", "arguments": { "match": "6000",
  "text": "东风汽车感恩7700万用户相伴暨全新岚图梦想家上市发布会",
  "auto_style": true, "keep_layout": true } }
```

`photo_analyze_text_style` 返回：`text`、`bbox`、`angle`（倾斜角，度）、`font_size`、`weight`（400/500/600/700…）、`bold`、`color`（hex）、`letter_spacing`、`line_height`、`background`（`{type:'solid'|'gradient', color, colors…}`）、`candidates`（`[{font_family, weight, bold, score, font_size}]`，按字形相关性 NCC 排序）、`recommended`（推荐字体 / 字重；同字重候选分数接近时优先同字重）、`needs_manual_font`（低于 `min_font_score`，默认 0.4 时为 true）、`chars`（逐字 bbox，供逐字排版）。完全离线：候选字体来自本机已安装字体清单（macOS：PingFang SC / Hiragino Sans GB / Heiti SC / Songti SC / Arial Unicode MS / Helvetica Neue / Arial / Menlo 等；Windows：Microsoft YaHei / DengXian / SimHei / SimSun / KaiTi / Segoe UI / Arial / Consolas 等）。

`photo_replace_text` 智能模式（`auto_style: true` 或 `keep_layout: true`）：估计样式 → 用估计的背景（纯色或竖向渐变）覆盖旧文字 → 逐字（`keep_layout`）或整行按原字号 / 字重 / 颜色 / 字距 / 倾斜重绘到新图层（名称 `改字 · <新文字>`，历史步骤 `AI: 替换文字`）→ **自动校验**：`verify.diff`（改动像素必须落在目标文字区域 ± `tolerance` 内，默认容差 4px；`diff_threshold` 默认 12）、`verify.ocr`（OCR 复检必须读回新文字；`ocr: false` 时 `degraded: true` 只保留 diff 校验）。任一校验失败 → 自动回滚到替换前（`ok:false, rolled_back:true, layer_id:null, error:'自动校验失败，已回滚：…'`）。

**批量配方** `smart-replace-text`（`app/recipes/smart-replace-text.json`）：步骤 `photo_replace_text {match:"{{match}}", text:"{{text}}", auto_style:true, keep_layout:true, verify:true}`，可用于 `photo_apply_recipe`、`photo_batch_apply` 与 `--batch` CLI。

**回归案例（6000 万 → 7700 万展板）**：`tests/e2e_mcp_smart_text.mjs` 对真实展板照片裁出文字行（1070×96）→ `photo_detect_text`（conf 86）→ `photo_analyze_text_style`（PingFang SC 600 / 32px / #5b5755 / 字距 6.45 / 倾斜 -0.75° / 渐变背景）→ `photo_replace_text {match:"6000", auto_style, keep_layout}`（逐字排版，`verify.ok`，目标区域外 0 像素改动，OCR 读回 7700）→ `photo_diff` → `photo_assert text_contains "7700"` 通过、"6000" 失败 → `photo_apply_recipe smart-replace-text` 与 `photo_batch_apply` 两张批量输出。合成 fixture 覆盖不同字体 / 颜色 / 渐变背景 / 倾斜 / 渐变字与 `ocr:false` 降级、失败回滚（`diff_threshold: 255`）。

### 完整工具名（92）

`photo_open_image`, `photo_list_documents`, `photo_select_document`, `photo_get_document_state`, `photo_get_preview`, `photo_export_image`, `photo_undo`, `photo_redo`, `photo_replace_region_with_image`, `photo_replace_red_boxes_with_image`, `photo_new_document`, `photo_close_document`, `photo_save_project`, `photo_import_psd`, `photo_export_psd`, `photo_apply_recipe`, `photo_export_report`, `photo_permission_status`, `photo_set_permission_mode`, `photo_approve_action`, `photo_search_tools`, `photo_get_guide`, `photo_list_templates`, `photo_batch_apply`, `photo_task_list`, `photo_task_status`, `photo_task_cancel`, `photo_task_pause`, `photo_task_resume`, `photo_task_retry`, `photo_batch_report`, `photo_import_generated_layer`, `photo_list_candidates`, `photo_select_candidate`, `photo_compare_candidates`, `photo_probe_raw_tools`, `photo_import_raw`, `photo_read_metadata`, `photo_write_metadata`, `photo_strip_metadata`, `photo_privacy_preview`, `photo_export_metadata_manifest`, `photo_probe_generation`, `photo_generate_layer`, `photo_validate_recipe`, `photo_export_skill_pack`, `photo_validate_skill_pack`, `photo_pick_best`, `photo_apply_adjustment`, `photo_set_layer_properties`, `photo_select_layer`, `photo_add_layer`, `photo_duplicate_layer`, `photo_delete_layer`, `photo_add_text`, `photo_add_shape`, `photo_move_layer`, `photo_crop_document`, `photo_set_selection`, `photo_find_red_boxes`, `photo_snapshot`, `photo_list_snapshots`, `photo_restore_snapshot`, `photo_inspect`, `photo_assert`, `photo_diff`, `photo_edit_report`, `photo_goto_history`, `photo_get_selection_context`, `photo_focus_region`, `photo_add_comment`, `photo_list_comments`, `photo_resolve_comment`, `photo_update_text`, `photo_resize_document`, `photo_add_adjustment_layer`, `photo_update_adjustment_layer`, `photo_add_mask`, `photo_remove_mask`, `photo_create_group`, `photo_set_group_properties`, `photo_set_layer_group`, `photo_remove_group`, `photo_select_subject`, `photo_remove_background`, `photo_replace_background`, `photo_detect_text`, `photo_analyze_text_style`, `photo_replace_text`, `photo_redact_sensitive`, `photo_list_filters`, `photo_apply_filter`, `photo_analyze_text_style`, `photo_check_ecommerce_compliance`, `photo_fix_ecommerce_compliance`, `photo_edit_generate`, `photo_generate_candidates`, `photo_detect_annotations`, `photo_apply_annotations`, `photo_privacy_audit`, `photo_privacy_redact`, `photo_scan_catalog`, `photo_recent_files`.

`photo_get_document_state` 的 layers 每项现在包含：`id`, `name`, `type`, `visible`, `opacity`, `blendMode`, `index`, `bbox`, `has_mask`, `group_id`, `adjustment`；text 层还有完整 `text` 与 `text_style`（fontFamily / fontSize / bold / italic / color / align / anchor_x / anchor_y），shape 层有 `shape`。顶层还有 `groups`、`layer_count`。

`photo_assert` 的 checks 例子：

```json
{ "checks": [
  { "type": "size", "width": 1080, "height": 1080 },
  { "type": "region_color", "x": 0, "y": 0, "width": 1080, "height": 80, "color": "#111827", "threshold": 0.98 },
  { "type": "no_red_boxes" },
  { "type": "text_contains", "text": "替换成功" }
], "rollback_on_fail": true }
```

## 电商主图合规（2 个工具）

| 工具 | 说明 |
| --- | --- |
| `photo_check_ecommerce_compliance` | 本地离线检查当前文档：最小边、1:1 比例、白底（边界像素）、主体占比与居中、透明背景、OCR 水印/促销文字、可选文件大小/格式；预设 `generic` / `taobao` / `jd` / `amazon`，阈值可覆盖。返回 `checks[]`、`metrics{}`、`suggestions[]`、`ok`。 |
| `photo_fix_ecommerce_compliance` | 一键修复：必要时 `photo_remove_background` → 以 contain + 4% 边距合成 `size×size` 纯白方图 → 打开为新文档 → 复检；返回 `before` / `after` / `actions[]` / `output_path`。 |

详见 [docs/ECOMMERCE_COMPLIANCE.md](docs/ECOMMERCE_COMPLIANCE.md)。测试：`tests/test-compliance.mjs`（30/30）与 `tests/e2e_mcp_compliance.mjs`（17/17）。

## 本地生成式编辑与多模型候选（2 个工具）

| 工具 | 说明 |
| --- | --- |
| `photo_edit_generate` | 任务化本地生成式编辑：`edit` / `inpaint` / `remove_object` / `outpaint` / `upscale`；自动把当前文档作为图生图输入，bbox 写入 prompt，结果作为新候选图层导入（不覆盖原图），返回 `plan` / `candidate_id` / `diff`。 |
| `photo_generate_candidates` | 同一 prompt 发给 2–6 个 targets（不同模型/provider），逐个导入为候选图层，返回 `comparison[]`（每候选 changed_pixels / changed_fraction / bbox）；失败隔离。 |

详见 [docs/GENERATION_TASKS.md](docs/GENERATION_TASKS.md)。测试：`tests/test-generation-tasks.mjs`（28/28）与 `tests/e2e_mcp_generation_tasks.mjs`（20/20）。

## 标注驱动 2.0 与隐私体检（4 个工具）

| 工具 | 说明 |
| --- | --- |
| `photo_detect_annotations` | 检测画布上的彩色标注（红/橙/黄/绿/蓝/紫）：矩形框（`kind=box`，返回框内 `inner`）与标记（`kind=mark`）；可选 OCR 解析框左上角数字编号（`number`）。 |
| `photo_apply_annotations` | 按标注批量处理：`replace`（框内换本地图片）/ `redact`（打码）/ `fill`（纯色覆盖）/ `skip`；选择器 `all` / `color` / `number` / `index` / `kind`。 |
| `photo_privacy_audit` | 隐私体检：OCR 敏感文字（身份证/手机号/邮箱/银行卡/长数字/敏感词/水印）+ 元数据风险（地点/城市/作者/版权/时间/来源/说明/敏感词）+ 0–100 安全评分 + 建议；可写自包含 HTML 报告（`report_path`）。 |
| `photo_privacy_redact` | 一键脱敏：OCR 打码（`photo_redact_sensitive all`）+ 元数据剥离（`photo_strip_metadata` → 新文件）+ 复检；返回 before/after 报告与动作。 |

详见 [docs/ANNOTATIONS_PRIVACY.md](docs/ANNOTATIONS_PRIVACY.md)。测试：`tests/test-annotation-v2.mjs`（24/24）、`tests/test-privacy-audit.mjs`（28/28）、`tests/e2e_mcp_annotations_privacy.mjs`（24/24）。

## 轻量目录与最近文件（2 个工具）

| 工具 | 说明 |
| --- | --- |
| `photo_scan_catalog` | 扫描目录里的图片（PNG/JPG/WebP/GIF/BMP，可选 RAW / PSD）：返回 name / path / size / mtime / width / height / format / kind；只读；`recursive` 最多 2 层，`limit` 默认 500。 |
| `photo_recent_files` | 最近文件列表（最新在前、去重、最多 50）：`list` / `add` / `remove` / `clear`；`photo_open_image` 打开图片会自动记录。 |

详见 [docs/CATALOG.md](docs/CATALOG.md)。测试：`tests/test-catalog.mjs`（27/27）与 `tests/e2e_mcp_catalog.mjs`（19/19）。

## Windows 构建

- 运行时：Electron 45.8.2 **win32-x64**（`electron-v45.8.2-win32-x64.zip`，sha256 `995589…3b3`）。
- 包内容：`PhotoStudio-win-x64/PhotoStudio.exe`（PE32+ x64；用 resedit-cli 替换图标 + FileDescription/ProductName/版本 1.3.1.0）、`resources/app/`（main / updater / ai-harness / mcp-server / mcp-http / ocr / psd / preload / filters / best-photo / tutorials / html / css / js / recipes / assets / node_modules）、`README-Windows.md/.txt`、`MCP.md`、`mcp-config.example.json`。
- 大小：约 250 MB zip（新增 OCR traineddata 与 PSD 依赖）；解压后约 560 MB。
- 未做代码签名（与 macOS 的 ad-hoc 一样）；Windows 首次打开可能需要 SmartScreen “更多信息 → 仍要运行”。
- **Windows 实机验证**：已新增 `.github/workflows/windows.yml`（`windows-latest`：语法 + 纯 Node 单测 + Electron selftest + MCP/batch E2E + UI E2E）与本机冒烟脚本 `scripts/windows-smoke.ps1`，见 [docs/VERIFICATION-WINDOWS.md](docs/VERIFICATION-WINDOWS.md)。首次真机/CI 运行结果待补；如果报错请把截图、stderr 与 `tests/out/*-results.json` 发回来。

## 限制

- HTTP 模式是 loopback-only、POST-only；不提供 SSE GET 流；一次只跑一个工作区。
- 一次只跑一个 MCP 进程（一个窗口、一个工作区）；多个连接器会话请各自启动。
- `photo_get_preview` 是缩略图（≤900px JPEG）；导出才是全分辨率。
- `photo_snapshot` 只存在内存（最多 24 个），MCP 进程退出即消失；跨会话请用 `photo_save_project`。
- `photo_assert` 的 `text_contains` 会跑本地 OCR（首次数秒）；其它检查是即时的。
- 本地 OCR 对清晰 UI 文字好，手写 / 极小字 / 旋转 / 复杂背景较弱；主体选择是边界颜色 flood fill，复杂照片需手动选区。
- PSD 只支持 RGB 8-bit 普通图层；组展平、文字转栅格、蒙版 / 样式不往返。
- 调整图层作用于其下所有图层（无专属蒙版 / 剪贴）；图层组单层。
- Windows 构建仍是 macOS 交叉编译产物；已加 Windows CI + 本机冒烟脚本，真机结果待补（[docs/VERIFICATION-WINDOWS.md](docs/VERIFICATION-WINDOWS.md)）。
