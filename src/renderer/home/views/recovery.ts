import { el } from '../dom';
import { recoveryBannerText } from '../../../shared/home-model';
import { t } from '../../../shared/i18n';

export interface RecoveryCtx {
  api: Window['myloom']['home'];
  /** Appelé quand la liste a changé (finalisation lancée ou session supprimée). */
  refresh(): void;
  showError(message: string): void;
}

/** Bandeau de reprise pour une session interrompue (une ligne par session). */
export function recoveryBanner(session: { id: string; createdAt: string }, ctx: RecoveryCtx): HTMLElement {
  const actions = el('div', { class: 'inline' });
  const finalize = el('button', { type: 'button', class: 'link' }, t('recovery.finalize'));
  const discard = el('button', { type: 'button', class: 'link danger' }, t('recovery.delete'));
  const fail = (e: unknown): void => ctx.showError(e instanceof Error ? e.message : String(e));

  finalize.addEventListener('click', () => {
    finalize.disabled = discard.disabled = true;
    ctx.api.finalizeSession(session.id).then(ctx.refresh, (e: unknown) => { fail(e); finalize.disabled = discard.disabled = false; });
  });
  discard.addEventListener('click', () => {
    // Confirmation en deux temps, sans boîte de dialogue native.
    actions.replaceChildren(
      el('span', {}, t('recovery.confirm')),
      el('button', {
        type: 'button', class: 'link danger',
        on: { click: () => { ctx.api.discardSession(session.id).then(ctx.refresh, fail); } },
      }, t('recovery.confirmYes')),
      el('button', { type: 'button', class: 'link', on: { click: () => actions.replaceChildren(finalize, ' · ', discard) } }, t('common.cancel')));
  });
  actions.append(finalize, ' · ', discard);
  return el('div', { class: 'banner recovery', role: 'status' }, el('p', {}, recoveryBannerText(session.createdAt)), actions);
}
