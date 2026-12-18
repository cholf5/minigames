import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  BEST_KEY,
  DIFFICULTY_IDS,
  SETTINGS_KEY,
  STATS_KEY,
  StackingEngine,
  applyRunToBest,
  applyRunToStats,
  difficultyConfig,
  formatMultiplier,
  isDifficulty,
  medalForHeight,
  sanitizeBestScores,
  sanitizeSettings,
  sanitizeStats,
  type BestRecord,
  type BestScores,
  type Difficulty,
  type MedalDef,
  type PlacementResult,
  type RunSummary,
  type StackingEvent,
  type StackingStats,
} from './engine';
import {
  blockScreenRect,
  cameraTargetFor,
  computeLayout,
  drawScene,
  isPointInRect,
  layerPalette,
  type BannerTone,
  type Floater,
  type Particle,
  type Ring,
  type StackingLayout,
  type StackingVisualState,
} from './renderer';
import './styles.css';

const store = storage.game('stacking-tower');

const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 220;
const MAX_FLOATERS = 8;
const FLOATER_MS = 1150;
const BANNER_MS = 1300;
const SHAKE_MS = 280;
const FLASH_MS = 200;
const RING_MS = 520;
const STREAK_POP_MS = 320;
const MISS_ANIM_MS = 720;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return (
    element.tagName === 'INPUT' ||
    element.tagName === 'TEXTAREA' ||
    element.tagName === 'SELECT' ||
    element.isContentEditable
  );
}

