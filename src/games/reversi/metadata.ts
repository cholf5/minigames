import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'reversi',
  name: '黑白棋',
  description:
    '8×8 经典翻转棋：落子夹住对方棋子即可逐枚翻面，终局子多者胜。支持人机对战（三档难度、可选先后手、思考中也可悔棋）与本地双人，附合法步提示和落子/翻子动画。',
  category: ['strategy', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 触摸空白格落子，必须夹住至少一枚对方棋子，黑棋先行',
    '人机模式可执黑或执白，并选择简单 / 普通 / 困难三档难度',
    '方向键移动选框、回车（或空格）落子；H 切换提示，R 重新开始',
    '可选悔棋：人机模式回退到你上一步，双人模式回退一回合',
  ],
  featured: false,
};
