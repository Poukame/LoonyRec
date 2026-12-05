import { describe, expect, test } from 'vitest';
import { bubbleConstraintFor, captureRectFor, parseStartRequest, startRefusal } from '../../src/main/recording/start-request';
import { overlayBusy } from '../../src/shared/home-model';
import type { DisplayInfo } from '../../src/shared/types';

const HDMI: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, w: 1920, h: 1080 }, internal: false, label: 'HDMI' };
const LAPTOP: DisplayInfo = { id: 2, bounds: { x: 1920, y: 0, w: 1920, h: 1080 }, internal: true, label: 'eDP' };
const DISPLAYS = [HDMI, LAPTOP];

const base = {
  mode: 'fullscreen', displayId: 1, windowXid: null, zone: null, cameraId: null,
  micName: null, systemAudio: false, backgroundBlur: true,
};

describe('parseStartRequest', () => {
  test('accepte une demande plein écran valide et ne garde que les champs connus', () => {
    const r = parseStartRequest({ ...base, evil: 'x' }, DISPLAYS);
    expect(r).toEqual({ ...base, mode: 'fullscreen' });
    expect(r).not.toHaveProperty('evil');
  });

  test('ne garde que la cible du mode choisi', () => {
    const r = parseStartRequest({ ...base, mode: 'zone', displayId: 1, windowXid: 5, zone: { x: 10, y: 10, w: 100, h: 50 } }, DISPLAYS);
    expect(r.displayId).toBeNull();
    expect(r.windowXid).toBeNull();
    expect(r.zone).toEqual({ x: 10, y: 10, w: 100, h: 50 });
  });

  test.each([
    ['pas un objet', null],
    ['mode inconnu', { ...base, mode: 'nope' }],
    ['booléen non strict', { ...base, systemAudio: 'true' }],
    ['flou non booléen', { ...base, backgroundBlur: 1 }],
    ['micro vide', { ...base, micName: '' }],
    ['micro non texte', { ...base, micName: 3 }],
    ['caméra non texte', { ...base, cameraId: {} }],
    ['écran inconnu', { ...base, displayId: 99 }],
    ['écran non numérique', { ...base, displayId: '1' }],
    ['fenêtre sans xid', { ...base, mode: 'window', windowXid: null }],
    ['xid non entier', { ...base, mode: 'window', windowXid: 1.5 }],
    ['xid texte', { ...base, mode: 'window', windowXid: '123' }],
    ['xid négatif', { ...base, mode: 'window', windowXid: -4 }],
    ['zone absente', { ...base, mode: 'zone', zone: null }],
    ['zone non entière', { ...base, mode: 'zone', zone: { x: 0.5, y: 0, w: 100, h: 100 } }],
    ['zone trop petite', { ...base, mode: 'zone', zone: { x: 0, y: 0, w: 4, h: 100 } }],
    ['zone hors des écrans', { ...base, mode: 'zone', zone: { x: 3800, y: 0, w: 100, h: 100 } }],
    ['zone au-dessus', { ...base, mode: 'zone', zone: { x: 10, y: -5, w: 100, h: 100 } }],
    ['webcam sans caméra', { ...base, mode: 'webcam', cameraId: null }],
  ])('refuse : %s', (_name, raw) => {
    expect(() => parseStartRequest(raw, DISPLAYS)).toThrow();
  });

  test('plein écran sans écran choisi → écran par défaut (premier non interne)', () => {
    expect(parseStartRequest({ ...base, displayId: null }, [LAPTOP, HDMI]).displayId).toBe(1);
  });

  test('zone à cheval sur deux écrans acceptée', () => {
    const zone = { x: 1800, y: 100, w: 300, h: 200 };
    expect(parseStartRequest({ ...base, mode: 'zone', zone }, DISPLAYS).zone).toEqual(zone);
  });

  test('webcam seule avec caméra', () => {
    const r = parseStartRequest({ ...base, mode: 'webcam', cameraId: 'cam-1' }, DISPLAYS);
    expect(r).toMatchObject({ mode: 'webcam', cameraId: 'cam-1', displayId: null });
  });

  test('aucun écran : plein écran refusé', () => {
    expect(() => parseStartRequest(base, [])).toThrow();
  });
});

describe('captureRectFor', () => {
  const req = (over: object) => parseStartRequest({ ...base, ...over }, DISPLAYS);

  test('plein écran = bornes de l\'écran choisi', () => {
    expect(captureRectFor(req({ displayId: 2 }), DISPLAYS, null)).toEqual(LAPTOP.bounds);
  });

  test('zone = zone choisie, dimensions paires', () => {
    expect(captureRectFor(req({ mode: 'zone', zone: { x: 11, y: 13, w: 321, h: 241 } }), DISPLAYS, null))
      .toEqual({ x: 11, y: 13, w: 320, h: 240 });
  });

  test('fenêtre = rectangle de la fenêtre rogné à son écran, pair', () => {
    const r = req({ mode: 'window', windowXid: 42 });
    expect(captureRectFor(r, DISPLAYS, { x: 1800, y: -20, w: 501, h: 403 }))
      // Écran avec la plus grande part : le portable (381 px de large contre 120).
      .toEqual({ x: 1920, y: 0, w: 380, h: 382 });
    expect(captureRectFor(r, DISPLAYS, { x: 101, y: 51, w: 641, h: 481 })).toEqual({ x: 101, y: 51, w: 640, h: 480 });
  });

  test('fenêtre hors écran ou absente → erreur', () => {
    const r = req({ mode: 'window', windowXid: 42 });
    expect(() => captureRectFor(r, DISPLAYS, { x: 5000, y: 0, w: 100, h: 100 })).toThrow();
    expect(() => captureRectFor(r, DISPLAYS, null)).toThrow();
    expect(() => captureRectFor(r, DISPLAYS, { x: 1916, y: 0, w: 4, h: 100 })).toThrow();
  });

  test('webcam seule → pas de capture d\'écran', () => {
    expect(captureRectFor(req({ mode: 'webcam', cameraId: 'c' }), DISPLAYS, null)).toBeNull();
  });
});

describe('bubbleConstraintFor', () => {
  test('modes écran : rectangle capturé ; webcam : aucune contrainte', () => {
    const rect = { x: 10, y: 10, w: 320, h: 240 };
    expect(bubbleConstraintFor('zone', rect)).toEqual(rect);
    expect(bubbleConstraintFor('window', rect)).toEqual(rect);
    expect(bubbleConstraintFor('fullscreen', HDMI.bounds)).toEqual(HDMI.bounds);
    expect(bubbleConstraintFor('webcam', null)).toBeNull();
  });
});

describe('startRefusal', () => {
  const idle = { starting: false, finalizing: false, state: 'idle' as const, overlayInteractive: false };
  test('nothing in the way: start allowed', () => {
    expect(startRefusal(idle)).toBeNull();
  });
  test('a zone selection or Blur edit is open: refused (its zones would be lost)', () => {
    expect(startRefusal({ ...idle, overlayInteractive: true })).toBe(overlayBusy());
    expect(overlayBusy()).toBe('Terminez d\'abord la sélection en cours.');
  });
  test('a recording, a start or a finalization in progress: refused', () => {
    const busy = 'Un enregistrement ou une finalisation est déjà en cours.';
    expect(startRefusal({ ...idle, starting: true })).toBe(busy);
    expect(startRefusal({ ...idle, finalizing: true })).toBe(busy);
    expect(startRefusal({ ...idle, state: 'recording' })).toBe(busy);
  });
});
