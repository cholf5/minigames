import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'anagram',
  name: '字母重组',
  description:
    '把散落的字母牌重新拼回正确的英文单词：中文释义与类别给出线索，整轮 8 题共用一条倒计时。拼对越快分越高，连续答对还能叠加连击奖励；有限的提示会从左到右揭开字母。轻松 / 标准 / 挑战三档词长、300 余个原创英中词库，最佳得分与最快通关记录本地保存。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '点击字母牌或直接用物理键盘输入 A–Z，拼满自动判定',
    'Backspace 撤销一个字母，Enter 判定，Esc 清空拼写',
    '拼错不扣时间、可无限重试，但连击会清零；拼对则获得速度与连击加分，并奖励 4 秒',
    '提示从左到右揭示一个字母并扣 15 分，每轮提示次数有限',
    '难度：轻松 4–6 字母 / 标准 7–9 字母 / 挑战 10–12 字母，每轮 8 题整轮限时',
  ],
  featured: false,
};
