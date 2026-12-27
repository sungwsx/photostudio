#!/bin/bash
# Build dist/PhotoStudio.app from the installed Electron runtime.
# Usage: bash scripts/package-mac.sh   (or: npm run package)
# No extra tools are required beyond the Xcode command line tools (codesign, PlistBuddy).
set -euo pipefail
cd "$(dirname "$0")/.."

SRC="node_modules/electron/dist/Electron.app"
DIST="dist"
APP="$DIST/PhotoStudio.app"
ICNS="assets/PhotoStudio.icns"
VERSION="$(node -p "require('./package.json').version")"

if [ ! -d "$SRC" ]; then
  echo "Electron runtime not found at $SRC — run 'npm install' first." >&2
  exit 1
fi
if [ ! -f "$ICNS" ]; then
  echo "Icon not found at $ICNS" >&2
  exit 1
fi

echo "==> Copying Electron runtime"
rm -rf "$APP"
mkdir -p "$DIST"
cp -R "$SRC" "$APP"

echo "==> Renaming bundle executable"
mv "$APP/Contents/MacOS/Electron" "$APP/Contents/MacOS/PhotoStudio"
rm -f "$APP/Contents/Resources/default_app.asar"

echo "==> Adding PhotoStudio app payload"
APPDIR="$APP/Contents/Resources/app"
mkdir -p "$APPDIR"
cp -R main.js updater.js ai-harness.js mcp-server.js mcp-http.js ocr.js psd.js preload.js filters.js best-photo.js tutorials.js index.html styles.css package.json js assets recipes "$APPDIR/"

echo "==> Staging runtime dependencies (OpenAI Agents SDK)"
# Electron itself is the outer app bundle; only runtime node_modules belong in Resources/app.
rsync -a --exclude electron --exclude playwright --exclude playwright-core node_modules/ "$APPDIR/node_modules/"
rm -rf "$APPDIR/node_modules/electron"
# .bin contains a dangling install-electron symlink once electron is excluded; drop it before signing.
rm -rf "$APPDIR/node_modules/.bin"

echo "==> Installing icon"
cp "$ICNS" "$APP/Contents/Resources/PhotoStudio.icns"
rm -f "$APP/Contents/Resources/electron.icns"

echo "==> Updating Info.plist"
PL="$APP/Contents/Info.plist"
PB=/usr/libexec/PlistBuddy
$PB -c "Set :CFBundleDisplayName PhotoStudio" "$PL"
$PB -c "Set :CFBundleName PhotoStudio" "$PL"
$PB -c "Set :CFBundleExecutable PhotoStudio" "$PL"
$PB -c "Set :CFBundleIdentifier com.photostudio.local" "$PL"
$PB -c "Set :CFBundleIconFile PhotoStudio.icns" "$PL"
$PB -c "Set :CFBundleShortVersionString $VERSION" "$PL"
$PB -c "Set :CFBundleVersion $VERSION" "$PL"
$PB -c "Add :CFBundleGetInfoString string PhotoStudio $VERSION - local offline image editor" "$PL" 2>/dev/null || $PB -c "Set :CFBundleGetInfoString PhotoStudio $VERSION - local offline image editor" "$PL"
$PB -c "Set :LSApplicationCategoryType public.app-category.graphics-design" "$PL"
$PB -c "Set :LSMinimumSystemVersion 13.0" "$PL"
$PB -c "Delete :ElectronAsarIntegrity" "$PL" 2>/dev/null || true

echo "==> Ad-hoc code signing"
codesign --force --deep --sign - "$APP" >/dev/null
codesign --verify --deep --strict "$APP"

echo "==> Packaged: $APP"
du -sh "$APP" | awk '{print "    size: " $1}'
