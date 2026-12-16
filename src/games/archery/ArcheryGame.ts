import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  ArcheryEngine,
  GOOD_RUN_SCORE,
  rateRun,
  type ArcheryEvent,
  type ArrowHit,
  type RunSummary,
} from './engine';
import {
  computeLayout,
  drawScene,
  pointerToTarget,
  type ArcheryLayout,
  type Floater,
  type Particle,
  type VisualState,
} from './renderer';
import { recordGame, sanitizeBest, sanitizeCareer, type ArcheryCareer } from './stats';
import './styles.css';

const store = storage.game('archery');
const BEST_KEY = 'best';
const STATS_KEY = 'stats';

const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 140;
const FLOATER_MS = 1000;
const BANNER_MS = 1400;
const FLASH_MS = 420;
const AIM_SOUND_MS = 150;

const COLORS_FALLBACK = '#f4c95d';
const COLORS_RING = {
  gold: '#f4c95d',
  red: '#dd5b4b',
  cream: '#f4eee1',
} as const;

const RING_COLORS: Record<number, string> = {
  10: '#f4c95d',
  9: '#f0b54a',
  8: '#e06a55',
  7: '#dd5b4b',
  6: '#4aa3d8',
  5: '#2f8fca',
  4: '#e8eef4',
  3: '#cfd8e2',
  2: '#f4eee1',
  1: '#f4eee1',
};

