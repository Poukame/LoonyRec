import { readFile, writeFile, rename, stat, access, constants } from 'node:fs/promises';
import { join } from 'node:path';
import type { Settings } from '../shared/types';
import { BLUR_QUALITY_DEFAULT, BLUR_STRENGTH_DEFAULT, isBlurQuality, isBlurStrength } from '../shared/blur';
import { BUBBLE_BORDER_DEFAULT, BUBBLE_SHAPE_DEFAULT, isBubbleShape, parseBubbleBorder } from '../shared/bubble-look';
import { MIC_GAIN_DEFAULT, isMicGain } from '../shared/mic-gain';
import { parseZone } from '../shared/geometry';
import { THEME_DEFAULT, isTheme } from '../shared/theme';
import { DEFAULT_LOCALE, isLocale, t } from '../shared/i18n';

export function defaultSettings(desktopDir: string): Settings {
  return {
    language: DEFAULT_LOCALE,
    theme: THEME_DEFAULT,
    checkUpdates: true,
    lastUpdateCheck: 0,
    notifiedVersion: '',
    outputDir: desktopDir,
    shortcuts: { startStop: 'CommandOrControl+Shift+R', pauseResume: 'CommandOrControl+Shift+P', blur: 'CommandOrControl+Shift+B', camera: 'CommandOrControl+Shift+C' },
    singleScreenBar: 'hidden',
    separateWebcamFile: true,
    micGainDb: MIC_GAIN_DEFAULT,
    last: {
      cameraId: null, micName: null, systemAudio: false,
      mode: 'fullscreen', displayId: null,
      bubble: { x: 40, y: 40, size: 220 }, backgroundBlur: true,
      blurStrength: BLUR_STRENGTH_DEFAULT,
      blurQuality: BLUR_QUALITY_DEFAULT,
      zone: null,
      bubbleShape: BUBBLE_SHAPE_DEFAULT,
      bubbleBorder: { ...BUBBLE_BORDER_DEFAULT },
    },
  };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepMerge<T>(base: T, over: unknown): T {
  if (over === undefined) return base;
  if (base === null) {
    // nullable leaf (cameraId, micName, displayId): accept null, string or number
    return (over === null || typeof over === 'string' || typeof over === 'number' ? over : base) as T;
  }
  if (isObject(base)) {
    if (!isObject(over)) return base;
    const out: Record<string, unknown> = { ...base };
    for (const k of Object.keys(base)) out[k] = deepMerge((base as Record<string, unknown>)[k], over[k]);
    return out as T;
  }
  return (typeof over === typeof base ? over : base) as T;
}

const MODES = ['fullscreen', 'window', 'zone', 'webcam'];
const BARS = ['hidden', 'discreet'];

export async function loadSettings(file: string, desktopDir: string): Promise<Settings> {
  const defaults = defaultSettings(desktopDir);
  try {
    const raw: unknown = JSON.parse(await readFile(file, 'utf8'));
    const s = deepMerge(defaults, raw);
    if (!MODES.includes(s.last.mode)) s.last.mode = defaults.last.mode;
    if (!BARS.includes(s.singleScreenBar)) s.singleScreenBar = defaults.singleScreenBar;
    if (!isLocale(s.language)) s.language = defaults.language;
    if (!isTheme(s.theme)) s.theme = defaults.theme;
    if (!isMicGain(s.micGainDb)) s.micGainDb = defaults.micGainDb;
    if (!isBlurStrength(s.last.blurStrength)) s.last.blurStrength = defaults.last.blurStrength;
    if (!isBlurQuality(s.last.blurQuality)) s.last.blurQuality = defaults.last.blurQuality;
    // deepMerge ne garde pas d'objet pour une valeur par défaut null : la zone est relue et validée ici.
    const rawLast = isObject(raw) && isObject(raw['last']) ? raw['last'] : {};
    s.last.zone = parseZone(rawLast['zone']);
    if (!isBubbleShape(s.last.bubbleShape)) s.last.bubbleShape = defaults.last.bubbleShape;
    s.last.bubbleBorder = parseBubbleBorder(rawLast['bubbleBorder']);
    return s;
  } catch {
    return defaults;
  }
}

export async function saveSettings(file: string, s: Settings): Promise<void> {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(s, null, 2), 'utf8');
  await rename(tmp, file);
}

export async function validateOutputDir(dir: string): Promise<string | null> {
  try {
    if (!(await stat(dir)).isDirectory()) throw new Error('not a directory');
  } catch {
    return t('error.outputDirMissing', { dir });
  }
  try {
    await access(dir, constants.W_OK);
  } catch {
    return t('error.outputDirReadOnly', { dir });
  }
  return null;
}

const p2 = (n: number) => String(n).padStart(2, '0');

export function outputBaseName(date: Date): string {
  return `LoonyRec_${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())}`
    + `_${p2(date.getHours())}-${p2(date.getMinutes())}-${p2(date.getSeconds())}`;
}

export async function nextOutputBase(dir: string, date: Date, exists: (p: string) => Promise<boolean>): Promise<string> {
  const name = outputBaseName(date);
  let base = join(dir, name);
  for (let i = 2; await exists(`${base}.mp4`); i++) base = join(dir, `${name}-${i}`);
  return base;
}

export { keyEventToAccelerator, findDuplicateShortcuts } from '../shared/accelerator';
