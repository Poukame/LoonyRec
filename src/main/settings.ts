import { readFile, writeFile, rename, stat, access, constants } from 'node:fs/promises';
import { join } from 'node:path';
import type { Settings, Shortcuts } from '../shared/types';

export function defaultSettings(desktopDir: string): Settings {
  return {
    outputDir: desktopDir,
    shortcuts: { startStop: 'CommandOrControl+Shift+R', pauseResume: 'CommandOrControl+Shift+P', blur: 'CommandOrControl+Shift+B' },
    singleScreenBar: 'hidden',
    last: {
      cameraId: null, micName: null, systemAudio: false,
      mode: 'fullscreen', displayId: null,
      bubble: { x: 40, y: 40, size: 220 }, backgroundBlur: true,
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
    const s = deepMerge(defaults, JSON.parse(await readFile(file, 'utf8')));
    if (!MODES.includes(s.last.mode)) s.last.mode = defaults.last.mode;
    if (!BARS.includes(s.singleScreenBar)) s.singleScreenBar = defaults.singleScreenBar;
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
    return `Le dossier de sortie est introuvable : ${dir}`;
  }
  try {
    await access(dir, constants.W_OK);
  } catch {
    return `Impossible d'écrire dans le dossier de sortie : ${dir}`;
  }
  return null;
}

const p2 = (n: number) => String(n).padStart(2, '0');

export function outputBaseName(date: Date): string {
  return `my-loom_${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())}`
    + `_${p2(date.getHours())}-${p2(date.getMinutes())}-${p2(date.getSeconds())}`;
}

export async function nextOutputBase(dir: string, date: Date, exists: (p: string) => Promise<boolean>): Promise<string> {
  const name = outputBaseName(date);
  let base = join(dir, name);
  for (let i = 2; await exists(`${base}.mp4`); i++) base = join(dir, `${name}-${i}`);
  return base;
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS', 'Super']);
const KEY_NAMES: Record<string, string> = {
  ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
};

export function keyEventToAccelerator(e: { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const isFn = /^F([1-9]|1\d|2[0-4])$/.test(e.key);
  const hasMod = e.ctrlKey || e.shiftKey || e.altKey || e.metaKey;
  let key: string;
  if (KEY_NAMES[e.key]) key = KEY_NAMES[e.key];
  else if (isFn) key = e.key;
  else if (e.key.length === 1) key = e.key.toUpperCase();
  else return null;
  if (!hasMod && !isFn) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('CommandOrControl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Super');
  parts.push(key);
  return parts.join('+');
}

export function findDuplicateShortcuts(s: Shortcuts): Array<keyof Shortcuts> {
  const keys = Object.keys(s) as Array<keyof Shortcuts>;
  return keys.filter(k => keys.some(o => o !== k && s[o] === s[k]));
}
