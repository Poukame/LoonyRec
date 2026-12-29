import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changelogNotes, isNewer, whatsNew } from '../../src/shared/update';
import { installAppImage, runningAppImage, type Fetch } from '../../src/main/update/appimage';
import { createUpdateNotifier, createUpdater, parseRelease, type Release, type UpdaterDeps } from '../../src/main/update/updater';

const release = (version: string) => ({
  tag_name: `v${version}`, body: "Intro\n## What's new\n\n- **Fast**\n\n## Install\nrun it",
  assets: [
    { name: `LoonyRec-${version}-x86_64.AppImage`, size: 5, browser_download_url: 'https://x/app' },
    { name: `LoonyRec-${version}-x86_64.AppImage.sha256`, size: 90, browser_download_url: 'https://x/sum' },
  ],
});

describe('versions and notes', () => {
  test('isNewer compares numbers and ignores pre-releases', () => {
    expect(isNewer('v0.10.0', '0.9.9')).toBe(true);
    expect(isNewer('0.1.0', '0.1.0')).toBe(false);
    expect(isNewer('0.0.9', '0.1.0')).toBe(false);
    expect(isNewer('1.0.0-beta', '0.1.0')).toBe(false);
  });
  test('whatsNew keeps the right part of a release body', () => {
    expect(whatsNew(release('1.0.0').body)).toBe('- **Fast**');
    expect(whatsNew('Fixes\r\n## Install\r\nx')).toBe('Fixes');
  });
  test('changelogNotes: date optional, unknown version empty; the shipped changelog has the current version', async () => {
    const log = '## 1.1.0 (2026-12-28)\n\n- b\n\n## 1.0.0\n- a\n';
    expect(changelogNotes(log, '1.1.0')).toEqual({ date: '2026-12-28', notes: '- b' });
    expect(changelogNotes(log, '1.0.0')).toEqual({ date: '', notes: '- a' });
    expect(changelogNotes(log, '2.0.0')).toEqual({ date: '', notes: '' });
    const { version } = JSON.parse(await readFile('package.json', 'utf8'));
    expect(changelogNotes(await readFile('CHANGELOG.md', 'utf8'), version).notes).not.toBe('');
  });
  test('parseRelease: assets found by name, wrong answers refused', () => {
    expect(parseRelease(release('1.2.0'))).toEqual({ version: '1.2.0', notes: '- **Fast**', assetUrl: 'https://x/app', assetSize: 5, shaUrl: 'https://x/sum' });
    expect(parseRelease({ tag_name: 'v1.2.0', body: null }).assetUrl).toBe('');
    expect(() => parseRelease({ message: 'Not Found' })).toThrow();
  });
  test('runningAppImage: only when the executable comes from the image', () => {
    const env = { APPIMAGE: '/a/L.AppImage', APPDIR: '/tmp/.mount_L' };
    expect(runningAppImage(env, '/tmp/.mount_L/loonyrec')).toBe('/a/L.AppImage');
    expect(runningAppImage(env, '/usr/lib/electron')).toBeNull();
    expect(runningAppImage({}, '/tmp/.mount_L/loonyrec')).toBeNull();
  });
});

function setup(over: Partial<UpdaterDeps> = {}) {
  let answer: () => Response = () => Response.json(release('0.2.0'));
  const settings = { checkUpdates: true, lastUpdateCheck: 0 };
  const states: string[] = [];
  const onFound = vi.fn();
  const fetch = vi.fn(async () => answer());
  const updater = createUpdater({
    current: '0.1.0', fetch, install: vi.fn(async () => undefined), now: () => 1e12, onFound,
    settings: { get: async () => settings, checked: async (at) => { settings.lastUpdateCheck = at; } },
    onChange: (v) => { if (states.at(-1) !== v.state) states.push(v.state); },
    ...over,
  });
  return { updater, settings, states, onFound, fetch, answer: (fn: () => Response) => { answer = fn; } };
}

