import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'snake',
  name: 'Snake',
  description: '操控不断变长的小蛇吞下果实，避开墙壁和自己的身体，挑战更高分数。',
  category: ['arcade', 'classic', 'casual'],
  thumbnail: cover,
  controls: ['方向键 / WASD 移动', '触屏滑动或使用虚拟方向键', 'Enter 重新开始'],
  featured: true,
};
