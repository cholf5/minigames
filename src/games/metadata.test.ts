import { describe, expect, it } from 'vitest';
import type { GameMetadata } from '../core/GameModule';
import { CATEGORIES, getCategory, isCategoryId } from './categories';
import { gameRegistry } from './registry';

interface MetadataModule {
  metadata: GameMetadata;
}

/**
 * Metadata is auto-discovered exactly like `registry.ts` does it, so this test never
 * needs a hand-maintained id list. Add a game folder and it is covered immediately.
 */
const discovered = Object.entries(
  import.meta.glob<MetadataModule>('./*/metadata.ts', { eager: true }),
)
  .map(([path, module]) => ({
    path,
    directoryId: path.split('/')[1],
    metadata: module.metadata,
  }))
  .sort((left, right) =>
    left.directoryId < right.directoryId ? -1 : left.directoryId > right.directoryId ? 1 : 0,
  );
const indexDirectoryIds = Object.keys(import.meta.glob('./*/index.ts'))
  .map((path) => path.split('/')[1])
  .sort();

describe('built-in game metadata', () => {
  const games = gameRegistry.getAll();
  const ids = games.map((game) => game.id);

  it('auto-discovers every game folder', () => {
    expect(discovered.length).toBeGreaterThan(0);
    // The catalogue started with 19 games; auto-discovery must never lose one.
    expect(discovered.length).toBeGreaterThanOrEqual(19);
    expect(ids).toEqual(discovered.map((game) => game.metadata.id));
  });

  it('matches the directory name and the metadata exported by each game', () => {
    for (const { path, directoryId, metadata } of discovered) {
      expect(path).toMatch(/^\.\/[a-z0-9]+(?:-[a-z0-9]+)*\/metadata\.ts$/);
      expect(metadata.id).toBe(directoryId);
      expect(gameRegistry.has(directoryId)).toBe(true);
      expect(gameRegistry.get(directoryId)).toBe(metadata);
    }
  });

  it('has one index.ts per metadata.ts and vice versa', () => {
    expect(indexDirectoryIds).toEqual(discovered.map((game) => game.directoryId));
  });

  it('keeps a stable, duplicate-free order', () => {
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(ids.length);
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
        expect(getCategory(category)?.label.trim().length).toBeGreaterThan(0);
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
