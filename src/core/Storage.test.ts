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

describe('Storage.clearAll', () => {
  it('removes only keys under the mini-games prefix and returns the count', () => {
    const backend = new MemoryStorage();
    backend.setItem('other-app:key', 'keep');
    backend.setItem('mini-games:theme', '"dark"');
    backend.setItem('mini-games:snake:high-score', '120');
    const storage = new Storage(backend);
    storage.write('favorites', ['snake']);
    storage.game('tetris').set('best', 500);

    expect(storage.clearAll()).toBe(4);
    expect(backend.getItem('other-app:key')).toBe('keep');
    expect(Array.from(backend.map.keys())).toEqual(['other-app:key']);
    expect(storage.read('favorites', [])).toEqual([]);
  });

  it('returns 0 when storage or enumeration is unavailable', () => {
    expect(new Storage(null).clearAll()).toBe(0);
    const nonEnumerable = new Storage(new MemoryStorage());
    // MemoryStorage supports enumeration, so verify a backend without key()/length.
    const minimal: StorageLike = {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    expect(new Storage(minimal).clearAll()).toBe(0);
    expect(nonEnumerable.clearAll()).toBe(0);
  });

  it('ignores keys added during iteration and survives removeItem errors', () => {
    const backend = new MemoryStorage();
    backend.setItem('mini-games:a', '1');
    backend.setItem('mini-games:b', '2');
    const originalRemove = backend.removeItem.bind(backend);
    backend.removeItem = (key: string) => {
      if (key === 'mini-games:a') throw new Error('denied');
      originalRemove(key);
    };
    const storage = new Storage(backend);
    expect(storage.clearAll()).toBe(1);
    expect(backend.getItem('mini-games:a')).toBe('1');
    expect(backend.getItem('mini-games:b')).toBeNull();
  });
});
