/**
 * 密码破译的原创色板：8 种高区分度颜色，每种色珠带一个独立图形记号，
 * 这样即使色觉不同也能靠图形分辨（色珠 / 历史记录 / 结算都会渲染图形）。
 */

export type BeadGlyph =
  'dot' | 'triangle' | 'square' | 'diamond' | 'star' | 'plus' | 'hexagon' | 'moon';

export interface PaletteColor {
  id: number;
  name: string;
  hex: string;
  /** 色珠内部图形颜色，保证与底色有足够对比。 */
  ink: string;
  glyph: BeadGlyph;
}

export const PALETTE: readonly PaletteColor[] = [
  { id: 0, name: '绯红', hex: '#ff5f6d', ink: '#33060c', glyph: 'dot' },
  { id: 1, name: '琥珀', hex: '#ffb02e', ink: '#3a2400', glyph: 'triangle' },
  { id: 2, name: '青柠', hex: '#a6dc4f', ink: '#1a2b00', glyph: 'square' },
  { id: 3, name: '翡翠', hex: '#2fd08a', ink: '#032419', glyph: 'diamond' },
  { id: 4, name: '湖蓝', hex: '#33bdf0', ink: '#03202f', glyph: 'star' },
  { id: 5, name: '靛蓝', hex: '#4f61ea', ink: '#f5f7ff', glyph: 'plus' },
  { id: 6, name: '紫晶', hex: '#8b4be0', ink: '#fbf5ff', glyph: 'hexagon' },
  { id: 7, name: '玫红', hex: '#f25fa5', ink: '#3a0620', glyph: 'moon' },
];

export function paletteColor(id: number): PaletteColor | undefined {
  return Number.isInteger(id) && id >= 0 && id < PALETTE.length ? PALETTE[id] : undefined;
}

export function paletteName(id: number): string {
  return paletteColor(id)?.name ?? `颜色 ${id + 1}`;
}
