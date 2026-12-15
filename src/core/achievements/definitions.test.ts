import { describe, expect, it } from 'vitest';
import { gameRegistry } from '../../games/registry';
import {
  ACHIEVEMENTS,
  ACHIEVEMENTS_BY_ID,
  computeProgress,
  normalizeGameEvent,
} from './definitions';
import type { AchievementProgressContext } from './types';

const ICON_KEYS = new Set([
  'spark',
  'heart',
  'books',
  'crown',
  'hexagon',
  'calendar',
  'snake',
  'mine',
  'blocks',
  'tile2048',
  'brick',
  'gomoku',
  'cards',
  'sudoku',
  'paddle',
  'rocket',
  'link',
]);

describe('achievement definitions', () => {
  it('defines 17 achievements: 6 platform and 11 game milestones', () => {
    expect(ACHIEVEMENTS).toHaveLength(17);
    expect(ACHIEVEMENTS.filter((item) => item.group === 'platform')).toHaveLength(6);
    expect(ACHIEVEMENTS.filter((item) => item.group === 'game')).toHaveLength(11);
    expect(ACHIEVEMENTS_BY_ID.size).toBe(17);
  });

  it('has unique stable ids and complete fields', () => {
    const ids = ACHIEVEMENTS.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const achievement of ACHIEVEMENTS) {
      expect(achievement.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(achievement.name.trim().length).toBeGreaterThan(0);
      expect(achievement.description.trim().length).toBeGreaterThanOrEqual(4);
      expect(ICON_KEYS.has(achievement.icon)).toBe(true);
      if (achievement.group === 'platform') {
        expect(achievement.gameId).toBeUndefined();
        expect(typeof achievement.measure).toBe('function');
        expect(achievement.measure?.(sampleContext())).toBeTruthy();
      } else {
        expect(achievement.gameId).toBeTruthy();
        expect(gameRegistry.has(achievement.gameId ?? '')).toBe(true);
        expect(achievement.measure).toBeUndefined();
      }
      if (achievement.target !== undefined) {
        expect(achievement.target).toBeGreaterThan(0);
      }
    }
  });

  it('covers the 11 milestone games exactly once with registered games', () => {
    // Games added after v1.2 may ship without a dedicated milestone; every milestone
    // game must still be registered and each game has at most one milestone.
    const gameIds = ACHIEVEMENTS.filter((item) => item.group === 'game').map(
      (item) => item.gameId ?? '',
    );
    const registeredIds = new Set(gameRegistry.getAll().map((game) => game.id));
    expect(gameIds).toHaveLength(11);
    expect(new Set(gameIds).size).toBe(11);
    for (const id of gameIds) expect(registeredIds.has(id)).toBe(true);
  });

  it('computes platform progress from the supplied catalog and categories', () => {
    const context: AchievementProgressContext = {
      totalPlays: 7,
      playedGameIds: ['a', 'b'],
      favoriteGameIds: ['a', 'b', 'c'],
      gameIds: ['a', 'b', 'c', 'd'],
      gameCategories: { a: ['x'], b: ['y'], c: ['x'], d: ['z'] },
      categoryIds: ['x', 'y', 'z'],
    };
    const progress = computeProgress(context);
    expect(progress['platform-first-launch']).toEqual({ current: 1, target: 1 });
    expect(progress['platform-favorites-3']).toEqual({ current: 3, target: 3 });
    expect(progress['platform-games-5']).toEqual({ current: 2, target: 5 });
    expect(progress['platform-all-games']).toEqual({ current: 2, target: 4 });
    expect(progress['platform-all-categories']).toEqual({ current: 2, target: 3 });
    expect(progress['platform-plays-20']).toEqual({ current: 7, target: 20 });
  });

  it('normalizes valid events and rejects malformed or unknown events', () => {
    expect(normalizeGameEvent({ gameId: 'snake', type: 'score', score: 12 })).toEqual({
      gameId: 'snake',
      type: 'score',
      score: 12,
    });
    expect(
      normalizeGameEvent({
        gameId: 'gomoku',
        type: 'match-won',
        opponent: 'ai',
        difficulty: 'hard',
      }),
    ).toEqual({ gameId: 'gomoku', type: 'match-won', opponent: 'ai', difficulty: 'hard' });
    expect(normalizeGameEvent({ gameId: 'brick-breaker', type: 'game-won', extra: 1 })).toEqual({
      gameId: 'brick-breaker',
      type: 'game-won',
    });

    const invalid: unknown[] = [
      null,
      undefined,
      42,
      'snake',
      [],
      {},
      { gameId: 'unknown', type: 'score', score: 30 },
      { gameId: 'snake', type: 'wave-reached', wave: 5 },
      { gameId: 'snake', type: 'score', score: Number.NaN },
      { gameId: 'snake', type: 'score', score: '30' },
      { gameId: 'tetris', type: 'lines-cleared', count: Number.POSITIVE_INFINITY },
      { gameId: 'minesweeper', type: 'game-won', difficulty: 'hard' },
      { gameId: 'gomoku', type: 'match-won', opponent: 'robot' },
      { gameId: 'gomoku', type: 'match-won', opponent: 'ai', difficulty: 'expert' },
      { gameId: 'sudoku', type: 'completed', difficulty: 'nightmare' },
      { gameId: 'link-match', type: 'game-won' },
      { gameId: '2048', type: 'tile-reached' },
    ];
    for (const event of invalid) {
      expect(normalizeGameEvent(event)).toBeNull();
    }
  });
});

function sampleContext(): AchievementProgressContext {
  return {
    totalPlays: 0,
    playedGameIds: [],
    favoriteGameIds: [],
    gameIds: ['a', 'b'],
    gameCategories: { a: ['x'], b: ['y'] },
    categoryIds: ['x', 'y'],
  };
}
