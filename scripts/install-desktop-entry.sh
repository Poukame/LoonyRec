#!/usr/bin/env bash
# Construit LoonyRec et installe son lanceur dans le menu des applications.
# Idempotent : peut être relancé à volonté, le fichier .desktop est réécrit.
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
DESKTOP_FILE="$APPS_DIR/LoonyRec.desktop"
# Ancien lanceur (nom précédent de l'appli) : retiré pour ne pas laisser deux entrées.
rm -f "$APPS_DIR/my-loom.desktop"
NODE_BIN_DIR="$(dirname "$(command -v node)")"

cd "$PROJECT_DIR"
npm run build

mkdir -p "$APPS_DIR"
# Le lanceur graphique n'hérite pas du PATH du shell (nvm, etc.) : on y ajoute le dossier de node.
cat > "$DESKTOP_FILE" <<DESKTOP
[Desktop Entry]
Type=Application
Name=LoonyRec
Comment=Enregistreur d'écran personnel
Path=$PROJECT_DIR
Exec=env PATH=$NODE_BIN_DIR:/usr/local/bin:/usr/bin:/bin "$PROJECT_DIR/node_modules/.bin/electron-vite" preview
Icon=$PROJECT_DIR/resources/tray-rec.png
Categories=AudioVideo;
Terminal=false
StartupNotify=false
StartupWMClass=LoonyRec
DESKTOP
chmod 644 "$DESKTOP_FILE"

if command -v desktop-file-validate >/dev/null 2>&1; then
  desktop-file-validate "$DESKTOP_FILE"
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" || true
fi

echo "Lanceur installé : $DESKTOP_FILE"
