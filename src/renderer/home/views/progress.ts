import { el } from '../dom';
import { progressPercent } from '../../../shared/home-model';

export interface ProgressHandle { update(ratio: number): void }

export function mountProgress(root: HTMLElement): ProgressHandle {
  const bar = el('progress', { max: 100, value: 0, 'aria-label': 'Progression de l\'assemblage' });
  const pct = el('span', { class: 'muted' }, '0 %');
  root.append(el('section', { class: 'view center' },
    el('h1', {}, 'Assemblage de la vidéo…'),
    bar, pct,
    el('p', { class: 'muted' }, 'Ne fermez pas LoonyRec, cela ne prend que quelques instants.')));
  return {
    update(ratio) {
      const p = progressPercent(ratio);
      bar.value = p;
      pct.textContent = `${p} %`;
    },
  };
}
