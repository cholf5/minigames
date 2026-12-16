# Mini Games Collection

开源 HTML5 小游戏合集：一个统一的小游戏门户，所有游戏均可直接在浏览器运行，纯静态部署到 GitHub Pages。当前收录 **60 款**游戏，按分类的完整目录（名称、id、实现方式与简介）见 [docs/GAMES.md](./docs/GAMES.md)。

## 游戏总览

- **60 款游戏**：平台起点 3 款 + v1.3 四批 16 款 + v2.0 并行扩建 waves 5–17 新增 41 款（wave 17 已合入）。
- **主分类分布**：益智 20、休闲 18、街机 10、策略 6、经典 4、动作 2；游戏可同时属于多个分类。
- **起点 3 款**：Snake（Phaser 3）、Minesweeper（React）、Tetris（Canvas 2D）。
- **v1.3 四批 16 款**：2048、砖块爆破、五子棋、记忆翻牌；数独、乒乓球、星际防线、连连看；推箱子、打地鼠、四子棋、霓虹躲避；纸牌接龙、数织、晶核守卫、星尘快跑。
- **v2.0 新增 41 款**（waves 5–17）：桌上冰球、射箭挑战、投篮挑战、保龄球、飞镖挑战、台球挑战、彩泡消消、空当接龙、蜘蛛纸牌、跳棋、黑白棋、井字棋、数桥、数回、六角扫雷、拼图大师、找不同、滑块拼图、词语寻宝、猜词挑战、打字竞速、字母重组、宝石三消、声光记忆、反应挑战、节奏点击、落球挑战、街道穿越、云间穿行、迷雾迷宫、色彩牌对战、24 点、彩液分类、数字侦探、麻将纸牌、国际象棋、管道连接、成语接龙、弹珠台、霓虹车道、21 点。
- 每款游戏的 id、分类、实现类型与简介见 [docs/GAMES.md](./docs/GAMES.md)，进度与批次见 [docs/ROADMAP.md](./docs/ROADMAP.md)。

## 特性

- **游戏大厅**：推荐游戏、全部游戏、搜索 + 分类 + 仅看收藏组合筛选、最近游玩；收藏与最近游玩保存在本地。
- **统一游戏运行时**：每款游戏实现 `GameModule` 生命周期接口，由 `GameManager` 负责加载、挂载、暂停/继续、重新开始、退出与资源清理；同一时间只运行一款游戏。
- **按需加载**：游戏代码通过动态 `import()` 懒加载；首页不会下载 Phaser 等游戏运行时。
- **个人化与设置**：游戏卡片与游戏页可一键收藏；设置中心提供主题三态（跟随系统 / 浅色 / 深色）、游戏音效开关与音量调节（0–100%，可试听示例音）、清除本地数据与关于信息。
- **全局音效**：纯 Web Audio API 实时合成的 16 个原创命名音效（点击、移动、得分、撞击、翻转、配对、消除、胜利、失败等），无任何外部音频文件或 CDN；首次用户手势后才创建/恢复 AudioContext，设置变更实时生效，内置同音效节流与并发声部上限，不支持的环境安全静默降级。v1.3 的 19 款游戏通过共享事件映射接入，v2.0 新增游戏在各自目录内直接调用全局 cue。
- **成就系统**：25 个原创新成就（6 个平台成就 + 19 个游戏里程碑），成就页展示总进度、分组筛选与各成就进度/解锁时间；解锁时全局 Toast 提示。v1.3 的 19 款游戏都有专属里程碑并通过统一事件接口上报（含推箱子、打地鼠、四子棋、霓虹躲避与纸牌接龙、数织、晶核守卫、星尘快跑的专属里程碑）；v2.0 新增游戏不强制专属里程碑，自动参与按注册表计算的平台成就。
- **战绩分享图**：成就页与游戏页可一键生成原创品牌分享卡——1080×1350 成就卡展示进度环、游玩统计与 25 个成就图标网格（已解锁高亮、未解锁置灰），1080×1080 挑战卡展示游戏封面、分类、简介与该游戏专属成就状态；卡片跟随当前深 / 浅主题，纯 Canvas 本地绘制（中文系统字体、无外部图片/字体/CDN），支持下载 PNG 与 Web Share 系统分享，不支持时安全降级或隐藏分享按钮。
- **PWA 与离线游玩**：提供 Web App Manifest（standalone、主题色、原创 192/512 与 maskable 图标、apple-touch-icon）与手写 Service Worker（无新依赖）。生产构建自动生成带内容 hash 版本号的预缓存清单，首次访问后即可离线打开大厅、游玩全部游戏（含懒加载 chunk 与 Phaser）、刷新任意路由；新增构建版本后旧缓存自动清理。
- **本地数据**：最高分、设置（主题/音效/音量）、收藏、最近游玩、成就与游玩统计保存在 `localStorage`（`mini-games:` 前缀），按游戏 ID 隔离；存储不可用或数据损坏时自动降级。
- **响应式与主题**：支持桌面端、手机竖屏/横屏；深色 / 浅色 / 跟随系统主题；游戏页面支持全屏。
- **工程效率工具**：游戏目录自动发现（`import.meta.glob`，新增游戏只加 `src/games/<id>/`、不改任何共享文件，支持多任务并行开发）；`pnpm new:game` 生成 React / Canvas / Phaser 三种可玩脚手架（含原创封面、纯引擎与单测）；`pnpm run doctor` 静态体检元数据、资源、生命周期、自动发现约定与引擎纯度，CI 在构建前执行。
- **v2.0 目标：100 款游戏**：在保持按需加载、离线可用与现有平台体验不变的前提下，把游戏库从 19 款扩充到 100 款；目前已完成 60 款（60/100，60 款里程碑已达成），自动发现注册与「只动游戏目录」的并行开发约定是扩容的基础设施。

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
│   ├── <id>/         # 每款游戏一个目录：metadata.ts、index.ts、cover.svg、纯引擎 + 测试与实现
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
├── GAMES.md      # 游戏目录索引（当前 60 款，按分类分组）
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
4. 启动 `pnpm dev` 实际游玩验证，并检查切换游戏后无残留资源；README / ROADMAP / `docs/GAMES.md` 的登记由单独的文档任务统一处理。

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
