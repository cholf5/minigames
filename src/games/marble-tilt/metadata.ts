import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'marble-tilt',
  name: '滚珠平衡',
  description:
    '轻晃木纹桌面，让钢珠穿过走廊与黄铜立柱，避开深色陷阱洞，滚入发光的翡翠目标洞。九关由易到难，每关最佳用时会自动保存，随时回来挑战更快的路线。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '方向键 ↑↓←→ 或 WASD 倾斜桌面；手机可拖动虚拟摇杆',
    '避开陷阱洞：落入后本关立即重试，本关计时重置',
    '把滚珠滚进发光的翡翠目标洞即可过关，点击 / 空格进入下一关',
    '每关记录最佳用时，解锁进度与最佳成绩自动保存',
    '顶部工具栏可暂停 / 继续，↻ 本关重开；支持设备方向（需授权）',
  ],
  featured: false,
};
