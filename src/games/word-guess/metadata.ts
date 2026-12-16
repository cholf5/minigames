import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'word-guess',
  name: '猜词挑战',
  description:
    '根据中文释义与类别提示，逐字母猜出隐藏的英文单词。26 键字母盘点击或键盘输入都行，猜错扣一次机会，猜对全部字母即可通关；有限的提示次数能揭开关键字母。三档难度、连胜与最高连胜记录，边玩边认识动物、水果、科技与日常词汇。',
  category: ['casual', 'puzzle'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点屏幕上的 A–Z 字母键，猜单词里是否包含该字母',
    '物理键盘直接输入 A–Z；H 使用提示；Enter 进入下一词',
    '猜中全部字母获胜，机会耗尽失败；重复猜同一个字母不扣机会',
    '难度：轻松 4–6 字母 / 标准 5–8 字母 / 挑战 7–12 字母，提示次数依次减少',
  ],
  featured: false,
};
