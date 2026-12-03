# my-loom

Enregistreur d'écran personnel pour Linux/X11, à la Loom : plein écran, fenêtre ou zone, bulle webcam avec flou d'arrière-plan, micro et son système, zones de flou (Blur) et sortie MP4. Tout reste en local, sans compte ni cloud.

## Prérequis

- Linux avec X11 (testé sur Linux Mint 22 Cinnamon)
- `ffmpeg`, `pactl`, `xdotool`, `xwininfo`, `setpriv`
- Node.js et npm

## Installation

```sh
npm install
# Si le binaire d'Electron n'a pas été téléchargé :
node node_modules/electron/install.js
```

## Lancement

- `npm run dev` : mode développement.
- `npm start` : lance l'application construite (`npm run build` d'abord).
- `scripts/install-desktop-entry.sh` : construit l'application et installe le lanceur « my-loom » dans le menu des applications (`~/.local/share/applications/my-loom.desktop`). Le script peut être relancé sans risque.

## Raccourcis par défaut

Modifiables dans les réglages.

| Action | Raccourci |
| --- | --- |
| Démarrer / arrêter | `CommandOrControl+Shift+R` |
| Pause / reprendre | `CommandOrControl+Shift+P` |
| Blur | `CommandOrControl+Shift+B` |

## Fichiers

- Les vidéos finales vont dans le dossier de sortie, par défaut `~/Desktop`, modifiable dans les réglages. Noms : `my-loom_AAAA-MM-JJ_HH-MM-SS.mp4` (et `..._webcam.mp4` pour la webcam).
- Les fichiers bruts de session sont écrits au fil de l'eau dans `~/.config/my-loom/sessions/<id>/`. Ils ne sont supprimés qu'après l'écriture réussie des MP4 finaux.
- Reprise après plantage : si l'application s'arrête en cours d'enregistrement, les fichiers bruts restent en place et la session peut être récupérée.

## Blur

Deux modes :

- **Zones d'écran** : des rectangles (visibles en pointillés pendant l'enregistrement, jamais dans la vidéo) dont le contenu est flouté. Blur met l'enregistrement en pause pour modifier les zones, de sorte qu'aucune image non floutée ne sorte.
- **Extension Chromium « my-loom Blur »** : floute des éléments de page (voir la section suivante).

## Extension Blur

1. `npm run build:ext` produit `extension/dist/`.
2. Dans Chromium : `chrome://extensions`, activer le mode développeur, « Charger l'extension non empaquetée », choisir `extension/dist`.
3. `Alt+Shift+B` (ou clic sur l'icône) ouvre la barre : cliquer un élément le floute, le recliquer retire le flou, « Effacer » retire tout, « Terminé » (ou Échap) ferme la barre en gardant les flous. Les flous sont mémorisés par page pour la session du navigateur.

Limites : les sites dessinés dans un `<canvas>` ne sont pas floutables élément par élément, et le contenu à l'intérieur d'un shadow DOM n'est pas géré. En mode sélection, les clics sont interceptés en phase de capture sur `window` ; un écouteur que la page aurait enregistré avant sur `window` en capture ne peut pas être entièrement bloqué.

## Développement

- `MYLOOM_FAKE_MEDIA=1` : caméra et micro factices (développement uniquement).
- `npm test` : tests unitaires et d'intégration (vitest).
- `npm run typecheck` : vérification TypeScript.
