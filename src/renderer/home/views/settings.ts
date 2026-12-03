import { el, nodes } from '../dom';
import { keyEventToAccelerator, findDuplicateShortcuts } from '../../../shared/accelerator';
import {
  SHORTCUT_NAMES, SHORTCUT_TAKEN, applyCapturedShortcut, duplicateMessages, shortcutLabel,
} from '../../../shared/home-model';
import type { Settings, Shortcuts } from '../../../shared/types';

export interface SettingsCtx { api: Window['myloom']['home']; close(): void }

export function mountSettings(root: HTMLElement, ctx0: SettingsCtx): void {
  // Pendant la saisie d'un raccourci, ceux de l'appli sont suspendus : les rétablir en quittant la vue.
  const ctx: SettingsCtx = { ...ctx0, close: () => { void ctx0.api.captureShortcuts(false); ctx0.close(); } };
  const section = el('section', { class: 'view' }, el('h1', {}, 'Réglages'), el('p', { class: 'muted' }, 'Chargement…'));
  root.append(section);
  ctx.api.getSettings().then((s) => render(section, ctx, s), (e: unknown) => {
    section.replaceChildren(el('p', { class: 'banner error', role: 'alert' }, e instanceof Error ? e.message : String(e)),
      el('button', { type: 'button', class: 'secondary', on: { click: ctx.close } }, 'Retour'));
  });
}

function render(section: HTMLElement, ctx: SettingsCtx, loaded: Settings): void {
  let draft: Settings = structuredClone(loaded);
  const errors: Partial<Record<keyof Shortcuts, string>> = {};
  let formError = '';

  const draw = (): void => {
    const dirLabel = el('code', { class: 'path', 'data-testid': 'output-dir' }, draft.outputDir);
    const change = el('button', {
      type: 'button', class: 'secondary',
      on: {
        click: () => {
          ctx.api.pickOutputDir().then((p) => {
            if (p) { draft = { ...draft, outputDir: p }; formError = ''; draw(); }
          }, (e: unknown) => { formError = e instanceof Error ? e.message : String(e); draw(); });
        },
      },
    }, 'Changer…');

    const fields = (Object.keys(SHORTCUT_NAMES) as Array<keyof Shortcuts>).map((k) => {
      const input = el('input', {
        type: 'text', readonly: true, class: 'shortcut', 'data-field': k,
        value: shortcutLabel(draft.shortcuts[k]), 'aria-label': SHORTCUT_NAMES[k],
        'aria-invalid': errors[k] ? 'true' : 'false',
        placeholder: 'Appuyez sur la combinaison…',
      });
      input.addEventListener('focus', () => void ctx.api.captureShortcuts(true));
      input.addEventListener('blur', () => void ctx.api.captureShortcuts(false));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') return;
        e.preventDefault();
        const accel = keyEventToAccelerator(e);
        if (accel === null && ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return; // modificateur seul : on attend la touche
        const out = applyCapturedShortcut(draft.shortcuts, k, accel);
        if (accel !== null) draft = { ...draft, shortcuts: out.shortcuts };
        for (const f of Object.keys(errors) as Array<keyof Shortcuts>) delete errors[f];
        Object.assign(errors, duplicateMessages(findDuplicateShortcuts(draft.shortcuts), draft.shortcuts));
        if (out.error && accel === null) errors[k] = out.error;
        formError = '';
        draw();
        section.querySelector<HTMLInputElement>(`input[data-field="${k}"]`)?.focus();
      });
      return el('label', { class: 'field' }, el('span', {}, SHORTCUT_NAMES[k]), input,
        errors[k] ? el('span', { class: 'field-error', role: 'alert' }, errors[k]) : null);
    });

    const bar = el('select', { 'aria-label': 'Quand la barre ne peut pas aller sur un autre écran', on: {
      change: (e) => { draft = { ...draft, singleScreenBar: (e.target as HTMLSelectElement).value as Settings['singleScreenBar'] }; },
    } },
      el('option', { value: 'hidden', selected: draft.singleScreenBar === 'hidden' }, 'Cacher la barre'),
      el('option', { value: 'discreet', selected: draft.singleScreenBar === 'discreet' }, 'Barre discrète'));

    const save = el('button', {
      type: 'button', class: 'primary',
      on: {
        click: () => {
          save.disabled = true;
          ctx.api.saveSettings({ outputDir: draft.outputDir, shortcuts: draft.shortcuts, singleScreenBar: draft.singleScreenBar }).then((r) => {
            if (r.ok) { ctx.close(); return; }
            for (const f of Object.keys(errors) as Array<keyof Shortcuts>) delete errors[f];
            const dupMsgs = duplicateMessages(findDuplicateShortcuts(draft.shortcuts), draft.shortcuts);
            for (const k of r.failedShortcuts) errors[k] = r.error === SHORTCUT_TAKEN ? SHORTCUT_TAKEN : (dupMsgs[k] ?? r.error);
            formError = r.failedShortcuts.length === 0 ? r.error : '';
            draw();
          }, (e: unknown) => { formError = e instanceof Error ? e.message : String(e); draw(); });
        },
      },
    }, 'Enregistrer');

    section.replaceChildren(...nodes(
      el('h1', {}, 'Réglages'),
      formError ? el('p', { class: 'banner error', role: 'alert' }, formError) : null,
      el('h2', {}, 'Dossier de sortie'),
      el('div', { class: 'row' }, dirLabel, change),
      el('h2', {}, 'Raccourcis clavier'),
      ...fields,
      el('h2', {}, 'Quand la barre ne peut pas aller sur un autre écran'),
      bar,
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'secondary', on: { click: ctx.close } }, 'Annuler'), save)));
  };
  draw();
}
