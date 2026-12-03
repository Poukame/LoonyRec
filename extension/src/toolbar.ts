import type { BlurState } from './blur-state';

export interface Toolbar {
  open(): void;
  close(): void;
  readonly isOpen: boolean;
  host: HTMLElement;
}

const HOST_ATTR = 'data-myloom-toolbar';

const CSS = `
:host{all:initial}
.bar{pointer-events:auto;display:flex;gap:4px;padding:6px;border-radius:999px;background:#1f1b2e;box-shadow:0 4px 18px rgba(0,0,0,.35);font:13px system-ui,sans-serif}
button{all:unset;cursor:pointer;padding:6px 14px;border-radius:999px;color:#e9e5f5;font:inherit}
button:hover{background:#3a3354}
button.active{background:#7c3aed;color:#fff}
.hl{position:fixed;display:none;box-sizing:border-box;border:2px dashed #7c3aed;background:rgba(124,58,237,.12);pointer-events:none}
`;

export function createToolbar(doc: Document, state: BlurState, onClose: () => void): Toolbar {
  const host = doc.createElement('div');
  host.setAttribute(HOST_ATTR, '');
  host.style.cssText =
    'position:fixed;left:0;right:0;bottom:24px;display:flex;justify-content:center;pointer-events:none;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = CSS;
  const bar = doc.createElement('div');
  bar.className = 'bar';
  const mk = (label: string, cls: string | null, fn: () => void): HTMLButtonElement => {
    const b = doc.createElement('button');
    b.textContent = label;
    if (cls) b.className = cls;
    b.addEventListener('click', fn);
    bar.appendChild(b);
    return b;
  };
  const hl = doc.createElement('div');
  hl.className = 'hl';
  mk('Sélectionner', 'active', () => {});
  mk('Effacer', null, () => state.clear());
  mk('Terminé', null, () => tb.close());
  root.append(style, bar, hl);

  let opened = false;
  const win: EventTarget = doc.defaultView ?? doc;
  // <html> et <body> sont refusés : flouter <html> flouterait aussi la barre.
  const isRoot = (t: Element): boolean => t === doc.documentElement || t === doc.body;

  const inHost = (e: Event): boolean => e.composedPath().includes(host);

  const swallow = (e: Event): void => {
    if (inHost(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const onClick = (e: Event): void => {
    if (inHost(e)) return;
    swallow(e);
    const t = e.target;
    if (t instanceof Element && !isRoot(t)) state.toggle(t);
  };
  const onMove = (e: Event): void => {
    const t = e.target;
    if (inHost(e) || !(t instanceof Element) || isRoot(t)) {
      hl.style.display = 'none';
      return;
    }
    const r = t.getBoundingClientRect();
    hl.style.display = 'block';
    hl.style.left = `${r.left}px`;
    hl.style.top = `${r.top}px`;
    hl.style.width = `${r.width}px`;
    hl.style.height = `${r.height}px`;
  };
  const onKey = (e: Event): void => {
    if ((e as KeyboardEvent).key === 'Escape') tb.close();
  };

  // Les autres événements de souris sont aussi bloqués pour que la page ne réagisse pas.
  const swallowed = ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend'];

  const tb: Toolbar = {
    host,
    get isOpen() {
      return opened;
    },
    open() {
      if (opened) return;
      opened = true;
      hl.style.display = 'none';
      doc.documentElement.appendChild(host);
      win.addEventListener('click', onClick, true);
      win.addEventListener('mousemove', onMove, true);
      win.addEventListener('keydown', onKey, true);
      for (const t of swallowed) win.addEventListener(t, swallow, true);
    },
    close() {
      if (!opened) return;
      opened = false;
      win.removeEventListener('click', onClick, true);
      win.removeEventListener('mousemove', onMove, true);
      win.removeEventListener('keydown', onKey, true);
      for (const t of swallowed) win.removeEventListener(t, swallow, true);
      host.remove();
      onClose();
    },
  };
  return tb;
}
