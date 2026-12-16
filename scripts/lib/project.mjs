/**
 * Shared, dependency-free helpers for the game scripts.
 *
 * The game catalogue is discovered from the file system (`src/games/<id>/`), so the
 * scripts only need to list folders, read source text and parse the category list.
 * No registry or metadata test rewriting happens here anymore: new games never touch
 * shared files, which keeps parallel game development conflict-free.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const GAME_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const GAME_TYPES = ['react', 'canvas', 'phaser'];

/** Folder names under src/games that are not games. */
export const RESERVED_GAME_IDS = new Set(['categories', 'registry']);

export function readProjectText(root, relativePath) {
  return readFileSync(join(root, relativePath), 'utf8');
}

/** Line number (1-based) for an index inside a source string. */
export function lineAt(source, index) {
  if (!Number.isFinite(index) || index < 0) return 1;
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source[i] === '\n') line += 1;
  }
  return line;
}

function categoryIdFromSource(source) {
  const start = source.indexOf('export const CATEGORIES');
  if (start === -1) return [];
  const arrayStart = source.indexOf('[', start);
  const arrayEnd = source.indexOf('];', arrayStart);
  if (arrayStart === -1 || arrayEnd === -1) return [];
  const body = source.slice(arrayStart, arrayEnd);
  return [...body.matchAll(/\bid\s*:\s*['"`]([a-z0-9-]+)['"`]/g)].map((match) => match[1]);
}

/** Valid category ids parsed from src/games/categories.ts. */
export function readCategoryIds(root) {
  const source = readProjectText(root, 'src/games/categories.ts');
  const ids = categoryIdFromSource(source);
  if (ids.length === 0) {
    throw new Error('无法从 src/games/categories.ts 解析分类列表');
  }
  return ids;
}

export function parseCategoryIds(source) {
  return categoryIdFromSource(source);
}

/**
 * Game directories under `src/games/`, sorted. Dot-prefixed staging folders are ignored.
 * A directory is a game by convention: it should contain metadata.ts and index.ts.
 */
export function listGameDirectories(root) {
  const gamesRoot = join(root, 'src/games');
  if (!existsSync(gamesRoot)) return [];
  return readdirSync(gamesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
}

/** Kebab-case id to a PascalCase class / file prefix (never starts with a digit). */
export function pascalName(id) {
  const pascal = id
    .split('-')
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
  return /^[0-9]/.test(pascal) ? `Game${pascal}` : pascal;
}
