#!/bin/sh
# Builds the Chrome Web Store zip from the extension folder:
#   scripts/package.sh   ->   dist/Axis-sidebar-<version>.zip
set -e
cd "$(dirname "$0")/.."
version=$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' extension/manifest.json | head -1)
mkdir -p dist
out="dist/Axis-sidebar-$version.zip"
rm -f "$out"
(cd extension && zip -qrX "../$out" . -x "*.DS_Store" -x "__MACOSX/*")
echo "Wrote $out"
