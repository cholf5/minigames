import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'tetris',
  name: 'Tetris',
  description: '旋转并摆放不断落下的七种方块，填满整行即可消除，速度会随等级提升越来越快。',
  category: ['puzzle', 'arcade', 'classic'],
  thumbnail: cover,
  controls: [
    '← → / A D 左右移动',
    '↑ / X / W 顺时针旋转，Z 逆时针旋转',
    '↓ / S 软降，空格硬降',
    '触屏使用底部按钮操作',
  ],
  featured: true,
};
