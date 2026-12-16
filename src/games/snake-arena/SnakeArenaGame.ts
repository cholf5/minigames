import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { SnakeArenaEngine, type DeathCause, type RunSummary, type SnakeEvent } from './engine';
import {
  computeLayout,
  drawScene,
  type ArenaLayout,
  type Particle,
  type VisualState,
} from './renderer';
import { BEST_KEY, isNewRecord, sanitizeBestScore } from './stats';
import './styles.css';

const store = storage.game('snake-arena');
const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 170;
const BANNER_MS = 1400;
const SHAKE_MS = 300;
const DEATH_FLASH_MS = 420;
const EAT_FLASH_MS = 180;
const SHIELD_PULSE_MS = 620;
const SWIPE_PX = 22;

/** Canvas 2D neon snake arena with keyboard, swipe and touch-dpad control. */
export class SnakeArenaGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private touchWrap: HTMLDivElement | null = null;
  private touchButtons: HTMLButtonElement[] = [];

  private engine = new SnakeArenaEngine();
  private best = 0;
  private lastSummary: RunSummary | null = null;
  private newRecord = false;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private layout: ArenaLayout = computeLayout(360, 640, 1, 34);
  private particles: Particle[] = [];
  private visualTimeMs = 0;
  private bannerText = '';
  private bannerMs = 0;
  private eatFlashMs = 0;
  private deathFlashMs = 0;
  private shieldPulseMs = 0;
  private shakeMs = 0;
  private shakeX = 0;
  private shakeY = 0;

  private pointerId: number | null = null;
  private pointerStartX = 0;
  private pointerStartY = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.engine = new SnakeArenaEngine();
    this.best = sanitizeBestScore(store.get<unknown>(BEST_KEY, 0));
    this.lastSummary = null;
    this.newRecord = false;
    this.resetEffects();
    this.pointerId = null;

    const root = document.createElement('div');
    root.className = 'sa-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '霓虹蛇王');

    const canvas = document.createElement('canvas');
    canvas.className = 'sa-canvas';
    canvas.setAttribute('aria-label', '霓虹蛇王竞技场');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const touchControls = this.buildTouchControls();
    root.appendChild(touchControls);

    const statusEl = document.createElement('div');
    statusEl.className = 'sa-sr';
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
    for (const button of this.touchButtons) {
      button.addEventListener('pointerdown', this.onTouchButtonDown);
      button.addEventListener('contextmenu', this.onContextMenu);
    }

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
    this.updateAriaStatus();
    this.render();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.pointerId = null;
    this.updateAriaStatus();
    this.render();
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
    for (const button of this.touchButtons) {
      button.removeEventListener('pointerdown', this.onTouchButtonDown);
      button.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.toolbar = null;
    this.statusEl = null;
    this.touchWrap = null;
    this.touchButtons = [];
    this.pointerId = null;
    this.particles = [];
    this.lastSummary = null;
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'sa-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '霓虹蛇王工具栏');

    const brand = document.createElement('span');
    brand.className = 'sa-brand';
    brand.textContent = '霓虹蛇王';
    toolbar.appendChild(brand);

    const right = document.createElement('div');
    right.className = 'sa-toolbar-right';

    const hint = document.createElement('span');
    hint.className = 'sa-hint';
    hint.textContent = '方向键 / WASD · 滑动转向';
    right.appendChild(hint);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'sa-restart-btn';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新开始');
    restart.addEventListener('click', this.onRestartClick);
    right.appendChild(restart);

    toolbar.appendChild(right);
    return toolbar;
  }

  private buildTouchControls(): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'sa-touch';
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', '方向控制');

    const defs: Array<{ key: string; label: string; name: string; dx: number; dy: number }> = [
      { key: 'up', label: '▲', name: '向上', dx: 0, dy: -1 },
      { key: 'left', label: '◀', name: '向左', dx: -1, dy: 0 },
      { key: 'right', label: '▶', name: '向右', dx: 1, dy: 0 },
      { key: 'down', label: '▼', name: '向下', dx: 0, dy: 1 },
    ];
    this.touchButtons = [];
    for (const def of defs) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `sa-touch-btn sa-touch-${def.key}`;
      button.textContent = def.label;
      button.setAttribute('aria-label', def.name);
      button.dataset.dx = String(def.dx);
      button.dataset.dy = String(def.dy);
      wrap.appendChild(button);
      this.touchButtons.push(button);
    }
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
    this.bannerText = '';
    this.bannerMs = 0;
    this.eatFlashMs = 0;
    this.deathFlashMs = 0;
    this.shieldPulseMs = 0;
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
    this.bannerMs = Math.max(0, this.bannerMs - dtMs);
    this.eatFlashMs = Math.max(0, this.eatFlashMs - dtMs);
    this.deathFlashMs = Math.max(0, this.deathFlashMs - dtMs);
    this.shieldPulseMs = Math.max(0, this.shieldPulseMs - dtMs);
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

  private processEvents(events: SnakeEvent[]): void {
    let announce = false;
    for (const event of events) {
      switch (event.type) {
        case 'eat': {
          announce = true;
          this.eatFlashMs = EAT_FLASH_MS;
          if (event.kind === 'gold') {
            this.bannerText = `金色果实 +${event.points} · 冲刺`;
            this.bannerMs = BANNER_MS;
            this.spawnBurst(event.x, event.y, '#fbbf24', 20, 250);
            this.spawnBurst(event.x, event.y, '#fff7ed', 8, 160, 380);
            sound.play('powerup');
          } else {
            this.spawnBurst(event.x, event.y, '#fb7185', 15, 210);
            this.spawnBurst(event.x, event.y, '#fff1f2', 6, 130, 360);
            sound.play('score');
          }
          break;
        }
        case 'powerup': {
          announce = true;
          this.bannerText = '护盾就绪 · 可挡一次撞击';
          this.bannerMs = BANNER_MS;
          this.shieldPulseMs = SHIELD_PULSE_MS;
          this.spawnBurst(event.x, event.y, '#c084fc', 18, 220);
          this.spawnBurst(event.x, event.y, '#f3e8ff', 7, 140, 400);
          sound.play('powerup');
          break;
        }
        case 'shield-absorb': {
          announce = true;
          this.bannerText = '护盾抵消了撞击';
          this.bannerMs = BANNER_MS;
          this.shieldPulseMs = SHIELD_PULSE_MS;
          this.shakeMs = SHAKE_MS;
          this.spawnBurst(event.x, event.y, '#c084fc', 24, 300);
          this.spawnBurst(event.x, event.y, '#f8fafc', 9, 190, 360);
          sound.play('hit');
          break;
        }
        case 'game-over': {
          announce = true;
          this.finishRun(event.summary, event.cause, event.x, event.y);
          break;
        }
        default:
          break;
      }
    }
    if (announce) this.updateAriaStatus();
  }

  private finishRun(summary: RunSummary, cause: DeathCause, x: number, y: number): void {
    this.lastSummary = summary;
    this.newRecord = isNewRecord(summary.score, this.best);
    if (summary.score > this.best) {
      this.best = summary.score;
      store.set(BEST_KEY, this.best);
    }
    this.deathFlashMs = DEATH_FLASH_MS;
    this.shakeMs = SHAKE_MS;
    this.spawnBurst(x, y, cause === 'self' ? '#fb7185' : '#f43f5e', 26, 320);
    this.spawnBurst(x, y, '#f8fafc', 10, 190, 420);
    sound.play(this.newRecord ? 'win' : 'lose');
  }

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    const state = engine.state;
    let text: string;
    if (engine.status === 'idle') {
      text = `霓虹蛇王，最高分 ${this.best}，按空格开始`;
    } else if (engine.status === 'finished') {
      const summary = this.lastSummary;
      const cause = state.deathCause === 'self' ? '撞到自己' : '撞到障碍';
      text = `游戏结束，${cause}，得分 ${summary?.score ?? engine.score}，长度 ${
        summary?.length ?? engine.length
      }，最高分 ${this.best}`;
    } else if (engine.status === 'paused') {
      text = '游戏已暂停';
    } else {
      text = `得分 ${engine.score}，长度 ${engine.length}，速度 ${engine.speed.toFixed(
        0,
      )}，最高分 ${this.best}`;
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

  /**
   * In wide short layouts the arena leaves a free column to its right; park the virtual
   * d-pad there instead of covering the playfield. Portrait keeps it bottom-centred.
   */
  private positionTouchControls(): void {
    const wrap = this.touchWrap;
    if (!wrap) return;
    if (typeof window.getComputedStyle !== 'function') return;
    if (window.getComputedStyle(wrap).display === 'none') return;
    const layout = this.layout;
    const width = wrap.offsetWidth;
    const space = layout.w - (layout.fieldX + layout.fieldSize);
    if (layout.sideHud && width > 0 && space > width + 20) {
      wrap.style.left = `${Math.round(layout.fieldX + layout.fieldSize + (space - width) / 2)}px`;
      wrap.style.right = 'auto';
      wrap.style.top = `${Math.round(layout.fieldY + layout.fieldSize / 2)}px`;
      wrap.style.bottom = 'auto';
      wrap.style.transform = 'translateY(-50%)';
      return;
    }
    wrap.style.left = '50%';
    wrap.style.right = 'auto';
    wrap.style.top = 'auto';
    wrap.style.bottom = '';
    wrap.style.transform = 'translateX(-50%)';
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const engine = this.engine;
    const visual: VisualState = {
      particles: this.particles,
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      highScore: this.best,
      newRecord: this.newRecord,
      summary: this.lastSummary,
      deathCause: engine.state.deathCause,
      shieldPulse: this.shieldPulseMs / SHIELD_PULSE_MS,
      eatFlash: this.eatFlashMs / EAT_FLASH_MS,
      deathFlash: this.deathFlashMs / DEATH_FLASH_MS,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      bannerText: this.bannerText,
      bannerTimer: this.bannerMs / BANNER_MS,
      shield: engine.state.shield,
      surge: engine.state.surge,
      speed: engine.speed,
      paused: this.paused,
    };
    drawScene(ctx, this.layout, engine, visual);
  }

  private steerDirection(dx: number, dy: number): void {
    if (this.destroyed || this.paused) return;
    if (this.engine.status !== 'playing') return;
    if (this.engine.steer(dx, dy)) this.render();
  }

  private gestureStart(): void {
    if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      this.beginRun();
    }
  }

  private onTouchButtonDown = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    if (this.destroyed || this.paused) return;
    const button = event.currentTarget as HTMLElement | null;
    const dx = Number(button?.dataset.dx ?? 0);
    const dy = Number(button?.dataset.dy ?? 0);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.gestureStart();
    this.steerDirection(dx, dy);
  };

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();

    if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      // The pointer that starts the run never steers; the next swipe does.
      this.beginRun();
      return;
    }
    if (this.engine.status !== 'playing') return;

    this.pointerId = event.pointerId;
    this.pointerStartX = event.clientX;
    this.pointerStartY = event.clientY;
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
    if (Math.hypot(dx, dy) < SWIPE_PX) return;
    event.preventDefault();
    this.pointerStartX = event.clientX;
    this.pointerStartY = event.clientY;
    if (Math.abs(dx) >= Math.abs(dy)) this.steerDirection(dx > 0 ? 1 : -1, 0);
    else this.steerDirection(0, dy > 0 ? 1 : -1);
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.pointerId === event.pointerId) this.pointerId = null;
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

    let dx = 0;
    let dy = 0;
    if (key === 'arrowup' || key === 'w') dy = -1;
    else if (key === 'arrowdown' || key === 's') dy = 1;
    else if (key === 'arrowleft' || key === 'a') dx = -1;
    else if (key === 'arrowright' || key === 'd') dx = 1;

    if (dx !== 0 || dy !== 0) {
      event.preventDefault();
      if (event.repeat) return;
      this.steerDirection(dx, dy);
      return;
    }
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
      this.restartRun();
    }
  };

  private onWindowBlur = (): void => {
    this.pointerId = null;
  };
}
