import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { LaneRacerEngine, type LaneRacerEvent, type RunSummary, type TrafficKind } from './engine';
import {
  computeLayout,
  drawScene,
  type Particle,
  type TrackLayout,
  type VisualState,
} from './renderer';
import {
  BEST_KEY,
  EMPTY_BEST,
  isNewRecord,
  mergeBest,
  sanitizeBest,
  type BestRecord,
} from './stats';
import './styles.css';

const store = storage.game('lane-racer');
const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 190;
const HIT_FLASH_MS = 340;
const SHAKE_MS = 300;
const BANNER_MS = 1600;
const SWIPE_PX = 24;

const KIND_COLORS: Record<TrafficKind, string> = {
  sedan: '#a78bfa',
  coupe: '#fbbf24',
  van: '#34d399',
  truck: '#f59e0b',
};

/** Canvas 2D neon lane racer with keyboard, tap, swipe and touch-button steering. */
export class LaneRacerGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private touchWrap: HTMLDivElement | null = null;
  private leftButton: HTMLButtonElement | null = null;
  private rightButton: HTMLButtonElement | null = null;

  private engine = new LaneRacerEngine();
  private best: BestRecord = { ...EMPTY_BEST };
  private lastSummary: RunSummary | null = null;
  private newRecord = false;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private layout: TrackLayout = computeLayout(360, 640, 1, 34);
  private particles: Particle[] = [];
  private visualTimeMs = 0;
  private hitFlashMs = 0;
  private shakeMs = 0;
  private shakeX = 0;
  private shakeY = 0;
  private bannerText = '';
  private bannerMs = 0;

  private pointerId: number | null = null;
  private pointerStartX = 0;
  private pointerStartY = 0;
  private pointerMoved = false;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.engine = new LaneRacerEngine();
    this.best = sanitizeBest(store.get<unknown>(BEST_KEY, null));
    this.lastSummary = null;
    this.newRecord = false;
    this.resetEffects();
    this.pointerId = null;

    const root = document.createElement('div');
    root.className = 'lr-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '霓虹车道');

    const canvas = document.createElement('canvas');
    canvas.className = 'lr-canvas';
    canvas.setAttribute('aria-label', '霓虹车道赛道');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const touchControls = this.buildTouchControls();
    root.appendChild(touchControls);

    const statusEl = document.createElement('div');
    statusEl.className = 'lr-sr';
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
    this.toolbar = toolbar;
    this.statusEl = statusEl;
    this.touchWrap = touchControls;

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

    this.leftButton?.addEventListener('pointerdown', this.onLeftButtonDown);
    this.rightButton?.addEventListener('pointerdown', this.onRightButtonDown);
    this.leftButton?.addEventListener('contextmenu', this.onContextMenu);
    this.rightButton?.addEventListener('contextmenu', this.onContextMenu);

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
    this.engine.pause();
    this.pointerId = null;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.pointerId = null;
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
    window.removeEventListener('blur', this.onWindowBlur);
    const canvas = this.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('pointermove', this.onPointerMove);
      canvas.removeEventListener('pointerup', this.onPointerUp);
      canvas.removeEventListener('pointercancel', this.onPointerUp);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.leftButton?.removeEventListener('pointerdown', this.onLeftButtonDown);
    this.rightButton?.removeEventListener('pointerdown', this.onRightButtonDown);
    this.leftButton?.removeEventListener('contextmenu', this.onContextMenu);
    this.rightButton?.removeEventListener('contextmenu', this.onContextMenu);
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.toolbar = null;
    this.statusEl = null;
    this.touchWrap = null;
    this.leftButton = null;
    this.rightButton = null;
    this.pointerId = null;
    this.particles = [];
    this.lastSummary = null;
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'lr-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '霓虹车道工具栏');

    const brand = document.createElement('span');
    brand.className = 'lr-brand';
    brand.textContent = '霓虹车道';
    toolbar.appendChild(brand);

    const right = document.createElement('div');
    right.className = 'lr-toolbar-right';

    const hint = document.createElement('span');
    hint.className = 'lr-hint';
    hint.textContent = '← → / A D 变道 · 点击左右半屏';
    right.appendChild(hint);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'lr-restart-btn';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新开始');
    restart.addEventListener('click', this.onRestartClick);
    right.appendChild(restart);

    toolbar.appendChild(right);
    return toolbar;
  }

  private buildTouchControls(): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'lr-touch';

    const left = document.createElement('button');
    left.type = 'button';
    left.className = 'lr-touch-btn lr-touch-left';
    left.textContent = '◀';
    left.setAttribute('aria-label', '向左变道');
    wrap.appendChild(left);

    const right = document.createElement('button');
    right.type = 'button';
    right.className = 'lr-touch-btn lr-touch-right';
    right.textContent = '▶';
    right.setAttribute('aria-label', '向右变道');
    wrap.appendChild(right);

    this.leftButton = left;
    this.rightButton = right;
    return wrap;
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

  /** Starts a run from idle / finished, or restarts a live run. */
  private beginRun(): void {
    if (this.destroyed || this.paused) return;
    const fromIdle = this.engine.status === 'idle';
    if (fromIdle) this.engine.start();
    else this.engine.restart();
    this.afterRunReset();
    sound.play(fromIdle ? 'select' : 'click');
    this.updateAriaStatus();
    this.render();
  }

  /** Restarts unconditionally (R key / toolbar), also while a run is live. */
  private restartRun(): void {
    if (this.destroyed || this.paused) return;
    this.engine.restart();
    this.afterRunReset();
    sound.play('click');
    this.updateAriaStatus();
    this.render();
  }

  private afterRunReset(): void {
    this.lastSummary = null;
    this.newRecord = false;
    this.pointerId = null;
    this.resetEffects();
  }

  private resetEffects(): void {
    this.particles = [];
    this.hitFlashMs = 0;
    this.shakeMs = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.bannerText = '';
    this.bannerMs = 0;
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
    this.visualTimeMs += dtMs;
    this.decayEffects(dtMs);
    this.updateParticles(dtMs);
    this.updateShake();

    const engine = this.engine;
    if (engine.status !== 'playing') return;

    const events = engine.update(dtMs / 1000);
    if (events.length > 0) this.processEvents(events);
  }

  private decayEffects(dtMs: number): void {
    this.hitFlashMs = Math.max(0, this.hitFlashMs - dtMs);
    this.bannerMs = Math.max(0, this.bannerMs - dtMs);
    this.shakeMs = Math.max(0, this.shakeMs - dtMs);
  }

  private updateShake(): void {
    if (this.shakeMs <= 0 || this.reducedMotion) {
      this.shakeX = 0;
      this.shakeY = 0;
      return;
    }
    const amplitude = 6 * (this.shakeMs / SHAKE_MS);
    this.shakeX = (Math.random() * 2 - 1) * amplitude;
    this.shakeY = (Math.random() * 2 - 1) * amplitude;
  }

  private updateParticles(dtMs: number): void {
    if (this.particles.length === 0) return;
    const drag = Math.exp(-dtMs / 400);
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

  private spawnBurst(
    x: number,
    y: number,
    color: string,
    count: number,
    speed: number,
    lifeMs = 520,
  ): void {
    const total = this.reducedMotion ? Math.max(1, Math.round(count * 0.3)) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const magnitude = speed * (0.3 + Math.random() * 0.85);
      const maxLife = lifeMs * (0.6 + Math.random() * 0.7);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * magnitude,
        vy: Math.sin(angle) * magnitude,
        life: maxLife,
        maxLife,
        size: 1.6 + Math.random() * 2.6,
        color,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private processEvents(events: LaneRacerEvent[]): void {
    let announce = false;
    for (const event of events) {
      switch (event.type) {
        case 'stage-up': {
          announce = true;
          this.bannerText = `第 ${event.stage} 段 · ${event.lanes} 车道`;
          this.bannerMs = BANNER_MS;
          sound.play('wave');
          break;
        }
        case 'graze': {
          announce = true;
          this.spawnBurst(event.x, event.y, '#fde68a', 4, 120, 300);
          this.spawnBurst(event.x, event.y, '#f8fafc', 2, 70, 240);
          sound.play('tick');
          break;
        }
        case 'hit': {
          announce = true;
          this.hitFlashMs = HIT_FLASH_MS;
          this.shakeMs = SHAKE_MS;
          this.spawnBurst(event.x, event.y, KIND_COLORS[event.kind], 28, 340);
          this.spawnBurst(event.x, event.y, '#f8fafc', 10, 190, 380);
          this.spawnBurst(event.x, event.y, '#fb7185', 12, 240, 620);
          sound.play('hit');
          break;
        }
        case 'game-over': {
          announce = true;
          this.finishRun(event.summary);
          sound.play(this.newRecord ? 'win' : 'lose');
          break;
        }
        default:
          break;
      }
    }
    if (announce) this.updateAriaStatus();
  }

  private finishRun(summary: RunSummary): void {
    this.lastSummary = summary;
    const previous = this.best;
    this.newRecord = isNewRecord(summary.score, summary.distance, previous);
    this.best = mergeBest(previous, { score: summary.score, distance: summary.distance });
    store.set(BEST_KEY, this.best);
  }

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    let text: string;
    if (engine.status === 'idle') {
      text = `霓虹车道，最高分 ${this.best.score}，最远 ${this.best.distance} 米，按空格开始`;
    } else if (engine.status === 'finished') {
      const summary = this.lastSummary;
      text = `撞车了，得分 ${summary?.score ?? engine.score}，行驶 ${
        summary?.distance ?? engine.distanceMeters
      } 米，擦车 ${summary?.grazes ?? engine.state.grazes} 次，最高分 ${this.best.score}`;
    } else if (engine.status === 'paused') {
      text = '游戏已暂停';
    } else {
      text = `速度 ${engine.speedKmh} 公里每小时，行驶 ${engine.distanceMeters} 米，得分 ${engine.score}，当前第 ${engine.player.lane + 1} 车道`;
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
    const toolbarH = this.toolbar ? Math.round(this.toolbar.getBoundingClientRect().height) : 34;
    this.layout = computeLayout(w, h, dpr, toolbarH);
    this.positionTouchControls();
  }

  /** Keeps the touch buttons beside the track in short landscape layouts. */
  private positionTouchControls(): void {
    const wrap = this.touchWrap;
    if (!wrap) return;
    const buttonSize = 64;
    const gap = 4;
    const left = Math.max(10, Math.round(this.layout.fieldX - buttonSize - gap));
    const right = Math.max(
      10,
      Math.round(this.layout.w - (this.layout.fieldX + this.layout.fieldW) - buttonSize - gap),
    );
    wrap.style.paddingLeft = `${left}px`;
    wrap.style.paddingRight = `${right}px`;
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const visual: VisualState = {
      particles: this.particles,
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      highScore: this.best.score,
      bestDistance: this.best.distance,
      newRecord: this.newRecord,
      summary: this.lastSummary,
      hitFlash: this.hitFlashMs / HIT_FLASH_MS,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      bannerText: this.bannerText,
      bannerTimer: this.bannerMs / BANNER_MS,
    };
    drawScene(ctx, this.layout, this.engine, visual);
  }

  private shiftLane(direction: number): void {
    if (this.destroyed || this.paused) return;
    if (this.engine.status !== 'playing') return;
    if (this.engine.changeLane(direction)) sound.play('move');
    this.render();
  }

  private gestureStart(): void {
    if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      this.beginRun();
    }
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();

    if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      // The pointer that starts the run never steers; the next tap / swipe does.
      this.beginRun();
      return;
    }
    if (this.engine.status !== 'playing') return;

    this.pointerId = event.pointerId;
    this.pointerStartX = event.clientX;
    this.pointerStartY = event.clientY;
    this.pointerMoved = false;
    const canvas = this.canvas;
    if (canvas) {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best effort.
      }
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.pointerId !== event.pointerId) return;
    if (this.engine.status !== 'playing') return;
    const dx = event.clientX - this.pointerStartX;
    const dy = event.clientY - this.pointerStartY;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy)) return;
    event.preventDefault();
    this.pointerMoved = true;
    this.pointerStartX = event.clientX;
    this.pointerStartY = event.clientY;
    this.shiftLane(dx < 0 ? -1 : 1);
  };

  private onPointerUp = (event: PointerEvent): void => {
    const wasTracked = this.pointerId === event.pointerId;
    if (wasTracked) this.pointerId = null;
    if (this.destroyed || this.paused) return;
    if (!wasTracked || this.pointerMoved) return;
    if (this.engine.status !== 'playing') return;
    const canvas = this.canvas;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const center = rect.left + this.layout.fieldX + this.layout.fieldW / 2;
    this.shiftLane(event.clientX < center ? -1 : 1);
  };

  private onLeftButtonDown = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    if (this.destroyed || this.paused) return;
    this.gestureStart();
    this.shiftLane(-1);
  };

  private onRightButtonDown = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    if (this.destroyed || this.paused) return;
    this.gestureStart();
    this.shiftLane(1);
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

    if (key === 'arrowleft' || key === 'a') {
      event.preventDefault();
      if (event.repeat) return;
      this.shiftLane(-1);
      return;
    }
    if (key === 'arrowright' || key === 'd') {
      event.preventDefault();
      if (event.repeat) return;
      this.shiftLane(1);
      return;
    }
    if (key === ' ' || key === 'enter' || key === 'arrowup' || key === 'w') {
      event.preventDefault();
      if (event.repeat) return;
      if (this.engine.status === 'idle' || this.engine.status === 'finished') {
        this.beginRun();
      }
      return;
    }
    if (key === 'r') {
      event.preventDefault();
      if (event.repeat) return;
      this.restartRun();
    }
  };

  private onWindowBlur = (): void => {
    this.pointerId = null;
    this.pointerMoved = false;
  };
}
