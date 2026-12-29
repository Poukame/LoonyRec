import type { BlurQuality } from './blur';
import type { BubbleBorder, BubbleShape } from './bubble-look';
import type { Locale } from './i18n';
import type { Theme } from './theme';

export interface Rect { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }
export type CaptureMode = 'fullscreen' | 'window' | 'zone' | 'webcam';
export type CaptureEncoder = 'h264_vaapi' | 'libx264';
export type RecState = 'idle' | 'countdown' | 'recording' | 'paused' | 'blurEditing' | 'assembling';
export interface Shortcuts { startStop: string; pauseResume: string; blur: string; camera: string }
export interface Settings {
  /** Langue de l'interface (en_US par défaut). */
  language: Locale;
  /** Thème des fenêtres (celui du système par défaut). */
  theme: Theme;
  /** Look for a new version at startup and once a day. */
  checkUpdates: boolean;
  /** Last successful check (epoch ms), and last version announced by a notification. */
  lastUpdateCheck: number;
  notifiedVersion: string;
  outputDir: string;
  shortcuts: Shortcuts;
  singleScreenBar: 'hidden' | 'discreet';
  /** Enregistrer aussi la caméra dans une vidéo séparée (`_webcam.mp4`) ; toujours le cas en mode Webcam seule. */
  separateWebcamFile: boolean;
  /** Gain appliqué au micro pendant l'enregistrement, en dB (le son de l'ordinateur n'est pas modifié). */
  micGainDb: number;
  last: {
    cameraId: string | null; micName: string | null; systemAudio: boolean;
    mode: CaptureMode; displayId: number | null;
    bubble: { x: number; y: number; size: number }; backgroundBlur: boolean;
    /** Intensité du flou d'arrière-plan, 0–100. */
    blurStrength: number;
    /** Modèle de détourage du flou : standard (léger) ou haute qualité. */
    blurQuality: BlurQuality;
    /** Dernière zone choisie (mode Zone, coordonnées écran), gardée d'un lancement à l'autre. */
    zone: Rect | null;
    /** Forme de la bulle caméra (cercle, portrait 9:16, squircle). */
    bubbleShape: BubbleShape;
    /** Contour coloré de la bulle ; épaisseur 0 = aucun contour. */
    bubbleBorder: BubbleBorder;
  };
}
export interface DisplayInfo { id: number; bounds: Rect; internal: boolean; label: string }
