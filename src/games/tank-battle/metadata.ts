import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'tank-battle',
  name: '坦克对战',
  description:
    '经典俯视角坦克基地防御：驾驶坦克在沙场砖墙间穿梭，击毁来袭的侦察、突击与重装坦克，守住底部的能量核心。八波敌军逐波增强，砖墙可被击穿、钢墙不可摧毁，用有限的生命和精准的走位冲击最高分。',
  category: ['action', 'arcade'],
  thumbnail: cover,
  controls: [
    'WASD 或方向键移动，空格 / J 射击（按住可连续开火）',
    '手机使用左下方向键移动、右下红色按钮射击，也可点击战场开火',
    '砖墙可被子弹击穿，钢墙和能量核心无法被普通炮弹摧毁',
    '清空一波敌人进入下一波并修复 1 点基地耐久；基地被毁或三辆坦克耗尽即失败',
    'Enter 开始或再来一局，R 或顶部 ↻ 重开，工具栏可暂停',
  ],
  featured: false,
};
