/** Versions, release notes and update state, shared by the main process and the About window. */
export const REPO_URL = 'https://github.com/Poukame/LoonyRec';
export const CHANGELOG_URL = `${REPO_URL}/releases`;

export type UpdateState =
  | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'checkFailed' | 'installFailed';

export interface UpdateView {
  state: UpdateState;
  /** Newer release, once one is known. */
  release: { version: string; notes: string } | null;
  /** Download, 0–100. */
  progress: number;
  /** Why the installation failed (already translated). */
  error: string;
  /** False when the app cannot replace itself (not started from an AppImage): the download page is opened instead. */
  canInstall: boolean;
}

export const UPDATE_ACTIONS = ['check', 'install', 'cancel', 'restart', 'page'] as const;
export type UpdateAction = typeof UPDATE_ACTIONS[number];
export const isUpdateAction = (v: unknown): v is UpdateAction => (UPDATE_ACTIONS as readonly unknown[]).includes(v);

export interface AboutInfo {
  version: string;
  electron: string;
  chrome: string;
  node: string;
  iconDataUrl: string;
  /** Notes of the running version, from the changelog shipped with the app. */
  installed: { date: string; notes: string };
  checkUpdates: boolean;
  update: UpdateView;
}

/** [1, 0, 3] for "1.0.3" or "v1.0.3"; null for anything else, pre-releases included. */
export function parseVersion(text: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** The "What's new" part of a release body; without that heading, all that precedes "Install". */
export function whatsNew(body: string): string {
  const text = body.replace(/\r\n/g, '\n');
  const start = /^## What's new[ \t]*$/m.exec(text);
  return (start ? text.slice(start.index + start[0].length).split(/^## /m)[0] : text.split(/^## Install[ \t]*$/m)[0]).trim();
}

/** Date and notes of a version in the changelog ("## 1.2.3 (2026-01-31)", date optional); both empty if it is not there. */
export function changelogNotes(changelog: string, version: string): { date: string; notes: string } {
  for (const section of changelog.replace(/\r\n/g, '\n').split(/^## /m).slice(1)) {
    const end = section.indexOf('\n');
    const m = /^(\S+)(?: \(([^)]*)\))?\s*$/.exec(end < 0 ? section : section.slice(0, end));
    if (m?.[1] === version) return { date: m[2] ?? '', notes: end < 0 ? '' : section.slice(end).trim() };
  }
  return { date: '', notes: '' };
}
