# Mini Games Collection

开源 HTML5 小游戏合集：一个统一的小游戏门户，所有游戏均可直接在浏览器运行，纯静态部署到 GitHub Pages。

## 特性

- **游戏大厅**：推荐游戏、全部游戏、搜索 + 分类 + 仅看收藏组合筛选、最近游玩；收藏与最近游玩保存在本地。
- **统一游戏运行时**：每款游戏实现 `GameModule` 生命周期接口，由 `GameManager` 负责加载、挂载、暂停/继续、重新开始、退出与资源清理；同一时间只运行一款游戏。
- **按需加载**：游戏代码通过动态 `import()` 懒加载；首页不会下载 Phaser 等游戏运行时。
- **个人化与设置**：游戏卡片与游戏页可一键收藏；设置中心提供主题三态（跟随系统 / 浅色 / 深色）、游戏音效开关与音量调节（0–100%，可试听示例音）、清除本地数据与关于信息。
- **全局音效**：纯 Web Audio API 实时合成的 16 个原创命名音效（点击、移动、得分、撞击、翻转、配对、消除、胜利、失败等），无任何外部音频文件或 CDN；首次用户手势后才创建/恢复 AudioContext，设置变更实时生效，内置同音效节流与并发声部上限，不支持的环境安全静默降级。全部 19 款游戏均已接入事件音效（核心与设置 UI 已完成）。
- **成就系统**：25 个原创新成就（6 个平台成就 + 19 个游戏里程碑），成就页展示总进度、分组筛选与各成就进度/解锁时间；解锁时全局 Toast 提示；全部 19 款游戏均已通过统一事件接口上报（含第三批推箱子、打地鼠、四子棋、霓虹躲避与第四批纸牌接龙、数织、晶核守卫、星尘快跑的专属里程碑）。
- **战绩分享图**：成就页与游戏页可一键生成原创品牌分享卡——1080×1350 成就卡展示进度环、游玩统计与 25 个成就图标网格（已解锁高亮、未解锁置灰），1080×1080 挑战卡展示游戏封面、分类、简介与该游戏专属成就状态；卡片跟随当前深 / 浅主题，纯 Canvas 本地绘制（中文系统字体、无外部图片/字体/CDN），支持下载 PNG 与 Web Share 系统分享，不支持时安全降级或隐藏分享按钮。
- **PWA 与离线游玩**：提供 Web App Manifest（standalone、主题色、原创 192/512 与 maskable 图标、apple-touch-icon）与手写 Service Worker（无新依赖）。生产构建自动生成带内容 hash 版本号的预缓存清单，首次访问后即可离线打开大厅、游玩全部 19 款游戏（含懒加载 chunk 与 Phaser）、刷新任意路由；新增构建版本后旧缓存自动清理。
- **本地数据**：最高分、设置（主题/音效/音量）、收藏、最近游玩、成就与游玩统计保存在 `localStorage`（`mini-games:` 前缀），按游戏 ID 隔离；存储不可用或数据损坏时自动降级。
- **响应式与主题**：支持桌面端、手机竖屏/横屏；深色 / 浅色 / 跟随系统主题；游戏页面支持全屏。
- **工程效率工具**：游戏目录自动发现（`import.meta.glob`，新增游戏只加 `src/games/<id>/`、不改任何共享文件，支持多任务并行开发）；`pnpm new:game` 生成 React / Canvas / Phaser 三种可玩脚手架（含原创封面、纯引擎与单测）；`pnpm run doctor` 静态体检元数据、资源、生命周期、自动发现约定与引擎纯度，CI 在构建前执行。
- **v2.0 目标：100 款游戏**：在保持按需加载、离线可用与现有平台体验不变的前提下，把游戏库从 19 款扩充到 100 款；自动发现注册与「只动游戏目录」的并行开发约定是扩容的基础设施。
- **MVP 游戏**：
  - **Snake**（Phaser 3）：键盘 / 滑动 / 虚拟方向键，速度随长度提升，最高分保存。
  - **Minesweeper**（React）：初级 / 中级 / 高级，首次点击安全、洪水展开、插旗、数字和弦、最佳用时。
  - **Tetris**（Canvas 2D）：7-bag 随机、SRS 旋转与踢墙、幽灵落点、下一个预览、锁定延迟、等级加速、触屏按钮。
