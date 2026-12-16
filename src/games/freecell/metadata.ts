import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'freecell',
  name: '空当接龙',
  description:
    '经典 FreeCell 单人纸牌：8 列全明牌、4 个自由格、4 个基础堆。把整副牌按花色从 A 收到 K，规划空位与列序，一步步拆开每一局。',
  category: ['classic', 'casual'],
  thumbnail: cover,
  controls: [
    '点击一张明牌选中它和下方的有序序列，再点目标列、自由格或基础堆移动',
    '多张牌一起移动需要足够空位，容量为（自由格 + 1）× 2^空列；空列本身不能当中转',
    '双击牌面或自由格里的牌：能送基础堆时自动送牌，否则尝试放进空自由格',
    '撤销（U）、新局（N）、自动收牌（A）；基础堆只接受同花色的下一张点数',
  ],
  featured: false,
};
