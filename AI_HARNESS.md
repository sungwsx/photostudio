# PhotoStudio AI Agent — OpenAI Agents SDK harness

2026-12-22 · OpenAI Agents SDK harness + 全中文 UI + 附件上传 + 红框换图

> 2026-12-23 增补：新增独立的 **MCP stdio server**（`--mcp`）供豆包等外部 Agent 调用，并新增 Windows x64 包。它与本文件的 in-app Agents SDK harness 相互独立；详见 [MCP.md](<MCP.md>) 与 [DOUBAO_MCP_GUIDE.md](<DOUBAO_MCP_GUIDE.md>)。  
> 2026-12-24 · 1.1.0：MCP 增至 **55 tools**（1.1.0 的 30 个 + `photo_pick_best` + 滤镜 `photo_list_filters` / `photo_apply_filter`；并加 loopback Streamable HTTP）；in-app harness 增至 **39 tools**（snapshot / inspect / assert / diff / update_text / resize、调整图层、蒙版、组、OCR、抠图、PSD、配方 / 批处理、滤镜 `list_filters` / `apply_filter`）。
>
> 2026-12-27 · 思考深度：Run settings 新增「思考深度」下拉，按所选模型声明的 `reasoning_levels` 选档（默认不发送），按模型记住（`photostudio.ai.reasoning.v1`），`ai:run` 以 `Agent.modelSettings.reasoning.effort` 透传为请求体 `reasoning_effort`。

## 结论

PhotoStudio 内置 AI 助手现在用 **OpenAI Agents SDK 0.25.0** 作为 agent harness，在 Electron main 进程里运行（`ai-harness.js`）；模型仍走本机 **Magpie** 的 OpenAI-compatible Chat Completions。入口和形态按 pen.dev 的 Agent 侧栏重做：**右侧边栏的 Agent tab**、上下文 chip、composer footer 里的模型选择器、Run settings、全屏对话、Human-in-the-loop 审批，以及每轮一个 “Undo this turn” checkpoint。

不接 DeepSeek Harness 的原因见之前的对比结论：DSH 是完整通用 agent 平台（780MB / 665 packages、独立子进程与 Node 运行时、默认 bash + danger-full-access），对“只改当前画布”的 PhotoStudio 过重。DSH 的强项（compaction、session log、skills）不是本轮 PhotoStudio 的首要矛盾；如要 DSH，正确用法是把 PhotoStudio 暴露成 MCP 工具给 DSH，而不是把 DSH 塞进 app。

## 第三轮增补：全中文 UI、附件上传、红框换图

- **全中文化**：index.html / app.js / engine.js / main.js 的所有用户可见文案改为中文（含 aria-label、title、toast、状态提示、快捷键/关于、原生菜单与文件对话框）。`<html lang="zh-CN">`；本地规则支持中文关键词；审计映射 940 条见 `review/i18n_map.md`。协议枚举、data-testid、模型 id、文件名保持英文。
- **附件上传**：composer 的回形针按钮 / 隐藏 file input / 拖入 / 粘贴。支持图片（PNG/JPG/WebP/GIF/BMP）与文本（txt/md/json/csv/tsv/log/xml/html/css/js/ts/yaml/yml）；最多 6 个待发送；图片 >2400px 或 dataURL >2.2MB 会自动缩小转 JPEG；文本截到 20k 字符。待发送区有缩略图、尺寸、文件名与移除按钮；发送后用户消息有附件卡片。图片以额外 `input_image` 发给模型，文本内容 inline 进 user text；`[本条消息的附件]` / `[本会话可用附件]` 列出 `attachment_id`。附件存 `session.attachments`（localStorage），旧轮次的图片会被 strip，但附件目录仍可用。
- **红框换图**：新增 3 个工具 → 共 37 个。`find_red_boxes` 以红色连通域检测红色矩形框，返回 outer / border / inner（最大内容连通域）/ background / border_color。`replace_red_boxes_with_image` 新建一个 copy-doc 不透明图层（避免缩放时边界透出旧红框），填背景清掉外框，再把上传图按 cover/contain/stretch 画进 inner；默认 `remove_boxes:true`；一步 `AI: 替换红框图片`。`replace_region_with_image` 是通用矩形版本。系统 prompt 已明确：不要回答“不能导入桌面图片”，直接调用这两个工具。
- **实测**：合成样例看板（1333×604，2 个红框）+ STARFALL 替换图（269×260）→ 真实 auto/glm-5.2 → replace_red_boxes_with_image（模型有时会先调 find_red_boxes 看坐标）→ 两处替换 + 红框消失 + 框外像素 0 变化；E2E 16/16。
- **新 E2E / 测试**：`tests/e2e_ai_upload.mjs`（16 checks，结果 `tests/out/ai-upload-results.json`）；selftest 增 20 项（上传/文本/附件卡片/红框检测/替换/通用区域/错误/undo + 3 个中文规则检查），总数 346→366 / 351→371。

## 增补：思考深度 / reasoning effort（2026-12-27）

