import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'neon-dodge',
  name: '霓虹躲避',
  description:
    '在霓虹网格竞技场中穿梭求生：躲开倾泻的弹幕、追踪光球、扫射激光、旋转刀轮与带缺口的冲击环，收集能量球与护盾道具。擦弹与收集累积连击倍率，每 18 秒进入更难的一波，看看你能坚持多久。',
  category: ['arcade', 'action'],
  thumbnail: cover,
  controls: [
    '方向键 ↑↓←→ 或 WASD 移动，也可用鼠标移动 / 触摸拖动（跟手不跳）',
    '躲开或吸收霓虹弹幕与障碍：受击失去 1 条命并短暂无敌，3 条命用尽游戏结束',
    '收集能量球（+40 分、能量 +25，满能量获得护盾）与护盾道具（+80 分、3.5 秒护盾）',
    '生存每秒 +12 分、擦弹 +6 分（均受连击倍率加成）；擦弹和收集累积连击，每 4 层提升 1 倍得分倍率（最高 ×5），每 18 秒进入更难的一波',
    '按空格 / Enter 开始或再来一局，R 或 ↻ 重开；顶部工具栏可暂停与继续',
  ],
  featured: false,
};
