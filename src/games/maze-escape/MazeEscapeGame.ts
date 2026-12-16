import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { MazeEngine, type Direction, type MazeEvent, type Point } from './engine';
import {
  computeLayout,
  drawScene,
  formatClock,
  type MazeLayout,
  type MazeVisual,
  type OverlayKind,
  type Particle,
  type TrailPoint,
} from './renderer';
import './styles.css';

const store = storage.game('maze-escape');
const PROGRESS_KEY = 'progress';
const MAX_FRAME_MS = 50;
const MAX_TRAIL = 18;
const MAX_PARTICLES = 120;
const BANNER_MS = 1700;
const STEP_REPEAT_MS = 110;
const DPAD_REPEAT_DELAY_MS = 280;
const SWIPE_MIN_PX = 18;
const BLOCKED_SOUND_MS = 190;

const KEY_DIRECTIONS: Readonly<Record<string, Direction>> = {
  arrowup: 'up',
  arrowdown: 'down',
  arrowleft: 'left',
  arrowright: 'right',
  w: 'up',
  s: 'down',
  a: 'left',
  d: 'right',
};

const DPAD_GLYPHS: Readonly<Record<Direction, string>> = {
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
};

const DPAD_LABELS: Readonly<Record<Direction, string>> = {
  up: '向上移动',
  down: '向下移动',
  left: '向左移动',
  right: '向右移动',
};

const OVERLAY_BY_STATUS: Readonly<Record<string, OverlayKind>> = {
  idle: 'idle',
  playing: 'none',
  paused: 'paused',
  finished: 'complete',
};

function isDirection(value: string | undefined | null): value is Direction {
  return value === 'up' || value === 'down' || value === 'left' || value === 'right';
}

