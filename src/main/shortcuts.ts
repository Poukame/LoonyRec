import { globalShortcut } from 'electron';
import type { Shortcuts } from '../shared/types';

export interface ShortcutHandlers { startStop(): void; pauseResume(): void; blur(): void; camera(): void }
export interface ShortcutRegistry {
  register(accelerator: string, cb: () => void): boolean;
  unregister(accelerator: string): void;
  isRegistered(accelerator: string): boolean;
}

const KEYS: Array<keyof Shortcuts> = ['startStop', 'pauseResume', 'blur', 'camera'];

function tryRegister(gs: ShortcutRegistry, accelerator: string, cb: () => void): boolean {
  try {
    return gs.register(accelerator, cb);
  } catch {
    return false; // accélérateur invalide
  }
}

/**
 * Raccourcis globaux de l'application. Seuls les accélérateurs inscrits ici sont retirés à la
 * ré-application : ceux des autres modules (Échap du compte à rebours) ne sont jamais touchés.
 */
export function createShortcuts(gs: ShortcutRegistry) {
  let applied: string[] = [];
  return {
    /** Retire les raccourcis précédents puis inscrit `s` ; renvoie ceux que le système refuse. */
    apply(s: Shortcuts, h: ShortcutHandlers): Array<keyof Shortcuts> {
      for (const a of applied) gs.unregister(a);
      applied = [];
      const refused: Array<keyof Shortcuts> = [];
      for (const k of KEYS) {
        if (tryRegister(gs, s[k], () => h[k]())) applied.push(s[k]);
        else refused.push(k);
      }
      return refused;
    },
    /** Retire les raccourcis inscrits par `apply` (ceux des autres modules restent). */
    clear(): void {
      for (const a of applied) gs.unregister(a);
      applied = [];
    },
    /**
     * Parmi `keys`, les raccourcis que le système refuse. Seuls les accélérateurs absents sont sondés
     * (inscription puis retrait) ; un accélérateur déjà inscrit par l'application n'est jamais retiré.
     */
    refused(s: Shortcuts, keys: Array<keyof Shortcuts>): Array<keyof Shortcuts> {
      return keys.filter((k) => {
        if (gs.isRegistered(s[k])) return false;
        const ok = tryRegister(gs, s[k], () => undefined);
        if (ok) gs.unregister(s[k]);
        return !ok;
      });
    },
  };
}

/**
 * Garde les raccourcis synchronisés avec les réglages : ré-applique quand ils changent, et retente
 * tant qu'un raccourci est refusé (l'autre application a pu le libérer entre-temps).
 * Suspendus pendant la saisie d'un raccourci dans les Réglages : presser une combinaison déjà
 * utilisée par l'appli ne doit pas déclencher son action.
 */
export function createShortcutKeeper(apply: (s: Shortcuts) => Array<keyof Shortcuts>, clear: () => void = () => undefined) {
  let applied = '';
  let refused: Array<keyof Shortcuts> = [];
  let suspended = false;
  let latest: Shortcuts | null = null;
  const keeper = {
    /** Renvoie les raccourcis actuellement refusés (rien pendant une suspension : appliqués à la reprise). */
    sync(s: Shortcuts): Array<keyof Shortcuts> {
      latest = s;
      if (suspended) return [];
      const key = JSON.stringify(s);
      if (key === applied && refused.length === 0) return [];
      applied = key;
      refused = apply(s);
      return [...refused];
    },
    refused: (): Array<keyof Shortcuts> => [...refused],
    suspend(): void {
      if (suspended) return;
      suspended = true;
      clear();
      applied = '';
    },
    /** Ré-inscrit les derniers raccourcis ; renvoie ceux refusés. */
    resume(): Array<keyof Shortcuts> {
      if (!suspended) return [];
      suspended = false;
      return latest ? keeper.sync(latest) : [];
    },
  };
  return keeper;
}

let shared: ReturnType<typeof createShortcuts> | null = null;
const electronShortcuts = (): ReturnType<typeof createShortcuts> => (shared ??= createShortcuts(globalShortcut));

export function applyShortcuts(s: Shortcuts, h: ShortcutHandlers): Array<keyof Shortcuts> {
  return electronShortcuts().apply(s, h);
}

export function clearShortcuts(): void {
  electronShortcuts().clear();
}

export function refusedShortcuts(s: Shortcuts, keys: Array<keyof Shortcuts>): Array<keyof Shortcuts> {
  return electronShortcuts().refused(s, keys);
}
