import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'penalty-kick',
  name: '点球大战',
  description:
    '夜场球场的五轮点球对决：先主罚，再守门。瞄准球门九宫格、选择轻推、标准或爆射，骗过门将；轮到防守时果断扑向一个方向。五轮战平进入突然死亡，挑战最佳连胜与最大分差。',
  category: ['casual', 'action'],
  thumbnail: cover,
  controls: [
    '射门：点击 / 轻点球门九宫格任意格子；键盘用方向键或 WASD 移动准星，空格 / 回车射门',
    '力度：点击底部的「轻推 / 标准 / 爆射」，或按 1 / 2 / 3 切换（爆射更难扑救，但可能打偏）',
    '扑救：防守时点击球门方向，或移动准星后按空格；扑对方向或相邻格子才能扑出',
    '五轮互射，平分进入突然死亡；任意时刻一方无法被追平即提前结束。空格 / 回车可再来一局',
  ],
  featured: false,
};
