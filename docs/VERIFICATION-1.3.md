# PhotoStudio 1.3.0 验证记录

2026-12-27 · macOS Intel x64 · Electron 45.8.2 · Node 24.22.2

1.3.0 新增极简 / 全功能界面、9 节内置离线摄影教程，以及按所选模型设置的思考深度。应用、macOS bundle、MCP server / HTTP health、Windows PE 元数据与当前发布文档统一为 `1.3.0`。

## 自动化测试

| 测试 | 结果 | 证据 |
| --- | --- | --- |
| 应用内 selftest · 1440×900 | **397 / 397** | stdout `PHOTOSTUDIO_SELFTEST`；0 console error、0 renderer 网络请求 |
| 应用内 selftest · 1040×615 | **402 / 402** | 同上 |
| 打包版 selftest · 1440×900 | **397 / 397** | `app/dist/PhotoStudio.app/Contents/MacOS/PhotoStudio --selftest` |
| QA E2E | **39 / 39** | [tests/out/qa-results.json](../tests/out/qa-results.json) |
| 真实 Magpie AI E2E | **31 / 31** | [tests/out/ai-e2e-results.json](../tests/out/ai-e2e-results.json) |
| 上传 + 红框换图 E2E | **16 / 16** | [tests/out/ai-upload-results.json](../tests/out/ai-upload-results.json) |
| AI 离线路径 | **4 / 4** | [tests/out/ai-offline-results.json](../tests/out/ai-offline-results.json) |
| MCP stdio E2E | **18 / 18**（dev + packaged） | [dev](../tests/out/mcp-results-1.3.0.json) · [packaged](../tests/out/mcp-results-packaged-1.3.0.json) |
| MCP v1.1 / 1.2 功能 E2E | **54 / 54**（dev + packaged） | [dev](../tests/out/mcp-v11-results-1.3.0.json) · [packaged](../tests/out/mcp-v11-results-packaged-1.3.0.json) |
| MCP loopback HTTP E2E | **8 / 8**（dev + packaged） | [dev](../tests/out/mcp-http-e2e-results-1.3.0.json) · [packaged](../tests/out/mcp-http-e2e-results-packaged-1.3.0.json) |
| 极简界面 / 教程 UI E2E | **21 / 21** | [tests/out/ui-workspace-tutorials-results.json](../tests/out/ui-workspace-tutorials-results.json) |
| 界面风格 UI E2E | **25 / 25** | [tests/out/ui-modes-results.json](../tests/out/ui-modes-results.json) |
| 自动更新 UI E2E | **20 / 20** | [tests/out/ui-updater-results-1.3.0.json](../tests/out/ui-updater-results-1.3.0.json) |
| 滤镜库 UI E2E | **48 / 48** | [tests/out/filters/e2e-filters-results.json](../tests/out/filters/e2e-filters-results.json) |
| 选最佳照片 UI E2E | **31 / 31** | [tests/out/best-photo-ui-results.json](../tests/out/best-photo-ui-results.json) |
| 教程数据单测 | **13 / 13** | `node tests/test-tutorials.mjs` |
| 思考深度单测 | **19 / 19** | [tests/out/ai-reasoning-results.json](../tests/out/ai-reasoning-results.json) |
| 自动更新单测 | **63 / 63** | [tests/out/updater-results-1.3.0.json](../tests/out/updater-results-1.3.0.json) |
| 滤镜库单测 | **49 / 49** | [tests/out/filters/results.json](../tests/out/filters/results.json) |
| 选最佳照片单测 | **44 / 44** | [tests/out/best-photo-results.json](../tests/out/best-photo-results.json) |
| MCP HTTP 单测 | **13 / 13** | [tests/out/mcp-http-results-1.3.0.json](../tests/out/mcp-http-results-1.3.0.json) |
| OCR 单测 | **42 / 42** | [tests/out/ocr-results.json](../tests/out/ocr-results.json) |
| PSD 单测 | **111 / 111** | [tests/out/psd-test-results.json](../tests/out/psd-test-results.json) |

构建、链接与隐私检查：

- `cd app && npm run build` 通过。
- `node scripts/check-links.mjs` 检查 189 个本地链接，全部可解析。
- `node scripts/check-hygiene.mjs` 通过。
- GitHub Actions CI run [52073325122](https://github.com/sungwsx/photostudio/actions/runs/52073325122) 通过（Linux xvfb E2E + 纯 Node 单测 + 链接 / 隐私检查）。

## 打包与发布验证

| 检查 | 结果 |
| --- | --- |
| macOS bundle / `package.json` | `1.3.0` / `1.3.0` |
| macOS 签名 | `codesign --verify --deep --strict` 通过 |
| macOS 新载荷 | 含 `tutorials.js`、`js/feature-workspace.js`、`js/feature-tutorials.js` |
| macOS zip / DMG | 压缩与挂载检查通过；DMG 内含 `Applications` 链接 |
| Windows payload | 含 updater / filters / best-photo / tutorials / workspace / tutorials UI 文件 |
| Windows PE 元数据 | FileVersion / ProductVersion = `1.3.0.0`，OriginalFilename = `PhotoStudio.exe` |
| Windows 文档 | `README-Windows.md/.txt` 与 `MCP.md` 均为 1.3.0 内容，55 工具 |
| Windows 实机运行 | **未验证**：macOS 交叉构建，已完成 zip 完整性、内容、哈希与 PE 元数据检查 |
| 用户手册 | HTML / PDF 更新为 1.3.0；PDF 23 页、Letter，经 ego lite 生成 |

### Release 资产（v1.3.0）

Release: <https://github.com/sungwsx/photostudio/releases/tag/v1.3.0>

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `PhotoStudio-1.3.0-mac-x64.dmg` | 272,386,950 | `4db92f8c7990efe9e86d0a7c119aea420c48ea6469a6f4568ff0ad5800537d9e` |
| `PhotoStudio-1.3.0-mac-x64.zip` | 220,520,003 | `52a559531c279fbf5c2ea9ea2f3e7903455b4e8ba1bee62b4c7041936dc2d8f5` |
| `PhotoStudio-1.3.0-win-x64.zip` | 246,654,899 | `0345e6713bb89bc739c4eb023727f97cb251bb299d868e6d627de6cafa5ffe88` |

GitHub Release API 返回的三个资产 `digest` 与本地 `SHA256SUMS.txt` 完全一致。

## 自动更新真实验收

用仓库中的 `app/updater.js` 直连 GitHub Release API：

| 当前版本 | 结果 |
| --- | --- |
| `1.2.0`（darwin / x64） | `update-available`；latest = `1.3.0`；选择 `PhotoStudio-1.3.0-mac-x64.zip`；`checksumAvailable=true`；`canInstall=true` |
| `1.3.0`（darwin / x64） | `up-to-date`；latest = `1.3.0` |

本机网络当前无法完成 TLS 握手到 `github.com` / `release-assets.githubusercontent.com`，因此没有在这台机器上完成 220 MB 下载复测；GitHub Release 资产摘要与本地哈希一致，且更新器单元测试 / UI E2E 已覆盖下载、校验和错误拒绝与安装流程。
