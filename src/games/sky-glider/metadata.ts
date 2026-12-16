import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'sky-glider',
  name: '云间穿行',
  description:
    '暮色云海间的轻盈穿越：轻点或按空格，让小滑翔者拍翼爬升，松开则被重力带回。穿过浮空石柱之间发光的缝隙，每根 +1 分；每 10 分提速并收窄缺口，撞上石柱、草坡或云顶即告结束。刷新最高分，争取金羽、银羽或铜羽评价。',
  category: ['arcade', 'casual'],
  thumbnail: cover,
  controls: [
    '空格 / ↑ / W / 鼠标点击 / 触摸点按：拍翼上升，松开自然下落',
    '穿过浮空石柱之间的发光缺口，每通过一根 +1 分',
    '碰到石柱、底部草坡或顶部云界即结束本局',
    '每 10 分进入新的难度阶段：世界更快、缺口更窄、石柱更密',
    '点击或按空格开始 / 再来一局，R 或 ↻ 重开；顶部工具栏可暂停与继续',
  ],
  featured: false,
};
