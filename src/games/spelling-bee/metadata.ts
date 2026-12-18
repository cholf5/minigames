import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'spelling-bee',
  name: '拼词挑战',
  description:
    '在七枚蜂巢字母里拼出英文单词：每个词至少 4 个字母、必须用上金色中心字母，字母可以重复使用。18 关原创蜂巢由易到难，每关都藏着用齐 7 个字母的全字母词（额外 +3～7 分）；自由模式不限时慢慢找，限时模式 3 分钟冲刺，支持洗牌与首字母提示，进度、已找单词与每关最佳成绩本地保存，刷新后接着拼。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '点击蜂巢上的字母按钮逐字母拼词，或直接用键盘输入 A–Z',
    '点击拼写区里的任意字母，可连同它后面的字母一起删除；Backspace 删除末位，Esc 清空',
    '按 Enter 或点击「提交」判定当前单词：至少 4 个字母且必须包含金色中心字母',
    '点击「洗牌」重排外围字母；点击「提示」揭示一个未找到单词的首字母与长度（每关 3 次）',
    '点击顶部关卡名打开选关：可切换自由模式（不限时）与限时模式（每局 3 分钟），通过一关解锁下一关',
  ],
  featured: false,
};
