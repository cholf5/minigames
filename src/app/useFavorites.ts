import { useCallback, useEffect, useMemo, useState } from 'react';
import { favorites as favoritesStore } from '../core/Favorites';

export interface FavoritesState {
  favoriteIds: string[];
  favoriteSet: ReadonlySet<string>;
  isFavorite: (gameId: string) => boolean;
  toggleFavorite: (gameId: string) => void;
}

/** React binding for the favorites store: stays in sync across components and clears. */
export function useFavorites(): FavoritesState {
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => favoritesStore.list());

  useEffect(() => {
    const unsubscribe = favoritesStore.subscribe(() => setFavoriteIds(favoritesStore.list()));
    return unsubscribe;
  }, []);

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const isFavorite = useCallback((gameId: string) => favoriteSet.has(gameId), [favoriteSet]);
  const toggleFavorite = useCallback((gameId: string) => {
    favoritesStore.toggle(gameId);
  }, []);

  return { favoriteIds, favoriteSet, isFavorite, toggleFavorite };
}
