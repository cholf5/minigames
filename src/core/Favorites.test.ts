import { describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../test/helpers';
import { FAVORITES_KEY, Favorites } from './Favorites';
import { Storage, STORAGE_PREFIX } from './Storage';

function makeFavorites() {
  const backend = new MemoryStorage();
  const storage = new Storage(backend);
  return { backend, storage, favorites: new Favorites(storage) };
}

describe('Favorites', () => {
  it('starts empty', () => {
    const { favorites } = makeFavorites();
    expect(favorites.list()).toEqual([]);
    expect(favorites.has('snake')).toBe(false);
  });

  it('adds favorites newest first and removes on second toggle', () => {
    const { favorites } = makeFavorites();
    expect(favorites.toggle('snake')).toEqual(['snake']);
    expect(favorites.toggle('tetris')).toEqual(['tetris', 'snake']);
    expect(favorites.has('snake')).toBe(true);

    expect(favorites.toggle('snake')).toEqual(['tetris']);
    expect(favorites.has('snake')).toBe(false);
  });

  it('persists under mini-games:favorites across instances', () => {
    const { backend, favorites } = makeFavorites();
    favorites.toggle('snake');
    expect(backend.getItem(`${STORAGE_PREFIX}:${FAVORITES_KEY}`)).toBe('["snake"]');

    const reloaded = new Favorites(new Storage(backend));
    expect(reloaded.list()).toEqual(['snake']);
    expect(reloaded.has('snake')).toBe(true);
  });

  it('ignores empty ids and can be cleared', () => {
    const { backend, favorites } = makeFavorites();
    favorites.toggle('');
    expect(favorites.list()).toEqual([]);
    favorites.toggle('snake');
    favorites.clear();
    expect(favorites.list()).toEqual([]);
    expect(backend.getItem(`${STORAGE_PREFIX}:${FAVORITES_KEY}`)).toBeNull();
  });

  it('sanitizes corrupt or malformed stored data', () => {
    const backend = new MemoryStorage();
    const storage = new Storage(backend);
    backend.setItem(`${STORAGE_PREFIX}:${FAVORITES_KEY}`, 'not-json');
    expect(new Favorites(storage).list()).toEqual([]);

    backend.setItem(
      `${STORAGE_PREFIX}:${FAVORITES_KEY}`,
      JSON.stringify(['snake', 42, '', null, 'snake', 'tetris']),
    );
    expect(new Favorites(storage).list()).toEqual(['snake', 'tetris']);

    backend.setItem(`${STORAGE_PREFIX}:${FAVORITES_KEY}`, JSON.stringify({ snake: true }));
    expect(new Favorites(storage).list()).toEqual([]);
  });

  it('degrades safely when storage is unavailable', () => {
    const favorites = new Favorites(new Storage(null));
    expect(favorites.list()).toEqual([]);
    expect(() => favorites.toggle('snake')).not.toThrow();
    expect(favorites.list()).toEqual([]);
    expect(favorites.has('snake')).toBe(false);
  });

  it('notifies subscribers on toggle and clear until unsubscribed', () => {
    const { favorites } = makeFavorites();
    const listener = vi.fn();
    const unsubscribe = favorites.subscribe(listener);
    favorites.toggle('snake');
    expect(listener).toHaveBeenCalledTimes(1);
    favorites.clear();
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    favorites.toggle('tetris');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
