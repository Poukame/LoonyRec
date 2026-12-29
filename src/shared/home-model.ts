import { MIN_PIECE, type ClipRange, type Range } from './edit-model';
import { bcp47, t, type MessageKey } from './i18n';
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
  language?: Settings['language'];
  theme?: Settings['theme'];
  checkUpdates?: boolean;
  outputDir?: string;
  shortcuts?: Partial<Shortcuts>;
  singleScreenBar?: Settings['singleScreenBar'];
  separateWebcamFile?: boolean;
  micGainDb?: number;
  last?: Partial<Omit<Settings['last'], 'bubble'>>;
}

/** Résultat de saveSettings : `failedShortcuts` = refusés par le système. */
export type SaveResult =
  | { ok: true }
  | { ok: false; error: string; failedShortcuts: Array<keyof Shortcuts> };

/** Raccourci refusé par le système (déjà pris par une autre application). */
export const shortcutTaken = (): string => t('shortcut.taken');

/** Démarrage refusé : une sélection de zone ou une édition Blur est ouverte. */
export const overlayBusy = (): string => t('start.overlayBusy');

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
    return sel.windowGone ? t('start.windowGone') : t('start.chooseWindow');
  }
  if (mode === 'zone' && sel.zone === null) return t('start.chooseZone');
  if (mode === 'webcam' && sel.cameraId === null) return t('start.chooseCamera');
  return null;
}

const keyLabel = (part: string): string =>
  ({ CommandOrControl: 'Ctrl', Shift: t('key.shift'), Alt: 'Alt', Super: 'Super' } as Record<string, string>)[part] ?? part;
/** 'CommandOrControl+Shift+R' → 'Ctrl+Shift+R' (« Maj » en français). */
export function shortcutLabel(accelerator: string): string {
  return accelerator.split('+').map(keyLabel).join('+');
}

const SHORTCUT_KEYS: Record<keyof Shortcuts, MessageKey> = {
  startStop: 'shortcut.startStop',
  pauseResume: 'shortcut.pauseResume',
  blur: 'shortcut.blur',
  camera: 'shortcut.camera',
};
/** Actions à raccourci, dans l'ordre d'affichage. */
export const SHORTCUT_FIELDS = Object.keys(SHORTCUT_KEYS) as Array<keyof Shortcuts>;
export const shortcutName = (k: keyof Shortcuts): string => t(SHORTCUT_KEYS[k]);

/** Message affiché sur l'accueil quand des raccourcis n'ont pas pu être inscrits. */
export function refusedShortcutsMessage(keys: Array<keyof Shortcuts>): string {
  const names = keys.map(shortcutName).join(', ');
  return t(keys.length > 1 ? 'shortcut.takenMany' : 'shortcut.takenOne', { names });
}

export interface CaptureOutcome { shortcuts: Shortcuts; error: string | null }

/**
 * Applique une combinaison capturée (`accelerator` = résultat de keyEventToAccelerator, null si invalide)
 * au champ `field`. Une combinaison invalide laisse les raccourcis inchangés ; un doublon est appliqué
 * mais signalé (le message nomme l'autre action).
 */
export function applyCapturedShortcut(current: Shortcuts, field: keyof Shortcuts, accelerator: string | null): CaptureOutcome {
  if (accelerator === null) {
    return { shortcuts: current, error: t('shortcut.invalid') };
  }
  const shortcuts = { ...current, [field]: accelerator };
  const other = (Object.keys(shortcuts) as Array<keyof Shortcuts>).find((k) => k !== field && shortcuts[k] === accelerator);
  return { shortcuts, error: other ? t('shortcut.duplicate', { name: shortcutName(other) }) : null };
}

/** Message d'erreur par champ en doublon (clé absente = pas de problème). */
export function duplicateMessages(dups: Array<keyof Shortcuts>, s: Shortcuts): Partial<Record<keyof Shortcuts, string>> {
  const out: Partial<Record<keyof Shortcuts, string>> = {};
  for (const k of dups) {
    const other = (Object.keys(s) as Array<keyof Shortcuts>).find((o) => o !== k && s[o] === s[k]);
    if (other) out[k] = t('shortcut.duplicate', { name: shortcutName(other) });
  }
  return out;
}

