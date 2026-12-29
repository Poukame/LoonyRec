import { createHash } from 'node:crypto';
import { chmodSync, closeSync, fsync, openSync, realpathSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { t } from '../../shared/i18n';
import type { Release } from './updater';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Without receiving anything, however long the whole download is. */
const IDLE_MS = 30_000;

/** Says nothing about the user: no cookies, no language, no version. */
export const REQUEST: RequestInit = {
  credentials: 'omit', cache: 'no-store', headers: { 'User-Agent': 'LoonyRec', 'Accept-Language': 'en' },
};

/**
 * The AppImage this copy runs from, or null. Programs started by another AppImage inherit its
 * variables: they only count if this executable really comes from the mounted image.
 */
export function runningAppImage(env: NodeJS.ProcessEnv, execPath: string): string | null {
  const { APPIMAGE, APPDIR } = env;
  return APPIMAGE && APPDIR && execPath.startsWith(APPDIR.replace(/\/+$/, '') + sep) ? APPIMAGE : null;
}

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() === true;

function saveError(e: unknown, folder: string): Error {
  const { code, message } = e as NodeJS.ErrnoException;
  return new Error(code === 'EACCES' || code === 'EPERM' || code === 'EROFS'
    ? t('update.notWritable', { folder })
    : t('update.notSaved', { detail: message }));
}

/**
 * Replaces the AppImage at `path` with the one of the release, once its size and SHA-256 are checked.
 * The running copy is not disturbed: the new file takes its name, the old one lives until the app quits.
 * Aborting removes the partial file at once (synchronously: the app may be quitting).
 */
export async function installAppImage(
  release: Release, path: string, fetch: Fetch, signal: AbortSignal, onProgress: (percent: number) => void,
): Promise<void> {
  if (!release.assetUrl || !release.assetSize || !release.shaUrl) throw new Error(t('update.noAppImage'));
  if (!isFile(path)) throw new Error(t('update.moved'));
  const target = realpathSync(path);
  const folder = dirname(target);
  const part = join(folder, `.${basename(target)}.part`);

  const idle = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const alive = (): void => { clearTimeout(timer); timer = setTimeout(() => idle.abort(), IDLE_MS); };
  const get = async (url: string): Promise<Response> => {
    alive();
    const res = await fetch(url, { ...REQUEST, signal: AbortSignal.any([signal, idle.signal]) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  };
  const network = <T>(p: Promise<T>): Promise<T> => p.catch(() => { throw new Error(t('update.downloadFailed')); });
  const disk = <T>(fn: () => T): T => { try { return fn(); } catch (e) { throw saveError(e, folder); } };

  let fd: number | null = null;
  const discard = (): void => {
    if (fd === null) return;
    const open = fd;
    fd = null;
    try { closeSync(open); } catch { /* full disk: the file must still go */ }
    try { rmSync(part, { force: true }); } catch { /* nothing more to do */ }
  };
  signal.addEventListener('abort', discard);
  try {
    const sums = await network(get(release.shaUrl).then((r) => r.text()));
    const expected = sums.trim().split(/\s+/)[0].toLowerCase();       // "<hex>  <name>"
    if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error(t('update.damaged'));
    const body = (await network(get(release.assetUrl))).body?.getReader();
    signal.throwIfAborted();
    if (!body) throw new Error(t('update.downloadFailed'));
    // Removed rather than overwritten: a leftover may be read-only, or a link elsewhere.
    disk(() => { rmSync(part, { force: true }); fd = openSync(part, 'wx'); });

    const digest = createHash('sha256');
    let size = 0;
    let percent = 0;
    for (;;) {
      const { done, value } = await network(body.read());
      signal.throwIfAborted();
      if (done) break;
      alive();
      disk(() => { for (let at = 0; at < value.length;) at += writeSync(fd!, value, at); });
      digest.update(value);
      size += value.length;
      const now = Math.min(100, Math.floor((size * 100) / release.assetSize));
      if (now !== percent) onProgress(percent = now);
    }
    clearTimeout(timer);
    if (size !== release.assetSize || digest.digest('hex') !== expected) throw new Error(t('update.damaged'));
    await promisify(fsync)(fd!).catch((e: unknown) => { throw saveError(e, folder); });
    signal.throwIfAborted();
    if (!isFile(path)) throw new Error(t('update.moved'));
    disk(() => {
      chmodSync(part, statSync(target).mode & 0o777);
      renameSync(part, target);
    });
    const written = fd!;
    fd = null;                                                        // installed: nothing left to discard
    closeSync(written);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', discard);
    discard();
  }
}
