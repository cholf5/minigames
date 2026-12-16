import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'slitherlink',
  name: '数回',
  description:
    '经典 Slitherlink 逻辑谜题：沿着点阵画出一条唯一的闭合环。格中的数字表示它四周属于环的边数，每个点只能接 0 或 2 条线。10 个 5×5 至 7×7 的原创谜题，配有提示、撤销、计时与每关最佳成绩。',
  category: ['puzzle', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点一条边循环切换：空 → 线 → 叉',
    '数字表示该格四周的线条数；线不能分叉，最终要连成一个闭合环',
    'H 提示，Z 撤销，R 重置，N 下一题；也可点击题目列表直接换题',
  ],
  featured: false,
};
