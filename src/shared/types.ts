import type { Locale } from './i18n';

export interface Rect { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }
export type CaptureMode = 'fullscreen' | 'window' | 'zone' | 'webcam';
export type CaptureEncoder = 'h264_vaapi' | 'libx264';
export type RecState = 'idle' | 'countdown' | 'recording' | 'paused' | 'blurEditing' | 'assembling';
export interface Shortcuts { startStop: string; pauseResume: string; blur: string; camera: string }
export interface Settings {
  /** Langue de l'interface (en_US par défaut). */
  language: Locale;
  outputDir: string;
  shortcuts: Shortcuts;
  singleScreenBar: 'hidden' | 'discreet';
  /** Enregistrer aussi la caméra dans une vidéo séparée (`_webcam.mp4`) ; toujours le cas en mode Webcam seule. */
  separateWebcamFile: boolean;
  last: {
    cameraId: string | null; micName: string | null; systemAudio: boolean;
    mode: CaptureMode; displayId: number | null;
    bubble: { x: number; y: number; size: number }; backgroundBlur: boolean;
    /** Intensité du flou d'arrière-plan, 0–100. */
    blurStrength: number;
    /** Dernière zone choisie (mode Zone, coordonnées écran), gardée d'un lancement à l'autre. */
    zone: Rect | null;
  };
}
export interface DisplayInfo { id: number; bounds: Rect; internal: boolean; label: string }
