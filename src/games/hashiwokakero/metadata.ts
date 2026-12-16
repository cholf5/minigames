import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'hashiwokakero',
  name: '数桥',
  description:
    '经典数桥谜题：用单桥或双桥把海面上的岛屿全部连成一片。每座岛上的数字就是它需要的桥数，桥梁只能横平竖直且不能交叉。简单 / 普通 / 困难三档网格，支持提示、撤销与最佳用时挑战。',
  category: ['puzzle', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点一座岛选中它，再点同一直线上的另一座岛建桥',
    '重复连接同一对岛屿可切换：单桥 → 双桥 → 拆除',
    '两侧数字都满足且所有岛屿连通即过关；H 提示，Z 撤销，R 重置，N 换题',
  ],
  featured: false,
};
