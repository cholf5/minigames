import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'snake-arena',
  name: '霓虹蛇王',
  description:
    '一条会穿屏环绕的霓虹长蛇在赛博竞技场中觅食：吃下珊瑚果实变长，金色果实带来高分与短暂冲刺，紫色护盾能挡下一次致命撞击。速度随长度与得分递增，霓虹障碍块也会不断出现。掌握转向节奏，别咬到自己。',
  category: ['arcade', 'action'],
  thumbnail: cover,
  controls: [
    '方向键 ↑↓←→ 或 WASD 转向，也可在画面滑动或使用虚拟方向键',
    '撞到四边会从对侧穿出（环绕边界）；蛇身与障碍块都不能碰',
    '珊瑚果实 +10 分、长度 +3；金色果实 +50 分、长度 +5 并短暂冲刺',
    '紫色护盾 +25 分，可抵消一次撞击并短暂无敌；速度随吃到的果实增加',
    '按空格 / Enter 开始或再来一局，R 或 ↻ 重开；顶部工具栏可暂停与继续',
  ],
  featured: false,
};
