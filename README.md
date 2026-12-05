# LoonyRec

Enregistreur d'écran personnel pour Linux/X11, à la Loom : plein écran, fenêtre ou zone, bulle webcam avec flou d'arrière-plan (intensité réglable par un curseur sous « Flouter l'arrière-plan »), micro et son système, zones de flou (Blur) et sortie MP4. Tout reste en local, sans compte ni cloud.

## Prérequis

- Linux avec X11 (testé sur Linux Mint 22 Cinnamon)
- `ffmpeg`, `pactl`, `xdotool`, `xwininfo`, `setpriv`
  - `setpriv` (paquet util-linux) lie les ffmpeg à l'application : si elle plante, la capture s'arrête et l'assemblage en cours est tué. Sans lui, l'application fonctionne mais un ffmpeg pourrait survivre à un plantage (avertissement dans le journal).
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
- `scripts/install-desktop-entry.sh` : construit l'application et installe le lanceur « LoonyRec » dans le menu des applications (`~/.local/share/applications/LoonyRec.desktop`). Le script peut être relancé sans risque. Le lanceur retient le dossier de la version de Node.js utilisée : **relancer le script après un changement de version de Node** (nvm, mise à jour), sinon le lanceur ne démarre plus.
- `npm run dist:appimage` : produit `dist/LoonyRec-<version>-x86_64.AppImage`, un fichier unique qui se lance sans Node.js ni dossier de code (`chmod +x` puis double-clic, ou `./LoonyRec-…AppImage`). Les outils système listés dans les prérequis (`ffmpeg`, `pactl`, `xdotool`, `xwininfo`, `setpriv`) restent nécessaires. Il faut aussi `libfuse2` (paquet `libfuse2t64` sur Mint 22 / Ubuntu 24.04) ; sans lui, lancer avec `--appimage-extract-and-run`. Réglages et sessions sont les mêmes qu'en développement (`~/.config/LoonyRec/`).
- **Écrans** : la disposition des écrans est lue au démarrage. Après avoir branché ou débranché un écran, **redémarrer l'application**.

## Raccourcis par défaut

Modifiables dans les réglages. Un raccourci doit comporter Ctrl, Alt ou Super (Maj seule ne suffit pas, elle gênerait la frappe), sauf les touches F1 à F24. Pendant la saisie d'un raccourci dans les réglages, les raccourcis de l'application sont suspendus.

| Action | Raccourci |
| --- | --- |
| Démarrer / arrêter | `CommandOrControl+Shift+R` |
| Pause / reprendre | `CommandOrControl+Shift+P` |
| Blur | `CommandOrControl+Shift+B` |

## Pendant l'enregistrement

- **Barre de commandes** (Pause/Reprendre, Blur, Stop) : placée hors de la zone filmée (sur un autre écran, ou à côté de la zone sur le même écran), elle n'apparaît pas dans la vidéo. Elle se déplace en la glissant par sa partie gauche (poignée, point rouge, durée) ; la position choisie est reprise aux enregistrements suivants jusqu'à la fermeture de l'appli. Attention : si vous la glissez dans la zone filmée, elle sera dans la vidéo.
- **Pas de place hors de la zone filmée** (plein écran avec un seul écran, par exemple) : selon le réglage « Quand la barre ne peut pas aller sur un autre écran » :
  - « Cacher la barre » (par défaut) : pas de barre ; utiliser les raccourcis ou le menu de l'icône LoonyRec de la zone de notification (Pause/Reprendre, Blur, Arrêter) ;
  - « Barre discrète » : une petite barre d'icônes dans le coin bas-droit de la zone filmée. Elle **apparaît dans la vidéo**.
- L'icône de la zone de notification est présente pendant tout l'enregistrement, quelle que soit la barre.

## Fichiers

- Les vidéos finales vont dans le dossier de sortie, par défaut `~/Desktop`, modifiable dans les réglages. Noms : `LoonyRec_AAAA-MM-JJ_HH-MM-SS.mp4` (et `..._webcam.mp4` pour la webcam).
- Les fichiers bruts de session sont écrits au fil de l'eau dans `~/.config/LoonyRec/sessions/<id>/` (dossier lisible par vous seul). Au premier lancement sous le nom LoonyRec, les réglages et les sessions inachevées de l'ancien dossier `~/.config/my-loom/` sont repris automatiquement. **Ils ne sont pas floutés** : les zones Blur ne sont appliquées qu'à l'assemblage. Ils sont supprimés après l'écriture réussie des MP4 finaux ; en cas d'échec ils sont conservés (à finaliser ou supprimer depuis l'accueil).
- Reprise après plantage : si l'application s'arrête en cours d'enregistrement, les fichiers bruts restent en place et la session peut être récupérée depuis l'accueil. Une session sans aucun segment (arrêt juste après le compte à rebours) est supprimée au démarrage.
- Assemblage : avec l'encodeur matériel (VAAPI) en échec, l'assemblage est relancé automatiquement en encodage logiciel (libx264).

## Blur

Deux modes :

- **Zones d'écran** : des rectangles dont le contenu est pixellisé puis flouté (blocs proportionnels à la taille de la zone). Leurs cadres en pointillés restent visibles à l'écran pendant l'enregistrement ; ils sont filmés mais, étant dans la zone, n'apparaissent dans la vidéo que comme une trace floue illisible. Blur met l'enregistrement en pause pour modifier les zones, de sorte qu'aucune image non floutée ne sorte. Démarrer est impossible tant qu'une sélection de zone ou une édition Blur est ouverte. À l'arrêt de l'enregistrement, les zones disparaissent de l'écran et ne sont pas reprises pour l'enregistrement suivant.
- **Extension Chromium « LoonyRec Blur »** : floute des éléments de page (voir la section suivante).

## Extension Blur

1. `npm run build:ext` produit `extension/dist/`.
2. Dans Chromium : `chrome://extensions`, activer le mode développeur, « Charger l'extension non empaquetée », choisir `extension/dist`.
3. `Alt+Shift+B` (ou clic sur l'icône) ouvre la barre : cliquer un élément le floute, le recliquer retire le flou, « Effacer » retire tout, « Terminé » (ou Échap) ferme la barre en gardant les flous. Les flous sont mémorisés par page pour la session du navigateur.

Le flou est appliqué par une feuille de style injectée dès le début du chargement de la page : un élément re-rendu par la page est flouté dès son affichage.

Limites : les sites dessinés dans un `<canvas>` ne sont pas floutables élément par élément, et le contenu à l'intérieur d'un shadow DOM n'est pas géré. En mode sélection, les clics sont interceptés en phase de capture sur `window` ; un écouteur que la page aurait enregistré avant sur `window` en capture ne peut pas être entièrement bloqué.

## Développement

- `MYLOOM_FAKE_MEDIA=1` : caméra et micro factices (développement uniquement).
- `npm test` : tests unitaires et d'intégration (vitest).
- `npm run typecheck` : vérification TypeScript.
