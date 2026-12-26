# PhotoStudio 使用手册

**版本 1.1.0 · 2026-12-24**  
适用：macOS 13 及以上（Intel x64）· Windows 10 / 11（x64）

> PhotoStudio 是一个本地、离线、全中文的 Photoshop 风格图像编辑器。你可以手动用图层、选区、画笔、文字和调整来修图；也可以用内置 AI 助手对话式编辑；还可以把它当成一个本地 MCP 工具，让豆包 Agent 在对话里直接改图。

## 先选一条路

| 你想怎么用 | 推荐场景 | 需要准备 |
| --- | --- | --- |
| **手动编辑** | 自己动手调色、加字、换图、做选区 | 无。打开就能用 |
| **内置 AI 助手** | 在 PhotoStudio 里用中文描述修改，模型调用画布工具 | 本机 **Magpie** 网关（默认 `127.0.0.1:3425`） |
| **豆包 Agent × MCP** | 在豆包的对话里直接说“帮我改这张图” | 豆包的本地 stdio MCP 连接器；**不需要 Magpie** |

> 你朋友是 Windows + 豆包的话，直接看第 9 节「豆包 Agent × MCP」。  
> 只想改图，不想折腾模型：从第 3 节「五分钟上手」开始。

## 目录

1. 安装与启动
2. 界面地图
3. 五分钟上手
4. 文档、保存与导出
5. 工具栏与选项栏
6. 图层、选区、调整、历史记录
7. 本地「文字编辑」（不联网）
8. 内置 AI 助手
9. 豆包 Agent × MCP
10. 快捷键速查
11. 常见问题
12. 数据与隐私
13. 已知限制
14. 相关文档
15. 1.1.0 新功能速查
16. 软件更新（自动更新）

## 1. 安装与启动

### macOS

1. 从 GitHub Releases 下载 `PhotoStudio-1.1.0-mac-x64.dmg`（或解压 `PhotoStudio-1.1.0-mac-x64.zip`）。
2. 把 `PhotoStudio.app` 拖到「应用程序」文件夹。
3. 双击打开。第一次可能被 Gatekeeper 拦：右键 `PhotoStudio.app` → **打开** → 再确认一次；或在终端运行：
   `xattr -dr com.apple.quarantine /Applications/PhotoStudio.app`
4. 也可以直接运行：
   `open "/Applications/PhotoStudio.app"`

> 当前 mac 包是 Intel x64；Apple Silicon 机器需要 Rosetta 2。  
> 首次启动约 8–12 秒（Electron 启动 + 演示图解码），之后会快一些。

### Windows

1. 解压 `PhotoStudio-1.1.0-win-x64.zip` 到一个固定目录，例如：
   `C:\PhotoStudio\PhotoStudio-win-x64\`
2. 双击 `PhotoStudio.exe`。**不要只把 exe 单独拖走**——旁边 `resources\` 目录必须一起保留。
3. 首次运行可能弹 Windows SmartScreen（应用未签名）：点 **更多信息 → 仍要运行**。
4. 目录里的 `README-Windows.md` / `README-Windows.txt` 是豆包接入速查，`mcp-config.example.json` 是 JSON 配置示例。

> Windows 版是从 macOS 交叉构建的：文件结构和 MCP 协议已经在 macOS 上验证过，但**没有 Windows 实机运行记录**。如果第一次启动报错，把错误截图或终端文字发回来即可继续修。

### 内置 AI 助手需要 Magpie（可选）

内置 AI 助手（第 8 节）默认连接本机 Magpie：

- 地址：`http://127.0.0.1:3425/v1`
- 默认模型：`auto/glm-5.2`（需要视觉 + 工具调用能力）
- Key：`magpie`

检查 Magpie 是否在跑：

```bash
# macOS
lsof -nP -iTCP:3425
curl -H 'Authorization: Bearer magpie' http://127.0.0.1:3425/v1/models

# Windows PowerShell
curl.exe -H "Authorization: Bearer magpie" http://127.0.0.1:3425/v1/models
```

没有 Magpie 时，手动编辑和豆包 MCP 都不受影响；只是内置 AI 助手会显示「Magpie 未连接」。

## 2. 界面地图

<figure>
  <img src="review/manual_overview_annotated.png" alt="PhotoStudio 主界面，带 1-8 号标注">
  <figcaption>图 1 · PhotoStudio 主界面（1440×900 截图）。数字对应下面的说明。</figcaption>
</figure>

1. **菜单栏** — 文件、编辑、图像、图层、选择、滤镜、视图、帮助；右侧是「导出 PNG」「离线」。
2. **工作区与选项栏** — 左边「AI 辅助 / 专业编辑」是工作区提示；右边是当前工具的选项（随工具切换）。
3. **文档标签** — 文档名 @ 缩放比例、色彩模式、`*` 未保存标记、关闭按钮；`+` 新建文档。
4. **左侧工具栏** — 14 个工具；下面是前景色 / 背景色、交换、恢复默认色和缩放比例。
5. **画布** — 当前图片、选区虚线、裁剪框、画笔光标等都在这里。
6. **右侧栏** — 顶部是 **AI 助手 / 面板** 两个 tab。面板里有 颜色、属性、调整、图层、历史记录。
7. **快捷操作条** — 文字编辑、移除背景（本地抠图）、调整颜色、撤销 / 重做、导出、更多。
8. **状态栏** — 缩放 %、文档像素尺寸、分辨率、颜色模式、当前操作提示。

