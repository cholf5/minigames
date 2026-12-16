import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { PixelJumpEngine, type PixelJumpEvent } from './engine';
import {
  computeLayout,
  drawScene,
  formatTime,
  type Particle,
  type PixelJumpLayout,
  type PixelJumpVisual,
} from './renderer';
import './styles.css';

const store = storage.game('pixel-jump');
const PROGRESS_KEY = 'progress';

const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 170;
const BANNER_MS = 1600;
const HIT_FLASH_MS = 320;
const SHAKE_MS = 260;
const CONFETTI_COLORS = ['#fde047', '#fb7185', '#38bdf8', '#a78bfa', '#34d399', '#f97316'];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 像素跳跳：Canvas 2D 横版平台跳跃，带键盘与移动端虚拟按键。 */
export class PixelJumpGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private stage: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private levelEl: HTMLSpanElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private progressEl: HTMLDivElement | null = null;
  private leftButton: HTMLButtonElement | null = null;
  private rightButton: HTMLButtonElement | null = null;
  private jumpButton: HTMLButtonElement | null = null;

  private engine = new PixelJumpEngine();
  private layout: PixelJumpLayout = computeLayout(800, 600, 1);
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;
  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;

  private visualTimeMs = 0;
  private particles: Particle[] = [];
  private bannerText = '';
  private bannerMs = 0;
  private hitFlashMs = 0;
  private shakeMs = 0;
  private shakeX = 0;
  private shakeY = 0;

  private keyLeft = false;
  private keyRight = false;
  private touchLeft = false;
  private touchRight = false;
  private canvasPointerId: number | null = null;
  private jumpPointerId: number | null = null;
  private lastAria = '';
  private lastProgress = -1;
  private lastProgressAt = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.engine = new PixelJumpEngine({
      progress: store.get<unknown>(PROGRESS_KEY, null),
    });
    this.layout = computeLayout(800, 600, 1);
    this.particles = [];
    this.bannerText = '';
    this.bannerMs = 0;
    this.hitFlashMs = 0;
    this.shakeMs = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.visualTimeMs = 0;
    this.canvasPointerId = null;
    this.jumpPointerId = null;
    this.keyLeft = false;
    this.keyRight = false;
    this.touchLeft = false;
    this.touchRight = false;
    this.lastAria = '';

    const root = document.createElement('div');
    root.className = 'pj-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '像素跳跳');

    const toolbar = document.createElement('div');
    toolbar.className = 'pj-toolbar';

    const brand = document.createElement('span');
    brand.className = 'pj-brand';
    brand.textContent = '像素跳跳';
    toolbar.appendChild(brand);

    const levelEl = document.createElement('span');
    levelEl.className = 'pj-level';
    toolbar.appendChild(levelEl);

    const hint = document.createElement('span');
    hint.className = 'pj-hint';
    hint.textContent = '← → 移动 · 空格跳跃 · R 重开';
    toolbar.appendChild(hint);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'pj-restart';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新挑战本关');
    restart.addEventListener('click', this.onRestartClick);
    toolbar.appendChild(restart);

    root.appendChild(toolbar);

    const stage = document.createElement('div');
    stage.className = 'pj-stage';

    const canvas = document.createElement('canvas');
    canvas.className = 'pj-canvas';
    canvas.setAttribute('aria-label', '像素跳跳游戏画面');
    stage.appendChild(canvas);

    const touch = document.createElement('div');
    touch.className = 'pj-touch';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'pj-touch-group pj-touch-group--left';
    const leftButton = this.buildTouchButton('◀', '向左移动', 'pj-touch-btn pj-touch-btn--move');
    const rightButton = this.buildTouchButton('▶', '向右移动', 'pj-touch-btn pj-touch-btn--move');
    leftButton.addEventListener('pointerdown', this.onTouchLeftDown);
    leftButton.addEventListener('pointerup', this.onTouchLeftUp);
    leftButton.addEventListener('pointercancel', this.onTouchLeftUp);
    leftButton.addEventListener('lostpointercapture', this.onTouchLeftUp);
    leftButton.addEventListener('contextmenu', this.onContextMenu);
    rightButton.addEventListener('pointerdown', this.onTouchRightDown);
    rightButton.addEventListener('pointerup', this.onTouchRightUp);
    rightButton.addEventListener('pointercancel', this.onTouchRightUp);
    rightButton.addEventListener('lostpointercapture', this.onTouchRightUp);
    rightButton.addEventListener('contextmenu', this.onContextMenu);
    leftGroup.appendChild(leftButton);
    leftGroup.appendChild(rightButton);
    touch.appendChild(leftGroup);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'pj-touch-group pj-touch-group--right';
    const jumpButton = this.buildTouchButton('跳', '跳跃', 'pj-touch-btn pj-touch-btn--jump');
    jumpButton.addEventListener('pointerdown', this.onTouchJumpDown);
    jumpButton.addEventListener('pointerup', this.onTouchJumpUp);
    jumpButton.addEventListener('pointercancel', this.onTouchJumpUp);
    jumpButton.addEventListener('lostpointercapture', this.onTouchJumpUp);
    jumpButton.addEventListener('contextmenu', this.onContextMenu);
    rightGroup.appendChild(jumpButton);
    touch.appendChild(rightGroup);
    stage.appendChild(touch);

    const statusEl = document.createElement('div');
    statusEl.className = 'pj-sr';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    stage.appendChild(statusEl);

    const progressEl = document.createElement('div');
    progressEl.className = 'pj-sr';
    progressEl.setAttribute('role', 'progressbar');
    progressEl.setAttribute('aria-label', '本关进度');
    progressEl.setAttribute('aria-valuemin', '0');
    progressEl.setAttribute('aria-valuemax', '100');
    progressEl.setAttribute('aria-valuenow', '0');
    progressEl.setAttribute('aria-valuetext', '0%');
    stage.appendChild(progressEl);

    root.appendChild(stage);
    container.appendChild(root);

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      root.remove();
      throw new Error('Canvas 2D context is not available');
    }

    this.root = root;
    this.stage = stage;
    this.canvas = canvas;
    this.ctx = ctx;
    this.levelEl = levelEl;
    this.statusEl = statusEl;
    this.progressEl = progressEl;
    this.leftButton = leftButton;
    this.rightButton = rightButton;
    this.jumpButton = jumpButton;

    if (typeof window.matchMedia === 'function') {
      const query = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = query.matches;
      this.motionQuery = query;
      query.addEventListener('change', this.onMotionPreferenceChange);
    }

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    canvas.addEventListener('pointerup', this.onCanvasPointerUp);
    canvas.addEventListener('pointercancel', this.onCanvasPointerUp);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed) return;
        this.computeSize();
        this.render();
      });
      this.resizeObserver.observe(stage);
    }

    this.computeSize();
    this.updateToolbar();
    this.updateAria();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.engine.pause();
    sound.play('click');
    this.clearHeldInput();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.updateAria();
    this.render();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    sound.play('click');
    this.clearHeldInput();
    this.updateAria();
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
    }
    this.root?.remove();
    this.root = null;
    this.stage = null;
    this.canvas = null;
    this.ctx = null;
    this.levelEl = null;
    this.statusEl = null;
    this.progressEl = null;
    this.leftButton = null;
    this.rightButton = null;
    this.jumpButton = null;
    this.particles = [];
    this.canvasPointerId = null;
    this.jumpPointerId = null;
    this.lastAria = '';
    this.lastProgress = -1;
    this.lastProgressAt = 0;
  }

  private buildTouchButton(label: string, aria: string, className: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.setAttribute('aria-label', aria);
    return button;
  }

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.destroyed) return;
    this.render();
  };

  private onRestartClick = (): void => {
    this.restartLevel();
  };

  private restartLevel(): void {
    if (this.destroyed || this.paused) return;
    const status = this.engine.status;
    if (status === 'idle') {
      this.engine.start();
    } else if (!this.engine.retry()) {
      return;
    }
    this.afterLevelChange();
    sound.play('click');
    this.render();
  }

  private afterLevelChange(): void {
    this.engine.clearInput();
    this.canvasPointerId = null;
    this.jumpPointerId = null;
    this.clearHeldInput();
    this.particles = [];
    this.hitFlashMs = 0;
    this.shakeMs = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.setBanner(`第 ${this.engine.state.levelIndex + 1} 关 · ${this.engine.state.level.name}`);
    this.setProgressValue(0);
    this.updateToolbar();
    this.updateAria();
  }

  private setBanner(text: string): void {
    this.bannerText = text;
    this.bannerMs = BANNER_MS;
  }

  private startLoop(): void {
    if (this.rafId !== null || this.destroyed || this.paused) return;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  private frame = (now: number): void => {
    this.rafId = null;
    if (this.destroyed || this.paused) return;
    const dt = clamp(now - this.lastTime, 0, MAX_FRAME_MS);
    this.lastTime = now;
    this.tick(dt);
    this.render();
    if (!this.destroyed && !this.paused) {
      this.rafId = requestAnimationFrame(this.frame);
    }
  };

  private tick(dtMs: number): void {
    this.visualTimeMs += dtMs;
    this.bannerMs = Math.max(0, this.bannerMs - dtMs);
    this.hitFlashMs = Math.max(0, this.hitFlashMs - dtMs);
    this.shakeMs = Math.max(0, this.shakeMs - dtMs);
    this.updateShake();
    this.updateParticles(dtMs);

    const events = this.engine.update(dtMs / 1000);
    this.engine.updateCamera(this.layout.visibleWorldWidth, dtMs / 1000);
    if (events.length > 0) this.handleEvents(events);
    this.updateProgress(dtMs);
  }

  private setProgressValue(percent: number): void {
    const element = this.progressEl;
    if (!element) return;
    this.lastProgress = percent;
    element.setAttribute('aria-valuenow', String(percent));
    element.setAttribute('aria-valuetext', `${percent}%`);
  }

  /** Keeps a lightweight, screen-reader friendly level progress value in the DOM. */
  private updateProgress(dtMs: number): void {
    const element = this.progressEl;
    if (!element) return;
    this.lastProgressAt += dtMs;
    if (this.lastProgressAt < 60) return;
    this.lastProgressAt = 0;
    const state = this.engine.state;
    const spawnX = state.level.spawn.feetX;
    const goalX = state.level.goal.baseX;
    const span = Math.max(1, goalX - spawnX);
    const playerCenter = state.player.x + state.player.w / 2;
    const percent =
      state.status === 'finished' && state.outcome === 'clear'
        ? 100
        : Math.round(clamp((playerCenter - spawnX) / span, 0, 1) * 100);
    if (percent !== this.lastProgress) this.setProgressValue(percent);
  }

  private updateShake(): void {
    if (this.shakeMs <= 0 || this.reducedMotion) {
      this.shakeX = 0;
      this.shakeY = 0;
      return;
    }
    const strength = 5 * (this.shakeMs / SHAKE_MS);
    this.shakeX = (Math.random() * 2 - 1) * strength;
    this.shakeY = (Math.random() * 2 - 1) * strength;
  }

  private updateParticles(dtMs: number): void {
    if (this.particles.length === 0) return;
    const next: Particle[] = [];
    for (const particle of this.particles) {
      particle.life -= dtMs;
      if (particle.life <= 0) continue;
      particle.x += (particle.vx * dtMs) / 1000;
      particle.y += (particle.vy * dtMs) / 1000;
      particle.vx *= Math.exp(-dtMs / 380);
      const gravity = particle.kind === 'dust' ? 70 : particle.kind === 'confetti' ? 260 : 180;
      particle.vy += gravity * (dtMs / 1000);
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
    const total = this.reducedMotion ? Math.max(1, Math.round(count * 0.3)) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const magnitude = speed * (0.35 + Math.random() * 0.85);
      const maxLife = lifeMs * (0.65 + Math.random() * 0.6);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * magnitude,
        vy: Math.sin(angle) * magnitude - (kind === 'dust' ? 30 : 40),
        life: maxLife,
        maxLife,
        size: (kind === 'dust' ? 2.5 : 2) + Math.random() * 2.6,
        color,
        kind,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private spawnConfetti(x: number, y: number): void {
    const count = this.reducedMotion ? 10 : 40;
    for (let index = 0; index < count; index += 1) {
      const maxLife = 900 + Math.random() * 700;
      this.particles.push({
        x,
        y,
        vx: (Math.random() * 2 - 1) * 210,
        vy: -140 - Math.random() * 260,
        life: maxLife,
        maxLife,
        size: 2.5 + Math.random() * 3,
        color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
        kind: 'confetti',
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private handleEvents(events: PixelJumpEvent[]): void {
    let ariaDirty = false;
    for (const event of events) {
      switch (event.type) {
        case 'jump': {
          sound.play(event.double ? 'tick' : 'select');
          this.spawnBurst(event.x, event.y, '#e2e8f0', event.double ? 7 : 5, 90, 320, 'dust');
          break;
        }
        case 'land': {
          if (event.impact > 420) {
            this.spawnBurst(
              event.x,
              event.y,
              '#e2e8f0',
              event.impact > 900 ? 8 : 5,
              120,
              380,
              'dust',
            );
          }
          break;
        }
        case 'coin': {
          sound.play('score');
          this.spawnBurst(event.x, event.y, '#fde047', 9, 160, 430);
          this.spawnBurst(event.x, event.y, '#fff7ed', 3, 90, 320);
          ariaDirty = true;
          break;
        }
        case 'checkpoint': {
          sound.play('powerup');
          this.setBanner('存档点已激活');
          this.spawnBurst(event.x, event.y - 20, '#fde047', 14, 170, 520);
          ariaDirty = true;
          break;
        }
        case 'stomp': {
          sound.play('bounce');
          this.spawnBurst(event.x, event.y, '#a78bfa', 12, 190, 420);
          ariaDirty = true;
          break;
        }
        case 'damaged': {
          sound.play('hit');
          this.hitFlashMs = HIT_FLASH_MS;
          this.shakeMs = SHAKE_MS;
          this.spawnBurst(event.x, event.y, '#fb7185', 16, 260, 460);
          this.spawnBurst(event.x, event.y, '#f8fafc', 5, 140, 360);
          ariaDirty = true;
          break;
        }
        case 'respawn': {
          this.spawnBurst(event.x, event.y - 10, '#7dd3fc', 10, 130, 420);
          break;
        }
        case 'level-clear': {
          sound.play('win');
          store.set(PROGRESS_KEY, this.engine.progress);
          const goal = this.engine.state.level.goal;
          this.spawnConfetti(goal.baseX, goal.baseY - 90);
          this.spawnBurst(goal.baseX, goal.baseY - 70, '#fde047', 24, 240, 700, 'confetti');
          this.setBanner(
            event.summary.lastLevel ? '全部通关！' : `第 ${event.summary.levelIndex + 1} 关过关！`,
          );
          this.updateToolbar();
          this.setProgressValue(100);
          ariaDirty = true;
          break;
        }
        case 'level-failed': {
          sound.play('lose');
          this.shakeMs = SHAKE_MS;
          this.setBanner('挑战失败');
          ariaDirty = true;
          break;
        }
        default:
          break;
      }
    }
    if (ariaDirty) this.updateAria();
  }

  private handlePrimaryAction(): void {
    if (this.destroyed || this.paused) return;
    const status = this.engine.status;
    if (status === 'idle') {
      this.engine.start();
      this.afterLevelChange();
      sound.play('click');
      this.render();
      return;
    }
    if (status !== 'finished') return;
    const summary = this.engine.state.summary;
    if (summary?.outcome === 'clear') {
      if (summary.lastLevel) this.engine.restartCampaign();
      else this.engine.advance();
      this.afterLevelChange();
      sound.play('select');
    } else {
      this.engine.retry();
      this.afterLevelChange();
      sound.play('click');
    }
    this.render();
  }

  private syncInput(): void {
    this.engine.setInput(this.keyLeft || this.touchLeft, this.keyRight || this.touchRight);
  }

  private clearHeldInput(): void {
    this.keyLeft = false;
    this.keyRight = false;
    this.touchLeft = false;
    this.touchRight = false;
    this.engine.clearInput();
    this.setPressed(this.leftButton, false);
    this.setPressed(this.rightButton, false);
    this.setPressed(this.jumpButton, false);
  }

  private setPressed(button: HTMLButtonElement | null, pressed: boolean): void {
    if (!button) return;
    button.classList.toggle('is-pressed', pressed);
    button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
  }

  private commitTouchInput(): void {
    this.syncInput();
    this.setPressed(this.leftButton, this.touchLeft);
    this.setPressed(this.rightButton, this.touchRight);
  }

  private onTouchLeftDown = (event: PointerEvent): void => {
    event.preventDefault();
    if (this.destroyed || this.paused) return;
    this.touchLeft = true;
    this.capturePointer(event.currentTarget, event.pointerId);
    this.commitTouchInput();
  };

  private onTouchLeftUp = (event: PointerEvent): void => {
    if (this.destroyed) return;
    event.preventDefault();
    this.touchLeft = false;
    this.commitTouchInput();
  };

  private onTouchRightDown = (event: PointerEvent): void => {
    event.preventDefault();
    if (this.destroyed || this.paused) return;
    this.touchRight = true;
    this.capturePointer(event.currentTarget, event.pointerId);
    this.commitTouchInput();
  };

  private onTouchRightUp = (event: PointerEvent): void => {
    if (this.destroyed) return;
    event.preventDefault();
    this.touchRight = false;
    this.commitTouchInput();
  };

  private onTouchJumpDown = (event: PointerEvent): void => {
    event.preventDefault();
    if (this.destroyed || this.paused) return;
    this.capturePointer(event.currentTarget, event.pointerId);
    this.jumpPointerId = event.pointerId;
    this.setPressed(this.jumpButton, true);
    if (this.engine.status !== 'playing') {
      this.handlePrimaryAction();
      return;
    }
    this.engine.pressJump();
  };

  private onTouchJumpUp = (event: PointerEvent): void => {
    if (this.destroyed) return;
    event.preventDefault();
    if (this.jumpPointerId !== null && this.jumpPointerId !== event.pointerId) return;
    this.jumpPointerId = null;
    this.setPressed(this.jumpButton, false);
    this.engine.releaseJump();
  };

  private capturePointer(target: EventTarget | null, pointerId: number): void {
    const element = target as HTMLElement | null;
    if (!element || typeof element.setPointerCapture !== 'function') return;
    try {
      element.setPointerCapture(pointerId);
    } catch {
      // Pointer capture is best effort.
    }
  }

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onCanvasPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    if (this.engine.status !== 'playing') {
      this.handlePrimaryAction();
      return;
    }
    this.canvasPointerId = event.pointerId;
    this.capturePointer(this.canvas, event.pointerId);
    this.engine.pressJump();
  };

  private onCanvasPointerUp = (event: PointerEvent): void => {
    if (this.canvasPointerId === null || this.canvasPointerId !== event.pointerId) return;
    this.canvasPointerId = null;
    if (this.destroyed || this.paused) return;
    this.engine.releaseJump();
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
      this.keyLeft = true;
      this.syncInput();
      return;
    }
    if (key === 'arrowright' || key === 'd') {
      event.preventDefault();
      this.keyRight = true;
      this.syncInput();
      return;
    }
    if (key === ' ' || key === 'arrowup' || key === 'w' || key === 'enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (this.engine.status !== 'playing') {
        this.handlePrimaryAction();
        return;
      }
      this.engine.pressJump();
      return;
    }
    if (key === 'r') {
      event.preventDefault();
      if (event.repeat) return;
      this.restartLevel();
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    const key = event.key.toLowerCase();
    if (key === 'arrowleft' || key === 'a') {
      this.keyLeft = false;
      this.syncInput();
      return;
    }
    if (key === 'arrowright' || key === 'd') {
      this.keyRight = false;
      this.syncInput();
      return;
    }
    if (key === ' ' || key === 'arrowup' || key === 'w' || key === 'enter') {
      this.engine.releaseJump();
    }
  };

  private onWindowBlur = (): void => {
    this.clearHeldInput();
    this.canvasPointerId = null;
    this.jumpPointerId = null;
  };

  private updateToolbar(): void {
    const levelEl = this.levelEl;
    if (!levelEl) return;
    const state = this.engine.state;
    levelEl.textContent = `第 ${state.levelIndex + 1} / ${this.engine.levelCount} 关 · ${state.level.name}`;
  }

  private updateAria(): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    const state = engine.state;
    let text: string;
    if (state.status === 'idle') {
      const best = engine.bestTimeMs;
      text = `像素跳跳，第 ${state.levelIndex + 1} 关 ${state.level.name}，最佳用时 ${
        best === null ? '暂无' : formatTime(best)
      }，按空格开始`;
    } else if (state.status === 'paused') {
      text = '游戏已暂停';
    } else if (state.status === 'finished') {
      const summary = state.summary;
      if (summary?.outcome === 'clear') {
        text = `第 ${summary.levelIndex + 1} 关 ${summary.levelName} 过关，用时 ${formatTime(
          summary.timeMs,
        )}，金币 ${summary.coins} / ${summary.coinTotal}，最佳用时 ${
          summary.bestTimeMs === null ? '暂无' : formatTime(summary.bestTimeMs)
        }`;
      } else {
        text = `挑战失败，${state.level.name} 本关生命耗尽，用时 ${formatTime(
          state.timeMs,
        )}，金币 ${state.coins} / ${state.level.coinTotal}`;
      }
    } else {
      text = `第 ${state.levelIndex + 1} 关 ${state.level.name}，生命 ${state.lives}，金币 ${state.coins} / ${state.level.coinTotal}`;
    }
    if (text !== this.lastAria) {
      this.lastAria = text;
      element.textContent = text;
    }
  }

  private computeSize(): void {
    const stage = this.stage;
    const canvas = this.canvas;
    if (!stage || !canvas) return;
    const width = Math.max(1, Math.floor(stage.clientWidth));
    const height = Math.max(1, Math.floor(stage.clientHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    this.layout = computeLayout(width, height, dpr);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const visual: PixelJumpVisual = {
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      particles: this.particles,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      hitFlash: this.hitFlashMs / HIT_FLASH_MS,
      bannerText: this.bannerText,
      bannerTimer: this.bannerMs / BANNER_MS,
    };
    drawScene(ctx, this.layout, this.engine, visual);
  }
}
