import { describe, expect, test, vi } from 'vitest';

vi.mock('electron', () => ({ globalShortcut: {} }));
const { createShortcuts, createShortcutKeeper } = await import('../../src/main/shortcuts');
const { refusedShortcutsMessage } = await import('../../src/shared/home-model');

/** Registre factice : `taken` = accélérateurs pris par une autre application. */
function fakeRegistry(taken: string[] = []) {
  const mine = new Map<string, () => void>();
  return {
    mine,
    register: vi.fn((acc: string, cb: () => void) => {
      if (acc === 'bad') throw new Error('accélérateur invalide');
      if (taken.includes(acc) || mine.has(acc)) return false;
      mine.set(acc, cb);
      return true;
    }),
    unregister: vi.fn((acc: string) => { mine.delete(acc); }),
    isRegistered: (acc: string) => mine.has(acc),
  };
}

const S = { startStop: 'Ctrl+R', pauseResume: 'Ctrl+P', blur: 'Ctrl+B', camera: 'Ctrl+C' };
const handlers = () => ({ startStop: vi.fn(), pauseResume: vi.fn(), blur: vi.fn(), camera: vi.fn() });

describe('applyShortcuts', () => {
  test('inscrit les quatre raccourcis et appelle le bon gestionnaire', () => {
    const gs = fakeRegistry();
    const h = handlers();
    expect(createShortcuts(gs).apply(S, h)).toEqual([]);
    gs.mine.get('Ctrl+P')!();
    expect(h.pauseResume).toHaveBeenCalledTimes(1);
    expect(h.startStop).not.toHaveBeenCalled();
    gs.mine.get('Ctrl+C')!();
    expect(h.camera).toHaveBeenCalledTimes(1);
  });

  test('renvoie ceux refusés (pris ailleurs ou invalides)', () => {
    const gs = fakeRegistry(['Ctrl+B']);
    expect(createShortcuts(gs).apply({ ...S, startStop: 'bad' }, handlers())).toEqual(['startStop', 'blur']);
    expect([...gs.mine.keys()]).toEqual(['Ctrl+P', 'Ctrl+C']);
  });

  test('ré-application : retire les anciens, garde les raccourcis des autres modules (Échap)', () => {
    const gs = fakeRegistry();
    gs.register('Escape', () => undefined);
    const sc = createShortcuts(gs);
    sc.apply(S, handlers());
    expect(sc.apply({ ...S, startStop: 'Ctrl+X' }, handlers())).toEqual([]);
    expect([...gs.mine.keys()].sort()).toEqual(['Ctrl+B', 'Ctrl+C', 'Ctrl+P', 'Ctrl+X', 'Escape']);
  });

  test('échange de deux raccourcis', () => {
    const gs = fakeRegistry();
    const sc = createShortcuts(gs);
    const h = handlers();
    sc.apply(S, h);
    expect(sc.apply({ ...S, startStop: 'Ctrl+P', pauseResume: 'Ctrl+R' }, h)).toEqual([]);
    gs.mine.get('Ctrl+P')!();
    expect(h.startStop).toHaveBeenCalledTimes(1);
  });
});

describe('refused (sonde des raccourcis modifiés)', () => {
  test('un raccourci pris ailleurs est refusé, la sonde ne laisse rien inscrit', () => {
    const gs = fakeRegistry(['Ctrl+Y']);
    const sc = createShortcuts(gs);
    expect(sc.refused({ ...S, blur: 'Ctrl+Y', startStop: 'Ctrl+Z' }, ['blur', 'startStop'])).toEqual(['blur']);
    expect(gs.mine.size).toBe(0);
  });

  test('un raccourci déjà inscrit par l\'appli n\'est jamais retiré', () => {
    const gs = fakeRegistry();
    const sc = createShortcuts(gs);
    sc.apply(S, handlers());
    expect(sc.refused({ ...S, startStop: 'Ctrl+P', pauseResume: 'Ctrl+R' }, ['startStop', 'pauseResume'])).toEqual([]);
    expect(gs.unregister).not.toHaveBeenCalled();
    expect(gs.mine.size).toBe(4);
  });

  test('accélérateur invalide → refusé', () => {
    expect(createShortcuts(fakeRegistry()).refused({ ...S, blur: 'bad' }, ['blur'])).toEqual(['blur']);
  });
});

