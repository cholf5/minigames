import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STATS,
  recordShootout,
  sanitizeStats,
  type FinishedShootout,
  type PenaltyKickStats,
} from './stats';

function finished(overrides: Partial<FinishedShootout> = {}): FinishedShootout {
  return {
    result: 'win',
    playerScore: 3,
    aiScore: 1,
    shots: 5,
    saves: 2,
    faced: 5,
    suddenDeath: false,
    ...overrides,
  };
}

describe('sanitizeStats', () => {
  it('returns fresh defaults for missing or invalid data', () => {
    expect(sanitizeStats(null)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats(undefined)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats('nope')).toEqual(DEFAULT_STATS);
    expect(sanitizeStats(42)).toEqual(DEFAULT_STATS);
    const defaults = sanitizeStats(null);
    expect(defaults).not.toBe(DEFAULT_STATS);
  });

  it('coerces stored values into non-negative integers', () => {
    const stats = sanitizeStats({
      gamesPlayed: 3.7,
      wins: -2,
      losses: '8',
      goalsFor: 12.9,
      goalsAgainst: Number.NaN,
      shots: Infinity,
      saves: 4,
      faced: 5,
      currentStreak: 2.2,
      bestStreak: 1.1,
      bestMargin: 9.9,
      suddenDeathGames: 1,
    });
    expect(stats.gamesPlayed).toBe(3);
    expect(stats.wins).toBe(0);
    expect(stats.losses).toBe(0);
    expect(stats.goalsFor).toBe(12);
    expect(stats.goalsAgainst).toBe(0);
    expect(stats.shots).toBe(0);
    expect(stats.saves).toBe(4);
    expect(stats.faced).toBe(5);
    expect(stats.currentStreak).toBe(2);
    expect(stats.bestStreak).toBe(2);
    expect(stats.bestMargin).toBe(9);
    expect(stats.suddenDeathGames).toBe(1);
  });

  it('keeps the best streak at least as high as the current streak', () => {
    expect(sanitizeStats({ currentStreak: 4, bestStreak: 1 }).bestStreak).toBe(4);
    expect(sanitizeStats({ currentStreak: 1, bestStreak: 9 }).bestStreak).toBe(9);
  });

  it('caps absurd values', () => {
    const stats = sanitizeStats({
      gamesPlayed: 1e12,
      wins: 1e12,
      bestMargin: 1e9,
    });
    expect(stats.gamesPlayed).toBe(1_000_000);
    expect(stats.wins).toBe(1_000_000);
    expect(stats.bestMargin).toBe(99);
  });
});

describe('recordShootout', () => {
  it('records a win and extends the streak', () => {
    const previous: PenaltyKickStats = {
      ...DEFAULT_STATS,
      gamesPlayed: 2,
      wins: 1,
      losses: 1,
      currentStreak: 1,
      bestStreak: 1,
    };
    const next = recordShootout(previous, finished({ result: 'win', playerScore: 4, aiScore: 2 }));
    expect(next).toMatchObject({
      gamesPlayed: 3,
      wins: 2,
      losses: 1,
      goalsFor: 4,
      goalsAgainst: 2,
      shots: 5,
      saves: 2,
      faced: 5,
      currentStreak: 2,
      bestStreak: 2,
      bestMargin: 2,
    });
    // The input is untouched.
    expect(previous.gamesPlayed).toBe(2);
    expect(previous.goalsFor).toBe(0);
    expect(previous.currentStreak).toBe(1);
  });

  it('resets the streak on a loss but remembers the best', () => {
    const previous: PenaltyKickStats = {
      ...DEFAULT_STATS,
      gamesPlayed: 5,
      wins: 4,
      losses: 1,
      currentStreak: 3,
      bestStreak: 3,
      bestMargin: 3,
    };
    const next = recordShootout(previous, finished({ result: 'lose', playerScore: 1, aiScore: 3 }));
    expect(next.currentStreak).toBe(0);
    expect(next.bestStreak).toBe(3);
    expect(next.wins).toBe(4);
    expect(next.losses).toBe(2);
    expect(next.goalsFor).toBe(1);
    expect(next.goalsAgainst).toBe(3);
    // Losing never improves the margin record.
    expect(next.bestMargin).toBe(3);
  });

  it('only raises the best margin on bigger wins', () => {
    const previous: PenaltyKickStats = {
      ...DEFAULT_STATS,
      bestMargin: 3,
      bestStreak: 1,
    };
    const smaller = recordShootout(previous, finished({ playerScore: 2, aiScore: 1 }));
    expect(smaller.bestMargin).toBe(3);
    const bigger = recordShootout(
      smaller,
      finished({ playerScore: 5, aiScore: 0, suddenDeath: true }),
    );
    expect(bigger.bestMargin).toBe(5);
    expect(bigger.suddenDeathGames).toBe(1);
    expect(bigger.currentStreak).toBe(2);
    expect(bigger.bestStreak).toBe(2);
  });

  it('accumulates career counters across many shootouts', () => {
    let stats: PenaltyKickStats = { ...DEFAULT_STATS };
    for (let index = 0; index < 3; index += 1) {
      stats = recordShootout(stats, finished({ result: 'win' }));
    }
    stats = recordShootout(stats, finished({ result: 'lose', playerScore: 0, aiScore: 2 }));
    expect(stats.gamesPlayed).toBe(4);
    expect(stats.wins).toBe(3);
    expect(stats.losses).toBe(1);
    expect(stats.goalsFor).toBe(9);
    expect(stats.goalsAgainst).toBe(5);
    expect(stats.shots).toBe(20);
    expect(stats.faced).toBe(20);
    expect(stats.saves).toBe(8);
    expect(stats.currentStreak).toBe(0);
    expect(stats.bestStreak).toBe(3);
  });

  it('sanitizes hostile counters inside a finished shootout', () => {
    const next = recordShootout(
      { ...DEFAULT_STATS },
      finished({
        playerScore: -2,
        aiScore: Number.NaN,
        shots: -1,
        saves: 1.9,
        faced: Infinity,
      }),
    );
    expect(next.goalsFor).toBe(0);
    expect(next.goalsAgainst).toBe(0);
    expect(next.shots).toBe(0);
    expect(next.saves).toBe(1);
    expect(next.faced).toBe(0);
    expect(next.gamesPlayed).toBe(1);
  });
});
