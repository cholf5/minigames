import { describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../test/helpers';
import { Achievements, ACHIEVEMENTS_KEY, sanitizeAchievements } from './Achievements';
import type { FavoritesSource } from './Achievements';
import { Favorites } from './Favorites';
import { Storage, STORAGE_PREFIX } from './Storage';
import type { CatalogGame, GameEvent } from './achievements/types';

const FULL_CATALOG: readonly CatalogGame[] = [
  { id: 'game-a', category: ['cat-1'] },
  { id: 'game-b', category: ['cat-2'] },
  { id: 'game-c', category: ['cat-3'] },
  { id: 'game-d', category: ['cat-4'] },
  { id: 'game-e', category: ['cat-5'] },
  { id: 'game-f', category: ['cat-6'] },
  { id: 'game-g', category: ['cat-1'] },
];
const ALL_CATEGORIES = ['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6'];

class FakeFavorites implements FavoritesSource {
  private ids: string[] = [];
  private readonly listeners = new Set<() => void>();
  list(): string[] {
    return [...this.ids];
  }
  set(ids: string[]): void {
    this.ids = [...ids];
    for (const listener of [...this.listeners]) listener();
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

function makeWorld(options: { catalog?: readonly CatalogGame[]; categories?: string[] } = {}) {
  const backend = new MemoryStorage();
  const storage = new Storage(backend);
  const favorites = new FakeFavorites();
  const clock = { now: 1000 };
  const achievements = new Achievements({
    storage,
    favorites,
    catalog: () => options.catalog ?? FULL_CATALOG,
    categoryIds: options.categories ?? ALL_CATEGORIES,
    now: () => clock.now,
  });
  return { backend, storage, favorites, clock, achievements };
}

describe('Achievements', () => {
  it('starts empty with all 41 achievements locked', () => {
    const { achievements } = makeWorld();
    const snapshot = achievements.getSnapshot();
    expect(snapshot.unlockedCount).toBe(0);
    expect(snapshot.totalCount).toBe(41);
    expect(snapshot.totalPlays).toBe(0);
    expect(snapshot.playedGameIds).toEqual([]);
    expect(snapshot.favoriteCount).toBe(0);
    expect(snapshot.unlocked).toEqual({});
    expect(snapshot.progress['platform-favorites-3']).toEqual({ current: 0, target: 3 });
    expect(snapshot.progress['platform-plays-20']).toEqual({ current: 0, target: 20 });
    expect(snapshot.progress['snake-score-30']).toEqual({ current: 0, target: 1 });
  });

  it('unlocks first launch on the first recorded play and persists under mini-games:achievements', () => {
    const { backend, clock, achievements } = makeWorld();
    clock.now = 5000;
    const unlocked = achievements.recordPlay('game-a');
    expect(unlocked.map((item) => item.id)).toEqual(['platform-first-launch']);

    const snapshot = achievements.getSnapshot();
    expect(snapshot.totalPlays).toBe(1);
    expect(snapshot.playedGameIds).toEqual(['game-a']);
    expect(snapshot.unlocked['platform-first-launch']).toBe(5000);
    expect(snapshot.unlockedCount).toBe(1);

    const raw = backend.getItem(`${STORAGE_PREFIX}:${ACHIEVEMENTS_KEY}`);
    expect(raw).not.toBeNull();
    const stored = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    expect(stored).toEqual({
      unlocked: { 'platform-first-launch': 5000 },
      stats: { totalPlays: 1, playedGameIds: ['game-a'] },
    });
  });

  it('does not double count invalid or unregistered game ids', () => {
    const { achievements, backend } = makeWorld();
    expect(achievements.recordPlay('')).toEqual([]);
    expect(achievements.recordPlay('not-a-game')).toEqual([]);
    expect(achievements.recordPlay(null as unknown as string)).toEqual([]);
    expect(achievements.getSnapshot().totalPlays).toBe(0);
    expect(backend.getItem(`${STORAGE_PREFIX}:${ACHIEVEMENTS_KEY}`)).toBeNull();
  });

  it('keeps the first unlock timestamp when milestones repeat', () => {
    const { achievements, clock } = makeWorld();
    clock.now = 100;
    expect(achievements.recordPlay('game-a').map((item) => item.id)).toEqual([
      'platform-first-launch',
    ]);
    clock.now = 200;
    expect(achievements.recordPlay('game-a')).toEqual([]);
    expect(achievements.getSnapshot().unlocked['platform-first-launch']).toBe(100);
    expect(achievements.getSnapshot().totalPlays).toBe(2);

    clock.now = 300;
    const event: GameEvent = { gameId: 'snake', type: 'score', score: 30 };
    expect(achievements.reportGameEvent(event).map((item) => item.id)).toEqual(['snake-score-30']);
    clock.now = 400;
    expect(achievements.reportGameEvent(event)).toEqual([]);
    expect(achievements.getSnapshot().unlocked['snake-score-30']).toBe(300);
  });

  it('unlocks the favorites achievement once 3 registered games are favorited', () => {
    const { favorites, achievements, clock } = makeWorld();
    clock.now = 700;

    favorites.set(['game-a']);
    expect(achievements.getSnapshot().progress['platform-favorites-3']).toEqual({
      current: 1,
      target: 3,
    });
    expect(achievements.getSnapshot().unlocked['platform-favorites-3']).toBeUndefined();

    favorites.set(['game-a', 'game-b']);
    expect(achievements.getSnapshot().progress['platform-favorites-3']).toEqual({
      current: 2,
      target: 3,
    });
    expect(achievements.getSnapshot().unlocked['platform-favorites-3']).toBeUndefined();

    favorites.set(['game-a', 'game-b', 'game-c']);
    expect(achievements.getSnapshot().progress['platform-favorites-3']).toEqual({
      current: 3,
      target: 3,
    });
    expect(achievements.getSnapshot().unlocked['platform-favorites-3']).toBe(700);
    expect(achievements.getSnapshot().favoriteCount).toBe(3);

    // Unfavoriting later does not relock; unknown game ids do not count.
    favorites.set(['unknown', 'game-a']);
    expect(achievements.getSnapshot().unlocked['platform-favorites-3']).toBe(700);
    expect(achievements.getSnapshot().favoriteCount).toBe(1);
  });

  it('evaluates favorites from a real Favorites store too', () => {
    const backend = new MemoryStorage();
    const storage = new Storage(backend);
    const favorites = new Favorites(storage);
    const achievements = new Achievements({ storage, favorites, catalog: () => FULL_CATALOG });
    favorites.toggle('game-a');
    favorites.toggle('game-b');
    expect(achievements.getSnapshot().unlocked['platform-favorites-3']).toBeUndefined();
    favorites.toggle('game-c');
    expect(achievements.getSnapshot().unlocked['platform-favorites-3']).toBeTypeOf('number');
  });

  it('unlocks explorer after 5 distinct games and all-games when every registered game is played', () => {
    const { achievements } = makeWorld();
    expect(achievements.recordPlay('game-a').map((item) => item.id)).toContain(
      'platform-first-launch',
    );
    // Replays do not count as distinct games.
    achievements.recordPlay('game-a');
    achievements.recordPlay('game-a');
    expect(achievements.getSnapshot().progress['platform-games-5']).toEqual({
      current: 1,
      target: 5,
    });

    for (const id of ['game-b', 'game-c', 'game-d']) achievements.recordPlay(id);
    expect(achievements.getSnapshot().unlocked['platform-games-5']).toBeUndefined();
    expect(achievements.getSnapshot().progress['platform-games-5']).toEqual({
      current: 4,
      target: 5,
    });

    const unlockedOnFifth = achievements.recordPlay('game-e').map((item) => item.id);
    expect(unlockedOnFifth).toContain('platform-games-5');
    expect(unlockedOnFifth).not.toContain('platform-all-games');
    expect(achievements.getSnapshot().progress['platform-all-games']).toEqual({
      current: 5,
      target: 7,
    });

    achievements.recordPlay('game-f');
    const unlockedOnLast = achievements.recordPlay('game-g').map((item) => item.id);
    expect(unlockedOnLast).toContain('platform-all-games');
  });

  it('uses the live catalog size for the all-games achievement', () => {
    const catalog: CatalogGame[] = [
      { id: 'a', category: ['cat-1'] },
      { id: 'b', category: ['cat-2'] },
    ];
    const { achievements } = makeWorld({ catalog, categories: ['cat-1', 'cat-2'] });
    achievements.recordPlay('a');
    expect(achievements.getSnapshot().progress['platform-all-games']).toEqual({
      current: 1,
      target: 2,
    });
    const unlocked = achievements.recordPlay('b').map((item) => item.id);
    expect(unlocked).toContain('platform-all-games');
    expect(unlocked).toContain('platform-all-categories');
  });

  it('unlocks all-categories only when played games cover every category', () => {
    const catalog: CatalogGame[] = [
      { id: 'a', category: ['cat-1'] },
      { id: 'b', category: ['cat-1', 'cat-2'] },
      { id: 'c', category: ['cat-3'] },
      { id: 'd', category: ['cat-2'] },
    ];
    const { achievements } = makeWorld({ catalog, categories: ['cat-1', 'cat-2'] });
    achievements.recordPlay('a');
    expect(achievements.getSnapshot().unlocked['platform-all-categories']).toBeUndefined();
    const unlocked = achievements.recordPlay('b').map((item) => item.id);
    expect(unlocked).toContain('platform-all-categories');
    expect(achievements.getSnapshot().progress['platform-all-categories']).toEqual({
      current: 2,
      target: 2,
    });
  });

  it('unlocks frequent player on the 20th play', () => {
    const { achievements, clock } = makeWorld();
    for (let i = 0; i < 19; i += 1) achievements.recordPlay('game-a');
    expect(achievements.getSnapshot().totalPlays).toBe(19);
    expect(achievements.getSnapshot().progress['platform-plays-20']).toEqual({
      current: 19,
      target: 20,
    });
    expect(achievements.getSnapshot().unlocked['platform-plays-20']).toBeUndefined();
    clock.now = 9000;
    const unlocked = achievements.recordPlay('game-a').map((item) => item.id);
    expect(unlocked).toEqual(['platform-plays-20']);
    expect(achievements.getSnapshot().unlocked['platform-plays-20']).toBe(9000);
  });

  it('unlocks the tiered game-count and play-count achievements at their thresholds', () => {
    const catalog: CatalogGame[] = Array.from({ length: 100 }, (_, index) => ({
      id: `game-${String(index + 1).padStart(3, '0')}`,
      category: [index % 2 === 0 ? 'cat-1' : 'cat-2'],
    }));
    const { achievements, clock } = makeWorld({
      catalog,
      categories: ['cat-1', 'cat-2'],
    });

    for (let index = 0; index < 24; index += 1) achievements.recordPlay(catalog[index].id);
    expect(achievements.getSnapshot().unlocked['platform-games-25']).toBeUndefined();
    expect(achievements.getSnapshot().progress['platform-games-25']).toEqual({
      current: 24,
      target: 25,
    });
    clock.now = 10_000;
    const unlocked25 = achievements.recordPlay(catalog[24].id).map((item) => item.id);
    expect(unlocked25).toContain('platform-games-25');
    expect(unlocked25).not.toContain('platform-games-50');
    expect(achievements.getSnapshot().unlocked['platform-games-25']).toBe(10_000);

    for (let index = 25; index < 50; index += 1) achievements.recordPlay(catalog[index].id);
    expect(achievements.getSnapshot().unlocked['platform-games-50']).toBeDefined();
    expect(achievements.getSnapshot().unlocked['platform-games-75']).toBeUndefined();
    expect(achievements.getSnapshot().progress['platform-all-games']).toEqual({
      current: 50,
      target: 100,
    });

    for (let index = 50; index < 100; index += 1) achievements.recordPlay(catalog[index].id);
    expect(achievements.getSnapshot().unlocked['platform-games-75']).toBeDefined();
    expect(achievements.getSnapshot().unlocked['platform-games-100']).toBeDefined();
    expect(achievements.getSnapshot().unlocked['platform-all-games']).toBeDefined();
    expect(achievements.getSnapshot().totalPlays).toBe(100);

    const plays = achievements.getSnapshot().progress;
    expect(plays['platform-plays-50']).toEqual({ current: 50, target: 50 });
    expect(plays['platform-plays-100']).toEqual({ current: 100, target: 100 });
    expect(plays['platform-plays-250']).toEqual({ current: 100, target: 250 });
    expect(plays['platform-plays-500']).toEqual({ current: 100, target: 500 });
    expect(achievements.getSnapshot().unlocked['platform-plays-50']).toBeDefined();
    expect(achievements.getSnapshot().unlocked['platform-plays-100']).toBeDefined();
    expect(achievements.getSnapshot().unlocked['platform-plays-250']).toBeUndefined();

    for (let i = 0; i < 150; i += 1) achievements.recordPlay(catalog[0].id);
    expect(achievements.getSnapshot().unlocked['platform-plays-250']).toBeDefined();
    expect(achievements.getSnapshot().unlocked['platform-plays-500']).toBeUndefined();
    for (let i = 0; i < 250; i += 1) achievements.recordPlay(catalog[0].id);
    expect(achievements.getSnapshot().unlocked['platform-plays-500']).toBeDefined();
  });

  it('unlocks category collections when every game in the category has been played', () => {
    const world = makeWorld({
      catalog: [
        { id: 'a', category: ['arcade'] },
        { id: 'b', category: ['arcade', 'puzzle'] },
        { id: 'c', category: ['puzzle'] },
      ],
      categories: ['arcade', 'puzzle', 'action', 'strategy', 'casual', 'classic'],
    });

    world.achievements.recordPlay('a');
    expect(world.achievements.getSnapshot().progress['platform-category-arcade']).toEqual({
      current: 1,
      target: 2,
    });
    expect(world.achievements.getSnapshot().unlocked['platform-category-arcade']).toBeUndefined();
    expect(world.achievements.getSnapshot().progress['platform-category-puzzle']).toEqual({
      current: 0,
      target: 2,
    });

    world.clock.now = 4242;
    const unlocked = world.achievements.recordPlay('b').map((item) => item.id);
    expect(unlocked).toContain('platform-category-arcade');
    expect(unlocked).not.toContain('platform-category-puzzle');
    expect(world.achievements.getSnapshot().progress['platform-category-puzzle']).toEqual({
      current: 1,
      target: 2,
    });

    world.achievements.recordPlay('c');
    expect(world.achievements.getSnapshot().unlocked['platform-category-puzzle']).toBe(4242);
  });

  it('unlocks favorites tiers at 10 and 25 registered games', () => {
    const catalog: CatalogGame[] = Array.from({ length: 30 }, (_, index) => ({
      id: `game-${index + 1}`,
      category: ['cat-1'],
    }));
    const { favorites, achievements, clock } = makeWorld({
      catalog,
      categories: ['cat-1', 'arcade', 'puzzle', 'action', 'strategy', 'casual', 'classic'],
    });
    clock.now = 777;
    favorites.set(catalog.slice(0, 9).map((game) => game.id));
    expect(achievements.getSnapshot().unlocked['platform-favorites-10']).toBeUndefined();
    expect(achievements.getSnapshot().progress['platform-favorites-10']).toEqual({
      current: 9,
      target: 10,
    });
    favorites.set(catalog.slice(0, 10).map((game) => game.id));
    expect(achievements.getSnapshot().unlocked['platform-favorites-10']).toBe(777);
    expect(achievements.getSnapshot().unlocked['platform-favorites-25']).toBeUndefined();

    favorites.set(catalog.slice(0, 25).map((game) => game.id));
    expect(achievements.getSnapshot().unlocked['platform-favorites-25']).toBe(777);
  });

  it('unlocks each game milestone only at its threshold and for the right parameters', () => {
    const cases: {
      below: GameEvent[];
      hit: GameEvent;
      id: string;
    }[] = [
      {
        id: 'snake-score-30',
        below: [{ gameId: 'snake', type: 'score', score: 29 }],
        hit: { gameId: 'snake', type: 'score', score: 30 },
      },
      {
        id: 'minesweeper-expert',
        below: [
          { gameId: 'minesweeper', type: 'game-won', difficulty: 'beginner' },
          { gameId: 'minesweeper', type: 'game-won', difficulty: 'intermediate' },
        ],
        hit: { gameId: 'minesweeper', type: 'game-won', difficulty: 'expert' },
      },
      {
        id: 'tetris-four-lines',
        below: [{ gameId: 'tetris', type: 'lines-cleared', count: 3 }],
        hit: { gameId: 'tetris', type: 'lines-cleared', count: 4 },
      },
      {
        id: '2048-tile-2048',
        below: [{ gameId: '2048', type: 'tile-reached', value: 1024 }],
        hit: { gameId: '2048', type: 'tile-reached', value: 2048 },
      },
      {
        id: 'brick-breaker-clear',
        below: [],
        hit: { gameId: 'brick-breaker', type: 'game-won' },
      },
      {
        id: 'gomoku-hard-ai',
        below: [
          { gameId: 'gomoku', type: 'match-won', opponent: 'ai', difficulty: 'easy' },
          { gameId: 'gomoku', type: 'match-won', opponent: 'ai', difficulty: 'normal' },
          { gameId: 'gomoku', type: 'match-won', opponent: 'pvp', difficulty: 'hard' },
          { gameId: 'gomoku', type: 'match-won', opponent: 'pvp' },
        ],
        hit: { gameId: 'gomoku', type: 'match-won', opponent: 'ai', difficulty: 'hard' },
      },
      {
        id: 'memory-match-hard',
        below: [
          { gameId: 'memory-match', type: 'completed', difficulty: 'easy' },
          { gameId: 'memory-match', type: 'completed', difficulty: 'normal' },
        ],
        hit: { gameId: 'memory-match', type: 'completed', difficulty: 'hard' },
      },
      {
        id: 'sudoku-expert',
        below: [
          { gameId: 'sudoku', type: 'completed', difficulty: 'easy' },
          { gameId: 'sudoku', type: 'completed', difficulty: 'normal' },
          { gameId: 'sudoku', type: 'completed', difficulty: 'hard' },
        ],
        hit: { gameId: 'sudoku', type: 'completed', difficulty: 'expert' },
      },
      {
        id: 'table-tennis-hard-win',
        below: [
          { gameId: 'table-tennis', type: 'match-won', difficulty: 'easy' },
          { gameId: 'table-tennis', type: 'match-won', difficulty: 'normal' },
        ],
        hit: { gameId: 'table-tennis', type: 'match-won', difficulty: 'hard' },
      },
      {
        id: 'space-shooter-wave-5',
        below: [{ gameId: 'space-shooter', type: 'wave-reached', wave: 4 }],
        hit: { gameId: 'space-shooter', type: 'wave-reached', wave: 5 },
      },
      {
        id: 'link-match-hard',
        below: [
          { gameId: 'link-match', type: 'completed', difficulty: 'easy' },
          { gameId: 'link-match', type: 'completed', difficulty: 'normal' },
        ],
        hit: { gameId: 'link-match', type: 'completed', difficulty: 'hard' },
      },
      {
        id: 'sokoban-par-clear',
        below: [
          {
            gameId: 'sokoban',
            type: 'level-completed',
            levelId: 'level-1',
            steps: 3,
            par: 2,
          },
        ],
        hit: {
          gameId: 'sokoban',
          type: 'level-completed',
          levelId: 'level-1',
          steps: 2,
          par: 2,
        },
      },
      {
        id: 'whack-a-mole-score-400',
        below: [{ gameId: 'whack-a-mole', type: 'round-finished', score: 399, difficulty: 'hard' }],
        hit: { gameId: 'whack-a-mole', type: 'round-finished', score: 400, difficulty: 'hard' },
      },
      {
        id: 'connect-four-hard-ai',
        below: [
          { gameId: 'connect-four', type: 'match-won', opponent: 'ai', difficulty: 'easy' },
          { gameId: 'connect-four', type: 'match-won', opponent: 'ai', difficulty: 'normal' },
          { gameId: 'connect-four', type: 'match-won', opponent: 'pvp', difficulty: 'hard' },
          { gameId: 'connect-four', type: 'match-won', opponent: 'pvp' },
        ],
        hit: { gameId: 'connect-four', type: 'match-won', opponent: 'ai', difficulty: 'hard' },
      },
      {
        id: 'neon-dodge-wave-3',
        below: [{ gameId: 'neon-dodge', type: 'wave-reached', wave: 2 }],
        hit: { gameId: 'neon-dodge', type: 'wave-reached', wave: 3 },
      },
      {
        id: 'klondike-win',
        below: [],
        hit: { gameId: 'klondike', type: 'game-won', drawMode: 1 },
      },
      {
        id: 'nonogram-15x15',
        below: [
          { gameId: 'nonogram', type: 'puzzle-completed', puzzleId: 'smile', size: 5 },
          { gameId: 'nonogram', type: 'puzzle-completed', puzzleId: 'mushroom', size: 10 },
        ],
        hit: { gameId: 'nonogram', type: 'puzzle-completed', puzzleId: 'tree', size: 15 },
      },
      {
        id: 'tower-defense-victory',
        below: [],
        hit: { gameId: 'tower-defense', type: 'game-won' },
      },
      {
        id: 'endless-runner-300m',
        below: [{ gameId: 'endless-runner', type: 'distance-reached', distance: 299 }],
        hit: { gameId: 'endless-runner', type: 'distance-reached', distance: 300 },
      },
    ];

    for (const testCase of cases) {
      const { achievements, clock } = makeWorld();
      clock.now = 1234;
      for (const event of testCase.below) {
        expect(achievements.reportGameEvent(event)).toEqual([]);
        expect(achievements.getSnapshot().unlocked[testCase.id]).toBeUndefined();
      }
      const unlocked = achievements.reportGameEvent(testCase.hit);
      expect(unlocked.map((item) => item.id)).toEqual([testCase.id]);
      expect(achievements.getSnapshot().unlocked[testCase.id]).toBe(1234);
      expect(achievements.getSnapshot().progress[testCase.id]).toEqual({ current: 1, target: 1 });
    }
  });

  it('ignores malformed events and never throws', () => {
    const { achievements, backend } = makeWorld();
    const bad: unknown[] = [
      null,
      undefined,
      'snake',
      [],
      {},
      { gameId: 'snake' },
      { gameId: 'snake', type: 'score', score: Number.NaN },
      { gameId: 'tetris', type: 'lines-cleared', count: Number.POSITIVE_INFINITY },
      { gameId: 'gomoku', type: 'match-won', opponent: 'ai', difficulty: 'legendary' },
      { gameId: 'unknown-game', type: 'score', score: 999 },
      { gameId: 'snake', type: 'completed', difficulty: 'hard' },
      { gameId: 'sokoban', type: 'level-completed', levelId: '', steps: 2, par: 2 },
      { gameId: 'whack-a-mole', type: 'round-finished', score: 400, difficulty: 'expert' },
      { gameId: 'connect-four', type: 'match-won', opponent: 'robot' },
      { gameId: 'neon-dodge', type: 'wave-reached', wave: Number.NaN },
      { gameId: 'klondike', type: 'game-won' },
      { gameId: 'klondike', type: 'game-won', drawMode: 2 },
      { gameId: 'nonogram', type: 'puzzle-completed', puzzleId: '', size: 15 },
      { gameId: 'nonogram', type: 'puzzle-completed', puzzleId: 'tree', size: 0 },
      { gameId: 'tower-defense', type: 'wave-reached', wave: 10 },
      { gameId: 'endless-runner', type: 'distance-reached', distance: Number.POSITIVE_INFINITY },
      { gameId: 'endless-runner', type: 'distance-reached', distance: -5 },
    ];
    for (const event of bad) {
      expect(() => achievements.reportGameEvent(event as GameEvent)).not.toThrow();
      expect(achievements.reportGameEvent(event as GameEvent)).toEqual([]);
    }
    expect(achievements.getSnapshot().unlocked).toEqual({});
    expect(backend.getItem(`${STORAGE_PREFIX}:${ACHIEVEMENTS_KEY}`)).toBeNull();
  });

  it('keeps snapshots referentially stable and notifies subscribers until unsubscribed', () => {
    const { achievements, favorites, clock } = makeWorld();
    const first = achievements.getSnapshot();
    expect(achievements.getSnapshot()).toBe(first);

    const listener = vi.fn();
    const unsubscribe = achievements.subscribe(listener);
    clock.now = 50;
    achievements.recordPlay('game-a');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(achievements.getSnapshot()).not.toBe(first);

    const afterPlay = achievements.getSnapshot();
    expect(achievements.getSnapshot()).toBe(afterPlay);

    favorites.set(['game-a']);
    expect(listener).toHaveBeenCalledTimes(2);

    achievements.reportGameEvent({ gameId: 'snake', type: 'score', score: 30 });
    expect(listener).toHaveBeenCalledTimes(3);

    // Repeated milestone with no change does not emit.
    achievements.reportGameEvent({ gameId: 'snake', type: 'score', score: 40 });
    expect(listener).toHaveBeenCalledTimes(3);

    unsubscribe();
    achievements.recordPlay('game-b');
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('emits unlock notifications for toasts and clears them on reset', () => {
    const { achievements, clock } = makeWorld();
    const notifications: { type: string; id?: string }[] = [];
    const unsubscribe = achievements.subscribeNotifications((notification) => {
      notifications.push(
        notification.type === 'unlocked'
          ? { type: notification.type, id: notification.achievement.id }
          : { type: notification.type },
      );
    });

    clock.now = 10;
    achievements.recordPlay('game-a');
    expect(notifications).toEqual([{ type: 'unlocked', id: 'platform-first-launch' }]);

    achievements.reportGameEvent({ gameId: 'snake', type: 'score', score: 30 });
    expect(notifications.at(-1)).toEqual({ type: 'unlocked', id: 'snake-score-30' });

    achievements.reset();
    expect(notifications.at(-1)).toEqual({ type: 'cleared' });

    unsubscribe();
    achievements.recordPlay('game-a');
    expect(notifications).toHaveLength(3);
  });

  it('persists across instances and keeps unlock timestamps and stats', () => {
    const { backend, favorites, clock } = makeWorld();
    favorites.set(['game-a', 'game-b', 'game-c']);
    clock.now = 3000;
    // Recreate with the same backend to verify loading.
    const first = new Achievements({
      storage: new Storage(backend),
      favorites,
      catalog: () => FULL_CATALOG,
      categoryIds: ALL_CATEGORIES,
      now: () => clock.now,
    });
    // Favorites were already stored before subscribing; recordPlay triggers evaluation.
    first.recordPlay('game-a');
    first.reportGameEvent({ gameId: 'tetris', type: 'lines-cleared', count: 4 });

    const reloaded = new Achievements({
      storage: new Storage(backend),
      favorites,
      catalog: () => FULL_CATALOG,
      categoryIds: ALL_CATEGORIES,
      now: () => 9999,
    });
    const snapshot = reloaded.getSnapshot();
    expect(snapshot.totalPlays).toBe(1);
    expect(snapshot.playedGameIds).toEqual(['game-a']);
    expect(snapshot.unlocked['platform-first-launch']).toBe(3000);
    expect(snapshot.unlocked['tetris-four-lines']).toBe(3000);
    expect(snapshot.unlockedCount).toBe(Object.keys(snapshot.unlocked).length);
  });

  it('sanitizes corrupt, malformed or unknown stored data', () => {
    const backend = new MemoryStorage();
    const key = `${STORAGE_PREFIX}:${ACHIEVEMENTS_KEY}`;
    const makeFresh = () =>
      new Achievements({
        storage: new Storage(backend),
        favorites: new FakeFavorites(),
        catalog: () => FULL_CATALOG,
        categoryIds: ALL_CATEGORIES,
      });

    backend.setItem(key, '{not-json');
    expect(makeFresh().getSnapshot().totalPlays).toBe(0);
    expect(makeFresh().getSnapshot().unlockedCount).toBe(0);

    backend.setItem(key, JSON.stringify(['snake']));
    expect(makeFresh().getSnapshot().unlockedCount).toBe(0);

    backend.setItem(
      key,
      JSON.stringify({
        unlocked: {
          'snake-score-30': 1234.9,
          'unknown-achievement': 50,
          'tetris-four-lines': 'yesterday',
          '2048-tile-2048': -5,
          'sudoku-expert': null,
        },
        stats: {
          totalPlays: 12.7,
          playedGameIds: ['game-a', 'game-a', 42, '', 'ghost-game', null, 'game-b'],
          extra: 'ignored',
        },
        other: true,
      }),
    );
    const snapshot = makeFresh().getSnapshot();
    expect(snapshot.unlocked).toEqual({ 'snake-score-30': 1234 });
    expect(snapshot.totalPlays).toBe(12);
    expect(snapshot.playedGameIds).toEqual(['game-a', 'game-b']);

    // Invalid stats shapes fall back to defaults.
    backend.setItem(key, JSON.stringify({ unlocked: 'oops', stats: { totalPlays: -3 } }));
    expect(makeFresh().getSnapshot().totalPlays).toBe(0);
    expect(makeFresh().getSnapshot().playedGameIds).toEqual([]);

    backend.setItem(key, JSON.stringify({ unlocked: { 'snake-score-30': 10 }, stats: [] }));
    expect(makeFresh().getSnapshot().unlockedCount).toBe(1);
    expect(makeFresh().getSnapshot().totalPlays).toBe(0);
  });

  it('sanitizes directly with a known game id set', () => {
    const clean = sanitizeAchievements(
      {
        unlocked: { 'link-match-hard': 0, bad: 10, 'snake-score-30': Number.NaN },
        stats: { totalPlays: 3.9, playedGameIds: ['snake', 'snake', 'other'] },
      },
      new Set(['snake']),
    );
    expect(clean).toEqual({
      unlocked: { 'link-match-hard': 0 },
      stats: { totalPlays: 3, playedGameIds: ['snake'] },
    });
  });

  it('degrades safely when storage is unavailable or throws', () => {
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const achievements = new Achievements({
      storage: new Storage(throwing),
      favorites: new FakeFavorites(),
      catalog: () => FULL_CATALOG,
      categoryIds: ALL_CATEGORIES,
    });
    expect(() => achievements.recordPlay('game-a')).not.toThrow();
    expect(achievements.getSnapshot().unlocked['platform-first-launch']).toBeTypeOf('number');
    expect(() =>
      achievements.reportGameEvent({ gameId: 'snake', type: 'score', score: 30 }),
    ).not.toThrow();
    expect(() => achievements.reset()).not.toThrow();
  });

  it('resets stats, unlocks and progress, and can unlock again afterwards', () => {
    const { backend, favorites, clock, achievements } = makeWorld();
    clock.now = 100;
    favorites.set(['game-a', 'game-b', 'game-c']);
    achievements.recordPlay('game-a');
    achievements.reportGameEvent({ gameId: 'snake', type: 'score', score: 30 });
    expect(achievements.getSnapshot().unlockedCount).toBeGreaterThanOrEqual(3);

    clock.now = 200;
    achievements.reset();
    const snapshot = achievements.getSnapshot();
    expect(snapshot.unlockedCount).toBe(0);
    expect(snapshot.unlocked).toEqual({});
    expect(snapshot.totalPlays).toBe(0);
    expect(snapshot.playedGameIds).toEqual([]);
    expect(snapshot.progress['platform-plays-20']).toEqual({ current: 0, target: 20 });
    expect(backend.getItem(`${STORAGE_PREFIX}:${ACHIEVEMENTS_KEY}`)).toBeNull();

    // Favorites are stored separately; resetting achievements does not clear them.
    clock.now = 250;
    achievements.recordPlay('game-b');
    expect(achievements.getSnapshot().unlocked['platform-first-launch']).toBe(250);
    expect(achievements.getSnapshot().unlocked['snake-score-30']).toBeUndefined();
  });
});
