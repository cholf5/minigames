import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'idiom-chain',
  name: '成语接龙',
  description:
    '国风书画风格的成语接龙：每回合从四个候选成语里挑出首字能接上当前尾字的那个，一环扣一环地续写卷轴。判定只看汉字，同音不算；接对可得连击加分与时间奖励，接错扣时断连；60 秒内接满 12 环即完成。内置 400 条常见成语与原创释义、同音干扰项与有限提示，最佳接龙长度与最高分本地保存。',
  category: ['casual', 'classic'],
  thumbnail: cover,
  controls: [
    '从四个候选成语中选出首字能接上当前尾字的那个（同字才算，同音不算），点击或按数字键 1–4',
    '接对获得连击加分并奖励 2.5 秒，接错扣 4 秒且连击清零',
    '60 秒内接满 12 环即完成；接不下去或时间耗尽时结算',
    '提示可排除一个错误选项，每局 3 次；H 键也可使用提示',
    '最佳接龙长度与最高分会保存在本机，刷新后仍然保留',
  ],
  featured: false,
};
