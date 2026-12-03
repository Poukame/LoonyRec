import { EventEmitter } from 'node:events';
import { describe, expect, test, vi } from 'vitest';
import { isAllowedNavigation, keepOpenUntilQuit, lockNavigation } from '../../src/main/windows/guards';

const closeEvent = () => ({ preventDefault: vi.fn() });

describe('keepOpenUntilQuit', () => {
  test('a close attempt (Alt+F4) is refused and handed to onAttempt while the app runs', () => {
    const win = new EventEmitter();
    const onAttempt = vi.fn();
    keepOpenUntilQuit(win as never, () => false, onAttempt);
    const e = closeEvent();
    win.emit('close', e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(onAttempt).toHaveBeenCalledTimes(1);
  });

  test('the window closes normally once the app is quitting', () => {
    const win = new EventEmitter();
    const onAttempt = vi.fn();
    let quitting = false;
    keepOpenUntilQuit(win as never, () => quitting, onAttempt);
    quitting = true;
    const e = closeEvent();
    win.emit('close', e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(onAttempt).not.toHaveBeenCalled();
  });
});

describe('isAllowedNavigation', () => {
  const page = 'file:///opt/LoonyRec/out/renderer/home/index.html';
  test('only the page itself (reload, hash change) is allowed', () => {
    expect(isAllowedNavigation(page, page)).toBe(true);
    expect(isAllowedNavigation(page, `${page}#x`)).toBe(true);
    expect(isAllowedNavigation('http://localhost:5173/home/index.html', 'http://localhost:5173/home/index.html')).toBe(true);
  });
  test('a dropped file, another page or a web site is refused', () => {
    expect(isAllowedNavigation(page, 'file:///home/u/Desktop/secret.png')).toBe(false);
    expect(isAllowedNavigation(page, 'file:///opt/LoonyRec/out/renderer/bubble/index.html')).toBe(false);
    expect(isAllowedNavigation(page, 'https://example.com/')).toBe(false);
    expect(isAllowedNavigation(page, 'not a url')).toBe(false);
    expect(isAllowedNavigation('', page)).toBe(false);
  });
});

describe('lockNavigation', () => {
  test('refuses foreign navigations and every new window', () => {
    const contents = Object.assign(new EventEmitter(), {
      getURL: () => 'file:///app/home/index.html',
      setWindowOpenHandler: vi.fn(),
    });
    lockNavigation(contents as never);
    const foreign = { preventDefault: vi.fn() };
    contents.emit('will-navigate', foreign, 'file:///home/u/photo.jpg');
    expect(foreign.preventDefault).toHaveBeenCalled();
    const same = { preventDefault: vi.fn() };
    contents.emit('will-navigate', same, 'file:///app/home/index.html');
    expect(same.preventDefault).not.toHaveBeenCalled();
    const handler = contents.setWindowOpenHandler.mock.calls[0][0] as (d: unknown) => unknown;
    expect(handler({ url: 'https://example.com' })).toEqual({ action: 'deny' });
  });
});
