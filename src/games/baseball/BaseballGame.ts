import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  BaseballEngine,
  GOOD_RUN_SCORE,
  rateRun,
  timingLabel,
  type BaseballEvent,
  type PitchSpec,
  type PlayResult,
  type RunSummary,
  type TimingTier,
} from './engine';
import { computeLayout, drawScene, type BaseballLayout, type VisualState } from './renderer';
import {
  recordRun,
  sanitizeBestScore,
  sanitizeCareer,
  sanitizeLongestHit,
  type BaseballCareer,
} from './stats';
import './styles.css';

const store = storage.game('baseball');
const BEST_KEY = 'best';
const LONGEST_KEY = 'longest';
const CAREER_KEY = 'career';

const MAX_FRAME_MS = 50;
const BANNER_MS = 1500;
const FLASH_MS = 260;
const SWING_AGE_MAX = 5000;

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

/** Canvas 2D batting practice with a sunset stadium, timing windows and fly-ball physics. */
export class BaseballGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private toolbar: HTMLDivElement | null = null;
  private controls: HTMLDivElement | null = null;
  private aimButtons: HTMLButtonElement[] = [];
  private statusEl: HTMLDivElement | null = null;

  private engine = new BaseballEngine();
  private best = 0;
  private longest = 0;
  private career: BaseballCareer = sanitizeCareer(null);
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

  private layout: BaseballLayout = computeLayout(320, 520, 1, 40, 64);
  private visualTimeMs = 0;
  private bannerText = '';
  private bannerMs = 0;
  private flash = 0;
  private contactAge = -1;
  private swingAge = -1;
  private resultAge = -1;

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.best = sanitizeBestScore(store.get<unknown>(BEST_KEY, 0));
    this.longest = sanitizeLongestHit(store.get<unknown>(LONGEST_KEY, 0));
    this.career = sanitizeCareer(store.get<unknown>(CAREER_KEY, null));
    this.recordAtStart = this.best;
    this.engine = new BaseballEngine();
    this.resetVisuals();

    const root = document.createElement('div');
    root.className = 'baseball-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '棒球打击');

    const canvas = document.createElement('canvas');
    canvas.className = 'baseball-canvas';
    canvas.setAttribute('aria-label', '夕阳球场上的打击练习');

    const toolbar = this.buildToolbar();
    const controls = this.buildControls();
    const statusEl = document.createElement('div');
    statusEl.className = 'baseball-sr';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');

    root.appendChild(canvas);
    root.appendChild(toolbar);
    root.appendChild(controls);
    root.appendChild(statusEl);
    container.appendChild(root);

    this.root = root;
    this.canvas = canvas;
    this.toolbar = toolbar;
    this.controls = controls;
    this.statusEl = statusEl;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is not available');
    this.ctx = ctx;

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    canvas.addEventListener('pointerdown', this.onPointerDown);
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

    this.setControlsVisible(false);
    this.computeCanvas();
    this.syncAimButtons();
    this.updateAriaStatus();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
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
    this.controls = null;
    this.aimButtons = [];
    this.statusEl = null;
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'baseball-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '棒球打击设置');

    const brand = document.createElement('span');
    brand.className = 'baseball-brand';
    brand.textContent = '棒球打击';
    toolbar.appendChild(brand);

    const hint = document.createElement('span');
    hint.className = 'baseball-hint';
    hint.textContent = '球进垒时挥棒';
    toolbar.appendChild(hint);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'baseball-restart-btn';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新开始本局');
    restart.addEventListener('click', () => this.restartRun());
    toolbar.appendChild(restart);

    return toolbar;
  }

  private buildControls(): HTMLDivElement {
    const controls = document.createElement('div');
    controls.className = 'baseball-controls';
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', '击球操作');

    const aimGroup = document.createElement('div');
    aimGroup.className = 'baseball-aim';
    aimGroup.setAttribute('role', 'group');
    aimGroup.setAttribute('aria-label', '击球方向');
    const labels: Array<{ aim: -1 | 0 | 1; label: string; aria: string }> = [
      { aim: -1, label: '左', aria: '把球打向左外野' },
      { aim: 0, label: '中', aria: '把球打向中外野' },
      { aim: 1, label: '右', aria: '把球打向右外野' },
    ];
    this.aimButtons = labels.map(({ aim, label, aria }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'baseball-aim-btn';
      button.textContent = label;
      button.setAttribute('aria-label', aria);
      button.dataset.aim = String(aim);
      button.addEventListener('click', () => this.chooseAim(aim));
      aimGroup.appendChild(button);
      return button;
    });
    controls.appendChild(aimGroup);

    const swing = document.createElement('button');
    swing.type = 'button';
    swing.className = 'baseball-swing-btn';
    swing.innerHTML =
      '<span class="baseball-swing-label">挥棒</span><span class="baseball-swing-key">空格</span>';
    swing.setAttribute('aria-label', '挥棒');
    swing.addEventListener('click', () => this.onSwingPressed());
    controls.appendChild(swing);

    return controls;
  }

  private chooseAim(aim: -1 | 0 | 1): void {
    if (this.destroyed || this.paused) return;
    if (this.engine.aim === aim) return;
    this.engine.setAim(aim);
    this.syncAimButtons();
    sound.play('click');
  }

  private setControlsVisible(visible: boolean): void {
    if (!this.controls) return;
    this.controls.classList.toggle('is-hidden', !visible);
  }

  private syncAimButtons(): void {
    for (const button of this.aimButtons) {
      const active = Number(button.dataset.aim) === this.engine.aim;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  private restartRun(): void {
    if (this.destroyed || this.paused) return;
    this.startRun(true);
  }

  private startRun(fromRestart = false): void {
    if (this.destroyed || this.paused) return;
    sound.play(fromRestart ? 'click' : 'select');
    this.engine.start();
    this.recordAtStart = this.best;
    this.resetVisuals();
    this.bannerText = fromRestart
      ? '新的一局 · 第 1 球'
      : `侧风 ${this.windLabel(this.engine.wind)} · 第 1 球`;
    this.bannerMs = BANNER_MS;
    this.setControlsVisible(true);
    this.syncAimButtons();
    this.updateAriaStatus();
    this.render();
  }

  private resetVisuals(): void {
    this.newRecord = false;
    const rating = rateRun(0);
    this.rating = rating.label;
    this.stars = rating.stars;
    this.visualTimeMs = 0;
    this.bannerText = '';
    this.bannerMs = 0;
    this.flash = 0;
    this.contactAge = -1;
    this.swingAge = -1;
    this.resultAge = -1;
  }

  private windLabel(wind: number): string {
    if (Math.abs(wind) < 0.15) return '无风';
    return `${wind > 0 ? '右' : '左'}侧风 ${Math.abs(wind).toFixed(1)}`;
  }

  private onSwingPressed(): void {
    if (this.destroyed || this.paused) return;
    const status = this.engine.status;
    if (status === 'idle' || status === 'finished') {
      this.startRun();
      return;
    }
    if (status !== 'pitching') return;
    this.engine.swing();
    this.render();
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
    this.bannerMs = Math.max(0, this.bannerMs - dt);
    this.flash = Math.max(0, this.flash - dt / FLASH_MS);
    if (this.contactAge >= 0) this.contactAge += dt;
    if (this.swingAge >= 0) this.swingAge = Math.min(SWING_AGE_MAX, this.swingAge + dt);
    if (this.resultAge >= 0) this.resultAge += dt;

    const status = this.engine.status;
    if (status === 'pitching' || status === 'swinging' || status === 'flying') {
      this.engine.update(dt);
      const events = this.engine.drainEvents();
      if (events.length > 0) this.processEvents(events);
    }
  }

  private processEvents(events: BaseballEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'pitch':
          this.onPitch(event.pitch, event.pitchNumber);
          break;
        case 'swing':
          this.onSwing(event.tier);
          break;
        case 'contact':
          this.contactAge = 0;
          this.flash = 1;
          sound.play('hit');
          break;
        case 'result':
          this.onResult(event.play);
          break;
        case 'game-over':
          this.finishRun(event.summary);
          break;
        default:
          break;
      }
    }
  }

  private onPitch(pitch: PitchSpec, pitchNumber: number): void {
    this.bannerText =
      pitchNumber === 1
        ? `${pitch.name} ${pitch.speedKmh} km/h · 第 1 球`
        : `${pitch.name} ${pitch.speedKmh} km/h`;
    this.bannerMs = BANNER_MS;
    this.resultAge = -1;
    sound.play('tick');
    this.updateAriaStatus(`第 ${pitchNumber} 球，${pitch.name}，球速 ${pitch.speedKmh} 公里`);
  }

  private onSwing(tier: TimingTier): void {
    this.swingAge = 0;
    sound.play('wave');
    if (tier === 'miss') sound.play('error');
  }

  private onResult(play: PlayResult): void {
    this.resultAge = 0;
    this.bannerMs = 0;
    switch (play.kind) {
      case 'homerun':
        sound.play('powerup');
        break;
      case 'triple':
      case 'double':
      case 'single':
        sound.play('score');
        break;
      case 'out':
      case 'strikeout':
      case 'miss':
        sound.play('error');
        break;
      case 'foul':
      case 'strike':
      case 'ball':
      default:
        sound.play('tick');
        break;
    }
    if (play.distance <= 0) {
      this.bannerText = `${play.label}${play.detail ? ` · ${play.detail}` : ''}`;
      this.bannerMs = 1400;
    }
    const scoreTail = play.points > 0 ? `，得 ${play.points} 分，总分 ${this.engine.score}` : '';
    const timingTail = play.timing ? `${timingLabel(play.timing)}，` : '';
    this.updateAriaStatus(
      `${timingTail}${play.label}${play.detail ? `，${play.detail}` : ''}${scoreTail}`,
    );
  }

  private finishRun(summary: RunSummary): void {
    this.newRecord = summary.score > this.recordAtStart;
    if (summary.score > this.best) {
      this.best = summary.score;
      store.set(BEST_KEY, this.best);
    }
    if (summary.longestHit > this.longest) {
      this.longest = summary.longestHit;
      store.set(LONGEST_KEY, round1(this.longest));
    }
    this.career = recordRun(this.career, summary);
    store.set(CAREER_KEY, this.career);
    const rating = rateRun(summary.score);
    this.rating = rating.label;
    this.stars = rating.stars;
    this.bannerText = '';
    this.bannerMs = 0;
    this.flash = 0;
    const good = rating.stars >= 3 || this.newRecord;
    sound.play(good ? 'win' : 'lose');
    this.setControlsVisible(false);
    if (this.newRecord || summary.score >= GOOD_RUN_SCORE) this.flash = 0.7;
    this.updateAriaStatus(
      `本局结束，得分 ${summary.score}${this.newRecord ? '，新纪录' : ''}，安打 ${summary.hits}，本垒打 ${summary.homeRuns}，最远 ${Math.round(summary.longestHit)} 米`,
    );
    this.render();
  }

  private updateAriaStatus(detail?: string): void {
    const element = this.statusEl;
    if (!element) return;
    const engine = this.engine;
    let text: string;
    if (engine.status === 'idle') {
      text = `棒球打击，${engine.pitchesPerRound} 球打击练习，历史最佳 ${this.best} 分，最远 ${Math.round(this.longest)} 米。点击或按空格开始。`;
    } else if (engine.status === 'finished') {
      text = `本局结束，得分 ${engine.score}，历史最佳 ${this.best} 分。点击或按空格再来一局。`;
    } else if (detail) {
      text = detail;
    } else {
      text = `第 ${engine.pitchNumber} 球，得分 ${engine.score}，出局 ${engine.outs}，好球 ${engine.strikes}`;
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
    const toolbarH = this.toolbar ? this.toolbar.getBoundingClientRect().height : 40;
    const controlsH = this.controls ? this.controls.getBoundingClientRect().height : 64;
    this.layout = computeLayout(w, h, dpr, toolbarH, controlsH);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const layout = this.layout;
    ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
    ctx.clearRect(0, 0, layout.w, layout.h);
    const visual: VisualState = {
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      bestScore: this.best,
      longestHit: this.longest,
      newRecord: this.newRecord,
      rating: this.rating,
      stars: this.stars,
      bannerText: this.bannerText,
      bannerMs: this.bannerMs,
      contactAgeMs: this.contactAge,
      swingAgeMs: this.swingAge,
      resultAgeMs: this.resultAge,
      flash: this.flash,
    };
    drawScene(ctx, layout, this.engine, visual);
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    this.onSwingPressed();
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    if (isTypingTarget(event.target)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const id = event.key.toLowerCase();

    if (id === 'arrowleft' || id === 'a') {
      event.preventDefault();
      if (event.repeat) return;
      this.engine.moveAim(-1);
      this.syncAimButtons();
      sound.play('click');
      return;
    }
    if (id === 'arrowright' || id === 'd') {
      event.preventDefault();
      if (event.repeat) return;
      this.engine.moveAim(1);
      this.syncAimButtons();
      sound.play('click');
      return;
    }
    if (id === ' ' || id === 'spacebar' || id === 'enter') {
      event.preventDefault();
      if (event.repeat) return;
      this.onSwingPressed();
      return;
    }
    if (id === 'arrowup' || id === 'w') {
      event.preventDefault();
      if (!event.repeat) this.chooseAim(0);
      return;
    }
    if (id === 'r' && !event.repeat) {
      this.restartRun();
    }
  };

  private onReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (!this.destroyed) this.render();
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
