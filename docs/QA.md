# 质量验证报告（v1.3 / 持续质量加固）

日期：2026-12-15

对应 Issues：[#7 全屏模式](https://github.com/cholf5/minigames/issues/7) · [#8 真机触屏](https://github.com/cholf5/minigames/issues/8) · [#9 Firefox / Safari 兼容性](https://github.com/cholf5/minigames/issues/9)

> 范围说明：本报告记录 2026-12-15 的 **11 款游戏**基线回归。v1.3 后续批次与 v2.0 扩建新增的游戏（当前共 100 款）沿用同一套通用检查清单，尚未整体重测；新增游戏仍需按「手工检查清单」逐项自查。v2.0 收尾阶段的静态体检（`pnpm run doctor` 100 款 0 错误 0 警告）、全量单测与成就系统浏览器实测结果见 [ROADMAP.md](./ROADMAP.md)。

## 1. 验证环境与方法

| 项目 | 内容 |
| --- | --- |
| 系统 | Windows 10 Pro 10.0.19045 |
| 构建 | `pnpm build`（Vite 7.3.8，`BASE_PATH=/mini-games/`）+ `pnpm preview --port 4173` |
| 自动化脚本 | 仓库外 Node 25.2.1 脚本，仅用内置 `WebSocket`/`fetch` 直连 Chrome DevTools Protocol，未新增任何 npm 依赖，未在仓库内留下调试钩子 |
| 浏览器 | Chrome 158.0.8127.108（`--headless=new`，另做过有头启动对照）；Microsoft Edge 159.0.4402.55（`--headless=new`） |
| 桌面视口 | 1280×860，真实鼠标/键盘事件（`Input.dispatchMouseEvent` / `dispatchKeyEvent`，含用户激活） |
| 触屏模拟 | CDP `Emulation.setDeviceMetricsOverride`（`mobile: true`、DPR 2）+ `Emulation.setTouchEmulationEnabled`（5 触点）+ `Input.dispatchTouchEvent` 真实 touch/pointer 事件（`pointerType === 'touch'`，`matchMedia('(pointer: coarse)')` 为 true）；视口 390×844、320×568、844×390 |
| 全屏验证 | 焦点页面（`Page.bringToFront`）上用 CDP 派发真实点击触发 `requestFullscreen`，读取 `document.fullscreenElement`、按钮 aria/图标与页面尺寸 |
| 未覆盖环境 | Firefox（本机未安装）、Safari / WebKit（Windows 无）、真实 iOS / Android 手机与平板 |
| 单元测试基线 | `pnpm test`：33 个测试文件、420 条测试全部通过；`pnpm lint`、`pnpm typecheck`、`pnpm build` 通过 |

CDP 注入的观测器包装了 `requestAnimationFrame/cancelAnimationFrame`、`setInterval/clearInterval`、`setTimeout/clearTimeout`、`window`/`document` 的 `addEventListener/removeEventListener`、`ResizeObserver`、`AudioContext`，用于在每款游戏退出后比对基线（rAF 数量、定时器数量、window/document 监听器差异、ResizeObserver 数量、残留 canvas/DOM）。

## 2. 验证矩阵

桌面回归为 Chrome 下 11 款游戏完整循环 3 轮（共 33 次进入/游玩/暂停继续/重开/返回大厅）；触屏为 11 款 × 3 个视口（共 33 次）；全屏在桌面与 390×844 触屏模拟下各覆盖 11 款；Edge/Chrome 冒烟覆盖关键路径。

| 游戏 | 类型 | 暂停 | 桌面回归 ×3 轮 | 触屏 ×3 视口 | 全屏 桌面/触屏 | Edge / Chrome 冒烟 |
| --- | --- | --- | --- | --- | --- | --- |
| Snake | Phaser 3 | 是 | 通过 | 通过 | 通过 / 通过 | 冒烟通过（含全屏） |
| Minesweeper | React | 否 | 通过 | 通过 | 通过 / 通过 | —（Chrome 回归） |
| Tetris | Canvas 2D | 是 | 通过 | 通过 | 通过 / 通过 | 冒烟通过（Canvas 代表） |
| 2048 | React | 否 | 通过 | 通过 | 通过 / 通过 | 冒烟通过（React 代表） |
| Brick Breaker | Phaser 3 | 是 | 通过 | 通过 | 通过 / 通过 | —（Chrome 回归） |
| Gomoku | Canvas 2D + React | 否 | 通过 | 通过 | 通过 / 通过 | —（Chrome 回归） |
| Memory Match | React | 是 | 通过 | 通过 | 通过 / 通过 | —（Chrome 回归） |
| Sudoku | React | 是 | 通过 | 通过 | 通过 / 通过 | —（Chrome 回归） |
| Table Tennis | Canvas 2D | 是 | 通过 | 通过 | 通过 / 通过 | —（Chrome 回归） |
| Space Shooter | Phaser 3 | 是 | 通过 | 通过 | 通过 / 通过 | —（Chrome 回归） |
| Link Match | React | 是 | 通过 | 通过 | 通过 / 通过 | —（Chrome 回归） |

说明：冒烟在 Edge 与 Chrome 中执行相同的 16 项检查并全部通过（Chrome 的 11 款全量回归与触屏矩阵均在 Chrome 中完成）；Firefox / Safari 列为遗留手工项。

### 2.1 桌面回归基线（Chrome，3 轮）

- 33 次游戏访问：控制台错误 0、未捕获异常 0、浏览器日志错误 0。
- 33 次退出后清理检查全部通过：`requestAnimationFrame` 活跃数 0、`setInterval` 活跃数 0、`ResizeObserver` 活跃数 0、无残留 canvas/游戏根节点；`window` 与 `document` 监听器数量与进入游戏前基线完全一致（`popstate`/`pagehide`/`selectionchange` 基线不变）。
- 每款游戏均验证：加载完成、基本游玩（键盘/鼠标/触控板输入确实改变游戏状态）、暂停/继续（仅支持暂停的 8 款显示暂停按钮，不支持者无暂停按钮）、工具栏重开、返回大厅。
- 唯一未清零的定时器是成就 Toast 的 4 秒自动关闭 `setTimeout`，属于正常短暂存在，不随游戏切换累积。

### 2.2 暂停 / 切后台 / 退出后的后台活动抽查

| 游戏 | 暂停时活跃 rAF | 暂停时活跃 interval | 退出后 rAF / interval / 监听器 |
| --- | --- | --- | --- |
| Snake | 1（Phaser 主循环继续，场景已暂停不更新） | 0 | 0 / 0 / 回到基线 |
| Brick Breaker | 1（同上） | 0 | 0 / 0 / 回到基线 |
| Space Shooter | 1（同上） | 0 | 0 / 0 / 回到基线 |
| Tetris | 0 | 0 | 0 / 0 / 回到基线 |
| Table Tennis | 0 | 0 | 0 / 0 / 回到基线 |
| Memory Match | 0 | 0（计时器已清） | 0 / 0 / 回到基线 |
| Sudoku | 0 | 0（计时器已清） | 0 / 0 / 回到基线 |
| Link Match | 0 | 0（倒计时 interval 已清） | 0 / 0 / 回到基线 |

- 切后台自动暂停实测（Tetris）：打开第二个标签页并置前 → 游戏页 `document.hidden === true`，自动暂停并显示「游戏已暂停」/「继续游戏」，rAF 降为 0；切回标签页后保持暂停，点击继续后恢复运行（rAF 1），无报错。
- 内存与节点抽查（4 轮仅开关 11 款游戏、每轮后强制 GC）：JS 堆 1841 KB（首屏）→ 8071 KB（首轮懒加载全部游戏与 Phaser）→ 8531 → 9052 → 9236 KB，增量递减并稳定；同期 DOM 节点 3509→3787、事件监听器 220→251、Documents 12→13 均保持常量，rAF/游戏根节点残留均为 0。未观察到 DOM 或监听器持续增长。

### 2.3 触屏模拟结果（Chrome，390×844 / 320×568 / 844×390）

全部 33 次访问：无控制台错误/异常，无页面滚动（`scrollX/scrollY` 保持 0），无文档级横向溢出，顶栏按钮均在视口内且可见，退出后无残留资源。逐游戏要点：

| 游戏 | 触屏验证内容 | 结果 |
| --- | --- | --- |
| Snake | `@media (pointer: coarse)` 下虚拟方向键显示（48×48，四向均在视口内），点按四向 + 画布滑动手势 | 通过 |
| Minesweeper | 单指点按翻开、长按 650ms 插旗且抬手后不误翻开、插旗模式按钮点按切换 `aria-pressed` | 通过 |
| Tetris | 6 个触屏按钮显示且全部在视口内（390×844 下 55×46，320 宽下 ≥43×46），点按旋转/左右/硬降，长按左移连发后松手不残留 interval | 通过 |
| 2048 | 棋盘上四向 touch 滑动，方块内容变化 | 通过 |
| Brick Breaker | 点按发球 + 单指按住拖动挡板 | 通过 |
| Gomoku | 点按落子（状态由「轮到你落子」推进），拖动超过阈值不误落子 | 通过 |
| Memory Match | 点按卡片翻面（aria-label 变化） | 通过 |
| Sudoku | 点按空格 + 数字盘「1」，格子文本由空变为 `1`；提示按钮可点 | 通过 |
| Table Tennis | 单指按住拖动挡板（pointer capture），无滚动/报错 | 通过 |
| Space Shooter | 点按开始游戏 + 单指拖动飞船，无滚动/报错 | 通过 |
| Link Match | 点按选中牌（`is-selected`）+ 提示按钮；棋盘与面板不溢出 | 通过 |

观察项（未改动设计）：窄屏 320×568 下连连看牌面约 26×26 px、扫雷格约 27×27 px，390×844 下分别约 32×32 / 35×35 px，844×390 横屏连连看约 31×31 px，低于 44px 触控目标建议值，但命中与操作均正常；已列入真机自查关注点，如真机手感不佳可后续单独优化棋盘尺寸。

## 3. 全屏（#7）

已在 Chrome 158（无头与有头对照）与 Edge 159 的桌面视口、以及 Chrome 390×844 触屏模拟下用真实用户手势验证全部 11 款游戏：

- 点击工具栏「全屏」进入全屏：`document.fullscreenElement` 为 `.game-page`，按钮 aria/图标切换为「退出全屏」，页面与游戏容器铺满视口，顶栏/工具栏按钮均在视口内。
- 全屏下执行各游戏交互（键盘、鼠标/触摸、按钮）正常。
- 点击「退出全屏」退出：状态与按钮 aria/图标恢复「全屏」；键盘 `Escape` 退出亦同步更新状态。
- 全屏状态下点击「返回大厅」：自动退出全屏并回到大厅，无残留全屏元素；3 款 Phaser 游戏此路径原先会抛 WebGL 异常，已修复并复测通过。
- 390×844 触屏模拟：逐款点按进入/退出全屏通过；Snake 虚拟方向键、Tetris 触屏按键在全屏内显示且位于视口内、可点按。
- 全屏相关代码路径：`src/pages/fullscreen.ts` 统一封装标准 API 与 webkit 前缀回退（`webkitRequestFullscreen` / `webkitExitFullscreen` / `webkitFullscreenElement` / `webkitFullscreenEnabled`），单元测试覆盖标准、webkit 回退、不可用、页面不匹配、同步抛错与 Promise 拒绝 6 种情况；`src/styles/index.css` 增加 `:-webkit-full-screen` 与 `100vh` 回退声明（当前 Vite/Tailwind 构建管线会把重复选择器/重复声明规范化合并为 `:is(.game-page:fullscreen)` 与 `height:100dvh`，旧于 Tailwind v4 支持基线的浏览器不在支持范围）。
- 已知平台边界：iPhone Safari 不支持元素级全屏 API，`isFullscreenAvailable` 返回 false，工具栏自动隐藏全屏按钮，属预期降级；Android 真机全屏与刘海安全区列入 #8 手工清单。

## 4. 跨浏览器（#9）

### 4.1 已验证（Chrome 158 / Edge 159，Windows 10）

两款浏览器执行同一套 16 项关键路径检查，全部 PASS，控制台/异常/日志错误均为 0：

1. 大厅渲染 11 张游戏卡片
2. 搜索过滤（输入 `snake` 命中 1 款）与清空搜索
3. 分类筛选（「策略」）切换与取消
4. 收藏切换（`aria-pressed`）与「仅看收藏」筛选（1 款）
5. 设置中心：浅色 / 深色主题切换并持久化到 `mini-games:settings`、更新 `theme-color`
6. 「跟随系统」主题随 `prefers-color-scheme` 媒体模拟（light ↔ dark）实时切换
7. 设置中心音效开关（关闭后 `aria-checked=false`、音量滑条禁用，再开启恢复）
8. 设置中心 `Escape` 关闭
9. 成就页渲染进度条
10. Snake（Phaser）：运行、按键、暂停/继续、全屏进入/退出
11. Tetris（Canvas 2D）：按键操作、暂停/继续
12. 2048（React）：方向键改变棋盘
13. 返回大厅无异常、资源清理正常

本地存储降级（Chrome）：

- **损坏数据**：预置非法 JSON 的 `settings` / `achievements` / `favorites` / `recent-plays` / `theme` / 多个游戏 key，并写入非法字段类型（非法主题、字符串 `soundEnabled`、`volume: 99`、负时间戳）。刷新后大厅 11 款正常、设置中心可开、主题可切换、成就页正常、Snake 可运行、2048 最高分降级为 0；无报错。
- **存储不可用**：通过脚本令 `window.localStorage` getter 抛出 `SecurityError`。大厅、设置中心（主题切换在内存生效）、成就页、Snake、2048 全部可用，最高分回退 0；无报错。

### 4.2 未自动化环境与代码审查

- **Firefox**：本机未安装（标准安装目录、用户目录与 `PATH` 均无），本轮未执行自动化。
- **Safari / WebKit**：Windows 环境无法运行。针对性代码审查结论：
  - 全屏：已提供 `webkit*` 回退与事件监听，并抽出 `src/pages/fullscreen.ts` + 单测；iPhone Safari 无元素全屏时自动隐藏按钮。
  - Web Audio：`AudioContext`/`webkitAudioContext` 双取，首次手势解锁，失败永久静默降级；仅使用基础节点（Oscillator/Gain/BiquadFilter/BufferSource），Safari 均支持。
  - 事件模型：全部使用 Pointer Events（Safari 13+）与 `touch-action`；音频解锁监听在首次手势后移除。
  - CSS：`backdrop-filter` 已由构建管线自动补 `-webkit-backdrop-filter`（源码自定义规则与 Tailwind 工具类均有前缀）；`dvh`、`color-mix()`、`oklch()`、`@property` 属于 Tailwind CSS v4 基线（Safari 16.4+ / Firefox 128+ / Chrome 111+），更旧浏览器不作支持承诺；`matchMedia.addEventListener`（Safari 14+）、`ResizeObserver`（Safari 13.1+）、`env(safe-area-inset-*)` 已在对应位置使用。
  - 存储与 PWA：`localStorage` 访问全部包在 `try/catch`，不可用/损坏均回退默认值；Service Worker 注册前检测 `navigator.serviceWorker` 并吞掉失败，SW 脚本仅使用 `caches`/`fetch`/`clients`/`skipWaiting` 等 Safari 支持的 API。
  - 风险提示：Safari 真机的全屏前缀实际行为、WebGL（Phaser）表现、PWA 安装/离线更新与 `backdrop-filter` 观感仍需手工确认。

## 5. 性能与体积抽查

最终生产构建（`pnpm build`，原始 / gzip）：

| 产物 | 原始大小 | gzip |
| --- | --- | --- |
| `index.html` | 0.99 kB | 0.54 kB |
| `assets/index-*.css` | 109.45 kB | 18.73 kB |
| `assets/index-*.js`（主应用/大厅/平台层） | 418.31 kB | 132.17 kB |
| `assets/phaserLifecycle-*.js`（Phaser + 生命周期辅助共享 chunk） | 1,209.07 kB | 332.63 kB |
| `assets/link-match-*.js` | 34.53 kB | 11.71 kB |
| `assets/space-shooter-*.js` | 34.13 kB | 11.49 kB |
| `assets/table-tennis-*.js` | 27.04 kB | 8.94 kB |
| `assets/gomoku-*.js` | 22.29 kB | 8.31 kB |
| `assets/memory-match-*.js` | 22.26 kB | 7.80 kB |
| `assets/sudoku-*.js` | 21.76 kB | 7.82 kB |
| `assets/brick-breaker-*.js` | 20.59 kB | 7.60 kB |
| `assets/tetris-*.js` | 18.77 kB | 6.47 kB |
| `assets/2048-*.js` | 12.42 kB | 4.63 kB |
| `assets/snake-*.js` | 12.33 kB | 4.82 kB |
| `assets/minesweeper-*.js` | 10.66 kB | 4.31 kB |
| `assets/soundCues-*.js` / `milestoneEvents-*.js` | 1.43 / 1.00 kB | 0.62 / 0.42 kB |
| 11 张封面 SVG | 5.36–21.09 kB / 张 | 1.23–2.63 kB / 张 |

- 首屏网络抓包确认：大厅只加载主应用 JS/CSS、manifest、图标与封面，**不加载** Phaser 共享 chunk；Phaser chunk 仅在首次进入 Snake / Brick Breaker / Space Shooter 时按需加载。
- 共享 Phaser chunk 约 1.21 MB（gzip 333 kB），已懒加载，不影响首屏；如后续继续优化，可评估按游戏拆 Phaser 或更换轻量渲染方案。
- 退出清理与暂停后台活动见 2.2、2.3 节。

## 6. 发现并修复的缺陷

| # | 缺陷 | 影响 | 修复 | 提交 / 验证 |
| --- | --- | --- | --- | --- |
| 1 | **Phaser 全局监听泄漏**：Phaser 3 的 `VisibilityHandler` 在异步 `Game.start()` 中向 `document` 注册 `visibilitychange` 监听并覆盖 `window.onblur/onfocus`，`game.destroy()` 不移除。每次进入并退出 Phaser 游戏泄漏 1 个 document 监听与 2 个全局焦点处理器，并让已销毁游戏的事件发射器保持可达 | 3 款 Phaser 游戏（Snake / Brick Breaker / Space Shooter）反复切换后监听器持续增长 | 新增 `src/games/phaserLifecycle.ts`：`createPhaserGame()` 在构造与延迟 `start()` 两个阶段捕获监听/焦点处理器，卸载时移除并恢复原值（含创建抛错、清理后才 start、外部已改写 `onblur/onfocus` 等边界）；3 款游戏接入；新增 5 条单元测试 | 见本次提交；3 轮回归后 document/window 监听器与基线零差异 |
| 2 | **全屏返回大厅时 Phaser WebGL 异常**：在全屏状态点击「返回大厅」自动退出全屏，`fullscreenchange` 触发时 Phaser 延迟销毁尚未执行且宿主 DOM 已移除，ScaleManager 刷新把 WebGL framebuffer 调整到 0×0，抛出未捕获 `Framebuffer status: Incomplete Attachment` | 3 款 Phaser 游戏全屏退出/离开页面时控制台出现未捕获异常，可能伴随黑屏/渲染中断 | `destroyPhaserGame()` 在 `destroy(true)` 前先 `scale.stopListeners()`，并同步执行全局清理；3 款游戏改用该函数；单元测试覆盖调用顺序与异常兜底 | 见本次提交；修复后 3 款游戏全屏返回大厅 0 异常，完整全屏矩阵 0 异常 |
| 3 | **全屏 webkit 回退与清理健壮性**：全屏逻辑内联在 `GamePage`，占位 Promise/同步抛错清理未经测试，CSS 缺少 `:-webkit-full-screen` 前缀规则 | 旧 Safari 等仅支持 webkit 前缀环境的可维护性与风险 | 抽出 `src/pages/fullscreen.ts`（标准优先、webkit 回退、`exitFullscreenIfNeeded` 吞掉同步/异步失败），`GamePage` 接入；`index.css` 增加 webkit 伪类与 `100vh` 回退；新增 6 条单元测试 | 见本次提交；Chrome/Edge 全屏矩阵与单测通过 |

## 7. 遗留手工检查项

以下项目因环境限制（无 Firefox / Safari / 真机）未自动化，保留对应 Issue OPEN：

### 7.1 真机触屏自查清单（#8，每款 1 行）

通用（先做）：手机竖屏与横屏旋转均不白屏、不丢当前局；游戏页不会带动页面上滚/下拉刷新；横屏刘海/圆角不遮挡顶栏与底部虚拟按键；长按不弹出文字选择/系统菜单；连续切换多款游戏返回大厅后无卡顿、无控制台报错；可「添加到主屏幕」独立窗口打开。

- [ ] **Snake**：虚拟方向键四向均可命中，画布滑动灵敏，快速转向不误触，方向键不挡棋盘。
- [ ] **Minesweeper**：单指点击翻开，长按约 0.4 秒插旗且松手不会误翻开，插旗模式可切换。
- [ ] **Tetris**：6 个触屏键（旋转/左/右/软降/硬降）均能点中，长按连发、松手即停，底部按键不压棋盘。
- [ ] **2048**：棋盘四向滑动稳定触发且不滚动页面，按钮可点。
- [ ] **Brick Breaker**：点按发球，手指拖动挡板跟手不跳，暂停后触摸不移动。
- [ ] **Gomoku**：触点落子位置准确（15×15 交叉点），拖动不误落子，横屏侧栏按钮可点。
- [ ] **Memory Match**：点按翻牌正常，快速连点不卡死，翻转动画不引起页面滚动。
- [ ] **Sudoku**：选格、数字盘、笔记、擦除、提示、撤销均可点中，棋盘与按键区不溢出。
- [ ] **Table Tennis**：单指按住拖动挡板跟手，竖屏纵向/横屏横向球场布局正常，暂停后触摸无效。
- [ ] **Space Shooter**：点按开始/重开，单指拖动飞船跟手，不滚动页面。
- [ ] **Link Match**：点选、提示、洗牌、难度按钮可点；小屏牌面较小，确认能稳定点中目标牌。
- [ ] **全屏（真机）**：Android Chrome 进入/退出全屏与离开自动退出正常，全屏下工具栏/虚拟按键可用；iOS Safari 预期不显示全屏按钮（元素级全屏不受支持）。

### 7.2 Firefox / Safari 手工清单（#9）

**Firefox 桌面**

- [ ] 大厅：搜索、分类筛选、仅看收藏、收藏切换、最近游玩。
- [ ] 设置中心：浅色/深色/跟随系统（切换系统主题时实时跟随）、音效开关/音量/试听、Escape 关闭。
- [ ] 存储降级：隐私/禁用 localStorage 或写入损坏 JSON 后仍可使用。
- [ ] 游戏：Phaser（Snake）、Canvas（Tetris / Table Tennis）、React（2048 / Gomoku）各运行一局，暂停/继续、重开正常。
- [ ] 全屏：进入/退出、图标切换、全屏下返回大厅自动退出。
- [ ] 控制台无报错。

**Safari（macOS 与 iOS）**

- [ ] 上述 Firefox 清单全部执行一遍。
- [ ] 全屏：macOS/旧版 Safari 走 `webkitRequestFullscreen` 前缀回退，进入/退出/离开页面自动退出正常；iPhone 不显示全屏按钮且普通页面可正常游玩。
- [ ] 音效：首次点击/按键后音效可播放；关闭音效与拖动音量立即生效；静音/不支持环境不报错。
- [ ] 外观：毛玻璃（backdrop-filter）正常，`100dvh` 高度下底部工具栏/虚拟按键不被 Safari 地址栏遮挡；横竖屏切换布局正常；安全区（刘海/底部横条）不遮挡控件。
- [ ] 主题：跟随系统时切换系统深浅色可实时变化。
- [ ] 存储：无痕模式/禁用存储时页面不崩溃，最高分回退为 0。
- [ ] PWA：Service Worker 注册成功、离线刷新大厅与游戏、更新后旧缓存清理；添加到主屏幕图标与启动页正常。
- [ ] Phaser（Snake / Brick Breaker / Space Shooter）与 Canvas 游戏帧率可接受、触控无延迟。

## 8. 复现

```bash
pnpm install
pnpm test && pnpm lint && pnpm typecheck && pnpm build
pnpm preview --port 4173 --strictPort
# 打开 http://localhost:4173/mini-games/
```

自动化回归/触屏/全屏/跨浏览器脚本为一次性验证工具，保存在仓库外临时目录，未提交进仓库；本报告记录其环境、方法与结果。