describe('createShortcutKeeper', () => {
  test('n\'applique qu\'une fois des raccourcis inchangés tant que rien n\'est refusé', () => {
    const apply = vi.fn(() => [] as Array<'startStop' | 'pauseResume' | 'blur'>);
    const k = createShortcutKeeper(apply);
    k.sync(S); k.sync({ ...S });
    expect(apply).toHaveBeenCalledTimes(1);
    k.sync({ ...S, blur: 'Ctrl+K' });
    expect(apply).toHaveBeenCalledTimes(2);
  });

  test('un raccourci refusé est retenté à chaque synchronisation, même inchangé', () => {
    let taken = true;
    const apply = vi.fn(() => (taken ? ['blur' as const] : []));
    const k = createShortcutKeeper(apply);
    expect(k.sync(S)).toEqual(['blur']);
    expect(k.refused()).toEqual(['blur']);
    expect(k.sync(S)).toEqual(['blur']);
    taken = false;
    expect(k.sync(S)).toEqual([]);
    expect(k.refused()).toEqual([]);
    k.sync(S);
    expect(apply).toHaveBeenCalledTimes(3);
  });
});

describe('suspension pendant la saisie d\'un raccourci (Réglages)', () => {
  const keeperOn = (gs: ReturnType<typeof fakeRegistry>, h = handlers()) => {
    const sc = createShortcuts(gs);
    return createShortcutKeeper((s) => sc.apply(s, h), () => sc.clear());
  };

  test('suspend retire les raccourcis de l\'appli (pas ceux des autres modules) ; resume les remet', () => {
    const gs = fakeRegistry();
    gs.mine.set('Escape', () => {});
    const h = handlers();
    const k = keeperOn(gs, h);
    k.sync(S);
    k.suspend();
    expect([...gs.mine.keys()]).toEqual(['Escape']); // presser Ctrl+R dans le champ ne démarre rien
    expect(k.resume()).toEqual([]);
    expect([...gs.mine.keys()].sort()).toEqual(['Ctrl+B', 'Ctrl+C', 'Ctrl+P', 'Ctrl+R', 'Escape']);
    gs.mine.get('Ctrl+R')!();
    expect(h.startStop).toHaveBeenCalledTimes(1);
  });

  test('un enregistrement pendant la suspension est appliqué à la reprise (dernière valeur)', () => {
    const gs = fakeRegistry();
    const k = keeperOn(gs);
    k.sync(S);
    k.suspend();
    k.sync({ ...S, blur: 'Ctrl+K' });
    expect(gs.mine.size).toBe(0);
    k.resume();
    expect([...gs.mine.keys()].sort()).toEqual(['Ctrl+C', 'Ctrl+K', 'Ctrl+P', 'Ctrl+R']);
  });

  test('suspend/resume répétés sont sans effet ; resume rend les raccourcis refusés', () => {
    const gs = fakeRegistry(['Ctrl+P']);
    const k = keeperOn(gs);
    expect(k.resume()).toEqual([]);
    k.sync(S);
    k.suspend(); k.suspend();
    expect(k.resume()).toEqual(['pauseResume']);
    expect(k.resume()).toEqual([]);
    expect([...gs.mine.keys()].sort()).toEqual(['Ctrl+B', 'Ctrl+C', 'Ctrl+R']);
  });
});

describe('refusedShortcutsMessage', () => {
  test('nomme les actions concernées', () => {
    expect(refusedShortcutsMessage(['blur'])).toBe('Ce raccourci est déjà utilisé par une autre application : Blur.');
    expect(refusedShortcutsMessage(['startStop', 'pauseResume']))
      .toBe('Ces raccourcis sont déjà utilisés par une autre application : Démarrer / arrêter, Pause / reprise.');
  });
});
