import { cssPath } from './selector';

export const BLUR_ATTR = 'data-myloom-blur';
export const BLUR_CSS = `[${BLUR_ATTR}]{filter:blur(12px)!important}`;

type Listener = (selectors: string[]) => void;

export class BlurState {
  private list: string[];
  private listeners: Listener[] = [];
  // Sélecteur enregistré au moment du clic : le DOM a pu bouger depuis.
  private readonly recorded = new WeakMap<Element, string>();

  constructor(
    private readonly doc: Document,
    initialSelectors: string[] = [],
  ) {
    this.list = [...initialSelectors];
  }

  get selectors(): string[] {
    return [...this.list];
  }

  toggle(el: Element): void {
    if (el.hasAttribute(BLUR_ATTR)) {
      el.removeAttribute(BLUR_ATTR);
      const own = new Set([cssPath(el), this.recorded.get(el)]);
      this.list = this.list.filter((s) => !own.has(s) && !this.matches(s, el));
    } else {
      const sel = cssPath(el);
      el.setAttribute(BLUR_ATTR, '');
      this.recorded.set(el, sel);
      if (!this.list.includes(sel)) this.list.push(sel);
    }
    this.emit();
  }

  // Remplace la liste (changement de page dans une SPA) sans émettre : rien à sauvegarder.
  load(selectors: string[]): void {
    this.doc.querySelectorAll(`[${BLUR_ATTR}]`).forEach((e) => e.removeAttribute(BLUR_ATTR));
    this.list = [...selectors];
    this.applyAll();
  }

  clear(): void {
    this.doc.querySelectorAll(`[${BLUR_ATTR}]`).forEach((e) => e.removeAttribute(BLUR_ATTR));
    this.list = [];
    this.emit();
  }

  applyAll(): void {
    for (const sel of this.list) {
      let found: NodeListOf<Element>;
      try {
        found = this.doc.querySelectorAll(sel);
      } catch {
        continue;
      }
      found.forEach((e) => {
        if (!e.hasAttribute(BLUR_ATTR)) e.setAttribute(BLUR_ATTR, '');
      });
    }
  }

  onChange(cb: Listener): void {
    this.listeners.push(cb);
  }

  private matches(sel: string, el: Element): boolean {
    try {
      return Array.from(this.doc.querySelectorAll(sel)).includes(el);
    } catch {
      return false;
    }
  }

  private emit(): void {
    const snapshot = this.selectors;
    for (const cb of this.listeners) cb(snapshot);
  }
}
