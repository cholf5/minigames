import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'twenty-four',
  name: '24 点',
  description:
    '用四张数字牌凑出 24：每张牌恰好使用一次，只能加减乘除。逐步合并两张牌得到精确分数结果，找对顺序就能三步入 24。三档难度、下一步提示、连击与计时计分，挑战最高分与最快记录。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点一张数字牌 → 选择 + − × ÷ → 点击另一张牌合并',
    '键盘：数字键 1–4 选牌，+ − * / 选运算符，Esc 取消选择',
    'Z 撤销 · R 重置本局 · H 提示 / 看解法 · N 换题',
    '难度：简单 1–6（有不含除法的解）、普通 1–10、困难 1–13（必须用除法）',
  ],
  featured: false,
};
