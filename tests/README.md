# PhotoStudio 测试说明

所有测试都直接启动 Electron 窗口（Playwright `_electron`），不是浏览器模拟。  
在仓库根目录运行；先 `cd app && npm ci` 安装依赖（包括 Playwright 和 Electron）。

## 1. 原功能 E2E — 39 / 39 通过

```bash
node tests/e2e_photostudio.mjs
```

结果：[out/qa-results.json](out/qa-results.json)。覆盖：启动 demo / 必需 data-testid / 无横向溢出；新建 900×600 文档；画笔 + 撤销 + 重做；图层增删复制、不透明度、混合模式、眼睛显隐；矩形选区 + marching ants；文字层；亮度/对比度调整；文字编辑；缩放；PNG/JPG 导出；.pstudio 保存与重开；1040×615 紧凑布局 + Layers 抽屉 + Esc 关闭；无外网、无 pageerror、无 console error；可见按钮均有可访问名称。

## 2. 真实 Magpie AI E2E — 31 / 31 通过

需要本机 Magpie 网关在 `127.0.0.1:3425` 运行（默认模型 `auto/glm-5.2`）。

```bash
node tests/e2e_ai.mjs
```

结果：[out/ai-e2e-results.json](out/ai-e2e-results.json)。实际启动 Electron → 点右侧 Agent tab → 从 127.0.0.1:3425 读取模型 → 默认 auto/glm-5.2 → 发送 “Brighten the image by about 25 and add a large centered title 'AURORA' near the top in white” → 看到 streaming 文字 → 模型调用两个工具（apply_adjustment + add_text）→ 像素与图层真实改变、AURORA 中心 799.975、History 两步 → 工具活动、Undo checkpoint、Run settings（提供方取自模型列表的 `owned_by`；「思考深度」下拉与网关声明的 `reasoning_levels` 一致 → 选择档位后按模型持久化并显示在模型信息 / 模型选项 → 重置为默认清掉保存值）、Full screen chat、New chat / History → Undo this turn 整轮回退 → 新对话真实 `delete_layer` 审批（Allow）→ 1040×615 drawer 适配；0 console error，渲染层 0 HTTP(S) 请求。

截图：[out/ai_panel_initial.png](out/ai_panel_initial.png) · [out/ai_panel_after_edit.png](out/ai_panel_after_edit.png) · [out/ai_approval_modal.png](out/ai_approval_modal.png) · [out/ai_panel_1040.png](out/ai_panel_1040.png)。

## 3. 上传 + 红框换图 E2E — 16 / 16 通过

需要本机 Magpie 网关。

```bash
node tests/e2e_ai_upload.mjs
```

结果：[out/ai-upload-results.json](out/ai-upload-results.json)。场景使用**全新合成样例**：[fixtures/sample_board_red_boxes.png](fixtures/sample_board_red_boxes.png)（1333×604，2 个红框）与 [fixtures/sample_replacement.png](fixtures/sample_replacement.png)（269×260，STARFALL 替换图）。脚本打开截图 → 点右侧 AI 助手 → 用 `setInputFiles` 上传替换图（待发送 tray 出现缩略图）→ 发送“把红框中的图片替换为我上传的这张图片。” → 真实 auto/glm-5.2 调 `replace_red_boxes_with_image`（可先调 `find_red_boxes` 看坐标）→ 两处 inner（69×69 / 41×41）替换、红框 ring 的红色像素从 >500 到 0、框外像素 0 变化、尺寸不变、消息附件卡片、Undo 本轮恢复原图、无 console/page error。

截图：[out/ai_upload_ready.png](out/ai_upload_ready.png) · [out/ai_upload_after_replace.png](out/ai_upload_after_replace.png) · [out/ai_upload_after_replace_document.png](out/ai_upload_after_replace_document.png)。

## 4. MCP stdio E2E — 18 / 18 通过

```bash
node tests/e2e_mcp.mjs
```

