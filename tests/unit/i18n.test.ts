import { afterEach, describe, expect, test } from 'vitest';
import { CATALOGS, DEFAULT_LOCALE, LOCALES, bcp47, isLocale, isMessageKey, setLocale, t } from '../../src/shared/i18n';
import { recoveryBannerText, refusedShortcutsMessage, shortcutLabel, shortcutStartBlocker } from '../../src/shared/home-model';

afterEach(() => setLocale('fr_FR'));

describe('catalogues', () => {
  test('langue par défaut : en_US', () => expect(DEFAULT_LOCALE).toBe('en_US'));

  test.each(LOCALES)('%s : toutes les clés, aucun texte vide', (locale) => {
    const keys = Object.keys(CATALOGS.en_US).sort();
    expect(Object.keys(CATALOGS[locale]).sort()).toEqual(keys);
    for (const k of keys) expect(CATALOGS[locale][k as keyof typeof CATALOGS.en_US].trim()).not.toBe('');
  });

  test.each(LOCALES)('%s : mêmes paramètres {…} que l\'anglais', (locale) => {
    const params = (s: string): string[] => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const [k, en] of Object.entries(CATALOGS.en_US)) {
      expect(params(CATALOGS[locale][k as keyof typeof CATALOGS.en_US]), k).toEqual(params(en));
    }
  });
});

describe('t', () => {
  test('remplace les paramètres, garde ceux qui manquent', () => {
    setLocale('en_US');
    expect(t('display.n', { n: 2 })).toBe('Screen 2');
    expect(t('display.n')).toBe('Screen {n}');
  });

  test('suit la langue courante', () => {
    setLocale('es_ES');
    expect(t('setup.start')).toBe('Iniciar');
    setLocale('fr_FR');
    expect(t('setup.start')).toBe('Démarrer');
    setLocale('en_US');
    expect(t('setup.start')).toBe('Start');
  });

  test('isLocale, isMessageKey, bcp47', () => {
    expect(isLocale('es_ES')).toBe(true);
    expect(isLocale('de_DE')).toBe(false);
    expect(isMessageKey('setup.start')).toBe(true);
    expect(isMessageKey('toString')).toBe(false);
    expect(bcp47('fr_FR')).toBe('fr-FR');
  });
});

describe('textes partagés dans les autres langues', () => {
  test('anglais', () => {
    setLocale('en_US');
    expect(shortcutLabel('CommandOrControl+Shift+R')).toBe('Ctrl+Shift+R');
    expect(refusedShortcutsMessage(['blur'])).toBe('This shortcut is already used by another application: Blur.');
    expect(shortcutStartBlocker('zone', { windowXid: null, zone: null, cameraId: null, windowGone: false }))
      .toBe('To start with the shortcut, select an area first.');
    expect(recoveryBannerText('2026-12-02T14:30:00')).toMatch(/^An interrupted recording was found \(December 2, 2026 at .+\)\.$/);
  });

  test('espagnol', () => {
    setLocale('es_ES');
    expect(shortcutLabel('CommandOrControl+Shift+R')).toBe('Ctrl+Mayús+R');
    expect(recoveryBannerText('2026-12-02T14:30:00')).toBe('Se encontró una grabación interrumpida (2 de diciembre de 2026 a las 14:30).');
  });
});
