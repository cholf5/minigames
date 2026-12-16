import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  HOLES,
  MIN_PUTT_POWER,
  MiniGolfEngine,
  aimFromDrag,
  holeScoreLabel,
  isNewBest,
  sanitizeBest,
  type MiniGolfEvent,
  type MiniGolfSummary,
  type Vec2,
} from './engine';
import {
  computeLayout,
  drawScene,
  isPointInRect,
  screenToWorld,
  type MiniGolfAimVisual,
  type MiniGolfBanner,
  type MiniGolfEffect,
  type MiniGolfLayout,
  type MiniGolfVisualState,
} from './renderer';
import './styles.css';

const store = storage.game('mini-golf');
const BEST_KEY = 'best';

const MAX_FRAME_MS = 50;
const MAX_PULL_SCREEN_PX = 150;
const AIM_KEY_STEP = 0.075;
const POWER_KEY_STEP = 0.05;
const DEFAULT_POWER = 0.55;
const BANNER_HOLE_MS = 1700;
const BANNER_RESULT_MS = 1500;
const BANNER_WATER_MS = 1400;
const EFFECT_MS = 950;
const TRAIL_FADE_MS = 650;
const MAX_EFFECTS = 6;
const POWER_MIN = 0.08;

const PAR_LIST: readonly number[] = HOLES.map((hole) => hole.par);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return (
    element.tagName === 'INPUT' ||
    element.tagName === 'TEXTAREA' ||
    element.tagName === 'SELECT' ||
    element.isContentEditable
  );
}