真实 Electron 子进程：macOS / Linux 直连 `electron . --mcp`；Windows 由共享 helper 以 `ELECTRON_RUN_AS_NODE=1` 启动 `mcp-stdio-bridge.js`，再连接隐藏的 loopback 后端。覆盖 stdin/stdout newline-delimited JSON-RPC：initialize → tools/list（102 个工具）→ photo_open_image（1333×604 合成样例看板）→ get_document_state → get_preview（MCP image content + preview_path）→ find_red_boxes → replace_red_boxes_with_image(image_path) → 预览变化 → export PNG 1333×604 → undo/redo → apply_adjustment（黑白）→ 打开第二个文档/list/select → 缺失文件/未知工具错误 → stdin 关闭后 exit 0。结果：[out/mcp-results.json](out/mcp-results.json)；打包版：[out/mcp-results-packaged.json](out/mcp-results-packaged.json)。截图：[out/mcp_preview_before.jpg](out/mcp_preview_before.jpg) · [out/mcp_preview_after.jpg](out/mcp_preview_after.jpg) · [out/mcp_export_after.png](out/mcp_export_after.png)。

打包版复测（macOS）：

```bash
PHOTOSTUDIO_MCP_EXE="$PWD/PhotoStudio.app/Contents/MacOS/PhotoStudio" \
PHOTOSTUDIO_MCP_RESULT="$PWD/tests/out/mcp-results-packaged.json" \
node tests/e2e_mcp.mjs
```

## 4.1 1.1.0 / 1.2.0 新增测试（全部通过）

| 脚本 | 结果 | 覆盖 |
| --- | --- | --- |
| `node tests/e2e_mcp_v11.mjs` | **55 / 55** | 文档 bbox / text_style、snapshot / inspect / assert / diff / restore、update_text、resize、调整图层显隐与更新、蒙版、组、save / close、OCR detect / replace / redact、subject / remove / replace background、PSD 往返、模板 / apply_recipe / batch_apply、`photo_pick_best`（5 项，含 JPEG EXIF 与 HDR 组保护） |
| `node tests/e2e_mcp_http.mjs` | **8 / 8** | 真实 `--mcp-http --mcp-port 0`：health、initialize + session id、tools/list 102、tools/call、202 通知、GET 405 |
| `node tests/test-mcp-http.mjs` | **14 / 14** | 纯 Node HTTP 传输：health、session、batch、CORS、Host / Origin 拒绝、400 / 404 / 405 / 413 |
| `node tests/test-filters.mjs` | **89 / 89** | 纯 Node 滤镜单测（`app/filters.js`）：25 款滤镜注册表、逐滤镜像素变化 / 强度 0 不变 / 确定性 / alpha 保持 / 输入不修改、强度混合、边界与异常、跨进程确定性、合成 PNG 输出到 `out/filters/`；`.cube` LUT 解析（1D / 3D、DOMAIN、错误输入）、三线性插值、强度混合、注册 / 解析 / 移除；长名称 hash slug、元数据桩 + 按需加载（同步 / 异步 loader）、未加载时报错 |
| `node tests/e2e_filters.mjs` | **80 / 80** | 真实 Electron：滤镜 → 滤镜库… 对话框、缩略图与卡片名称可见性（默认 / 紧凑窗口）、分类、实时预览、强度、取消恢复、当前图层 / 所有图层 + 撤销、滤镜调整图层 + 编辑 + 撤销、AI `list_filters` / `apply_filter`、MCP `photo_list_filters` / `photo_apply_filter`；LUT 导入 / 拒绝 / 移除、LUT 分类与缩略图、LUT 调整图层 + 编辑、AI / MCP `lut_path`、元数据列表与按需读取、LUT 库安全（长名碰撞、同 slug 消歧、符号链接目录 / 索引 / 文件拒绝（含移除）、只读目录移除失败、失败 `lut_path` 不留库、旧索引迁移、列表 64 个上限）、无 pageerror |
| `node tests/e2e_batch_cli.mjs` | **5 / 5** | `--batch app/recipes/ecommerce-multi-size.json --in --out` → 2 输入 × 3 尺寸 = 6 输出；尺寸校验 |
| `node tests/e2e_ui_v11.mjs` | **14 / 14** | MCP 向导（标签切换 / HTTP）、场景模板应用、调整图层复选框 + 编辑、蒙版按钮、组按钮、OCR 改字对话框、无 pageerror / console error / 溢出 |
| `node tests/test-ocr.mjs` | **42 / 42** | tesseract.js 真实中英文 fixture、行排序 / bbox、minConfidence、坏图 / 超时 / worker 恢复；生成中文样例图用 python3 + PIL |
| `node tests/test-psd.mjs` | **134 / 134** | ag-psd 往返：3 层、16 blend modes、alpha、保真结构、组与蒙版、偏移、文字层、异常输入 |

