import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  SLING_ANCHOR_X,
  SLING_ANCHOR_Y,
  SlingshotEngine,
  applyLevelClear,
  defaultProgress,
  sanitizeProgress,
  type LevelResult,
  type SlingshotEvent,
  type SlingshotProgress,
  type TargetKind,
  type Vec2,
} from './engine';
import { LEVELS } from './levels';
import {
  computeLayout,
  drawScene,
  hitOverlay,
  levelInfo,
  screenToWorld,
  windLabel,
  type Floater,
  type OverlayAction,
  type Particle,
  type RingWave,
  type SlingshotLayout,
  type SlingshotVisual,
} from './renderer';
import './styles.css';

const store = storage.game('slingshot');
const PROGRESS_KEY = 'progress';

const MAX_FRAME_MS = 50;
const MAX_PARTICLES = 170;
const BANNER_MS = 1500;
const FLASH_MS = 380;
const BOUNCE_SOUND_MS = 90;

const KIND_COLORS: Record<TargetKind, readonly string[]> = {
  wood: ['#e0ab68', '#b97a3d', '#7c4c22', '#f4e6c8'],
  iron: ['#eef3f8', '#aeb9c5', '#6c7885', '#dfe6ee'],
  bubble: ['#e0f9ff', '#7ddcf2', '#2f9db8', '#ffffff'],
};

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

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/** Canvas 2D slingshot with pull-to-aim physics, breakable targets and saved progress. */
export class SlingshotGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;

  private engine = new SlingshotEngine({ windJitter: 0.08 });
  private progress: SlingshotProgress = defaultProgress(LEVELS.length);
  private menuLevel = 0;
  private newBest = false;
  private newLevelBest = false;

  private resizeObserver: ResizeObserver | null = null;
  private mediaQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private layout: SlingshotLayout = computeLayout(320, 520, 1, 40);
  private pointerId: number | null = null;
  private dragStart: Vec2 | null = null;
  private lastPowerStep = 0;
  private lastBounceSound = 0;

  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private rings: RingWave[] = [];
  private visualTimeMs = 0;
  private flashMs = 0;
  private bannerText = '';
  private bannerMs = 0;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.newBest = false;
    this.newLevelBest = false;
    this.engine = new SlingshotEngine({ windJitter: 0.08 });
    this.progress = sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null), LEVELS.length);
    this.menuLevel = this.progress.unlocked;
    this.resetEffects();
    this.keysReset();

    const root = document.createElement('div');
    root.className = 'slingshot-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '弹弓打靶');

    const canvas = document.createElement('canvas');
    canvas.className = 'slingshot-canvas';
    canvas.setAttribute('aria-label', '弹弓靶场');
    root.appendChild(canvas);

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const statusEl = document.createElement('div');
    statusEl.className = 'slingshot-sr';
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
        this.cancelDrag();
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
    this.engine.pause();
    this.cancelDrag();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.updateAriaStatus();
    this.render();
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.keysReset();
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
    this.toolbar = null;
    this.statusEl = null;
    this.pointerId = null;
    this.dragStart = null;
    this.particles = [];
    this.floaters = [];
    this.rings = [];
  }

  private keysReset(): void {
    this.pointerId = null;
    this.dragStart = null;
    this.lastPowerStep = 0;
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'slingshot-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '弹弓打靶设置');

    const brand = document.createElement('span');
    brand.className = 'slingshot-brand';
    brand.textContent = '弹弓打靶';
    toolbar.appendChild(brand);

    const hint = document.createElement('span');
    hint.className = 'slingshot-hint';
    hint.textContent = '按住向后拖 · 松手发射';
    toolbar.appendChild(hint);

    const menu = document.createElement('button');
    menu.type = 'button';
    menu.className = 'slingshot-toolbar-btn';
    menu.textContent = '选关';
    menu.setAttribute('aria-label', '返回关卡选择');
    menu.addEventListener('click', (event) => {
      (event.currentTarget as HTMLButtonElement).blur();
      this.goMenu();
    });
    toolbar.appendChild(menu);

    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'slingshot-toolbar-btn';
    retry.textContent = '↻ 重试';
    retry.setAttribute('aria-label', '重新开始本关');
    retry.addEventListener('click', (event) => {
      (event.currentTarget as HTMLButtonElement).blur();
      this.retryFromToolbar();
    });
    toolbar.appendChild(retry);

    return toolbar;
  }

  private retryFromToolbar(): void {
    if (this.destroyed || this.paused) return;
    sound.play('click');
    if (this.engine.status === 'idle') {
      this.startRun(this.menuLevel);
      return;
    }
    this.retryLevel();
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
    if (engine.status === 'aiming' || engine.status === 'shooting') engine.update(dt);
    const events = engine.drainEvents();
    if (events.length > 0) this.processEvents(events);
    this.updateEffects(dt);
  }

  private processEvents(events: SlingshotEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'level-start':
          this.bannerText = `第 ${event.levelIndex + 1} 关 · ${event.name}`;
          this.bannerMs = BANNER_MS;
          this.menuLevel = clamp(event.levelIndex, 0, this.engine.levelCount - 1);
          sound.play('select');
          this.updateAriaStatus();
          break;
        case 'shoot':
          sound.play('shoot');
          this.spawnPuff(SLING_ANCHOR_X + event.shot.pullX, SLING_ANCHOR_Y + event.shot.pullY);
          this.updateAriaStatus(`已发射，剩余 ${this.engine.ballsRemaining} 颗弹丸`);
          break;
        case 'hit':
          if (event.destroyed) {
            sound.play(event.kind === 'iron' ? 'clear' : 'score');
            this.spawnBurst(event.x, event.y, event.kind, this.reducedMotion ? 7 : 15);
            this.rings.push({
              x: event.x,
              y: event.y,
              radius: 0.35,
              grow: 1.4,
              life: 420,
              maxLife: 420,
              color: KIND_COLORS[event.kind][0],
            });
            this.floaters.push({
              x: event.x,
              y: event.y + 0.35,
              text: `+${event.points}`,
              color:
                event.kind === 'iron'
                  ? COLORS_IRON
                  : event.kind === 'bubble'
                    ? COLORS_BUBBLE
                    : COLORS_WOOD,
              life: 900,
              maxLife: 900,
            });
            this.flashMs = FLASH_MS;
          } else {
            sound.play('hit');
            this.spawnSparks(event.x, event.y, event.kind, this.reducedMotion ? 3 : 7);
          }
          this.updateAriaStatus(
            event.destroyed
              ? `击碎${kindLabel(event.kind)}，加 ${event.points} 分`
              : `命中${kindLabel(event.kind)}，还需要一次攻击`,
          );
          break;
        case 'bounce': {
          const now = performance.now();
          if (now - this.lastBounceSound > BOUNCE_SOUND_MS) {
            this.lastBounceSound = now;
            sound.play('bounce');
          }
          this.spawnDust(event.x);
          break;
        }
        case 'shot-end':
          this.updateAriaStatus();
          break;
        case 'clear':
          this.persistClear(event.result);
          sound.play('win');
          this.celebrate();
          this.flashMs = FLASH_MS;
          this.updateAriaStatus();
          break;
        case 'fail':
          this.newBest = false;
          this.newLevelBest = false;
          sound.play('lose');
          this.updateAriaStatus();
          break;
        default:
          break;
      }
    }
  }

  private persistClear(result: LevelResult): void {
    const previousLevelBest = this.progress.levelBests[result.levelIndex] ?? 0;
    const update = applyLevelClear(
      this.progress,
      result.levelIndex,
      result.ballsUsed,
      result.score,
    );
    this.progress = update.progress;
    this.newBest = update.newBestScore;
    this.newLevelBest = update.newLevelBest && previousLevelBest > 0;
    store.set(PROGRESS_KEY, this.progress);
  }

  private startRun(levelIndex: number): void {
    if (this.destroyed || this.paused) return;
    this.engine.startRun(clamp(levelIndex, 0, this.engine.levelCount - 1));
    this.menuLevel = this.engine.levelIndex;
    this.newBest = false;
    this.newLevelBest = false;
    this.resetEffects();
    this.keysReset();
    this.render();
  }

  private goNext(): void {
    if (this.destroyed || this.paused) return;
    if (!this.engine.nextLevel()) return;
    this.menuLevel = this.engine.levelIndex;
    this.newBest = false;
    this.newLevelBest = false;
    this.resetEffects();
    this.keysReset();
    this.updateAriaStatus();
    this.render();
  }

  private retryLevel(): void {
    if (this.destroyed) return;
    if (this.paused) this.resume();
    if (!this.engine.retryLevel()) return;
    this.newBest = false;
    this.newLevelBest = false;
    this.resetEffects();
    this.keysReset();
    this.updateAriaStatus();
    this.render();
  }

  private goMenu(): void {
    if (this.destroyed) return;
    if (this.paused) this.resume();
    if (this.engine.status === 'idle') return;
    this.engine.toMenu();
    this.menuLevel = clamp(this.progress.unlocked, 0, this.engine.levelCount - 1);
    this.newBest = false;
    this.newLevelBest = false;
    this.resetEffects();
    this.keysReset();
    sound.play('click');
    this.updateAriaStatus();
    this.render();
  }

  private changeMenuLevel(direction: number): void {
    if (this.engine.status !== 'idle') return;
    const next = clamp(this.menuLevel + direction, 0, this.progress.unlocked);
    if (next === this.menuLevel) return;
    this.menuLevel = next;
    sound.play('click');
    this.updateAriaStatus();
    this.render();
  }

  private primaryResultAction(): void {
    const result = this.engine.result;
    if (!result) return;
    if (result.cleared && !this.engine.isLastLevel) this.goNext();
    else if (result.cleared) this.goMenu();
    else this.retryLevel();
  }

  private handleOverlayAction(action: OverlayAction | null): void {
    if (!action) return;
    switch (action) {
      case 'start':
        this.startRun(this.menuLevel);
        break;
      case 'next':
        this.goNext();
        break;
      case 'retry':
        this.retryLevel();
        break;
      case 'menu':
        this.goMenu();
        break;
      case 'prev-level':
        this.changeMenuLevel(-1);
        break;
      case 'next-level':
        this.changeMenuLevel(1);
        break;
      case 'resume':
        sound.play('click');
        this.resume();
        break;
      default:
        break;
    }
  }

  private resetEffects(): void {
    this.particles = [];
    this.floaters = [];
    this.rings = [];
    this.flashMs = 0;
    this.bannerText = '';
    this.bannerMs = 0;
    this.visualTimeMs = 0;
  }

  private updateEffects(dt: number): void {
    this.visualTimeMs += dt;
    this.flashMs = Math.max(0, this.flashMs - dt);
    this.bannerMs = Math.max(0, this.bannerMs - dt);

    if (this.particles.length > 0) {
      for (const particle of this.particles) {
        particle.life -= dt;
        particle.vy -= (5.5 * dt) / 1000;
        particle.x += (particle.vx * dt) / 1000;
        particle.y += (particle.vy * dt) / 1000;
        particle.rotation += (particle.spin * dt) / 1000;
        if (particle.y < 0.04) {
          particle.y = 0.04;
          particle.vy = Math.abs(particle.vy) * 0.3;
          particle.vx *= 0.7;
        }
      }
      this.particles = this.particles.filter((particle) => particle.life > 0);
      if (this.particles.length > MAX_PARTICLES) {
        this.particles.splice(0, this.particles.length - MAX_PARTICLES);
      }
    }

    if (this.floaters.length > 0) {
      for (const floater of this.floaters) {
        floater.life -= dt;
        floater.y += (0.55 * dt) / 1000;
      }
      this.floaters = this.floaters.filter((floater) => floater.life > 0);
    }

    if (this.rings.length > 0) {
      for (const ring of this.rings) ring.life -= dt;
      this.rings = this.rings.filter((ring) => ring.life > 0);
    }
  }

  private spawnBurst(x: number, y: number, kind: TargetKind, count: number): void {
    const palette = KIND_COLORS[kind];
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = randomBetween(0.8, 3.2);
      const life = randomBetween(380, 820);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed + 0.6,
        life,
        maxLife: life,
        size: randomBetween(0.03, 0.09),
        color: palette[index % palette.length],
        rotation: Math.random() * Math.PI,
        spin: randomBetween(-9, 9),
        shape: 'shard',
      });
    }
    this.trimParticles();
  }

  private spawnSparks(x: number, y: number, kind: TargetKind, count: number): void {
    const palette = KIND_COLORS[kind];
    for (let index = 0; index < count; index += 1) {
      const angle = -Math.PI + Math.random() * Math.PI;
      const speed = randomBetween(0.6, 2.2);
      const life = randomBetween(220, 420);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed + 0.5,
        life,
        maxLife: life,
        size: randomBetween(0.02, 0.045),
        color: palette[index % palette.length],
        rotation: 0,
        spin: 0,
        shape: 'dot',
      });
    }
    this.trimParticles();
  }

  private spawnPuff(x: number, y: number): void {
    for (let index = 0; index < 4; index += 1) {
      const life = randomBetween(220, 380);
      this.particles.push({
        x: x + randomBetween(-0.15, 0.15),
        y: y + randomBetween(-0.15, 0.15),
        vx: randomBetween(-0.5, 0.5),
        vy: randomBetween(0.2, 1),
        life,
        maxLife: life,
        size: randomBetween(0.03, 0.06),
        color: 'rgba(240, 234, 220, 0.6)',
        rotation: 0,
        spin: 0,
        shape: 'dot',
      });
    }
    this.trimParticles();
  }

  private spawnDust(x: number): void {
    for (let index = 0; index < 3; index += 1) {
      const life = randomBetween(260, 460);
      this.particles.push({
        x: x + randomBetween(-0.18, 0.18),
        y: 0.1,
        vx: randomBetween(-0.9, 0.9),
        vy: randomBetween(0.4, 1.2),
        life,
        maxLife: life,
        size: randomBetween(0.02, 0.05),
        color: 'rgba(225, 210, 180, 0.55)',
        rotation: 0,
        spin: 0,
        shape: 'dot',
      });
    }
    this.trimParticles();
  }

  private celebrate(): void {
    const count = this.reducedMotion ? 10 : 30;
    const centerX = this.engine.targets.length > 0 ? 17 : 15;
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = randomBetween(0.8, 2.6);
      const life = randomBetween(650, 1200);
      this.particles.push({
        x: centerX + randomBetween(-3, 3),
        y: randomBetween(3.5, 7.5),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed + 1.1,
        life,
        maxLife: life,
        size: randomBetween(0.04, 0.09),
        color: index % 3 === 0 ? '#f4c95d' : index % 3 === 1 ? '#f6f1e4' : '#6ee7b7',
        rotation: Math.random() * Math.PI,
        spin: randomBetween(-8, 8),
        shape: 'shard',
      });
    }
    this.rings.push({
      x: centerX,
      y: 5.5,
      radius: 0.4,
      grow: 3.2,
      life: 700,
      maxLife: 700,
      color: '#f4c95d',
    });
    this.trimParticles();
  }

  private trimParticles(): void {
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private updateAriaStatus(detail?: string): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    let text: string;
    if (this.paused) {
      text = '游戏已暂停';
    } else if (engine.status === 'idle') {
      text = `弹弓打靶，已解锁 ${this.progress.unlocked + 1} 关，历史最高 ${this.progress.bestScore} 分，按空格开始第 ${this.menuLevel + 1} 关`;
    } else if (engine.status === 'finished') {
      const result = engine.result;
      text = result?.cleared
        ? `过关，用弹 ${result.ballsUsed} 颗，本关得分 ${result.targetPoints + result.bonus}，总分 ${result.score}${this.newBest ? '，新纪录' : ''}`
        : `弹丸用尽，本关已得 ${result?.targetPoints ?? 0} 分，可以重试`;
    } else if (detail) {
      text = detail;
    } else {
      text = `第 ${engine.levelIndex + 1} 关 ${engine.level.name}，剩余 ${engine.ballsRemaining} 颗弹丸，剩余目标 ${engine.targetsLeft} 个，${windLabel(engine.wind)}，得分 ${engine.getSummaryScore()}`;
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

  private buildVisual(): SlingshotVisual {
    const engine = this.engine;
    const menuMode = engine.status === 'idle';
    const info = levelInfo(this.menuLevel);
    const status = this.paused ? 'paused' : engine.status;
    return {
      status,
      levelIndex: menuMode ? this.menuLevel : engine.levelIndex,
      levelCount: engine.levelCount,
      levelName: menuMode ? info.name : engine.level.name,
      menuLevel: this.menuLevel,
      unlocked: this.progress.unlocked,
      levelBests: this.progress.levelBests,
      bestScore: this.progress.bestScore,
      result: engine.result,
      score: menuMode ? 0 : engine.getSummaryScore(),
      newBest: this.newBest,
      newLevelBest: this.newLevelBest,
      ballsLeft: menuMode ? info.balls : engine.ballsRemaining,
      ballsTotal: menuMode ? info.balls : engine.ballsTotal,
      targetsLeft: menuMode ? info.targets : engine.targetsLeft,
      targetsTotal: menuMode ? info.targets : engine.targetsTotal,
      wind: menuMode ? info.wind : engine.wind,
      pullX: engine.status === 'aiming' && !this.paused ? engine.pullX : 0,
      pullY: engine.status === 'aiming' && !this.paused ? engine.pullY : 0,
      ball: engine.ball,
      particles: this.particles,
      floaters: this.floaters,
      rings: this.rings,
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      bannerText: this.bannerText,
      bannerMs: this.bannerMs,
      flash: this.flashMs / FLASH_MS,
      isLastLevel: menuMode ? this.menuLevel >= engine.levelCount - 1 : engine.isLastLevel,
    };
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const layout = this.layout;
    ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
    ctx.clearRect(0, 0, layout.w, layout.h);
    drawScene(ctx, layout, this.engine.targets, this.buildVisual());
  }

  private canvasPoint(event: PointerEvent): Vec2 | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private beginDrag(point: Vec2): void {
    const world = screenToWorld(this.layout, point.x, point.y);
    this.dragStart = world;
    this.lastPowerStep = 0;
    this.engine.setPull(0, 0);
    sound.play('tick');
  }

  private cancelDrag(): void {
    this.pointerId = null;
    this.dragStart = null;
    this.engine.cancelPull();
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const point = this.canvasPoint(event);
    if (!point) return;
    const visual = this.buildVisual();

    if (this.paused) {
      event.preventDefault();
      const action = hitOverlay(this.layout, visual, point.x, point.y);
      this.handleOverlayAction(action);
      return;
    }

    const status = this.engine.status;
    if (status === 'idle' || status === 'finished') {
      const action = hitOverlay(this.layout, visual, point.x, point.y);
      if (action) {
        event.preventDefault();
        this.handleOverlayAction(action);
      }
      return;
    }
    if (status !== 'aiming') return;

    event.preventDefault();
    this.pointerId = event.pointerId;
    try {
      this.canvas?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
    this.beginDrag(point);
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (this.pointerId === null || event.pointerId !== this.pointerId) return;
    if (this.engine.status !== 'aiming') return;
    const point = this.canvasPoint(event);
    const start = this.dragStart;
    if (!point || !start) return;
    event.preventDefault();
    const world = screenToWorld(this.layout, point.x, point.y);
    this.engine.setPull(world.x - start.x, world.y - start.y);
    const step = Math.floor(this.engine.power * 3.0001);
    if (step > this.lastPowerStep) {
      this.lastPowerStep = step;
      sound.play('tick');
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.destroyed) return;
    if (this.pointerId === null || event.pointerId !== this.pointerId) return;
    this.pointerId = null;
    this.dragStart = null;
    try {
      this.canvas?.releasePointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best effort.
    }
    if (this.engine.status === 'aiming') this.engine.release();
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.pointerId === null || event.pointerId !== this.pointerId) return;
    this.cancelDrag();
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed) return;
    if (isTypingTarget(event.target)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    const gameKeys = [
      'arrowleft',
      'arrowright',
      'arrowup',
      'arrowdown',
      ' ',
      'spacebar',
      'enter',
      'r',
      'n',
      'escape',
    ];
    if (gameKeys.includes(key)) event.preventDefault();

    if (this.paused) {
      if (key === ' ' || key === 'spacebar' || key === 'enter' || key === 'escape') {
        this.handleOverlayAction('resume');
      } else if (key === 'r') {
        this.handleOverlayAction('retry');
      }
      return;
    }

    const engine = this.engine;
    if (engine.status === 'idle') {
      if (key === 'arrowleft') {
        this.changeMenuLevel(-1);
        return;
      }
      if (key === 'arrowright') {
        this.changeMenuLevel(1);
        return;
      }
      if (key === ' ' || key === 'spacebar' || key === 'enter' || key === 'r') {
        this.startRun(this.menuLevel);
      }
      return;
    }

    if (engine.status === 'finished') {
      if (key === ' ' || key === 'spacebar' || key === 'enter') {
        this.primaryResultAction();
      } else if (key === 'r') {
        this.retryLevel();
      } else if (key === 'n' && engine.result?.cleared && !engine.isLastLevel) {
        this.goNext();
      } else if (key === 'escape') {
        this.handleOverlayAction('menu');
      }
      return;
    }

    if (key === 'r') {
      this.retryLevel();
    }
  };

  private onWindowBlur = (): void => {
    this.cancelDrag();
  };

  private onReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (!this.destroyed) this.render();
  };
}

const COLORS_WOOD = '#f0d6a8';
const COLORS_IRON = '#dfe6ee';
const COLORS_BUBBLE = '#9becff';

function kindLabel(kind: TargetKind): string {
  if (kind === 'iron') return '铁靶';
  if (kind === 'bubble') return '泡泡靶';
  return '木靶';
}
