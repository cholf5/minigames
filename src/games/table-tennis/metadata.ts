import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'table-tennis',
  name: '乒乓球',
  description:
    '经典街机乒乓球对决：控制挡板迎击来球，撞击位置决定反弹角度，每一次来回都会让球速更快。三档电脑难度，先得 7 分者获胜。',
  category: ['arcade', 'classic'],
  thumbnail: cover,
  controls: [
    'W / S 或 ↑ / ↓ 移动挡板（竖屏为 ← / → 或 A / D）',
    '鼠标移动或触摸拖动可直接控制挡板位置',
    '点击顶部切换难度（会重新开局），点击 ↻ 或按 R 重新开始',
    '先得 7 分获胜，点击屏幕或按 Enter 再来一局',
  ],
  featured: false,
};