窄窗口（≤1180px）下，右侧栏变成 104px 的竖向轨道：点轨道上的「AI 助手」或「颜色 / 属性 / 调整 / 图层 / 历史记录」会打开抽屉；窗口内菜单栏会收起，macOS 原生菜单仍可用。

<figure>
  <img src="review/photoStudio_1040x615.png" alt="PhotoStudio 1040×615 紧凑布局">
  <figcaption>图 2 · 紧凑布局（1040×615）。右边是面板轨道，顶部是菜单和工具选项。</figcaption>
</figure>

## 3. 五分钟上手

### 第 1 步：打开一张图片

- 菜单 **文件 → 打开…**（macOS `⌘O` / Windows `Ctrl+O`）；或把 PNG / JPG / WebP 拖进窗口。
- 也可以 **文件 → 新建…** 建一张空白画布。
- 打开后，图片会成为一个文档标签；原文件不会被覆盖。

### 第 2 步：做一个简单调整

- 选中要改的图层（默认是当前图层）。
- 打开 **图像 → 亮度/对比度…**，拖滑杆，画布会实时预览；满意后点 **应用**，不满意点 **取消**。
- 或者用下方快捷操作条的 **文字编辑**：点开，输入「更亮」「对比度」「黑白」「模糊 6」「锐化」「反相」「暖色」等，点 **应用**。这是本地规则，不联网（第 7 节）。

### 第 3 步：加一个文字图层

1. 按 `T`（或点左侧「T」）。
2. 在画布上点一下 → 弹出「添加文字」。
3. 填文字、选字体、字号、颜色、对齐、粗体 / 斜体 → 点 **添加文字图层**。
4. 文字在独立图层上，随时可以双击图层缩略图，或在右侧「属性 → 编辑文字…」里改。

### 第 4 步：不满意就撤销

- **撤销**：`⌘Z`（Windows `Ctrl+Z`）；**重做**：`⇧⌘Z`（Windows `Ctrl+Shift+Z` / `Ctrl+Y`）。
- 右侧 **历史记录** 面板点任意状态，可以直接跳回那一步。

### 第 5 步：保存或导出

- **保存项目**：文件 → 保存项目（`⌘S`）→ 存成 `.pstudio`，保留图层和可编辑文字。
- **导出图片**：文件 → 导出为 PNG…（`⇧⌘E`）或 导出为 JPG…，导出的是可见图层合并后的原尺寸图片。
- 关闭标签页 / 退出前**不会弹保存确认**——看到标签上的 `*` 就记得先保存或导出。

## 4. 文档、保存与导出

### 新建文档

「文件 → 新建…」可以设置：

- **名称**、**宽度**、**高度**（1–8000 px）。
- **背景色**：白色或透明。
- **预设**：照片 3:2、全高清、正方形、竖版 4:5、打印 A4 · 300 ppi、网页卡片。
- 新文档默认一个图层、RGB/8 色彩，并自动适合窗口。

### 打开与多标签

- 支持打开：**PNG / JPG / JPEG / WebP / .pstudio**。拖入也支持这些类型。
- 一次可以开多个文档，用顶部标签切换；`+` 新建；`⌘W` 关闭当前标签。
- 打开图片会把图片作为「背景」图层放入一个新文档。需要保留原图时，先复制一份或另存项目。

### 保存、另存、导出

| 操作 | 位置 | 结果 |
| --- | --- | --- |
| 保存项目 | 文件 → 保存项目 / 另存项目… | `.pstudio` 工程，保留图层、文字、历史之外的结构 |
| 导出 PNG | 文件 → 导出为 PNG… | 可见图层合并后的无损 PNG |
| 导出 JPG | 文件 → 导出为 JPG… | 可见图层合并后的 JPEG（白底） |

> 关闭标签页 / 退出应用不会自动保存；也不会弹「是否保存」。请养成看到 `*` 就保存/导出的习惯。  
> `.pstudio` 不是 PSD，Photoshop 打不开；它只在 PhotoStudio 里使用。

## 5. 工具栏与选项栏

| 工具 | 快捷键 | 用法 |
| --- | --- | --- |
| 移动工具 | `V` | 拖动当前图层；选项里可勾「自动选择：图层」「显示变换控件」；按住空格可临时平移 |
| 矩形选框 | `M` | 拖出矩形选区；模式有新建 / 添加 / 减去 / 交叉；可设羽化、抗锯齿 |
| 椭圆选框 | `⇧M` | 同上，选区为椭圆 |
| 套索 | `L` | 按住拖动画自由选区 |
| 裁剪 | `C` | 在画布拖出裁剪框，`Enter` 应用，`Esc` 取消；或点选项栏「应用裁剪」 |
| 吸管 | `I` | 点画布取色为前景色；取样大小：单点 / 3×3 / 5×5 |
| 画笔 | `B` | 拖动绘制；大小、硬度、不透明度、颜色；`[` / `]` 调大小 |
| 橡皮擦 | `E` | 拖动擦除当前图层；大小、硬度、不透明度 |
| 油漆桶 | `G` | 点画布填充连续颜色区域；容差、不透明度、连续 |
| 文字 | `T` | 点画布打开「添加文字」对话框 |
| 矩形工具 | `U` | 拖出矩形形状图层；填充、描边、描边宽度、圆角 |
| 椭圆工具 | `⇧U` | 拖出椭圆形状图层 |
| 抓手 | `H` / 按住空格 | 拖动平移画布 |
| 缩放 | `Z` | 点击放大；Alt / Option 点击缩小；`0` 适合屏幕，`1` 实际像素 |

