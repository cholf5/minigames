import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'mini-crossword',
  name: '迷你填字',
  description:
    '在 5×5 的迷你填字格里交叉填入英文单词：读中文释义线索，在横向与纵向交叉的方格中逐格输入字母，横纵交叉字母自动同步。12 道原创题目由入门到挑战，配检查、提示、计时与每题最佳用时/最少提示记录，进度自动保存，刷新后接着填。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '点击或触摸格子选格，再点同一格切换横向/纵向；点击线索可跳到该词词首',
    '键盘 A–Z 输入字母，Backspace 删除，方向键移动，空格切换横/纵，Tab 或 Enter 跳到下一词',
    '触屏可展开屏幕字母键盘；「检查本词」「全盘检查」标出错误格并计数，「提示」揭示当前格字母并计数',
    '「清空本词」「全盘清空」（二次确认）可重置填写；点顶部题目标签选题，全部填对即过关',
  ],
  featured: false,
};
