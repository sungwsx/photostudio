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
- **Agent-native.** `--mcp` starts a stdio MCP server with 92 `photo_*` tools; `--mcp-http` adds a loopback Streamable HTTP endpoint. Tool calls edit the real canvas; hidden window, no embedded model, no network.
- **Verified editing.** Document state now carries per-layer bbox and full text styles; `photo_snapshot` → edit → `photo_inspect` / `photo_assert` / `photo_diff`, with optional rollback on a failed assertion.
- **Local intelligence.** Offline OCR (chi_sim + eng) detection / in-place text replacement / privacy redaction; local subject selection, background removal and replacement; PSD import/export. Everything stays on the machine.
- **Smart text replacement (layout-locked).** For one line of text on a poster, banner or screenshot: estimates font, size, weight, colour, letter spacing, slant angle and background (solid or vertical gradient), redraws with the same typography and puts every new character on the original character centres and baseline; then verifies with a pixel diff + OCR read-back and rolls back automatically on failure. `photo_analyze_text_style` / `photo_replace_text` (`auto_style` / `keep_layout`); **Text → Smart Text Replace…** in Full mode, **改字** in Minimal mode; batchable with the `smart-replace-text` recipe.
- **Non-destructive editing.** Adjustment layers, layer masks and layer groups.
- **25 offline filters.** Filter → Filter Gallery…: thumbnail grid with live preview, 0–100 intensity, current-layer / all-layers scope, or save as a non-destructive filter adjustment layer; `photo_list_filters` / `photo_apply_filter`.
- **AI best-photo picker.** Pick 2–30 photos of the same scene; local scoring of sharpness / exposure / contrast / color / composition / noise with Chinese reasons and burst de-duplication; optional “AI rank” via the local Magpie vision model (falls back to local scores offline); keep the best, open it as a document or save copies.
- **Recipes & batch.** 18 scene templates (including community templates and smart text replacement), `.psrecipe` JSON recipes, `photo_batch_apply` and a `--batch` CLI.
- **Chinese-first.** The UI, manual and most docs are in Chinese; this English README is for the international GitHub audience.
- **Built-in AI assistant.** OpenAI Agents SDK harness + a local Magpie gateway: streaming, tool calls, approval for destructive edits, per-turn undo and context compaction.
- **Two workspace styles.** Switch between Minimal and Full from the top bar; Minimal keeps the canvas and natural-language AI assistant while hiding Photoshop-style chrome, and Full restores the complete editor.
- **Built-in photography tutorials.** Nine original Chinese lessons cover exposure, focus, composition, light, colour, portrait, landscape, post-processing and export, searchable and readable in-app without leaving or opening external pages.
- **Ready-to-run builds.** macOS and Windows x64 packages, a Chinese manual, screenshots and repeatable verification scripts.
- **Auto-update.** The packaged app checks GitHub Releases after launch, downloads an installable update in the background through the system proxy, verifies `SHA256SUMS.txt`, and only then asks whether to restart and install; macOS / Windows builds swap and relaunch after exit.

## New (Unreleased): smart text replacement with locked layout

Replace an old line of text on a poster / banner / screenshot in place while keeping the original typography:

- **Style analysis (`photo_analyze_text_style`, read-only):** estimates font size, weight, colour, letter spacing, slant angle, background (solid or vertical gradient) and ranked candidate system fonts (glyph-correlation NCC, with a recommended font) from an OCR line's pixels; sets `needs_manual_font` when the best score is below `min_font_score`. Pass `index` / `match` (after `photo_detect_text`) or `bbox` + `text`.
- **Smart replace (`photo_replace_text` with `auto_style: true` / `keep_layout: true`):** redraws with the estimated font / size / weight / colour / letter spacing / slant / background; `keep_layout` places each new character at the original character centre and baseline so the layout stays the same. Explicit `font_family`, `font_size`, `color`, `letter_spacing`, `angle`… still override the estimate.
- **Automatic verification and rollback:** the pixel diff must stay inside the target text region ± tolerance and OCR must read the new text back (`ocr: false` skips the OCR re-check and keeps the diff check); on failure the edit is rolled back and the result is `ok:false, rolled_back:true`.
- **UI entries:** Full mode **Text → Smart Text Replace…** (also in the More menu); Minimal mode quick action **改字**; the OCR dialog also has a “smart replace (match style + layout, auto-verify)” toggle.
- **Batch recipe:** `app/recipes/smart-replace-text.json` (`photo_apply_recipe` / `photo_batch_apply` / `--batch`); `vars.match` selects the old text, `vars.text` is the new text.
- **Regression case:** the real banner photo “6000万 → 7700万 users” (`tests/e2e_mcp_smart_text.mjs`, **31 / 31**): real OCR line → style analysis (PingFang SC 600 / 32px / spacing 6.45 / slant -0.75° / gradient background) → per-character layout replace → diff check (0 changed pixels outside the target region) → `photo_assert text_contains` re-check → recipe / batch; synthetic fixtures cover other fonts, colours, gradient background, slant and gradient text.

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
- Tool totals: **102 MCP tools** and **51 in-app AI tools**. See [CHANGELOG.md](CHANGELOG.md) for the full list and test evidence.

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

# Windows (unzipped)
C:\PhotoStudio\PhotoStudio-win-x64\PhotoStudio.exe --mcp

# From source
cd app && npm run mcp
```

In a stdio MCP client set the command to the absolute PhotoStudio path and the argument to `--mcp`:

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

For Doubao setup see [DOUBAO_MCP_GUIDE.md](DOUBAO_MCP_GUIDE.md) (Chinese). Protocol, tool list and return shapes are in [MCP.md](MCP.md).  
HTTP mode: `PhotoStudio --mcp-http --mcp-port 3845` → `http://127.0.0.1:3845/mcp` (loopback only). The app's **接入 MCP** button generates client configs for Doubao, Claude Desktop, Cursor, Codex and HTTP.

### 3. Recipes / batch

```bash
./PhotoStudio.app/Contents/MacOS/PhotoStudio --batch app/recipes/ecommerce-multi-size.json \
  --in ~/Pictures/in --out ~/Pictures/out
```

A recipe is a JSON array of `{tool, args}` steps plus optional multi-size `outputs` and `{{stem}}` variables. See [RECIPES.md](RECIPES.md) for the six built-in templates.

## Features

| Area | What you get |
| --- | --- |
| Layers | new / duplicate / delete / rename, visibility, opacity, 16 blend modes, reorder |
| Selections | rectangle / ellipse / lasso, new/add/subtract/intersect, feather, anti-alias, invert, clear selected pixels, crop to selection |
| Tools | move, marquee, lasso, crop, eyedropper, brush, eraser, bucket, text, rectangle/ellipse, hand, zoom |
| Adjustments | brightness/contrast, hue/saturation, invert, desaturate, Gaussian blur, sharpen; active layer or all layers |
| Filter gallery | 25 offline filters (classic / film / color / artistic / fx); 0–100 intensity; thumbnails + live preview; current layer / all layers / filter adjustment layer; `photo_list_filters` / `photo_apply_filter` |
| Text / shapes | editable text layers; rectangle / ellipse shape layers |
| Files | open PNG/JPG/WebP; export PNG/JPG; save/open `.pstudio`; drag & drop |
| History | up to 40 steps; click to jump; undo / redo; AI per-turn checkpoint |
| Built-in AI | image / text attachments (max 6), red-box replacement, approvals, context compaction, step budget, per-model thinking depth; 51 tools available |
| Verified editing | `photo_snapshot` / `photo_inspect` / `photo_assert` / `photo_diff`; optional rollback; document state with bbox / text_style |
| Non-destructive | adjustment layers; masks from selection; layer groups |
| AI best photo | score 2–30 same-scene photos (sharpness / exposure / contrast / color / composition / noise), burst-similarity groups, AI ranking (local Magpie, offline fallback), keep-checkboxes / save copies / open as document; `photo_pick_best` |
| Local intelligence | offline OCR detect / replace / redact; subject selection, background removal / replacement |
| Smart text replace | `photo_analyze_text_style` estimates font size / weight / colour / letter spacing / slant / background / candidate fonts; `photo_replace_text` `auto_style` / `keep_layout` redraws with the same typography + diff / OCR verification + automatic rollback; Text → Smart Text Replace…, Minimal **改字** |
| PSD | import / export layered PSD (RGB 8-bit regular layers; groups flattened, text rasterised) |
| Recipes / batch | `.psrecipe`, 18 scene templates (incl. community templates and smart text replace), `photo_apply_recipe` / `photo_batch_apply`, `--batch` CLI |
| MCP | 92 `photo_*` tools; stdio + loopback Streamable HTTP (`--mcp-http`); in-app onboarding dialog |
| Auto-update | checks GitHub Releases (semver), picks the platform/arch asset, downloads through the system proxy with retries, verifies `SHA256SUMS.txt`, then asks to restart and install on macOS / Windows; remembers “skip this version” |

