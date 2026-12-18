import { describe, expect, it } from 'vitest';
import { applyPlay, makeTile, setupGame, type PlacedTile } from './engine';
import {
  DEFAULT_SETTINGS,
  classifyResult,
  defaultStats,
  emptyRecord,
  recordResult,
  sanitizeRecord,
  sanitizeSettings,
  sanitizeStats,
  totalGames,
  type DominoesStats,
} from './persistence';

function tile(a: number, b: number) {
  return makeTile(a, b);
}

const chain: PlacedTile[] = [{ tile: tile(3, 6), left: 3, right: 6, side: 'start', by: 'player' }];

describe('record sanitizing', () => {
  it('starts from zeroed defaults', () => {
    expect(emptyRecord()).toEqual({
      wins: 0,
      losses: 0,
      draws: 0,
      games: 0,
      streak: 0,
      bestStreak: 0,
    });
    const stats = defaultStats();
    expect(stats.byDifficulty.easy).toEqual(emptyRecord());
    expect(stats.byDifficulty.normal).toEqual(emptyRecord());
    expect(stats.byDifficulty.hard).toEqual(emptyRecord());
    expect(totalGames(stats)).toBe(0);
  });

  it('cleans corrupt counters and derived fields', () => {
    expect(sanitizeRecord(null)).toEqual(emptyRecord());
    expect(sanitizeRecord('nope')).toEqual(emptyRecord());
    expect(sanitizeRecord([])).toEqual(emptyRecord());
    expect(
      sanitizeRecord({
        wins: 3.9,
        losses: -2,
        draws: Number.NaN,
        games: 999,
        streak: 99,
        bestStreak: 10,
        extra: true,
      }),
    ).toEqual({ wins: 3, losses: 0, draws: 0, games: 3, streak: 3, bestStreak: 3 });
    expect(
      sanitizeRecord({
        wins: 4,
        losses: 2.2,
        draws: 1,
        streak: -5,
        bestStreak: 2,
      }),
    ).toEqual({ wins: 4, losses: 2, draws: 1, games: 7, streak: 0, bestStreak: 2 });
    expect(
      sanitizeRecord({ wins: '7', losses: Infinity, draws: 2, streak: 1, bestStreak: 5 }),
    ).toEqual({ wins: 0, losses: 0, draws: 2, games: 2, streak: 0, bestStreak: 0 });
  });

  it('sanitizes the full per-difficulty stats book', () => {
    expect(sanitizeStats(null)).toEqual(defaultStats());
    expect(sanitizeStats('broken')).toEqual(defaultStats());
    expect(sanitizeStats([])).toEqual(defaultStats());
    expect(sanitizeStats({ byDifficulty: 'nope' })).toEqual(defaultStats());
    expect(
      sanitizeStats({
        byDifficulty: {
          easy: { wins: 2, losses: 1, draws: 0, streak: 2, bestStreak: 2 },
          normal: { wins: 1, losses: 0, draws: 1, streak: 0, bestStreak: 1 },
          hard: 'corrupt',
        },
        extra: true,
      }),
    ).toEqual({
      byDifficulty: {
        easy: { wins: 2, losses: 1, draws: 0, games: 3, streak: 2, bestStreak: 2 },
        normal: { wins: 1, losses: 0, draws: 1, games: 2, streak: 0, bestStreak: 1 },
        hard: emptyRecord(),
      },
    });
  });
});

describe('settings sanitizing', () => {
  it('defaults to normal difficulty with hints on', () => {
    expect(DEFAULT_SETTINGS).toEqual({ difficulty: 'normal', hints: true });
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('bad')).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings([])).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values and repairs corrupt ones', () => {
    expect(sanitizeSettings({ difficulty: 'hard', hints: false })).toEqual({
      difficulty: 'hard',
      hints: false,
    });
    expect(sanitizeSettings({ difficulty: 'easy' })).toEqual({
      difficulty: 'easy',
      hints: true,
    });
    expect(sanitizeSettings({ difficulty: 'insane', hints: 'yes' })).toEqual({
      difficulty: 'normal',
      hints: true,
    });
    expect(sanitizeSettings({ hints: false })).toEqual({ difficulty: 'normal', hints: false });
  });
});

