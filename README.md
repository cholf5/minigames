<p align="center">
  <img src="docs/media/banner.svg" alt="Mini Games Collection 横幅：100 款开箱即玩的开源 HTML5 小游戏合集" width="100%">
</p>

<p align="center">
  <a href="https://cholf5.github.io/minigames/"><img src="https://img.shields.io/badge/%E2%96%B6_%E7%AB%8B%E5%8D%B3%E5%9C%A8%E7%BA%BF%E8%AF%95%E7%8E%A9-cholf5.github.io%2Fminigames-8b5cf6?style=for-the-badge&logoColor=white" alt="立即在线试玩"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/%E6%B8%B8%E6%88%8F-100%20%E6%AC%BE-8b5cf6?style=flat-square" alt="100 款游戏">
  <img src="https://img.shields.io/badge/%E5%88%86%E7%B1%BB-6%20%E5%A4%A7%E7%B1%BB-22d3ee?style=flat-square" alt="6 大分类">
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/React-19-61dafb?style=flat-square&logo=react&logoColor=0b1224" alt="React 19">
  <img src="https://img.shields.io/badge/Vite-7-646cff?style=flat-square&logo=vite&logoColor=white" alt="Vite 7">
  <img src="https://img.shields.io/badge/Phaser-3-8b5cf6?style=flat-square" alt="Phaser 3">
  <img src="https://img.shields.io/badge/PWA-Offline%20Ready-22c55e?style=flat-square" alt="PWA 离线可玩">
  <img src="https://img.shields.io/badge/License-MIT-16a34a?style=flat-square" alt="MIT License">
</p>

> **一个大厅，100 款小游戏。** 纯前端、即点即玩、无需登录与安装；按需加载、离线可玩，桌面与手机都能随时来一局。

