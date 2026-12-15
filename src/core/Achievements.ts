import { favorites as defaultFavorites } from './Favorites';
import { storage as defaultStorage, type Storage } from './Storage';
import {
  ACHIEVEMENTS,
  ACHIEVEMENTS_BY_ID,
  ACHIEVEMENT_IDS,
  computeProgress,
  matchedAchievementIds,
  normalizeGameEvent,
} from './achievements/definitions';
import type {
  AchievementDefinition,
  AchievementNotification,
  AchievementProgressContext,
  AchievementsSnapshot,
  CatalogGame,
  GameEvent,
  StoredAchievements,
} from './achievements/types';
import { CATEGORIES } from '../games/categories';
import { gameRegistry } from '../games/registry';

export const ACHIEVEMENTS_KEY = 'achievements';

/** Minimal favorites source needed by Achievements (matches the `Favorites` class). */
export interface FavoritesSource {
  list(): string[];
  subscribe(listener: () => void): () => void;
}

export interface AchievementsOptions {
  storage?: Storage;
  favorites?: FavoritesSource;
  /** Registered game catalog; defaults to the built-in game registry. */
  catalog?: () => readonly CatalogGame[];
  /** Known category ids; defaults to `CATEGORIES`. */
  categoryIds?: readonly string[];
  now?: () => number;
}

function emptyState(): StoredAchievements {
  return { unlocked: {}, stats: { totalPlays: 0, playedGameIds: [] } };
}

/**
 * Sanitizes persisted achievement data. Unknown achievement ids, non-finite timestamps,
 * invalid stats, unknown games and unexpected fields are dropped.
 */
export function sanitizeAchievements(
  raw: unknown,
  knownGameIds: ReadonlySet<string>,
): StoredAchievements {
  const clean = emptyState();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return clean;
  const record = raw as Record<string, unknown>;

  if (typeof record.unlocked === 'object' && record.unlocked !== null) {
    const unlocked = record.unlocked as Record<string, unknown>;
    if (!Array.isArray(unlocked)) {
      for (const [id, timestamp] of Object.entries(unlocked)) {
        if (!ACHIEVEMENT_IDS.has(id)) continue;
        if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp < 0) {
          continue;
        }
        clean.unlocked[id] = Math.floor(timestamp);
      }
    }
  }

  const stats = record.stats;
  if (typeof stats === 'object' && stats !== null && !Array.isArray(stats)) {
    const rawStats = stats as Record<string, unknown>;
    if (
      typeof rawStats.totalPlays === 'number' &&
      Number.isFinite(rawStats.totalPlays) &&
      rawStats.totalPlays > 0
    ) {
      clean.stats.totalPlays = Math.floor(rawStats.totalPlays);
    }
    if (Array.isArray(rawStats.playedGameIds)) {
      const seen = new Set<string>();
      for (const gameId of rawStats.playedGameIds) {
        if (typeof gameId !== 'string' || gameId.length === 0) continue;
        if (!knownGameIds.has(gameId) || seen.has(gameId)) continue;
        seen.add(gameId);
        clean.stats.playedGameIds.push(gameId);
      }
    }
  }
  return clean;
}

/**
 * Tracks platform achievements, stats and game milestone unlocks.
 * Persisted under `mini-games:achievements`; never throws on corrupt/unavailable storage.
 */
export class Achievements {
  private readonly storage: Storage;
  private readonly favorites: FavoritesSource;
  private readonly catalog: () => readonly CatalogGame[];
  private readonly categoryIds: readonly string[];
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private readonly notificationListeners = new Set<
    (notification: AchievementNotification) => void
  >();
  private snapshot: AchievementsSnapshot;

  constructor(options: AchievementsOptions = {}) {
    this.storage = options.storage ?? defaultStorage;
    this.favorites = options.favorites ?? defaultFavorites;
    this.catalog =
      options.catalog ??
      (() => gameRegistry.getAll().map(({ id, category }) => ({ id, category })));
    this.categoryIds = options.categoryIds ?? CATEGORIES.map((category) => category.id);
    this.now = options.now ?? (() => Date.now());
    this.snapshot = this.buildSnapshot(this.readState());
    this.favorites.subscribe(() => {
      const state = this.readState();
      const unlocked = this.unlockPlatform(state, this.now());
      if (unlocked.length > 0) this.writeState(state);
      this.publish(state);
      this.emitUnlocked(unlocked);
    });
  }

  getSnapshot = (): AchievementsSnapshot => this.snapshot;

  /** Subscribes to state changes (stats, unlocks, favorites). Returns an unsubscribe function. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Subscribes to unlock/cleared notifications for the global toast host. */
  subscribeNotifications = (
    listener: (notification: AchievementNotification) => void,
  ): (() => void) => {
    this.notificationListeners.add(listener);
    return () => {
      this.notificationListeners.delete(listener);
    };
  };

