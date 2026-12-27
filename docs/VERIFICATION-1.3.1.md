# PhotoStudio 1.3.1 验证记录

2026-12-27 · macOS Intel x64 · Electron 45.8.2 · Node 23.11.1

1.3.1 是自动更新修复版：主进程改用 Electron `net.request`（Chromium 网络栈），让更新检查、`SHA256SUMS.txt` 和安装包下载遵循系统代理与平台 TLS 配置，并逐跳校验重定向地址；API、校验文件和安装包请求遇到可重试错误时默认最多尝试 3 次（指数退避），拒绝 HTTPS→HTTP 降级。打包版自动检查发现可安装更新后会在后台下载并校验，只有校验通过才询问是否重启安装。

> 兼容性：v1.3.0 及更早版本自带旧更新器，无法通过本次修复自更新；在受 DNS / 系统代理导致旧 TLS 链路失败的机器上，需要手动安装一次 v1.3.1，或先修复系统代理 / DNS。系统代理完全不可用或 GitHub 被网络封禁时仍会下载失败，但会显示明确中文提示并保留重试 / 发布页入口。

## 自动化测试

| 测试 | 结果 | 证据 |
| --- | --- | --- |
| 更新器单测（纯 Node） | **99 / 99** | [tests/out/updater-results.json](../tests/out/updater-results.json) |
| 更新器 UI E2E（真实 Electron） | **29 / 29** | [tests/out/ui-updater-results.json](../tests/out/ui-updater-results.json) |
| 应用内 selftest（1440 / 1040） | **397 / 397** · **402 / 402** | 开发模式；stdout `PHOTOSTUDIO_SELFTEST` |
| 打包版 selftest（1440×900） | **397 / 397** | 1.3.1 最终 bundle；0 console error、0 renderer 网络请求 |
| MCP stdio E2E | dev **18 / 18**；packaged **18 / 18** | [dev](../tests/out/mcp-results.json) · [packaged](../tests/out/mcp-results-packaged.json) |
| MCP v1.1 / 1.2 功能 E2E | dev **54 / 54**；packaged **54 / 54** | [dev](../tests/out/mcp-v11-results.json) · [packaged](../tests/out/mcp-v11-results-packaged.json) |
| MCP loopback HTTP E2E | dev **8 / 8**；packaged **8 / 8** | [dev](../tests/out/mcp-http-e2e-results.json) · [packaged](../tests/out/mcp-http-e2e-results-packaged.json) |
| MCP HTTP 单测（纯 Node） | **13 / 13** | [tests/out/mcp-http-results.json](../tests/out/mcp-http-results.json) |
| QA E2E | **39 / 39** | [tests/out/qa-results.json](../tests/out/qa-results.json) |
| AI 离线路径 | **4 / 4** | [tests/out/ai-offline-results.json](../tests/out/ai-offline-results.json) |
| 批处理 CLI E2E | **5 / 5** | [tests/out/batch-cli-results.json](../tests/out/batch-cli-results.json) |
| UI v1.1 E2E | **14 / 14** | [tests/out/ui-v11-results.json](../tests/out/ui-v11-results.json) |
| 滤镜库单测 / UI E2E | **49 / 49** · **48 / 48** | [单测](../tests/out/filters/results.json) · [UI](../tests/out/filters/e2e-filters-results.json) |
| 选最佳照片单测 / UI E2E | **44 / 44** · **31 / 31** | [单测](../tests/out/best-photo-results.json) · [UI](../tests/out/best-photo-ui-results.json) |
| OCR / PSD 单测 | **42 / 42** · **111 / 111** | [OCR](../tests/out/ocr-results.json) · [PSD](../tests/out/psd-test-results.json) |
| 教程数据 / 思考深度单测 | **13 / 13** · **19 / 19** | [思考深度](../tests/out/ai-reasoning-results.json) |
| 极简界面 / 教程 / 界面风格 UI E2E | **21 / 21** · **25 / 25** | [教程 UI](../tests/out/ui-workspace-tutorials-results.json) · [界面风格](../tests/out/ui-modes-results.json) |

更新器 99 项单测覆盖：semver、平台 / 架构资产选择、`SHA256SUMS.txt`、离线 / 404 / 坏 JSON、下载进度与校验失败拒绝、跳过版本、开发模式、macOS / Windows helper 与暂存安装、安装幂等、异步 helper 失败与 spawn 超时、安装准备失败恢复、跳过期间在途下载丢弃、注入 fetch 的代理感知下载、Electron `net.request` 重定向 / 流式响应 / 响应体超时 / 取消适配器、最多 3 次指数退避重试、并发检查 / 下载合并及 check/download 竞争、TLS / 代理 / 连接错误映射、HTTPS 约束与重定向拒绝。29 项 UI E2E 覆盖：手动 / 自动检查、下载与校验、手动下载后重新打开恢复安装、后台自动下载、重启确认、“稍后重启”保留与重新打开、跳过版本、DMG-only、离线、开发模式与渲染层零网络请求 / 零页面错误。

构建、链接与隐私检查：