function keyId(event: KeyboardEvent): string {
  return event.key.toLowerCase();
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

function windLabel(wind: number): string {
  if (Math.abs(wind) < 0.05) return '无风';
  return `侧风 ${wind > 0 ? '→' : '←'} ${Math.abs(wind).toFixed(1)}`;
}

/** Canvas 2D archery with drawn bow, crosswind and ten-ring scoring. */
export class ArcheryGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new ArcheryEngine();
  private career: ArcheryCareer = sanitizeCareer(null);
  private best = 0;
  private recordAtStart = 0;
  private newRecord = false;
  private rating = rateRun(0).label;
  private stars = 1;

  private resizeObserver: ResizeObserver | null = null;
  private mediaQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private layout: ArcheryLayout = computeLayout(320, 520, 1, 40);
  private readonly keysDown = new Set<string>();
  private activePointerId: number | null = null;
  private chargingPointerId: number | null = null;
  private chargingKey = false;
  private fullDrawCue = false;
  private lastAimSound = 0;

  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private visualTimeMs = 0;
  private flashMs = 0;
  private bannerText = '';
  private bannerMs = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.best = sanitizeBest(store.get<unknown>(BEST_KEY, 0));
    this.career = sanitizeCareer(store.get<unknown>(STATS_KEY, null));
    this.recordAtStart = this.best;
    this.engine = new ArcheryEngine();
    this.resetRunVisuals();
    this.keysDown.clear();
    this.activePointerId = null;
    this.chargingPointerId = null;
    this.chargingKey = false;
    this.fullDrawCue = false;

    const root = document.createElement('div');
    root.className = 'archery-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '射箭挑战');

    const canvas = document.createElement('canvas');
    canvas.className = 'archery-canvas';
    canvas.setAttribute('aria-label', '射箭靶场');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const statusEl = document.createElement('div');
    statusEl.className = 'archery-sr';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    root.appendChild(statusEl);

    container.appendChild(root);

    this.root = root;
    this.canvas = canvas;
    this.toolbar = toolbar;
    this.statusEl = statusEl;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is not available');
    this.ctx = ctx;

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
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
        this.computeCanvas();
        this.render();
      });
      this.resizeObserver.observe(root);
    }

    this.computeCanvas();
    this.updateAriaStatus();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    if (this.chargingPointerId !== null || this.chargingKey) this.engine.cancelDraw();
    this.chargingPointerId = null;
    this.chargingKey = false;
    this.activePointerId = null;
    this.keysDown.clear();
    this.engine.pause();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.render();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.keysDown.clear();
    this.activePointerId = null;
    this.chargingPointerId = null;
    this.chargingKey = false;
    this.engine.resume();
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
    window.removeEventListener('keyup', this.onKeyUp);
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
    this.toolbar = null;
    this.statusEl = null;
    this.keysDown.clear();
    this.activePointerId = null;
    this.chargingPointerId = null;
    this.chargingKey = false;
    this.particles = [];
    this.floaters = [];
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'archery-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '射箭挑战设置');

    const brand = document.createElement('span');
    brand.className = 'archery-brand';
    brand.textContent = '射箭挑战';
    toolbar.appendChild(brand);

    const hint = document.createElement('span');
    hint.className = 'archery-hint';
    hint.textContent = '按住拉弓 · 松手射箭';
    toolbar.appendChild(hint);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'archery-restart-btn';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新开始挑战');
    restart.addEventListener('click', () => this.restartRun());
    toolbar.appendChild(restart);

    return toolbar;
  }

  private restartRun(): void {
    if (this.destroyed || this.paused) return;
    this.startRun();
  }

  private startRun(): void {
    if (this.destroyed || this.paused) return;
    sound.play('select');
    this.engine.start();
    this.recordAtStart = this.best;
    this.resetRunVisuals();
    this.keysDown.clear();
    this.activePointerId = null;
    this.chargingPointerId = null;
    this.chargingKey = false;
    this.fullDrawCue = false;
    this.bannerText = `第 1 箭 · ${windLabel(this.engine.wind)}`;
    this.bannerMs = BANNER_MS;
    this.updateAriaStatus();
    this.render();
  }

  private resetRunVisuals(): void {
    this.newRecord = false;
    const rating = rateRun(0);
    this.rating = rating.label;
    this.stars = rating.stars;
    this.particles = [];
    this.floaters = [];
    this.flashMs = 0;
    this.bannerText = '';
    this.bannerMs = 0;
    this.visualTimeMs = 0;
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

  private update(dt: number): void {
    this.visualTimeMs += dt;
    const engine = this.engine;
    if (engine.status === 'aiming') {
      const horizontal =
        (this.keysDown.has('arrowright') || this.keysDown.has('d') ? 1 : 0) -
        (this.keysDown.has('arrowleft') || this.keysDown.has('a') ? 1 : 0);
      const vertical =
        (this.keysDown.has('arrowup') || this.keysDown.has('w') ? 1 : 0) -
        (this.keysDown.has('arrowdown') || this.keysDown.has('s') ? 1 : 0);
      if (horizontal !== 0 || vertical !== 0) {
        engine.moveAim(horizontal, vertical, dt);
        const now = performance.now();
        if (now - this.lastAimSound > AIM_SOUND_MS) {
          this.lastAimSound = now;
          sound.play('move');
        }
      }
    }
    if (engine.status === 'aiming' || engine.status === 'shooting') {
      engine.update(dt);
    }
    if (!this.fullDrawCue && engine.drawing && engine.power >= 0.999) {
      this.fullDrawCue = true;
      sound.play('tick');
    }
    const events = engine.drainEvents();
    if (events.length > 0) this.processEvents(events);
    this.decayEffects(dt);
  }

  private processEvents(events: ArcheryEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'ready':
          this.bannerText = `第 ${event.arrowNumber} 箭 · ${windLabel(event.wind)}`;
          this.bannerMs = BANNER_MS;
          this.updateAriaStatus();
          break;
        case 'shoot':
          sound.play('wave');
          break;
        case 'land':
          this.handleLanding(event.hit, event.last);
          break;
        case 'game-over':
          this.finishRun(event.summary);
          break;
        default:
          break;
      }
    }
  }

  private handleLanding(hit: ArrowHit, last: boolean): void {
    if (hit.score >= 10) {
      sound.play('powerup');
    } else if (hit.score >= 7) {
      sound.play('score');
    } else if (hit.score > 0) {
      sound.play('bounce');
    } else {
      sound.play('tick');
    }

    if (hit.score > 0) {
      const count = this.reducedMotion ? 4 : 8 + hit.ring;
      this.spawnBurst(hit, count);
      const color = RING_COLORS[hit.ring] ?? COLORS_FALLBACK;
      this.floaters.push({
        x: hit.faceX,
        y: hit.faceY + 0.14,
        text: hit.ring >= 10 ? '靶心 +10' : `+${hit.score}`,
        color,
        life: FLOATER_MS,
        maxLife: FLOATER_MS,
      });
      if (hit.ring >= 9) this.flashMs = FLASH_MS;
    } else {
      this.floaters.push({
        x: hit.faceX,
        y: hit.faceY + 0.14,
        text: '脱靶',
        color: '#f87171',
        life: FLOATER_MS,
        maxLife: FLOATER_MS,
      });
    }
    const tail = last ? '最后一箭完成' : '';
    this.updateAriaStatus(
      `命中 ${hit.label}，得 ${hit.score} 分，总分 ${this.engine.totalScore}${tail ? `，${tail}` : ''}`,
    );
  }

  private finishRun(summary: RunSummary): void {
    this.newRecord = summary.totalScore > this.recordAtStart;
    if (summary.totalScore > this.best) {
      this.best = summary.totalScore;
      store.set(BEST_KEY, this.best);
    }
    this.career = recordGame(this.career, summary);
    store.set(STATS_KEY, this.career);
    const rating = rateRun(summary.totalScore);
    this.rating = rating.label;
    this.stars = rating.stars;
    this.flashMs = FLASH_MS;
    this.bannerMs = 0;
    this.bannerText = '';
    sound.play(summary.totalScore >= GOOD_RUN_SCORE || this.newRecord ? 'win' : 'lose');
    this.celebrate();
    this.updateAriaStatus(
      `挑战结束，总分 ${summary.totalScore}${this.newRecord ? '，新纪录' : ''}，最佳单箭 ${summary.bestArrow} 分`,
    );
    this.render();
  }

  private celebrate(): void {
    const count = this.reducedMotion ? 8 : 28;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.5 + Math.random() * 0.95;
      const life = 620 + Math.random() * 480;
      this.particles.push({
        x: 0,
        y: 0,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life,
        maxLife: life,
        size: 0.018 + Math.random() * 0.02,
        color: i % 3 === 0 ? COLORS_RING.gold : i % 3 === 1 ? COLORS_RING.red : COLORS_RING.cream,
      });
    }
    this.trimParticles();
  }

  private spawnBurst(hit: ArrowHit, count: number): void {
    const color = RING_COLORS[hit.ring] ?? COLORS_FALLBACK;
    const total = this.reducedMotion ? Math.max(2, Math.round(count * 0.4)) : count;
    for (let i = 0; i < total; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.18 + Math.random() * 0.5;
      const life = 300 + Math.random() * 340;
      this.particles.push({
        x: hit.faceX,
        y: hit.faceY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life,
        maxLife: life,
        size: 0.012 + Math.random() * 0.018,
        color,
      });
    }
    this.trimParticles();
  }

  private trimParticles(): void {
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private decayEffects(dt: number): void {
    this.flashMs = Math.max(0, this.flashMs - dt);
    this.bannerMs = Math.max(0, this.bannerMs - dt);
    if (this.particles.length > 0) {
      const drag = Math.exp(-dt / 520);
      const next: Particle[] = [];
      for (const particle of this.particles) {
        particle.life -= dt;
        if (particle.life <= 0) continue;
        particle.x += (particle.vx * dt) / 1000;
        particle.y += (particle.vy * dt) / 1000;
        particle.vy -= (1.2 * dt) / 1000;
        particle.vx *= drag;
        particle.vy *= drag;
        next.push(particle);
      }
      this.particles = next;
    }
    if (this.floaters.length > 0) {
      const next: Floater[] = [];
      for (const floater of this.floaters) {
        floater.life -= dt;
        floater.y += (0.14 * dt) / 1000;
        if (floater.life > 0) next.push(floater);
      }
      this.floaters = next;
    }
  }

  private updateAriaStatus(detail?: string): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    let text: string;
    if (engine.status === 'idle') {
      text = `射箭挑战，${engine.arrowsPerRound} 箭，历史最佳 ${this.best} 分，点击开始`;
    } else if (engine.status === 'finished') {
      text = `挑战结束，总分 ${engine.totalScore}，历史最佳 ${this.best}`;
    } else if (detail) {
      text = detail;
    } else {
      text = `第 ${engine.arrowNumber} 箭，剩余 ${engine.arrowsRemaining} 箭，${windLabel(engine.wind)}，总分 ${engine.totalScore}`;
    }
    if (element.textContent !== text) element.textContent = text;
  }

  private computeCanvas(): void {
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
    const layout = this.layout;
    ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
    ctx.clearRect(0, 0, layout.w, layout.h);
    const visual: VisualState = {
      wind: this.engine.wind,
      particles: this.particles,
      floaters: this.floaters,
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      bestScore: this.best,
      newRecord: this.newRecord,
      rating: this.rating,
      stars: this.stars,
      bannerText: this.bannerText,
      bannerMs: this.bannerMs,
      flash: this.flashMs / FLASH_MS,
    };
    drawScene(ctx, layout, this.engine, visual);
  }

  private pointerTarget(event: PointerEvent): { x: number; y: number } | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return pointerToTarget(this.layout, rect, event.clientX, event.clientY);
  }

  private releaseDraw(): void {
    if (this.paused || this.engine.status !== 'aiming' || !this.engine.drawing) return;
    this.engine.release();
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    if (this.engine.status === 'idle' || this.engine.status === 'finished') {
      this.startRun();
      return;
    }
    if (this.engine.status !== 'aiming') return;
    const point = this.pointerTarget(event);
    if (!point) return;
    this.activePointerId = event.pointerId;
    try {
      this.canvas?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
    this.engine.setAim(point.x, point.y);
    if (this.engine.beginDraw()) {
      this.chargingPointerId = event.pointerId;
      this.fullDrawCue = false;
      sound.play('tick');
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    const active = this.activePointerId !== null && event.pointerId === this.activePointerId;
    if (!active && event.pointerType !== 'mouse') return;
    if (this.engine.status !== 'aiming') return;
    const point = this.pointerTarget(event);
    if (!point) return;
    this.engine.setAim(point.x, point.y);
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.destroyed) return;
    if (this.chargingPointerId === event.pointerId) {
      this.chargingPointerId = null;
      this.releaseDraw();
    }
    if (this.activePointerId === event.pointerId) {
      this.activePointerId = null;
      try {
        this.canvas?.releasePointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best effort.
      }
    }
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.chargingPointerId === event.pointerId) {
      this.chargingPointerId = null;
      this.engine.cancelDraw();
    }
    if (this.activePointerId === event.pointerId) this.activePointerId = null;
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    if (isTypingTarget(event.target)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const id = keyId(event);

    if (
      id === 'arrowup' ||
      id === 'arrowdown' ||
      id === 'arrowleft' ||
      id === 'arrowright' ||
      id === 'w' ||
      id === 'a' ||
      id === 's' ||
      id === 'd'
    ) {
      event.preventDefault();
      if (this.engine.status === 'aiming') this.keysDown.add(id);
      return;
    }
    if (id === ' ' || id === 'spacebar') {
      event.preventDefault();
      if (event.repeat) return;
      const status = this.engine.status;
      if (status === 'idle' || status === 'finished') {
        this.startRun();
      } else if (status === 'aiming' && this.engine.beginDraw()) {
        this.chargingKey = true;
        this.fullDrawCue = false;
        sound.play('tick');
      }
      return;
    }
    if (id === 'enter') {
      event.preventDefault();
      if (!event.repeat && (this.engine.status === 'idle' || this.engine.status === 'finished')) {
        this.startRun();
      }
      return;
    }
    if (id === 'r' && !event.repeat) {
      this.restartRun();
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (this.destroyed) return;
    const id = keyId(event);
    this.keysDown.delete(id);
    if ((id === ' ' || id === 'spacebar') && this.chargingKey) {
      this.chargingKey = false;
      this.releaseDraw();
    }
  };

  private onWindowBlur = (): void => {
    this.keysDown.clear();
    this.activePointerId = null;
    if (this.chargingPointerId !== null || this.chargingKey) this.engine.cancelDraw();
    this.chargingPointerId = null;
    this.chargingKey = false;
  };

  private onReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (!this.destroyed) this.render();
  };
}
