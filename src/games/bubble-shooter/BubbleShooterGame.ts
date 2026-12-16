import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  BubbleShooterEngine,
  SHOOTER_Y,
  VIEW_HEIGHT,
  sanitizeBestScore,
  type BubbleEvent,
  type DroppedBubble,
  type Point,
} from './engine';
import {
  BUBBLE_PAINTS,
  NEXT_BUBBLE_X,
  NEXT_BUBBLE_Y,
  SWAP_HIT_RADIUS,
  computeSceneLayout,
  drawScene,
  screenToLogical,
  type FallingBubble,
  type OverlayKind,
  type Particle,
  type SceneLayout,
  type VisualState,
} from './renderer';
import './styles.css';

const store = storage.game('bubble-shooter');
const BEST_KEY = 'best';

const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 240;
const MAX_FALLING = 30;
const AIM_KEY_SPEED = 1.9;
const BANNER_MS = 1700;
const SWAP_PULSE_MS = 320;
const FALL_GRAVITY = 1500;

/** Canvas 2D bubble shooter with pointer, touch and keyboard control. */
export class BubbleShooterGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new BubbleShooterEngine();
  private best = 0;
  private started = false;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private timeMs = 0;
  private layout: SceneLayout = computeSceneLayout(360, 640, 1);
  private particles: Particle[] = [];
  private falling: FallingBubble[] = [];
  private shotTrail: Point[] = [];
  private bannerText = '';
  private bannerMs = 0;
  private swapPulseMs = 0;
  private newRecord = false;
  private readonly keysDown = new Set<string>();
  private activePointerId: number | null = null;
  private pointerShooting = false;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.engine = new BubbleShooterEngine();
    this.best = sanitizeBestScore(store.get<unknown>(BEST_KEY, 0));
    this.started = false;
    this.newRecord = false;
    this.timeMs = 0;
    this.resetEffects();
    this.resetInput();

    const root = document.createElement('div');
    root.className = 'bs-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '彩泡消消');

    const canvas = document.createElement('canvas');
    canvas.className = 'bs-canvas';
    canvas.setAttribute('aria-label', '彩泡消消游戏画面');
    root.appendChild(canvas);

    const statusEl = document.createElement('div');
    statusEl.className = 'bs-sr';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    root.appendChild(statusEl);

    container.appendChild(root);

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      root.remove();
      throw new Error('Canvas 2D context is not available');
    }

    this.root = root;
    this.canvas = canvas;
    this.ctx = ctx;
    this.statusEl = statusEl;

    this.reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof window.matchMedia === 'function') {
      const query = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.motionQuery = query;
      query.addEventListener('change', this.onMotionPreferenceChange);
    }

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('resize', this.onWindowResize);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('contextmenu', this.onContextMenu);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed) return;
        this.computeSize();
        this.render();
      });
      this.resizeObserver.observe(root);
    }

    this.computeSize();
    this.updateAriaStatus();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.resetInput();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.resetInput();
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
    if (this.motionQuery) {
      this.motionQuery.removeEventListener('change', this.onMotionPreferenceChange);
      this.motionQuery = null;
    }
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('resize', this.onWindowResize);
    const canvas = this.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('pointermove', this.onPointerMove);
      canvas.removeEventListener('pointerup', this.onPointerUp);
      canvas.removeEventListener('pointercancel', this.onPointerUp);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.statusEl = null;
    this.resetInput();
    this.particles = [];
    this.falling = [];
    this.shotTrail = [];
    this.bannerText = '';
    this.bannerMs = 0;
  }

  private resetInput(): void {
    this.keysDown.clear();
    this.activePointerId = null;
    this.pointerShooting = false;
  }

  private resetEffects(): void {
    this.particles = [];
    this.falling = [];
    this.shotTrail = [];
    this.bannerText = '';
    this.bannerMs = 0;
    this.swapPulseMs = 0;
  }

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (!this.destroyed) this.render();
  };

  private onWindowResize = (): void => {
    if (this.destroyed) return;
    this.computeSize();
  };

  private beginRun(): void {
    if (this.destroyed || this.paused) return;
    // Keep the opening board the player already sees behind the start overlay; only
    // rebuild it after a finished run.
    const fresh =
      this.engine.shotsFired === 0 &&
      this.engine.score === 0 &&
      this.engine.level === 1 &&
      this.engine.status === 'playing';
    if (!fresh) this.engine.startRun();
    this.started = true;
    this.newRecord = false;
    this.resetEffects();
    this.resetInput();
    sound.play('click');
    this.updateAriaStatus();
    this.render();
  }

  private restartRun(): void {
    if (this.destroyed || this.paused) return;
    this.engine.startRun();
    this.started = true;
    this.newRecord = false;
    this.resetEffects();
    this.resetInput();
    sound.play('click');
    this.updateAriaStatus();
    this.render();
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
    this.tick(dt);
    this.render();
    if (!this.destroyed && !this.paused) {
      this.rafId = requestAnimationFrame(this.frame);
    }
  };

  private tick(dtMs: number): void {
    this.timeMs += dtMs;
    this.bannerMs = Math.max(0, this.bannerMs - dtMs);
    this.swapPulseMs = Math.max(0, this.swapPulseMs - dtMs);
    this.updateParticles(dtMs);
    this.updateFalling(dtMs);

    if (!this.started) return;

    const direction =
      (this.keysDown.has('arrowright') || this.keysDown.has('d') ? 1 : 0) -
      (this.keysDown.has('arrowleft') || this.keysDown.has('a') ? 1 : 0);
    if (direction !== 0 && this.engine.canControl()) {
      this.engine.rotateAim(direction * AIM_KEY_SPEED * (dtMs / 1000));
    }

    const events = this.engine.update(dtMs / 1000);
    if (events.length > 0) this.processEvents(events);
    this.updateShotTrail();
    this.updateAriaStatus();
  }

  private updateShotTrail(): void {
    const shot = this.engine.shot;
    if (shot) {
      const last = this.shotTrail[this.shotTrail.length - 1];
      if (!last || Math.hypot(last.x - shot.x, last.y - shot.y) >= 4) {
        this.shotTrail.push({ x: shot.x, y: shot.y });
        if (this.shotTrail.length > 14) this.shotTrail.shift();
      }
      return;
    }
    if (this.shotTrail.length > 0) this.shotTrail.shift();
  }

  private processEvents(events: BubbleEvent[]): void {
    let announce = false;
    for (const event of events) {
      switch (event.type) {
        case 'bounce':
          sound.play('bounce');
          break;
        case 'snap':
          sound.play('tick');
          break;
        case 'pop': {
          sound.play('match');
          const bubbles = this.reducedMotion ? event.bubbles.slice(0, 8) : event.bubbles;
          for (const bubble of bubbles) {
            this.spawnBurst(
              bubble.x,
              bubble.y,
              BUBBLE_PAINTS[bubble.color]?.base ?? '#fff',
              6,
              170,
            );
          }
          if (!this.reducedMotion) {
            this.spawnBurst(
              event.bubbles[0]?.x ?? 230,
              event.bubbles[0]?.y ?? 300,
              '#ffffff',
              6,
              120,
              420,
            );
          }
          announce = true;
          break;
        }
        case 'drop': {
          sound.play('clear');
          this.spawnFalling(event.bubbles);
          for (const bubble of event.bubbles.slice(0, 10)) {
            this.spawnBurst(
              bubble.x,
              bubble.y,
              BUBBLE_PAINTS[bubble.color]?.base ?? '#fff',
              3,
              90,
              360,
            );
          }
          announce = true;
          break;
        }
        case 'new-row':
          sound.play('wave');
          this.setBanner('泡泡下压，注意危险线');
          announce = true;
          break;
        case 'level-clear':
          sound.play('win');
          this.setBanner(`第 ${event.level} 关完成  +${event.bonus}`);
          announce = true;
          break;
        case 'game-over':
          sound.play('lose');
          this.finishRun();
          announce = true;
          break;
        default:
          break;
      }
    }
    if (announce) this.updateAriaStatus();
  }

  private setBanner(text: string): void {
    this.bannerText = text;
    this.bannerMs = BANNER_MS;
  }

  private finishRun(): void {
    const score = this.engine.score;
    this.newRecord = score > this.best;
    if (this.newRecord) {
      this.best = score;
      store.set(BEST_KEY, this.best);
    }
    this.updateAriaStatus();
  }

  private spawnBurst(
    x: number,
    y: number,
    color: string,
    count: number,
    speed: number,
    lifeMs = 560,
  ): void {
    const total = this.reducedMotion ? Math.max(1, Math.round(count * 0.35)) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const magnitude = speed * (0.35 + Math.random() * 0.85);
      const life = lifeMs * (0.65 + Math.random() * 0.7);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * magnitude,
        vy: Math.sin(angle) * magnitude,
        life,
        maxLife: life,
        size: 1.5 + Math.random() * 2.2,
        color,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private spawnFalling(bubbles: readonly DroppedBubble[]): void {
    const budget = this.reducedMotion ? 10 : MAX_FALLING;
    for (const bubble of bubbles) {
      if (this.falling.length >= budget) break;
      const life = 950 + Math.random() * 420;
      this.falling.push({
        x: bubble.x,
        y: bubble.y,
        vx: (Math.random() * 2 - 1) * 70,
        vy: 40 + Math.random() * 110,
        rotation: (Math.random() * 2 - 1) * 0.4,
        spin: (Math.random() * 2 - 1) * 3.2,
        color: bubble.color,
        life,
        maxLife: life,
      });
    }
  }

  private updateParticles(dtMs: number): void {
    if (this.particles.length === 0) return;
    const drag = Math.exp(-dtMs / 420);
    const next: Particle[] = [];
    for (const particle of this.particles) {
      particle.life -= dtMs;
      if (particle.life <= 0) continue;
      particle.x += (particle.vx * dtMs) / 1000;
      particle.y += (particle.vy * dtMs) / 1000;
      particle.vx *= drag;
      particle.vy *= drag;
      next.push(particle);
    }
    this.particles = next;
  }

  private updateFalling(dtMs: number): void {
    if (this.falling.length === 0) return;
    const next: FallingBubble[] = [];
    for (const bubble of this.falling) {
      bubble.life -= dtMs;
      bubble.vy += (FALL_GRAVITY * dtMs) / 1000;
      bubble.x += (bubble.vx * dtMs) / 1000;
      bubble.y += (bubble.vy * dtMs) / 1000;
      bubble.rotation += (bubble.spin * dtMs) / 1000;
      if (bubble.life > 0 && bubble.y < VIEW_HEIGHT + 80) next.push(bubble);
    }
    this.falling = next;
  }

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    let text: string;
    if (!this.started) {
      text = `彩泡消消，点击开始，最高分 ${this.best}`;
    } else if (engine.status === 'gameover') {
      text = `游戏结束，得分 ${engine.score}，第 ${engine.level} 关，最高分 ${this.best}`;
    } else if (engine.levelClearTimer > 0) {
      text = `第 ${engine.level} 关完成`;
    } else {
      text = `得分 ${engine.score}，第 ${engine.level} 关，距下降 ${engine.shotsUntilDrop} 发`;
    }
    if (element.textContent !== text) element.textContent = text;
  }

  private computeSize(): void {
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
    this.layout = computeSceneLayout(w, h, dpr);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    let overlay: OverlayKind = 'none';
    if (!this.started) overlay = 'start';
    else if (this.engine.status === 'gameover') overlay = 'gameover';
    const visual: VisualState = {
      timeMs: this.timeMs,
      reducedMotion: this.reducedMotion,
      started: this.started,
      best: this.best,
      newRecord: this.newRecord,
      particles: this.particles,
      falling: this.falling,
      shotTrail: this.shotTrail,
      bannerText: this.bannerText,
      bannerTimer: this.bannerMs / BANNER_MS,
      swapPulse: this.swapPulseMs / SWAP_PULSE_MS,
      overlay,
    };
    drawScene(ctx, this.layout, this.engine, visual);
  }

  private pointerPoint(event: PointerEvent): Point | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return screenToLogical(this.layout, rect, event.clientX, event.clientY);
  }

  private swapCurrent(): void {
    if (!this.engine.swap()) return;
    this.swapPulseMs = SWAP_PULSE_MS;
    sound.play('select');
    this.updateAriaStatus();
    this.render();
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();

    const point = this.pointerPoint(event);
    if (!point) return;

    if (!this.started || this.engine.status === 'gameover') {
      this.beginRun();
      return;
    }
    if (this.engine.levelClearTimer > 0) return;

    if (Math.hypot(point.x - NEXT_BUBBLE_X, point.y - NEXT_BUBBLE_Y) <= SWAP_HIT_RADIUS) {
      this.swapCurrent();
      return;
    }

    if (!this.engine.canControl()) return;
    this.engine.setAimToward(point.x, point.y);
    this.activePointerId = event.pointerId;
    this.pointerShooting = true;
    try {
      this.canvas?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
    this.render();
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.activePointerId !== null) {
      if (event.pointerId !== this.activePointerId) return;
      event.preventDefault();
      const point = this.pointerPoint(event);
      if (point && this.engine.canControl()) {
        this.engine.setAimToward(point.x, point.y);
        this.render();
      }
      return;
    }
    if (event.pointerType === 'mouse' && this.started && this.engine.canControl()) {
      const point = this.pointerPoint(event);
      // Hovering the bottom panel (or the swap preview) should not swing the aim.
      if (
        point &&
        point.y <= SHOOTER_Y - 24 &&
        Math.hypot(point.x - NEXT_BUBBLE_X, point.y - NEXT_BUBBLE_Y) > SWAP_HIT_RADIUS
      ) {
        this.engine.setAimToward(point.x, point.y);
        this.render();
      }
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    this.activePointerId = null;
    if (!this.pointerShooting) return;
    this.pointerShooting = false;
    if (this.engine.canControl() && this.engine.shoot()) {
      sound.play('shoot');
      this.updateAriaStatus();
      this.render();
    }
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();

    if (key === 'arrowleft' || key === 'arrowright' || key === 'a' || key === 'd') {
      event.preventDefault();
      if (this.engine.canControl()) this.keysDown.add(key);
      return;
    }
    if (key === ' ' || key === 'enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (!this.started || this.engine.status === 'gameover') {
        this.beginRun();
        return;
      }
      if (this.engine.canControl() && this.engine.shoot()) {
        sound.play('shoot');
        this.updateAriaStatus();
        this.render();
      }
      return;
    }
    if (key === 'x' || key === 's') {
      event.preventDefault();
      if (event.repeat) return;
      this.swapCurrent();
      return;
    }
    if (key === 'r') {
      event.preventDefault();
      if (event.repeat) return;
      this.restartRun();
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.keysDown.delete(event.key.toLowerCase());
  };

  private onWindowBlur = (): void => {
    this.resetInput();
  };
}
