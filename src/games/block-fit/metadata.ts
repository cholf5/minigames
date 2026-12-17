import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'block-fit',
  name: '方块拼图',
  description:
    '把一组形状各异的彩色多连方块恰好铺满带障碍的目标棋盘：拖动或点格放置，旋转、翻转、拿起与撤销一应俱全，不能重叠、不能越界，也不能压到障碍块。12 个原创关卡由 4×4 入门到 8×8 挑战，带唯一参考解、提示、计时与最佳纪录，进度自动保存。',
  category: ['puzzle'],
  thumbnail: cover,
  controls: [
    '从托盘拖动方块到棋盘，松手自动吸附；绿色预览表示可以放下，红色表示越界、压到障碍或重叠',
    '先点选托盘里的方块，再点棋盘格子放置；按 R / E 顺时针旋转，Q / Shift+R 逆时针旋转，F 翻转',
    '方向键 / WASD 移动落点光标（选中已放置的方块时直接移动它），空格 / 回车放置或拿起，Esc 取消选中',
    '数字键 1–9 快速选块，Tab / Shift+Tab 切换方块；点击棋盘上已放置的方块可拿起，U 撤销，H 提示，C 清空',
  ],
  featured: false,
};
