import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  AIM_LIMIT,
  CurlingEngine,
  HACK,
  HOUSE,
  SWEEP_FUEL_MS,
  isNewBest,
  predictThrow,
  sanitizeBest,
  type CurlingEvent,
  type Point,
} from './engine';
import {
  computeLayout,
  drawScene,
  isPointInRect,
  screenToLogical,
  type BannerTone,
  type CurlingLayout,
  type CurlingVisualState,
  type Floater,
  type Particle,
} from './renderer';
import './styles.css';

const store = storage.game('curling');
const BEST_KEY = 'best';

const MAX_FRAME_MS = 50;
const CHARGE_MS = 1000;
const MIN_POWER = 0.06;
const AIM_STEP = 0.022;
const AIM_TICK_MS = 90;
const SWEEP_TICK_MS = 240;
const TRAIL_INTERVAL_MS = 55;
const MAX_PARTICLES = 150;
const MAX_FLOATERS = 8;
const MAX_TRAIL = 14;

type ChargeSource = 'pointer' | 'key';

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

/** Canvas 2D curling: drag to aim, hold to charge, pick a curl, brush while it slides. */
export class CurlingGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new CurlingEngine();
  private layout: CurlingLayout = computeLayout(320, 480, 1);

  private aim = 0;
  private spin = 0;
  private charging = false;
  private chargeSource: ChargeSource | null = null;
  private chargeMs = 0;
  private power = 0;
  private powerFullNotified = false;

  private best = 0;
  private newRecord = false;
  private finishHandled = false;

  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private trail: Point[] = [];
  private bannerText = '';
  private bannerLife = 0;
  private bannerMaxLife = 0;
  private bannerTone: BannerTone = 'info';
  private timeMs = 0;

  private resizeObserver: ResizeObserver | null = null;
  private mediaQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private chargePointerId: number | null = null;
  private sweepPointerId: number | null = null;
  private keySweepHeld = false;
  private lastAimTickAt = 0;
  private lastSweepTickAt = 0;
  private lastTrailAt = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.best = sanitizeBest(store.get<unknown>(BEST_KEY, 0));
    this.engine = new CurlingEngine();
    this.aim = 0;
    this.spin = 0;
    this.charging = false;
    this.chargeSource = null;
    this.chargeMs = 0;
    this.power = 0;
    this.powerFullNotified = false;
    this.newRecord = false;
    this.finishHandled = false;
    this.particles = [];
    this.floaters = [];
    this.trail = [];
    this.bannerText = '';
    this.bannerLife = 0;
    this.bannerMaxLife = 0;
    this.bannerTone = 'info';
    this.timeMs = 0;
    this.chargePointerId = null;
    this.sweepPointerId = null;
    this.keySweepHeld = false;
    this.lastAimTickAt = 0;
    this.lastSweepTickAt = 0;
    this.lastTrailAt = 0;

    const root = document.createElement('div');
    root.className = 'curling-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '冰壶挑战');

    const canvas = document.createElement('canvas');
    canvas.className = 'curling-canvas';
    canvas.setAttribute('aria-label', '冰壶场地');
    root.appendChild(canvas);

    const statusEl = document.createElement('div');
    statusEl.className = 'curling-sr';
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
      this.best > 0 ? `冰壶挑战，点击开始，历史最佳 ${this.best} 分` : '冰壶挑战，点击开始',
    );
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.charging = false;
    this.chargeSource = null;
    this.chargePointerId = null;
    this.sweepPointerId = null;
    this.keySweepHeld = false;
    this.engine.setSweeping(false);
    this.engine.pause();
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
    this.chargePointerId = null;
    this.sweepPointerId = null;
    this.keySweepHeld = false;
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
    this.trail = [];
    this.charging = false;
    this.chargeSource = null;
    this.chargePointerId = null;
    this.sweepPointerId = null;
    this.keySweepHeld = false;
  }

  // -------------------------------------------------------------------------------------
  // Round flow
  // -------------------------------------------------------------------------------------

  private startGame(): void {
    if (this.paused) return;
    this.engine.start();
    this.aim = 0;
    this.charging = false;
    this.chargeSource = null;
    this.chargeMs = 0;
    this.power = 0;
    this.powerFullNotified = false;
    this.newRecord = false;
    this.finishHandled = false;
    this.particles = [];
    this.floaters = [];
    this.trail = [];
    this.chargePointerId = null;
    this.sweepPointerId = null;
    this.keySweepHeld = false;
    this.setBanner('比赛开始 · 8 壶', 'info', 1200);
    sound.play('click');
    this.updateAria(`新一局开始，共 8 壶${this.best > 0 ? `，历史最佳 ${this.best} 分` : ''}`);
    this.render();
  }

  private beginCharge(source: ChargeSource): void {
    if (this.charging || this.engine.status !== 'aiming') return;
    this.charging = true;
    this.chargeSource = source;
    this.chargeMs = 0;
    this.power = MIN_POWER;
    this.powerFullNotified = false;
    sound.play('click');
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
    return MIN_POWER + (1 - MIN_POWER) * ratio;
  }

  private releaseThrow(): void {
    if (!this.charging) return;
    const power = clamp(this.chargePower(), MIN_POWER, 1);
    this.charging = false;
    this.chargeSource = null;
    this.chargeMs = 0;
    this.power = 0;
    if (!this.engine.throwStone({ aim: this.aim, power, spin: this.spin })) return;
    sound.play('shoot');
    this.spawnSparks(HACK.x, HACK.y, this.reducedMotion ? 2 : 7, '#f4fbff');
    this.trail = [{ x: HACK.x, y: HACK.y }];
    this.lastTrailAt = 0;
    this.updateAria(`第 ${this.engine.stonesThrown} 壶已投出，力度 ${Math.round(power * 100)}%`);
    this.render();
  }

  private toggleSpin(value: number): void {
    if (this.engine.status !== 'aiming' || this.paused) return;
    this.spin = this.spin === value ? 0 : value;
    sound.play('select');
    this.render();
  }

  private adjustAim(delta: number): void {
    if (this.engine.status !== 'aiming' || this.paused) return;
    this.aim = clamp(this.aim + delta, -1, 1);
    this.playAimTick();
    this.render();
  }

  private handleEvents(events: CurlingEvent[]): void {
    let scored = false;
    for (const event of events) {
      switch (event.type) {
        case 'collision':
          if (event.speed >= 150) sound.play('hit');
          else if (event.speed >= 45) sound.play('bounce');
          this.spawnSparks(
            event.x,
            event.y,
            event.speed >= 120 ? 4 : 2,
            'rgba(240, 250, 255, 0.95)',
          );
          break;
        case 'out':
          sound.play('error');
          this.setBanner('出界', 'out', 1100);
          this.addFloater(clamp(event.x, 40, 860), clamp(event.y, 40, 1660), '出界', '#fb7185');
          this.updateAria('冰壶滑出了场地');
          break;
        case 'rest': {
          this.trail = [];
          this.lastTrailAt = 0;
          if (event.out) break;
          if (event.points > 0) {
            scored = true;
            sound.play('score');
            this.addFloater(
              event.x,
              event.y,
              `+${event.points}`,
              event.points >= 4 ? '#fbbf24' : '#5eead4',
            );
            this.spawnScoreBurst(event.x, event.y, event.points);
            this.setBanner(`入靶 +${event.points} 分 · 总分 ${event.total}`, 'score', 1400);
          } else {
            this.addFloater(event.x, event.y, '未入靶', 'rgba(230, 242, 255, 0.7)');
          }
          this.updateAria(
            event.points > 0
              ? `冰壶入靶，得到 ${event.points} 分，当前总分 ${event.total}`
              : `冰壶停在场内，未进环区，当前总分 ${event.total}`,
          );
          break;
        }
        case 'finish':
          break;
        default:
          break;
      }
    }
    if (scored && this.engine.status !== 'finished') {
      // Keep the score announcement concise when several events arrive together.
      this.updateAria(`本局得分 ${this.engine.total}，还剩 ${this.engine.remainingStones} 壶`);
    }
  }

  private finishGame(): void {
    this.finishHandled = true;
    this.charging = false;
    this.chargeSource = null;
    this.power = 0;
    this.trail = [];
    this.newRecord = isNewBest(this.best, this.engine.total);
    if (this.newRecord) {
      this.best = this.engine.total;
      store.set(BEST_KEY, this.best);
    }
    this.celebrate();
    this.setBanner(
      this.newRecord ? '新纪录！' : '本局结束',
      this.newRecord ? 'record' : 'info',
      1900,
    );
    sound.play(this.newRecord ? 'powerup' : 'win');
    this.updateAria(
      `本局结束，共 ${this.engine.total} 分${this.newRecord ? '，刷新了最佳成绩' : ''}，最佳 ${this.best} 分`,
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

    if (this.charging) {
      this.chargeMs = Math.min(CHARGE_MS, this.chargeMs + dt);
      this.power = this.chargePower();
      if (!this.powerFullNotified && this.power >= 0.995) {
        this.powerFullNotified = true;
        sound.play('move');
      }
    }

    if (this.engine.status === 'sliding' || this.engine.status === 'sweeping') {
      const events = this.engine.advance(dt / 1000);
      if (events.length > 0) this.handleEvents(events);
      this.updateSlideEffects(dt);
    }

    if (this.engine.status === 'finished' && !this.finishHandled) this.finishGame();
    this.updateEffects(dt);
  }

  private updateSlideEffects(dt: number): void {
    if (this.engine.status !== 'sliding' && this.engine.status !== 'sweeping') return;
    const last = this.engine.lastStone;
    if (!last || last.out) return;

    this.lastTrailAt += dt;
    if (this.lastTrailAt >= TRAIL_INTERVAL_MS) {
      this.lastTrailAt = 0;
      this.trail.push({ x: last.x, y: last.y });
      if (this.trail.length > MAX_TRAIL) this.trail.shift();
    }

    if (this.engine.sweeping) {
      const now = performance.now();
      if (now - this.lastSweepTickAt >= SWEEP_TICK_MS) {
        this.lastSweepTickAt = now;
        sound.play('tick');
      }
      const count = this.reducedMotion ? 1 : 2;
      for (let index = 0; index < count; index += 1) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 0.02 + Math.random() * 0.05;
        const life = 180 + Math.random() * 220;
        this.particles.push({
          x: last.x + Math.cos(angle) * 26,
          y: last.y + Math.sin(angle) * 26,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life,
          maxLife: life,
          size: 2.2 + Math.random() * 2.4,
          color: index % 2 === 0 ? 'rgba(255, 255, 255, 0.9)' : 'rgba(94, 234, 212, 0.8)',
        });
      }
      this.trimParticles();
    }
  }

  private updateEffects(dt: number): void {
    this.bannerLife = Math.max(0, this.bannerLife - dt);
    if (this.particles.length > 0) {
      const drag = Math.exp(-dt / 500);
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

  // -------------------------------------------------------------------------------------
  // Effects
  // -------------------------------------------------------------------------------------

  private setBanner(text: string, tone: BannerTone, ms: number): void {
    this.bannerText = text;
    this.bannerTone = tone;
    this.bannerLife = ms;
    this.bannerMaxLife = ms;
  }

  private addFloater(x: number, y: number, text: string, color: string): void {
    this.floaters.push({ x, y, text, color, life: 1000, maxLife: 1000 });
    if (this.floaters.length > MAX_FLOATERS) {
      this.floaters.splice(0, this.floaters.length - MAX_FLOATERS);
    }
  }

  private spawnSparks(x: number, y: number, count: number, color: string): void {
    const total = this.reducedMotion ? Math.min(1, count) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.02 + Math.random() * 0.06;
      const life = 160 + Math.random() * 220;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life,
        maxLife: life,
        size: 2.2 + Math.random() * 2.6,
        color,
      });
    }
    this.trimParticles();
  }

  private spawnScoreBurst(x: number, y: number, points: number): void {
    const count = this.reducedMotion ? 6 : 10 + points * 5;
    const palette = ['#fbbf24', '#5eead4', '#f7fbff'];
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.03 + Math.random() * 0.1;
      const life = 280 + Math.random() * 380;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.02,
        life,
        maxLife: life,
        size: 2.6 + Math.random() * 3.2,
        color: palette[index % palette.length] ?? '#f7fbff',
      });
    }
    this.trimParticles();
  }

  private celebrate(): void {
    const count = this.reducedMotion ? 10 : 40;
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.06 + Math.random() * 0.22;
      const life = 600 + Math.random() * 800;
      this.particles.push({
        x: HOUSE.x,
        y: HOUSE.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.03,
        life,
        maxLife: life,
        size: 3 + Math.random() * 4,
        color: index % 3 === 0 ? '#fbbf24' : index % 3 === 1 ? '#5eead4' : '#f7fbff',
      });
    }
    this.trimParticles();
  }

  private trimParticles(): void {
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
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

  private aimFromPointer(event: PointerEvent): void {
    if (this.engine.status !== 'aiming') return;
    const local = this.pointerToLocal(event);
    if (!local) return;
    const logical = screenToLogical(this.layout, local.x, local.y);
    const dx = logical.x - HACK.x;
    const dy = logical.y - HACK.y;
    if (Math.hypot(dx, dy) < 30) return;
    if (dy > -20) return;
    const angle = Math.atan2(dx, -dy);
    const next = clamp(angle / AIM_LIMIT, -1, 1);
    if (Math.abs(next - this.aim) < 0.004) return;
    this.aim = next;
    this.playAimTick();
    this.render();
  }

  private playAimTick(): void {
    const now = performance.now();
    if (now - this.lastAimTickAt < AIM_TICK_MS) return;
    this.lastAimTickAt = now;
    sound.play('tick');
  }

  private startSweeping(pointerId: number | null): void {
    if (this.engine.status !== 'sliding' && this.engine.status !== 'sweeping') return;
    if (this.engine.sweepFuelMs <= 0) return;
    this.engine.setSweeping(true);
    if (this.engine.sweeping) {
      this.sweepPointerId = pointerId;
      this.lastSweepTickAt = 0;
      sound.play('tick');
      this.render();
    }
  }

  private stopSweeping(): void {
    this.engine.setSweeping(false);
    this.sweepPointerId = null;
    this.render();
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
      if (this.engine.status === 'aiming') {
        this.beginCharge('key');
        return;
      }
      if (this.engine.status === 'sliding' || this.engine.status === 'sweeping') {
        this.keySweepHeld = true;
        this.startSweeping(null);
      }
      return;
    }

    if (this.engine.status !== 'aiming') return;

    if (key === 'arrowleft' || key === 'a') {
      event.preventDefault();
      this.adjustAim(-AIM_STEP);
    } else if (key === 'arrowright' || key === 'd') {
      event.preventDefault();
      this.adjustAim(AIM_STEP);
    } else if (key === 'z') {
      event.preventDefault();
      this.toggleSpin(-1);
    } else if (key === 'x') {
      event.preventDefault();
      this.toggleSpin(1);
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (this.destroyed) return;
    const key = event.key.toLowerCase();
    if (key !== ' ' && key !== 'spacebar' && key !== 'enter') return;
    if (this.charging && this.chargeSource === 'key') {
      this.releaseThrow();
      return;
    }
    if (this.keySweepHeld) {
      this.keySweepHeld = false;
      this.engine.setSweeping(false);
      this.render();
    }
  };

  private onWindowBlur = (): void => {
    if (this.charging) this.cancelCharge();
    this.chargePointerId = null;
    this.sweepPointerId = null;
    this.keySweepHeld = false;
    if (this.engine.sweeping) this.engine.setSweeping(false);
    this.render();
  };

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();

    const local = this.pointerToLocal(event);
    if (!local) return;

    if (this.engine.status === 'idle') {
      this.startGame();
      return;
    }
    if (this.engine.status === 'finished') {
      if (
        isPointInRect(this.layout.againRect, local.x, local.y) ||
        isPointInRect(this.layout.startRect, local.x, local.y)
      ) {
        this.startGame();
      }
      return;
    }

    if (this.engine.status === 'aiming') {
      if (isPointInRect(this.layout.spinLeftRect, local.x, local.y)) {
        this.toggleSpin(-1);
        return;
      }
      if (isPointInRect(this.layout.spinRightRect, local.x, local.y)) {
        this.toggleSpin(1);
        return;
      }
      const canvas = this.canvas;
      if (canvas) {
        try {
          canvas.setPointerCapture(event.pointerId);
        } catch {
          // Synthetic events or unsupported pointers: capture is optional.
        }
      }
      this.chargePointerId = event.pointerId;
      this.aimFromPointer(event);
      this.beginCharge('pointer');
      return;
    }

    if (this.engine.status === 'sliding' || this.engine.status === 'sweeping') {
      const canvas = this.canvas;
      if (canvas) {
        try {
          canvas.setPointerCapture(event.pointerId);
        } catch {
          // Ignore capture failures.
        }
      }
      this.startSweeping(event.pointerId);
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.engine.status !== 'aiming') return;
    if (event.pointerType === 'mouse' || event.pointerId === this.chargePointerId) {
      this.aimFromPointer(event);
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.destroyed) return;
    const canvas = this.canvas;

    if (this.chargePointerId === event.pointerId) {
      if (canvas && canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
      this.chargePointerId = null;
      if (this.charging && this.chargeSource === 'pointer') this.releaseThrow();
      return;
    }

    if (this.sweepPointerId === event.pointerId) {
      if (canvas && canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
      this.stopSweeping();
    }
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.chargePointerId === event.pointerId) {
      this.chargePointerId = null;
      if (this.chargeSource === 'pointer') this.cancelCharge();
      this.render();
    }
    if (this.sweepPointerId === event.pointerId) {
      this.stopSweeping();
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
    let preview: ReturnType<typeof predictThrow> | null = null;
    if (this.engine.status === 'aiming' && this.charging) {
      preview = predictThrow({
        aim: this.aim,
        power: Math.max(this.power, MIN_POWER),
        spin: this.spin,
      });
    }
    const state: CurlingVisualState = {
      status: this.engine.status,
      stones: this.engine.stones,
      aim: this.aim,
      spin: this.spin,
      charging: this.charging,
      power: this.power,
      sweepFuel: this.engine.sweepFuelMs / SWEEP_FUEL_MS,
      sweeping: this.engine.sweeping,
      stonesThrown: this.engine.stonesThrown,
      total: this.engine.total,
      best: this.best,
      newRecord: this.newRecord,
      preview: preview ? preview.points : null,
      previewLanding: preview ? preview.rest : null,
      previewOut: preview ? preview.out : false,
      timeMs: this.timeMs,
      particles: this.particles,
      floaters: this.floaters,
      trail: this.trail,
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
}
