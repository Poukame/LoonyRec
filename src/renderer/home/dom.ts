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

/** Curseur (0–100 par défaut) : `onInput` pendant le glissé (aperçu), `onChange` au relâchement (enregistrement). */
export function slider(
  label: string, value: number, labels: [string, string],
  onInput: (v: number) => void, onChange: (v: number) => void,
  range: { min: number; max: number; step: number } = { min: 0, max: 100, step: 5 },
): { row: HTMLElement; setEnabled(on: boolean): void } {
  const input = el('input', {
    type: 'range', min: String(range.min), max: String(range.max), step: String(range.step), value: String(value), 'aria-label': label,
  }) as HTMLInputElement;
  input.addEventListener('input', () => onInput(Number(input.value)));
  input.addEventListener('change', () => onChange(Number(input.value)));
  const row = el('div', { class: 'slider' },
    el('span', { class: 'label' }, label),
    el('div', { class: 'slider-track' }, el('span', { class: 'muted' }, labels[0]), input, el('span', { class: 'muted' }, labels[1])));
  return {
    row,
    setEnabled(on) { input.disabled = !on; row.classList.toggle('disabled', !on); },
  };
}

/** Écarte les valeurs vides avant `append`/`replaceChildren` (qui écriraient « null »). */
export const nodes = (...c: Child[]): Array<Node | string> => c.filter((x): x is Node | string => !!x);
