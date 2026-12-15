import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'space-shooter',
  name: '星际防线',
  description:
    '驾驶星隼战机驻守星际防线，迎击一波波来袭的敌机。灵活走位、自动开火，击毁敌机连击加分，拾取双发与护盾道具，在无尽波次中刷新最高分。',
  category: ['action', 'arcade'],
  thumbnail: cover,
  controls: [
    '方向键 / WASD 移动飞船（支持上下左右）',
    '飞船自动开火；也可用鼠标 / 触摸拖动飞船',
    '拾取掉落的双发与护盾道具，连击可放大得分',
    '空格 / Enter 或点击屏幕开始游戏，结束后重新开始',
  ],
  featured: false,
};
