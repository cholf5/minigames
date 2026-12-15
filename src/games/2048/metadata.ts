import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: '2048',
  name: '2048',
  description: '滑动合并相同数字的方块，步步为营合成 2048。规则简单，却越玩越考验布局与规划。',
  category: ['puzzle', 'casual', 'classic'],
  thumbnail: cover,
  controls: [
    '方向键 / WASD：向对应方向滑动方块',
    '触屏：在棋盘上向任意方向滑动',
    '点击 ↻ 或按 R：重新开始',
  ],
  featured: false,
};
