import type { Gem, GemKind, SpecialKind } from './engine';

export const GEM_KIND_LABELS: Record<GemKind, string> = {
  ruby: '红宝石',
  amber: '黄玉',
  emerald: '祖母绿',
  sapphire: '蓝宝石',
  amethyst: '紫水晶',
  diamond: '钻石',
};

export const SPECIAL_LABELS: Record<SpecialKind, string> = {
  'line-row': '横排宝石',
  'line-col': '竖列宝石',
  bomb: '炸弹宝石',
};

export function gemLabel(gem: Pick<Gem, 'kind' | 'special'>): string {
  return `${GEM_KIND_LABELS[gem.kind]}${gem.special ? `（${SPECIAL_LABELS[gem.special]}）` : ''}`;
}

/**
 * 原创宝石外观：只用 CSS 渐变、切面与高光，形状 / 配色完全由 styles.css 控制。
 * 特殊宝石在切面上叠加横排 / 竖列光束或炸弹星芒。
 */
export function GemSprite({ gem }: { gem: Pick<Gem, 'kind' | 'special'> }) {
  return (
    <span className="mt3-face" data-kind={gem.kind} data-special={gem.special ?? undefined}>
      <span className="mt3-facets" aria-hidden="true" />
      <span className="mt3-shine" aria-hidden="true" />
      <span className="mt3-spark" aria-hidden="true" />
      {gem.special && (
        <span className="mt3-special" data-special={gem.special} aria-hidden="true" />
      )}
    </span>
  );
}
