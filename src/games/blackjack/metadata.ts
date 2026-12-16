import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'blackjack',
  name: '21 点',
  description:
    '经典 Blackjack 21 点：用纯虚拟筹码下注，与庄家比点数。要牌、停牌或加倍，首两张 21 点按 3:2 赔付，庄家 17 点停牌。余额、最佳战绩与最近对局都会本地保存。',
  category: ['casual', 'classic'],
  thumbnail: cover,
  controls: [
    '点击筹码下注，再点「发牌」；可随时「清空」取回注码',
    '要牌（H）、停牌（B）、加倍（D，仅首两张牌且余额足够）',
    'A 可当 1 或 11；Blackjack 按 3:2 赔付，零头舍去',
    '庄家在 17 点停牌（含软 17），低于 17 继续补牌；平局退回注码',
    '四副牌合成牌靴，剩余不多时自动重洗；余额低于 10 可重置为 1,000 虚拟筹码',
    '全部筹码均为虚拟，不涉及真实货币',
  ],
  featured: false,
};
