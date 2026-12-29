import type { Point } from './geometry';
import type { Locale } from './i18n';
import type { Rect } from './types';

// Noms des canaux IPC. Les tâches suivantes y ajoutent leurs canaux.
export const IPC = {
  /** Réponse d'un renderer à une requête du main (voir requestRenderer). */
  rendererReply: 'renderer:reply',
  bubbleDragStart: 'bubble:drag-start',
  bubbleDragEnd: 'bubble:drag-end',
  bubbleResize: 'bubble:resize',
  bubbleSetCamera: 'bubble:set-camera',
  bubbleSetBlur: 'bubble:set-blur',
  bubbleSetBlurStrength: 'bubble:set-blur-strength',
  /** main → bulle : BlurQuality (modèle de détourage). */
  bubbleSetBlurQuality: 'bubble:set-blur-quality',
  /** main → bulle : BubbleLook (forme et contour). */
  bubbleSetLook: 'bubble:set-look',
  /** main → bulle : true = bulle invisible à l'écran (la caméra continue de filmer et d'enregistrer). */
  bubbleSetConcealed: 'bubble:set-concealed',
  /** main → bulle : true = caméra en 1080p si elle le peut (mode Webcam seule), sinon 720p. */
  bubbleSetFullHd: 'bubble:set-full-hd',
  webcamStartSegment: 'webcam:start-segment',
  webcamChunk: 'webcam:chunk',
  webcamStopSegment: 'webcam:stop-segment',
  webcamLost: 'webcam:lost',
  /** bulle → main : la caméra (deviceId) filme. */
  bubbleCameraReady: 'bubble:camera-ready',
  /** main → overlay : vue à afficher (OverlayView). */
  overlayView: 'overlay:view',
  /** overlay → main : `{ seq, rect }` (rect en coordonnées page, null = Échap). */
  overlaySelected: 'overlay:selected',
  /** overlay → main : `{ seq, zones }` (coordonnées page). */
  overlayBlurDone: 'overlay:blur-done',

  // Accueil : renderer → main (invoke)
  homeGetSettings: 'home:get-settings',
  homeSaveSettings: 'home:save-settings',
  homeListMics: 'home:list-mics',
  homeListDisplays: 'home:list-displays',
  homeListWindows: 'home:list-windows',
  homePickOutputDir: 'home:pick-output-dir',
  homeSelectZone: 'home:select-zone',
  homeEditBlur: 'home:edit-blur',
  homeGetZones: 'home:get-zones',
  homeSetCamera: 'home:set-camera',
  homeSetBackgroundBlur: 'home:set-background-blur',
  homeSetBlurStrength: 'home:set-blur-strength',
  homeSetBubbleLook: 'home:set-bubble-look',
  homeSetBlurQuality: 'home:set-blur-quality',
  homeStartRecording: 'home:start-recording',
  homeFinalizeSession: 'home:finalize-session',
  homeDiscardSession: 'home:discard-session',
  homeListUnfinished: 'home:list-unfinished',
  homeOpenFolder: 'home:open-folder',
  homePublishYoutube: 'home:publish-youtube',
  /** About window: AboutInfo, an UpdateAction, and a web link to open in the browser. */
  homeAbout: 'home:about',
  homeUpdateAction: 'home:update-action',
  homeOpenLink: 'home:open-link',
  /** Editor: info about the video just recorded, then export of the ranges to keep. */
  homeEditOpen: 'home:edit-open',
  homeEditExport: 'home:edit-export',
  /** Sound levels of the video open in the editor (null: it has no sound). */
  homeEditWaveform: 'home:edit-waveform',
  /** Editor: pick a video file to add to the timeline (null: the dialog was cancelled). */
  homeEditAddClips: 'home:edit-add-clips',
  /** Editor opened (true: the window grows to give the preview room) or left (false: it gets its size back). */
  homeEditLayout: 'home:edit-layout',
  /** Saisie d'un raccourci (Réglages) : true suspend les raccourcis globaux de l'appli, false les rétablit. */
  homeCaptureShortcuts: 'home:capture-shortcuts',
  // Accueil : main → renderer (événements émis par le contrôleur, Task 12)
  homeState: 'home:state',
  homeProgress: 'home:progress',
  homeDone: 'home:done',
  homeError: 'home:error',
  /** main → accueil : raccourci « démarrer » pressé (l'accueil démarre avec ses choix courants). */
  homeStartShortcut: 'home:start-shortcut',
  /** main → home: open the About window (menu, notification), and UpdateView at each change. */
  homeShowAbout: 'home:show-about',
  homeUpdate: 'home:update',

  /** main → barre : BarView. */
  controlbarView: 'controlbar:view',
  /** barre → main : BarButton cliqué. */
  controlbarAction: 'controlbar:action',
  controlbarDragStart: 'controlbar:drag-start',
  controlbarDragEnd: 'controlbar:drag-end',

  /** preload → main (synchrone) : AppInfo, lu avant le premier affichage de chaque fenêtre. */
  appInfo: 'app:info',
  /** main → toutes les fenêtres : nouvelle langue (Locale). */
  localeChanged: 'app:locale-changed',
} as const;

/** Informations de l'appli données à chaque fenêtre. */
export interface AppInfo { locale: Locale; version: string }

/** Requête main → renderer. */
export interface RendererRequest<P = unknown> { requestId: number; payload: P }
/** Réponse renderer → main sur `IPC.rendererReply`. */
export type RendererReply =
  | { requestId: number; ok: true; value: unknown }
  | { requestId: number; ok: false; error: string };

/**
 * Vue de la fenêtre overlay, en coordonnées page (origine = coin haut-gauche de la fenêtre).
 * `seq` identifie la vue : une réponse portant un autre `seq` est ignorée par le main.
 */
export type OverlayView =
  | { mode: 'hidden'; seq: number }
  | { mode: 'frames'; seq: number; zones: Rect[] }
  | { mode: 'select'; seq: number }
  | { mode: 'blur'; seq: number; zones: Rect[]; banner: Rect }    // banner : écran sous la souris
  | { mode: 'countdown'; seq: number; zones: Rect[]; digit: number; center: Point };
