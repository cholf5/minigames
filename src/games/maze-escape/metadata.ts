import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'maze-escape',
  name: '迷雾迷宫',
  description:
    '提灯走进程序生成的迷雾迷宫：只有身边一圈被照亮，走过的地方会留下黯淡的记忆。在雾中摸清回廊、收集散落的星星，再找到发光的出口。层数越深迷宫越大、提灯照得越近，每层都会记录你的最快用时与步数。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '方向键 / WASD 移动，手机可直接在画面上滑动或使用虚拟方向键',
    '走进发光的出口即可过关，沿途可收集星星；撞墙不会消耗步数',
    '按 Enter 或点击按钮开始 / 进入下一层，按 R 重开本层',
    '工具栏可暂停与继续；每层的最快用时与进度会自动保存',
  ],
  featured: false,
};
