import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'endless-runner',
  name: '星尘快跑',
  description:
    '在星尘带上不停奔跑：跳过补给箱与晶刺，滑铲穿过低空横梁与巡逻无人机，用二段跳越过高大的晶墙，顺便收集一路上的星币。速度会随距离越来越快，障碍组合也越来越密，撞上任何障碍都会立即结束。',
  category: ['arcade', 'action'],
  thumbnail: cover,
  controls: [
    '空格 / ↑ / W 跳跃，空中再按一次二段跳；提前松开可跳得更低',
    '↓ / S 滑铲躲过高悬横梁与无人机，空中按下快速落地',
    '鼠标点击或触屏点按跳跃，向下滑动或点按「滑铲」按钮滑铲',
    '收集金币每枚 +10 分，得分还随奔跑距离增长；最高分与最远距离会保存在本地',
    '点按 / 空格开始或再来一局，R 或右上角 ↻ 重开；顶部工具栏可暂停与继续',
  ],
  featured: false,
};
