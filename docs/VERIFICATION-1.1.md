# PhotoStudio 1.1.0 验证记录

2026-12-24 · macOS 13.7.8 (Intel x64) · Electron 45.8.2 · Node 24.22.2 · tesseract.js 7.0.0 · ag-psd 34.2.8

1.1.0 在 1.0 的 22 个 MCP 工具上新增 30 个工具（共 52 个；内置 AI 助手 37 个），并增加调整图层、蒙版、图层组、本地 OCR、本地抠图、PSD 导入导出、配方与批处理、loopback HTTP MCP。

> 选最佳照片、自动更新、滤镜库合入后：MCP 工具 52 → **55**（`photo_pick_best`、`photo_list_filters`、`photo_apply_filter`）、内置 AI 工具 37 → **39**（`list_filters` / `apply_filter`）；selftest **369 / 369**（1440）· **374 / 374**（1040×615）；新增 `tests/test-filters.mjs`（49 / 49）、`tests/e2e_filters.mjs`（48 / 48）、`tests/test-best-photo.mjs`（44 / 44）、`tests/e2e_best_photo.mjs`（31 / 31）、`tests/test-updater.mjs`（63 / 63）、`tests/e2e_ui_updater.mjs`（20 / 20）。v1.2.0 打包版验证见文末。

## 开发环境测试结果

| 测试 | 结果 | 命令 | 证据 |
| --- | --- | --- | --- |
| 应用内 selftest · 1440 | **369 / 369** | `cd app && npm run selftest` | stdout `PHOTOSTUDIO_SELFTEST {...}` |
| 应用内 selftest · 1040×615 | **374 / 374** | `cd app && npm run selftest -- --size=1040x615` | 同上 |
| QA E2E | **39 / 39** | `node tests/e2e_photostudio.mjs` | [tests/out/qa-results.json](../tests/out/qa-results.json) |
| 真实 Magpie AI E2E | **28 / 28** | `node tests/e2e_ai.mjs` | [tests/out/ai-e2e-results.json](../tests/out/ai-e2e-results.json) |
| 上传 + 红框换图 E2E | **16 / 16** | `node tests/e2e_ai_upload.mjs` | [tests/out/ai-upload-results.json](../tests/out/ai-upload-results.json) |
| AI 离线路径 | **4 / 4** | `node tests/e2e_ai_offline.mjs` | [tests/out/ai-offline-results.json](../tests/out/ai-offline-results.json) |
| MCP stdio E2E（原 22 工具流程） | **18 / 18** | `node tests/e2e_mcp.mjs` | [tests/out/mcp-results.json](../tests/out/mcp-results.json) |
| **MCP v1.1 新功能 E2E** | **54 / 54** | `node tests/e2e_mcp_v11.mjs` | [tests/out/mcp-v11-results.json](../tests/out/mcp-v11-results.json) |
| **MCP loopback HTTP E2E** | **8 / 8** | `node tests/e2e_mcp_http.mjs` | [tests/out/mcp-http-e2e-results.json](../tests/out/mcp-http-e2e-results.json) |
| **MCP HTTP 单测（纯 Node）** | **13 / 13** | `node tests/test-mcp-http.mjs` | [tests/out/mcp-http-results.json](../tests/out/mcp-http-results.json) |
| **批处理 CLI E2E** | **5 / 5** | `node tests/e2e_batch_cli.mjs` | [tests/out/batch-cli-results.json](../tests/out/batch-cli-results.json) |
| **UI v1.1 E2E** | **14 / 14** | `node tests/e2e_ui_v11.mjs` | [tests/out/ui-v11-results.json](../tests/out/ui-v11-results.json) |
| **本地 OCR 单测** | **42 / 42** | `node tests/test-ocr.mjs` | [tests/out/ocr-results.json](../tests/out/ocr-results.json) |
| **PSD 单测** | **111 / 111** | `node tests/test-psd.mjs` | [tests/out/psd-test-results.json](../tests/out/psd-test-results.json) |
| **滤镜库单测（纯 Node）** | **49 / 49** | `node tests/test-filters.mjs` | [tests/out/filters/results.json](../tests/out/filters/results.json) |
| **滤镜库 UI E2E** | **48 / 48** | `node tests/e2e_filters.mjs` | [tests/out/filters/e2e-filters-results.json](../tests/out/filters/e2e-filters-results.json) |
| **选最佳照片单测（纯 Node）** | **44 / 44** | `node tests/test-best-photo.mjs` | [tests/out/best-photo-results.json](../tests/out/best-photo-results.json) |
| **选最佳照片 UI E2E** | **31 / 31** | `node tests/e2e_best_photo.mjs` | [tests/out/best-photo-ui-results.json](../tests/out/best-photo-ui-results.json) |
| **自动更新单测（纯 Node）** | **63 / 63** | `node tests/test-updater.mjs` | [tests/out/updater-results-1.3.0.json](../tests/out/updater-results-1.3.0.json) |
| **自动更新 UI E2E** | **20 / 20** | `node tests/e2e_ui_updater.mjs` | [tests/out/ui-updater-results-1.3.0.json](../tests/out/ui-updater-results-1.3.0.json) |

