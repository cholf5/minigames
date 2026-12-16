/** 彩液分类的液体配色与中文名称（纯数据，UI 与可访问性标签共用）。 */

export interface LiquidColor {
  name: string;
  hex: string;
  /** 用于液面高光 / 光晕的柔和颜色。 */
  glow: string;
}

export const LIQUID_COLORS: readonly LiquidColor[] = [
  { name: '莓红', hex: '#f43f5e', glow: 'rgba(244, 63, 94, 0.55)' },
  { name: '蜜橙', hex: '#fb923c', glow: 'rgba(251, 146, 60, 0.55)' },
  { name: '柠黄', hex: '#facc15', glow: 'rgba(250, 204, 21, 0.5)' },
  { name: '翠绿', hex: '#4ade80', glow: 'rgba(74, 222, 128, 0.5)' },
  { name: '湖青', hex: '#22d3ee', glow: 'rgba(34, 211, 238, 0.5)' },
  { name: '天蓝', hex: '#60a5fa', glow: 'rgba(96, 165, 250, 0.55)' },
  { name: '薰紫', hex: '#a78bfa', glow: 'rgba(167, 139, 250, 0.55)' },
  { name: '品红', hex: '#e879f9', glow: 'rgba(232, 121, 249, 0.5)' },
  { name: '岩灰', hex: '#94a3b8', glow: 'rgba(148, 163, 184, 0.45)' },
  { name: '青柠', hex: '#a3e635', glow: 'rgba(163, 230, 53, 0.5)' },
];

export function liquidColor(index: number): LiquidColor {
  return LIQUID_COLORS[index] ?? LIQUID_COLORS[0]!;
}

export function liquidColorName(index: number): string {
  return liquidColor(index).name;
}
