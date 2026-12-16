import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'pixel-coloring',
  name: '像素涂色',
  description:
    '按数字给像素格上色，一笔一笔拼出完整插画。12 幅原创像素画从 12×12 入门到 24×24 沉浸依次解锁，支持单格与区域填充、自动选色、隐藏数字的放松模式和自动保存进度。',
  category: ['casual', 'puzzle'],
  thumbnail: cover,
  controls: [
    '先在调色板选择颜色，再点击格子涂色；按住拖动可以连续涂',
    '开启「自动选色」后，点格子会自动切换到该格需要的颜色',
    '开启「区域填充」可一次涂完同色相连的一整块；「数字」切换格子编号显示',
    '数字键 1–9 选色，N 数字，A 自动选色，F 区域填充，G 图库，C 清除',
    '全部涂完会解锁下一幅，进度与设置自动保存在本机',
  ],
  featured: false,
};
