import { describe, expect, it } from 'vitest';
import {
  BEST_KEY,
  EMPTY_BEST,
  MAX_BEST_DISTANCE,
  MAX_BEST_SCORE,
  isNewRecord,
  mergeBest,
  sanitizeBest,
} from './stats';

describe('lane racer records', () => {
  it('uses a namespaced storage key', () => {
    expect(BEST_KEY).toBe('best');
  });

  it('sanitizes corrupt records into safe integers', () => {
    expect(sanitizeBest({ score: 1200, distance: 880, runs: 4 })).toEqual({
      score: 1200,
      distance: 880,
      runs: 4,
    });
    expect(sanitizeBest({ score: '300', distance: 42.9 })).toEqual({
      score: 300,
      distance: 42,
      runs: 0,
    });
    expect(
      sanitizeBest({ score: -5, distance: Number.NaN, runs: Number.POSITIVE_INFINITY }),
    ).toEqual(EMPTY_BEST);
    expect(sanitizeBest(null)).toEqual(EMPTY_BEST);
    expect(sanitizeBest('broken')).toEqual(EMPTY_BEST);
    expect(sanitizeBest([1, 2])).toEqual(EMPTY_BEST);
    expect(sanitizeBest({ score: MAX_BEST_SCORE * 4, distance: MAX_BEST_DISTANCE * 4 })).toEqual({
      score: MAX_BEST_SCORE,
      distance: MAX_BEST_DISTANCE,
      runs: 0,
    });
  });

  it('detects a new record on score or distance', () => {
    const best = { score: 1000, distance: 900, runs: 3 };
    expect(isNewRecord(1001, 900, best)).toBe(true);
    expect(isNewRecord(1000, 901, best)).toBe(true);
    expect(isNewRecord(1000, 900, best)).toBe(false);
    expect(isNewRecord(0, 0, best)).toBe(false);
    expect(isNewRecord(Number.NaN, 100, best)).toBe(false);
  });

  it('merges a run into the record and counts it', () => {
    const best = { score: 1000, distance: 900, runs: 3 };
    expect(mergeBest(best, { score: 1200, distance: 800 })).toEqual({
      score: 1200,
      distance: 900,
      runs: 4,
    });
    expect(mergeBest(best, { score: 200, distance: 100 })).toEqual({
      score: 1000,
      distance: 900,
      runs: 4,
    });
    expect(mergeBest(EMPTY_BEST, { score: 10.9, distance: 9.9 })).toEqual({
      score: 10,
      distance: 9,
      runs: 1,
    });
  });
});
