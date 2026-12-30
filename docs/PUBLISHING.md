# Publishing and maintaining PhotoStudio

This file is for maintainers. It records what is public, what is not, and how to
cut a release without leaking local paths or private screenshots.

## Repository status

- Published: <https://github.com/sungwsx/photostudio> (branch `main`; GitHub Releases `v1.0.0`, `v1.1.0`, `v1.2.0`, `v1.3.0`, `v1.3.1`, `v1.4.0`, `v1.5.0` and `v1.6.0`).
- The canonical maintainer account is **sungwsx**; its `gh` login has `workflow`
  scope. `MajorSung-Theone` / `Seansong-123` are legacy accounts — do not use them
  for new releases. If workflow scope is ever lost, run `gh auth refresh -s workflow`
  while the browser is logged in as sungwsx.
- `dist/`, `app/dist/`, `PhotoStudio.app/`, `node_modules/`, `app/shots/` and
  logs are intentionally ignored. Release binaries belong on the GitHub Releases
  page, not in git.
- `review/` screenshots and `tests/out/` results are tracked as documentation
  and verification evidence. They are small and contain no private data.

## First push (already done for v1.0.0)

```bash
# kept for reference if you fork/re-publish
git remote add origin git@github.com:<your-org>/photostudio.git
git push -u origin main --tags
```

Suggested repository description:

> Local-first, Chinese-first Photoshop-style image editor with a 102-tool MCP
> server, verified edits, batch recipes, local OCR and PSD import/export.

Suggested topics: `electron`, `image-editor`, `mcp`, `ai-agent`, `doubao`,
`photoshop-alternative`, `chinese`, `windows`, `macos`, `local-first`.

## Release checklist (v1.3.1)

1. `cd app && npm ci && npm run build` — syntax checks (now includes mcp-http / ocr / psd).
2. `cd app && npm run selftest` — 397 checks at 1440; `npm run selftest -- --size=1040x615` — 402.
3. `node tests/e2e_photostudio.mjs` (39), `node tests/e2e_mcp.mjs` (18), `node tests/e2e_mcp_v11.mjs` (54), `node tests/e2e_mcp_http.mjs` (8), `node tests/e2e_batch_cli.mjs` (5), `node tests/e2e_ui_v11.mjs` (14), `node tests/e2e_filters.mjs` (48), `node tests/e2e_best_photo.mjs` (31), `node tests/e2e_ui_updater.mjs` (29), `node tests/e2e_ai_offline.mjs` (4), `node tests/test-mcp-http.mjs` (13), `node tests/test-ocr.mjs` (42), `node tests/test-psd.mjs` (111), `node tests/test-filters.mjs` (49), `node tests/test-best-photo.mjs` (44), `node tests/test-updater.mjs` (99), `node tests/test-tutorials.mjs` (13), `node tests/test-ai-reasoning.mjs` (19), `node tests/e2e_ui_modes.mjs` (25), `node tests/e2e_ui_workspace_tutorials.mjs` (21).
4. With Magpie running: `node tests/e2e_ai.mjs` (31) and `node tests/e2e_ai_upload.mjs` (16).
5. `cd app && npm run package` → `app/dist/PhotoStudio.app`; copy to repo-level
   `PhotoStudio.app`, zip and DMG (see below).
6. Rebuild the Windows zip (see below) and record SHA-256 for all assets in
   `SHA256SUMS.txt`.
7. Create GitHub Release `v1.3.1` and upload:

   - `PhotoStudio-1.3.1-mac-x64.dmg`
   - `PhotoStudio-1.3.1-mac-x64.zip`
   - `PhotoStudio-1.3.1-win-x64.zip`
   - `SHA256SUMS.txt`

8. Verify the Release page links from README and check repository About / topics.
9. Run `node scripts/check-links.mjs` and `node scripts/check-hygiene.mjs`.

## 1.5.0 preflight additions

- `cd app && npm run build` — syntax checks now include `quick-fix.js` (24 top-level `app/*.js` modules).
- `node tests/test-p1.mjs` **61 / 61**, `node tests/test-tutorials.mjs` **18 / 18**,
  `node tests/e2e_best_photo.mjs` **43 / 43**, `node tests/e2e_ui_enhancements.mjs` **21 / 21**,
  `node tests/e2e_mcp_v11.mjs` **55 / 55**.
