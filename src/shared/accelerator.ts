import type { Shortcuts } from './types';

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS', 'Super']);
const KEY_NAMES: Record<string, string> = {
  ' ': 'Space', '+': 'Plus', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
};

/**
 * Touche pressée → accélérateur Electron, ou null si la combinaison ne convient pas à un raccourci global :
 * hors F1–F24, il faut Ctrl, Alt ou Super (Maj seule volerait la frappe : majuscules, sélection de texte).
 */
export function keyEventToAccelerator(e: { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const isFn = /^F([1-9]|1\d|2[0-4])$/.test(e.key);
  const hasMod = e.ctrlKey || e.altKey || e.metaKey;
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
