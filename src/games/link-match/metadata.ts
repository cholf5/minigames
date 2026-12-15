import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'link-match',
  name: '连连看',
  description:
    '找出两张相同图案的牌，用不超过两个拐点的路径把它们连起来消除；路径可穿过空白格或绕到棋盘外圈，在倒计时内清空全部牌面即可获胜。',
  category: ['casual', 'puzzle'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点两张图案相同的牌：路径拐点不超过 2 个即可消除并显示连线',
    '连线可穿过空白格，也可绕到棋盘外圈',
    '点击难度 / 提示 / 洗牌 / 重新开始按钮；按 R 重新开始',
  ],
  featured: false,
};
