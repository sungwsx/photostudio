# PhotoStudio

A local, offline, Photoshop-2026-style image editor for **macOS and Windows**, built with **Electron 45** and plain **HTML / CSS / JavaScript** (no frameworks, no bundler, no CDN). Everything runs locally; the main process only connects to the optional local Magpie gateway for **Agent** (section 8) and to GitHub Releases for the packaged updater.

The window UI is **Simplified Chinese** (`<html lang="zh-CN">`): menus, tool options, dialogs, toasts, status hints, the Agent panel, approval dialog, tool summaries, the native macOS menu and file dialogs are all localized. Protocol ids, `data-testid`s, model ids and filenames stay unchanged.

The app opens on a ready-to-edit demo document — a 1600 × 1000 nebula with a **背景** image layer and an editable **辉光** effect layer (滤色, 72%) — so the window is never blank.

> **1.2.0 — AI best-photo picker**: `best-photo.js` scores 2–30 photos of a burst (sharpness, exposure, contrast, colour, composition, noise + dHash near-duplicate grouping), the **选最佳** dialog (`dialog-best-photo`) shows ranked cards with reasons, optional AI re-ranking through Magpie (`ai:rank-photos`), keep / open / save-copy actions (`photos:save-copies`), and the new MCP tool `photo_pick_best`.
>
> **v1.4.0 — P0/P1/P2 platform**: `js/platform.js` (evidence bundles, permissions, tool discovery, observable batch tasks), `runtime-state.js` (shared task / permission state between the window and MCP), `js/feature-enhancements.js` (candidate / comment / privacy / task / permission workbench), `selection-v2.js` + `learning-loop.js` (selection 2.0 and learn → assess → fix), `workflow-pack.js` (recipe 2.0 / skill packs), and RAW / XMP / generation bridges. The current tree exposes **102 MCP tools**, **51 in-app AI tools** and **18 scene templates** (6 built-in + 11 community + smart text replacement).
>
> **v1.5.0 — selection 2.0 + learn → assess → fix deep-dive**: `selection-v2.js` now parses JPEG EXIF, supplies explicitly non-biometric offline per-face hints and protects HDR / bracket / panorama groups by `sequenceId`; best-photo cards link issues to tutorials and offer safe one-click repair with before / after evidence and delivery export. `tutorials.js` + `feature-tutorials.js` render nine local SVG examples, executable assertions and “try this” documents; `quick-fix.js` runs repairs on flattened copies while keeping motion blur, closed eyes, composition, noise, privacy and severe clipping manual.
>
> **v1.6.0 — autosave and recovery**: `autosave.js` atomically stores dirty documents under `userData/autosave/session.json` (up to 20 documents, 256 MB, 7-day TTL), validates every project and rejects symlink targets. The renderer restores the session on the next launch, guards dirty-tab close with Save / Discard / Cancel, and the main process asks “Stage and quit” before exiting with unsaved work. Undo history is intentionally not restored.
>
> **v1.6.0 — `.cube` LUTs**: import 1D / 3D `.cube` LUTs into a local library (`userData/luts`, max 64 LUTs / 16 MB each / 128 MB total, symlinks refused, atomic writes), LUT tab + thumbnails + live preview + filter adjustment layers + remove; library lists are metadata-only with on-demand `luts:read` / `luts:read-sync`; `apply_filter` / `photo_apply_filter` accept imported LUTs and `lut_path` (a failing call rolls back a newly imported LUT); tool counts unchanged (102 / 51 / 18).
>
> **1.2.0 — filter gallery**: 25 offline filters (`filters.js` + `js/feature-filters.js`), the 滤镜库 dialog, non-destructive filter adjustment layers and `list_filters` / `apply_filter` (`photo_list_filters` / `photo_apply_filter`); at release: 55 MCP tools / 39 in-app tools.
>
> **1.3.1 — proxy-aware updater**: `updater.js` now uses an Electron `net.request` adapter in the main process, validates every redirect hop, retries transient API/checksum/asset failures, streams progress and maps TLS/proxy errors to actionable Chinese guidance. Automatic checks download installable updates in the background and only ask to restart after `SHA256SUMS.txt` verification. v1.3.0 and earlier need one manual v1.3.1 install when their old TLS path is affected.
>
> **1.3.0 — workspace styles + tutorials + thinking depth**: `js/feature-workspace.js` adds a persisted Minimal / Full switch. Minimal keeps the canvas and AI conversation dock, with a short onboarding guide, natural-language starters, offline quick adjustments and a tutorial entry; Full keeps the complete editor. `tutorials.js` + `js/feature-tutorials.js` provide nine original offline Chinese photography lessons with exercises, checklists and authoritative source references, all inside the app with no external navigation. Run settings also expose per-model thinking depth (`reasoning_effort`) from the levels declared by Magpie.
>
> **1.1.0 (2026-12-24)**: 30 new MCP tools (52 total; 37 in-app tools), verified editing (snapshot / inspect / assert / diff), adjustment layers, masks, groups, local OCR, local subject selection, PSD import/export, recipes + batch CLI and loopback HTTP MCP. This file's deep-dive sections describe the 1.0 tool set; see [../CHANGELOG.md](../CHANGELOG.md), [../MCP.md](../MCP.md) and [../RECIPES.md](../RECIPES.md) for the full 1.1 surface.

![PhotoStudio at 1440×900](../review/photoStudio_1440x900.png)

---

## 1. Requirements

- macOS 13 or newer (Intel x64; the bundled runtime is Electron 45.8.2 darwin-x64) or Windows 10/11 x64 (see the GitHub Releases page for the Windows zip)
- Node.js 22.12+ and npm (verified with Node 24)
- No global tools needed. Packaging uses `codesign` and `PlistBuddy`, which ship with macOS.

## 2. Install and run

```bash
cd app
npm install
npm start          # opens PhotoStudio as a normal desktop window (target 1440×900, clamped to the display work area)
```

On a 1440×900 display the normal window is centered inside the work area: 1440×818 outer → 1440×790 content (the in-window menu bar stays visible below the macOS menu bar). `--screenshot` and `--selftest` deliberately keep the requested 1440×900 content size so the reference captures are unaffected. The packaged `.app` uses the same work-area clamp when double-clicked.

