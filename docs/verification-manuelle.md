# LoonyRec — vérifications à faire sur la vraie machine

Les agents n'ont jamais ouvert ta vraie webcam ni ton micro. Ils n'ont pas non plus pu tester avec de vrais clics souris (écran verrouillé), avec les deux écrans branchés, ou dans ton navigateur. Ces points restent donc à vérifier par toi. Commence par les **⭐**, ce sont ceux qui comptent pour la confidentialité et la synchro.

## Enregistrement

1. ⭐ **Clap test (synchro voix / bouche).** Plein écran sur l'écran HDMI, vrai micro, bulle avec flou, 30 s. Déplace la bulle et tape dans tes mains devant la caméra.
   - Dans la vidéo, la bulle est exactement là où elle était.
   - Le bruit du clap tombe sur l'image du clap.
   - Si tu sens un décalage (plus de ~45 ms), dis-le : on ajoutera un réglage de décalage audio.
2. **Pause 5 s puis reprise.** La pause n'apparaît pas dans la vidéo, et la durée correspond au temps enregistré.
3. ⭐ **Blur pendant l'enregistrement** (Ctrl+Maj+B). L'enregistrement se met en pause. Trace une zone sur un texte (une clé, un e-mail), puis reprends.
   - Le texte est illisible **dès la première image** qui suit.
   - Le cadre en pointillés n'est pas lisible.
   - Au Stop, les cadres disparaissent de l'écran.
4. **Zone sur l'écran du portable.** La bulle reste bloquée dans la zone, et la vidéo a la taille de la zone.
5. **Fenêtre (un terminal).** La vidéo correspond au rectangle du terminal, et le terminal passe au premier plan.
6. **Webcam seule.** Vidéo 1280×720 avec flou, sans fichier `_webcam`.
7. **Son de l'ordinateur activé.** Une vidéo YouTube s'entend en plus du micro.
8. ⭐ **Fichier `_webcam.mp4`.** Même durée que la vidéo principale (± 0,2 s), et la voix est synchro.
9. ⭐ **`kill -9` de l'appli en plein enregistrement.**
   - Relance l'appli : le bandeau de reprise apparaît. Clique « Finaliser » : un MP4 est produit.
   - Vérifie qu'aucun `ffmpeg` ne tourne encore après le kill : `pgrep -a ffmpeg` ne doit rien renvoyer.
10. **Écran HDMI débranché, plein écran.** La barre est cachée. Tu pilotes avec les raccourcis et l'icône de notification. Essaie aussi l'option « barre discrète ».
11. **`top` pendant un enregistrement plein écran avec Claude Code.** Claude Code doit rester fluide. Note la charge CPU (environ 1,6 cœur sur 8 mesuré avec la fausse caméra).
12. **Vrais clics sur la barre** (Pause, Reprendre, Blur, Stop). Le focus doit rester sur l'appli filmée. La barre se déplace en la glissant par sa partie gauche et garde sa place à l'enregistrement suivant.
13. **Notification « Vidéo prête »** avec le nom du fichier. « Ouvrir le dossier » fonctionne.
14. **Raccourcis Ctrl+Maj+R / P / B / C.** Ils fonctionnent quand une autre appli a le focus. Ctrl+Maj+R relance aussi un enregistrement depuis la vue « Vidéo prête ».
15. **Débrancher la caméra USB pendant un enregistrement.**
    - Un message s'affiche, la bulle disparaît (elle ne reste pas figée) et l'enregistrement continue.
    - En rebranchant la caméra puis en la re-sélectionnant, la bulle revient.

## Caméra et bulle

16. Ton visage apparaît dans le rond. La qualité du flou d'arrière-plan te convient : toi net, le fond flou, sans halo ni contour sale autour de la tête et des épaules. Bouge la tête et la main : le contour doit suivre sans trop scintiller.

## Fenêtre de sélection et cadres

17. Les vrais clics traversent les cadres en pointillés.
18. Après une sélection de zone ou une édition du flou, le focus revient à l'appli précédente.
19. Échap annule la sélection de zone, l'édition du flou et le compte à rebours.
20. ⭐ **Avec les deux écrans branchés**, la fenêtre de sélection couvre bien les deux écrans.
    - La sélection et les cadres fonctionnent à cheval sur HDMI et le portable.
    - Le compte à rebours est centré sur la zone filmée.

## Accueil et réglages

