import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'lights-out',
  name: '熄灯谜题',
  description:
    '原创星夜萤火熄灯益智：点击或轻触格子会翻转自身与上下左右相邻格（十字范围），目标是把所有亮着的灯全部熄灭。入门 4×4、标准 5×5、挑战 6×6 三档各 8 关固定种子谜题与随机换题，全部由 GF(2) 线性求解器保证有解并给出最少步数；支持撤销、最优一步提示、键盘光标、计时、暂停冻结与每关最佳步数/用时记录。',
  category: ['puzzle'],
  thumbnail: cover,
  controls: [
    '点击 / 轻触格子翻转十字范围；方向键移动光标，Enter / 空格翻转光标所在格',
    'H 提示最优一步（高亮格子，可开启「自动」直接翻转），Z 撤销，R 重置本关，N 下一关',
    '顶部切换入门 / 标准 / 挑战难度与「换题」随机题；过关后可进入下一关或重玩本关',
  ],
  featured: false,
};
