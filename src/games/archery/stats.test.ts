import { describe, expect, it } from 'vitest';
import type { RunSummary } from './engine';
import {
  DEFAULT_CAREER,
  recordGame,
  sanitizeBest,
  sanitizeCareer,
  type ArcheryCareer,
} from './stats';

function summary(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    totalScore: 63,
    arrows: 10,
    thrown: 10,
    hits: 8,
    bullseyes: 2,
    bestArrow: 10,
    accuracy: 0.8,
    ...overrides,
  };
}

describe('sanitizeBest', () => {
  it('accepts whole numbers and rejects junk', () => {
    expect(sanitizeBest(87)).toBe(87);
    expect(sanitizeBest(87.9)).toBe(87);
    expect(sanitizeBest(-4)).toBe(0);
    expect(sanitizeBest(Number.NaN)).toBe(0);
    expect(sanitizeBest(Number.POSITIVE_INFINITY)).toBe(0);
    expect(sanitizeBest('42')).toBe(0);
    expect(sanitizeBest(null)).toBe(0);
    expect(sanitizeBest(1e9)).toBeLessThanOrEqual(9_999);
  });
});

describe('sanitizeCareer', () => {
  it('falls back to an empty record for corrupt data', () => {
    expect(sanitizeCareer(null)).toEqual(DEFAULT_CAREER);
    expect(sanitizeCareer('broken')).toEqual(DEFAULT_CAREER);
    expect(sanitizeCareer([])).toEqual(DEFAULT_CAREER);
  });

  it('coerces every field and clamps the best arrow', () => {
    expect(
      sanitizeCareer({
        gamesPlayed: 3.8,
        totalHits: -2,
        bullseyes: 4,
        bestArrow: 99,
      }),
    ).toEqual({ gamesPlayed: 3, totalHits: 0, bullseyes: 4, bestArrow: 10 });
    expect(
      sanitizeCareer({
        gamesPlayed: Number.NaN,
        totalHits: Number.POSITIVE_INFINITY,
        bullseyes: 'x',
        bestArrow: null,
      }),
    ).toEqual(DEFAULT_CAREER);
  });
});

describe('recordGame', () => {
  it('adds a finished run without mutating the input', () => {
    const career: ArcheryCareer = { gamesPlayed: 2, totalHits: 12, bullseyes: 1, bestArrow: 9 };
    const next = recordGame(career, summary({ hits: 8, bullseyes: 3, bestArrow: 10 }));
    expect(next).toEqual({ gamesPlayed: 3, totalHits: 20, bullseyes: 4, bestArrow: 10 });
    expect(career).toEqual({ gamesPlayed: 2, totalHits: 12, bullseyes: 1, bestArrow: 9 });
  });

  it('keeps the previous best arrow and ignores malformed summary values', () => {
    const career: ArcheryCareer = { gamesPlayed: 1, totalHits: 5, bullseyes: 0, bestArrow: 10 };
    const next = recordGame(
      career,
      summary({ hits: Number.NaN, bullseyes: -3, bestArrow: Number.NaN }),
    );
    expect(next.gamesPlayed).toBe(2);
    expect(next.totalHits).toBe(5);
    expect(next.bullseyes).toBe(0);
    expect(next.bestArrow).toBe(10);
  });
});
