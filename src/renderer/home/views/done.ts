import { el } from '../dom';
import { fileName } from '../../../shared/home-model';
import { t } from '../../../shared/i18n';

export interface DoneCtx {
  api: Window['myloom']['home'];
  result: { mainPath: string; webcamPath: string | null };
  edit(): void;
  again(): void;
}

export function mountDone(root: HTMLElement, ctx: DoneCtx): void {
  const err = el('p', { class: 'banner error', role: 'alert', hidden: true });
  const hint = el('p', { class: 'muted', role: 'status', hidden: true }, t('done.youtubeHint'));
  const run = (action: Promise<void>, after?: () => void): void => {
    err.hidden = true;
    action.then(after, (e: unknown) => {
      hint.hidden = true;
      err.hidden = false;
      err.textContent = e instanceof Error ? e.message : String(e);
    });
  };
  root.append(el('section', { class: 'view center' },
    el('h1', {}, t('done.title')),
    el('p', { class: 'filename' }, fileName(ctx.result.mainPath)),
    ctx.result.webcamPath ? el('p', { class: 'filename muted' }, fileName(ctx.result.webcamPath)) : null,
    err,
    hint,
    el('div', { class: 'actions' },
      el('button', {
        type: 'button', class: 'secondary',
        on: {
          click: () => run(ctx.api.openFolder(ctx.result.mainPath)),
        },
      }, t('done.openFolder')),
      el('button', {
        type: 'button', class: 'secondary',
        on: {
          click: () => run(ctx.api.publishYoutube(ctx.result.mainPath), () => { hint.hidden = false; }),
        },
      }, t('done.youtube')),
      el('button', { type: 'button', class: 'secondary', on: { click: ctx.edit } }, t('done.edit')),
      el('button', { type: 'button', class: 'primary', on: { click: ctx.again } }, t('done.again')))));
}
