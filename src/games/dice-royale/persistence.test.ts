import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  recordCompletedGame,
  sanitizeSettings,
  sanitizeStats,
  type DiceRoyaleStats,
} from './persistence';

describe('sanitizeStats', () => {
  it('returns defaults for missing or malformed values', () => {
    for (const bad of [null, undefined, 'oops', 42, true, [], [1, 2, 3]]) {
      expect(sanitizeStats(bad)).toEqual(DEFAULT_STATS);
    }
    expect(DEFAULT_STATS).toEqual({ highScore: 0, bestRating: null, gamesPlayed: 0 });
  });

  it('keeps valid stored values', () => {
    const valid: DiceRoyaleStats = { highScore: 318, bestRating: 'king', gamesPlayed: 12 };
    expect(sanitizeStats(valid)).toEqual(valid);
    expect(sanitizeStats({ ...valid, highScore: 318.9, gamesPlayed: 12.7 })).toEqual({
      highScore: 318,
      bestRating: 'king',
      gamesPlayed: 12,
    });
  });

  it('cleans invalid fields individually without discarding the rest', () => {
    expect(sanitizeStats({ highScore: -50, bestRating: 'king', gamesPlayed: 3 })).toEqual({
      highScore: 0,
      bestRating: 'king',
      gamesPlayed: 3,
    });
    expect(sanitizeStats({ highScore: Number.NaN, bestRating: 'adept', gamesPlayed: 3 })).toEqual({
      highScore: 0,
      bestRating: 'adept',
      gamesPlayed: 3,
    });
    expect(
      sanitizeStats({ highScore: Number.POSITIVE_INFINITY, bestRating: 'adept', gamesPlayed: 3 }),
    ).toEqual({ highScore: 0, bestRating: 'adept', gamesPlayed: 3 });
    expect(sanitizeStats({ highScore: '250', bestRating: 'adept', gamesPlayed: '3' })).toEqual({
      highScore: 0,
      bestRating: 'adept',
      gamesPlayed: 0,
    });
    expect(sanitizeStats({ highScore: 120, bestRating: 'legend', gamesPlayed: 2 })).toEqual({
      highScore: 120,
      bestRating: null,
      gamesPlayed: 2,
    });
    expect(sanitizeStats({ highScore: 120, bestRating: 7, gamesPlayed: 2 })).toEqual({
      highScore: 120,
      bestRating: null,
      gamesPlayed: 2,
    });
  });

  it('clamps absurd stored counts', () => {
    const huge = sanitizeStats({
      highScore: 1e12,
      bestRating: 'master',
      gamesPlayed: Number.MAX_SAFE_INTEGER,
    });
    expect(huge.highScore).toBe(10_000);
    expect(huge.gamesPlayed).toBe(1_000_000);
    expect(huge.bestRating).toBe('master');
  });
});

describe('sanitizeSettings', () => {
  it('returns defaults for malformed values', () => {
    for (const bad of [null, undefined, 'x', 0, [], true]) {
      expect(sanitizeSettings(bad)).toEqual(DEFAULT_SETTINGS);
    }
    expect(DEFAULT_SETTINGS).toEqual({ suggestBest: true });
  });

  it('keeps valid booleans and replaces invalid ones with the default', () => {
    expect(sanitizeSettings({ suggestBest: false })).toEqual({ suggestBest: false });
    expect(sanitizeSettings({ suggestBest: true })).toEqual({ suggestBest: true });
    expect(sanitizeSettings({ suggestBest: 'no' })).toEqual({ suggestBest: true });
    expect(sanitizeSettings({ suggestBest: 0 })).toEqual({ suggestBest: true });
    expect(sanitizeSettings({})).toEqual({ suggestBest: true });
  });
});

describe('recordCompletedGame', () => {
  it('records the first completed game', () => {
    const next = recordCompletedGame(DEFAULT_STATS, 186, 'adept');
    expect(next).toEqual({ highScore: 186, bestRating: 'adept', gamesPlayed: 1 });
    expect(DEFAULT_STATS).toEqual({ highScore: 0, bestRating: null, gamesPlayed: 0 });
  });

  it('keeps the high score and best rating when a later game is worse', () => {
    const current: DiceRoyaleStats = { highScore: 301, bestRating: 'king', gamesPlayed: 4 };
    const next = recordCompletedGame(current, 140, 'novice');
    expect(next).toEqual({ highScore: 301, bestRating: 'king', gamesPlayed: 5 });
    expect(current.gamesPlayed).toBe(4);
  });

  it('updates the high score and rating when a later game is better', () => {
    const current: DiceRoyaleStats = { highScore: 120, bestRating: 'novice', gamesPlayed: 1 };
    const next = recordCompletedGame(current, 245, 'master');
    expect(next).toEqual({ highScore: 245, bestRating: 'master', gamesPlayed: 2 });
  });

  it('does not replace the high score on a tie but still counts the game', () => {
    const current: DiceRoyaleStats = { highScore: 200, bestRating: 'adept', gamesPlayed: 2 };
    expect(recordCompletedGame(current, 200, 'adept')).toEqual({
      highScore: 200,
      bestRating: 'adept',
      gamesPlayed: 3,
    });
  });

  it('handles zero and invalid scores/ratings safely', () => {
    expect(recordCompletedGame(DEFAULT_STATS, 0, 'novice')).toEqual({
      highScore: 0,
      bestRating: 'novice',
      gamesPlayed: 1,
    });
    expect(recordCompletedGame(DEFAULT_STATS, Number.NaN, 'bogus' as never)).toEqual({
      highScore: 0,
      bestRating: null,
      gamesPlayed: 1,
    });
    expect(recordCompletedGame(DEFAULT_STATS, -20, 'novice')).toEqual({
      highScore: 0,
      bestRating: 'novice',
      gamesPlayed: 1,
    });
    expect(recordCompletedGame(DEFAULT_STATS, 150.9, 'adept')).toEqual({
      highScore: 150,
      bestRating: 'adept',
      gamesPlayed: 1,
    });
  });

  it('sanitizes dirty input stats before updating', () => {
    const dirty = {
      highScore: -5,
      bestRating: 'king',
      gamesPlayed: 'x',
    } as unknown as DiceRoyaleStats;
    expect(recordCompletedGame(dirty, 180, 'adept')).toEqual({
      highScore: 180,
      bestRating: 'king',
      gamesPlayed: 1,
    });
  });

  it('improves the best rating even if the score is lower than the stored high score', () => {
    const current: DiceRoyaleStats = { highScore: 500, bestRating: 'novice', gamesPlayed: 1 };
    expect(recordCompletedGame(current, 220, 'master')).toEqual({
      highScore: 500,
      bestRating: 'master',
      gamesPlayed: 2,
    });
  });
});
