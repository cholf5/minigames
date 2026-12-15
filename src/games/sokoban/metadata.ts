import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'sokoban',
  name: '推箱子',
  description:
    '扮演仓库小工，把所有木箱推到发光的目标点。箱子只能推不能拉，一步走错就可能卡进死角——12 个原创关卡由易到难等你挑战。',
  category: ['puzzle', 'strategy'],
  thumbnail: cover,
  controls: [
    '方向键 / WASD：移动角色并推动箱子',
    'U 或 Backspace：撤销上一步；R：重置本关',
    '触屏：在棋盘上滑动，或使用虚拟方向键',
    '箱子只能推不能拉，全部推到目标点即过关',
  ],
  featured: false,
};
