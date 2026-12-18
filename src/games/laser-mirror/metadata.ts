import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'laser-mirror',
  name: '光路折射',
  description:
    '原创激光反射解谜：旋转网格里的镜子，让发射器射出的激光按反射定律转向，点亮全部光晶并避开会吸收光束的暗晶。12 个由易到难的原创关卡从 5×5 入门到 9×9 挑战，逐步引入固定镜、墙壁、暗晶与双发射器；支持点击 / 触摸旋转、键盘光标操作、暂停计时、关卡解锁与最佳步数 / 用时记录，进度与镜面状态自动保存。',
  category: ['puzzle'],
  thumbnail: cover,
  controls: [
    '点击 / 轻点冰蓝色的可旋转镜，让它在 / 与 \\ 之间旋转 90°；带琥珀色定位钉的固定镜不可旋转',
    '方向键或 WASD 移动光标，R / 空格 / 回车旋转光标所在镜子；点击任意格子也可以移动光标',
    'X 重置本关，L 打开关卡列表，N 前往下一关（已解锁时），Esc 关闭关卡面板',
    '让激光点亮全部光晶并避开暗晶（光束被暗晶吸收即本关失败），全部光晶点亮即过关并解锁下一关',
  ],
  featured: false,
};
