import type { CaptureMode, Settings, Shortcuts } from '../shared/types';
import { isBlurQuality, isBlurStrength } from '../shared/blur';
import { isBorderColor, isBorderWidth, isBubbleShape } from '../shared/bubble-look';
import { isMicGain } from '../shared/mic-gain';
import { parseZone } from '../shared/geometry';
import { isTheme } from '../shared/theme';
import { isLocale, t } from '../shared/i18n';
import type { SettingsPatch } from '../shared/home-model';
import { loadSettings, saveSettings } from './settings';

const MODES: CaptureMode[] = ['fullscreen', 'window', 'zone', 'webcam'];
const BARS = ['hidden', 'discreet'];
const SHORTCUT_KEYS: Array<keyof Shortcuts> = ['startStop', 'pauseResume', 'blur', 'camera'];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';

export type PatchResult = { ok: true; settings: Settings } | { ok: false; error: string };

/** `what` : nom technique du champ (ces erreurs ne surviennent que si le renderer envoie des données mal formées). */
const bad = (what: string): PatchResult => ({ ok: false, error: t('error.invalidSetting', { what }) });

/**
 * Construit les réglages à stocker à partir des réglages courants et d'un patch du renderer :
 * seules les clés connues sont lues, chacune est vérifiée, le reste est ignoré. `last.bubble`
 * n'est jamais modifiable par un patch (seule la bulle l'écrit).
 */
export function applyPatch(current: Settings, patch: unknown): PatchResult {
  if (!isObj(patch)) return bad('shape');
  const next: Settings = { ...current, shortcuts: { ...current.shortcuts }, last: { ...current.last } };
  if (patch['language'] !== undefined) {
    if (!isLocale(patch['language'])) return bad('language');
    next.language = patch['language'];
  }
  if (patch['theme'] !== undefined) {
    if (!isTheme(patch['theme'])) return bad('theme');
    next.theme = patch['theme'];
  }
  if (patch['checkUpdates'] !== undefined) {
    if (typeof patch['checkUpdates'] !== 'boolean') return bad('checkUpdates');
    next.checkUpdates = patch['checkUpdates'];
  }
  if (patch['outputDir'] !== undefined) {
    if (typeof patch['outputDir'] !== 'string' || !patch['outputDir'].startsWith('/')) return bad('outputDir');
    next.outputDir = patch['outputDir'];
  }
  if (patch['singleScreenBar'] !== undefined) {
    if (!BARS.includes(patch['singleScreenBar'] as string)) return bad('singleScreenBar');
    next.singleScreenBar = patch['singleScreenBar'] as Settings['singleScreenBar'];
  }
  if (patch['separateWebcamFile'] !== undefined) {
    if (typeof patch['separateWebcamFile'] !== 'boolean') return bad('separateWebcamFile');
    next.separateWebcamFile = patch['separateWebcamFile'];
  }
  if (patch['micGainDb'] !== undefined) {
    if (!isMicGain(patch['micGainDb'])) return bad('micGainDb');
    next.micGainDb = patch['micGainDb'];
  }
  if (patch['shortcuts'] !== undefined) {
    if (!isObj(patch['shortcuts'])) return bad('shortcuts');
    for (const k of SHORTCUT_KEYS) {
      const v = patch['shortcuts'][k];
      if (v === undefined) continue;
      if (typeof v !== 'string' || v.trim() === '') return bad(`shortcuts.${k}`);
      next.shortcuts[k] = v;
    }
  }
  if (patch['last'] !== undefined) {
    if (!isObj(patch['last'])) return bad('last');
    const l = patch['last'];
    if (l['cameraId'] !== undefined) { if (!strOrNull(l['cameraId'])) return bad('cameraId'); next.last.cameraId = l['cameraId']; }
    if (l['micName'] !== undefined) { if (!strOrNull(l['micName'])) return bad('micName'); next.last.micName = l['micName']; }
    if (l['displayId'] !== undefined) {
      if (l['displayId'] !== null && (typeof l['displayId'] !== 'number' || !Number.isFinite(l['displayId']))) return bad('displayId');
      next.last.displayId = l['displayId'];
    }
    if (l['systemAudio'] !== undefined) { if (typeof l['systemAudio'] !== 'boolean') return bad('systemAudio'); next.last.systemAudio = l['systemAudio']; }
    if (l['backgroundBlur'] !== undefined) { if (typeof l['backgroundBlur'] !== 'boolean') return bad('backgroundBlur'); next.last.backgroundBlur = l['backgroundBlur']; }
    if (l['blurStrength'] !== undefined) { if (!isBlurStrength(l['blurStrength'])) return bad('blurStrength'); next.last.blurStrength = l['blurStrength']; }
    if (l['zone'] !== undefined) {
      const zone = l['zone'] === null ? null : parseZone(l['zone']);
      if (l['zone'] !== null && !zone) return bad('zone');
      next.last.zone = zone;
    }
    if (l['blurQuality'] !== undefined) { if (!isBlurQuality(l['blurQuality'])) return bad('blurQuality'); next.last.blurQuality = l['blurQuality']; }
    if (l['bubbleShape'] !== undefined) { if (!isBubbleShape(l['bubbleShape'])) return bad('bubbleShape'); next.last.bubbleShape = l['bubbleShape']; }
    if (l['bubbleBorder'] !== undefined) {
      const b = l['bubbleBorder'];
      if (!isObj(b) || !isBorderColor(b['color']) || !isBorderWidth(b['width'])) return bad('bubbleBorder');
      next.last.bubbleBorder = { color: b['color'].toLowerCase(), width: b['width'] };
    }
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
