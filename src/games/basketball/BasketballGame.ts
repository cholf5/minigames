import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { BasketballEngine, predictTrajectory, type BasketballEvent, type Vec2 } from './engine';
import {
  computeLayout,
  drawScene,
  pointInRect,
  type AimVisual,
  type BasketballLayout,
  type BannerVisual,
  type FinishedSummary,
  type Floater,
  type Particle,
  type VisualState,
} from './renderer';
import {
  DEFAULT_STATS,
  recordGame,
  sanitizeBest,
  sanitizeStats,
  type BasketballStats,
} from './stats';
import './styles.css';

const store = storage.game('basketball');
const BEST_KEY = 'best';
const STATS_KEY = 'stats';

const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 150;
const MAX_FLOATERS = 7;
const MAX_TRAIL = 20;
const GOOD_SCORE = 15;
const SPOT_LABELS: readonly string[] = ['近点', '中点', '远点'];
const BANNER_MS = 1300;
const FLOATER_MS = 1100;
const KEYBOARD_ANGLE_MIN = 18;
const KEYBOARD_ANGLE_MAX = 85;
const KEYBOARD_POWER_MIN = 0.16;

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

/** Canvas 2D street basketball with drag/slide aiming and a 60-second round. */
export class BasketballGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private statusEl: HTMLDivElement | null = null;

  private layout: BasketballLayout;
  private engine: BasketballEngine;
  private best = 0;
  private stats: BasketballStats = { ...DEFAULT_STATS };
  private finished: FinishedSummary | null = null;

  private aim: AimVisual | null = null;
  private keyboardAngle = 62;
  private keyboardPower = 0.68;

  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private banner: BannerVisual | null = null;
  private flash = 0;
  private netKick = 0;
  private timeMs = 0;
  private ballSpin = 0;
  private trail: Vec2[] = [];

  private resizeObserver: ResizeObserver | null = null;
  private mediaQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private activePointerId: number | null = null;
  private blockPointerId: number | null = null;

  constructor() {
    this.layout = computeLayout(360, 560, 1);
    this.engine = new BasketballEngine(this.layout.court);
  }

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.best = sanitizeBest(store.get<unknown>(BEST_KEY, 0));
    this.stats = sanitizeStats(store.get<unknown>(STATS_KEY, null));
    this.finished = null;
    this.resetRoundVisuals();
    this.timeMs = 0;

    const root = document.createElement('div');
    root.className = 'basketball-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '投篮挑战');

    const canvas = document.createElement('canvas');
    canvas.className = 'basketball-canvas';
    canvas.setAttribute('aria-label', '投篮挑战球场');
    root.appendChild(canvas);

    const statusEl = document.createElement('div');
    statusEl.className = 'basketball-sr';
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
    this.engine = new BasketballEngine(this.layout.court);
    this.setStatus(`投篮挑战，60 秒限时，历史最高 ${this.best} 分，点击开始比赛`);
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.engine.pause();
    this.activePointerId = null;
    if (this.aim?.source === 'pointer') this.aim = null;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.render();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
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
    this.blockPointerId = null;
    this.particles = [];
    this.floaters = [];
    this.trail = [];
    this.banner = null;
    this.aim = null;
    this.finished = null;
  }

  /* --------------------------------------------------------------- lifecycle */

  private startGame(): void {
    if (this.destroyed || this.paused) return;
    this.engine.start();
    this.resetRoundVisuals();
    this.setBanner('开球！', 'info', 800);
    const spot = this.engine.currentSpot;
    this.setStatus(`比赛开始，${SPOT_LABELS[spot.index] ?? '中点'}投篮点`);
    sound.play('click');
    this.render();
  }

  private resetRoundVisuals(): void {
    this.particles = [];
    this.floaters = [];
    this.banner = null;
    this.flash = 0;
    this.netKick = 0;
    this.ballSpin = 0;
    this.trail = [];
    this.aim = null;
    this.activePointerId = null;
    this.finished = null;
    this.keyboardAngle = 62;
    this.keyboardPower = 0.68;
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
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.engine.setCourt(this.layout.court);
    if (this.aim?.source === 'pointer') this.aim = null;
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
    this.engine.update(dt);
    this.handleEvents();
    this.updateEffects(dt);
  }

  /* ------------------------------------------------------------------ events */

  private handleEvents(): void {
    for (const event of this.engine.drainEvents()) this.handleEvent(event);
  }

  private handleEvent(event: BasketballEvent): void {
    switch (event.type) {
      case 'launch':
        sound.play('shoot');
        this.aim = null;
        this.trail = [];
        this.ballSpin = 0;
        this.setStatus('球已出手');
        break;
      case 'rim':
        sound.play('bounce');
        this.spawnSparks(event.x, event.y, '#fbbf24', 7);
        break;
      case 'board':
        sound.play('hit');
        this.spawnSparks(event.x, event.y, '#5eead4', 8);
        break;
      case 'floor':
        this.spawnDust(event.x, event.y);
        break;
      case 'basket':
        this.onBasket(event);
        break;
      case 'miss':
        sound.play('tick');
        this.setStatus('未命中');
        break;
      case 'reset': {
        this.aim = null;
        this.trail = [];
        this.ballSpin = 0;
        const spot = this.engine.currentSpot;
        this.setStatus(`下一球：${SPOT_LABELS[spot.index] ?? '中点'}投篮点`);
        break;
      }
      case 'finish':
        this.onFinish(event);
        break;
      default:
        break;
    }
  }

  private onBasket(event: Extract<BasketballEvent, { type: 'basket' }>): void {
    this.netKick = 1;
    this.flash = this.reducedMotion ? 0.35 : 1;
    sound.play(event.swish ? 'powerup' : 'score');
    if (event.combo >= 3) sound.play('tick');

    const color = event.swish ? '#5eead4' : event.three ? '#fbbf24' : '#f2f7ff';
    this.spawnSparks(event.x, event.y, color, event.swish ? 32 : 22);

    const label = event.swish ? 'SWISH!' : event.three ? '三分命中!' : '命中!';
    this.setBanner(label, event.swish ? 'swish' : 'good', BANNER_MS);
    this.addFloater(event.x, event.y - 6, `+${event.points}`, color, true);
    if (event.combo >= 2) {
      this.addFloater(event.x, event.y - 38, `连击 ×${event.combo}`, '#5eead4', false);
    }
    this.setStatus(
      `命中 ${event.three ? '三分' : '两分'}，加 ${event.points} 分，连击 ${event.combo}`,
    );
  }

  private onFinish(event: Extract<BasketballEvent, { type: 'finish' }>): void {
    const previousBest = this.best;
    const newRecord = event.score > previousBest;
    if (event.score > this.best) {
      this.best = event.score;
      store.set(BEST_KEY, this.best);
    }
    this.stats = recordGame(this.stats, {
      score: event.score,
      made: event.made,
      taken: event.taken,
      bestCombo: event.bestCombo,
    });
    store.set(STATS_KEY, this.stats);
    this.finished = {
      score: event.score,
      made: event.made,
      taken: event.taken,
      bestCombo: event.bestCombo,
      best: this.best,
      newRecord,
    };
    this.banner = null;
    this.aim = null;
    this.trail = [];
    this.particles = [];

    const goodRun = event.score >= GOOD_SCORE || newRecord;
    if (goodRun) {
      this.spawnCelebration();
      sound.play('win');
    } else {
      sound.play('lose');
    }
    this.flash = this.reducedMotion ? 0 : 0.7;
    this.setStatus(
      `比赛结束，得分 ${event.score}，命中 ${event.made} / ${event.taken}，最佳连击 ${event.bestCombo}${newRecord ? '，新纪录' : ''}`,
    );
  }

  /* ----------------------------------------------------------------- effects */

  private spawnSparks(x: number, y: number, color: string, count: number): void {
    const total = this.reducedMotion ? Math.max(2, Math.round(count / 3)) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 70 + Math.random() * 190;
      const life = 280 + Math.random() * 480;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 30,
        life,
        maxLife: life,
        size: 1.4 + Math.random() * 2.4,
        color,
        gravity: 520,
      });
    }
    this.trimParticles();
  }

  private spawnDust(x: number, y: number): void {
    if (this.reducedMotion) return;
    for (let index = 0; index < 6; index += 1) {
      const life = 260 + Math.random() * 280;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 18,
        y,
        vx: (Math.random() - 0.5) * 90,
        vy: -30 - Math.random() * 60,
        life,
        maxLife: life,
        size: 1.2 + Math.random() * 1.6,
        color: 'rgba(196, 220, 235, 0.6)',
        gravity: 120,
      });
    }
    this.trimParticles();
  }

  private spawnCelebration(): void {
    const total = this.reducedMotion ? 8 : 42;
    const palette = ['#fbbf24', '#5eead4', '#fb7185', '#f2f7ff'];
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 80 + Math.random() * 250;
      const life = 500 + Math.random() * 700;
      this.particles.push({
        x: this.layout.w / 2,
        y: this.layout.h * 0.32,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60,
        life,
        maxLife: life,
        size: 1.5 + Math.random() * 2.6,
        color: palette[index % palette.length] ?? '#fbbf24',
        gravity: 420,
      });
    }
    this.trimParticles();
  }

  private trimParticles(): void {
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private addFloater(x: number, y: number, text: string, color: string, big: boolean): void {
    this.floaters.push({
      x: clamp(x, 32, this.layout.w - 32),
      y: clamp(y, 90, this.layout.court.floorY - 20),
      text,
      color,
      life: FLOATER_MS,
      maxLife: FLOATER_MS,
      big,
    });
    if (this.floaters.length > MAX_FLOATERS) {
      this.floaters.splice(0, this.floaters.length - MAX_FLOATERS);
    }
  }

  private setBanner(text: string, tone: BannerVisual['tone'], ms: number): void {
    if (ms <= 0) {
      this.banner = null;
      return;
    }
    this.banner = { text, tone, life: ms, maxLife: ms };
  }

  private updateEffects(dt: number): void {
    this.flash = Math.max(0, this.flash - dt / 520);
    this.netKick = Math.max(0, this.netKick - dt / 900);
    if (this.banner) {
      this.banner.life -= dt;
      if (this.banner.life <= 0) this.banner = null;
    }

    if (this.particles.length > 0) {
      const seconds = dt / 1000;
      const next: Particle[] = [];
      for (const particle of this.particles) {
        particle.life -= dt;
        if (particle.life <= 0) continue;
        particle.x += particle.vx * seconds;
        particle.y += particle.vy * seconds;
        particle.vy += particle.gravity * seconds;
        particle.vx *= 0.992;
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

    if (this.engine.phase === 'shooting') {
      const velocity = this.engine.ballVelocity;
      const position = this.engine.ballPosition;
      const radius = Math.max(1, this.layout.court.ballRadius);
      const speed = Math.hypot(velocity.x, velocity.y);
      this.ballSpin += ((speed * (dt / 1000)) / radius) * 0.75 * (velocity.x >= 0 ? 1 : -1);
      this.trail.push(position);
      if (this.trail.length > MAX_TRAIL) {
        this.trail.splice(0, this.trail.length - MAX_TRAIL);
      }
    } else if (this.trail.length > 0 && this.engine.phase !== 'finished') {
      this.trail = [];
    }
  }

  /* ------------------------------------------------------------------ render */

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const aim = this.aim;
    const preview =
      aim && aim.valid && this.engine.phase === 'aiming'
        ? predictTrajectory(this.engine.court, this.engine.currentSpot, aim.velocity)
        : [];
    const state: VisualState = {
      phase: this.engine.phase,
      timeRemaining: this.engine.timeRemaining,
      roundSeconds: this.engine.roundSeconds,
      score: this.engine.score,
      combo: this.engine.combo,
      bestCombo: this.engine.bestCombo,
      made: this.engine.shotsMade,
      taken: this.engine.shotsTaken,
      best: this.best,
      ball: this.engine.ballPosition,
      ballSpin: this.ballSpin,
      spot: this.engine.currentSpot,
      aim,
      preview,
      trail: this.trail,
      particles: this.particles,
      floaters: this.floaters,
      banner: this.banner,
      flash: this.flash,
      netKick: this.netKick,
      timeMs: this.timeMs,
      reducedMotion: this.reducedMotion,
      finished: this.finished,
    };
    drawScene(ctx, this.layout, state);
  }

  private setStatus(text: string): void {
    const element = this.statusEl;
    if (!element) return;
    if (element.textContent !== text) element.textContent = text;
  }

  /* ------------------------------------------------------------------- input */

  private pointerPosition(event: PointerEvent): Vec2 | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private buildPointerAim(point: Vec2): AimVisual {
    const spot = this.engine.currentSpot;
    const dx = point.x - spot.x;
    const dy = point.y - spot.y;
    const distance = Math.hypot(dx, dy);
    const power = clamp(distance / this.layout.dragDistance, 0, 1);
    const speed =
      this.engine.court.minSpeed +
      (this.engine.court.maxSpeed - this.engine.court.minSpeed) * power;
    const nx = distance > 0.001 ? dx / distance : 0;
    const ny = distance > 0.001 ? dy / distance : -1;
    return {
      velocity: { x: nx * speed, y: ny * speed },
      power,
      valid: power >= 0.08 && dy < -8 && this.engine.phase === 'aiming',
      pointer: point,
      source: 'pointer',
    };
  }

  private buildKeyboardAim(): AimVisual {
    const radians = (this.keyboardAngle * Math.PI) / 180;
    const power = clamp(this.keyboardPower, 0, 1);
    const speed =
      this.engine.court.minSpeed +
      (this.engine.court.maxSpeed - this.engine.court.minSpeed) * power;
    return {
      velocity: { x: Math.cos(radians) * speed, y: -Math.sin(radians) * speed },
      power,
      valid: true,
      pointer: null,
      source: 'keyboard',
    };
  }

  private releaseCapture(pointerId: number): void {
    const canvas = this.canvas;
    if (canvas && canvas.hasPointerCapture(pointerId)) {
      try {
        canvas.releasePointerCapture(pointerId);
      } catch {
        // Pointer capture support is a nicety; ignore unsupported environments.
      }
    }
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const point = this.pointerPosition(event);
    if (!point) return;
    event.preventDefault();

    const phase = this.engine.phase;
    if (phase === 'idle') {
      if (pointInRect(this.layout.startRect, point.x, point.y)) {
        this.blockPointerId = event.pointerId;
        this.startGame();
      }
      return;
    }
    if (phase === 'finished') {
      if (pointInRect(this.layout.againRect, point.x, point.y)) {
        this.blockPointerId = event.pointerId;
        this.startGame();
      }
      return;
    }
    if (phase !== 'aiming') return;
    if (this.activePointerId !== null) return;

    this.activePointerId = event.pointerId;
    this.aim = this.buildPointerAim(point);
    try {
      this.canvas?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is optional.
    }
    sound.play('select');
    this.setStatus('瞄准中，拖向篮筐后松手投篮');
    this.render();
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.engine.phase !== 'aiming') return;
    if (this.activePointerId === null || event.pointerId !== this.activePointerId) return;
    const point = this.pointerPosition(event);
    if (!point) return;
    event.preventDefault();
    this.aim = this.buildPointerAim(point);
    this.render();
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.blockPointerId !== null && event.pointerId === this.blockPointerId) {
      this.releaseCapture(event.pointerId);
      this.blockPointerId = null;
      return;
    }
    if (this.activePointerId === null || event.pointerId !== this.activePointerId) return;
    const point = this.pointerPosition(event);
    this.releaseCapture(event.pointerId);
    this.activePointerId = null;
    if (this.engine.phase !== 'aiming') {
      this.aim = null;
      return;
    }
    if (point) this.aim = this.buildPointerAim(point);
    const aim = this.aim;
    if (aim && aim.valid && this.engine.shoot(aim.velocity)) {
      this.aim = null;
      this.trail = [];
      this.ballSpin = 0;
    } else {
      sound.play('tick');
      this.aim = null;
      this.setStatus('投篮取消，请朝篮筐拖动');
    }
    this.render();
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.blockPointerId === event.pointerId) this.blockPointerId = null;
    if (this.activePointerId !== event.pointerId) return;
    this.releaseCapture(event.pointerId);
    this.activePointerId = null;
    this.aim = null;
    this.render();
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onWindowBlur = (): void => {
    this.activePointerId = null;
    if (this.aim?.source === 'pointer') this.aim = null;
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    if (isTypingTarget(event.target)) return;
    const key = event.key.toLowerCase();
    const primary = key === ' ' || key === 'spacebar' || key === 'enter';
    const phase = this.engine.phase;

    if (phase === 'idle' || phase === 'finished') {
      if (primary) {
        event.preventDefault();
        if (!event.repeat) this.startGame();
      }
      return;
    }

    if (phase !== 'aiming') return;

    if (primary) {
      event.preventDefault();
      if (event.repeat) return;
      const aim = this.aim ?? this.buildKeyboardAim();
      if (aim.valid && this.engine.shoot(aim.velocity)) {
        this.aim = null;
        this.trail = [];
        this.ballSpin = 0;
      } else {
        sound.play('tick');
      }
      this.render();
      return;
    }

    const left = key === 'arrowleft' || key === 'a';
    const right = key === 'arrowright' || key === 'd';
    const up = key === 'arrowup' || key === 'w';
    const down = key === 'arrowdown' || key === 's';
    if (!left && !right && !up && !down) return;

    event.preventDefault();
    if (this.activePointerId !== null) {
      this.releaseCapture(this.activePointerId);
      this.activePointerId = null;
    }
    if (left)
      this.keyboardAngle = clamp(this.keyboardAngle - 2, KEYBOARD_ANGLE_MIN, KEYBOARD_ANGLE_MAX);
    if (right)
      this.keyboardAngle = clamp(this.keyboardAngle + 2, KEYBOARD_ANGLE_MIN, KEYBOARD_ANGLE_MAX);
    if (up) this.keyboardPower = clamp(this.keyboardPower + 0.04, KEYBOARD_POWER_MIN, 1);
    if (down) this.keyboardPower = clamp(this.keyboardPower - 0.04, KEYBOARD_POWER_MIN, 1);
    this.aim = this.buildKeyboardAim();
    this.render();
  };

  private onReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    this.render();
  };
}
