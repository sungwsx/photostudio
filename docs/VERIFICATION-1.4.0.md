# PhotoStudio v1.4.0 验证记录

2026-12-29 · 发布提交：`v1.4.0`（main）

## 版本内容

v1.4.0 合并了 P0/P1/P2 全部功能与收尾：

- **P0/P1/P2 平台基础（5707926 + 381e841）**：证据包、权限（草稿/需批准/受控目录/暂停 + fail-closed）、工具发现、可观测批量任务、配方 2.0 + Agent Skills + 品牌 profile、选片 2.0（事件/人像/风光/野生动物/产品预设 + 学-评-修闭环 + 盲评）、RAW/PSD/XMP/IPTC 桥接、英文文档、社区模板、运行时状态保护、UI 增强（审阅/隐私工作台等）。
- **P0 智能改字 / 锁版式改稿（feat/smart-text）**：`app/js/text-style.js`、`photo_analyze_text_style`、`photo_replace_text(auto_style/keep_layout/verify)`、配方 `smart-replace-text`（模板 18 个）。
- **P0 电商主图合规（feat/compliance）**：`app/compliance.js`、`photo_check_ecommerce_compliance` / `photo_fix_ecommerce_compliance`。
- **P1 本地生成任务 + 多模型并排（feat/generation-tasks）**：`app/generation-tasks.js`、`photo_edit_generate` / `photo_generate_candidates`。
- **P1 标注驱动 2.0 + 隐私体检（feat/annotations-privacy）**：`app/annotation-v2.js`、`app/privacy-audit.js`、`photo_detect_annotations` / `photo_apply_annotations` / `photo_privacy_audit` / `photo_privacy_redact`。
- **P2 轻量目录 / 最近文件（feat/catalog）**：`app/catalog.js`、`photo_scan_catalog` / `photo_recent_files`。
- **Windows CI / 验证（61064f8）** + 打包脚本更新（`scripts/package-mac.sh` 全量根 JS、新增 `scripts/package-win.sh`）。
- 工具总数：**MCP 102 个**，内置 AI **51 个**，场景模板 **18 个**。

## 测试结果（发布前，集成分支 `release/1.4.0`）

纯 Node 单测：

| 测试 | 结果 |
| --- | --- |
| test-platform | 84 / 84 |
| test-p1 | 43 / 43 |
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
| test-tutorials | 13 / 13 |
| test-updater | 99 / 99 |
| test-ai-reasoning | 19 / 19 |
| test-psd | 134 / 134 |
| test-ocr | 42 / 42 |

Electron 测试（源码与打包版）：

| 测试 | 结果 |
| --- | --- |
| selftest（源码） | 406 / 406 |
| selftest（打包版 `PhotoStudio.app`） | 406 / 406 |
| e2e_mcp（打包版） | 18 / 18 |
| e2e_mcp_v11（打包版） | 54 / 54 |
| e2e_mcp_http | 8 / 8 |
| e2e_batch_cli | 5 / 5 |
| e2e_mcp_smart_text（打包版） | 31 / 31 |
| e2e_mcp_compliance（打包版） | 17 / 17 |
| e2e_mcp_generation_tasks | 20 / 20 |
| e2e_mcp_annotations_privacy | 24 / 24 |
| e2e_mcp_catalog | 19 / 19 |
| e2e_filters | 48 / 48 |
| e2e_best_photo | 36 / 36 |
| e2e_ui_modes | 25 / 25 |
| e2e_ui_enhancements | 16 / 16 |
| e2e_ui_updater | 29 / 29 |
| e2e_ui_workspace_tutorials | 21 / 21 |
| e2e_ui_v11 | 14 / 14 |
| e2e_photostudio | 39 / 39 |
| e2e_ai_offline | 4 / 4 |

文档检查：`node scripts/check-links.mjs` OK；`node scripts/check-hygiene.mjs` OK。

## 发布资产（SHA-256）

```
e2464d48ee879f3dea83173c885ee42ecd52f0738d4896cb8ea403d2478a777f  PhotoStudio-1.4.0-mac-x64.dmg
da394fdc6f82ce741ae01f701fe4451173bcac26c9876422eb48bca505ebcac5  PhotoStudio-1.4.0-mac-x64.zip
c91a610fee2c8b052bd3552bf5bda702eec3fad370cec67acc93932b3eeff53f  PhotoStudio-1.4.0-win-x64.zip
```

打包校验：

- macOS：`app/scripts/package-mac.sh`（ad-hoc 签名，`codesign --verify --deep --strict` 通过）；打包内 `Resources/app` 含全部 23 个根 JS 模块（含 `compliance.js` / `generation-tasks.js` / `annotation-v2.js` / `privacy-audit.js` / `catalog.js` / `runtime-state.js`）、`js/`（含 `text-style.js` / `feature-enhancements.js`）、`assets/`、`recipes/`（18 个模板）。
- Windows x64：`scripts/package-win.sh`（Electron 45.8.2 官方 win32-x64 运行时；`PhotoStudio.exe`；`resources/app` 同上；`node_modules` 含 tesseract 语言数据与 `assets/ocr`；含 `README-Windows.md/.txt`、`MCP.md`、`mcp-config.example.json`）。**未在真实 Windows 机器上运行**（与 v1.3.x 相同，见 PUBLISHING.md 说明）。

## 已知限制

- 隐私体检不做视觉模型检测（人脸/车牌/二维码），依赖 OCR 文本与 XMP 元数据；详见 `docs/ANNOTATIONS_PRIVACY.md`。
- Windows 包为 macOS 交叉构建，发布前未在真机 Windows 验证。
- 远程生成端点需 `allow_network:true`；模型许可证由用户核对。
