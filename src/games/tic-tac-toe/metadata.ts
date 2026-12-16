import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'tic-tac-toe',
  name: '井字棋',
  description:
    '经典 3×3 井字棋，X 先落子，横、竖或斜向先连成三子者获胜。可在简单 / 普通 / 困难三档电脑对手之间切换，也能本地双人对弈；电脑会在思考后落子，困难模式几乎不会给你可乘之机。',
  category: ['classic', 'strategy'],
  thumbnail: cover,
  controls: [
    '点击 / 触摸任意空格落子；X 先手，双方轮流落子',
    '键盘数字键 1–9 对应九宫格从左到右、从上到下的格子，R 键重新开始',
    '人机模式可选简单 / 普通 / 困难，以及执 X 先手或执 O 后手',
    '三子连线即获胜，获胜的三格会高亮；棋盘下满且无人连线则为平局，可随时再来一局',
  ],
  featured: false,
};
