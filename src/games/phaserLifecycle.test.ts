import { describe, expect, it, vi } from 'vitest';
import { createPhaserGame, destroyPhaserGame } from './phaserLifecycle';

function makeFakeEnv() {
  const listeners = new Map<string, Set<unknown>>();
  const doc = {
    addEventListener: vi.fn((...args: unknown[]) => {
      const [type, listener] = args as [string, unknown];
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    }),
    removeEventListener: vi.fn((...args: unknown[]) => {
      const [type, listener] = args as [string, unknown];
      listeners.get(type)?.delete(listener);
    }),
  };
  const win = {
    onblur: null as null | (() => void),
    onfocus: null as null | (() => void),
  };
  return { doc, win, listeners };
}

describe('createPhaserGame lifecycle cleanup', () => {
  it('removes the visibilitychange listener and restores focus/blur handlers Phaser installed', () => {
    const { doc, win, listeners } = makeFakeEnv();
    const phaserDoc = doc as unknown as Document;
    const phaserWin = win as unknown as Window;

    const phaserListener = () => undefined;
    const phaserBlur = () => undefined;
    const phaserFocus = () => undefined;

    const { game, cleanup } = createPhaserGame(phaserDoc, phaserWin, () => {
      doc.addEventListener('visibilitychange', phaserListener, false);
      win.onblur = phaserBlur;
      win.onfocus = phaserFocus;
      return { id: 'game' };
    });

    expect(game).toEqual({ id: 'game' });
    expect(listeners.get('visibilitychange')?.has(phaserListener)).toBe(true);
    expect(win.onblur).toBe(phaserBlur);
    expect(win.onfocus).toBe(phaserFocus);

    cleanup();

    expect(doc.removeEventListener).toHaveBeenCalledWith('visibilitychange', phaserListener, false);
    expect(listeners.get('visibilitychange')?.size ?? 0).toBe(0);
    expect(win.onblur).toBeNull();
    expect(win.onfocus).toBeNull();
  });

  it('keeps unrelated listeners and earlier focus handlers', () => {
    const { doc, win, listeners } = makeFakeEnv();
    const phaserDoc = doc as unknown as Document;
    const phaserWin = win as unknown as Window;

    const existing = () => undefined;
    const previousBlur = () => undefined;
    doc.addEventListener('visibilitychange', existing, false);
    win.onblur = previousBlur;

    const { cleanup } = createPhaserGame(phaserDoc, phaserWin, () => {
      doc.addEventListener('visibilitychange', () => undefined, false);
      win.onblur = () => undefined;
      return {};
    });

    cleanup();

    expect(listeners.get('visibilitychange')?.has(existing)).toBe(true);
    expect(listeners.get('visibilitychange')?.size).toBe(1);
    expect(win.onblur).toBe(previousBlur);
  });

  it('is idempotent and does not restore handlers that were changed after creation', () => {
    const { doc, win } = makeFakeEnv();
    const phaserDoc = doc as unknown as Document;
    const phaserWin = win as unknown as Window;

    const { cleanup } = createPhaserGame(phaserDoc, phaserWin, () => {
      win.onblur = () => undefined;
      win.onfocus = () => undefined;
      return {};
    });

    const laterBlur = () => undefined;
    win.onblur = laterBlur;
    cleanup();
    cleanup();

    expect(win.onblur).toBe(laterBlur);
    expect(win.onfocus).toBeNull();
    expect(doc.removeEventListener).toHaveBeenCalledTimes(0);
  });

  it('restores addEventListener and handlers even if game creation throws', () => {
    const { doc, win, listeners } = makeFakeEnv();
    const phaserDoc = doc as unknown as Document;
    const phaserWin = win as unknown as Window;
    const originalAdd = phaserDoc.addEventListener;

    const listener = () => undefined;
    expect(() =>
      createPhaserGame(phaserDoc, phaserWin, () => {
        doc.addEventListener('visibilitychange', listener, false);
        win.onblur = () => undefined;
        throw new Error('boom');
      }),
    ).toThrow('boom');

    expect(phaserDoc.addEventListener).toBe(originalAdd);
    expect(listeners.get('visibilitychange')?.size ?? 0).toBe(0);
    expect(win.onblur).toBeNull();
  });
});

describe('destroyPhaserGame', () => {
  it('stops scale listeners before destroying and runs the cleanup', () => {
    const calls: string[] = [];
    const game = {
      scale: {
        stopListeners: vi.fn(() => calls.push('stopListeners')),
      },
      destroy: vi.fn((removeCanvas: boolean) => calls.push('destroy:' + removeCanvas)),
    };
    destroyPhaserGame(game, () => calls.push('cleanup'));
    expect(calls).toEqual(['stopListeners', 'destroy:true', 'cleanup']);
    expect(game.destroy).toHaveBeenCalledWith(true);
  });

  it('still destroys and cleans up when stopListeners throws', () => {
    const cleanup = vi.fn();
    const game = {
      scale: {
        stopListeners: vi.fn(() => {
          throw new Error('boom');
        }),
      },
      destroy: vi.fn(),
    };
    destroyPhaserGame(game, cleanup);
    expect(game.destroy).toHaveBeenCalledWith(true);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('works when no cleanup or scale manager is present', () => {
    const game = { destroy: vi.fn() };
    destroyPhaserGame(game, null);
    expect(game.destroy).toHaveBeenCalledWith(true);
  });
});

describe('createPhaserGame deferred start', () => {
  it('removes the visibilitychange listener installed when start() runs later', () => {
    const { doc, win, listeners } = makeFakeEnv();
    const phaserDoc = doc as unknown as Document;
    const phaserWin = win as unknown as Window;
    const lateListener = () => undefined;
    const lateBlur = () => undefined;
    const { game, cleanup } = createPhaserGame(phaserDoc, phaserWin, () => ({
      started: false,
      start() {
        this.started = true;
        doc.addEventListener('visibilitychange', lateListener, false);
        win.onblur = lateBlur;
      },
    }));
    expect(listeners.get('visibilitychange')?.size ?? 0).toBe(0);
    game.start();
    expect(game.started).toBe(true);
    expect(listeners.get('visibilitychange')?.has(lateListener)).toBe(true);
    expect(win.onblur).toBe(lateBlur);
    cleanup();
    expect(listeners.get('visibilitychange')?.size ?? 0).toBe(0);
    expect(win.onblur).toBeNull();
    expect(phaserDoc.addEventListener).toBe(doc.addEventListener);
    // late start after cleanup must not re-register Phaser globals
    game.start();
    expect(listeners.get('visibilitychange')?.size ?? 0).toBe(0);
    expect(win.onblur).toBeNull();
  });
});
