import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { MarbleTiltEngine, defaultProgress, sanitizeProgress, type MarbleEvent } from './engine';
import {
  computeLayout,
  drawScene,
  pointInBoard,
  type JoystickVisual,
  type MarbleLayout,
  type MarbleParticle,
  type MarbleVisual,
} from './renderer';
import './styles.css';

const store = storage.game('marble-tilt');
const PROGRESS_KEY = 'progress';
const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 140;
const SHAKE_MS = 280;
const CLEAR_FLASH_MS = 820;
const FALL_FLASH_MS = 480;
const ORIENTATION_TIMEOUT_MS = 2600;

const KEY_UP = new Set(['arrowup', 'w']);
const KEY_DOWN = new Set(['arrowdown', 's']);
const KEY_LEFT = new Set(['arrowleft', 'a']);
const KEY_RIGHT = new Set(['arrowright', 'd']);

interface DeviceOrientationConstructor {
  requestPermission?: () => Promise<string>;
}

interface ActiveJoystick {
  pointerId: number;
  baseX: number;
  baseY: number;
  radius: number;
  dx: number;
  dy: number;
}

/** Canvas 2D marble maze with keyboard, touch joystick and optional device tilt. */
export class MarbleTiltGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private orientationButton: HTMLButtonElement | null = null;

  private engine = new MarbleTiltEngine();

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private coarseQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;
  private coarse = false;

  private layout: MarbleLayout = computeLayout(360, 640, 1, 40);
  private readonly keysDown = new Set<string>();
  private joystick: ActiveJoystick | null = null;

  private particles: MarbleParticle[] = [];
  private visualTimeMs = 0;
  private shakeMs = 0;
  private shakeX = 0;
  private shakeY = 0;
  private clearFlashMs = 0;
  private fallFlashMs = 0;
  private rollTickTimer = 0;

  private orientationState: 'off' | 'pending' | 'on' | 'unavailable' = 'off';
  private orientationBaseline: { beta: number; gamma: number } | null = null;
  private orientationTilt = { x: 0, y: 0 };
  private orientationSeen = false;
  private orientationTimer: number | null = null;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    const progress = sanitizeProgress(store.get<unknown>(PROGRESS_KEY, defaultProgress()));
    this.engine = new MarbleTiltEngine({ progress });
    this.keysDown.clear();
    this.joystick = null;
    this.resetEffects();

    const root = document.createElement('div');
    root.className = 'mt-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '滚珠平衡');

    const canvas = document.createElement('canvas');
    canvas.className = 'mt-canvas';
    canvas.setAttribute('aria-label', '滚珠平衡木纹桌面');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const statusEl = document.createElement('div');
    statusEl.className = 'mt-sr';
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

    if (typeof window.matchMedia === 'function') {
      this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.motionQuery = motion;
      motion.addEventListener('change', this.onMotionPreferenceChange);

      this.coarse = window.matchMedia('(pointer: coarse)').matches;
      const coarse = window.matchMedia('(pointer: coarse)');
      this.coarseQuery = coarse;
      coarse.addEventListener('change', this.onCoarsePreferenceChange);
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
    this.keysDown.clear();
    this.joystick = null;
    this.engine.clearTilt();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (typeof document === 'undefined' || !document.hidden) sound.play('click');
    this.updateAriaStatus();
    this.render();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.keysDown.clear();
    this.joystick = null;
    if (typeof document === 'undefined' || !document.hidden) sound.play('click');
    this.updateAriaStatus();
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
    if (this.coarseQuery) {
      this.coarseQuery.removeEventListener('change', this.onCoarsePreferenceChange);
      this.coarseQuery = null;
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
    this.disableOrientation(true);
    if (this.orientationTimer !== null) {
      window.clearTimeout(this.orientationTimer);
      this.orientationTimer = null;
    }
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.toolbar = null;
    this.statusEl = null;
    this.orientationButton = null;
    this.keysDown.clear();
    this.joystick = null;
    this.particles = [];
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'mt-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '滚珠平衡工具栏');

    const brand = document.createElement('span');
    brand.className = 'mt-brand';
    brand.textContent = '滚珠平衡';
    toolbar.appendChild(brand);

    const right = document.createElement('div');
    right.className = 'mt-toolbar-right';

    const hint = document.createElement('span');
    hint.className = 'mt-hint';
    hint.textContent = '方向键 / WASD 倾斜 · 拖动控制';
    right.appendChild(hint);

    if (typeof window !== 'undefined' && 'DeviceOrientationEvent' in window) {
      const orientation = document.createElement('button');
      orientation.type = 'button';
      orientation.className = 'mt-btn';
      orientation.textContent = '重力';
      orientation.setAttribute('aria-label', '使用设备方向倾斜桌面');
      orientation.setAttribute('aria-pressed', 'false');
      orientation.addEventListener('click', this.onOrientationClick);
      right.appendChild(orientation);
      this.orientationButton = orientation;
    }

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'mt-btn';
    restart.textContent = '↻ 本关';
    restart.setAttribute('aria-label', '重新开始本关');
    restart.addEventListener('click', this.onRestartClick);
    right.appendChild(restart);

    toolbar.appendChild(right);
    return toolbar;
  }

  private onRestartClick = (): void => {
    if (this.destroyed || this.paused) return;
    if (this.engine.status === 'idle') {
      this.beginRun(this.engine.progress.unlocked);
      return;
    }
    if (this.engine.status === 'finished') {
      this.beginRun(0);
      return;
    }
    if (this.engine.restartLevel()) {
      this.resetEffects();
      this.joystick = null;
      sound.play('click');
      this.updateAriaStatus();
      this.render();
    }
  };

  private onOrientationClick = (): void => {
    if (this.destroyed || this.paused) return;
    void this.toggleOrientation();
  };

  private async toggleOrientation(): Promise<void> {
    if (this.orientationState === 'on') {
      this.disableOrientation(false);
      sound.play('click');
      return;
    }
    if (this.orientationState === 'pending') return;

    const ctor = (window.DeviceOrientationEvent as unknown as DeviceOrientationConstructor) ?? null;
    if (ctor?.requestPermission) {
      this.orientationState = 'pending';
      this.updateOrientationButton();
      try {
        const result = await ctor.requestPermission();
        if (this.destroyed) return;
        if (result !== 'granted') {
          this.orientationState = 'unavailable';
          this.updateOrientationButton();
          this.updateAriaStatus();
          return;
        }
      } catch {
        if (this.destroyed) return;
        this.orientationState = 'unavailable';
        this.updateOrientationButton();
        this.updateAriaStatus();
        return;
      }
    }

    this.enableOrientationListener();
    this.orientationState = 'on';
    this.orientationBaseline = null;
    this.orientationTilt = { x: 0, y: 0 };
    this.orientationSeen = false;
    this.updateOrientationButton();
    sound.play('select');
    this.orientationTimer = window.setTimeout(() => {
      this.orientationTimer = null;
      if (this.destroyed || this.orientationState !== 'on' || this.orientationSeen) return;
      this.disableOrientation(false);
      this.orientationState = 'unavailable';
      this.updateOrientationButton();
      this.updateAriaStatus();
    }, ORIENTATION_TIMEOUT_MS);
  }

  private enableOrientationListener(): void {
    window.addEventListener('deviceorientation', this.onDeviceOrientation);
  }

  private disableOrientation(silent: boolean): void {
    window.removeEventListener('deviceorientation', this.onDeviceOrientation);
    if (this.orientationTimer !== null) {
      window.clearTimeout(this.orientationTimer);
      this.orientationTimer = null;
    }
    this.orientationBaseline = null;
    this.orientationTilt = { x: 0, y: 0 };
    this.orientationSeen = false;
    if (!silent) this.orientationState = 'off';
    this.updateOrientationButton();
  }

  private updateOrientationButton(): void {
    const button = this.orientationButton;
    if (!button) return;
    const state = this.orientationState;
    button.textContent =
      state === 'on'
        ? '重力 ✓'
        : state === 'pending'
          ? '授权中…'
          : state === 'unavailable'
            ? '重力'
            : '重力';
    button.setAttribute('aria-pressed', String(state === 'on'));
    button.disabled = state === 'pending';
    button.title =
      state === 'unavailable'
        ? '当前设备不支持或未授权设备方向，可改用键盘或拖动'
        : state === 'on'
          ? '关闭重力感应'
          : '使用设备方向倾斜桌面（需要授权）';
  }

  private onDeviceOrientation = (event: DeviceOrientationEvent): void => {
    if (this.destroyed || this.orientationState !== 'on') return;
    const beta = event.beta;
    const gamma = event.gamma;
    if (beta === null || gamma === null || !Number.isFinite(beta) || !Number.isFinite(gamma)) {
      return;
    }
    this.orientationSeen = true;
    if (this.orientationTimer !== null) {
      window.clearTimeout(this.orientationTimer);
      this.orientationTimer = null;
    }
    if (!this.orientationBaseline) {
      this.orientationBaseline = { beta, gamma };
      return;
    }
    const x = Math.min(1, Math.max(-1, (gamma - this.orientationBaseline.gamma) / 26));
    const y = Math.min(1, Math.max(-1, (beta - this.orientationBaseline.beta) / 26));
    this.orientationTilt = { x, y };
  };

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.destroyed) return;
    this.render();
  };

  private onCoarsePreferenceChange = (event: MediaQueryListEvent): void => {
    this.coarse = event.matches;
    if (this.destroyed) return;
    this.computeSize();
    this.render();
  };

  private beginRun(levelIndex: number): void {
    if (this.destroyed || this.paused) return;
    if (!this.engine.start(levelIndex)) return;
    this.resetEffects();
    this.joystick = null;
    sound.play('click');
    this.updateAriaStatus();
    this.render();
  }

  /** Starts / advances / restarts depending on the current overlay. */
  private advance(): void {
    if (this.destroyed || this.paused) return;
    if (this.engine.status === 'finished') {
      this.beginRun(0);
      return;
    }
    if (this.engine.nextLevel()) {
      this.resetEffects();
      this.joystick = null;
      sound.play('select');
      this.updateAriaStatus();
      this.render();
    }
  }

  private resetEffects(): void {
    this.particles = [];
    this.shakeMs = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.clearFlashMs = 0;
    this.fallFlashMs = 0;
    this.rollTickTimer = 0;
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
    this.shakeMs = Math.max(0, this.shakeMs - dtMs);
    this.clearFlashMs = Math.max(0, this.clearFlashMs - dtMs);
    this.fallFlashMs = Math.max(0, this.fallFlashMs - dtMs);
    this.updateShake();
    this.updateParticles(dtMs);

    const engine = this.engine;
    if (engine.status !== 'playing') return;

    const tilt = this.computeTilt();
    engine.setTilt(tilt.x, tilt.y);
    const events = engine.update(dtMs / 1000);
    if (events.length > 0) this.processEvents(events);
    this.updateRollingSound(dtMs);
  }

  private computeTilt(): { x: number; y: number } {
    if (this.joystick) {
      return { x: this.joystick.dx, y: this.joystick.dy };
    }
    if (
      this.orientationState === 'on' &&
      this.orientationSeen &&
      (this.orientationTilt.x !== 0 || this.orientationTilt.y !== 0)
    ) {
      return this.orientationTilt;
    }
    const left = [...KEY_LEFT].some((key) => this.keysDown.has(key));
    const right = [...KEY_RIGHT].some((key) => this.keysDown.has(key));
    const up = [...KEY_UP].some((key) => this.keysDown.has(key));
    const down = [...KEY_DOWN].some((key) => this.keysDown.has(key));
    return {
      x: (right ? 1 : 0) - (left ? 1 : 0),
      y: (down ? 1 : 0) - (up ? 1 : 0),
    };
  }

  private updateRollingSound(dtMs: number): void {
    const state = this.engine.state;
    const speed = Math.hypot(state.ball.vx, state.ball.vy);
    if (state.phase !== 'rolling' || speed < 80) {
      this.rollTickTimer = 0;
      return;
    }
    this.rollTickTimer -= dtMs;
    if (this.rollTickTimer > 0) return;
    sound.play('tick');
    this.rollTickTimer = Math.max(160, 300 - speed / 3) * 1000;
  }

  private updateShake(): void {
    if (this.shakeMs <= 0 || this.reducedMotion) {
      this.shakeX = 0;
      this.shakeY = 0;
      return;
    }
    const amplitude = 5.5 * (this.shakeMs / SHAKE_MS);
    this.shakeX = (Math.random() * 2 - 1) * amplitude;
    this.shakeY = (Math.random() * 2 - 1) * amplitude;
  }

  private updateParticles(dtMs: number): void {
    if (this.particles.length === 0) return;
    const drag = Math.exp(-dtMs / 420);
    const next: MarbleParticle[] = [];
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
    const total = this.reducedMotion ? Math.max(1, Math.round(count * 0.35)) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const magnitude = speed * (0.35 + Math.random() * 0.8);
      const maxLife = lifeMs * (0.55 + Math.random() * 0.7);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * magnitude,
        vy: Math.sin(angle) * magnitude,
        life: maxLife,
        maxLife,
        size: 1.8 + Math.random() * 2.6,
        color,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private processEvents(events: MarbleEvent[]): void {
    let announce = false;
    for (const event of events) {
      switch (event.type) {
        case 'bounce': {
          if (event.speed > 95) sound.play('bounce');
          break;
        }
        case 'goal': {
          announce = true;
          sound.play('score');
          this.clearFlashMs = CLEAR_FLASH_MS;
          this.shakeMs = SHAKE_MS;
          this.spawnBurst(event.x, event.y, '#5fe3c8', 34, 250);
          this.spawnBurst(event.x, event.y, '#f6ecd8', 12, 150, 380);
          this.vibrate(26);
          break;
        }
        case 'cleared': {
          announce = true;
          store.set(PROGRESS_KEY, this.engine.state.progress);
          if (event.lastLevel) {
            this.spawnBurst(this.engine.level.goal.x, this.engine.level.goal.y, '#f2b45f', 30, 230);
          }
          break;
        }
        case 'fallen': {
          announce = true;
          sound.play('error');
          this.fallFlashMs = FALL_FLASH_MS;
          this.shakeMs = SHAKE_MS;
          this.spawnBurst(event.x, event.y, '#ee6b57', 24, 210);
          this.spawnBurst(event.x, event.y, '#d8c4a2', 8, 120, 360);
          this.vibrate([18, 34, 24]);
          break;
        }
        case 'retry': {
          announce = true;
          break;
        }
        case 'all-clear': {
          announce = true;
          sound.play('win');
          break;
        }
        default:
          break;
      }
    }
    if (announce) this.updateAriaStatus();
  }

  private vibrate(pattern: number | number[]): void {
    if (this.reducedMotion) return;
    try {
      navigator.vibrate?.(pattern);
    } catch {
      // Vibration is a progressive enhancement.
    }
  }

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const state = this.engine.state;
    const level = this.engine.level;
    let text: string;
    if (state.status === 'idle') {
      text = `滚珠平衡，已解锁 ${state.progress.unlocked + 1} / ${this.engine.levelCount} 关，按空格开始`;
    } else if (state.status === 'finished') {
      text = `全部通关，总用时 ${state.runTime.toFixed(1)} 秒，点击重新开始`;
    } else if (state.status === 'paused') {
      text = '游戏已暂停';
    } else if (state.phase === 'cleared') {
      const clear = state.lastClear;
      text = `第 ${state.levelIndex + 1} 关过关，用时 ${(clear?.time ?? state.levelTime).toFixed(1)} 秒${
        clear?.newRecord ? '，新纪录' : ''
      }`;
    } else if (state.phase === 'failed') {
      text = `掉进陷阱，第 ${state.levelIndex + 1} 关重试中`;
    } else {
      text = `第 ${state.levelIndex + 1} 关 ${level.name}，用时 ${state.levelTime.toFixed(1)} 秒`;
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
    this.layout = computeLayout(w, h, dpr, toolbarH, this.coarse);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const joystick: JoystickVisual | null = this.joystick
      ? {
          x: this.joystick.baseX,
          y: this.joystick.baseY,
          radius: this.joystick.radius,
          dx: this.joystick.dx,
          dy: this.joystick.dy,
          active: true,
        }
      : null;
    const visual: MarbleVisual = {
      particles: this.particles,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      clearFlash: this.clearFlashMs / CLEAR_FLASH_MS,
      fallFlash: this.fallFlashMs / FALL_FLASH_MS,
      joystick,
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      orientationActive: this.orientationState === 'on' && this.orientationSeen,
    };
    drawScene(ctx, this.layout, this.engine, visual);
  }

  private pointerPoint(event: PointerEvent): { x: number; y: number } {
    const canvas = this.canvas;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private startJoystick(event: PointerEvent, point: { x: number; y: number }): void {
    const canvas = this.canvas;
    if (!canvas) return;
    const fixed = this.layout.joystick;
    let baseX = point.x;
    let baseY = point.y;
    let radius = Math.max(42, Math.min(60, this.layout.boardW * 0.13));
    if (fixed && Math.hypot(point.x - fixed.x, point.y - fixed.y) <= fixed.r * 1.7) {
      baseX = fixed.x;
      baseY = fixed.y;
      radius = fixed.r;
    }
    this.joystick = {
      pointerId: event.pointerId,
      baseX,
      baseY,
      radius,
      dx: 0,
      dy: 0,
    };
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
  }

  private updateJoystick(event: PointerEvent): void {
    const joystick = this.joystick;
    if (!joystick || joystick.pointerId !== event.pointerId) return;
    const point = this.pointerPoint(event);
    let dx = (point.x - joystick.baseX) / joystick.radius;
    let dy = (point.y - joystick.baseY) / joystick.radius;
    const length = Math.hypot(dx, dy);
    if (length > 1) {
      dx /= length;
      dy /= length;
    } else if (length < 0.08) {
      dx = 0;
      dy = 0;
    }
    joystick.dx = Math.min(1, Math.max(-1, dx));
    joystick.dy = Math.min(1, Math.max(-1, dy));
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();

    const point = this.pointerPoint(event);
    const status = this.engine.status;
    if (status === 'idle') {
      this.beginRun(this.engine.progress.unlocked);
      if (this.engine.status !== 'playing') return;
      this.startJoystick(event, point);
      return;
    }
    if (status === 'finished' || this.engine.phase === 'cleared') {
      this.advance();
      return;
    }
    if (this.engine.phase === 'failed') {
      if (this.engine.restartLevel()) {
        this.resetEffects();
        sound.play('click');
        this.updateAriaStatus();
        this.render();
      }
      return;
    }

    if (event.pointerType === 'mouse') {
      if (!pointInBoard(this.layout, point.x, point.y)) return;
    } else if (point.y < this.layout.toolbarH) {
      return;
    }
    this.startJoystick(event, point);
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (!this.joystick || this.joystick.pointerId !== event.pointerId) return;
    event.preventDefault();
    this.updateJoystick(event);
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (!this.joystick || this.joystick.pointerId !== event.pointerId) return;
    this.joystick = null;
    this.engine.clearTilt();
    this.render();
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

    if (KEY_UP.has(key) || KEY_DOWN.has(key) || KEY_LEFT.has(key) || KEY_RIGHT.has(key)) {
      event.preventDefault();
      if (this.engine.status === 'playing') this.keysDown.add(key);
      return;
    }

    if (key === ' ' || key === 'enter') {
      event.preventDefault();
      if (event.repeat) return;
      const state = this.engine;
      if (state.status === 'idle') {
        this.beginRun(state.progress.unlocked);
      } else if (state.status === 'finished' || state.phase === 'cleared') {
        this.advance();
      } else if (state.phase === 'failed') {
        if (state.restartLevel()) {
          this.resetEffects();
          sound.play('click');
          this.updateAriaStatus();
          this.render();
        }
      }
      return;
    }

    if (key === 'r') {
      if (event.repeat) return;
      this.onRestartClick();
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.keysDown.delete(event.key.toLowerCase());
  };

  private onWindowBlur = (): void => {
    this.keysDown.clear();
    this.joystick = null;
    this.engine.clearTilt();
  };
}
