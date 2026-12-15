import { achievements, sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { tableTennisMatchWonEvent } from '../milestoneEvents';
import { tableTennisEventCues } from '../soundCues';
import {
  COURT_LENGTH,
  COURT_WIDTH,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  TableTennisEngine,
  isDifficulty,
  type Difficulty,
  type GameEvent,
} from './engine';
import {
  computeLayout,
  drawScene,
  pointerToAcross,
  type Particle,
  type TrailPoint,
  type ViewportLayout,
  type VisualState,
} from './renderer';
import { recordMatchResult, sanitizeStats, updateLongestRally, type GameStats } from './stats';

const store = storage.game('table-tennis');
const STATS_KEY = 'stats';
const DIFFICULTY_KEY = 'difficulty';
const MAX_FRAME_MS = 50;
const SCORE_FLASH_MS = 460;
const PADDLE_FLASH_MS = 200;
const MAX_TRAIL = 16;
const MAX_PARTICLES = 140;

const PLAYER_COLOR = '#67e8f9';
const AI_COLOR = '#f472b6';
const WALL_COLOR = '#fde68a';

/** Canvas 2D table tennis with responsive horizontal/vertical court, keyboard and touch control. */
export class TableTennisGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private readonly difficultyButtons = new Map<Difficulty, HTMLButtonElement>();

  private engine = new TableTennisEngine();
  private difficulty: Difficulty = DEFAULT_DIFFICULTY;
  private stats: GameStats = sanitizeStats(null);
  private recordAtStart = 0;

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;

  private layout: ViewportLayout = computeLayout(320, 480, 1, 40);
  private readonly keysDown = new Set<string>();
  private activePointerId: number | null = null;

  private trail: TrailPoint[] = [];
  private particles: Particle[] = [];
  private paddleFlashPlayerMs = 0;
  private paddleFlashAiMs = 0;
  private scoreFlashPlayerMs = 0;
  private scoreFlashAiMs = 0;
  private visualTimeMs = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.stats = sanitizeStats(store.get<unknown>(STATS_KEY, null));
    this.recordAtStart = this.stats.longestRally;
    const savedDifficulty = store.get<unknown>(DIFFICULTY_KEY, null);
    this.difficulty = isDifficulty(savedDifficulty) ? savedDifficulty : DEFAULT_DIFFICULTY;
    this.engine = new TableTennisEngine({ difficulty: this.difficulty });
    this.resetEffects();
    this.keysDown.clear();
    this.activePointerId = null;
    this.difficultyButtons.clear();

    const root = document.createElement('div');
    root.className = 'tt-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '乒乓球');

    const canvas = document.createElement('canvas');
    canvas.className = 'tt-canvas';
    canvas.setAttribute('aria-label', '乒乓球球场');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const statusEl = document.createElement('div');
    statusEl.className = 'tt-sr';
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

    this.computeLayout();
    this.updateAriaStatus();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.keysDown.clear();
    this.activePointerId = null;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.keysDown.clear();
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
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.toolbar = null;
    this.statusEl = null;
    this.difficultyButtons.clear();
    this.keysDown.clear();
    this.activePointerId = null;
    this.trail = [];
    this.particles = [];
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'tt-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '乒乓球设置');

    const brand = document.createElement('span');
    brand.className = 'tt-brand';
    brand.textContent = '乒乓球';
    toolbar.appendChild(brand);

    const group = document.createElement('div');
    group.className = 'tt-difficulty';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', '难度选择');
    for (const info of DIFFICULTIES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tt-diff-btn';
      button.dataset.difficulty = info.id;
      button.textContent = info.label;
      button.title = info.hint;
      button.setAttribute('aria-label', `难度：${info.label}`);
      const active = info.id === this.difficulty;
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (active) button.classList.add('tt-diff-active');
      button.addEventListener('click', () => this.onDifficultyClick(info.id));
      this.difficultyButtons.set(info.id, button);
      group.appendChild(button);
    }
    toolbar.appendChild(group);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'tt-restart-btn';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新开始');
    restart.addEventListener('click', () => this.restartMatch());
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
      button.classList.toggle('tt-diff-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    this.engine.setDifficulty(difficulty);
    this.resetMatchState();
    this.updateAriaStatus();
    this.render();
  }

  private restartMatch(): void {
    if (this.destroyed || this.paused) return;
    sound.play('click');
    this.resetMatchState();
    this.updateAriaStatus();
    this.render();
  }

  private resetMatchState(): void {
    this.engine.reset();
    this.recordAtStart = this.stats.longestRally;
    this.resetEffects();
    this.keysDown.clear();
    this.activePointerId = null;
  }

  private resetEffects(): void {
    this.trail = [];
    this.particles = [];
    this.paddleFlashPlayerMs = 0;
    this.paddleFlashAiMs = 0;
    this.scoreFlashPlayerMs = 0;
    this.scoreFlashAiMs = 0;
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
    const engine = this.engine;
    const direction = this.keyboardDirection();
    if (direction !== 0) engine.movePlayer(direction, dt);
    engine.update(dt);
    const events = engine.drainEvents();
    if (events.length > 0) this.processEvents(events);
    this.visualTimeMs += dt;
    this.decayEffects(dt);
    this.updateTrail();
    this.updateParticles(dt);
  }

  private keyboardDirection(): -1 | 0 | 1 {
    const vertical = this.layout.vertical;
    const negative = vertical
      ? this.keysDown.has('arrowleft') || this.keysDown.has('a')
      : this.keysDown.has('arrowup') || this.keysDown.has('w');
    const positive = vertical
      ? this.keysDown.has('arrowright') || this.keysDown.has('d')
      : this.keysDown.has('arrowdown') || this.keysDown.has('s');
    const value = (positive ? 1 : 0) - (negative ? 1 : 0);
    return value > 0 ? 1 : value < 0 ? -1 : 0;
  }

  private decayEffects(dt: number): void {
    this.paddleFlashPlayerMs = Math.max(0, this.paddleFlashPlayerMs - dt);
    this.paddleFlashAiMs = Math.max(0, this.paddleFlashAiMs - dt);
    this.scoreFlashPlayerMs = Math.max(0, this.scoreFlashPlayerMs - dt);
    this.scoreFlashAiMs = Math.max(0, this.scoreFlashAiMs - dt);
  }

  private updateTrail(): void {
    if (this.engine.status !== 'playing') {
      if (this.trail.length > 0) this.trail = [];
      return;
    }
    const { along, across } = this.engine.ball;
    const last = this.trail[this.trail.length - 1];
    if (last && Math.hypot(last.along - along, last.across - across) < 7) return;
    this.trail.push({ along, across });
    if (this.trail.length > MAX_TRAIL) this.trail.shift();
  }

  private updateParticles(dt: number): void {
    if (this.particles.length === 0) return;
    const drag = Math.exp(-dt / 420);
    const next: Particle[] = [];
    for (const particle of this.particles) {
      particle.life -= dt;
      if (particle.life <= 0) continue;
      particle.along += (particle.vAlong * dt) / 1000;
      particle.across += (particle.vAcross * dt) / 1000;
      particle.vAlong *= drag;
      particle.vAcross *= drag;
      next.push(particle);
    }
    this.particles = next;
  }

  private spawnBurst(
    along: number,
    across: number,
    color: string,
    alongBias: number,
    count: number,
    speed: number,
  ): void {
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const magnitude = speed * (0.35 + Math.random() * 0.85);
      const maxLife = 260 + Math.random() * 260;
      this.particles.push({
        along,
        across,
        vAlong: Math.cos(angle) * magnitude + alongBias * speed * 0.55,
        vAcross: Math.sin(angle) * magnitude,
        life: maxLife,
        maxLife,
        size: 2.2 + Math.random() * 2.6,
        color,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private processEvents(events: GameEvent[]): void {
    for (const cue of tableTennisEventCues(events, this.engine.winningScore)) {
      sound.play(cue);
    }
    let announce = false;
    for (const event of events) {
      switch (event.type) {
        case 'paddle-hit': {
          if (event.side === 'player') {
            this.paddleFlashPlayerMs = PADDLE_FLASH_MS;
            this.spawnBurst(event.along, event.across, PLAYER_COLOR, 1, 10, 160);
          } else {
            this.paddleFlashAiMs = PADDLE_FLASH_MS;
            this.spawnBurst(event.along, event.across, AI_COLOR, -1, 10, 160);
          }
          break;
        }
        case 'wall-bounce': {
          this.spawnBurst(event.along, event.across, WALL_COLOR, 0, 5, 95);
          break;
        }
        case 'score': {
          announce = true;
          const humanScored = event.scorer === 'player';
          if (humanScored) this.scoreFlashPlayerMs = SCORE_FLASH_MS;
          else this.scoreFlashAiMs = SCORE_FLASH_MS;
          this.spawnBurst(
            humanScored ? COURT_LENGTH - 4 : 4,
            event.across,
            humanScored ? PLAYER_COLOR : AI_COLOR,
            humanScored ? -1 : 1,
            16,
            200,
          );
          if (event.matchLongestRally > this.stats.longestRally) {
            this.stats = updateLongestRally(this.stats, event.matchLongestRally);
            store.set(STATS_KEY, this.stats);
          }
          this.trail = [];
          break;
        }
        case 'serve-launch': {
          this.trail = [];
          break;
        }
        case 'game-over': {
          announce = true;
          const milestone = tableTennisMatchWonEvent(event.winner, this.difficulty);
          if (milestone) achievements.reportGameEvent(milestone);
          this.stats = recordMatchResult(this.stats, event.winner);
          this.stats = updateLongestRally(this.stats, event.matchLongestRally);
          store.set(STATS_KEY, this.stats);
          this.trail = [];
          this.spawnBurst(
            COURT_LENGTH / 2,
            COURT_WIDTH / 2,
            event.winner === 'player' ? PLAYER_COLOR : AI_COLOR,
            0,
            24,
            270,
          );
          break;
        }
        default:
          break;
      }
    }
    if (announce) this.updateAriaStatus();
  }

  private updateAriaStatus(): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    let text: string;
    if (engine.status === 'gameover') {
      const won = engine.winner === 'player';
      text = `${won ? '你赢了' : '电脑获胜'}，最终比分 ${engine.score.player} 比 ${engine.score.ai}，最长回合 ${engine.matchLongestRally}，战绩 ${this.stats.wins} 胜 ${this.stats.losses} 负`;
    } else if (engine.status === 'serve') {
      text = `准备发球，你 ${engine.score.player} 比 ${engine.score.ai} 电脑，回合 ${engine.rally}`;
    } else {
      text = `你 ${engine.score.player} 比 ${engine.score.ai} 电脑，回合 ${engine.rally}`;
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
      trail: this.trail,
      particles: this.particles,
      playerPaddleFlash: this.paddleFlashPlayerMs / PADDLE_FLASH_MS,
      aiPaddleFlash: this.paddleFlashAiMs / PADDLE_FLASH_MS,
      playerScoreFlash: this.scoreFlashPlayerMs / SCORE_FLASH_MS,
      aiScoreFlash: this.scoreFlashAiMs / SCORE_FLASH_MS,
      newRecord:
        this.engine.status === 'gameover' && this.engine.matchLongestRally > this.recordAtStart,
      stats: this.stats,
      timeMs: this.visualTimeMs,
    };
    drawScene(ctx, layout, this.engine, visual);
  }

  private movePlayerToPointer(clientX: number, clientY: number): void {
    const canvas = this.canvas;
    if (!canvas || this.engine.status === 'gameover') return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const across = pointerToAcross(this.layout, rect, clientX, clientY);
    this.engine.setPlayerAcross(across);
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (this.engine.status === 'gameover') {
      event.preventDefault();
      this.restartMatch();
      return;
    }
    this.activePointerId = event.pointerId;
    try {
      this.canvas?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
    this.movePlayerToPointer(event.clientX, event.clientY);
    event.preventDefault();
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.activePointerId !== null) {
      if (event.pointerId !== this.activePointerId) return;
      this.movePlayerToPointer(event.clientX, event.clientY);
      return;
    }
    if (event.pointerType === 'mouse' && this.engine.status !== 'gameover') {
      this.movePlayerToPointer(event.clientX, event.clientY);
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.activePointerId === event.pointerId) this.activePointerId = null;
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

    if (
      key === 'arrowup' ||
      key === 'arrowdown' ||
      key === 'arrowleft' ||
      key === 'arrowright' ||
      key === 'w' ||
      key === 'a' ||
      key === 's' ||
      key === 'd'
    ) {
      event.preventDefault();
      if (this.engine.status !== 'gameover') this.keysDown.add(key);
      return;
    }
    if (key === 'enter' || key === ' ') {
      event.preventDefault();
      if (this.engine.status === 'gameover' && !event.repeat) this.restartMatch();
      return;
    }
    if (key === 'r') {
      if (!event.repeat) this.restartMatch();
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.keysDown.delete(event.key.toLowerCase());
  };

  private onWindowBlur = (): void => {
    this.keysDown.clear();
    this.activePointerId = null;
  };
}
