import { describe, expect, it } from 'vitest';
import { RED, WHITE } from './engine';
import {
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  classifyAiResult,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  undoCountFor,
} from './persistence';

describe('stats', () => {
  it('starts from zeroed defaults', () => {
    expect(DEFAULT_STATS).toEqual({ wins: 0, losses: 0, draws: 0 });
    expect(sanitizeStats(null)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats('nope')).toEqual(DEFAULT_STATS);
    expect(sanitizeStats([])).toEqual(DEFAULT_STATS);
  });

  it('cleans corrupt counters', () => {
    expect(sanitizeStats({ wins: 3.9, losses: -2, draws: Number.NaN, extra: true })).toEqual({
      wins: 3,
      losses: 0,
      draws: 0,
    });
    expect(sanitizeStats({ wins: '7', losses: Infinity, draws: 2 })).toEqual({
      wins: 0,
      losses: 0,
      draws: 2,
    });
  });

  it('records results without mutating the input', () => {
    const stats = { wins: 1, losses: 2, draws: 3 };
    expect(recordResult(stats, 'win')).toEqual({ wins: 2, losses: 2, draws: 3 });
    expect(recordResult(stats, 'loss')).toEqual({ wins: 1, losses: 3, draws: 3 });
    expect(recordResult(stats, 'draw')).toEqual({ wins: 1, losses: 2, draws: 4 });
    expect(stats).toEqual({ wins: 1, losses: 2, draws: 3 });
  });

  it('classifies human-vs-AI results', () => {
    expect(classifyAiResult('playing', null, RED)).toBeNull();
    expect(classifyAiResult('won', RED, RED)).toBe('win');
    expect(classifyAiResult('won', WHITE, RED)).toBe('loss');
    expect(classifyAiResult('draw', null, RED)).toBe('draw');
    expect(classifyAiResult('won', WHITE, WHITE)).toBe('win');
  });
});

describe('settings', () => {
  it('defaults to AI, normal, red and hints on', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      mode: 'ai',
      difficulty: 'normal',
      humanSide: RED,
      hints: true,
    });
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values and repairs corrupt ones', () => {
    expect(
      sanitizeSettings({ mode: 'pvp', difficulty: 'hard', humanSide: WHITE, hints: false }),
    ).toEqual({ mode: 'pvp', difficulty: 'hard', humanSide: WHITE, hints: false });
    expect(sanitizeSettings({ mode: 'weird', difficulty: 'insane', humanSide: 'blue' })).toEqual({
      mode: 'ai',
      difficulty: 'normal',
      humanSide: RED,
      hints: true,
    });
    expect(sanitizeSettings({ mode: 'pvp' })).toEqual({
      mode: 'pvp',
      difficulty: 'normal',
      humanSide: RED,
      hints: true,
    });
    expect(sanitizeSettings({ hints: 'yes' }).hints).toBe(true);
  });
});

describe('undo policy', () => {
  it('returns zero for an empty history', () => {
    expect(undoCountFor([], 'ai', RED)).toBe(0);
    expect(undoCountFor([], 'pvp', RED)).toBe(0);
  });

  it('rolls back to the human move in AI mode', () => {
    const moves = [{ player: RED }, { player: WHITE }] as const;
    expect(undoCountFor(moves, 'ai', RED)).toBe(2);
    expect(undoCountFor([moves[0]], 'ai', RED)).toBe(1);
    expect(undoCountFor([moves[1]], 'ai', RED)).toBe(0);
    // Human plays white: the AI's opening move alone cannot be taken back.
    expect(undoCountFor([moves[0]], 'ai', WHITE)).toBe(0);
    expect(undoCountFor([{ player: RED }, { player: WHITE }, { player: RED }], 'ai', WHITE)).toBe(
      2,
    );
  });

  it('rolls back a full round in local two-player mode', () => {
    expect(undoCountFor([{ player: RED }], 'pvp', RED)).toBe(1);
    expect(undoCountFor([{ player: RED }, { player: WHITE }], 'pvp', RED)).toBe(2);
    expect(undoCountFor([{ player: RED }, { player: WHITE }, { player: RED }], 'pvp', RED)).toBe(2);
  });
});
