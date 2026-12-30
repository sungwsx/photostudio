# 配方与批处理（Recipes & batch）

PhotoStudio 1.1.0 的 `.psrecipe` / `.json` 配方把一串编辑步骤保存下来，可以：

- 用 MCP `photo_apply_recipe` 应用到当前文档；
- 用 MCP `photo_batch_apply` 或命令行 **批处理** 应用到整个目录；
- 作为“场景模板”在应用里 **场景模板与批处理…** 中一键应用。

全部在本机执行，不联网。

## 配方长什么样

```json
{
  "name": "我的水印",
  "description": "右上角半透明水印",
  "vars": { "text": "© PhotoStudio" },
  "steps": [
    { "tool": "photo_add_text", "args": { "text": "{{text}}", "align": "right", "x": "{{doc_width}}", "y": 20, "font_size": 30, "color": "#ffffff" } },
    { "tool": "photo_set_layer_properties", "args": { "layer_id": "{{last_layer_id}}", "opacity": 38 } }
  ],
  "outputs": [ { "suffix": "_1080", "width": 1080, "height": 1080, "fit": "cover" } ]
}
```

- `steps[]`：按顺序执行的工具调用。`tool` 写 `photo_add_text` 或 `add_text` 都可以；`args` 就是 MCP 工具的参数。
- `outputs[]`（可选）：批处理时为每个尺寸各导出一次（先执行 steps，再 `photo_resize_document`，再 `photo_export_image`）。
  `fit` 为 `cover` / `contain` / `stretch`。没有 `outputs` 时每个输入只导出一次。
- `vars`：自定义变量。内置变量：`{{stem}}`（输入文件名不含扩展名）、`{{filename}}`、`{{index}}`、`{{output_index}}`、`{{suffix}}`（来自 outputs）、`{{doc_width}}` / `{{doc_height}}`、`{{last_layer_id}}`（上一个返回 layer_id 的步骤）。

## 断言与报告（配方 2.0 字段）

配方可加以下可选字段（`photo_apply_recipe`、`photo_batch_apply` 与 `--batch` 都支持）：

```json
{
  "name": "verified-resize",
  "steps": [ { "tool": "photo_resize_document", "args": { "width": 1080, "height": 1080, "fit": "cover" } } ],
  "outputs": [ { "suffix": "" } ],
  "assertions": [ { "type": "size", "width": 1080, "height": 1080 } ],
  "on_fail": "rollback",
  "report": true
}
```

- `assertions[]`（也接受别名 `assert`，数组或单个对象）：执行完 steps（批量时在按 outputs 缩放之后）运行 `photo_assert` 检查；`type` 与参数同 `photo_assert`（`size` / `pixel` / `region_color` / `no_red_boxes` / `layer_exists` / `layer_count` / `text_contains` / `history_contains`），也可写通用断言（`equals` / `exists` / `contains` / `min` / `max` / `regex` 等，用 `path` 读取 `steps.N.ok`、`outputs` 等上下文）。支持 `{{var}}` 变量替换。
- `on_fail`：`rollback`（默认；步骤或断言失败自动 `photo_restore_snapshot` 回滚到执行前）/ `stop`（保留已执行步骤）/ `continue`。步骤级也可写 `on_fail`。
- `report`：默认开启；批量处理在输出目录生成 `batch-report.json` + `batch-report.html`（逐项输入 / 输出 / 状态 / 尺寸 / 修改前后素材）与 `batch-report-assets/`；`report: false` 关闭。已结束的批量任务可用 `photo_batch_report { task_id, directory }` 把报告另写到指定目录。
- 每次 `photo_apply_recipe` 返回 `assertions`（逐条断言结果）、`report`（`photo_edit_report` 生成的修改证据包）与 `rolled_back`；证据包可用 `photo_export_report` 导出 `report.json` / 自包含 `report.html` / `before.png` / `after.png` / `diff.png`。

## 命令行批处理

```bash
# macOS 打包版
./PhotoStudio.app/Contents/MacOS/PhotoStudio \
  --batch app/recipes/ecommerce-multi-size.json \
  --in ~/Pictures/products --out ~/Pictures/products-out

# Windows 解压版
PhotoStudio.exe --batch app\recipes\ecommerce-multi-size.json ^
  --in C:\Pictures\products --out C:\Pictures\products-out

# 源码目录
cd app && npm start -- --batch recipes/watermark.json --in ~/Pictures/in --out ~/Pictures/out
```

