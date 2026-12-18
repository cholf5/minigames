import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'mancala',
  name: '播棋',
  description:
    '经典 Kalah 播棋人机对战：木质棋盘上双方各 6 个棋坑与 1 座仓库，开局每坑 4 颗彩石。选己方棋坑逆时针逐颗播撒，最后一颗落入己方仓库可再走一次，落入己方空坑还能把对面整坑收进仓库。简单 / 普通 / 困难三档电脑对手，逐颗播撒动画、捕获闪光与棋谱反馈，自动保存各难度战绩与连胜纪录。',
  category: ['strategy', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 触摸下方己方有石子的棋坑即可拿起全部石子，按逆时针方向逐颗播撒到后续坑中',
    '己方仓库会放入石子，对手仓库直接跳过；最后一颗落入己方仓库时获得额外回合',
    '最后一颗落入己方原本为空的坑、且正对面的对手坑有石子时，捕获该石子与对面整坑石子收入己方仓库',
    '任一方棋坑全部清空即结束，双方把剩余石子收入各自仓库，仓库石子多者获胜，相等平局',
    '三档电脑难度（简单 / 普通 / 困难）随时切换；可开启「快速动画」，系统开启减少动态效果时直接完成播撒',
    '键盘：← → 选择己方棋坑，Enter / 空格 播撒，R 新局，H 规则，Esc 关闭弹窗',
  ],
  featured: false,
};