describe('recording results', () => {
  it('tracks per-difficulty wins, losses, draws and streaks without mutation', () => {
    const start = defaultStats();
    const afterWin = recordResult(start, 'normal', 'win');
    expect(start.byDifficulty.normal).toEqual(emptyRecord());
    expect(afterWin.byDifficulty.normal).toEqual({
      wins: 1,
      losses: 0,
      draws: 0,
      games: 1,
      streak: 1,
      bestStreak: 1,
    });
    expect(afterWin.byDifficulty.easy).toEqual(emptyRecord());

    const afterSecondWin = recordResult(afterWin, 'normal', 'win');
    expect(afterSecondWin.byDifficulty.normal).toMatchObject({
      wins: 2,
      games: 2,
      streak: 2,
      bestStreak: 2,
    });

    const afterLoss = recordResult(afterSecondWin, 'normal', 'loss');
    expect(afterLoss.byDifficulty.normal).toMatchObject({
      wins: 2,
      losses: 1,
      games: 3,
      streak: 0,
      bestStreak: 2,
    });

    const afterDraw = recordResult(afterLoss, 'normal', 'draw');
    expect(afterDraw.byDifficulty.normal).toMatchObject({
      wins: 2,
      losses: 1,
      draws: 1,
      games: 4,
      streak: 0,
      bestStreak: 2,
    });

    const afterStreak = recordResult(afterDraw, 'normal', 'win');
    expect(afterStreak.byDifficulty.normal).toMatchObject({
      wins: 3,
      streak: 1,
      bestStreak: 2,
    });
  });

  it('breaks a streak on a draw and isolates difficulties', () => {
    let stats: DominoesStats = defaultStats();
    stats = recordResult(stats, 'hard', 'win');
    stats = recordResult(stats, 'hard', 'win');
    stats = recordResult(stats, 'hard', 'draw');
    expect(stats.byDifficulty.hard).toMatchObject({
      wins: 2,
      draws: 1,
      streak: 0,
      bestStreak: 2,
      games: 3,
    });
    stats = recordResult(stats, 'easy', 'loss');
    expect(stats.byDifficulty.easy).toMatchObject({
      wins: 0,
      losses: 1,
      draws: 0,
      streak: 0,
      bestStreak: 0,
      games: 1,
    });
    expect(stats.byDifficulty.hard.wins).toBe(2);
    expect(totalGames(stats)).toBe(4);
  });

  it('classifies finished states for the human side', () => {
    const base = setupGame({
      playerHand: [tile(6, 2)],
      aiHand: [tile(0, 0), tile(1, 1)],
      chain,
    });
    expect(classifyResult(base)).toBeNull();
    const playerWin = applyPlay(base, 'player', { tileId: '2-6', side: 'right' });
    expect(playerWin.ok).toBe(true);
    if (playerWin.ok) {
      expect(classifyResult(playerWin.state)).toBe('win');
      expect(classifyResult(playerWin.state, 'ai')).toBe('loss');
    }
    const blocked = setupGame({
      playerHand: [tile(1, 1), tile(0, 0)],
      aiHand: [tile(0, 2)],
      chain: [{ tile: tile(4, 6), left: 4, right: 6, side: 'start', by: 'player' }],
    });
    const drawState = {
      ...blocked,
      status: 'finished' as const,
      winner: null,
      endReason: 'blocked' as const,
    };
    expect(classifyResult(drawState)).toBe('draw');
    const aiWin = {
      ...blocked,
      status: 'finished' as const,
      winner: 'ai' as const,
      endReason: 'blocked' as const,
    };
    expect(classifyResult(aiWin)).toBe('loss');
    expect(classifyResult(aiWin, 'ai')).toBe('win');
  });
});
