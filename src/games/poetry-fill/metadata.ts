import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'poetry-fill',
  name: '诗词填空',
  description:
    '从唐诗宋词与元明清名篇中抽取十句公版名句，补全被挖空的诗句或字词。每题二十秒，四个选项中只有一个出自原文；答得越快分越高，连续答对还能叠加连击倍率。卡住时可用两次提示排除一个错误选项，答完即见完整诗句、作者与出处，刷新最佳分数与最高连击。',
  category: ['classic', 'casual'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点选项作答，或按键盘 1–4 选择 A–D',
    '每题限时 20 秒；超时自动判错并展示完整诗句与作者',
    '答得越快得分越高，连续答对叠加连击倍率（最高 2 倍）',
    '按 H 或点击「提示」排除一个错误选项，每局限用 2 次',
    'Enter 进入下一题；结算后可再来一局或回到首页',
  ],
  featured: false,
};
