import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'baseball',
  name: '棒球打击',
  description:
    '夕阳下的迷你球场打击练习：读懂投手投出的直球、滑球与曲球，在球进垒的瞬间挥棒。完美时机能把球送上看台，挥早会高飞、挥晚会滚地；10 球或 3 出局结束，挑战刷新最高分与最远本垒打。',
  category: ['casual', 'action'],
  thumbnail: cover,
  controls: [
    '空格 / Enter / 点击画面 / 点「挥棒」按钮：挥棒，球进垒的一瞬间按下时机最佳',
    '← → 或 A / D，或底部「左 / 中 / 右」按钮：选择把球打向哪个外野',
    'R：重开本局；开始与结算界面点击或按空格继续',
    '好球带外的球不挥是坏球；站着看红中进垒会记好球，三好球出局',
  ],
  featured: false,
};
