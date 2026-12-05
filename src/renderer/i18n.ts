import { bcp47, isLocale, isMessageKey, setLocale, t } from '../shared/i18n';

/**
 * Textes fixes des pages HTML : `data-i18n="clé"` remplace le texte, `data-i18n-title="clé"` l'infobulle.
 * Les textes construits en TypeScript appellent `t()` directement.
 */
export function applyStaticTexts(root: ParentNode = document): void {
  for (const node of root.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const key = node.dataset['i18n'] ?? '';
    if (isMessageKey(key)) node.textContent = t(key);
  }
  for (const node of root.querySelectorAll<HTMLElement>('[data-i18n-title]')) {
    const key = node.dataset['i18nTitle'] ?? '';
    if (isMessageKey(key)) node.title = t(key);
  }
}

/** Langue de la fenêtre : celle donnée par le main au chargement, puis chaque changement (`onChange` redessine). */
export function initI18n(onChange?: () => void): void {
  const api = window.myloom.app;
  const apply = (locale: unknown): void => {
    if (isLocale(locale)) setLocale(locale);
    document.documentElement.lang = bcp47();
    applyStaticTexts();
  };
  apply(api.locale);
  api.onLocaleChanged((locale) => {
    apply(locale);
    onChange?.();
  });
}
