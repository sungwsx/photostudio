# 自动更新下载修复验证

2026-12-27 · macOS Intel x64 · Electron 45.8.2 · Node 23.11.1

## 根因

旧更新器在主进程里直接使用 Node `http/https`，不会遵循 macOS 系统代理。本机把 GitHub Release 资产跳转域名 `release-assets.githubusercontent.com` 解析到 loopback 后，Node 直连触发：

```text
EPROTO ... OPENSSL_internal:TLSV1_ALERT_INTERNAL_ERROR
```

Release 资产本身正常；失败发生在下载 `SHA256SUMS.txt` 阶段，不是“检查更新”API 失败。

## 修复

- 主进程注入基于 Electron `net.request` 的 fetch 适配器，让检查、校验文件和安装包下载走 Chromium 网络栈与系统代理，并在每跳跟随前校验目标仍为 HTTPS。
- API、`SHA256SUMS.txt`、安装包下载遇到可重试的临时网络 / TLS / HTTP 错误时最多尝试 3 次（指数退避）；连接中断会删除半包再重试。
- 下载采用流式读取并持续上报进度，完成后继续做 SHA-256 校验；TLS / 代理 / 连接错误显示中文提示。
- 更新地址仍强制 HTTPS（仅测试用 loopback HTTP 例外）。
- 打包版自动检查发现可安装更新后后台下载；校验通过才弹窗询问是否重启安装，选择“稍后重启”会保留已验证安装包。

## 自动化测试

| 测试 | 结果 | 证据 |
| --- | --- | --- |
| 更新器单测 | **99 / 99** | [tests/out/updater-results.json](../tests/out/updater-results.json) |
| 更新器 UI E2E | **29 / 29** | [tests/out/ui-updater-results.json](../tests/out/ui-updater-results.json) |

单测覆盖注入 fetch 的代理感知下载、Electron `net.request` 重定向 / 流式响应 / 响应体超时 / 取消适配器、最多 3 次指数退避重试、并发检查 / 下载合并及 check/download 竞争、跳过版本并发一致性与跳过期间在途下载丢弃、TLS / 代理 / 连接错误映射、HTTPS 约束与 HTTPS→HTTP 重定向拒绝、安装幂等、异步 helper 失败与 spawn 超时、安装准备失败恢复、macOS / Windows helper 与暂存安装。

UI E2E 使用真实 Electron 与本地 mock GitHub Releases，覆盖：

- 后台自动下载 → SHA-256 校验 → 重启确认；
- 未确认前不调用安装、不退出；
- “稍后重启”保留安装包，再次打开更新窗口直接恢复安装入口；
- 手动下载后关闭再打开“帮助 → 检查更新…”直接恢复安装入口；
- 跳过版本后下次启动不下载、不弹窗；
- 离线、校验失败、仅 DMG、开发模式、渲染层零外网请求与零页面错误。

## 真实 GitHub 下载复测（修复链路烟测）

在 v1.3.1 发布前，使用 Electron 45.8.2 的真实 `net.request` 适配器和仓库 `app/updater.js` 对已发布的 v1.3.0 Release 做真实网络链路复测：

| 检查 | 结果 |
| --- | --- |
| `1.2.0 → latest` | `update-available`，`1.3.0` |
| 选择资产 | `PhotoStudio-1.3.0-mac-x64.zip` |
| 流式下载 | **220,520,003 bytes** |
| SHA-256 | `52a559531c279fbf5c2ea9ea2f3e7903455b4e8ba1bee62b4c7041936dc2d8f5` |
| 与 v1.3.0 Release 资产摘要 | 完全一致 |

这证明修复后的 Electron 网络栈能够在当前系统代理环境下完成从检查版本到下载、校验的完整链路；它不是 1.3.1 发布资产的最终验收。

## 1.3.1 发布资产复测

最终 v1.3.1 Release 上传后，用 `app/updater.js` + Electron 45.8.2 `net.request` 完成复测：

| 检查 | 结果 |
| --- | --- |
| `1.3.0 → latest` | `update-available`，`1.3.1` |
| 选择资产 | `PhotoStudio-1.3.1-mac-x64.zip`，`checksumAvailable=true`，`canInstall=true` |
| 流式下载 | **220,526,755 bytes** |
| SHA-256 | `b66bb3fbbf28765f663229ea58d00fe10c3b3e6b657a241a8dab89fc32fca589` |
| 与 v1.3.1 Release 资产摘要 | 完全一致（GitHub API `digest` 对照通过） |
| `1.3.1 → latest` | `up-to-date` |

最终发布资产哈希、大小和完整验收记录见 [VERIFICATION-1.3.1.md](VERIFICATION-1.3.1.md)。
