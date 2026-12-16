import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STATS,
  recordGame,
  sanitizeBest,
  sanitizeStats,
  type BasketballStats,
} from './stats';

describe('basketball persistence helpers', () => {
  it('sanitizes a stored best score', () => {
    expect(sanitizeBest(42)).toBe(42);
    expect(sanitizeBest(42.9)).toBe(42);
    expect(sanitizeBest(-5)).toBe(0);
    expect(sanitizeBest(Number.NaN)).toBe(0);
    expect(sanitizeBest(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeBest('99')).toBe(0);
    expect(sanitizeBest(null)).toBe(0);
    expect(sanitizeBest(9_999_999)).toBe(999_999);
  });

  it('sanitizes corrupt stats records', () => {
    expect(sanitizeStats(null)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats('nope')).toEqual(DEFAULT_STATS);
    expect(sanitizeStats({})).toEqual(DEFAULT_STATS);
    expect(
      sanitizeStats({
        gamesPlayed: -3,
        totalMakes: 4.9,
        totalShots: Number.NaN,
        bestCombo: 7.2,
      }),
    ).toEqual({ gamesPlayed: 0, totalMakes: 4, totalShots: 0, bestCombo: 7 });
    expect(
      sanitizeStats({
        gamesPlayed: 1e12,
        totalMakes: 1e12,
        totalShots: 1e12,
        bestCombo: 1e12,
      }),
    ).toEqual({
      gamesPlayed: 1_000_000,
      totalMakes: 1_000_000,
      totalShots: 1_000_000,
      bestCombo: 1_000_000,
    });
    expect(sanitizeStats({ gamesPlayed: '3', totalMakes: [], bestCombo: null })).toEqual({
      gamesPlayed: 0,
      totalMakes: 0,
      totalShots: 0,
      bestCombo: 0,
    });
  });

  it('adds a finished round without mutating the input', () => {
    const stats: BasketballStats = {
      gamesPlayed: 2,
      totalMakes: 9,
      totalShots: 20,
      bestCombo: 3,
    };
    const next = recordGame(stats, { score: 18, made: 5, taken: 8, bestCombo: 4 });
    expect(next).toEqual({
      gamesPlayed: 3,
      totalMakes: 14,
      totalShots: 28,
      bestCombo: 4,
    });
    expect(stats).toEqual({ gamesPlayed: 2, totalMakes: 9, totalShots: 20, bestCombo: 3 });
  });

  it('keeps the best combo and ignores a weaker round', () => {
    const stats = sanitizeStats({ gamesPlayed: 1, totalMakes: 4, totalShots: 6, bestCombo: 5 });
    const next = recordGame(stats, { score: 2, made: 1, taken: 5, bestCombo: 1 });
    expect(next.bestCombo).toBe(5);
    expect(next.gamesPlayed).toBe(2);
    expect(next.totalMakes).toBe(5);
    expect(next.totalShots).toBe(11);
  });
});
