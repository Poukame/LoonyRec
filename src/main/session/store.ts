import { chmod, mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { outputBaseName } from '../settings';
import type { CaptureEncoder, CaptureMode, Rect } from '../../shared/types';

export interface JournalSegment {
  index: number;
  captureFile: string | null;
  captureSpawnEpochMs: number | null;
  webcamFile: string | null;
  webcamStartEpochMs: number | null;
  zones: Rect[];
}

export interface SessionJournal {
  version: 1;
  id: string;
  createdAt: string;
  status: 'recording' | 'stopped' | 'finalized';
  mode: CaptureMode;
  captureRect: Rect | null;
  encoder: CaptureEncoder;
  audio: { mic: string | null; system: string | null };
  hasWebcam: boolean;
  /** Full path without extension, e.g. '/home/user/Desktop/LoonyRec_2026-12-02_14-30-05'. */
  outputBase: string;
  segments: JournalSegment[];
}

const JOURNAL = 'journal.json';

export class SessionStore {
  private readonly chains = new Map<string, Promise<unknown>>();

  constructor(private readonly root: string) {}

  dir(id: string): string {
    return join(this.root, id);
  }

  async create(init: Omit<SessionJournal, 'version' | 'id' | 'createdAt' | 'status' | 'segments'>): Promise<SessionJournal> {
    const now = new Date();
    const id = outputBaseName(now) + randomBytes(2).toString('hex');
    const journal: SessionJournal = {
      ...init, version: 1, id, createdAt: now.toISOString(), status: 'recording', segments: [],
    };
    // Captures brutes, non floutées : lisibles par l'utilisateur seul.
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await chmod(this.root, 0o700);
    await mkdir(this.dir(id), { mode: 0o700 });
    await this.write(journal);
    return journal;
  }

  update(id: string, mutate: (j: SessionJournal) => void): Promise<SessionJournal> {
    const prev = this.chains.get(id) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(async () => {
      let journal: SessionJournal;
      try {
        journal = JSON.parse(await readFile(join(this.dir(id), JOURNAL), 'utf8')) as SessionJournal;
      } catch (e) {
        throw new Error(`Session journal not found or unreadable for id "${id}": ${(e as Error).message}`);
      }
      mutate(journal);
      await this.write(journal);
      return journal;
    });
    this.chains.set(id, run);
    return run;
  }

  async listUnfinished(): Promise<SessionJournal[]> {
    let names: string[];
    try {
      names = await readdir(this.root);
    } catch {
      return [];
    }
    const out: SessionJournal[] = [];
    for (const name of names) {
      try {
        const j = JSON.parse(await readFile(join(this.root, name, JOURNAL), 'utf8')) as SessionJournal;
        if (j && j.version === 1 && typeof j.id === 'string' && typeof j.createdAt === 'string' && j.status !== 'finalized') out.push(j);
      } catch { /* unreadable journal: skip */ }
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /**
   * Supprime les sessions non finalisées sans aucun segment (arrêt juste après le compte à rebours) :
   * rien à finaliser, « Finaliser » échouerait toujours. À n'appeler qu'au démarrage (aucune session
   * active). Renvoie les ids supprimés.
   */
  async removeEmptySessions(): Promise<string[]> {
    const empty = (await this.listUnfinished()).filter((j) => !Array.isArray(j.segments) || j.segments.length === 0);
    for (const j of empty) await this.remove(j.id);
    return empty.map((j) => j.id);
  }

  async remove(id: string): Promise<void> {
    await rm(this.dir(id), { recursive: true, force: true });
  }

  private async write(journal: SessionJournal): Promise<void> {
    const file = join(this.dir(journal.id), JOURNAL);
    const tmp = `${file}.tmp`;
    const fh = await open(tmp, 'w');
    try {
      await fh.writeFile(JSON.stringify(journal, null, 2));
      await fh.sync();
    } finally {
      await fh.close();
    }
    await rename(tmp, file);
    try {
      const dh = await open(this.dir(journal.id), 'r');
      try { await dh.sync(); } finally { await dh.close(); }
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'EISDIR' && code !== 'EINVAL' && code !== 'EPERM') throw e;
    }
  }
}
