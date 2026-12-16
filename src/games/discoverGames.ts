import type { GameEntry } from '../core/GameRegistry';
import type { GameFactory, GameMetadata } from '../core/GameModule';

/**
 * Pure assembly logic for the auto-discovered game catalogue.
 *
 * `registry.ts` feeds this function the maps returned by Vite's `import.meta.glob`:
 * - `./*\/metadata.ts` is imported eagerly (tiny metadata only),
 * - `./*\/index.ts` stays lazy so every game is its own chunk.
 *
 * Keeping the validation here makes it unit-testable without Vite's glob transform.
 */

export const GAME_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface MetadataModule {
  metadata: GameMetadata;
}

export interface GameIndexModule {
  createGame: GameFactory;
}

export type MetadataModuleMap = Readonly<Record<string, MetadataModule>>;
export type GameLoaderMap = Readonly<Record<string, () => Promise<GameIndexModule>>>;

const METADATA_KEY_RE = /^\.\/([^/]+)\/metadata\.ts$/;
const INDEX_KEY_RE = /^\.\/([^/]+)\/index\.ts$/;

function directoryIdFromKey(key: string, pattern: RegExp): string | null {
  return pattern.exec(key)?.[1] ?? null;
}

/**
 * Builds sorted registry entries from glob maps.
 * Throws one aggregated error when a game folder is malformed, so a broken game is
 * caught by tests / doctor and surfaces as a clear startup failure instead of a
 * silently missing lobby card.
 */
export function buildDiscoveredEntries(
  metadataModules: MetadataModuleMap,
  gameLoaders: GameLoaderMap,
): GameEntry[] {
  const problems: string[] = [];
  const entries: GameEntry[] = [];
  const registeredIds = new Set<string>();
  const unusedLoaders = new Set<string>();

  for (const key of Object.keys(gameLoaders)) {
    const id = directoryIdFromKey(key, INDEX_KEY_RE);
    if (id === null) {
      problems.push(`无法识别的游戏入口：${key}（应位于 src/games/<id>/index.ts）`);
      continue;
    }
    unusedLoaders.add(id);
  }

  for (const key of Object.keys(metadataModules)) {
    const directoryId = directoryIdFromKey(key, METADATA_KEY_RE);
    if (directoryId === null) {
      problems.push(`无法识别的游戏元数据：${key}（应位于 src/games/<id>/metadata.ts）`);
      continue;
    }
    if (!GAME_ID_PATTERN.test(directoryId)) {
      problems.push(
        `目录 src/games/${directoryId} 名称不合法：只允许小写字母、数字和单个连字符（如 star-catcher）`,
      );
      continue;
    }

    const metadata = metadataModules[key]?.metadata;
    if (!metadata || typeof metadata !== 'object') {
      problems.push(`src/games/${directoryId}/metadata.ts 没有导出 metadata 对象`);
      continue;
    }
    if (!GAME_ID_PATTERN.test(metadata.id)) {
      problems.push(`src/games/${directoryId}/metadata.ts 的 id "${metadata.id}" 不合法`);
      continue;
    }
    if (metadata.id !== directoryId) {
      problems.push(`src/games/${directoryId}/metadata.ts 的 id "${metadata.id}" 与目录名不一致`);
      continue;
    }
    if (registeredIds.has(metadata.id)) {
      problems.push(`游戏 id "${metadata.id}" 被重复注册`);
      continue;
    }

    const loader = gameLoaders[`./${directoryId}/index.ts`];
    if (!loader) {
      problems.push(`src/games/${directoryId} 缺少 index.ts（无法懒加载 createGame）`);
      continue;
    }

    registeredIds.add(metadata.id);
    unusedLoaders.delete(directoryId);
    entries.push({
      metadata,
      load: () => loader().then((module) => module.createGame),
    });
  }

  for (const orphan of unusedLoaders) {
    problems.push(`src/games/${orphan}/index.ts 缺少对应的 metadata.ts`);
  }

  if (problems.length > 0) {
    throw new Error(
      ['游戏自动发现失败，请修复以下问题：', ...problems.map((problem) => `- ${problem}`)].join(
        '\n',
      ),
    );
  }

  return entries.sort((left, right) =>
    left.metadata.id < right.metadata.id ? -1 : left.metadata.id > right.metadata.id ? 1 : 0,
  );
}
