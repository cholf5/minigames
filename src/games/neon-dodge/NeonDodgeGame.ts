import { achievements, sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { neonDodgeWaveReachedEvent } from '../milestoneEvents';
import { neonDodgeControlCue, neonDodgeEventCues } from '../soundCues';
import { NeonDodgeEngine, type NeonEvent, type RunSummary } from './engine';
import {
  computeLayout,
  drawScene,
  pointerToField,
  type FieldLayout,
  type Particle,
  type TrailPoint,
  type VisualState,
} from './renderer';
import { HIGH_SCORE_KEY, isNewRecord, sanitizeHighScore } from './stats';

const store = storage.game('neon-dodge');
const MAX_FRAME_MS = 50;
const MAX_TRAIL = 18;
const MAX_PARTICLES = 180;
const HIT_FLASH_MS = 320;
const SHIELD_PULSE_MS = 700;
const SHAKE_MS = 280;
const BANNER_MS = 1500;

/** Canvas 2D neon dodge arena with keyboard, mouse and touch control. */
export class NeonDodgeGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new NeonDodgeEngine();
  private highScore = 0;
  private lastSummary: RunSummary | null = null;
  private newRecord = false;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private layout: FieldLayout = computeLayout(360, 640, 1, 40);
  private readonly keysDown = new Set<string>();
  private activePointerId: number | null = null;
  private pointerOffsetX = 0;
  private pointerOffsetY = 0;

  private trail: TrailPoint[] = [];
  private particles: Particle[] = [];
  private facing = 0;
  private prevPlayerX = 0;
  private prevPlayerY = 0;
  private visualTimeMs = 0;
  private hitFlashMs = 0;
  private shieldPulseMs = 0;
  private shakeMs = 0;
  private shakeX = 0;
  private shakeY = 0;
  private bannerText = '';
  private bannerMs = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.engine = new NeonDodgeEngine();
    this.highScore = sanitizeHighScore(store.get<unknown>(HIGH_SCORE_KEY, 0));
    this.lastSummary = null;
    this.newRecord = false;
    this.resetEffects();
    this.keysDown.clear();
    this.activePointerId = null;

    const root = document.createElement('div');
    root.className = 'nd-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '霓虹躲避');

    const canvas = document.createElement('canvas');
    canvas.className = 'nd-canvas';
    canvas.setAttribute('aria-label', '霓虹躲避竞技场');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const statusEl = document.createElement('div');
    statusEl.className = 'nd-sr';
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
    this.prevPlayerX = this.engine.player.x;
    this.prevPlayerY = this.engine.player.y;
    this.updateAriaStatus();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.engine.pause();
    this.keysDown.clear();
    this.activePointerId = null;
    this.engine.clearInput();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.keysDown.clear();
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
    this.keysDown.clear();
    this.activePointerId = null;
    this.trail = [];
    this.particles = [];
    this.lastSummary = null;
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'nd-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '霓虹躲避工具栏');

    const brand = document.createElement('span');
    brand.className = 'nd-brand';
    brand.textContent = '霓虹躲避';
    toolbar.appendChild(brand);

    const right = document.createElement('div');
    right.className = 'nd-toolbar-right';

    const hint = document.createElement('span');
    hint.className = 'nd-hint';
    hint.textContent = '方向键 / WASD · 鼠标 · 触控';
    right.appendChild(hint);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'nd-restart-btn';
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

  /** Starts a run from idle / finished, or restarts a live run. */
  private beginRun(): void {
    if (this.destroyed || this.paused) return;
    const action = this.engine.status === 'idle' ? 'start' : 'restart';
    if (this.engine.status === 'idle') {
      this.engine.start();
    } else {
      this.engine.restart();
    }
    this.afterRunReset();
    sound.play(neonDodgeControlCue(action));
    this.updateAriaStatus();
    this.render();
  }

  /** Restarts unconditionally (R key / toolbar), also while a run is live. */
  private restartRun(): void {
    if (this.destroyed || this.paused) return;
    const action = this.engine.status === 'idle' ? 'start' : 'restart';
    this.engine.restart();
    this.afterRunReset();
    sound.play(neonDodgeControlCue(action));
    this.updateAriaStatus();
    this.render();
  }

  private afterRunReset(): void {
    this.lastSummary = null;
    this.newRecord = false;
    this.keysDown.clear();
    this.activePointerId = null;
    this.engine.clearInput();
    this.resetEffects();
    this.prevPlayerX = this.engine.player.x;
    this.prevPlayerY = this.engine.player.y;
    this.facing = 0;
  }

  private resetEffects(): void {
    this.trail = [];
    this.particles = [];
    this.hitFlashMs = 0;
    this.shieldPulseMs = 0;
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

    engine.setMoveInput(this.axis('x'), this.axis('y'));
    const events = engine.update(dtMs / 1000);
    if (events.length > 0) this.processEvents(events);
    this.updateTrail();
    this.updateFacing(dtMs);
    this.prevPlayerX = engine.player.x;
    this.prevPlayerY = engine.player.y;
  }

  private axis(axis: 'x' | 'y'): number {
    const negative =
      axis === 'x'
        ? this.keysDown.has('arrowleft') || this.keysDown.has('a')
        : this.keysDown.has('arrowup') || this.keysDown.has('w');
    const positive =
      axis === 'x'
        ? this.keysDown.has('arrowright') || this.keysDown.has('d')
        : this.keysDown.has('arrowdown') || this.keysDown.has('s');
    return (positive ? 1 : 0) - (negative ? 1 : 0);
  }

  private decayEffects(dtMs: number): void {
    this.hitFlashMs = Math.max(0, this.hitFlashMs - dtMs);
    this.shieldPulseMs = Math.max(0, this.shieldPulseMs - dtMs);
    this.bannerMs = Math.max(0, this.bannerMs - dtMs);
    this.shakeMs = Math.max(0, this.shakeMs - dtMs);
  }

  private updateShake(): void {
    if (this.shakeMs <= 0 || this.reducedMotion) {
      this.shakeX = 0;
      this.shakeY = 0;
      return;
    }
    const amplitude = 7 * (this.shakeMs / SHAKE_MS);
    this.shakeX = (Math.random() * 2 - 1) * amplitude;
    this.shakeY = (Math.random() * 2 - 1) * amplitude;
  }

  private updateTrail(): void {
    const player = this.engine.player;
    const last = this.trail[this.trail.length - 1];
    if (last && Math.hypot(last.x - player.x, last.y - player.y) < 6) return;
    this.trail.push({ x: player.x, y: player.y });
    if (this.trail.length > MAX_TRAIL) this.trail.shift();
  }

  private updateFacing(dtMs: number): void {
    const player = this.engine.player;
    const dx = player.x - this.prevPlayerX;
    const dy = player.y - this.prevPlayerY;
    if (Math.hypot(dx, dy) < 0.2) return;
    const target = Math.atan2(dy, dx) + Math.PI / 2;
    let diff = target - this.facing;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const t = 1 - Math.exp(-Math.max(dtMs, 1) / 90);
    this.facing += diff * t;
  }

  private updateParticles(dtMs: number): void {
    if (this.particles.length === 0) return;
    const drag = Math.exp(-dtMs / 380);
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
    lifeMs = 480,
  ): void {
    const total = this.reducedMotion ? Math.max(1, Math.round(count * 0.35)) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const magnitude = speed * (0.35 + Math.random() * 0.85);
      const maxLife = lifeMs * (0.6 + Math.random() * 0.7);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * magnitude,
        vy: Math.sin(angle) * magnitude,
        life: maxLife,
        maxLife,
        size: 1.6 + Math.random() * 2.4,
        color,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private processEvents(events: NeonEvent[]): void {
    for (const cue of neonDodgeEventCues(events)) sound.play(cue);
    let announce = false;
    for (const event of events) {
      switch (event.type) {
        case 'stage-up': {
          announce = true;
          this.bannerText = `第 ${event.stage} 波`;
          this.bannerMs = BANNER_MS;
          achievements.reportGameEvent(neonDodgeWaveReachedEvent(event.stage));
          break;
        }
        case 'hit': {
          announce = true;
          this.hitFlashMs = HIT_FLASH_MS;
          this.shakeMs = SHAKE_MS;
          this.trail = [];
          this.spawnBurst(event.x, event.y, '#fb7185', 26, 310);
          this.spawnBurst(event.x, event.y, '#f8fafc', 10, 180, 360);
          break;
        }
        case 'graze': {
          this.spawnBurst(event.x, event.y, '#67e8f9', 2, 90, 260);
          break;
        }
        case 'pickup': {
          const color = event.kind === 'shield' ? '#c084fc' : '#22d3ee';
          this.spawnBurst(event.x, event.y, color, 16, 210);
          this.spawnBurst(event.x, event.y, '#f8fafc', 5, 120, 320);
          break;
        }
        case 'shield-start': {
          this.shieldPulseMs = SHIELD_PULSE_MS;
          this.spawnBurst(this.engine.player.x, this.engine.player.y, '#c084fc', 18, 190);
          break;
        }
        case 'shield-absorb': {
          this.spawnBurst(event.x, event.y, '#c084fc', 12, 200);
          break;
        }
        case 'game-over': {
          announce = true;
          this.finishRun(event.summary);
          this.spawnBurst(this.engine.player.x, this.engine.player.y, '#f472b6', 28, 260);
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
    this.newRecord = isNewRecord(summary.score, this.highScore);
    if (summary.score > this.highScore) {
      this.highScore = summary.score;
      store.set(HIGH_SCORE_KEY, this.highScore);
    }
  }

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    const state = engine.state;
    let text: string;
    if (state.status === 'idle') {
      text = `霓虹躲避，最高分 ${this.highScore}，按空格开始`;
    } else if (state.status === 'finished') {
      const summary = this.lastSummary;
      text = `游戏结束，得分 ${summary?.score ?? engine.score}，存活 ${Math.floor(
        summary?.time ?? state.time,
      )} 秒，第 ${summary?.stage ?? state.stage} 波，最高分 ${this.highScore}`;
    } else if (state.status === 'paused') {
      text = '游戏已暂停';
    } else {
      text = `得分 ${engine.score}，生命 ${state.lives}，第 ${state.stage} 波`;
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
      trail: this.trail,
      particles: this.particles,
      facing: this.facing,
      hitFlash: this.hitFlashMs / HIT_FLASH_MS,
      shieldPulse: this.shieldPulseMs / SHIELD_PULSE_MS,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      bannerText: this.bannerText,
      bannerTimer: this.bannerMs / BANNER_MS,
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      highScore: this.highScore,
      newRecord: this.newRecord,
      summary: this.lastSummary,
    };
    drawScene(ctx, this.layout, this.engine, visual);
  }

  private movePointer(event: PointerEvent): void {
    const canvas = this.canvas;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const point = pointerToField(this.layout, rect, event.clientX, event.clientY);
    this.engine.setPointerTarget(point.x + this.pointerOffsetX, point.y + this.pointerOffsetY);
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();

    const status = this.engine.status;
    if (status === 'idle' || status === 'finished') {
      // Start the run and keep this same pointer as a drag, so a touch starts
      // controlling the player immediately without a second press.
      this.beginRun();
    }
    if (this.engine.status !== 'playing') return;

    const canvas = this.canvas;
    if (!canvas) return;
    this.activePointerId = event.pointerId;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
    const rect = canvas.getBoundingClientRect();
    const point = pointerToField(this.layout, rect, event.clientX, event.clientY);
    this.pointerOffsetX = this.engine.player.x - point.x;
    this.pointerOffsetY = this.engine.player.y - point.y;
    this.engine.setPointerTarget(this.engine.player.x, this.engine.player.y);
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.engine.status !== 'playing') return;
    if (this.activePointerId !== null) {
      if (event.pointerId !== this.activePointerId) return;
      event.preventDefault();
      this.movePointer(event);
      return;
    }
    if (event.pointerType === 'mouse') {
      this.pointerOffsetX = 0;
      this.pointerOffsetY = 0;
      this.movePointer(event);
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.activePointerId === event.pointerId) this.activePointerId = null;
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

    if (
      key === 'arrowup' ||
      key === 'arrowdown' ||
      key === 'arrowleft' ||
      key === 'arrowright' ||
      key === 'w' ||
      key === 'a' ||
      key === 's' ||
      key === 'd'
    ) {
      event.preventDefault();
      if (this.engine.status === 'playing') this.keysDown.add(key);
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

  private onKeyUp = (event: KeyboardEvent): void => {
    this.keysDown.delete(event.key.toLowerCase());
  };

  private onWindowBlur = (): void => {
    this.keysDown.clear();
    this.activePointerId = null;
    this.engine.clearInput();
  };
}