选项栏会随当前工具变化。旧菜单项（滤镜库、神经网络滤镜、生成式填充、天空替换、选择并遮住）是**本地演示占位**，不是真 AI。**移除背景** 在 1.1.0 已是真实本地抠图（边界颜色 flood fill）。

## 6. 图层、选区、调整、历史记录

### 图层

- **眼睛**：显示 / 隐藏图层。
- **不透明度**：0–100%。
- **混合模式**：正常、正片叠底、滤色、叠加、变暗、变亮、颜色减淡 / 加深、强光、柔光、差值、排除、色相、饱和度、颜色、明度。
- **双击图层名**：重命名。
- 下方按钮：上移 / 下移一层、新建图层、复制图层、删除图层。
- 新建图层会插在当前图层上方；删除最后一个图层会被拒绝。
- 文字 / 形状图层在右侧「属性」里可「编辑文字…」或调整参数。

### 选区

- 矩形选框、椭圆选框、套索都支持 新建 / 添加 / 减去 / 交叉 四种模式。
- 「羽化」让选区边缘变软；「抗锯齿」让边缘平滑。
- `⌘A` 全选；`⌘D` 取消选择；`⇧⌘I` 反选；`Delete` / `Backspace` 清除选区内像素。
- 有选区时，画笔 / 橡皮 / 填充 / 调整都只作用于选区。
- 菜单「图像 → 裁剪到选区」「裁掉透明边缘」可以按选区或透明边缘裁图。

### 调整

右侧「调整」面板或「图像」菜单里：

- 亮度/对比度
- 色相/饱和度（色相、饱和度、明度）
- 反相
- 黑白
- 高斯模糊
- 锐化

调整对话框会实时预览；「应用于」可选 **当前图层** 或 **所有图层**。点「应用」写入历史，点「取消」恢复原像素。

### 历史记录

- 最多保留 **40** 个状态；点历史记录里的任意一步即可跳转。
- 每次编辑（画笔、文字、调整、裁剪、AI 工具等）都会增加一条历史。
- AI 的历史项会显示为 `AI: 黑白`、`AI: 添加文字`、`AI: 替换红框图片` 等。
- `⌘Z` / `⇧⌘Z` 是逐步撤销 / 重做；AI 消息下的「撤销本轮」是整轮回退。

## 7. 本地「文字编辑」（不联网）

在画布下方快捷条点 **文字编辑**（或顶部提示词浮层）。它把一句话映射为本地规则，不调用模型、不发网络请求。

- 中文示例：`更亮`、`更多对比`、`黑白`、`模糊 6`、`锐化`、`反相`、`暖色`、`鲜艳`、`更暗`、`冷色`。
- 英文示例：`brighter`、`contrast`、`grayscale`、`blur 6`、`sharpen`、`invert`、`warmer`、`vivid`。
- 可以组合，例如 `更亮 对比度`；规则会在当前图层（或全局）上执行并写入历史。
- 不认识的说法会提示「仅使用本地规则，不会联网」，不会偷偷发给模型。
- 想做模型驱动的复杂修改 → 用下一节的 **AI 助手**。

## 8. 内置 AI 助手

内置 AI 助手把当前文档、画布截图（可关）和你上传的附件发给本机 Magpie 网关，由模型选择 PhotoStudio 的工具来编辑真实图层。它和「文字编辑」的本地规则是两套东西。

<figure>
  <img src="review/ai_agent_initial_1440x790.png" alt="PhotoStudio AI 助手空态">
  <figcaption>图 3 · AI 助手（右侧栏）。空态有建议词，底部是上下文、附件、截图开关、模型选择与发送。</figcaption>
</figure>

### 8.1 打开

- 宽屏：点右侧栏顶部 **AI 助手** tab。
- 窄屏：点右侧 104px 轨道顶部的 **AI 助手**。
- 快捷键：`Shift+Cmd/Ctrl+A` 打开 / 关闭。
- 标题栏里有：状态点（Magpie 已连接 / 未连接）、新对话、历史对话、全屏对话、关闭。
- **全屏对话**：点右上角展开按钮，或 `Shift+Cmd/Ctrl+Backslash`（反斜杠）。
- **新对话**：清空当前对话重新开始；**历史对话**：回到最近 10 个会话（点标题也能打开历史）。

### 8.2 发一条消息

1. 在输入框里用中文描述修改，例如「把图片调亮一点，再加一个居中的白色大标题 AURORA」。
2. `Enter` 发送，`Shift+Enter` 换行；运行中按停止按钮可取消。
3. 助手会显示「思考中… / 处理中…」，状态行显示 **运行中 — 第 n / 8 步**；每个工具会显示成一行可展开的「工具 / 状态 / 参数 / 结果」。
4. 完成后助手会总结改了什么；每条回复下方有 **撤销本轮** 按钮。

