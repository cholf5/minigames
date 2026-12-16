import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { ALL_PIN_IDS, BowlingEngine, type RollResult } from './engine';
import {
  computeLayout,
  drawScene,
  isPointInRect,
  pointerToAim,
  type BallVisual,
  type BowlingLayout,
  type BowlingPhase,
  type Floater,
  type Particle,
  type PinVisual,
  type VisualState,
} from './renderer';
import { DEFAULT_STATS, recordGame, sanitizeBest, sanitizeStats, type BowlingStats } from './stats';
import './styles.css';

const store = storage.game('bowling');
const BEST_KEY = 'best';
const STATS_KEY = 'stats';

const MAX_FRAME_MS = 50;
const POWER_CYCLE_MS = 1700;
const SPIN_CYCLE_MS = 2200;
const FALL_MS = 430;
const SETTLE_EXTRA_MS = 320;
const IMPACT_FADE_MS = 460;
const FLASH_MS = 620;
const BANNER_MS = 1500;
const MAX_PARTICLES = 140;
const GOOD_SCORE = 100;
const AIM_STEP = 0.075;
const AIM_TICK_MS = 90;
const MAX_FLOATERS = 8;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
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

/** Canvas 2D ten-pin bowling with a three-stage aim / power / spin throw. */
export class BowlingGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new BowlingEngine();
  private phase: BowlingPhase = 'idle';
  private timeMs = 0;
  private phaseTime = 0;

  private aim = 0;
  private lockedAim = 0;
  private lockedPower = 0.8;
  private lockedSpin = 0;

  private pins: PinVisual[] = [];
  private ball: BallVisual | null = null;
  private readonly fallMap = new Map<number, { delayMs: number; direction: number }>();
  private maxFallDelay = 0;
  private ballFlightDuration = 1000;
  private impactStarted = false;
  private impactElapsed = 0;
  private rollResult: RollResult | null = null;

  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private bannerText = '';
  private bannerMs = 0;
  private bannerMaxMs = 0;
  private bannerTone: VisualState['bannerTone'] = 'info';
  private flashMs = 0;
  private lastShotLabel = '';
  private lastShotTone: VisualState['lastShotTone'] = 'none';

  private best = 0;
  private stats: BowlingStats = { ...DEFAULT_STATS };
  private newRecord = false;

  private resizeObserver: ResizeObserver | null = null;
  private mediaQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private layout: BowlingLayout = computeLayout(320, 480, 1);
  private activePointerId: number | null = null;
  private lastAimTickAt = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.best = sanitizeBest(store.get<unknown>(BEST_KEY, 0));
    this.stats = sanitizeStats(store.get<unknown>(STATS_KEY, null));
    this.engine = new BowlingEngine();
    this.phase = 'idle';
    this.timeMs = 0;
    this.phaseTime = 0;
    this.aim = 0;
    this.lockedAim = 0;
    this.lockedPower = 0.8;
    this.lockedSpin = 0;
    this.ball = null;
    this.rollResult = null;
    this.fallMap.clear();
    this.maxFallDelay = 0;
    this.impactStarted = false;
    this.impactElapsed = 0;
    this.particles = [];
    this.floaters = [];
    this.bannerText = '';
    this.bannerMs = 0;
    this.bannerMaxMs = 0;
    this.bannerTone = 'info';
    this.flashMs = 0;
    this.lastShotLabel = '';
    this.lastShotTone = 'none';
    this.newRecord = false;
    this.activePointerId = null;
    this.lastAimTickAt = 0;
    this.resetVisualPins();

    const root = document.createElement('div');
    root.className = 'bowling-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '保龄球');

    const canvas = document.createElement('canvas');
    canvas.className = 'bowling-canvas';
    canvas.setAttribute('aria-label', '保龄球球道');
    root.appendChild(canvas);

    const statusEl = document.createElement('div');
    statusEl.className = 'bowling-sr';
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
    this.updateAria();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.activePointerId = null;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.render();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.activePointerId = null;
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
    this.activePointerId = null;
    this.particles = [];
    this.floaters = [];
    this.pins = [];
    this.ball = null;
    this.rollResult = null;
    this.fallMap.clear();
  }

  private resetVisualPins(): void {
    this.pins = ALL_PIN_IDS.map((id) => ({ id, fall: 0, direction: 0 }));
  }

  private powerValue(): number {
    const t = (this.phaseTime % POWER_CYCLE_MS) / POWER_CYCLE_MS;
    const triangle = t < 0.5 ? t * 2 : 2 - t * 2;
    return 0.15 + triangle * 0.85;
  }

  private spinValue(): number {
    const t = (this.phaseTime % SPIN_CYCLE_MS) / SPIN_CYCLE_MS;
    const triangle = t < 0.5 ? t * 2 : 2 - t * 2;
    return -1 + triangle * 2;
  }

  private startGame(): void {
    if (this.destroyed || this.paused) return;
    this.engine = new BowlingEngine();
    this.engine.start();
    this.phase = 'aim';
    this.phaseTime = 0;
    this.aim = 0;
    this.lockedAim = 0;
    this.lockedPower = 0.8;
    this.lockedSpin = 0;
    this.ball = null;
    this.rollResult = null;
    this.fallMap.clear();
    this.maxFallDelay = 0;
    this.impactStarted = false;
    this.impactElapsed = 0;
    this.particles = [];
    this.floaters = [];
    this.flashMs = 0;
    this.newRecord = false;
    this.lastShotLabel = '';
    this.lastShotTone = 'none';
    this.resetVisualPins();
    sound.play('select');
    this.setBanner('第 1 局', 'info', 1300);
    this.updateAria();
    this.render();
  }

  private setBanner(text: string, tone: VisualState['bannerTone'], ms: number): void {
    this.bannerText = text;
    this.bannerTone = tone;
    this.bannerMs = ms;
    this.bannerMaxMs = ms;
  }

  private adjustAim(delta: number): void {
    if (this.phase !== 'aim') return;
    this.aim = clamp(this.aim + delta, -1, 1);
    this.playAimTick();
    this.render();
  }

  private playAimTick(): void {
    const now = performance.now();
    if (now - this.lastAimTickAt < AIM_TICK_MS) return;
    this.lastAimTickAt = now;
    sound.play('tick');
  }

  private lockAim(): void {
    if (this.phase !== 'aim') return;
    this.lockedAim = clamp(this.aim, -1, 1);
    this.aim = this.lockedAim;
    this.phase = 'power';
    this.phaseTime = 0;
    sound.play('select');
    this.updateAria('方向已锁定，点击或按空格锁定力度');
    this.render();
  }

  private lockPower(): void {
    if (this.phase !== 'power') return;
    this.lockedPower = this.powerValue();
    this.phase = 'spin';
    this.phaseTime = 0;
    sound.play('tick');
    this.updateAria('力度已锁定，选择弧线后点击或按空格投球');
    this.render();
  }

  private throwBall(): void {
    if (this.phase !== 'spin') return;
    this.lockedSpin = this.spinValue();
    const result = this.engine.roll({
      aim: this.lockedAim,
      power: this.lockedPower,
      spin: this.lockedSpin,
    });
    if (!result) return;
    this.rollResult = result;
    this.phase = 'rolling';
    this.phaseTime = 0;
    this.impactStarted = false;
    this.impactElapsed = 0;
    this.ballFlightDuration = lerp(1250, 810, this.lockedPower);
    this.ball = {
      throw: {
        aim: this.lockedAim,
        power: this.lockedPower,
        spin: this.lockedSpin,
      },
      progress: 0,
      opacity: 1,
    };
    this.fallMap.clear();
    this.maxFallDelay = 0;
    for (const fall of result.falls) {
      this.fallMap.set(fall.id, { delayMs: fall.delayMs, direction: fall.direction });
      this.maxFallDelay = Math.max(this.maxFallDelay, fall.delayMs);
    }
    sound.play('move');
    this.updateAria('球已投出');
    this.render();
  }

  private primaryAction(): void {
    switch (this.phase) {
      case 'idle':
      case 'finished':
        this.startGame();
        break;
      case 'aim':
        this.lockAim();
        break;
      case 'power':
        this.lockPower();
        break;
      case 'spin':
        this.throwBall();
        break;
      default:
        break;
    }
  }

  private updateRoll(dt: number): void {
    const result = this.rollResult;
    if (!result) return;
    if (!this.impactStarted) {
      const progress = clamp(this.phaseTime / this.ballFlightDuration, 0, 1);
      if (this.ball) this.ball.progress = progress;
      if (progress >= 1) this.beginImpact(result);
      return;
    }

    this.impactElapsed += dt;
    if (this.ball) {
      this.ball.progress = 1;
      this.ball.opacity = Math.max(0, 1 - this.impactElapsed / IMPACT_FADE_MS);
    }
    for (const pin of this.pins) {
      const fall = this.fallMap.get(pin.id);
      if (!fall) continue;
      pin.fall = clamp((this.impactElapsed - fall.delayMs) / FALL_MS, 0, 1);
      pin.direction = fall.direction;
    }

    const settleAfter = this.maxFallDelay + FALL_MS + SETTLE_EXTRA_MS;
    if (this.impactElapsed >= settleAfter) this.settleRoll(result);
  }

  private beginImpact(result: RollResult): void {
    this.impactStarted = true;
    this.impactElapsed = 0;
    this.phase = 'settling';
    if (this.ball) {
      this.ball.progress = 1;
      this.ball.opacity = 1;
    }

    this.setShotFeedback(result);
    this.spawnImpactEffects(result);
    this.updateAria(
      result.count === 0
        ? '这一球没有击倒球瓶'
        : `击倒 ${result.count} 瓶${result.isStrike ? '，全中' : result.isSpare ? '，补中' : ''}`,
    );
  }

  private setShotFeedback(result: RollResult): void {
    if (result.isStrike) {
      this.lastShotLabel = '全中';
      this.lastShotTone = 'strike';
      this.setBanner('STRIKE!', 'strike', BANNER_MS + 200);
      this.flashMs = this.reducedMotion ? FLASH_MS * 0.4 : FLASH_MS;
      sound.play('powerup');
    } else if (result.isSpare) {
      this.lastShotLabel = '补中';
      this.lastShotTone = 'spare';
      this.setBanner('SPARE!', 'spare', BANNER_MS);
      sound.play('match');
    } else if (result.count === 0) {
      this.lastShotLabel = '洗沟';
      this.lastShotTone = 'open';
      this.setBanner('洗沟…', 'info', 1100);
      sound.play('bounce');
    } else {
      this.lastShotLabel = `${result.count} 瓶`;
      this.lastShotTone = 'open';
      sound.play(result.count >= 7 ? 'score' : 'hit');
    }

    const screenX =
      this.layout.cx + (clamp(result.impactX, -1.78, 1.78) / 1.78) * this.layout.farHalf;
    const screenY = this.layout.deckY - this.layout.pinHeight * 0.8;
    const text = result.isStrike
      ? 'STRIKE!'
      : result.isSpare
        ? 'SPARE!'
        : result.count === 0
          ? '洗沟'
          : `${result.count} 瓶`;
    const color = result.isStrike
      ? '#fbbf24'
      : result.isSpare
        ? '#5eead4'
        : result.count === 0
          ? '#fb7185'
          : '#f7f0de';
    this.floaters.push({
      x: clamp(screenX, 40, this.layout.w - 40),
      y: screenY,
      text,
      color,
      life: 1000,
      maxLife: 1000,
      big: result.count >= 7,
    });
    if (this.floaters.length > MAX_FLOATERS) {
      this.floaters.splice(0, this.floaters.length - MAX_FLOATERS);
    }
  }

  private spawnImpactEffects(result: RollResult): void {
    const count = this.reducedMotion ? 6 : Math.min(44, 8 + result.count * 3);
    const palette = result.isStrike
      ? ['#fbbf24', '#f7f0de', '#fb7185', '#5eead4']
      : ['#f7f0de', '#cdbd9a', '#fb7185', '#5eead4'];
    const centerX = this.layout.cx;
    const centerY = this.layout.deckY - this.layout.pinHeight * 0.35;
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.07 + Math.random() * 0.22;
      const life = 320 + Math.random() * 460;
      this.particles.push({
        x: centerX + (Math.random() - 0.5) * this.layout.farHalf * 1.5,
        y: centerY + (Math.random() - 0.5) * this.layout.pinHeight,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.08,
        life,
        maxLife: life,
        size: 1.4 + Math.random() * 2.4,
        color: palette[index % palette.length]!,
      });
    }
    this.trimParticles();
  }

  private celebrate(): void {
    const count = this.reducedMotion ? 10 : 46;
    const centerX = this.layout.cx;
    const centerY = this.layout.deckY - this.layout.pinHeight * 0.4;
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.08 + Math.random() * 0.3;
      const life = 600 + Math.random() * 700;
      this.particles.push({
        x: centerX,
        y: centerY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.1,
        life,
        maxLife: life,
        size: 1.6 + Math.random() * 2.6,
        color: index % 3 === 0 ? '#fbbf24' : index % 3 === 1 ? '#5eead4' : '#fb7185',
      });
    }
    this.trimParticles();
  }

  private trimParticles(): void {
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private settleRoll(result: RollResult): void {
    this.ball = null;
    this.rollResult = null;
    this.fallMap.clear();
    this.maxFallDelay = 0;
    this.impactStarted = false;
    this.impactElapsed = 0;
    this.pins = this.engine.standingPins.map((id) => ({ id, fall: 0, direction: 0 }));

    if (this.engine.engineStatus === 'finished') {
      this.finishGame();
      return;
    }

    this.phase = 'aim';
    this.phaseTime = 0;
    this.aim = this.lockedAim;
    if (result.frameComplete) {
      sound.play('click');
      this.setBanner(
        result.frameAfter >= 10 ? '第 10 局 · 最后冲刺' : `第 ${result.frameAfter} 局`,
        'info',
        1250,
      );
    } else if (result.newRack) {
      this.setBanner('奖励球 · 新球架', 'info', 1150);
    }
    this.updateAria();
    this.render();
  }

  private finishGame(): void {
    this.phase = 'finished';
    this.phaseTime = 0;
    this.ball = null;
    const summary = this.engine.summary;
    const recordBefore = this.best;
    this.newRecord = summary.totalScore > recordBefore;
    if (summary.totalScore > this.best) {
      this.best = summary.totalScore;
      store.set(BEST_KEY, this.best);
    }
    this.stats = recordGame(this.stats, summary);
    store.set(STATS_KEY, this.stats);
    this.setBanner('', 'info', 0);
    this.flashMs = this.reducedMotion ? 0 : FLASH_MS;
    this.celebrate();
    sound.play(summary.totalScore >= GOOD_SCORE || this.newRecord ? 'win' : 'lose');
    this.updateAria(
      `比赛结束，总分 ${summary.totalScore}${this.newRecord ? '，新纪录' : ''}，全中 ${summary.strikes} 次，补中 ${summary.spares} 次`,
    );
    this.render();
  }

  private updateEffects(dt: number): void {
    this.flashMs = Math.max(0, this.flashMs - dt);
    this.bannerMs = Math.max(0, this.bannerMs - dt);
    if (this.particles.length > 0) {
      const drag = Math.exp(-dt / 700);
      const next: Particle[] = [];
      for (const particle of this.particles) {
        particle.life -= dt;
        if (particle.life <= 0) continue;
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.vy += 0.0005 * dt;
        particle.vx *= drag;
        particle.vy *= drag;
        next.push(particle);
      }
      this.particles = next;
    }
    if (this.floaters.length > 0) {
      this.floaters = this.floaters.filter((floater) => {
        floater.life -= dt;
        return floater.life > 0;
      });
    }
  }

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
    this.phaseTime += dt;
    if (this.phase === 'rolling' || this.phase === 'settling') {
      this.updateRoll(dt);
    }
    this.updateEffects(dt);
  }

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
    const state: VisualState = {
      phase: this.phase,
      engine: this.engine,
      aim: this.aim,
      power: this.phase === 'power' ? this.powerValue() : this.lockedPower,
      spin: this.phase === 'spin' ? this.spinValue() : this.lockedSpin,
      lockedPower: this.lockedPower,
      lockedSpin: this.lockedSpin,
      timeMs: this.timeMs,
      phaseTimeMs: this.phaseTime,
      pins: this.pins,
      ball: this.ball,
      particles: this.particles,
      floaters: this.floaters,
      bannerText: this.bannerText,
      bannerMs: this.bannerMs,
      bannerMaxMs: this.bannerMaxMs || BANNER_MS,
      bannerTone: this.bannerTone,
      flash: this.flashMs / FLASH_MS,
      best: this.best,
      newRecord: this.newRecord,
      lastShotLabel: this.lastShotLabel,
      lastShotTone: this.lastShotTone,
      reducedMotion: this.reducedMotion,
      stats: this.stats,
    };
    drawScene(ctx, this.layout, state);
  }

  private updateAria(detail?: string): void {
    const element = this.statusEl;
    if (!element) return;
    let text: string;
    if (this.phase === 'idle') {
      text = `保龄球，标准十局制，历史最佳 ${this.best} 分，点击开始`;
    } else if (this.phase === 'finished') {
      text = `比赛结束，总分 ${this.engine.summary.totalScore}，历史最佳 ${this.best}`;
    } else if (detail) {
      text = detail;
    } else {
      text = `第 ${this.engine.frame} 局，第 ${this.engine.ball + 1} 球，总分 ${this.engine.totalScore}`;
    }
    if (element.textContent !== text) element.textContent = text;
  }

  private updateAimFromPointer(event: PointerEvent): void {
    const canvas = this.canvas;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const next = pointerToAim(this.layout, rect, event.clientX);
    if (Math.abs(next - this.aim) > 0.005) {
      this.aim = next;
      this.playAimTick();
    }
  }

  private pointerPosition(event: PointerEvent): { x: number; y: number } | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    if (isTypingTarget(event.target)) return;
    const key = event.key.toLowerCase();
    const primary = key === ' ' || key === 'spacebar' || key === 'enter';
    const left = key === 'arrowleft' || key === 'a';
    const right = key === 'arrowright' || key === 'd';

    if (primary) {
      event.preventDefault();
      if (!event.repeat) this.primaryAction();
      return;
    }
    if (left || right) {
      if (this.phase === 'aim') {
        event.preventDefault();
        this.adjustAim(left ? -AIM_STEP : AIM_STEP);
      }
    }
  };

  private onWindowBlur = (): void => {
    this.activePointerId = null;
  };

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    if (this.phase === 'idle') {
      this.startGame();
      this.updateAimFromPointer(event);
      this.render();
      return;
    }
    if (this.phase === 'finished') {
      const point = this.pointerPosition(event);
      if (point && isPointInRect(this.layout.againRect, point.x, point.y)) {
        this.startGame();
      }
      return;
    }
    if (this.phase === 'aim') {
      this.activePointerId = event.pointerId;
      this.updateAimFromPointer(event);
      try {
        this.canvas?.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is a nicety; ignore unsupported environments.
      }
      this.render();
      return;
    }
    if (this.phase === 'power') {
      this.lockPower();
      return;
    }
    if (this.phase === 'spin') {
      this.throwBall();
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.phase !== 'aim') return;
    if (event.pointerType === 'mouse' || this.activePointerId === event.pointerId) {
      this.updateAimFromPointer(event);
      this.render();
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.activePointerId === null || event.pointerId !== this.activePointerId) return;
    const canvas = this.canvas;
    if (canvas && canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    this.activePointerId = null;
    if (this.phase === 'aim') {
      this.updateAimFromPointer(event);
      this.lockAim();
    }
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.activePointerId !== event.pointerId) return;
    const canvas = this.canvas;
    if (canvas && canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    this.activePointerId = null;
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    this.render();
  };
}
