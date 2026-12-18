import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'hanoi',
  name: '汉诺塔',
  description:
    '经典递归益智：三根玉柱上叠着大小不一的琉璃圆盘，每次只能移动一个顶盘且大盘不能压小盘，把所有圆盘从起点柱移到终点柱。支持 3–8 盘（入门 / 标准 / 挑战）、撤销、最优下一步提示、自动演示、计时与步数星级评价，并为每个盘数记录最少步数与最快用时。',
  category: ['puzzle', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点柱子选中（顶盘抬起高亮），再点另一根柱子放下；再次点击已选柱可取消选中',
    '键盘 1 / 2 / 3 直接选柱或落子，← / → 切换柱子焦点后按 Enter / 空格确认，Esc 取消选中',
    'Z 撤销，H 提示下一步最优移动，R 重置本关；顶部可切换 3–8 盘、盘号与目标提示',
  ],
  featured: false,
};
