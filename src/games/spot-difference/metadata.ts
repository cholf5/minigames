import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'spot-difference',
  name: '找不同',
  description:
    '对比左右两幅原创场景，找出全部细微差异：颜色变化、消失的物件、悄悄移动的位置、变大变小的细节。五关从森林小屋一路到阳光农场，点错会加罚时，提示有限，每一关都记录你的最佳用时。',
  category: ['casual', 'puzzle'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点任意一幅图中的差异位置，找到后会出现圆环标记',
    '点错位置会加 2 秒罚时；同一处重复点击不会罚时',
    '提示按钮每关 2–3 次，会在未找到的差异处闪烁圆环',
    'R 重开本关，H 使用提示，数字 1–5 切换已解锁关卡',
    '手机竖屏可上下对照，或切换到单幅图查看',
  ],
  featured: false,
};
