import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { chmod, mkdtemp, rm, readdir, readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionStore, type SessionJournal } from '../../src/main/session/store';

const init = {
  mode: 'fullscreen' as const, captureRect: null, encoder: 'libx264' as const,
  audio: { mic: null, system: null }, hasWebcam: false, outputBase: '/tmp/out/LoonyRec_x',
};
const seg = { index: 0, captureFile: 'capture_0.mkv', captureSpawnEpochMs: 1, webcamFile: null, webcamStartEpochMs: null, zones: [] };

let root: string;
let store: SessionStore;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'loom-store-')); store = new SessionStore(root); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('SessionStore', () => {
  it('create then update persists', async () => {
    const j = await store.create(init);
    expect(j.version).toBe(1);
    expect(j.status).toBe('recording');
    expect(j.id).toMatch(/^LoonyRec_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}.{4}$/);
    const u = await store.update(j.id, (x) => { x.segments.push(seg); });
    expect(u.segments).toHaveLength(1);
    const disk = JSON.parse(await readFile(join(store.dir(j.id), 'journal.json'), 'utf8')) as SessionJournal;
    expect(disk.segments[0].captureFile).toBe('capture_0.mkv');
  });

  it('serializes concurrent updates', async () => {
    const j = await store.create(init);
    await Promise.all([0, 1, 2, 3, 4].map((i) => store.update(j.id, (x) => { x.segments.push({ ...seg, index: i }); })));
    const disk = JSON.parse(await readFile(join(store.dir(j.id), 'journal.json'), 'utf8')) as SessionJournal;
    expect(disk.segments).toHaveLength(5);
  });

  it('throwing mutate rejects, leaves disk unchanged, and later updates work', async () => {
    const j = await store.create(init);
    const file = join(store.dir(j.id), 'journal.json');
    const before = await readFile(file, 'utf8');
    await expect(store.update(j.id, () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(await readFile(file, 'utf8')).toBe(before);
    const u = await store.update(j.id, (x) => { x.segments.push(seg); });
    expect(u.segments).toHaveLength(1);
  });

  it('listUnfinished skips journals without string id/createdAt', async () => {
    const a = await store.create(init);
    await mkdir(join(root, 'weird'));
    await writeFile(join(root, 'weird', 'journal.json'), JSON.stringify({ version: 1, status: 'recording' }));
    expect((await store.listUnfinished()).map((j) => j.id)).toEqual([a.id]);
  });

  it('update rejects unknown id', async () => {
    await expect(store.update('nope', () => {})).rejects.toThrow(/nope/);
  });

  it('listUnfinished returns recording and stopped sessions only', async () => {
    const a = await store.create(init);
    const b = await store.create(init);
    const c = await store.create(init);
    await store.update(b.id, (x) => { x.status = 'stopped'; });
    await store.update(c.id, (x) => { x.status = 'finalized'; });
    const ids = (await store.listUnfinished()).map((j) => j.id).sort();
    expect(ids).toEqual([a.id, b.id].sort());
    const ordered = await store.listUnfinished();
    const times = ordered.map((j) => j.createdAt);
    expect(times).toEqual([...times].sort());
  });

  it('listUnfinished skips corrupt journal and missing root', async () => {
    const a = await store.create(init);
    await mkdir(join(root, 'bad'));
    await writeFile(join(root, 'bad', 'journal.json'), '{not json');
    await mkdir(join(root, 'v2'));
    await writeFile(join(root, 'v2', 'journal.json'), JSON.stringify({ version: 2, status: 'recording' }));
    await mkdir(join(root, 'empty'));
    expect((await store.listUnfinished()).map((j) => j.id)).toEqual([a.id]);
    expect(await new SessionStore(join(root, 'absent')).listUnfinished()).toEqual([]);
  });

  it('update is atomic (no tmp file left)', async () => {
    const j = await store.create(init);
    await store.update(j.id, (x) => { x.segments.push(seg); });
    expect(await readdir(store.dir(j.id))).toEqual(['journal.json']);
  });

  it('remove deletes the folder', async () => {
    const j = await store.create(init);
    await store.remove(j.id);
    await expect(stat(store.dir(j.id))).rejects.toThrow();
  });

  it('raw captures are private: sessions folder and session folders are 0700', async () => {
    const r = join(root, 'sessions');
    const st = new SessionStore(r);
    const j = await st.create(init);
    expect((await stat(r)).mode & 0o777).toBe(0o700);
    expect((await stat(st.dir(j.id))).mode & 0o777).toBe(0o700);
  });

  it('an existing sessions folder readable by others is made private', async () => {
    const r = join(root, 'old');
    await mkdir(r, { mode: 0o755 });
    await chmod(r, 0o755);
    await new SessionStore(r).create(init);
    expect((await stat(r)).mode & 0o777).toBe(0o700);
  });

  it('removeEmptySessions: unfinished sessions without any segment are discarded (nothing to finalize)', async () => {
    const empty = await store.create(init);
    const full = await store.create(init);
    await store.update(full.id, (x) => { x.segments.push(seg); });
    expect(await store.removeEmptySessions()).toEqual([empty.id]);
    expect((await store.listUnfinished()).map((j) => j.id)).toEqual([full.id]);
    await expect(stat(store.dir(empty.id))).rejects.toThrow();
  });
});
