import { describe, expect, it } from 'vitest';
import { MAX_BEST_SCORE, isNewBest, sanitizeBestScore } from './score';

describe('Street Hopper best score', () => {
  it('sanitises stored values into a non-negative integer', () => {
    expect(sanitizeBestScore(0)).toBe(0);
    expect(sanitizeBestScore(1234)).toBe(1234);
    expect(sanitizeBestScore(1234.87)).toBe(1234);
    expect(sanitizeBestScore('4321')).toBe(4321);
    expect(sanitizeBestScore('  250 ')).toBe(250);
  });

  it('falls back to zero for corrupt or hostile values', () => {
    expect(sanitizeBestScore(null)).toBe(0);
    expect(sanitizeBestScore(undefined)).toBe(0);
    expect(sanitizeBestScore('')).toBe(0);
    expect(sanitizeBestScore('not a number')).toBe(0);
    expect(sanitizeBestScore(Number.NaN)).toBe(0);
    expect(sanitizeBestScore(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeBestScore(-50)).toBe(0);
    expect(sanitizeBestScore(true)).toBe(0);
    expect(sanitizeBestScore({ score: 99 })).toBe(0);
  });

  it('caps absurdly large values', () => {
    expect(sanitizeBestScore(Number.MAX_SAFE_INTEGER)).toBe(MAX_BEST_SCORE);
    expect(sanitizeBestScore('99999999999')).toBe(MAX_BEST_SCORE);
  });

  it('only reports a new best for a real, higher score', () => {
    expect(isNewBest(500, 400)).toBe(true);
    expect(isNewBest(400, 400)).toBe(false);
    expect(isNewBest(300, 400)).toBe(false);
    expect(isNewBest(0, 0)).toBe(false);
    expect(isNewBest(Number.NaN, 0)).toBe(false);
    expect(isNewBest(500, Number.NaN)).toBe(false);
  });
});
