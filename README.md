# PhotoStudio

**本地、离线、中文优先、可被 Agent 调用的图像编辑器**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platform: macOS · Windows](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-2f7cf6)](#platforms)
[![MCP: 22 tools](https://img.shields.io/badge/MCP-22%20tools-8b5cf6)](MCP.md)
[![CI](https://github.com/sungwsx/photostudio/actions/workflows/ci.yml/badge.svg)](https://github.com/sungwsx/photostudio/actions/workflows/ci.yml)

PhotoStudio 是一个用 **Electron + 原生 HTML / CSS / JavaScript** 写的 Photoshop 风格图像编辑器：有真实的图层、选区、画笔、文字、形状、调整和历史记录；同时把同一套画布能力暴露成 **22 个 MCP 工具**，让豆包、Claude Desktop、Cursor、Codex 等 Agent 在对话里直接打开、编辑、导出本地图片。

> 不是 Photoshop 的替代品，也不是图像生成器——它是一个**本地优先、可被 Agent 操作的图像工作台**。  
> 中文主用户界面；本仓库同时提供英文 README 和完整中文[使用手册](USER_MANUAL.html)。

![PhotoStudio 主界面](review/photoStudio_1440x900.png)

## 为什么值得看

- **真的能编辑，不是只回一张图。** 图层、选区、画笔 / 橡皮 / 油漆桶、文字、矩形 / 椭圆、6 种调整、40 步历史、PNG / JPG 导出、`.pstudio` 项目格式。
- **Agent 原生。** `--mcp` 启动一个 stdio MCP server（22 个 `photo_*` 工具），工具调用真实改动画布；隐藏窗口、无内嵌模型、无网络。
- **中文用户/豆包友好。** 全中文界面与文档，带豆包「工作模式 → 本地电脑 → 本地命令 / stdio」的分步接入指南。
- **内置 AI 助手。** OpenAI Agents SDK harness + 本机 Magpie 网关；流式、工具调用、破坏性操作审批、整轮撤销、上下文压缩。
- **开箱即用。** macOS 与 Windows x64 安装包、中文手册、截图、验证脚本；不要求用户装 Node。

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

# Windows（解压后）
C:\PhotoStudio\PhotoStudio-win-x64\PhotoStudio.exe --mcp

# 源码目录
cd app && npm run mcp
```

然后在支持 stdio MCP 的客户端里把「命令」设为 PhotoStudio 的绝对路径，「参数」设为 `--mcp`：

```json
{
  "mcpServers": {
    "photostudio": {
      "command": "C:\\PhotoStudio\\PhotoStudio-win-x64\\PhotoStudio.exe",
      "args": ["--mcp"]
    }
  }
}
```

豆包详细步骤（不同版本菜单名不同）见 [DOUBAO_MCP_GUIDE.md](DOUBAO_MCP_GUIDE.md)；协议、22 个工具、返回格式见 [MCP.md](MCP.md)。

## 功能一览

| 模块 | 内容 |
| --- | --- |
| 图层 | 新建、复制、删除、重命名、显隐、不透明度、16 种混合模式、上移/下移 |
| 选区 | 矩形 / 椭圆 / 套索；新建 / 添加 / 减去 / 交叉；羽化；抗锯齿；反选；清除选中像素；裁剪到选区 |
| 工具 | 移动、选框、套索、裁剪、吸管、画笔、橡皮擦、油漆桶、文字、矩形/椭圆、抓手、缩放 |
| 调整 | 亮度/对比度、色相/饱和度、反相、黑白、高斯模糊、锐化；当前图层 / 所有图层 |
| 文字 / 形状 | 独立可编辑文字图层（字体、字号、粗斜体、颜色、对齐）；矩形 / 椭圆形状层 |
| 文件 | PNG / JPG / WebP 打开；PNG / JPG 导出；`.pstudio` 项目保存 / 另存 / 打开；拖拽打开 |
| 历史 | 最多 40 步；点击跳转；撤销 / 重做；AI 轮次 checkpoint「撤销本轮」 |
| 内置 AI | 上传图片 / 文本（最多 6 个）；红框换图；审批；上下文压缩；步数预算 |
| MCP | 22 个 `photo_*` 工具：文件、状态、预览、导出、调整、图层、文字、形状、选区、裁剪、红框检测/换图、undo/redo |

## 安装 / 运行

### 下载安装包

预编译包在 [GitHub Releases · v1.0.0](https://github.com/sungwsx/photostudio/releases/tag/v1.0.0)（本仓库不提交 150–190 MB 的二进制文件）：

- macOS 13+（Intel x64）：`PhotoStudio-1.0.0-mac-x64.dmg` 或 `...zip`
- Windows 10/11 x64：`PhotoStudio-1.0.0-win-x64.zip`

> Windows 包是从 macOS 交叉构建的，**尚未在 Windows 实机验证**；首次运行可能被 SmartScreen 拦（更多信息 → 仍要运行）。macOS 包为 ad-hoc 签名，首次可能需右键 → 打开。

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
| 应用内 selftest（1440 / 1040） | **366 / 366** · **371 / 371** | 真实 Electron 窗口，UI + 画布 + 工具 + 附件 + AI fake |
| 打包版 selftest | **366 / 366** | packaged macOS app |
| QA E2E | **39 / 39** | 原功能：打开、图层、选区、调整、文字、导出等 |
| 真实 Magpie AI E2E | **28 / 28** | 需要本机 Magpie（`127.0.0.1:3425`） |
| 上传 + 红框换图 E2E | **16 / 16** | 真实 Magpie；全合成样例看板 + STARFALL 替换图 |
| AI 离线路径 | **4 / 4** | Magpie 不可达时优雅降级 |
| MCP stdio E2E | **18 / 18** | 无 LLM；dev + packaged 都跑过 |

```bash
# 从仓库根目录
node tests/e2e_photostudio.mjs     # 39, 不需要模型
node tests/e2e_mcp.mjs             # 18, 不需要模型
node tests/e2e_ai_offline.mjs      # 4,  不需要模型

# 需要本机 Magpie 在 127.0.0.1:3425 运行：
node tests/e2e_ai.mjs
node tests/e2e_ai_upload.mjs

# 应用内 selftest
cd app && npm run selftest
```

测试说明与已知环境要求见 [tests/README.md](tests/README.md)。  
测试夹具是**全新合成样例**：`sample_board_red_boxes.png` 是虚构的印刷品看板（所有名称/价格都是假的），`sample_replacement.png` 是合成的 STARFALL 封面；不含真实订单或用户数据。

## 仓库结构

```text
app/                  Electron 应用
  main.js             main process：窗口、IPC、文件对话框、--mcp 入口
  preload.js          contextBridge：window.photoStudio
  index.html          UI（全中文）
  styles.css
  js/engine.js        画布 / 图层 / 选区 / 调整 / 历史
  js/app.js           UI 事件 + 15 个 AI 工具 + MCP bridge
  js/selftest.js      应用内 selftest
  ai-harness.js       OpenAI Agents SDK harness
  mcp-server.js       MCP stdio JSON-RPC server
  scripts/            macOS 打包 / Electron env 修补
  assets/             app 图标、demo 星云
tests/                Playwright / Electron E2E + fixtures + results
review/               README / 手册截图
USER_MANUAL.*         中文使用手册（MD / HTML / PDF）
MCP.md                MCP 协议、22 工具、验证
DOUBAO_MCP_GUIDE.md   豆包本地 MCP 接入步骤
AI_HARNESS.md         内置 AI 助手架构
AI_DESIGN.md          设计笔记
DESIGN.md
docs/                 发布、维护说明
scripts/              仓库检查脚本
```

## 已知限制

- 不是完整 Photoshop：无 PSD、图层蒙版、通道、路径、Camera Raw、生成式填充。
- AI 助手只调用编辑工具，不生成新画面；每轮最多 20 次工具调用。
- Windows 包为交叉构建、未在 Windows 实机测试；macOS 包为 Intel x64（Apple Silicon 需 Rosetta 2）。
- MCP 仅 stdio，无 HTTP/SSE；同一时间一个工作区。
- 关闭标签页 / 退出不会弹保存确认，也没有自动保存。
- 所有测试在本机 macOS 13 / Electron 45.8.2 上跑过；CI 只覆盖语法与 MCP 子集，见 `.github/workflows/ci.yml`。

## 安全与隐私

- 应用自身不联网；只有 AI 助手发消息时会经本机 Magpie 网关把提示词、文档摘要、画布 JPEG（可关）和上传附件发给模型。
- MCP 模式不调用模型、不联网；它只会读写调用方传入的本地路径。请只让 Agent 处理可信文件。
- 没有账号、遥测或云同步。
- 漏洞报告方式见 [SECURITY.md](SECURITY.md)。

## 参与贡献

欢迎 issue / PR：先读 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。  
适合上手的点：Windows 实机验证、Linux 构建、更多形状/滤镜、英文化、文档、截图、MCP 客户端适配。

## 文档

- [使用手册 · HTML](USER_MANUAL.html) · [Markdown](USER_MANUAL.md) · [PDF](USER_MANUAL.pdf)
- [MCP.md](MCP.md) — 协议、22 个工具、验证
- [DOUBAO_MCP_GUIDE.md](DOUBAO_MCP_GUIDE.md) — 豆包 Agent 接入
- [AI_HARNESS.md](AI_HARNESS.md) — Agents SDK harness
- [AI_DESIGN.md](AI_DESIGN.md) · [DESIGN.md](DESIGN.md)
- [CHANGELOG.md](CHANGELOG.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md)
- [docs/PUBLISHING.md](docs/PUBLISHING.md) — 发布与仓库维护

## License

[MIT](LICENSE) © 2026 PhotoStudio contributors.

PhotoStudio 是独立项目，与 Adobe Inc. 无关联，也不包含 Adobe 的代码、图标或截图素材。「Photoshop」是 Adobe Inc. 的商标，仅用于说明界面风格参照。  
第三方组件（Electron、@openai/agents、Zod、Playwright）与 demo 图片来源见 [NOTICE](NOTICE) / [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
