#!/usr/bin/env bash
set -euo pipefail

DEST="${HOME}/.gemini/config/plugins/neko-soul"
if [ -d "$DEST" ]; then
  rm -rf "$DEST"
  echo "[OK] Uninstalled neko-soul from: $DEST"
  echo "[i] Your local memory database (~/.gemini/antigravity/neko_memory/memory.db) and evolution draft box (~/.local/share/evolution) were preserved."
else
  echo "[i] neko-soul is not installed at: $DEST"
fi
