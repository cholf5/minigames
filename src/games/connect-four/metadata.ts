import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'connect-four',
  name: '四子棋',
  description:
    '7 列 × 6 行经典四子棋，红棋先行，棋子受重力落到底部。横、竖或斜向先连成四子者获胜；支持三档难度的电脑对手、先后手选择与本地双人，随时悔棋再来一局。',
  category: ['strategy', 'casual'],
  thumbnail: cover,
  controls: [
    '点击 / 触摸任意一列落子，棋子会落到该列最底部；列满时无法落子',
    '键盘 ← → 选择列，Enter / 空格落子；也可用 Home / End 跳到最左 / 最右列',
    '人机模式可选择先手（红棋）或后手（黄棋）以及简单 / 普通 / 困难难度',
    '悔棋：人机回退到你上一步（电脑思考中也可取消），双人回退两步；支持重新开始',
  ],
  featured: false,
};
