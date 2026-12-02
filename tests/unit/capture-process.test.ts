import { describe, expect, test, vi } from 'vitest';
import { startCapture } from '../../src/main/capture/process';

// Faux "ffmpeg" : node qui quitte dès qu'il reçoit une ligne sur stdin.
const fake = (): [string[], string] => [
  ['-e', "process.stdin.on('data',()=>process.exit(0));setInterval(()=>{},1000)"],
  process.execPath,
];

describe('startCapture', () => {
  test('un listener onExit qui lève ne bloque pas stop()', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const [args, bin] = fake();
    const h = startCapture(args, bin);
    const ok = vi.fn();
    h.onExit(() => { throw new Error('boom'); });
    h.onExit(ok);
    await h.stop();
    await h.stop();
    expect(ok).toHaveBeenCalledWith(0);
  }, 10_000);

  test('échec de spawn : onExit(null) et stop() se résout', async () => {
    const h = startCapture([], '/nonexistent/ffmpeg-binary');
    const cb = vi.fn();
    h.onExit(cb);
    await h.stop();
    expect(cb).toHaveBeenCalledWith(null);
  });
});
