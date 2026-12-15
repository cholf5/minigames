import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'sudoku',
  name: '数独',
  description:
    '经典 9×9 数独推理：根据已知数字在空格中填入 1–9，让每行、每列与每个 3×3 宫内的数字都不重复。简单 / 普通 / 困难 / 专家四档难度，笔记与提示辅助，挑战各档最快用时。',
  category: ['puzzle', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点格子选中，再用数字盘或键盘 1–9 填入数字',
    '方向键移动选中格；Delete / Backspace 擦除',
    'N 切换笔记模式，H 提示，Z 撤销，R 开始新局',
  ],
  featured: false,
};
