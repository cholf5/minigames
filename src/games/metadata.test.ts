import { describe, expect, it } from 'vitest';
import { CATEGORIES, getCategory, isCategoryId } from './categories';
import { metadata as game2048Metadata } from './2048/metadata';
import { metadata as brickBreakerMetadata } from './brick-breaker/metadata';
import { metadata as connectFourMetadata } from './connect-four/metadata';
import { metadata as endlessRunnerMetadata } from './endless-runner/metadata';
import { metadata as gomokuMetadata } from './gomoku/metadata';
import { metadata as klondikeMetadata } from './klondike/metadata';
import { metadata as linkMatchMetadata } from './link-match/metadata';
import { metadata as memoryMatchMetadata } from './memory-match/metadata';
import { metadata as minesweeperMetadata } from './minesweeper/metadata';
import { metadata as neonDodgeMetadata } from './neon-dodge/metadata';
import { gameRegistry } from './registry';
import { metadata as nonogramMetadata } from './nonogram/metadata';
import { metadata as snakeMetadata } from './snake/metadata';
import { metadata as sokobanMetadata } from './sokoban/metadata';
import { metadata as spaceShooterMetadata } from './space-shooter/metadata';
import { metadata as sudokuMetadata } from './sudoku/metadata';
import { metadata as tableTennisMetadata } from './table-tennis/metadata';
import { metadata as tetrisMetadata } from './tetris/metadata';
import { metadata as towerDefenseMetadata } from './tower-defense/metadata';
import { metadata as whackAMoleMetadata } from './whack-a-mole/metadata';

describe('built-in game metadata', () => {
  const games = gameRegistry.getAll();

  it('registers the built-in games', () => {
    expect(games.map((game) => game.id)).toEqual([
      'snake',
      'minesweeper',
      'tetris',
      '2048',
      'brick-breaker',
      'gomoku',
      'memory-match',
      'sudoku',
      'table-tennis',
      'space-shooter',
      'link-match',
      'sokoban',
      'whack-a-mole',
      'connect-four',
      'neon-dodge',
      'klondike',
      'nonogram',
      'tower-defense',
      'endless-runner',
    ]);
    expect(gameRegistry.has('snake')).toBe(true);
    expect(gameRegistry.has('minesweeper')).toBe(true);
    expect(gameRegistry.has('tetris')).toBe(true);
    expect(gameRegistry.has('2048')).toBe(true);
    expect(gameRegistry.has('brick-breaker')).toBe(true);
    expect(gameRegistry.has('gomoku')).toBe(true);
    expect(gameRegistry.has('memory-match')).toBe(true);
    expect(gameRegistry.has('sudoku')).toBe(true);
    expect(gameRegistry.has('table-tennis')).toBe(true);
    expect(gameRegistry.has('space-shooter')).toBe(true);
    expect(gameRegistry.has('link-match')).toBe(true);
    expect(gameRegistry.has('sokoban')).toBe(true);
    expect(gameRegistry.has('whack-a-mole')).toBe(true);
    expect(gameRegistry.has('connect-four')).toBe(true);
    expect(gameRegistry.has('neon-dodge')).toBe(true);
    expect(gameRegistry.has('klondike')).toBe(true);
    expect(gameRegistry.has('nonogram')).toBe(true);
    expect(gameRegistry.has('tower-defense')).toBe(true);
    expect(gameRegistry.has('endless-runner')).toBe(true);
  });

  it('matches the metadata exported by each game entry', () => {
    expect(gameRegistry.get('snake')).toBe(snakeMetadata);
    expect(gameRegistry.get('minesweeper')).toBe(minesweeperMetadata);
    expect(gameRegistry.get('tetris')).toBe(tetrisMetadata);
    expect(gameRegistry.get('2048')).toBe(game2048Metadata);
    expect(gameRegistry.get('brick-breaker')).toBe(brickBreakerMetadata);
    expect(gameRegistry.get('gomoku')).toBe(gomokuMetadata);
    expect(gameRegistry.get('memory-match')).toBe(memoryMatchMetadata);
    expect(gameRegistry.get('sudoku')).toBe(sudokuMetadata);
    expect(gameRegistry.get('table-tennis')).toBe(tableTennisMetadata);
    expect(gameRegistry.get('space-shooter')).toBe(spaceShooterMetadata);
    expect(gameRegistry.get('link-match')).toBe(linkMatchMetadata);
    expect(gameRegistry.get('sokoban')).toBe(sokobanMetadata);
    expect(gameRegistry.get('whack-a-mole')).toBe(whackAMoleMetadata);
    expect(gameRegistry.get('connect-four')).toBe(connectFourMetadata);
    expect(gameRegistry.get('neon-dodge')).toBe(neonDodgeMetadata);
    expect(gameRegistry.get('klondike')).toBe(klondikeMetadata);
    expect(gameRegistry.get('nonogram')).toBe(nonogramMetadata);
    expect(gameRegistry.get('tower-defense')).toBe(towerDefenseMetadata);
    expect(gameRegistry.get('endless-runner')).toBe(endlessRunnerMetadata);
  });

  it('satisfies metadata rules', () => {
    for (const game of games) {
      expect(game.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(game.name.trim().length).toBeGreaterThan(0);
      expect(game.description.trim().length).toBeGreaterThanOrEqual(10);
      expect(typeof game.thumbnail).toBe('string');
      expect(game.thumbnail.length).toBeGreaterThan(0);
      expect(game.controls.length).toBeGreaterThan(0);
      for (const control of game.controls) expect(control.trim().length).toBeGreaterThan(0);
      expect(game.category.length).toBeGreaterThan(0);
      expect(new Set(game.category).size).toBe(game.category.length);
      for (const category of game.category) {
        expect(isCategoryId(category)).toBe(true);
      }
    }
  });

  it('has at least one featured game', () => {
    expect(games.some((game) => game.featured)).toBe(true);
  });

  it('defines the six initial categories with unique ids', () => {
    expect(CATEGORIES.map((category) => category.id)).toEqual([
      'arcade',
      'puzzle',
      'action',
      'strategy',
      'casual',
      'classic',
    ]);
    expect(new Set(CATEGORIES.map((category) => category.id)).size).toBe(6);
    expect(getCategory('puzzle')?.label).toBe('益智');
    expect(getCategory('unknown')).toBeUndefined();
  });
});
