import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'klondike',
  name: '纸牌接龙',
  description:
    '经典 Klondike 单人纸牌：把整副牌按花色从 A 到 K 收进四列基础牌堆。点击选牌再点目标列移动，双击把牌送上基础堆，抽 1 张或 3 张随你选择。',
  category: ['classic', 'casual'],
  thumbnail: cover,
  controls: [
    '点击一张明牌选中整组，再点目标列移动；再点一次取消选择',
    '双击（或连续点两下）牌面：可送入基础堆时自动送牌',
    '点击左下角牌堆抽牌；牌堆空时点击回收废牌',
    '撤销（U）、新局（N）、抽牌（D）；可切换抽 1 张 / 抽 3 张模式',
  ],
  featured: false,
};
