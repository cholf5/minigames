import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'piano-tiles',
  name: '节奏点击',
  description:
    '四条霓虹轨道上不断落下音块，在音块抵达判定线的瞬间点按对应轨道。连击越高得分倍率越高，速度和双轨同时出现会逐步提升，错过或误击三次便结束本局。',
  category: ['casual', 'action'],
  thumbnail: cover,
  controls: [
    '点击 / 触摸轨道，在音块落到判定线时点按；也可用键盘 D / F / J / K 或 1–4',
    '命中判定分为「完美」与「良好」，连续命中会累积连击并提升得分倍率',
    '错过音块或提前误击会损失一颗心，三颗心耗尽本局结束',
    '速度随音块数量逐步加快，最高分与最佳连击会自动保存',
  ],
  featured: false,
};
