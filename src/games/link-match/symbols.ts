/** Original symbol set used on Link Match tiles. Purely presentational data — no DOM access. */
export interface SymbolDef {
  id: string;
  /** Chinese display name (used for accessible labels). */
  label: string;
  /** Primary ink colour drawn on the tile face. */
  color: string;
  /** Light pastel tint mixed from `color`, used as the tile face background. */
  tint: string;
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((part) => part + part)
          .join('')
      : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function toHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');
}

/** Mixes `color` toward `base` by `amount` (0 keeps color, 1 returns base). */
export function mixHex(color: string, base: string, amount: number): string {
  const [r1, g1, b1] = parseHex(color);
  const [r2, g2, b2] = parseHex(base);
  const t = Math.max(0, Math.min(1, amount));
  return `#${toHex(r1 + (r2 - r1) * t)}${toHex(g1 + (g2 - g1) * t)}${toHex(b1 + (b2 - b1) * t)}`;
}

function defineSymbol(id: string, label: string, color: string): SymbolDef {
  return { id, label, color, tint: mixHex(color, '#fff8ec', 0.84) };
}

/**
 * 24 distinct symbols. The hardest board (12×10, 60 pairs) uses all 24 kinds and needs
 * at least this many entries in the list.
 */
export const SYMBOLS: readonly SymbolDef[] = [
  defineSymbol('planet', '星球', '#f97316'),
  defineSymbol('comet', '彗星', '#38bdf8'),
  defineSymbol('rocket', '火箭', '#ef4444'),
  defineSymbol('ufo', '飞碟', '#22c55e'),
  defineSymbol('crystal', '水晶', '#a855f7'),
  defineSymbol('prism', '棱镜', '#ec4899'),
  defineSymbol('hexagon', '六角', '#eab308'),
  defineSymbol('spiral', '漩涡', '#14b8a6'),
  defineSymbol('feather', '羽毛', '#60a5fa'),
  defineSymbol('shell', '贝壳', '#fb7185'),
  defineSymbol('coral', '珊瑚', '#f472b6'),
  defineSymbol('anchor', '船锚', '#818cf8'),
  defineSymbol('compass', '指南针', '#059669'),
  defineSymbol('lantern', '灯笼', '#f59e0b'),
  defineSymbol('kite', '风筝', '#d946ef'),
  defineSymbol('wave', '海浪', '#0ea5e9'),
  defineSymbol('flame', '火焰', '#f87171'),
  defineSymbol('snowflake', '雪花', '#22d3ee'),
  defineSymbol('clover', '四叶草', '#16a34a'),
  defineSymbol('acorn', '橡果', '#b45309'),
  defineSymbol('candy', '糖果', '#e11d48'),
  defineSymbol('dice', '骰子', '#64748b'),
  defineSymbol('mountain', '山峰', '#0d9488'),
  defineSymbol('rainbow', '彩虹', '#7c3aed'),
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
