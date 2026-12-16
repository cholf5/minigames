import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'match-three',
  name: '宝石三消',
  description:
    '交换相邻宝石，凑齐三个或更多同色连线即可消除；4 连与 5 连会生成特殊宝石，连锁掉落能带来更高倍率。30 步内挑战目标分数。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '点击两块相邻宝石，或按住宝石向相邻方向拖动完成交换',
    '交换后必须形成 3 个及以上同色连线才生效，否则宝石会弹回',
    '方向键移动光标、Enter 选择 / 交换，H 提示，R 重新开始',
  ],
  featured: false,
};
