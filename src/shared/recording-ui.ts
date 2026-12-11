import { clampRectInside, placeControlBar } from './geometry';
import type { DisplayInfo, Rect, RecState, Settings, Size } from './types';

/** Barre de commandes complète et variante discrète (icônes seules). */
export const BAR_SIZE: Size = { w: 450, h: 48 };
export const DISCREET_BAR_SIZE: Size = { w: 204, h: 32 };
const DISCREET_MARGIN = 12;

/** Ce que la barre, le tray et les raccourcis peuvent demander. */
export type ControlInput = 'startStop' | 'pauseResume' | 'blur' | 'stop' | 'camera' | 'cancel';
export type ControlAction = 'start' | 'stop' | 'pause' | 'resume' | 'blur' | 'toggleCamera' | 'cancel';
/** Boutons de la barre (renderer → main). */
export type BarButton = 'pauseResume' | 'blur' | 'stop' | 'camera' | 'cancel';
/** Bulle caméra de l'enregistrement : aucune (pas de caméra), affichée ou masquée. */
export type BubbleView = 'none' | 'shown' | 'hidden';
/** État affiché par la barre (main → renderer). */
export interface BarView { state: RecState; elapsedMs: number; compact: boolean; bubble: BubbleView }

/**
 * Où mettre la barre : position de la barre complète (hors capture), 'discreet' (variante compacte dans
 * la capture, réglage « barre discrète ») ou null (pas de barre : raccourcis + icône de notification).
 */
export function decideBarPlacement(
  displays: DisplayInfo[], capture: Rect | null, singleScreenBar: Settings['singleScreenBar'],
): { x: number; y: number } | 'discreet' | null {
  const p = placeControlBar(displays, capture, BAR_SIZE);
  if (p) return p;
  return singleScreenBar === 'discreet' ? 'discreet' : null;
}

/** Variante discrète : coin bas-droit de la capture, à l'intérieur. */
export function discreetBarPosition(capture: Rect): { x: number; y: number } {
  const want = {
    x: capture.x + capture.w - DISCREET_BAR_SIZE.w - DISCREET_MARGIN,
    y: capture.y + capture.h - DISCREET_BAR_SIZE.h - DISCREET_MARGIN,
    ...DISCREET_BAR_SIZE,
  };
  const r = clampRectInside(want, capture);
  return { x: r.x, y: r.y };
}

export interface RecordingUi {
  /** Accueil affiché (masqué du compte à rebours à l'arrêt, réaffiché pour l'assemblage). */
  homeVisible: boolean;
  /** Barre (si placée) et icône de notification présentes. */
  controls: boolean;
  trayIcon: 'rec' | 'idle';
  /** Ce que fait le bouton Pause/Reprendre (son libellé est traduit à l'affichage). */
  pauseAction: 'pause' | 'resume';
  canPauseResume: boolean;
  canBlur: boolean;
  canStop: boolean;
  /** Masquer / réafficher la bulle caméra (s'il y en a une). */
  canToggleCamera: boolean;
  /** Abandonner l'enregistrement (rien n'est gardé). */
  canCancel: boolean;
}

const LIVE: RecState[] = ['recording', 'paused', 'blurEditing'];

export function uiForState(s: RecState): RecordingUi {
  return {
    homeVisible: s === 'idle' || s === 'assembling',
    controls: LIVE.includes(s),
    trayIcon: s === 'recording' ? 'rec' : 'idle',
    pauseAction: s === 'paused' || s === 'blurEditing' ? 'resume' : 'pause',
    canPauseResume: s === 'recording' || s === 'paused',
    canBlur: s === 'recording' || s === 'paused',
    canStop: s === 'countdown' || LIVE.includes(s),
    canToggleCamera: LIVE.includes(s),
    canCancel: LIVE.includes(s),
  };
}

/** Action à exécuter pour une commande (raccourci, barre, tray) dans l'état courant ; null = ignorée. */
export function actionFor(input: ControlInput, s: RecState): ControlAction | null {
  const ui = uiForState(s);
  switch (input) {
    case 'startStop': return s === 'idle' ? 'start' : ui.canStop ? 'stop' : null;
    case 'stop': return ui.canStop ? 'stop' : null;
    case 'pauseResume': return s === 'recording' ? 'pause' : s === 'paused' ? 'resume' : null;
    case 'blur': return ui.canBlur ? 'blur' : null;
    case 'camera': return ui.canToggleCamera ? 'toggleCamera' : null;
    case 'cancel': return ui.canCancel ? 'cancel' : null;
  }
}

/** Durée écoulée « mm:ss » (les minutes continuent au-delà de 59). */
export function formatElapsed(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const p2 = (n: number): string => String(n).padStart(2, '0');
  return `${p2(Math.floor(total / 60))}:${p2(total % 60)}`;
}
