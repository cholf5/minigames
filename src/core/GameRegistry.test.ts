import { describe, expect, it } from 'vitest';
import type { GameFactory, GameModule } from './GameModule';
import { GameRegistry, type GameEntry } from './GameRegistry';
import { createFakeModule, makeMetadata } from '../test/helpers';

function makeEntry(id: string, log: string[] = [], loadCount?: { count: number }): GameEntry {
  return {
    metadata: makeMetadata(id),
    load: async (): Promise<GameFactory> => {
      if (loadCount) loadCount.count += 1;
      return () => createFakeModule(id, log);
    },
  };
}

describe('GameRegistry', () => {
  it('registers and exposes metadata', () => {
    const registry = new GameRegistry([makeEntry('snake'), makeEntry('tetris')]);
    expect(registry.getAll().map((m) => m.id)).toEqual(['snake', 'tetris']);
    expect(registry.get('snake')?.name).toBe('Game snake');
    expect(registry.get('missing')).toBeUndefined();
    expect(registry.has('snake')).toBe(true);
    expect(registry.has('missing')).toBe(false);
  });

  it('rejects duplicate ids and empty ids', () => {
    const registry = new GameRegistry();
    registry.register(makeEntry('snake'));
    expect(() => registry.register(makeEntry('snake'))).toThrow(/already registered/);
    expect(() =>
      registry.register({ metadata: makeMetadata(''), load: async () => () => ({}) as GameModule }),
    ).toThrow(/non-empty id/);
  });

  it('loads game code lazily and creates a fresh module per call', async () => {
    const log: string[] = [];
    const loadCount = { count: 0 };
    const registry = new GameRegistry([makeEntry('snake', log, loadCount)]);
    expect(loadCount.count).toBe(0);

    const first = await registry.load('snake');
    const second = await registry.load('snake');
    expect(loadCount.count).toBe(2);
    expect(first).not.toBe(second);
    await first.mount({} as HTMLElement);
    expect(log).toEqual(['snake:mount']);
  });

  it('rejects unknown game ids', async () => {
    const registry = new GameRegistry();
    await expect(registry.load('nope')).rejects.toThrow(/not registered/);
  });

  it('propagates loader failures', async () => {
    const registry = new GameRegistry([
      {
        metadata: makeMetadata('broken'),
        load: async () => {
          throw new Error('chunk failed');
        },
      },
    ]);
    await expect(registry.load('broken')).rejects.toThrow('chunk failed');
  });
});
