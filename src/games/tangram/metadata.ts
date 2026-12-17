import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'tangram',
  name: '七巧板',
  description:
    '经典七巧板拼图：用两块大三角、一块中三角、两块小三角、一块正方形和一块平行四边形，拼出方胜、小鱼、小屋、帆船、火箭等 9 个原创剪影。支持拖动与点选、90° 旋转、平行四边形翻转、实时贴合提示、自动放置提示、计时与步数挑战，进度自动保存。',
  category: ['puzzle', 'casual'],
  thumbnail: cover,
  controls: [
    '拖动拼块到剪影内，松手自动吸附到格点；绿色预览表示可以放下，红色表示重叠或越界',
    '轻点拼块选中；再次轻点（双击）或按 R / E 顺时针旋转 90°，Q / Shift+R 逆时针旋转',
    '按 F 翻转平行四边形；方向键 / WASD 把选中的拼块移动一格',
    'Tab / Shift+Tab 切换选中的拼块；H 提示（自动放好一块并计步）',
    '底部按钮可旋转、翻转、提示与重置本关；顶部可打开关卡列表切换已解锁的剪影',
  ],
  featured: false,
};
