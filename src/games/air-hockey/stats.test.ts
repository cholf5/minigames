import { describe, expect, it } from 'vitest';
import { DEFAULT_STATS, recordMatchResult, sanitizeStats } from './stats';

describe('air-hockey stats', () => {
  it('sanitises missing, corrupt and out-of-range records', () => {
    expect(sanitizeStats(null)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats('nope')).toEqual(DEFAULT_STATS);
    expect(
      sanitizeStats({ wins: -3, losses: 'x', streak: 2.7, bestStreak: Number.POSITIVE_INFINITY }),
    ).toEqual({ wins: 0, losses: 0, streak: 2, bestStreak: 2 });
    expect(sanitizeStats({ wins: 9, losses: 4, streak: 1, bestStreak: 6 })).toEqual({
      wins: 9,
      losses: 4,
      streak: 1,
      bestStreak: 6,
    });
  });

  it('keeps bestStreak at least as large as the current streak', () => {
    expect(sanitizeStats({ wins: 5, losses: 1, streak: 3, bestStreak: 1 }).bestStreak).toBe(3);
  });

  it('records wins, extending and tracking the streak', () => {
    let stats = { ...DEFAULT_STATS };
    stats = recordMatchResult(stats, 'player');
    expect(stats).toEqual({ wins: 1, losses: 0, streak: 1, bestStreak: 1 });
    stats = recordMatchResult(stats, 'player');
    stats = recordMatchResult(stats, 'player');
    expect(stats).toEqual({ wins: 3, losses: 0, streak: 3, bestStreak: 3 });
  });

  it('resets the streak on a loss but remembers the best one', () => {
    let stats = { wins: 3, losses: 0, streak: 3, bestStreak: 3 };
    stats = recordMatchResult(stats, 'ai');
    expect(stats).toEqual({ wins: 3, losses: 1, streak: 0, bestStreak: 3 });
    stats = recordMatchResult(stats, 'player');
    expect(stats).toEqual({ wins: 4, losses: 1, streak: 1, bestStreak: 3 });
  });

  it('does not mutate the input record', () => {
    const original = { ...DEFAULT_STATS };
    recordMatchResult(original, 'player');
    expect(original).toEqual(DEFAULT_STATS);
  });
});
