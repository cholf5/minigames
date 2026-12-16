import { describe, expect, it } from 'vitest';
import { DEFAULT_STATS, MAX_STRIKES, recordGame, sanitizeBest, sanitizeStats } from './stats';
import type { GameSummary } from './engine';

function summary(overrides: Partial<GameSummary> = {}): GameSummary {
  return {
    totalScore: 120,
    strikes: 4,
    spares: 3,
    frames: [],
    ...overrides,
  };
}

describe('sanitizeBest', () => {
  it('accepts valid bowling totals only', () => {
    expect(sanitizeBest(0)).toBe(0);
    expect(sanitizeBest(187.9)).toBe(187);
    expect(sanitizeBest(999)).toBe(300);
    expect(sanitizeBest(-4)).toBe(0);
    expect(sanitizeBest('210')).toBe(0);
    expect(sanitizeBest(Number.NaN)).toBe(0);
    expect(sanitizeBest(null)).toBe(0);
  });
});

describe('sanitizeStats', () => {
  it('falls back to defaults for missing or corrupt data', () => {
    expect(sanitizeStats(null)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats('nope')).toEqual(DEFAULT_STATS);
    expect(sanitizeStats({ gamesPlayed: -2, strikes: Number.NaN, spares: 3.8 })).toEqual({
      gamesPlayed: 0,
      strikes: 0,
      spares: 3,
    });
  });

  it('caps career counters', () => {
    expect(sanitizeStats({ gamesPlayed: 99, strikes: 10_000, spares: 10_000 })).toEqual({
      gamesPlayed: 99,
      strikes: MAX_STRIKES,
      spares: MAX_STRIKES,
    });
  });
});

describe('recordGame', () => {
  it('accumulates games, strikes and spares', () => {
    const next = recordGame(DEFAULT_STATS, summary());
    expect(next).toEqual({ gamesPlayed: 1, strikes: 4, spares: 3 });
    expect(recordGame(next, summary({ strikes: 7, spares: 0 }))).toEqual({
      gamesPlayed: 2,
      strikes: 11,
      spares: 3,
    });
  });

  it('does not mutate the input record', () => {
    const stats = { gamesPlayed: 2, strikes: 5, spares: 5 };
    const next = recordGame(stats, summary());
    expect(stats).toEqual({ gamesPlayed: 2, strikes: 5, spares: 5 });
    expect(next).not.toBe(stats);
  });
});
