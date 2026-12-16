import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'word-search',
  name: '词语寻宝',
  description:
    '在铺满字母的藏宝图里拖出单词：横向、竖向或斜向连成一条直线，正读反读都算。动物、水果、颜色、科技、自然五套原创词表与简单 / 普通 / 困难三档网格，找到全部单词并挑战每档最快用时。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '按住首字母拖到末字母松开，或先点首字母、再点末字母',
    '只能选择横向、竖向或斜向的直线，反向选择同样有效',
    '提示（H）高亮一个未找到单词的首字母与方向；重开（R）、换一局（N）',
  ],
  featured: false,
};
