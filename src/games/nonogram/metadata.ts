import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'nonogram',
  name: '数织',
  description:
    '根据每一行与每一列的数字线索，推理出隐藏的像素画：连在一起的数字代表一段连续的色块。10 幅原创像素图案由 5×5 入门到 15×15 挑战，标记、提示、计时与每关最佳用时一应俱全。',
  category: ['puzzle', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点格子填色，再次点击取消',
    '右键或长按格子标记 ✕（表示确定为空），也可切换「标记」模式',
    '方向键移动光标，空格填色，X 标记，H 提示，R 重玩本关',
  ],
  featured: false,
};
