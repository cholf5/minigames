import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  BUCKET_COUNT,
  BUCKET_TOP,
  BUCKET_WIDTH,
  PEG_COUNT,
  PlinkoEngine,
  isNewBest,
  mergeRecords,
  sanitizeRecords,
  type PlinkoEvent,
  type PlinkoRecords,
  type PlinkoStatus,
  type RoundSummary,
} from './engine';
import {
  BUCKET_COLORS,
  computeLayout,
  drawScene,
  pointerToAim,
  type Particle,
  type PlinkoLayout,
  type ScorePopup,
  type VisualState,
} from './renderer';
import './styles.css';

const store = storage.game('plinko');
const RECORDS_KEY = 'best';
const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 160;
const AUTO_DROP_MS = 340;
const AIM_KEY_SPEED = 200;
const AIM_SOUND_MS = 90;
const POPUP_MS = 950;

/** Canvas 2D plinko cabinet with mouse, touch and keyboard control. */
export class PlinkoGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private dropBtn: HTMLButtonElement | null = null;
  private autoBtn: HTMLButtonElement | null = null;
  private restartBtn: HTMLButtonElement | null = null;

  private engine = new PlinkoEngine();
  private records: PlinkoRecords = sanitizeRecords(null);
  private summary: RoundSummary | null = null;
  private newBest = false;
  private auto = false;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;
  private visualTimeMs = 0;

  private layout: PlinkoLayout = computeLayout(360, 640, 1, 40);
  private readonly keysDown = new Set<string>();
  private activePointerId: number | null = null;
  private pointerStartedRound = false;

  private readonly pegFlash = new Array<number>(PEG_COUNT).fill(0);
  private readonly bucketFlash = new Array<number>(BUCKET_COUNT).fill(0);
  private particles: Particle[] = [];
  private popups: ScorePopup[] = [];
  private autoTimer = 0;
  private aimSoundCooldown = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.engine = new PlinkoEngine();
    this.records = sanitizeRecords(store.get<unknown>(RECORDS_KEY, null));
    this.summary = null;
    this.newBest = false;
    this.auto = false;
    this.keysDown.clear();
    this.activePointerId = null;
    this.pointerStartedRound = false;
    this.resetEffects();

    const root = document.createElement('div');
    root.className = 'pl-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '落球挑战');

    const canvas = document.createElement('canvas');
    canvas.className = 'pl-canvas';
    canvas.setAttribute('aria-label', '落球挑战弹珠台');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const statusEl = document.createElement('div');
    statusEl.className = 'pl-sr';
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
    canvas.addEventListener('pointercancel', this.onPointerCancel);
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
    this.syncToolbar();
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
    this.pointerStartedRound = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.syncToolbar();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.keysDown.clear();
    this.activePointerId = null;
    this.pointerStartedRound = false;
    this.autoTimer = 0;
    this.syncToolbar();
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
      canvas.removeEventListener('pointercancel', this.onPointerCancel);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    if (this.dropBtn) this.dropBtn.removeEventListener('click', this.onDropClick);
    if (this.autoBtn) this.autoBtn.removeEventListener('click', this.onAutoClick);
    if (this.restartBtn) this.restartBtn.removeEventListener('click', this.onRestartClick);
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.toolbar = null;
    this.statusEl = null;
    this.dropBtn = null;
    this.autoBtn = null;
    this.restartBtn = null;
    this.keysDown.clear();
    this.activePointerId = null;
    this.particles = [];
    this.popups = [];
    this.summary = null;
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'pl-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '落球挑战工具栏');

    const brand = document.createElement('span');
    brand.className = 'pl-brand';
    brand.textContent = '落球挑战';
    toolbar.appendChild(brand);

    const right = document.createElement('div');
    right.className = 'pl-toolbar-right';

    const hint = document.createElement('span');
    hint.className = 'pl-hint';
    hint.textContent = '← → 瞄准 · 空格放球';
    right.appendChild(hint);

    const drop = document.createElement('button');
    drop.type = 'button';
    drop.className = 'pl-btn pl-btn-primary';
    drop.textContent = '投放';
    drop.setAttribute('aria-label', '投放一颗球');
    drop.addEventListener('click', this.onDropClick);
    right.appendChild(drop);

    const auto = document.createElement('button');
    auto.type = 'button';
    auto.className = 'pl-btn';
    auto.textContent = '连投';
    auto.setAttribute('aria-label', '连续投放');
    auto.setAttribute('aria-pressed', 'false');
    auto.addEventListener('click', this.onAutoClick);
    right.appendChild(auto);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'pl-btn pl-btn-icon';
    restart.textContent = '↻';
    restart.setAttribute('aria-label', '重新开始一回合');
    restart.addEventListener('click', this.onRestartClick);
    right.appendChild(restart);

    toolbar.appendChild(right);
    this.dropBtn = drop;
    this.autoBtn = auto;
    this.restartBtn = restart;
    return toolbar;
  }

  private onDropClick = (): void => {
    if (this.destroyed || this.paused) return;
    this.handleDropButton();
  };

  private onAutoClick = (): void => {
    if (this.destroyed || this.paused) return;
    this.toggleAuto();
  };

  private onRestartClick = (): void => {
    if (this.destroyed || this.paused) return;
    this.beginRound();
    sound.play('click');
  };

  private handleDropButton(): void {
    const status = this.engine.status;
    if (status === 'idle' || status === 'finished') {
      this.beginRound();
      return;
    }
    this.dropBall(false);
  }

  /** Starts a fresh round (also used for restart). */
  private beginRound(): void {
    if (this.destroyed || this.paused) return;
    this.engine.start();
    this.summary = null;
    this.newBest = false;
    this.auto = false;
    this.autoTimer = 0;
    this.resetEffects();
    this.syncToolbar();
    this.updateAriaStatus();
    this.render();
  }

  private toggleAuto(): void {
    const status = this.engine.status;
    if (status === 'idle' || status === 'finished') this.beginRound();
    if (this.engine.status === 'finished') return;
    this.auto = !this.auto;
    this.autoTimer = 0;
    sound.play('click');
    this.syncToolbar();
    this.updateAriaStatus();
  }

  private dropBall(auto: boolean): void {
    if (this.destroyed || this.paused) return;
    if (!this.engine.canDrop) return;
    const ball = this.engine.drop();
    if (!ball) return;
    this.autoTimer = 0;
    sound.play(auto ? 'tick' : 'select');
    this.syncToolbar();
    this.updateAriaStatus();
  }

  private resetEffects(): void {
    this.pegFlash.fill(0);
    this.bucketFlash.fill(0);
    this.particles = [];
    this.popups = [];
    this.autoTimer = 0;
    this.aimSoundCooldown = 0;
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
    this.aimSoundCooldown = Math.max(0, this.aimSoundCooldown - dtMs);
    this.decayEffects(dtMs);
    this.updateParticles(dtMs);

    const engine = this.engine;
    if (engine.status !== 'aiming' && engine.status !== 'dropping') return;

    const axis = this.aimAxis();
    if (axis !== 0) {
      const before = engine.state.aimX;
      engine.nudgeAim(axis * AIM_KEY_SPEED * (dtMs / 1000));
      if (engine.state.aimX !== before && this.aimSoundCooldown <= 0) {
        sound.play('tick');
        this.aimSoundCooldown = AIM_SOUND_MS;
      }
    }

    if (this.auto && engine.canDrop) {
      this.autoTimer += dtMs;
      if (this.autoTimer >= AUTO_DROP_MS) this.dropBall(true);
    }

    const events = engine.update(dtMs / 1000);
    if (events.length > 0) this.processEvents(events);

    if (this.auto && (engine.status as PlinkoStatus) === 'finished') {
      this.auto = false;
      this.syncToolbar();
    }
    this.updateAriaStatus();
  }

  private aimAxis(): number {
    const left = this.keysDown.has('arrowleft');
    const right = this.keysDown.has('arrowright');
    return (right ? 1 : 0) - (left ? 1 : 0);
  }

  private decayEffects(dtMs: number): void {
    const pegStep = dtMs / 420;
    const bucketStep = dtMs / 700;
    for (let index = 0; index < this.pegFlash.length; index += 1) {
      this.pegFlash[index] = Math.max(0, (this.pegFlash[index] ?? 0) - pegStep);
    }
    for (let index = 0; index < this.bucketFlash.length; index += 1) {
      this.bucketFlash[index] = Math.max(0, (this.bucketFlash[index] ?? 0) - bucketStep);
    }
    for (const popup of this.popups) popup.life -= dtMs;
    this.popups = this.popups.filter((popup) => popup.life > 0);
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
      particle.vy += (320 * dtMs) / 1000;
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
      const magnitude = speed * (0.35 + Math.random() * 0.85);
      const maxLife = lifeMs * (0.6 + Math.random() * 0.7);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * magnitude,
        vy: Math.sin(angle) * magnitude - 60,
        life: maxLife,
        maxLife,
        size: 1.4 + Math.random() * 2.6,
        color,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private processEvents(events: PlinkoEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'peg-hit': {
          this.pegFlash[event.pegId] = Math.min(1, (this.pegFlash[event.pegId] ?? 0) + 0.8);
          this.spawnBurst(event.x, event.y, '#fde68a', 2, 95, 280);
          sound.play('bounce');
          break;
        }
        case 'land': {
          this.bucketFlash[event.bucket] = 1;
          const centerX = (event.bucket + 0.5) * BUCKET_WIDTH;
          const palette = BUCKET_COLORS[event.bucket];
          const color = event.base >= 500 ? '#fcd34d' : event.combo > 1 ? '#f9a8d4' : '#fef3c7';
          this.popups.push({
            x: centerX,
            y: BUCKET_TOP - 22,
            text: event.combo > 1 ? `×${event.combo} +${event.points}` : `+${event.points}`,
            color,
            life: POPUP_MS,
            maxLife: POPUP_MS,
          });
          this.spawnBurst(centerX, BUCKET_TOP + 18, palette?.main ?? '#fbbf24', 14, 250, 640);
          sound.play(event.combo >= 2 || event.base >= 100 ? 'powerup' : 'score');
          break;
        }
        case 'round-over': {
          this.finishRound(event.summary);
          break;
        }
        default:
          break;
      }
    }
    this.updateAriaStatus();
  }

  private finishRound(summary: RoundSummary): void {
    this.summary = summary;
    this.newBest = isNewBest(summary.score, this.records);
    this.records = mergeRecords(this.records, summary);
    store.set(RECORDS_KEY, this.records);
    this.auto = false;
    this.autoTimer = 0;
    this.popups = [];
    for (let index = 0; index < BUCKET_COUNT; index += 1) {
      this.spawnBurst(
        (index + 0.5) * BUCKET_WIDTH,
        BUCKET_TOP + 26,
        BUCKET_COLORS[index]?.main ?? '#fbbf24',
        5,
        230,
        900,
      );
    }
    sound.play(this.newBest ? 'win' : 'wave');
    this.syncToolbar();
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
    this.layout = computeLayout(w, h, dpr, toolbarH);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const visual: VisualState = {
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      pegFlash: this.pegFlash,
      bucketFlash: this.bucketFlash,
      particles: this.particles,
      popups: this.popups,
      records: this.records,
      summary: this.summary,
      newBest: this.newBest,
      auto: this.auto,
    };
    drawScene(ctx, this.layout, this.engine, visual);
  }

  private syncToolbar(): void {
    const drop = this.dropBtn;
    const auto = this.autoBtn;
    const restart = this.restartBtn;
    if (!drop || !auto || !restart) return;
    const status = this.engine.status;
    const idle = status === 'idle' || status === 'finished';
    drop.textContent = idle ? '开始' : '投放';
    drop.disabled = this.paused || (!idle && !this.engine.canDrop);
    auto.textContent = this.auto ? '连投中' : '连投';
    auto.setAttribute('aria-pressed', String(this.auto));
    auto.classList.toggle('pl-auto-on', this.auto);
    auto.disabled = this.paused;
    restart.disabled = this.paused;
    this.root?.classList.toggle('pl-auto-active', this.auto);
  }

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const state = this.engine.state;
    let text: string;
    if (state.status === 'idle') {
      text = `落球挑战，最高回合 ${this.records.bestRound} 分，按空格开始`;
    } else if (state.status === 'finished') {
      text = `回合结束，本回合 ${this.summary?.score ?? state.roundScore} 分，最佳单球 ${
        this.summary?.bestBall ?? state.bestBall
      } 分`;
    } else if (state.status === 'paused') {
      text = '落球挑战已暂停';
    } else if (state.status === 'dropping') {
      text = `球正在下落，剩余 ${state.ballsLeft} 球，本回合 ${state.roundScore} 分`;
    } else {
      text = `瞄准中，剩余 ${state.ballsLeft} 球，本回合 ${state.roundScore} 分`;
    }
    if (this.auto && (state.status === 'aiming' || state.status === 'dropping')) {
      text += '，连续投放已开启';
    }
    if (element.textContent !== text) element.textContent = text;
  }

  private aimFromClientX(clientX: number): void {
    const canvas = this.canvas;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    this.engine.setAim(pointerToAim(this.layout, rect, clientX));
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const canvas = this.canvas;
    if (!canvas) return;
    event.preventDefault();

    const status = this.engine.status;
    this.pointerStartedRound = status === 'idle' || status === 'finished';
    if (this.pointerStartedRound) this.beginRound();

    this.aimFromClientX(event.clientX);
    this.activePointerId = event.pointerId;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
    this.render();
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.activePointerId !== null) {
      if (event.pointerId !== this.activePointerId) return;
      event.preventDefault();
      this.aimFromClientX(event.clientX);
      return;
    }
    const status = this.engine.status;
    if (event.pointerType === 'mouse' && (status === 'aiming' || status === 'dropping')) {
      this.aimFromClientX(event.clientX);
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.activePointerId !== event.pointerId) return;
    this.activePointerId = null;
    if (this.pointerStartedRound) {
      this.pointerStartedRound = false;
      return;
    }
    if (this.destroyed || this.paused) return;
    const status = this.engine.status;
    if (status === 'aiming' || status === 'dropping') {
      this.dropBall(false);
    }
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.activePointerId === event.pointerId) this.activePointerId = null;
    this.pointerStartedRound = false;
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.destroyed) return;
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
    const status = this.engine.status;

    if (key === 'arrowleft' || key === 'arrowright') {
      event.preventDefault();
      if (status === 'aiming' || status === 'dropping') this.keysDown.add(key);
      return;
    }
    if (key === ' ' || key === 'enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (status === 'idle' || status === 'finished') {
        this.beginRound();
        sound.play('select');
      } else if (this.engine.canDrop) {
        this.dropBall(false);
      }
      return;
    }
    if (key === 'a') {
      if (event.repeat) return;
      event.preventDefault();
      this.toggleAuto();
      return;
    }
    if (key === 'r') {
      if (event.repeat) return;
      event.preventDefault();
      this.beginRound();
      sound.play('click');
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.keysDown.delete(event.key.toLowerCase());
  };

  private onWindowBlur = (): void => {
    this.keysDown.clear();
    this.activePointerId = null;
    this.pointerStartedRound = false;
  };
}
