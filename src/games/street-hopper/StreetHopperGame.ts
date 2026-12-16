import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { StreetHopperEngine, type Direction } from './engine';
import {
  computeLayout,
  dpadRect,
  directionFromKey,
  directionFromVector,
  drawScene,
  type StreetLayout,
  type StreetVisualState,
} from './renderer';
import { BEST_SCORE_KEY, isNewBest, sanitizeBestScore } from './score';
import './styles.css';

const store = storage.game('street-hopper');
const MAX_FRAME_MS = 50;
const HOP_ANIM_MS = 130;
const DAMAGE_MS = 420;
const LEVEL_FLASH_MS = 1500;
const HOME_FLASH_MS = 650;
const SWIPE_MIN_PX = 24;
const LOW_TIME_SECONDS = 5;

interface PointerStart {
  id: number;
  x: number;
  y: number;
}

/** Canvas 2D street-crossing game with keyboard, swipe and a virtual D-pad. */
export class StreetHopperGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private dpad: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new StreetHopperEngine();
  private best = 0;
  private recordAtStart = 0;
  private newRecord = false;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private layout: StreetLayout = computeLayout(360, 640, 1, false);
  private visualX = 6.5;
  private visualRow = 12;
  private facing: 1 | -1 = 1;

  private timeMs = 0;
  private hopMs = 0;
  private damageMs = 0;
  private levelFlashMs = 0;
  private homeFlash = [0, 0, 0, 0, 0];
  private lastTickSecond = -1;
  private pointerStart: PointerStart | null = null;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.engine = new StreetHopperEngine();
    this.best = sanitizeBestScore(store.get<unknown>(BEST_SCORE_KEY, 0));
    this.recordAtStart = this.best;
    this.newRecord = false;
    this.pointerStart = null;

    if (typeof window.matchMedia === 'function') {
      this.motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = this.motionQuery.matches;
      this.motionQuery.addEventListener('change', this.onMotionPreferenceChange);
    }

    const root = document.createElement('div');
    root.className = 'sh-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '街道穿越');

    const canvas = document.createElement('canvas');
    canvas.className = 'sh-canvas';
    canvas.setAttribute('aria-label', '街道穿越游戏场地');
    root.appendChild(canvas);

    const dpad = this.buildDpad();
    root.appendChild(dpad);

    const statusEl = document.createElement('div');
    statusEl.className = 'sh-sr';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    root.appendChild(statusEl);

    container.appendChild(root);
    this.root = root;
    this.canvas = canvas;
    this.dpad = dpad;
    this.statusEl = statusEl;

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is not available');
    this.ctx = ctx;

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('blur', this.onWindowBlur);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('contextmenu', this.onContextMenu);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed) return;
        this.computeLayout();
        this.render();
      });
      this.resizeObserver.observe(root);
    }

    this.resetEffects();
    this.snapVisualToPlayer();
    this.computeLayout();
    this.updateAriaStatus();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.engine.pause();
    this.pointerStart = null;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.render();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.pointerStart = null;
    this.lastTime = performance.now();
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
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('blur', this.onWindowBlur);
    const canvas = this.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('pointerup', this.onPointerUp);
      canvas.removeEventListener('pointercancel', this.onPointerUp);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.dpad = null;
    this.statusEl = null;
    this.pointerStart = null;
  }

  private buildDpad(): HTMLDivElement {
    const dpad = document.createElement('div');
    dpad.className = 'sh-dpad';
    dpad.setAttribute('role', 'group');
    dpad.setAttribute('aria-label', '方向控制');
    dpad.addEventListener('contextmenu', this.onContextMenu);

    const buttons: ReadonlyArray<{ direction: Direction; glyph: string; label: string }> = [
      { direction: 'up', glyph: '▲', label: '向上跳' },
      { direction: 'left', glyph: '◀', label: '向左跳' },
      { direction: 'down', glyph: '▼', label: '向下跳' },
      { direction: 'right', glyph: '▶', label: '向右跳' },
    ];
    for (const button of buttons) {
      const element = document.createElement('button');
      element.type = 'button';
      element.className = `sh-dpad-btn sh-dpad-${button.direction}`;
      element.textContent = button.glyph;
      element.setAttribute('aria-label', button.label);
      element.addEventListener('pointerdown', (event: PointerEvent) => {
        event.preventDefault();
        event.stopPropagation();
        if (this.destroyed || this.paused) return;
        if (this.engine.status === 'idle' || this.engine.status === 'finished') {
          this.startRun();
          return;
        }
        this.handleDirection(button.direction);
      });
      dpad.appendChild(element);
    }
    return dpad;
  }

  private startRun(): void {
    if (this.destroyed) return;
    sound.play('click');
    this.recordAtStart = this.best;
    this.newRecord = false;
    this.engine.start();
    this.resetEffects();
    this.snapVisualToPlayer();
    this.lastTickSecond = -1;
    this.updateAriaStatus();
    this.render();
  }

  private restartRun(): void {
    if (this.destroyed) return;
    sound.play('click');
    this.recordAtStart = this.best;
    this.newRecord = false;
    this.engine.restart();
    this.resetEffects();
    this.snapVisualToPlayer();
    this.lastTickSecond = -1;
    this.updateAriaStatus();
    this.render();
  }

  private resetEffects(): void {
    this.hopMs = 0;
    this.damageMs = 0;
    this.levelFlashMs = 0;
    this.homeFlash = [0, 0, 0, 0, 0];
    this.facing = 1;
  }

  private snapVisualToPlayer(): void {
    this.visualX = this.engine.player.x;
    this.visualRow = this.engine.player.row;
  }

  private handleDirection(direction: Direction): void {
    if (this.engine.status !== 'playing') return;
    if (!this.engine.tryHop(direction)) return;
    this.processEvents();
    this.syncBest();
    this.render();
  }

  private processEvents(): void {
    let announce = false;
    for (const event of this.engine.drainEvents()) {
      switch (event.type) {
        case 'hop': {
          sound.play('move');
          this.hopMs = HOP_ANIM_MS;
          if (event.direction === 'left') this.facing = -1;
          else if (event.direction === 'right') this.facing = 1;
          break;
        }
        case 'hit': {
          sound.play('hit');
          this.damageMs = DAMAGE_MS;
          announce = true;
          break;
        }
        case 'drown': {
          sound.play('error');
          this.damageMs = DAMAGE_MS;
          announce = true;
          break;
        }
        case 'timeout': {
          sound.play('error');
          this.damageMs = DAMAGE_MS;
          announce = true;
          break;
        }
        case 'home': {
          sound.play('score');
          this.homeFlash[event.slot] = HOME_FLASH_MS;
          announce = true;
          break;
        }
        case 'level-complete': {
          sound.play('clear');
          this.levelFlashMs = LEVEL_FLASH_MS;
          announce = true;
          break;
        }
        case 'game-over': {
          sound.play('lose');
          this.newRecord = isNewBest(event.score, this.recordAtStart);
          announce = true;
          break;
        }
        default:
          break;
      }
    }
    if (announce) this.updateAriaStatus();
  }

  private syncBest(): void {
    if (this.engine.score > this.best) {
      this.best = this.engine.score;
      store.set(BEST_SCORE_KEY, this.best);
    }
  }

  private tickSound(): void {
    if (this.engine.status !== 'playing') {
      this.lastTickSecond = -1;
      return;
    }
    const seconds = Math.ceil(this.engine.timeLeft);
    if (seconds > LOW_TIME_SECONDS) {
      this.lastTickSecond = -1;
      return;
    }
    if (seconds >= 1 && seconds !== this.lastTickSecond) {
      this.lastTickSecond = seconds;
      sound.play('tick');
    }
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
      this.engine.update(dt / 1000);
      this.processEvents();
      this.syncBest();
      this.tickSound();
      this.updateAriaStatus();
    }

    this.updateVisuals(dt);
    this.render();
    if (!this.destroyed && !this.paused) {
      this.rafId = requestAnimationFrame(this.frame);
    }
  };

  private updateVisuals(dt: number): void {
    const targetX = this.engine.player.x;
    const targetRow = this.engine.player.row;
    const dx = targetX - this.visualX;
    const dy = targetRow - this.visualRow;
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > 2.2) {
      this.snapVisualToPlayer();
    } else {
      const easing = 1 - Math.exp(-dt / (this.reducedMotion ? 24 : 42));
      this.visualX += dx * easing;
      this.visualRow += dy * easing;
      if (Math.abs(targetX - this.visualX) < 0.002) this.visualX = targetX;
      if (Math.abs(targetRow - this.visualRow) < 0.002) this.visualRow = targetRow;
    }

    this.hopMs = Math.max(0, this.hopMs - dt);
    this.damageMs = Math.max(0, this.damageMs - dt);
    this.levelFlashMs = Math.max(0, this.levelFlashMs - dt);
    for (let index = 0; index < this.homeFlash.length; index += 1) {
      this.homeFlash[index] = Math.max(0, this.homeFlash[index] - dt);
    }
  }

  private computeLayout(): void {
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
    const coarse =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    this.layout = computeLayout(w, h, dpr, coarse);
    this.positionDpad();
  }

  private positionDpad(): void {
    const dpad = this.dpad;
    if (!dpad) return;
    const show = this.layout.coarse && this.layout.dpadSize > 0;
    dpad.style.display = show ? 'grid' : 'none';
    if (!show) return;
    const rect = dpadRect(this.layout);
    dpad.style.left = `${rect.left}px`;
    dpad.style.top = `${rect.top}px`;
    dpad.style.width = `${rect.width}px`;
    dpad.style.height = `${rect.height}px`;
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const state: StreetVisualState = {
      timeMs: this.timeMs,
      reducedMotion: this.reducedMotion,
      visualX: this.visualX,
      visualRow: this.visualRow,
      facing: this.facing,
      hopPulse: this.hopMs / HOP_ANIM_MS,
      damageFlash: this.damageMs / DAMAGE_MS,
      levelFlash: this.levelFlashMs / LEVEL_FLASH_MS,
      homeFlash: this.homeFlash.map((value) => value / HOME_FLASH_MS),
      best: Math.max(this.best, this.engine.score),
      previousBest: this.recordAtStart,
      newRecord: this.newRecord,
    };
    drawScene(ctx, this.layout, this.engine, state);
  }

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    let text: string;
    switch (engine.status) {
      case 'finished':
        text = `游戏结束，本局得分 ${engine.score}，历史最高 ${Math.max(this.best, engine.score)}，到达第 ${engine.level} 关`;
        break;
      case 'paused':
        text = `已暂停，第 ${engine.level} 关，得分 ${engine.score}，剩余生命 ${engine.lives}`;
        break;
      case 'playing':
        text = `第 ${engine.level} 关，得分 ${engine.score}，剩余生命 ${engine.lives}，剩余时间 ${Math.ceil(
          engine.timeLeft,
        )} 秒`;
        break;
      default:
        text =
          '街道穿越：按空格或点击开始。方向键或 WASD 四向跳跃，手机可滑动或点方向键；进入顶部五个港湾过关。';
        break;
    }
    if (element.textContent !== text) element.textContent = text;
  }

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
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

    if (key === ' ' || key === 'enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (this.engine.status === 'idle' || this.engine.status === 'finished') this.startRun();
      return;
    }
    if (key === 'r') {
      event.preventDefault();
      if (!event.repeat) this.restartRun();
      return;
    }

    const direction = directionFromKey(key);
    if (!direction) return;
    event.preventDefault();
    if (event.repeat) return;
    this.handleDirection(direction);
  };

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this.pointerStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
    try {
      this.canvas?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
    event.preventDefault();
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    const start = this.pointerStart;
    if (!start || start.id !== event.pointerId) return;
    this.pointerStart = null;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.hypot(dx, dy) >= SWIPE_MIN_PX) {
      const direction = directionFromVector(dx, dy);
      if (direction) this.handleDirection(direction);
    } else if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      this.startRun();
    }
    event.preventDefault();
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onWindowBlur = (): void => {
    this.pointerStart = null;
  };
}
