import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'kakuro',
  name: '数和',
  description:
    '原创纸墨水晶数字盘：在 5×5、6×6 或 7×7 的盘面上填入 1–9，让每一段横向与纵向连续白格的数字之和等于线索、且同一段内不重复。入门 / 标准 / 挑战三档内置唯一解题库，支持候选笔记、撤销、提示、计时与最佳用时挑战。',
  category: ['puzzle'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点白格选中，再用下方数字键或键盘 1–9 填入；重复输入同一数字可取消，Backspace / Delete 擦除',
    '方向键移动到相邻白格（自动跳过黑格）；N 切换笔记模式，笔记时点数字记录候选',
    'H 提示（填一格并计数），Z 撤销，R 重置本关；顶部可切换难度或换一题',
  ],
  featured: false,
};
