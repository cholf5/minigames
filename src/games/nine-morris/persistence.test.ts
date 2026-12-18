import { describe, expect, it } from 'vitest';
import { BLACK_PLAYER, WHITE_PLAYER } from './engine';
import {
  DEFAULT_SETTINGS,
  DIFFICULTY_IDS,
  classifyHumanResult,
  createDefaultStats,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
} from './persistence';

describe('stats', () => {
  it('starts from zeroed defaults', () => {
    const defaults = createDefaultStats();
    expect(defaults).toEqual({
      byDifficulty: {
        easy: { wins: 0, losses: 0, draws: 0 },
        normal: { wins: 0, losses: 0, draws: 0 },
        hard: { wins: 0, losses: 0, draws: 0 },
      },
      gamesPlayed: 0,
      currentStreak: 0,
      bestStreak: 0,
    });
    expect(sanitizeStats(null)).toEqual(defaults);
    expect(sanitizeStats('nope')).toEqual(defaults);
    expect(sanitizeStats([])).toEqual(defaults);
    expect(sanitizeStats({ byDifficulty: 'bad' })).toEqual(defaults);
    expect(DIFFICULTY_IDS).toEqual(['easy', 'normal', 'hard']);
  });

  it('cleans corrupt counters and backfills missing fields', () => {
    const cleaned = sanitizeStats({
      byDifficulty: {
        easy: { wins: 3.9, losses: -2, draws: Number.NaN },
        normal: { wins: '7', losses: Infinity, draws: 2 },
        hard: null,
      },
      gamesPlayed: 1,
      currentStreak: 4,
      bestStreak: 1,
      extra: true,
    });
    expect(cleaned).toEqual({
      byDifficulty: {
        easy: { wins: 3, losses: 0, draws: 0 },
        normal: { wins: 0, losses: 0, draws: 2 },
        hard: { wins: 0, losses: 0, draws: 0 },
      },
      gamesPlayed: 5,
      currentStreak: 4,
      bestStreak: 4,
    });
  });

  it('records results per difficulty without mutating the input', () => {
    const stats = createDefaultStats();
    const afterWin = recordResult(stats, 'easy', 'win');
    expect(stats).toEqual(createDefaultStats());
    expect(afterWin.byDifficulty.easy).toEqual({ wins: 1, losses: 0, draws: 0 });
    expect(afterWin.byDifficulty.normal).toEqual({ wins: 0, losses: 0, draws: 0 });
    expect(afterWin.gamesPlayed).toBe(1);
    expect(afterWin.currentStreak).toBe(1);
    expect(afterWin.bestStreak).toBe(1);

    const afterLoss = recordResult(afterWin, 'hard', 'loss');
    expect(afterLoss.byDifficulty.hard).toEqual({ wins: 0, losses: 1, draws: 0 });
    expect(afterLoss.byDifficulty.easy.wins).toBe(1);
    expect(afterLoss.currentStreak).toBe(0);
    expect(afterLoss.bestStreak).toBe(1);
    expect(afterLoss.gamesPlayed).toBe(2);

    const afterDraw = recordResult(afterLoss, 'normal', 'draw');
    expect(afterDraw.byDifficulty.normal).toEqual({ wins: 0, losses: 0, draws: 1 });
    expect(afterDraw.currentStreak).toBe(0);
    expect(afterDraw.gamesPlayed).toBe(3);
  });

  it('tracks current and best streaks across difficulties', () => {
    let stats = createDefaultStats();
    stats = recordResult(stats, 'easy', 'win');
    stats = recordResult(stats, 'normal', 'win');
    stats = recordResult(stats, 'hard', 'win');
    expect(stats.currentStreak).toBe(3);
    expect(stats.bestStreak).toBe(3);
    stats = recordResult(stats, 'hard', 'draw');
    expect(stats.currentStreak).toBe(0);
    expect(stats.bestStreak).toBe(3);
    stats = recordResult(stats, 'easy', 'win');
    expect(stats.currentStreak).toBe(1);
    expect(stats.bestStreak).toBe(3);
    expect(stats.gamesPlayed).toBe(5);
  });

  it('classifies human-vs-AI results', () => {
    expect(classifyHumanResult('playing', null, BLACK_PLAYER)).toBeNull();
    expect(classifyHumanResult('won', BLACK_PLAYER, BLACK_PLAYER)).toBe('win');
    expect(classifyHumanResult('won', WHITE_PLAYER, BLACK_PLAYER)).toBe('loss');
    expect(classifyHumanResult('draw', null, BLACK_PLAYER)).toBe('draw');
    expect(classifyHumanResult('won', WHITE_PLAYER, WHITE_PLAYER)).toBe('win');
  });
});

describe('settings', () => {
  it('defaults to the normal difficulty', () => {
    expect(DEFAULT_SETTINGS).toEqual({ difficulty: 'normal' });
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('hard')).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values and repairs corrupt ones', () => {
    expect(sanitizeSettings({ difficulty: 'easy' })).toEqual({ difficulty: 'easy' });
    expect(sanitizeSettings({ difficulty: 'hard', extra: 1 })).toEqual({ difficulty: 'hard' });
    expect(sanitizeSettings({ difficulty: 'insane' })).toEqual({ difficulty: 'normal' });
    expect(sanitizeSettings({ difficulty: 3 })).toEqual({ difficulty: 'normal' });
    expect(sanitizeSettings([])).toEqual({ difficulty: 'normal' });
  });
});
