import type { Point } from './geometry';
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
  webcamStartSegment: 'webcam:start-segment',
  webcamChunk: 'webcam:chunk',
  webcamStopSegment: 'webcam:stop-segment',
  webcamLost: 'webcam:lost',
  /** main → overlay : vue à afficher (OverlayView). */
  overlayView: 'overlay:view',
  /** overlay → main : `{ seq, rect }` (rect en coordonnées page, null = Échap). */
  overlaySelected: 'overlay:selected',
  /** overlay → main : `{ seq, zones }` (coordonnées page). */
  overlayBlurDone: 'overlay:blur-done',
} as const;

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
