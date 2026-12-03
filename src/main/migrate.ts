import { existsSync, mkdirSync, copyFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Reprise des données de l'ancien nom (« my-loom ») : réglages copiés et sessions inachevées
 * déplacées vers le dossier de LoonyRec, seulement si celui-ci ne les a pas déjà.
 * Renvoie ce qui a été repris (pour le journal).
 */
export function migrateLegacyUserData(appDataDir: string, newDir: string, legacyName = 'my-loom'): string[] {
  const oldDir = join(appDataDir, legacyName);
  if (oldDir === newDir || !existsSync(oldDir)) return [];
  const done: string[] = [];
  mkdirSync(newDir, { recursive: true });
  const oldSettings = join(oldDir, 'settings.json');
  const newSettings = join(newDir, 'settings.json');
  if (existsSync(oldSettings) && !existsSync(newSettings)) {
    copyFileSync(oldSettings, newSettings);
    done.push('settings.json');
  }
  const oldSessions = join(oldDir, 'sessions');
  const newSessions = join(newDir, 'sessions');
  if (existsSync(oldSessions) && !existsSync(newSessions)) {
    renameSync(oldSessions, newSessions);
    done.push('sessions');
  }
  return done;
}