## 新功能覆盖点（e2e_mcp_v11 · 54 项）

- 文档模型：`index` / `bbox` / 完整 `text` / `text_style` / `layer_count` / `groups`；`photo_update_text`。
- 可验证：`photo_snapshot` → `photo_diff`（0 变化 / 有变化）、`photo_inspect`（采样点 / 直方图 / top_colors）、`photo_assert`（size / pixel / region_color / no_red_boxes / layer_count / layer_exists / history_contains / text_contains）、失败回滚、`photo_restore_snapshot`。
- 非破坏图层：调整图层创建 → 像素生效 → 隐藏恢复原像素 → 更新参数；蒙版（左红右白）→ 移除恢复；组隐藏 / 显示；`photo_resize_document`。
- 文件：`photo_save_project`（校验 .pstudio JSON）、`photo_close_document`。
- OCR：中文 4 行识别、`text_contains` 断言、`photo_replace_text` 后重新 OCR 看到新文字、`photo_redact_sensitive` 新图层。
- 抠图：`photo_select_subject` 60×60 bbox → `photo_remove_background` alpha=0 → `photo_replace_background` 绿色底。
- PSD：`photo_export_psd` → `photo_import_psd` 读回 120×120、≥2 层。
- 配方 / 模板：6 个模板；`photo_apply_recipe`（`screenshot-title-bar`，`{{doc_width}}` 变量）；`photo_batch_apply`（2 输入 × 1 输出 32×32）。
- 选最佳照片：`photo_pick_best`（3 张合成图排序、模糊 / 过曝警告、不改文档、参数校验）。

## 构建与发布验证

> 下表为 v1.1.0 发布包的验证记录（早于选最佳照片 / 自动更新 / 滤镜库合入；合入后的 dev 结果见上表）。

构建环境：macOS 13.7.8 Intel x64；Electron 45.8.2；`app/dist/PhotoStudio.app` 468 MB。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 打包版 selftest（1440） | **366 / 366** | `app/dist/PhotoStudio.app/Contents/MacOS/PhotoStudio --selftest`（首次冷启动有 2 个 AI 状态时序检查超时 → 364/366；立即重跑 366/366；dev 1440/1040 稳定通过） |
| 打包版 MCP stdio E2E | **18 / 18** | [tests/out/mcp-results-packaged.json](../tests/out/mcp-results-packaged.json) |
| 打包版 MCP v1.1 新功能 E2E | **50 / 50** | [tests/out/mcp-v11-results-packaged.json](../tests/out/mcp-v11-results-packaged.json) |
| 打包版 loopback HTTP E2E | **8 / 8** | [tests/out/mcp-http-e2e-results-packaged.json](../tests/out/mcp-http-e2e-results-packaged.json) |
| Windows zip 结构 / 内容 | 通过 | `unzip -t` 无错误；`resources/app/package.json` = 1.1.0；含 mcp-http.js / ocr.js / psd.js / recipes / assets/ocr / tesseract.js / ag-psd |
| macOS zip / DMG | 通过 | `unzip -t` 无错误；`hdiutil verify` checksum VALID；包内 package.json = 1.1.0 |
| Windows 实机运行 | **未验证** | 无 Windows 硬件；交叉构建产物，结构 / 哈希已检查 |

