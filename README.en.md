# PhotoStudio

[中文](README.md) · **English**

**A local-first, Chinese-first image editor that AI agents can actually drive.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platform: macOS · Windows](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-2f7cf6)](#platforms)
[![MCP: 102 tools](https://img.shields.io/badge/MCP-102%20tools-8b5cf6)](MCP.md)
[![Windows CI](https://github.com/sungwsx/photostudio/actions/workflows/windows.yml/badge.svg)](https://github.com/sungwsx/photostudio/actions/workflows/windows.yml)
[![CI](https://github.com/sungwsx/photostudio/actions/workflows/ci.yml/badge.svg)](https://github.com/sungwsx/photostudio/actions/workflows/ci.yml)

PhotoStudio is a Photoshop-style desktop image editor built with **Electron + plain HTML / CSS / JavaScript**. It has a real layer engine (selections, brush, eraser, bucket, text, shapes, adjustments, history, PNG/JPG export, `.pstudio` projects) and exposes the same canvas operations through **102 MCP tools** so Doubao, Claude Desktop, Cursor, Codex or any stdio MCP client can open, edit, verify and export local images in a conversation.

> It is **not** a Photoshop replacement and **not** an image generator. It is a local-first image workbench designed to be operated by both humans and agents.

![PhotoStudio main window](review/photoStudio_1440x900.png)

## Highlights

- **Real editing, not a one-shot image API.** Layers, selections, brush / eraser / bucket, text, rectangle / ellipse, six adjustments, 40-step history, PNG / JPG export and `.pstudio` projects.
- **Agent-native.** `--mcp` starts a stdio MCP server with 102 `photo_*` tools; `--mcp-http` adds a loopback Streamable HTTP endpoint. Tool calls edit the real canvas; hidden window, no embedded model, no network.
- **Verified editing.** Document state now carries per-layer bbox and full text styles; `photo_snapshot` → edit → `photo_inspect` / `photo_assert` / `photo_diff`, with optional rollback on a failed assertion.
- **Local intelligence.** Offline OCR (chi_sim + eng) detection / in-place text replacement / privacy redaction; local subject selection, background removal and replacement; PSD import/export. Everything stays on the machine.
- **Non-destructive editing.** Adjustment layers, layer masks and layer groups.
- **25 offline filters + `.cube` LUTs.** Filter → Filter Gallery…: thumbnail grid with live preview, 0–100 intensity, current-layer / all-layers scope, or save as a non-destructive filter adjustment layer; import `.cube` LUTs (1D / 3D, trilinear interpolation, stored offline under `userData/luts`, removable, and usable in filter adjustment layers); `photo_list_filters` / `photo_apply_filter` (imported LUTs and `lut_path`).
- **AI best-photo picker 2.0.** Pick 2–30 photos of the same scene with event / portrait / landscape / wildlife / product presets; local scoring of sharpness, directional motion blur, EXIF exposure, noise, composition, per-face closed-eye / expression hints and burst / HDR / exposure-bracket sequence protection; remember keep / reject choices, run a blind calibration pass, or use optional “AI rank” via the local Magpie vision model (falls back to local scores offline). Issue cards link to matching tutorials, offer safe one-click fixes on an independent copy with before / after scores and pixel changes, and feed a “fix and deliver” PNG export.
- **Recipes & batch.** 18 scene templates (6 built-in + 11 community), `.psrecipe` v2 recipes, safe validation / approval / snapshot / rollback / receipt, `photo_batch_apply` and a `--batch` CLI.
- **Verifiable and controllable.** Change evidence bundles can export HTML / JSON / before / after / diff images and roll back; permission modes cover draft / approval / controlled roots / paused; the task center shows progress and can pause, resume, cancel or retry batch tasks.
- **Review and privacy workbench.** The top-bar Review entry combines candidate comparison, layer comments and AI handoff, EXIF / GPS / XMP / IPTC privacy inspection, batch tasks and shared permissions; privacy copies preserve pixels and ICC while removing metadata.
- **Chinese-first.** The UI, manual and most docs are in Chinese; this English README is for the international GitHub audience.
- **Built-in AI assistant.** OpenAI Agents SDK harness + a local Magpie gateway: streaming, tool calls, approval for destructive edits, per-turn undo and context compaction.
- **Two workspace styles.** Switch between Minimal and Full from the top bar; Minimal keeps the canvas and natural-language AI assistant while hiding Photoshop-style chrome, and Full restores the complete editor.
- **Built-in photography tutorials.** Nine original Chinese lessons cover exposure, focus, composition, light, colour, portrait, landscape, post-processing and export, with local example images, executable assertions and a “try this” entry, searchable and readable in-app without leaving or opening external pages.
- **Learn → assess → fix.** Each tutorial can analyse the current canvas locally, show sharpness / exposure / composition / noise findings, generate an editable practice recipe and run a safe one-click fix on a copy with before / after comparison. Motion blur, closed eyes, composition and noise are explicitly routed to another frame or manual review instead of a misleading automatic fix.
- **Autosave and crash recovery.** About one second after an edit, unsaved documents are atomically written to local `userData/autosave/session.json`. If a session remains at next launch, the app lists the documents and offers Restore all or Discard. Closing a dirty tab asks Save / Discard / Cancel, and closing the window or quitting offers “Stage and quit” so the work can be recovered next time. Autosave covers up to 20 documents for 7 days by default, does not preserve undo history and never uploads content.
- **Ready-to-run builds.** macOS and Windows x64 packages, a Chinese manual, screenshots and repeatable verification scripts.
- **Auto-update.** The packaged app checks GitHub Releases after launch, downloads an installable update in the background through the system proxy, verifies `SHA256SUMS.txt`, and only then asks whether to restart and install; macOS / Windows builds swap and relaunch after exit.

## v1.6.0 highlights: autosave and recovery, `.cube` LUTs, and recipe assertions

- **Autosave and crash recovery:** `app/autosave.js` atomically maintains `userData/autosave/session.json` for up to 20 dirty documents, with a default 256 MB total budget and 7-day TTL. Recovery restores layers, pixels, text / shape properties, masks, adjustments, candidates and comments, but not undo history. Dirty-tab close offers Save / Discard / Cancel; window close and quit offer “Stage and quit” and wait for the write to finish.
- **`.cube` LUT import and local filter library:** 1D / 3D `.cube` files with `DOMAIN_MIN/MAX`, `LUT_3D_INPUT_RANGE` / `LUT_1D_INPUT_RANGE`, trilinear / linear interpolation and 0–100 intensity blending; offline storage under `userData/luts` with limits of 64 LUTs / 16 MB each / 128 MB total, symlink rejection and atomic writes. The renderer loads metadata lazily; a failed `lut_path` call rolls back a newly imported LUT, and unavailable LUT adjustment layers degrade to the original image.
- **Recipe assertions and reports:** `photo_apply_recipe` and batch execution accept `assert` as an alias for `assertions` and normalize it during validation; `RECIPES.md` documents assertion failures, batch reports and evidence fields.
- **Tests:** `tests/test-autosave.mjs` **16 / 16**, `tests/e2e_ui_autosave.mjs` **21 / 21**, `tests/test-filters.mjs` **89 / 89**, `tests/e2e_filters.mjs` **80 / 80** and `tests/test-mcp-p2.mjs` **98 / 98**. Tool counts remain **102 MCP / 51 in-app / 18 templates**.

## v1.5.0 highlights: selection 2.0 deep-dive and learn → assess → fix

- **Selection 2.0 deep-dive:** JPEG capture time, shutter, aperture, ISO and exposure compensation are parsed locally; when no external face facts are supplied, an offline skin-connected-component and luminance heuristic offers up to five per-face closed-eye / expression / quality hints and states clearly that it is not a face-recognition model. Explicit face facts always take precedence. HDR, exposure-bracket and panorama groups are isolated by `sequenceId` and protected as a set.
- **From score to delivery:** issue cards open the matching tutorial; only safe problems expose one-click repair. Repairs run on a flattened copy so the original pixels stay untouched, and show before / after scores, changed pixels and a PNG export. “Fix and deliver…” opens the kept photo and lands on the same comparison flow.
- **Tutorial examples and assertions:** all nine lessons ship an original offline SVG example, accessible description and executable `evaluation.assertions`. “Try this” opens the example as a real editable document. The deliberately dark exposure example demonstrates assertion failure → safe repair → unchanged original → export.
- **Safety boundary:** automatic fixes are limited to verifiable pixel actions such as exposure, shadow recovery and mild defocus. Motion blur, severe highlight clipping, closed eyes, composition, noise, privacy redaction and text / colour tasks with unresolved inputs are never presented as one-click fixes.
- **Tests:** `tests/test-p1.mjs` **61 / 61**, `tests/test-tutorials.mjs` **18 / 18**, `tests/e2e_best_photo.mjs` **43 / 43**, `tests/e2e_ui_enhancements.mjs` **21 / 21**, `tests/e2e_mcp_v11.mjs` **55 / 55**.

## v1.4.0 highlights: P0/P1/P2 platform and differentiation

This release builds on v1.3.1 with the P0/P1/P2 foundation. Installers are published as **v1.4.0**:

- **P0 trusted platform:** change evidence bundles, four permission modes, tool discovery / task guides, observable batch tasks and task center, JPEG / PNG container-level privacy inspection, privacy-copy export, and safe recipe execution with rollback receipts.
- **P1 intelligent collaboration:** selection 2.0 (presets, personal style learning, blind calibration), candidate comparison, layer comments and selection-to-AI handoff, recipe 2.0 / skill packs, community templates, and tutorial learn → assess → fix.
- **P2 interop bridges:** local RAW CLI development, XMP / IPTC and Lightroom / Capture One handoff, ComfyUI / Ollama / LM Studio / OpenAI-compatible generation bridge, and structure-preserving PSD round-trips.
- Current surface: **102 MCP tools**, **51 in-app AI tools** and **18 scene templates**.
- See [docs/P0-P1-P2-IMPLEMENTATION.md](docs/P0-P1-P2-IMPLEMENTATION.md) for entry points, implementation details and boundaries.

## 1.3.1 highlights: auto-update download fix

- **Proxy-aware download path:** the main process now uses Electron `net.request` (Chromium's networking stack) so update checks, `SHA256SUMS.txt` retrieval and package downloads use the system proxy and validate every redirect hop. Retryable transient network / TLS / HTTP failures make up to three attempts with exponential backoff, with clear Chinese guidance for TLS, proxy and connection failures.
- **Background download + restart confirmation:** an automatic check downloads and verifies an installable update in the background, then asks whether to restart and install. The app never exits or replaces itself before confirmation, and “Later” keeps the verified package.
- **Compatibility:** v1.3.0 and earlier still contain the old updater and cannot self-update to this fix. On affected DNS/proxy setups, install v1.3.1 once manually or repair the system proxy/DNS first. See [docs/VERIFICATION-1.3.1.md](docs/VERIFICATION-1.3.1.md).

## 1.3.0 highlights: minimal workspace, tutorials and thinking depth

- **Minimal / Full workspace switch:** the top-bar switch remembers the choice (at the 1040 compact width, Full mode also exposes it at the right of the document tab bar). Minimal hides the Photoshop-style menus, toolbars and panels, opens the AI assistant, keeps only minimal actions (open / new / export / undo / redo), and offers an “open photo → describe the edit → export” guide, starter prompts, a tutorial entry and **offline local quick-adjust chips** (brighter / darker / more contrast / B&W / warm / sharpen / invert / undo) that run on the local rule parser without Magpie. Full restores the complete workspace. The View menu also lists “Interface style: Minimal / Full”.
- **Photography tutorial reader:** open from **Tutorials** or **Help → Photography Tutorials…**; five categories and nine original lessons support full-text search and include exercises, checklists and verifiable Adobe / Nikon / Canon / Cambridge in Colour references. Content ships offline and never opens external pages or makes renderer network requests.
- **Per-model thinking depth:** AI assistant → Run settings → Thinking depth lists the levels declared by the selected Magpie model; the default sends no override. Each model remembers its own choice, which is passed through the Agents SDK as `reasoning_effort`.
- Tests: `tests/test-tutorials.mjs` (13), `tests/test-ai-reasoning.mjs` (19), `tests/e2e_ui_workspace_tutorials.mjs` (21), `tests/e2e_ui_modes.mjs` (25) and `tests/e2e_ai.mjs` (31).

## 1.2.0 highlights

- **Auto-update.** Silent check ~8 s after launch against GitHub Releases (`sungwsx/photostudio`) or Help → Check for Updates…; download progress, `SHA256SUMS.txt` verification, swap-and-relaunch after exit on packaged macOS (`.app`) and Windows (zip), plus “skip this version”.
- **AI best-photo picker.** Pick 2–30 photos of the same scene; local six-metric scoring with Chinese reasons / warnings and burst grouping; optional local Magpie “AI rank” (falls back offline); MCP `photo_pick_best`.
- **Filter gallery.** 25 offline filters (classic / film / color / artistic / fx), live preview, 0–100 intensity, current / all layers, or a non-destructive filter adjustment layer; MCP `photo_list_filters` / `photo_apply_filter`.
- At the 1.2.0 release there were **55 MCP tools** and **39 in-app AI tools**; the current main tree has **102 MCP tools** and **51 in-app AI tools** (adding evidence, permissions, tasks, tool discovery, recipe 2.0, selection 2.0 and RAW / metadata / generation bridges). See [MCP.md](MCP.md) and [CHANGELOG.md](CHANGELOG.md).

## 1.1.0 highlights

- Document model: per-layer `index`, `bbox`, full `text`, `text_style`, `has_mask`, `group_id`, `adjustment`, `layer_count`, `groups`.
- Verification: `photo_snapshot`, `photo_inspect`, `photo_assert`, `photo_diff`, `photo_restore_snapshot`.
- Layers: adjustment layers, masks from selection, layer groups.
- Local: OCR detect / replace / redact; subject selection / background removal / replacement; PSD import / export.
- Automation: recipes, templates, batch CLI, loopback HTTP MCP, in-app MCP onboarding dialog.
- Tools: 52 MCP tools (37 also available to the in-app agent). See [CHANGELOG.md](CHANGELOG.md) and [docs/VERIFICATION-1.1.md](docs/VERIFICATION-1.1.md).

## Two ways to use it

### 1. Manual editing / built-in AI assistant

Open the app → open a PNG / JPG / WebP → edit with the left toolbar or the AI assistant → export.

- Manual editing needs no network and no model.
- The built-in AI assistant needs a local **Magpie** gateway (default `127.0.0.1:3425`, default model `auto/glm-5.2`). It sends the current canvas screenshot and calls PhotoStudio tools.
- See [AI_HARNESS.md](AI_HARNESS.md) and the Chinese [user manual](USER_MANUAL.html).

### 2. Use from Doubao / Claude / Cursor / Codex via MCP

```bash
# macOS (packaged)
./PhotoStudio.app/Contents/MacOS/PhotoStudio --mcp

# Windows (PowerShell, unzipped)
$env:ELECTRON_RUN_AS_NODE = "1"; & "C:\PhotoStudio\PhotoStudio-win-x64\PhotoStudio.exe" "C:\PhotoStudio\PhotoStudio-win-x64\resources\app\mcp-stdio-bridge.js"

# From source
cd app && npm run mcp
```

In a stdio MCP client use the config below (`--mcp` on macOS; the bundled `mcp-stdio-bridge.js` on Windows):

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

Windows GUI Electron does not reliably inherit the MCP client's stdin pipe. `ELECTRON_RUN_AS_NODE=1` runs the bundled bridge in the same `PhotoStudio.exe`, which starts a hidden loopback MCP backend and forwards JSON-RPC. No separate Node installation is needed. The in-app **MCP** wizard generates the full config automatically.

For Doubao setup see [DOUBAO_MCP_GUIDE.md](DOUBAO_MCP_GUIDE.md) (Chinese). Protocol, tool list and return shapes are in [MCP.md](MCP.md).  
HTTP mode: `PhotoStudio --mcp-http --mcp-port 3845` → `http://127.0.0.1:3845/mcp` (loopback only). The app's **接入 MCP** button generates client configs for Doubao, Claude Desktop, Cursor, Codex and HTTP.

### 3. Recipes / batch

```bash
./PhotoStudio.app/Contents/MacOS/PhotoStudio --batch app/recipes/ecommerce-multi-size.json \
  --in ~/Pictures/in --out ~/Pictures/out
```

A recipe is a JSON array of `{tool, args}` steps plus optional multi-size `outputs` and `{{stem}}` variables. There are 18 scene templates (6 built-in + 11 community); see [RECIPES.md](RECIPES.md) and [docs/COMMUNITY_TEMPLATES.md](docs/COMMUNITY_TEMPLATES.md).

## Features

| Area | What you get |
| --- | --- |
| Layers | new / duplicate / delete / rename, visibility, opacity, 16 blend modes, reorder |
| Selections | rectangle / ellipse / lasso, new/add/subtract/intersect, feather, anti-alias, invert, clear selected pixels, crop to selection |
| Tools | move, marquee, lasso, crop, eyedropper, brush, eraser, bucket, text, rectangle/ellipse, hand, zoom |
| Adjustments | brightness/contrast, hue/saturation, invert, desaturate, Gaussian blur, sharpen; active layer or all layers |
| Filter gallery | 25 offline filters (classic / film / color / artistic / fx); 0–100 intensity; thumbnails + live preview; current layer / all layers / filter adjustment layer; `.cube` LUT import (1D / 3D, local library, max 64 LUTs / 128 MB total, removable); `photo_list_filters` / `photo_apply_filter` |
| Text / shapes | editable text layers; rectangle / ellipse shape layers |
| Files | open PNG/JPG/WebP; export PNG/JPG; save/open `.pstudio`; drag & drop |
| History | up to 40 steps; click to jump; undo / redo; AI per-turn checkpoint |
| Built-in AI | image / text attachments (max 6), red-box replacement, approvals, context compaction, step budget, per-model thinking depth; 51 tools available |
| Verified editing | `photo_snapshot` / `photo_inspect` / `photo_assert` / `photo_diff`; optional rollback; document state with bbox / text_style |
| Non-destructive | adjustment layers; masks from selection; layer groups |
| AI best photo | score 2–30 same-scene photos (sharpness / motion blur / exposure / noise / composition / face / sequence protection), subject presets, local style learning, blind calibration, burst-similarity groups, AI ranking (local Magpie, offline fallback), keep-checkboxes / save copies / open as document; `photo_pick_best` |
| Review and privacy | candidate comparison; layer comments and selection-to-AI handoff; JPEG / PNG EXIF / GPS / XMP / IPTC risk preview and privacy copy; task progress and controls; shared permission modes and controlled roots |
| Local intelligence | offline OCR detect / replace / redact; subject selection, background removal / replacement |
| PSD | import / export layered PSD; preserve structure for unedited imports, safe flatten after edits |
| Recipes / batch | `.psrecipe` v2, 18 scene templates (6 built-in + 11 community), validation / approval / rollback / receipt, `photo_apply_recipe` / `photo_batch_apply`, `--batch` CLI |
| MCP | 102 `photo_*` tools; stdio + loopback Streamable HTTP (`--mcp-http`); in-app onboarding dialog |
| Auto-update | checks GitHub Releases (semver), picks the platform/arch asset, downloads through the system proxy with retries, verifies `SHA256SUMS.txt`, then asks to restart and install on macOS / Windows; remembers “skip this version” |

## Install / run

### Download

Prebuilt binaries live on [GitHub Releases · v1.6.0](https://github.com/sungwsx/photostudio/releases/tag/v1.6.0) (this repo does not commit binaries):

- macOS 13+ (Intel x64): `PhotoStudio-1.6.0-mac-x64.dmg` or `...zip`
- Windows 10/11 x64: `PhotoStudio-1.6.0-win-x64.zip`
- Previous: [v1.5.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.5.0), [v1.4.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.4.0), [v1.3.1 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.3.1), [v1.3.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.3.0), [v1.2.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.2.0), [v1.1.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.1.0) and [v1.0.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.0.0)

> The Windows build is cross-built from macOS and **has not been tested on a real Windows machine yet**. The macOS build is ad-hoc signed; on first launch you may need right-click → Open.

The packaged updater checks GitHub Releases about eight seconds after launch (or from Help → Check for Updates…). When an installable update is found, it downloads and verifies `SHA256SUMS.txt` in the background through the system proxy, then asks whether to restart and install; it never exits or replaces the app before confirmation. “Later” keeps the verified package. The updater is the only packaged-app network path besides the optional local Magpie gateway, and the renderer makes no network requests. Development runs (`npm start`) only download and verify; they never replace the app.

### From source

Requires Node.js ≥22.12 and npm.

```bash
cd app
npm ci
npm start
```

> If your shell exports `ELECTRON_RUN_AS_NODE=1` globally, the postinstall step patches the Electron shim to drop it (see `app/scripts/patch-electron-env.js`). Otherwise Electron starts as plain Node.
>
> If `node_modules/electron/dist` is missing after `npm ci` (network or npm script policy), run `node node_modules/electron/install.js`; if GitHub is blocked, set `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` first.

Package the macOS app:

```bash
cd app
npm run package   # → app/dist/PhotoStudio.app
```

Windows packaging steps are described in [docs/PUBLISHING.md](docs/PUBLISHING.md).

## Tests

| Test | Result | What it covers |
| --- | --- | --- |
| In-app selftest (1440 / 1040) | **406 / 406** · **411 / 411** | Electron window, UI, canvas, tools, attachments, fake AI (incl. thinking depth), minimal workspace, tutorials reader (categories / switching / search / offline sources / Esc) |
| Packaged selftest (1.6.0) | **406 / 406** | packaged macOS app (1440×900) |
| Packaged selftest (1.5.0) | **406 / 406** | packaged macOS app (1440×900) |
| Packaged selftest (1.3.1) | **397 / 397** | packaged macOS app (1440×900) |
| Packaged MCP E2E (1.6.0) | **18 / 18** · **55 / 55** · **8 / 8** | packaged macOS app: original + v1.1 + HTTP |
| Packaged MCP E2E (1.5.0) | **18 / 18** · **55 / 55** · **8 / 8** | packaged macOS app: original + v1.1 + HTTP |
| Packaged MCP E2E (1.4.0) | **18 / 18** · **54 / 54** · **8 / 8** | packaged macOS app: original + v1.1 + HTTP |
| QA E2E | **39 / 39** | open, layers, selection, adjustment, text, export, etc. |
| Real Magpie AI E2E | **31 / 31** | needs local Magpie at `127.0.0.1:3425`; includes thinking-depth levels and per-model persistence |
| Thinking depth unit tests | **19 / 19** | plain Node: level normalization, `ai:list-models` passthrough, real Agents SDK request body `reasoning_effort` |
| Upload + red-box E2E | **16 / 16** | real Magpie; fully synthetic sample board + STARFALL replacement print |
| AI offline path | **4 / 4** | graceful degradation when Magpie is unreachable |
| MCP stdio E2E | **18 / 18** | original 22-tool flow; no LLM |
| **MCP v1.1 feature E2E** | **55 / 55** | document model, snapshots/assert/diff, adjustment layers, masks, groups, OCR, background, PSD, recipes/batch, `photo_pick_best`, JPEG EXIF HDR protection |
| **MCP loopback HTTP E2E** | **8 / 8** | real `--mcp-http` process: initialize / tools/list / tools/call / health |
| **UI v1.1 E2E** | **14 / 14** | MCP dialog, templates, adjustment checkbox, mask/group buttons, OCR dialog |
| **Batch CLI E2E** | **5 / 5** | `--batch` + `--in` + `--out`, six output sizes verified |
| **OCR unit** | **42 / 42** | real tesseract.js Chinese / English fixtures; corrupt / timeout recovery |
| **PSD unit** | **134 / 134** | ag-psd round-trip: layers, blend modes, alpha, fidelity structure, groups and masks, bad input |
| **MCP HTTP unit** | **14 / 14** | protocol, batch, CORS, Host/Origin guards, error codes, request-size limit |
| **Filter unit** | **89 / 89** | `app/filters.js` plain Node: 25 filters, intensity blending, determinism, alpha, error cases; `.cube` LUT parsing (1D / 3D, DOMAIN, bad input), trilinear interpolation, intensity blend, register / resolve / remove; long-name hash slugs, metadata-only stubs + on-demand loading (sync / async loader), clear error when data is not loaded |
| **Filter UI E2E** | **80 / 80** | real Electron: gallery dialog, card labels visible (default + compact window), categories, live preview, intensity, cancel restore, layer / all + undo, filter adjustment layer + edit, AI + MCP tools; LUT import / reject / remove, LUT tab + thumbnails, LUT adjustment layer + edit, AI / MCP `lut_path`, metadata-only listing + on-demand read, LUT library safety (long-name collisions, same-slug disambiguation, symlink dir / index / file rejection including removal, read-only remove failure, failed `lut_path` leaves no import, legacy index migration, 64-entry listing cap) |
| **Best-photo unit** | **44 / 44** | `app/best-photo.js` plain Node: sharp / blurry, exposure, noise, color, contrast, composition, dHash de-dup, AI blend, 30-photo batch, bad input |
| **Best-photo UI E2E** | **43 / 43** | real Electron: multi-select upload, score cards, presets, style learning, blind calibration, face hints, HDR protection, issue → tutorial, one-click repair and comparison, delivery export, AI rank (fake Magpie), offline fallback, open as document, save copies |
| **Updater unit** | **99 / 99** | plain Node + mock HTTP: semver, asset pick, checksum, proxy-aware fetch, Electron net.request adapter (redirects, streaming, response-body timeout/cancel), merged concurrent checks/downloads and check/download races, up to three retries with backoff, HTTPS redirect rejection, auto-download, idempotent install, spawn timeout, install-preparation failure recovery, discard of in-flight download on skip, skip version, staged install / helper scripts |
| **Updater UI E2E** | **29 / 29** | real Electron + mock Releases: background auto-download / restart prompt / later + reopen / manual download restore / dev-mode hint / checksum failure refuses install / DMG-only / offline hint / skip / zero renderer network calls |
| **Tutorial data test** | **18 / 18** | plain Node: categories / depth, exercises and checklists, nine local examples, executable assertions, authoritative https allow-list, offline safety |
| **Minimal workspace / tutorial UI E2E** | **21 / 21** | real Electron: style switch and persistence, AI panel, starter prompts, tutorial reader with full-text search, injection escaping and focus trap, 1040×615 fit, zero network requests |
| **Interface styles UI E2E** | **25 / 25** | real Electron + offline Magpie: full default, minimal actions, guide collapse and 1040×615 chat area, AI expand-state restore, offline local quick-adjust, reload persistence, zero network requests |
| **Platform unit** | **84 / 84** | evidence bundles, permissions, tool catalog, observable batch tasks, privacy preview, path conflicts and byte guard |
| **P1 intelligence unit** | **61 / 61** | selection 2.0, EXIF, offline face hints, HDR group protection, blind review, personal style, selection bridge, recipe 2.0, skill packs, learning loop, assertion deduplication, one-click-fix safety |
| **Interop unit** | **89 / 89** | JPEG / PNG EXIF, GPS, XMP and IPTC container scans, stripping, sidecars, hardlink protection and metadata round-trips |
| **MCP P2 unit** | **98 / 98** | permissions, tasks, recipes, path resolution, RAW / generation bridges, metadata and candidates |
| **Shared task / permission unit** | **35 / 35** | atomic persistence, task snapshots and controls, permission sync and fail-closed corrupt state |
| **Autosave unit** | **16 / 16** | plain Node: atomic write / overwrite / `0600`, schema and project validation, 20-document and 256 MB read/write limits, 7-day expiry, corrupt-file quarantine, symlink refusal and clear |
| **Autosave UI E2E** | **21 / 21** | real Electron: single-instance ownership, dirty / comment-only autosave, restart recovery with masks, adjustments, groups and selection, dirty-tab guard, native `app.quit` guard, clean-exit stale cleanup and all-or-nothing corrupt-session preservation |

```bash
# from repo root
node tests/e2e_photostudio.mjs     # 39
node tests/e2e_mcp.mjs             # 18
node tests/e2e_mcp_v11.mjs         # 55
node tests/e2e_mcp_http.mjs        # 8 (real Electron --mcp-http)
node tests/e2e_batch_cli.mjs       # 5
node tests/e2e_ui_v11.mjs          # 14 (Playwright Electron)
node tests/test-mcp-http.mjs       # 14 (plain Node)
node tests/test-ocr.mjs            # 42
node tests/test-filters.mjs        # 89 (plain Node, filter engine + .cube LUTs)
node tests/e2e_filters.mjs         # 80 (Playwright Electron, filter gallery + LUTs)
node tests/test-best-photo.mjs     # 44 (plain Node, scoring engine)
node tests/e2e_best_photo.mjs      # 43 (Playwright Electron, best-photo UI)
node tests/test-platform.mjs       # 84 (P0 platform)
node tests/test-runtime-state.mjs  # 35 (shared task / permission state)
node tests/test-autosave.mjs       # 16 (plain Node, autosave storage and safety)
node tests/e2e_ui_autosave.mjs     # 21 (Playwright Electron, recovery and close guards)
node tests/test-p1.mjs             # 61 (P1 intelligence)
node tests/test-interop.mjs        # 89 (P2 metadata and privacy)
node tests/test-mcp-p2.mjs         # 98 (MCP P2 integration)
node tests/test-updater.mjs        # 99 (plain Node, mock HTTP)
node tests/e2e_ui_updater.mjs      # 29 (Playwright Electron + mock Releases)
node tests/test-tutorials.mjs      # 18 (plain Node, tutorial data / examples / assertions / safety)
node tests/test-ai-reasoning.mjs   # 19 (plain Node, thinking depth / reasoning_effort)
node tests/e2e_ui_workspace_tutorials.mjs  # 21 (Playwright Electron, workspace + tutorials)
node tests/e2e_ui_modes.mjs        # 25 (Playwright Electron, minimal / full interface styles)
node tests/test-psd.mjs            # 134
node tests/e2e_ai_offline.mjs      # 4
node tests/e2e_ai.mjs              # 31, needs Magpie
node tests/e2e_ai_upload.mjs       # 16, needs Magpie

# in-app selftest
cd app && npm run selftest && npm run selftest -- --size=1040x615
```

Full 1.6.0 evidence: [docs/VERIFICATION-1.6.0.md](docs/VERIFICATION-1.6.0.md); 1.5.0 evidence: [docs/VERIFICATION-1.5.0.md](docs/VERIFICATION-1.5.0.md); 1.4.0 evidence: [docs/VERIFICATION-1.4.0.md](docs/VERIFICATION-1.4.0.md); 1.3.1 evidence: [docs/VERIFICATION-1.3.1.md](docs/VERIFICATION-1.3.1.md). Historical feature evidence: [docs/VERIFICATION-1.3.md](docs/VERIFICATION-1.3.md) and [docs/VERIFICATION-1.1.md](docs/VERIFICATION-1.1.md).

Test fixtures are fully synthetic: the sample board has fictional names, prices and numbers; the replacement print is a synthetic STARFALL cover. More details: [tests/README.md](tests/README.md).

## Repository layout

```text
app/                  Electron app
  main.js             main process: window, IPC, --mcp / --mcp-http / --batch
  updater.js          main process: GitHub Releases check / download / SHA256 verify / swap helper
  preload.js          contextBridge: window.photoStudio
  index.html          UI (Chinese)
  styles.css
  js/engine.js        canvas / layers / selection / adjustments / history
  filters.js          25 pure-JS offline filters + .cube LUT parsing / trilinear interpolation (UMD, require-able in Node for unit tests)
  best-photo.js       best-photo scoring engine (plain JS, offline, unit-testable)
  js/app.js           UI events + 51 AI tools + MCP bridge
  js/platform.js      P0 evidence bundles, permissions, tool discovery and observable tasks
  js/agent-bridge.js  bidirectional selection, candidate and comment bridge
  js/feature-enhancements.js review and privacy workbench (candidates / comments / privacy / tasks / permissions)
  runtime-state.js    shared task and permission state between the window and MCP
  selection-v2.js     selection 2.0
  learning-loop.js    learn → assess → fix loop
  workflow-pack.js    recipe 2.0, skill packs and brand profiles
  raw-bridge.js       local RAW CLI bridge
  generation-bridge.js local / explicitly remote generation bridge
  js/feature-filters.js filter gallery dialog: thumbnails / live preview / intensity / apply / filter adjustment layer / LUT import & remove
  js/selftest.js      in-app selftest
  ai-harness.js       OpenAI Agents SDK harness
  mcp-server.js       MCP JSON-RPC core + stdio transport
  mcp-http.js         loopback Streamable HTTP transport
  autosave.js         atomic autosave storage, validation, TTL and corrupt-file quarantine
  ocr.js              local OCR (tesseract.js)
  psd.js              PSD import / export (ag-psd)
  recipes/            18 scene templates (6 built-in + 11 community)
  assets/ocr/         chi_sim + eng traineddata (gzip)
  scripts/            macOS packaging / Electron env patch
  assets/             app icon, demo nebula
tests/                Playwright / Electron E2E + fixtures + results
review/               README / manual screenshots
USER_MANUAL.*         Chinese user manual (MD / HTML / PDF)
MCP.md                MCP protocol, 102 tools, verification
RECIPES.md            recipes / batch / templates
DOUBAO_MCP_GUIDE.md   Doubao local MCP setup
AI_HARNESS.md         in-app AI assistant architecture
AI_DESIGN.md / DESIGN.md
docs/                 publishing notes, VERIFICATION-1.1.md / 1.3.0 / 1.3.1 / 1.4.0 / 1.5.0 / 1.6.0
scripts/              repo check scripts
```

## Known limitations

- Not a full Photoshop: no channels, paths, Camera Raw or built-in generative fill. PSD fidelity is best for an unedited round-trip; after edits it safely flattens, and complex smart objects, styles and proprietary features may degrade.
- Local OCR is Tesseract: good on clean UI text, weaker on handwriting, tiny text, rotation and busy backgrounds. In-place replacement works best on flat backgrounds.
- Subject selection is border-colour flood fill (not neural matting): clean product shots work best; complex photos may need a manual selection or the eraser.
- Adjustment layers affect everything below them; no per-adjustment mask or clipping yet. Layer groups are one level deep.
- The AI assistant calls editing tools only and does not generate new imagery directly; it can import an external generation result as a candidate layer, with max 20 tool calls per turn.
- Selection 2.0 face / eyes / expression scores depend on optional local detector facts supplied by the caller; pixel metrics remain available without a detector. Personal style and blind-review feedback stay local and only adjust ranking weights.
- RAW, generation models, XMP manifests and PSD fidelity are primarily MCP bridges. RAW needs a locally installed RawTherapee / dcraw / RAWmakase; remote generation requires explicit `allow_network:true`. The in-app UI provides candidate review and interoperability guidance, not a bundled model or RAW converter.
- Batch task controls are consumed by the live MCP / CLI process that created the task; after that process exits, history remains readable but retry is unavailable. The task center is not a persistent background scheduler.
- Privacy inspection currently supports JPEG / PNG and checks metadata and text chunks; it is not a legal or content-compliance guarantee. Review faces, reflections and screen content manually before publishing.
- The Windows build is cross-built and not verified on Windows yet. macOS build is Intel x64 (Rosetta 2 on Apple Silicon).
- MCP HTTP is loopback-only and POST-only (no SSE GET stream); one workspace at a time.
- Auto-update: v1.3.0 and earlier ship the old updater and cannot self-update on affected DNS/proxy setups; install v1.3.1 manually once or repair the system proxy/DNS first. v1.3.1 still fails with a clear Chinese message when the system proxy is completely unavailable or GitHub is blocked.
- Autosave covers only dirty documents in the current local session (up to 20, 7 days by default) and does not preserve undo / redo history. Writes over 256 MB or failed writes show a warning and still require a manual `.pstudio` save; this is not cloud backup.
- Tests were run on macOS 13 with Electron 45.8.2. CI covers syntax, links/hygiene, selftest, MCP and OCR/PSD subsets — see `.github/workflows/ci.yml`.

## Security & privacy

- The renderer makes no network calls. The AI assistant sends prompts, document summaries, a canvas JPEG (toggleable) and uploaded attachments to the local Magpie gateway (which may route to a model provider); the updater checks / downloads GitHub Releases (`api.github.com` / `github.com`) and verifies the archive with the release's `SHA256SUMS.txt`. Development runs (`npm start`) only prompt and never replace the app.
- MCP mode does not call an embedded model or the network by default. The explicit generation bridge (`photo_probe_generation` / `photo_generate_layer`) can reach a local backend or, with `allow_network:true`, a configured remote OpenAI-compatible endpoint; RAW tools only invoke locally installed CLIs. MCP writes follow the shared permission mode, and only point it at trusted files.
- No account, telemetry or cloud sync.
- Report vulnerabilities privately — see [SECURITY.md](SECURITY.md).

## Contributing

Issues and PRs are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) first.  
Good first tasks: Windows hardware verification, Linux build, more shapes/filters, English UI strings, docs, screenshots, MCP client adapters.

## Docs

- [User manual · HTML](USER_MANUAL.html) · [Markdown](USER_MANUAL.md) · [PDF](USER_MANUAL.pdf) (Chinese)
- [MCP.md](MCP.md) — protocol, 102 tools, verification
- [docs/ECOMMERCE_COMPLIANCE.md](docs/ECOMMERCE_COMPLIANCE.md) — e-commerce main-image compliance checker + one-click fix
- [docs/GENERATION_TASKS.md](docs/GENERATION_TASKS.md) — local generative edits + multi-model candidates
- [docs/ANNOTATIONS_PRIVACY.md](docs/ANNOTATIONS_PRIVACY.md) — annotation-driven edits + privacy audit & one-click redact
- [docs/CATALOG.md](docs/CATALOG.md) — lightweight catalog scan + recent files
- [docs/AUTOSAVE.md](docs/AUTOSAVE.md) — autosave, crash recovery and close guards
- [RECIPES.md](RECIPES.md) — recipes / batch / scene templates
- [docs/P0-P1-P2-IMPLEMENTATION.md](docs/P0-P1-P2-IMPLEMENTATION.md) — P0/P1/P2 implementation overview and boundaries
- [docs/P0-PLATFORM.md](docs/P0-PLATFORM.md) · [docs/P1-INTELLIGENCE.md](docs/P1-INTELLIGENCE.md) · [docs/COMMUNITY_TEMPLATES.md](docs/COMMUNITY_TEMPLATES.md) — modules and community templates
- [docs/VERIFICATION-1.6.0.md](docs/VERIFICATION-1.6.0.md) — 1.6.0 evidence (test matrix, packaging, asset hashes)
- [docs/VERIFICATION-1.5.0.md](docs/VERIFICATION-1.5.0.md) — 1.5.0 evidence (test matrix, packaging, asset hashes)
- [docs/VERIFICATION-1.4.0.md](docs/VERIFICATION-1.4.0.md) — 1.4.0 evidence (test matrix, packaging, asset hashes)
- [docs/VERIFICATION-1.3.1.md](docs/VERIFICATION-1.3.1.md) — 1.3.1 updater-fix evidence
- [docs/VERIFICATION-1.3.md](docs/VERIFICATION-1.3.md) — 1.3.0 feature evidence
- [docs/VERIFICATION-1.1.md](docs/VERIFICATION-1.1.md) — 1.1.0 evidence
- [DOUBAO_MCP_GUIDE.md](DOUBAO_MCP_GUIDE.md) — Doubao Agent setup (Chinese)
- [AI_HARNESS.md](AI_HARNESS.md) — OpenAI Agents SDK harness
- [AI_DESIGN.md](AI_DESIGN.md) · [DESIGN.md](DESIGN.md)
- [CHANGELOG.md](CHANGELOG.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md)
- [docs/PUBLISHING.md](docs/PUBLISHING.md) — release and repo maintenance

## License

[MIT](LICENSE) © 2026 PhotoStudio contributors.

PhotoStudio is an independent project, not affiliated with Adobe Inc. It contains no Adobe code, icons or screenshots. “Photoshop” is a trademark of Adobe Inc. and is used only to describe the UI style this project references.  
Third-party components and the demo image source are listed in [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
