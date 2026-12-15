import { achievements, sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { endlessRunnerControlCue, endlessRunnerEventCues } from '../soundCues';
import { endlessRunnerDistanceReachedEvent } from '../milestoneEvents';
import {
  GROUND_Y,
  EndlessRunnerEngine,
  type ObstacleKind,
  type RunSummary,
  type RunnerEvent,
} from './engine';
import {
  computeLayout,
  drawScene,
  type Particle,
  type RunnerLayout,
  type VisualState,
} from './renderer';
import {
  HIGH_SCORE_KEY,
  STATS_KEY,
  isNewRecord,
  mergeRunStats,
  sanitizeHighScore,
  sanitizeStats,
  type RunnerStats,
} from './stats';

const store = storage.game('endless-runner');
const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 170;
const HIT_FLASH_MS = 340;
const SHAKE_MS = 300;
const BANNER_MS = 1500;
const SWIPE_DOWN_PX = 34;

const HAZARD_COLORS: Record<ObstacleKind, string> = {
  crate: '#c4b5fd',
  spike: '#fb7185',
  beam: '#fbbf24',
  drone: '#f87171',
  wall: '#818cf8',
};

/** Canvas 2D star-dust endless runner with keyboard, mouse and touch control. */
export class EndlessRunnerGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new EndlessRunnerEngine();
  private highScore = 0;
  private stats: RunnerStats = { bestDistance: 0, runs: 0, totalCoins: 0 };
  private lastSummary: RunSummary | null = null;
  private newRecord = false;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private layout: RunnerLayout = computeLayout(800, 800, 1, 40);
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
  private swipeHandled = false;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.engine = new EndlessRunnerEngine();
    this.highScore = sanitizeHighScore(store.get<unknown>(HIGH_SCORE_KEY, 0));
    this.stats = sanitizeStats(store.get<unknown>(STATS_KEY, null));
    this.lastSummary = null;
    this.newRecord = false;
    this.resetEffects();
    this.pointerId = null;

    const root = document.createElement('div');
    root.className = 'er-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '星尘快跑');

    const canvas = document.createElement('canvas');
    canvas.className = 'er-canvas';
    canvas.setAttribute('aria-label', '星尘快跑跑道');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const touchControls = this.buildTouchControls();
    root.appendChild(touchControls);

    const statusEl = document.createElement('div');
    statusEl.className = 'er-sr';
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
    this.engine.pause();
    this.engine.clearInput();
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
    this.engine.clearInput();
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
    window.removeEventListener('keyup', this.onKeyUp);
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
    this.toolbar = null;
    this.statusEl = null;
    this.pointerId = null;
    this.particles = [];
    this.lastSummary = null;
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'er-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '星尘快跑工具栏');

    const brand = document.createElement('span');
    brand.className = 'er-brand';
    brand.textContent = '星尘快跑';
    toolbar.appendChild(brand);

    const right = document.createElement('div');
    right.className = 'er-toolbar-right';

    const hint = document.createElement('span');
    hint.className = 'er-hint';
    hint.textContent = '空格 跳跃 · ↓ 滑铲 · 点按 / 滑动';
    right.appendChild(hint);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'er-restart-btn';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新开始');
    restart.addEventListener('click', this.onRestartClick);
    right.appendChild(restart);

    toolbar.appendChild(right);
    return toolbar;
  }

  private buildTouchControls(): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'er-touch';

    const slide = document.createElement('button');
    slide.type = 'button';
    slide.className = 'er-touch-btn er-touch-slide';
    slide.textContent = '滑铲';
    slide.setAttribute('aria-label', '滑铲');
    slide.addEventListener('pointerdown', this.onSlideButtonDown);
    slide.addEventListener('pointerup', this.onSlideButtonUp);
    slide.addEventListener('pointercancel', this.onSlideButtonUp);
    slide.addEventListener('pointerleave', this.onSlideButtonUp);
    slide.addEventListener('contextmenu', this.onContextMenu);
    wrap.appendChild(slide);

    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'er-touch-btn er-touch-jump';
    jump.textContent = '跳跃';
    jump.setAttribute('aria-label', '跳跃');
    jump.addEventListener('pointerdown', this.onJumpButtonDown);
    jump.addEventListener('pointerup', this.onJumpButtonUp);
    jump.addEventListener('pointercancel', this.onJumpButtonUp);
    jump.addEventListener('pointerleave', this.onJumpButtonUp);
    jump.addEventListener('contextmenu', this.onContextMenu);
    wrap.appendChild(jump);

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
    const action = this.engine.status === 'idle' ? 'start' : 'restart';
    if (this.engine.status === 'idle') this.engine.start();
    else this.engine.restart();
    this.afterRunReset();
    sound.play(endlessRunnerControlCue(action));
    this.updateAriaStatus();
    this.render();
  }

  /** Restarts unconditionally (R key / toolbar), also while a run is live. */
  private restartRun(): void {
    if (this.destroyed || this.paused) return;
    const action = this.engine.status === 'idle' ? 'start' : 'restart';
    this.engine.restart();
    this.afterRunReset();
    sound.play(endlessRunnerControlCue(action));
    this.updateAriaStatus();
    this.render();
  }

  private afterRunReset(): void {
    this.lastSummary = null;
    this.newRecord = false;
    this.engine.clearInput();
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
    const drag = Math.exp(-dtMs / 420);
    const next: Particle[] = [];
    for (const particle of this.particles) {
      particle.life -= dtMs;
      if (particle.life <= 0) continue;
      particle.x += (particle.vx * dtMs) / 1000;
      particle.y += (particle.vy * dtMs) / 1000;
      particle.vx *= drag;
      particle.vy = particle.vy * drag + (particle.kind === 'dust' ? 24 : 0) * (dtMs / 1000);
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
    lifeMs = 480,
    kind: Particle['kind'] = 'spark',
  ): void {
    const total = this.reducedMotion ? Math.max(1, Math.round(count * 0.3)) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const magnitude = speed * (0.3 + Math.random() * 0.8);
      const maxLife = lifeMs * (0.6 + Math.random() * 0.7);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * magnitude,
        vy: Math.sin(angle) * magnitude - (kind === 'dust' ? 40 : 0),
        life: maxLife,
        maxLife,
        size: (kind === 'dust' ? 2.4 : 1.6) + Math.random() * 2.4,
        color,
        kind,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private processEvents(events: RunnerEvent[]): void {
    for (const cue of endlessRunnerEventCues(events)) sound.play(cue);
    let announce = false;
    for (const event of events) {
      switch (event.type) {
        case 'jump': {
          if (!event.double) {
            this.spawnBurst(this.engine.player.x - 10, GROUND_Y - 4, '#cbd5e1', 5, 80, 320, 'dust');
          }
          break;
        }
        case 'land': {
          const count = event.impact > 1100 ? 8 : 5;
          this.spawnBurst(this.engine.player.x, GROUND_Y - 2, '#e2e8f0', count, 110, 380, 'dust');
          break;
        }
        case 'coin': {
          this.spawnBurst(event.x, event.y, '#fde047', 9, 150, 420);
          this.spawnBurst(event.x, event.y, '#fff7ed', 3, 80, 300);
          break;
        }
        case 'stage-up': {
          announce = true;
          this.bannerText = `阶段 ${event.stage} · 加速`;
          this.bannerMs = BANNER_MS;
          break;
        }
        case 'hit': {
          announce = true;
          this.hitFlashMs = HIT_FLASH_MS;
          this.shakeMs = SHAKE_MS;
          this.spawnBurst(
            event.x,
            event.y,
            HAZARD_COLORS[event.kind],
            event.kind === 'wall' ? 30 : 24,
            320,
          );
          this.spawnBurst(event.x, event.y, '#f8fafc', 8, 180, 360);
          break;
        }
        case 'game-over': {
          announce = true;
          this.finishRun(event.summary);
          break;
        }
        case 'slide': {
          this.spawnBurst(this.engine.player.x - 18, GROUND_Y - 3, '#a5f3fc', 4, 90, 280, 'dust');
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
    achievements.reportGameEvent(endlessRunnerDistanceReachedEvent(summary.distance));
    this.newRecord =
      isNewRecord(summary.score, this.highScore) || summary.distance > this.stats.bestDistance;
    if (summary.score > this.highScore) {
      this.highScore = summary.score;
      store.set(HIGH_SCORE_KEY, this.highScore);
    }
    this.stats = mergeRunStats(this.stats, {
      distance: summary.distance,
      coins: summary.coins,
    });
    store.set(STATS_KEY, this.stats);
  }

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    let text: string;
    if (engine.status === 'idle') {
      text = `星尘快跑，最高分 ${this.highScore}，按空格或点按开始`;
    } else if (engine.status === 'finished') {
      const summary = this.lastSummary;
      text = `本次奔跑结束，得分 ${summary?.score ?? engine.score}，距离 ${
        summary?.distance ?? engine.distanceMeters
      } 米，星币 ${summary?.coins ?? engine.state.coinCount}，最高分 ${this.highScore}`;
    } else if (engine.status === 'paused') {
      text = '游戏已暂停';
    } else {
      text = `得分 ${engine.score}，距离 ${engine.distanceMeters} 米，星币 ${engine.state.coinCount}，阶段 ${engine.state.stage}`;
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
    const toolbarH = this.toolbar ? Math.round(this.toolbar.getBoundingClientRect().height) : 40;
    this.layout = computeLayout(w, h, dpr, toolbarH);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const visual: VisualState = {
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      particles: this.particles,
      highScore: this.highScore,
      bestDistance: this.stats.bestDistance,
      newRecord: this.newRecord,
      summary: this.lastSummary,
      bannerText: this.bannerText,
      bannerTimer: this.bannerMs / BANNER_MS,
      hitFlash: this.hitFlashMs / HIT_FLASH_MS,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
    };
    drawScene(ctx, this.layout, this.engine, visual);
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();

    const status = this.engine.status;
    if (status === 'idle' || status === 'finished') {
      this.beginRun();
      return;
    }
    if (status !== 'playing') return;

    if (event.pointerType === 'mouse') {
      this.engine.pressJump();
      return;
    }

    this.pointerId = event.pointerId;
    this.pointerStartX = event.clientX;
    this.pointerStartY = event.clientY;
    this.swipeHandled = false;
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
    if (!this.swipeHandled && dy > SWIPE_DOWN_PX && Math.abs(dy) > Math.abs(dx)) {
      this.swipeHandled = true;
      event.preventDefault();
      this.engine.pressSlide();
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.pointerId !== event.pointerId) return;
    this.pointerId = null;
    if (this.destroyed || this.paused) return;
    if (this.engine.status !== 'playing') return;
    if (this.swipeHandled) {
      this.engine.releaseSlide();
      return;
    }
    this.engine.pressJump();
    this.engine.releaseJump();
  };

  private onJumpButtonDown = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    if (this.destroyed || this.paused) return;
    if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      this.beginRun();
      return;
    }
    this.engine.pressJump();
  };

  private onJumpButtonUp = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    if (this.destroyed || this.paused) return;
    this.engine.releaseJump();
  };

  private onSlideButtonDown = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    if (this.destroyed || this.paused) return;
    if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      this.beginRun();
      return;
    }
    this.engine.pressSlide();
  };

  private onSlideButtonUp = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    if (this.destroyed || this.paused) return;
    this.engine.releaseSlide();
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

    if (key === ' ' || key === 'enter' || key === 'arrowup' || key === 'w') {
      event.preventDefault();
      if (event.repeat) return;
      if (this.engine.status === 'idle' || this.engine.status === 'finished') {
        this.beginRun();
        return;
      }
      this.engine.pressJump();
      return;
    }
    if (key === 'arrowdown' || key === 's') {
      event.preventDefault();
      if (event.repeat) return;
      if (this.engine.status !== 'playing') return;
      this.engine.pressSlide();
      return;
    }
    if (key === 'r') {
      if (event.repeat) return;
      this.restartRun();
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    const key = event.key.toLowerCase();
    if (key === ' ' || key === 'enter' || key === 'arrowup' || key === 'w') {
      this.engine.releaseJump();
    } else if (key === 'arrowdown' || key === 's') {
      this.engine.releaseSlide();
    }
  };

  private onWindowBlur = (): void => {
    this.engine.clearInput();
    this.pointerId = null;
  };
}
