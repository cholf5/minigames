import { describe, expect, it } from 'vitest';
import { BEST_KEY, MAX_BEST, isNewRecord, sanitizeBest } from './stats';

describe('best score persistence helpers', () => {
  it('uses a namespaced game key', () => {
    expect(BEST_KEY).toBe('best');
  });

  it('coerces corrupt storage values to a safe score', () => {
    expect(sanitizeBest(null)).toBe(0);
    expect(sanitizeBest(undefined)).toBe(0);
    expect(sanitizeBest('4200')).toBe(0);
    expect(sanitizeBest(Number.NaN)).toBe(0);
    expect(sanitizeBest(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeBest(-50)).toBe(0);
    expect(sanitizeBest(12.9)).toBe(12);
    expect(sanitizeBest(4200)).toBe(4200);
    expect(sanitizeBest(1e12)).toBe(MAX_BEST);
  });

  it('only flags genuinely better non-zero runs as records', () => {
    expect(isNewRecord(500, 400)).toBe(true);
    expect(isNewRecord(400, 400)).toBe(false);
    expect(isNewRecord(300, 400)).toBe(false);
    expect(isNewRecord(0, 0)).toBe(false);
    expect(isNewRecord(-10, 0)).toBe(false);
    expect(isNewRecord(Number.NaN, 0)).toBe(false);
    expect(isNewRecord(120.4, 120)).toBe(false);
    expect(isNewRecord(121.2, 120)).toBe(true);
  });
});
