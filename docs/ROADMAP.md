# Mini Games Collection 路线图

需求与进度通过 GitHub Issues（[cholf5/minigames](https://github.com/cholf5/minigames/issues)）与本文件共同跟踪。

## 愿景

做一个开源、纯静态、离线可用的 HTML5 小游戏合集：打开浏览器即可即点即玩，无需登录与安装；游戏彼此独立、按需加载，平台层提供统一的发现、收藏、设置与本地数据体验。

## 版本状态

### v1.0 — MVP（已完成，部署挂起）

已完成：

- 三款游戏：Snake（Phaser 3）、Minesweeper（React）、Tetris（Canvas 2D + 纯引擎）。
- 平台核心：游戏注册表与按需加载、统一生命周期管理（暂停/继续/重开/退出清理）、本地存储隔离与降级、最近游玩、推荐/分类/搜索、深色与浅色主题、响应式布局、单元测试与 CI 构建流程。

挂起项：

- **GitHub Pages 部署** — 仓库暂时保持 private，由用户决定是否公开；部署配置已就绪，CI 的 Configure Pages 步骤在私有仓库失败属预期。见 [#4](https://github.com/cholf5/minigames/issues/4)。

### v1.1 — 个人化与设置（已完成）

- **游戏收藏**：核心收藏模块、卡片与游戏页收藏切换、大厅收藏筛选与空状态。见 [#1](https://github.com/cholf5/minigames/issues/1)
- **设置中心**：导航栏设置入口、主题三态（跟随系统 / 浅色 / 深色）、清除本地数据、关于信息。见 [#2](https://github.com/cholf5/minigames/issues/2)
- **游戏库筛选整合**：搜索 + 分类 + 仅看收藏组合筛选，计数/空状态/清空筛选一致。见 [#3](https://github.com/cholf5/minigames/issues/3)

### 后续候选：v1.2 — 平台能力

等游戏侧提供音效与成绩上报后再评估落地：

- 成就系统、全局音效设置、PWA/离线支持。见 [#5](https://github.com/cholf5/minigames/issues/5)

### 后续候选：v1.3 — 游戏扩充

- 新增经典小游戏（独立目录、注册表登记、规则引擎测试、按需加载）。见 [#6](https://github.com/cholf5/minigames/issues/6)
- **2048**（已完成，第一批）：4×4 棋盘方向键 / WASD / 触摸滑动合并、合并计分、最高分本地持久化、达到 2048 弹出胜利提示并可继续挑战、无可行移动时结束并可重开、响应式布局。见 [#10](https://github.com/cholf5/minigames/issues/10)
- **打砖块（砖块爆破）**（已完成，第一批）：Phaser 3 矢量绘制，挡板 + 小球 + 多段血量砖块，鼠标 / 触摸 / 键盘控制，3 个原创关卡逐关加速，3 条生命、最高分持久化、暂停 / 继续与胜负重开。见 [#11](https://github.com/cholf5/minigames/issues/11)
- **五子棋**（已完成，第一批）：Canvas 2D 原创建盘，15×15 棋盘黑棋先行、连五（含长连）获胜；人机三档难度（简单 / 普通 / 困难）与先后手选择、本地双人对战、悔棋、重新开始、胜利连线高亮与结果遮罩、平局处理、胜负平战绩本地持久化。见 [#12](https://github.com/cholf5/minigames/issues/12)
- **记忆翻牌**（已完成，第一批）：React + 纯规则引擎，简单 4×3 / 普通 4×4 / 困难 6×6 三档难度，点击或触摸翻牌、相同配对保留正面、不同短暂展示后翻回；计时与步数统计、难度选择与每档最佳步数 / 最佳用时本地持久化、破纪录提示、胜利结算与重开；支持暂停冻结计时并禁止翻牌；原创 SVG 符号、3D 翻转与配对动画、响应式自适应布局。见 [#13](https://github.com/cholf5/minigames/issues/13)
- v1.3 游戏扩充第一批 4 款（2048、打砖块、五子棋、记忆翻牌）已全部完成。
- v1.3 游戏扩充第二批 4 款（数独、乒乓球、太空射击、连连看）：
  - **数独**（已完成，第二批）：React + 纯规则引擎，9×9 标准数独，简单 / 普通 / 困难 / 专家四档难度（挖洞数与唯一解校验控制），每局生成合法且唯一解的谜题并分步异步生成避免卡顿；点击 / 触摸选格与数字盘输入 1–9，支持键盘数字键 / 方向键 / Delete / Backspace；笔记（候选数）模式、擦除、提示（计数）、撤销、同行 / 同列 / 同宫冲突高亮；计时器（首次输入开始，暂停冻结）、每档最佳用时持久化与破纪录提示、胜利结算与再来一局、难度持久化；支持 pause()/resume()；桌面侧栏与手机竖屏 / 横屏自适应布局。见 [#14](https://github.com/cholf5/minigames/issues/14)

### 持续质量项

- 全屏模式人工验证。见 [#7](https://github.com/cholf5/minigames/issues/7)
- 真机触屏验证。见 [#8](https://github.com/cholf5/minigames/issues/8)
- Firefox / Safari 兼容性验证。见 [#9](https://github.com/cholf5/minigames/issues/9)
