import { isNewer, whatsNew, type UpdateState, type UpdateView } from '../../shared/update';
import type { Settings } from '../../shared/types';
import { REQUEST, type Fetch } from './appimage';

export const API_URL = 'https://api.github.com/repos/Poukame/LoonyRec/releases/latest';
const ASSET = /^LoonyRec-.+-x86_64\.AppImage$/;
const TIMEOUT_MS = 15_000;
/** Wall-clock time between two automatic checks, and how often to see whether one is due. */
const CHECK_INTERVAL_MS = 24 * 3600 * 1000;
export const TIMER_MS = 3600 * 1000;

export interface Release {
  version: string;
  notes: string;
  assetUrl: string;
  assetSize: number;
  /** File holding the SHA-256 of the AppImage. */
  shaUrl: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The release described by the API's answer; throws if the answer is not one. */
export function parseRelease(info: unknown): Release {
  if (!isObj(info) || typeof info['tag_name'] !== 'string') throw new Error('not a release');
  const assets = (Array.isArray(info['assets']) ? info['assets'] : []).filter(isObj);
  const appImage = assets.find((a) => ASSET.test(str(a['name'])));
  const sum = appImage && assets.find((a) => a['name'] === `${str(appImage['name'])}.sha256`);
  const size = appImage?.['size'];
  return {
    version: info['tag_name'].replace(/^v/, ''),
    notes: whatsNew(str(info['body'])),
    assetUrl: str(appImage?.['browser_download_url']),
    assetSize: typeof size === 'number' ? size : 0,
    shaUrl: str(sum?.['browser_download_url']),
  };
}

export interface UpdaterDeps {
  current: string;
  fetch: Fetch;
  settings: {
    get(): Promise<Pick<Settings, 'checkUpdates' | 'lastUpdateCheck'>>;
    /** Remembers the date of a successful check. */
    checked(at: number): Promise<void>;
  };
  /** Installs a release; null when this copy cannot replace itself. */
  install: ((r: Release, signal: AbortSignal, onProgress: (percent: number) => void) => Promise<void>) | null;
  now(): number;
  onChange(v: UpdateView): void;
  onFound(version: string): void;
}

/** Checks GitHub for a newer release and holds the state of the update. */
export function createUpdater(deps: UpdaterDeps) {
  let state: UpdateState = 'idle';
  let release: Release | null = null;
  let progress = 0;
  let error = '';
  let download: AbortController | null = null;

  const view = (): UpdateView => ({
    state, progress, error, canInstall: deps.install !== null,
    release: release && { version: release.version, notes: release.notes },
  });
  const set = (s: UpdateState): void => { state = s; deps.onChange(view()); };

  async function fetchLatest(): Promise<Release> {
    const res = await deps.fetch(API_URL, { ...REQUEST, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseRelease(await res.json());
  }

  async function startDownload(r: Release): Promise<void> {
    if (!deps.install) return;
    const job = download = new AbortController();
    error = '';
    progress = 0;
    set('downloading');
    try {
      await deps.install(r, job.signal, (p) => {
        if (download !== job) return;
        progress = p;
        deps.onChange(view());
      });
      if (download === job) set('ready');
    } catch (e) {
      if (download !== job) return; // cancelled
      error = e instanceof Error ? e.message : String(e);
      set('installFailed');
    } finally {
      if (download === job) download = null;
    }
  }

  /** `retry`: the user wants this update, so it is downloaded as soon as the check ends. */
  async function check(retry = false): Promise<void> {
    if (state === 'checking' || state === 'downloading' || state === 'ready') return;
    error = '';
    set('checking');
    let latest: Release;
    try {
      latest = await fetchLatest();
    } catch (e) {
      console.warn('[update] check failed:', e);
      if (retry && release) return startDownload(release); // the installer then gives a real reason if it fails
      // A network drop must not hide an update that is already known.
      return set(release ? 'available' : 'checkFailed');
    }
    await deps.settings.checked(deps.now()).catch((e: unknown) => console.warn('[update] date not saved:', e));
    release = isNewer(latest.version, deps.current) ? latest : null;
    if (!release) return set('current');
    if (retry) return startDownload(release);
    set('available');
    deps.onFound(release.version);
  }

  return {
    view,
    check: (): Promise<void> => check(),
    async checkIfDue(): Promise<void> {
      const s = await deps.settings.get();
      const age = deps.now() - s.lastUpdateCheck; // a date in the future is a wrong clock
      if (s.checkUpdates && !(age >= 0 && age < CHECK_INTERVAL_MS)) await check();
    },
    async checkAtStart(): Promise<void> {
      if ((await deps.settings.get()).checkUpdates) await check();
    },
    async install(): Promise<void> {
      if (!deps.install || !release) return;
      if (state === 'available') await startDownload(release);
      // The files of a release can be replaced on GitHub: ask again, or trying again could fail for ever.
      else if (state === 'installFailed') await check(true);
    },
    /** Also run when the app quits: the partial download is removed at once. */
    cancel(): void {
      const job = download;
      if (!job) return;
      download = null;
      job.abort();
      set('available');
    },
  };
}
export type Updater = ReturnType<typeof createUpdater>;

/** Announces each new version once, never over a recording (`isBusy`): it then waits for `idle()`. */
export function createUpdateNotifier(deps: {
  notified(): Promise<string>;
  isBusy(): boolean;
  /** Whether a held message is still worth showing. */
  isPending(version: string): boolean;
  /** Shows the message and remembers the version. */
  show(version: string): void;
}) {
  let held: string | null = null;
  return {
    async found(version: string): Promise<void> {
      const last = await deps.notified();
      if (version === last || isNewer(last, version)) return;
      if (deps.isBusy()) held = version;
      else deps.show(version);
    },
    idle(): void {
      if (held === null || deps.isBusy()) return;
      const version = held;
      held = null;
      if (deps.isPending(version)) deps.show(version);
    },
  };
}
