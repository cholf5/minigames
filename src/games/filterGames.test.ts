import { describe, expect, it } from 'vitest';
import { makeMetadata } from '../test/helpers';
import {
  countGamesByCategory,
  describeFilters,
  filterGames,
  hasActiveFilters,
  normalizeQuery,
} from './filterGames';

const games = [
  makeMetadata('snake', {
    name: 'Snake',
    description: 'Classic snake arcade game',
    category: ['arcade', 'classic'],
  }),
  makeMetadata('minesweeper', {
    name: 'Minesweeper',
    description: 'Logic puzzle with mines',
    category: ['puzzle', 'classic'],
  }),
  makeMetadata('tetris', {
    name: 'Tetris',
    description: 'Falling block puzzle',
    category: ['puzzle', 'arcade'],
  }),
];

const ids = (list: { id: string }[]) => list.map((game) => game.id);

describe('countGamesByCategory', () => {
  it('counts every category once per game and ignores unknown categories', () => {
    expect(countGamesByCategory(games)).toEqual({
      arcade: 2,
      puzzle: 2,
      action: 0,
      strategy: 0,
      casual: 0,
      classic: 2,
    });

    const duplicated = makeMetadata('dup', { category: ['arcade', 'arcade', 'unknown'] });
    expect(countGamesByCategory([duplicated])).toEqual({
      arcade: 1,
      puzzle: 0,
      action: 0,
      strategy: 0,
      casual: 0,
      classic: 0,
    });
  });

  it('returns zero counts for an empty catalogue', () => {
    expect(countGamesByCategory([])).toEqual({
      arcade: 0,
      puzzle: 0,
      action: 0,
      strategy: 0,
      casual: 0,
      classic: 0,
    });
  });
});

describe('filterGames', () => {
  it('returns all games without filters', () => {
    expect(ids(filterGames(games))).toEqual(['snake', 'minesweeper', 'tetris']);
    expect(hasActiveFilters()).toBe(false);
  });

  it('matches search query case-insensitively across name, description and id', () => {
    expect(normalizeQuery('  SNAKE ')).toBe('snake');
    expect(ids(filterGames(games, { query: '  SNAKE ' }))).toEqual(['snake']);
    expect(ids(filterGames(games, { query: 'PUZZLE' }))).toEqual(['minesweeper', 'tetris']);
    expect(ids(filterGames(games, { query: 'arcade' }))).toEqual(['snake']);
    expect(filterGames(games, { query: 'nonexistent' })).toEqual([]);
  });

  it('filters by category', () => {
    expect(ids(filterGames(games, { category: 'puzzle' }))).toEqual(['minesweeper', 'tetris']);
    expect(ids(filterGames(games, { category: 'action' }))).toEqual([]);
  });

  it('filters by favorites only using the provided ids', () => {
    expect(
      ids(filterGames(games, { favoritesOnly: true, favoriteIds: ['snake', 'tetris'] })),
    ).toEqual(['snake', 'tetris']);
    expect(filterGames(games, { favoritesOnly: true, favoriteIds: [] })).toEqual([]);
    // Without favoritesOnly the favorite list has no effect.
    expect(ids(filterGames(games, { favoriteIds: ['snake'] }))).toEqual([
      'snake',
      'minesweeper',
      'tetris',
    ]);
  });

  it('combines query, category and favorites with logical AND', () => {
    const options = {
      query: 'puzzle',
      category: 'puzzle',
      favoritesOnly: true,
      favoriteIds: ['minesweeper', 'snake'],
    };
    expect(ids(filterGames(games, options))).toEqual(['minesweeper']);

    expect(
      ids(
        filterGames(games, {
          ...options,
          category: 'arcade',
        }),
      ),
    ).toEqual([]);

    expect(
      ids(
        filterGames(games, {
          query: 'tet',
          category: 'puzzle',
          favoritesOnly: true,
          favoriteIds: ['tetris'],
        }),
      ),
    ).toEqual(['tetris']);
  });

  it('describes active filters and detects whether any is active', () => {
    expect(describeFilters()).toEqual([]);
    expect(describeFilters({ query: ' 蛇 ', category: 'puzzle', favoritesOnly: true })).toEqual([
      '搜索 “蛇”',
      '分类：益智',
      '仅看收藏',
    ]);
    expect(describeFilters({ category: 'unknown' })).toEqual(['分类：unknown']);
    expect(hasActiveFilters({ query: '   ' })).toBe(false);
    expect(hasActiveFilters({ category: 'arcade' })).toBe(true);
    expect(hasActiveFilters({ favoritesOnly: true })).toBe(true);
  });
});
