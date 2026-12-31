# PhotoStudio × 豆包 Agent（Windows MCP 使用指南）

**给朋友的 3 分钟上手版**

## 你需要

- Windows 10 / 11（x64）
- 豆包桌面客户端，版本里有 **工作模式 → 本地电脑**，并且有 **连接器 / 自定义连接器** 入口
  - 豆包不同版本菜单名可能不同：常见叫法是「技能 · 连接器 · 伙伴」「连接器管理」「自定义连接器」。
  - 如果只有“远程 URL”连接器、没有“本地命令 / stdio”：可以试试 1.1.0 的 HTTP 模式（`PhotoStudio.exe --mcp-http --mcp-port 3845` → `http://127.0.0.1:3845/mcp`，仅本机 loopback）；若客户端连 loopback 也不行，就升级豆包或改用 Claude Desktop / Cursor / Codex 等支持本地 stdio MCP 的客户端。
- `PhotoStudio-1.6.0-win-x64.zip`（GitHub Releases）

## 第 1 步：解压 PhotoStudio

1. 把 `PhotoStudio-1.6.0-win-x64.zip` 解压到 `C:\PhotoStudio\`；压缩包自带顶层目录，解压后应得到 `C:\PhotoStudio\PhotoStudio-win-x64\`。
2. 目录里应有 `PhotoStudio.exe`、`resources\app\` 等文件。
3. 可以双击 `PhotoStudio.exe` 单独用（界面全中文；和 macOS 版同一套功能）。
4. 第一次运行如果出现 Windows SmartScreen（应用未签名）：**更多信息 → 仍要运行**。

> PhotoStudio 的渲染层不发起外网请求；你在应用内使用 AI 助手时连接本机 Magpie，打包版检查 / 下载 GitHub Releases 更新。**MCP 默认不调用任何大模型，也不检查更新**，只是把编辑工具交给豆包；只有显式调用生成桥接并设置 `allow_network:true` 时，才可能访问你配置的远程生成端点。

## 第 2 步：在豆包里添加本地 MCP 连接器

1. 打开豆包桌面版，切到 **工作模式**，选择 **本地电脑**（让它能在这台电脑执行）。
2. 打开连接器管理入口 → **手动添加 / 自定义连接器**。
3. 传输方式选 **本地命令 / stdio**（不是远程 URL / HTTP）。
4. 按下表填写：

| 字段 | 值 |
| --- | --- |
| 名称 | PhotoStudio |
| 命令 | `C:\PhotoStudio\PhotoStudio-win-x64\PhotoStudio.exe`（换成你的实际绝对路径，路径里有空格也可以） |
| 参数 | `C:\PhotoStudio\PhotoStudio-win-x64\resources\app\mcp-stdio-bridge.js` |
| 环境变量 | `ELECTRON_RUN_AS_NODE=1` |

5. 保存 → 启用连接器 / 重新加载（有的版本需要新开一个任务）。

如果界面支持粘贴 `mcpServers` JSON：

```json
{
  "mcpServers": {
    "photostudio": {
      "command": "C:\\PhotoStudio\\PhotoStudio-win-x64\\PhotoStudio.exe",
      "args": ["C:\\PhotoStudio\\PhotoStudio-win-x64\\resources\\app\\mcp-stdio-bridge.js"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1"
      }
    }
  }
}
```

Windows GUI Electron 不能稳定保留父进程传入的 stdin 管道。`ELECTRON_RUN_AS_NODE=1` 让同一个 `PhotoStudio.exe` 运行内置桥接脚本；脚本再启动隐藏的 loopback MCP 后端并转发 JSON-RPC，因此不需要另装 Node。

把里面的路径换成你电脑上的实际路径。**不要把脚本路径写进“命令”字段**（有独立“参数”字段时）。

## 第 3 步：直接在对话里说

可以这样跟豆包说：

> 用 PhotoStudio 打开 `C:\Users\你的用户名\Desktop\样例看板.png`，把红框中的图片替换成 `C:\Users\你的用户名\Desktop\替换图.png`，再导出到 `C:\Users\你的用户名\Desktop\样例看板_已换图.png`。

或者：

> 用 PhotoStudio 打开这张图，把亮度提高 25，加一个居中的白色大标题 AURORA，然后导出成 PNG 放到桌面。

豆包会自己调用 `photo_open_image`、`photo_find_red_boxes`、`photo_replace_red_boxes_with_image`、`photo_export_image` 等工具。你不需要自己算坐标，也不需要开 PhotoStudio 窗口（MCP 模式窗口默认隐藏）。

## 可用的 102 个工具

1.0 的 22 个基础工具仍在下表；1.1.0 新增 30 个（快照 / 断言 / 差异、调整图层、蒙版、图层组、OCR 改字、隐私打码、主体抠图、PSD、配方 / 批处理等），1.2.0 新增选最佳照片与滤镜库的 3 个工具，当前 main 再增加 P0/P1/P2 的 36 个工具：证据包、权限、工具发现、批量任务、候选与评论、选片 2.0、配方 / 技能包、RAW / XMP / 生成桥接等。完整清单、参数与安全边界见 [MCP.md](MCP.md)。

| 工具 | 作用 |
| --- | --- |
| `photo_open_image` | 打开本地图片（PNG/JPG/WebP/GIF/BMP）或 `.pstudio` 项目为当前文档 |
| `photo_list_documents` / `photo_select_document` | 列出 / 切换打开的文档 |
| `photo_get_document_state` | 读取尺寸、图层、当前层、选区、历史 |
| `photo_get_preview` | 返回当前效果图（MCP image content + preview_path） |
| `photo_export_image` | 导出 PNG/JPG 到指定绝对路径 |
| `photo_apply_adjustment` | 亮度/对比度、色相/饱和度、反相、黑白、模糊、锐化 |
| `photo_add_text` / `photo_add_shape` / `photo_add_layer` | 文字 / 形状 / 新图层 |
| `photo_move_layer` / `photo_set_layer_properties` / `photo_select_layer` / `photo_duplicate_layer` / `photo_delete_layer` | 图层操作 |
| `photo_crop_document` / `photo_set_selection` | 裁剪 / 选区 |
| `photo_find_red_boxes` | 找红色标注框，返回 outer / inner 区域 |
| `photo_replace_red_boxes_with_image` | **红框换图**：用本地图片替换红框内图片并去红框 |
| `photo_replace_region_with_image` | 通用矩形区域换图 |
| `photo_undo` / `photo_redo` | 撤销 / 重做一步 |

所有坐标都是文档像素；图片替换工具的 `image_path` 直接填本地图片的**绝对路径**即可（不必手动上传）。

### 建议的新手工作流

1. 先让豆包调用 `photo_permission_status`，确认当前是 `draft` 模式；需要覆盖原图或写受控目录时，先在 App 的「审阅 → 权限」里明确切换模式并填写绝对目录。
2. 处理发布图前调用 `photo_privacy_preview`；需要交付隐私副本时调用 `photo_strip_metadata`，它会写新文件，不改原图。
3. 要证明修改结果，先 `photo_snapshot`，修改后 `photo_assert`，再用 `photo_edit_report` + `photo_export_report` 导出 HTML / JSON / 前后图 / 差异图。
4. 批量处理使用 `photo_batch_apply`；任务进度可在 App 的「审阅 → 任务」查看，或在对话里用 `photo_task_list` / `photo_task_status` 查询。暂停、继续、取消与重试依赖创建任务的 MCP 进程仍然存活。
5. 生成式结果只作为候选图层：`photo_list_candidates` / `photo_compare_candidates` / `photo_select_candidate` 用来审阅和选择，不会静默覆盖原图。

## 排查

- **连接器能加，但工具不出现**：确认命令字段是 `PhotoStudio.exe` 的绝对路径；参数是 `resources\app\mcp-stdio-bridge.js` 的绝对路径；环境变量是 `ELECTRON_RUN_AS_NODE=1`；确认解压完整（桥接脚本和 `mcp-server.js` 都存在）。可先在 PowerShell 里试：
  `$env:ELECTRON_RUN_AS_NODE = "1"; & "C:\PhotoStudio\PhotoStudio-win-x64\PhotoStudio.exe" "C:\PhotoStudio\PhotoStudio-win-x64\resources\app\mcp-stdio-bridge.js"`
  （它会等待标准输入，Ctrl+C 退出，不弹窗口是正常的。）
- **豆包入口只有 URL**：优先选“本地命令 / stdio / 手动添加连接器”。只有 URL 时试 1.1.0 的 HTTP 模式：先运行 `PhotoStudio.exe --mcp-http --mcp-port 3845`，URL 填 `http://127.0.0.1:3845/mcp`；如果客户端不接受 loopback URL，则这个版本不支持本地 MCP。
- **第一次启动慢几秒**：Electron 启动 + 初始化，属于正常。
- **被 SmartScreen / 杀软拦截**：Windows 包是 ad-hoc 未签名，选择“仍要运行”或添加信任。
- **想确认它确实调用了工具**：对话里通常能看到工具调用卡片 / “photo_…” 名称；也可以让它先 `photo_get_preview` 看效果。
- **Windows 包是交叉构建**：本轮在 macOS 上打包，没有 Windows 实机可跑；结构、文件与 MCP 协议已在 macOS 上通过测试。若她电脑上有报错，把错误截图/文字发回来即可继续修。

## 参考

- 豆包 MCP 接入（本地命令 / stdio 的表单与 JSON 示例）：https://open.czur.com/ai/mcp/doubao
- 火山引擎 Agent Toolkit（豆包工作 → 本地电脑 的配置说明）：https://docs.volcengine.com/docs/zh/agent-toolkit/installation-and-configuration.md

## 不用豆包时（其它 MCP 客户端）

任何支持 stdio MCP 的客户端都可以，例如 Claude Desktop 的 `mcpServers` 配置：

```json
{
  "mcpServers": {
    "photostudio": {
      "command": "C:\\PhotoStudio\\PhotoStudio-win-x64\\PhotoStudio.exe",
      "args": ["C:\\PhotoStudio\\PhotoStudio-win-x64\\resources\\app\\mcp-stdio-bridge.js"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1"
      }
    }
  }
}
```