上下文 chip 会显示：文档名 · 尺寸 · 当前图层 · 截图 / 无截图。  
建议词：把图片调亮、变成黑白、添加标题 AURORA、加一层暖色光晕、锐化细节。

### 8.3 上传图片 / 文件

- 点输入框下方的 **回形针** 按钮；也可以把文件拖进 AI 面板，或直接粘贴图片。
- 支持：
  - 图片：PNG、JPG、JPEG、WebP、GIF、BMP
  - 文本：txt、md、markdown、json、csv、tsv、log、xml、html、css、js、ts、yaml、yml
- 待发送区会显示缩略图 / 文件名 / 尺寸，可点 × 移除。
- 发送后，消息里保留附件卡片；图片作为额外的 `input_image`、文本内容直接进入模型上下文。
- 限制：最多 6 个附件；图片原始 ≤24 MB，过大自动缩到 ≤2400px / 约 2.2MB；文本最多 20,000 字符。
- 附件只在你发送消息时经本机 Magpie 发给所选模型；切换对话会清空未发送的附件。

### 8.4 红框换图：完整例子

适合：一张样例看板里用红框标出了缩略图，想把它们换成另一张图。

1. 先用 **文件 → 打开…** 打开这张带红框的样例看板，让它成为当前文档。
2. 在 AI 助手点 **回形针**，选中桌面上的替换图（或者把图片拖进 AI 面板）。
3. 发送：**「把红框中的图片替换为我上传的这张图片。」**
4. 模型会调用 `find_red_boxes`（可选，看红框坐标）和 `replace_red_boxes_with_image`：自动找红框 → 把框内图片替换成新图 → 默认把红框描边也清掉。
5. 结果会新增一个「替换红框图片」图层；历史里出现 `AI: 替换红框图片`；消息下有 **撤销本轮**。

<figure>
  <img src="review/ai_upload_ready_1440x790.png" alt="AI 助手：上传替换图后的待发送状态">
  <figcaption>图 4 · 点回形针上传替换图后，待发送区出现缩略图（红色标注是样例看板里的红框）。</figcaption>
</figure>

<figure>
  <img src="review/ai_upload_after_1440x790.png" alt="AI 助手：红框换图完成">
  <figcaption>图 5 · 完成后：两处缩略图都换成新图，红框消失；可一键撤销本轮。</figcaption>
</figure>

- 只想换某一个框：告诉模型「只替换第 1 个红框」；或者直接让模型调 `replace_red_boxes_with_image` 的 `indexes`。
- 想保留红框：告诉模型「保留红框，只换里面的图片」（`remove_boxes:false`）。
- 不是红框的普通矩形：用 `replace_region_with_image`，告诉模型 x / y / 宽 / 高（文档像素）。
- 如果模型说「没有红框」：确认当前文档就是那张带红框的截图，并且红框是红色矩形描边。
- 换图后如果边缘看起来有旧红框残留，重新跑一次；新版会用不透明图层覆盖，避免缩放时透出旧边。

### 8.5 审批、撤销与上下文

- **破坏性工具审批**：模型要 `delete_layer` 或 `crop_document` 时，会弹「允许这次修改吗？」；点 **允许** 才会执行，点 **拒绝** 或 `Esc` 则不执行。
- **撤销本轮**：每条回复下的一次性 checkpoint，把整轮 AI 修改一起回退。
- **逐步撤销**：`⌘Z` 仍然可以一步步撤。
- **上下文压缩**：对话太长时会自动把较早轮次经 Magpie 总结成摘要；也可以在 **运行设置 → 立即压缩上下文** 手动触发。
- **运行设置**（滑杆按钮）：模型信息、步数预算（4 / 8 / 16 / 24，默认 8）、上下文用量、自动压缩长对话、立即压缩上下文、刷新模型。
- **模型选择**：下拉列表只显示同时支持图片输入和工具调用的模型；默认 `auto/glm-5.2`。
- 状态点变红 / 显示「Magpie 未连接」时：确认 Magpie 在 3425 端口运行，点 banner 里的 **重试** 或运行设置里的 **刷新模型**。

### 8.6 隐私与边界

- 只有你点发送时，应用才把提示词、文档摘要、画布 JPEG、你上传的附件发给本机 Magpie。关闭「截图」开关可以只发文字。
- Magpie 是本机网关，但它可能把请求路由到云端模型——敏感图片请自行判断是否发送。
- 模型只能通过 PhotoStudio 的工具改文档，不能执行脚本或读取任意文件（上传的文件除外）。
- 它不是图像生成器：不生成新图、不做 inpainting；它只操作当前文档的图层 / 像素 / 文字 / 形状。
- 每轮最多 20 次工具调用；单次运行只能用停止按钮取消，已做的修改会保留。

## 9. 豆包 Agent × MCP

**MCP** 是「Model Context Protocol」。PhotoStudio 可以启动一个本地 stdio MCP server，把 **52 个**图片编辑工具交给豆包等外部 Agent；也可以用 `--mcp-http` 提供本机 loopback Streamable HTTP。**这个模式不调用大模型、不需要 Magpie、不访问网络**。豆包负责理解你的话，PhotoStudio 负责真正的本地编辑。

