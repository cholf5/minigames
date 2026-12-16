import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'air-hockey',
  name: '桌上冰球',
  description:
    '在霓虹冰球桌上与电脑对攻：快速移动球拍，把冰球抽向对方球门。三档 AI 难度、先到 5 或 7 分获胜，带球拍速度传递的碰撞、墙面反弹与连胜战绩。',
  category: ['arcade', 'action'],
  thumbnail: cover,
  controls: [
    '鼠标移动 / 触摸拖动：控制己方球拍（限制在己方半场）',
    'WASD / 方向键：平滑移动球拍',
    '工具栏可切换三档难度与 5 / 7 分目标，比赛随时重开',
    'Enter / 空格 / R 或点击画面重新开始',
  ],
  featured: false,
};
