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
  'sokoban',
  'mole',
  'connect4',
  'neon',
  'klondike',
  'nonogram',
  'tower',
  'runner',
]);

describe('achievement definitions', () => {
  it('defines 25 achievements: 6 platform and 19 game milestones', () => {
    expect(ACHIEVEMENTS).toHaveLength(25);
    expect(ACHIEVEMENTS.filter((item) => item.group === 'platform')).toHaveLength(6);
    expect(ACHIEVEMENTS.filter((item) => item.group === 'game')).toHaveLength(19);
    expect(ACHIEVEMENTS_BY_ID.size).toBe(25);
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

  it('covers the 19 milestone games exactly once with registered games', () => {
    // Every milestone game must be registered and each game has at most one milestone.
    const gameIds = ACHIEVEMENTS.filter((item) => item.group === 'game').map(
      (item) => item.gameId ?? '',
    );
    const registeredIds = new Set(gameRegistry.getAll().map((game) => game.id));
    expect(gameIds).toHaveLength(19);
    expect(new Set(gameIds).size).toBe(19);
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
    expect(
      normalizeGameEvent({
        gameId: 'sokoban',
        type: 'level-completed',
        levelId: 'level-1',
        steps: 2,
        par: 2,
      }),
    ).toEqual({
      gameId: 'sokoban',
      type: 'level-completed',
      levelId: 'level-1',
      steps: 2,
      par: 2,
    });
    expect(
      normalizeGameEvent({
        gameId: 'whack-a-mole',
        type: 'round-finished',
        score: 420,
        difficulty: 'hard',
      }),
    ).toEqual({
      gameId: 'whack-a-mole',
      type: 'round-finished',
      score: 420,
      difficulty: 'hard',
    });
    expect(
      normalizeGameEvent({
        gameId: 'connect-four',
        type: 'match-won',
        opponent: 'ai',
        difficulty: 'hard',
      }),
    ).toEqual({ gameId: 'connect-four', type: 'match-won', opponent: 'ai', difficulty: 'hard' });
    expect(normalizeGameEvent({ gameId: 'neon-dodge', type: 'wave-reached', wave: 3 })).toEqual({
      gameId: 'neon-dodge',
      type: 'wave-reached',
      wave: 3,
    });
    expect(normalizeGameEvent({ gameId: 'klondike', type: 'game-won', drawMode: 3 })).toEqual({
      gameId: 'klondike',
      type: 'game-won',
      drawMode: 3,
    });
    expect(
      normalizeGameEvent({
        gameId: 'nonogram',
        type: 'puzzle-completed',
        puzzleId: 'tree',
        size: 15,
      }),
    ).toEqual({ gameId: 'nonogram', type: 'puzzle-completed', puzzleId: 'tree', size: 15 });
    expect(normalizeGameEvent({ gameId: 'tower-defense', type: 'game-won' })).toEqual({
      gameId: 'tower-defense',
      type: 'game-won',
    });
    expect(
      normalizeGameEvent({ gameId: 'endless-runner', type: 'distance-reached', distance: 312 }),
    ).toEqual({ gameId: 'endless-runner', type: 'distance-reached', distance: 312 });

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
      { gameId: 'sokoban', type: 'level-completed', levelId: '', steps: 2, par: 2 },
      { gameId: 'sokoban', type: 'level-completed', levelId: 'level-1', steps: 0, par: 2 },
      { gameId: 'sokoban', type: 'level-completed', levelId: 'level-1', steps: 2, par: 0 },
      { gameId: 'sokoban', type: 'level-completed', levelId: 'level-1', steps: 2 },
      { gameId: 'whack-a-mole', type: 'round-finished', score: 420, difficulty: 'expert' },
      { gameId: 'whack-a-mole', type: 'round-finished', score: '420', difficulty: 'hard' },
      { gameId: 'connect-four', type: 'match-won', opponent: 'robot' },
      { gameId: 'connect-four', type: 'match-won', opponent: 'ai', difficulty: 'expert' },
      { gameId: 'neon-dodge', type: 'wave-reached' },
      { gameId: 'neon-dodge', type: 'stage-up', wave: 3 },
      { gameId: 'klondike', type: 'game-won' },
      { gameId: 'klondike', type: 'game-won', drawMode: 2 },
      { gameId: 'klondike', type: 'game-won', drawMode: '3' },
      { gameId: 'nonogram', type: 'puzzle-completed', puzzleId: '', size: 15 },
      { gameId: 'nonogram', type: 'puzzle-completed', puzzleId: 'tree', size: 0 },
      { gameId: 'nonogram', type: 'puzzle-completed', puzzleId: 'tree' },
      { gameId: 'tower-defense', type: 'wave-reached', wave: 10 },
      { gameId: 'endless-runner', type: 'distance-reached', distance: -1 },
      { gameId: 'endless-runner', type: 'distance-reached', distance: Number.NaN },
      { gameId: 'endless-runner', type: 'score', distance: 300 },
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