/** Canvas 2D 叠叠高：横移落块、裁切/完美判定、连击倍率与奖牌里程碑。 */
export class StackingTowerGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new StackingEngine();
  private layout: StackingLayout = computeLayout(360, 640, 1);
  private difficulty: Difficulty = 'standard';
  private bestScores: BestScores = sanitizeBestScores(null);
  private stats: StackingStats = sanitizeStats(null);

  private cameraScroll = 0;
  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private rings: Ring[] = [];
  private shakeMs = 0;
  private shakeAmp = 0;
  private shakeX = 0;
  private shakeY = 0;
  private flashMs = 0;
  private flashMaxAlpha = 0.2;
  private flashColor = '#ffe08a';
  private streakPopMs = 0;
  private missAnimMs = 0;
  private bannerText = '';
  private bannerTone: BannerTone = 'info';
  private bannerLife = 0;
  private bannerMaxLife = BANNER_MS;
  private timeMs = 0;
  private lastSummary: RunSummary | null = null;
  private newRecord = false;
  private finishHandled = false;
  private streakSnap = 0;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;

    const settings = sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
    this.difficulty = settings.difficulty;
    this.bestScores = sanitizeBestScores(store.get<unknown>(BEST_KEY, null));
    this.stats = sanitizeStats(store.get<unknown>(STATS_KEY, null));
    this.engine = new StackingEngine({ difficulty: this.difficulty });

    this.cameraScroll = 0;
    this.timeMs = 0;
    this.resetRunVisuals();
    this.flashColor = '#ffe08a';
    this.flashMaxAlpha = 0.2;
    this.missAnimMs = 0;

    const root = document.createElement('div');
    root.className = 'st-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '叠叠高');

    const canvas = document.createElement('canvas');
    canvas.className = 'st-canvas';
    canvas.setAttribute('aria-label', '叠叠高场地');
    root.appendChild(canvas);

    const statusEl = document.createElement('div');
    statusEl.className = 'st-sr';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    root.appendChild(statusEl);

    container.appendChild(root);
    this.root = root;
    this.canvas = canvas;
    this.statusEl = statusEl;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      root.remove();
      this.root = null;
      this.canvas = null;
      this.statusEl = null;
      throw new Error('Canvas 2D context is not available');
    }
    this.ctx = ctx;

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('contextmenu', this.onContextMenu);

    if (typeof window.matchMedia === 'function') {
      const query = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.motionQuery = query;
      this.reducedMotion = query.matches;
      if (typeof query.addEventListener === 'function') {
        query.addEventListener('change', this.onReducedMotionChange);
      }
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed) return;
        this.computeLayout();
        this.render();
      });
      this.resizeObserver.observe(root);
    }

    this.computeLayout();
    this.updateIdleAria();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.lastTime = performance.now();
    this.startLoop();
  }

  unmount(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.paused = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    const query = this.motionQuery;
    if (query && typeof query.removeEventListener === 'function') {
      query.removeEventListener('change', this.onReducedMotionChange);
    }
    this.motionQuery = null;
    window.removeEventListener('keydown', this.onKeyDown);
    const canvas = this.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.statusEl = null;
    this.particles = [];
    this.floaters = [];
    this.rings = [];
    this.lastSummary = null;
  }

  // -------------------------------------------------------------------------------------
  // Run flow
  // -------------------------------------------------------------------------------------

  private resetRunVisuals(): void {
    this.lastSummary = null;
    this.newRecord = false;
    this.finishHandled = false;
    this.streakSnap = 0;
    this.particles = [];
    this.floaters = [];
    this.rings = [];
    this.shakeMs = 0;
    this.shakeAmp = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.flashMs = 0;
    this.streakPopMs = 0;
    this.missAnimMs = 0;
    this.bannerText = '';
    this.bannerTone = 'info';
    this.bannerLife = 0;
    this.bannerMaxLife = BANNER_MS;
  }

  private startGame(): void {
    if (this.paused || this.destroyed) return;
    this.engine.start();
    this.resetRunVisuals();
    this.cameraScroll = cameraTargetFor(this.layout, this.engine.height);
    sound.play('click');
    const config = this.engine.config;
    this.updateAria(`新一局开始，难度${config.label}，第 1 层准备`);
    this.render();
  }

  private switchDifficulty(difficulty: Difficulty): void {
    if (this.paused || this.destroyed) return;
    if (!isDifficulty(difficulty) || difficulty === this.difficulty) return;
    this.difficulty = difficulty;
    this.engine.setDifficulty(difficulty);
    store.set(SETTINGS_KEY, { difficulty });
    this.resetRunVisuals();
    this.cameraScroll = cameraTargetFor(this.layout, 0);
    sound.play('select');
    const config = difficultyConfig(difficulty);
    const best = this.bestScores[difficulty];
    this.updateAria(
      `已选择${config.label}难度，${config.blurb}，本难度最佳 ${best.score} 分，点击或按空格开始`,
    );
    this.render();
  }

  private dropBlock(): void {
    if (this.paused || this.destroyed) return;
    if (this.engine.status !== 'playing') return;
    if (!this.engine.drop()) return;
    sound.play('flip');
    this.render();
  }

  private handleEvents(events: StackingEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'land':
          this.handleLand(event.result);
          break;
        case 'milestone':
          this.handleMilestone(event.medal, event.height);
          break;
        case 'game-over':
          this.handleGameOver(event.summary);
          break;
        default:
          break;
      }
    }
  }

  private handleLand(result: PlacementResult): void {
    const layout = this.layout;
    const rect = blockScreenRect(layout, this.cameraScroll, result.x, result.width, result.layer);
    const cx = rect.x + rect.w / 2;
    const ppu = layout.pxPerUnit;
    const prevStreak = this.streakSnap;
    this.streakSnap = result.perfectStreak;

    if (result.perfect) {
      sound.play('match');
      if (result.perfectStreak >= 2) sound.play('powerup');
      this.streakPopMs = STREAK_POP_MS;
      this.addFlash('#ffe08a', result.perfectStreak >= 3 ? 0.26 : 0.17);
      this.addShake(result.perfectStreak >= 2 ? 4.4 : 2.4);
      const cy = rect.y + rect.h / 2;
      this.rings.push({
        x: cx,
        y: cy,
        startRadius: Math.max(6, rect.h * 0.35),
        endRadius: Math.max(34, rect.w * 0.72),
        color: '#ffe08a',
        life: RING_MS,
        maxLife: RING_MS,
        lineWidth: Math.max(2, 2.4 * ppu),
      });
      if (result.perfectStreak >= 2) {
        this.rings.push({
          x: cx,
          y: cy,
          startRadius: 4,
          endRadius: Math.max(26, rect.w * 0.52),
          color: '#ffb3d1',
          life: RING_MS * 0.8,
          maxLife: RING_MS * 0.8,
          lineWidth: Math.max(1.5, 2 * ppu),
        });
      }
      this.spawnPerfectBurst(cx, rect.y, rect.w, result.perfectStreak);
      const sub =
        result.multiplier > 1 ? `完美 ×${formatMultiplier(result.multiplier)}` : '完美对齐';
      this.addFloater(cx, rect.y - 10, `+${result.points}`, sub, '#ffe08a');
      if (result.perfectStreak >= 2) {
        this.setBanner(`完美！+${result.points} 分`, 'gold', 1100);
      }
      this.updateAria(
        `第 ${result.layer} 层完美对齐，+${result.points} 分，总分 ${result.score}${
          result.perfectStreak >= 2 ? `，完美连击 ×${result.perfectStreak}` : ''
        }`,
      );
      return;
    }

    // Partial overlap: overhang trimmed.
    sound.play('score');
    const brokeStreak = prevStreak > 0;
    const cutWpx = Math.max(2, result.cutWidth * ppu);
    const cutX = result.cutSide === 'left' ? rect.x - cutWpx : rect.x + rect.w;
    const cutY = rect.y + rect.h * 0.45;
    const side = result.cutSide === 'left' ? -1 : 1;
    this.spawnCutDebris(cutX, cutWpx, cutY, side, result.layer);
    this.addShake(Math.min(5, 1.4 + result.cutWidth * 0.035));
    this.addFloater(
      cx,
      rect.y - 10,
      `+${result.points}`,
      brokeStreak ? '连击中断' : '叠上了',
      brokeStreak ? '#ffb199' : '#9ff5e6',
    );
    this.updateAria(
      `第 ${result.layer} 层叠上，+${result.points} 分，总分 ${result.score}${
        brokeStreak ? '，连击中断' : ''
      }`,
    );
  }

  private handleMilestone(medal: MedalDef, height: number): void {
    sound.play('wave');
    this.setBanner(`${height} 层 · ${medal.label}奖牌达成！`, 'milestone', 1800);
    this.addFlash(medal.color, 0.2);
    this.spawnConfetti(medal);
    const top = this.engine.topBlock;
    const rect = blockScreenRect(this.layout, this.cameraScroll, top.x, top.width, top.layer);
    this.rings.push({
      x: rect.x + rect.w / 2,
      y: rect.y + rect.h / 2,
      startRadius: 10,
      endRadius: Math.max(64, rect.w * 1.25),
      color: medal.accent,
      life: 640,
      maxLife: 640,
      lineWidth: 2.4,
    });
    this.updateAria(`达成 ${height} 层里程碑，获得${medal.label}奖牌`);
  }

  private handleGameOver(summary: RunSummary): void {
    if (this.finishHandled) return;
    this.finishHandled = true;
    const update = applyRunToBest(this.bestScores, this.difficulty, summary);
    this.bestScores = update.best;
    this.newRecord = update.newRecord;
    store.set(BEST_KEY, this.bestScores);
    this.stats = applyRunToStats(this.stats, summary);
    store.set(STATS_KEY, this.stats);

    this.lastSummary = summary;
    this.missAnimMs = 0;
    this.bannerLife = 0;
    this.flashMs = 0;
    this.streakPopMs = 0;
    sound.play(this.newRecord ? 'win' : 'lose');
    this.addShake(5.5);

    const miss = this.engine.lastMiss;
    if (miss) {
      const top = this.engine.topBlock;
      const rect = blockScreenRect(this.layout, this.cameraScroll, miss.x, miss.width, miss.layer);
      const side = miss.x + miss.width / 2 < top.x + top.width / 2 ? -1 : 1;
      this.spawnCutDebris(rect.x, Math.max(4, rect.w), rect.y + rect.h * 0.5, side, miss.layer);
    }

    const best = this.bestScores[this.difficulty];
    const medal = medalForHeight(summary.height);
    this.updateAria(
      `游戏结束，得分 ${summary.score}，最高层数 ${summary.height}，完美次数 ${summary.perfectCount}，最高连击 ${summary.bestStreak}${
        this.newRecord ? '，新纪录' : ''
      }，本难度最佳 ${best.score} 分，${
        medal ? `获得${medal.label}奖牌` : '未获奖牌'
      }，按空格或点击再来一局`,
    );
  }

  // -------------------------------------------------------------------------------------
  // Effects
  // -------------------------------------------------------------------------------------

  private setBanner(text: string, tone: BannerTone, ms: number): void {
    this.bannerText = text;
    this.bannerTone = tone;
    this.bannerLife = ms;
    this.bannerMaxLife = ms;
  }

  private addFlash(color: string, alpha: number): void {
    this.flashColor = color;
    this.flashMaxAlpha = clamp(alpha, 0, 0.5);
    this.flashMs = FLASH_MS;
  }

  private addShake(amount: number): void {
    if (this.reducedMotion) return;
    const amp = amount > 0 ? amount : 0;
    this.shakeAmp = Math.max(this.shakeMs > 0 ? this.shakeAmp : 0, Math.min(9, amp));
    this.shakeMs = SHAKE_MS;
  }

  private addFloater(x: number, y: number, text: string, sub: string, color: string): void {
    this.floaters.push({ x, y, text, sub, color, life: FLOATER_MS, maxLife: FLOATER_MS });
    if (this.floaters.length > MAX_FLOATERS) {
      this.floaters.splice(0, this.floaters.length - MAX_FLOATERS);
    }
  }

  private trimParticles(): void {
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private spawnPerfectBurst(centerX: number, topY: number, blockW: number, streak: number): void {
    const reduced = this.reducedMotion;
    const ppu = clamp(this.layout.pxPerUnit, 0.75, 1.2);
    const count = reduced ? 6 : Math.min(28, 12 + streak * 3);
    const colors = ['#ffe08a', '#fff4c9', '#9ff5e6', '#ff9ec4', '#c4b5fd'];
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (42 + Math.random() * 120) * ppu;
      const life = 380 + Math.random() * 420;
      const shape: Particle['shape'] = index % 3 === 0 ? 'spark' : 'dot';
      this.particles.push({
        x: centerX + (Math.random() - 0.5) * blockW * 0.8,
        y: topY + (Math.random() - 0.5) * 4,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 28 * ppu,
        w: (shape === 'spark' ? 2.2 : 1.6 + Math.random() * 1.8) * ppu,
        h: 1,
        color: colors[index % colors.length] ?? '#ffe08a',
        life,
        maxLife: life,
        gravity: 300 * ppu,
        rot: angle + Math.PI / 2,
        vrot: 0,
        shape,
      });
    }
    this.trimParticles();
  }

  private spawnCutDebris(
    cutX: number,
    cutWpx: number,
    cutY: number,
    side: number,
    layer: number,
  ): void {
    const palette = layerPalette(layer);
    const ppu = clamp(this.layout.pxPerUnit, 0.75, 1.2);
    const reduced = this.reducedMotion;
    const colors = [palette.light, palette.main, palette.dark];
    const shardCount = reduced ? 4 : clamp(Math.round(cutWpx / 4) + 6, 6, 18);
    for (let index = 0; index < shardCount; index += 1) {
      const life = 420 + Math.random() * 360;
      const w = (4 + Math.random() * 6) * ppu;
      const h = Math.max(2, w * (0.45 + Math.random() * 0.35));
      this.particles.push({
        x: cutX + Math.random() * Math.max(2, cutWpx),
        y: cutY + (Math.random() - 0.5) * 6,
        vx: side * (34 + Math.random() * 150) * ppu + (Math.random() - 0.5) * 26,
        vy: -(28 + Math.random() * 120) * ppu,
        w,
        h,
        color: colors[index % colors.length] ?? palette.main,
        life,
        maxLife: life,
        gravity: 640 * ppu,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 10,
        shape: 'shard',
      });
    }
    const sparkCount = reduced ? 2 : 5;
    for (let index = 0; index < sparkCount; index += 1) {
      const life = 240 + Math.random() * 240;
      this.particles.push({
        x: cutX + Math.random() * Math.max(2, cutWpx),
        y: cutY + (Math.random() - 0.5) * 4,
        vx: side * (70 + Math.random() * 140) * ppu,
        vy: -(24 + Math.random() * 80) * ppu,
        w: 2.1 * ppu,
        h: 1,
        color: index % 2 === 0 ? palette.glow : '#fff1c9',
        life,
        maxLife: life,
        gravity: 420 * ppu,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 8,
        shape: 'spark',
      });
    }
    this.trimParticles();
  }

  private spawnConfetti(medal: MedalDef): void {
    const reduced = this.reducedMotion;
    const count = reduced ? 10 : 34;
    const ppu = clamp(this.layout.pxPerUnit, 0.75, 1.2);
    const colors = [medal.color, medal.accent, '#ffe08a', '#9ff5e6', '#ff9ec4'];
    const originX = this.layout.w / 2;
    const originY = this.layout.playArea.y + 16;
    const spread = this.layout.playArea.w * 0.42;
    for (let index = 0; index < count; index += 1) {
      const life = 900 + Math.random() * 700;
      const isDot = index % 4 === 0;
      const w = (isDot ? 2.2 + Math.random() * 2 : 5 + Math.random() * 4) * ppu;
      const h = isDot ? w : Math.max(2.5, w * 0.55);
      this.particles.push({
        x: originX + (Math.random() - 0.5) * spread * 1.6,
        y: originY + (Math.random() - 0.5) * 10,
        vx: (Math.random() - 0.5) * 240 * ppu,
        vy: (30 + Math.random() * 150) * ppu,
        w,
        h,
        color: colors[index % colors.length] ?? medal.color,
        life,
        maxLife: life,
        gravity: 190 * ppu,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 9,
        shape: isDot ? 'dot' : 'shard',
      });
    }
    this.trimParticles();
  }

  // -------------------------------------------------------------------------------------
  // Frame loop
  // -------------------------------------------------------------------------------------

  private startLoop(): void {
    if (this.rafId !== null || this.destroyed || this.paused) return;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  private frame = (now: number): void => {
    this.rafId = null;
    if (this.destroyed || this.paused) return;
    const dt = Math.min(Math.max(now - this.lastTime, 0), MAX_FRAME_MS);
    this.lastTime = now;
    this.update(dt);
    this.render();
    if (!this.destroyed && !this.paused) {
      this.rafId = requestAnimationFrame(this.frame);
    }
  };

  private update(dt: number): void {
    this.timeMs += dt;
    this.updateEffects(dt);

    // Camera smoothly follows the tower top (instant when reduced motion is preferred).
    const target = cameraTargetFor(this.layout, this.engine.height);
    if (this.reducedMotion) {
      this.cameraScroll = target;
    } else {
      const k = 1 - Math.exp(-dt / 120);
      this.cameraScroll += (target - this.cameraScroll) * k;
      if (Math.abs(target - this.cameraScroll) < 0.05) this.cameraScroll = target;
    }

    const events = this.engine.update(dt / 1000);
    if (events.length > 0) this.handleEvents(events);
    if (this.engine.status === 'over') {
      this.missAnimMs = Math.min(MISS_ANIM_MS, this.missAnimMs + dt);
    }
  }

  private updateEffects(dt: number): void {
    this.bannerLife = Math.max(0, this.bannerLife - dt);
    this.flashMs = Math.max(0, this.flashMs - dt);
    this.streakPopMs = Math.max(0, this.streakPopMs - dt);
    if (this.shakeMs > 0) {
      this.shakeMs = Math.max(0, this.shakeMs - dt);
      if (this.reducedMotion || this.shakeMs <= 0) {
        this.shakeX = 0;
        this.shakeY = 0;
      } else {
        const amp = this.shakeAmp * (this.shakeMs / SHAKE_MS);
        this.shakeX = (Math.random() * 2 - 1) * amp;
        this.shakeY = (Math.random() * 2 - 1) * amp * 0.8;
      }
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }

    const seconds = dt / 1000;
    if (this.particles.length > 0) {
      const drag = Math.exp(-dt / 700);
      this.particles = this.particles.filter((particle) => {
        particle.life -= dt;
        if (particle.life <= 0) return false;
        particle.x += particle.vx * seconds;
        particle.y += particle.vy * seconds;
        particle.vx *= drag;
        particle.vy = particle.vy * drag + particle.gravity * seconds;
        particle.rot += particle.vrot * seconds;
        return true;
      });
    }
    if (this.floaters.length > 0) {
      this.floaters = this.floaters.filter((floater) => {
        floater.life -= dt;
        return floater.life > 0;
      });
    }
    if (this.rings.length > 0) {
      this.rings = this.rings.filter((ring) => {
        ring.life -= dt;
        return ring.life > 0;
      });
    }
  }

  // -------------------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------------------

  private pointerToLocal(event: PointerEvent): { x: number; y: number } | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((event.clientX - rect.left) / rect.width) * this.layout.w,
      y: ((event.clientY - rect.top) / rect.height) * this.layout.h,
    };
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const local = this.pointerToLocal(event);
    if (!local) return;
    event.preventDefault();

    for (const id of DIFFICULTY_IDS) {
      if (isPointInRect(this.layout.difficultyRects[id], local.x, local.y)) {
        this.switchDifficulty(id);
        return;
      }
    }

    const status = this.engine.status;
    if (status === 'idle' || status === 'over') {
      this.startGame();
      return;
    }
    if (status === 'playing') this.dropBlock();
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTypingTarget(event.target)) return;
    const key = event.key.toLowerCase();

    if (key === '1' || key === '2' || key === '3') {
      event.preventDefault();
      if (event.repeat) return;
      const target = DIFFICULTY_IDS[Number(key) - 1];
      if (target) this.switchDifficulty(target);
      return;
    }

    const status = this.engine.status;
    if (key === ' ' || key === 'spacebar' || key === 'enter' || key === 'arrowup') {
      event.preventDefault();
      if (event.repeat) return;
      if (status === 'idle' || status === 'over') this.startGame();
      else this.dropBlock();
      return;
    }

    if (key === 'r') {
      event.preventDefault();
      if (event.repeat) return;
      this.startGame();
    }
  };

  private onReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.destroyed) return;
    this.render();
  };

  // -------------------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------------------

  private computeLayout(): void {
    const root = this.root;
    const canvas = this.canvas;
    if (!root || !canvas) return;
    const w = Math.max(1, Math.floor(root.clientWidth));
    const h = Math.max(1, Math.floor(root.clientHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    this.layout = computeLayout(w, h, dpr);
    this.cameraScroll = cameraTargetFor(this.layout, this.engine.height);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const best: BestRecord = this.bestScores[this.difficulty] ?? {
      score: 0,
      height: 0,
      perfect: 0,
    };
    const visual: StackingVisualState = {
      cameraScroll: this.cameraScroll,
      timeMs: this.timeMs,
      reducedMotion: this.reducedMotion,
      paused: this.paused,
      particles: this.particles,
      floaters: this.floaters,
      rings: this.rings,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      flashAlpha: this.flashMs > 0 ? (this.flashMs / FLASH_MS) * this.flashMaxAlpha : 0,
      flashColor: this.flashColor,
      streakPop: clamp(this.streakPopMs / STREAK_POP_MS, 0, 1),
      missAnim: clamp(this.missAnimMs / MISS_ANIM_MS, 0, 1),
      bannerText: this.bannerText,
      bannerTone: this.bannerTone,
      bannerLife: this.bannerLife,
      bannerMaxLife: this.bannerMaxLife,
      newRecord: this.newRecord,
      summary: this.lastSummary,
      best,
    };
    drawScene(ctx, this.layout, this.engine, visual);
  }

  private updateIdleAria(): void {
    const config = this.engine.config;
    const best = this.bestScores[this.difficulty];
    this.updateAria(`叠叠高，难度${config.label}，点击或按空格开始，本难度最佳 ${best.score} 分`);
  }

  private updateAria(message: string): void {
    if (this.statusEl) this.statusEl.textContent = message;
  }
}
