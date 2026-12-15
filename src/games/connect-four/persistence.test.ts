import { describe, expect, it } from 'vitest';
import { RED, YELLOW } from './engine';
import {
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  classifyAiResult,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
} from './persistence';

describe('connect four persistence helpers', () => {
  it('falls back to defaults on missing or corrupt data', () => {
    expect(sanitizeStats(null)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats('nope')).toEqual(DEFAULT_STATS);
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(42)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ mode: 'pvp', difficulty: 'hard', humanColor: YELLOW })).toEqual({
      mode: 'pvp',
      difficulty: 'hard',
      humanColor: YELLOW,
    });
    expect(sanitizeSettings({ mode: 'weird', difficulty: 'extreme', humanColor: 9 })).toEqual(
      DEFAULT_SETTINGS,
    );
  });

  it('sanitises counters', () => {
    expect(sanitizeStats({ wins: 3, losses: 2, draws: 1 })).toEqual({
      wins: 3,
      losses: 2,
      draws: 1,
    });
    expect(sanitizeStats({ wins: -1, losses: 2.9, draws: 'x' })).toEqual({
      wins: 0,
      losses: 2,
      draws: 0,
    });
  });

  it('records results without mutating the source', () => {
    const start = { ...DEFAULT_STATS };
    expect(recordResult(start, 'win')).toEqual({ wins: 1, losses: 0, draws: 0 });
    expect(recordResult(start, 'loss')).toEqual({ wins: 0, losses: 1, draws: 0 });
    expect(recordResult(start, 'draw')).toEqual({ wins: 0, losses: 0, draws: 1 });
    expect(start).toEqual(DEFAULT_STATS);
  });

  it('classifies AI games for the human side', () => {
    expect(classifyAiResult('playing', null, RED)).toBeNull();
    expect(classifyAiResult('draw', null, RED)).toBe('draw');
    expect(classifyAiResult('won', RED, RED)).toBe('win');
    expect(classifyAiResult('won', YELLOW, RED)).toBe('loss');
    expect(classifyAiResult('won', YELLOW, YELLOW)).toBe('win');
  });
});
