import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'sliding-puzzle',
  name: '滑块拼图',
  description:
    '经典数字华容道：点击与空格相邻的滑块把它滑入空格，按顺序把数字归位。支持 3×3、4×4、5×5 三档难度、计时与步数统计，并为每档难度记录最少步数与最短用时。',
  category: ['puzzle', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点与空格上下左右相邻的滑块，把它滑入空格',
    '方向键或 WASD：把对应方向的相邻滑块推进空格；R 重新打乱，1 / 2 / 3 切换难度',
    '把 1 到 n×n-1 依次归位、空格停在右下角即过关；步数越少、用时越短越棒',
  ],
  featured: false,
};
