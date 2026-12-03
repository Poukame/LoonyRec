import type { CaptureMode, DisplayInfo, Rect, Settings, Shortcuts } from './types';

/** Fenêtre proposée dans le mode Fenêtre (hors fenêtres de LoonyRec). */
export interface WindowInfo { xid: number; title: string; thumbnailDataUrl: string }

/** Demande de démarrage envoyée par l'accueil ; le contrôleur (Task 12) la traduit en RecordingConfig. */
export interface StartRequest {
  mode: CaptureMode;
  displayId: number | null;   // Plein écran
  windowXid: number | null;   // Fenêtre
  zone: Rect | null;          // Zone (coordonnées écran)
  cameraId: string | null;
  micName: string | null;
  systemAudio: boolean;
  backgroundBlur: boolean;
}

/** Modification des réglages envoyée par le renderer (`last.bubble` n'en fait pas partie). */
export interface SettingsPatch {
  outputDir?: string;
  shortcuts?: Partial<Shortcuts>;
  singleScreenBar?: Settings['singleScreenBar'];
  last?: Partial<Omit<Settings['last'], 'bubble'>>;
}

/** Résultat de saveSettings : `failedShortcuts` = refusés par le système. */
export type SaveResult =
  | { ok: true }
  | { ok: false; error: string; failedShortcuts: Array<keyof Shortcuts> };

export const SHORTCUT_TAKEN = 'Ce raccourci est déjà utilisé par une autre application';

/** Démarrage refusé : une sélection de zone ou une édition Blur est ouverte. */
export const OVERLAY_BUSY = 'Terminez d\'abord la sélection en cours.';

/** Écran par défaut : le dernier choisi (s'il existe encore), sinon le premier non interne, sinon le principal (le premier). */
export function defaultDisplayId(displays: DisplayInfo[], lastId: number | null): number | null {
  if (displays.length === 0) return null;
  if (lastId !== null && displays.some((d) => d.id === lastId)) return lastId;
  return (displays.find((d) => !d.internal) ?? displays[0]).id;
}

export interface SubPickers { display: boolean; windows: boolean; zone: boolean }

export function subPickers(mode: CaptureMode): SubPickers {
  return { display: mode === 'fullscreen', windows: mode === 'window', zone: mode === 'zone' };
}

/** Le bouton Démarrer est-il utilisable ? (Fenêtre : une fenêtre choisie ; Zone : une zone choisie.) */
export function canStart(mode: CaptureMode, sel: { windowXid: number | null; zone: Rect | null; cameraId: string | null }): boolean {
  if (mode === 'window') return sel.windowXid !== null;
  if (mode === 'zone') return sel.zone !== null;
  if (mode === 'webcam') return sel.cameraId !== null;
  return true;
}

/**
 * Raccourci « démarrer » : null si l'on peut démarrer avec les derniers choix, sinon le message
 * expliquant le choix à refaire (`windowGone` : la fenêtre choisie a disparu).
 */
export function shortcutStartBlocker(
  mode: CaptureMode, sel: { windowXid: number | null; zone: Rect | null; cameraId: string | null; windowGone: boolean },
): string | null {
  if (mode === 'window' && sel.windowXid === null) {
    return sel.windowGone ? 'La fenêtre choisie n\'existe plus : choisissez-en une autre.' : 'Pour démarrer avec le raccourci, choisissez d\'abord une fenêtre.';
  }
  if (mode === 'zone' && sel.zone === null) return 'Pour démarrer avec le raccourci, choisissez d\'abord une zone.';
  if (mode === 'webcam' && sel.cameraId === null) return 'Pour démarrer en mode Webcam seule, choisissez d\'abord une caméra.';
  return null;
}

const KEY_LABELS: Record<string, string> = { CommandOrControl: 'Ctrl', Shift: 'Maj', Alt: 'Alt', Super: 'Super' };
/** 'CommandOrControl+Shift+R' → 'Ctrl+Maj+R'. */
export function shortcutLabel(accelerator: string): string {
  return accelerator.split('+').map((p) => KEY_LABELS[p] ?? p).join('+');
}

export const SHORTCUT_NAMES: Record<keyof Shortcuts, string> = {
  startStop: 'Démarrer / arrêter',
  pauseResume: 'Pause / reprise',
  blur: 'Blur',
};

/** Message affiché sur l'accueil quand des raccourcis n'ont pas pu être inscrits. */
export function refusedShortcutsMessage(keys: Array<keyof Shortcuts>): string {
  const names = keys.map((k) => SHORTCUT_NAMES[k]).join(', ');
  return keys.length > 1
    ? `Ces raccourcis sont déjà utilisés par une autre application : ${names}.`
    : `${SHORTCUT_TAKEN} : ${names}.`;
}

export interface CaptureOutcome { shortcuts: Shortcuts; error: string | null }

/**
 * Applique une combinaison capturée (`accelerator` = résultat de keyEventToAccelerator, null si invalide)
 * au champ `field`. Une combinaison invalide laisse les raccourcis inchangés ; un doublon est appliqué
 * mais signalé (le message nomme l'autre action).
 */
export function applyCapturedShortcut(current: Shortcuts, field: keyof Shortcuts, accelerator: string | null): CaptureOutcome {
  if (accelerator === null) {
    return { shortcuts: current, error: 'Combinaison non valide : utilisez Ctrl, Alt ou Super avec une touche (Maj seule ne suffit pas), ou une touche F1 à F24.' };
  }
  const shortcuts = { ...current, [field]: accelerator };
  const other = (Object.keys(shortcuts) as Array<keyof Shortcuts>).find((k) => k !== field && shortcuts[k] === accelerator);
  return { shortcuts, error: other ? `Déjà utilisé pour « ${SHORTCUT_NAMES[other]} »` : null };
}

/** Message d'erreur par champ en doublon (clé absente = pas de problème). */
export function duplicateMessages(dups: Array<keyof Shortcuts>, s: Shortcuts): Partial<Record<keyof Shortcuts, string>> {
  const out: Partial<Record<keyof Shortcuts, string>> = {};
  for (const k of dups) {
    const other = (Object.keys(s) as Array<keyof Shortcuts>).find((o) => o !== k && s[o] === s[k]);
    if (other) out[k] = `Déjà utilisé pour « ${SHORTCUT_NAMES[other]} »`;
  }
  return out;
}

/** « Un enregistrement interrompu a été trouvé (2 décembre 2026 à 14:30). » */
export function recoveryBannerText(createdAtIso: string, locale = 'fr-FR'): string {
  const d = new Date(createdAtIso);
  if (Number.isNaN(d.getTime())) return 'Un enregistrement interrompu a été trouvé.';
  const date = d.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  return `Un enregistrement interrompu a été trouvé (${date} à ${time}).`;
}

/** Fusionne un changement dans `settings.last` sans toucher au reste. */
export function patchLast(s: Settings, patch: Partial<Settings['last']>): Settings {
  return { ...s, last: { ...s.last, ...patch } };
}

export function progressPercent(ratio: number): number {
  return Number.isFinite(ratio) ? Math.round(Math.min(1, Math.max(0, ratio)) * 100) : 0;
}

/** Nom de fichier d'un chemin (sans dossier). */
export function fileName(p: string): string {
  return p.slice(p.lastIndexOf('/') + 1);
}
