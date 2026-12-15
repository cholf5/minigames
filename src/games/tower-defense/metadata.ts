import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'tower-defense',
  name: '晶核守卫',
  description:
    '在原创星港地图上布置脉冲、震荡与霜缚三种防御塔，引导晶核能量抵御十波来袭的异兽。观察路线与转角，用单体速射、范围溅射和减速控制搭配火力，别让任何敌人触碰晶核。',
  category: ['strategy', 'arcade'],
  thumbnail: cover,
  controls: [
    '点击空地塔位选择建造，再点击下方防御塔卡片或按 1 / 2 / 3 建造',
    '点击已有防御塔查看射程与属性，可升级（U）或出售（X）',
    '点击「开始下一波」或按空格提前出怪，可获得少量金币奖励',
    '按 F 切换 1x / 2x 速度，Esc 取消选择；移动端直接触摸操作',
  ],
  featured: false,
};
