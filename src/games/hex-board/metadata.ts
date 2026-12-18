import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'hex-board',
  name: '六角棋',
  description:
    '经典 Hex 六边形连线棋人机对战：菱形六边形棋盘上轮流落子，先手星蓝连通左右两边，后手霞金连通上下两边，先连通者获胜且没有平局。可选择执先或执后，7×7 / 9×9 / 11×11 三种棋盘，简单 / 普通 / 困难三档电脑对手，自动保存各难度与先后手战绩。',
  category: ['strategy', 'classic'],
  thumbnail: cover,
  controls: [
    '点击 / 触摸任意空六边形落子；鼠标悬停或键盘光标会显示半透明预览',
    '星蓝（先手）目标是连通左右两边，霞金（后手）目标是连通上下两边；棋盘四周的发光色带标出双方目标边',
    '可自由选择执先或执后，以及 7×7 / 9×9 / 11×11 棋盘；本作不含 Swap 交换规则',
    '悔棋：回到你上一步落子之前（电脑思考中也可取消）；点击「新局」重开；对局结束后可查看棋盘上的获胜连线',
    '键盘：方向键移动光标，Enter / 空格落子，U 悔棋，R 新局，H 规则，Esc 关闭面板或隐藏结算',
  ],
  featured: false,
};
