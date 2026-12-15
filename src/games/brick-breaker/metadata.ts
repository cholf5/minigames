import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'brick-breaker',
  name: '砖块爆破',
  description:
    '左右移动挡板弹射小球，击碎多段血量的彩色砖块。三个原创关卡逐级加速，考验落点与角度控制。',
  category: ['arcade', 'action'],
  thumbnail: cover,
  controls: [
    '鼠标 / 触摸拖动，或按 ← → / A D 移动挡板',
    '空格键 / 点击 / 触摸屏幕发球',
    '清空全部砖块进入下一关，球速逐关提升',
  ],
  featured: false,
};
