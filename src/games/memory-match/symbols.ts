/** Original symbol set used on card faces. Purely presentational data — no DOM access. */
export interface SymbolDef {
  id: string;
  /** Chinese display name (used for accessible labels and match feedback). */
  label: string;
  /** Primary ink colour drawn on the light card face. */
  color: string;
}

/**
 * 18 distinct symbols. The hardest board (6×6) needs 18 pairs, so the list length
 * must stay at least as large as the largest difficulty's pair count.
 */
export const SYMBOLS: readonly SymbolDef[] = [
  { id: 'star', label: '星星', color: '#d97706' },
  { id: 'heart', label: '爱心', color: '#e11d48' },
  { id: 'moon', label: '月亮', color: '#7c3aed' },
  { id: 'sun', label: '太阳', color: '#ea580c' },
  { id: 'bolt', label: '闪电', color: '#ca8a04' },
  { id: 'leaf', label: '叶子', color: '#059669' },
  { id: 'cloud', label: '云朵', color: '#0284c7' },
  { id: 'droplet', label: '水滴', color: '#0891b2' },
  { id: 'flower', label: '花朵', color: '#db2777' },
  { id: 'diamond', label: '宝石', color: '#9333ea' },
  { id: 'crown', label: '皇冠', color: '#b45309' },
  { id: 'key', label: '钥匙', color: '#0d9488' },
  { id: 'bell', label: '铃铛', color: '#a16207' },
  { id: 'fish', label: '小鱼', color: '#0369a1' },
  { id: 'apple', label: '苹果', color: '#dc2626' },
  { id: 'tree', label: '小树', color: '#15803d' },
  { id: 'mushroom', label: '蘑菇', color: '#be123c' },
  { id: 'music', label: '音符', color: '#4f46e5' },
];

const SYMBOL_BY_ID: ReadonlyMap<string, SymbolDef> = new Map(
  SYMBOLS.map((symbol) => [symbol.id, symbol]),
);

export function getSymbol(id: string): SymbolDef | undefined {
  return SYMBOL_BY_ID.get(id);
}

export function getSymbolLabel(id: string): string {
  return SYMBOL_BY_ID.get(id)?.label ?? id;
}