- Tool counts unchanged: **102 MCP / 51 in-app AI / 18 scene templates**.
- Both package scripts copy every top-level `app/*.js` via glob, so `quick-fix.js`
  is included automatically; verify it exists in the macOS and Windows payloads.
- Run the full existing suite before tagging; see `docs/VERIFICATION-1.5.0.md`.

## 1.6.0 preflight additions

- `cd app && npm run build` — syntax checks include `autosave.js` (25 top-level `app/*.js` modules).
- New/updated coverage: `node tests/test-autosave.mjs` **16 / 16**,
  `node tests/e2e_ui_autosave.mjs` **21 / 21**, `node tests/test-filters.mjs` **89 / 89**,
  `node tests/e2e_filters.mjs` **80 / 80**, `node tests/test-mcp-p2.mjs` **98 / 98**.
- Tool counts unchanged: **102 MCP / 51 in-app AI / 18 scene templates**.
- Both package scripts copy every top-level `app/*.js` via glob, so `autosave.js`
  is included automatically; verify it and the LUT filter payloads in both macOS
  and Windows builds.
- Regenerate `USER_MANUAL.pdf` from the updated HTML with ego lite and confirm it
  contains no local filesystem paths or stale version labels.
- Run the full existing suite before tagging; see `docs/VERIFICATION-1.6.0.md`.

## 1.3.1 preflight additions

- `node tests/test-updater.mjs` — **99 / 99**.
- `node tests/e2e_ui_updater.mjs` — **29 / 29**.
- New coverage: response-body timeout/cancel, spawn timeout, install-preparation failure recovery, discard of an in-flight download on skip, and concurrent check/download races.
- Run the real Electron `net.request` download against GitHub and record the
  result in `docs/VERIFICATION-UPDATER.md` / `docs/VERIFICATION-1.3.1.md`.
- Verify `app/updater.js`, `app/main.js` and `app/js/app.js` in both macOS and
  Windows payloads. Record the compatibility note that v1.3.0 and earlier must
  install v1.3.1 manually once when the old updater's TLS path is affected.

## 1.3.0 preflight additions

- `cd app && npm run build` — syntax checks include `tutorials.js`,
  `js/feature-workspace.js` and `js/feature-tutorials.js`.
- `cd app && npm run selftest` — **397 / 397** at 1440;
  `npm run selftest -- --size=1040x615` — **402 / 402**.
- `node tests/test-tutorials.mjs` — **13 / 13**.
- `node tests/test-ai-reasoning.mjs` — **19 / 19**.
- `node tests/e2e_ui_modes.mjs` — **25 / 25**.
- `node tests/e2e_ui_workspace_tutorials.mjs` — **21 / 21**.
- Run the full existing suite before tagging; keep the new payload files in
  both macOS and Windows builds.

## Build: macOS

```bash
cd app
npm ci
npm run package          # → app/dist/PhotoStudio.app
cd ..
ditto -c -k --sequesterRsrc --keepParent app/dist/PhotoStudio.app PhotoStudio-1.6.0-mac-x64.zip
```

DMG (staging folder with an `Applications` symlink):

```bash
mkdir -p /tmp/photostudio-dmg-stage
ditto app/dist/PhotoStudio.app /tmp/photostudio-dmg-stage/PhotoStudio.app
ln -sfn /Applications /tmp/photostudio-dmg-stage/Applications
hdiutil create -volname PhotoStudio -srcfolder /tmp/photostudio-dmg-stage -ov -format UDZO PhotoStudio-1.6.0-mac-x64.dmg
```

The packaged app is ad-hoc signed (`codesign --force --deep --sign -`).

## Build: Windows x64 (cross-build from macOS)

The release zip is built from the official Electron 45.8.2 `win32-x64` runtime:

1. Download `electron-v45.8.2-win32-x64.zip` (sha256
   `995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3`)
   from the Electron mirror and unzip into `PhotoStudio-win-x64/`.
