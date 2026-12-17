import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'battleship',
  name: '海战棋',
  description:
    '经典双人海战棋人机对战：在 8×8 海域布下战列舰、巡洋舰、驱逐舰、潜艇与鱼雷艇五艘战舰，先布阵再开战。每回合双方各打一炮，命中、落空与击沉一目了然，先将对方舰队全部击沉者获胜。简单 / 普通 / 困难三档 AI，支持随机布阵、旋转微调、键盘与触屏操作，并按难度记录胜败、最快获胜与连胜战绩。',
  category: ['strategy', 'casual'],
  thumbnail: cover,
  controls: [
    '布阵阶段：点选船坞中的舰船，再点己方海域落位；R 键或「旋转」按钮切换横 / 竖方向，点击已放置的舰船可拿起重摆',
    '键盘：方向键移动光标，Enter / 空格落位，R 旋转，Backspace 移走光标处的舰船；「随机布阵」可一键摆好全部舰船，「清空重排」重新开始',
    '开战：点击敌方海域格子开炮，或用方向键移动准星后按 Enter / 空格；每回合双方各打一炮，命中不会追加射击',
    '命中、落空与击沉都会在格子上标记并写入战报；击沉整艘船会高亮全部船格并提示舰名，先击沉对方五艘舰船者获胜',
  ],
  featured: false,
};