- `cd app && npm run build` — 通过（最终源码 `node --check`）。
- `node scripts/check-links.mjs` — 265 个本地链接全部可解析（最终文档复跑）。
- `node scripts/check-hygiene.mjs` — 通过（最终工作树）。
- GitHub Actions CI — [52082240536](https://github.com/sungwsx/photostudio/actions/runs/52082240536) 通过（Linux xvfb E2E + 纯 Node 单测 + 链接 / 隐私检查）。

## 打包与发布验证

| 检查 | 结果 |
| --- | --- |
| `app/package.json` / `app/package-lock.json` | `1.3.1` / `1.3.1` |
| macOS bundle / About | `CFBundleShortVersionString` / `CFBundleVersion` = `1.3.1`；About 文案 = `1.3.1` |
| macOS 签名 | `codesign --verify --deep --strict` 通过（ad-hoc） |
| macOS 载荷 | `updater.js`、`main.js`、`js/app.js`、`tutorials.js`、`filters.js`、`best-photo.js`、界面与教程模块均与源码 SHA-256 一致 |
| macOS zip / DMG | zip 完整性通过；DMG 校验通过、内含 `PhotoStudio.app` 与 `Applications` 链接、版本 `1.3.1` |
| Windows 载荷 | 最终 zip 含 `updater.js`、`main.js`、`js/app.js`、`tutorials.js`、`filters.js`、`best-photo.js`、界面 / 教程模块与全部运行时依赖；关键文件 SHA-256 与源码一致 |
| Windows PE 元数据 | FileVersion / ProductVersion = `1.3.1.0`，OriginalFilename = `PhotoStudio.exe` |
| Windows 实机运行 | **未验证**：macOS 交叉构建；最终 zip 结构、内容、哈希与 PE 元数据均已复核 |
| 用户手册 | `USER_MANUAL.md` / `USER_MANUAL.html` 已同步 1.3.1；PDF 27 页、Letter，经 ego lite 生成，文本含 1.3.1 与自动更新说明 |

### Release 资产（v1.3.1）

Release: <https://github.com/sungwsx/photostudio/releases/tag/v1.3.1>

最终资产已由最新源码重新构建；Release 上传后，GitHub API 返回的 `digest` 需与本地 `SHA256SUMS.txt` 完全一致：

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `PhotoStudio-1.3.1-mac-x64.dmg` | 269,394,799 | `f9f74348214adb254324188c84ca2e34638a597475c2b9e50a4e8e9f143d1bb9` |
| `PhotoStudio-1.3.1-mac-x64.zip` | 220,526,755 | `b66bb3fbbf28765f663229ea58d00fe10c3b3e6b657a241a8dab89fc32fca589` |
| `PhotoStudio-1.3.1-win-x64.zip` | 246,661,670 | `a22304910c03780836b12bd9fffe46d0ffdbd23a3b182e13ea5f9dc1f367e8db` |
| `SHA256SUMS.txt` | 288 | `7e011c1336cce651183e0548b77e980b38e12aa97f3b57690bcb830f8dc4aa79` |

GitHub Release API 返回的四个资产 `digest` 与本地 SHA-256 完全一致。

## 自动更新真实验收

修复链路烟测（使用 v1.3.0 Release 资产，完整记录见 [VERIFICATION-UPDATER.md](VERIFICATION-UPDATER.md)）：Electron 45.8.2 的真实 `net.request` 适配器从 GitHub 流式下载 `PhotoStudio-1.3.0-mac-x64.zip` 220,520,003 bytes，SHA-256 与 Release 资产一致，证明 Chromium 网络栈在当前系统代理环境下可完成检查 → 逐跳重定向校验 → 校验文件 → 安装包下载链路。

最终 v1.3.1 发布验收：

| 当前版本 | 预期结果 | 实际结果 |
| --- | --- | --- |
| `1.3.0`（darwin / x64） | `update-available`；latest = `1.3.1`；选择 `PhotoStudio-1.3.1-mac-x64.zip`；`checksumAvailable=true`；`canInstall=true` | **通过**：`update-available`，latest `1.3.1`，资产与安装标志均符合 |
| `1.3.1`（darwin / x64） | `up-to-date`；latest = `1.3.1` | **通过**：`up-to-date`，latest `1.3.1` |
| 真实下载 | 流式下载字节数与 SHA-256 均匹配 v1.3.1 Release 资产 | **通过**：220,526,755 bytes，SHA-256 `b66bb3fbbf28765f663229ea58d00fe10c3b3e6b657a241a8dab89fc32fca589`，与 GitHub API `digest` 完全一致 |

## 历史记录

- [1.3.0 功能验证](VERIFICATION-1.3.md)
- [1.1.0 功能验证](VERIFICATION-1.1.md)
- 1.3.0 历史快照：[updater-results-1.3.0.json](../tests/out/updater-results-1.3.0.json)、[ui-updater-results-1.3.0.json](../tests/out/ui-updater-results-1.3.0.json)、[mcp-results-1.3.0.json](../tests/out/mcp-results-1.3.0.json)、[mcp-v11-results-1.3.0.json](../tests/out/mcp-v11-results-1.3.0.json)、[mcp-http-e2e-results-1.3.0.json](../tests/out/mcp-http-e2e-results-1.3.0.json)、[mcp-http-results-1.3.0.json](../tests/out/mcp-http-results-1.3.0.json)
