import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { BASE_CENTER, TankBattleEngine, type Direction, type TankEvent } from './engine';
import {
  computeLayout,
  drawScene,
  type FieldLayout,
  type Particle,
  type VisualState,
} from './renderer';
import { BEST_KEY, isNewRecord, sanitizeBest } from './stats';
import './styles.css';

const store = storage.game('tank-battle');
const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 230;
const SHAKE_MS = 260;
const HIT_FLASH_MS = 340;
const BASE_FLASH_MS = 420;
const BANNER_MS = 1600;
const SMOKE = '#78716c';

const KEY_DIRECTIONS: Readonly<Record<string, Direction>> = {
  arrowup: 'up',
  w: 'up',
  arrowright: 'right',
  d: 'right',
  arrowdown: 'down',
  s: 'down',
  arrowleft: 'left',
  a: 'left',
};

/** Canvas 2D tank defense with keyboard, touch D-pad and hold-to-fire. */
export class TankBattleGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private dpad: HTMLDivElement | null = null;
  private fireButton: HTMLButtonElement | null = null;

  private engine = new TankBattleEngine();
  private best = 0;
  private bestAtStart = 0;
  private newRecord = false;
  private summary: ReturnType<TankBattleEngine['summary']> | null = null;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;
  private touch = false;

  private layout: FieldLayout = computeLayout(320, 480, 1, 34, false);
  private readonly heldKeys: string[] = [];
  private touchDirection: Direction | null = null;
  private keyFiring = false;
  private fireHeld = false;
  private canvasFirePointerId: number | null = null;
  private lastMoveDir: Direction | null = null;

  private particles: Particle[] = [];
  private visualTimeMs = 0;
  private bannerText = '';
  private bannerMs = 0;
  private hitFlashMs = 0;
  private baseFlashMs = 0;
  private shakeMs = 0;
  private shakeX = 0;
  private shakeY = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.best = sanitizeBest(store.get<unknown>(BEST_KEY, 0));
    this.bestAtStart = this.best;
    this.engine = new TankBattleEngine();
    this.resetEffects();
    this.heldKeys.length = 0;
    this.touchDirection = null;
    this.keyFiring = false;
    this.fireHeld = false;
    this.canvasFirePointerId = null;

    const root = document.createElement('div');
    root.className = 'tb-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '坦克对战');

    const canvas = document.createElement('canvas');
    canvas.className = 'tb-canvas';
    canvas.setAttribute('aria-label', '坦克对战战场');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const touchPad = this.buildTouchControls();
    root.appendChild(touchPad);

    const statusEl = document.createElement('div');
    statusEl.className = 'tb-sr';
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
    this.dpad = touchPad.querySelector<HTMLDivElement>('.tb-dpad');
    this.fireButton = touchPad.querySelector<HTMLButtonElement>('.tb-fire');

    this.touch = this.detectTouch();
    this.reducedMotion = this.detectReducedMotion();
    if (typeof window.matchMedia === 'function') {
      const query = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.motionQuery = query;
      query.addEventListener('change', this.onMotionPreferenceChange);
    }

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    canvas.addEventListener('pointerup', this.onCanvasPointerUp);
    canvas.addEventListener('pointercancel', this.onCanvasPointerUp);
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
    this.updateAria();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.engine.pause();
    this.clearInputs();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.clearInputs();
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
      canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
      canvas.removeEventListener('pointerup', this.onCanvasPointerUp);
      canvas.removeEventListener('pointercancel', this.onCanvasPointerUp);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.teardownTouchControls();
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.toolbar = null;
    this.statusEl = null;
    this.dpad = null;
    this.fireButton = null;
    this.heldKeys.length = 0;
    this.touchDirection = null;
    this.canvasFirePointerId = null;
    this.keyFiring = false;
    this.fireHeld = false;
    this.particles = [];
    this.summary = null;
  }

  private detectTouch(): boolean {
    return typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;
  }

  private detectReducedMotion(): boolean {
    return (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'tb-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '坦克对战工具栏');

    const brand = document.createElement('span');
    brand.className = 'tb-brand';
    brand.textContent = '坦克对战';
    toolbar.appendChild(brand);

    const hint = document.createElement('span');
    hint.className = 'tb-hint';
    hint.textContent = 'WASD / 方向键移动 · 空格 / J 射击';
    toolbar.appendChild(hint);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'tb-restart';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新开始');
    restart.addEventListener('click', this.onRestartClick);
    toolbar.appendChild(restart);

    return toolbar;
  }

  private buildTouchControls(): HTMLDivElement {
    const pad = document.createElement('div');
    pad.className = 'tb-touch';
    pad.setAttribute('role', 'group');
    pad.setAttribute('aria-label', '触屏控制');

    const dpad = document.createElement('div');
    dpad.className = 'tb-dpad';
    const buttons: Array<{ direction: Direction; glyph: string; className: string }> = [
      { direction: 'up', glyph: '▲', className: 'tb-dpad-up' },
      { direction: 'left', glyph: '◀', className: 'tb-dpad-left' },
      { direction: 'right', glyph: '▶', className: 'tb-dpad-right' },
      { direction: 'down', glyph: '▼', className: 'tb-dpad-down' },
    ];
    for (const info of buttons) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `tb-dpad-btn ${info.className}`;
      button.dataset.direction = info.direction;
      button.textContent = info.glyph;
      button.setAttribute(
        'aria-label',
        `向${info.direction === 'up' ? '上' : info.direction === 'down' ? '下' : info.direction === 'left' ? '左' : '右'}移动`,
      );
      button.addEventListener('pointerdown', (event) =>
        this.onDirectionPointerDown(event, info.direction),
      );
      button.addEventListener('pointerup', (event) =>
        this.onDirectionPointerUp(event, info.direction),
      );
      button.addEventListener('pointercancel', (event) =>
        this.onDirectionPointerUp(event, info.direction),
      );
      dpad.appendChild(button);
    }
    pad.appendChild(dpad);

    const fire = document.createElement('button');
    fire.type = 'button';
    fire.className = 'tb-fire';
    fire.textContent = '开火';
    fire.setAttribute('aria-label', '开火');
    fire.addEventListener('pointerdown', this.onFirePointerDown);
    fire.addEventListener('pointerup', this.onFirePointerUp);
    fire.addEventListener('pointercancel', this.onFirePointerUp);
    pad.appendChild(fire);

    return pad;
  }

  private teardownTouchControls(): void {
    const dpad = this.dpad;
    if (dpad) {
      for (const button of dpad.querySelectorAll<HTMLButtonElement>('.tb-dpad-btn')) {
        // Listeners live on the removed nodes; dropping the reference releases them.
        button.remove();
      }
    }
    this.fireButton?.remove();
  }

  private onDirectionPointerDown = (event: PointerEvent, direction: Direction): void => {
    if (this.destroyed || this.paused) return;
    event.preventDefault();
    this.touchDirection = direction;
    const target = event.currentTarget;
    if (target instanceof HTMLElement) {
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best effort.
      }
    }
  };

  private onDirectionPointerUp = (event: PointerEvent, direction: Direction): void => {
    if (this.destroyed) return;
    event.preventDefault();
    if (this.touchDirection === direction) this.touchDirection = null;
  };

  private onFirePointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    event.preventDefault();
    this.fireHeld = true;
    const target = event.currentTarget;
    if (target instanceof HTMLElement) {
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best effort.
      }
    }
  };

  private onFirePointerUp = (event: PointerEvent): void => {
    if (this.destroyed) return;
    event.preventDefault();
    this.fireHeld = false;
  };

  private onRestartClick = (): void => {
    if (this.destroyed || this.paused) return;
    this.restartRun();
  };

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.destroyed) return;
    this.render();
  };

  private beginRun(): void {
    if (this.destroyed || this.paused) return;
    if (this.engine.status === 'playing' || this.engine.status === 'paused') return;
    this.engine.start();
    this.afterRunStart();
    sound.play('select');
  }

  private restartRun(): void {
    if (this.destroyed || this.paused) return;
    this.engine.restart();
    this.afterRunStart();
    sound.play('click');
  }

  private afterRunStart(): void {
    this.summary = null;
    this.newRecord = false;
    this.bestAtStart = this.best;
    this.resetEffects();
    this.heldKeys.length = 0;
    this.touchDirection = null;
    this.keyFiring = false;
    this.fireHeld = false;
    this.canvasFirePointerId = null;
    this.lastMoveDir = null;
    this.showBanner(`第 ${this.engine.state.wave} 波`);
    this.updateAria();
  }

  private showBanner(text: string): void {
    this.bannerText = text;
    this.bannerMs = BANNER_MS;
  }

  private resetEffects(): void {
    this.particles = [];
    this.bannerText = '';
    this.bannerMs = 0;
    this.hitFlashMs = 0;
    this.baseFlashMs = 0;
    this.shakeMs = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  private clearInputs(): void {
    this.heldKeys.length = 0;
    this.touchDirection = null;
    this.keyFiring = false;
    this.fireHeld = false;
    this.canvasFirePointerId = null;
    this.engine.clearInput();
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

  private tick(dt: number): void {
    this.visualTimeMs += dt;
    this.bannerMs = Math.max(0, this.bannerMs - dt);
    this.hitFlashMs = Math.max(0, this.hitFlashMs - dt);
    this.baseFlashMs = Math.max(0, this.baseFlashMs - dt);
    this.shakeMs = Math.max(0, this.shakeMs - dt);
    this.updateShake();
    this.updateParticles(dt);

    const engine = this.engine;
    if (engine.status !== 'playing') return;

    const direction = this.currentDirection();
    if (direction !== this.lastMoveDir) {
      if (direction && engine.state.player) sound.play('tick');
      this.lastMoveDir = direction;
    }
    engine.setMoveDirection(direction);
    engine.setFiring(this.isFiring());
    const events = engine.update(dt);
    if (events.length > 0) this.processEvents(events);
  }

  private currentDirection(): Direction | null {
    if (this.touchDirection) return this.touchDirection;
    for (let index = this.heldKeys.length - 1; index >= 0; index -= 1) {
      const direction = KEY_DIRECTIONS[this.heldKeys[index]!];
      if (direction) return direction;
    }
    return null;
  }

  private isFiring(): boolean {
    return this.keyFiring || this.fireHeld || this.canvasFirePointerId !== null;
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

  private updateParticles(dt: number): void {
    if (this.particles.length === 0) return;
    const drag = Math.exp(-dt / 420);
    const next: Particle[] = [];
    for (const particle of this.particles) {
      particle.life -= dt;
      if (particle.life <= 0) continue;
      particle.x += (particle.vx * dt) / 1000;
      particle.y += (particle.vy * dt) / 1000;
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
    lifeMs = 460,
    kind: Particle['kind'] = 'spark',
  ): void {
    const total = this.reducedMotion ? Math.max(1, Math.round(count * 0.35)) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const magnitude = speed * (0.3 + Math.random() * 0.9);
      const maxLife = lifeMs * (0.6 + Math.random() * 0.7);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * magnitude,
        vy: Math.sin(angle) * magnitude - (kind === 'smoke' ? speed * 0.24 : 0),
        life: maxLife,
        maxLife,
        size: kind === 'smoke' ? 4 + Math.random() * 5 : 1.6 + Math.random() * 2.6,
        color,
        kind,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private explosion(x: number, y: number, scale = 1): void {
    this.spawnBurst(x, y, '#fbbf24', 14 * scale, 250 * scale, 480);
    this.spawnBurst(x, y, '#f97316', 10 * scale, 190 * scale, 430);
    this.spawnBurst(x, y, '#fef3c7', 5 * scale, 130 * scale, 320);
    this.spawnBurst(x, y, SMOKE, 5 * scale, 70 * scale, 760, 'smoke');
  }

  private processEvents(events: TankEvent[]): void {
    let announce = false;
    let justCleared = false;

    for (const event of events) {
      switch (event.type) {
        case 'wave-clear': {
          justCleared = true;
          announce = true;
          sound.play('clear');
          this.showBanner(`第 ${event.wave} 波完成 · 基地修复`);
          this.spawnBurst(BASE_CENTER.x, BASE_CENTER.y, '#5eead4', 12, 150, 620);
          break;
        }
        case 'wave-start': {
          announce = true;
          sound.play('wave');
          this.showBanner(justCleared ? `第 ${event.wave} 波 · 基地已修复` : `第 ${event.wave} 波`);
          justCleared = false;
          break;
        }
        case 'enemy-spawn': {
          this.spawnBurst(event.x, event.y, '#fca5a5', 5, 90, 360, 'smoke');
          break;
        }
        case 'enemy-hit': {
          sound.play('hit');
          this.spawnBurst(event.x, event.y, '#fde68a', 6, 170, 360);
          break;
        }
        case 'enemy-destroyed': {
          sound.play('score');
          this.explosion(event.x, event.y, 1);
          break;
        }
        case 'player-hit': {
          announce = true;
          sound.play('hit');
          this.hitFlashMs = HIT_FLASH_MS;
          this.shakeMs = SHAKE_MS;
          this.explosion(event.x, event.y, 1.35);
          this.spawnBurst(event.x, event.y, '#fda4af', 10, 200, 500);
          break;
        }
        case 'player-respawn': {
          announce = true;
          sound.play('powerup');
          this.spawnBurst(event.x, event.y, '#a5f3fc', 12, 160, 560);
          break;
        }
        case 'brick-destroyed': {
          sound.play('bounce');
          this.spawnBurst(event.x, event.y, '#c2855c', 7, 130, 420, 'dust');
          this.spawnBurst(event.x, event.y, '#7c3323', 4, 160, 360);
          break;
        }
        case 'steel-hit': {
          sound.play('tick');
          this.spawnBurst(event.x, event.y, '#cbd5e1', 5, 190, 300);
          break;
        }
        case 'base-hit': {
          announce = true;
          sound.play('error');
          this.baseFlashMs = BASE_FLASH_MS;
          this.shakeMs = SHAKE_MS;
          this.spawnBurst(event.x, event.y, '#fca5a5', 10, 200, 460);
          break;
        }
        case 'base-breach': {
          announce = true;
          sound.play('error');
          this.baseFlashMs = BASE_FLASH_MS;
          this.shakeMs = SHAKE_MS;
          this.explosion(event.x, event.y, 1.1);
          break;
        }
        case 'shield-block': {
          sound.play('bounce');
          this.spawnBurst(event.x, event.y, '#a5f3fc', 6, 150, 360);
          break;
        }
        case 'clash': {
          sound.play('tick');
          this.spawnBurst(event.x, event.y, '#fde68a', 4, 150, 300);
          break;
        }
        case 'shot': {
          sound.play('shoot');
          break;
        }
        case 'game-over': {
          announce = true;
          this.finishRun(event.summary);
          sound.play(event.outcome === 'victory' ? 'win' : 'lose');
          const base = BASE_CENTER;
          this.spawnBurst(
            base.x,
            base.y,
            event.outcome === 'victory' ? '#5eead4' : '#fda4af',
            24,
            260,
            900,
          );
          if (this.engine.state.player) {
            this.spawnBurst(
              this.engine.state.player.x,
              this.engine.state.player.y,
              '#fde68a',
              10,
              180,
              600,
            );
          }
          break;
        }
        default:
          break;
      }
    }

    if (announce) this.updateAria();
  }

  private finishRun(summary: ReturnType<TankBattleEngine['summary']>): void {
    this.summary = summary;
    this.newRecord = isNewRecord(summary.score, this.bestAtStart);
    if (summary.score > this.best) {
      this.best = summary.score;
      store.set(BEST_KEY, this.best);
    }
  }

  private updateAria(): void {
    const element = this.statusEl;
    if (!element) return;
    const state = this.engine.state;
    let text: string;
    if (state.status === 'idle') {
      text = `坦克对战，最高分 ${this.best}，按 Enter 开始`;
    } else if (state.status === 'finished') {
      const summary = this.summary ?? this.engine.summary();
      const victory = state.outcome === 'victory';
      text = `${victory ? '防线守住了' : '基地失守'}，得分 ${summary.score}，抵达第 ${
        summary.wave
      } 波，击毁 ${summary.kills} 辆，最高分 ${this.best}`;
    } else if (state.status === 'paused') {
      text = '游戏已暂停';
    } else if (!state.player) {
      text = `坦克重生中，剩余生命 ${state.lives}，基地耐久 ${state.baseHp}`;
    } else {
      text = `第 ${state.wave} 波，生命 ${state.lives}，基地耐久 ${state.baseHp}，得分 ${state.score}`;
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
    this.touch = this.detectTouch();
    this.layout = computeLayout(w, h, dpr, toolbarH, this.touch);
    this.positionTouchControls();
  }

  /** In landscape the side HUD owns the left edge, so slide the D-pad into the empty gap. */
  private positionTouchControls(): void {
    const dpad = this.dpad;
    if (!dpad) return;
    dpad.style.left = this.layout.sideHud
      ? `${Math.round(this.layout.hudX + this.layout.hudW + 10)}px`
      : '';
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const layout = this.layout;
    ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
    ctx.clearRect(0, 0, layout.w, layout.h);
    const visual: VisualState = {
      particles: this.particles,
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      highScore: this.best,
      newRecord: this.newRecord,
      summary: this.summary,
      hitFlash: this.hitFlashMs / HIT_FLASH_MS,
      baseFlash: this.baseFlashMs / BASE_FLASH_MS,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      bannerText: this.bannerText,
      bannerTimer: this.bannerMs / BANNER_MS,
    };
    drawScene(ctx, this.layout, this.engine, visual);
  }

  private onCanvasPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      this.beginRun();
      return;
    }
    if (this.engine.status !== 'playing') return;
    this.canvasFirePointerId = event.pointerId;
    const canvas = this.canvas;
    if (canvas) {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best effort.
      }
    }
  };

  private onCanvasPointerUp = (event: PointerEvent): void => {
    if (this.canvasFirePointerId === event.pointerId) this.canvasFirePointerId = null;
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
      if (!this.heldKeys.includes(key)) this.heldKeys.push(key);
      return;
    }
    if (key === ' ' || key === 'j') {
      event.preventDefault();
      if (event.repeat) return;
      if (this.engine.status === 'idle' || this.engine.status === 'finished') {
        this.beginRun();
      } else {
        this.keyFiring = true;
      }
      return;
    }
    if (key === 'enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (this.engine.status === 'idle' || this.engine.status === 'finished') this.beginRun();
      return;
    }
    if (key === 'r') {
      if (event.repeat) return;
      event.preventDefault();
      this.restartRun();
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    const key = event.key.toLowerCase();
    const index = this.heldKeys.indexOf(key);
    if (index >= 0) this.heldKeys.splice(index, 1);
    if (key === ' ' || key === 'j') this.keyFiring = false;
  };

  private onWindowBlur = (): void => {
    this.clearInputs();
  };
}
