import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  DEFAULT_DIFFICULTY,
  DartsEngine,
  GOOD_RUN_SCORE,
  isDifficulty,
  rateRun,
  type DartHit,
  type DartsEvent,
  type Difficulty,
  type GameStatus,
  type RunSummary,
} from './engine';
import {
  computeLayout,
  drawScene,
  pointerToBoard,
  type DartsLayout,
  type Floater,
  type Particle,
  type VisualState,
} from './renderer';
import { recordRun, sanitizeBest, sanitizeStats, type DartsStats } from './stats';
import './styles.css';

const store = storage.game('darts');
const BEST_KEY = 'best';
const STATS_KEY = 'stats';
const DIFFICULTY_KEY = 'difficulty';

const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 120;
const FLOATER_MS = 1000;
const BANNER_MS = 1400;
const FLASH_MS = 380;

const RING_COLORS: Record<DartHit['ring'], string> = {
  'inner-bull': '#f472b6',
  'outer-bull': '#fbbf24',
  triple: '#f3c969',
  double: '#67e8f9',
  single: '#e2e8f0',
  miss: '#64748b',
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

/** Canvas 2D darts with pointer, touch and keyboard aiming, charge-to-steady throwing. */
export class DartsGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private readonly difficultyButtons = new Map<Difficulty, HTMLButtonElement>();

  private engine = new DartsEngine();
  private difficulty: Difficulty = DEFAULT_DIFFICULTY;
  private stats: DartsStats = sanitizeStats(null);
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

  private layout: DartsLayout = computeLayout(320, 480, 1, 44);
  private readonly keysDown = new Set<string>();
  private activePointerId: number | null = null;
  private chargingPointerId: number | null = null;
  private chargingKey = false;

  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private visualTimeMs = 0;
  private flashMs = 0;
  private bannerText = '';
  private bannerMs = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.stats = sanitizeStats(store.get<unknown>(STATS_KEY, null));
    this.best = sanitizeBest(store.get<unknown>(BEST_KEY, 0));
    this.recordAtStart = this.best;
    const savedDifficulty = store.get<unknown>(DIFFICULTY_KEY, null);
    this.difficulty = isDifficulty(savedDifficulty) ? savedDifficulty : DEFAULT_DIFFICULTY;
    this.engine = new DartsEngine({ difficulty: this.difficulty });
    this.resetRunVisuals();
    this.keysDown.clear();
    this.activePointerId = null;
    this.chargingPointerId = null;
    this.chargingKey = false;
    this.difficultyButtons.clear();

    const root = document.createElement('div');
    root.className = 'darts-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '飞镖挑战');

    const canvas = document.createElement('canvas');
    canvas.className = 'darts-canvas';
    canvas.setAttribute('aria-label', '飞镖盘');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const statusEl = document.createElement('div');
    statusEl.className = 'darts-sr';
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
        this.computeLayout();
        this.render();
      });
      this.resizeObserver.observe(root);
    }

    this.computeLayout();
    this.updateAriaStatus();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    if (this.chargingPointerId !== null || this.chargingKey) this.engine.cancelCharge();
    this.chargingPointerId = null;
    this.chargingKey = false;
    this.keysDown.clear();
    this.activePointerId = null;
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
    this.difficultyButtons.clear();
    this.keysDown.clear();
    this.activePointerId = null;
    this.chargingPointerId = null;
    this.chargingKey = false;
    this.particles = [];
    this.floaters = [];
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'darts-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '飞镖挑战设置');

    const brand = document.createElement('span');
    brand.className = 'darts-brand';
    brand.textContent = '飞镖挑战';
    toolbar.appendChild(brand);

    const group = document.createElement('div');
    group.className = 'darts-difficulty';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', '难度选择');
    for (const info of [
      { id: 'easy' as const, label: '简单', hint: '手很稳，晃动幅度小' },
      { id: 'normal' as const, label: '普通', hint: '轻微晃动，需要稳住节奏' },
      { id: 'hard' as const, label: '困难', hint: '晃动明显，考验手感与耐心' },
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'darts-diff-btn';
      button.dataset.difficulty = info.id;
      button.textContent = info.label;
      button.title = info.hint;
      button.setAttribute('aria-label', `难度：${info.label}`);
      const active = info.id === this.difficulty;
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (active) button.classList.add('darts-diff-active');
      button.addEventListener('click', () => this.onDifficultyClick(info.id));
      this.difficultyButtons.set(info.id, button);
      group.appendChild(button);
    }
    toolbar.appendChild(group);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'darts-restart-btn';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新开始挑战');
    restart.addEventListener('click', () => this.restartRun());
    toolbar.appendChild(restart);

    return toolbar;
  }

  private onDifficultyClick(difficulty: Difficulty): void {
    if (this.destroyed || this.paused) return;
    if (difficulty === this.difficulty) return;
    sound.play('click');
    this.difficulty = difficulty;
    store.set(DIFFICULTY_KEY, difficulty);
    for (const [id, button] of this.difficultyButtons) {
      const active = id === difficulty;
      button.classList.toggle('darts-diff-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    // A difficulty change restarts the run so scores stay comparable.
    this.engine = new DartsEngine({ difficulty });
    this.resetRunVisuals();
    this.keysDown.clear();
    this.activePointerId = null;
    this.chargingPointerId = null;
    this.chargingKey = false;
    this.updateAriaStatus();
    this.render();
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
    this.bannerText = `第 1 回合 · ${this.engine.dartsPerRound} 镖`;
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
    if (engine.status === 'playing') {
      const horizontal =
        (this.keysDown.has('arrowright') || this.keysDown.has('d') ? 1 : 0) -
        (this.keysDown.has('arrowleft') || this.keysDown.has('a') ? 1 : 0);
      const vertical =
        (this.keysDown.has('arrowdown') || this.keysDown.has('s') ? 1 : 0) -
        (this.keysDown.has('arrowup') || this.keysDown.has('w') ? 1 : 0);
      if (horizontal !== 0 || vertical !== 0) engine.moveAim(horizontal, vertical, dt);
      engine.update(dt);
    }
    const events = engine.drainEvents();
    if (events.length > 0) this.processEvents(events);
    this.decayEffects(dt);
  }

  private processEvents(events: DartsEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'throw':
          sound.play('wave');
          break;
        case 'land':
          this.handleLanding(event.hit);
          break;
        case 'round-complete':
          sound.play('tick');
          this.bannerText = event.isLast
            ? '挑战完成'
            : `第 ${event.roundIndex + 2} 回合 · ${this.engine.dartsPerRound} 镖`;
          this.bannerMs = BANNER_MS;
          break;
        case 'game-over':
          this.finishRun(event.summary);
          break;
        default:
          break;
      }
    }
  }

  private handleLanding(hit: DartHit): void {
    switch (hit.ring) {
      case 'inner-bull':
      case 'outer-bull':
        sound.play('powerup');
        break;
      case 'triple':
      case 'double':
        sound.play('score');
        break;
      case 'single':
        sound.play(hit.score >= 15 ? 'score' : 'bounce');
        break;
      default:
        sound.play('tick');
        break;
    }

    this.spawnBurst(hit, hit.score === 0 ? 4 : 8 + Math.round(hit.score / 12));
    const color = RING_COLORS[hit.ring];
    const text = hit.score === 0 ? 'MISS' : hit.ring === 'inner-bull' ? 'BULL 50' : `+${hit.score}`;
    this.floaters.push({
      x: hit.x,
      y: hit.y - 0.01,
      text,
      color,
      life: FLOATER_MS,
      maxLife: FLOATER_MS,
    });
    if (hit.score >= 40) this.flashMs = FLASH_MS;
    this.updateAriaStatus(`命中 ${hit.label}，得 ${hit.score} 分，总分 ${this.engine.totalScore}`);
  }

  private finishRun(summary: RunSummary): void {
    const totalScore = summary.totalScore;
    this.newRecord = totalScore > this.recordAtStart;
    if (totalScore > this.best) {
      this.best = totalScore;
      store.set(BEST_KEY, this.best);
    }
    this.stats = recordRun(this.stats, summary);
    store.set(STATS_KEY, this.stats);
    const rating = rateRun(totalScore);
    this.rating = rating.label;
    this.stars = rating.stars;
    this.flashMs = FLASH_MS;
    this.bannerMs = 0;
    sound.play(totalScore >= GOOD_RUN_SCORE || this.newRecord ? 'win' : 'lose');
    this.celebrate();
    this.updateAriaStatus(
      `挑战结束，总分 ${totalScore}${this.newRecord ? '，新纪录' : ''}，最高单镖 ${summary.bestDart} 分`,
    );
    this.render();
  }

  private celebrate(): void {
    const count = this.reducedMotion ? 6 : 24;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.4 + Math.random() * 0.9;
      const life = 520 + Math.random() * 420;
      this.particles.push({
        x: 0,
        y: 0,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life,
        maxLife: life,
        size: 0.02 + Math.random() * 0.02,
        color: i % 3 === 0 ? '#f472b6' : i % 3 === 1 ? '#f3c969' : '#67e8f9',
      });
    }
    this.trimParticles();
  }

  private spawnBurst(hit: DartHit, count: number): void {
    const total = this.reducedMotion ? Math.max(2, Math.round(count * 0.35)) : count;
    const color = RING_COLORS[hit.ring];
    for (let i = 0; i < total; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.18 + Math.random() * 0.5;
      const life = 280 + Math.random() * 320;
      this.particles.push({
        x: hit.x,
        y: hit.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life,
        maxLife: life,
        size: 0.014 + Math.random() * 0.02,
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
      text = `飞镖挑战，${engine.rounds} 回合每回合 ${engine.dartsPerRound} 镖，历史最佳 ${this.best} 分，点击开始`;
    } else if (engine.status === 'finished') {
      text = `挑战结束，总分 ${engine.totalScore}，历史最佳 ${this.best}`;
    } else if (detail) {
      text = detail;
    } else {
      text = `第 ${engine.roundNumber} 回合，剩余 ${engine.dartsRemaining} 镖，总分 ${engine.totalScore}`;
    }
    if (element.textContent !== text) element.textContent = text;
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
    const toolbarH = this.toolbar ? Math.round(this.toolbar.getBoundingClientRect().height) : 44;
    this.layout = computeLayout(w, h, dpr, toolbarH);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const layout = this.layout;
    ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
    ctx.clearRect(0, 0, layout.w, layout.h);
    const visual: VisualState = {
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

  private pointerBoard(event: PointerEvent): { x: number; y: number } | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return pointerToBoard(this.layout, rect, event.clientX, event.clientY);
  }

  private throwDart(): void {
    this.engine.releaseThrow();
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    const status: GameStatus = this.engine.status;
    if (status === 'idle' || status === 'finished') {
      this.startRun();
      return;
    }
    if (status !== 'playing') return;
    const point = this.pointerBoard(event);
    if (!point) return;
    this.activePointerId = event.pointerId;
    try {
      this.canvas?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
    this.engine.setAim(point.x, point.y);
    if (this.engine.beginCharge()) {
      this.chargingPointerId = event.pointerId;
      sound.play('tick');
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    const isActive = this.activePointerId !== null && event.pointerId === this.activePointerId;
    if (!isActive && event.pointerType !== 'mouse') return;
    if (this.activePointerId !== null && !isActive) return;
    const point = this.pointerBoard(event);
    if (!point) return;
    this.engine.setAim(point.x, point.y);
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.destroyed) return;
    if (this.activePointerId === event.pointerId) this.activePointerId = null;
    if (this.chargingPointerId === event.pointerId) {
      this.chargingPointerId = null;
      if (!this.paused && this.engine.status === 'playing') this.throwDart();
    }
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.chargingPointerId === event.pointerId) {
      this.chargingPointerId = null;
      this.engine.cancelCharge();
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
      if (this.engine.status === 'playing') this.keysDown.add(id);
      return;
    }
    if (id === ' ' || id === 'spacebar') {
      event.preventDefault();
      if (event.repeat) return;
      const status = this.engine.status;
      if (status === 'idle' || status === 'finished') {
        this.startRun();
      } else if (status === 'playing' && this.engine.beginCharge()) {
        this.chargingKey = true;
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
      if (!this.paused && this.engine.status === 'playing') this.throwDart();
    }
  };

  private onWindowBlur = (): void => {
    this.keysDown.clear();
    this.activePointerId = null;
    if (this.chargingPointerId !== null || this.chargingKey) this.engine.cancelCharge();
    this.chargingPointerId = null;
    this.chargingKey = false;
  };

  private onReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (!this.destroyed) this.render();
  };
}