  /**
   * Records that a registered game actually started running: increments total plays,
   * remembers the game id and evaluates platform achievements. Invalid or unregistered
   * ids are ignored.
   */
  recordPlay(gameId: string): readonly AchievementDefinition[] {
    if (typeof gameId !== 'string' || !this.knownGameIds().has(gameId)) return [];
    const state = this.readState();
    state.stats.totalPlays += 1;
    if (!state.stats.playedGameIds.includes(gameId)) {
      state.stats.playedGameIds.push(gameId);
    }
    const unlocked = this.unlockPlatform(state, this.now());
    this.writeState(state);
    this.publish(state);
    this.emitUnlocked(unlocked);
    return unlocked;
  }

  /**
   * Reports a typed game milestone event. Malformed events, unknown games/events and
   * events that do not meet an achievement threshold are ignored without throwing.
   */
  reportGameEvent(event: GameEvent): readonly AchievementDefinition[] {
    const normalized = normalizeGameEvent(event as unknown);
    if (!normalized) return [];
    const matched = matchedAchievementIds(normalized)
      .map((id) => ACHIEVEMENTS_BY_ID.get(id))
      .filter((item): item is AchievementDefinition => item !== undefined);
    if (matched.length === 0) return [];

    const state = this.readState();
    const unlocked = this.unlockDefinitions(state, matched, this.now());
    if (unlocked.length === 0) return [];
    this.writeState(state);
    this.publish(state);
    this.emitUnlocked(unlocked);
    return unlocked;
  }

  /** Removes all achievement data and clears pending toasts. */
  reset(): void {
    this.storage.remove(ACHIEVEMENTS_KEY);
    this.publish(emptyState());
    for (const listener of [...this.notificationListeners]) listener({ type: 'cleared' });
  }

  private knownGameIds(): ReadonlySet<string> {
    return new Set(this.catalog().map((game) => game.id));
  }

  private readState(): StoredAchievements {
    const raw = this.storage.read<unknown>(ACHIEVEMENTS_KEY, undefined);
    return sanitizeAchievements(raw, this.knownGameIds());
  }

  private writeState(state: StoredAchievements): void {
    this.storage.write(ACHIEVEMENTS_KEY, {
      unlocked: state.unlocked,
      stats: {
        totalPlays: state.stats.totalPlays,
        playedGameIds: state.stats.playedGameIds,
      },
    });
  }

  private context(state: StoredAchievements): AchievementProgressContext {
    const catalog = this.catalog();
    const gameCategories: Record<string, readonly string[]> = {};
    for (const game of catalog) gameCategories[game.id] = game.category;
    return {
      totalPlays: state.stats.totalPlays,
      playedGameIds: state.stats.playedGameIds,
      favoriteGameIds: this.favorites.list(),
      gameIds: catalog.map((game) => game.id),
      gameCategories,
      categoryIds: this.categoryIds,
    };
  }

  private unlockPlatform(state: StoredAchievements, timestamp: number): AchievementDefinition[] {
    const progress = computeProgress(this.context(state));
    const candidates = ACHIEVEMENTS.filter(
      (item) =>
        item.group === 'platform' &&
        state.unlocked[item.id] === undefined &&
        (progress[item.id]?.current ?? 0) >= (progress[item.id]?.target ?? 1),
    );
    return this.unlockDefinitions(state, candidates, timestamp);
  }

  private unlockDefinitions(
    state: StoredAchievements,
    definitions: readonly AchievementDefinition[],
    timestamp: number,
  ): AchievementDefinition[] {
    const unlocked: AchievementDefinition[] = [];
    for (const definition of definitions) {
      if (state.unlocked[definition.id] !== undefined) continue;
      state.unlocked[definition.id] = timestamp;
      unlocked.push(definition);
    }
    return unlocked;
  }

  private buildSnapshot(state: StoredAchievements): AchievementsSnapshot {
    const context = this.context(state);
    const known = new Set(context.gameIds);
    const favoriteCount = new Set(context.favoriteGameIds.filter((id) => known.has(id))).size;
    const progress = computeProgress(context);
    for (const achievement of ACHIEVEMENTS) {
      if (state.unlocked[achievement.id] !== undefined) {
        const target = progress[achievement.id]?.target ?? 1;
        progress[achievement.id] = { current: target, target };
      }
    }
    const unlocked: Record<string, number> = { ...state.unlocked };
    return {
      unlocked,
      totalPlays: state.stats.totalPlays,
      playedGameIds: [...state.stats.playedGameIds],
      favoriteCount,
      unlockedCount: Object.keys(unlocked).length,
      totalCount: ACHIEVEMENTS.length,
      progress,
    };
  }

  private publish(state: StoredAchievements): void {
    this.snapshot = this.buildSnapshot(state);
    for (const listener of [...this.listeners]) listener();
  }

  private emitUnlocked(unlocked: readonly AchievementDefinition[]): void {
    for (const achievement of unlocked) {
      for (const listener of [...this.notificationListeners]) {
        listener({ type: 'unlocked', achievement });
      }
    }
  }
}

export const achievements = new Achievements();
