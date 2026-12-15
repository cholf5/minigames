import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'memory-match',
  name: '记忆翻牌',
  description:
    '翻开卡片记住图案，每次翻两张寻找相同的一对；用最少步数与最短用时配对所有卡片，支持简单、普通、困难三档难度。',
  category: ['casual', 'puzzle'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点卡片：翻开卡片',
    '每次翻开两张，图案相同配对成功，不同则短暂展示后翻回',
    '点击难度切换牌桌；点击 ↻ 或按 R 重新开始',
  ],
  featured: false,
};
