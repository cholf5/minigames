import { describe, expect, it } from 'vitest';
import { HIGH_SCORE_KEY, MAX_HIGH_SCORE, isNewRecord, sanitizeHighScore } from './stats';

describe('neon-dodge storage helpers', () => {
  it('uses a namespaced high-score key', () => {
    expect(HIGH_SCORE_KEY).toBe('high-score');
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
    expect(sanitizeHighScore(MAX_HIGH_SCORE * 100)).toBe(MAX_HIGH_SCORE);
  });

  it('only treats a positive score above the stored best as a new record', () => {
    expect(isNewRecord(120, 100)).toBe(true);
    expect(isNewRecord(100, 100)).toBe(false);
    expect(isNewRecord(90, 100)).toBe(false);
    expect(isNewRecord(0, 0)).toBe(false);
    expect(isNewRecord(Number.NaN, 0)).toBe(false);
  });
});
