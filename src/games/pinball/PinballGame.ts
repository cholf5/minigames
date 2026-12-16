import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  BUMPERS,
  KICK_PADS,
  PinballEngine,
  TARGETS,
  isNewBest,
  mergeBest,
  sanitizeBest,
  type FlipperSide,
  type PinballEvent,
} from './engine';
import {
  computeLayout,
  drawScene,
  type Particle,
  type PinballLayout,
  type ScorePopup,
  type VisualState,
} from './renderer';
import './styles.css';

const store = storage.game('pinball');
const BEST_KEY = 'best';
const MAX_FRAME_MS = 50;
const MAX_TRAIL = 14;
const MAX_PARTICLES = 160;
const POPUP_MS = 950;
const FLIPPER_FLASH_MS = 220;
const BUMPER_FLASH_MS = 420;
const TARGET_FLASH_MS = 520;
const PAD_FLASH_MS = 380;
const WALL_SOUND_COOLDOWN_MS = 55;
const FLIPPER_SOUND_COOLDOWN_MS = 45;
const MESSAGE_MS = 1600;

const BUMPER_PARTICLE_COLORS = ['#c4b5fd', '#a5f3fc', '#fbcfe8'];
const TARGET_PARTICLE_COLOR = '#fcd34d';
const PAD_PARTICLE_COLOR = '#fda4af';
const BALL_PARTICLE_COLOR = '#fde68a';

