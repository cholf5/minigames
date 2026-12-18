# Mini Games Collection 路线图

需求与进度通过 GitHub Issues（[cholf5/minigames](https://github.com/cholf5/minigames/issues)）与本文件共同跟踪。

## 愿景

做一个开源、纯静态、离线可用的 HTML5 小游戏合集：打开浏览器即可即点即玩，无需登录与安装；游戏彼此独立、按需加载，平台层提供统一的发现、收藏、设置与本地数据体验。

## 版本状态

### v1.0 — MVP（已完成，已部署上线）

已完成：

- 三款游戏：Snake（Phaser 3）、Minesweeper（React）、Tetris（Canvas 2D + 纯引擎）。
- 平台核心：游戏注册表与按需加载、统一生命周期管理（暂停/继续/重开/退出清理）、本地存储隔离与降级、最近游玩、推荐/分类/搜索、深色与浅色主题、响应式布局、单元测试与 CI 构建流程。

部署：GitHub Pages 已上线，<https://cholf5.github.io/minigames/>（此前因仓库私有而挂起的部署项已解决，见 [#4](https://github.com/cholf5/minigames/issues/4)）。

### v1.1 — 个人化与设置（已完成）

- **游戏收藏**：核心收藏模块、卡片与游戏页收藏切换、大厅收藏筛选与空状态。见 [#1](https://github.com/cholf5/minigames/issues/1)
- **设置中心**：导航栏设置入口、主题三态（跟随系统 / 浅色 / 深色）、清除本地数据、关于信息。见 [#2](https://github.com/cholf5/minigames/issues/2)
- **游戏库筛选整合**：搜索 + 分类 + 仅看收藏组合筛选，计数/空状态/清空筛选一致。见 [#3](https://github.com/cholf5/minigames/issues/3)

### v1.2 — 平台能力（已完成）

- **成就系统**（已完成）：
  - 核心成就模块（`src/core/Achievements.ts`、`src/core/achievements/`）：21 个原创新成就（6 个平台成就 + 15 个游戏里程碑），持久化到 `mini-games:achievements`，含损坏数据清洗降级、解锁去重与首次时间、订阅/快照接口、解锁通知。
  - 统一游戏事件接口 `reportGameEvent(event)`（typed discriminated union）已定义并带测试；`recordPlay(gameId)` 已在 GamePage 接入，收藏变化自动评估平台成就。
  - 成就页面 `#/achievements`、导航栏入口（桌面与移动端）、全局解锁 Toast（可叠加/关闭/aria-live/reduced-motion）；清除本地数据时同步重置。
  - 第一步 Issue：[#18](https://github.com/cholf5/minigames/issues/18)（已完成）。
  - 第二步（已完成）：11 款游戏里程碑上报接入（Snake、扫雷、俄罗斯方块、2048、砖块爆破、五子棋、记忆翻牌、数独、乒乓球、星际防线、连连看），通过 `src/games/milestoneEvents.ts` 纯映射在既有状态跳转点上报并带单测；[#19](https://github.com/cholf5/minigames/issues/19)（已完成）。
  - 第三步（已完成，第三批 4 款补齐）：新增推箱子（最优步数过关）、打地鼠（单局 400 分）、四子棋（击败困难 AI）、霓虹躲避（到达第 3 波）4 个游戏里程碑，成就总数 17 → 21；沿用统一事件接口与纯映射上报，新增事件校验/匹配与单测；[#29](https://github.com/cholf5/minigames/issues/29)（已完成）。
- **全局音效**（已完成）：
  - 第一步（已完成）：核心音效模块 `src/core/Sound.ts` + `src/core/sound/cues.ts`（16 个原创命名 cue：`click`、`select`、`move`、`tick`、`score`、`hit`、`bounce`、`flip`、`match`、`error`、`clear`、`powerup`、`shoot`、`wave`、`win`、`lose`，纯 Web Audio API 实时合成，无外部音频文件/CDN/新依赖；懒创建 AudioContext、应用根组件首次 pointerdown/keydown 解锁、主增益平滑跟随设置、同 cue 节流 40ms、并发声部上限 12、失败安全降级）；全局设置新增 `soundEnabled`（默认开）与 `volume`（0–1，默认 0.7），兼容旧版设置并清洗非法值，提供稳定 `subscribe`/`getSnapshot`；设置中心新增「音效」区域（开关、音量滑条、关闭时禁用、试听示例音、清除数据恢复默认）；应用入口首次交互解锁音频；含单元测试。见 [#21](https://github.com/cholf5/minigames/issues/21)（已完成）。
  - 第二步（已完成，见 [#22](https://github.com/cholf5/minigames/issues/22)）：游戏接入（两批，共 11 款）——各游戏仅在 UI/游戏层调用类型安全的命名 cue `sound.play(cueId)`，不自行创建 AudioContext、不引入外部音频资源。
    - 第一批（已完成，4 款）：Snake（吃食物 `score`、结束 `lose`/通关 `win`、重开 `select`）、2048（合并得分 `score`、合成 2048 `win`、结束 `lose`、重开/继续 `click`/`select`，无效移动静默）、记忆翻牌（翻牌 `flip`、配对 `match`、错配 `error`、通关 `win`、按钮/难度切换 `click`）、星际防线（开火 `shoot`、击毁 `score`、受击/失盾 `hit`、道具 `powerup`、新波次 `wave`、开始/重开 `select`、结束 `lose`）。事件到 cue 的纯映射见 `src/games/soundCues.ts`（带单测）。
    - 第二批（已完成，7 款）：扫雷（翻开/和弦 `click`，洪水展开只响一次；插旗 `tick`；踩雷 `hit`+失败 `lose`；获胜 `win`；难度切换/重开/插旗模式 `click`）、俄罗斯方块（旋转 `tick`、硬降 `hit`、消 1–3 行 `clear`、消 4 行 `match`、升级 `wave`、结束 `lose`、重开 `select`）、砖块爆破（发球/重开 `select`、撞挡板 `bounce`、击中砖块 `hit`、击碎砖块 `score`、失球 `hit`、过关 `clear`、通关 `win`、失败 `hit`+`lose`，每帧至多一种反馈）、五子棋（落子 `tick`、胜负 `win`/`lose`、悔棋/重开/切换模式与难度 `click`、无效点击静默）、数独（选格/擦除/撤销/笔记模式/难度 `click`、填入与笔记 `tick`、冲突 `error`、提示 `powerup`、新局 `select`、完成 `win`）、乒乓球（挡板击球 `bounce`、得分 `score`、发球 `tick`、胜负 `win`/`lose`、难度/重开 `click`）、连连看（选牌 `select`、取消 `click`、无效 `error`、消除 `match`、通关 `win`、提示 `tick`、洗牌 `move`、超时 `lose`、重开/难度 `click`）。事件到 cue 的纯映射与单测扩展至 `src/games/soundCues.ts` / `src/games/soundCues.test.ts`。
- **PWA / 离线支持**（已完成，见 [#23](https://github.com/cholf5/minigames/issues/23)）：
  - Web App Manifest `public/manifest.webmanifest`：应用名称、简短名称、描述、相对 `start_url`/`scope`（兼容任意 `BASE_PATH` 子路径）、`display: standalone`、主题色与背景色；原创 PNG 图标 192/512、maskable 192/512 与 apple-touch-icon 180 由 `scripts/generate-icons.mjs`（`pnpm icons`，纯 Node、无新依赖）基于品牌视觉生成。`index.html` 接入 manifest、apple-touch-icon 与 theme-color。
  - 手写 Service Worker（无 Workbox 等新依赖）：`src/pwa/` 提供纯函数与 Vite 构建插件，在 `vite build` 的 `closeBundle` 阶段扫描 `dist/` 生成 `dist/sw.js` 与预缓存清单（`index.html`、JS/CSS、全部封面 SVG、图标、manifest、11 款游戏懒加载 chunk 与 Phaser chunk；排除 `sw.js`、source map 与点文件）。缓存版本由所有预缓存文件的路径 + 内容 SHA-256 派生（12 位 hash）；安装时预缓存全部资源并 `skipWaiting`，激活时删除旧版本的 `mini-games-precache-*` / `mini-games-runtime-*` 缓存并 `clients.claim`。
  - 运行时策略：页面导航网络优先、失败回退预缓存的 `index.html`（Hash 路由刷新离线可用）；预缓存资源 cache-first；其他同源 GET 请求 stale-while-revalidate 并回填运行时缓存；不拦截非 GET 与跨域请求；注册脚本 URL 与 scope 均按 `import.meta.env.BASE_URL` 处理。
  - 仅在生产构建（`import.meta.env.PROD`）且浏览器支持时注册，失败静默降级不阻塞应用；已被旧 Service Worker 控制的页面在更新接管后自动刷新一次以加载新版本；`pnpm dev` 不生成/注册 SW、不产生缓存。
  - 单元测试覆盖预缓存过滤/排序/版本哈希、缓存命名与旧缓存清理、SW 源码生成、构建插件产物、注册/降级/更新刷新、manifest 字段与 PNG 图标尺寸/透明度校验。
  - 实测（`pnpm preview` + 无头 Chrome）：SW 在 `/mini-games/` 作用域激活并预缓存全部资源，manifest 无错误解析；停掉服务后离线刷新大厅、封面图正常，离线进入并运行 Snake（Phaser）与 2048（React），离线解锁成就并写入本地记录，离线刷新 `#/achievements` 与 `#/games/snake` 不白屏；恢复网络后正常；新增构建产物重新构建后新 SW 接管且旧缓存被清理；`pnpm dev` 下无 SW 注册、无缓存。
- Issue [#5](https://github.com/cholf5/minigames/issues/5) 的成就系统、全局音效设置与 PWA/离线支持均已交付并关闭。

### v1.3 — 游戏扩充（已完成，新增 16 款）

- 新增经典小游戏（独立目录、注册表登记、规则引擎测试、按需加载）。见 [#6](https://github.com/cholf5/minigames/issues/6)
- **2048**（已完成，第一批）：4×4 棋盘方向键 / WASD / 触摸滑动合并、合并计分、最高分本地持久化、达到 2048 弹出胜利提示并可继续挑战、无可行移动时结束并可重开、响应式布局。见 [#10](https://github.com/cholf5/minigames/issues/10)
- **打砖块（砖块爆破）**（已完成，第一批）：Phaser 3 矢量绘制，挡板 + 小球 + 多段血量砖块，鼠标 / 触摸 / 键盘控制，3 个原创关卡逐关加速，3 条生命、最高分持久化、暂停 / 继续与胜负重开。见 [#11](https://github.com/cholf5/minigames/issues/11)
- **五子棋**（已完成，第一批）：Canvas 2D 原创建盘，15×15 棋盘黑棋先行、连五（含长连）获胜；人机三档难度（简单 / 普通 / 困难）与先后手选择、本地双人对战、悔棋、重新开始、胜利连线高亮与结果遮罩、平局处理、胜负平战绩本地持久化。见 [#12](https://github.com/cholf5/minigames/issues/12)
- **记忆翻牌**（已完成，第一批）：React + 纯规则引擎，简单 4×3 / 普通 4×4 / 困难 6×6 三档难度，点击或触摸翻牌、相同配对保留正面、不同短暂展示后翻回；计时与步数统计、难度选择与每档最佳步数 / 最佳用时本地持久化、破纪录提示、胜利结算与重开；支持暂停冻结计时并禁止翻牌；原创 SVG 符号、3D 翻转与配对动画、响应式自适应布局。见 [#13](https://github.com/cholf5/minigames/issues/13)
- v1.3 游戏扩充第一批 4 款（2048、打砖块、五子棋、记忆翻牌）已全部完成。
- v1.3 游戏扩充第二批 4 款（数独、乒乓球、太空射击、连连看）：
  - **数独**（已完成，第二批）：React + 纯规则引擎，9×9 标准数独，简单 / 普通 / 困难 / 专家四档难度（挖洞数与唯一解校验控制），每局生成合法且唯一解的谜题并分步异步生成避免卡顿；点击 / 触摸选格与数字盘输入 1–9，支持键盘数字键 / 方向键 / Delete / Backspace；笔记（候选数）模式、擦除、提示（计数）、撤销、同行 / 同列 / 同宫冲突高亮；计时器（首次输入开始，暂停冻结）、每档最佳用时持久化与破纪录提示、胜利结算与再来一局、难度持久化；支持 pause()/resume()；桌面侧栏与手机竖屏 / 横屏自适应布局。见 [#14](https://github.com/cholf5/minigames/issues/14)
  - **乒乓球**（已完成，第二批）：Canvas 2D + 纯规则引擎 + AI，玩家 vs 电脑，先得 7 分获胜；挡板 + 球 + 边界反弹，撞击位置决定反弹角度，每次来回球速递增；开球倒计时；简单 / 普通 / 困难三档难度（影响 AI 反应速度、移动速度与预判误差）；键盘（W/S、↑/↓，竖屏 ←/→、A/D）与鼠标 / 触摸直接控制挡板；当前比分与对拉力数、发光球与拖尾、撞击粒子、得分闪光、胜负遮罩与重开；胜负与最长回合持久化；支持 pause()/resume() 冻结球、挡板与计时；桌面 / 横屏横向球场，手机竖屏纵向球场等比缩放。见 [#15](https://github.com/cholf5/minigames/issues/15)。平衡修复（已完成）：AI 瞄准误差按来球采样，三档难度均可被合理击败且困难明显强于普通，使成就「乒乓王者」可正常获得，见 [#20](https://github.com/cholf5/minigames/issues/20)。
  - **太空射击（星际防线）**（已完成，第二批）：Phaser 3 + 纯规则引擎，原创矢量绘制与原创名称，无尽波次；玩家飞船在底部移动并自动开火，键盘方向键 / WASD、鼠标与触摸拖动控制；4 种原创敌机（直线侦察机、蛇形机、悬停瞄准炮艇、三向散射装甲舰）随波次逐步解锁，数量、速度与射速逐波提升；3 条生命、受击无敌闪烁与清弹，击毁得分与连击倍率（最高 x5）、波次清除奖励，双发与护盾道具掉落；视差星空、星云、尾焰、爆炸粒子、得分浮动、波次提示、HUD 与结算遮罩；最高分本地持久化、支持 pause()/resume() 冻结、结束可重开；逻辑场地 600×840 等比缩放居中，桌面与手机竖屏 / 横屏自适应，触控不滚动页面。见 [#16](https://github.com/cholf5/minigames/issues/16)
  - **连连看**（已完成，第二批）：React + 纯规则引擎，经典连连看规则——两张相同图案的牌以不超过 2 个拐点（最多 3 段直线）的路径连通即可消除，路径可穿过空白格或绕棋盘外圈；简单 8×6 / 普通 10×8 / 困难 12×10 三档难度（牌数为偶数，逆向剥离生成保证可解，难度持久化）；倒计时条与超时失败重来、提示（高亮一对可连通牌，计数）、洗牌（重排剩余牌并保证有解）、无可消除对自动洗牌、暂停 / 继续冻结计时与选牌、重新开始、每档最佳通关时间持久化与破纪录提示；原创 24 种 SVG 图案、选牌 / 悬停 / 无效抖动 / 消除连线动画与胜负遮罩庆祝；桌面侧栏与手机竖屏 / 横屏响应式布局并保留外圈路径留白。见 [#17](https://github.com/cholf5/minigames/issues/17)
- v1.3 游戏扩充第二批 4 款（数独、乒乓球、太空射击、连连看）已全部完成。
- v1.3 游戏扩充第三批 4 款（推箱子、打地鼠、四子棋、霓虹躲避）：
  - **推箱子**（已完成，第三批）：React + 纯规则引擎，12 个原创关卡由易到难（单元测试中的 A* 求解器验证全部可解，并校验各关参考步数为最优解）；ASCII 关卡解析与合法性校验（单玩家、箱子数 = 目标数、围墙封闭、可到达性）、移动与推箱规则（不可拉、不可推入墙或另一箱）、胜利判定、撤销栈、重置、步数 / 推箱计数；方向键 / WASD（长按连续移动）、U / Backspace 撤销、R 重置、触屏滑动与虚拟方向键；每关最佳步数（仅更优时更新）与顺序解锁进度持久化到 `mini-games:sokoban:progress`，关卡选择器展示已完成 / 当前 / 未解锁；过关结算遮罩（步数、推箱、最佳、下一关 / 重玩本关 / 选择关卡）与庆祝；原创地板格子、立体墙壁、目标点、木箱与入位高亮、角色与平滑移动过渡，深浅主题可读，桌面与手机 390 / 320 宽及横屏自适应；`src/games/soundCues.ts` 补充推箱子事件 → cue 纯映射与单测。见 [#25](https://github.com/cholf5/minigames/issues/25)
  - **打地鼠**（已完成，第三批）：React + 纯规则引擎，3×3 洞口网格与 45 秒限时回合；可注入随机源的出洞调度（普通 / 金色 / 炸弹权重、同时存在上限、停留时长、回合内随进度提速），状态机 idle / countdown / playing / paused / finished；点击 / 触摸敲打（多点触控、不滚动页面），普通 +10、金色 +30、炸弹 -15 且不扣为负，连击每 3 次提升倍率（最高 x5），漏击不扣分但断连，点到空洞无惩罚；简单 / 普通 / 困难三档难度（出洞间隔、停留时长、同时数量、权重不同），每档最高分（`mini-games:whack-a-mole:best`）与难度本地持久化并清洗损坏数据；暂停 / 继续冻结倒计时、回合时钟、出洞与地鼠并禁止点击；结算遮罩展示得分、命中 / 漏击 / 误击 / 最大连击 / 金色地鼠、最高分与新纪录并可再来一局；原创 SVG 地鼠、金色地鼠与炸弹、命中 / 爆炸动画与浮字、连击 HUD、倒计时条与 `prefers-reduced-motion` 降级；`src/games/soundCues.ts` 补充打地鼠事件 → cue 纯映射与单测；桌面与手机 390 / 320 宽及横屏自适应。见 [#26](https://github.com/cholf5/minigames/issues/26)
  - **四子棋**（已完成，第三批）：Canvas 2D + React + 纯规则引擎 + AI，7 列 × 6 行标准棋盘、重力落子、列满判定、横 / 竖 / 两条斜线四连检测与获胜连线坐标、平局、悔棋与回退；三档电脑难度（简单随机择优并偶尔漏防、普通三层搜索、困难六层 alpha-beta 搜索与节点限制），思考状态可见且不长时间阻塞 UI；点击 / 触摸 / 键盘（← → 选列，Enter / 空格落子）落子，棋子下落动画、最后一手标记、悬停 / 键盘选中列预览与列满无效反馈；四连高亮与胜负遮罩（再来一局 / 查看棋盘）、平局处理；人机悔棋回退到玩家上一步并可取消思考中的 AI 落子，双人回退一步；模式 / 难度 / 先后手设置与胜负平战绩（`mini-games:connect-four:stats`）本地持久化；原创立体红黄棋子、棋盘孔位与光影、深浅主题可读、`prefers-reduced-motion` 降级；`src/games/soundCues.ts` 补充四子棋事件 → cue 纯映射与单测；桌面与手机 390 / 320 宽及横屏自适应。见 [#27](https://github.com/cholf5/minigames/issues/27)
  - **霓虹躲避**（已完成，第三批）：Canvas 2D + 纯规则引擎，720×720 原创霓虹竞技场生存躲避；直线弹幕按通道生成保证可躲，追踪光球、扫射激光、旋转刀轮与带安全缺口的冲击环分波次解锁（每 18 秒一波，最高 9 波，生成间隔、速度与弹量逐波提升，激光 / 刀轮 / 冲击环带预警）；3 条命、受击短暂无敌并清空场上障碍；生存每秒 +12、擦弹 +6，连击每 4 层提升得分倍率（最高 ×5），能量球 +40 分 / 能量 +25（满 100 自动获得护盾），护盾道具 +80 分 / 3.5 秒护盾；得分、存活时间、波次、擦弹、最大连击与最高分（`mini-games:neon-dodge:high-score`）本地持久化，开始 / 暂停冻结 / 结算 / 重开与刷新后最高分保留；键盘方向键 / WASD、鼠标移动与触摸拖动（跟手不跳、不滚屏），桌面与手机竖屏 / 横屏自适应（短横屏采用侧栏 HUD，方形逻辑场地等比缩放居中，帧间隔钳制 + 8ms 子步进防穿透）；原创深色网格背景、发光玩家与拖尾、多色霓虹弹幕 / 激光 / 刀轮 / 冲击环、粒子、受击闪屏与轻震、护盾 / 能量球视觉、HUD 与开始 / 结算遮罩，`prefers-reduced-motion` 降级；`src/games/soundCues.ts` 补充霓虹躲避事件 → cue 纯映射与单测。见 [#28](https://github.com/cholf5/minigames/issues/28)
- v1.3 游戏扩充第三批 4 款（推箱子、打地鼠、四子棋、霓虹躲避）已全部完成。
- v1.3 游戏扩充第四批 4 款（纸牌接龙、数织、塔防、无尽跑酷）：
  - **纸牌接龙**（已完成，第四批）：React + 纯规则引擎，标准 Klondike 规则——52 张牌均匀洗牌，7 列 tableau（末张明牌）、4 列基础堆与 24 张 stock；抽 1 张（默认，触屏友好）/ 抽 3 张可切换并本地保存；点击选中整组再点目标列移动、双击送基础堆、stock 抽牌与废牌回收、多步撤销、计时 / 步数、自动收牌与胜利结算；空列仅放 K、tableau 降序红黑交替、foundation 从 A 到 K、发牌后自动翻牌、无效操作提示；每模式胜局 / 最少步数 / 最短用时保存在 `mini-games:klondike:stats`，刷新后保留；原创扑克牌面 / 牌背、选中与可落位高亮、翻牌与胜利庆祝、深浅主题可读、prefers-reduced-motion 降级，桌面与手机 390 / 320 宽及横屏自适应；`src/games/soundCues.ts` 补充纸牌接龙事件 → cue 纯映射与单测。见 [#31](https://github.com/cholf5/minigames/issues/31)
  - **数织（Nonogram）**（已完成，第四批）：React + 纯规则引擎，10 个原创像素图案覆盖 5×5 入门、10×10 普通 / 困难与 15×15 挑战，谜题目录单测用约束求解器验证每个谜题在填充 / 非填充意义下唯一解；行列提示数计算并在完成时变灰划线；点击 / 轻点填色与取消、右键或长按标记 ✕、填色 / 标记模式切换（持久化）、方向键移动光标与空格填色 / X 标记 / H 提示 / R 重玩快捷键；可选错误检查与失误计数、提示（揭示一个正确格并计数）、计时与暂停 / 继续冻结、重置本关；完成全部正确像素且无错误填色即过关，揭示彩色像素画与结算遮罩（用时、提示、失误、每关最佳 / 新纪录），支持下一关 / 重玩；每关最佳用时（`mini-games:nonogram:best`）、关卡进度与上次关卡（`mini-games:nonogram:progress`）及设置（`mini-games:nonogram:settings`）本地持久化并清洗损坏数据；原创棋盘 / 每 5 格粗线 / 行列提示对齐、填色与完成动画、庆祝与 `prefers-reduced-motion` 降级，15×15 棋盘在 390 / 320 宽与横屏自适应（极窄屏棋盘内部滚动、页面不横向溢出）；`src/games/soundCues.ts` 补充数织事件 → cue 纯映射与单测，独立懒加载 chunk 不进入大厅主包。见 [#32](https://github.com/cholf5/minigames/issues/32)
  - **晶核守卫（塔防）**（已完成，第四批）：Phaser 3 + 纯规则引擎，12×12 原创星港网格与蛇形敌人路线、25 个可建塔位；脉冲塔 / 震荡炮台 / 霜缚塔三种防御塔各 3 级升级，成本、射程、伤害、攻速、溅射与减速数值独立，出售返还 70% 投入；10 波敌人逐波强化（游荡者、疾行者、重甲兽、晶卫与最终 BOSS 裂晶巨兽），生命归零失败、清完第 10 波获胜；准备倒计时自动出怪，点击「开始下一波」或按空格提前开波可获得金币奖励；击杀金币、清波奖励、计分与 `mini-games:tower-defense:stats`（最高波次 / 胜局 / 最高分）持久化；点击塔位显示成本与射程预览，选中防御塔升级 / 出售，1x / 2x 速度、暂停冻结、胜负遮罩与再来一局；全矢量地图 / 路径 / 塔 / 敌人血条 / 弹道 / 粒子与 HUD，桌面侧栏、手机 390 / 320 宽及横屏自适应；`src/games/soundCues.ts` 补充塔防事件 → cue 纯映射与单测，独立懒加载 chunk 不进入大厅主包。见 [#33](https://github.com/cholf5/minigames/issues/33)
  - **星尘快跑（无尽跑酷）**（已完成，第四批）：Canvas 2D + 纯规则引擎，800×800 等比缩放场地横向自动卷轴；跳跃 / 可变高度二段跳、下蹲滑铲与空中快速落地，低矮补给箱与晶刺需跳、高悬横梁与巡逻无人机需滑铲、高大晶墙需二段跳；可注入随机源的分组障碍生成器随速度调整间隔与组合（组合内部动作间隔 ≥0.9 秒）并用金币弧线引导动作，障碍按距离加速加密；碰撞立即结束，得分 = 距离米数 + 金币 ×10，最高分与最远距离持久化到 `mini-games:endless-runner:high-score` / `:stats`；开始 / 结算（得分、星币、距离、最高分、新纪录）/ 重开，暂停 / 继续冻结物理与时钟；键盘空格 / ↑ / W 跳跃、↓ / S 滑铲、R 重开，鼠标点击与触屏点按跳跃、下滑或触屏按钮滑铲；原创昼夜渐变天空、多层视差山峦 / 建筑 / 云 / 星、角色跑步 / 起跳 / 二段跳旋转 / 滑铲动画、速度线 / 落地扬尘 / 金币粒子、HUD 与遮罩，`prefers-reduced-motion` 降级；`src/games/soundCues.ts` 补充无尽跑酷事件 → cue 纯映射与单测，独立懒加载 chunk 不进入大厅主包。见 [#34](https://github.com/cholf5/minigames/issues/34)
- v1.3 游戏扩充第四批 4 款（纸牌接龙、数织、晶核守卫、星尘快跑）已全部完成。
- **第三批成就补齐**（已完成）：为推箱子、打地鼠、四子棋、霓虹躲避各补 1 个专属里程碑（最优步数过关、单局 400 分、击败困难 AI、到达第 3 波），成就总数 17 → 21，当时全部 15 款游戏均有里程碑；成就页与 Toast 自动展示，原有 17 个成就 id/行为不变。见 [#29](https://github.com/cholf5/minigames/issues/29)。
- **第四批成就补齐与测试 flake 治理**（已完成）：为纸牌接龙、数织、晶核守卫、星尘快跑各补 1 个专属里程碑——纸牌大师（赢得任意一局，抽 1 / 抽 3 均可）、像素画师（完成任意 15×15 数织谜题）、晶核守护者（通关全部 10 波）、星尘飞人（单局跑出 300 米）；成就总数 21 → 25，全部 19 款游戏均有里程碑，原有 21 个成就 id/行为不变。沿用统一事件接口与 `src/games/milestoneEvents.ts` 纯映射上报，新增 4 个原创新成就图标。同时修复测试偶发不稳定：Snake 引擎测试注入确定性随机源，五子棋 AI 测试移除墙钟耗时断言并缩减自对弈工作量。见 [#35](https://github.com/cholf5/minigames/issues/35)。

### v1.4 — 工程效率工具（已完成）

- **`pnpm new:game <id>` 游戏脚手架**（已完成）：纯 Node ESM（`scripts/new-game.mjs` + `scripts/lib/`，无新依赖）。支持 `--name`、`--description`、`--type react|canvas|phaser`、`--category`、`--help`；生成 `metadata.ts`、原创封面 `cover.svg`、`index.ts`、纯规则 `engine.ts` + `engine.test.ts`、`styles.css` 与可玩的 GameModule（React 含 `App.tsx`，Phaser 含 Scene）。三类模板均支持暂停 / 继续、键盘与触控、深浅主题和移动端布局；Phaser 模板复用 `phaserLifecycle` 的创建 / 销毁约定并启用 RESIZE、noAudio 与动态加载。生成器自动在 `registry.ts` 追加动态 import、同步 `metadata.test.ts` 的 id 列表与断言；写入采用暂存目录 + 文本备份回滚，已存在的 id / 目录直接拒绝。附 16 项生成器单测（参数校验、三类模板、注册表文本更新、失败回滚）。
- **`pnpm run doctor` 游戏体检**（已完成）：纯 Node ESM（`scripts/doctor.mjs` + `scripts/lib/doctor.mjs`）。扫描全部游戏目录：必要文件、id 与目录 / 注册表一致性、metadata 规则与分类合法性、注册表动态 import 与一一对应、`cover.svg` viewBox；静态规则扫描外部 URL / 远程字体 / CDN / 外链音频、直读 `localStorage`、自建 `AudioContext`、纯引擎文件中的 `sound.play` / `achievements.*` / `document` / `window`，以及 Phaser 的生命周期约定与使用范围；可选校验 metadata 测试预期列表。中文报告包含通过 / 警告 / 错误与文件行号，有错误时退出码为 1；已接入 CI（Build 前执行）。当时 19 款游戏全部通过，并附 8 项 doctor 单测（临时 fixture 覆盖各类违规）。
- 新增 24 项工具单测（`scripts/*.test.mjs`），三类脚手架均在仓库中实际生成、通过 `pnpm test` / `lint` / `typecheck` / `build` / `pnpm run doctor` 后在浏览器中验证挂载与键盘操作，随后清理，未提交临时游戏。见 [#30](https://github.com/cholf5/minigames/issues/30)（已完成）。

### v1.5 — 战绩分享（已完成）

- **战绩 / 成就分享图**（已完成，见 [#36](https://github.com/cholf5/minigames/issues/36)）：PRD §10 的截图与分享方向，纯前端实现，无新依赖、无后端、无外部图片 / 字体 / CDN。
  - 纯数据层 `src/core/share/`：成就分享数据（总解锁 / 总数、平台与游戏成就分组、解锁时间、累计游玩 / 玩过 / 收藏统计）、游戏挑战卡数据（元数据、分类中文、收藏状态、该游戏专属成就）、百分比与进度环角度、日期 / 文件名 / 分享文案，均有单测；模块在 Node 环境导入时不触 DOM。
  - Canvas 绘制器：成就卡 1080×1350、挑战卡 1080×1080；深 / 浅两套品牌调色板（跟随当前主题）、渐变背景、几何装饰、中文系统字体排版；成就卡含进度环、统计与 25 个成就图标网格（已解锁渐变高亮 + 勾选角标，未解锁置灰），挑战卡含原创封面（等比裁切绘制，加载失败 / 超时回退品牌占位）、分类与收藏标签、简介、专属成就状态、行动按钮与页脚。
  - 成就图标几何抽取为共享数据 `src/core/achievements/icons.ts`，React 内联 SVG 组件与 Canvas 绘制器共用同一份 25 个原创图标。
  - 导出：Canvas → PNG Blob → 带日期文件名的下载（`URL.revokeObjectURL` 清理）；Web Share API 支持文件分享时显示「分享」按钮，取消静默处理，不支持时隐藏；Canvas 不可用 / 生成失败时显示可重试的错误状态。
  - UI：`ShareCardDialog` 预览 / 下载 / 分享 / 关闭，支持 Escape、遮罩点击、焦点陷阱与恢复、背景滚动锁定、移动端底部抽屉；成就页总进度区新增「生成分享图」，游戏页 `GameInfo`（桌面侧栏与移动端说明抽屉）新增「生成挑战卡」，按钮在 UI 层播放点击音效。
  - 验证：`pnpm test`（705 项，含 15 项分享 / 图标单测）、`lint`、`typecheck`、`build`、`pnpm run doctor` 全部通过；无头 Chrome 实测成就卡与挑战卡 PNG 均为 1080 宽、magic number 正确、像素非空白，0 解锁与 9 枚解锁两种状态正常，2048（React）与 Snake（Phaser）分享入口正常，Web Share 不支持时按钮隐藏，320 / 390 / 1280 宽无横向溢出，Escape / 遮罩 / 关闭按钮、焦点恢复与滚动锁定正常，关闭后对象 URL 已释放，正常流程控制台无报错。

### v2.0 — 100 款游戏（已完成，100/100，已上线 GitHub Pages）

目标：在保持按需加载、离线可用与平台体验不变的前提下，把游戏库从 19 款扩充到 100 款。**当前进度 100/100，目标已达成**；在线试玩：<https://cholf5.github.io/minigames/>。游戏按批次扩建（waves 5–22），每款游戏自包含在 `src/games/<id>/` 目录中。

- **自动发现游戏注册**（已完成，见 [#37](https://github.com/cholf5/minigames/issues/37)）：`src/games/registry.ts` 改为 Vite `import.meta.glob` 自动发现——`./*/metadata.ts` 以 `{ eager: true }` 静态导入轻量元数据，`./*/index.ts` 保持懒加载，每款游戏仍是独立 chunk，大厅主包不含 Phaser 与游戏实现；`src/games/discoverGames.ts` 负责目录名 / metadata.id 一致性、重复 id、缺失 index.ts 等校验并按 id 稳定排序；`GameRegistry` 与 `gameRegistry` API 不变，原有 19 款游戏无需改动。
- **通用 metadata 测试**（已完成）：`src/games/metadata.test.ts` 不再硬编码 id 列表，改为遍历同一组 glob，校验目录名与 id 一致、registry 与各 `metadata.ts` 为同一对象、`metadata.ts` / `index.ts` 一一对应、id 正则、name、description ≥ 10、thumbnail、controls、分类合法且去重、至少一个 featured、顺序稳定且无重复。
- **游戏目录自包含约定**（已完成）：游戏目录即注册，新增游戏只需新增 `src/games/<id>/`，无需修改 `registry.ts`、`metadata.test.ts`、`src/styles/index.css`、`src/games/soundCues.ts` 或 `src/core/` 等平台共享文件。游戏目录内自带 CSS（由游戏代码 import）、局部辅助模块、资源与可选音效映射；音效直接调用 16 个全局 cue；专属成就里程碑可选，平台成就按自动发现的注册表计算。
- **工具链同步**（已完成）：`pnpm new:game` 只生成游戏目录、不再改写注册表与测试，写入失败仅回滚该目录；`pnpm run doctor` 改为检查自动发现约定（registry 两个 glob、无硬编码游戏 id、metadata 测试保持通用）、目录 / id / 必要文件 / 元数据 / 封面，并允许游戏目录内 CSS 与本地音效调用，同时保留外部资源禁令与 `engine.ts` 纯度规则。
- **验证**（已完成）：`pnpm test`、`pnpm lint`、`pnpm typecheck`、`pnpm build`、`pnpm run doctor` 全部通过；最终 `pnpm run doctor` 扫描 100 款游戏 0 错误 0 警告；生产构建仍为每款游戏独立 chunk，大厅主包不含 Phaser / 游戏实现；`pnpm new:game` 生成临时游戏仅新增目录即可被大厅发现并懒加载游玩，验证后删除且未改动共享文件。
- **成就与里程碑收尾**（已完成）：
  - 保留原有 25 个成就的 id 与判定行为不变，成就总数 25 → 41（22 个平台成就 + 19 个游戏专属里程碑），存档结构 `mini-games:achievements` 向后兼容。
  - 扩展平台分层成就：不同游戏数 25 / 50 / 75 / 100 款、累计游玩 50 / 100 / 250 / 500 次、收藏 10 / 25 款。
  - 新增 6 个分类全收集成就（街机 / 益智 / 动作 / 策略 / 休闲 / 经典），按当前注册表动态计算目标；每款游戏至少属于一个分类，因此全部 100 款游戏都有成就覆盖（19 款另有专属里程碑），并有单测断言覆盖完整。
  - 新增 16 个原创矢量成就图标（React 内联 SVG 与 Canvas 分享卡共用 `icons.ts`）；成就分享卡改为自适应网格布局，完整展示 22 + 19 个成就；成就页文案同步更新。
- **文档与 README 收尾**（已完成）：[docs/GAMES.md](./GAMES.md) 补全全部 100 款游戏；README 重写并加入真实运行截图与动态 GIF（存放于 `docs/media/`）；ROADMAP / AGENTS / QA 同步最新数字与状态。

#### 游戏扩建进度

| 阶段 | 新增 | 游戏 | 累计 |
| --- | ---: | --- | ---: |
| 平台起点 | 3 | Snake、Minesweeper、Tetris | 3 |
| v1.3 第一批 | 4 | 2048、砖块爆破、五子棋、记忆翻牌 | 7 |
| v1.3 第二批 | 4 | 数独、乒乓球、星际防线、连连看 | 11 |
| v1.3 第三批 | 4 | 推箱子、打地鼠、四子棋、霓虹躲避 | 15 |
| v1.3 第四批 | 4 | 纸牌接龙、数织、晶核守卫、星尘快跑 | 19 |
| wave 5 | 4 | 黑白棋、飞镖挑战、云间穿行、彩液分类 | 23 |
| wave 6 | 4 | 声光记忆、滑块拼图、桌上冰球、迷雾迷宫 | 27 |
| wave 7 | 3 | 24 点、色彩牌对战、保龄球 | 30 |
| wave 8 | 3 | 空当接龙、词语寻宝、彩泡消消 | 33 |
| wave 9 | 3 | 数桥、猜词挑战、街道穿越 | 36 |
| wave 10 | 4 | 拼图大师、台球挑战、落球挑战、节奏点击 | 40 |
| wave 11 | 2 | 井字棋、六角扫雷 | 42 |
| wave 12 | 4 | 蜘蛛纸牌、投篮挑战、找不同、跳棋 | 46 |
| wave 13 | 4 | 字母重组、宝石三消、打字竞速、射箭挑战 | 50 |
| wave 14 | 3 | 数回、反应挑战、数字侦探 | 53 |
| wave 15 | 2 | 麻将纸牌、国际象棋 | 55 |
| wave 16 | 3 | 管道连接、成语接龙、弹珠台 | 58 |
| wave 17 | 4 | 霓虹车道、21 点、果切达人、霓虹蛇王 | 62 |
| wave 18 | 2 | 知识问答、像素跳跳 | 64 |
| wave 19 | 3 | 弹弓打靶、坦克对战、诗词填空 | 67 |
| wave 20 | 4 | 迷你高尔夫、滚珠平衡、棒球打击、点球大战 | 71 |
| wave 21 | 2 | 像素涂色、冰壶挑战 | 73 |
| wave 22 | 27 | 猜词救援、聪明格、密码破译、海战棋、摩天楼、数和、七巧板、方块拼图、振翅飞行、光路折射、瞄准训练、沙包投准、叠叠高、猜拳对决、对称画板、拼词挑战、迷你填字、节奏踏步、多米诺接龙、骰子王、幸运宾果、播棋、九子棋、六角棋、汉诺塔、熄灯谜题、独立钻石棋 | 100 |

- 累计以本表为准。早期 60 款文档在 wave 17 只登记了 2 款（霓虹车道、21 点），本次同步补录同期已存在的果切达人与霓虹蛇王；wave 18–21 共 11 款按合并记录归类，wave 22 为之后合入的 27 款游戏。
- 扩建完成后，100 款游戏全部登记在 [docs/GAMES.md](./GAMES.md)。后续新增游戏继续按「目录即注册」流程：`pnpm new:game <id>` 生成目录、实现并自检、再同步文档。需求与进度继续通过文件顶部的 GitHub Issues 入口跟踪。

### 持续质量项

质量报告与手工检查清单见 [docs/QA.md](./QA.md)。

- **全屏模式验证**（已完成，[#7](https://github.com/cholf5/minigames/issues/7) 已关闭）：Chrome 158 / Edge 159 桌面真实手势与 390×844 触屏模拟下覆盖全部 11 款游戏的进入/退出全屏、图标/aria 切换、全屏内交互、Escape 退出、全屏下返回大厅自动退出，以及全屏内 Snake 虚拟方向键 / Tetris 触屏键布局。修复 Phaser 全局监听泄漏、全屏返回大厅时 Phaser WebGL framebuffer 0×0 异常，并补齐 webkit 全屏前缀回退与健壮性测试。真机全屏/安全区并入 #8 手工清单。
- **触屏验证（自动化部分已完成，真机手工待确认，[#8](https://github.com/cholf5/minigames/issues/8) 保持 OPEN）**：CDP 触屏模拟（pointer: coarse 与真实 touch/pointer 事件）在 390×844、320×568、844×390 三个视口逐一验证 11 款游戏的点按/滑动/拖动/长按/虚拟按键、不滚屏、不溢出与退出清理，全部通过；4 轮切换回归确认 rAF/定时器/监听器/DOM 无残留增长。已在 #8 留言结论并附每款游戏一行的真机自查清单。
- **Firefox / Safari 兼容性验证（Chrome/Edge 已完成、Safari 代码审查已完成，Firefox / Safari 真机手工待确认，[#9](https://github.com/cholf5/minigames/issues/9) 保持 OPEN）**：Chrome 158 与 Edge 159 关键路径 16 项检查全部通过（大厅/筛选/收藏/设置三态主题与系统主题跟随/音效/成就/Phaser+Canvas+React 代表游戏/全屏/存储损坏与不可用降级）；Safari 高风险 API 与 CSS 审查并修复全屏前缀与清理健壮性问题。剩余手工清单见 #9 与 docs/QA.md。
