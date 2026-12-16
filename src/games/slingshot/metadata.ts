import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'slingshot',
  name: '弹弓打靶',
  description:
    '草地靶场上的弹弓弹射挑战：按住弹丸向后拉满皮筋，松手把它射向远处的高低靶。木靶一碰就碎，泡泡靶一戳就破，铁靶要命中两次；重力、空气阻力和时强时弱的风都会让弹道跑偏。每关弹丸有限，用最少的弹丸击碎全部靶子，挑战更高分数。',
  category: ['action', 'casual'],
  thumbnail: cover,
  controls: [
    '鼠标 / 触摸：在靶场按住并向后拖动，看到虚线弹道后松手发射',
    '方向键左右切换已解锁关卡，空格 / Enter 开始，R 重试本关',
    '木靶和泡泡靶一击即碎，铁靶需要连续命中两次',
    '留意风向：风会把弹丸吹偏，瞄准时向迎风侧修正一点',
    '过关后按 N 或点击「下一关」继续，进度、最佳分数与最少弹丸会自动保存',
  ],
  featured: false,
};
