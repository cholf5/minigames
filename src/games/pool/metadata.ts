import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'pool',
  name: '台球挑战',
  description:
    '在深色台呢球桌上清空 9 颗目标球：拖拽瞄准、按住蓄力、松开击球，用尽可能少的杆数完成清台。球体滚动、碰撞与入袋都有真实反馈，白球落袋会罚杆，最佳杆数自动保存。',
  category: ['casual', 'action'],
  thumbnail: cover,
  controls: [
    '鼠标：移动瞄准，按住左键蓄力，松开击球',
    '触摸：按住球桌拖动瞄准，松手击球（按住越久力度越大）',
    '键盘：← / → 或 A / D 微调方向，↑ / ↓ 或 W / S 大步调整；按住空格 / Enter 蓄力，松开击球',
    '白球落袋罚 1 杆并放回开球区；清台后点击任意处或按空格再来一局',
    '顶部工具栏可暂停、继续或重新开始，最佳杆数会在刷新后保留',
  ],
  featured: false,
};
