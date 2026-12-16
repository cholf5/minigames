import { describe, expect, it } from 'vitest';
import { MAX_BEST_SCORE, isNewRecord, sanitizeBestScore } from './stats';

describe('snake arena records', () => {
  it('sanitizes untrusted stored scores', () => {
    expect(sanitizeBestScore(120)).toBe(120);
    expect(sanitizeBestScore('88')).toBe(88);
    expect(sanitizeBestScore(42.9)).toBe(42);
    expect(sanitizeBestScore(-10)).toBe(0);
    expect(sanitizeBestScore(Number.NaN)).toBe(0);
    expect(sanitizeBestScore(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeBestScore('   ')).toBe(0);
    expect(sanitizeBestScore(null)).toBe(0);
    expect(sanitizeBestScore({ score: 5 })).toBe(0);
    expect(sanitizeBestScore(MAX_BEST_SCORE + 100)).toBe(MAX_BEST_SCORE);
  });

  it('only reports a new record for a better, non-zero score', () => {
    expect(isNewRecord(50, 40)).toBe(true);
    expect(isNewRecord(40, 40)).toBe(false);
    expect(isNewRecord(0, 0)).toBe(false);
    expect(isNewRecord(30, 40)).toBe(false);
    expect(isNewRecord(Number.NaN, 10)).toBe(false);
    expect(isNewRecord(10, Number.NaN)).toBe(false);
  });
});
