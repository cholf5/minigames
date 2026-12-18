import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'aim-trainer',
  name: '瞄准训练',
  description:
    '30 秒限时瞄准射击训练：网格速射同时追踪 3 个霓虹圆靶，打中即刷新；单靶急停看准靶面收缩时机拿高分；双色靶只打暖色圆靶、避开冷色菱形干扰。支持小 / 中 / 大三档靶径，命中得分、连击倍率、脱靶与打错惩罚，结算给出命中率、最大连击与平均反应时间；各模式最佳成绩自动保存并清洗损坏数据，鼠标、触控与键盘均可操作。',
  category: ['casual', 'action'],
  thumbnail: cover,
  controls: [
    '点击 / 轻触靶子开火：暖色圆形靶为有效目标，冷色菱形靶是干扰项（双色模式）',
    '每连续命中 4 次提升一档连击倍率（最高 ×4）；点空记脱靶并中断连击，打错倒扣 40 分',
    '单靶急停与双色模式的靶子会收缩或超时，未命中记为漏靶；单靶急停收缩越大得分越高',
    '底部工具栏切换 速射 / 急停 / 双色 模式与 小 / 中 / 大 靶径；键盘 1 / 2 / 3 切换模式，T 切换靶径',
    'Enter / 空格开始或再来一局，R 重开；工具栏暂停会冻结倒计时、靶子与输入',
  ],
  featured: false,
};