<figure>
  <img src="review/mcp_preview_after.jpg" alt="MCP 工具调用后的红框换图预览">
  <figcaption>图 6 · MCP 场景：豆包调用 PhotoStudio 工具完成红框换图后的预览。</figcaption>
</figure>

### 9.1 在豆包里添加连接器

1. 解压 Windows 版，记下 `PhotoStudio.exe` 的绝对路径（例如 `C:\PhotoStudio\PhotoStudio-win-x64\PhotoStudio.exe`）。
2. 打开豆包桌面版 → **工作模式** → 选择 **本地电脑**。
3. 打开连接器入口（不同版本可能叫「技能 · 连接器 · 伙伴」「连接器管理」或「自定义连接器」）→ **手动添加连接器**。
4. 传输方式选 **本地命令 / stdio**（不是远程 URL）。
5. 填：

| 字段 | 值 |
| --- | --- |
| 名称 | PhotoStudio |
| 命令 | 你的 `PhotoStudio.exe` 绝对路径 |
| 参数 | `--mcp` |
| 环境变量 | 留空 |

6. 保存并启用 / 重新加载连接器（有的版本要新开任务）。

如果界面支持粘贴 `mcpServers` JSON，可以用压缩包里的 `mcp-config.example.json`：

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

> 豆包不同版本的菜单名可能不同。如果你的版本只有「远程 URL」连接器、没有「本地命令 / stdio」：可以试试 1.1.0 的 HTTP 模式——先运行 `PhotoStudio.exe --mcp-http --mcp-port 3845`，URL 填 `http://127.0.0.1:3845/mcp`；如果客户端连本机 URL 也不接受，请升级豆包，或改用 Claude Desktop / Cursor / Codex 等支持 stdio MCP 的客户端。

> 右上角 **接入 MCP** 按钮会自动生成豆包 / Claude Desktop / Cursor / Codex / HTTP 的配置，可直接复制。

### 9.2 在对话里怎么说

> 用 PhotoStudio 打开 `C:\Users\你的用户名\Desktop\样例看板.png`，把红框中的图片替换成 `C:\Users\你的用户名\Desktop\替换图.png`，再导出到 `C:\Users\你的用户名\Desktop\样例看板_已换图.png`。

或者：

> 用 PhotoStudio 打开这张图，把亮度提高 25，加一个居中的白色大标题 AURORA，然后导出成 PNG 放到桌面。

豆包会自动调用 `photo_open_image`、`photo_find_red_boxes`、`photo_replace_red_boxes_with_image`、`photo_export_image` 等工具。MCP 模式窗口默认隐藏；你只需要去导出路径看结果。图片路径用**绝对路径**。

### 9.3 52 个 MCP 工具

**1.0 原有 22 个**

- 文件 / 查看：`photo_open_image`、`photo_list_documents`、`photo_select_document`、`photo_get_document_state`、`photo_get_preview`、`photo_export_image`
- 历史：`photo_undo`、`photo_redo`
- 调整：`photo_apply_adjustment`
- 图层：`photo_add_layer`、`photo_duplicate_layer`、`photo_delete_layer`、`photo_select_layer`、`photo_set_layer_properties`、`photo_move_layer`
- 文字 / 形状：`photo_add_text`、`photo_add_shape`
- 裁剪 / 选区：`photo_crop_document`、`photo_set_selection`
- 红框 / 换图：`photo_find_red_boxes`、`photo_replace_red_boxes_with_image`、`photo_replace_region_with_image`

**1.1.0 新增 30 个**

- 验证：`photo_snapshot`、`photo_list_snapshots`、`photo_restore_snapshot`、`photo_inspect`、`photo_assert`、`photo_diff`
- 文档：`photo_new_document`、`photo_close_document`、`photo_save_project`、`photo_update_text`、`photo_resize_document`
- 非破坏图层：`photo_add_adjustment_layer`、`photo_update_adjustment_layer`、`photo_add_mask`、`photo_remove_mask`、`photo_create_group`、`photo_set_group_properties`、`photo_set_layer_group`、`photo_remove_group`
- 本地智能：`photo_detect_text`、`photo_replace_text`、`photo_redact_sensitive`、`photo_select_subject`、`photo_remove_background`、`photo_replace_background`
- PSD / 配方：`photo_import_psd`、`photo_export_psd`、`photo_apply_recipe`、`photo_list_templates`、`photo_batch_apply`

其中 `photo_replace_red_boxes_with_image` 和 `photo_replace_region_with_image` 用 `image_path` 直接传本地图片绝对路径，不需要手动上传。完整参数、返回格式与排错见 [MCP.md](<MCP.md>)，豆包分步指南见 [DOUBAO_MCP_GUIDE.md](<DOUBAO_MCP_GUIDE.md>)，配方见 [RECIPES.md](<RECIPES.md>)。

### 9.4 排错

- 工具不出现：确认连接器里「命令」是完整绝对路径、「参数」是 `--mcp`；先解压完整目录。可在 PowerShell 里试：
  `& "C:\PhotoStudio\PhotoStudio-win-x64\PhotoStudio.exe" --mcp`
  （它会等待标准输入；Ctrl+C 退出，不弹窗口是正常的。）
