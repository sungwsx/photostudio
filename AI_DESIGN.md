# PhotoStudio AI Assistant + Magpie — 设计（初版，2026-12-21）

> 2026-12-22 更新：已升级为 **OpenAI Agents SDK harness + pen.dev 式 Agent 侧栏**。最新架构、事件协议与验证见 [AI_HARNESS.md](<AI_HARNESS.md>)；以下为初版设计记录。

## 目标

在现有 PhotoStudio（Electron 45 + 原生 HTML/CSS/JS）里加入 **AI-driven 编辑**：学 pen.dev 的「AI 在画布上直接干活」模式，接本机 **Magpie 网关**（`http://127.0.0.1:3425/v1`，Bearer `magpie`）。**不破坏现有 207/211 自测与 39 项独立 QA。**

## 关键约束

- **AI 的 HTTP 只在 Electron main 进程里发**（Node 全局 `fetch`；自动更新使用单独受控的 Electron `net.request` 适配器，且 selftest / screenshot / MCP 模式不会发起更新请求）。
- 渲染层保持 `contextIsolation`、`sandbox`、`nodeIntegration:false`；CSP 保持 `connect-src 'none'`（渲染层不发请求）。
- 默认配置：baseURL = `http://127.0.0.1:3425/v1`；key = `magpie`；defaultModel = `auto/glm-5.2`。允许用 env `PHOTOSTUDIO_AI_BASE_URL` / `PHOTOSTUDIO_AI_KEY` / `PHOTOSTUDIO_AI_MODEL` 覆盖。**不要把 key 返回给渲染层**。
- 无新 npm 依赖；无 CDN。
- 网关不可达时：app 正常启动，AI 面板显示 offline + 重试，不崩、不阻塞、不影响 selftest（除非 selftest 测 mock）。

## 1. 主进程 IPC（main.js / preload.js）

新增：
- `ai:config` → `{ baseUrl, defaultModel }`
- `ai:list-models` → 主进程 GET `${baseUrl}/models`（Authorization Bearer），返回归一化列表：
  `[{id, displayName, ownedBy, context, vision, tools}]`（从 models 的 modalities/tool_call 字段取）。超时 15s，失败返回 `{ok:false,error}`。
- `ai:chat` → POST `${baseUrl}/chat/completions`，body: `{model, messages, tools?, tool_choice?, max_tokens?, temperature?}`；返回完整 JSON 或 `{ok:false,error,status}`；支持 `requestId` + AbortController。
- `ai:abort` → 取消指定 requestId。
- 可能加 `ai:ping`（用于重连/状态）。
- 超时 120s；错误信息可读（如连接被拒绝 → “Magpie 网关未连接（127.0.0.1:3425）— 请确认 magpie gateway 在跑”）。
- preload 暴露：`aiListModels()`, `aiChat(payload)`, `aiAbort(requestId)`, `aiConfig()`（方法名可调整，但要在 selftest/README 里写清）。
- 原生菜单可加 AI 子菜单（可选）；至少新增窗口内入口按钮。

## 2. 入口与面板 UI

**入口**：optionsbar 的 mode pills 旁新增 **AI Assistant** 按钮（`#btn-ai-open`，data-testid `ai-open`，sparkle 图标，快捷键 Cmd/Ctrl+Shift+A 可选）。点击开/关 AI 面板；在 1440 与 1040 紧凑布局都要可见且不溢出。

**面板**：`<aside id="ai-panel" data-testid="ai-panel" hidden>` 放在 `#workspace` 内，右侧覆盖抽屉（宽 380px；紧凑时 `min(380px, 100vw)`；`position:absolute; top:0; right:0; bottom:0; z-index:100`；`#workspace` 需 position:relative）。深色 Photoshop 风格，蓝色 accent。