- **模型元数据**：`ai:list-models` 的 `aiNormalizeModel` 新增 `reasoning`（bool）与 `reasoningLevels`（来自 Magpie `/v1/models` 的 `reasoning_levels`，或 `supported_reasoning_levels: [{ effort }]`；只保留 SDK 认可的 `none / minimal / low / medium / high / xhigh / max`，去重并按 `none → max` 排序）。`reasoning: true` 但没有档位的模型视为支持思考但无档位可选。
- **UI**：Run settings 的 `#ai-reasoning`（`data-testid="ai-reasoning"`）列出「默认（模型自动）」+ 该模型的档位（关闭 / 极低 / 低 / 中 / 高 / 超高 / 最高）。选择按模型存进 `photostudio.ai.reasoning.v1`（`{modelId: effort}`）；模型信息与模型下拉选项显示 `思考 高`。模型不支持 / 无档位 / 运行中时禁用。未在模型列表里的旧保存值不会显示也不会发送（发送前用当前模型的档位列表校验）。
- **透传**：renderer 只在设置了档位时给 `ai:run` payload 加 `reasoning`；main 用 `aiAgentModelSettings(p.reasoning)` 生成 `{ reasoning: { effort } }` 并设到 `Agent.modelSettings`（未知值丢弃，不发 `reasoning_effort`）；`ai:run` 返回值带 `reasoning`。Agents SDK 0.25.0 的 Chat Completions 路径把它合并进 `providerData.reasoning_effort` → 请求体 `reasoning_effort`。`ai:summarize`（上下文压缩）与 `ai:rank-photos`（AI 精排）保持模型默认，不发送。
- **测试**：`tests/test-ai-reasoning.mjs`（19 项：纯函数 + fake `ipcMain` 注册真实 harness + 本地假 Magpie，断言真实 Agents SDK 的流式请求体 `reasoning_effort`）；selftest 新增 8 项（397 / 402）；`tests/e2e_ai.mjs` 扩至 31 项（真实 Magpie 的档位列表、按模型持久化与重置；模型信息的提供方改从模型列表 `owned_by` 读取，避免网关提供方改名导致误报）。

## 架构

**请求与事件路径**

1. renderer → main：`photoStudio.aiRun({runId, model, systemPrompt, input, maxTurns, tools, approvalTools})`（preload IPC → `ai:run`）。
2. main：`OpenAIProvider(baseURL=Magpie, useResponses:false)` → `Agent` + `Runner.run(input, {stream:true, maxTurns, signal})`。
3. main → renderer：`ai:event` 流（`text-delta` / `step` / `tool-call` / `approval-request` / `approval-resolved` / `tool-limit`）。
4. renderer → main：`aiToolResult({runId, callId, result})` 或 `aiApprove({runId, approvalId, approved})`；main 解除等待并继续 SDK 循环。
5. 结束：`ai:run` invoke 返回 `{ok, stopReason, history, finalText, note}`；renderer 用 `history` 更新 `session.items`。


- `app/ai-harness.js`：所有模型调用、tool loop、approval 中断/恢复、stream 转发、`ai:summarize`、`ai:list-models`。使用 `@openai/agents` 的 `Agent`、`Runner`、`OpenAIProvider`、`tool()`、`needsApproval`、`maxTurns`、`AbortSignal`。`setTracingDisabled(true)` + Runner `tracingDisabled`，不向 OpenAI 发送 tracing。
- `app/main.js`：只负责窗口/菜单/原生文件 IPC，注册 `registerAiHarness(...)`。
- `app/preload.js`：暴露 `aiConfig / aiListModels / aiRun / aiAbort / aiApprove / aiToolResult / aiSummarize / onAiEvent`。key 永远不进入 renderer。
- 37 个画布工具仍在 renderer 的 `AI_TOOL_HANDLERS` 中执行（它们需要直接访问内存里的文档）。main 的 tool.execute 发 `tool-call` 事件，等待 renderer 通过 `ai:tool-result` 回传结果。
- 会话历史是 Agents SDK 的 `AgentInputItem[]`（`session.items`），保存在 `photostudio.ai.sessions.v2`；旧 v1 会话不再被读取。没有用 SDK 的 Session 类，而是每轮把完整 history 作为 `Runner.run` 的 input 传入（官方文档：`result.history` 可直接作为下一轮 input）。

## 六项需求的落点