- **v1.3 新游戏**：
  - **2048**（React + 纯规则引擎）：方向键 / WASD / 触摸滑动，相同数字合并计分、最高分本地保存、合成 2048 后可继续挑战、无路可走时结束并可重开。
  - **砖块爆破**（Phaser 3 + 纯规则引擎）：鼠标 / 触摸拖动与键盘控制挡板，多段血量彩色砖块、3 个原创关卡逐关加速、3 条生命、最高分本地保存，支持暂停 / 继续与胜负重开。
  - **五子棋**（Canvas 2D + React + 纯规则引擎 + AI）：15×15 棋盘黑棋先行，横 / 竖 / 斜连成五子获胜（长连判胜）；人机简单 / 普通 / 困难三档难度、可选执黑或执白，支持本地双人对战、悔棋、重新开始、连线高亮与结果遮罩，胜负平战绩本地保存。
  - **记忆翻牌**（React + 纯规则引擎）：简单 4×3 / 普通 4×4 / 困难 6×6 三档难度，翻开两张卡片配对，原创 SVG 图案与 3D 翻转动画；计时与步数统计、各难度最佳步数与最短用时本地保存、破纪录提示、胜利结算与重开，支持暂停冻结计时。
  - **数独**（React + 纯规则引擎）：9×9 标准数独，简单 / 普通 / 困难 / 专家四档难度，每局生成合法且唯一解的谜题；数字盘与键盘输入、方向键移动、笔记（候选数）模式、擦除、提示与撤销、冲突高亮；计时与各难度最佳用时本地保存、破纪录提示、胜利结算与再来一局，支持暂停冻结计时。
  - **乒乓球**（Canvas 2D + 纯规则引擎 + AI）：玩家 vs 电脑先得 7 分获胜，撞击点决定反弹角度、每次来回球速递增，开球倒计时与简单 / 普通 / 困难三档 AI（反应速度、移动速度、预判误差不同，三档均可被击败）；键盘（W/S、↑/↓，竖屏 ←/→、A/D）与鼠标 / 触摸直接控制挡板，横屏横向球场 / 竖屏纵向球场自适应；发光球与拖尾、撞击粒子、得分闪光、胜负遮罩与重开，胜负与最长回合本地保存，支持暂停冻结。
  - **星际防线（太空射击）**（Phaser 3 + 纯规则引擎）：驾驶星隼战机驻守防线，飞船自动开火，方向键 / WASD 或鼠标 / 触摸拖动走位；无尽波次逐步解锁直线侦察机、蛇形机、悬停瞄准炮艇与三向散射装甲舰，数量、速度与射速逐波提升；3 条生命、受击无敌闪烁、连击倍率得分与波次奖励，双发与护盾道具掉落；视差星空、原创矢量敌我造型、爆炸粒子与 HUD，最高分本地保存，支持暂停冻结与结束后重开，逻辑场地等比缩放居中适配桌面与手机竖屏 / 横屏。
  - **连连看**（React + 纯规则引擎）：找出两张相同图案的牌，用不超过 2 个拐点的路径连通消除（可穿过空白格或绕棋盘外圈）；简单 8×6 / 普通 10×8 / 困难 12×10 三档难度，生成与洗牌均保证有解；倒计时条、提示计数、洗牌、无解自动洗牌、暂停冻结计时与选牌、超时失败重来；24 种原创 SVG 图案与消除连线动画、胜负遮罩与庆祝，各难度最佳通关时间本地保存并提示破纪录，桌面与手机竖屏 / 横屏自适应。
  - **推箱子**（React + 纯规则引擎）：12 个原创关卡由易到难（求解器验证全部可解并给出最优步数参考）；箱子只能推不能拉，不可推入墙或另一箱；方向键 / WASD（长按连续移动）、U / Backspace 撤销、R 重置、触屏滑动与虚拟方向键；步数与推箱计数、每关最佳步数（仅更优时更新）与顺序解锁进度本地保存，关卡选择器展示已完成 / 当前 / 未解锁；过关结算（步数、推箱、最佳、下一关）与庆祝、原创地板 / 立体墙壁 / 木箱 / 角色与移动过渡、深浅主题可读、桌面与手机竖屏 / 横屏自适应。
  - **打地鼠**（React + 纯规则引擎）：3×3 洞口网格、45 秒限时回合，简单 / 普通 / 困难三档难度（出洞间隔、停留时长、同时数量与权重不同）；点击 / 触摸敲打冒头地鼠，普通 +10、金色 +30、炸弹 -15 并断连，连击每 3 次提升倍率（最高 x5），漏击不扣分但断连；原创 SVG 地鼠 / 金色地鼠 / 炸弹与命中、爆炸动画、连击浮字、HUD 与倒计时条；三档最高分与难度本地保存、结算统计（得分 / 命中 / 漏击 / 误击 / 最大连击）与新纪录提示；支持暂停冻结计时与地鼠，桌面与手机竖屏 / 横屏自适应。
  - **四子棋**（Canvas 2D + React + 纯规则引擎 + AI）：7 列 × 6 行标准棋盘，棋子受重力落到底部，横 / 竖 / 斜先连成四子获胜；点击 / 触摸 / 键盘选列落子，下落动画、最后一手标记、悬停预览与无效列反馈；人机简单 / 普通 / 困难三档难度（启发式评分 + 不同深度 alpha-beta 搜索与节点限制）、可选先手 / 后手，支持本地双人、悔棋（含取消电脑思考）、重新开始、四连高亮与胜负遮罩；胜负平战绩与难度 / 先后手设置本地保存，桌面与手机竖屏 / 横屏自适应。
  - **霓虹躲避**（Canvas 2D + 纯规则引擎）：在 720×720 霓虹竞技场中生存躲避，直线弹幕、追踪光球、扫射激光、旋转刀轮与带缺口的冲击环随时间逐波加速加密；方向键 / WASD、鼠标移动与触摸拖动（跟手不跳、不滚屏）；3 条命与受击无敌、擦弹与收集累积连击倍率（最高 ×5）、能量球充能与护盾道具；最高分本地保存，支持暂停冻结、结算重开，桌面与手机竖屏 / 横屏（短横屏侧栏 HUD）自适应。
  - **纸牌接龙**（React + 纯规则引擎）：标准 Klondike 单人纸牌，7 列牌桌、4 列基础堆与抽牌堆 / 废牌堆；点击选牌再点目标列移动、双击把牌送上基础堆、抽 1 张 / 抽 3 张可切换、多步撤销、自动收牌、计时与步数；每模式胜局 / 最少步数 / 最短用时本地保存；原创牌面与牌背、选中与可落位高亮、翻牌与胜利庆祝、深浅主题可读，桌面与手机 390 / 320 宽及横屏自适应。
  - **数织（Nonogram）**（React + 纯规则引擎）：根据每行 / 每列的数字线索推理隐藏像素画，连排数字代表一段连续色块；点击 / 轻点填色与取消、右键或长按标记 ✕（确定为空）、填色 / 标记模式切换，方向键移动光标、空格填色、X 标记、H 提示、R 重玩；行列提示数随完成变灰划线，可选错误检查、提示计数、计时与暂停冻结；10 个原创像素图案覆盖 5×5 / 10×10 / 15×15，全部经约束求解器验证唯一解；过关揭示彩色像素画，结算用时 / 最佳 / 新纪录并可下一关或重玩，每关最佳用时与关卡进度本地保存；原创棋盘与每 5 格粗线、填色 / 完成动画与庆祝、`prefers-reduced-motion` 降级，桌面与手机 390 / 320 宽及横屏自适应。
  - **晶核守卫（塔防）**（Phaser 3 + 纯规则引擎）：12×12 原创星港地图与蜿蜒敌人路线，25 个可建塔位；脉冲塔（单体速射）/ 震荡炮台（范围溅射）/ 霜缚塔（减速控制）各 3 级升级，出售返还 70% 投入；10 波敌人逐波强化，含疾行者、重甲兽、晶卫与最终 BOSS 裂晶巨兽；准备倒计时自动出怪或提前开波拿金币奖励，击杀 / 清波奖励、漏怪扣生命、1x / 2x 速度、暂停冻结、胜负遮罩与再来一局；点击塔位预览成本与射程，选中防御塔升级 / 出售，键盘 1/2/3、Space、U、X、F、Esc 快捷操作；最高波次、胜局与最高分保存到 `mini-games:tower-defense:stats`；全矢量路径 / 塔 / 敌人 / 弹道 / 粒子与 HUD，桌面侧栏、手机竖屏与横屏自适应。
  - **星尘快跑（无尽跑酷）**（Canvas 2D + 纯规则引擎）：原创星尘带横向自动卷轴，跳跃 / 可变高度二段跳、滑铲与空中快速落地躲过高悬横梁与巡逻无人机，高大的晶墙需要二段跳；可注入随机源的分组障碍生成器按速度调整间隔与组合，金币弧线引导正确动作；速度随距离递增，得分 = 距离米数 + 金币，最高分与最远距离保存在 `mini-games:endless-runner:high-score` / `:stats`；开始 / 结算 / 新纪录 / 重开、暂停冻结、键盘 / 鼠标 / 触屏点按与下滑（含触屏按钮）；原创昼夜渐变天空、多层视差山峦 / 建筑 / 云 / 星、角色跑步 / 跳跃 / 二段跳旋转 / 滑铲动画、速度线 / 落地扬尘 / 金币粒子与 HUD，`prefers-reduced-motion` 降级，桌面与手机 390 / 320 宽及横屏自适应。见 [#34](https://github.com/cholf5/minigames/issues/34)

## 技术栈

TypeScript · React 19 · Vite 7 · Phaser 3 · Tailwind CSS 4 · React Router 7（HashRouter） · pnpm · Vitest · ESLint · Prettier

## 快速开始

需要 Node.js 20+ 与 pnpm 10+。

```bash
pnpm install
pnpm dev        # http://localhost:5173/mini-games/
```

其他脚本：

```bash
pnpm test       # Vitest 单元测试
pnpm typecheck  # TypeScript 严格检查
pnpm lint       # ESLint
pnpm build      # 类型检查 + 生产构建（输出 dist/，含 dist/sw.js 与预缓存清单）
pnpm preview    # 本地预览生产构建（PWA/离线需在 preview 或部署环境验证）
pnpm icons      # 重新生成 public/icons/ 下的原创 PNG 图标
pnpm new:game   # 生成新游戏目录（自动发现，无需改共享文件），如 pnpm new:game star-catcher --type canvas
pnpm run doctor # 游戏体检：元数据 / 资源 / 自动发现约定 / 引擎纯度静态检查
pnpm format     # Prettier 格式化
```

## 目录结构

```text
src/
├── app/          # 入口、路由、布局、主题与收藏状态 Hook
├── components/   # 大厅与游戏页公共组件（含收藏按钮、设置中心、分享卡弹窗）
├── core/         # GameModule / GameRegistry / GameManager / Storage / RecentPlays / Favorites / Settings / Sound (+ sound/cues.ts) / Achievements / share (分享卡数据、Canvas 绘制、导出)
├── games/
│   ├── snake/        # Phaser 3 实现
│   ├── minesweeper/  # React 实现
│   ├── tetris/       # Canvas 2D + 纯规则引擎
│   ├── 2048/         # React + 纯规则引擎
│   ├── brick-breaker/ # Phaser 3 + 纯规则引擎
│   ├── gomoku/       # Canvas 2D + React + 纯规则引擎与 AI
│   ├── memory-match/ # React + 纯规则引擎 + 原创 SVG 图案
│   ├── sudoku/       # React + 纯规则引擎（唯一解生成 / 求解器 / 笔记 / 提示）
│   ├── table-tennis/ # Canvas 2D + 纯规则引擎与 AI（横 / 竖屏球场）
│   ├── space-shooter/ # Phaser 3 + 纯规则引擎（无尽波次太空射击）
│   ├── link-match/   # React + 纯规则引擎 + 原创 SVG 图案（连连看）
│   ├── sokoban/      # React + 纯规则引擎 + 12 个原创关卡（推箱子）
│   ├── whack-a-mole/ # React + 纯规则引擎 + 原创 SVG 角色（打地鼠）
│   ├── connect-four/ # Canvas 2D + React + 纯规则引擎与 AI（四子棋）
│   ├── neon-dodge/   # Canvas 2D + 纯规则引擎（霓虹弹幕生存躲避）
│   ├── klondike/     # React + 纯规则引擎（Klondike 纸牌接龙）
│   ├── nonogram/     # React + 纯规则引擎（数织 / 唯一解像素图案）
│   ├── tower-defense/ # Phaser 3 + 纯规则引擎（晶核守卫 / 波次塔防）
│   ├── endless-runner/ # Canvas 2D + 纯规则引擎（星尘快跑 / 无尽跑酷）
│   ├── categories.ts # 分类元数据
│   ├── discoverGames.ts # 自动发现装配与校验（纯函数）
│   └── registry.ts   # 游戏注册表（import.meta.glob 自动发现，目录即注册）
├── pages/        # LobbyPage / GamePage / AchievementsPage / NotFoundPage
├── pwa/          # 预缓存清单/版本哈希纯函数、SW 源码生成、Vite 构建插件、生产环境注册
└── styles/       # Tailwind 主题变量与游戏样式
public/
├── manifest.webmanifest # Web App Manifest（相对路径，兼容任意 BASE_PATH）
├── icons/        # 原创 PNG 图标（192/512、maskable、apple-touch-icon）
└── favicon.svg
scripts/
├── generate-icons.mjs   # 纯 Node 图标生成脚本（pnpm icons）
├── new-game.mjs         # 游戏脚手架（pnpm new:game）
├── doctor.mjs           # 游戏体检（pnpm run doctor）
└── lib/                 # 生成器 / doctor 的可测辅助模块与单测 fixture
docs/
├── ROADMAP.md    # 路线图与 GitHub Issues 跟踪
└── QA.md         # 质量验证报告（回归/全屏/触屏/兼容性）与手工检查清单
```

## 新增游戏

游戏目录即注册：大厅与路由通过 `import.meta.glob` 自动发现 `src/games/<id>/`，新增游戏**只动自己的目录**，不修改注册表、测试、共享样式或音效映射，因此多个游戏可以并行开发而互不冲突。

推荐使用脚手架：

```bash
pnpm new:game star-catcher --name "星之追逐" --type canvas --category action,casual
```

1. 生成器创建 `src/games/<id>/`：`metadata.ts`、`cover.svg`、`index.ts`、纯规则 `engine.ts` + `engine.test.ts`、`styles.css` 与可玩的 `GameModule`（React 含 `App.tsx`，Phaser 含 Scene）。不修改任何共享文件，`pnpm dev` / `pnpm build` 会自动收录。
2. 替换示例规则与界面；CSS、游戏内资源、局部辅助模块和可选的事件→音效映射都放在本游戏目录。音效直接使用 `sound.play('<cueId>')`（16 个全局 cue），数据用 `storage.game('<id>')`；专属成就里程碑可选，平台成就会按注册表自动计算。
3. 运行 `pnpm test && pnpm lint && pnpm typecheck && pnpm build && pnpm run doctor`。
4. 启动 `pnpm dev` 实际游玩验证，并检查切换游戏后无残留资源；README / ROADMAP 的登记由单独的文档任务统一处理。

手工创建时同样只需在 `src/games/<id>/` 补齐 `metadata.ts`、`index.ts`、`cover.svg` 与至少一个测试文件。详细规范见 [AGENTS.md](./AGENTS.md)。

## 部署到 GitHub Pages

1. 将仓库推送到 GitHub 的 `main` 分支。
2. 在仓库 **Settings → Pages** 中将 Source 设为 **GitHub Actions**。
3. `.github/workflows/deploy.yml` 会在推送或手动触发时执行 lint、测试、构建并发布 `dist/`。

构建使用相对仓库名的 `BASE_PATH`（默认 `/mini-games/`）。若仓库是 `<user>.github.io` 用户站点，请在 workflow 的 Build 步骤中将 `BASE_PATH` 改为 `/`。

路由使用 `HashRouter`（`/#/`、`/#/games/snake`、`/#/achievements`），刷新任意页面都不会 404。

## PWA 与离线支持

- **构建产物**：`pnpm build` 会在 `dist/` 生成 `manifest.webmanifest`、`icons/*.png` 与 `sw.js`。Vite 构建插件在所有资源（含 public/ 与懒加载游戏 chunk、Phaser chunk）输出后扫描 `dist/`，把除 `sw.js`、source map 与点文件外的全部文件写入 `sw.js` 的预缓存清单，缓存版本号取自这些文件的路径与内容 SHA-256。
- **图标**：`public/icons/` 下的 PNG 由 `scripts/generate-icons.mjs` 用纯 Node 生成（192/512 常规、192/512 maskable、180 apple-touch-icon），与 `favicon.svg` 保持同一套深色圆角底 + 紫青渐变手柄视觉；修改图标后运行 `pnpm icons` 并提交产物。
- **缓存与更新**：预缓存资源 cache-first；页面导航网络优先、断网回退缓存的 `index.html`；同源其他 GET 请求 stale-while-revalidate。安装时 `skipWaiting`，激活时清理旧版本 `mini-games-precache-*` / `mini-games-runtime-*` 缓存并 `clients.claim`；已被控制页面在检测到新构建接管后刷新一次加载新版本。每次发布新构建都会因内容变化生成新版本号，无需手动改版本。
- **路径兼容**：Manifest 使用 `./` 相对地址，Service Worker 以 `import.meta.env.BASE_URL` 注册脚本与 scope，SW 内部按 `self.registration.scope` 解析预缓存路径，因此可部署在 `/mini-games/` 或 `/` 等任意子路径。
- **开发模式**：`pnpm dev` 不生成/注册 Service Worker，也不产生缓存；Service Worker 仅在 HTTPS 或 localhost 的生产构建（`pnpm preview` / GitHub Pages）中生效。首次访问后即可离线使用；要测试离线可先打开一次页面，再在开发者工具中切到 Offline 并刷新。

## 许可

[MIT](./LICENSE)