结果 JSON：`out/mcp-v11-results.json`、`out/mcp-http-e2e-results.json`、`out/mcp-http-results.json`、`out/batch-cli-results.json`、`out/ui-v11-results.json`、`out/filters/results.json`、`out/filters/e2e-filters-results.json`、`out/ocr-results.json`、`out/psd-test-results.json`。  
OCR 中文 fixture：`fixtures/ocr_sample_zh.png`（1000×420，自造文字“星光修图工作室 / 本地文字识别测试 / …”，无任何真实数据）。  
完整验证记录：[../docs/VERIFICATION-1.1.md](../docs/VERIFICATION-1.1.md)。

## 4.2 选最佳照片（AI 选片）

| 脚本 | 结果 | 覆盖 |
| --- | --- | --- |
| `node tests/test-best-photo.mjs` | **44 / 44** | `app/best-photo.js` 纯 Node 单测：合成图的清晰 / 模糊、过曝 / 过暗、噪点、灰度、低对比、构图居中 / 角落排序；dHash 近重复分组；AI 分数融合（60% AI + 40% 本地）；30 张批量；1 张 / 纯色 / 3×3 / 非法输入等边界 |
| `node tests/e2e_best_photo.mjs` | **43 / 43** | 真实 Electron：顶栏「选最佳」入口、多选上传、题材预设、个人风格学习、盲评校准、逐脸闭眼 / 表情提示与非生物识别声明、HDR / 包围组整组保护、问题到教程、一键修与前后对比、修复图导出、「修图并交付」、假 Magpie 的 AI 精排、离线降级、打开为文档、另存副本与同名 `-2` 后缀、0 外网请求 |

`tests/e2e_mcp_v11.mjs` 另外覆盖 `photo_pick_best`（5 项检查，55 / 55）：3 张合成图的排序与警告、不改文档、少于 2 个路径报错，以及 `ExposureBias=0` 时依据快门 / 光圈 / ISO 识别并保护包围曝光组。

结果 JSON：`out/best-photo-results.json`、`out/best-photo-ui-results.json`。

## 4.3 P0/P1/P2 平台与互操作测试

| 脚本 | 结果 | 覆盖 |
| --- | --- | --- |
| `node tests/test-platform.mjs` | **84 / 84** | 证据包、权限、工具目录、可观测批量任务、隐私预览、路径冲突与字节保护 |
| `node tests/test-runtime-state.mjs` | **35 / 35** | 共享任务 / 权限状态原子持久化、任务控制命令、权限同步、损坏状态 fail-closed |
| `node tests/test-p1.mjs` | **61 / 61** | 选片 2.0、JPEG EXIF、离线逐脸提示、HDR 组保护、相似阈值、盲评、个人风格、选区桥、配方 2.0、技能包、学习闭环、断言去重、一键修安全边界与自适应曝光 |
| `node tests/test-interop.mjs` | **89 / 89** | JPEG / PNG EXIF、GPS、XMP、IPTC 容器扫描，剥离、sidecar 硬链接防护与元数据往返 |
| `node tests/test-mcp-p2.mjs` | **98 / 98** | MCP 权限、任务、配方、路径解析、RAW / 生成桥接、元数据与候选流程 |

