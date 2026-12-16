import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'pinball',
  name: '弹珠台',
  description:
    '经典街机弹珠台：按住蓄力把弹珠射入霓虹机台，用左右挡板把球打向会发光的弹球桩、目标灯和弹射垫。点亮 3 盏目标灯可拿下 2000 分奖励，三球制，最高分自动保存。',
  category: ['arcade', 'casual'],
  thumbnail: cover,
  controls: [
    'A / D 或 ← / → 控制左右挡板，移动端使用屏幕下方的左右挡板按钮',
    '按住空格（或发射按钮 / 点击机台）蓄力，松开发射弹珠；蓄力越久球速越快',
    '撞击弹球桩得 100 分，目标灯首次点亮得 300 分，弹射垫得 60 分',
    '点亮全部 3 盏目标灯额外获得 2000 分，灯光随后重置',
    '每局 3 颗球，从底部漏出会损失一颗；R 或 ↻ 重新开始，顶部工具栏可暂停',
  ],
  featured: false,
};
