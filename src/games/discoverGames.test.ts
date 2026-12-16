import { describe, expect, it } from 'vitest';
import type { GameFactory, GameMetadata } from '../core/GameModule';
import { createFakeModule, makeMetadata } from '../test/helpers';
import {
  buildDiscoveredEntries,
  type GameIndexModule,
  type GameLoaderMap,
  type MetadataModuleMap,
} from './discoverGames';

function metadataModules(...ids: string[]): MetadataModuleMap {
  return Object.fromEntries(
    ids.map((id) => [`./${id}/metadata.ts`, { metadata: makeMetadata(id) }]),
  );
}

function gameLoader(log: string[]): () => Promise<GameIndexModule> {
  const createGame: GameFactory = () => createFakeModule('game', log);
  return async () => ({ createGame });
}

function gameLoaders(...ids: string[]): GameLoaderMap {
  const log: string[] = [];
  return Object.fromEntries(ids.map((id) => [`./${id}/index.ts`, gameLoader(log)]));
}

describe('buildDiscoveredEntries', () => {
  it('builds entries sorted by id regardless of glob key order', () => {
    const entries = buildDiscoveredEntries(
      metadataModules('zeta', 'alpha', 'mid-game'),
      gameLoaders('zeta', 'alpha', 'mid-game'),
    );
    expect(entries.map((entry) => entry.metadata.id)).toEqual(['alpha', 'mid-game', 'zeta']);
  });

  it('keeps the loader lazy and returns createGame', async () => {
    const log: string[] = [];
    let loads = 0;
    const loaders: GameLoaderMap = {
      './solitaire/index.ts': async () => {
        loads += 1;
        return { createGame: () => createFakeModule('solitaire', log) };
      },
    };
    const entries = buildDiscoveredEntries(
      { './solitaire/metadata.ts': { metadata: makeMetadata('solitaire') } },
      loaders,
    );
    expect(loads).toBe(0);
    const factory = await entries[0].load();
    expect(loads).toBe(1);
    const module = factory();
    await module.mount({} as HTMLElement);
    expect(log).toEqual(['solitaire:mount']);
  });

  it('rejects metadata ids that do not match the folder name', () => {
    const metadata: GameMetadata = makeMetadata('other-id');
    expect(() =>
      buildDiscoveredEntries(
        { './real-folder/metadata.ts': { metadata } },
        gameLoaders('real-folder'),
      ),
    ).toThrow(/与目录名不一致/);
  });

  it('rejects missing index.ts, orphan index.ts and invalid folder names', () => {
    expect(() => buildDiscoveredEntries(metadataModules('lonely'), {})).toThrow(/缺少 index\.ts/);

    expect(() => buildDiscoveredEntries({}, gameLoaders('orphan'))).toThrow(
      /缺少对应的 metadata\.ts/,
    );

    expect(() =>
      buildDiscoveredEntries(
        { './Bad_Name/metadata.ts': { metadata: makeMetadata('Bad_Name') } },
        gameLoaders('Bad_Name'),
      ),
    ).toThrow(/名称不合法/);
  });

  it('rejects metadata modules without a usable metadata object', () => {
    expect(() =>
      buildDiscoveredEntries(
        { './broken/metadata.ts': {} as { metadata: GameMetadata } },
        gameLoaders('broken'),
      ),
    ).toThrow(/没有导出 metadata/);

    expect(() =>
      buildDiscoveredEntries(
        { './broken/metadata.ts': { metadata: makeMetadata('UPPER') } },
        gameLoaders('broken'),
      ),
    ).toThrow(/id "UPPER" 不合法/);
  });

  it('rejects unrecognized glob keys', () => {
    expect(() =>
      buildDiscoveredEntries(
        { './deep/folder/metadata.ts': { metadata: makeMetadata('deep') } },
        {},
      ),
    ).toThrow(/无法识别的游戏元数据/);

    expect(() =>
      buildDiscoveredEntries(
        {},
        {
          './deep/folder/index.ts': async () => ({
            createGame: () => ({ mount() {}, unmount() {} }),
          }),
        },
      ),
    ).toThrow(/无法识别的游戏入口/);
  });

  it('aggregates every problem into one clear error', () => {
    expect(() =>
      buildDiscoveredEntries(
        {
          './alpha/metadata.ts': { metadata: makeMetadata('alpha') },
          './beta/metadata.ts': { metadata: makeMetadata('beta') },
        },
        gameLoaders('alpha'),
      ),
    ).toThrow(/beta 缺少 index\.ts/);
  });
});