/** « An interrupted recording was found (December 2, 2026 at 02:30 PM). », dans la langue courante. */
export function recoveryBannerText(createdAtIso: string, locale = bcp47()): string {
  const d = new Date(createdAtIso);
  if (Number.isNaN(d.getTime())) return t('recovery.foundNoDate');
  const date = d.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  return t('recovery.found', { date, time });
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

/** What the editor needs to show the video that was just recorded. */
export interface EditOpenInfo {
  /** null: standalone editor, which opens empty (videos are added to it). */
  mediaUrl: string | null;
  durationSec: number;
  hasWebcam: boolean;
  /** Name the exported file gets unless the user types another one (without `.mp4`). */
  suggestedName: string;
}

/** Volume of the exported sound, in percent (100 = unchanged, 0 = muted). */
export const EDIT_VOLUME_MAX = 400;
export const EDIT_VOLUME_DEFAULT = 100;

/** Choices made in the editor besides the cuts. */
export interface EditExportOptions {
  /** File name without `.mp4`; null: the suggested name. */
  name: string | null;
  /** 0 to EDIT_VOLUME_MAX. */
  volume: number;
}

/** Longest file name accepted, in bytes: leaves room for `_webcam`, a number and `.part.mp4` under the usual 255. */
const MAX_NAME_BYTES = 200;

/** File name typed in the editor, without `.mp4`; null when left empty. Throws when it cannot be a file name. */
export function cleanOutputName(raw: string): string | null {
  const name = raw.trim().replace(/\.mp4$/i, '').trim();
  if (name === '') return null;
  if (name.startsWith('.') || /[/\\\u0000-\u001f\u007f]/.test(name) || new TextEncoder().encode(name).length > MAX_NAME_BYTES) {
    throw new Error(t('error.invalidName'));
  }
  return name;
}

/** Checks the export options sent by the editor. */
export function validateExportOptions(raw: unknown): EditExportOptions {
  const { name, volume } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  if (name !== null && typeof name !== 'string') throw new Error(t('error.invalidName'));
  if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0 || volume > EDIT_VOLUME_MAX) {
    throw new Error(t('error.invalidSetting', { what: t('editor.volume') }));
  }
  return { name: name === null ? null : cleanOutputName(name), volume };
}

/** A video added in the editor (its path stays in the main process; the renderer only knows its id). */
export interface AddedClipInfo { id: string; name: string; durationSec: number; hasAudio: boolean; mediaUrl: string }

/** Videos added in one go, in order, and the names of the files that could not be used. */
export interface AddClipsResult { clips: AddedClipInfo[]; failed: string[] }

/** Paths sorted by file name the way people number them: `clip 2` before `clip 10`. */
export function sortByName(paths: string[]): string[] {
  const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return [...paths].sort((a, b) => order.compare(fileName(a), fileName(b)));
}

/** Sound level of the video for the editor's waveform: one byte (0 = silence, 255 = full scale) per 1/peaksPerSec s. */
export interface WaveformData { peaksPerSec: number; peaks: Uint8Array }

/**
 * Ranges to keep, sent by the editor: finite, ordered, not overlapping, each at least MIN_PIECE long,
 * inside the video (a rounding overshoot of 10 ms is clamped). Anything else throws.
 */
export function validateRanges(raw: unknown, duration: number): Range[] {
  const invalid = (): Error => new Error(t('error.invalidRanges'));
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 1000) throw invalid();
  let prevEnd = 0;
  return raw.map((r: unknown) => {
    const { start, end } = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
    if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)) throw invalid();
    if (start < 0 || end - start < MIN_PIECE - 1e-9 || end > duration + 0.01 || start < prevEnd - 1e-6) throw invalid();
    prevEnd = end;
    return { start, end: Math.min(end, duration) };
  });
}

/**
 * Ranges to keep over several clips, sent by the editor in the order they play (pieces can be moved, so a clip may
 * come back later or play out of order): each clip known (`durations`: clip id → length), the ranges of one clip
 * valid for it and not overlapping (see validateRanges). Anything else throws.
 */
export function validateClipRanges(raw: unknown, durations: Record<string, number>): ClipRange[] {
  const invalid = (): Error => new Error(t('error.invalidRanges'));
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 1000) throw invalid();
  const byClip = new Map<string, Array<{ at: number; range: Record<string, unknown> }>>();
  (raw as unknown[]).forEach((r, at) => {
    const range = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
    const clipId = range['clipId'];
    if (typeof clipId !== 'string' || !Object.hasOwn(durations, clipId)) throw invalid();
    byClip.set(clipId, [...(byClip.get(clipId) ?? []), { at, range }]);
  });
  const out: ClipRange[] = [];
  for (const [clipId, list] of byClip) {
    const sorted = [...list].sort((a, b) => Number(a.range['start']) - Number(b.range['start']));
    validateRanges(sorted.map((x) => x.range), durations[clipId]).forEach((r, i) => { out[sorted[i].at] = { clipId, ...r }; });
  }
  return out;
}
