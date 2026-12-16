import type { GameMetadata } from '../core/GameModule';
import { CATEGORIES, getCategory, isCategoryId, type CategoryId } from './categories';

export type CategoryCounts = Record<CategoryId, number>;

/** Count games per category; a game listed twice in one category is counted once. */
export function countGamesByCategory(games: readonly GameMetadata[]): CategoryCounts {
  const counts = Object.fromEntries(
    CATEGORIES.map((category) => [category.id, 0]),
  ) as CategoryCounts;
  for (const game of games) {
    for (const id of new Set(game.category)) {
      if (isCategoryId(id)) counts[id] += 1;
    }
  }
  return counts;
}

export interface GameFilterOptions {
  query?: string;
  category?: string | null;
  favoritesOnly?: boolean;
  favoriteIds?: Iterable<string>;
}

export function normalizeQuery(query: string): string {
  return query.trim().toLowerCase();
}

function matchesQuery(game: GameMetadata, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  return (
    game.name.toLowerCase().includes(normalizedQuery) ||
    game.description.toLowerCase().includes(normalizedQuery) ||
    game.id.toLowerCase().includes(normalizedQuery)
  );
}

/**
 * Filters games by search text, category and favorites. All provided conditions must match
 * (logical AND); an empty or omitted condition does not restrict the result.
 */
export function filterGames(
  games: readonly GameMetadata[],
  options: GameFilterOptions = {},
): GameMetadata[] {
  const normalizedQuery = normalizeQuery(options.query ?? '');
  const category = options.category ?? null;
  const favoritesOnly = options.favoritesOnly ?? false;
  const favoriteIds = new Set(options.favoriteIds ?? []);

  return games.filter((game) => {
    if (category && !game.category.includes(category)) return false;
    if (favoritesOnly && !favoriteIds.has(game.id)) return false;
    return matchesQuery(game, normalizedQuery);
  });
}

export function hasActiveFilters(options: GameFilterOptions = {}): boolean {
  return (
    normalizeQuery(options.query ?? '').length > 0 ||
    Boolean(options.category) ||
    Boolean(options.favoritesOnly)
  );
}

/** Human-readable active filter labels for the result summary line. */
export function describeFilters(options: GameFilterOptions = {}): string[] {
  const parts: string[] = [];
  const query = (options.query ?? '').trim();
  if (query) parts.push(`搜索 “${query}”`);
  if (options.category) {
    const category = getCategory(options.category);
    parts.push(`分类：${category ? category.label : options.category}`);
  }
  if (options.favoritesOnly) parts.push('仅看收藏');
  return parts;
}
