import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'fruit-slice',
  name: '果切达人',
  description:
    '水果摊限时 60 秒开张：苹果、橙子、柠檬、西瓜与蜜桃从台面下抛起，按住鼠标或滑动手指划出刀光，切中越多分越高。一刀多切有额外加成，连续切果叠加连击倍率；漏掉水果或切到炸弹各扣 1 条命，3 条命耗尽即收摊。挑战刷新自己的最高分。',
  category: ['action', 'casual'],
  thumbnail: cover,
  controls: [
    '鼠标：按住左键拖动划出刀痕，划过水果即可切中（松开结束这一刀）',
    '触摸：手指按住屏幕滑动切果，支持单指连续挥刀，不滚动页面',
    '一刀切中多个水果获得多切加成，连续切果提升连击倍率（最高 ×3）',
    '漏掉水果或切到炸弹各扣 1 条命，3 条命耗尽结束；60 秒限时到也会结算',
    '点击任意位置 / 空格 / Enter 开始或再来一局，R 或 ↻ 重开；顶部工具栏可暂停与继续',
  ],
  featured: false,
};
