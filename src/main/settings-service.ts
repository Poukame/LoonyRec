import type { CaptureMode, Settings, Shortcuts } from '../shared/types';
import { isBlurStrength } from '../shared/blur';
import type { SettingsPatch } from '../shared/home-model';
import { loadSettings, saveSettings } from './settings';

const MODES: CaptureMode[] = ['fullscreen', 'window', 'zone', 'webcam'];
const BARS = ['hidden', 'discreet'];
const SHORTCUT_KEYS: Array<keyof Shortcuts> = ['startStop', 'pauseResume', 'blur'];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';

export type PatchResult = { ok: true; settings: Settings } | { ok: false; error: string };

const bad = (what: string): PatchResult => ({ ok: false, error: `Réglage invalide : ${what}.` });

/**
 * Construit les réglages à stocker à partir des réglages courants et d'un patch du renderer :
 * seules les clés connues sont lues, chacune est vérifiée, le reste est ignoré. `last.bubble`
 * n'est jamais modifiable par un patch (seule la bulle l'écrit).
 */
export function applyPatch(current: Settings, patch: unknown): PatchResult {
  if (!isObj(patch)) return bad('forme');
  const next: Settings = { ...current, shortcuts: { ...current.shortcuts }, last: { ...current.last } };
  if (patch['outputDir'] !== undefined) {
    if (typeof patch['outputDir'] !== 'string' || !patch['outputDir'].startsWith('/')) return bad('dossier de sortie');
    next.outputDir = patch['outputDir'];
  }
  if (patch['singleScreenBar'] !== undefined) {
    if (!BARS.includes(patch['singleScreenBar'] as string)) return bad('barre sur un seul écran');
    next.singleScreenBar = patch['singleScreenBar'] as Settings['singleScreenBar'];
  }
  if (patch['shortcuts'] !== undefined) {
    if (!isObj(patch['shortcuts'])) return bad('raccourcis');
    for (const k of SHORTCUT_KEYS) {
      const v = patch['shortcuts'][k];
      if (v === undefined) continue;
      if (typeof v !== 'string' || v.trim() === '') return bad(`raccourci « ${k} » vide`);
      next.shortcuts[k] = v;
    }
  }
  if (patch['last'] !== undefined) {
    if (!isObj(patch['last'])) return bad('choix précédents');
    const l = patch['last'];
    if (l['cameraId'] !== undefined) { if (!strOrNull(l['cameraId'])) return bad('caméra'); next.last.cameraId = l['cameraId']; }
    if (l['micName'] !== undefined) { if (!strOrNull(l['micName'])) return bad('micro'); next.last.micName = l['micName']; }
    if (l['displayId'] !== undefined) {
      if (l['displayId'] !== null && (typeof l['displayId'] !== 'number' || !Number.isFinite(l['displayId']))) return bad('écran');
      next.last.displayId = l['displayId'];
    }
    if (l['systemAudio'] !== undefined) { if (typeof l['systemAudio'] !== 'boolean') return bad('son de l\'ordinateur'); next.last.systemAudio = l['systemAudio']; }
    if (l['backgroundBlur'] !== undefined) { if (typeof l['backgroundBlur'] !== 'boolean') return bad('flou d\'arrière-plan'); next.last.backgroundBlur = l['backgroundBlur']; }
    if (l['blurStrength'] !== undefined) { if (!isBlurStrength(l['blurStrength'])) return bad('intensité du flou'); next.last.blurStrength = l['blurStrength']; }
    if (l['mode'] !== undefined) { if (!MODES.includes(l['mode'] as CaptureMode)) return bad('mode'); next.last.mode = l['mode'] as CaptureMode; }
  }
  return { ok: true, settings: next };
}

/** Unique point d'écriture des réglages : lecture + modification + écriture se suivent, jamais en parallèle. */
export interface SettingsService {
  get(): Promise<Settings>;
  /** `fn` reçoit les réglages courants ; `next: null` = rien à écrire. */
  transact<T>(fn: (current: Settings) => Promise<{ next: Settings | null; result: T }>): Promise<T>;
  update(mutate: (current: Settings) => Settings): Promise<void>;
}

export function createSettingsService(file: string, desktopDir: string): SettingsService {
  let queue: Promise<unknown> = Promise.resolve();
  const service: SettingsService = {
    get: () => loadSettings(file, desktopDir),
    transact(fn) {
      const run = queue.catch(() => undefined).then(async () => {
        const { next, result } = await fn(await loadSettings(file, desktopDir));
        if (next) await saveSettings(file, next);
        return result;
      });
      queue = run;
      return run;
    },
    async update(mutate) {
      await service.transact(async (cur) => ({ next: mutate(cur), result: undefined }));
    },
  };
  return service;
}
