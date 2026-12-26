#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")" && pwd)"
DEST="${HOME}/.gemini/config/plugins/neko-soul"
DATA_DIR="${EVOLUTION_DATA_DIR:-${HOME}/.local/share/evolution}"

mkdir -p "$DEST"
for f in plugin.json mcp_config.json hooks.json package.json README.md LICENSE; do
  [ -f "$REPO_ROOT/$f" ] && cp -f "$REPO_ROOT/$f" "$DEST/$f"
done

for d in assets hooks lib mcp rules scripts sidecars skills; do
  if [ -d "$REPO_ROOT/$d" ]; then
    rm -rf "$DEST/$d"
    cp -R "$REPO_ROOT/$d" "$DEST/$d"
  fi
done

mkdir -p "$DATA_DIR"
if [ ! -f "$DATA_DIR/evolution_draft.md" ]; then
  node --input-type=module -e "import { pathToFileURL } from 'node:url'; const m = await import(pathToFileURL(process.argv[1]).href); m.ensureDraftFile(process.argv[2]);" "$DEST/lib/evolution-paths.mjs" "$DATA_DIR/evolution_draft.md"
fi

echo "[OK] Installed neko-soul to: $DEST"
echo "[i] Memory database (preserved): ${HOME}/.gemini/antigravity/neko_memory/memory.db"
echo "[i] Evolution draft box: $DATA_DIR/evolution_draft.md"
echo "[i] Restart Antigravity or start a new conversation to activate Neko Soul."