/** Canvas 2D neon pinball cabinet with a 3-ball game, keyboard and touch controls. */
export class PinballGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private restartBtn: HTMLButtonElement | null = null;
  private touchBar: HTMLDivElement | null = null;
  private leftBtn: HTMLButtonElement | null = null;
  private rightBtn: HTMLButtonElement | null = null;
  private launchBtn: HTMLButtonElement | null = null;

  private engine = new PinballEngine();
  private best = 0;
  private newBest = false;
  private message = '';
  private messageMs = 0;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private coarseQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;
  private coarse = false;
  private visualTimeMs = 0;

  private layout: PinballLayout = computeLayout(360, 640, 1, 0, 0);
  private canvasPointerId: number | null = null;
  private canvasCharging = false;
  private launchPointerCharging = false;

  private trail: { x: number; y: number }[] = [];
  private particles: Particle[] = [];
  private popups: ScorePopup[] = [];
  private bumperFlash = BUMPERS.map(() => 0);
  private targetFlash = TARGETS.map(() => 0);
  private padFlash = KICK_PADS.map(() => 0);
  private leftFlipperFlash = 0;
  private rightFlipperFlash = 0;
  private wallSoundCooldown = 0;
  private flipperSoundCooldown = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.engine = new PinballEngine();
    this.best = sanitizeBest(store.get<unknown>(BEST_KEY, null));
    this.newBest = false;
    this.message = '';
    this.messageMs = 0;
    this.resetEffects();
    this.resetInputs();

    const root = document.createElement('div');
    root.className = 'pb-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '弹珠台');

    const canvas = document.createElement('canvas');
    canvas.className = 'pb-canvas';
    canvas.setAttribute('aria-label', '弹珠台机台');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const touchBar = this.buildTouchBar();
    root.appendChild(touchBar);

    const statusEl = document.createElement('div');
    statusEl.className = 'pb-sr';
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
    this.touchBar = touchBar;
    this.statusEl = statusEl;

    this.reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof window.matchMedia === 'function') {
      const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.motionQuery = motion;
      motion.addEventListener('change', this.onMotionPreferenceChange);
      const coarse = window.matchMedia('(pointer: coarse)');
      this.coarseQuery = coarse;
      this.coarse = coarse.matches;
      coarse.addEventListener('change', this.onCoarseChange);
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
    this.syncControls();
    this.updateAriaStatus();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.engine.setFlipper('left', false);
    this.engine.setFlipper('right', false);
    this.engine.state.charging = false;
    this.engine.state.launchPower = 0;
    this.resetInputs();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.syncControls();
    this.updateAriaStatus();
    this.render();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.resetInputs();
    this.syncControls();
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
    if (this.coarseQuery) {
      this.coarseQuery.removeEventListener('change', this.onCoarseChange);
      this.coarseQuery = null;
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
    this.touchBar?.remove();
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.toolbar = null;
    this.touchBar = null;
    this.statusEl = null;
    this.restartBtn = null;
    this.leftBtn = null;
    this.rightBtn = null;
    this.launchBtn = null;
    this.resetInputs();
    this.trail = [];
    this.particles = [];
    this.popups = [];
    this.message = '';
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'pb-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '弹珠台工具栏');

    const brand = document.createElement('span');
    brand.className = 'pb-brand';
    brand.textContent = '弹珠台';
    toolbar.appendChild(brand);

    const right = document.createElement('div');
    right.className = 'pb-toolbar-right';

    const hint = document.createElement('span');
    hint.className = 'pb-hint';
    hint.textContent = 'A / D 挡板 · 空格蓄力发射';
    right.appendChild(hint);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'pb-btn';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新开始一局');
    restart.addEventListener('click', this.onRestartClick);
    right.appendChild(restart);

    toolbar.appendChild(right);
    this.restartBtn = restart;
    return toolbar;
  }

  private buildTouchBar(): HTMLDivElement {
    const bar = document.createElement('div');
    bar.className = 'pb-touch';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '触屏控制');

    const left = this.createTouchButton('pb-touch-left', '左挡板', '◀');
    const launch = this.createTouchButton('pb-touch-launch', '发射', '发射');
    const right = this.createTouchButton('pb-touch-right', '右挡板', '▶');
    bar.append(left, launch, right);

    this.leftBtn = left;
    this.launchBtn = launch;
    this.rightBtn = right;

    this.bindFlipperButton(left, 'left');
    this.bindFlipperButton(right, 'right');
    this.bindLaunchButton(launch);

    return bar;
  }

  private createTouchButton(className: string, label: string, text: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `pb-touch-btn ${className}`;
    button.textContent = text;
    button.setAttribute('aria-label', label);
    return button;
  }

  private bindFlipperButton(button: HTMLButtonElement, side: FlipperSide): void {
    const down = (event: PointerEvent): void => {
      if (this.destroyed || this.paused) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best effort.
      }
      this.setFlipper(side, true);
      button.classList.add('pb-touch-active');
    };
    const up = (event: PointerEvent): void => {
      event.preventDefault();
      this.setFlipper(side, false);
      button.classList.remove('pb-touch-active');
    };
    button.addEventListener('pointerdown', down);
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    button.addEventListener('lostpointercapture', up);
  }

  private bindLaunchButton(button: HTMLButtonElement): void {
    const down = (event: PointerEvent): void => {
      if (this.destroyed || this.paused) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best effort.
      }
      const status = this.engine.status;
      if (status === 'ready') {
        this.startGame();
        this.engine.beginCharge();
        this.launchPointerCharging = true;
      } else if (status === 'gameover') {
        this.restartGame();
        this.engine.beginCharge();
        this.launchPointerCharging = true;
      } else if (status === 'launch') {
        this.engine.beginCharge();
        this.launchPointerCharging = true;
      } else {
        this.launchPointerCharging = false;
      }
      button.classList.add('pb-touch-active');
      this.syncControls();
      this.updateAriaStatus();
    };
    const up = (event: PointerEvent): void => {
      event.preventDefault();
      button.classList.remove('pb-touch-active');
      if (!this.launchPointerCharging) return;
      this.launchPointerCharging = false;
      this.releaseLaunch();
    };
    button.addEventListener('pointerdown', down);
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    button.addEventListener('lostpointercapture', up);
  }

  private onRestartClick = (): void => {
    if (this.destroyed || this.paused) return;
    this.restartGame();
  };

  private startGame(): void {
    if (this.destroyed) return;
    this.engine.start();
    this.newBest = false;
    this.resetEffects();
    this.setMessage('按住蓄力，松开发射');
    this.handleEvents(this.engine.drainEvents());
    this.syncControls();
    this.updateAriaStatus();
    this.render();
    sound.play('select');
  }

  private restartGame(): void {
    if (this.destroyed) return;
    this.engine.reset();
    this.newBest = false;
    this.engine.start();
    this.resetEffects();
    this.setMessage('按住蓄力，松开发射');
    this.handleEvents(this.engine.drainEvents());
    this.syncControls();
    this.updateAriaStatus();
    this.render();
    sound.play('click');
  }

  private releaseLaunch(): void {
    if (this.destroyed || this.paused) return;
    if (this.engine.status !== 'launch') return;
    if (!this.engine.launch()) return;
    this.handleEvents(this.engine.drainEvents());
    this.syncControls();
    this.updateAriaStatus();
    this.render();
  }

  private setFlipper(side: FlipperSide, pressed: boolean): void {
    if (this.destroyed) return;
    this.engine.setFlipper(side, pressed);
    const button = side === 'left' ? this.leftBtn : this.rightBtn;
    if (button) button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
  }

  private releaseFlippers(): void {
    this.engine.setFlipper('left', false);
    this.engine.setFlipper('right', false);
    this.leftBtn?.classList.remove('pb-touch-active');
    this.rightBtn?.classList.remove('pb-touch-active');
    this.launchBtn?.classList.remove('pb-touch-active');
    this.leftBtn?.setAttribute('aria-pressed', 'false');
    this.rightBtn?.setAttribute('aria-pressed', 'false');
  }

  private resetInputs(): void {
    this.releaseFlippers();
    this.canvasPointerId = null;
    this.canvasCharging = false;
    this.launchPointerCharging = false;
  }

  private resetEffects(): void {
    this.trail = [];
    this.particles = [];
    this.popups = [];
    this.bumperFlash.fill(0);
    this.targetFlash.fill(0);
    this.padFlash.fill(0);
    this.leftFlipperFlash = 0;
    this.rightFlipperFlash = 0;
    this.wallSoundCooldown = 0;
    this.flipperSoundCooldown = 0;
    this.visualTimeMs = 0;
  }

  private setMessage(text: string): void {
    this.message = text;
    this.messageMs = MESSAGE_MS;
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
    this.update(dt);
    this.render();
    if (!this.destroyed && !this.paused) {
      this.rafId = requestAnimationFrame(this.frame);
    }
  };

  private update(dtMs: number): void {
    this.visualTimeMs += dtMs;
    this.messageMs = Math.max(0, this.messageMs - dtMs);
    this.wallSoundCooldown = Math.max(0, this.wallSoundCooldown - dtMs);
    this.flipperSoundCooldown = Math.max(0, this.flipperSoundCooldown - dtMs);
    this.decayEffects(dtMs);
    this.updateParticles(dtMs);

    const events = this.engine.update(dtMs / 1000);
    if (events.length > 0) this.handleEvents(events);
    this.updateTrail();
    this.updateAriaStatus();
  }

  private decayEffects(dtMs: number): void {
    const bumperStep = dtMs / BUMPER_FLASH_MS;
    const targetStep = dtMs / TARGET_FLASH_MS;
    const padStep = dtMs / PAD_FLASH_MS;
    for (let index = 0; index < this.bumperFlash.length; index += 1) {
      this.bumperFlash[index] = Math.max(0, (this.bumperFlash[index] ?? 0) - bumperStep);
    }
    for (let index = 0; index < this.targetFlash.length; index += 1) {
      this.targetFlash[index] = Math.max(0, (this.targetFlash[index] ?? 0) - targetStep);
    }
    for (let index = 0; index < this.padFlash.length; index += 1) {
      this.padFlash[index] = Math.max(0, (this.padFlash[index] ?? 0) - padStep);
    }
    this.leftFlipperFlash = Math.max(0, this.leftFlipperFlash - dtMs / FLIPPER_FLASH_MS);
    this.rightFlipperFlash = Math.max(0, this.rightFlipperFlash - dtMs / FLIPPER_FLASH_MS);
    for (const popup of this.popups) popup.life -= dtMs;
    this.popups = this.popups.filter((popup) => popup.life > 0);
  }

  private updateTrail(): void {
    const ball = this.engine.state.ball;
    if (!ball || this.engine.status !== 'playing' || this.reducedMotion) {
      if (this.trail.length > 0) this.trail = [];
      return;
    }
    const last = this.trail[this.trail.length - 1];
    if (last && Math.hypot(last.x - ball.x, last.y - ball.y) < 7) return;
    this.trail.push({ x: ball.x, y: ball.y });
    if (this.trail.length > MAX_TRAIL) this.trail.shift();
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
      particle.vy += (260 * dtMs) / 1000;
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
    lifeMs = 540,
  ): void {
    const total = this.reducedMotion ? Math.max(1, Math.round(count * 0.25)) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const magnitude = speed * (0.35 + Math.random() * 0.85);
      const maxLife = lifeMs * (0.6 + Math.random() * 0.7);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * magnitude,
        vy: Math.sin(angle) * magnitude - 40,
        life: maxLife,
        maxLife,
        size: 1.4 + Math.random() * 2.4,
        color,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private spawnPopup(x: number, y: number, text: string, color: string): void {
    this.popups.push({ x, y, text, color, life: POPUP_MS, maxLife: POPUP_MS });
  }

  private handleEvents(events: PinballEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'serve': {
          this.trail = [];
          break;
        }
        case 'launch': {
          this.trail = [];
          this.setMessage('弹珠发射！');
          sound.play('shoot');
          this.syncControls();
          break;
        }
        case 'wall-bounce': {
          if (event.impact > 260) {
            if (this.wallSoundCooldown <= 0) {
              sound.play('bounce');
              this.wallSoundCooldown = WALL_SOUND_COOLDOWN_MS;
            }
            this.spawnBurst(event.x, event.y, '#a5f3fc', 3, 90, 300);
          }
          break;
        }
        case 'bumper-hit': {
          this.bumperFlash[event.id] = 1;
          this.spawnBurst(
            event.x,
            event.y,
            BUMPER_PARTICLE_COLORS[event.id % BUMPER_PARTICLE_COLORS.length] ?? '#c4b5fd',
            10,
            210,
          );
          this.spawnPopup(event.x, event.y - 26, `+${event.points}`, '#ede9fe');
          sound.play('hit');
          this.syncControls();
          break;
        }
        case 'target-hit': {
          this.targetFlash[event.id] = 1;
          this.spawnBurst(event.x, event.y, TARGET_PARTICLE_COLOR, event.bonus > 0 ? 18 : 8, 190);
          this.spawnPopup(
            event.x,
            event.y - 24,
            event.bonus > 0 ? `+${event.points}  奖励 +${event.bonus}` : `+${event.points}`,
            '#fcd34d',
          );
          if (event.bonus > 0) {
            this.spawnBurst(230, 300, '#fbbf24', 30, 320, 900);
            sound.play('powerup');
          } else {
            sound.play('score');
          }
          this.syncControls();
          break;
        }
        case 'pad-hit': {
          this.padFlash[event.id] = 1;
          this.spawnBurst(event.x, event.y, PAD_PARTICLE_COLOR, 6, 150, 380);
          sound.play('bounce');
          this.syncControls();
          break;
        }
        case 'flipper-hit': {
          if (event.side === 'left') this.leftFlipperFlash = 1;
          else this.rightFlipperFlash = 1;
          this.spawnBurst(
            event.x,
            event.y,
            event.side === 'left' ? '#a5f3fc' : '#fbcfe8',
            4,
            120,
            300,
          );
          if (this.flipperSoundCooldown <= 0) {
            sound.play('flip');
            this.flipperSoundCooldown = FLIPPER_SOUND_COOLDOWN_MS;
          }
          break;
        }
        case 'lane-return': {
          this.trail = [];
          this.setMessage('球回到发射口');
          sound.play('tick');
          this.syncControls();
          break;
        }
        case 'drain': {
          this.trail = [];
          this.popups = [];
          this.spawnBurst(230, 790, '#fb7185', 16, 260, 700);
          sound.play('error');
          this.setMessage(
            event.ballsLeft > 0 ? `漏球！剩余 ${event.ballsLeft} 颗` : '最后一颗球漏掉了',
          );
          this.syncControls();
          break;
        }
        case 'game-over': {
          this.finishGame();
          break;
        }
        case 'nudge': {
          this.spawnBurst(event.x, event.y, BALL_PARTICLE_COLOR, 4, 120, 300);
          break;
        }
        default:
          break;
      }
    }
    this.updateAriaStatus();
  }

  private finishGame(): void {
    const score = this.engine.state.score;
    this.newBest = isNewBest(score, this.best);
    this.best = mergeBest(this.best, score);
    store.set(BEST_KEY, this.best);
    this.syncControls();
    this.updateAriaStatus();
    sound.play(this.newBest ? 'win' : 'lose');
  }

  private syncControls(): void {
    const status = this.engine.status;
    const launch = this.launchBtn;
    const restart = this.restartBtn;
    if (launch) {
      let label: string;
      if (status === 'ready') label = '开始';
      else if (status === 'gameover') label = '重开';
      else if (status === 'launch') label = this.engine.state.charging ? '松开' : '发射';
      else label = '发射';
      if (launch.textContent !== label) launch.textContent = label;
      launch.disabled = this.paused || status === 'playing';
    }
    if (restart) restart.disabled = this.paused;
    if (this.leftBtn) this.leftBtn.disabled = this.paused;
    if (this.rightBtn) this.rightBtn.disabled = this.paused;
  }

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const state = this.engine.state;
    let text: string;
    if (this.paused) {
      text = '弹珠台已暂停';
    } else if (state.status === 'ready') {
      text = `弹珠台，最高分 ${this.best} 分，按空格开始`;
    } else if (state.status === 'gameover') {
      text = `游戏结束，本局 ${state.score} 分，最高分 ${this.best} 分`;
    } else if (state.status === 'launch') {
      const ball = state.ballNumber;
      text = `第 ${ball} 颗球等待发射，得分 ${state.score}`;
    } else {
      text = `第 ${state.ballNumber} 颗球在台面上，得分 ${state.score}，剩余 ${state.ballsLeft} 颗球`;
    }
    if (this.messageMs > 0 && this.message && state.status !== 'ready') {
      text += `，${this.message}`;
    }
    if (element.textContent !== text) element.textContent = text;
  }

  private computeSize(): void {
    const root = this.root;
    const canvas = this.canvas;
    if (!root || !canvas) return;
    const w = Math.max(1, Math.floor(root.clientWidth));
    const h = Math.max(1, Math.floor(root.clientHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const toolbarH = this.toolbar ? Math.round(this.toolbar.getBoundingClientRect().height) : 40;
    // Portrait phones reserve the measured touch strip (including any safe-area inset);
    // in landscape the pads sit in the empty side margins so the table keeps full height.
    let bottomInset = 0;
    if (this.coarse && w <= h) {
      const measured = this.touchBar?.getBoundingClientRect().height ?? 0;
      bottomInset = measured > 20 ? Math.round(measured) : 84;
    }
    this.layout = computeLayout(w, h, dpr, toolbarH, bottomInset);
    this.syncControls();
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const visual: VisualState = {
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      paused: this.paused,
      best: this.best,
      newBest: this.newBest,
      trail: this.trail,
      particles: this.particles,
      popups: this.popups,
      bumperFlash: this.bumperFlash,
      targetFlash: this.targetFlash,
      padFlash: this.padFlash,
      leftFlipperFlash: this.leftFlipperFlash,
      rightFlipperFlash: this.rightFlipperFlash,
      message: this.messageMs > 0 ? this.message : null,
    };
    drawScene(ctx, this.layout, this.engine, visual);
  }

  private onCanvasPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const status = this.engine.status;
    if (status === 'ready') {
      event.preventDefault();
      this.startGame();
      return;
    }
    if (status === 'gameover') {
      event.preventDefault();
      this.restartGame();
      return;
    }
    if (status !== 'launch') return;
    event.preventDefault();
    this.canvasPointerId = event.pointerId;
    this.canvasCharging = true;
    this.engine.beginCharge();
    try {
      this.canvas?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
    this.syncControls();
  };

  private onCanvasPointerUp = (event: PointerEvent): void => {
    if (this.canvasPointerId !== null && event.pointerId !== this.canvasPointerId) return;
    this.canvasPointerId = null;
    const wasCharging = this.canvasCharging;
    this.canvasCharging = false;
    if (!wasCharging) return;
    event.preventDefault();
    this.releaseLaunch();
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.destroyed) return;
    this.render();
  };

  private onCoarseChange = (event: MediaQueryListEvent): void => {
    this.coarse = event.matches;
    if (this.destroyed) return;
    this.computeSize();
    this.render();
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

    if (key === 'a' || key === 'arrowleft') {
      event.preventDefault();
      if (!event.repeat) this.setFlipper('left', true);
      return;
    }
    if (key === 'd' || key === 'arrowright') {
      event.preventDefault();
      if (!event.repeat) this.setFlipper('right', true);
      return;
    }
    if (key === ' ') {
      event.preventDefault();
      if (event.repeat) return;
      const status = this.engine.status;
      if (status === 'ready') {
        this.startGame();
        this.engine.beginCharge();
      } else if (status === 'gameover') {
        this.restartGame();
      } else if (status === 'launch') {
        this.engine.beginCharge();
      }
      this.syncControls();
      this.updateAriaStatus();
      return;
    }
    if (key === 'enter') {
      event.preventDefault();
      if (event.repeat) return;
      const status = this.engine.status;
      if (status === 'ready') {
        this.startGame();
      } else if (status === 'gameover') {
        this.restartGame();
      } else if (status === 'launch') {
        this.releaseLaunch();
      }
      return;
    }
    if (key === 'r') {
      if (event.repeat) return;
      event.preventDefault();
      this.restartGame();
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (this.destroyed) return;
    const key = event.key.toLowerCase();
    if (key === 'a' || key === 'arrowleft') {
      this.setFlipper('left', false);
      return;
    }
    if (key === 'd' || key === 'arrowright') {
      this.setFlipper('right', false);
      return;
    }
    if (key === ' ') {
      if (this.paused) return;
      if (this.engine.status === 'launch' && this.engine.state.charging) this.releaseLaunch();
    }
  };

  private onWindowBlur = (): void => {
    this.resetInputs();
    this.engine.state.charging = false;
    this.engine.state.launchPower = 0;
    this.syncControls();
  };
}