2. Rename `electron.exe` → `PhotoStudio.exe`, remove `resources/default_app.asar`.
3. Copy the app payload into `resources/app/` — same list as `app/scripts/package-mac.sh`:
   all top-level `*.js` from `app/`, plus `index.html`, `styles.css`, `package.json`,
   `js/`, `assets/` and `recipes/`. Do not hand-maintain a module allow-list; new
   top-level runtime modules must be copied automatically.
   1.4.0 adds the P0/P1/P2 top-level modules (`runtime-state.js`, `workflow-pack.js`,
   `selection-v2.js`, `learning-loop.js`, `raw-bridge.js`, `metadata.js`,
   `generation-bridge.js`, `receipt.js`, `compliance.js`, `generation-tasks.js`,
   `annotation-v2.js`, `privacy-audit.js`, `catalog.js`) and their recipe/template
   payloads.
   1.2.0 adds `updater.js`, `filters.js` and `best-photo.js` (and `js/feature-filters.js` via `js/`);
   a Windows zip without them has no auto-update, filter gallery or best-photo picker.
   1.3.0 adds `tutorials.js` (plus `js/feature-workspace.js` and
   `js/feature-tutorials.js`, already under `js/`).
   1.3.1 updates `updater.js`, `main.js` and `js/app.js` for the proxy-aware
   downloader and restart-confirmation flow.
   1.5.0 adds `quick-fix.js` (safe one-click repair on flattened copies) and new
   offline SVG tutorial examples under `assets/tutorials/`; `selection-v2.js`,
   `learning-loop.js`, `tutorials.js` and `js/feature-*.js` were extended.
   1.6.0 adds `autosave.js` and extends `main.js` / `preload.js` / `js/app.js`
   for autosave recovery and close guards, plus `.cube` LUT storage and metadata
   IPC in `filters.js` / `main.js` / `preload.js` / `js/app.js`.
4. Copy runtime dependencies (`node_modules`, excluding `electron`, `playwright`,
   `playwright-core`, and `.bin`). 1.1.0 adds tesseract.js, tesseract.js-core,
   @tesseract.js-data/chi_sim, @tesseract.js-data/eng, ag-psd and pngjs
   (1.2.0 adds no new runtime dependencies).
   Verify `resources/app/node_modules/@tesseract.js-data` and `resources/app/assets/ocr`
   exist before zipping.
5. Optional icon/version patch with `resedit-cli@3.1.1` (the icon is
   `app/assets/PhotoStudio.ico`):

   ```bash
   npx --yes resedit-cli@3.1.1 PhotoStudio.exe --out PhotoStudio-patched.exe \
     --ignore-signed --delete-allicon --icon app/assets/PhotoStudio.ico \
     --file-description PhotoStudio --product-name PhotoStudio \
     --file-version 1.6.0.0 --product-version 1.6.0.0 \
     --internal-name PhotoStudio --original-filename PhotoStudio.exe
   ```

6. Add `README-Windows.md` / `README-Windows.txt` (copy `DOUBAO_MCP_GUIDE.md`),
   `MCP.md` and `mcp-config.example.json`, then zip the folder with `zip -r -q -X`.
7. **Test on a real Windows machine before calling the build supported.**

## Privacy / sample data notes

- `tests/fixtures/sample_board_red_boxes.png` is a **fully synthetic** sample
  board (fictional Starlight print collection; no real order or user data).
- `tests/fixtures/sample_replacement.png` is a synthetic STARFALL print cover
  made from the Unsplash-licensed demo nebula. Do not replace either fixture
  with a real customer screenshot or third-party product art.
- Never commit `agent-session.jsonl`, `build-activity.log`, raw screenshots,
  `app/shots/`, absolute local paths or API keys.
- Screenshots may show the demo nebula or the synthetic sample board only.
- `scripts/check-hygiene.mjs` scans tracked text files for `/Users/` and
  `/home/` paths.

## Post-release

- Keep `CHANGELOG.md` updated (Keep a Changelog style).
- When changing MCP tool names, update `MCP.md`, `USER_MANUAL.md` and regenerate
  `USER_MANUAL.html` / `.pdf` if needed.
- Run the full selftest + E2E suite before tagging a release.
