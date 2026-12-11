import { describe, expect, test } from 'vitest';
import {
  actionFor, BAR_SIZE, decideBarPlacement, discreetBarPosition, DISCREET_BAR_SIZE, formatElapsed, uiForState,
} from '../../src/shared/recording-ui';
import type { DisplayInfo, Rect, RecState } from '../../src/shared/types';

const HDMI: DisplayInfo = { id: 1, bounds: { x: 0, y: 0, w: 1920, h: 1080 }, internal: false, label: 'HDMI' };
const LAPTOP: DisplayInfo = { id: 2, bounds: { x: 1920, y: 0, w: 1920, h: 1080 }, internal: true, label: 'eDP' };

const inside = (p: { x: number; y: number }, size: { w: number; h: number }, r: Rect): boolean =>
  p.x >= r.x && p.y >= r.y && p.x + size.w <= r.x + r.w && p.y + size.h <= r.y + r.h;
const overlaps = (p: { x: number; y: number }, size: { w: number; h: number }, r: Rect): boolean =>
  p.x < r.x + r.w && p.x + size.w > r.x && p.y < r.y + r.h && p.y + size.h > r.y;

describe('decideBarPlacement', () => {
  test('plein écran HDMI avec deux écrans → barre sur le portable, hors capture', () => {
    const p = decideBarPlacement([HDMI, LAPTOP], HDMI.bounds, 'hidden');
    expect(p).not.toBeNull();
    expect(p).not.toBe('discreet');
    const pos = p as { x: number; y: number };
    expect(inside(pos, BAR_SIZE, LAPTOP.bounds)).toBe(true);
    expect(overlaps(pos, BAR_SIZE, HDMI.bounds)).toBe(false);
  });

  test('un seul écran en plein écran, réglage « cacher » → pas de barre', () => {
    expect(decideBarPlacement([LAPTOP], LAPTOP.bounds, 'hidden')).toBeNull();
  });

  test('un seul écran en plein écran, réglage « discrète » → variante discrète', () => {
    expect(decideBarPlacement([LAPTOP], LAPTOP.bounds, 'discreet')).toBe('discreet');
  });

  test('zone sur un seul écran avec de la place → barre hors de la zone, quel que soit le réglage', () => {
    const zone = { x: 100, y: 100, w: 320, h: 240 };
    for (const bar of ['hidden', 'discreet'] as const) {
      const p = decideBarPlacement([HDMI], zone, bar) as { x: number; y: number };
      expect(typeof p).toBe('object');
      expect(overlaps(p, BAR_SIZE, zone)).toBe(false);
      expect(inside(p, BAR_SIZE, HDMI.bounds)).toBe(true);
    }
  });

  test('webcam seule (pas de capture d\'écran) → barre normale', () => {
    expect(decideBarPlacement([HDMI], null, 'hidden')).toEqual(expect.objectContaining({ x: expect.any(Number) }));
  });
});

describe('discreetBarPosition', () => {
  test('coin bas-droit, à l\'intérieur de la capture', () => {
    const cap = { x: 1920, y: 0, w: 1920, h: 1080 };
    const p = discreetBarPosition(cap);
    expect(inside(p, DISCREET_BAR_SIZE, cap)).toBe(true);
    expect(p.x + DISCREET_BAR_SIZE.w).toBeGreaterThan(cap.x + cap.w - 40);
    expect(p.y + DISCREET_BAR_SIZE.h).toBeGreaterThan(cap.y + cap.h - 40);
  });

  test('capture plus petite que la barre → collée au coin haut-gauche de la capture', () => {
    expect(discreetBarPosition({ x: 50, y: 60, w: 100, h: 20 })).toEqual({ x: 50, y: 60 });
  });
});

