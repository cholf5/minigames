import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'basketball',
  name: '投篮挑战',
  description:
    '霓虹街球场上的 60 秒投篮挑战：按住球场朝篮筐拖动、松手出手，球会沿抛物线飞向篮筐。命中、三分与空心入网都能得分，连续命中还能叠加连击奖励，挑战刷新自己的最高分。',
  category: ['casual', 'action'],
  thumbnail: cover,
  controls: [
    '鼠标 / 触摸：按住球场任意位置，朝篮筐方向拖动，松手投篮（拖得越远力量越大）',
    '键盘：← / → 调整出手角度，↑ / ↓ 调整力量，空格 / Enter 投篮',
    '空心入网（不碰篮圈与篮板）额外加分，连续命中叠加连击奖励',
    '60 秒限时，时间到后结算；点击「再来一局」或按空格重新开始',
  ],
  featured: false,
};
