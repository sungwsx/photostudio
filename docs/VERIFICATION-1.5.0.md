# PhotoStudio v1.5.0 验证记录

2026-12-29 · 发布提交：`v1.5.0`（main）

## 版本内容

v1.5.0 在 v1.4.0 基础上完成选片 2.0 深化与「学—评—修」闭环：

- **选片 2.0 深化**：JPEG 本地解析拍摄时间、快门、光圈、ISO 与曝光补偿；未提供外部人脸事实时，用纯离线肤色连通域与明暗启发式输出最多 5 张脸的闭眼 / 表情 / 质量提示，并明确标注不是人脸识别模型；显式人脸事实优先。运动模糊（方向性）、曝光 stops（偏暗 / 平衡 / 偏亮）、相似连拍分组与 `similar_threshold`；HDR / 包围曝光 / 全景组按 `sequenceId` 隔离并整组保护；风格反馈归一化并影响排序但不绕过保护。
- **选片 → 修图 → 交付**：`app/quick-fix.js`（新增顶层模块，共 24 个）；问题卡片可打开对应教程；安全且输入完整的问题（偏暗 / 偏亮、暗部剪切、轻微失焦）在扁平副本上执行「一键修」，曝光按实测 EV 自适应并检查是否引入新问题，展示前后评分、变化像素与平均亮度变化并可导出 PNG；「修图并交付首选…」；原图与原始文档保持不变。
- **教程示例与验收**：9 篇教程各有离线原创 SVG 示例图（`app/assets/tutorials/*.svg`）、可访问描述和 `evaluation.assertions`；「试一试」打开为真实可编辑文档；曝光示例可演示断言失败 → 一键修 → 原图不变 → 导出。
- **安全边界**：自动修仅开放可验证像素动作；运动模糊、严重高光溢出、闭眼、构图、降噪、隐私脱敏与输入不完整的文字 / 色偏任务明确要求换帧、补参数或人工复核。
- 工具总数不变：**MCP 102 个**，内置 AI **51 个**，场景模板 **18 个**。文档补充 `photo_pick_best` 的 `similar_threshold` 与 EXIF / 离线逐脸提示 / HDR 保护说明。

## 测试结果（发布前，main `baef8f0` + 发布准备改动）

纯 Node 单测：

| 测试 | 结果 |
| --- | --- |
| test-platform | 84 / 84 |
| test-p1 | 61 / 61 |
| test-interop | 89 / 89 |
| test-mcp-p2 | 95 / 95 |
| test-compliance | 30 / 30 |
| test-generation-tasks | 28 / 28 |
| test-annotation-v2 | 24 / 24 |
| test-privacy-audit | 28 / 28 |
| test-catalog | 27 / 27 |
| test-runtime-state | 35 / 35 |
| test-filters | 49 / 49 |
| test-best-photo | 44 / 44 |
| test-tutorials | 18 / 18 |
| test-updater | 99 / 99 |
| test-ai-reasoning | 19 / 19 |
| test-psd | 134 / 134 |
| test-ocr | 42 / 42 |
| test-mcp-http | 13 / 13 |

Electron 测试（源码与打包版）：

| 测试 | 结果 |
| --- | --- |
| selftest（源码，1440） | 406 / 406 |
| selftest（源码，1040×615） | 411 / 411 |
| selftest（打包版 `PhotoStudio.app`） | 406 / 406 |
| selftest（macOS zip 解压版） | 406 / 406 |
| e2e_mcp（打包版） | 18 / 18 |
| e2e_mcp_v11（打包版） | 55 / 55 |
| e2e_mcp_http（打包版） | 8 / 8 |
| e2e_mcp_smart_text（打包版） | 31 / 31 |
| e2e_mcp_compliance（打包版） | 17 / 17 |
| e2e_photostudio | 39 / 39 |
| e2e_mcp | 18 / 18 |
| e2e_mcp_v11 | 55 / 55 |
| e2e_mcp_http | 8 / 8 |
| e2e_batch_cli | 5 / 5 |
| e2e_ui_v11 | 14 / 14 |
| e2e_filters | 48 / 48 |
| e2e_best_photo | 43 / 43 |
| e2e_ui_updater | 29 / 29 |
| e2e_ui_modes | 25 / 25 |
| e2e_ui_workspace_tutorials | 21 / 21 |
| e2e_ui_enhancements | 21 / 21 |
| e2e_mcp_smart_text | 31 / 31 |
| e2e_mcp_compliance | 17 / 17 |
| e2e_mcp_generation_tasks | 20 / 20 |
| e2e_mcp_annotations_privacy | 24 / 24 |
| e2e_mcp_catalog | 19 / 19 |
| e2e_ai_offline | 4 / 4 |
| e2e_ai（本机 Magpie） | 31 / 31 |
| e2e_ai_upload（本机 Magpie） | 16 / 16 |