结构：
1. Header：sparkle + **AI Assistant**；状态 `#ai-status` data-testid `ai-status`（“Magpie · connected” / “Magpie · offline” / “Checking…”）；关闭按钮 data-testid `ai-close`。
2. 模型行：`<select id="ai-model" data-testid="ai-model-select">`（选项来自 /v1/models；默认 auto/glm-5.2；优先 vision+tools 模型，可显示 provider 分组；刷新按钮 data-testid `ai-refresh-models`）；显示当前模型的 provider。
3. Chat 工具栏：**New chat**（data-testid `ai-new-chat`）、**History**（data-testid `ai-history`，下拉列出过去会话，可点切换）、清空/删除可选。
4. 上下文条 `#ai-context` data-testid `ai-context`：`Nebula Demo · 1600×1000 · active: Glow · screenshot attached`（或 `No document`）；选区存在时显示 selection。
5. 消息区 `#ai-chat-log` data-testid `ai-chat-log`：user / assistant 气泡；空态显示一句说明 + 4–5 个 prompt chips（data-testid `ai-suggestion`）：Brighten the image / Make it black & white / Add a title “AURORA” / Add a warm glow / Sharpen details。
6. 工具活动：每个 assistant 轮次里的 tool call 用一行或多行展示（data-testid `ai-tool-activity`）：图标 + 工具名 + 一句结果（如 “Brightness/Contrast · all layers”）；可展开 `<details>` 看 JSON 参数/结果（转义，不要 innerHTML 原始用户内容）。失败显示红色。
7. Composer：`<textarea id="ai-input" data-testid="ai-input">`（Enter 发送，Shift+Enter 换行，placeholder “Describe an edit… e.g. Add a title 'AURORA' and brighten the image”）；`#ai-send` data-testid `ai-send`；运行中显示 `#ai-stop` data-testid `ai-stop`；一个 “Attach screenshot” toggle（默认 on，data-testid `ai-attach-screenshot`）。
8. 状态行：小字 “Magpie 127.0.0.1:3425 · local gateway”；请求中 “Thinking…”，停止后 “Stopped — changes already made stay”。
9. 会话存 localStorage（`photostudio.ai.sessions.v1`）：{id,title,messages,apiMessages,createdAt,updatedAt}；New chat 新会话；History 列出前 10 个。解析失败要容错。若 localStorage 干扰 selftest，可在 selftest 开头清 AI key。

## 3. 上下文构造

用户发送时：
- 先取 `activeDoc()`；无文档 → toast “Open a document first.”，不发送。
- 文档摘要：`{name,width,height,zoom,active_layer_id,layers:[{id,name,type,visible,opacity,blendMode}],selection:{kind,x,y,w,h}?}`
- 画布缩略图：`composeDoc(doc, w, h, {noPreview:true})` 缩到长边 ≤900（保持比例），JPEG quality 0.72 → data URL。仅在 attachScreenshot 开启时作为 `image_url` 加到 user message 的 content 数组。**每次用户消息最多一张**；会话历史里的旧截图可保留（体积小）；或仅发当前一张。不要发送整个 1600×1000 原图。
- system prompt：PhotoStudio AI Editor 角色 + 工作规则（用工具；别声称没做过的修改；根据截图判断；用 layer_id；全局调整用 layer_id:"all"；回复用用户语言；不要用未提供的工具；不要删除全部图层；除非用户明确要求不要裁剪）。
- user text 里包含用户原话 + 文档摘要（简短）。可把摘要放 system/user 文本。

## 4. 工具（JSON function calling）——必须真的操作文档

每个工具返回 JSON（success/error + 新状态）；所有成功修改都 `pushHistory('AI: …')`，之后 `renderCanvas(); renderLayers(); renderProperties(); updateStatus()`。

1. `get_document_state` — 无参数，返回当前文档状态（尺寸、zoom、active layer、layers 数组、selection）。
2. `apply_adjustment` — `type` ∈ brightness-contrast / hue-saturation / invert / desaturate / blur / sharpen；`layer_id`（省略=当前层，`"all"`=所有层）；对应数字参数（brightness, contrast, hue, saturation, lightness, amount, radius）与现 ADJUSTMENTS 一致。用 `PS.applyAdjustment`；成功后 `AI: Brightness/Contrast` 等 history。
3. `set_layer_properties` — `layer_id?`, `name?`, `opacity?` 0–100, `visible?` bool, `blend_mode?`（PS.BLEND_MODES 的 id）。可同时多项；返回实际变更。
4. `select_layer` — `layer_id`（也接受 `name` 可选）；调用现有 selectLayer 逻辑；返回 layer 信息。
5. `add_layer` — `name?`、`fill?`（#rrggbb 可选，填满）；新 raster 层插到 active layer 上方并设为 active；history `AI: New Layer`。
6. `duplicate_layer` — `layer_id?`；返回新 id。
7. `delete_layer` — `layer_id?`；拒绝删最后一层。
8. `add_text` — `text` 必填；`x?, y?, font_size? 4–500, color? #hex, font_family?, bold?, italic?, align? left|center|right`。用 `PS.renderText` 生成 canvas，layer.type='text'，保存 `text` 元数据（与现有文字层兼容）；x/y 省略时：居中放 doc.width/2 处（按 `PS.textMetrics` 算 block 宽度），y = doc.height*0.08；默认白字、font Helvetica Neue、size 64；新层插到 active 上方并 active；history `AI: Add Text`。
9. `add_shape` — `kind` rect|ellipse, `x,y,width,height`, `fill?, stroke?, stroke_width?, radius?`。用 `PS.renderShape` 与现有 shape layer 结构（shape 字段）；新层 active；history `AI: Add Shape`。
10. `move_layer` — `layer_id?`, `dx`, `dy` 像素（可负）。实现像素平移（与 move 工具最终效果一致）；history `AI: Move Layer`。
11. `crop_document` — `x,y,width,height`，调用现有 `applyCropRect`；校验范围；history。
12. `set_selection` — `mode`: all|none|invert；或 `{shape:"rect"|"ellipse", x,y,width,height, feather?}`。使用现有 selection 结构（mask/outline/bounds）与 `updateSelectionOverlay`；不要破坏 selection 绘制裁剪。history 可记 `AI: Selection`。

