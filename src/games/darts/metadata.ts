import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'darts',
  name: '飞镖挑战',
  description:
    '酒馆霓虹飞镖盘上的 15 镖冲刺赛：5 回合、每回合 3 镖，瞄准后按住蓄力稳住手腕，松手投镖。单倍、双倍、三倍与 25/50 靶心都按标准规则计分，挑战最高总分。',
  category: ['casual', 'action'],
  thumbnail: cover,
  controls: [
    '鼠标 / 触摸：移动瞄准十字，按住蓄力稳定、松手投镖',
    '方向键或 WASD 移动瞄准，按住空格蓄力、松开发射',
    '空格 / Enter 开始挑战；结束后点击或按空格再来一局',
    'R 或工具栏「↻ 重开」重新开始，顶部可切换简单 / 普通 / 困难',
  ],
  featured: false,
};
