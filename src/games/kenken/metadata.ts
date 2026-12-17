import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'kenken',
  name: '聪明格',
  description:
    '原创算术数独：在 4×4 或 6×6 网格里填入 1–N，让每行每列都不重复，并满足每个粗线笼子的加减乘除目标。入门 / 标准 / 困难三档均有唯一解，支持笔记、撤销、提示与最佳用时挑战。',
  category: ['puzzle'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点格子选中，再用下方数字键或键盘 1–6 填入；重复输入同一数字可取消，Backspace / Delete 擦除',
    '方向键移动选中格；N 切换笔记模式，笔记时点数字记录候选',
    'H 提示（填一格并计数），Z 撤销，R 重置本关；顶部可切换难度或换一题',
  ],
  featured: false,
};