- 提示只有 URL：先试 HTTP 模式（`--mcp-http --mcp-port 3845` → `http://127.0.0.1:3845/mcp`）；若客户端不接受 loopback URL，则这个豆包版本不支持本地 MCP。
- 第一次启动慢：Electron 启动需要几秒。
- 豆包能连接但工具调用失败：看豆包错误信息，确认路径存在、文件可读、没有中文路径兼容问题。

## 10. 快捷键速查

> macOS 用 `⌘`（Command）与 `⇧`（Shift）；Windows 把 `⌘` 换成 `Ctrl`、`⇧` 换成 `Shift`。  
> 在输入框 / 对话框里输入时，全局快捷键不生效。

| 操作 | 快捷键 |
| --- | --- |
| 新建文档 / 新建图层 | `⌘N` / `⇧⌘N` |
| 打开 / 保存项目 / 另存项目 | `⌘O` / `⌘S` / `⇧⌘S` |
| 导出 PNG | `⇧⌘E` |
| 关闭标签页 | `⌘W` |
| 撤销 / 重做 | `⌘Z` / `⇧⌘Z`（Windows 也支持 `Ctrl+Y`） |
| 全选 / 取消选择 / 反选 | `⌘A` / `⌘D` / `⇧⌘I` |
| 清除选中像素 | `Delete` / `Backspace` |
| 复制图层 | `⌘J` |
| 上移 / 下移图层 | `⌘]` / `⌘[` |
| 适合屏幕 / 100% | `0` / `1`（或 `⌘0` / `⌘1`） |
| 放大 / 缩小 | `+` / `−` |
| 切换 AI 助手 | `Shift+Cmd/Ctrl+A` |
| AI 全屏对话（面板打开时） | `Shift+Cmd/Ctrl+Backslash` |
| 工具 | `V` 移动 · `M` 矩形选框 · `⇧M` 椭圆选框 · `L` 套索 · `C` 裁剪 · `I` 吸管 · `B` 画笔 · `E` 橡皮擦 · `G` 油漆桶 · `T` 文字 · `U` 矩形 · `⇧U` 椭圆 · `H` 抓手 · `Z` 缩放 |
| 画笔 / 橡皮大小 | `[` / `]` |
| 交换前景/背景色 / 恢复默认色 | `X` / `D` |
| 应用裁剪 / 取消 | `Enter` / `Esc` |
| 平移画布 | 按住 `Space` 拖动 |

## 11. 常见问题

**Q：AI 助手显示「Magpie 未连接」怎么办？**  
确认 Magpie 在 `127.0.0.1:3425` 运行，点 banner 的「重试」或「运行设置 → 刷新模型」。没有 Magpie 的话，用豆包 MCP（第 9 节）或手动编辑。

**Q：豆包里看不到 PhotoStudio 工具？**  
先确认豆包有「本地命令 / stdio」连接器入口；检查 exe 绝对路径、参数 `--mcp`、目录完整。若只有远程 URL 连接器，这个豆包版本无法接本地 MCP。

**Q：怎么把红框里的图片换掉？**  
第 8.4 节：打开带红框的截图 → 在 AI 助手点回形针上传新图 → 发「把红框中的图片替换为我上传的这张图片」。

**Q：怎么改截图里已有的文字？**  
1.1.0 有本地 OCR 改字：菜单 **图像 → OCR 改字…**，识别后每行填新文字点「替换」；MCP 用 `photo_detect_text` → `photo_replace_text`。对纯色背景的截图/UI 文字效果最好；复杂背景仍可用**矩形工具**盖住旧字再**文字工具**重打。

**Q：关闭时为什么没有问我保存？**  
当前版本没有关闭前保存确认，也不会自动保存。看标签上的 `*`；请先「保存项目」或「导出」。关闭标签会直接丢弃未保存的改动。

**Q：支持 PSD 吗？**  
1.1.0 支持通过 MCP 导入 / 导出 PSD（`photo_import_psd` / `photo_export_psd`）：RGB 8-bit 普通图层，组会展平，文字转栅格，蒙版 / 样式不往返。PhotoStudio 自己的 `.pstudio` 工程格式（JSON + 图层数据）保存的是可编辑图层。

**Q：为什么 AI 不能直接生成一张新图 / 做 inpainting？**  
PhotoStudio 的 AI 助手是「工具调用型」编辑：它调用图层、调整、文字、形状、选区、红框换图等工具改当前文档，不接图像生成模型。要生成新画面，请用其它工具。

**Q：为什么有些菜单项点了没效果？**  
滤镜库、神经网络滤镜、生成式填充、天空替换、选择并遮住是演示占位；会弹出说明 toast，不会真的执行。**移除背景** 在 1.1.0 已改为本地真实抠图。

**Q：Windows 版为什么会被 SmartScreen 拦？**  
应用未做代码签名；点「更多信息 → 仍要运行」。Windows 版也是 macOS 交叉构建，没有实机验证，遇到问题请反馈截图。

**Q：怎么检查新版本 / 自动更新？**  
菜单 **帮助 → 检查更新…**（macOS 也出现在应用菜单里）。启动约 8 秒后会自动检查一次；发现新版本会弹出更新对话框，显示当前版本、最新版本和更新说明。点「下载更新」后应用会下载并用发布里的 `SHA256SUMS.txt` 校验；校验通过后点「立即安装并重启」。不想装可以点「稍后」或「跳过此版本」（跳过的版本会被记住，直到有更新的版本）。详见第 16 节。

