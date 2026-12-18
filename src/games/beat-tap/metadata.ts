import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'beat-tap',
  name: '节奏踏步',
  description:
    '四轨下落式节奏点按：音符按节拍沿四条霓虹音轨落向底部发光踏板，在判定线处用 D / F / J / K、方向键或点击触控轨道击中音符。判定分 Perfect / Good / Miss，连击累积得分加成，曲终按准确率给出 S / A / B / C 评级。内置四首由确定性程序化谱面生成的原创节拍曲目（轻微 / 标准 / 高燃 / 大师），支持倒计时、暂停冻结、下落速度与判定偏移调校，各曲最佳分数、评级、准确率与最大连击自动保存并清洗损坏数据。',
  category: ['arcade', 'casual'],
  thumbnail: cover,
  controls: [
    'D / F / J / K、方向键 ← ↓ ↑ → 或数字 1–4 对应四条轨道；也可用鼠标或触摸点击底部四块发光踏板（支持多点同时按多轨）',
    '音符抵达判定线时按下对应轨道：±55ms 内为 Perfect（100 分），±125ms 内为 Good（50 分），超出窗口记为 Miss',
    '连击每达到 10 次，每次命中额外 +10 分（最高 +100）；失误会中断连击',
    '空格 / Enter 开始或再来一局，R 重新开始，Esc 暂停 / 继续；底部可切换曲目，齿轮按钮调校下落速度与判定偏移（±120ms）',
    '曲终按准确率评级：S ≥ 95%、A ≥ 88%、B ≥ 75%，其余为 C；各曲最佳成绩与调校设置自动保存',
  ],
  featured: false,
};
