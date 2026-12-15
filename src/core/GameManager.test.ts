import { describe, expect, it, vi } from 'vitest';
import { createDeferred, createFakeModule, makeMetadata } from '../test/helpers';
import { GameManager } from './GameManager';
import type { GameFactory, GameModule } from './GameModule';
import { GameRegistry, type GameEntry } from './GameRegistry';

const container = {} as HTMLElement;

function entryWith(id: string, factory: () => GameModule): GameEntry {
  return { metadata: makeMetadata(id), load: async (): Promise<GameFactory> => factory };
}

describe('GameManager lifecycle', () => {
  it('starts idle', () => {
    const manager = new GameManager(new GameRegistry());
    expect(manager.getSnapshot()).toEqual({
      gameId: null,
      status: 'idle',
      error: null,
      canPause: false,
    });
  });

  it('loads, mounts and exposes a running game', async () => {
    const log: string[] = [];
    const registry = new GameRegistry([entryWith('snake', () => createFakeModule('a', log))]);
    const manager = new GameManager(registry);

    await manager.start('snake', container);
    expect(log).toEqual(['a:mount']);
    expect(manager.getSnapshot()).toEqual({
      gameId: 'snake',
      status: 'running',
      error: null,
      canPause: true,
    });
  });

  it('pause and resume delegate to the module', async () => {
    const log: string[] = [];
    const registry = new GameRegistry([entryWith('snake', () => createFakeModule('a', log))]);
    const manager = new GameManager(registry);
    await manager.start('snake', container);

    manager.pause();
    expect(manager.getSnapshot().status).toBe('paused');
    manager.pause(); // already paused: no duplicate call
    manager.togglePause();
    expect(manager.getSnapshot().status).toBe('running');
    manager.togglePause();
    expect(manager.getSnapshot().status).toBe('paused');
    expect(log).toEqual(['a:mount', 'a:pause', 'a:resume', 'a:pause']);
  });

  it('hides pause controls for games without pause/resume', async () => {
    const log: string[] = [];
    const registry = new GameRegistry([
      entryWith('minesweeper', () => createFakeModule('mines', log, { pausable: false })),
    ]);
    const manager = new GameManager(registry);
    await manager.start('minesweeper', container);

    expect(manager.getSnapshot().canPause).toBe(false);
    manager.pause();
    expect(manager.getSnapshot().status).toBe('running');
    manager.resume();
    expect(manager.getSnapshot().status).toBe('running');
    expect(log).toEqual(['mines:mount']);
  });

  it('stop pauses then unmounts and resets to idle', async () => {
    const log: string[] = [];
    const registry = new GameRegistry([entryWith('snake', () => createFakeModule('a', log))]);
    const manager = new GameManager(registry);
    await manager.start('snake', container);

    await manager.stop();
    expect(log).toEqual(['a:mount', 'a:pause', 'a:unmount']);
    expect(manager.getSnapshot()).toEqual({
      gameId: null,
      status: 'idle',
      error: null,
      canPause: false,
    });
  });

  it('defers module unmount to a microtask after teardown begins', async () => {
    const log: string[] = [];
    const registry = new GameRegistry([entryWith('snake', () => createFakeModule('a', log))]);
    const manager = new GameManager(registry);
    await manager.start('snake', container);

    const stopPromise = manager.stop();
    // Pause happens synchronously during teardown; unmount yields so a nested React root
    // is never unmounted while the host React tree is still committing.
    expect(log).toEqual(['a:mount', 'a:pause']);
    await stopPromise;
    expect(log).toEqual(['a:mount', 'a:pause', 'a:unmount']);
  });

  it('does not pause again when stopping an already paused game', async () => {
    const log: string[] = [];
    const registry = new GameRegistry([entryWith('snake', () => createFakeModule('a', log))]);
    const manager = new GameManager(registry);
    await manager.start('snake', container);
    manager.pause();
    await manager.stop();
    expect(log).toEqual(['a:mount', 'a:pause', 'a:unmount']);
  });

  it('unmounts the previous game before mounting the next one', async () => {
    const log: string[] = [];
    const registry = new GameRegistry([
      entryWith('snake', () => createFakeModule('snake', log)),
      entryWith('tetris', () => createFakeModule('tetris', log)),
    ]);
    const manager = new GameManager(registry);

    await manager.start('snake', container);
    await manager.start('tetris', container);

    expect(log).toEqual(['snake:mount', 'snake:pause', 'snake:unmount', 'tetris:mount']);
    expect(manager.getSnapshot().gameId).toBe('tetris');
    expect(manager.getSnapshot().status).toBe('running');
  });

  it('restart tears down and mounts a fresh instance', async () => {
    const log: string[] = [];
    let created = 0;
    const registry = new GameRegistry([
      entryWith('snake', () => {
        created += 1;
        return createFakeModule(`a${created}`, log);
      }),
    ]);
    const manager = new GameManager(registry);
    await manager.start('snake', container);
    await manager.restart();

    expect(created).toBe(2);
    expect(log).toEqual(['a1:mount', 'a1:pause', 'a1:unmount', 'a2:mount']);
    expect(manager.getSnapshot().status).toBe('running');
    await manager.stop();
  });

  it('reports load errors and stays recoverable', async () => {
    let fail = true;
    const log: string[] = [];
    const registry = new GameRegistry([
      {
        metadata: makeMetadata('flaky'),
        load: async () => {
          if (fail) throw new Error('Failed to fetch dynamically imported module');
          return () => createFakeModule('flaky', log);
        },
      },
    ]);
    const manager = new GameManager(registry);
    await manager.start('flaky', container);
    expect(manager.getSnapshot().status).toBe('error');
    expect(manager.getSnapshot().error).toBe('Failed to fetch dynamically imported module');
    expect(manager.getSnapshot().gameId).toBe('flaky');

    fail = false;
    await manager.start('flaky', container);
    expect(manager.getSnapshot().status).toBe('running');
    expect(log).toEqual(['flaky:mount']);
  });

  it('cleans up partially mounted modules when mount throws', async () => {
    const log: string[] = [];
    const registry = new GameRegistry([
      entryWith('broken', () => createFakeModule('broken', log, { mountError: new Error('boom') })),
    ]);
    const manager = new GameManager(registry);
    await manager.start('broken', container);
    expect(log).toEqual(['broken:mount', 'broken:unmount']);
    expect(manager.getSnapshot().status).toBe('error');
    expect(manager.getSnapshot().error).toBe('boom');
    expect(manager.getSnapshot().canPause).toBe(false);
  });

  it('still unmounts when pause or unmount throws', async () => {
    const log: string[] = [];
    const module = createFakeModule('noisy', log, { unmountError: new Error('unmount failed') });
    module.pause = () => {
      throw new Error('pause failed');
    };
    const registry = new GameRegistry([entryWith('noisy', () => module)]);
    const manager = new GameManager(registry);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await manager.start('noisy', container);
    await expect(manager.stop()).resolves.toBeUndefined();
    expect(log).toEqual(['noisy:mount', 'noisy:unmount']);
    expect(manager.getSnapshot().status).toBe('idle');
    expect(errorSpy).toHaveBeenCalled();
  });

  it('ignores a stale start that resolves after a newer game takes over', async () => {
    const log: string[] = [];
    const slowLoad = createDeferred<GameFactory>();
    const registry = new GameRegistry([
      {
        metadata: makeMetadata('slow'),
        load: () => slowLoad.promise,
      },
      entryWith('fast', () => createFakeModule('fast', log)),
    ]);
    const manager = new GameManager(registry);

    const slowStart = manager.start('slow', container);
    await manager.start('fast', container);
    slowLoad.resolve(() => createFakeModule('slow', log));
    await slowStart;

    expect(log).toEqual(['fast:mount']);
    expect(manager.getSnapshot().gameId).toBe('fast');
    expect(manager.getSnapshot().status).toBe('running');
    await manager.stop();
  });

  it('does not let a slow stop overwrite a newer start', async () => {
    const log: string[] = [];
    const slowUnmount = createDeferred<void>();
    const slowModule: GameModule = {
      mount: () => undefined,
      unmount: async () => {
        log.push('slow:unmount:start');
        await slowUnmount.promise;
        log.push('slow:unmount:done');
      },
    };
    const registry = new GameRegistry([
      entryWith('slow', () => slowModule),
      entryWith('fast', () => createFakeModule('fast', log)),
    ]);
    const manager = new GameManager(registry);
    await manager.start('slow', container);

    const stopPromise = manager.stop();
    await manager.start('fast', container);
    slowUnmount.resolve();
    await stopPromise;

    expect(manager.getSnapshot()).toEqual({
      gameId: 'fast',
      status: 'running',
      error: null,
      canPause: true,
    });
    await manager.stop();
  });

  it('notifies subscribers on every state change until unsubscribed', async () => {
    const log: string[] = [];
    const registry = new GameRegistry([entryWith('snake', () => createFakeModule('a', log))]);
    const manager = new GameManager(registry);
    const listener = vi.fn();
    const unsubscribe = manager.subscribe(listener);

    await manager.start('snake', container);
    expect(listener).toHaveBeenCalled();
    const callsAfterStart = listener.mock.calls.length;

    manager.pause();
    expect(listener.mock.calls.length).toBe(callsAfterStart + 1);

    unsubscribe();
    manager.resume();
    expect(listener.mock.calls.length).toBe(callsAfterStart + 1);
    await manager.stop();
  });

  it('releases timers and listeners of the previous game when switching games', async () => {
    vi.useFakeTimers();
    try {
      const bus = new EventTarget();
      let ticks = 0;
      const noisy: GameModule = {
        mount: () => {
          intervalId = setInterval(() => {
            ticks += 1;
          }, 10);
          bus.addEventListener('ping', onPing);
        },
        unmount: () => {
          clearInterval(intervalId);
          bus.removeEventListener('ping', onPing);
        },
      };
      let intervalId: ReturnType<typeof setInterval> | undefined;
      const onPing = () => {
        ticks += 1;
      };
      const quiet: GameModule = { mount: () => undefined, unmount: () => undefined };
      const registry = new GameRegistry([
        entryWith('noisy', () => noisy),
        entryWith('quiet', () => quiet),
      ]);
      const manager = new GameManager(registry);

      await manager.start('noisy', container);
      vi.advanceTimersByTime(30);
      expect(ticks).toBeGreaterThan(0);

      const beforeSwitch = ticks;
      await manager.start('quiet', container);
      bus.dispatchEvent(new Event('ping'));
      vi.advanceTimersByTime(100);
      expect(ticks).toBe(beforeSwitch);
    } finally {
      vi.useRealTimers();
    }
  });
});
