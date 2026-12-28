# 标注驱动 2.0 与隐私体检（P1 · ta1z9l）

2026-12-28 · `app/annotation-v2.js` + `app/privacy-audit.js` + MCP `photo_detect_annotations` / `photo_apply_annotations` / `photo_privacy_audit` / `photo_privacy_redact`

## 1. 标注驱动 2.0（多色框 / 编号 / 标记 → 批量处理）

在原有「红框换图」（`photo_replace_red_boxes_with_image`）基础上升级为**多色标注 + 按标注选择动作**：

- **检测** `photo_detect_annotations`：扫描当前文档的彩色标注，支持 **红 / 橙 / 黄 / 绿 / 蓝 / 紫** 六色：
  - `kind: "box"`：矩形框，返回 `bbox` 与框内区域 `inner`（按边框厚度内缩，保证只改框内内容）；
  - `kind: "mark"`：非矩形标记（箭头 / 涂鸦 / 实心色块），返回 `bbox`；
  - `number`：框左上角附近的 OCR 数字行（1–99）自动关联编号（`ocr:false` 时为 `null`）；
  - 结果按 上→下、左→右 排序，带 `id`（a1、a2…）与 `color_name`。
- **应用** `photo_apply_annotations`：`actions` 可以是单个对象或数组，每条：
  - 选择器 `by`：`all`（默认）/ `color`（英文或中文颜色名）/ `number` / `index`（1 起）/ `kind`；
  - 动作 `action`：
    - `replace` + `image_path`：把框内区域替换为本地图片（`fit` cover/contain/stretch）；
    - `redact`：把框内区域像素化打码（`block_size`、`padding` 可调）；
    - `fill` + `fill` 颜色：用纯色覆盖框内区域（默认 `#ffffff`）；
    - `skip`：跳过。
  - 同一标注只执行第一个匹配的 action；`mark` 不支持 `replace`（会进入 `skipped` 并说明原因）。

示例：

```text
photo_open_image { path: "~/Pictures/poster.png" }
photo_detect_annotations { ocr: true }
  → [{ id: "a1", color: "red", kind: "box", inner: {x,y,w,h}, number: 1 },
     { id: "a2", color: "green", kind: "box", inner: {x,y,w,h}, number: 2 }]
photo_apply_annotations {
  actions: [
    { by: "number", value: 1, action: "replace", image_path: "/abs/new-photo.png", fit: "cover" },
    { by: "color", value: "green", action: "redact" }
  ]
}
```

## 2. 隐私体检（风险清单 + 一键脱敏 + 报告）

- **体检** `photo_privacy_audit`（本地离线）：
  - **OCR 文字风险**：身份证号、手机号、邮箱、银行卡/长数字、敏感词（身份证/住址/账号/密码/工资/合同/内部/机密/客户名单/报价/病历…）、水印/促销文字；
  - **元数据风险**（XMP sidecar 或内嵌）：地点/城市/国家、作者、版权、拍摄时间、来源、说明、传输参考号，以及 title/description/keywords 中的敏感词；存在可携带元数据时给出 `embedded_metadata` 提示；
  - 输出：`risks[]`（id / category / type / label / severity / value / hint）、`counts{high,medium,low}`、`score`（0–100：high −20 / medium −8 / low −3）、`level`（safe ≥90 / review ≥70 / risky）、`suggestions[]`；
  - 可写自包含 HTML 报告：`report_path`（返回中不内联 HTML）。
- **一键脱敏** `photo_privacy_redact`：
  1. 对当前文档执行 `photo_redact_sensitive { all: true }`（OCR 敏感文字全部打码）；
  2. 对源文件执行 `photo_strip_metadata` → 输出新文件（默认 `<name>-privacy.<ext>`，不覆盖原图）；
  3. 复检：重新 OCR + 读取剥离后的元数据 → 返回 `before` / `after` 报告、`actions[]`、`redacted`、`stripped`、`output_path`，可写 `report_path`。

示例：

```text
photo_privacy_audit { path: "~/Pictures/photo.jpg" }
  → score 64, risks: gps_location(high) / author(medium) / metadata_description(medium)
photo_privacy_redact { path: "~/Pictures/photo.jpg", output: "~/Pictures/photo-privacy.jpg", report_path: "~/Desktop/privacy-report.html" }
  → ok: true, before.score 64 → after.score 100, output_path, report_path
```

## 说明与限制

- 标注检测基于颜色/连通域/矩形周长比例与框内填充率：适合人工画的纯色标注框；照片中天然出现的大面积高饱和色块可能被误检为 `mark`（可用 `index` / `number` / `color` 精确选择，或 `skip`）。
- 隐私体检的「人脸 / 证件 / 车牌 / 二维码」**未做视觉模型检测**：证件号/手机号/地址等依赖 OCR 文字命中；元数据覆盖 XMP（地点/作者/时间/来源等）。纯图像中的人脸、车牌、二维码不会自动识别（可由外部检测结果以 `ocr`/`metadata` 或人工 bbox 方式处理）。
- 元数据剥离支持 JPEG 与 PNG；sidecar `.xmp` 不删除（`photo_strip_metadata` 只处理输出图片字节）。
- 全程本地、无网络；报告 HTML 自包含、无外链。

## 测试

- `tests/test-annotation-v2.mjs`（24 / 24，纯 Node：颜色分类、框/标记识别、inner、OCR 编号、动作计划与校验）。
- `tests/test-privacy-audit.mjs`（28 / 28，纯 Node：OCR 模式、敏感词/水印、元数据规则、评分、HTML 转义）。
- `tests/e2e_mcp_annotations_privacy.mjs`（24 / 24，真实 Electron `--mcp`：检测红/绿框 → 换图/打码 → 元数据体检 → 一键脱敏 → 复检通过）。
