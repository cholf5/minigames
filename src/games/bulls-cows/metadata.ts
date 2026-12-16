import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'bulls-cows',
  name: '数字侦探',
  description:
    '在侦探档案室里破解一组 3–5 位、数字互不重复的秘密代码。每次提交推断都会得到 A（数字与位置都正确）和 B（数字正确但位置错误）的反馈，用有限次数与线索逐步排除，锁定全部位置即可结案；最佳尝试与最快用时按难度分别归档。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点屏幕数字键盘，或直接用物理键盘 0–9 输入；Backspace 退格，Esc 清空，Enter 提交',
    '提交后查看 A / B：A = 数字与位置都正确，B = 数字正确但位置错误',
    'H 使用线索（揭示一个位置），N 开启新案件；尝试次数用尽即失败并揭示答案',
    '难度：三码 3 位 / 8 次 / 2 条线索，四码 4 位 / 10 次 / 2 条，五码 5 位 / 12 次 / 1 条',
    '秘密数字与推断都不能有重复数字，首位可以是 0；同一组数字重复提交会被忽略，不消耗次数',
  ],
  featured: false,
};
