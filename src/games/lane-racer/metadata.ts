import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'lane-racer',
  name: '霓虹车道',
  description:
    '驾驶霓虹跑车冲进赛博夜城的高速公路：车辆自动加速，你只需左右变道，躲开慢速轿车、灵活双门跑车、厢式货车与宽体大卡车。随距离推进，公路从 3 车道拓宽到 4、5 车道，车流更密、速度更快；贴身超车会获得擦车加分。用距离、擦车奖励冲击最高分与最远距离。',
  category: ['action', 'arcade'],
  thumbnail: cover,
  controls: [
    '方向键 ← → 或 A D 变道；手机可左右滑动、点击左右半屏或使用底部左右按钮',
    '车辆自动前进并持续加速，撞上任意车辆立即结束本局',
    '贴着车流擦身而过可获得擦车加分（每辆车只计一次）',
    '行驶距离从 3 车道开始逐步拓宽到 5 车道，车流密度与速度同步提升',
    '空格 / Enter 开始或再来一局，R 或 ↻ 重开；顶部工具栏可暂停与继续',
  ],
  featured: false,
};
