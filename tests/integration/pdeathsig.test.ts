import { describe, expect, test } from 'vitest';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canUseParentDeathSignal, parentDeathLaunch } from '../../src/main/system/pdeathsig';
import { probeMedia } from '../../src/main/system/ffprobe';
import { startCapture } from '../../src/main/capture/process';
import { runAssembly } from '../../src/main/assembly/run';

const T = 30_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('parentDeathLaunch', () => {
  test('forme : sh intermédiaire tué par SIGKILL, ffmpeg reçoit le signal choisi', () => {
    expect(parentDeathLaunch(['-i', 'x', 'out.mkv'], 'INT')).toEqual({
      bin: 'setpriv',
      args: ['--pdeathsig', 'KILL', 'sh', '-c', 'trap : INT; setpriv --pdeathsig INT -- "$@"; exit $?', 'sh', 'ffmpeg', '-i', 'x', 'out.mkv'],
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

  /** Faux ffmpeg (script sh) : `body` reçoit le fichier témoin en $1. */
  const fakeFfmpeg = (dir: string, name: string, body: string): string => {
    const p = join(dir, name);
    writeFileSync(p, `#!/bin/sh\n${body}\n`);
    chmodSync(p, 0o755);
    return p;
  };
  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

  test('arrêt : un ffmpeg qui ignore « q » et SIGINT est tué (SIGKILL au groupe), stop() se résout', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pd-'));
    try {
      const fake = fakeFfmpeg(dir, 'stuck', "trap '' INT\necho $$ > \"$1\"\nwhile :; do sleep 0.2; done");
      const pidFile = join(dir, 'pid');
      const l = parentDeathLaunch([pidFile], 'INT', fake);
      const h = startCapture(l.args, l.bin, { processGroup: true });
      const codes: Array<number | null> = [];
      h.onExit((c) => codes.push(c));
      await sleep(800);
      const pid = Number(readFileSync(pidFile, 'utf8'));
      expect(alive(pid)).toBe(true);
      const t0 = Date.now();
      await h.stop();
      expect(Date.now() - t0).toBeLessThan(9000);
      await sleep(300);
      expect(alive(pid)).toBe(false);
      expect(codes).toHaveLength(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, T);

  test('arrêt : SIGINT de secours atteint ffmpeg une seule fois, code de sortie propagé', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pd-'));
    try {
      const log = join(dir, 'signals');
      const fake = fakeFfmpeg(dir, 'deaf', "trap 'echo INT >> \"$1\"; exit 0' INT\nwhile :; do sleep 0.2; done");
      const l = parentDeathLaunch([log], 'INT', fake);
      const h = startCapture(l.args, l.bin, { processGroup: true });
      const codes: Array<number | null> = [];
      h.onExit((c) => codes.push(c));
      await sleep(500);
      await h.stop(); // « q » ignoré → SIGINT au groupe après 5 s
      expect(readFileSync(log, 'utf8')).toBe('INT\n');
      expect(codes).toEqual([0]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, T);

  test('assemblage interrompu à travers le lanceur : plus aucun ffmpeg', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pd-'));
    try {
      const marker = `asm-${process.pid}-${Date.now()}`; // unique : n'apparaît dans aucune autre ligne de commande
      const out = join(dir, `${marker}.mkv`);
      const ac = new AbortController();
      const l = parentDeathLaunch([], 'KILL');
      const args = ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=30:d=60', '-progress', 'pipe:1', '-y', out];
      const p = runAssembly(args, 60, () => {}, { bin: l.bin, prefix: l.args, signal: ac.signal });
      await sleep(800);
      expect(existsSync(out)).toBe(true);
      ac.abort();
      await expect(p).rejects.toThrow('assemblage interrompu');
      await sleep(500);
      const left = spawn('pgrep', ['-f', marker]);
      const code = await new Promise<number | null>((r) => left.on('close', r));
      expect(code).toBe(1); // aucun processus trouvé
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, T);
});
