# 轻量目录 / 最近文件（P2 · todyvp）

2026-12-28 · `app/catalog.js` + MCP `photo_scan_catalog` / `photo_recent_files`

## P2 现状盘点（哪些已在主线、哪些由本文档补齐）

P2「桥接与生态」在 commit `5707926` 已交付大部分：

| 项目 | 状态 | 位置 |
| --- | --- | --- |
| RAW 桥接（RawTherapee / dcraw 等 CLI） | 已交付 | `app/raw-bridge.js`、`photo_probe_raw_tools` / `photo_import_raw` |
| PSD 保真度（组/文字/蒙版/混合模式等，134 项测试） | 已交付 | `app/psd.js`、`photo_import_psd` / `photo_export_psd`、`tests/test-psd.mjs` |
| XMP / IPTC 读写与剥离 | 已交付 | `app/metadata.js`、`photo_read_metadata` / `photo_write_metadata` / `photo_strip_metadata` / `photo_export_metadata_manifest` |
| 英文文档 | 已交付 | `README.en.md`、`docs/ENGLISH.md` |
| 社区模板 / 配方仓库 | 已交付 | `docs/COMMUNITY_TEMPLATES.md`、`app/recipes/community-*.json`（11 个）+ `photo_list_templates` |
| 批量队列 | 已交付 | `photo_task_list` / `photo_task_status` / `photo_task_pause` / `photo_task_resume` / `photo_task_retry` / `photo_task_cancel` |
| **轻量目录 / 最近文件** | **本次补齐** | `app/catalog.js`、`photo_scan_catalog` / `photo_recent_files` |

## 轻量目录 `photo_scan_catalog`

- 扫描目录（默认非递归；`recursive:true` 最多 2 层；`limit` 默认 500，最大 5000；`truncated` 标记截断）。
- 过滤：PNG/JPG/JPEG/WebP/GIF/BMP；`include_raw:true` 加入 DNG/CR2/CR3/ARW/NEF/RW2/RAF 等；`include_other:true` 加入 PSD/PSB/`.pstudio`；隐藏文件与非图片计入 `skipped`。
- 每项：`name / path / ext / kind(image|raw|other) / size / mtime / width / height / format`。
  - 尺寸解析：PNG（IHDR）、JPEG（SOF0–SOF3 等）、GIF、BMP、WebP（VP8X/VP8/VP8L）、PSD（8BPS 头）；RAW 不做解码（`width:null`）。
- 只读：不写缩略图、不改文件。

## 最近文件 `photo_recent_files`

- 存储：`<userData>/recent-files.json`（MCP 进程内为 Electron `app.getPath('userData')`），原子写入；损坏文件容错为空列表。
- 行为：最新在前、按绝对路径去重、最多 50 条；`photo_open_image` 打开图片或 `.pstudio` 自动记录。
- 操作：`action: "list"`（默认，可带 `limit`）/ `"add"`（`path`）/ `"remove"`（`path`）/ `"clear"`。
- 条目：`{ path, name, size, exists, opened_at }`。

## 示例

```text
photo_scan_catalog { dir: "~/Pictures/products", recursive: true, limit: 100 }
  → { ok: true, count: 42, truncated: false, total_bytes: 123456789,
      items: [{ name: "a.png", path: "...", kind: "image", width: 1080, height: 1080, size: 204800, mtime: "..." }] }
photo_recent_files {}
  → { ok: true, action: "list", count: 3, items: [{ path: "...", name: "a.png", exists: true, opened_at: "..." }] }
photo_recent_files { action: "clear" }
```

## 测试

- `tests/test-catalog.mjs`（27 / 27，纯 Node：PNG/JPEG/GIF/BMP/WebP/PSD 尺寸解析、扫描过滤/排序/limit/递归/RAW/PSD、RecentStore 去重/上限/持久化/损坏容错/remove/clear）。
- `tests/e2e_mcp_catalog.mjs`（19 / 19，真实 Electron `--mcp`：工具列表、目录扫描（递归/RAW/limit/缺目录）、`photo_open_image` 自动记录最近文件、add/remove/clear/limit）。