实现总览与边界见 [../docs/P0-P1-P2-IMPLEMENTATION.md](../docs/P0-P1-P2-IMPLEMENTATION.md)。

## 5. AI 离线 / 错误路径 — 4 / 4 通过

```bash
node tests/e2e_ai_offline.mjs
```

用 `PHOTOSTUDIO_AI_BASE_URL=http://127.0.0.1:9/v1` 启动：面板显示 Magpie offline，banner + Retry 可见，composer 仍可输入；发送后出现错误消息并回 idle。结果：[out/ai-offline-results.json](out/ai-offline-results.json)。

## 6. 应用内自测 — OpenAI Agents SDK fake client + 附件/红框

```bash
cd app
npm run selftest                                  # 406 / 406
npm run selftest -- --size=1040x615               # 411 / 411
# 打包版（先 npm run package）
./dist/PhotoStudio.app/Contents/MacOS/PhotoStudio --selftest   # 406 / 406（1.6.0；1440×900）
```

结果 JSON 保存在本机 `app/shots/`（被 `.gitignore` 忽略，不随仓库提交）。AI 自测使用 fake Agents SDK client，不依赖真实 Magpie：覆盖 Agent tab/sidebar 布局、models/status、offline+Retry、context chip、suggestions、51 个工具的真实像素检查、streamed text + step progress、tool-call → renderer 执行 → tool-result IPC、tool summaries/details、Undo checkpoint、旧截图剥离、step budget、max-turns note、思考深度（按所选模型的档位列表、按模型持久化到 `photostudio.ai.reasoning.v1`、模型信息 / 模型选项显示 `思考 高`、不支持思考的模型禁用、切换模型恢复、运行中禁用、run payload 带 `reasoning`、重置为默认后不再发送）、错误+Retry、Stop、approval Allow/Deny、compaction、History、corrupt storage、full screen、快捷键；以及附件/红框测试（file input 上传、文本附件、待发送 chip 移除、不支持类型、附件目录、input_image payload、find_red_boxes、replace_red_boxes_with_image、replace_region_with_image、Undo、附件缺失错误）。

## 6.1 自动更新 — 99 / 99 + 29 / 29

```bash
node tests/test-updater.mjs        # 99（纯 Node + mock HTTP，无 Electron）
node tests/e2e_ui_updater.mjs      # 29（真实 Electron + mock GitHub Releases）
```

`test-updater.mjs` 用本地 mock HTTP 服务测试：semver 比较（含 prerelease / 数字序）、平台 / 架构资产选择（mac zip / dmg 回退 / win zip / 不支持平台）、`SHA256SUMS.txt` 解析、检查更新 / 离线 / 404 / 坏 JSON、下载进度、校验和匹配与不匹配（拒绝并删除）、缺少校验条目、跳过版本持久化、开发模式只提示、macOS 暂存解压 + helper 脚本、Windows helper 生成、安装前重新校验拒绝被篡改的文件、路径引号转义、安装幂等与异步 helper 错误、spawn 超时、安装准备失败恢复；另覆盖注入 fetch 的代理感知下载、Electron `net.request` 重定向 / 流式响应 / 响应体超时 / 取消适配器、最多 3 次尝试（指数退避）、自动下载标记、并发检查 / 下载合并及 check/download 竞争、跳过版本并发一致性与跳过期间在途下载丢弃、TLS / 代理 / 连接中断错误映射、HTTPS 约束、HTTPS→HTTP 重定向拒绝与重复下载复用。

