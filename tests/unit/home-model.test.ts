import { describe, expect, test } from 'vitest';
import {
  applyCapturedShortcut, canStart, defaultDisplayId, duplicateMessages, fileName, patchLast,
  progressPercent, recoveryBannerText, shortcutLabel, shortcutStartBlocker, subPickers,
} from '../../src/shared/home-model';
import { defaultSettings } from '../../src/main/settings';
import type { DisplayInfo } from '../../src/shared/types';

const d = (id: number, internal: boolean): DisplayInfo => ({ id, internal, label: `D${id}`, bounds: { x: 0, y: 0, w: 1920, h: 1080 } });

describe('defaultDisplayId', () => {
  test('dernier choisi si encore présent', () => expect(defaultDisplayId([d(1, true), d(2, false)], 1)).toBe(1));
  test('sinon premier non interne', () => expect(defaultDisplayId([d(1, true), d(2, false)], 9)).toBe(2));
  test('sinon principal (premier)', () => expect(defaultDisplayId([d(1, true), d(2, true)], null)).toBe(1));
  test('aucun écran', () => expect(defaultDisplayId([], null)).toBeNull());
});

describe('subPickers / canStart', () => {
  test('un seul sous-choix visible par mode', () => {
    expect(subPickers('fullscreen')).toEqual({ display: true, windows: false, zone: false });
    expect(subPickers('window')).toEqual({ display: false, windows: true, zone: false });
    expect(subPickers('zone')).toEqual({ display: false, windows: false, zone: true });
    expect(subPickers('webcam')).toEqual({ display: false, windows: false, zone: false });
  });
  test('Démarrer exige le choix du mode', () => {
    const none = { windowXid: null, zone: null, cameraId: null };
    expect(canStart('fullscreen', none)).toBe(true);
    expect(canStart('window', none)).toBe(false);
    expect(canStart('window', { ...none, windowXid: 5 })).toBe(true);
    expect(canStart('zone', none)).toBe(false);
    expect(canStart('zone', { ...none, zone: { x: 0, y: 0, w: 10, h: 10 } })).toBe(true);
    expect(canStart('webcam', none)).toBe(false);
    expect(canStart('webcam', { ...none, cameraId: 'c' })).toBe(true);
  });
});

describe('raccourcis', () => {
  const s = defaultSettings('/d').shortcuts;
  test('libellé', () => expect(shortcutLabel('CommandOrControl+Shift+R')).toBe('Ctrl+Maj+R'));
  test('combinaison invalide : inchangé + message', () => {
    const r = applyCapturedShortcut(s, 'blur', null);
    expect(r.shortcuts).toBe(s);
    expect(r.error).toMatch(/non valide/);
    // Maj seule ne suffit pas : le message ne doit pas la proposer comme modificateur suffisant.
    expect(r.error).toBe('Combinaison non valide : utilisez Ctrl, Alt ou Super avec une touche (Maj seule ne suffit pas), ou une touche F1 à F24.');
  });
  test('combinaison valide sans doublon', () => {
    const r = applyCapturedShortcut(s, 'blur', 'Alt+F9');
    expect(r.shortcuts.blur).toBe('Alt+F9');
    expect(r.error).toBeNull();
  });
  test('doublon signalé avec le nom de l\'autre action', () => {
    const r = applyCapturedShortcut(s, 'blur', s.startStop);
    expect(r.error).toBe('Déjà utilisé pour « Démarrer / arrêter »');
  });
  test('duplicateMessages', () => {
    const dup = { ...s, blur: s.pauseResume };
    expect(duplicateMessages(['pauseResume', 'blur'], dup)).toEqual({
      pauseResume: 'Déjà utilisé pour « Blur »', blur: 'Déjà utilisé pour « Pause / reprise »',
    });
  });
});

describe('recoveryBannerText', () => {
  test('date fr-FR', () => {
    const iso = new Date(2026, 11, 2, 14, 30).toISOString();
    expect(recoveryBannerText(iso)).toBe('Un enregistrement interrompu a été trouvé (2 décembre 2026 à 14:30).');
  });
  test('date illisible', () => expect(recoveryBannerText('nope')).toBe('Un enregistrement interrompu a été trouvé.'));
});

describe('divers', () => {
  test('patchLast fusionne dans last seulement', () => {
    const s = defaultSettings('/d');
    const n = patchLast(s, { mode: 'zone', systemAudio: true });
    expect(n.last).toEqual({ ...s.last, mode: 'zone', systemAudio: true });
    expect(n.outputDir).toBe('/d');
    expect(s.last.mode).toBe('fullscreen');
  });
  test('progressPercent borné', () => {
    expect(progressPercent(0.456)).toBe(46);
    expect(progressPercent(2)).toBe(100);
    expect(progressPercent(-1)).toBe(0);
    expect(progressPercent(NaN)).toBe(0);
  });
  test('fileName', () => expect(fileName('/a/b/c.mp4')).toBe('c.mp4'));
});

describe('shortcutStartBlocker (raccourci « démarrer »)', () => {
  const sel = { windowXid: null, zone: null, cameraId: null, windowGone: false };
  test('plein écran : jamais bloqué', () => {
    expect(shortcutStartBlocker('fullscreen', sel)).toBeNull();
  });
  test('fenêtre : choix requis ; fenêtre disparue signalée', () => {
    expect(shortcutStartBlocker('window', sel)).toBe('Pour démarrer avec le raccourci, choisissez d\'abord une fenêtre.');
    expect(shortcutStartBlocker('window', { ...sel, windowGone: true })).toBe('La fenêtre choisie n\'existe plus : choisissez-en une autre.');
    expect(shortcutStartBlocker('window', { ...sel, windowXid: 42 })).toBeNull();
  });
  test('zone : choix requis', () => {
    expect(shortcutStartBlocker('zone', sel)).toBe('Pour démarrer avec le raccourci, choisissez d\'abord une zone.');
    expect(shortcutStartBlocker('zone', { ...sel, zone: { x: 0, y: 0, w: 10, h: 10 } })).toBeNull();
  });
  test('webcam seule : caméra requise', () => {
    expect(shortcutStartBlocker('webcam', sel)).toBe('Pour démarrer en mode Webcam seule, choisissez d\'abord une caméra.');
    expect(shortcutStartBlocker('webcam', { ...sel, cameraId: 'c' })).toBeNull();
  });
});
