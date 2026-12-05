import { el } from '../dom';
import { progressPercent } from '../../../shared/home-model';
import { t } from '../../../shared/i18n';

export interface ProgressHandle { update(ratio: number): void }

export function mountProgress(root: HTMLElement): ProgressHandle {
  const bar = el('progress', { max: 100, value: 0, 'aria-label': t('progress.aria') });
  const pct = el('span', { class: 'muted' }, t('progress.percent', { p: 0 }));
  root.append(el('section', { class: 'view center' },
    el('h1', {}, t('progress.title')),
    bar, pct,
    el('p', { class: 'muted' }, t('progress.hint'))));
  return {
    update(ratio) {
      const p = progressPercent(ratio);
      bar.value = p;
      pct.textContent = t('progress.percent', { p });
    },
  };
}
