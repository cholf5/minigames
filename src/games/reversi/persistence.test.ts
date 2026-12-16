import { describe, expect, it } from 'vitest';
import { Storage, storage } from '../../core/Storage';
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

describe('Reversi persistence helpers', () => {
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

  it('sanitizes settings and fills defaults', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toEqual({
      mode: 'ai',
      difficulty: 'normal',
      humanColor: BLACK,
      hints: true,
    });
    expect(
      sanitizeSettings({ mode: 'unknown', difficulty: 'nightmare', humanColor: 9, hints: 'yes' }),
    ).toEqual(DEFAULT_SETTINGS);
    expect(
      sanitizeSettings({ mode: 'pvp', difficulty: 'hard', humanColor: WHITE, hints: false }),
    ).toEqual({
      mode: 'pvp',
      difficulty: 'hard',
      humanColor: WHITE,
      hints: false,
    });
  });

  it('increments win / loss / draw counters without mutating the input', () => {
    const start = { wins: 1, losses: 2, draws: 3 };
    expect(recordResult(start, 'win')).toEqual({ wins: 2, losses: 2, draws: 3 });
    expect(recordResult(start, 'loss')).toEqual({ wins: 1, losses: 3, draws: 3 });
    expect(recordResult(start, 'draw')).toEqual({ wins: 1, losses: 2, draws: 4 });
    expect(start).toEqual({ wins: 1, losses: 2, draws: 3 });
  });

  it('classifies finished AI games from the human perspective', () => {
    expect(classifyAiResult(null, BLACK)).toBeNull();
    expect(classifyAiResult(BLACK, BLACK)).toBe('win');
    expect(classifyAiResult(WHITE, BLACK)).toBe('loss');
    expect(classifyAiResult(WHITE, WHITE)).toBe('win');
    expect(classifyAiResult(BLACK, WHITE)).toBe('loss');
    expect(classifyAiResult('draw', BLACK)).toBe('draw');
    expect(classifyAiResult('draw', WHITE)).toBe('draw');
  });

  it('isolates reversi keys under mini-games:reversi:', () => {
    const backend = new MemoryStorage();
    const scoped = new Storage(backend).game('reversi');
    scoped.set('stats', { wins: 1, losses: 0, draws: 0 });
    scoped.set('settings', { mode: 'pvp' });
    expect(backend.getItem('mini-games:reversi:stats')).toBe(
      JSON.stringify({ wins: 1, losses: 0, draws: 0 }),
    );
    expect(backend.getItem('mini-games:reversi:settings')).toBe(JSON.stringify({ mode: 'pvp' }));
    expect(scoped.get('stats', null)).toEqual({ wins: 1, losses: 0, draws: 0 });
    expect(scoped.get('missing', 'fallback')).toBe('fallback');
    expect(storage).toBeDefined();
  });
});
