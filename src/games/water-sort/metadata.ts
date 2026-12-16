import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'water-sort',
  name: '彩液分类',
  description:
    '把层层叠叠的彩色液体倒进不同试管，让每支试管最终只装一种颜色。只能倒出顶部同色的连续液段，目标必须为空或颜色相同；30 个由易到难的关卡，支持撤销、提示与进度保存。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点一支试管选中它，再点击另一支试管倒液',
    '倒液规则：只能倒出顶部同色的一段；目标试管为空或顶部同色且未装满',
    '撤销（U）可回退多步；提示（H）高亮一步有用的操作；重来（R）重置本关',
  ],
  featured: false,
};
