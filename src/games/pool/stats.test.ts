import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STATS,
  MAX_STROKES,
  isNewBest,
  recordGame,
  sanitizeBest,
  sanitizeStats,
} from './stats';

describe('best stroke count', () => {
  it('coerces untrusted values', () => {
    expect(sanitizeBest(12)).toBe(12);
    expect(sanitizeBest(12.9)).toBe(12);
    expect(sanitizeBest('8')).toBe(0);
    expect(sanitizeBest(-4)).toBe(0);
    expect(sanitizeBest(Number.NaN)).toBe(0);
    expect(sanitizeBest(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeBest(MAX_STROKES + 10)).toBe(MAX_STROKES);
  });

  it('detects a first or improved record', () => {
    expect(isNewBest(0, 7)).toBe(true);
    expect(isNewBest(9, 8)).toBe(true);
    expect(isNewBest(8, 8)).toBe(false);
    expect(isNewBest(8, 9)).toBe(false);
    expect(isNewBest(8, 0)).toBe(false);
    expect(isNewBest(8, Number.NaN)).toBe(false);
  });
});

describe('career stats', () => {
  it('backfills defaults from bad data', () => {
    expect(sanitizeStats(null)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats('nope')).toEqual(DEFAULT_STATS);
    expect(sanitizeStats({ gamesPlayed: 3.8, fouls: -2 })).toEqual({
      gamesPlayed: 3,
      fouls: 0,
    });
    expect(sanitizeStats({ gamesPlayed: Number.NaN, fouls: '2' })).toEqual(DEFAULT_STATS);
  });

  it('records a cleared table', () => {
    const next = recordGame({ gamesPlayed: 2, fouls: 5 }, 3);
    expect(next).toEqual({ gamesPlayed: 3, fouls: 8 });
  });
});