### Release 资产（v1.1.0）

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `PhotoStudio-1.1.0-mac-x64.dmg` | 272,687,314 | `f4ac27e1ca8d7daf7764c08031d99f6b150c254d2f600ca48bf9ab43e62b8730` |
| `PhotoStudio-1.1.0-mac-x64.zip` | 220,436,874 | `9b7de239824acaa570424ea5a56ead98990268496030042cb2effa35b9a82556` |
| `PhotoStudio-1.1.0-win-x64.zip` | 246,565,498 | `315d3b95fcdb1bfc5c7ddd238e59e2f3a9734551a70d1bdae1e1beab08394acc` |

`SHA256SUMS.txt` 与上述三个文件一起上传到 GitHub Release `v1.1.0`。

### 构建步骤（复现）

```bash
cd app && npm run build && npm run selftest && npm run package
# → app/dist/PhotoStudio.app (468 MB)
# macOS zip: ditto -c -k --sequesterRsrc --keepParent app/dist/PhotoStudio.app PhotoStudio-1.1.0-mac-x64.zip
# macOS dmg: hdiutil create -volname PhotoStudio -srcfolder <stage with Applications symlink> -ov -format UDZO PhotoStudio-1.1.0-mac-x64.dmg
# Windows: copy payload + node_modules into Electron win32-x64 runtime; resedit-cli patch exe to 1.1.0.0; zip
```

### v1.2.0 打包版验证（2026-12-26）

`app/dist/PhotoStudio.app`（`package.json` = 1.2.0；含 `updater.js`、`filters.js`、`best-photo.js`、`js/feature-filters.js`）。GitHub Actions CI（commit `03d413f`，run 51959325727）通过：Linux xvfb 上 unit + MCP / v1.1 / HTTP / 批处理 / UI v1.1 / 选最佳照片 / 滤镜库 / 更新 UI E2E。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 打包版 selftest（1440×900） | **369 / 369** | `PHOTOSTUDIO_E2E_HIDDEN=1 app/dist/PhotoStudio.app/Contents/MacOS/PhotoStudio --selftest`（0 console error、0 网络请求） |
| 打包版 MCP stdio E2E | **18 / 18** | [tests/out/mcp-results-packaged.json](../tests/out/mcp-results-packaged.json) |
| 打包版 MCP v1.1 新功能 E2E | **54 / 54** | [tests/out/mcp-v11-results-packaged.json](../tests/out/mcp-v11-results-packaged.json) |
| 打包版 loopback HTTP E2E | **8 / 8** | [tests/out/mcp-http-e2e-results-packaged.json](../tests/out/mcp-http-e2e-results-packaged.json) |
| 自动更新真实检查 | 通过 | 未登录 GitHub API：1.1.0 → 发现 v1.2.0、选中 `PhotoStudio-1.2.0-mac-x64.zip`、校验文件可用、可安装；1.2.0 → 已是最新 |
| Release 资产 | 4 个 | `SHA256SUMS.txt` 与 GitHub API `digest` 一致（见仓库根 [SHA256SUMS.txt](../SHA256SUMS.txt)） |

Windows zip 仍为 macOS 交叉构建，未在 Windows 实机验证（同 v1.1.0）。
