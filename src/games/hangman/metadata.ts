import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'hangman',
  name: '猜词救援',
  description:
    '山谷里有人被困，救援热气球正悬在半空等待暗号。根据中文释义与类别线索，每次猜一个字母：猜中会点亮暗号里的所有相同字母，猜错则让热气球下降一层；6 次机会用尽前拼出完整暗号，就能发出救援信号、把热气球升回天空。105 个原创英文词按动物、自然、美食、日常、旅途分组并分三档难度，支持提示、换词、键盘与触屏操作，战绩与最高连胜自动保存在本机。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点屏幕上的 A–Z 字母键，或直接用物理键盘输入字母猜词',
    '猜中会揭示该字母的全部位置；猜错扣一次机会，热气球下降一层（共 6 层）',
    '全部字母点亮即救援成功，机会用尽热气球着陆失败；已猜过的字母不会重复扣机会',
    '「提示」点亮一个未揭示的字母（不扣机会），「换词」换一个新暗号；结算后按 Enter 再来一局',
    '难度：轻松 4–5 字母 / 标准 6–7 字母 / 挑战 8–10 字母，提示次数依次为 3 / 2 / 1',
  ],
  featured: false,
};
