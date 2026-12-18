import { describe, expect, it } from 'vitest';
import { EMPTY, FIRST_PLAYER, SECOND_PLAYER, indexOf, type Board } from './engine';
import {
  DEFAULT_SETTINGS,
  DIFFICULTY_IDS,
  SIDE_IDS,
  classifyHumanResult,
  createDefaultStats,
  humanPlayerForSide,
  isSide,
  recordFor,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  sideForPlayer,
  type HexBoardStats,
} from './persistence';

describe('hex-board persistence helpers', () => {
  it('falls back to defaults on missing or corrupt settings', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('nope')).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings([1, 2, 3])).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(42)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ difficulty: 'hard', side: 'second', size: 11 })).toEqual({
      difficulty: 'hard',
      side: 'second',
      size: 11,
    });
    expect(sanitizeSettings({ difficulty: 'hard', side: 'second', size: 7 })).toEqual({
      difficulty: 'hard',
      side: 'second',
      size: 7,
    });
    expect(sanitizeSettings({ difficulty: 'extreme', side: 'middle', size: 8 })).toEqual(
      DEFAULT_SETTINGS,
    );
    expect(sanitizeSettings({ difficulty: 'easy' })).toEqual({
      difficulty: 'easy',
      side: DEFAULT_SETTINGS.side,
      size: DEFAULT_SETTINGS.size,
    });
    expect(sanitizeSettings({ size: '9' })).toEqual(DEFAULT_SETTINGS);
    expect(isSide('first')).toBe(true);
    expect(isSide('second')).toBe(true);
    expect(isSide('third')).toBe(false);
    expect(isSide(null)).toBe(false);
  });

  it('starts with empty counters for every difficulty and side', () => {
    const stats = createDefaultStats();
    expect(stats.gamesPlayed).toBe(0);
    expect(stats.currentStreak).toBe(0);
    expect(stats.bestStreak).toBe(0);
    for (const difficulty of DIFFICULTY_IDS) {
      for (const side of SIDE_IDS) {
        expect(recordFor(stats, difficulty, side)).toEqual({ wins: 0, losses: 0 });
      }
    }
  });

  it('sanitises corrupt stats records', () => {
    expect(sanitizeStats(null)).toEqual(createDefaultStats());
    expect(sanitizeStats('broken')).toEqual(createDefaultStats());
    expect(sanitizeStats([])).toEqual(createDefaultStats());
    expect(sanitizeStats(123)).toEqual(createDefaultStats());
    expect(
      sanitizeStats({
        byDifficulty: 'not-an-object',
        gamesPlayed: -5,
        currentStreak: 'x',
        bestStreak: NaN,
      }),
    ).toEqual(createDefaultStats());

    const cleaned = sanitizeStats({
      byDifficulty: {
        easy: {
          first: { wins: 3.9, losses: 2 },
          second: { wins: -1, losses: 'oops' },
        },
        normal: { first: { wins: 1_500_000, losses: Infinity }, second: null },
        hard: 'bad',
      },
      gamesPlayed: 1,
      currentStreak: 4,
      bestStreak: 2,
    });
    expect(cleaned.byDifficulty.easy.first).toEqual({ wins: 3, losses: 2 });
    expect(cleaned.byDifficulty.easy.second).toEqual({ wins: 0, losses: 0 });
    expect(cleaned.byDifficulty.normal.first).toEqual({ wins: 1_000_000, losses: 0 });
    expect(cleaned.byDifficulty.normal.second).toEqual({ wins: 0, losses: 0 });
    expect(cleaned.byDifficulty.hard.first).toEqual({ wins: 0, losses: 0 });
    expect(cleaned.byDifficulty.hard.second).toEqual({ wins: 0, losses: 0 });
    // gamesPlayed is at least the sum of recorded games, and best >= current streak.
    expect(cleaned.gamesPlayed).toBe(1_000_000);
    expect(cleaned.currentStreak).toBe(4);
    expect(cleaned.bestStreak).toBe(4);
  });

  it('records per difficulty and side without mutating the source', () => {
    const start = createDefaultStats();
    const snapshot = JSON.stringify(start);

    const afterWin = recordResult(start, 'easy', 'first', 'win');
    expect(JSON.stringify(start)).toBe(snapshot);
    expect(recordFor(afterWin, 'easy', 'first')).toEqual({ wins: 1, losses: 0 });
    expect(recordFor(afterWin, 'easy', 'second')).toEqual({ wins: 0, losses: 0 });
    expect(recordFor(afterWin, 'normal', 'first')).toEqual({ wins: 0, losses: 0 });
    expect(afterWin.gamesPlayed).toBe(1);
    expect(afterWin.currentStreak).toBe(1);
    expect(afterWin.bestStreak).toBe(1);

    const afterSecondWin = recordResult(afterWin, 'hard', 'second', 'win');
    expect(recordFor(afterSecondWin, 'easy', 'first')).toEqual({ wins: 1, losses: 0 });
    expect(recordFor(afterSecondWin, 'hard', 'second')).toEqual({ wins: 1, losses: 0 });
    expect(afterSecondWin.gamesPlayed).toBe(2);
    expect(afterSecondWin.currentStreak).toBe(2);
    expect(afterSecondWin.bestStreak).toBe(2);

    const afterLoss = recordResult(afterSecondWin, 'hard', 'second', 'loss');
    expect(recordFor(afterLoss, 'hard', 'second')).toEqual({ wins: 1, losses: 1 });
    expect(afterLoss.gamesPlayed).toBe(3);
    expect(afterLoss.currentStreak).toBe(0);
    expect(afterLoss.bestStreak).toBe(2);

    const afterNewStreak = recordResult(afterLoss, 'easy', 'first', 'win');
    expect(afterNewStreak.currentStreak).toBe(1);
    expect(afterNewStreak.bestStreak).toBe(2);
    expect(afterNewStreak.gamesPlayed).toBe(4);
  });

  it('sanitises the input stats before recording', () => {
    const dirty = {
      byDifficulty: { easy: { first: { wins: -4, losses: 'x' } } },
    } as unknown as HexBoardStats;
    const next = recordResult(dirty, 'easy', 'first', 'win');
    expect(recordFor(next, 'easy', 'first')).toEqual({ wins: 1, losses: 0 });
    expect(next.gamesPlayed).toBe(1);
    expect(next.currentStreak).toBe(1);
  });

  it('classifies finished games from the human perspective (no draws in Hex)', () => {
    expect(classifyHumanResult('playing', null, FIRST_PLAYER)).toBeNull();
    expect(classifyHumanResult('won', FIRST_PLAYER, FIRST_PLAYER)).toBe('win');
    expect(classifyHumanResult('won', SECOND_PLAYER, FIRST_PLAYER)).toBe('loss');
    expect(classifyHumanResult('won', SECOND_PLAYER, SECOND_PLAYER)).toBe('win');
    expect(classifyHumanResult('won', FIRST_PLAYER, SECOND_PLAYER)).toBe('loss');
    expect(classifyHumanResult('won', null, FIRST_PLAYER)).toBe('loss');
  });

  it('maps sides to players consistently', () => {
    expect(humanPlayerForSide('first')).toBe(FIRST_PLAYER);
    expect(humanPlayerForSide('second')).toBe(SECOND_PLAYER);
    expect(sideForPlayer(FIRST_PLAYER)).toBe('first');
    expect(sideForPlayer(SECOND_PLAYER)).toBe('second');
    const board: Board = Array(81).fill(EMPTY);
    board[indexOf(0, 0, 9)] = FIRST_PLAYER;
    expect(board.filter((value) => value === FIRST_PLAYER)).toHaveLength(1);
  });
});
