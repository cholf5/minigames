import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'mahjong-solitaire',
  name: '麻将纸牌',
  description:
    '经典麻将消牌玩法：从层层堆叠的牌山里找出两张相同的「自由牌」——上方没有压牌、左右至少有一侧空着——点击配对消除。清理顶层才能挖出下面的牌，死局会自动重排；在计时中清空整座牌山，刷新每档难度的最快用时。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点两张相同且自由（上方无牌、左右至少一侧空）的牌进行消除',
    '上层牌会压住下方的牌，先清空遮挡才能继续往下挖',
    '提示 3 次高亮一对可消牌，洗牌 3 次重排剩余牌面；无对可消时会自动重排',
    '按 R 重新开始；暂停时计时与选牌会一起冻结',
  ],
  featured: false,
};
