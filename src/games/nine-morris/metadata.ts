import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'nine-morris',
  name: '九子棋',
  description:
    '经典 Nine Men’s Morris 人机对战：墨玉木盘上三层同心方框共 24 个点位，双方各 9 枚棋子。先在布子阶段轮流落子，再沿连线移动，成三连即可移除对方一子；只剩 3 枚时可飞棋到任意空点。简单 / 普通 / 困难三档电脑对手，自动保存各难度战绩与连胜纪录。',
  category: ['strategy', 'classic'],
  thumbnail: cover,
  controls: [
    '布子阶段：轮到你时点击 / 触摸任意空点落子，双方 9 枚棋子布完后进入移动阶段',
    '移动阶段：先点选自己的棋子，再点高亮显示的相邻空点走棋；只剩 3 枚棋子时可飞棋到任意空点',
    '成三连（Mill）：落子或移动后形成新的三连，点击高亮标记的对方棋子将其移除；对方三连中的棋子受保护，除非对方全部棋子都在三连中',
    '对方棋子少于 3 枚，或轮到对方行动时无合法移动即获胜；连续 50 手没有吃子判平局',
    '三档电脑难度（简单 / 普通 / 困难）随时切换；可悔棋回到自己上一次行动前，规则面板内有完整规则说明',
    '键盘：方向键在点位间移动光标，Enter / 空格 确认，U 悔棋，R 新局，H 规则，Esc 关闭面板或取消选择',
  ],
  featured: false,
};
