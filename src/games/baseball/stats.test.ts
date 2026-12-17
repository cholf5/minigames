import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CAREER,
  recordRun,
  sanitizeBestScore,
  sanitizeCareer,
  sanitizeLongestHit,
} from './stats';

describe('baseball storage helpers', () => {
  it('sanitizes best scores', () => {
    expect(sanitizeBestScore(12)).toBe(12);
    expect(sanitizeBestScore(12.9)).toBe(12);
    expect(sanitizeBestScore(-4)).toBe(0);
    expect(sanitizeBestScore(Number.NaN)).toBe(0);
    expect(sanitizeBestScore('28')).toBe(0);
    expect(sanitizeBestScore(null)).toBe(0);
    expect(sanitizeBestScore(99_999)).toBe(9_999);
  });

  it('sanitizes the longest home run distance', () => {
    expect(sanitizeLongestHit(108.63)).toBe(108.6);
    expect(sanitizeLongestHit(-3)).toBe(0);
    expect(sanitizeLongestHit(Infinity)).toBe(0);
    expect(sanitizeLongestHit(900)).toBe(400);
  });

  it('falls back to an empty career for corrupt data', () => {
    expect(sanitizeCareer(null)).toEqual(DEFAULT_CAREER);
    expect(sanitizeCareer('broken')).toEqual(DEFAULT_CAREER);
    expect(sanitizeCareer({ gamesPlayed: -2, hits: 'x', longestHit: 42.34 })).toEqual({
      ...DEFAULT_CAREER,
      longestHit: 42.3,
    });
  });

  it('accumulates a finished run without mutating the input', () => {
    const career = { ...DEFAULT_CAREER, gamesPlayed: 2, hits: 5, homeRuns: 1, longestHit: 70 };
    const next = recordRun(career, {
      score: 20,
      pitches: 10,
      hits: 4,
      homeRuns: 2,
      outs: 1,
      strikeouts: 1,
      swings: 8,
      perfects: 3,
      longestHit: 112.4,
    });
    expect(next).toEqual({
      gamesPlayed: 3,
      hits: 9,
      homeRuns: 3,
      perfects: 3,
      longestHit: 112.4,
    });
    expect(career.gamesPlayed).toBe(2);
  });
});
