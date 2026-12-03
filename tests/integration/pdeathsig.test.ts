import { describe, expect, test } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canUseParentDeathSignal, parentDeathLaunch } from '../../src/main/system/pdeathsig';
import { probeMedia } from '../../src/main/system/ffprobe';

const T = 30_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('parentDeathLaunch', () => {
  test('forme : sh intermédiaire tué par SIGKILL, ffmpeg reçoit le signal choisi', () => {
    expect(parentDeathLaunch(['-i', 'x', 'out.mkv'], 'INT')).toEqual({
      bin: 'setpriv',
      args: ['--pdeathsig', 'KILL', 'sh', '-c', 'setpriv --pdeathsig INT -- "$@"; exit $?', 'sh', 'ffmpeg', '-i', 'x', 'out.mkv'],
    });
  });

  test('stdin « q » arrête ffmpeg proprement à travers le lanceur', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pd-'));
    try {
      const out = join(dir, 'q.mkv');
      const l = parentDeathLaunch(['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=30', '-c:v', 'libx264', '-preset', 'ultrafast', out], 'INT');
      const p = spawn(l.bin, l.args, { stdio: ['pipe', 'ignore', 'pipe'] });
      await sleep(1500);
      p.stdin.write('q\n');
      const code = await new Promise<number | null>((r) => p.on('close', r));
      expect(code).toBe(0);
      expect((await probeMedia(out)).durationSec).toBeGreaterThan(0.8);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, T);

  // Parent multi-thread (worker_threads) tué par SIGKILL : ffmpeg doit finaliser son fichier.
  test('parent multi-thread tué : ffmpeg reçoit un seul SIGINT et finalise le fichier', async () => {
    expect(await canUseParentDeathSignal()).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), 'pd-'));
    try {
      const out = join(dir, 'kill.mkv');
      const parent = join(dir, 'parent.cjs');
      const l = parentDeathLaunch(['-hide_banner', '-loglevel', 'error', '-y', '-re', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=30', '-c:v', 'libx264', '-preset', 'ultrafast', out], 'INT');
      writeFileSync(parent, `
        const { spawn } = require('child_process');
        const { Worker } = require('worker_threads');
        for (let i = 0; i < 8; i++) new Worker('setInterval(() => {}, 1000)', { eval: true });
        spawn(${JSON.stringify(l.bin)}, ${JSON.stringify(l.args)}, { stdio: ['pipe', 'ignore', 'pipe'] });
        setInterval(() => {}, 1000);
      `);
      const p = spawn(process.execPath, [parent], { stdio: 'ignore' });
      await sleep(2500);
      p.kill('SIGKILL');
      await sleep(2500);
      const info = await probeMedia(out);
      expect(info.durationSec).toBeGreaterThan(1.5); // fichier finalisé (durée lisible sans remux)
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, T);
});
