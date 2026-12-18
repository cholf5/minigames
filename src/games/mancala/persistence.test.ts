import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  DIFFICULTY_IDS,
  classifyHumanResult,
  createDefaultStats,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
} from './persistence';

describe('stats defaults and sanitizing', () => {
  it('starts from zeroed defaults for every difficulty', () => {
    const defaults = createDefaultStats();
    expect(defaults.gamesPlayed).toBe(0);
    expect(defaults.currentStreak).toBe(0);
    expect(defaults.bestStreak).toBe(0);
    for (const id of DIFFICULTY_IDS) {
      expect(defaults.byDifficulty[id]).toEqual({ wins: 0, losses: 0, draws: 0 });
    }
    expect(sanitizeStats(null)).toEqual(defaults);
    expect(sanitizeStats(undefined)).toEqual(defaults);
    expect(sanitizeStats('nope')).toEqual(defaults);
    expect(sanitizeStats([])).toEqual(defaults);
  });

  it('cleans corrupt counters and missing difficulties', () => {
    const cleaned = sanitizeStats({
      byDifficulty: {
        easy: { wins: 3.9, losses: -2, draws: Number.NaN, extra: true },
        hard: { wins: '7', losses: Number.POSITIVE_INFINITY, draws: 2 },
      },
      gamesPlayed: -5,
      currentStreak: -1,
      bestStreak: Number.NaN,
    });
    expect(cleaned.byDifficulty.easy).toEqual({ wins: 3, losses: 0, draws: 0 });
    expect(cleaned.byDifficulty.normal).toEqual({ wins: 0, losses: 0, draws: 0 });
    expect(cleaned.byDifficulty.hard).toEqual({ wins: 0, losses: 0, draws: 2 });
    // gamesPlayed never drops below the recorded results.
    expect(cleaned.gamesPlayed).toBe(5);
    expect(cleaned.currentStreak).toBe(0);
    expect(cleaned.bestStreak).toBe(0);
  });

  it('keeps gamesPlayed consistent and best streak at least the current streak', () => {
    const cleaned = sanitizeStats({
      byDifficulty: { normal: { wins: 2, losses: 1, draws: 0 } },
      gamesPlayed: 10,
      currentStreak: 4,
      bestStreak: 1,
    });
    expect(cleaned.gamesPlayed).toBe(10);
    expect(cleaned.currentStreak).toBe(4);
    expect(cleaned.bestStreak).toBe(4);
  });

  it('caps absurd stored counts', () => {
    const cleaned = sanitizeStats({
      byDifficulty: { easy: { wins: 1e12, losses: 0, draws: 0 } },
      gamesPlayed: 1e12,
      currentStreak: 1e12,
      bestStreak: 1e12,
    });
    expect(cleaned.byDifficulty.easy.wins).toBe(1_000_000);
    expect(cleaned.gamesPlayed).toBe(1_000_000);
    expect(cleaned.currentStreak).toBe(1_000_000);
    expect(cleaned.bestStreak).toBe(1_000_000);
  });
});

describe('recording results', () => {
  it('tracks wins, losses and draws per difficulty without mutating the input', () => {
    const start = createDefaultStats();
    const afterWin = recordResult(start, 'normal', 'win');
    expect(start.gamesPlayed).toBe(0);
    expect(afterWin.byDifficulty.normal).toEqual({ wins: 1, losses: 0, draws: 0 });
    expect(afterWin.gamesPlayed).toBe(1);

    const afterLoss = recordResult(afterWin, 'hard', 'loss');
    expect(afterLoss.byDifficulty.normal.wins).toBe(1);
    expect(afterLoss.byDifficulty.hard).toEqual({ wins: 0, losses: 1, draws: 0 });
    expect(afterLoss.gamesPlayed).toBe(2);

    const afterDraw = recordResult(afterLoss, 'normal', 'draw');
    expect(afterDraw.byDifficulty.normal).toEqual({ wins: 1, losses: 0, draws: 1 });
    expect(afterDraw.byDifficulty.easy).toEqual({ wins: 0, losses: 0, draws: 0 });
    expect(afterDraw.gamesPlayed).toBe(3);
  });

  it('extends the win streak on wins and resets it on losses or draws', () => {
    let stats = createDefaultStats();
    stats = recordResult(stats, 'easy', 'win');
    expect(stats.currentStreak).toBe(1);
    expect(stats.bestStreak).toBe(1);
    stats = recordResult(stats, 'easy', 'win');
    expect(stats.currentStreak).toBe(2);
    expect(stats.bestStreak).toBe(2);
    stats = recordResult(stats, 'easy', 'draw');
    expect(stats.currentStreak).toBe(0);
    expect(stats.bestStreak).toBe(2);
    stats = recordResult(stats, 'easy', 'loss');
    expect(stats.currentStreak).toBe(0);
    expect(stats.bestStreak).toBe(2);
    stats = recordResult(stats, 'easy', 'win');
    expect(stats.currentStreak).toBe(1);
    expect(stats.bestStreak).toBe(2);
    stats = recordResult(stats, 'easy', 'win');
    stats = recordResult(stats, 'easy', 'win');
    expect(stats.currentStreak).toBe(3);
    expect(stats.bestStreak).toBe(3);
    expect(stats.byDifficulty.easy).toEqual({ wins: 5, losses: 1, draws: 1 });
    expect(stats.gamesPlayed).toBe(7);
  });

  it('sanitizes corrupt stats before recording', () => {
    const next = recordResult(
      { byDifficulty: { easy: { wins: 'x', losses: -1, draws: 2 } } } as never,
      'easy',
      'win',
    );
    expect(next.byDifficulty.easy).toEqual({ wins: 1, losses: 0, draws: 2 });
    expect(next.gamesPlayed).toBe(3);
  });
});

describe('result classification', () => {
  it('maps the board winner to the human result', () => {
    expect(classifyHumanResult(null)).toBeNull();
    expect(classifyHumanResult('south')).toBe('win');
    expect(classifyHumanResult('north')).toBe('loss');
    expect(classifyHumanResult('draw')).toBe('draw');
  });
});

describe('settings', () => {
  it('defaults to normal difficulty and normal animation speed', () => {
    expect(DEFAULT_SETTINGS).toEqual({ difficulty: 'normal', fastAnimation: false });
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings([])).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values and repairs corrupt ones', () => {
    expect(sanitizeSettings({ difficulty: 'hard', fastAnimation: true })).toEqual({
      difficulty: 'hard',
      fastAnimation: true,
    });
    expect(sanitizeSettings({ difficulty: 'insane', fastAnimation: 'yes' })).toEqual({
      difficulty: 'normal',
      fastAnimation: false,
    });
    expect(sanitizeSettings({ difficulty: 3, fastAnimation: 1 })).toEqual(DEFAULT_SETTINGS);
  });
});
