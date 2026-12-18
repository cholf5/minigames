import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'peg-solitaire',
  name: '独立钻石棋',
  description:
    '原创星盘钻石风格的经典独立钻石棋（孔明棋）：点击棋子横竖跳过相邻的一枚棋子并把它吃掉，单步计步，目标是把棋子消到最少。英式十字 33 孔（可 1 枚居中完美）、欧式星阶 37 孔（极限 2 枚）、法式宽臂 45 孔三局；内置纯函数求解器提示、撤销、重置、可行跳法显示、计时暂停、键盘与触摸、进度自动保存及各局最佳纪录。',
  category: ['puzzle', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 轻触棋子选中，再点发光的空孔跳跃；也可直接点击只有一条来路的空孔起跳',
    '方向键移动光标，Enter / 空格选中或跳跃，Esc 取消选中；H 提示，Z 撤销，R 重置，M 切换显示可行跳法',
    '顶部切换英式十字 33 孔 / 欧式星阶 37 孔 / 法式宽臂 45 孔；剩 1 枚居中为「天才 · 居中完美」',
  ],
  featured: false,
};