**Q：更新时提示“无法连接更新服务器”或“校验失败”？**  
离线 / GitHub 不可达时只提示，不影响继续修图，稍后重试即可。校验失败说明下载的更新包与 `SHA256SUMS.txt` 不一致，应用会删除它并拒绝安装（不会替换当前版本）；请重新下载，或到 GitHub Releases 手动下载安装包。

**Q：历史记录能保留到下次打开吗？**  
不能。历史是当前会话内的（最多 40 步）；保存项目后再打开会从「打开项目」状态开始。

**Q：能处理多大的图？**  
新建文档宽高上限 8000px；特别大的图打开/导出会变慢。内置 AI 会把画布截图缩到长边 900px 再发模型，但实际编辑仍作用于全分辨率图层。

## 12. 数据与隐私

- 渲染层不发起任何外网请求，不加载外部 CDN、字体或脚本。
- 只有 **AI 助手** 发送消息时，才经 `127.0.0.1:3425` 的 Magpie 网关发送：提示词、文档摘要、画布 JPEG（截图开关开启时）、你上传的附件。
- **自动更新** 由主进程访问 GitHub（`api.github.com` / `github.com`）检查版本、下载更新包和 `SHA256SUMS.txt`；不发送文档或任何编辑内容。可以在更新对话框里选择“跳过此版本”。
- Magpie 是本地网关，但可能路由到云端模型；敏感数据请按你的合规要求处理，或关掉截图 / 不加附件。
- 会话记录、上传的附件、模型选择存在本机浏览器存储（localStorage）里；不会上传到其它地方。
- **MCP 模式**完全本地：无模型调用、无网络；它只会读写你通过工具传入的本地路径。
- 没有遥测、账号、云同步。

## 13. 已知限制

- 不是完整 Photoshop：没有通道、路径、Camera Raw、生成式填充等。PSD 仅支持 RGB 8-bit 普通图层（组展平、文字转栅格、蒙版 / 样式不往返）。
- 本地 OCR 是 Tesseract：清晰 UI 文字好；手写、极小字、旋转、复杂背景弱。原位改字适合纯色背景。
- 主体选择是边界颜色 flood fill（非神经抠图）：干净背景的商品图最好，复杂照片请手动选区 / 橡皮。
- 调整图层作用于其下所有图层（无专属蒙版 / 剪贴）；图层组单层。
- AI 助手不能生成图片，只能调用现有编辑工具；每轮最多 20 次工具调用。
- Windows 版是 macOS 交叉构建，**未在 Windows 实机运行验证**；Windows 下未做代码签名。
- MCP HTTP 为 loopback-only、POST-only（无 SSE GET 流）；同一时间一个工作区。
- 自动更新：开发模式（`npm start`）只下载校验并提示，不会替换应用；发布缺少 `SHA256SUMS.txt` 时拒绝自动安装；只有 DMG 时需手动拖入“应用程序”；Windows 更新助手尚未在 Windows 实机验证。
- 关闭标签页不会提醒保存；没有自动保存。
- macOS 包为 Intel x64；Apple Silicon 需 Rosetta 2。

## 14. 相关文档

- [README.md](<README.md>) — 项目总览与完整验证记录
- [AI_HARNESS.md](<AI_HARNESS.md>) — 内置 AI 助手（OpenAI Agents SDK）的架构
- [MCP.md](<MCP.md>) — MCP server 的协议、52 个工具与验证
- [RECIPES.md](<RECIPES.md>) — 配方 / 批处理 / 场景模板
- [docs/VERIFICATION-1.1.md](<docs/VERIFICATION-1.1.md>) — 1.1.0 验证证据
- [DOUBAO_MCP_GUIDE.md](<DOUBAO_MCP_GUIDE.md>) — 豆包 Agent 的 Windows 分步接入指南
- [app/README.md](<app/README.md>) — 工程细节
- [tests/README.md](<tests/README.md>) — 测试脚本与结果

## 15. 1.1.0 新功能速查

1.1.0 新增 30 个 MCP 工具（共 52 个）、6 个场景模板和若干界面入口。以下按使用场景速查。

### 15.1 可验证编辑（MCP）

`photo_snapshot` 存快照 → 修改 → `photo_inspect` 看像素 / `photo_assert` 断言 / `photo_diff` 比差异；断言失败可 `photo_assert(..., rollback_on_fail:true)` 自动回滚。`photo_get_document_state` 现在每层带 `bbox`，文字层带完整 `text` 与 `text_style`。

### 15.2 调整图层 / 蒙版 / 图层组

- **调整图层**：图像菜单打开任一调整 → 勾选「创建为调整图层（非破坏，可随时修改）」→ 应用。属性面板点「编辑调整…」可改参数；图层面板可以像普通层一样隐藏 / 调不透明度。
- **蒙版**：先用选框 / 套索建立选区 → 图层面板底部的蒙版按钮（圆形图标）→ 从选区创建蒙版；属性面板可「移除蒙版」。
- **图层组**：图层面板底部「新建组」按钮把当前图层放进新组；属性面板的「图层组」下拉可以把其它图层放进来 / 移出；点组标题折叠，点眼睛显示 / 隐藏整组。

