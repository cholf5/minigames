import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  BEST_KEY,
  FruitSliceEngine,
  isNewRecord,
  sanitizeBest,
  type FruitSliceEvent,
  type RunSummary,
  type SliceEvent,
} from './engine';
import {
  BOMB_LOOK,
  FRUIT_LOOKS,
  computeLayout,
  drawScene,
  type Floater,
  type FruitSliceLayout,
  type Particle,
  type SliceHalf,
  type TrailPoint,
  type VisualState,
} from './renderer';
import './styles.css';

const store = storage.game('fruit-slice');
const MAX_FRAME_MS = 50;
const TRAIL_FADE_MS = 190;
const MAX_TRAIL = 26;
const HALF_LIFE_MS = 780;
const MAX_HALVES = 26;
const MAX_PARTICLES = 180;
const FLOATER_LIFE_MS = 950;
const MAX_FLOATERS = 14;
const SHAKE_MS = 340;
const MISS_SHAKE_MS = 180;
const GOOD_RUN_SCORE = 250;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Canvas 2D fruit-slicing game with mouse, touch and keyboard input. */
export class FruitSliceGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new FruitSliceEngine();
  private best = 0;
  private lastSummary: RunSummary | null = null;
  private newRecord = false;

  private layout: FruitSliceLayout = computeLayout(360, 640, 1);
  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private sized = false;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private activePointerId: number | null = null;
  private lastPoint: { x: number; y: number } | null = null;

  private trail: TrailPoint[] = [];
  private halves: SliceHalf[] = [];
  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private timeMs = 0;
  private shakeMs = 0;
  private shakeX = 0;
  private shakeY = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.engine = new FruitSliceEngine();
    this.best = sanitizeBest(store.get<unknown>(BEST_KEY, 0));
    this.lastSummary = null;
    this.newRecord = false;
    this.activePointerId = null;
    this.lastPoint = null;
    this.resetVisuals();

    const root = document.createElement('div');
    root.className = 'fs-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '果切达人');

    const canvas = document.createElement('canvas');
    canvas.className = 'fs-canvas';
    canvas.setAttribute('aria-label', '果切达人游戏区');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.insertBefore(toolbar, canvas);

    const statusEl = document.createElement('div');
    statusEl.className = 'fs-sr';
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
    window.addEventListener('blur', this.onWindowBlur);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('contextmenu', this.onContextMenu);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed) return;
        if (this.computeSize()) this.startLoop();
        this.render();
      });
      this.resizeObserver.observe(root);
    }

    const sized = this.computeSize();
    this.updateAriaStatus();
    this.render();
    if (sized) this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.engine.pause();
    this.activePointerId = null;
    this.lastPoint = null;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    sound.play('click');
    this.updateAriaStatus();
    this.render();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.activePointerId = null;
    this.lastPoint = null;
    sound.play('click');
    this.updateAriaStatus();
    this.startLoop();
    this.render();
  }

  unmount(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.paused = true;
    this.sized = false;
    this.engine.endStroke();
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
    this.activePointerId = null;
    this.lastPoint = null;
    this.trail = [];
    this.halves = [];
    this.particles = [];
    this.floaters = [];
    this.lastSummary = null;
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'fs-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '果切达人工具栏');

    const brand = document.createElement('span');
    brand.className = 'fs-brand';
    brand.textContent = '果切达人';
    toolbar.appendChild(brand);

    const right = document.createElement('div');
    right.className = 'fs-toolbar-right';

    const hint = document.createElement('span');
    hint.className = 'fs-hint';
    hint.textContent = '滑动切果 · 60 秒挑战';
    right.appendChild(hint);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'fs-restart';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新开始');
    restart.addEventListener('click', this.onRestartClick);
    right.appendChild(restart);

    toolbar.appendChild(right);
    return toolbar;
  }

  private onRestartClick = (): void => {
    if (this.destroyed || this.paused) return;
    this.restartRun();
  };

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.destroyed) return;
    this.render();
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private beginRun(): void {
    if (this.destroyed || this.paused) return;
    this.engine.start();
    this.afterRunReset();
    sound.play('select');
    this.updateAriaStatus();
    this.render();
  }

  private restartRun(): void {
    if (this.destroyed || this.paused) return;
    this.engine.start();
    this.afterRunReset();
    sound.play('click');
    this.updateAriaStatus();
    this.render();
  }

  private afterRunReset(): void {
    this.lastSummary = null;
    this.newRecord = false;
    this.activePointerId = null;
    this.lastPoint = null;
    this.resetVisuals();
  }

  private resetVisuals(): void {
    this.trail = [];
    this.halves = [];
    this.particles = [];
    this.floaters = [];
    this.shakeMs = 0;
    this.shakeX = 0;
    this.shakeY = 0;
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
    this.timeMs += dt;

    if (this.engine.status === 'playing') {
      const comboBefore = this.engine.combo;
      const events = this.engine.update(dt / 1000);
      this.handleEvents(events, comboBefore);
    }
    this.updateEffects(dt);
    this.render();

    if (!this.destroyed && !this.paused) {
      this.rafId = requestAnimationFrame(this.frame);
    }
  };

  private updateEffects(dtMs: number): void {
    const dt = dtMs / 1000;

    if (this.shakeMs > 0) {
      this.shakeMs = Math.max(0, this.shakeMs - dtMs);
      if (this.reducedMotion) {
        this.shakeX = 0;
        this.shakeY = 0;
      } else {
        const amplitude = 6 * (this.shakeMs / SHAKE_MS);
        this.shakeX = (Math.random() * 2 - 1) * amplitude;
        this.shakeY = (Math.random() * 2 - 1) * amplitude;
      }
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }

    if (this.trail.length > 0) {
      const cutoff = this.timeMs - TRAIL_FADE_MS;
      this.trail = this.trail.filter((point) => point.birth >= cutoff);
    }

    if (this.halves.length > 0) {
      const next: SliceHalf[] = [];
      for (const half of this.halves) {
        half.age += dtMs;
        if (half.age >= half.life) continue;
        half.x += half.vx * dt;
        half.y += half.vy * dt;
        half.vy += 900 * dt;
        next.push(half);
      }
      this.halves = next;
    }

    if (this.particles.length > 0) {
      const drag = Math.exp(-dtMs / 260);
      const next: Particle[] = [];
      for (const particle of this.particles) {
        particle.life -= dtMs;
        if (particle.life <= 0) continue;
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.vy += 620 * dt;
        particle.vx *= drag;
        particle.vy *= drag;
        next.push(particle);
      }
      this.particles = next;
    }

    if (this.floaters.length > 0) {
      const next: Floater[] = [];
      for (const floater of this.floaters) {
        floater.age += dtMs;
        if (floater.age < floater.life) next.push(floater);
      }
      this.floaters = next;
    }
  }

  private handleEvents(events: FruitSliceEvent[], comboBefore: number): void {
    if (events.length === 0) return;
    let slices = 0;
    let multiCut = false;
    let misses = 0;
    let bombed = false;
    let over: RunSummary | null = null;

    for (const event of events) {
      switch (event.type) {
        case 'slice':
          slices += 1;
          if (event.strokeCount > 1) multiCut = true;
          this.spawnSliceEffects(event);
          break;
        case 'miss':
          misses += 1;
          this.spawnMissEffects(event.x, event.y);
          break;
        case 'bomb':
          bombed = true;
          this.spawnBombEffects(event.x, event.y);
          this.shakeMs = SHAKE_MS;
          break;
        case 'game-over':
          over = event.summary;
          break;
        default:
          break;
      }
    }

    if (slices > 0) {
      sound.play(multiCut ? 'match' : 'score');
      const combo = this.engine.combo;
      if (combo >= 5 && Math.floor(combo / 5) > Math.floor(comboBefore / 5)) {
        sound.play('powerup');
      }
    }
    if (misses > 0) {
      sound.play('hit');
      this.shakeMs = Math.max(this.shakeMs, MISS_SHAKE_MS);
    }
    if (bombed && !over) sound.play('error');

    if (over) {
      this.finishRun(over);
      sound.play(over.score >= GOOD_RUN_SCORE ? 'win' : 'lose');
    }
    this.updateAriaStatus();
  }

  private spawnSliceEffects(event: SliceEvent): void {
    const look = FRUIT_LOOKS[event.kind];
    const normalX = -Math.sin(event.angle);
    const normalY = Math.cos(event.angle);
    const halves = this.reducedMotion ? 1 : 2;
    for (let index = 0; index < halves; index += 1) {
      const dir: 1 | -1 = index === 0 ? 1 : -1;
      const speed = event.radius * (2.2 + Math.random() * 1.6);
      this.halves.push({
        kind: event.kind,
        x: event.x,
        y: event.y,
        radius: event.radius,
        cutAngle: event.angle,
        dir,
        vx: normalX * dir * speed,
        vy: normalY * dir * speed - 40,
        spin: (0.7 + Math.random() * 1.5) * dir,
        age: 0,
        life: HALF_LIFE_MS,
      });
    }
    if (this.halves.length > MAX_HALVES) {
      this.halves.splice(0, this.halves.length - MAX_HALVES);
    }

    const particleCount = this.reducedMotion ? 4 : 11;
    for (let index = 0; index < particleCount; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = event.radius * (1.2 + Math.random() * 3.6);
      const color = index % 5 === 0 ? '#ffffff' : index % 3 === 0 ? look.outerLight : look.flesh;
      this.particles.push({
        x: event.x,
        y: event.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - event.radius * 0.8,
        size: Math.max(1.4, event.radius * (0.07 + Math.random() * 0.09)),
        color,
        life: 420 + Math.random() * 320,
        maxLife: 740,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }

    const text = event.strokeCount > 1 ? `+${event.points} 多切` : `+${event.points}`;
    this.pushFloater(event.x, event.y - event.radius * 0.55, text, '#fbbf24', 10.5);
  }

  private spawnMissEffects(x: number, y: number): void {
    this.pushFloater(this.clampX(x), y, '漏接 -1', '#f87171', 11);
    for (let index = 0; index < 6; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * (40 + Math.random() * 90),
        vy: Math.sin(angle) * (40 + Math.random() * 90) - 60,
        size: 1.6 + Math.random() * 2,
        color: index % 2 === 0 ? '#f87171' : '#94a3b8',
        life: 380 + Math.random() * 220,
        maxLife: 600,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private spawnBombEffects(x: number, y: number): void {
    this.pushFloater(this.clampX(x), y, '炸弹！', '#fb7185', 13);
    const colors = [BOMB_LOOK.danger, BOMB_LOOK.spark, '#94a3b8', BOMB_LOOK.bodyLight];
    const count = this.reducedMotion ? 10 : 30;
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 90 + Math.random() * 280;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40,
        size: 1.8 + Math.random() * 3.4,
        color: colors[index % colors.length],
        life: 480 + Math.random() * 460,
        maxLife: 940,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private pushFloater(x: number, y: number, text: string, color: string, size: number): void {
    this.floaters.push({
      x: this.clampX(x),
      y: clamp(y, 52 * this.layout.unit, this.layout.h - 16 * this.layout.unit),
      text,
      color,
      age: 0,
      life: FLOATER_LIFE_MS,
      size,
    });
    if (this.floaters.length > MAX_FLOATERS) {
      this.floaters.splice(0, this.floaters.length - MAX_FLOATERS);
    }
  }

  private clampX(x: number): number {
    const pad = 52 * this.layout.unit;
    return clamp(x, pad, Math.max(pad, this.layout.w - pad));
  }

  private finishRun(summary: RunSummary): void {
    this.lastSummary = summary;
    this.newRecord = isNewRecord(summary.score, this.best);
    if (summary.score > this.best) {
      this.best = summary.score;
      store.set(BEST_KEY, this.best);
    }
    this.activePointerId = null;
    this.lastPoint = null;
  }

  private pushTrail(point: { x: number; y: number }): void {
    this.trail.push({ x: point.x, y: point.y, birth: this.timeMs });
    if (this.trail.length > MAX_TRAIL) this.trail.shift();
  }

  /** Sizes the backing store; returns false until the canvas has real layout size. */
  private computeSize(): boolean {
    const canvas = this.canvas;
    if (!canvas) return false;
    const w = Math.round(canvas.clientWidth);
    const h = Math.round(canvas.clientHeight);
    if (w <= 1 || h <= 1) return false;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.sized && this.layout.w === w && this.layout.h === h && this.layout.dpr === dpr) {
      return true;
    }
    this.sized = true;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    this.layout = computeLayout(w, h, dpr);
    this.engine.setField(w, h);
    return true;
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const engine = this.engine;
    const visual: VisualState = {
      status: engine.status,
      score: engine.score,
      best: Math.max(this.best, engine.score),
      combo: engine.combo,
      lives: engine.lives,
      maxLives: engine.maxLives,
      timeLeft: engine.timeLeft,
      roundSeconds: engine.roundSeconds,
      entities: engine.entities,
      trail: this.trail,
      halves: this.halves,
      particles: this.particles,
      floaters: this.floaters,
      newRecord: this.newRecord,
      endReason: engine.endReason,
      bestCombo: engine.bestCombo,
      sliced: engine.sliced,
      missed: engine.missed,
      timeMs: this.timeMs,
      reducedMotion: this.reducedMotion,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
    };
    drawScene(ctx, this.layout, visual);
  }

  private toFieldPoint(event: PointerEvent): { x: number; y: number } | null {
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
    if (this.activePointerId !== null) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();

    if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      this.beginRun();
    }
    if (this.engine.status !== 'playing') return;

    const point = this.toFieldPoint(event);
    if (!point) return;
    const canvas = this.canvas;
    this.activePointerId = event.pointerId;
    if (canvas) {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best effort.
      }
    }
    this.lastPoint = point;
    this.pushTrail(point);
    this.engine.beginStroke();
    const comboBefore = this.engine.combo;
    const events = this.engine.slice(point.x, point.y, point.x, point.y);
    this.handleEvents(events, comboBefore);
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.activePointerId === null || event.pointerId !== this.activePointerId) return;
    event.preventDefault();
    const point = this.toFieldPoint(event);
    if (!point) return;
    const previous = this.lastPoint ?? point;
    this.pushTrail(point);
    this.lastPoint = point;
    if (this.engine.status !== 'playing') return;
    const comboBefore = this.engine.combo;
    const events = this.engine.slice(previous.x, previous.y, point.x, point.y);
    this.handleEvents(events, comboBefore);
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    this.engine.endStroke();
    this.activePointerId = null;
    this.lastPoint = null;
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

    if (key === 'enter' || key === ' ') {
      event.preventDefault();
      if (event.repeat) return;
      if (this.engine.status === 'idle' || this.engine.status === 'finished') {
        this.beginRun();
      }
      return;
    }
    if (key === 'r') {
      if (event.repeat) return;
      event.preventDefault();
      this.restartRun();
    }
  };

  private onWindowBlur = (): void => {
    this.engine.endStroke();
    this.activePointerId = null;
    this.lastPoint = null;
  };

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    let text: string;
    if (engine.status === 'idle') {
      text = `果切达人，最高分 ${this.best}，滑动切水果，按空格开始`;
    } else if (engine.status === 'finished') {
      const summary = this.lastSummary;
      text = `本局结束，得分 ${summary?.score ?? engine.score}，最高连击 ${
        summary?.bestCombo ?? engine.bestCombo
      }，最高分 ${this.best}`;
    } else if (engine.status === 'paused') {
      text = '游戏已暂停';
    } else {
      text = `得分 ${engine.score}，剩余 ${Math.ceil(engine.timeLeft)} 秒，生命 ${engine.lives}`;
    }
    if (element.textContent !== text) element.textContent = text;
  }
}
