import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'chess',
  name: '国际象棋',
  description:
    '经典 8×8 国际象棋：六种棋子各司其职，王车易位、吃过路兵与兵升变一应俱全。支持简单 / 普通 / 困难三档电脑对手与本地双人，可选执白先行或执黑后行；将军、将杀、逼和、三次重复、50 回合与子力不足都会正确判定，随时悔棋再来一局。',
  category: ['strategy', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 触摸自己的棋子选中，再点击高亮落点走棋；金色圆点表示可走位置，圆环表示可以吃子',
    '人机模式可选择简单 / 普通 / 困难，以及执白先行或执黑后行；电脑思考时棋盘保持响应',
    '王车易位：王与车都未移动过、中间无子且王不在将军、不经过或落入被攻击格时，点选王再点两格外的落点',
    '吃过路兵：对方兵一次前进两格后，相邻的己方兵可立即斜吃；兵到达底线会弹出升变选择（后 / 车 / 象 / 马）',
    '将杀即获胜；逼和、子力不足、50 回合无吃子或兵动、同一局面三次出现均判和。U 悔棋，R 重新开始',
  ],
  featured: false,
};
