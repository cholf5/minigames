import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: 'symmetry-draw',
  name: '对称画板',
  description:
    '在星空画室般的画布上随手画下一笔，笔迹会实时按对称模式镜像复制成曼陀罗、雪花与万花筒图案。5 种对称模式（左右镜像、上下镜像、四向镜像、六角雪花、八角万花筒）、8 色原创调色板、3 档笔刷粗细与橡皮擦，支持多步撤销 / 重做、二次确认清空与本地导出 1080×1080 PNG；画作、设置与对称分统计自动保存在本机，刷新后接着画。',
  category: ['casual'],
  thumbnail: cover,
  controls: [
    '鼠标或手指在画布上按住拖动即可绘制，系统会按当前对称模式实时镜像出多份笔迹',
    '点击顶部模式按钮或按 M 切换对称模式（Shift+M 反向），数字键 1–8 选择颜色',
    '点击笔刷按钮或按 [ / ] 调整细 / 中 / 粗三档粗细；按 E 切换橡皮擦，选择任意颜色会自动回到画笔',
    '点击撤销 / 重做，或按 Z / Ctrl+Z 撤销、Y / Ctrl+Y 重做（可连续多步）',
    '点击清空或按 C 弹出确认框，再确认一次（Enter）才会清空；Esc 取消',
    '点击导出或按 Ctrl+S，将当前画作保存为 1080×1080 的 PNG 图片',
    '当前画作、对称模式、颜色、粗细与对称分统计自动保存，刷新页面后会恢复上次的进度',
  ],
  featured: false,
};
