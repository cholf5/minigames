import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'archery',
  name: '射箭挑战',
  description:
    '晴空草坡上的 10 箭射术挑战：瞄准 40 米外的十环靶，按住拉弓、松手放箭，箭矢会沿抛物线飞出并被侧风吹偏。拉满弓可以压住风偏，但拉得太久手臂会抖；每箭命中环数即得分，挑战刷新最高总分。',
  category: ['casual', 'action'],
  thumbnail: cover,
  controls: [
    '鼠标 / 触摸：移动准星瞄准靶面，按住拉弓蓄力，松手射箭',
    '方向键或 WASD 微调准星，按住空格拉弓、松开射箭',
    '风向左 / 右会吹偏箭矢，瞄准时把准星往迎风侧带一点',
    '空格 / Enter 开始挑战；结束后点击或按空格再来一局，R 重开',
  ],
  featured: false,
};
