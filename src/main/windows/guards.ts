/** Protections communes des fenêtres (sans dépendance d'exécution à Electron : testées unitairement). */

interface CloseEvent { preventDefault(): void }
interface ClosableWindow { on(event: 'close', listener: (e: CloseEvent) => void): unknown }

/**
 * Fenêtre auxiliaire (bulle, overlay, barre) : une tentative de fermeture (Alt+F4, gestionnaire de fenêtres)
 * est refusée tant que l'appli ne se ferme pas, sinon l'appli resterait inutilisable jusqu'au redémarrage.
 * `onAttempt` applique l'action neutre du moment.
 */
export function keepOpenUntilQuit(win: ClosableWindow, isQuitting: () => boolean, onAttempt: () => void = () => undefined): void {
  win.on('close', (e) => {
    if (isQuitting()) return;
    e.preventDefault();
    onAttempt();
  });
}

const withoutHash = (u: URL): string => `${u.origin}${u.pathname}${u.search}`;

/** Seule la page elle-même (rechargement, ancre) est une navigation permise. */
export function isAllowedNavigation(current: string, target: string): boolean {
  try {
    return withoutHash(new URL(current)) === withoutHash(new URL(target));
  } catch {
    return false;
  }
}

interface NavigableContents {
  on(event: 'will-navigate', listener: (e: { preventDefault(): void }, url: string) => void): unknown;
  getURL(): string;
  setWindowOpenHandler(handler: (details: unknown) => { action: 'deny' }): void;
}

/** Aucune navigation hors de la page (fichier déposé, lien) ni nouvelle fenêtre : le preload reste à nos pages. */
export function lockNavigation(contents: NavigableContents): void {
  contents.on('will-navigate', (e, url) => {
    if (!isAllowedNavigation(contents.getURL(), url)) e.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
}