说明：

- `test-ocr` 生成 JPEG 副本依赖系统 `python3` + PIL；在 `PATH` 中无 PIL 的 `python3` 抢先于 `/usr/bin/python3` 时该准备步骤会失败（41 / 42），以 `/usr/bin/python3` 优先重跑为 42 / 42。非产品缺陷。
- 打包版 `e2e_mcp_v11` / `e2e_mcp_smart_text` 首次运行遇到上次源码测试遗留的 `tests/out/e2e-v11`、`tests/out/smart-text` 输出文件已存在（新版本默认不覆盖已有导出）；清理遗留输出后分别为 55 / 55、31 / 31。

文档检查：`node scripts/check-links.mjs` OK；`node scripts/check-hygiene.mjs` OK；`git diff --check` 干净。

## 发布资产（SHA-256）

```
6d34e1d7beac75065ae7102bff4c421d22c582b74baa095093a545b3860d9935  PhotoStudio-1.5.0-mac-x64.dmg
6e4f703af77fb00d9e8ef37224416fc4f8b760d77146aee05d11893753a83534  PhotoStudio-1.5.0-mac-x64.zip
05d4781cd8158fa6dfca3ff301a05bdd06709c612e55bb76fec7193a3b0061ea  PhotoStudio-1.5.0-win-x64.zip
```

文件大小：DMG 272,612,220 B；macOS zip 220,772,948 B；Windows zip 246,908,863 B。

打包校验：

- macOS：`app/scripts/package-mac.sh`（ad-hoc 签名，`codesign --verify --deep --strict` 通过；Info.plist `CFBundleShortVersionString` / `CFBundleVersion` = 1.5.0）；打包内 `Resources/app` 含全部 24 个根 JS 模块（含新增 `quick-fix.js`）、`js/`、`assets/`（含 9 张教程 SVG）、`recipes/`（18 个模板）。`ditto` zip 解压副本签名校验通过并跑通 selftest 406 / 406；DMG 通过 `hdiutil verify`，含 `PhotoStudio.app` 与 `Applications` 链接。
- Windows x64：`scripts/package-win.sh`（Electron 45.8.2 官方 win32-x64 运行时；`PhotoStudio.exe`，resedit 图标 / 版本补丁已应用；`resources/app` 含 24 个根 JS（含 `quick-fix.js`）、`assets/tutorials/`、`recipes/` 18 个；`node_modules` 含 tesseract 语言数据与 `assets/ocr`；含 `README-Windows.md/.txt`、`MCP.md`、`mcp-config.example.json`）。**未在真实 Windows 机器上运行**（与 v1.3.x / v1.4.0 相同，见 PUBLISHING.md 说明）。

## 已知限制

- 逐脸闭眼 / 表情提示是离线肤色连通域与明暗启发式，不是人脸识别或生物识别模型；侧脸、遮挡、低分辨率需人工确认。
- 一键修只覆盖可验证且安全的像素调整，并始终在独立副本上执行；导出不覆盖原图。运动模糊、闭眼、严重高光溢出、构图与降噪不做自动修复。
- Windows 包为 macOS 交叉构建，发布前未在真机 Windows 验证。
- 其余已知限制同 v1.4.0（隐私体检不做视觉模型检测、远程生成端点需 `allow_network:true` 等）。