21. La « USB 2.0 Camera » apparaît avec son nom dans la liste.
22. « Changer… » ouvre le sélecteur de dossier, et le choix est conservé après un redémarrage.
23. Saisie d'un raccourci avec de vraies touches, puis « Enregistrer » : le nouveau raccourci marche tout de suite.
24. Un raccourci déjà pris par une autre appli affiche « Ce raccourci est déjà utilisé par une autre application ».
25. Les vignettes des fenêtres sont correctes, et les fenêtres de LoonyRec (bulle, barre, sélection) n'y figurent pas.

## Ajouts de décembre 2026 (bulle masquable, zone mémorisée, Annuler, webcam séparée)

32. **Masquer la bulle pendant un enregistrement plein écran** (Ctrl+Maj+C, bouton rond de la barre, ou menu de l'icône de notification).
    - La bulle disparaît de l'écran et de la vidéo principale ; les clics passent à travers son emplacement.
    - Le fichier `_webcam.mp4` reste continu (pas d'image figée pendant le passage masqué).
    - La réafficher fonctionne ; au prochain enregistrement, elle est de nouveau visible.
33. **Zone mémorisée.** Choisis une zone, ferme LoonyRec, relance : la zone est reprise (dimensions affichées). Débranche l'écran où elle se trouvait : elle n'est pas reprise.
34. **Annuler.** Un clic sur la croix affiche « Confirmer ? » ; sans second clic, le bouton redevient une croix au bout de 3 s. Un double clic ramène à l'accueil : aucun MP4 créé, aucune session à reprendre au redémarrage. Tester aussi en pause et pendant l'édition du flou.
35. **Réglage « Enregistrer aussi la caméra dans une vidéo séparée » décoché.** Plein écran + caméra : un seul MP4 (bulle visible dedans), l'assemblage est plus court. En mode « Webcam seule », la vidéo de la caméra est toujours produite.

36. **Forme de la bulle** (accueil, « Forme de la bulle caméra »). Cercle, Portrait 9:16 et Squircle : la bulle change aussitôt. En Portrait, la fenêtre devient plus haute que large et ne sort jamais de l'écran ni de la zone filmée. Déplacer et redimensionner (molette, poignée) dans chaque forme. Le choix est gardé après un redémarrage.
37. **Contour.** Le curseur « Contour » à 0 = pas de contour ; en le montant, un trait apparaît à l'intérieur du bord, de la même épaisseur sur les trois formes. Le sélecteur de couleur change la couleur en direct. Les deux réglages sont gardés après un redémarrage.
38. ⭐ Enregistre 10 s en plein écran avec une bulle Portrait et un contour : la forme et le contour sont dans le MP4, et `_webcam.mp4` reste une image 16:9 brute, sans forme ni contour.

39. **Forme Paysage 16:9.** La bulle devient plus large que haute (au plus 480×270), montre toute l'image de la caméra, se déplace, se redimensionne et reste dans l'écran ou la zone filmée.
40. **Qualité du détourage** (flou activé). Passer de Standard à Haute : après une à deux secondes, le contour autour de toi est plus propre (cheveux, dossier de chaise, étagère). Le journal de la bulle (`[bubble] … i/s, flou activé (qualité high)`) donne les images/s réelles, à comparer avec Standard. Le choix est grisé quand le flou est coupé et gardé après un redémarrage.
41. **Repli.** Renomme temporairement `selfie_multiclass_256x256.tflite` dans `src/renderer/public/mediapipe/`, choisis Haute : le journal indique « qualité Haute indisponible, repli sur Standard » et le flou continue de marcher.

## Extension Blur (dans ton navigateur Chromium)

Compile l'extension avec `npm run build:ext`. Ouvre ensuite `chrome://extensions`, active le mode développeur et clique « Charger l'extension non empaquetée » en choisissant le dossier `extension/dist`.

26. Alt+Maj+B affiche la barre « Sélectionner / Effacer / Terminé ».
27. Un clic sur un e-mail le floute. Un clic sur un lien ne navigue pas, et le lien est flouté.
28. « Terminé » retire la barre et le cadre, mais les éléments restent floutés.
29. Après un changement d'onglet aller-retour ou un scroll, le flou tient toujours.
30. Après un rechargement, le flou revient. S'il ne revient pas, le stockage de session n'est pas accessible et le flou n'est gardé qu'en mémoire.
31. ⭐ Enregistre 10 s avec LoonyRec : dans la vidéo, l'e-mail flouté est illisible.