**在线试玩：[https://cholf5.github.io/minigames/](https://cholf5.github.io/minigames/)**

---

## 先看一眼

<p align="center">
  <img src="docs/media/lobby.webp" alt="Mini Games Collection 游戏大厅：推荐游戏、搜索、分类筛选与全部 100 款游戏" width="100%">
</p>

## 动起来看看

| [Snake](https://cholf5.github.io/minigames/#/games/snake) · Phaser 3 | [Tetris](https://cholf5.github.io/minigames/#/games/tetris) · Canvas 2D |
| --- | --- |
| ![Snake 实机演示](docs/media/game-snake.gif) | ![Tetris 实机演示](docs/media/game-tetris.gif) |
| **[振翅飞行](https://cholf5.github.io/minigames/#/games/wings) · Canvas 2D** | **[节奏踏步](https://cholf5.github.io/minigames/#/games/beat-tap) · Canvas 2D** |
| ![振翅飞行实机演示](docs/media/game-wings.gif) | ![节奏踏步实机演示](docs/media/game-beat-tap.gif) |

> 以上动图均为真实运行画面录制（640–680px、8–10fps，3–4 秒）。

## 精选游戏截图

| [Snake](https://cholf5.github.io/minigames/#/games/snake) · Phaser 3 | [Tetris](https://cholf5.github.io/minigames/#/games/tetris) · Canvas 2D |
| --- | --- |
| ![Snake 游戏截图](docs/media/game-snake.webp) | ![Tetris 游戏截图](docs/media/game-tetris.webp) |
| **[振翅飞行](https://cholf5.github.io/minigames/#/games/wings) · Canvas 2D** | **[节奏踏步](https://cholf5.github.io/minigames/#/games/beat-tap) · Canvas 2D** |
| ![振翅飞行游戏截图](docs/media/game-wings.webp) | ![节奏踏步游戏截图](docs/media/game-beat-tap.webp) |
| **[坦克对战](https://cholf5.github.io/minigames/#/games/tank-battle) · Canvas 2D** | **[像素跳跳](https://cholf5.github.io/minigames/#/games/pixel-jump) · Canvas 2D** |
| ![坦克对战游戏截图](docs/media/game-tank-battle.webp) | ![像素跳跳游戏截图](docs/media/game-pixel-jump.webp) |
| **[晶核守卫](https://cholf5.github.io/minigames/#/games/tower-defense) · Phaser 3** | **[麻将纸牌](https://cholf5.github.io/minigames/#/games/mahjong-solitaire) · React** |
| ![晶核守卫游戏截图](docs/media/game-tower-defense.webp) | ![麻将纸牌游戏截图](docs/media/game-mahjong-solitaire.webp) |
| **[国际象棋](https://cholf5.github.io/minigames/#/games/chess) · React** | **[2048](https://cholf5.github.io/minigames/#/games/2048) · React** |
| ![国际象棋游戏截图](docs/media/game-chess.webp) | ![2048 游戏截图](docs/media/game-2048.webp) |

## 100 款游戏封面墙

<p align="center">
  <img src="docs/media/cover-wall.webp" alt="Mini Games Collection 100 款游戏原创封面墙" width="100%">
</p>

完整目录（名称、id、分类、实现方式与玩法说明）见 **[docs/GAMES.md](./docs/GAMES.md)**。

## 游戏总览

- **共 100 款游戏**，全部为原创实现与原创封面，按 **6 大分类**组织：益智 Puzzle、休闲 Casual、街机 Arcade、策略 Strategy、经典 Classic、动作 Action（一款游戏可带多个分类标签）。
- **主分类分布**：益智 34、休闲 30、街机 14、策略 11、动作 6、经典 5。
- **实现构成**：React 58 款、Canvas 2D 31 款、React + Canvas 2D 6 款、Phaser 3 5 款；每款游戏都是独立懒加载 chunk，大厅首屏不加载任何游戏实现或 Phaser。
- **玩法覆盖**：经典街机与动作（Snake、Tetris、砖块爆破、坦克对战、星际防线、晶核守卫、霓虹躲避、霓虹车道、像素跳跳、振翅飞行、节奏踏步、节奏点击）、益智解谜（2048、数独、扫雷、数织、数桥、数回、数和、聪明格、摩天楼、汉诺塔、熄灯谜题、独立钻石棋、光路折射、七巧板、方块拼图、彩液分类、宝石三消）、棋牌与策略（五子棋、国际象棋、跳棋、黑白棋、四子棋、井字棋、九子棋、六角棋、海战棋、纸牌接龙、空当接龙、蜘蛛纸牌、麻将纸牌、21 点、多米诺接龙、播棋）、休闲与技巧（投篮、射箭、保龄球、飞镖、台球、迷你高尔夫、冰壶、点球大战、切水果、瞄准训练、反应挑战、打字竞速、猜词、成语接龙、诗词填空）。
- 进度与批次记录见 **[docs/ROADMAP.md](./docs/ROADMAP.md)**。

## 特性

- **游戏大厅**：推荐游戏、全部 100 款游戏、搜索 + 分类 + 仅看收藏组合筛选、最近游玩与收藏；所有筛选状态清晰可复位。
- **统一游戏运行时**：每款游戏实现 `GameModule` 生命周期接口（`mount` / `pause` / `resume` / `unmount`），由 `GameManager` 统一负责动态加载、挂载、暂停/继续、重新开始、退出与资源清理；同一时间只运行一款游戏，切换/退出后不残留定时器、事件监听或画布。
- **按需加载**：通过 `import.meta.glob` 自动发现游戏目录，元数据静态导入、游戏实现懒加载；每款游戏独立分包，Phaser 仅在进入对应游戏时才下载。
- **成就系统（41 个）**：
  - **22 个平台成就**：首次启动、收藏 3 / 10 / 25 款、玩过 5 / 25 / 50 / 75 / 100 款不同游戏、累计游玩 20 / 50 / 100 / 250 / 500 次、覆盖全部 6 个分类、玩遍全部上线游戏，以及 6 个「分类全收集」成就。
  - **19 个游戏专属里程碑**：由游戏通过类型安全的 `reportGameEvent` 统一事件接口上报（如四行齐消、专家数独、困难 AI 获胜、最优步数过关等）。
  - **100 款全覆盖**：每款游戏都至少属于一个分类，因此全部 100 款游戏都有清晰的成就路径；成就页支持总进度、分组筛选、逐项进度条与解锁时间，解锁时弹出全局 Toast。
- **战绩分享图**：成就页与游戏页一键生成原创品牌分享卡——1080×1350 成就卡（进度环、游玩统计与全部 41 个成就图标自适应网格）、1080×1080 挑战卡（原创封面、分类、简介与专属成就状态）；跟随深浅主题，纯 Canvas 本地绘制（仅中文系统字体，无外部图片/CDN），支持下载 PNG 与系统分享，不支持时安全降级。
- **全局音效**：纯 Web Audio API 实时合成的 16 个原创命名音效（点击、移动、得分、撞击、翻转、配对、消除、胜利、失败等），无任何外部音频文件或 CDN；首次用户手势后才创建/恢复 `AudioContext`，设置变更实时生效，内置同音效节流与并发声部上限，不支持的环境安全静默降级。
- **PWA 与离线游玩**：Web App Manifest（standalone、主题色、原创 192/512 与 maskable 图标、apple-touch-icon）与手写 Service Worker（无新依赖）。生产构建自动生成带内容 hash 版本号的预缓存清单，首次访问后即可离线打开大厅并游玩全部 100 款游戏（含懒加载 chunk 与 Phaser）；刷新任意路由不白屏，新版本自动清理旧缓存。
- **个人化与设置**：主题三态（跟随系统 / 浅色 / 深色）、音效开关与音量调节（0–100%，可试听）、收藏、全屏模式、清除本地数据与关于信息。
- **本地数据**：最高分、设置、收藏、最近游玩、成就与游玩统计保存在 `localStorage`（`mini-games:` 前缀），按游戏 ID 隔离；存储不可用或数据损坏时自动降级。
- **响应式与主题**：覆盖桌面端、手机竖屏/横屏与 320px 窄屏；深色 / 浅色 / 跟随系统主题；支持全屏与触屏虚拟按键。
- **工程效率**：游戏目录即注册（新增游戏只需新增 `src/games/<id>/`）；`pnpm new:game` 生成 React / Canvas / Phaser 三种可玩脚手架；`pnpm run doctor` 静态体检元数据、资源、生命周期、自动发现约定与引擎纯度，CI 在构建前强制执行。

## 技术栈

| 领域 | 选型 |
| --- | --- |
| 语言 | TypeScript（strict） |
| 界面 | React 19 · React Router 7（HashRouter）· Tailwind CSS 4 |
| 构建 | Vite 7 · pnpm 10 |
| 游戏引擎 | Phaser 3（5 款）· Canvas 2D（37 款，含 React + Canvas 2D 6 款）· React（58 款） |
| 声音 | Web Audio API 实时合成（零音频文件） |
| 分享图 | Canvas 2D 本地渲染（零外部资源） |
| 离线 | 手写 Service Worker + Web App Manifest |
| 质量 | Vitest · ESLint（flat config）· Prettier · `pnpm run doctor` |

## 快速开始

需要 Node.js 20+ 与 pnpm 10+。

```bash
pnpm install
pnpm dev          # http://localhost:5173/mini-games/
```

常用脚本：

```bash
pnpm test         # Vitest 全量单元测试
pnpm typecheck    # TypeScript 严格检查
pnpm lint         # ESLint
pnpm build        # 类型检查 + 生产构建（产物输出到 dist/，含 dist/sw.js 与预缓存清单）
pnpm preview      # 本地预览生产构建（PWA / 离线需在 preview 或部署环境验证）
pnpm icons        # 重新生成 public/icons/ 下的原创 PNG 图标
pnpm new:game     # 生成新游戏目录（如 pnpm new:game star-catcher --type canvas）
pnpm run doctor   # 游戏体检：全部 100 款游戏静态健康检查
pnpm format       # Prettier 格式化
```

## 目录结构

```text
src/
├── app/                 # 入口、路由、布局、主题与收藏状态 Hook
├── components/          # 大厅与游戏页公共组件（收藏、设置、分享卡、成就 Toast 等）
├── core/                # 平台核心：GameModule / GameRegistry / GameManager / Storage /
│                        #   RecentPlays / Favorites / Settings / Sound / Achievements / share
├── games/
│   ├── <id>/            # 每款游戏一个目录：metadata.ts、index.ts、cover.svg、纯引擎 + 测试与实现
│   ├── categories.ts    # 分类元数据（6 大分类）
│   ├── discoverGames.ts # 自动发现装配与校验（纯函数）
│   ├── registry.ts      # 游戏注册表（import.meta.glob 自动发现，目录即注册）
│   └── milestoneEvents.ts # 成就里程碑事件纯映射
├── pages/               # LobbyPage / GamePage / AchievementsPage / NotFoundPage
├── pwa/                 # 预缓存清单与版本哈希、SW 源码生成、Vite 构建插件、生产注册
└── styles/              # Tailwind 主题变量与全局样式
public/
├── manifest.webmanifest # Web App Manifest（相对路径，兼容任意 BASE_PATH）
├── icons/               # 原创 PNG 图标（192/512、maskable、apple-touch-icon）
└── favicon.svg
scripts/
├── generate-icons.mjs   # 纯 Node 图标生成脚本（pnpm icons）
├── new-game.mjs         # 游戏脚手架（pnpm new:game）
├── doctor.mjs           # 游戏体检（pnpm run doctor）
└── lib/                 # 生成器 / doctor 的可测辅助模块与单测 fixture
docs/
├── GAMES.md             # 全部 100 款游戏目录（按分类分组）
├── ROADMAP.md           # 版本路线图、扩建进度与质量状态
├── QA.md                # 质量验证报告与手工检查清单
└── media/               # README 真实运行截图、GIF、封面墙与横幅
```

## 架构一览

- **目录即注册**：`src/games/registry.ts` 用两个 `import.meta.glob` 自动发现 `src/games/*/metadata.ts`（同步、轻量）与 `src/games/*/index.ts`（懒加载）；`discoverGames.ts` 校验目录名 / id / 重复项并稳定排序。新增游戏无需修改注册表、测试清单或共享配置。
- **统一生命周期**：`GamePage` 调用 `GameManager.start(id, host)`，切换/退出时 `stop()` 卸载；每个模块必须自行释放监听器、定时器、RAF、Phaser 实例、React 根与 DOM；支持 `pause`/`resume` 的游戏自动启用工具栏暂停，切后台自动暂停。
- **纯引擎 + 可测规则**：游戏规则放在纯 `engine.ts`（无 DOM / 平台依赖，可在 Node 环境单测），UI / 渲染 / 输入在游戏层；音效只在游戏层调用全局 `sound.play(cue)`，成就在游戏层上报类型化事件。
- **PWA 构建插件**：`vite build` 结束时扫描 `dist/` 生成手写 Service Worker；缓存版本由全部预缓存文件的路径与 SHA-256 内容哈希派生，页面导航网络优先、静态资源缓存优先、同源其他请求 stale-while-revalidate，更新后自动清理旧缓存。

## 新增一款游戏

游戏目录即注册，新增游戏只需在 `src/games/<id>/` 内完成，无需改动平台共享文件：

```bash
pnpm new:game star-catcher --name "星之追逐" --type canvas --category action,casual
```

1. 生成器创建 `src/games/<id>/`：`metadata.ts`、`cover.svg`、`index.ts`、纯规则 `engine.ts` + `engine.test.ts`、`styles.css` 与可玩的 `GameModule`（React 含 `App.tsx`，Phaser 含 Scene）。`pnpm dev` / `pnpm build` 会自动收录。
2. 替换示例规则与界面；CSS、资源、局部辅助模块和可选的事件→音效映射都放在本游戏目录。使用全局 `sound.play('<cueId>')`（16 个 cue）、`storage.game('<id>')`；专属成就里程碑可选，新游戏会自动参与平台成就与分类全收集。
3. 运行 `pnpm test && pnpm lint && pnpm typecheck && pnpm build && pnpm run doctor`。
4. 启动 `pnpm dev` 实际游玩验证键盘 / 鼠标 / 触屏、暂停、重开、退出与切换清理；最后在 [docs/GAMES.md](./docs/GAMES.md) 补登记。详细规范见 [AGENTS.md](./AGENTS.md)。

## 质量与验证

- `pnpm run doctor`：扫描全部 100 款游戏，检查必要文件、id 与目录一致性、元数据规则、分类合法性、`cover.svg` viewBox、外部资源 / 直读 `localStorage` / 自建 `AudioContext` 禁令、纯引擎纯度与 Phaser 生命周期约定——**100 款游戏，0 错误 0 警告**。
- `pnpm test`：Vitest（Node 环境）覆盖平台存储、生命周期与竞态清理、发现与筛选、音效、成就与里程碑、分享卡数据、PWA 预缓存与 Service Worker、工具脚本，以及各游戏的纯规则引擎。
- 浏览器实测：Chrome 无头模式（CDP）验证大厅、游戏运行/暂停/重开/退出清理、PWA 离线、全屏、触屏模拟与成就解锁展示；README 中的全部截图与 GIF 均来自真实运行画面。
- CI：每次推送 `main` 或手动触发时执行 lint、测试、`doctor` 与生产构建，并发布到 GitHub Pages。

## 部署到 GitHub Pages

在线站点：**[https://cholf5.github.io/minigames/](https://cholf5.github.io/minigames/)**

1. 推送到 GitHub 的 `main` 分支。
2. 仓库 **Settings → Pages → Source** 选择 **GitHub Actions**。
3. `.github/workflows/deploy.yml` 自动执行 lint、测试、`pnpm run doctor`、构建并发布 `dist/`。

构建使用相对仓库名的 `BASE_PATH`（默认 `/mini-games/`）；若仓库是 `<user>.github.io` 用户站点，将 workflow 构建步骤中的 `BASE_PATH` 改为 `/` 即可。路由使用 `HashRouter`（`/#/`、`/#/games/snake`、`/#/achievements`），刷新任意页面都不会 404。

## PWA 与离线支持

- **构建产物**：`pnpm build` 在 `dist/` 生成 `manifest.webmanifest`、`icons/*.png` 与 `sw.js`。Vite 构建插件扫描 `dist/`（含全部游戏懒加载 chunk 与 Phaser chunk），把除 `sw.js`、source map 与点文件外的全部文件写入预缓存清单，缓存版本号取自文件路径与内容 SHA-256。
- **图标**：`public/icons/` 下的 PNG 由 `scripts/generate-icons.mjs` 纯 Node 生成（192/512 常规、192/512 maskable、180 apple-touch-icon），与 `favicon.svg` 共用深色圆角底 + 紫青渐变手柄视觉。
- **缓存与更新**：预缓存资源 cache-first；页面导航网络优先、断网回退缓存 `index.html`；同源其他 GET 请求 stale-while-revalidate。安装时 `skipWaiting`，激活时清理旧版本 `mini-games-precache-*` / `mini-games-runtime-*` 缓存并调用 `clients.claim()`；已受控页面检测到新版本接管后刷新一次。每次构建内容变化都会生成新版本号。
- **路径兼容**：Manifest 使用 `./` 相对地址，Service Worker 按 `import.meta.env.BASE_URL` 与 `self.registration.scope` 解析路径，可部署在 `/mini-games/` 或 `/` 等任意子路径。
- **开发模式**：`pnpm dev` 不生成、不注册 Service Worker；Service Worker 仅在 HTTPS 或 localhost 的生产构建（`pnpm preview` / GitHub Pages）中生效。首次访问后即可离线使用；要测试离线可先打开一次页面，再在开发者工具中切到 Offline 并刷新。

## 文档

- [docs/GAMES.md](./docs/GAMES.md) — 100 款游戏完整目录（按分类分组）
- [docs/ROADMAP.md](./docs/ROADMAP.md) — 版本路线图、扩建批次与完成状态
- [docs/QA.md](./docs/QA.md) — 质量验证报告与手工检查清单
- [AGENTS.md](./AGENTS.md) — 面向贡献者与自动化代理的工程约定

## 许可

[MIT](./LICENSE)
