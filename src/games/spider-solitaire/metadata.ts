import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'spider-solitaire',
  name: '蜘蛛纸牌',
  description:
    '经典蜘蛛纸牌：两副牌、十列牌桌，把同花色的 K 到 A 依次收齐。单张牌可落在任意大一点的牌上，成组移动需同花色连续；三档花色难度、计时、步数与最佳记录。',
  category: ['classic', 'casual'],
  thumbnail: cover,
  controls: [
    '点击一张明牌选中它和下方的同花色连续序列，再点目标列移动；再点一次取消选择',
    '单张牌可放在任意比它大 1 点的明牌上；多张牌一起移动必须是同花色连续递减序列',
    '点击牌堆每列发一张牌；有空列时必须先把空列填满才能发牌',
    '同花色 K→A 会自动成套移出；撤销（U）、新局（N）、提示（H）、取消选择（Esc）',
  ],
  featured: false,
};
