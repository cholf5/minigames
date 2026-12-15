import { describe, expect, it, vi } from 'vitest';
import {
  enterFullscreen,
  exitFullscreen,
  exitFullscreenIfNeeded,
  getFullscreenElement,
  isFullscreenAvailable,
} from './fullscreen';

function fakeDoc(overrides: Record<string, unknown> = {}) {
  return {
    fullscreenElement: null as Element | null,
    fullscreenEnabled: false,
    exitFullscreen: undefined as undefined | (() => Promise<void> | void),
    ...overrides,
  };
}

function fakeElement(overrides: Record<string, unknown> = {}) {
  return {
    requestFullscreen: undefined as undefined | (() => Promise<void> | void),
    ...overrides,
  };
}

describe('fullscreen helpers', () => {
  it('uses the standard API when available', async () => {
    const page = fakeElement({ requestFullscreen: vi.fn(async () => undefined) });
    const doc = fakeDoc({ fullscreenEnabled: true, exitFullscreen: vi.fn(async () => undefined) });
    expect(isFullscreenAvailable(doc as unknown as Document)).toBe(true);
    await enterFullscreen(page as unknown as Element);
    expect(page.requestFullscreen).toHaveBeenCalledTimes(1);
    await exitFullscreen(doc as unknown as Document);
    expect(doc.exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('falls back to the webkit-prefixed API', async () => {
    const webkitRequest = vi.fn();
    const webkitExit = vi.fn();
    const page = fakeElement({ webkitRequestFullscreen: webkitRequest });
    const doc = fakeDoc({
      fullscreenEnabled: undefined,
      webkitFullscreenEnabled: true,
      webkitExitFullscreen: webkitExit,
      webkitFullscreenElement: page,
    });
    const typedDoc = doc as unknown as Document;

    expect(isFullscreenAvailable(typedDoc)).toBe(true);
    expect(getFullscreenElement(typedDoc)).toBe(page);

    await enterFullscreen(page as unknown as Element);
    expect(webkitRequest).toHaveBeenCalledTimes(1);

    await exitFullscreen(typedDoc);
    expect(webkitExit).toHaveBeenCalledTimes(1);
  });

  it('prefers the standard API when both are present', () => {
    const standardExit = vi.fn();
    const webkitExit = vi.fn();
    const doc = fakeDoc({ exitFullscreen: standardExit, webkitExitFullscreen: webkitExit });
    expect(isFullscreenAvailable(doc as unknown as Document)).toBe(false);
    void exitFullscreen(doc as unknown as Document);
    expect(standardExit).toHaveBeenCalledTimes(1);
    expect(webkitExit).not.toHaveBeenCalled();
  });

  it('rejects when no fullscreen request API exists', async () => {
    const page = fakeElement();
    await expect(enterFullscreen(page as unknown as Element)).rejects.toThrow(
      'Fullscreen API is not available',
    );
  });

  it('only exits when the given page is the fullscreen element', () => {
    const page = fakeElement();
    const other = fakeElement();
    const exit = vi.fn(async () => undefined);
    const doc = fakeDoc({ fullscreenElement: page, exitFullscreen: exit });

    exitFullscreenIfNeeded(other as unknown as Element, doc as unknown as Document);
    expect(exit).not.toHaveBeenCalled();

    exitFullscreenIfNeeded(page as unknown as Element, doc as unknown as Document);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('swallows rejected and synchronous exit failures during cleanup', () => {
    const page = fakeElement();
    const rejecting = fakeDoc({
      fullscreenElement: page,
      exitFullscreen: vi.fn(() => Promise.reject(new Error('nope'))),
    });
    expect(() =>
      exitFullscreenIfNeeded(page as unknown as Element, rejecting as unknown as Document),
    ).not.toThrow();

    const throwing = fakeDoc({
      fullscreenElement: page,
      exitFullscreen: vi.fn(() => {
        throw new Error('sync');
      }),
    });
    expect(() =>
      exitFullscreenIfNeeded(page as unknown as Element, throwing as unknown as Document),
    ).not.toThrow();
  });
});
