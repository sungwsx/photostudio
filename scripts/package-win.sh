#!/bin/bash
# Cross-build the Windows x64 zip from macOS using the official Electron runtime.
# Usage: bash scripts/package-win.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
VERSION="$(node -p "require('./app/package.json').version")"
ELECTRON_VERSION="45.8.2"
STAGE="$ROOT/dist/PhotoStudio-win-x64"
ZIP="PhotoStudio-${VERSION}-win-x64.zip"
CACHE="/tmp/electron-v${ELECTRON_VERSION}-win32-x64.zip"

if [ ! -f "$CACHE" ]; then
  echo "==> Downloading Electron ${ELECTRON_VERSION} win32-x64 runtime"
  curl -fL --retry 3 --max-time 600 -o "$CACHE" \
    "https://npmmirror.com/mirrors/electron/${ELECTRON_VERSION}/electron-v${ELECTRON_VERSION}-win32-x64.zip" \
    || curl -fL --retry 3 --max-time 600 -o "$CACHE" \
    "https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/electron-v${ELECTRON_VERSION}-win32-x64.zip"
fi

echo "==> Staging runtime"
rm -rf "$STAGE"; mkdir -p "$ROOT/dist"
unzip -q "$CACHE" -d "$STAGE"
mv "$STAGE/electron.exe" "$STAGE/PhotoStudio.exe"
rm -f "$STAGE/resources/default_app.asar"

echo "==> Adding PhotoStudio payload"
APPDIR="$STAGE/resources/app"; mkdir -p "$APPDIR"
cp app/*.js app/index.html app/styles.css app/package.json "$APPDIR/"
cp -R app/js app/assets app/recipes "$APPDIR/"
rsync -a --exclude electron --exclude playwright --exclude playwright-core --exclude .bin app/node_modules/ "$APPDIR/node_modules/"
rm -rf "$APPDIR/node_modules/electron" "$APPDIR/node_modules/.bin"

echo "==> Docs + MCP example"
cp README.md "$STAGE/README-Windows.md"
cp DOUBAO_MCP_GUIDE.md "$STAGE/README-Windows.txt"
cp MCP.md "$STAGE/MCP.md"
cat > "$STAGE/mcp-config.example.json" <<JSON
{
  "mcpServers": {
    "photostudio": {
      "command": "C:\\\\Program Files\\\\PhotoStudio-win-x64\\\\PhotoStudio.exe",
      "args": ["C:\\\\Program Files\\\\PhotoStudio-win-x64\\\\resources\\\\app\\\\mcp-stdio-bridge.js"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1"
      }
    }
  }
}
JSON

if command -v npx >/dev/null 2>&1; then
  echo "==> Patching icon/version with resedit-cli (best effort)"
  npx --yes resedit-cli@3.1.1 "$STAGE/PhotoStudio.exe" --out "$STAGE/PhotoStudio-patched.exe" \
    --ignore-signed --delete-allicon --icon app/assets/PhotoStudio.ico \
    --file-description PhotoStudio --product-name PhotoStudio \
    --file-version "${VERSION}.0" --product-version "${VERSION}.0" \
    --internal-name PhotoStudio --original-filename PhotoStudio.exe >/dev/null 2>&1 \
    && mv "$STAGE/PhotoStudio-patched.exe" "$STAGE/PhotoStudio.exe" \
    || echo "    (skipped: resedit-cli unavailable)"
fi

echo "==> Zipping"
rm -f "$ROOT/$ZIP"
( cd "$ROOT/dist" && zip -r -q -X "$ROOT/$ZIP" PhotoStudio-win-x64 )
ls -lh "$ROOT/$ZIP"
