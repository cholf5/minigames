import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'typing-speed',
  name: '打字竞速',
  description:
    '60 秒限时打字挑战：照着屏幕上的一段英文原样输入，正确字符高亮、错误字符标红，实时显示 WPM 速度与准确率。简单、普通、困难三档原创文本逐级加长，每档最佳成绩自动保存。',
  category: ['casual', 'classic'],
  thumbnail: cover,
  controls: [
    '点击「开始挑战」后，直接用键盘照着原文输入；正确字符变亮，错误字符标红',
    'Backspace 删除重打；工具栏暂停可冻结计时与输入，继续后进度不丢失',
    '顶部切换简单 / 普通 / 困难三档文本，60 秒结束或全部打完后查看成绩',
  ],
  featured: false,
};
