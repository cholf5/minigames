import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'color-cards',
  name: '色彩牌对战',
  description:
    '原创配色牌对决：轮流出同色、同数字或同功能的牌，跳过、反转、+2 与变色牌能把节奏牢牢抓在手里。先出完手牌者获胜，支持三档电脑难度与本地胜负战绩。',
  category: ['casual', 'strategy'],
  thumbnail: cover,
  controls: [
    '点击手牌出牌：需与当前颜色、数字或功能相同；变色牌随时可出',
    '点击牌堆抽一张；抽到可出的牌时可立即打出，或点「结束回合」保留',
    '打出变色 / 变色 +4 后，在弹出的面板中选择红、黄、绿、蓝',
    '牌堆剩余在左侧显示；对手手牌数以背面牌表示',
    '快捷键：D 抽牌，R 重新开始；右上角可切换三档难度',
  ],
  featured: false,
};
