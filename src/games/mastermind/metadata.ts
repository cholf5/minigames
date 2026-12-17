import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'mastermind',
  name: '密码破译',
  description:
    '经典珠玑妙算玩法：秘密密码由 4–5 枚彩色色珠组成，颜色可以重复。每回合猜一组排列，提交后只得到黑针（颜色与位置都对）与白针（颜色对、位置错）的数量；在限定回合内锁定全部位置即可破译，回合用尽则密码重置。入门 / 标准 / 挑战三档，支持提示、计时、撤销与每档战绩连胜记录。',
  category: ['puzzle', 'strategy'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点色板把颜色填入当前槽位并自动移到下一格；也可先点槽位再选色覆盖，Backspace 清除该位，Esc 清空整行，Z 撤销上一步',
    '键盘 1–8 直接选色填入；← / → 移动选中槽位；Enter 提交当前排列',
    'H 使用提示（揭示某一位的颜色，次数有限）；R 或 N 开启新局',
    '每回合反馈只显示黑针（颜色与位置都对）与白针（颜色对、位置错）的数量，不指明具体哪一位',
    '难度：入门 4 位 / 5 色 / 10 次 / 2 提示；标准 4 位 / 6 色 / 10 次 / 2 提示；挑战 5 位 / 8 色 / 12 次 / 1 提示',
  ],
  featured: false,
};