describe('uiForState', () => {
  test.each<[RecState, boolean, boolean, string]>([
    ['idle', true, false, 'pause'],
    ['countdown', false, false, 'pause'],
    ['recording', false, true, 'pause'],
    ['paused', false, true, 'resume'],
    ['blurEditing', false, true, 'resume'],
    ['assembling', true, false, 'pause'],
  ])('%s → accueil %s, barre/tray %s, bouton %s', (s, home, controls, action) => {
    const ui = uiForState(s);
    expect(ui.homeVisible).toBe(home);
    expect(ui.controls).toBe(controls);
    expect(ui.pauseAction).toBe(action);
  });

  test('icône rouge seulement pendant l\'enregistrement', () => {
    expect(uiForState('recording').trayIcon).toBe('rec');
    expect(uiForState('paused').trayIcon).toBe('idle');
    expect(uiForState('blurEditing').trayIcon).toBe('idle');
  });

  test('actions disponibles', () => {
    expect(uiForState('recording')).toMatchObject({ canPauseResume: true, canBlur: true, canStop: true });
    expect(uiForState('paused')).toMatchObject({ canPauseResume: true, canBlur: true, canStop: true });
    expect(uiForState('blurEditing')).toMatchObject({ canPauseResume: false, canBlur: false, canStop: true });
  });
});

describe('actionFor', () => {
  test('démarrer/arrêter', () => {
    expect(actionFor('startStop', 'idle')).toBe('start');
    for (const s of ['countdown', 'recording', 'paused', 'blurEditing'] as const) expect(actionFor('startStop', s)).toBe('stop');
    expect(actionFor('startStop', 'assembling')).toBeNull();
  });

  test('stop (barre, tray) ne démarre jamais', () => {
    expect(actionFor('stop', 'idle')).toBeNull();
    expect(actionFor('stop', 'recording')).toBe('stop');
    expect(actionFor('stop', 'assembling')).toBeNull();
  });

  test('pause/reprise', () => {
    expect(actionFor('pauseResume', 'recording')).toBe('pause');
    expect(actionFor('pauseResume', 'paused')).toBe('resume');
    for (const s of ['idle', 'countdown', 'blurEditing', 'assembling'] as const) expect(actionFor('pauseResume', s)).toBeNull();
  });

  test('blur seulement pendant l\'enregistrement ou la pause', () => {
    expect(actionFor('blur', 'recording')).toBe('blur');
    expect(actionFor('blur', 'paused')).toBe('blur');
    for (const s of ['idle', 'countdown', 'blurEditing', 'assembling'] as const) expect(actionFor('blur', s)).toBeNull();
  });
});

describe('caméra (bulle masquable)', () => {
  test('masquer / réafficher seulement pendant l\'enregistrement, la pause ou l\'édition Blur', () => {
    for (const s of ['recording', 'paused', 'blurEditing'] as const) {
      expect(uiForState(s).canToggleCamera).toBe(true);
      expect(actionFor('camera', s)).toBe('toggleCamera');
    }
    for (const s of ['idle', 'countdown', 'assembling'] as const) {
      expect(uiForState(s).canToggleCamera).toBe(false);
      expect(actionFor('camera', s)).toBeNull();
    }
  });
});

describe('annuler', () => {
  test('seulement pendant un enregistrement en cours (pas au compte à rebours ni à l\'assemblage)', () => {
    for (const s of ['recording', 'paused', 'blurEditing'] as const) {
      expect(uiForState(s).canCancel).toBe(true);
      expect(actionFor('cancel', s)).toBe('cancel');
    }
    for (const s of ['idle', 'countdown', 'assembling'] as const) {
      expect(uiForState(s).canCancel).toBe(false);
      expect(actionFor('cancel', s)).toBeNull();
    }
  });
});

describe('formatElapsed', () => {
  test.each([[0, '00:00'], [999, '00:00'], [61_000, '01:01'], [599_999, '09:59'], [3_725_000, '62:05'], [-5, '00:00'], [Number.NaN, '00:00']])(
    '%d ms → %s', (ms, text) => expect(formatElapsed(ms)).toBe(text));
});
