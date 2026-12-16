import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'pixel-jump',
  name: '像素跳跳',
  description:
    '原创像素风横版平台跳跃：控制戴红帽的小冒险家一路奔跑，用单跳与二段跳跨过断桥、浮空砖台与尖刺回廊，踩扁巡逻软泥怪、收集金币，最终触碰终点旗。七关难度递增，存档点、每关最佳用时与解锁进度都会保存在本地。',
  category: ['action', 'arcade'],
  thumbnail: cover,
  controls: [
    '← → / A D 左右移动，空格 / ↑ / W 跳跃；空中再按一次跳跃可二段跳，提前松开可跳得更低',
    '从上方踩中巡逻软泥怪可以把它踩扁并弹起，从侧面碰到则会损失一条生命',
    '收集金币、触碰存档旗，抵达终点旗即可过关；3 条命用尽需要重开本关',
    '手机端使用左下方向键与右下跳跃键，可以同时按住移动与跳跃',
    '按 R 或右上角「重开」重新挑战本关，顶部工具栏可暂停与继续游戏',
  ],
  featured: false,
};