| 需求 | 实现 |
| --- | --- |
| 流式 | main 遍历 `stream` 的 `raw_model_stream_event` → `text-delta` 事件 → renderer rAF 更新 assistant 气泡；`step` 事件更新 “Working — step n / 8” |
| 上下文压缩 | `aiEstimateTokens` 估算；超过模型窗口 60%（最少 16k）时 `aiMaybeCompact` 调 `ai:summarize`（Magpie `/chat/completions`，temperature 0.2）→ 用 `system` summary item + 最近两轮替换旧 history；`Run settings → Compact context now` 可手动触发；会话里显示 “Context compacted · before → after tokens” 分隔线 |
| 整轮撤销 | 发送前记录 `doc.historyIndex`；assistant 消息带 checkpoint；完成后消息下出现 **Undo this turn**，点击 `gotoHistory(checkpoint)` 回退整轮；Ctrl/Cmd+Z 仍可逐步撤销 |
| 破坏性确认 | `delete_layer`、`crop_document` 的 tool 定义 `needsApproval: true`；SDK 暂停在 interruption，renderer 弹 “Allow this edit?”（描述 + 工具 + JSON 参数）→ Allow/Deny → `RunState.approve/reject` → 自动 resume；Deny 不执行该工具，模型收到拒绝文本 |
| 可调步数预算 | `Run settings → Step budget`：4 / 8 / 16 / 24 步（默认 8，`photostudio.ai.steps.v1`）；`Runner.run({maxTurns})`；到达上限返回 “Step budget reached … send continue” note；另有 20 tool calls 安全上限 |
| Harness | OpenAI Agents SDK 0.25.0（in-process，Electron main）；没有第三方 agent framework、没有子进程、没有 shell |

## UI（pen.dev 参考）

- 入口：**右侧边栏顶部 tab —— Agent / Panels**（`#right-tabs`）。`data-testid="ai-open"` 在 Agent tab 上；`#btn-ai-open` 仍是元素 id。options bar 里旧的 AI Assistant 胶囊已移除。
- 宽屏：Agent view 填满 292px 右侧栏，in-flow，不遮挡画布；不再有 380px overlay。
- 紧凑（≤1180px）：104px rail 顶部有 Agent item；点开是 340px 抽屉（`state.compactPanel = 'agent'`），和 Layers 等面板一致。
- Header：会话标题（点击打开 History）、连接状态点（aria-label 保留 connected/offline 文本）、New chat (+)、History、Full screen chat、Close。
- Composer：context chip（文档名 · 尺寸 · 当前层 · 截图）、textarea、上传按钮 + Screenshot 开关、Run settings（step budget / context usage / auto-compact / compact now / model meta / refresh models）、模型下拉（只列 vision+tools）、圆形 Send/Stop。附件待发送区显示在 textarea 上方。
- Empty state： “想改点什么？” + 5 条 suggestion；assistant 回复支持 **bold** 与 `code` 的安全 markdown-lite 渲染。
- Tool activity 是 `<details>` 行：完成打勾、失败红、等待审批黄；展开看 raw tool / status / args / result。
- Full screen：`#ai-expand` 把 `#right-panel` 变成覆盖 workspace 的 `ai-expanded` 全屏视图；`Shift+Cmd/Ctrl+Backslash` 也可切换。

## 隐私 / 安全

- 渲染层 CSP 仍 `connect-src 'none'`；所有 HTTP 在 main 的 Node fetch / OpenAI SDK 中。
- Agents SDK 的 tracing 被全局禁用（`setTracingDisabled(true)` 与 Runner `tracingDisabled: true`），不依赖 OpenAI 账号/API key。
- 只发 prompt + 文档摘要 + 最新画布 JPEG 到 Magpie；旧截图在下一轮发送前被替换成 “[Earlier canvas screenshot omitted…]”。
- 模型只能通过 37 个 renderer tools 改文档，不能跑脚本/读文件；审批会阻止 destructive tools。上传的图片/文本也只随你发送的消息进入模型上下文（经本机 Magpie）。
- 自测用 fake client 注入（`window.PhotoStudioDebug.ai.setClient`）；真实 Magpie E2E 由独立 Playwright 脚本跑。

## 验证（2026-12-22）

| 检查 | 结果 |
| --- | --- |
| `npm run build`（含 `node --check ai-harness.js`） | 通过 |
| selftest 1440×900 | **366 / 366** |
| selftest 1040×615 | **371 / 371** |
| packaged selftest 1440 | **366 / 366** |
| 独立 Playwright 原功能 | 39 / 39 |
| 独立 AI E2E（真实 Magpie） | 28 / 28（含 streaming、tool calls、Undo checkpoint、settings、full screen、History、真实 delete_layer approval、1040 drawer） |
| 离线 AI E2E | 4 / 4 |
| 上传 + 红框换图 E2E（真实 Magpie） | 16 / 16 |

## 限制

- 单次只允许一个 active run；`ai:abort` 以 runId 取消；已执行的工具结果保留。
- 自动压缩阈值 = 模型 context 的 60%，最少 16,000 tokens；触发后保留最近两轮，旧的用一次 `ai:summarize` 摘要替换。模型 context 未知时按 120,000 计。
- 默认 step budget 8；20 tool calls 是硬安全上限。
- 不生成新图片、不做 inpainting；上传图片可用于按红框/矩形替换现有像素。不改动旧 `photostudio.ai.sessions.v1`（只读不到，因为 key 换为 v2）。
- 附件：6 个待发送上限；原始图 ≤24MB；大图自动压到 ≤2400px / ~2.2MB；文本 ≤20k 字符；未发送的待附件不持久化，切换对话会清空。