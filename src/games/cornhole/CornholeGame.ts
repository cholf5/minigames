import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  BAGS_PER_ROUND,
  BEST_KEY,
  CornholeEngine,
  DIFFICULTY_IDS,
  SETTINGS_KEY,
  STATS_KEY,
  THROW_ORIGIN_X,
  THROW_ORIGIN_Y,
  applyRoundToBest,
  applyRoundToStats,
  sanitizeBestScores,
  sanitizeSettings,
  sanitizeStats,
  type BagOutcome,
  type BagResult,
  type BestScores,
  type CornholeEvent,
  type CornholeStats,
  type Difficulty,
  type RoundSummary,
  type ThrowPrediction,
} from './engine';
import {
  computeLayout,
  dragToThrow,
  drawScene,
  isPointInRect,
  type BannerTone,
  type CornholeLayout,
  type CornholeVisualState,
  type DragVisual,
  type Floater,
  type Particle,
  type TrailPoint,
} from './renderer';
import './styles.css';

const store = storage.game('cornhole');

const MAX_FRAME_MS = 50;
const AIM_DEFAULT = 0;
const POWER_DEFAULT = 0.65;
const AIM_STEP = 0.05;
const POWER_STEP = 0.04;
const TICK_INTERVAL_MS = 70;
const TRAIL_INTERVAL_MS = 36;
const MAX_TRAIL = 26;
const MAX_PARTICLES = 180;
const MAX_FLOATERS = 8;
const FLOATER_MS = 1150;

const COLOR_GOLD = '#ffd166';
const COLOR_MINT = '#6ee7d3';
const COLOR_CORAL = '#ff8a70';

type ImpactEvent = Extract<CornholeEvent, { type: 'impact' }>;

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  prevAim: number;
  prevPower: number;
  active: boolean;
}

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

function windSpoken(wind: number): string {
  const strength = Math.abs(wind);
  if (strength < 0.03) return '无风';
  return wind > 0 ? `向右吹（${strength.toFixed(2)}）` : `向左吹（${strength.toFixed(2)}）`;
}

