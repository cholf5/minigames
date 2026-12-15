import { describe, expect, it } from 'vitest';
import { storage, Storage } from '../../core/Storage';
import { MemoryStorage } from '../../test/helpers';
import { BLACK, WHITE } from './engine';
import {
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  classifyAiResult,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
} from './persistence';

describe('gomoku persistence helpers', () => {
  it('sanitizes stored stats', () => {
    expect(sanitizeStats(null)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats('broken')).toEqual(DEFAULT_STATS);
    expect(sanitizeStats({ wins: 3, losses: -2, draws: 'x' })).toEqual({
      wins: 3,
      losses: 0,
      draws: 0,
    });
    expect(sanitizeStats({ wins: 2.9, losses: Number.NaN, draws: 1 })).toEqual({
      wins: 2,
      losses: 0,
      draws: 1,
    });
    expect(sanitizeStats({ wins: 0, losses: 4, draws: 2 })).toEqual({
      wins: 0,
      losses: 4,
      draws: 2,
    });
  });

  it('sanitizes stored settings and falls back to defaults', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ mode: 'unknown', difficulty: 'nightmare', humanColor: 9 })).toEqual({
      mode: 'ai',
      difficulty: 'normal',
      humanColor: BLACK,
    });
    expect(sanitizeSettings({ mode: 'pvp', difficulty: 'hard', humanColor: WHITE })).toEqual({
      mode: 'pvp',
      difficulty: 'hard',
      humanColor: WHITE,
    });
  });

  it('increments win / loss / draw counters without mutating the input', () => {
    const start = { wins: 1, losses: 2, draws: 3 };
    const win = recordResult(start, 'win');
    const loss = recordResult(start, 'loss');
    const draw = recordResult(start, 'draw');
    expect(win).toEqual({ wins: 2, losses: 2, draws: 3 });
    expect(loss).toEqual({ wins: 1, losses: 3, draws: 3 });
    expect(draw).toEqual({ wins: 1, losses: 2, draws: 4 });
    expect(start).toEqual({ wins: 1, losses: 2, draws: 3 });
  });

  it('classifies finished AI games from the human perspective', () => {
    expect(classifyAiResult('playing', null, BLACK)).toBeNull();
    expect(classifyAiResult('won', BLACK, BLACK)).toBe('win');
    expect(classifyAiResult('won', WHITE, BLACK)).toBe('loss');
    expect(classifyAiResult('won', WHITE, WHITE)).toBe('win');
    expect(classifyAiResult('won', BLACK, WHITE)).toBe('loss');
    expect(classifyAiResult('draw', null, BLACK)).toBe('draw');
    expect(classifyAiResult('draw', null, WHITE)).toBe('draw');
  });

  it('isolates gomoku keys under mini-games:gomoku:', () => {
    const backend = new MemoryStorage();
    const scoped = new Storage(backend).game('gomoku');
    scoped.set('stats', { wins: 1, losses: 0, draws: 0 });
    expect(backend.getItem('mini-games:gomoku:stats')).toBe(
      JSON.stringify({ wins: 1, losses: 0, draws: 0 }),
    );
    expect(scoped.get('stats', null)).toEqual({ wins: 1, losses: 0, draws: 0 });
    expect(scoped.get('missing', 'fallback')).toBe('fallback');
    // The module-level store still resolves without throwing in node.
    expect(storage).toBeDefined();
  });
});
