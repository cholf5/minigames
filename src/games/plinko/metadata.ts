import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'plinko',
  name: '落球挑战',
  description:
    '在嘉年华弹珠台顶端选择落点，放开小球让它穿过钉子阵列随机弹跳，落入底部七个奖桶。每回合 10 球，边缘奖桶价值最高；连续落入同一个桶还能叠加 ×2、×3 的加成。最高回合分与最佳单球会自动保存，看看你的运气和手感能冲多高。',
  category: ['casual', 'arcade'],
  thumbnail: cover,
  controls: [
    '鼠标移动或触摸拖动选择顶部落点，点击 / 松开即投放一颗球',
    '键盘 ← → 移动瞄准，空格 / Enter 放球；A 切换连续投放，R 重新开始',
    '7 个奖桶从左到右依次为 500 / 100 / 50 / 10 / 50 / 100 / 500 分，边缘奖桶最难命中',
    '每回合 10 球；连续落入同一个桶时得分翻倍，最高 ×3',
    '一回合所有球落定后结算，最高回合分与最佳单球会自动保存',
  ],
  featured: false,
};
