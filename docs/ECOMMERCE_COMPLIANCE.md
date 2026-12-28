# 电商主图合规检查器（P0 · trbb0h）

2026-12-28 · `app/compliance.js` + MCP 工具 `photo_check_ecommerce_compliance` / `photo_fix_ecommerce_compliance`

## 做什么

本地、离线检查一张商品主图是否符合常见电商平台主图规则，并给出一键修复：

1. **最小边**：≥ 800px（generic/taobao/jd）、≥ 1600px（amazon）。
2. **主图比例**：1:1 方图（容差 0.02）。
3. **白底**：边界像素 ≥ 85%（amazon 90%）为近白（默认阈值 RGB ≥ 250，amazon 252）；返回边界平均色。
4. **主体占比**：主体 bbox 最长边占画面 55%–98%（taobao/jd 60%–98%，amazon 85%–98%）。
5. **主体居中**：中心偏移 ≤ 10%。
6. **无透明背景**：透明像素 ≤ 1%。
7. **无水印 / 促销文字**：本地 OCR 文本命中关键词（水印/店铺/微信/加v/淘宝/天猫/京东/拼多多/旺旺/二维码/促销/限时/特价/包邮/热卖/爆款/旗舰店/正品/联系方式/电话/优惠/满减/领券/秒杀…）或模式（手机号 / URL / 微信号）；可加 `forbid_text`。
8. 可选：**文件大小**（默认 3MB，amazon 10MB）、**格式**（JPG/PNG/WebP）。

返回：`ok`、`checks[]`（每项含 `id / ok / detail / hint`）、`metrics{}`（边界白色占比、平均边界色、bbox、主体占比、居中偏移、透明占比）、`suggestions[]`、`preset`、`width/height`、`document`。

## MCP 工具

### `photo_check_ecommerce_compliance`

| 参数 | 说明 |
| --- | --- |
| `preset` | `generic`（默认）/ `taobao` / `jd` / `amazon` |
| `ocr` | 是否运行本地 OCR 查水印/促销文字（默认 true） |
| `min_edge` / `white_threshold` / `border_fraction` / `min_subject_ratio` / `max_subject_ratio` / `max_bytes` | 覆盖预设阈值 |
| `forbid_text` | 额外禁用词数组 |
| `bytes` / `format` | 可选：文件大小与格式检查 |

### `photo_fix_ecommerce_compliance`

一键修复：① 白底/透明不合格时先 `photo_remove_background`（保留主体、背景透明）；② 把当前文档按 **contain + 4% 边距** 合成到 `size×size` 纯白方图（默认 `size` = 预设 `targetSize`：generic 1000 / taobao·jd 800 / amazon 1600）；③ 以新文档打开结果并复检。返回 `before` / `after` 报告、`actions[]`、`output_path`（临时 PNG 路径）与新文档状态。

## 示例流程

```text
photo_open_image { path: "~/Pictures/product.jpg" }
photo_check_ecommerce_compliance { preset: "taobao" }
  → ok=false, failed=["white_background","min_edge"], suggestions=[...]
photo_fix_ecommerce_compliance { preset: "taobao" }
  → ok=true, fixed=true, before/after, output_path, actions=["photo_remove_background → 透明背景（随后合成到白底）","白底方图合成 800×800（4% 边距）"]
photo_export_image { path: "~/Pictures/product-fixed.png" }
```

## 预设

| preset | 最小边 | 目标尺寸 | 白底阈值 | 边界白占比 | 主体占比 | 最大文件 |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| generic | 800 | 1000 | 250 | 0.85 | 55%–98% | 3MB |
| taobao | 800 | 800 | 250 | 0.85 | 60%–98% | 3MB |
| jd | 800 | 800 | 250 | 0.85 | 60%–98% | 3MB |
| amazon | 1600 | 1600 | 252 | 0.90 | 85%–98% | 10MB |

所有阈值可用参数覆盖；规则为常见平台要求的工程近似，最终以平台最新规则为准。

## 测试

- `tests/test-compliance.mjs`（30 / 30，纯 Node：白底/占比/居中/最小边/比例/透明/OCR 关键词与模式/预设覆盖/白底方图合成）。
- `tests/e2e_mcp_compliance.mjs`（17 / 17，真实 Electron `--mcp`：工具列表、合格图通过、不合格图失败+建议、一键修复→复检通过、预设与阈值覆盖）。
