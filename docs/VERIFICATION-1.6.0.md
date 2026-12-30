# PhotoStudio v1.6.0 验证记录

2026-12-30 · 发布提交：`v1.6.0`（main）

## 版本内容

v1.6.0 在 v1.5.0 基础上完成以下可靠性、滤镜与配方补强：

- **自动保存、崩溃恢复与关闭保护**：`app/autosave.js` 以原子写入维护本机 `userData/autosave/session.json`，最多暂存 20 个未保存文档、总大小默认 256 MB、保留 7 天；校验 `.pstudio` 结构、拒绝符号链接并隔离损坏文件。关闭未保存标签页时提供「保存并关闭 / 放弃更改 / 取消」；关闭窗口或退出时提供原生「暂存并退出 / 取消」并等待写入完成。
- **`.cube` LUT 导入 + 本地滤镜库**：支持 1D / 3D、`TITLE`、`DOMAIN_MIN` / `DOMAIN_MAX`、`LUT_3D_INPUT_RANGE` / `LUT_1D_INPUT_RANGE`、注释、严格行数校验、三线性 / 线性插值与 0–100 强度混合。LUT 离线保存在 `userData/luts`（最多 64 个 / 单个 16 MB / 合计 128 MB），目录、索引与 `.cube` 均拒绝符号链接，索引与文件使用临时文件 + rename 原子写入；渲染层按需读取 LUT 元数据。导入后的 LUT 可预览、应用、创建非破坏滤镜调整图层与移除；失败的 `lut_path` 调用会回滚新导入，不可用的 LUT 调整层退化为原图。
- **配方断言与报告补全**：`photo_apply_recipe` 与批处理接受 `assert` 作为 `assertions` 的别名，校验时归一化；`RECIPES.md` 补全断言、失败策略、批量报告和证据包字段。
- 工具总数不变：**102 个 MCP 工具**、**51 个内置 AI 工具**、**18 个场景模板**。新增 `autosave.js` 后，`app/*.js` 顶层模块共 25 个。
- 用户手册同步自动暂存和 `.cube` LUT 说明；PDF 由更新后的 HTML 经 ego lite 重新生成（25 页，2.3 MB，链接均为 GitHub 地址，无本机文件路径）。

## 测试结果（发布前）

纯 Node 单测：

| 测试 | 结果 |
| --- | --- |
| test-platform | 84 / 84 |
| test-compliance | 30 / 30 |
| test-generation-tasks | 28 / 28 |
| test-annotation-v2 | 24 / 24 |
| test-privacy-audit | 28 / 28 |
| test-catalog | 27 / 27 |
| test-runtime-state | 35 / 35 |
| test-autosave | 16 / 16 |
| test-p1 | 61 / 61 |
| test-interop | 89 / 89 |
| test-mcp-p2 | 98 / 98 |
| test-mcp-http | 13 / 13 |
| test-psd | 134 / 134 |
| test-ocr | 42 / 42 |
| test-best-photo | 44 / 44 |
| test-filters | 89 / 89 |
| test-updater | 99 / 99 |
| test-tutorials | 18 / 18 |
| test-ai-reasoning | 19 / 19 |

Electron 测试（源码与打包版）：

| 测试 | 结果 |
| --- | --- |
| selftest（源码，1440×900） | 406 / 406 |
| selftest（源码，1040×615） | 411 / 411 |
| selftest（打包版 `PhotoStudio.app`） | 406 / 406 |
| selftest（macOS zip 解压版） | 406 / 406 |
| e2e_mcp（打包版） | 18 / 18 |
| e2e_mcp_v11（打包版） | 55 / 55 |
| e2e_mcp_http（打包版） | 8 / 8 |
| e2e_filters（打包版） | 80 / 80 |
| e2e_ui_autosave（打包版） | 21 / 21 |
| e2e_photostudio | 39 / 39 |
| e2e_mcp | 18 / 18 |
| e2e_mcp_v11 | 55 / 55 |
| e2e_mcp_http | 8 / 8 |
| e2e_batch_cli | 5 / 5 |
| e2e_ui_v11 | 14 / 14 |
| e2e_filters | 80 / 80 |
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
| e2e_ui_autosave | 21 / 21 |
| e2e_ai_offline | 4 / 4 |
| e2e_ai（本机 Magpie） | 31 / 31 |
| e2e_ai_upload（本机 Magpie） | 16 / 16 |

说明：

- `test-ocr` 的 JPEG 准备步骤依赖系统 `python3` + PIL；以 `/usr/bin/python3` 优先运行后为 42 / 42。非产品缺陷。
- 打包版 `e2e_mcp_v11` 首次运行遇到源码测试遗留的 `tests/out/e2e-v11/v11-saved.pstudio` 与 `v11-export.psd`，触发新版本的覆盖保护；移走旧输出后复跑为 55 / 55，非产品缺陷。
- Windows 包为 macOS 交叉构建，未在真实 Windows 机器上运行。

## 发布资产（SHA-256）

```
c80d77d25292cedfcdfff15421f855eb851ed57ee9720fac981d415596cda9fa  PhotoStudio-1.6.0-mac-x64.dmg
7b1931f5a1cb10818df57d8ef91d9cb47585b45aee399ca9d9a807542c350f27  PhotoStudio-1.6.0-mac-x64.zip
d22281e163be5a348f2902d4c1c0f34130076cd68369682ba28a05dcc6061fa3  PhotoStudio-1.6.0-win-x64.zip
```

文件大小：DMG 273,288,652 B；macOS zip 220,792,219 B；Windows zip 246,929,430 B。

## 打包校验

- macOS：`app/scripts/package-mac.sh`（ad-hoc 签名，`codesign --verify --deep --strict` 通过；Info.plist `CFBundleShortVersionString` / `CFBundleVersion` = 1.6.0）；`Resources/app` 含全部 25 个根 JS 模块（含 `autosave.js`）、`recipes/` 18 个模板与 `assets/tutorials/` 9 张 SVG。`ditto` zip 解压副本签名校验通过并跑通 selftest 406 / 406；DMG 通过 `hdiutil verify`，含 `PhotoStudio.app` 与 `Applications` 链接。
- Windows x64：`scripts/package-win.sh`（Electron 45.8.2 官方 win32-x64 运行时；`PhotoStudio.exe` 为 PE32+ x64，resedit 版本资源含 `1.6.0.0` / `PhotoStudio` / `FileDescription` / `ProductName`；`resources/app` 含 25 个根 JS（含 `autosave.js`）、`recipes/` 18 个模板、`assets/tutorials/` 9 张 SVG、tesseract 中英文数据与 `assets/ocr`；含 `README-Windows.md/.txt`、`MCP.md`、`mcp-config.example.json`）。**未在真实 Windows 机器上运行**。
- 文档与仓库检查：`check-links` 全部本地链接通过；`check-hygiene` 通过；`git diff --check` 干净。`USER_MANUAL.pdf` 由 ego lite 从更新后的 HTML 重新生成（25 页，2.3 MB，版本 / 日期为 1.6.0 / 2026-12-30，19 个链接均为 GitHub 地址，无本机路径）。

## 已知限制

- 自动暂存只保留未保存文档的当前状态，不保存撤销 / 重做历史；写入失败或超过大小限制时仍需手动保存 `.pstudio`。
- LUT 库只接受 `.cube` 1D / 3D 文件，不执行第三方 LUT 包安装脚本；移除 LUT 不会回滚已经写入像素的效果。
- Windows 包为 macOS 交叉构建，发布前未在真机 Windows 验证。
- 其余已知限制同 v1.5.0。
