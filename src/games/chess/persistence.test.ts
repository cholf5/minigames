import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  classifyAiResult,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  undoCountFor,
  type ChessSettings,
  type ChessStats,
} from './persistence';
import { BLACK, WHITE, type Color } from './engine';

describe('stats sanitizing', () => {
  it('returns defaults for missing or corrupt data', () => {
    expect(sanitizeStats(null)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats('nope')).toEqual(DEFAULT_STATS);
    expect(sanitizeStats({})).toEqual(DEFAULT_STATS);
  });

  it('floors counts and rejects negatives and NaN', () => {
    expect(sanitizeStats({ wins: 4.9, losses: -2, draws: 'x' })).toEqual({
      wins: 4,
      losses: 0,
      draws: 0,
    });
    expect(sanitizeStats({ wins: Number.NaN, losses: Infinity, draws: 2 })).toEqual({
      wins: 0,
      losses: 0,
      draws: 2,
    });
  });
});

describe('settings sanitizing', () => {
  it('returns defaults for invalid input', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ mode: 'solo', difficulty: 'expert', humanSide: 'blue' })).toEqual(
      DEFAULT_SETTINGS,
    );
  });

  it('keeps valid values and fills missing ones', () => {
    const parsed = sanitizeSettings({
      mode: 'pvp',
      difficulty: 'hard',
      humanSide: BLACK,
      hints: true,
    });
    expect(parsed).toEqual({ mode: 'pvp', difficulty: 'hard', humanSide: BLACK, hints: true });
    expect(sanitizeSettings({ mode: 'ai', difficulty: 'easy' })).toEqual({
      mode: 'ai',
      difficulty: 'easy',
      humanSide: WHITE,
      hints: false,
    });
    const partial: ChessSettings = sanitizeSettings({ hints: 'yes' });
    expect(partial.hints).toBe(false);
  });
});

describe('results', () => {
  it('records wins, losses and draws without mutating the input', () => {
    const stats: ChessStats = { wins: 1, losses: 2, draws: 3 };
    expect(recordResult(stats, 'win')).toEqual({ wins: 2, losses: 2, draws: 3 });
    expect(recordResult(stats, 'loss')).toEqual({ wins: 1, losses: 3, draws: 3 });
    expect(recordResult(stats, 'draw')).toEqual({ wins: 1, losses: 2, draws: 4 });
    expect(stats).toEqual({ wins: 1, losses: 2, draws: 3 });
  });

  it('classifies AI games from the human perspective', () => {
    expect(classifyAiResult('playing', null, WHITE)).toBeNull();
    expect(classifyAiResult('draw', null, WHITE)).toBe('draw');
    expect(classifyAiResult('won', WHITE, WHITE)).toBe('win');
    expect(classifyAiResult('won', BLACK, WHITE)).toBe('loss');
    expect(classifyAiResult('won', BLACK, BLACK)).toBe('win');
    expect(classifyAiResult('won', WHITE, BLACK)).toBe('loss');
  });
});

describe('undo policy', () => {
  const history = (...players: Color[]) => players.map((player) => ({ player }));

  it('does nothing without history', () => {
    expect(undoCountFor([], 'ai', WHITE)).toBe(0);
    expect(undoCountFor([], 'pvp', WHITE)).toBe(0);
  });

  it('rewinds to just before the human move in AI mode', () => {
    expect(undoCountFor(history(WHITE), 'ai', WHITE)).toBe(1);
    expect(undoCountFor(history(WHITE, BLACK), 'ai', WHITE)).toBe(2);
    expect(undoCountFor(history(WHITE, BLACK, WHITE), 'ai', WHITE)).toBe(1);
    expect(undoCountFor(history(WHITE, BLACK, WHITE, BLACK), 'ai', WHITE)).toBe(2);
  });

  it('handles the human playing Black', () => {
    expect(undoCountFor(history(WHITE), 'ai', BLACK)).toBe(0);
    expect(undoCountFor(history(WHITE, BLACK), 'ai', BLACK)).toBe(1);
    expect(undoCountFor(history(WHITE, BLACK, WHITE), 'ai', BLACK)).toBe(2);
    expect(undoCountFor(history(WHITE, BLACK, WHITE, BLACK), 'ai', BLACK)).toBe(1);
  });

  it('rewinds one ply in local two-player mode', () => {
    expect(undoCountFor(history(WHITE), 'pvp', WHITE)).toBe(1);
    expect(undoCountFor(history(WHITE, BLACK, WHITE), 'pvp', WHITE)).toBe(1);
  });
});
