import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  BEST_SCORE_KEY,
  SkyGliderEngine,
  isNewBest,
  sanitizeBest,
  speedForStage,
  type RunSummary,
  type SkyEvent,
} from './engine';
import { computeLayout, drawScene, type Puff, type SkyLayout, type VisualState } from './renderer';
import './styles.css';

const store = storage.game('sky-glider');

const MAX_FRAME_MS = 50;
const PARTICLE_CAP = 220;
const FLASH_MS = 420;
const SHAKE_MS = 300;
const WING_DECAY_MS = 260;
const LOSE_DELAY_MS = 220;
const RECORD_DELAY_MS = 520;
const IDLE_DRIFT = 18;

/** Canvas 2D sky glider with keyboard, mouse and touch controls. */
export class SkyGliderGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new SkyGliderEngine();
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
  private timers = new Set<ReturnType<typeof setTimeout>>();

  private layout: SkyLayout = computeLayout(360, 640, 1, 44);
  private particles: Puff[] = [];
  private scroll = 0;
  private visualTimeMs = 0;
  private wingBoost = 0;
  private flash = 0;
  private shakeMs = 0;
  private shakeX = 0;
  private shakeY = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.engine = new SkyGliderEngine();
    this.best = sanitizeBest(store.get<unknown>(BEST_SCORE_KEY, 0));
    this.lastSummary = null;
    this.newRecord = false;
    this.resetEffects();
    this.clearTimers();

    const root = document.createElement('div');
    root.className = 'sg-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '云间穿行');

    const canvas = document.createElement('canvas');
    canvas.className = 'sg-canvas';
    canvas.setAttribute('aria-label', '云间穿行天空');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const statusEl = document.createElement('div');
    statusEl.className = 'sg-sr';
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
    canvas.addEventListener('pointerdown', this.onPointerDown);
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
    this.updateAriaStatus();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.updateAriaStatus();
    this.startLoop();
  }

  unmount(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.paused = true;
    this.clearTimers();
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
    const canvas = this.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.toolbar = null;
    this.statusEl = null;
    this.particles = [];
    this.lastSummary = null;
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'sg-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '云间穿行工具栏');

    const brand = document.createElement('span');
    brand.className = 'sg-brand';
    brand.textContent = '云间穿行';
    toolbar.appendChild(brand);

    const right = document.createElement('div');
    right.className = 'sg-toolbar-right';

    const hint = document.createElement('span');
    hint.className = 'sg-hint';
    hint.textContent = '空格 / ↑ / 点击 拍翼';
    right.appendChild(hint);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'sg-restart';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新开始');
    restart.addEventListener('click', this.onRestartClick);
    right.appendChild(restart);

    toolbar.appendChild(right);
    return toolbar;
  }

  private onRestartClick = (): void => {
    if (this.destroyed || this.paused) return;
    this.startRun('click');
  };

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.destroyed) return;
    this.render();
  };

  /** Starts a fresh run and flaps once so the glider never drops before the first tap. */
  private startRun(cue: 'select' | 'click'): void {
    if (this.destroyed || this.paused) return;
    this.clearTimers();
    this.engine.restart();
    this.lastSummary = null;
    this.newRecord = false;
    this.resetEffects();
    this.engine.flap();
    this.wingBoost = 1;
    this.spawnFlapPuff();
    sound.play(cue);
    this.updateAriaStatus();
    this.render();
  }

  private flap(): void {
    if (this.destroyed || this.paused) return;
    if (!this.engine.flap()) return;
    this.wingBoost = 1;
    this.spawnFlapPuff();
    sound.play('select');
  }

  private resetEffects(): void {
    this.particles = [];
    this.wingBoost = 0;
    this.flash = 0;
    this.shakeMs = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  private schedule(callback: () => void, delay: number): void {
    const id = setTimeout(() => {
      this.timers.delete(id);
      if (!this.destroyed) callback();
    }, delay);
    this.timers.add(id);
  }

  private clearTimers(): void {
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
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
    this.wingBoost = Math.max(0, this.wingBoost - dtMs / WING_DECAY_MS);
    this.flash = Math.max(0, this.flash - dtMs / FLASH_MS);
    this.shakeMs = Math.max(0, this.shakeMs - dtMs);
    this.updateShake();
    this.updateParticles(dtMs);

    const engine = this.engine;
    if (engine.status === 'playing') {
      this.scroll += (speedForStage(engine.stage) * dtMs) / 1000;
      const events = engine.update(dtMs / 1000);
      if (events.length > 0) this.processEvents(events);
    } else if (engine.status === 'idle') {
      this.scroll += ((this.reducedMotion ? 0 : IDLE_DRIFT) * dtMs) / 1000;
    }
  }

  private processEvents(events: SkyEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'score': {
          sound.play('score');
          this.spawnSparkles(this.engine.bird.x + 18, this.engine.bird.y - 6, '#ffd98a', 8);
          break;
        }
        case 'stage-up': {
          sound.play('wave');
          this.spawnSparkles(this.engine.bird.x, this.engine.bird.y, '#9ff0df', 12);
          this.updateAriaStatus();
          break;
        }
        case 'crash': {
          sound.play('hit');
          this.flash = 1;
          this.shakeMs = this.reducedMotion ? 0 : SHAKE_MS;
          this.spawnCrashBurst(event.x, event.y);
          break;
        }
        case 'game-over': {
          this.finishRun(event.summary);
          break;
        }
        default:
          break;
      }
    }
  }

  private finishRun(summary: RunSummary): void {
    this.lastSummary = summary;
    this.newRecord = isNewBest(summary.score, this.best);
    if (summary.score > this.best) {
      this.best = summary.score;
      store.set(BEST_SCORE_KEY, this.best);
    }
    this.schedule(() => sound.play('lose'), LOSE_DELAY_MS);
    if (this.newRecord) {
      this.schedule(() => sound.play('powerup'), RECORD_DELAY_MS);
    }
    this.updateAriaStatus();
  }

  private updateShake(): void {
    if (this.shakeMs <= 0 || this.reducedMotion) {
      this.shakeX = 0;
      this.shakeY = 0;
      return;
    }
    const amplitude = 8 * (this.shakeMs / SHAKE_MS);
    this.shakeX = (Math.random() * 2 - 1) * amplitude;
    this.shakeY = (Math.random() * 2 - 1) * amplitude;
  }

  private updateParticles(dtMs: number): void {
    if (this.particles.length === 0) return;
    const drag = Math.exp(-dtMs / 420);
    const next: Puff[] = [];
    for (const particle of this.particles) {
      particle.life -= dtMs;
      if (particle.life <= 0) continue;
      particle.x += (particle.vx * dtMs) / 1000;
      particle.y += (particle.vy * dtMs) / 1000;
      particle.vx *= drag;
      particle.vy = particle.vy * drag + 26 * (dtMs / 1000);
      next.push(particle);
    }
    this.particles = next;
  }

  private spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    lifeMs: number,
    size: number,
    color: string,
  ): void {
    this.particles.push({
      x,
      y,
      vx,
      vy,
      life: lifeMs,
      maxLife: lifeMs,
      size,
      color,
    });
    if (this.particles.length > PARTICLE_CAP) {
      this.particles.splice(0, this.particles.length - PARTICLE_CAP);
    }
  }

  private spawnFlapPuff(): void {
    if (this.reducedMotion) {
      this.spawnParticle(
        this.engine.bird.x - 18,
        this.engine.bird.y + 8,
        -40,
        20,
        360,
        3,
        '#fff4dd',
      );
      return;
    }
    for (let index = 0; index < 5; index += 1) {
      const angle = Math.PI * (0.62 + Math.random() * 0.28);
      const speed = 40 + Math.random() * 70;
      this.spawnParticle(
        this.engine.bird.x - 14,
        this.engine.bird.y + 6 + Math.random() * 6,
        Math.cos(angle) * speed - 26,
        Math.sin(angle) * speed,
        300 + Math.random() * 220,
        1.8 + Math.random() * 2.4,
        index % 2 === 0 ? '#fff4dd' : '#c8f4ea',
      );
    }
  }

  private spawnSparkles(x: number, y: number, color: string, count: number): void {
    const total = this.reducedMotion ? Math.max(2, Math.round(count * 0.4)) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 60 + Math.random() * 120;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 10,
        y + (Math.random() - 0.5) * 10,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed - 30,
        360 + Math.random() * 240,
        1.4 + Math.random() * 2,
        color,
      );
    }
  }

  private spawnCrashBurst(x: number, y: number): void {
    const colors = ['#ffd98a', '#ff8f6b', '#8ff0dc', '#fff4dd'];
    const total = this.reducedMotion ? 8 : 26;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 80 + Math.random() * 210;
      this.spawnParticle(
        x,
        y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        420 + Math.random() * 320,
        2 + Math.random() * 3.4,
        colors[index % colors.length]!,
      );
    }
  }

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    let text: string;
    if (engine.status === 'idle') {
      text = `云间穿行，最高分 ${this.best}，点击或按空格开始`;
    } else if (engine.status === 'finished') {
      const summary = this.lastSummary;
      text = summary
        ? `本局结束，得分 ${summary.score}，最高分 ${this.best}${this.newRecord ? '，新纪录' : ''}`
        : `本局结束，最高分 ${this.best}`;
    } else if (engine.status === 'paused') {
      text = '游戏已暂停';
    } else {
      text = `飞行中，得分 ${engine.score}，阶段 ${engine.stage}`;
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
    const toolbarH = this.toolbar ? Math.round(this.toolbar.getBoundingClientRect().height) : 44;
    this.layout = computeLayout(w, h, dpr, toolbarH);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const visual: VisualState = {
      timeMs: this.visualTimeMs,
      scroll: this.scroll,
      particles: this.particles,
      wingBoost: this.wingBoost,
      flash: this.flash,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      reducedMotion: this.reducedMotion,
      best: this.best,
      newRecord: this.newRecord,
      summary: this.lastSummary,
    };
    drawScene(ctx, this.layout, this.engine, visual);
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    const status = this.engine.status;
    if (status === 'idle' || status === 'finished') {
      this.startRun('select');
      return;
    }
    if (status === 'playing') this.flap();
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'BUTTON' ||
        target.tagName === 'A' ||
        target.isContentEditable)
    ) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();

    if (key === ' ' || key === 'arrowup' || key === 'w' || key === 'enter') {
      event.preventDefault();
      if (event.repeat) return;
      const status = this.engine.status;
      if (status === 'idle' || status === 'finished') {
        this.startRun('select');
      } else if (status === 'playing') {
        this.flap();
      }
      return;
    }
    if (key === 'arrowdown' || key === 's') {
      event.preventDefault();
      return;
    }
    if (key === 'r') {
      if (event.repeat) return;
      this.startRun('select');
    }
  };
}