### 15.3 本地 OCR 改字 / 隐私打码

- 菜单 **图像 → OCR 改字…**：本地识别 → 每行填新文字 → 点「替换」。
- 菜单 **图像 → 隐私打码（本地 OCR）**：自动找手机号 / 身份证 / 邮箱 / 长数字 → 像素化到「隐私打码」新图层。
- 全程离线，图片不出本机。MCP 对应 `photo_detect_text` / `photo_replace_text` / `photo_redact_sensitive`。

### 15.4 抠图 / 换背景

- 快速操作条 **移除背景**：本地边界颜色抠图 → 背景变透明（再导出 PNG）。
- 换底色 / 换背景图：MCP `photo_replace_background`（color 或 image_path）。
- MCP 先 `photo_select_subject` 可得到主体选区与 bbox。

### 15.5 PSD / 配方 / 批处理

- PSD：MCP `photo_import_psd` / `photo_export_psd`（RGB 8-bit 普通图层）。
- 菜单 **文件 → 场景模板与批处理…** 列出 6 个场景模板，可一键应用到当前文档。
- 批处理 CLI：

```bash
PhotoStudio --batch app/recipes/ecommerce-multi-size.json --in 输入目录 --out 输出目录
```

- 配方格式、变量、模板与 MCP 用法见 [RECIPES.md](<RECIPES.md>)。

### 15.6 接入 MCP 更简单

- 右上角 **接入 MCP** → 豆包 / Claude Desktop / Cursor / Codex / HTTP 五个标签 → 复制命令 / 配置。
- 只接受 URL 的客户端：`PhotoStudio --mcp-http --mcp-port 3845` → `http://127.0.0.1:3845/mcp`（仅本机 loopback）。

## 16. 软件更新（自动更新）

PhotoStudio 打包版可以直接检查并安装 GitHub Releases 上的新版本，不需要重新下载整包手动覆盖。

### 16.1 什么时候检查

- **自动**：正常启动约 8 秒后检查一次。发现新版本会弹出「软件更新」对话框；如果正在看其它对话框，会先用 toast 提醒，可从“帮助 → 检查更新…”打开。
- **手动**：菜单 **帮助 → 检查更新…**（macOS 应用菜单里也有同名项）。
- 检查只查询 GitHub Releases，不会上传你的文档、图片或编辑记录。

### 16.2 更新对话框

| 区域 / 按钮 | 说明 |
| --- | --- |
| 当前版本 / 最新版本 | 当前应用版本与 Release 里最新的 `tag_name`（按 semver 比较） |
| 更新说明 | 该 Release 的正文（纯文本显示） |
| 下载更新 | 下载到系统临时目录，显示进度条与已下载 / 总大小 |
| 立即安装并重启 | 下载并校验通过后出现：退出应用 → 替换应用 → 自动重新启动 |
| 跳过此版本 | 记住这个版本号；之后自动检查不再提醒，直到出现更新的版本（手动检查仍会显示） |
| 稍后 | 关闭对话框，不改变任何状态 |
| 打开发布页 | 在系统浏览器打开该 Release 页面 |

### 16.3 安全校验与安装

1. 更新器先读取该 Release 里的 `SHA256SUMS.txt`，找到对应安装包的 SHA-256。
2. 下载完成后计算本地文件的 SHA-256 并比对。**不一致会删除下载文件并拒绝安装**，界面显示“更新包校验失败（SHA256 不匹配），已拒绝安装。”。
3. 校验通过后：
   - **macOS**：把 `PhotoStudio.app` 解压到临时暂存目录，生成一个退出后运行的 helper：等当前进程退出 → 备份并替换 `/Applications` 下的 `.app` → 重新打开；失败会自动回滚备份。
   - **Windows**：生成 PowerShell helper：等进程退出 → `Expand-Archive` 解压 → 替换 `PhotoStudio.exe` 所在目录 → 重新启动。
4. **开发模式**（`npm start`，未打包）：可以下载并校验，但点“立即安装并重启”只提示“当前为开发模式，不会自动替换应用”，不会退出或修改任何文件。开发模式请用 `git pull` 或手动安装更新包。

### 16.4 选包规则

- macOS Intel（x64）：优先 `PhotoStudio-<版本>-mac-x64.zip`（可自动安装）；只有 `.dmg` 时允许下载，但需要手动拖入“应用程序”。
- Windows x64：`PhotoStudio-<版本>-win-x64.zip`。
- 其它平台 / 架构或发布缺少对应资产时，会提示“当前平台没有可用的更新包”，不影响应用使用。

### 16.5 常见情况

| 提示 | 原因 / 处理 |
| --- | --- |
| 已是最新版本 | 当前版本不低于最新 Release，无需操作 |
| 无法连接更新服务器 | 离线或 GitHub 不可达；其它功能不受影响，稍后重试 |
| 发布缺少 SHA256SUMS.txt | 该 Release 未附带校验文件，出于安全不提供自动安装；请到 Release 页手动下载 |
| 更新包校验失败 | 下载内容与校验值不一致，已删除并拒绝安装；重新下载或手动安装 |
| 当前为开发模式 | 未打包运行，不替换应用 |

---

*PhotoStudio 1.1.0 · 2026-12-24*
