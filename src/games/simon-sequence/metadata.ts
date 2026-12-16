import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'simon-sequence',
  name: '声光记忆',
  description:
    '四个色块依次亮起并发出不同音色，记住节奏后按顺序复现；每答对一关多一步、回放也越来越快，挑战自己最长的记忆序列。',
  category: ['casual', 'puzzle'],
  thumbnail: cover,
  controls: [
    '点击「开始游戏」，先观看四个色块依次亮起并聆听音色',
    '按亮起的顺序点击色块复现；点错即本局结束',
    '键盘 1–4 或 Q / W / E / R 对应四个色块，空格可重播序列',
    '每完成一关序列加长一步、回放速度加快；难度与反向模式可在开始界面切换',
  ],
  featured: false,
};
