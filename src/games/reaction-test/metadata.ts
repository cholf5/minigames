import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'reaction-test',
  name: '反应挑战',
  description:
    '信号随机亮起，看到目标的一瞬间立刻出手。5 轮挑战记录平均、最快与最慢反应时间，提前点击算抢跑并作废本轮；结算给出反应评级，历史最佳平均成绩自动保存。看看你的手速属于哪个段位。',
  category: ['casual', 'action'],
  thumbnail: cover,
  controls: [
    '点击「开始挑战」后进入等待，目标色块会在 0.9–2.6 秒内随机出现',
    '目标出现后立刻点击 / 触摸屏幕任意位置，或按下空格键；越快越好',
    '等待阶段提前出手算抢跑，本轮作废并自动重新等待；完成 5 轮后结算平均、最快、最慢与评级',
    '工具栏暂停会冻结等待与目标，继续后本轮重新等待，暂停时长不计入反应时间',
  ],
  featured: false,
};
