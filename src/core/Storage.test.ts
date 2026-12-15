import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../test/helpers';
import { Storage, STORAGE_PREFIX, type StorageLike } from './Storage';

describe('Storage', () => {
  it('returns fallback when key is missing', () => {
    const storage = new Storage(new MemoryStorage());
    expect(storage.read('missing', 'fallback')).toBe('fallback');
    expect(storage.read('missing', 42)).toBe(42);
  });

  it('round-trips JSON values', () => {
    const backend = new MemoryStorage();
    const storage = new Storage(backend);
    expect(storage.write('settings', { sound: true, volume: 0.5 })).toBe(true);
    expect(storage.read('settings', { sound: false, volume: 0 })).toEqual({
      sound: true,
      volume: 0.5,
    });
    expect(backend.getItem(`${STORAGE_PREFIX}:settings`)).toBe('{"sound":true,"volume":0.5}');
  });

  it('returns fallback on corrupt JSON', () => {
    const backend = new MemoryStorage();
    backend.setItem(`${STORAGE_PREFIX}:bad`, '{not json');
    const storage = new Storage(backend);
    expect(storage.read('bad', 'safe')).toBe('safe');
  });

  it('isolates data per game id using the documented key format', () => {
    const backend = new MemoryStorage();
    const storage = new Storage(backend);
    const snake = storage.game('snake');
    const tetris = storage.game('tetris');

    snake.set('high-score', 120);
    tetris.set('high-score', 900);
    storage.game('minesweeper').set('settings', { difficulty: 'expert' });

    expect(backend.getItem('mini-games:snake:high-score')).toBe('120');
    expect(backend.getItem('mini-games:tetris:high-score')).toBe('900');
    expect(backend.getItem('mini-games:minesweeper:settings')).toBe('{"difficulty":"expert"}');

    expect(snake.get('high-score', 0)).toBe(120);
    expect(tetris.get('high-score', 0)).toBe(900);
    expect(snake.get('settings', null)).toBeNull();

    snake.remove('high-score');
    expect(snake.get('high-score', 0)).toBe(0);
    expect(tetris.get('high-score', 0)).toBe(900);
  });

  it('treats a null backend as unavailable storage without throwing', () => {
    const storage = new Storage(null);
    expect(storage.read('x', 7)).toBe(7);
    expect(storage.write('x', 7)).toBe(false);
    expect(() => storage.remove('x')).not.toThrow();
    expect(() => storage.game('snake').remove('high-score')).not.toThrow();
  });

  it('survives backends that throw on every operation', () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const storage = new Storage(broken);
    expect(storage.read('a', 'ok')).toBe('ok');
    expect(storage.write('a', 1)).toBe(false);
    expect(() => storage.remove('a')).not.toThrow();
  });
});
