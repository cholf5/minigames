import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'minesweeper',
  name: 'Minesweeper',
  description: '翻开方格避开地雷，用数字推断雷的位置并插旗标记，支持三种经典难度。',
  category: ['puzzle', 'strategy', 'classic'],
  thumbnail: cover,
  controls: [
    '左键 / 轻点：翻开方格',
    '右键 / 长按 / 插旗模式：标记地雷',
    '点击已翻开的数字：快速翻开周围方格',
  ],
};
