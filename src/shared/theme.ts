export const THEMES = ['system', 'light', 'dark'] as const;
/** Appearance of the app's windows; `system` follows the desktop. */
export type Theme = typeof THEMES[number];
export const THEME_DEFAULT: Theme = 'system';
export const isTheme = (v: unknown): v is Theme => (THEMES as readonly unknown[]).includes(v);
