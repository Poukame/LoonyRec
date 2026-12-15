import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { parseByteRange, serveVideo } from '../../src/main/edit/media';

describe('parseByteRange', () => {
  test.each([
    [null, 100, null],
    ['bytes=0-9', 100, { start: 0, end: 9 }],
    ['bytes=90-', 100, { start: 90, end: 99 }],
    ['bytes=-10', 100, { start: 90, end: 99 }],
    ['bytes=50-500', 100, { start: 50, end: 99 }],
  ])('%s on %i bytes', (header, size, expected) => {
    expect(parseByteRange(header, size)).toEqual(expected);
  });

  test.each(['bytes=100-', 'bytes=20-10', 'bytes=a-b', 'items=0-1', 'bytes=0-1,5-6', 'bytes=-0', 'bytes=-'])('%s is invalid', (header) => {
    expect(parseByteRange(header, 100)).toBe('invalid');
  });
});

describe('serveVideo', () => {
  let dir: string;
  let file: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'LoonyRec-media-'));
    file = join(dir, 'v.mp4');
    await writeFile(file, Buffer.from(Array.from({ length: 100 }, (_, i) => i)));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  test('whole file: 200 with its length, type and range support', async () => {
    const r = await serveVideo(file, null);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-length')).toBe('100');
    expect(r.headers.get('content-type')).toBe('video/mp4');
    expect(r.headers.get('accept-ranges')).toBe('bytes');
    expect((await r.arrayBuffer()).byteLength).toBe(100);
  });

  test('a range: 206 with exactly those bytes', async () => {
    const r = await serveVideo(file, 'bytes=10-19');
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe('bytes 10-19/100');
    expect(r.headers.get('content-length')).toBe('10');
    expect(Array.from(new Uint8Array(await r.arrayBuffer()))).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  });

  test('an unsatisfiable range: 416', async () => {
    const r = await serveVideo(file, 'bytes=500-');
    expect(r.status).toBe(416);
    expect(r.headers.get('content-range')).toBe('bytes */100');
  });

  test('a missing file: 404', async () => {
    expect((await serveVideo(join(dir, 'nope.mp4'), null)).status).toBe(404);
  });
});
