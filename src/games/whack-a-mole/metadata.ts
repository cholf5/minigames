import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'whack-a-mole',
  name: '打地鼠',
  description:
    '地鼠们从草地里探头了！45 秒限时内眼疾手快敲打冒头的地鼠，连击提升倍率，抓住稀有的金色地鼠，小心别打到炸弹。简单、普通、困难三档难度等你刷新纪录。',
  category: ['casual', 'action'],
  thumbnail: cover,
  controls: [
    '点击 / 触摸冒头的地鼠：普通地鼠 +10，金色地鼠 +30',
    '连续命中提升连击倍率（每 3 次 +1 倍，最高 x5），漏击或打到炸弹会断连',
    '准星避开炸弹：打到炸弹扣 15 分并中断连击；点空洞无惩罚',
    '限时 45 秒，可切换简单 / 普通 / 困难；支持暂停继续与重新开始',
  ],
  featured: false,
};