/** Canvas 2D 沙包投准：拖拽 / 滑动瞄准蓄力，键盘也能投掷，8 袋一局计分。 */
export class CornholeGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new CornholeEngine();
  private layout: CornholeLayout = computeLayout(320, 480, 1);
  private difficulty: Difficulty = 'normal';
  private bestScores: BestScores = { easy: 0, normal: 0, hard: 0 };
  private stats: CornholeStats = {
    plays: 0,
    throws: 0,
    holes: 0,
    boards: 0,
    misses: 0,
    bestCombo: 0,
    bestTotal: 0,
  };

  private aim = AIM_DEFAULT;
  private power = POWER_DEFAULT;
  private hintMode: 'pointer' | 'key' = 'pointer';
  private drag: DragState | null = null;
  private lastTickAt = 0;

  private newRecord = false;
  private finishHandled = false;
  private comboSnap = 0;

  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private trail: TrailPoint[] = [];
  private lastTrailAt = 0;
  private shake = 0;

  private bannerText = '';
  private bannerTone: BannerTone = 'info';
  private bannerLife = 0;
  private bannerMaxLife = 0;
  private timeMs = 0;

  private resizeObserver: ResizeObserver | null = null;
  private mediaQuery: MediaQueryList | null = null;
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
    this.engine = new CornholeEngine({ difficulty: this.difficulty });

    this.aim = AIM_DEFAULT;
    this.power = POWER_DEFAULT;
    this.hintMode = 'pointer';
    this.drag = null;
    this.lastTickAt = 0;
    this.newRecord = false;
    this.finishHandled = false;
    this.comboSnap = 0;
    this.particles = [];
    this.floaters = [];
    this.trail = [];
    this.lastTrailAt = 0;
    this.shake = 0;
    this.bannerText = '';
    this.bannerTone = 'info';
    this.bannerLife = 0;
    this.bannerMaxLife = 0;
    this.timeMs = 0;

    const root = document.createElement('div');
    root.className = 'cornhole-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '沙包投准');

    const canvas = document.createElement('canvas');
    canvas.className = 'cornhole-canvas';
    canvas.setAttribute('aria-label', '沙包投准场地');
    root.appendChild(canvas);

    const statusEl = document.createElement('div');
    statusEl.className = 'cornhole-sr';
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
    window.addEventListener('blur', this.onWindowBlur);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerCancel);
    canvas.addEventListener('contextmenu', this.onContextMenu);

    if (typeof window.matchMedia === 'function') {
      const query = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.mediaQuery = query;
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
    this.updateAria(
      `沙包投准，难度${this.engine.config.label}，点击开始，${
        this.bestScores[this.difficulty] > 0
          ? `历史最佳 ${this.bestScores[this.difficulty]} 分`
          : '还没有纪录'
      }`,
    );
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.cancelDrag();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.render();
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
    const query = this.mediaQuery;
    if (query && typeof query.removeEventListener === 'function') {
      query.removeEventListener('change', this.onReducedMotionChange);
    }
    this.mediaQuery = null;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('blur', this.onWindowBlur);
    const canvas = this.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('pointermove', this.onPointerMove);
      canvas.removeEventListener('pointerup', this.onPointerUp);
      canvas.removeEventListener('pointercancel', this.onPointerCancel);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.statusEl = null;
    this.drag = null;
    this.particles = [];
    this.floaters = [];
    this.trail = [];
  }

  // -------------------------------------------------------------------------------------
  // Round flow
  // -------------------------------------------------------------------------------------

  private startGame(): void {
    if (this.paused || this.destroyed) return;
    this.engine.start();
    this.aim = AIM_DEFAULT;
    this.power = POWER_DEFAULT;
    this.drag = null;
    this.newRecord = false;
    this.finishHandled = false;
    this.comboSnap = 0;
    this.particles = [];
    this.floaters = [];
    this.trail = [];
    this.shake = 0;
    this.setBanner(`比赛开始 · ${this.engine.config.label}`, 'info', 1100);
    sound.play('click');
    const best = this.bestScores[this.difficulty];
    this.updateAria(
      `新一局开始，难度${this.engine.config.label}，共 ${BAGS_PER_ROUND} 袋${best > 0 ? `，历史最佳 ${best} 分` : ''}，${windSpoken(this.engine.wind)}`,
    );
    this.render();
  }

  private switchDifficulty(difficulty: Difficulty): void {
    if (this.paused || this.destroyed) return;
    if (difficulty === this.difficulty) return;
    this.engine.setDifficulty(difficulty);
    this.difficulty = difficulty;
    store.set(SETTINGS_KEY, { difficulty });
    this.aim = AIM_DEFAULT;
    this.power = POWER_DEFAULT;
    this.drag = null;
    this.newRecord = false;
    this.finishHandled = false;
    this.comboSnap = 0;
    this.particles = [];
    this.floaters = [];
    this.trail = [];
    this.shake = 0;
    const config = this.engine.config;
    this.setBanner(`${config.label} · ${config.blurb}`, 'info', 1400);
    sound.play('select');
    this.updateAria(`已切换到${config.label}难度，${config.blurb}，点击开始比赛`);
    this.render();
  }

  private launchBag(aim: number, power: number): void {
    if (this.paused || this.destroyed) return;
    const nextAim = clamp(Number.isFinite(aim) ? aim : 0, -1, 1);
    const nextPower = clamp(Number.isFinite(power) ? power : 0, 0, 1);
    this.aim = nextAim;
    this.power = nextPower;
    if (!this.engine.throwBag({ aim: nextAim, power: nextPower })) return;
    sound.play('shoot');
    this.trail = [{ x: THROW_ORIGIN_X, y: THROW_ORIGIN_Y, z: 0 }];
    this.lastTrailAt = 0;
    this.updateAria(
      `第 ${this.engine.bagsThrown} 袋已投出，力度 ${Math.round(nextPower * 100)}%，${windSpoken(this.engine.wind)}`,
    );
  }

  private adjustAim(delta: number): void {
    if (this.engine.status !== 'aiming' || this.paused) return;
    const next = clamp(Math.round((this.aim + delta) * 100) / 100, -1, 1);
    if (next === this.aim) return;
    this.aim = next;
    this.hintMode = 'key';
    this.playTick();
  }

  private adjustPower(delta: number): void {
    if (this.engine.status !== 'aiming' || this.paused) return;
    const next = clamp(Math.round((this.power + delta) * 100) / 100, 0, 1);
    if (next === this.power) return;
    this.power = next;
    this.hintMode = 'key';
    this.playTick();
  }

  private playTick(): void {
    const now = performance.now();
    if (now - this.lastTickAt < TICK_INTERVAL_MS) return;
    this.lastTickAt = now;
    sound.play('tick');
  }

  private cancelDrag(): void {
    const drag = this.drag;
    if (!drag) return;
    const canvas = this.canvas;
    if (canvas && canvas.hasPointerCapture(drag.pointerId)) {
      canvas.releasePointerCapture(drag.pointerId);
    }
    this.aim = drag.prevAim;
    this.power = drag.prevPower;
    this.drag = null;
  }

  private handleEvents(events: CornholeEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'impact':
          this.handleImpact(event);
          break;
        case 'rest':
          this.handleRest(event);
          break;
        case 'ready':
          sound.play('tick');
          this.updateAria(
            `第 ${this.engine.bagsThrown + 1} 袋准备，${windSpoken(this.engine.wind)}`,
          );
          break;
        case 'finish':
          this.finishGame(event.summary);
          break;
        default:
          break;
      }
    }
  }

  private handleImpact(event: ImpactEvent): void {
    if (event.bounced) {
      sound.play('bounce');
      this.spawnDust(event.x, event.y, this.reducedMotion ? 2 : 5, event.strength);
      return;
    }
    sound.play('hit');
    const count = this.reducedMotion ? 3 : clamp(Math.round(event.strength / 100), 4, 8);
    this.spawnDust(event.x, event.y, count, event.strength);
    if (event.strength > 520) this.addShake(2.4);
  }

  private handleRest(event: BagResult): void {
    this.trail = [];
    const brokeStreak = event.outcome === 'miss' && this.comboSnap > 0;
    this.comboSnap = event.combo;
    const remaining = this.engine.remainingBags;
    const suffix = remaining > 0 ? `，还剩 ${remaining} 袋` : '';

    if (event.outcome === 'hole') {
      const sub =
        event.comboBonus > 0 ? `进洞 · 连击 ×${event.combo} +${event.comboBonus}` : '进洞！';
      this.addFloater(event.x, event.y, `+${event.points}`, sub, COLOR_GOLD);
      this.spawnBurst(event.x, event.y, 'hole', event.points);
      sound.play('score');
      if (event.comboBonus > 0) sound.play('match');
      this.setBanner(
        event.comboBonus > 0
          ? `进洞 +${event.base} · 连击 ×${event.combo} 额外 +${event.comboBonus}`
          : `进洞 +${event.points}`,
        event.comboBonus > 0 ? 'combo' : 'score',
        1450,
      );
      this.addShake(event.comboBonus > 0 ? 4.6 : 3.2);
      this.updateAria(
        `第 ${this.engine.bagsThrown} 袋进洞，+${event.points} 分，总分 ${event.total}${suffix}`,
      );
      return;
    }

    if (event.outcome === 'board') {
      const sub =
        event.comboBonus > 0 ? `上板 · 连击 ×${event.combo} +${event.comboBonus}` : '上板';
      this.addFloater(event.x, event.y, `+${event.points}`, sub, COLOR_MINT);
      this.spawnBurst(event.x, event.y, 'board', event.points);
      sound.play('select');
      if (event.comboBonus > 0) sound.play('match');
      this.setBanner(
        event.comboBonus > 0
          ? `上板 +${event.base} · 连击 ×${event.combo} 额外 +${event.comboBonus}`
          : `上板 +${event.points}`,
        event.comboBonus > 0 ? 'combo' : 'score',
        1200,
      );
      this.updateAria(
        `第 ${this.engine.bagsThrown} 袋上板，+${event.points} 分，总分 ${event.total}${suffix}`,
      );
      return;
    }

    this.addFloater(event.x, event.y, '脱靶', brokeStreak ? '连击中断' : '未上板', COLOR_CORAL);
    this.spawnBurst(event.x, event.y, 'miss', 0);
    sound.play('error');
    this.setBanner(brokeStreak ? '脱靶 · 连击中断' : '脱靶', 'miss', 1100);
    this.updateAria(`第 ${this.engine.bagsThrown} 袋脱靶，总分 ${event.total}${suffix}`);
  }

  private finishGame(summary: RoundSummary): void {
    if (this.finishHandled) return;
    this.finishHandled = true;
    const update = applyRoundToBest(this.bestScores, this.difficulty, summary.total);
    this.newRecord = update.newRecord;
    this.bestScores = update.best;
    store.set(BEST_KEY, this.bestScores);
    this.stats = applyRoundToStats(this.stats, summary);
    store.set(STATS_KEY, this.stats);

    this.drag = null;
    this.trail = [];
    this.celebrate(summary.total > 0);
    this.setBanner(
      this.newRecord ? '新纪录！' : '本局结束',
      this.newRecord ? 'record' : 'info',
      1900,
    );
    sound.play(this.newRecord ? 'powerup' : 'win');
    this.updateAria(
      `本局结束，共 ${summary.total} 分，进洞 ${summary.holeCount} 袋、上板 ${summary.boardCount} 袋、脱靶 ${summary.missCount} 袋，最高连击 ×${summary.bestCombo}${this.newRecord ? '，刷新了最佳成绩' : ''}，${this.engine.config.label}最佳 ${this.bestScores[this.difficulty]} 分`,
    );
    this.render();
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
    if (this.shake > 0.05) {
      this.shake *= Math.exp(-dt / 110);
      if (this.shake < 0.05) this.shake = 0;
    }
    const events = this.engine.advance(dt / 1000);
    if (events.length > 0) this.handleEvents(events);
    this.updateTrail(dt);
    this.updateEffects(dt);
    if (this.engine.status === 'finished' && !this.finishHandled) {
      this.finishGame(this.engine.summary());
    }
  }

  private updateTrail(dt: number): void {
    const bag = this.engine.activeBag;
    if (this.engine.status !== 'flying' || !bag) {
      if (this.trail.length > 0 && this.engine.status !== 'flying') this.trail = [];
      return;
    }
    this.lastTrailAt += dt;
    if (this.lastTrailAt < TRAIL_INTERVAL_MS) return;
    this.lastTrailAt = 0;
    this.trail.push({ x: bag.x, y: bag.y, z: bag.z });
    if (this.trail.length > MAX_TRAIL) this.trail.shift();
  }

  private updateEffects(dt: number): void {
    this.bannerLife = Math.max(0, this.bannerLife - dt);
    const seconds = dt / 1000;
    if (this.particles.length > 0) {
      const drag = Math.exp(-dt / 520);
      this.particles = this.particles.filter((particle) => {
        particle.life -= dt;
        if (particle.life <= 0) return false;
        particle.x += particle.vx * seconds;
        particle.y += particle.vy * seconds;
        if (particle.z > 0 || particle.vz > 0) {
          particle.z += particle.vz * seconds;
          particle.vz -= particle.gravity * seconds;
          if (particle.z <= 0) {
            particle.z = 0;
            particle.vz = 0;
          }
        }
        particle.vx *= drag;
        particle.vy *= drag;
        return true;
      });
    }
    if (this.floaters.length > 0) {
      this.floaters = this.floaters.filter((floater) => {
        floater.life -= dt;
        return floater.life > 0;
      });
    }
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

  private addShake(amount: number): void {
    if (this.reducedMotion) return;
    this.shake = Math.min(9, Math.max(this.shake, amount));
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

  private spawnDust(x: number, y: number, count: number, strength: number): void {
    const total = Math.max(1, Math.round(count));
    const palette = [
      'rgba(255, 238, 205, 0.92)',
      'rgba(226, 198, 150, 0.85)',
      'rgba(255, 214, 150, 0.8)',
    ];
    const boost = clamp(strength / 560, 0.6, 1.2);
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (18 + Math.random() * 46) * boost;
      const life = 260 + Math.random() * 260;
      this.particles.push({
        x: x + Math.cos(angle) * 8,
        y: y + Math.sin(angle) * 8,
        z: 1,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        vz: 30 + Math.random() * 60,
        life,
        maxLife: life,
        size: 1.8 + Math.random() * 2.2,
        color: palette[index % palette.length] ?? palette[0]!,
        shape: 'dot',
        gravity: 300,
      });
    }
    this.trimParticles();
  }

  private spawnBurst(x: number, y: number, outcome: BagOutcome, points: number): void {
    const reduced = this.reducedMotion;
    if (outcome === 'miss') {
      const count = reduced ? 4 : 7;
      const palette = ['rgba(190, 170, 190, 0.7)', 'rgba(255, 138, 112, 0.6)'];
      for (let index = 0; index < count; index += 1) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 16 + Math.random() * 34;
        const life = 260 + Math.random() * 200;
        this.particles.push({
          x: x + Math.cos(angle) * 10,
          y: y + Math.sin(angle) * 10,
          z: 2,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          vz: 24 + Math.random() * 40,
          life,
          maxLife: life,
          size: 1.6 + Math.random() * 1.8,
          color: palette[index % palette.length] ?? palette[0]!,
          shape: 'dot',
          gravity: 260,
        });
      }
      this.trimParticles();
      return;
    }

    const hole = outcome === 'hole';
    const palette = hole
      ? [COLOR_GOLD, '#fff0c2', COLOR_MINT, '#ffb45e']
      : [COLOR_MINT, '#fff0cf', '#ffd166', '#9af2e4'];
    const count = reduced ? 6 : hole ? 16 + points * 2 : 10 + points * 3;
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (hole ? 44 : 28) + Math.random() * (hole ? 96 : 58);
      const life = (hole ? 460 : 380) + Math.random() * 360;
      this.particles.push({
        x: x + Math.cos(angle) * 10,
        y: y + Math.sin(angle) * 10,
        z: 2,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        vz: (hole ? 110 : 70) + Math.random() * (hole ? 110 : 70),
        life,
        maxLife: life,
        size: 2 + Math.random() * 2.4,
        color: palette[index % palette.length] ?? palette[0]!,
        shape: index % 3 === 0 ? 'spark' : 'dot',
        gravity: 360,
      });
    }
    // Expanding ring at rest.
    this.particles.push({
      x,
      y,
      z: 1,
      vx: 0,
      vy: 0,
      vz: 0,
      life: 420,
      maxLife: 420,
      size: hole ? 22 : 16,
      color: hole ? COLOR_GOLD : COLOR_MINT,
      shape: 'ring',
      gravity: 0,
    });
    this.trimParticles();
  }

  private celebrate(positive: boolean): void {
    const count = this.reducedMotion ? 8 : 36;
    const palette = positive
      ? [COLOR_GOLD, COLOR_MINT, '#fff0c2', COLOR_CORAL]
      : ['rgba(215, 188, 199, 0.8)', COLOR_CORAL];
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 30 + Math.random() * 120;
      const life = 600 + Math.random() * 700;
      this.particles.push({
        x: 0 + Math.cos(angle) * 30,
        y: 740 + Math.sin(angle) * 24,
        z: 4,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed * 0.6,
        vz: 110 + Math.random() * 160,
        life,
        maxLife: life,
        size: 2.2 + Math.random() * 2.6,
        color: palette[index % palette.length] ?? palette[0]!,
        shape: index % 2 === 0 ? 'spark' : 'dot',
        gravity: 340,
      });
    }
    this.trimParticles();
  }

  // -------------------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------------------

  private pointerToLocal(event: PointerEvent): { x: number; y: number } | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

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

    if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      if (key === ' ' || key === 'spacebar' || key === 'enter' || key === 'r') {
        event.preventDefault();
        if (event.repeat) return;
        this.startGame();
      }
      return;
    }

    if (key === 'r') {
      event.preventDefault();
      if (event.repeat) return;
      this.startGame();
      return;
    }

    if (this.engine.status !== 'aiming') return;

    if (key === 'arrowleft' || key === 'a') {
      event.preventDefault();
      this.adjustAim(-AIM_STEP);
    } else if (key === 'arrowright' || key === 'd') {
      event.preventDefault();
      this.adjustAim(AIM_STEP);
    } else if (key === 'arrowup' || key === 'w') {
      event.preventDefault();
      this.adjustPower(POWER_STEP);
    } else if (key === 'arrowdown' || key === 's') {
      event.preventDefault();
      this.adjustPower(-POWER_STEP);
    } else if (key === ' ' || key === 'spacebar' || key === 'enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (this.drag) return;
      this.launchBag(this.aim, this.power);
    }
  };

  private onWindowBlur = (): void => {
    if (this.drag) {
      this.cancelDrag();
      this.render();
    }
  };

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const local = this.pointerToLocal(event);
    if (!local) return;
    event.preventDefault();
    this.hintMode = 'pointer';

    // 1) Difficulty pills.
    for (const id of DIFFICULTY_IDS) {
      if (isPointInRect(this.layout.difficultyRects[id], local.x, local.y)) {
        this.switchDifficulty(id);
        return;
      }
    }
    // 2) Floating power panel is decorative: don't start a throw from it.
    if (
      this.layout.floating &&
      this.layout.floatingPanel &&
      isPointInRect(this.layout.floatingPanel, local.x, local.y)
    ) {
      return;
    }
    // 3) Idle / finished: tap anywhere (or the card button) to start.
    if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      this.startGame();
      return;
    }
    // 4) Only aiming accepts a new drag.
    if (this.engine.status !== 'aiming') return;
    if (this.drag) return;

    const canvas = this.canvas;
    if (canvas) {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic events or unsupported pointers: capture is optional.
      }
    }
    this.drag = {
      pointerId: event.pointerId,
      startX: local.x,
      startY: local.y,
      x: local.x,
      y: local.y,
      prevAim: this.aim,
      prevPower: this.power,
      active: false,
    };
    sound.play('click');
    this.render();
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const local = this.pointerToLocal(event);
    if (!local) return;
    drag.x = local.x;
    drag.y = local.y;
    const mapped = dragToThrow(drag.x - drag.startX, drag.y - drag.startY, this.layout.dragSpan);
    drag.active = mapped.active;
    if (mapped.active) {
      const changed =
        Math.abs(mapped.aim - this.aim) > 0.02 || Math.abs(mapped.power - this.power) > 0.02;
      this.aim = mapped.aim;
      this.power = mapped.power;
      if (changed) this.playTick();
    } else {
      this.aim = drag.prevAim;
      this.power = drag.prevPower;
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.destroyed) return;
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const canvas = this.canvas;
    if (canvas && canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    const local = this.pointerToLocal(event);
    if (local) {
      drag.x = local.x;
      drag.y = local.y;
    }
    this.drag = null;
    if (this.paused) return;
    const mapped = dragToThrow(drag.x - drag.startX, drag.y - drag.startY, this.layout.dragSpan);
    if (mapped.active && this.engine.status === 'aiming') {
      this.launchBag(mapped.aim, mapped.power);
    } else {
      this.aim = drag.prevAim;
      this.power = drag.prevPower;
      this.render();
    }
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.destroyed) return;
    if (this.drag && this.drag.pointerId === event.pointerId) {
      this.cancelDrag();
      this.render();
    }
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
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
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const config = this.engine.config;
    let preview: ThrowPrediction | null = null;
    if (this.engine.status === 'aiming' && !this.paused && config.guide) {
      preview = this.engine.predict({ aim: this.aim, power: this.power });
    }
    const dragVisual: DragVisual | null = this.drag
      ? {
          startX: this.drag.startX,
          startY: this.drag.startY,
          x: this.drag.x,
          y: this.drag.y,
          active: this.drag.active,
        }
      : null;
    let shakeX = 0;
    let shakeY = 0;
    if (!this.reducedMotion && this.shake > 0.05) {
      shakeX = Math.sin(this.timeMs * 0.085) * this.shake;
      shakeY = Math.cos(this.timeMs * 0.12) * this.shake * 0.7;
    }
    const state: CornholeVisualState = {
      status: this.engine.status,
      paused: this.paused,
      difficulty: this.difficulty,
      wind: this.engine.wind,
      aim: this.aim,
      power: this.power,
      hintMode: this.hintMode,
      bagsThrown: this.engine.bagsThrown,
      total: this.engine.total,
      combo: this.engine.combo,
      bestCombo: this.engine.bestCombo,
      holeCount: this.engine.holeCount,
      boardCount: this.engine.boardCount,
      missCount: this.engine.missCount,
      best: this.bestScores[this.difficulty] ?? 0,
      newRecord: this.newRecord,
      lastResult: this.engine.lastResult,
      bags: this.engine.bags,
      activeBag: this.engine.activeBag,
      preview,
      drag: dragVisual,
      particles: this.particles,
      floaters: this.floaters,
      trail: this.trail,
      bannerText: this.bannerText,
      bannerTone: this.bannerTone,
      bannerLife: this.bannerLife,
      bannerMaxLife: this.bannerMaxLife,
      timeMs: this.timeMs,
      shakeX,
      shakeY,
      reducedMotion: this.reducedMotion,
    };
    drawScene(ctx, this.layout, state);
  }

  private updateAria(message: string): void {
    if (this.statusEl) this.statusEl.textContent = message;
  }
}
