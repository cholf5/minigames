import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'gomoku',
  name: '五子棋',
  description:
    '15×15 经典棋盘，黑棋先行，横、竖、斜任意方向先连成五子者获胜。支持人机对战（三档难度、可选先后手）与本地双人，随时悔棋再来一局。',
  category: ['strategy', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 触摸棋盘交叉点落子，黑棋先行',
    '人机模式可选择执黑先行或执白后手，以及简单 / 普通 / 困难难度',
    '悔棋：人机回退到你上一步，双人回退两步；支持重新开始',
  ],
  featured: false,
};