/** Canvas 2D nine-hole mini golf with a slingshot drag, sand, ponds and stone walls. */
export class MiniGolfGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new MiniGolfEngine();
  private layout: MiniGolfLayout = computeLayout(320, 480, 1);
  private best = 0;

  private timeMs = 0;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;
  private resizeObserver: ResizeObserver | null = null;
  private mediaQuery: MediaQueryList | null = null;

  private activePointerId: number | null = null;
  private dragging = false;
  private dragPointer: Vec2 | null = null;
  private dragAim: { direction: Vec2; power: number } | null = null;
  private aimAngle = 0;
  private aimPower = DEFAULT_POWER;

  private effects: MiniGolfEffect[] = [];
  private banner: MiniGolfBanner | null = null;
  private bannerQueue: MiniGolfBanner[] = [];
  private newRecord = false;
  private trailOpacity = 0;
  private trailFadeMs = 0;
  private lastBounceAt = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.best = sanitizeBest(store.get<unknown>(BEST_KEY, 0));
    this.engine = new MiniGolfEngine();
    this.timeMs = 0;
    this.effects = [];
    this.banner = null;
    this.bannerQueue = [];
    this.newRecord = false;
    this.trailOpacity = 0;
    this.trailFadeMs = 0;
    this.activePointerId = null;
    this.dragging = false;
    this.dragPointer = null;
    this.dragAim = null;
    this.aimAngle = 0;
    this.aimPower = DEFAULT_POWER;
    this.lastBounceAt = 0;

    const root = document.createElement('div');
    root.className = 'mini-golf-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '迷你高尔夫');

    const canvas = document.createElement('canvas');
    canvas.className = 'mini-golf-canvas';
    canvas.setAttribute('aria-label', '迷你高尔夫球场');
    root.appendChild(canvas);

    const statusEl = document.createElement('div');
    statusEl.className = 'mini-golf-sr';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    root.appendChild(statusEl);

    container.appendChild(root);
    this.root = root;
    this.canvas = canvas;
    this.statusEl = statusEl;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      root.remove();
      this.root = null;
      this.canvas = null;
      this.statusEl = null;
      throw new Error('Canvas 2D context is not available');
    }
    this.ctx = ctx;

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('blur', this.onWindowBlur);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerCancel);
    canvas.addEventListener('contextmenu', this.onContextMenu);

    if (typeof window.matchMedia === 'function') {
      const query = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.mediaQuery = query;
      this.reducedMotion = query.matches;
      if (typeof query.addEventListener === 'function') {
        query.addEventListener('change', this.onReducedMotionChange);
      }
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed) return;
        this.computeLayout();
        this.render();
      });
      this.resizeObserver.observe(root);
    }

    this.computeLayout();
    this.resetAim();
    this.updateAria();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.engine.pause();
    this.cancelDrag();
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
    this.lastTime = performance.now();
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
    const query = this.mediaQuery;
    if (query && typeof query.removeEventListener === 'function') {
      query.removeEventListener('change', this.onReducedMotionChange);
    }
    this.mediaQuery = null;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('blur', this.onWindowBlur);
    const canvas = this.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('pointermove', this.onPointerMove);
      canvas.removeEventListener('pointerup', this.onPointerUp);
      canvas.removeEventListener('pointercancel', this.onPointerCancel);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.statusEl = null;
    this.effects = [];
    this.banner = null;
    this.bannerQueue = [];
    this.activePointerId = null;
    this.dragging = false;
    this.dragAim = null;
    this.dragPointer = null;
  }

  private startGame(): void {
    if (this.destroyed || this.paused) return;
    this.engine.start();
    this.effects = [];
    this.banner = null;
    this.bannerQueue = [];
    this.newRecord = false;
    this.trailOpacity = 0;
    this.trailFadeMs = 0;
    this.dragAim = null;
    this.dragging = false;
    this.activePointerId = null;
    this.dragPointer = null;
    this.resetAim();
    this.processEvents();
    sound.play('select');
    this.updateAria();
    this.render();
  }

  private resetAim(): void {
    const ball = this.engine.ballPosition;
    const cup = this.engine.hole.cup;
    this.aimAngle = Math.atan2(cup.y - ball.y, cup.x - ball.x);
    this.aimPower = DEFAULT_POWER;
    this.dragAim = null;
    this.dragging = false;
    this.dragPointer = null;
    this.activePointerId = null;
  }

  private currentAim(): MiniGolfAimVisual | null {
    if (this.engine.engineStatus !== 'aiming') return null;
    if (this.dragAim) {
      return {
        direction: this.dragAim.direction,
        power: this.dragAim.power,
        dragging: this.dragging,
        pointer: this.dragPointer,
      };
    }
    return {
      direction: { x: Math.cos(this.aimAngle), y: Math.sin(this.aimAngle) },
      power: this.aimPower,
      dragging: false,
      pointer: null,
    };
  }

  private maxPullWorld(): number {
    return clamp(MAX_PULL_SCREEN_PX / Math.max(0.1, this.layout.scale), 120, 360);
  }

  private putt(direction: Vec2, power: number): void {
    if (!this.engine.putt(direction, power)) return;
    sound.play('shoot');
    this.dragging = false;
    this.dragPointer = null;
    this.dragAim = null;
    this.activePointerId = null;
    this.trailOpacity = 1;
    this.trailFadeMs = 0;
    this.updateAria('推杆，球正在滚动');
    this.render();
  }

  private puttWithKeyboard(): void {
    if (this.engine.engineStatus !== 'aiming') return;
    const direction = { x: Math.cos(this.aimAngle), y: Math.sin(this.aimAngle) };
    this.putt(direction, this.aimPower);
  }

  private processEvents(): void {
    const events = this.engine.drainEvents();
    for (const event of events) {
      this.handleEvent(event);
    }
    this.trimEffects();
  }

  private handleEvent(event: MiniGolfEvent): void {
    switch (event.type) {
      case 'hole-start':
        this.pushBanner(
          `第 ${event.hole} 洞 · ${event.name} · 标准杆 ${event.par}`,
          'info',
          BANNER_HOLE_MS,
        );
        this.trailOpacity = 0;
        this.trailFadeMs = 0;
        this.resetAim();
        this.updateAria(
          `第 ${event.hole} 洞，${event.name}，标准杆 ${event.par}，总计 ${this.engine.totalStrokes} 杆`,
        );
        break;
      case 'bounce': {
        const now = performance.now();
        if (event.speed > 55 && now - this.lastBounceAt > 70) {
          this.lastBounceAt = now;
          sound.play('bounce');
        }
        break;
      }
      case 'stopped':
        this.trailFadeMs = TRAIL_FADE_MS;
        this.resetAim();
        this.updateAria(
          `第 ${this.engine.holeNumber} 洞，已用 ${this.engine.strokeCount} 杆，继续瞄准`,
        );
        break;
      case 'water':
        this.effects.push({
          kind: 'water',
          x: event.x,
          y: event.y,
          life: EFFECT_MS,
          maxLife: EFFECT_MS,
        });
        this.trailOpacity = 0;
        this.trailFadeMs = 0;
        this.pushBanner('落水 +1 罚杆', 'bad', BANNER_WATER_MS, true);
        sound.play('error');
        this.resetAim();
        this.updateAria(`落水，罚一杆，本洞已用 ${event.strokes} 杆`);
        break;
      case 'sunk':
        this.effects.push({
          kind: 'sink',
          x: event.x,
          y: event.y,
          life: EFFECT_MS,
          maxLife: EFFECT_MS,
        });
        this.trailOpacity = 0;
        this.trailFadeMs = 0;
        if (!event.last) {
          this.pushBanner(
            `第 ${event.hole} 洞完成 · ${event.strokes} 杆 · ${holeScoreLabel(event.strokes, event.par)}`,
            'good',
            BANNER_RESULT_MS,
          );
        }
        sound.play(event.strokes === 1 ? 'powerup' : 'score');
        this.updateAria(`第 ${event.hole} 洞进洞，${event.strokes} 杆，总计 ${event.total} 杆`);
        break;
      case 'finished':
        this.finishRound(event.summary);
        break;
      default:
        break;
    }
  }

  private finishRound(summary: MiniGolfSummary): void {
    this.newRecord = isNewBest(summary.total, this.best);
    if (this.newRecord) {
      this.best = summary.total;
      store.set(BEST_KEY, this.best);
    }
    this.banner = null;
    this.bannerQueue = [];
    this.dragging = false;
    this.dragAim = null;
    this.dragPointer = null;
    this.activePointerId = null;

    if (summary.total < summary.totalPar) sound.play('win');
    else if (summary.total === summary.totalPar) sound.play('tick');
    else sound.play('lose');

    this.updateAria(
      `比赛结束，总杆数 ${summary.total}，标准杆 ${summary.totalPar}，${
        this.newRecord ? '新纪录' : this.best > 0 ? `历史最佳 ${this.best} 杆` : '完成九洞'
      }`,
    );
  }

  private pushBanner(
    text: string,
    tone: MiniGolfBanner['tone'],
    ms: number,
    immediate = false,
  ): void {
    const banner: MiniGolfBanner = { text, tone, ms, maxMs: ms };
    if (immediate) {
      this.banner = banner;
      this.bannerQueue = [];
      return;
    }
    if (!this.banner) {
      this.banner = banner;
      return;
    }
    if (this.bannerQueue.length < 3) this.bannerQueue.push(banner);
  }

  private trimEffects(): void {
    if (this.effects.length > MAX_EFFECTS) {
      this.effects.splice(0, this.effects.length - MAX_EFFECTS);
    }
  }

  private update(dt: number): void {
    this.timeMs += dt;

    if (this.banner) {
      this.banner.ms -= dt;
      if (this.banner.ms <= 0) {
        this.banner = this.bannerQueue.shift() ?? null;
      }
    }

    if (this.effects.length > 0) {
      for (const effect of this.effects) effect.life -= dt;
      this.effects = this.effects.filter((effect) => effect.life > 0);
    }

    if (this.engine.engineStatus === 'rolling') {
      this.engine.update(dt);
      this.trailOpacity = 1;
      this.processEvents();
    } else if (this.trailFadeMs > 0) {
      this.trailFadeMs = Math.max(0, this.trailFadeMs - dt);
      this.trailOpacity = this.trailFadeMs / TRAIL_FADE_MS;
    } else {
      this.trailOpacity = 0;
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
    this.layout = computeLayout(w, h, dpr);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const engine = this.engine;
    const hole = engine.hole;
    const summary = engine.engineStatus === 'finished' ? engine.summary : null;
    const state: MiniGolfVisualState = {
      phase: engine.engineStatus,
      hole,
      holeIndex: engine.holeIndexValue,
      holeCount: engine.holeCount,
      pars: PAR_LIST,
      ball: engine.ballPosition,
      speed: engine.ballSpeed,
      trail: engine.ballTrail,
      trailOpacity: this.trailOpacity,
      strokes: engine.strokeCount,
      par: engine.par,
      totalStrokes: engine.totalStrokes,
      totalPar: engine.totalPar,
      scores: engine.holeScores,
      best: this.best,
      newRecord: this.newRecord,
      summary,
      timeMs: this.timeMs,
      reducedMotion: this.reducedMotion,
      aim: this.currentAim(),
      banner: this.banner,
      effects: this.effects,
    };
    drawScene(ctx, this.layout, state);
  }

  private updateAria(detail?: string): void {
    const element = this.statusEl;
    if (!element) return;
    let text: string;
    const status = this.engine.engineStatus;
    if (status === 'idle') {
      text = `迷你高尔夫，九洞，标准杆 ${this.engine.totalPar}，历史最佳 ${
        this.best > 0 ? `${this.best} 杆` : '暂无'
      }，点击开始比赛`;
    } else if (status === 'finished') {
      text = `比赛结束，总杆数 ${this.engine.totalStrokes}，标准杆 ${this.engine.totalPar}`;
    } else if (detail) {
      text = detail;
    } else {
      text = `第 ${this.engine.holeNumber} 洞，标准杆 ${this.engine.par}，已用 ${this.engine.strokeCount} 杆，总计 ${this.engine.totalStrokes} 杆`;
    }
    if (element.textContent !== text) element.textContent = text;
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

  private pointerPosition(event: PointerEvent): Vec2 | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private beginDrag(event: PointerEvent, screen: Vec2): void {
    this.activePointerId = event.pointerId;
    this.dragging = true;
    this.dragAim = null;
    this.updateDrag(screen);
    sound.play('select');
    try {
      this.canvas?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nicety; ignore unsupported environments.
    }
    this.render();
  }

  private updateDrag(screen: Vec2): void {
    const world = screenToWorld(this.layout, screen.x, screen.y);
    this.dragPointer = world;
    const aim = aimFromDrag(this.engine.ballPosition, world, this.maxPullWorld());
    this.dragAim = {
      direction: aim.direction,
      power: aim.power,
    };
    if (aim.power > 0.02 && this.engine.ballSpeed < 0.1) {
      // Keep the keyboard fallback in sync with the pulled shot.
      this.aimAngle = Math.atan2(aim.direction.y, aim.direction.x);
      this.aimPower = clamp(aim.power, POWER_MIN, 1);
    }
  }

  private cancelDrag(): void {
    const canvas = this.canvas;
    if (canvas && this.activePointerId !== null) {
      try {
        if (canvas.hasPointerCapture(this.activePointerId)) {
          canvas.releasePointerCapture(this.activePointerId);
        }
      } catch {
        // Ignore environments without pointer capture.
      }
    }
    this.activePointerId = null;
    this.dragging = false;
    this.dragPointer = null;
    this.dragAim = null;
    this.resetAim();
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    if (isTypingTarget(event.target)) return;
    const key = event.key.toLowerCase();

    if (this.engine.engineStatus === 'idle' || this.engine.engineStatus === 'finished') {
      if (key === ' ' || key === 'spacebar' || key === 'enter' || key === 'r') {
        event.preventDefault();
        if (!event.repeat) this.startGame();
      }
      return;
    }
    if (this.engine.engineStatus !== 'aiming') return;

    if (key === 'arrowleft' || key === 'a' || key === 'arrowright' || key === 'd') {
      event.preventDefault();
      const direction = key === 'arrowleft' || key === 'a' ? -1 : 1;
      this.aimAngle += direction * AIM_KEY_STEP;
      this.dragAim = null;
      this.aimPower = Math.max(POWER_MIN, this.aimPower);
      return;
    }
    if (key === 'arrowup' || key === 'w' || key === 'arrowdown' || key === 's') {
      event.preventDefault();
      const direction = key === 'arrowup' || key === 'w' ? 1 : -1;
      this.aimPower = clamp(this.aimPower + direction * POWER_KEY_STEP, POWER_MIN, 1);
      this.dragAim = null;
      return;
    }
    if (key === ' ' || key === 'spacebar' || key === 'enter') {
      event.preventDefault();
      if (!event.repeat) this.puttWithKeyboard();
    }
  };

  private onWindowBlur = (): void => {
    if (this.activePointerId !== null) this.cancelDrag();
  };

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const screen = this.pointerPosition(event);
    if (!screen) return;
    event.preventDefault();

    const status = this.engine.engineStatus;
    if (status === 'idle' || status === 'finished') {
      if (isPointInRect(this.layout.buttonRect, screen.x, screen.y)) {
        this.startGame();
      }
      return;
    }
    if (status !== 'aiming') return;

    const rect = this.layout;
    const insideField =
      screen.x >= rect.fieldX &&
      screen.x <= rect.fieldX + rect.fieldW &&
      screen.y >= rect.fieldY &&
      screen.y <= rect.fieldY + rect.fieldH;
    if (!insideField) return;
    this.beginDrag(event, screen);
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused || !this.dragging) return;
    if (event.pointerId !== this.activePointerId) return;
    const screen = this.pointerPosition(event);
    if (!screen) return;
    event.preventDefault();
    this.updateDrag(screen);
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (!this.dragging || event.pointerId !== this.activePointerId) return;
    if (this.canvas?.hasPointerCapture(event.pointerId)) {
      try {
        this.canvas.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore environments without pointer capture.
      }
    }
    const screen = this.pointerPosition(event);
    if (screen) this.updateDrag(screen);
    const aim = this.dragAim;
    this.activePointerId = null;
    this.dragging = false;
    this.dragPointer = null;
    this.dragAim = null;
    if (aim && aim.power >= MIN_PUTT_POWER) {
      this.putt(aim.direction, aim.power);
    } else {
      this.render();
    }
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    this.cancelDrag();
    this.render();
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    this.render();
  };
}
