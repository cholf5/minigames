/**
 * Original Mahjong Solitaire tile catalogue.
 *
 * Chinese numerals and wind / dragon / flower glyphs are drawn with the system font;
 * dot and bamboo faces are built from SVG geometry in `MahjongGlyph.tsx`. Nothing here
 * depends on a browser, so the catalogue can be unit-tested in Node.
 */

export type SymbolKind = 'dots' | 'bamboo' | 'characters' | 'wind' | 'dragon' | 'flower' | 'season';

export interface SymbolDef {
  /** Stable id used on tiles and in saved data, e.g. `"dots-3"`. */
  readonly id: string;
  readonly kind: SymbolKind;
  /** Ordered value inside the kind (1-based). */
  readonly value: number;
  /** Chinese accessible name, e.g. `"三筒"`. */
  readonly label: string;
  /** Primary glyph for the text-based faces. */
  readonly glyph: string;
  /** Secondary glyph (the 萬 mark under character tiles). */
  readonly sub?: string;
  /** Bonus flower / season tiles only appear twice in a deck. */
  readonly bonus: boolean;
}

const NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

function numeral(value: number): string {
  return NUMERALS[value - 1] ?? String(value);
}

const DOTS: readonly SymbolDef[] = Array.from({ length: 9 }, (_, index) => {
  const value = index + 1;
  return {
    id: `dots-${value}`,
    kind: 'dots',
    value,
    label: `${numeral(value)}筒`,
    glyph: numeral(value),
    bonus: false,
  };
});

const BAMBOO: readonly SymbolDef[] = Array.from({ length: 9 }, (_, index) => {
  const value = index + 1;
  return {
    id: `bamboo-${value}`,
    kind: 'bamboo',
    value,
    label: `${numeral(value)}条`,
    glyph: numeral(value),
    bonus: false,
  };
});

const CHARACTERS: readonly SymbolDef[] = Array.from({ length: 9 }, (_, index) => {
  const value = index + 1;
  return {
    id: `characters-${value}`,
    kind: 'characters',
    value,
    label: `${numeral(value)}万`,
    glyph: numeral(value),
    sub: '萬',
    bonus: false,
  };
});

const WINDS: readonly SymbolDef[] = [
  { id: 'wind-east', kind: 'wind', value: 1, label: '东风', glyph: '東', bonus: false },
  { id: 'wind-south', kind: 'wind', value: 2, label: '南风', glyph: '南', bonus: false },
  { id: 'wind-west', kind: 'wind', value: 3, label: '西风', glyph: '西', bonus: false },
  { id: 'wind-north', kind: 'wind', value: 4, label: '北风', glyph: '北', bonus: false },
];

const DRAGONS: readonly SymbolDef[] = [
  { id: 'dragon-red', kind: 'dragon', value: 1, label: '红中', glyph: '中', bonus: false },
  { id: 'dragon-green', kind: 'dragon', value: 2, label: '发财', glyph: '發', bonus: false },
  { id: 'dragon-white', kind: 'dragon', value: 3, label: '白板', glyph: '白', bonus: false },
];

const FLOWERS: readonly SymbolDef[] = [
  { id: 'flower-plum', kind: 'flower', value: 1, label: '梅花', glyph: '梅', bonus: true },
  { id: 'flower-orchid', kind: 'flower', value: 2, label: '兰花', glyph: '蘭', bonus: true },
  { id: 'flower-bamboo', kind: 'flower', value: 3, label: '翠竹', glyph: '竹', bonus: true },
  { id: 'flower-chrysanthemum', kind: 'flower', value: 4, label: '菊花', glyph: '菊', bonus: true },
];

const SEASONS: readonly SymbolDef[] = [
  { id: 'season-spring', kind: 'season', value: 1, label: '春季', glyph: '春', bonus: true },
  { id: 'season-summer', kind: 'season', value: 2, label: '夏季', glyph: '夏', bonus: true },
  { id: 'season-autumn', kind: 'season', value: 3, label: '秋季', glyph: '秋', bonus: true },
  { id: 'season-winter', kind: 'season', value: 4, label: '冬季', glyph: '冬', bonus: true },
];

/** 34 standard kinds: dots, bamboo, characters, winds and dragons. */
export const MAIN_SYMBOLS: readonly SymbolDef[] = [
  ...DOTS,
  ...BAMBOO,
  ...CHARACTERS,
  ...WINDS,
  ...DRAGONS,
];

/** Eight bonus kinds: four flowers and four seasons. */
export const BONUS_SYMBOLS: readonly SymbolDef[] = [...FLOWERS, ...SEASONS];

export const SYMBOLS: readonly SymbolDef[] = [...MAIN_SYMBOLS, ...BONUS_SYMBOLS];

export const MAIN_SYMBOL_IDS: readonly string[] = MAIN_SYMBOLS.map((symbol) => symbol.id);
export const BONUS_SYMBOL_IDS: readonly string[] = BONUS_SYMBOLS.map((symbol) => symbol.id);
export const SYMBOL_IDS: readonly string[] = SYMBOLS.map((symbol) => symbol.id);

const SYMBOL_BY_ID: ReadonlyMap<string, SymbolDef> = new Map(
  SYMBOLS.map((symbol) => [symbol.id, symbol]),
);

export function getSymbol(id: string): SymbolDef | undefined {
  return SYMBOL_BY_ID.get(id);
}

/** Accessible description including the kind group, e.g. `"三筒，筒子牌"`. */
export function describeSymbol(id: string): string {
  const symbol = getSymbol(id);
  if (!symbol) return id;
  const group: Record<SymbolKind, string> = {
    dots: '筒子牌',
    bamboo: '条子牌',
    characters: '万字牌',
    wind: '风牌',
    dragon: '箭牌',
    flower: '花牌',
    season: '季牌',
  };
  return `${symbol.label}，${group[symbol.kind]}`;
}
