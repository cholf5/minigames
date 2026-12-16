import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'checkers',
  name: '跳棋',
  description:
    '经典 8×8 西洋跳棋：双方各 12 枚棋子斜向前进，跳过对方棋子即可吃掉，吃子必须吃、连跳必须跳到底。兵到达底线升王，王棋可以进退自如；支持简单 / 普通 / 困难三档电脑对手、先后手选择与本地双人，随时悔棋再来一局。',
  category: ['strategy', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 触摸自己的棋子选中，再点击高亮落点走棋；连跳时依次点击每个落点完成吃子链',
    '兵只能斜向前进一格；跳过相邻的对方棋子落到其正后方空格即可吃掉它，有吃子时必须吃',
    '兵到达对方底线升王，王棋可以向前或向后走与吃子；兵在跳跃途中升王时本次吃子链立即结束',
    '人机模式可选简单 / 普通 / 困难与先手（红）/ 后手（白），可打开「提示」查看建议走法',
    '对方棋子被吃光或无棋可走即获胜；连续 80 个半回合没有吃子或兵前进则判和，支持悔棋与重新开始',
  ],
  featured: false,
};
