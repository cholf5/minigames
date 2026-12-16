import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'street-hopper',
  name: '街道穿越',
  description:
    '夜色霓虹下的原创过街挑战：从人行道四向跳跃，躲开来回穿梭的车流，踩着顺流漂动的浮木渡过长河，再跳进顶部的发光港湾。五个港湾集满即过关，车速与河速逐关提升，三条生命与倒计时一起给你压力。',
  category: ['arcade', 'action'],
  thumbnail: cover,
  controls: [
    '方向键 ↑↓←→ 或 WASD 四向跳跃（每次跳一格）',
    '躲开马路上的车辆；过河时必须落在浮木上，随木漂移，漂出边界会落水',
    '顶部有 5 个港湾，每个只能进入一次，集满 5 个进入下一关',
    '生命 3 条，每条命有倒计时，超时、撞车或落水都会失去一条命',
    '手机可滑动屏幕跳跃，或使用底部虚拟方向键；空格 / 点击开始，R 重开，顶部工具栏暂停',
  ],
  featured: false,
};
