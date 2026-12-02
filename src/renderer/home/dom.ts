type Child = Node | string | null | false | undefined;
type Props = Record<string, unknown> & { class?: string; on?: Record<string, (e: Event) => void> };

/** Petit constructeur DOM (pas de innerHTML : tout le texte passe par textContent). */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v as string;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v as Record<string, (e: Event) => void>)) node.addEventListener(ev, fn);
    else if (v === true) node.setAttribute(k, '');
    else if (v !== false && v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  for (const c of children) if (c) node.append(c);
  return node;
}

/** Interrupteur accessible (role=switch). */
export function toggle(label: string, value: boolean, onChange: (on: boolean) => void): HTMLElement {
  const btn = el('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(value) },
    el('span', { class: 'knob' }));
  const row = el('label', { class: 'row toggle' }, el('span', {}, label), btn);
  btn.addEventListener('click', () => {
    const on = btn.getAttribute('aria-checked') !== 'true';
    btn.setAttribute('aria-checked', String(on));
    onChange(on);
  });
  return row;
}

/** Écarte les valeurs vides avant `append`/`replaceChildren` (qui écriraient « null »). */
export const nodes = (...c: Child[]): Array<Node | string> => c.filter((x): x is Node | string => !!x);
