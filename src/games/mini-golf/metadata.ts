import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'mini-golf',
  name: '迷你高尔夫',
  description:
    '林间九洞迷你高尔夫：在草坪上拖拽球后方拉杆，松手推杆。石墙与圆石会反弹，沙坑咬住球速，池塘落水罚一杆；从直道热身到 S 形回廊与大满贯，逐洞挑战标准杆，刷新最低总杆数。',
  category: ['casual', 'classic'],
  thumbnail: cover,
  controls: [
    '鼠标 / 触摸：在球后方按下并向反方向拖拽，瞄准方向与力度，松手推杆',
    '拖得越远力度越大，球会沿拖拽的反方向滚出；轻点取消本次瞄准',
    '键盘：← / → 或 A / D 调整方向，↑ / ↓ 或 W / S 调整力度，空格 / Enter 推杆',
    '沙地会让球快速减速，落入池塘回到击球点并 +1 罚杆，石墙与圆石可以反弹',
    '9 洞按顺序进行，进洞后自动进入下一洞；结束点击「再来一局」或按空格重开',
    '顶部工具栏可暂停、继续或重新开始；最佳总杆数会自动保存在本地',
  ],
  featured: false,
};