（如实现更干净，可合并/微调工具名，但 README 和 selftest 要列出最终工具。）

## 5. Agent loop（renderer）

- 运行状态 `state.ai.running`；按钮切换 Send/Stop。
- 一次用户消息后：
  1. 建 `apiMessages`（已有会话的完整 apiMessages + 新 user message（text + screenshot））。
  2. 调 `aiChat({requestId, model, messages: [system,...apiMessages], tools: TOOL_DEFS, tool_choice:'auto', temperature:0.3, max_tokens:1600})`。
  3. 响应若 `tool_calls`：先把 assistant message（含 tool_calls）加入 apiMessages；逐个 `JSON.parse(arguments)` → `runAiTool(name,args)` → 结果 JSON 加到 `{role:'tool', tool_call_id, content}`；把工具活动加到 UI；继续下一轮（最多 8 轮 / 最多 20 个工具调用）。**单个工具失败不中断整轮**，把 error 返回给模型让它修正。
  4. 若 assistant 文本（无 tool_calls）：显示最终文本，结束；如果空则显示工具摘要/“Done.”
  5. 出错：显示红色 error message + Retry；保留已完成的修改。
  6. Stop：`aiAbort(requestId)`；catch AbortError；显示 “Stopped”；保留已完成工具结果。
- 历史：每条 UI 消息只显示文本和工具活动；API messages 单独保存。新用户消息会带当前文档状态摘要（最新）。
- 工具执行要 guard：未知工具→error；参数缺失/类型不对→error；数值 clamp；不要 eval。
- 只允许同一次运行一个 active request（或至少正确按 requestId abort）。

## 6. 默认模型与 /v1/models 处理

- 首选项：`auto/glm-5.2`；若列表里没有则取第一个 vision+tools 的模型。
- 模型筛选：`vision = modalities.input.includes('image')`，`tools = tool_call === true`。选择器可只列 vision+tools 的（这是 agent 所需）；如果结果为空，就列全部。
- 显示 display_name 或 id；保存选择到 localStorage。
- 模型列表请求失败：显示 offline；提供一个“Retry connection”按钮（data-testid `ai-retry`）。
- 顶部 status 要能显示 “Magpie · connected” 与 “Magpie · offline”。

## 7. 测试与文档

- 新增 selftest 覆盖（不得破坏原有 207/211）：
  - AI 入口打开面板、空态、context 文本含 doc/layer、suggestion 点击填输入。
  - 模型列表 mock 载入（不能依赖真实网络）；选择模型保存。
  - 工具执行：get_document_state；apply_adjustment 亮度（像素变化+history）；add_text 生成 text 层；add_shape；set_layer_properties；add_layer/duplicate/delete；move_layer；set_selection；crop_document；无效工具/参数返回 error。
  - Agent loop：用注入 mock 的 fake AI client 模拟一次 tool_call → 最终回复，断言 state/history/UI 工具活动；Stop/Abort 行为（如果易测）。
  - 没有 Magpie 时面板显示 offline 且不抛错（可用 fake failure）。
- 可能加 `window.PhotoStudioDebug.ai` 钩子（state、runTool、runAgentTurn、setClient）供 selftest 使用。
- README 新增 AI 章节：怎么启动 Magpie、默认模型、模型列表、工具列表、安全（只走 main→127.0.0.1）、限制（非云生成图像；仅编辑；screenshots 会发给 Magpie 路由的模型）、隐私提示。
- 仍要跑：`npm run build`，`electron . --selftest` 1440 & 1040，`npm run package`，packaged selftest，`--screenshot` 1440/1040，rebuild_check（while running）。
- 更新 app/README.md 的 AI 部分和 selftest 计数。不要改 root 的其他交付物（根 README 等 lead 来更新）。

## 8. 新 data-testid（至少）

`ai-open`, `ai-panel`, `ai-close`, `ai-status`, `ai-model-select`, `ai-refresh-models`, `ai-new-chat`, `ai-history`, `ai-context`, `ai-chat-log`, `ai-suggestion`, `ai-tool-activity`, `ai-input`, `ai-send`, `ai-stop`, `ai-attach-screenshot`, `ai-retry`.
