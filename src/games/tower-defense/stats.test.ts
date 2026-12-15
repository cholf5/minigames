import { describe, expect, it } from 'vitest';
import { DEFAULT_STATS, recordResult, sanitizeStats } from './stats';

describe('tower defense stats', () => {
  it('sanitises corrupt stored values', () => {
    expect(sanitizeStats(null)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats('oops')).toEqual(DEFAULT_STATS);
    expect(sanitizeStats({ games: -3, wins: 4, bestWave: 99, bestScore: Number.NaN })).toEqual({
      games: 4,
      wins: 4,
      bestWave: 10,
      bestScore: 0,
    });
    expect(sanitizeStats({ games: 2.8, wins: 'x', bestWave: 3.2, bestScore: 1200.9 })).toEqual({
      games: 2,
      wins: 0,
      bestWave: 3,
      bestScore: 1200,
    });
  });

  it('records a loss without counting a win', () => {
    const result = recordResult(DEFAULT_STATS, { wave: 3, score: 900, won: false });
    expect(result.stats).toEqual({ games: 1, wins: 0, bestWave: 3, bestScore: 900 });
    expect(result.newBestWave).toBe(true);
    expect(result.newBestScore).toBe(true);
    expect(result.firstWin).toBe(false);
  });

  it('tracks wins, best wave and best score', () => {
    const first = recordResult(DEFAULT_STATS, { wave: 10, score: 5000, won: true });
    expect(first.stats).toEqual({ games: 1, wins: 1, bestWave: 10, bestScore: 5000 });
    expect(first.firstWin).toBe(true);
    const second = recordResult(first.stats, { wave: 6, score: 3000, won: false });
    expect(second.stats).toEqual({ games: 2, wins: 1, bestWave: 10, bestScore: 5000 });
    expect(second.newBestWave).toBe(false);
    expect(second.newBestScore).toBe(false);
    expect(second.firstWin).toBe(false);
    const third = recordResult(second.stats, { wave: 9, score: 6000, won: true });
    expect(third.stats).toEqual({ games: 3, wins: 2, bestWave: 10, bestScore: 6000 });
    expect(third.newBestScore).toBe(true);
  });
});
