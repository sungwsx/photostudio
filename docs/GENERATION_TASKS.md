# 本地生成式编辑与多模型并排（P1 · t3cm54）

2026-12-28 · `app/generation-tasks.js` + MCP 工具 `photo_edit_generate` / `photo_generate_candidates`（在 `app/generation-bridge.js` 之上）

## 做什么

在已有生成桥接（ComfyUI / Ollama / LM Studio / OpenAI 兼容端点）之上补上**任务化编辑**与**多模型并排候选**：

1. **任务化编辑** `photo_edit_generate`：`edit`（图生图）/ `inpaint`（局部重绘）/ `remove_object`（去物）/ `outpaint`（扩图）/ `upscale`（超分）。
   - 自动把当前文档 PNG 作为图生图输入；`inpaint` / `remove_object` 需要 `bbox`（文档像素），任务前缀 + bbox 坐标写入最终 prompt；
   - `outpaint` 默认按 25%/边扩展目标尺寸，`upscale` 默认 2×；
   - 结果**只作为新候选图层导入**（不覆盖原始像素），返回 `candidate_id` / `layer_id` / `diff`（与当前文档的逐像素差异）。
2. **多模型并排** `photo_generate_candidates`：同一 prompt 发给 2–6 个 targets（不同模型/provider），每个结果导入为候选图层，返回 `results[]` 与 `comparison[]`（每个候选的 `changed_pixels` / `changed_fraction` / `bbox` / `size_changed`）；再用 `photo_list_candidates` / `photo_compare_candidates` / `photo_select_candidate` 选优。
3. **失败隔离**：某个 target 失败（HTTP 500 / 连接失败 / 无图片）不会丢掉其他 target 的结果；`ok` 表示至少一个成功。

## 工具参数（摘要）

### `photo_edit_generate`

| 参数 | 说明 |
| --- | --- |
| `task` | `edit`（默认）/ `inpaint` / `remove_object` / `outpaint` / `upscale` |
| `prompt` | 用户指令（inpaint/upscale 等可留空用默认提示） |
| `bbox` | `{x,y,w,h}` 文档像素；`inpaint` / `remove_object` 必填 |
| `provider` / `model` / `base_url` / `api_key` / `headers` / `workflow` | 生成后端（同 `photo_probe_generation` / `photo_generate_layer`） |
| `width` / `height` / `steps` / `seed` | 可选；缺省按任务计算（outpaint 扩边、upscale 放大） |
| `scale` / `pad` | upscale 倍率（默认 2）、outpaint 每边扩边比例（默认 0.25） |
| `allow_network` | 远程端点必须显式 `true`；loopback 本地端点默认允许 |

返回：`ok`、`task`、`plan`（最终 prompt/尺寸/bbox）、`candidate_id`、`layer_id`、`output_path`、`diff`、`safety`（数据路径/许可证提示）。

### `photo_generate_candidates`

| 参数 | 说明 |
| --- | --- |
| `targets` | 2–6 个 `{ provider, model, base_url?, workflow?, name? }` |
| `provider` + `models[]` | 简写：同一 provider 下多个模型 |
| `prompt` / `width` / `height` / `steps` / `seed` | 同一请求参数发给所有 target |
| `with_document` | 默认把当前文档作为图生图输入（`true`） |
| `allow_network` | 远程端点必须显式 `true` |

返回：`ok`、`total` / `succeeded` / `failed`、`results[]`（每项 `candidate_id` / `layer_id` / `artifact.sha256` / `diff` / `duration_ms` / `error`）、`comparison[]`。

## 示例

```text
photo_open_image { path: "~/Pictures/photo.jpg" }
photo_probe_generation { provider: "ollama" }
photo_generate_candidates {
  targets: [
    { provider: "ollama", model: "qwen-image" },
    { provider: "openai-compatible", model: "flux-kontext", base_url: "http://127.0.0.1:1234/v1" }
  ],
  prompt: "换成黄昏光线，保留人物与构图"
}
photo_list_candidates {}
photo_select_candidate { candidate_id: "..." }
photo_edit_generate { task: "remove_object", prompt: "去掉右上角水印", bbox: { x: 900, y: 20, w: 220, h: 90 }, provider: "ollama", model: "qwen-image" }
```

## 说明与限制

- 生成后端由用户显式配置；PhotoStudio 不自带模型运行时（见 `app/generation-bridge.js`）。
- 远程端点（非 loopback）默认阻止，需 `allow_network:true`；API key 不会回显。
- 生成结果按 `fit` 适配当前文档尺寸导入为新候选图层；`outpaint`/`upscale` 的目标尺寸在 `plan` 中给出，如需改变文档画布请随后调用 `photo_resize_document`。
- 模型许可证与商业使用限制由用户核对。
- 测试：`tests/test-generation-tasks.mjs`（28 / 28，纯 Node + 本地 mock 端点）与 `tests/e2e_mcp_generation_tasks.mjs`（20 / 20，真实 Electron `--mcp` + mock 生成服务）。
