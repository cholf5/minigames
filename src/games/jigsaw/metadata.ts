import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'jigsaw',
  name: '拼图大师',
  description:
    '把打乱的「星夜山湖」原画重新拼好：点击一块图块选中，再点另一块交换位置，拼对的位置会轻轻亮起。支持 3×3、4×4、5×5 三档难度、计时与步数统计、半透明参考图与每局 3 次提示，并为每档难度记录最少步数与最短用时。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点一块图块选中，再点另一块交换位置；再次点击已选中的图块可取消',
    '参考图：在棋盘上叠加半透明原画，帮助判断图块位置',
    '提示（每局 3 次）：自动交换一对明显错位的图块，至少归位一块',
    'R 重新打乱，H 使用提示，1 / 2 / 3 切换 3×3、4×4、5×5 难度',
  ],
  featured: false,
};
