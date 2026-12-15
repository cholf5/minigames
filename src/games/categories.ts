export type CategoryId = 'arcade' | 'puzzle' | 'action' | 'strategy' | 'casual' | 'classic';

export interface CategoryInfo {
  id: CategoryId;
  /** English display name. */
  name: string;
  /** Chinese label. */
  label: string;
}

/** All categories available to games. UI reads from this list — never hardcode categories in components. */
export const CATEGORIES: readonly CategoryInfo[] = [
  { id: 'arcade', name: 'Arcade', label: '街机' },
  { id: 'puzzle', name: 'Puzzle', label: '益智' },
  { id: 'action', name: 'Action', label: '动作' },
  { id: 'strategy', name: 'Strategy', label: '策略' },
  { id: 'casual', name: 'Casual', label: '休闲' },
  { id: 'classic', name: 'Classic', label: '经典' },
];

const CATEGORY_MAP: ReadonlyMap<string, CategoryInfo> = new Map(
  CATEGORIES.map((category) => [category.id, category]),
);

export function isCategoryId(value: string): value is CategoryId {
  return CATEGORY_MAP.has(value);
}

export function getCategory(id: string): CategoryInfo | undefined {
  return CATEGORY_MAP.get(id);
}
