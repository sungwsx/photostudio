# Windows 验证（P0 · thlhft）

2026-12-28 · 对应 P0「批量流水线/任务中心 + 权限模型 + 工具自描述 + Windows 验证」的 **Windows 实机验证** 部分。

## 背景

- Windows x64 包此前是**交叉构建**产物（在 macOS 上打包），**从未在 Windows 实机运行过**——这是仓库已知的最大 parity 缺口（见 [MCP.md](../MCP.md)「Windows 构建」与 [VERIFICATION-1.3.1.md](VERIFICATION-1.3.1.md)）。
- 本目录新增两层 Windows 验证：
  1. **GitHub Actions `windows-latest`**（`.github/workflows/windows.yml`，自动，每次 push / PR）；
  2. **本机 Windows 冒烟脚本**（`scripts/windows-smoke.ps1`，手动，真机 / VM 都能跑）。

## 1. GitHub Actions：`.github/workflows/windows.yml`

四个 job（全部 `windows-latest`，Git Bash shell）：

| Job | 内容 |
| --- | --- |
| `unit` | `npm ci --ignore-scripts` → `npm run build`（全部文件 `node --check`）→ 纯 Node 单测：`test-platform` / `test-p1` / `test-interop` / `test-mcp-p2` / `test-mcp-http` / `test-psd` / `test-best-photo` / `test-filters` / `test-updater` / `test-tutorials` / `test-ai-reasoning` |
| `selftest` | `npm ci`（下载 Electron）→ `npm run test:selftest`（真实 Electron 窗口，1440×900，应用内全量 selftest） |
| `mcp` | `npm ci` → `tests/e2e_mcp.mjs`（stdio MCP）/ `e2e_mcp_v11.mjs`（102 工具 + 配方 + 批量 + 证据包）/ `e2e_mcp_http.mjs`（loopback HTTP）/ `e2e_batch_cli.mjs`（`--batch` + `batch-report.json/html`） |
| `ui` | `npm ci` → Playwright Electron UI E2E：`e2e_ui_v11` / `e2e_ui_modes`（极简·全功能）/ `e2e_filters` / `e2e_best_photo` / `e2e_ui_workspace_tutorials` / `e2e_ui_updater` |

- 各 job 的 `tests/out/*-results.json` 会作为 artifact 上传（`windows-*-results`）。
- Windows runner 有桌面会话，Electron 真实窗口可直接启动，无需 xvfb（Linux 仍用 `xvfb-run`，见 `ci.yml`）。

## 2. 本机 Windows 冒烟：`scripts/windows-smoke.ps1`

在仓库根目录（PowerShell）：

```powershell
# 快速：语法 + 纯 Node 单测（不下载 Electron，约 1 分钟）
powershell -ExecutionPolicy Bypass -File scripts\windows-smoke.ps1 -Quick

# 默认：语法 + 单测 + Electron selftest + MCP stdio/HTTP + batch CLI（约 5–10 分钟）
powershell -ExecutionPolicy Bypass -File scripts\windows-smoke.ps1

# 全量：再加 6 套 UI E2E（约 15–25 分钟）
powershell -ExecutionPolicy Bypass -File scripts\windows-smoke.ps1 -Full
```

要求：Node.js 24+；首次运行会 `npm ci`（下载 Electron 约 250 MB）。结果 JSON 在 `tests\out\*-results.json`。

## 3. 打包版手动验收清单（Windows x64 zip）

解压 `PhotoStudio-<ver>-win-x64.zip` 后：

- [ ] 双击 `PhotoStudio.exe` 正常打开（SmartScreen 选「更多信息 → 仍要运行」；未签名）。
- [ ] 打开本地图片 → 加文字/调整/滤镜 → 导出 PNG/JPG；`Ctrl+Z` 撤销正常。
- [ ] 极简 / 全功能界面切换（1040 宽度下也可切换），刷新后保持。
- [ ] 教程阅读器打开、搜索、Esc 关闭。
- [ ] AI 助手（可选，需本机 Magpie）：模型列表、思考深度下拉；离线时本地快捷规则可用。
- [ ] 帮助 → 检查更新：能请求 GitHub Releases 并显示结果（网络受限时给出中文提示）。
- [ ] MCP：按 `mcp-config.example.json`，用 `ELECTRON_RUN_AS_NODE=1` 和 `resources\app\mcp-stdio-bridge.js` 启动 stdio 桥接；另验证 `PhotoStudio.exe --mcp-http --mcp-port 3845` → `http://127.0.0.1:3845/mcp`；`tools/list` 返回 102 个工具。
- [ ] 批量：`PhotoStudio.exe --batch app\recipes\ecommerce-multi-size.json --in <输入目录> --out <输出目录>`；输出目录应有图片 + `batch-report.json` + `batch-report.html`。
- [ ] 监听文件夹：`PhotoStudio.exe --watch <输入目录> --recipe app\recipes\ecommerce-multi-size.json --out <输出目录>`；往输入目录放新图会被自动处理。
- [ ] 权限/工具发现：MCP `photo_permission_status`、`photo_set_permission_mode`（draft/approval/controlled/paused）、`photo_search_tools`、`photo_get_guide`。
- [ ] 隐私预览：MCP `photo_privacy_preview`、`photo_strip_metadata`（EXIF/GPS/缩略图剥离）。

## 4. 已知限制与说明

- **尚无 Windows 真机运行记录**：本仓库在 macOS 上开发；`windows.yml` 的首次运行与 `windows-smoke.ps1` 的真机结果才是第一份 Windows 实机证据。跑通后请把 `tests/out/*-results.json` 摘要补进本节。
- `e2e_ui_updater.mjs` 在 Windows 上同样用 mock 更新源（`PHOTOSTUDIO_UPDATE_PLATFORM=darwin` 等）验证更新对话框与安装 helper 生成；真实自更新下载在 Windows 上需另行手动验证。
- Windows 构建未签名（无代码签名证书）；SmartScreen 提示属预期。
- 打包脚本仍在 macOS 上交叉构建 Windows zip（`scripts/package-win.sh` / 见 `MCP.md`「Windows 构建」）；在 Windows 上本地打包不是必需路径。
- 路径/编码：源码统一用 `path` 与 UTF-8；如遇中文路径问题，请附 `stderr` 与 `tests/out/*-results.json` 反馈。
