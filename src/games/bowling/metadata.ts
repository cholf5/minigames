import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'bowling',
  name: '保龄球',
  description:
    '霓虹保龄球馆里的标准十局制对决：瞄准球道、锁定力度、选择弧线，把球送进 1-3 号口袋。全中与补中触发加分连击，第 10 局还有奖励球，挑战刷新历史最高分。',
  category: ['casual', 'action'],
  thumbnail: cover,
  controls: [
    '鼠标：移动瞄准，点击锁定方向 → 点击停住力度指针 → 点击锁定旋转并投球',
    '触摸：拖动瞄准后松手锁定，之后依次点击锁定力度、旋转并投球',
    '键盘：← / → 或 A / D 微调瞄准，空格 / Enter 依次锁定方向、力度、旋转并投球',
    '标准十局制：全中 = 10 + 后两球，补中 = 10 + 后一球；第 10 局全中或补中可获最多 3 球',
    '结束后点击「再来一局」或按空格重开；顶部工具栏可暂停、继续与重新开始',
  ],
  featured: false,
};