describe('updater', () => {
  test('finds, installs, then is ready', async () => {
    const s = setup();
    await s.updater.check();
    expect(s.onFound).toHaveBeenCalledWith('0.2.0');
    await s.updater.install();
    expect(s.states).toEqual(['checking', 'available', 'downloading', 'ready']);
  });
  test('same version: up to date; server error: check failed', async () => {
    const s = setup();
    s.answer(() => Response.json(release('0.1.0')));
    await s.updater.check();
    expect(s.updater.view().state).toBe('current');
    s.answer(() => new Response('', { status: 404 }));
    await s.updater.check();
    expect(s.updater.view().state).toBe('checkFailed');
  });
  test('a network drop does not hide a known update', async () => {
    const s = setup();
    await s.updater.check();
    s.answer(() => { throw new Error('offline'); });
    await s.updater.check();
    expect(s.updater.view()).toMatchObject({ state: 'available', release: { version: '0.2.0' } });
  });
  test('automatic check: once a day, not when turned off, again when the clock was wrong', async () => {
    const s = setup();
    for (const [last, on, calls] of [[1e12 - 1000, true, 0], [1e12 - 25 * 3600e3, false, 0], [1e12 - 25 * 3600e3, true, 1], [2e12, true, 1]] as const) {
      Object.assign(s.settings, { lastUpdateCheck: last, checkUpdates: on });
      s.fetch.mockClear();
      await s.updater.checkIfDue();
      expect(s.fetch).toHaveBeenCalledTimes(calls);
    }
  });
  test('failed installation: the reason, then trying again asks GitHub again', async () => {
    const install = vi.fn(async () => undefined).mockRejectedValueOnce(new Error('disk'));
    const s = setup({ install });
    await s.updater.check();
    await s.updater.install();
    expect(s.updater.view()).toMatchObject({ state: 'installFailed', error: 'disk' });
    await s.updater.install();
    expect(s.fetch).toHaveBeenCalledTimes(2);
    expect(s.updater.view().state).toBe('ready');
  });
  test('cancel: back to available, whatever the installer says next', async () => {
    const s = setup({ install: (_r, signal) => new Promise((_ok, no) => signal.addEventListener('abort', () => no(new Error('aborted')))) });
    await s.updater.check();
    const done = s.updater.install();
    s.updater.cancel();
    await done;
    expect(s.updater.view()).toMatchObject({ state: 'available', error: '' });
  });
  test('notification: once per version, held during a recording', async () => {
    let busy = true;
    const show = vi.fn();
    const n = createUpdateNotifier({ notified: async () => '0.2.0', isBusy: () => busy, isPending: () => true, show });
    await n.found('0.2.0');
    await n.found('0.3.0');
    n.idle();
    expect(show).not.toHaveBeenCalled();
    busy = false;
    n.idle();
    n.idle();
    expect(show.mock.calls).toEqual([['0.3.0']]);
  });
});

describe('installAppImage', () => {
  let dir: string;
  let path: string;
  const data = Buffer.from('new version');
  const sum = createHash('sha256').update(data).digest('hex');
  const rel: Release = { version: '0.2.0', notes: '', assetUrl: 'https://x/app', assetSize: data.length, shaUrl: 'https://x/sum' };
  const serve = (sha = sum, body: BodyInit = data): Fetch => async (url) => new Response(url.endsWith('sum') ? `${sha}  name\n` : body);
  const run = (fetch: Fetch, r = rel, signal = new AbortController().signal, onProgress = (_: number) => {}) => installAppImage(r, path, fetch, signal, onProgress);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'update-'));
    path = join(dir, 'loonyrec.appimage');
    await writeFile(path, 'old');
    await chmod(path, 0o755);
  });
  afterEach(async () => { await chmod(dir, 0o755); await rm(dir, { recursive: true, force: true }); });
  const untouched = async () => {
    expect(await readFile(path, 'utf8')).toBe('old');
    expect(await readdir(dir)).toEqual(['loonyrec.appimage']);
  };

  test('replaces the file, keeps its name and mode', async () => {
    await writeFile(join(dir, '.loonyrec.appimage.part'), 'leftover');
    const progress: number[] = [];
    await run(serve(), rel, undefined, (p) => progress.push(p));
    expect(await readFile(path, 'utf8')).toBe('new version');
    expect((await stat(path)).mode & 0o777).toBe(0o755);
    expect(await readdir(dir)).toEqual(['loonyrec.appimage']);
    expect(progress.at(-1)).toBe(100);
  });
  test('wrong checksum, wrong size, no checksum file: refused, nothing changes', async () => {
    await expect(run(serve('0'.repeat(64)))).rejects.toThrow(/endommagé/);
    await expect(run(serve(), { ...rel, assetSize: 3 })).rejects.toThrow(/endommagé/);
    await expect(run(serve(), { ...rel, shaUrl: '' })).rejects.toThrow(/AppImage/);
    await expect(run(async () => new Response('', { status: 500 }))).rejects.toThrow(/téléchargement/);
    await untouched();
  });
  test('folder that cannot be written', async () => {
    await chmod(dir, 0o555);
    await expect(run(serve())).rejects.toThrow(/ne peut pas écrire/);
  });
  test('aborted: the partial file goes at once', async () => {
    const abort = new AbortController();
    const body = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(4)); } });   // never ends
    const reached = new Promise<void>((ok) => {
      void run(serve(sum, body), rel, abort.signal, () => ok()).catch(() => undefined);
    });
    await reached;
    expect(await readdir(dir)).toHaveLength(2);
    abort.abort();
    await untouched();
  });
});