`e2e_ui_updater.mjs` 启动真实 Electron（`PHOTOSTUDIO_E2E_HIDDEN=1` 隐藏窗口、`PHOTOSTUDIO_USER_DATA_DIR` 隔离配置、`PHOTOSTUDIO_UPDATE_API_BASE` 指向 mock Releases）：帮助菜单项、手动检查、版本 / 更新说明 / 下载进度 / 100% 校验通过、手动下载后从帮助菜单重新打开恢复安装、开发模式只提示不安装、跳过此版本写入 `updater.json` 并在下次自动检查时生效、校验失败拒绝安装、DMG-only 下载但不提供自动安装、稍后关闭、离线优雅提示、延迟自动检查后台下载、校验通过后弹出重启确认、稍后重启保留安装包、再次打开直接继续安装，以及跳过版本重启后不下载不弹窗；每个场景都断言渲染层 0 个 HTTP(S) 请求、0 console error / pageerror。结果 JSON：`out/updater-results.json`、`out/ui-updater-results.json`。

1.3.1 的真实 Electron 网络栈下载与发布证据见 [../docs/VERIFICATION-UPDATER.md](../docs/VERIFICATION-UPDATER.md) 和 [../docs/VERIFICATION-1.3.1.md](../docs/VERIFICATION-1.3.1.md)；`out/updater-results-1.3.0.json`、`out/ui-updater-results-1.3.0.json` 是 1.3.0 历史快照。

## 6.2 极简界面 / 内置摄影教程 — 18 / 18 + 21 / 21

```bash
node tests/test-tutorials.mjs                 # 18（纯 Node 数据、示例、断言与安全测试）
node tests/e2e_ui_workspace_tutorials.mjs     # 21（真实 Electron UI）
```

`test-tutorials.mjs` 校验 5 个分类、9 节原创中文教程、章节深度、练习与检查清单、9 张本地 SVG 示例图、可执行 `evaluation.assertions`、Adobe / Nikon / Canon / Cambridge in Colour 的 https 来源白名单，以及数据中不存在脚本、iframe、`javascript:`、`http://`，渲染器也不含外跳或网络 API。

`e2e_ui_workspace_tutorials.mjs` 覆盖顶栏极简 / 全功能切换、布局持久化、极简模式隐藏专业工具栏并展开 AI 面板、自然语言快捷指令只填入不自动发送、极简引导中的教程入口、恢复全功能、教程入口、9 节教程与 6 个分类、1040×615 紧凑窗口适配、分类筛选不重置、教程切换、全文搜索与分类交集、无结果提示、输入焦点保持、恶意搜索词转义、输入法组合态 Escape、双向 Tab 焦点陷阱、弹窗焦点进入 / 返回、无外部锚点 / 无跳转、渲染层 0 外网请求、无 pageerror / console error。

应用内 selftest 另有「tutorials」小节 10 项（1440 下 406 / 406、1040 下 411 / 411）：模块与阅读器加载、`tutorials-dialog` 命令打开（6 分类 / 9 节 / 完整文章 / 状态栏）、27 条参考来源均为白名单 https 纯文本且弹窗内无 `a[href]` / iframe / script、分类筛选、切换教程并记住上次、全文搜索、搜索 × 分类交集与空结果提示、切回全部恢复、搜索框内 Esc 先清空不关窗、再按 Esc 关闭并清空 modal 状态。

## 6.3 界面风格（极简 / 全功能）— 25 / 25

```bash
node tests/e2e_ui_modes.mjs                   # 25（真实 Electron + 离线 Magpie）
```

`e2e_ui_modes.mjs` 在 `PHOTOSTUDIO_AI_BASE_URL=http://127.0.0.1:9/v1`（Magpie 不可达）下验证：默认全功能布局不变、顶栏「极简 / 全功能」切换器、极简模式隐藏工具栏 / 选项栏 / 右侧面板 / 状态栏并停靠 AI 对话栏、最少入口（打开 / 新建 / 导出 / 撤销 / 重做）、引导折叠后释放聊天区、本地规则快捷调整（黑白）离线生效且可撤销、极简「新建」打开新建文档对话框、切回全功能恢复界面与 AI 面板原展开状态、极简模式保持 AI 对话栏可见、刷新后保持极简偏好、1040×615 紧凑宽度下极简顶栏切换器与可读聊天区可用且全功能在文档标签栏右侧有切换入口、视图菜单命令可切换、0 外网请求、无 console error / pageerror。结果 JSON：`out/ui-modes-results.json`；截图：`out/ui_modes_minimal_1440.png`、`out/ui_modes_minimal_1040.png`、`out/ui_modes_full_1040.png`。

