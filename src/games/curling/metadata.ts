import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'curling',
  name: '冰壶挑战',
  description:
    '在发光的冰面上完成 8 壶挑战：按住蓄力、选择左旋或右旋、松手投壶，滑动时擦冰可以加速并收直弧线。把冰壶送进靶心环区得分，撞开对手壶位的同时别把自己的壶顶出界。',
  category: ['casual', 'classic'],
  thumbnail: cover,
  controls: [
    '鼠标：移动瞄准，按住左键蓄力，松开投壶',
    '触摸：按住场地拖动瞄准并蓄力，松手投壶；滑动时按住屏幕擦冰',
    '键盘：← / → 或 A / D 调整方向，Z / X 切换左旋 / 右旋，按住空格蓄力、松开投壶',
    '滑动中按住空格擦冰：让冰壶滑得更远、弧线更直，但每次投壶的擦冰体力有限',
    '8 壶投完后按场上冰壶所在环区累计得分（靶心 4 分）；最高分刷新后自动保存',
  ],
  featured: false,
};
