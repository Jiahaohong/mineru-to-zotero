#!/usr/bin/env bash
set -euo pipefail

PLUGIN_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$PLUGIN_DIR"

VERSION="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' manifest.json | head -n1)"
if [[ -z "$VERSION" ]]; then
  echo "Failed to read version from manifest.json" >&2
  exit 1
fi

OUTPUT="mineru-to-zotero-${VERSION}.xpi"
FILES=(
  manifest.json bootstrap.js core.js document-parser.js
  preferences.xhtml preferences.js preferences.css prefs.js
  icon.svg icon16.svg locale updates.json README.md LICENSE
)

TEMP_OUTPUT="${OUTPUT}.tmp"
bsdtar --format zip -cf "$TEMP_OUTPUT" "${FILES[@]}"
mv "$TEMP_OUTPUT" "$OUTPUT"
echo "Built: $PLUGIN_DIR/$OUTPUT"
