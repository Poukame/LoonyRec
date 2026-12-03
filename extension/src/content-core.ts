import { BLUR_CSS, BlurState, blurRule } from './blur-state';
import { pageKey, type KV } from './blur-store';
import { createToolbar, type Toolbar } from './toolbar';

export const DEBOUNCE_MS = 300;
export const MAX_WAIT_MS = 1000;

export interface ContentOptions {
  doc: Document;
  kv: KV;
  getLocation: () => { origin: string; pathname: string };
  runtime: { onMessage: { addListener(cb: (msg: { type?: string }) => void): void } };
}

export interface Content {
  state: BlurState;
  toolbar: Toolbar;
  /** Charge les sélecteurs de l'URL courante si elle a changé (SPA). */
  checkKey(): Promise<void>;
  ready: Promise<void>;
  /** Arrête l'observation de la page (tests). */
  stop(): void;
}

export function startContent({ doc, kv, getLocation, runtime }: ContentOptions): Content {
  const win = doc.defaultView;
  let key = pageKey(getLocation());

  // Lancé à document_start : <head> et <body> peuvent ne pas encore exister, <html> si.
  const container = (): Element | null => doc.head ?? doc.documentElement;
  const style = doc.createElement('style');
  style.textContent = BLUR_CSS;
  // Feuille construite à partir des sélecteurs : floute les nœuds (re)créés dès leur affichage.
  const sheet = doc.createElement('style');
  sheet.setAttribute('data-myloom-blur-sheet', '');
  const ensureStyles = (): void => {
    for (const el of [style, sheet]) if (!el.isConnected) container()?.appendChild(el);
  };
  ensureStyles();

  const state = new BlurState(doc);
  state.onListChange((selectors) => {
    sheet.textContent = blurRule(selectors, doc);
  });
  state.onChange((selectors) => {
    const k = pageKey(getLocation());
    void (selectors.length ? kv.set(k, selectors) : kv.remove(k));
  });

  let checking: Promise<void> | null = null;
  const checkKey = (): Promise<void> => {
    const now = pageKey(getLocation());
    if (now === key) return checking ?? Promise.resolve();
    key = now;
    checking = (async () => {
      const saved = (await kv.get(now)) ?? [];
      if (key === now) state.load(saved);
    })().finally(() => {
      checking = null;
    });
    return checking;
  };

  const ready = (async () => {
    state.load((await kv.get(key)) ?? []);
  })();

  // Anti-rebond de 300 ms avec attente maximale de 1 s : une page qui mute en continu
  // ne doit pas empêcher la réapplication du flou.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastRun = Date.now();
  const run = (): void => {
    clearTimeout(timer);
    timer = undefined;
    lastRun = Date.now();
    void checkKey();
    state.applyAll();
  };
  const schedule = (): void => {
    clearTimeout(timer);
    if (Date.now() - lastRun >= MAX_WAIT_MS) run();
    else timer = setTimeout(run, DEBOUNCE_MS);
  };

  // childList + subtree seulement : les attributs (data-myloom-blur) ne bouclent pas.
  // Une page qui retire nos feuilles de style les retrouve aussitôt (sans attendre l'anti-rebond).
  const observer = new MutationObserver(() => {
    ensureStyles();
    schedule();
  });
  observer.observe(doc.body ?? doc.documentElement, {
    childList: true,
    subtree: true,
  });
  win?.addEventListener('popstate', () => void checkKey());

  const toolbar = createToolbar(doc, state, () => {});
  runtime.onMessage.addListener((msg) => {
    if (msg?.type !== 'toggle-toolbar') return;
    void checkKey().then(() => {
      if (toolbar.isOpen) toolbar.close();
      else toolbar.open();
    });
  });

  const stop = (): void => {
    observer.disconnect();
    clearTimeout(timer);
  };
  return { state, toolbar, checkKey, ready, stop };
}