## Install / run

### Download

Prebuilt binaries live on [GitHub Releases · v1.3.1](https://github.com/sungwsx/photostudio/releases/tag/v1.3.1) (this repo does not commit binaries):

- macOS 13+ (Intel x64): `PhotoStudio-1.3.1-mac-x64.dmg` or `...zip`
- Windows 10/11 x64: `PhotoStudio-1.3.1-win-x64.zip`
- Previous: [v1.3.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.3.0), [v1.2.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.2.0), [v1.1.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.1.0) and [v1.0.0 Release](https://github.com/sungwsx/photostudio/releases/tag/v1.0.0)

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
| In-app selftest (1440 / 1040) | **406 / 406** · **411 / 411** | Electron window, UI, canvas, tools, attachments, fake AI (incl. thinking depth), minimal workspace, tutorials reader, smart text replace (categories / switching / search / offline sources / Esc) |
| Packaged selftest (1.3.1) | **397 / 397** | packaged macOS app (1440×900) |
| Packaged MCP E2E | **18 / 18** · **54 / 54** · **8 / 8** | packaged macOS app: original + v1.1 + HTTP |
| QA E2E | **39 / 39** | open, layers, selection, adjustment, text, export, etc. |
| Real Magpie AI E2E | **31 / 31** | needs local Magpie at `127.0.0.1:3425`; includes thinking-depth levels and per-model persistence |
| Thinking depth unit tests | **19 / 19** | plain Node: level normalization, `ai:list-models` passthrough, real Agents SDK request body `reasoning_effort` |
| Upload + red-box E2E | **16 / 16** | real Magpie; fully synthetic sample board + STARFALL replacement print |
| AI offline path | **4 / 4** | graceful degradation when Magpie is unreachable |
| MCP stdio E2E | **18 / 18** | original 22-tool flow; no LLM |
| **MCP v1.1 feature E2E** | **54 / 54** | document model, snapshots/assert/diff, adjustment layers, masks, groups, OCR, background, PSD, recipes/batch, `photo_pick_best` |
| **MCP loopback HTTP E2E** | **8 / 8** | real `--mcp-http` process: initialize / tools/list / tools/call / health |
| **UI v1.1 E2E** | **14 / 14** | MCP dialog, templates, adjustment checkbox, mask/group buttons, OCR dialog |
| **Batch CLI E2E** | **5 / 5** | `--batch` + `--in` + `--out`, six output sizes verified |
| **OCR unit** | **42 / 42** | real tesseract.js Chinese / English fixtures; corrupt / timeout recovery |
| **PSD unit** | **111 / 111** | ag-psd round-trip: layers, blend modes, alpha, groups, bad input |
| **MCP HTTP unit** | **13 / 13** | protocol, batch, CORS, Host/Origin guards, error codes |
| **Filter unit** | **49 / 49** | `app/filters.js` plain Node: 25 filters, intensity blending, determinism, alpha, error cases |
| **Filter UI E2E** | **48 / 48** | real Electron: gallery dialog, card labels visible (default + compact window), categories, live preview, intensity, cancel restore, layer / all + undo, filter adjustment layer + edit, AI + MCP tools |
| **Best-photo unit** | **44 / 44** | `app/best-photo.js` plain Node: sharp / blurry, exposure, noise, color, contrast, composition, dHash de-dup, AI blend, 30-photo batch, bad input |
| **Best-photo UI E2E** | **31 / 31** | real Electron: multi-select upload, score cards, keep checkboxes, AI rank (fake Magpie), offline fallback, open as document, save copies |
| **Updater unit** | **99 / 99** | plain Node + mock HTTP: semver, asset pick, checksum, proxy-aware fetch, Electron net.request adapter (redirects, streaming, response-body timeout/cancel), merged concurrent checks/downloads and check/download races, up to three retries with backoff, HTTPS redirect rejection, auto-download, idempotent install, spawn timeout, install-preparation failure recovery, discard of in-flight download on skip, skip version, staged install / helper scripts |
| **Updater UI E2E** | **29 / 29** | real Electron + mock Releases: background auto-download / restart prompt / later + reopen / manual download restore / dev-mode hint / checksum failure refuses install / DMG-only / offline hint / skip / zero renderer network calls |
| **Tutorial data test** | **13 / 13** | plain Node: categories / depth, exercises and checklists, authoritative https allow-list, offline safety |
| **Minimal workspace / tutorial UI E2E** | **21 / 21** | real Electron: style switch and persistence, AI panel, starter prompts, tutorial reader with full-text search, injection escaping and focus trap, 1040×615 fit, zero network requests |
| **Interface styles UI E2E** | **25 / 25** | real Electron + offline Magpie: full default, minimal actions, guide collapse and 1040×615 chat area, AI expand-state restore, offline local quick-adjust, reload persistence, zero network requests |
| **Smart text replace E2E** | **31 / 31** | real Electron + MCP: style analysis (font / weight / size / colour / letter spacing / slant / gradient background), `auto_style` + `keep_layout`, diff check + OCR read-back + automatic rollback, batch recipe, 6000万 → 7700万 banner regression |

```bash
# from repo root
node tests/e2e_photostudio.mjs     # 39
node tests/e2e_mcp.mjs             # 18
node tests/e2e_mcp_v11.mjs         # 54
node tests/e2e_mcp_http.mjs        # 8 (real Electron --mcp-http)
node tests/e2e_batch_cli.mjs       # 5
node tests/e2e_ui_v11.mjs          # 14 (Playwright Electron)
node tests/test-mcp-http.mjs       # 13 (plain Node)
node tests/test-ocr.mjs            # 42
node tests/test-filters.mjs        # 49 (plain Node, filter engine)
node tests/e2e_filters.mjs         # 48 (Playwright Electron, filter gallery)
node tests/test-best-photo.mjs     # 44 (plain Node, scoring engine)
node tests/e2e_best_photo.mjs      # 31 (Playwright Electron, best-photo UI)
node tests/test-updater.mjs        # 99 (plain Node, mock HTTP)
node tests/e2e_ui_updater.mjs      # 29 (Playwright Electron + mock Releases)
node tests/test-tutorials.mjs      # 13 (plain Node, tutorial data / safety)
node tests/test-ai-reasoning.mjs   # 19 (plain Node, thinking depth / reasoning_effort)
node tests/e2e_ui_workspace_tutorials.mjs  # 21 (Playwright Electron, workspace + tutorials)
node tests/e2e_ui_modes.mjs        # 25 (Playwright Electron, minimal / full interface styles)
node tests/e2e_mcp_smart_text.mjs  # 31 (Playwright Electron + MCP, smart text replace / locked layout)
node tests/test-psd.mjs            # 111
node tests/e2e_ai_offline.mjs      # 4
node tests/e2e_ai.mjs              # 31, needs Magpie
node tests/e2e_ai_upload.mjs       # 16, needs Magpie

# in-app selftest
cd app && npm run selftest && npm run selftest -- --size=1040x615
```

Full 1.3.1 evidence: [docs/VERIFICATION-1.3.1.md](docs/VERIFICATION-1.3.1.md). Historical feature evidence: [docs/VERIFICATION-1.3.md](docs/VERIFICATION-1.3.md) and [docs/VERIFICATION-1.1.md](docs/VERIFICATION-1.1.md).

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
  filters.js          25 pure-JS offline filters (UMD, require-able in Node for unit tests)
  best-photo.js       best-photo scoring engine (plain JS, offline, unit-testable)
  js/app.js           UI events + 51 AI tools + MCP bridge
  js/text-style.js    smart text replace: typography analysis (font / size / weight / colour / spacing / slant / background / candidate fonts)
  js/feature-filters.js filter gallery dialog: thumbnails / live preview / intensity / apply / filter adjustment layer
  js/selftest.js      in-app selftest
  ai-harness.js       OpenAI Agents SDK harness
  mcp-server.js       MCP JSON-RPC core + stdio transport
  mcp-http.js         loopback Streamable HTTP transport
  ocr.js              local OCR (tesseract.js)
  psd.js              PSD import / export (ag-psd)
  recipes/            18 scene templates (incl. community templates and smart-replace-text)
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
docs/                 publishing notes, VERIFICATION-1.1.md / 1.3.0 / 1.3.1
scripts/              repo check scripts
```

## Known limitations

- Not a full Photoshop: no channels, paths, Camera Raw or generative fill; PSD supports RGB 8-bit regular layers only (groups flattened, text rasterised, masks/styles not round-tripped).
- Local OCR is Tesseract: good on clean UI text, weaker on handwriting, tiny text, rotation and busy backgrounds. In-place replacement works best on flat backgrounds.
- Subject selection is border-colour flood fill (not neural matting): clean product shots work best; complex photos may need a manual selection or the eraser.
- Adjustment layers affect everything below them; no per-adjustment mask or clipping yet. Layer groups are one level deep.
- The AI assistant calls editing tools only; it cannot generate new imagery; max 20 tool calls per turn.
- The Windows build is cross-built and not verified on Windows yet. macOS build is Intel x64 (Rosetta 2 on Apple Silicon).
- MCP HTTP is loopback-only and POST-only (no SSE GET stream); one workspace at a time.
- Auto-update: v1.3.0 and earlier ship the old updater and cannot self-update on affected DNS/proxy setups; install v1.3.1 manually once or repair the system proxy/DNS first. v1.3.1 still fails with a clear Chinese message when the system proxy is completely unavailable or GitHub is blocked.
- Closing a tab / quitting does not prompt to save and there is no autosave.
- Tests were run on macOS 13 with Electron 45.8.2. CI covers syntax, links/hygiene, selftest, MCP and OCR/PSD subsets — see `.github/workflows/ci.yml`.

## Security & privacy

- The renderer makes no network calls. Only two main-process paths touch the network: the AI assistant sends prompts, document summaries, a canvas JPEG (toggleable) and uploaded attachments to the local Magpie gateway (which may route to a model provider); the updater checks / downloads GitHub Releases (`api.github.com` / `github.com`) and verifies the archive with the release's `SHA256SUMS.txt`. Development runs (`npm start`) only prompt and never replace the app.
- MCP mode does not call a model or the network; it reads/writes only local paths passed to its tools. Only point it at trusted files.
- No account, telemetry or cloud sync.
- Report vulnerabilities privately — see [SECURITY.md](SECURITY.md).

## Contributing

Issues and PRs are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) first.  
Good first tasks: Windows hardware verification, Linux build, more shapes/filters, English UI strings, docs, screenshots, MCP client adapters.

## Docs

- [User manual · HTML](USER_MANUAL.html) · [Markdown](USER_MANUAL.md) · [PDF](USER_MANUAL.pdf) (Chinese)
- [MCP.md](MCP.md) — protocol, 102 tools, verification
- [docs/ECOMMERCE_COMPLIANCE.md](docs/ECOMMERCE_COMPLIANCE.md) — e-commerce main-image compliance checker + one-click fix
- [docs/GENERATION_TASKS.md](docs/GENERATION_TASKS.md) — local generative edits (inpaint/outpaint/upscale/remove_object) + multi-model candidates
- [docs/ANNOTATIONS_PRIVACY.md](docs/ANNOTATIONS_PRIVACY.md) — annotation-driven edits (multi-color boxes + numbers) + privacy audit & one-click redact
- [docs/CATALOG.md](docs/CATALOG.md) — lightweight catalog scan + recent files
- [RECIPES.md](RECIPES.md) — recipes / batch / scene templates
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
