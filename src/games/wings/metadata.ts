import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'wings',
  name: '振翅飞行',
  description:
    '晨光山谷里的单键穿障飞行：点击、轻触或按空格，为上紧发条的纸鸢振翅，穿过一座座带风车的浮空石柱。悠闲、标准、挑战三档难度各有不同的重力、间隙与速度；分数越高，风车转得越快、石柱间隙越窄、间距越紧。每穿过一根石柱 +1 分，撞柱、落地或冲出云顶即结束。刷新最高分、收集金银铜牌，看看这次能飞多远。',
  category: ['arcade', 'casual'],
  thumbnail: cover,
  controls: [
    '空格 / ↑ / W / Enter / 鼠标点击 / 触摸点按：振翅上升，松开后受重力下落',
    '穿过风车石柱之间的缺口，每根 +1 分；撞到石柱、落回草坡或冲出云顶即结束',
    '每 6 分进入新阶段：间隙收窄、间距收紧、滚动加速，直至上限',
    '工具栏可切换悠闲 / 标准 / 挑战三档难度，最高分与奖牌按难度分别保存',
    'R 或右上角 ↻ 重开；顶部平台工具栏可暂停与继续，切后台自动暂停',
  ],
  featured: false,
};
