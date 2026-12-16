import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'trivia',
  name: '知识问答',
  description:
    '十道原创常识题，每题十五秒限时作答。科学、历史、地理、文化、科技与自然六大类随机出题，答得越快分越高，连续答对还能叠加连击倍率；每局两次 50/50 可以排除两个错误选项，作答后立即看到正确答案与简短解释。刷新最佳分数与最高连击，边玩边积累知识点。',
  category: ['casual', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点选项作答，或按键盘 1–4 选择 A–D',
    '每题限时 15 秒；超时自动判错并显示正确答案与解释',
    '连击可提升得分倍率，答错或超时连击清零',
    '按 H 或点击 50/50 排除两个错误选项，每局限用 2 次',
    'Enter 进入下一题；结算后可再来一局或更换类别',
  ],
  featured: false,
};
