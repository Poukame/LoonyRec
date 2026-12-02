# my-loom — document de conception

Date : 2026-12-02
Statut : en attente de validation par l'utilisateur

## 1. Intention

Un outil d'enregistrement d'écran personnel, sur le modèle de Loom, avec les fonctions « premium » dont l'utilisateur a besoin, sans abonnement.

Usage réel : filmer du travail avec l'IA (Claude Code dans un terminal, applis desktop, parfois le navigateur) pour des vidéos YouTube en face caméra et des présentations de projets de portfolio. La vidéo sort en fichier local. Elle est ensuite soit publiée telle quelle si la prise est bonne, soit montée dans un logiciel de montage puis publiée (YouTube ou autre plateforme).

Ce qui compte le plus : **pouvoir enregistrer en une prise et obtenir directement une vidéo publiable**, identique à ce que l'utilisateur voyait pendant l'enregistrement (bulle caméra comprise), avec la possibilité de cacher des infos privées.

## 2. Contexte et contraintes

- Un seul utilisateur, usage personnel. Pas de distribution publique prévue.
- Linux Mint 22.3 Cinnamon, session **X11** (le compositeur Cinnamon est actif). Pas de support Wayland, Windows ou macOS requis.
- Navigateur : Chromium (pour l'extension Blur).
- Déjà installés : Node 24 (via nvm), ffmpeg (`/usr/bin/ffmpeg`), python3.
- Le dossier projet `/home/poukame/Coding/my-loom` est vide au départ.

## 3. Objectifs

### 3.1 Avant l'enregistrement (écran d'accueil)

- Choisir la **webcam** parmi celles détectées (ou « aucune caméra »).
- Choisir l'**entrée audio** (micro) parmi celles détectées (ou « aucun micro »).
- Option **son de l'ordinateur** (désactivée par défaut) : ajoute l'audio système, mixé avec le micro.
- Choisir le **mode d'enregistrement** :
  - **Plein écran** (choix de l'écran s'il y en a plusieurs) ;
  - **Une fenêtre** (choix dans la liste des fenêtres) ;
  - **Webcam seule** ;
  - **Une zone** que l'utilisateur trace à la souris sur l'écran.
- Bouton **Blur** visible sur l'accueil : permet de tracer des zones floutées avant de lancer l'enregistrement (voir 3.4).
- Bouton **Réglages** (voir 3.6).
- Les derniers choix (caméra, micro, mode, son système, taille/position de la bulle, flou d'arrière-plan) sont mémorisés d'une session à l'autre.

### 3.2 Bulle caméra

- Le visage de l'utilisateur s'affiche dans un **rond**, dans une fenêtre flottante toujours au premier plan, visible au-dessus de toutes les applis (terminal, VS Code, navigateur…).
- La bulle est **déplaçable** (glisser) et **redimensionnable**, avant et pendant l'enregistrement.
- **Flou d'arrière-plan** sélectionnable : l'arrière-plan derrière l'utilisateur est flouté, la personne reste nette (segmentation de personne, type MediaPipe). Au minimum : désactivé / activé. Niveaux d'intensité : au choix du builder.
- La bulle est visible dès que l'accueil est ouvert avec une caméra sélectionnée, pour se cadrer avant de lancer.
- Si « aucune caméra » : pas de bulle.

### 3.3 Enregistrement

- **Compte à rebours de 3 s** avant le début.
- **Pause / Reprendre** : les passages en pause n'apparaissent pas dans la vidéo finale (fichier continu).
- **Stop** : termine et écrit les fichiers.
- Une **barre de commandes** flottante : Pause/Reprendre, Stop, Blur, durée écoulée. Elle ne doit pas apparaître dans la vidéo, sauf si l'utilisateur a choisi l'option « barre discrète » (voir 10.1).
- **Raccourcis clavier globaux** (fonctionnent même quand l'appli n'a pas le focus) pour : démarrer/arrêter, pause/reprendre, Blur. Valeurs par défaut au choix du builder, modifiables dans les Réglages.

### 3.4 Blur — zones sur l'écran (dans l'appli desktop)

- L'utilisateur trace un ou plusieurs **rectangles** sur l'écran. Le contenu de ces rectangles est **flouté dans la vidéo**, assez fort pour qu'un texte (clé API, e-mail, chemin) soit illisible.
- Les zones sont **fixes** en coordonnées écran : elles ne suivent ni le scroll ni le déplacement des fenêtres. C'est accepté par l'utilisateur.
- Sur l'écran de l'utilisateur, la zone est signalée par un **cadre en pointillés** (pas de flou réel à l'écran). Ce cadre ne doit pas être lisible dans la vidéo.
- Accessible : depuis l'accueil (avant enregistrement), depuis la barre de commandes et par raccourci pendant l'enregistrement.
- **Pendant l'enregistrement, déclencher Blur met automatiquement l'enregistrement en pause**, le temps de tracer/supprimer des zones, puis l'utilisateur reprend. (Comme Loom : « select the blur icon to pause and blur ».) Ainsi aucune image non floutée n'est enregistrée pendant qu'il trace.
- On peut supprimer une zone individuellement et tout effacer.
- Les zones s'appliquent aux modes Plein écran, Zone et Fenêtre (en mode Fenêtre, coordonnées relatives à l'écran, appliquées à la partie correspondante de la fenêtre capturée — détail au builder). Sans objet en mode Webcam seule.

### 3.5 Blur — éléments web (extension Chromium)

Reprend le fonctionnement du « Blur » de Loom (capture fournie par l'utilisateur) :

- Extension Chromium (Manifest V3), indépendante de l'appli desktop : elle floute la **vraie page**, donc la capture d'écran récupère le flou sans communication entre les deux.
- Activation par l'icône de l'extension (et un raccourci). Une petite barre apparaît dans la page : **Select**, **Clear**, **Done**.
- En mode Select : survoler un élément le met en surbrillance, cliquer le floute ; recliquer un élément flouté retire son flou.
- Le flou est réel à l'écran **et** donc dans la vidéo.
- Les éléments restent floutés **quand on change d'onglet** et qu'on revient. Il suit le scroll (c'est l'élément qui est flouté).
- Persistance après rechargement de la page : au choix du builder (souhaitable, sans être exigée).
- Limite acceptée : certains sites à rendu particulier (canvas, Notion, Google Drive) peuvent ne pas fonctionner, comme chez Loom.

### 3.6 Réglages

- **Dossier de sortie** : par défaut `~/Desktop` (`/home/poukame/Desktop`, existe), modifiable via un sélecteur de dossier.
- **Raccourcis clavier** : modifiables (capture de la nouvelle combinaison, détection des conflits basique).

### 3.7 Fichiers produits

- **Vidéo finale** : MP4 (H.264 + AAC), 1080p, contenant exactement ce que l'utilisateur voyait : capture de l'écran/fenêtre/zone + bulle caméra à la position et à la taille où elle était (déplacements pendant l'enregistrement compris) + zones Blur floutées + audio. Publiable sans montage.
  - Si la source est plus grande que 1080p, réduire à 1080p ; si elle est plus petite (zone, fenêtre), garder sa taille native (pas d'agrandissement). Fréquence d'images : au choix du builder (30 fps convient).
  - En mode Webcam seule : la vidéo finale est la webcam plein cadre (rectangulaire), arrière-plan flouté si activé.
- **Webcam séparée** (bonus pour le montage) : un second MP4, webcam plein cadre rectangulaire, avec le flou d'arrière-plan tel qu'appliqué, même audio, **synchronisé** avec la vidéo finale (mêmes pauses retirées, même durée). Non produit en mode Webcam seule ni sans caméra. *(Choix proposé par Claude, validé par l'utilisateur.)*
- Nommage : horodaté, les deux fichiers clairement associés (ex. `my-loom_2026-12-02_14-30-05.mp4` et `my-loom_2026-12-02_14-30-05_webcam.mp4`).
- À la fin : notification ou petite fenêtre avec le nom du fichier et un bouton « Ouvrir le dossier ».

## 4. Non-objectifs

- Pas d'hébergement, de lien de partage, de compte ou de cloud.
- Pas de montage intégré (découpe, transitions), pas de transcription, pas de sous-titres.
- Pas d'annotations/dessin à l'écran.
- Pas de support Wayland, Windows, macOS, Firefox.

## 5. Anti-objectifs (échec même si « ça marche »)

- La vidéo finale ne correspond pas à ce que l'utilisateur voyait : bulle absente, au mauvais endroit, en double, ou mal synchronisée avec la voix.
- Une info masquée par une zone Blur est lisible, même sur une seule image (y compris au début/à la fin de l'enregistrement ou à la reprise après pause).
- Un enregistrement perdu en cas de crash ou de fermeture : les données doivent être écrites sur disque au fil de l'eau, et ce qui a été enregistré doit être récupérable.
- La barre de commandes (hors option « barre discrète ») ou les cadres en pointillés apparaissent lisiblement dans la vidéo publiée.
- L'outil est si lourd que l'appli filmée (terminal, Claude Code) devient saccadée.

## 6. Approches envisagées

1. **Appli desktop Electron + extension Chromium** — *retenue par l'utilisateur.* Chromium fournit nativement la sélection caméra/micro, la capture écran/fenêtre (X11), la segmentation de personne (MediaPipe en web), la composition sur canvas et l'enregistrement avec pause. Fenêtres transparentes, sans bordure et toujours au premier plan bien supportées sous X11/Cinnamon. Un seul langage (TypeScript/JS) pour l'appli et l'extension. Contrepartie : appli lourde (~150 Mo) et coût CPU/GPU de la composition en temps réel.
2. **Appli native Python ou Rust pilotant ffmpeg/GStreamer** — plus légère, encodage matériel plus simple, mais bulle déplaçable, tracé de zones, UI et flou d'arrière-plan à assembler à la main : plus long et plus fragile.
3. **OBS + plugins + panneau de commande maison** — enregistrement très solide, mais la bulle et les zones se règlent dans l'aperçu d'OBS et non directement à l'écran : contraire au « j'enregistre d'une traite comme je le vois ».

Écartée d'emblée : **Tauri**, car sous Linux il repose sur WebKitGTK, faible pour la capture d'écran et l'accès webcam.

Dans toutes les approches, le Blur d'éléments web passe par une extension Chromium.

## 7. Laissé au builder

- Structure du projet, outillage (bundler, framework UI ou non), tests.
- Détails du pipeline (format des flux bruts, moyen de capture, synchronisation) dans le cadre de 10.2, tant que les contraintes de 3.7 et 5 sont tenues (notamment l'écriture progressive sur disque).
- Comment obtenir la vidéo finale fidèle : capturer la bulle telle qu'elle est à l'écran ou la recomposer, à condition qu'elle n'apparaisse jamais en double et qu'elle soit présente dans tous les modes (y compris Fenêtre).
- Modèle de segmentation et réglages du flou d'arrière-plan ; type de flou des zones (gaussien, pixellisation) tant que le texte est illisible.
- Méthode de capture du son système (PulseAudio/PipeWire selon ce qu'utilise la machine).
- Raccourcis par défaut, design visuel de l'accueil, de la bulle et de la barre.
- Tailles min/max de la bulle.

## 8. Décisions prises par Claude (à vérifier par l'utilisateur)

- **Cadres pointillés des zones** : dessinés à l'intérieur du rectangle flouté, ils n'apparaissent dans la vidéo que comme une trace floue illisible. C'est acceptable.
- **Bulle hors de la zone capturée** (modes Fenêtre et Zone) : dans la vidéo, la bulle est ramenée au bord le plus proche, à l'intérieur de l'image. Elle n'est jamais coupée ni retirée. Le cadre de sortie ne s'agrandit pas.
- **Récupération après un crash** : les flux bruts sont écrits au fil de l'eau dans un dossier de travail. Au lancement suivant, l'appli détecte une session interrompue et propose de la finaliser (MP4 complet, bulle et flou appliqués). Un fichier brut non flouté peut exister temporairement sur le disque local ; il est supprimé une fois le MP4 final écrit. C'est acceptable (machine personnelle).

## 9. Machine cible (vérifié)

- 2 écrans en 1920×1080 : HDMI-1 (externe, à gauche) et eDP-1 (écran du portable, à droite).
- GPU Intel Iris Xe (TigerLake) : encodage matériel VAAPI possible. CPU 8 threads.

## 10. Décisions de l'utilisateur (après relecture)

### 10.1 Barre de commandes
- L'utilisateur filme en général **l'écran externe (HDMI-1)**. Par défaut, pendant l'enregistrement, la barre de commandes se place sur **un écran qui n'est pas enregistré** (le portable, eDP-1).
- Quand ce n'est pas possible (un seul écran branché, ou mode Plein écran sur l'écran où se trouve la barre), un réglage choisit le comportement :
  - **Cacher la barre** : elle disparaît pendant l'enregistrement ; pilotage par raccourcis clavier et par une icône dans la zone de notification (pause, reprendre, stop, Blur, état de l'enregistrement). *Valeur par défaut, choix de Claude.*
  - **Barre discrète** : une petite barre compacte reste à l'écran et apparaît donc dans la vidéo ; l'utilisateur l'accepte en choisissant cette option.
- En modes Fenêtre et Zone, la barre se place hors de la zone capturée quand c'est possible.

### 10.2 Assemblage de la vidéo
- **Assemblage à l'arrêt** : pendant l'enregistrement, on écrit les flux bruts (écran, webcam, audio) et un journal horodaté (positions/tailles de la bulle, zones Blur, pauses). Au Stop, ffmpeg assemble la vidéo finale et le fichier webcam.
- Prises typiques : **2 à 10 minutes**. Une attente après Stop est acceptée ; afficher une progression pendant l'assemblage. Utiliser l'encodage matériel (VAAPI, Iris Xe) si disponible, avec repli logiciel.
- Le flou d'arrière-plan de la webcam : appliqué en direct pour l'aperçu dans la bulle ; pour le fichier, le builder choisit de l'enregistrer déjà appliqué ou de le recalculer à l'assemblage, tant que le résultat correspond à ce que l'utilisateur voyait.
