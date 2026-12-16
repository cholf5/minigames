import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'pipe-connect',
  name: '管道连接',
  description:
    '经典旋转管道谜题：点击管道旋转 90°，让水从水源一路流进出水口。直管、弯管、三通与十字管网，10 个 4×4 至 7×7 的原创关卡，带计时、限次提示、暂停与每关最佳成绩。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点可旋转管道，让它顺时针转 90°',
    '蓝色水源要接到绿色出水口；水会自动充满所有已接通的管道',
    'H 提示（每关 3 次），R 重置本关，N 下一关；也可点击关卡编号切换',
  ],
  featured: false,
};
