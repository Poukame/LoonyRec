import type { Rect } from '../../shared/types';
import { run } from './exec';

/** 'window:12345:0' → 12345 (id de source desktopCapturer). */
export function parseWindowSourceId(id: string): number | null {
  const m = /^window:(\d+):/.exec(id);
  return m ? Number(m[1]) : null;
}

export function parseXwininfo(text: string): Rect {
  const num = (re: RegExp): number => {
    const m = re.exec(text);
    if (!m) throw new Error(`xwininfo: champ introuvable (${re.source})`);
    return Number(m[1]);
  };
  return {
    x: num(/Absolute upper-left X:\s+(-?\d+)/),
    y: num(/Absolute upper-left Y:\s+(-?\d+)/),
    w: num(/Width:\s+(\d+)/),
    h: num(/Height:\s+(\d+)/),
  };
}

export async function getWindowRect(xid: number): Promise<Rect> {
  return parseXwininfo(await run('xwininfo', ['-id', String(xid)]));
}

export async function activateWindow(xid: number): Promise<void> {
  await run('xdotool', ['windowactivate', '--sync', String(xid)]);
}