可选参数：`--format png|jpeg`（默认 png）、`--name-template "{{stem}}{{suffix}}"`（默认）。结束时 stdout 打印一行
`PHOTOSTUDIO_BATCH {"ok":true,"total":6,"succeeded":6,...}`，退出码 0/1。

输入只扫描目录顶层的 PNG/JPG/JPEG/WebP/GIF/BMP，按文件名排序。每个输出会重新打开原图，所以多个 `outputs` 之间互不影响。

## 18 个场景模板（6 个内置 + 11 个社区 + 智能改字）

| template_id | 名称 | 做什么 |
| --- | --- | --- |
| `ecommerce-multi-size` | 电商主图 · 三平台尺寸 | 一张图批量输出 1080×1080、800×800、1200×628（cover） |
| `wechat-cover` | 公众号封面 · 900×383 | 2.35:1 头图 + 顶部标题（`vars.title`） |
| `watermark` | 批量水印 | 右上角半透明文字水印（`vars.text`） |
| `id-photo-bg` | 证件照换底 | 本地主体抠图 → 纯色底（`vars.bg`）→ 一寸 295×413 / 二寸 413×579 |
| `privacy-redact` | 截图隐私打码 | 本地 OCR 找手机号 / 身份证 / 邮箱 / 长数字并像素化 |
| `screenshot-title-bar` | 截图标题栏 | 顶部深色标题栏 + 标题文字（`vars.title`） |

其余 11 个社区模板（`community-*`：截图改数字、电商白底 / 主图、证件照、隐私打码、社交卡片、扫描件清理、水印、播客封面、海报标题条等）见 [docs/COMMUNITY_TEMPLATES.md](docs/COMMUNITY_TEMPLATES.md)。

在应用里打开 **文件 → 场景模板与批处理…**，可以看说明并把“编辑步骤”应用到当前文档；多尺寸输出用批处理。应用内执行会先校验配方，按需审批、保存修改前快照，失败时回滚并生成运行回执；不会直接循环执行未校验步骤。

`smart-replace-text` 示例（批量改展板 / 海报上的同一行字）：

```json
{ "template_id": "smart-replace-text", "vars": { "match": "6000", "text": "东风汽车感恩7700万用户相伴暨全新岚图梦想家上市发布会" } }
```

步骤为 `photo_replace_text { match: "{{match}}", text: "{{text}}", auto_style: true, keep_layout: true, verify: true }`：`match` 是 OCR 行里的旧文字片段，`text` 是新文字；找不到旧文字或校验失败会返回 `ok:false`（单张失败不影响批处理其它图片）。

## MCP 用法

```json
// photo_apply_recipe：对当前文档执行配方
{ "template_id": "screenshot-title-bar", "vars": { "title": "操作步骤" } }

// 或直接传 recipe 对象
{ "recipe": { "steps": [ { "tool": "photo_add_text", "args": { "text": "Hello" } } ] } }

// photo_batch_apply：对整个目录执行
{
  "template_id": "ecommerce-multi-size",
  "input_dir": "/Users/me/Pictures/products",
  "output_dir": "/Users/me/Pictures/products-out",
  "format": "png",
  "name_template": "{{stem}}{{suffix}}"
}
```

`photo_list_templates` 返回模板 id、名称、描述、步骤数和 outputs。  
`photo_batch_apply` 返回逐条 `{input, output, ok, width, height, bytes}` 的 results 与 succeeded/failed 计数。

## 自己写配方

1. 先在应用里手动做一遍，或参考上面的步骤格式；
2. 每个步骤的 `args` 字段就是 `MCP.md` 里对应工具的 inputSchema；
3. 用 `photo_apply_recipe` 在单张图上试，再 `photo_batch_apply`；
4. 需要 `layer_id` 时用 `{{last_layer_id}}`（上一个步骤返回的 layer_id）。

注意：`outputs` 的 resize 是 **最后一步**；如果模板要“先裁成目标尺寸再加文字”，请把文字写在 steps 里
（用 `{{doc_width}}` / `{{doc_height}}` 定位），或者先用单张图跑一遍再保存配方。
