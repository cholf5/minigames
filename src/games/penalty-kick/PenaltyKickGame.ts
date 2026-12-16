import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  POWER_LEVELS,
  PenaltyKickEngine,
  normalizeCell,
  type Difficulty,
  type GoalCell,
  type ShootoutEvent,
} from './engine';
import {
  cellAt,
  cellCenter,
  computeLayout,
  drawScene,
  pointInRect,
  type BannerVisual,
  type FinishedView,
  type Particle,
  type PenaltyLayout,
  type PenaltyVisualState,
} from './renderer';
import { DEFAULT_STATS, recordShootout, sanitizeStats, type PenaltyKickStats } from './stats';
import './styles.css';

const store = storage.game('penalty-kick');
const STATS_KEY = 'stats';

const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 160;
const DIFFICULTY_ORDER: readonly Difficulty[] = ['easy', 'normal', 'hard'];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

const C_SPARK = {
  gold: '#fbbf24',
  mint: '#5eead4',
  teal: '#2dd4bf',
  white: '#f4faff',
  amber: '#f59e0b',
  rose: '#fb7185',
  grey: 'rgba(180, 198, 212, 0.7)',
} as const;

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

/** Canvas penalty shootout with aiming, keeper dives and five-round shootouts. */
export class PenaltyKickGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private statusEl: HTMLDivElement | null = null;

  private layout: PenaltyLayout;
  private engine: PenaltyKickEngine;
  private stats: PenaltyKickStats = { ...DEFAULT_STATS };
  private finished: FinishedView | null = null;

  private selectedDifficulty: Difficulty = 'normal';
  private powerIndex = 1;
  private cursor: GoalCell = { row: 1, col: 1 };
  private hover: GoalCell | null = null;

  private banner: BannerVisual | null = null;
  private particles: Particle[] = [];
  private flash = 0;
  private shake = 0;
  private netKick = 0;
  private timeMs = 0;

  private resizeObserver: ResizeObserver | null = null;
  private mediaQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  constructor() {
    this.layout = computeLayout(360, 560, 1);
    this.engine = new PenaltyKickEngine();
  }

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.stats = sanitizeStats(store.get<unknown>(STATS_KEY, null));
    this.finished = null;
    this.resetVisuals();
    this.timeMs = 0;
    this.engine.reset();

    const root = document.createElement('div');
    root.className = 'penalty-kick-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '点球大战');

    const canvas = document.createElement('canvas');
    canvas.className = 'penalty-kick-canvas';
    canvas.setAttribute('aria-label', '点球大战球场');
    root.appendChild(canvas);

    const statusEl = document.createElement('div');
    statusEl.className = 'penalty-kick-sr';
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
    canvas.addEventListener('pointerleave', this.onPointerLeave);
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
    this.engine.setDifficulty(this.selectedDifficulty);
    this.announce('点球大战：五轮互射，选择难度后开始比赛');
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.hover = null;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.render();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.hover = null;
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
      canvas.removeEventListener('pointerleave', this.onPointerLeave);
      canvas.removeEventListener('contextmenu', this.onContextMenu);
    }
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.statusEl = null;
    this.particles = [];
    this.banner = null;
    this.hover = null;
  }

  /* --------------------------------------------------------------- lifecycle */

  private startGame(): void {
    if (this.destroyed || this.paused) return;
    this.engine.start(this.selectedDifficulty);
    this.finished = null;
    this.resetVisuals();
    this.cursor = { row: 1, col: 1 };
    this.hover = null;
    this.powerIndex = 1;
    this.setBanner('开球！', 'info', 900);
    sound.play('click');
    this.announce('比赛开始，第 1 轮，轮到你射门');
    this.render();
  }

  private resetVisuals(): void {
    this.particles = [];
    this.banner = null;
    this.flash = 0;
    this.shake = 0;
    this.netKick = 0;
    this.hover = null;
    this.cursor = { row: 1, col: 1 };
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
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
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
    this.timeMs += dt;
    this.engine.update(dt);
    this.handleEvents();
    this.updateEffects(dt);
  }

  /* ------------------------------------------------------------------ events */

  private handleEvents(): void {
    for (const event of this.engine.drainEvents()) this.handleEvent(event);
  }

  private handleEvent(event: ShootoutEvent): void {
    switch (event.type) {
      case 'stage':
        this.cursor = { row: 1, col: 1 };
        this.hover = null;
        this.announce(
          `${this.engine.roundLabel}，${
            event.stage === 'shoot' ? '轮到你射门' : '轮到你扑救'
          }，比分 ${this.engine.playerScore} 比 ${this.engine.aiScore}`,
        );
        break;
      case 'suddenDeath':
        this.setBanner('突然死亡！', 'gold', 1700);
        sound.play('wave');
        this.announce('五轮战平，进入突然死亡');
        break;
      case 'kick':
        sound.play('shoot');
        this.flash = Math.max(this.flash, 0.12);
        break;
      case 'resolve':
        this.onResolve(event);
        break;
      case 'finish':
        this.onFinish(event);
        break;
      default:
        break;
    }
  }

  private onResolve(event: Extract<ShootoutEvent, { type: 'resolve' }>): void {
    const shot = this.engine.shot;
    const goal = this.layout.goal;
    const keeperPoint = shot ? cellCenter(this.layout, shot.keeper) : null;
    const aimX = shot ? goal.x + clamp(shot.aim.x, 0, 1) * goal.w : goal.x + goal.w / 2;
    const aimY = shot ? goal.y + clamp(shot.aim.y, 0, 1) * goal.h : goal.y + goal.h / 2;

    if (event.shooter === 'player') {
      if (event.outcome === 'goal') {
        this.setBanner('进球！', 'good', 1200);
        sound.play('score');
        this.netKick = 1;
        this.flash = this.reducedMotion ? 0.3 : 0.85;
        this.shake = this.reducedMotion ? 0 : 0.9;
        this.spawnBurst(aimX, aimY, 'goal', 26);
      } else if (event.outcome === 'saved') {
        this.setBanner('被扑出！', 'bad', 1150);
        sound.play('bounce');
        this.shake = this.reducedMotion ? 0 : 0.4;
        if (keeperPoint) this.spawnBurst(keeperPoint.x, keeperPoint.y, 'save', 16);
      } else {
        this.setBanner('射偏了！', 'bad', 1150);
        sound.play('error');
        this.shake = this.reducedMotion ? 0 : 0.25;
        this.spawnBurst(aimX, aimY, 'wide', 10);
      }
    } else if (event.outcome === 'goal') {
      this.setBanner('对手破门', 'bad', 1150);
      sound.play('hit');
      this.netKick = 1;
      this.flash = this.reducedMotion ? 0.2 : 0.5;
      this.shake = this.reducedMotion ? 0 : 0.7;
      this.spawnBurst(aimX, aimY, 'conceded', 20);
    } else if (event.outcome === 'saved') {
      this.setBanner('扑救成功！', 'good', 1250);
      sound.play('powerup');
      this.flash = this.reducedMotion ? 0.2 : 0.55;
      this.shake = this.reducedMotion ? 0 : 0.3;
      if (keeperPoint) this.spawnBurst(keeperPoint.x, keeperPoint.y, 'save', 24);
    } else {
      this.setBanner('对手射失！', 'good', 1150);
      sound.play('tick');
      this.spawnBurst(aimX, aimY, 'wide', 8);
    }

    const outcomeText =
      event.shooter === 'player'
        ? event.outcome === 'goal'
          ? '你罚进了点球'
          : event.outcome === 'saved'
            ? '你的点球被扑出'
            : '你的点球射偏了'
        : event.outcome === 'goal'
          ? '对手罚进点球'
          : event.outcome === 'saved'
            ? '你扑出了点球'
            : '对手射失点球';
    this.announce(
      `${outcomeText}，比分 ${event.playerScore} 比 ${event.aiScore}，${this.engine.roundLabel}`,
    );
  }

  private onFinish(event: Extract<ShootoutEvent, { type: 'finish' }>): void {
    const summary = event.summary;
    const previousBest = this.stats.bestStreak;
    const next = recordShootout(this.stats, {
      result: summary.result,
      playerScore: summary.playerScore,
      aiScore: summary.aiScore,
      shots: summary.shots,
      saves: summary.saves,
      faced: summary.faced,
      suddenDeath: summary.suddenDeath,
    });
    this.stats = next;
    store.set(STATS_KEY, this.stats);
    this.finished = {
      summary: { ...summary },
      newStreakRecord: next.bestStreak > previousBest && next.bestStreak >= 2,
      stats: this.stats,
    };
    this.banner = null;
    this.hover = null;
    this.particles = [];

    if (summary.result === 'win') {
      sound.play('win');
      this.spawnCelebration();
      this.flash = this.reducedMotion ? 0.25 : 0.65;
      this.shake = this.reducedMotion ? 0 : 0.5;
    } else {
      sound.play('lose');
      this.flash = this.reducedMotion ? 0.1 : 0.3;
    }

    this.announce(
      `比赛结束，${summary.result === 'win' ? '你赢了' : '你输了'}，最终比分 ${
        summary.playerScore
      } 比 ${summary.aiScore}`,
    );
  }

  /* ----------------------------------------------------------------- effects */

  private spawnBurst(
    x: number,
    y: number,
    kind: 'goal' | 'save' | 'wide' | 'conceded',
    count: number,
  ): void {
    const palette =
      kind === 'goal'
        ? [C_SPARK.gold, C_SPARK.mint, C_SPARK.white, C_SPARK.amber]
        : kind === 'save'
          ? [C_SPARK.mint, C_SPARK.white, C_SPARK.teal]
          : kind === 'conceded'
            ? [C_SPARK.rose, C_SPARK.white, C_SPARK.amber]
            : [C_SPARK.grey, C_SPARK.white];
    const total = this.reducedMotion ? Math.max(3, Math.round(count / 3)) : count;
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 50 + Math.random() * 190;
      const life = 320 + Math.random() * 520;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40,
        life,
        maxLife: life,
        size: 1.2 + Math.random() * 2.6,
        color: palette[index % palette.length] ?? C_SPARK.gold,
        gravity: 460,
      });
    }
    this.trimParticles();
  }

  private spawnCelebration(): void {
    const total = this.reducedMotion ? 10 : 54;
    const palette = [C_SPARK.gold, C_SPARK.mint, C_SPARK.rose, C_SPARK.white, C_SPARK.teal];
    for (let index = 0; index < total; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 70 + Math.random() * 240;
      const life = 600 + Math.random() * 700;
      this.particles.push({
        x: this.layout.w / 2,
        y: this.layout.h * 0.36,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 80,
        life,
        maxLife: life,
        size: 1.4 + Math.random() * 2.8,
        color: palette[index % palette.length] ?? C_SPARK.gold,
        gravity: 380,
      });
    }
    this.trimParticles();
  }

  private trimParticles(): void {
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private setBanner(text: string, tone: BannerVisual['tone'], ms: number): void {
    this.banner = { text, tone, life: ms, maxLife: ms };
  }

  private updateEffects(dt: number): void {
    this.flash = Math.max(0, this.flash - dt / 480);
    this.shake = Math.max(0, this.shake - dt / 520);
    this.netKick = Math.max(0, this.netKick - dt / 900);
    if (this.banner) {
      this.banner.life -= dt;
      if (this.banner.life <= 0) this.banner = null;
    }

    if (this.particles.length > 0) {
      const seconds = dt / 1000;
      const next: Particle[] = [];
      for (const particle of this.particles) {
        particle.life -= dt;
        if (particle.life <= 0) continue;
        particle.x += particle.vx * seconds;
        particle.y += particle.vy * seconds;
        particle.vy += particle.gravity * seconds;
        particle.vx *= 0.99;
        next.push(particle);
      }
      this.particles = next;
    }
  }

  /* ------------------------------------------------------------------ render */

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const active = this.engine.phase === 'aiming' || this.engine.phase === 'defending';
    const state: PenaltyVisualState = {
      phase: this.engine.phase,
      stage: this.engine.stage,
      roundLabel: this.engine.roundLabel,
      suddenDeath: this.engine.suddenDeath,
      playerScore: this.engine.playerScore,
      aiScore: this.engine.aiScore,
      playerKicks: this.engine.playerKicks,
      aiKicks: this.engine.aiKicks,
      difficulty: this.engine.config,
      selectedDifficulty: this.selectedDifficulty,
      powerIndex: this.powerIndex,
      cursor: active ? this.cursor : null,
      hover: active ? this.hover : null,
      shot: this.engine.shot,
      shotProgress: this.engine.shotProgress,
      banner: this.banner,
      timeMs: this.timeMs,
      paused: this.paused,
      reducedMotion: this.reducedMotion,
      particles: this.particles,
      flash: this.flash,
      shake: this.shake,
      netKick: this.netKick,
      stats: this.stats,
      finished: this.finished,
    };
    drawScene(ctx, this.layout, state);
  }

  private announce(text: string): void {
    const element = this.statusEl;
    if (!element) return;
    if (element.textContent !== text) element.textContent = text;
  }

  /* ------------------------------------------------------------------- input */

  private pointFromEvent(event: PointerEvent): { x: number; y: number } | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private isActiveCellPhase(): boolean {
    return this.engine.phase === 'aiming' || this.engine.phase === 'defending';
  }

  private selectDifficulty(index: number): void {
    const id = DIFFICULTY_ORDER[index];
    if (!id || id === this.selectedDifficulty) return;
    this.selectedDifficulty = id;
    this.engine.setDifficulty(id);
    sound.play('select');
    this.announce(`难度切换为${this.engine.config.label}：${this.engine.config.blurb}`);
  }

  private setPower(index: number): void {
    const next = clamp(index, 0, POWER_LEVELS.length - 1);
    if (next === this.powerIndex) return;
    this.powerIndex = next;
    sound.play('tick');
  }

  private moveCursor(dx: number, dy: number): void {
    const next = normalizeCell({ row: this.cursor.row + dy, col: this.cursor.col + dx });
    if (next.row === this.cursor.row && next.col === this.cursor.col) return;
    this.cursor = next;
    this.hover = null;
    sound.play('tick');
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const point = this.pointFromEvent(event);
    if (!point) return;
    event.preventDefault();
    const phase = this.engine.phase;

    if (phase === 'idle') {
      const difficultyIndex = this.layout.difficultyRects.findIndex((rect) =>
        pointInRect(rect, point.x, point.y),
      );
      if (difficultyIndex >= 0) {
        this.selectDifficulty(difficultyIndex);
        this.render();
        return;
      }
      if (pointInRect(this.layout.startRect, point.x, point.y)) this.startGame();
      return;
    }

    if (phase === 'finished') {
      if (pointInRect(this.layout.againRect, point.x, point.y)) {
        this.startGame();
        return;
      }
      if (pointInRect(this.layout.changeDifficultyRect, point.x, point.y)) {
        this.engine.reset();
        this.finished = null;
        this.resetVisuals();
        sound.play('click');
        this.announce('已回到难度选择');
        this.render();
      }
      return;
    }

    if (phase === 'aiming') {
      const powerHit = this.layout.powerRects.findIndex((rect) =>
        pointInRect(rect, point.x, point.y),
      );
      if (powerHit >= 0) {
        this.setPower(powerHit);
        this.render();
        return;
      }
    }

    if (!this.isActiveCellPhase()) return;
    const cell = cellAt(this.layout, point.x, point.y);
    if (!cell) return;
    this.cursor = cell;
    this.hover = null;
    if (phase === 'aiming') {
      const level = POWER_LEVELS[this.powerIndex];
      if (level && this.engine.shoot(cell, level.value)) this.hover = null;
    } else if (phase === 'defending') {
      this.engine.dive(cell);
    }
    this.render();
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused || !this.isActiveCellPhase()) return;
    const point = this.pointFromEvent(event);
    if (!point) return;
    const cell = cellAt(this.layout, point.x, point.y);
    const changed =
      (cell?.row ?? -1) !== (this.hover?.row ?? -1) ||
      (cell?.col ?? -1) !== (this.hover?.col ?? -1);
    if (changed) this.hover = cell;
  };

  private onPointerLeave = (): void => {
    this.hover = null;
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onWindowBlur = (): void => {
    this.hover = null;
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    if (isTypingTarget(event.target)) return;
    const key = event.key.toLowerCase();
    const primary = key === ' ' || key === 'spacebar' || key === 'enter';
    const phase = this.engine.phase;

    if (phase === 'idle') {
      if (key === '1' || key === '2' || key === '3') {
        event.preventDefault();
        this.selectDifficulty(Number(key) - 1);
        this.render();
        return;
      }
      if (primary) {
        event.preventDefault();
        if (!event.repeat) this.startGame();
      }
      return;
    }

    if (phase === 'finished') {
      if (primary) {
        event.preventDefault();
        if (!event.repeat) this.startGame();
      }
      return;
    }

    if (!this.isActiveCellPhase()) {
      // Keep impatient key presses during a kick from scrolling the page.
      if (
        primary ||
        ['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'a', 'd', 'w', 's'].includes(key)
      ) {
        event.preventDefault();
      }
      return;
    }

    if (phase === 'aiming' && (key === '1' || key === '2' || key === '3')) {
      event.preventDefault();
      this.setPower(Number(key) - 1);
      this.render();
      return;
    }

    if (primary) {
      event.preventDefault();
      if (event.repeat) return;
      if (phase === 'aiming') {
        const level = POWER_LEVELS[this.powerIndex];
        if (level) this.engine.shoot(this.cursor, level.value);
      } else {
        this.engine.dive(this.cursor);
      }
      this.render();
      return;
    }

    const left = key === 'arrowleft' || key === 'a';
    const right = key === 'arrowright' || key === 'd';
    const up = key === 'arrowup' || key === 'w';
    const down = key === 'arrowdown' || key === 's';
    if (!left && !right && !up && !down) return;
    event.preventDefault();
    if (left) this.moveCursor(-1, 0);
    else if (right) this.moveCursor(1, 0);
    else if (up) this.moveCursor(0, -1);
    else if (down) this.moveCursor(0, 1);
    this.render();
  };

  private onReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.reducedMotion) {
      this.particles = [];
      this.shake = 0;
    }
    this.render();
  };
}
