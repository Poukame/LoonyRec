import { describe, expect, test, vi } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: class {}, screen: {} }));

const { createBubblePresence } = await import('../../src/main/windows/bubble');

function setup() {
  const log: string[] = [];
  const p = createBubblePresence({ show: () => log.push('show'), hide: () => log.push('hide') });
  return { p, log };
}

describe('bubble presence', () => {
  test('shown only once the chosen camera films', () => {
    const { p, log } = setup();
    p.setCamera('cam');
    p.show();
    expect(log).not.toContain('show'); // camera still opening: no empty / frozen disc
    p.ready('cam');
    expect(log.at(-1)).toBe('show');
  });

  test('no camera: show() does nothing', () => {
    const { p, log } = setup();
    p.show();
    p.ready('cam');
    expect(log).not.toContain('show');
  });

  test('camera lost: hidden, and show() keeps it hidden until the camera films again', () => {
    const { p, log } = setup();
    p.setCamera('cam');
    p.ready('cam');
    p.show();
    p.lost();
    expect(log.at(-1)).toBe('hide');
    log.length = 0;
    p.setCamera('cam'); // same camera chosen again (start of a recording): the renderer reopens it
    p.show();
    expect(log).not.toContain('show');
    p.ready('cam');
    expect(log).toEqual(['show']);
  });

  test('a ready from a previous camera is ignored', () => {
    const { p, log } = setup();
    p.setCamera('a');
    p.show();
    p.setCamera('b');
    p.ready('a');
    expect(log).not.toContain('show');
    p.ready('b');
    expect(log.at(-1)).toBe('show');
  });

  test('a live camera chosen again stays shown; hide() and null hide it', () => {
    const { p, log } = setup();
    p.setCamera('cam');
    p.ready('cam');
    p.show();
    p.setCamera('cam');
    expect(log.at(-1)).toBe('show');
    p.hide();
    expect(log.at(-1)).toBe('hide');
    p.show();
    expect(log.at(-1)).toBe('show');
    p.setCamera(null);
    expect(log.at(-1)).toBe('hide');
    p.ready('cam');
    expect(log.at(-1)).toBe('hide');
  });

  test('suspended (editor open): hidden, then shown again as it was, without forgetting the camera', () => {
    const { p, log } = setup();
    p.setCamera('cam');
    p.ready('cam');
    p.show();
    p.setSuspended(true);
    expect(log.at(-1)).toBe('hide');
    p.ready('cam');
    expect(log.at(-1)).toBe('hide'); // stays hidden while suspended
    p.setSuspended(false);
    expect(log.at(-1)).toBe('show');
  });

  test('ending a suspension does not show a bubble that was not wanted', () => {
    const { p, log } = setup();
    p.setCamera('cam');
    p.ready('cam');
    p.setSuspended(true);
    p.setSuspended(false);
    expect(log).not.toContain('show');
  });

  test('an explicit show() (a recording starts) ends the suspension', () => {
    const { p, log } = setup();
    p.setCamera('cam');
    p.ready('cam');
    p.setSuspended(true);
    p.show();
    expect(log.at(-1)).toBe('show');
  });
});