**Electron binary download.** Electron 45 downloads its binary lazily. If GitHub times out on your network, use the npmmirror mirror (this is what was used on the build machine):

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
# If node_modules/electron/dist is still missing afterwards:
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js
```

**`ELECTRON_RUN_AS_NODE=1`.** Some shells export this variable globally, which makes the Electron binary start as plain Node. PhotoStudio handles it in two places:

- `postinstall` (`scripts/patch-electron-env.js`) patches Electron's npm shim so the app process never inherits the variable.
- `main.js` checks the variable before anything else; if it is set, the app relaunches itself once without it and forwards the exit code.

So `electron . --screenshot out.png` and `npm start` work even in a shell that exports it. (A *packaged* `.app` started from such a shell cannot re-exec before Node parses its arguments; launch it with `env -u ELECTRON_RUN_AS_NODE dist/PhotoStudio.app/Contents/MacOS/PhotoStudio` or simply double-click it.)

### Scripts

| Command | What it does |
| --- | --- |
| `npm start` | Opens the app normally. |
| `npm run build` | Syntax-checks every JS file (`node --check`). This is the whole build; there is no transpile step. |
| `npm run screenshot -- out.png` | Captures the default 1440×900 window to `out.png` without taking focus and exits. |
| `npm run selftest` | Drives the real UI with synthetic pointer/keyboard events, checks pixels and state, writes artefacts, exits 0/1. |
| `npm run package` | Builds `dist/PhotoStudio.app` (see section 10). |

## 3. `--screenshot` mode

```bash
./node_modules/.bin/electron . --screenshot shots/final-1440.png
./node_modules/.bin/electron . --screenshot shots/final-1040.png --size=1040x615
```

- The window is created unfocusable, shown with `showInactive()`, and the dock icon is hidden, so it never steals focus.
- Background throttling is disabled; the app waits for the demo document and first composited frame (`window.__photoStudioReady`), then sleeps 2 seconds, calls `win.webContents.capturePage()` (with retries) and writes a PNG.
- The PNG is normalized to exactly the requested CSS size (1440×900 by default, or `--size=WxH` / `--window-size=WxH` / `PHOTOSTUDIO_SIZE=WxH`). `--size` also relaxes the minimum window size so 1040×615 can be captured.
- Exits `0` on success, `1` on failure. Renderer console problems are printed to stderr.

## 4. What is in the window

- **Top menu bar** — PhotoStudio logo, File / Edit / Image / Layer / Select / Filter / View / Help dropdowns, **AI Assisted** and **Pro Editor** pills, a persisted **Minimal / Full** style switch, quick Open / Save / Best Photo / Tutorials / MCP / Export PNG buttons and an "Offline" badge. In full mode the bar hides at ≤ 1180 px and the style switch moves into the document-tab row; in minimal mode the compact top bar and AI dock stay visible.
- **Options bar** — changes with the selected tool (see section 6). It no longer holds an AI button; the Agent lives in the right sidebar.
- **Document tabs** — file name, `@ zoom% (RGB/8)`, dirty marker `*`, close button, and `+` for a new document.
- **Left toolbar** — two columns with all 14 tools, foreground/background swatches, swap and default-colour buttons. Every button has a tooltip with its shortcut and an `aria-label`.
- **Workspace** — dark-gray stage with a shadowed canvas, marching-ants selection overlay, crop box overlay, brush-size cursor ring and the floating quick-actions bar: **Prompt to edit**, **Remove background**, **Adjust colors**, **More** (plus undo / redo / export shortcuts).
- **Status bar** — live zoom %, document pixel size, resolution, colour mode and a contextual hint.
- **Right sidebar tabs** — **Agent** and **Panels** at the top of the right sidebar. **Panels** contains collapsible **Color** (foreground/background, swap, 24-colour palette), **Properties**, **Adjustments**, **Layers** and **History**.
- **Agent view** — a pen.dev-style conversation view that fills the 292 px right sidebar in-flow (no overlay; `data-testid="ai-panel"`). It has a chat title / status dot / New chat / History / Full screen / Close header, a context chip, chat log, composer, and Run settings. See section 8.
- **Narrow windows (≤ 1180 px)** — in full mode the in-window menubar is hidden (native macOS menu bar remains), the style switch stays available beside the tabs, the top bars tighten, the canvas fits larger, and the right column collapses into a slim rail labelled PANELS. The top rail item is **Agent**; below it Color / Properties / Adjustments / Layers / History open as overlay drawers. **Layers stays fully usable** (select, rename, eye, opacity, blend, add/duplicate/delete, reorder). Clicking outside or pressing Esc closes the drawer. Minimal mode instead keeps the compact top bar, canvas and persistent AI conversation dock.

### Layers panel

Blend-mode dropdown (Normal, Multiply, Screen, Overlay, Darken, Lighten, Color Dodge, Color Burn, Soft Light, Hard Light, Difference, Exclusion, Hue, Saturation, Color, Luminosity), opacity slider, eye toggle, live thumbnails, double-click to rename, move up/down, duplicate, delete, add new layer. Deleting the last remaining layer is refused with a toast.

## 5. Features that really work

1. **Documents** — new document dialog (name, width, height, white or transparent background, six presets), open PNG / JPG / WebP / `.pstudio`, drag-and-drop images or projects onto the window, multiple tabs, close tab, fit-to-window zoom on open.
2. **Layers** — everything listed above; painting is clipped to the active layer and to the current selection.
3. **Selections** — rectangular and elliptical marquee, freehand lasso, New / Add / Subtract / Intersect modes, feather, anti-alias, Select All, Deselect, Inverse, Clear selected pixels, animated marching ants, soft feather masks.
4. **Painting tools** — brush (size, hardness, opacity, colour), eraser (size, hardness, opacity), paint bucket (tolerance, opacity, contiguous, colour), eyedropper (point / 3×3 / 5×5 sampling).
5. **Text and shapes** — click with the Text tool to add a text layer (font, size, bold, italic, colour, alignment); double-click its thumbnail to edit. Rectangle and ellipse shape tools with fill, stroke, stroke width and corner radius. Text and shapes stay editable through their dialogs / Properties panel and are rasterized at full document resolution.
6. **Crop** — drag a box, adjust it, press Enter (or Apply) to crop every layer; Esc cancels. Also Crop to Selection and Trim Transparent Edges from the Image menu.
7. **Move tool** — drags the active layer (optionally auto-selecting the layer under the cursor); text/shape metadata follows the pixels.
8. **History** — every edit pushes a snapshot (up to 40). Cmd+Z / Cmd+Shift+Z (Ctrl on other platforms), plus a clickable History list that can jump to any state, including forward again.
9. **Adjustments** — each opens a dialog with sliders, a live preview on the canvas, a *Current layer / All layers* scope switch, Apply and Cancel:

   | Adjustment | Controls |
   | --- | --- |
   | Brightness/Contrast | Brightness −100…100, Contrast −100…100 |
   | Hue/Saturation | Hue −180…180°, Saturation −100…100, Lightness −100…100 |
   | Invert | none (live preview) |
   | Black & White | Amount 0…100 (desaturate) |
   | Gaussian Blur | Radius 0…60 px, step 0.5 (default 5) |
   | Sharpen | Amount 0…200 % (default 80) |

10. **Filter gallery** — 滤镜 → 滤镜库… opens a dialog with 25 offline preset filters in five categories (classic, film, colour, artistic, fx). Each card shows a live thumbnail of the current composite; selecting one updates the dialog preview and the main canvas, with a 0–100 intensity slider. Apply to the current layer or all layers (one undo step), or tick “创建为滤镜图层” to add a non-destructive filter adjustment layer above the active layer — hide it, fade it, or re-edit it from the Properties panel (“编辑调整…”). Cancel / Esc restores the pixels. **导入 .cube LUT…** imports a 1D / 3D `.cube` LUT into the local library (`userData/luts/<slug>.cube` + `index.json`, max 64 LUTs / 16 MB each / 128 MB total, symlinks refused, atomic writes, parsed offline with trilinear / linear interpolation); imported LUTs appear under a LUT tab with thumbnails, live preview, intensity, filter adjustment layers (`filter: "lut:<slug>"`) and a “从库中移除” button. Removing a LUT deletes the file; pixels already filtered keep their values and filter layers referencing it become no-ops. The same filters are exposed as `list_filters` / `apply_filter` (also `lut_path`) to the Agent and as `photo_list_filters` / `photo_apply_filter` over MCP.
11. **Quick actions** — local rule-based prompt (section 7), Adjust colors (opens Brightness/Contrast), Remove background and the "More" demo items (section 8).
12. **Files** — Export PNG / JPG merges all visible layers at full resolution (JPG is flattened onto white); Save Project writes a `.pstudio` file; Open re-loads both images and projects.
13. **Autosave and recovery** — dirty documents are staged automatically after edits; a recovery dialog restores them after a crash or staged exit, dirty tabs ask before closing, and window close / quit protects unsaved work. The local `autosave/session.json` never contains undo history or leaves the machine.
14. **Native menu bar** — File / Edit / Image / Layer / Select / Filter / View / Window / Help in the macOS menu bar with accelerators. Native items and in-app menus send the same command IDs over IPC to the renderer.
15. **Agent (optional)** — an OpenAI Agents SDK harness that edits the real document through 50 PhotoStudio tools over the local Magpie gateway. It also accepts uploaded images / text files, can replace red-boxed pictures in a screenshot, and can inspect candidates, comments and selection context (section 8).
16. **Review & privacy workbench** — the top-bar **审阅** entry opens five tabs: candidates (compare AI / generated layers), layer comments (add / reply / resolve / hand the selection to AI), privacy (JPEG / PNG EXIF / GPS / XMP / IPTC preview and a clean copy), tasks (progress, failures, pause / resume / cancel / retry) and permissions (`draft` / `approval` / `controlled` / `paused`, with shared roots).
17. **Selection 2.0 and learn → assess → fix** — 选最佳 adds subject presets, local style feedback and a blind calibration pass. Tutorials can analyse the current canvas locally, show findings, generate a practice recipe and send it to AI for review.

### `.pstudio` project format

UTF-8 JSON: `{ format: "pstudio", version: 1, app, name, width, height, resolution, activeLayerId, nameCounters, psdStructure?, psdFidelityReport?, candidates?, comments?, groups?, selection?, layers: [{ id, name, type, visible, opacity, blendMode, dataUrl, text?, shape?, maskDataUrl?, adjustment?, groupId?, meta? }] }`. Each layer's pixels are an embedded PNG data URL, so a project is self-contained.

## 6. Tools and shortcuts

| Tool | Shortcut | Options bar |
| --- | --- | --- |
| Move | `V` | Auto-Select Layer, Show Transform Controls |
| Rectangular Marquee | `M` | Mode (New/Add/Subtract/Intersect), Feather, Anti-alias, Select and Mask (demo) |
| Elliptical Marquee | `Shift+M` | same as above |
| Lasso | `L` | Mode, Feather, Anti-alias |
| Crop | `C` | Apply / Cancel buttons, box size readout |
| Eyedropper | `I` | Sample size (Point / 3×3 / 5×5) |
| Brush | `B` | Size, Hardness, Opacity, Colour |
| Eraser | `E` | Size, Hardness, Opacity |
| Paint Bucket | `G` | Tolerance, Opacity, Contiguous, Colour |
| Text | `T` | Font, Size, Bold, Italic, Colour, Alignment |
| Rectangle | `U` | Fill, Stroke, Stroke width, Corner radius |
| Ellipse | `Shift+U` | Fill, Stroke, Stroke width |
| Hand | `H` | Fit Screen, 100% |
| Zoom | `Z` | Zoom Out, Zoom In, Fit Screen, 100% (Alt-click zooms out) |

### Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `V` `M` `L` `C` `I` `B` `E` `G` `T` `U` `H` `Z` | Select tool (`Shift+M` ellipse marquee, `Shift+U` ellipse shape) |
| `Space` + drag, or middle-mouse drag | Pan the canvas |
| `Cmd/Ctrl+Z`, `Shift+Cmd/Ctrl+Z` (or `Ctrl+Y`) | Undo / Redo |
| `Cmd/Ctrl+A`, `Cmd/Ctrl+D`, `Shift+Cmd/Ctrl+I` | Select All / Deselect / Inverse |
| `Delete` / `Backspace` | Clear selected pixels |
| `Cmd/Ctrl+N`, `Cmd/Ctrl+O`, `Cmd/Ctrl+S`, `Shift+Cmd/Ctrl+S` | New, Open, Save Project, Save As |
| `Cmd/Ctrl+W` | Close tab |
| `Shift+Cmd/Ctrl+E` | Export PNG |
| `Shift+Cmd/Ctrl+N`, `Cmd/Ctrl+J` | New layer, Duplicate layer |
| `Cmd/Ctrl+]` / `Cmd/Ctrl+[` | Layer up / Layer down |
| `+` / `-` (also `Cmd/Ctrl+=` / `Cmd/Ctrl+-`) | Zoom in / out (25 % – 400 %) |
| `0`, `1` (also `Cmd/Ctrl+0` / `Cmd/Ctrl+1`) | Fit to window, 100 % |
| `[` / `]` | Brush or eraser size down / up |
| `X`, `D` | Swap foreground/background, reset to black/white |
| `Enter` | Apply the crop box / apply the adjustment dialog |
| `Shift+Cmd/Ctrl+A` | Open / close the Agent view |
| `Shift+Cmd/Ctrl+Backslash` | Toggle full-screen chat |
| `Esc` | Cancel a crop, drag, dialog, menu, popover, compact drawer or the AI History menu |

Zoom is clamped to 25 %–400 %. Fit uses the largest zoom that keeps the whole document visible with a small margin. The tab title and the status bar show the live zoom.

## 7. Prompt to edit (local rules, no AI)

The prompt field is parsed locally by a small rule engine (`parseLocalPrompt` in `js/app.js`). Multiple intents can be combined in one sentence. It edits the **active layer** and records a single History entry `Prompt: …`.

| Say… | Effect |
| --- | --- |
| `brighter`, `brighten`, `lighten` | Brightness +25 |
| `darker`, `darken`, `dim` | Brightness −25 |
| `more contrast`, `contrast`, `punch` | Contrast +30 |
| `less contrast`, `flatter` | Contrast −25 |
| `grayscale`, `black and white`, `b&w`, `monochrome`, `desaturate` | Black & White (100 %) |
| `vivid`, `vibrant`, `punchy` | Saturation +28 and Contrast +18 |
| `saturate`, `more color`, `colorful` | Saturation +35 |
| `less saturated`, `muted` | Saturation −35 |
| `vintage`, `faded`, `retro` | Faded tones: Saturation −28, Brightness +8, Contrast −16, warmth +14 |
| `warmer` / `cooler` | Temperature +35 / −35 |
| `blur`, `blur 6`, `soften 3px` | Gaussian Blur (default 5 px, clamped 0.5–60) |
| `sharpen` | Sharpen 85 % |
| `invert` | Invert |
| `undo`, `reset`, `revert`, `original` (short phrases) | Undo the last step |
| anything else | Honest toast: *"Local rules only — nothing is sent over the network. Try brighter, contrast, grayscale, blur 6, sharpen, invert or warmer, or ask the AI Assistant for model-driven edits."* — nothing changes |

Eight one-click chips (brighter, more contrast, grayscale, blur 6, sharpen, invert, warmer, vivid) sit under the input. Successful prompts toast *"Applied locally on “layer”: …"*.

## 8. Agent — OpenAI Agents SDK harness + local Magpie gateway

PhotoStudio can hand an instruction to a real language model and let it **work directly on the canvas** — the pen.dev pattern: the model does not return a finished picture, it calls tools that change the open document (pixels, layers, text, shapes, selection, crop). Every change is a normal document edit: you see it immediately, it appears in the Layers panel and Properties, it adds an `AI: …` step to History, and Undo works.

The Agent view is optional. Nothing in the app contacts a network unless you open the Agent view and send a message.

**Harness:** `@openai/agents@0.25.0` (in-process, Electron main) — Agent loop, streaming, tool calling, approval interruption/resume, `maxTurns`, `AbortSignal`. All model calls still go to the local Magpie gateway's OpenAI-compatible Chat Completions; no OpenAI account or API key is used, and SDK tracing is disabled (`setTracingDisabled(true)` plus Runner `tracingDisabled: true`). Architecture and event protocol: [../AI_HARNESS.md](<../AI_HARNESS.md>).

**New in this round:** the entire window UI is Simplified Chinese; the composer accepts uploaded images and text files; and three image-replacement tools (`find_red_boxes`, `replace_red_boxes_with_image`, `replace_region_with_image`) let the Agent replace the picture inside a red annotation box from a screenshot. The real-Magpie upload scenario is covered by `tests/e2e_ai_upload.mjs` (16/16).

### Starting Magpie

The app expects the **Magpie** model gateway on this Mac:

- Base URL: `http://127.0.0.1:3425/v1` (default)
- Key: `magpie` (sent as `Authorization: Bearer magpie`; it stays in the Electron main process and is never handed to the renderer)
- Default model: `auto/glm-5.2` (a vision + tools model)

Start your Magpie gateway so it listens on `127.0.0.1:3425`, then check it:

```bash
curl -H 'Authorization: Bearer magpie' http://127.0.0.1:3425/v1/models
```

Override any of the three values with environment variables before launching PhotoStudio:

```bash
PHOTOSTUDIO_AI_BASE_URL=http://127.0.0.1:3425/v1 PHOTOSTUDIO_AI_KEY=magpie PHOTOSTUDIO_AI_MODEL=auto/glm-5.2 npm start
```

### Opening the Agent view and choosing a model

- **Entry:** the **Agent** tab at the top of the right sidebar (next to **Panels**; `data-testid="ai-open"`). The old options-bar pill is gone. On compact layouts, click the **Agent** item at the top of the 104px rail; it opens a 340px drawer. You can also use the native **AI** menu or `Shift+Cmd/Ctrl+A`.
- **Wide layout:** the Agent view fills the 292px sidebar in-flow — the canvas is not covered. **Compact layout:** it is an overlay drawer, like Layers.
- **Header:** chat title (click to open History), a small connection dot (aria-label / title = Magpie connected / offline / checking), New chat (+), History, Full screen chat, Close.
- **Model selector** — filled from `GET /v1/models`. Only models that accept image input *and* tool calls are listed (`modalities.input` includes `image`, `tool_call: true`). The default is `auto/glm-5.2`; if it is missing the first suitable model is chosen. The choice is remembered in `localStorage` (`photostudio.ai.model.v1`). **Run settings → model meta** shows the provider, context size and capabilities (`提供方 litellm-local · 1M 上下文 · 视觉 · 工具`), plus `思考 <depth>` when a thinking depth is set for that model.
- **Thinking depth (reasoning effort)** — **Run settings → 思考深度** lists the levels the selected model declares in `GET /v1/models` (`reasoning_levels`, or `supported_reasoning_levels: [{effort}]`), in canonical order `none / minimal / low / medium / high / xhigh / max`, labelled 关闭 / 极低 / 低 / 中 / 高 / 超高 / 最高. The default option **默认（模型自动）** sends nothing. The choice is remembered per model in `localStorage` (`photostudio.ai.reasoning.v1`, a `{modelId: effort}` map) and shown as `· 思考 高` on the model option. Models without reasoning levels, or while a run is in progress, keep the select disabled. Only levels declared by the model are ever sent.
- **Offline / error banner** — when the gateway cannot be reached the dot turns red and a banner names the host with **Retry**; the composer stays usable so the message can be retried later.
- **New chat / History** — conversations are stored locally in `localStorage` (`photostudio.ai.sessions.v2`) with title, UI messages and the Agent SDK `items` transcript. History lists the 10 most recent chats and switches back to them. Unreadable or corrupt storage is ignored rather than breaking the panel.
- **Context chip** — document name, size, active layer (and selection size if any) and whether the screenshot is attached. It updates as you edit or switch layers.
- **Empty state** — five one-click suggestions: *Brighten the image*, *Make it black & white*, *Add a title “AURORA”*, *Add a warm glow*, *Sharpen details*. Clicking one fills the composer.
- **Composer** — type an instruction and press `Enter` (`Shift+Enter` for a new line). **Screenshot** is on by default: the canvas image is sent with the message so the model can see the picture. Turn it off to send text only (the document summary is still sent). The footer holds the model selector, a round Send/Stop button and **Run settings** (sliders icon).
- **Run settings** — **Step budget** 4 / 8 / 16 / 24 steps (default 8; `photostudio.ai.steps.v1`); **思考深度** thinking depth per model (see above); **Context** usage readout (estimated tokens / auto-compact threshold); **Auto-compact long chats** (default on; `photostudio.ai.autocompact.v1`); **Compact context now**; model meta; **Refresh models**.
- **Full screen chat** — `#ai-expand` (or `Shift+Cmd/Ctrl+Backslash`) expands the right sidebar over the workspace; click again to return.

### What happens when you send a message

1. The user message is an Agents SDK `AgentInputItem`: `{type:"message", role:"user", content:[input_text, input_image, ...]}`. The text carries the instruction, `[Current document]` JSON (name, size, zoom, every layer with id/name/type/visibility/opacity/blend mode/text or shape data, active layer id, selection bounds), an attachment catalog (`[本条消息的附件]` / `[本会话可用附件]`, each with an `attachment_id`) and any text-file contents. `input_image` is a JPEG of the composited canvas (long edge ≤900 px, quality 0.72) plus every uploaded image (as data URL). Only the newest message carries images; older images are replaced by a short “Earlier screenshots or uploaded images omitted…” note before sending. Attachments stay in `session.attachments` and can be referenced by `attachment_id` later.
2. The renderer calls `photoStudio.aiRun(payload)` via preload → IPC → `ai-harness.js` in main. Main creates an OpenAI SDK provider (`OpenAIProvider({baseURL: Magpie, useResponses:false})`), builds an `Agent` with the system prompt and 51 tools, and calls `Runner.run(agent, session.items, {stream:true, maxTurns, signal})`. When the selected model has a thinking depth, `payload.reasoning` is validated in main (`aiNormalizeReasoningEffort`) and passed as `Agent.modelSettings = { reasoning: { effort } }`, which the Agents SDK sends as `reasoning_effort` in the Chat Completions request body. `ai:summarize` and `ai:rank-photos` keep the model default.
3. Main consumes the Agents SDK stream. `raw_model_stream_event → output_text_delta` becomes `ai:event {type:"text-delta"}`; the renderer updates the assistant bubble via requestAnimationFrame. `stream.currentTurn` becomes a `step` event (“运行中 — 第 n / 8 步”).
4. When the model calls a tool, main sends `tool-call` to the renderer and waits. The renderer runs `AI_TOOL_HANDLERS` against the live document, then sends the JSON result back through `photoStudio.aiToolResult({runId, callId, result})`. Main returns `JSON.stringify(result)` to the SDK and the loop continues. A failed call returns `{ "ok": false, "error": "…" }` to the model so it can correct itself.
5. **Destructive tools need approval.** `delete_layer` and `crop_document` are declared with `needsApproval: true`. The SDK pauses at an interruption; main sends `approval-request` and the renderer shows **“允许这次修改吗？”** with the action, tool name and JSON arguments. Allow calls `state.approve(interruption)`, Deny calls `state.reject(interruption, {message:…})`, then the same `Runner.run(agent, stream.state, …)` resumes the paused turn. Deny does not execute the tool.
6. The loop ends when the model emits a plain text answer, or when `maxTurns` is reached (a “已达到步数预算（n 步）。发送‘继续’即可接着做。” note is shown). A 20-tool-call safety limit also exists. The final text appears as the assistant reply; if empty, the reply falls back to a one-line summary of tools that ran or “Done.”
7. **Tool activity** — every executed call is a collapsible `<details>` row (check for done, red for failure, amber for awaiting approval). Expanding shows raw tool name, status, arguments and the JSON result. The first two words of a summary are human-readable, e.g. `亮度/对比度 · 所有图层`, `“AURORA” · 居中 · 锚点 x=800, y=70`.
8. **Stop** calls `photoStudio.aiAbort(runId)` → main aborts the `AbortSignal`. Tool calls that already ran are **kept**, their results stay in the transcript, and the chat appends *“已停止 — 已做的修改会保留。”*
9. **Errors** (gateway offline, HTTP error, timeout, unexpected SDK error) appear as a red message with a **Retry** button that resends the same history (no duplicate user message).
10. **Undo this turn** — before the first tool runs, the renderer records `{docId, historyIndex}` on the assistant message. When the turn ends (and the document has moved on), the message shows **撤销本轮**; clicking it jumps `gotoHistory(checkpoint)`, reverting the whole AI turn in one step. `Cmd/Ctrl+Z` still undoes one tool step at a time.
11. **Context compaction** — before a send, `aiEstimateTokens` estimates the transcript. Above 60% of the model context (minimum 16,000 tokens) it calls `ai:summarize` (Magpie `/chat/completions`, temperature 0.2) and replaces the older turns with one `system` summary item plus the most recent two user turns. A “上下文已压缩 · before → after 个 token” divider is added to the chat. **Run settings → Compact context now** triggers it manually.
12. **Sessions** — after each turn `stream.history` (Agent SDK `AgentInputItem[]`) is saved to `photostudio.ai.sessions.v2`; the next turn sends that array as `input`.

### Uploading images and text files

The composer has a paperclip button (**上传图片或文件**) plus a hidden `<input type="file" multiple>`. You can also drag files into the Agent panel or paste an image into the textarea.

- **Images** — PNG / JPG / WebP / GIF / BMP. The pending tray shows a thumbnail, dimensions and file name; sent messages keep an attachment card. Each image is included in the model input as an additional `input_image` and listed by `attachment_id`.
- **Text files** — txt / md / markdown / json / csv / tsv / log / xml / html / css / js / ts / yaml / yml. The text (up to 20,000 characters, marked truncated if cut) is inlined into the user message; the catalog gives its `attachment_id`.
- **Limits** — at most 6 pending attachments; raw image ≤24 MB; images larger than 2400 px or ~2.2 MB as a data URL are downscaled/re-encoded (JPEG) before storage. Unsupported binaries are rejected with a toast. Remove a pending chip with its × before sending.
- **Persistence** — sent attachments live in `session.attachments` (stored in `photostudio.ai.sessions.v2`); older turns strip image data from the model history but the attachment catalog remains available. Pending (unsent) attachments are memory-only and cleared when you switch chats.
- **Privacy** — attachments are only sent to the selected model through Magpie when you send that message.

### Red-box image replacement

The supplied order screenshot (1333×604 with two red annotation rectangles) + a 269×260 product image are in [../tests/fixtures/](../tests/fixtures/).

1. Open the screenshot as the active document and attach the replacement image in the Agent panel.
2. Ask e.g. **“把红框中的图片替换为我上传的这张图片。”**
3. The model calls `replace_red_boxes_with_image` (one undoable step); it may call `find_red_boxes` (read-only) first to inspect coordinates.
4. `find_red_boxes` finds red rectangular connected components and returns, per box: `outer {x,y,w,h}`, border thickness, `inner {x,y,w,h}` (largest content component — the actual thumbnail), background and border colour.
5. `replace_red_boxes_with_image` creates a new layer that first copies the whole current document (so scaled edges don’t show a pink seam), fills each outer box with the sampled background (default; removes the red outline), then draws the uploaded image into the inner rectangle with `fit: "cover"` (default; `contain` / `stretch` also supported). Optional `indexes`, `remove_boxes: false`, `radius`, `name`.
6. History entry: `AI: 替换红框图片`; the turn’s **撤销本轮** restores the original screenshot. For arbitrary rectangles use `replace_region_with_image` with `attachment_id` and document-pixel x/y/width/height.

### The 51 tools (the original 15 are documented below; later additions are listed in ../MCP.md)

All tools validate and clamp their arguments, never evaluate strings as code, and return JSON. Unknown tool names and malformed arguments return an error. Every successful edit pushes one History entry labelled `AI: …` (so `Cmd/Ctrl+Z` undoes it), refreshes the canvas, Layers panel, Properties panel and status bar, and updates the context bar.

| Tool | Arguments | What it does |
| --- | --- | --- |
| `get_document_state` | — | Returns size, zoom, layers (with text/shape metadata), active layer id and selection. |
| `apply_adjustment` | `type` (`brightness-contrast`, `hue-saturation`, `invert`, `desaturate`, `blur`, `sharpen`), the adjustment's parameters, `layer_id` (a layer, or `all` for every layer; omitted = active layer) | Runs the same pixel adjustments as the Adjustments dialogs. Omitted parameters take their dialog defaults (brightness/contrast/hue/saturation/lightness 0, invert/black & white amount 100, blur radius 5, sharpen amount 80), values are clamped to the dialog ranges, and an adjustment that would change nothing is rejected. History: `AI: 亮度/对比度`, `AI: 反相`, … |
| `set_layer_properties` | `layer_id`, any of `name`, `opacity` (0–100), `visible`, `blend_mode` (id or label) | Renames, fades, hides or changes the blend mode of a layer. Returns the `changed` map; a no-op does not add History. History: `AI: 图层属性`. |
| `select_layer` | `layer_id` or `name` | Makes a layer active (exact id, then exact name, then partial name). No pixel change, no History entry. |
| `add_layer` | `name`?, `fill`? (hex colour; omitted = transparent) | Inserts a new layer above the active one and selects it. History: `AI: 新建图层`. |
| `duplicate_layer` | `layer_id`? (omitted = active) | Copies a layer (pixels + text/shape data) as “Name 副本” right above the source. History: `AI: 复制图层`. |
| `delete_layer` | `layer_id`? (omitted = active) | Deletes a layer. **Refuses to delete the last remaining layer.** History: `AI: 删除图层`. |
| `add_text` | `text`, `x`?, `y`?, `font_size`? (4–500, default 64), `font_family`? (default Helvetica Neue), `bold`?, `italic`?, `color`? (hex, default `#ffffff`), `align`? (`left` / `center` / `right`) | Creates a real editable text layer above the active layer. **`x` is an anchor, not the left edge:** with `align: "center"` the text block is centred on `x` (left edge = `x − width/2`); with `right`, `x` is the right edge; with `left`, `x` is the left edge. Omit `x` to centre on the document. `y` is the top of the text block (omitted = 8 % of the document height). The result reports the final `bounds` and `anchor_x`. History: `AI: 添加文字`. |
| `add_shape` | `kind` (`rect` / `ellipse`), `x`, `y`, `width`, `height`, `fill`? (hex, default `#2f8fff`, or `none`), `stroke`? (hex, default `#ffffff`, or `none`), `stroke_width`? (0–200), `radius`? (rect corners) | Creates a filled and/or stroked shape layer above the active layer. Shapes outside the canvas are rejected; values are clamped to the canvas. History: `AI: 添加形状`. |
| `move_layer` | `layer_id`? , `dx`, `dy` (pixels) | Shifts a layer's pixels and its text/shape coordinates. A zero move is rejected. History: `AI: 移动图层`. |
| `crop_document` | `x`, `y`, `width`, `height` | Crops the document and every layer to the rectangle (clamped to the canvas; a crop covering the whole canvas is rejected). History: `AI: 裁剪`. |
| `set_selection` | `mode`: `none` / `all` / `invert`, **or** `shape` (`rect` / `ellipse`) with `x`, `y`, `width`, `height`, `feather`? (0–100) | Replaces the selection (marching ants + mask), clears it, selects all, or inverts it. History: `AI: 选区`. |
| `find_red_boxes` | — | Read-only detection of red rectangular annotation boxes. Returns `count`, each box’s `outer`, `border`, `inner` (thumbnail content rect), `background`, `border_color`. Sorted left-to-right. |
| `replace_region_with_image` | `attachment_id`, `x`, `y`, `width`, `height`, `fit`? (`cover`/`contain`/`stretch`), `radius`?, `name`? | Creates a new layer and places an uploaded image in the given document-pixel rectangle. History: `AI: 替换区域图片`. |
| `replace_red_boxes_with_image` | `attachment_id`, `fit`?, `indexes`?, `remove_boxes`? (default true), `radius`?, `name`? | Replaces each red-box thumbnail with an uploaded image and removes the red outline; one undo step. History: `AI: 替换红框图片`. |

The filter gallery adds `list_filters` (read-only: returns the 25 filters with id, Chinese/English name, category, description and default intensity) and `apply_filter` (`filter` id or Chinese name, `intensity` 0–100, `layer_id` or `"all"`, `as_layer: true` to create a filter adjustment layer). History: `AI: 滤镜 · 复古`.

Coordinates are document pixels (origin top-left). The default model handles requests like *“Brighten the image by about 25 and add a large centered title 'AURORA' near the top in white”* in one round with two parallel tool calls (`apply_adjustment` + `add_text`).

### Privacy and security

- **All AI network traffic happens in the Electron main process** (`ai-harness.js`: `ai:config`, `ai:list-models`, `ai:run`, `ai:abort`, `ai:approve`, `ai:tool-result`, `ai:summarize`), using the OpenAI SDK / Node global `fetch`. The renderer's Content-Security-Policy keeps `connect-src 'none'`, so the page itself cannot open a connection; `contextIsolation`, `sandbox` and `nodeIntegration: false` are unchanged.
- **The gateway key never reaches the renderer.** `ai:config` returns only the base URL, default model and host. The self-test asserts zero requests from the renderer session.
- **SDK tracing is off.** `setTracingDisabled(true)` is called when the harness loads, and the `Runner` is constructed with `tracingDisabled: true`. No OpenAI API key or account is involved.
- **Your prompt, the document summary, uploaded attachments, and — while Screenshot is on — a JPEG of the canvas are sent to the Magpie gateway, which routes them to the selected model.** Magpie is local, but the model behind it may be a cloud model: if the picture must not leave the machine, turn **截图** off, do not attach files, or leave the Agent view closed. Previous screenshots are stripped from history before each new message; sent attachments stay in the local session store and can be referenced by id.
- Chat sessions, uploaded attachment data and the chosen model are stored only in this app's `localStorage`. The model can only change the document through the 51 tools above; it cannot run scripts or reach files. Destructive tools (`delete_layer`, `crop_document`) pause for human approval. Candidate and comment data, plus selection / review context, are available through the dedicated tools; generated files are imported only as new candidate layers.

### Limits

- The assistant edits with PhotoStudio's own tools — it does not call a generation model directly (no text-to-image, inpainting or generative fill). It can place an uploaded image over a red-box region or rectangle and import an externally generated file as a candidate layer. The MCP generation bridge is a separate, explicitly configured path.
- Quality and speed depend on the selected model. Reasoning models can take several seconds per round; there is no per-request 120s cap now (the SDK/AbortSignal runs until completion or Stop). A hung gateway can be stopped with Stop / Abort.
- One active run at a time. `Stop` keeps already-applied edits. `maxTurns` default 8 (4 / 8 / 16 / 24 selectable); 20 tool calls per turn is a hard safety limit.
- Upload limits: 6 pending attachments; raw image ≤24 MB (larger than 2400 px / ~2.2 MB data URL is downscaled); text file ≤5 MB / 20,000 chars; unsupported binary types rejected. Pending attachments are cleared on chat switch.
- Auto-compaction threshold is 60% of the model context (minimum 16,000 tokens; fallback 120,000 when context is unknown). It keeps the most recent two user turns plus a system summary.
- The self-test never calls Magpie: it installs a fake client through `window.PhotoStudioDebug.ai.setClient(...)` and scripts events / run results.

## 9. Mocks and limits (what is deliberately not real)

- **No cloud, no accounts; offline by default.** The renderer has `contextIsolation`, `sandbox`, `nodeIntegration: false` and CSP `connect-src 'none'`; the session records any external request — the self-test asserts zero. The main process connects to the optional local Magpie gateway for Agent (section 8) and to GitHub Releases for packaged auto-update checks/downloads. The explicit MCP generation bridge can also reach a configured local backend, or a remote endpoint only with `allow_network:true`. The "Offline" badge refers to the editor itself.
- **The local rule-based prompt runs no AI model.** "Prompt to edit" and "AI Assisted" are local helpers (section 7); only the Agent view talks to a model.
- **Demo placeholders** — these show a clear toast saying they are a local demo placeholder and change nothing:
  - **Generative Fill**, **Neural Filters**, **Sky Replacement** (More menu and Filter menu).
  - **Select and Mask…** (marquee options bar).
  - **Remove background** is no longer a placeholder in 1.1.0: it runs the local border-colour subject detector. Local OCR, privacy redaction, adjustment layers, masks, groups, PSD and recipes are also real (see root README).
- **PSD** — PSD import/export through MCP (`photo_import_psd` / `photo_export_psd`) preserves the original structure (groups, text, masks, adjustment layers, effects and blend modes) for an unedited round-trip; after edits it safely flattens current pixels by default. Open/export in the UI remains PNG, JPG and WebP; projects are `.pstudio`.
- **RAW / generation bridges** — RAW development calls locally installed RawTherapee / dcraw / RAWmakase and writes a new developed file. Generation calls a configured ComfyUI / Ollama / LM Studio / OpenAI-compatible endpoint; remote endpoints require `allow_network:true`, and every result becomes a candidate layer rather than overwriting pixels. These are MCP-first paths; the workbench provides guidance while actual calls go through MCP.
- **Export** is the merged visible composite at full document resolution; there is no per-layer export or format options dialog (PNG is lossless, JPG is quality 0.92 on white).
- **History** keeps 40 states per document; adjustments are applied destructively to pixels (the dialog preview is non-destructive until Apply).

## 10. Packaging: `dist/PhotoStudio.app`

```bash
npm run package     # = bash scripts/package-mac.sh
```

The script copies the installed Electron runtime to `dist/PhotoStudio.app`, renames the executable to `PhotoStudio`, adds the app payload and runtime dependencies under `Contents/Resources/app`, installs the icon `assets/PhotoStudio.icns` (with its 1024 px PNG preview `assets/PhotoStudio_icon_1024.png`), updates `Info.plist` (bundle id `com.photostudio.local`, name/display name `PhotoStudio`, version from `package.json`, minimum macOS 13.0, category graphics-design, removes the stale asar integrity entry) and ad-hoc signs the bundle (`codesign --force --deep --sign -`).

Verified on the build machine:

```bash
env -u ELECTRON_RUN_AS_NODE ./dist/PhotoStudio.app/Contents/MacOS/PhotoStudio --screenshot shots/packaged-1440.png
env -u ELECTRON_RUN_AS_NODE ./dist/PhotoStudio.app/Contents/MacOS/PhotoStudio --selftest
```

Because the signature is ad-hoc (no Developer ID), the first launch on another Mac may need right-click → Open. The bundle is about 371 MB (OpenAI Agents SDK runtime is staged under `Contents/Resources/app/node_modules`; Electron itself is the outer bundle).

## 11. MCP server (stdio, external agents)

`mcp-server.js` exposes PhotoStudio as a local **stdio MCP server** for agents such as Doubao Agent, Claude Desktop, Cursor or Codex. Use `PhotoStudio --mcp` on macOS (or `npm run mcp` in dev). On Windows, run the same `PhotoStudio.exe` with `ELECTRON_RUN_AS_NODE=1` and the bundled `resources\app\mcp-stdio-bridge.js`; it starts a hidden loopback backend and forwards stdin/stdout JSON-RPC without requiring a separate Node installation. The server opens a hidden window and resets the workspace to zero documents. No LLM or network call is made by default; generation endpoints are opt-in through the bridge.

- **102 tools** — the original 22 (`photo_open_image`, `photo_list_documents`, `photo_select_document`, `photo_get_document_state`, `photo_get_preview`, `photo_export_image`, `photo_undo`, `photo_redo`, plus the 12 editing tools with a `photo_` prefix, and `photo_replace_red_boxes_with_image` / `photo_replace_region_with_image` which accept **`image_path`** (absolute local path) instead of an attachment id), 30 in 1.1.0 (snapshot / inspect / assert / diff / update_text / resize, new / close / save project, adjustment layers, masks, groups, OCR, subject/background, PSD, recipes and batch), `photo_pick_best`, 2 filter-gallery tools, 36 P0/P1/P2 tools (evidence, permissions, tool discovery, observable tasks, candidates, comments, selection context, privacy, metadata manifests, RAW, generation and recipe / skill-pack validation), smart text style analysis (`photo_analyze_text_style`), e-commerce compliance (2), local generation tasks (2), annotation/privacy (4) and catalog/recent files (2). See [../MCP.md](../MCP.md).
- **HTTP transport** — `--mcp-http --mcp-port 3845` serves Streamable HTTP on 127.0.0.1 (POST /mcp, GET /health) for clients that only accept a URL.
- `tools/list` is built in the renderer from `AI_TOOLS` (same schemas as the in-app Agent) plus custom file/preview definitions; tool calls run through the same `AI_TOOL_HANDLERS` / engine / history.
- `photo_get_preview` returns an MCP image content block and writes a temp JPEG (≤900 edge); `photo_export_image` writes a full-resolution PNG/JPEG to an absolute path.
- Windows build: GitHub Releases `PhotoStudio-1.6.0-win-x64.zip` (Electron win32-x64, icon/version patched, includes this file). Doubao setup: [../DOUBAO_MCP_GUIDE.md](<../DOUBAO_MCP_GUIDE.md>); protocol details: [../MCP.md](<../MCP.md>).
- E2E: `node ../tests/e2e_mcp.mjs` (18 checks, dev and packaged), `node ../tests/e2e_mcp_v11.mjs` (55), `node ../tests/e2e_mcp_http.mjs` (8), `node ../tests/e2e_batch_cli.mjs` (5), `node ../tests/e2e_ui_v11.mjs` (14), `node ../tests/e2e_ui_enhancements.mjs` (21), `node ../tests/e2e_filters.mjs` (80), `node ../tests/e2e_best_photo.mjs` (43), `node ../tests/e2e_ui_updater.mjs` (29), `node ../tests/e2e_ui_autosave.mjs` (21) — see [../tests/README.md](<../tests/README.md>). Plain-Node unit tests: `node ../tests/test-filters.mjs` (89), `node ../tests/test-autosave.mjs` (16), `node ../tests/test-best-photo.mjs` (44), `node ../tests/test-updater.mjs` (99), `node ../tests/test-tutorials.mjs` (18), `node ../tests/test-ai-reasoning.mjs` (19), `node ../tests/test-platform.mjs` (84), `node ../tests/test-runtime-state.mjs` (35), `node ../tests/test-p1.mjs` (61), `node ../tests/test-interop.mjs` (89), `node ../tests/test-mcp-p2.mjs` (98).

## 12. Self-test

```bash
./node_modules/.bin/electron . --selftest                    # 1440×900 layout, 406 checks
./node_modules/.bin/electron . --selftest --size=1040x615    # compact layout, 411 checks
```

`js/selftest.js` exposes `window.__photoStudioSelfTest()`. It uses the real DOM (clicks, synthetic `PointerEvent` / `KeyboardEvent` drags, range/number inputs) and checks state and pixels through `window.PhotoStudioDebug`. Coverage: startup demo document and required `data-testid`s, layout overflow, new-document dialog and validation, all 14 tool shortcuts and their options, every layer operation, brush/eraser/bucket/eyedropper/shapes/text/move, selection modes and clipping, crop, all six adjustments (preview, cancel, apply, scope), prompt rules and toasts, zoom/pan, history depth (21 strokes → 20 undos → 20 redos), project save/open round-trip, PNG/JPG export, drag-and-drop, menus, info dialogs, the compact Layers drawer, the OpenAI Agents SDK Agent harness (fake client: Agent tab + sidebar layout, models/status, offline + Retry, context chip, suggestions, all 15 tools with pixel checks including `add_text` anchor maths, streamed text + step progress, tool-call → renderer execution → tool-result IPC round-trip, tool summaries/details, per-turn Undo checkpoint, old-screenshot stripping, adjustable step budget + max-turns note, error + Retry, Stop keeping applied edits, real approval Allow/Deny paths, compaction, New chat / History, corrupt-storage tolerance, full screen and shortcut), and the attachment + red-box workflow (file-input upload, text file, pending tray remove, unsupported type, attachment catalog, input_image payload, find_red_boxes, replace_red_boxes_with_image, replace_region_with_image, undo, missing attachment error), the built-in tutorials reader (open via `tutorials-dialog`, 6 categories / 9 lessons / full article, plain-text whitelisted references with no links or frames, category filter, lesson switch + last-lesson persistence, full-text search, search × category intersection and empty state, Escape clears a non-empty search before closing), and the minimal/full interface style. The AI checks use a fake client, never the real Magpie gateway.

`main.js` adds runtime facts to the result (`runtime.consoleIssues`, `runtime.consoleErrors`, `runtime.networkRequests`, `runtime.artifacts`) and exits non-zero if any check fails, any console error/warning occurs, any external request is attempted, or an artefact is missing. Dev runs write artefacts to `shots/` (`selftest-project.pstudio`, `selftest-export.png`, `selftest-export.jpg`); the packaged app writes them to a temp folder.

Latest results on the build machine:

| Run | Result | Console issues | Network requests |
| --- | --- | --- | --- |
| dev, 1440×900 | 406 / 406 passed | 0 | 0 |
| dev, 1040×615 (compact) | 411 / 411 passed | 0 | 0 |
| packaged app, 1440×900 | 406 / 406 passed | 0 | 0 |

## 13. Project layout

```
app/
  main.js               Electron main process: window, native menu, IPC, --screenshot, --selftest
  updater.js            GitHub Releases check / download / SHA256 verify / swap-and-relaunch helper
  ai-harness.js         OpenAI Agents SDK harness: ai:run / ai:abort / ai:approve / ai:tool-result / ai:summarize / ai:list-models
  preload.js            contextBridge API exposed as window.photoStudio (aiRun / aiAbort / aiApprove / aiToolResult / aiSummarize / onAiEvent; no Node in the renderer)
  index.html            All markup: menubar, options bar, tabs, toolbar, stage, panels, dialogs, SVG icon sprite
  styles.css            Dark Photoshop-style theme, compact layout (≤1180px), focus rings, reduced-motion rules
  js/engine.js          Pixel engine (window.PhotoStudioEngine): layers, blend modes, dabs, shapes, text raster,
                        selection masks + outline tracing, adjustments, flood fill, readPixels
  filters.js            25 offline preset filters + .cube LUT parsing / trilinear interpolation (window.PhotoStudioFilters; UMD, require()-able in Node)
  best-photo.js         Best-photo scoring engine (window.BestPhoto; UMD, require()-able in Node)
  js/app.js             UI + document model: state, history, rendering, tools, panels, dialogs, commands, prompts,
                        Agent UI (tabs, stream events, checkpoints, approval modal, compaction), 51 tools, attachments + red-box replacement
  js/platform.js        P0 evidence bundles, permissions, tool discovery and observable batch tasks
  js/agent-bridge.js    selection, candidate and comment bridge
  js/feature-enhancements.js review / privacy workbench
  runtime-state.js      shared task and permission state between window and MCP
  selection-v2.js       selection 2.0
  learning-loop.js      learn → assess → fix loop
  workflow-pack.js      recipe 2.0, skill packs and brand profiles
  raw-bridge.js         local RAW CLI bridge
  generation-bridge.js  local / explicit remote generation bridge
  js/feature-filters.js 滤镜库 dialog: thumbnails, live preview, intensity, apply / filter adjustment layer, LUT import & remove, AI + MCP glue
  js/selftest.js        In-app automated UI test (only runs with --selftest)
  scripts/              patch-electron-env.js (postinstall), package-mac.sh
  assets/               demo-nebula.jpg, PhotoStudio.icns, PhotoStudio_icon_1024.png
  shots/                Captured screenshots and self-test artefacts
  dist/PhotoStudio.app  Packaged macOS application (includes node_modules/@openai runtime)
```

Accessibility and robustness notes: every control has a text label, `title` or `aria-label`; focus-visible outlines are styled; `prefers-reduced-motion` disables the marching-ants and toast animations; all icons are inline SVG symbols drawn in this project; the renderer never uses `innerHTML` with unsanitized user text (layer names, file names and text content are escaped).
