import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  BREAK_SPOT,
  CUE_BALL_ID,
  PoolEngine,
  RACK_APEX,
  type PoolEvent,
} from './engine';
import {
  computeLayout,
  drawScene,
  screenToLogical,
  type Particle,
  type PoolFloater,
  type PoolLayout,
  type PoolVisualState,
} from './renderer';
import {
  DEFAULT_STATS,
  isNewBest,
  recordGame,
  sanitizeBest,
  sanitizeStats,
  type PoolStats,
} from './stats';
import './styles.css';

const store = storage.game('pool');
const BEST_KEY = 'best';
const STATS_KEY = 'stats';

const MAX_FRAME_MS = 50;
const CHARGE_MS = 1000;
const MIN_CHARGE_POWER = 0.08;
const AIM_STEP = 0.022;
const AIM_STEP_COARSE = 0.09;
const AIM_TICK_MS = 90;
const MAX_PARTICLES = 130;
const MAX_FLOATERS = 10;

type ChargeSource = 'pointer' | 'key';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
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

/** Canvas 2D nine-ball clear-the-table challenge with drag aim and hold-to-charge power. */
export class PoolGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new PoolEngine({ random: () => Math.random() });
  private layout: PoolLayout = computeLayout(320, 480, 1);

  private aimAngle = 0;
  private charging = false;
  private chargeSource: ChargeSource | null = null;
  private chargeMs = 0;
  private power = 0;
  private powerFullNotified = false;

  private best = 0;
  private stats: PoolStats = { ...DEFAULT_STATS };
  private newRecord = false;
  private finishHandled = false;

  private particles: Particle[] = [];
  private floaters: PoolFloater[] = [];
  private bannerText = '';
  private bannerLife = 0;
  private bannerMaxLife = 0;
  private bannerTone: PoolVisualState['bannerTone'] = 'info';
  private timeMs = 0;

  private resizeObserver: ResizeObserver | null = null;
  private mediaQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private activePointerId: number | null = null;
  private lastAimTickAt = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.best = sanitizeBest(store.get<unknown>(BEST_KEY, 0));
    this.stats = sanitizeStats(store.get<unknown>(STATS_KEY, null));
    this.engine = new PoolEngine({ random: () => Math.random() });
    this.aimAngle = 0;
    this.charging = false;
    this.chargeSource = null;
    this.chargeMs = 0;
    this.power = 0;
    this.powerFullNotified = false;
    this.newRecord = false;
    this.finishHandled = false;
    this.particles = [];
    this.floaters = [];
    this.bannerText = '';
    this.bannerLife = 0;
    this.bannerMaxLife = 0;
    this.bannerTone = 'info';
    this.timeMs = 0;
    this.activePointerId = null;
    this.lastAimTickAt = 0;

    const root = document.createElement('div');
    root.className = 'pool-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '台球挑战');

    const canvas = document.createElement('canvas');
    canvas.className = 'pool-canvas';
    canvas.setAttribute('aria-label', '台球桌');
    root.appendChild(canvas);

    const statusEl = document.createElement('div');
    statusEl.className = 'pool-sr';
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
    window.addEventListener('keyup', this.onKeyUp);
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
      this.best > 0
        ? `台球挑战，点击或按空格开始，历史最佳 ${this.best} 杆`
        : '台球挑战，点击或按空格开始',
    );
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.cancelCharge();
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
    window.removeEventListener('keyup', this.onKeyUp);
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
    this.particles = [];
    this.floaters = [];
    this.activePointerId = null;
    this.charging = false;
    this.chargeSource = null;
  }

  private startGame(): void {
    this.engine.start();
    this.aimAngle = 0;
    this.charging = false;
    this.chargeSource = null;
    this.chargeMs = 0;
    this.power = 0;
    this.powerFullNotified = false;
    this.newRecord = false;
    this.finishHandled = false;
    this.particles = [];
    this.floaters = [];
    this.activePointerId = null;
    this.setBanner('开球！', 'info', 1200);
    sound.play('click');
    this.updateAria(
      `新一局开始，9 颗目标球${this.best > 0 ? `，历史最佳 ${this.best} 杆` : ''}`,
    );
    this.render();
  }

  private beginCharge(source: ChargeSource): void {
    if (this.charging || this.engine.status !== 'aiming') return;
    this.charging = true;
    this.chargeSource = source;
    this.chargeMs = 0;
    this.power = MIN_CHARGE_POWER;
    this.powerFullNotified = false;
    sound.play('tick');
    this.render();
  }

  private cancelCharge(): void {
    this.charging = false;
    this.chargeSource = null;
    this.chargeMs = 0;
    this.power = 0;
    this.powerFullNotified = false;
  }

  private chargePower(): number {
    const ratio = clamp(this.chargeMs / CHARGE_MS, 0, 1);
    return MIN_CHARGE_POWER + (1 - MIN_CHARGE_POWER) * ratio;
  }

  private releaseShot(): void {
    if (!this.charging) return;
    const power = clamp(this.chargePower(), MIN_CHARGE_POWER, 1);
    this.charging = false;
    this.chargeSource = null;
    this.chargeMs = 0;
    this.power = 0;
    if (!this.engine.shoot(this.aimAngle, power)) return;
    sound.play(power >= 0.72 ? 'wave' : 'select');
    this.spawnShotParticles();
    this.updateAria(
      `已击球，力度 ${Math.round(power * 100)}%，剩余 ${this.engine.remaining} 颗目标球`,
    );
    this.render();
  }

  private adjustAim(delta: number): void {
    if (this.engine.status !== 'aiming') return;
    this.aimAngle = normalizeAngle(this.aimAngle + delta);
    this.playAimTick();
    this.render();
  }

  private aimFromPointer(event: PointerEvent): void {
    const canvas = this.canvas;
    if (!canvas) return;
    if (this.engine.status !== 'aiming') return;
    const cue = this.engine.cueBall;
    if (!cue || cue.pocketed) return;
    const rect = canvas.getBoundingClientRect();
    const logical = screenToLogical(this.layout, event.clientX - rect.left, event.clientY - rect.top);
    const dx = logical.x - cue.x;
    const dy = logical.y - cue.y;
    if (Math.hypot(dx, dy) < 12) return;
    const next = Math.atan2(dy, dx);
    if (Math.abs(normalizeAngle(next - this.aimAngle)) < 0.003) return;
    this.aimAngle = next;
    this.playAimTick();
    this.render();
  }

  private playAimTick(): void {
    const now = performance.now();
    if (now - this.lastAimTickAt < AIM_TICK_MS) return;
    this.lastAimTickAt = now;
    sound.play('tick');
  }

  private handleEvents(events: PoolEvent[]): void {
    let sawPocket = false;
    let sawFoul = false;
    for (const event of events) {
      switch (event.type) {
        case 'cushion':
          if (event.speed >= 45) sound.play('bounce');
          if (event.speed >= 90) this.spawnSparks(event.x, event.y, 2, '#f8fafc');
          break;
        case 'ball':
          if (event.speed >= 130) sound.play('hit');
          else if (event.speed >= 45) sound.play('bounce');
          this.spawnSparks(event.x, event.y, event.speed >= 120 ? 4 : 2, '#f8fafc');
          break;
        case 'pocket': {
          if (event.ballId === CUE_BALL_ID) {
            this.spawnSparks(event.x, event.y, 6, '#fb7185');
            break;
          }
          sawPocket = true;
          sound.play('match');
          this.spawnPocketBurst(event.x, event.y);
          this.addFloater(event.x, event.y, `${event.ballId} 号`, '#fbbf24');
          break;
        }
        case 'foul': {
          sawFoul = true;
          sound.play('error');
          this.setBanner('白球落袋 · 罚 1 杆', 'foul', 1700);
          this.addFloater(BREAK_SPOT.x, BREAK_SPOT.y, '罚 1 杆', '#fb7185');
          const cue = this.engine.cueBall;
          if (cue) {
            this.aimAngle = normalizeAngle(Math.atan2(RACK_APEX.y - cue.y, RACK_APEX.x - cue.x));
          }
          this.updateAria(`白球落袋，罚一杆，当前 ${this.engine.strokes} 杆`);
          break;
        }
        case 'clear':
          break;
        default:
          break;
      }
    }
    if (sawPocket && !sawFoul && this.engine.status !== 'finished') {
      this.updateAria(`进球，剩余 ${this.engine.remaining} 颗目标球，当前 ${this.engine.strokes} 杆`);
    }
  }

  private finishGame(): void {
    this.finishHandled = true;
    this.charging = false;
    this.chargeSource = null;
    this.power = 0;
    const strokes = this.engine.strokes;
    this.newRecord = isNewBest(this.best, strokes);
    if (this.newRecord) {
      this.best = strokes;
      store.set(BEST_KEY, this.best);
    }
    this.stats = recordGame(this.stats, this.engine.fouls);
    store.set(STATS_KEY, this.stats);
    this.celebrate();
    this.setBanner('清台成功！', 'clear', 1800);
    sound.play('win');
    this.updateAria(
      `清台成功，共 ${strokes} 杆，犯规 ${this.engine.fouls} 次，最佳 ${this.best} 杆`,
    );
    this.render();
  }

  private setBanner(text: string, tone: PoolVisualState['bannerTone'], ms: number): void {
    this.bannerText = text;
    this.bannerTone = tone;
    this.bannerLife = ms;
    this.bannerMaxLife = ms;
  }

  private addFloater(x: number, y: number, text: string, color: string): void {
    this.floaters.push({ x, y, text, color, life: 950, maxLife: 950 });
    if (this.floaters.length > MAX_FLOATERS) {
      this.floaters.splice(0, this.floaters.length - MAX_FLOATERS);
    }
  }

  private spawnSparks(x: number, y: number, count: number, color: string): void {
    const total = this.reducedMotion ? Math.min(1, count) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.02 + Math.random() * 0.05;
      const life = 160 + Math.random() * 180;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life,
        maxLife: life,
        size: 0.9 + Math.random() * 1.2,
        color,
      });
    }
    this.trimParticles();
  }

  private spawnShotParticles(): void {
    const cue = this.engine.cueBall;
    if (!cue) return;
    this.spawnSparks(cue.x, cue.y, this.reducedMotion ? 2 : 7, '#5eead4');
  }

  private spawnPocketBurst(x: number, y: number): void {
    const count = this.reducedMotion ? 5 : 18;
    const palette = ['#fbbf24', '#5eead4', '#f8fafc'];
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.03 + Math.random() * 0.11;
      const life = 280 + Math.random() * 380;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.03,
        life,
        maxLife: life,
        size: 1.1 + Math.random() * 2,
        color: palette[index % palette.length]!,
      });
    }
    this.trimParticles();
  }

  private celebrate(): void {
    const count = this.reducedMotion ? 8 : 44;
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.05 + Math.random() * 0.2;
      const life = 500 + Math.random() * 700;
      this.particles.push({
        x: RACK_APEX.x,
        y: RACK_APEX.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.04,
        life,
        maxLife: life,
        size: 1.2 + Math.random() * 2.4,
        color: index % 3 === 0 ? '#fbbf24' : index % 3 === 1 ? '#5eead4' : '#f8fafc',
      });
    }
    this.trimParticles();
  }

  private trimParticles(): void {
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private updateEffects(dt: number): void {
    this.bannerLife = Math.max(0, this.bannerLife - dt);
    if (this.particles.length > 0) {
      const drag = Math.exp(-dt / 600);
      this.particles = this.particles.filter((particle) => {
        particle.life -= dt;
        if (particle.life <= 0) return false;
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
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
    if (this.charging) {
      this.chargeMs = Math.min(CHARGE_MS, this.chargeMs + dt);
      this.power = this.chargePower();
      if (!this.powerFullNotified && this.power >= 0.995) {
        this.powerFullNotified = true;
        sound.play('move');
      }
    }
    if (this.engine.status === 'shooting') {
      const events = this.engine.advance(dt / 1000);
      if (events.length > 0) this.handleEvents(events);
    }
    if (this.engine.status === 'finished' && !this.finishHandled) this.finishGame();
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
    const state: PoolVisualState = {
      status: this.engine.status,
      balls: this.engine.balls,
      aimAngle: this.aimAngle,
      power: this.charging ? this.power : 0,
      charging: this.charging,
      strokes: this.engine.strokes,
      remaining: this.engine.status === 'idle' ? 9 : this.engine.remaining,
      targetId: this.engine.status === 'idle' ? 1 : this.engine.nextTargetId,
      best: this.best,
      fouls: this.engine.fouls,
      newRecord: this.newRecord,
      timeMs: this.timeMs,
      particles: this.particles,
      floaters: this.floaters,
      bannerText: this.bannerText,
      bannerLife: this.bannerLife,
      bannerMaxLife: this.bannerMaxLife,
      bannerTone: this.bannerTone,
      reducedMotion: this.reducedMotion,
    };
    drawScene(ctx, this.layout, state);
  }

  private updateAria(message: string): void {
    if (this.statusEl) this.statusEl.textContent = message;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    if (isTypingTarget(event.target)) return;
    const key = event.key.toLowerCase();
    if (key === ' ' || key === 'spacebar' || key === 'enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (this.engine.status === 'idle' || this.engine.status === 'finished') {
        this.startGame();
        return;
      }
      if (this.engine.status === 'aiming') this.beginCharge('key');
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
      this.adjustAim(-AIM_STEP_COARSE);
    } else if (key === 'arrowdown' || key === 's') {
      event.preventDefault();
      this.adjustAim(AIM_STEP_COARSE);
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (this.destroyed) return;
    const key = event.key.toLowerCase();
    if (key !== ' ' && key !== 'spacebar' && key !== 'enter') return;
    if (this.charging && this.chargeSource === 'key') this.releaseShot();
  };

  private onWindowBlur = (): void => {
    if (this.charging) this.cancelCharge();
    this.activePointerId = null;
    this.render();
  };

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      this.startGame();
      return;
    }
    if (this.engine.status !== 'aiming') return;
    this.activePointerId = event.pointerId;
    const canvas = this.canvas;
    if (canvas) {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture failures (synthetic events / unsupported pointers).
      }
    }
    this.aimFromPointer(event);
    this.beginCharge('pointer');
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.engine.status !== 'aiming') return;
    if (event.pointerType === 'mouse' || this.activePointerId === event.pointerId) {
      this.aimFromPointer(event);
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
    if (this.charging && this.chargeSource === 'pointer') this.releaseShot();
    this.render();
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.activePointerId !== event.pointerId) return;
    const canvas = this.canvas;
    if (canvas && canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
    this.activePointerId = null;
    if (this.chargeSource === 'pointer') this.cancelCharge();
    this.render();
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    this.render();
  };
}
