import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'hex-mines',
  name: '六角扫雷',
  description:
    '在蜂窝六边形棋盘上翻开格子，用数字推断周围的地雷位置；首点及其邻居必定安全，支持三档蜂巢半径、长按插旗与和弦快开。',
  category: ['puzzle', 'classic'],
  thumbnail: cover,
  controls: [
    '左键 / 轻点：翻开六角格',
    '右键 / 长按 / 插旗模式：标记或取消旗子',
    '点击已翻开的数字：旗数吻合时快速翻开周围',
    'R：重新开始本局',
  ],
  featured: false,
};