/** 迷雾迷宫：Canvas 2D 提灯迷宫，键盘 / 滑动 / 虚拟方向键操作。 */
export class MazeEscapeGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine: MazeEngine | null = null;
  private layout: MazeLayout = computeLayout(360, 640, 1, 11, 11);
  private primaryAction: { x: number; y: number; width: number; height: number } | null = null;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private visualTimeMs = 0;
  private trail: TrailPoint[] = [];
  private particles: Particle[] = [];
  private facing: Direction = 'down';
  private bannerText = '';
  private bannerMs = 0;
  private shakeMs = 0;
  private shakeX = 0;
  private shakeY = 0;
  private lastStepAt = 0;
  private lastBlockedSoundAt = 0;
  private lastAriaAt = 0;

  private swipe: { pointerId: number; x: number; y: number } | null = null;
  private dpadDirection: Direction | null = null;
  private dpadPointerId: number | null = null;
  private dpadRepeatAt = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.resetVisualEffects();
    this.trail = [];
    this.particles = [];
    this.swipe = null;
    this.dpadDirection = null;
    this.dpadPointerId = null;

    const engine = new MazeEngine({
      progress: store.get<unknown>(PROGRESS_KEY, null),
      rng: Math.random,
    });
    this.engine = engine;

    const root = document.createElement('div');
    root.className = 'me-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '迷雾迷宫');

    const canvas = document.createElement('canvas');
    canvas.className = 'me-canvas';
    canvas.setAttribute('aria-label', '迷雾迷宫棋盘');

    const dpad = this.buildDpad();
    const statusEl = document.createElement('div');
    statusEl.className = 'me-sr';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');

    root.append(canvas, dpad, statusEl);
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
    window.addEventListener('blur', this.onWindowBlur);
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
    this.updateAria(true);
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.engine?.pause();
    this.clearActionInput();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.render();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine?.resume();
    this.clearActionInput();
    this.lastTime = performance.now();
    this.startLoop();
    this.render();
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
    window.removeEventListener('blur', this.onWindowBlur);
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
    this.engine = null;
    this.trail = [];
    this.particles = [];
    this.swipe = null;
    this.dpadDirection = null;
  }

  private buildDpad(): HTMLDivElement {
    const dpad = document.createElement('div');
    dpad.className = 'me-dpad';
    dpad.setAttribute('role', 'group');
    dpad.setAttribute('aria-label', '方向控制');
    const order: Direction[] = ['up', 'left', 'right', 'down'];
    for (const direction of order) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'me-dpad-btn';
      button.dataset.dir = direction;
      button.textContent = DPAD_GLYPHS[direction];
      button.setAttribute('aria-label', DPAD_LABELS[direction]);
      button.addEventListener('pointerdown', this.onDpadDown);
      button.addEventListener('pointerup', this.onDpadUp);
      button.addEventListener('pointercancel', this.onDpadUp);
      button.addEventListener('pointerleave', this.onDpadUp);
      button.addEventListener('contextmenu', this.onContextMenu);
      dpad.appendChild(button);
    }
    return dpad;
  }

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.destroyed) return;
    this.render();
  };

  private beginRun(): void {
    const engine = this.engine;
    if (!engine || this.destroyed || this.paused) return;
    if (!engine.begin()) return;
    this.resetVisualEffects();
    this.bannerText = `第 ${engine.level} 层 · 提灯出发`;
    this.bannerMs = BANNER_MS;
    sound.play('click');
    this.updateAria(true);
    this.render();
  }

  private advance(): void {
    const engine = this.engine;
    if (!engine || this.destroyed || this.paused) return;
    if (!engine.nextLevel()) return;
    sound.play('click');
    this.resetVisualEffects();
    this.bannerText = `第 ${engine.level} 层 · 迷雾更浓`;
    this.bannerMs = BANNER_MS;
    store.set(PROGRESS_KEY, engine.progress);
    this.updateAria(true);
    this.render();
  }

  private restartLevel(): void {
    const engine = this.engine;
    if (!engine || this.destroyed || this.paused) return;
    if (engine.status === 'idle') {
      this.beginRun();
      return;
    }
    engine.restartLevel();
    sound.play('click');
    this.resetVisualEffects();
    this.bannerText = `第 ${engine.level} 层 · 重新探索`;
    this.bannerMs = BANNER_MS;
    this.updateAria(true);
    this.render();
  }

  private activatePrimary(): void {
    const engine = this.engine;
    if (!engine) return;
    if (engine.status === 'idle') this.beginRun();
    else if (engine.status === 'finished') this.advance();
  }

  private handleDirection(direction: Direction, repeat = false): void {
    const engine = this.engine;
    if (!engine || this.destroyed || this.paused) return;
    if (engine.status === 'idle') this.beginRun();
    if (engine.status !== 'playing') return;
    const now = performance.now();
    if (repeat && now - this.lastStepAt < STEP_REPEAT_MS) return;
    this.lastStepAt = now;
    this.facing = direction;
    const events = engine.move(direction);
    if (events.length > 0) this.processEvents(events);
  }

  private processEvents(events: MazeEvent[]): void {
    const engine = this.engine;
    if (!engine) return;
    const now = performance.now();
    for (const event of events) {
      if (event.type === 'move') {
        sound.play('move');
        this.pushTrail(event.from);
      } else if (event.type === 'blocked') {
        if (now - this.lastBlockedSoundAt >= BLOCKED_SOUND_MS) {
          this.lastBlockedSoundAt = now;
          sound.play('tick');
        }
        this.shakeMs = Math.max(this.shakeMs, 110);
      } else if (event.type === 'star') {
        sound.play('score');
        this.spawnBurst(event.at, '#fcd34d', 14);
        this.spawnBurst(event.at, '#fef3c7', 6, 1.4);
      } else if (event.type === 'level-complete') {
        sound.play('win');
        this.spawnBurst(engine.exit, '#5eead4', 22, 2.6);
        this.spawnBurst(engine.exit, '#fcd34d', 10, 1.6);
        store.set(PROGRESS_KEY, engine.progress);
      }
    }
    this.updateAria();
    this.render();
  }

  private pushTrail(at: Point): void {
    this.trail.push({ x: at.x, y: at.y, life: 1 });
    if (this.trail.length > MAX_TRAIL) this.trail.shift();
  }

  private spawnBurst(at: Point, color: string, count: number, speed = 2.2): void {
    const total = this.reducedMotion ? Math.max(1, Math.round(count * 0.35)) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const magnitude = speed * (0.35 + Math.random() * 0.9);
      const life = 360 + Math.random() * 320;
      this.particles.push({
        x: at.x,
        y: at.y,
        vx: Math.cos(angle) * magnitude,
        vy: Math.sin(angle) * magnitude,
        life,
        maxLife: life,
        size: 0.03 + Math.random() * 0.045,
        color,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private resetVisualEffects(): void {
    this.trail = [];
    this.particles = [];
    this.bannerText = '';
    this.bannerMs = 0;
    this.shakeMs = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.dpadDirection = null;
    this.dpadPointerId = null;
  }

  private clearActionInput(): void {
    this.swipe = null;
    this.dpadDirection = null;
    this.dpadPointerId = null;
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
    this.tick(dt, now);
    this.render();
    if (!this.destroyed && !this.paused) {
      this.rafId = requestAnimationFrame(this.frame);
    }
  };

  private tick(dtMs: number, now: number): void {
    this.visualTimeMs += dtMs;
    this.bannerMs = Math.max(0, this.bannerMs - dtMs);
    this.shakeMs = Math.max(0, this.shakeMs - dtMs);
    this.engine?.update(dtMs);

    if (this.reducedMotion || this.shakeMs <= 0) {
      this.shakeX = 0;
      this.shakeY = 0;
    } else {
      const amplitude = 2.4 * (this.shakeMs / 110);
      this.shakeX = (Math.random() * 2 - 1) * amplitude;
      this.shakeY = (Math.random() * 2 - 1) * amplitude;
    }

    if (this.trail.length > 0) {
      const decay = dtMs / 750;
      this.trail = this.trail.filter((point) => {
        point.life -= decay;
        return point.life > 0;
      });
    }

    if (this.particles.length > 0) {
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

    if (this.dpadDirection && this.engine?.status === 'playing') {
      if (now >= this.dpadRepeatAt) {
        this.dpadRepeatAt = now + STEP_REPEAT_MS;
        this.handleDirection(this.dpadDirection);
      }
    }

    if (now - this.lastAriaAt >= 700) {
      this.lastAriaAt = now;
      this.updateAria();
    }
  }

  private computeSize(): void {
    const root = this.root;
    const canvas = this.canvas;
    if (!root || !canvas) return;
    const width = Math.max(1, Math.floor(root.clientWidth));
    const height = Math.max(1, Math.floor(root.clientHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const columns = this.engine?.maze.columns ?? 11;
    const rows = this.engine?.maze.rows ?? 11;
    this.layout = computeLayout(width, height, dpr, columns, rows);
  }

  private render(): void {
    const ctx = this.ctx;
    const engine = this.engine;
    if (!ctx || !engine) return;
    const overlay = OVERLAY_BY_STATUS[engine.status] ?? 'none';
    const visual: MazeVisual = {
      overlay,
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      trail: this.trail,
      particles: this.particles,
      facing: this.facing,
      bannerText: this.bannerText,
      bannerTimer: this.bannerMs,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
    };
    const result = drawScene(ctx, this.layout, engine, visual);
    this.primaryAction = result.primaryAction;
  }

  private updateAria(force = false): void {
    const element = this.statusEl;
    const engine = this.engine;
    if (!element || !engine) return;
    let text: string;
    if (engine.status === 'idle') {
      text = `迷雾迷宫，进度第 ${engine.level} 层，按 Enter 或点击开始`;
    } else if (engine.status === 'finished') {
      const result = engine.lastResult;
      text = result
        ? `第 ${result.level} 层完成，用时 ${formatClock(result.timeMs)}，${result.steps} 步，星星 ${result.stars}/${result.totalStars}${result.isBest ? '，新纪录' : ''}`
        : `第 ${engine.level} 层完成`;
    } else if (engine.status === 'paused') {
      text = '迷雾迷宫已暂停';
    } else {
      text = `第 ${engine.level} 层，第 ${engine.steps} 步，用时 ${formatClock(engine.elapsedMs)}，星星 ${engine.collectedStars}/${engine.totalStars}`;
    }
    if (force || element.textContent !== text) element.textContent = text;
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const engine = this.engine;
    if (!engine) return;
    event.preventDefault();

    if (this.isPrimaryHit(event)) {
      this.activatePrimary();
      return;
    }
    if (engine.status === 'idle') {
      this.beginRun();
      return;
    }
    if (engine.status !== 'playing') return;

    const canvas = this.canvas;
    if (!canvas) return;
    this.swipe = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    const swipe = this.swipe;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - swipe.x;
    const deltaY = event.clientY - swipe.y;
    if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < SWIPE_MIN_PX) return;
    event.preventDefault();
    const direction: Direction =
      Math.abs(deltaX) >= Math.abs(deltaY)
        ? deltaX > 0
          ? 'right'
          : 'left'
        : deltaY > 0
          ? 'down'
          : 'up';
    swipe.x = event.clientX;
    swipe.y = event.clientY;
    this.handleDirection(direction);
  };

  private onPointerUp = (event: PointerEvent): void => {
    const swipe = this.swipe;
    if (!swipe || swipe.pointerId !== event.pointerId) return;
    this.swipe = null;
    const canvas = this.canvas;
    if (canvas) {
      try {
        canvas.releasePointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best effort.
      }
    }
  };

  private isPrimaryHit(event: PointerEvent): boolean {
    const action = this.primaryAction;
    const canvas = this.canvas;
    if (!action || !canvas) return false;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    return (
      x >= action.x &&
      x <= action.x + action.width &&
      y >= action.y &&
      y <= action.y + action.height
    );
  }

  private onDpadDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    const target = event.currentTarget as HTMLElement | null;
    const direction = target?.dataset.dir;
    if (!isDirection(direction)) return;
    event.preventDefault();
    const engine = this.engine;
    if (!engine) return;
    if (engine.status === 'idle') this.beginRun();
    if (engine.status !== 'playing') return;
    this.dpadDirection = direction;
    this.dpadPointerId = event.pointerId;
    this.dpadRepeatAt = performance.now() + DPAD_REPEAT_DELAY_MS;
    this.handleDirection(direction);
  };

  private onDpadUp = (event: PointerEvent): void => {
    if (this.dpadPointerId !== null && this.dpadPointerId !== event.pointerId) return;
    this.dpadDirection = null;
    this.dpadPointerId = null;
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

    const direction = KEY_DIRECTIONS[key];
    if (direction) {
      event.preventDefault();
      const engine = this.engine;
      if (engine?.status === 'idle') this.beginRun();
      this.handleDirection(direction, event.repeat);
      return;
    }
    if (key === 'enter' || key === ' ') {
      event.preventDefault();
      if (event.repeat) return;
      const engine = this.engine;
      if (engine?.status === 'idle') this.beginRun();
      else if (engine?.status === 'finished') this.advance();
      return;
    }
    if (key === 'r') {
      if (event.repeat) return;
      event.preventDefault();
      this.restartLevel();
    }
  };

  private onWindowBlur = (): void => {
    this.clearActionInput();
  };
}
