import { el, nodes, toggle } from '../dom';
import { keyEventToAccelerator, findDuplicateShortcuts } from '../../../shared/accelerator';
import {
  SHORTCUT_FIELDS, applyCapturedShortcut, duplicateMessages, shortcutLabel, shortcutName, shortcutTaken,
} from '../../../shared/home-model';
import { LOCALE_NAMES, LOCALES, isLocale, t } from '../../../shared/i18n';
import type { Settings, Shortcuts } from '../../../shared/types';

export interface SettingsCtx { api: Window['myloom']['home']; close(): void }

export function mountSettings(root: HTMLElement, ctx0: SettingsCtx): void {
  // Pendant la saisie d'un raccourci, ceux de l'appli sont suspendus : les rétablir en quittant la vue.
  const ctx: SettingsCtx = { ...ctx0, close: () => { void ctx0.api.captureShortcuts(false); ctx0.close(); } };
  const section = el('section', { class: 'view' }, el('h1', {}, t('settings.title')), el('p', { class: 'muted' }, t('common.loading')));
  root.append(section);
  ctx.api.getSettings().then((s) => render(section, ctx, s), (e: unknown) => {
    section.replaceChildren(el('p', { class: 'banner error', role: 'alert' }, e instanceof Error ? e.message : String(e)),
      el('button', { type: 'button', class: 'secondary', on: { click: ctx.close } }, t('common.back')));
  });
}

function render(section: HTMLElement, ctx: SettingsCtx, loaded: Settings): void {
  let draft: Settings = structuredClone(loaded);
  const errors: Partial<Record<keyof Shortcuts, string>> = {};
  let formError = '';

  const draw = (): void => {
    // Chaque langue est nommée dans sa propre langue : on la retrouve même si l'interface est dans une autre.
    const language = el('select', { 'aria-label': t('settings.language'), on: {
      change: (e) => {
        const v = (e.target as HTMLSelectElement).value;
        if (isLocale(v)) draft = { ...draft, language: v };
      },
    } }, ...LOCALES.map((l) => el('option', { value: l, selected: draft.language === l }, LOCALE_NAMES[l])));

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
    }, t('settings.change'));

    const fields = SHORTCUT_FIELDS.map((k) => {
      const input = el('input', {
        type: 'text', readonly: true, class: 'shortcut', 'data-field': k,
        value: shortcutLabel(draft.shortcuts[k]), 'aria-label': shortcutName(k),
        'aria-invalid': errors[k] ? 'true' : 'false',
        placeholder: t('settings.pressCombo'),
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
      return el('label', { class: 'field' }, el('span', {}, shortcutName(k)), input,
        errors[k] ? el('span', { class: 'field-error', role: 'alert' }, errors[k]) : null);
    });

    const bar = el('select', { 'aria-label': t('settings.barTitle'), on: {
      change: (e) => { draft = { ...draft, singleScreenBar: (e.target as HTMLSelectElement).value as Settings['singleScreenBar'] }; },
    } },
      el('option', { value: 'hidden', selected: draft.singleScreenBar === 'hidden' }, t('settings.barHidden')),
      el('option', { value: 'discreet', selected: draft.singleScreenBar === 'discreet' }, t('settings.barDiscreet')));

    const webcamFile = toggle(t('settings.separateWebcamFile'), draft.separateWebcamFile, (on) => { draft = { ...draft, separateWebcamFile: on }; });

    const save = el('button', {
      type: 'button', class: 'primary',
      on: {
        click: () => {
          save.disabled = true;
          const patch = {
            language: draft.language, outputDir: draft.outputDir, shortcuts: draft.shortcuts,
            singleScreenBar: draft.singleScreenBar, separateWebcamFile: draft.separateWebcamFile,
          };
          ctx.api.saveSettings(patch).then((r) => {
            if (r.ok) { ctx.close(); return; }
            for (const f of Object.keys(errors) as Array<keyof Shortcuts>) delete errors[f];
            const dupMsgs = duplicateMessages(findDuplicateShortcuts(draft.shortcuts), draft.shortcuts);
            const taken = shortcutTaken();
            for (const k of r.failedShortcuts) errors[k] = r.error === taken ? taken : (dupMsgs[k] ?? r.error);
            formError = r.failedShortcuts.length === 0 ? r.error : '';
            draw();
          }, (e: unknown) => { formError = e instanceof Error ? e.message : String(e); draw(); });
        },
      },
    }, t('common.save'));

    section.replaceChildren(...nodes(
      el('h1', {}, t('settings.title')),
      formError ? el('p', { class: 'banner error', role: 'alert' }, formError) : null,
      el('h2', {}, t('settings.language')),
      language,
      el('h2', {}, t('settings.outputDir')),
      el('div', { class: 'row' }, dirLabel, change),
      el('h2', {}, t('settings.shortcuts')),
      ...fields,
      el('h2', {}, t('settings.barTitle')),
      bar,
      el('h2', {}, t('settings.webcamTitle')),
      webcamFile,
      el('p', { class: 'muted' }, t('settings.separateWebcamFileHint')),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'secondary', on: { click: ctx.close } }, t('common.cancel')), save),
      el('p', { class: 'muted version' }, `LoonyRec · ${t('about.version', { version: window.myloom.app.version })}`)));
  };
  draw();
}