## 6.4 思考深度（reasoning effort）— 19 / 19

```bash
node tests/test-ai-reasoning.mjs              # 19（纯 Node + 本地假 Magpie，无 Electron）
```

`test-ai-reasoning.mjs` 覆盖 `app/ai-harness.js` 的思考深度链路：`aiNormalizeReasoningEffort`（SDK 认可档位、大小写 / 空白、未知值拒绝）、`aiNormalizeReasoningLevels`（`reasoning_levels` 与 `supported_reasoning_levels: [{ effort }]`、去重、丢弃未知、`none → max` 规范排序、显式空数组优先）、`aiNormalizeModel`（`reasoning` / `reasoningLevels` 默认 `false` / `[]`，仅声明档位也视为支持思考）、`aiAgentModelSettings`（有效档位 → `{ reasoning: { effort } }`，空 / 未知 → `undefined`）；再注册真实 `registerAiHarness`（fake `ipcMain`）连接本地假 Magpie HTTP 服务：`ai:list-models` 把 `reasoning_levels` 透传到模型列表；`ai:run` 带 `reasoning: 'high'` 时真实 `@openai/agents` 0.25.0 的流式 Chat Completions 请求体含 `reasoning_effort: 'high'` 且返回 `reasoning: 'high'`；不带 `reasoning` 或传未知档位时请求体不含 `reasoning_effort`；`low` 原样透传。结果 JSON：`out/ai-reasoning-results.json`。

## 6.5 自动保存与崩溃恢复 — 16 / 16 + 21 / 21

```bash
node tests/test-autosave.mjs                   # 16（纯 Node，存储 / 校验 / 安全边界）
node tests/e2e_ui_autosave.mjs                 # 21（真实 Electron，恢复与关闭保护）
```

`test-autosave.mjs` 覆盖缺失 / 正常 / 覆盖 / 过期会话、原子写入与 `0600` 权限、schema 和 `.pstudio` 项目校验、文档数量与 256 MB 读写上限、损坏 JSON 隔离、清除以及 symlink 目录 / 文件拒绝。`e2e_ui_autosave.mjs` 覆盖交互模式初始化、clean 启动不写文件、单实例保护、dirty 与仅评论变更自动暂存、重启恢复蒙版 / 调整层 / 组 / 元数据 / 选区 / 评论、关闭标签页三选一保护、恢复模态防穿透、原生 `app.quit` 退出保护与退出前 flush、暂存退出后的再次恢复、干净退出清除旧暂存、损坏会话全有或全无保留，以及「保存并关闭」写出有效项目并清理暂存。结果 JSON：`out/autosave-results.json`、`out/ui-autosave-results.json`。

## 7. 其它

- 打包版真实 AI：packaged app 连接 Magpie 完成一次真实 `apply_adjustment` → `AI: 黑白`。
- Windows x64 交叉构建：未在 Windows 实机运行；豆包接入手册 [../DOUBAO_MCP_GUIDE.md](../DOUBAO_MCP_GUIDE.md)；协议说明 [../MCP.md](../MCP.md)。
- 完整结果与截图见 [out/](out/)，AI 截图在 [../review/](../review/)。
- 界面全中文化的逐条映射（940 条）在 [../review/i18n_map.md](../review/i18n_map.md)。
- 截图 fixture 为全新合成样例，不是任何真实订单/用户截图；替换图也是合成图（见 [fixtures/README.md](fixtures/README.md)）。
