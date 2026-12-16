import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'bubble-shooter',
  name: '彩泡消消',
  description:
    '经典泡泡射击：拖拽瞄准发射彩泡，让三颗以上同色泡泡连成一线消除，打掉悬空的泡泡串会整串掉落。每几发泡泡就下压一行，别让它们越过危险线，连续过关挑战更高分。',
  category: ['arcade', 'puzzle'],
  thumbnail: cover,
  controls: [
    '移动鼠标或触摸拖动瞄准，松手发射（鼠标点击也可发射）',
    '← / → 或 A / D 微调角度，空格 / Enter 发射',
    'X 或 S 交换当前与下一颗泡泡，也可以直接点击右侧预览泡泡',
    '同色 3 颗以上相连即消除，失去连接的泡泡会整串掉落；R 重新开始',
  ],
  featured: false,
};
