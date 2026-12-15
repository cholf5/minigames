import { describe, expect, it } from 'vitest';
import {
  EMPTY_STATS,
  HIGH_SCORE_KEY,
  MAX_HIGH_SCORE,
  STATS_KEY,
  isNewRecord,
  mergeRunStats,
  sanitizeHighScore,
  sanitizeStats,
} from './stats';

describe('endless runner storage helpers', () => {
  it('uses namespaced keys', () => {
    expect(HIGH_SCORE_KEY).toBe('high-score');
    expect(STATS_KEY).toBe('stats');
  });

  it('sanitizes corrupt high scores into safe integers', () => {
    expect(sanitizeHighScore(1234)).toBe(1234);
    expect(sanitizeHighScore(12.9)).toBe(12);
    expect(sanitizeHighScore('42')).toBe(42);
    expect(sanitizeHighScore(-10)).toBe(0);
    expect(sanitizeHighScore(Number.NaN)).toBe(0);
    expect(sanitizeHighScore(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeHighScore(null)).toBe(0);
    expect(sanitizeHighScore(undefined)).toBe(0);
    expect(sanitizeHighScore({})).toBe(0);
    expect(sanitizeHighScore('abc')).toBe(0);
    expect(sanitizeHighScore(MAX_HIGH_SCORE * 10)).toBe(MAX_HIGH_SCORE);
  });

  it('sanitizes stats and backfills missing fields', () => {
    expect(sanitizeStats(null)).toEqual(EMPTY_STATS);
    expect(sanitizeStats('broken')).toEqual(EMPTY_STATS);
    expect(sanitizeStats({ bestDistance: 120, runs: 3, totalCoins: 44 })).toEqual({
      bestDistance: 120,
      runs: 3,
      totalCoins: 44,
    });
    expect(sanitizeStats({ bestDistance: '90', runs: -2 })).toEqual({
      bestDistance: 90,
      runs: 0,
      totalCoins: 0,
    });
    expect(sanitizeStats({ bestDistance: Number.POSITIVE_INFINITY, runs: 2.8 })).toEqual({
      bestDistance: 0,
      runs: 2,
      totalCoins: 0,
    });
  });

  it('merges a finished run without mutating the previous stats', () => {
    const before = { bestDistance: 100, runs: 2, totalCoins: 7 };
    const after = mergeRunStats(before, { distance: 160, coins: 9 });
    expect(after).toEqual({ bestDistance: 160, runs: 3, totalCoins: 16 });
    expect(before).toEqual({ bestDistance: 100, runs: 2, totalCoins: 7 });

    const shorter = mergeRunStats(before, { distance: 40, coins: 1 });
    expect(shorter).toEqual({ bestDistance: 100, runs: 3, totalCoins: 8 });
  });

  it('only treats a positive score above the stored best as a new record', () => {
    expect(isNewRecord(120, 100)).toBe(true);
    expect(isNewRecord(100, 100)).toBe(false);
    expect(isNewRecord(90, 100)).toBe(false);
    expect(isNewRecord(0, 0)).toBe(false);
    expect(isNewRecord(Number.NaN, 0)).toBe(false);
  });
});
