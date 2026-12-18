import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  MODES,
  MODE_LABELS,
  MODE_ORDER,
  RECORDS_KEY,
  ROUND_DURATION_MS,
  SETTINGS_KEY,
  SIZE_LABELS,
  SIZE_SHORT_LABELS,
  TARGET_SIZE_ORDER,
  AimEngine,
  comboMultiplier,
  recordRun,
  sanitizeRecordBook,
  sanitizeSettings,
  type AimEvent,
  type AimStatus,
  type FireOutcome,
  type ModeId,
  type RecordBook,
  type RecordUpdate,
  type RunResult,
  type TargetSizeId,
} from './engine';
import {
  GO_BANNER_MS,
  PALETTE,
  drawScene,
  mapPointerToField,
  type Floater,
  type Particle,
  type ReticleState,
  type VisualState,
} from './renderer';
import './styles.css';

const store = storage.game('aim-trainer');

const MAX_FRAME_MS = 50;
const PARTICLE_CAP = 220;
const FLOATER_CAP = 24;
const SHAKE_MS = 190;
const LOW_TIME_MS = 5000;

interface UiRefs {
  canvas: HTMLCanvasElement;
  statusEl: HTMLElement;
  hudScore: HTMLElement;
  hudCombo: HTMLElement;
  hudMult: HTMLElement;
  hudComboCell: HTMLElement;
  timer: HTMLElement;
  timerFill: HTMLElement;
  timerTime: HTMLElement;
  timerMode: HTMLElement;
  startOverlay: HTMLElement;
  resultOverlay: HTMLElement;
  modeTitle: HTMLElement;
  modeTagline: HTMLElement;
  modeRules: HTMLElement;
  bestScore: HTMLElement;
  bestCombo: HTMLElement;
  bestAccuracy: HTMLElement;
  resultMode: HTMLElement;
  resultScore: HTMLElement;
  recordBadge: HTMLElement;
  resultBest: HTMLElement;
  resultBestCombo: HTMLElement;
  resultBestAccuracy: HTMLElement;
  resultHits: HTMLElement;
  resultMisses: HTMLElement;
  resultWrongs: HTMLElement;
  resultExpired: HTMLElement;
  resultAccuracy: HTMLElement;
  resultCombo: HTMLElement;
  resultReaction: HTMLElement;
  resultWrongCell: HTMLElement;
  resultExpiredCell: HTMLElement;
  modeButtons: Map<ModeId, HTMLButtonElement>;
  sizeButtons: Map<TargetSizeId, HTMLButtonElement>;
  restartButton: HTMLButtonElement;
}

/** Creates a typed DOM element with optional class and text. */
function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Pointer clicks should not leave keyboard focus on a button; keyboard activation (detail 0) keeps it. */
function blurIfPointerClick(event: MouseEvent): void {
  if (event.detail <= 0) return;
  const current = event.currentTarget;
  if (current instanceof HTMLElement) current.blur();
}

function formatSeconds(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

function formatAccuracy(accuracy: number, shots: number): string {
  if (shots <= 0 || !Number.isFinite(accuracy)) return '—';
  return `${accuracy.toFixed(1)}%`;
}

/** Canvas 2D aim-training arena with mouse, touch and keyboard controls. */
export class AimTrainerGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private ui: UiRefs | null = null;
  private cleanups: Array<() => void> = [];

  private engine = new AimEngine();
  private book: RecordBook = sanitizeRecordBook(null);
  private dpr = 1;

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private reducedMotion = false;

  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private reticle: ReticleState = { x: -1, y: -1, visible: false };
  private visualTimeMs = 0;
  private shakeMs = 0;
  private shakeX = 0;
  private shakeY = 0;
  private goBannerMs = 0;

  private lastStatus: AimStatus | null = null;
  private lastScore = -1;
  private lastCombo = -1;
  private lastTimeText = '';
  private lastLow = false;

  mount(container: HTMLElement): void {
    this.runCleanups();
    this.destroyed = false;
    this.paused = false;
    this.lastStatus = null;
    this.lastScore = -1;
    this.lastCombo = -1;
    this.lastTimeText = '';
    this.lastLow = false;
    this.reticle = { x: -1, y: -1, visible: false };
    this.visualTimeMs = 0;
    this.clearEffects();

    const settings = sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
    this.book = sanitizeRecordBook(store.get<unknown>(RECORDS_KEY, null));
    this.engine = new AimEngine({ mode: settings.mode, size: settings.size });

    const root = document.createElement('div');
    root.className = 'at-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '瞄准训练');
    root.dataset.status = 'idle';
    root.dataset.mode = this.engine.mode;
    root.dataset.size = this.engine.size;
    this.root = root;

    const refs = this.buildInterface(root);
    this.ui = refs;
    this.canvas = refs.canvas;
    container.appendChild(root);

    const ctx = refs.canvas.getContext('2d');
    if (!ctx) {
      root.remove();
      this.root = null;
      this.canvas = null;
      this.ui = null;
      this.runCleanups();
      throw new Error('Canvas 2D context is not available');
    }
    this.ctx = ctx;

    this.reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof window.matchMedia === 'function') {
      const query = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.motionQuery = query;
      query.addEventListener('change', this.onMotionPreferenceChange);
    }

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('pointerup', this.onWindowPointerUp, true);
    refs.canvas.addEventListener('pointerdown', this.onPointerDown);
    root.addEventListener('pointermove', this.onPointerMove);
    root.addEventListener('pointerleave', this.onPointerLeave);
    root.addEventListener('contextmenu', this.onContextMenu);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed) return;
        this.computeSize();
        if (!this.paused) this.render();
      });
      this.resizeObserver.observe(root);
    }

    this.computeSize();
    this.syncUi(true);
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.engine.pause();
    this.syncUi();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.syncUi();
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
    window.removeEventListener('pointerup', this.onWindowPointerUp, true);
    const root = this.root;
    if (root) {
      root.removeEventListener('pointermove', this.onPointerMove);
      root.removeEventListener('pointerleave', this.onPointerLeave);
      root.removeEventListener('contextmenu', this.onContextMenu);
    }
    const canvas = this.canvas;
    if (canvas) canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.runCleanups();
    root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.ui = null;
    this.particles = [];
    this.floaters = [];
    this.reticle = { x: -1, y: -1, visible: false };
  }

  private runCleanups(): void {
    for (const cleanup of this.cleanups) {
      try {
        cleanup();
      } catch {
        // The DOM node is detached anyway; ignore listener cleanup failures.
      }
    }
    this.cleanups = [];
  }

  private buildInterface(root: HTMLDivElement): UiRefs {
    const canvas = make('canvas', 'at-canvas');
    canvas.setAttribute('aria-label', '瞄准训练靶场');
    root.appendChild(canvas);

    // ---------- HUD ----------
    const hud = make('div', 'at-hud');
    hud.setAttribute('aria-hidden', 'true');

    const scoreCell = make('div', 'at-hud-cell at-hud-score');
    const hudScore = make('strong', '', '0');
    hudScore.dataset.at = 'score';
    scoreCell.append(make('span', 'at-hud-label', '得分'), hudScore);

    const timer = make('div', 'at-timer');
    const timerTrack = make('div', 'at-timer-track');
    const timerFill = make('div', 'at-timer-fill');
    timerTrack.appendChild(timerFill);
    const timerRow = make('div', 'at-timer-row');
    const timerMode = make('span', '', '速射 · 中靶');
    timerMode.dataset.at = 'mode-label';
    const timerTime = make('span', '', '30.0s');
    timerTime.dataset.at = 'time';
    timerRow.append(timerMode, timerTime);
    timer.append(timerTrack, timerRow);

    const comboCell = make('div', 'at-hud-cell at-hud-combo');
    const hudCombo = make('strong', '', '0');
    hudCombo.dataset.at = 'combo';
    const hudMult = make('em', '', '×1');
    hudMult.dataset.at = 'mult';
    comboCell.append(make('span', 'at-hud-label', '连击'), hudCombo, hudMult);

    hud.append(scoreCell, timer, comboCell);
    root.appendChild(hud);

    // ---------- Start overlay ----------
    const startOverlay = make('div', 'at-overlay at-start');
    const startPanel = make('div', 'at-panel at-start-panel');
    const head = make('div', 'at-head');
    head.append(
      make('span', 'at-kicker', 'AIM TRAINER · 30s'),
      make('h2', 'at-title', '瞄准训练'),
      make('p', 'at-sub', '30 秒限时 · 连击越高倍率越高'),
    );

    const modeCard = make('div', 'at-mode-card');
    const modeHead = make('div', 'at-mode-head');
    const modeTitle = make('strong', 'at-mode-title', '');
    modeTitle.dataset.at = 'mode-title';
    const modeTagline = make('span', 'at-mode-tagline', '');
    modeTagline.dataset.at = 'mode-tagline';
    modeHead.append(modeTitle, modeTagline);
    const modeRules = make('ul', 'at-rules');
    modeRules.dataset.at = 'mode-rules';
    modeCard.append(modeHead, modeRules);

    const bestRow = make('div', 'at-best-row');
    const bestMain = make('div', 'at-best-main');
    const bestScore = make('strong', '', '0');
    bestScore.dataset.at = 'best-score';
    bestMain.append(make('span', '', '本模式最佳'), bestScore);
    const bestSub = make('div', 'at-best-sub');
    const bestCombo = make('b', '', '0');
    bestCombo.dataset.at = 'best-combo';
    const bestAccuracy = make('b', '', '—');
    bestAccuracy.dataset.at = 'best-accuracy';
    bestSub.append(
      document.createTextNode('最高连击 '),
      bestCombo,
      document.createTextNode(' · 最佳命中率 '),
      bestAccuracy,
    );
    bestRow.append(bestMain, bestSub);

    const startButton = make('button', 'at-primary');
    startButton.type = 'button';
    startButton.dataset.action = 'start';
    startButton.append(make('span', '', '开始训练'), make('kbd', '', 'Enter'));
    const onStartClick = (event: MouseEvent): void => {
      blurIfPointerClick(event);
      if (this.destroyed || this.paused) return;
      this.startRun();
    };
    startButton.addEventListener('click', onStartClick);
    this.cleanups.push(() => startButton.removeEventListener('click', onStartClick));

    startPanel.append(head, modeCard, bestRow, startButton);
    startOverlay.appendChild(startPanel);
    root.appendChild(startOverlay);

    // ---------- Result overlay ----------
    const resultOverlay = make('div', 'at-overlay at-result');
    resultOverlay.hidden = true;
    const resultPanel = make('div', 'at-panel at-result-panel');
    const resultHead = make('div', 'at-result-head');
    const resultTitleRow = make('div', 'at-result-title-row');
    const resultMode = make('span', 'at-kicker', '');
    resultMode.dataset.at = 'result-mode';
    const recordBadge = make('span', 'at-record-badge', '★ 新纪录');
    recordBadge.dataset.at = 'new-record';
    recordBadge.hidden = true;
    resultTitleRow.append(resultMode, recordBadge);
    const resultScoreRow = make('div', 'at-result-score');
    const resultScore = make('strong', '', '0');
    resultScore.dataset.at = 'result-score';
    resultScoreRow.append(resultScore, make('span', '', '分'));
    const resultBestRow = make('div', 'at-result-best');
    const resultBest = make('b', '', '0');
    resultBest.dataset.at = 'result-best';
    const resultBestCombo = make('b', '', '0');
    resultBestCombo.dataset.at = 'result-best-combo';
    const resultBestAccuracy = make('b', '', '—');
    resultBestAccuracy.dataset.at = 'result-best-accuracy';
    resultBestRow.append(
      document.createTextNode('本模式最佳 '),
      resultBest,
      document.createTextNode(' · 最高连击 '),
      resultBestCombo,
      document.createTextNode(' · 最佳命中率 '),
      resultBestAccuracy,
    );
    resultHead.append(resultTitleRow, resultScoreRow, resultBestRow);

    const resultGrid = make('div', 'at-result-grid');
    const createStat = (
      label: string,
      valueAt: string,
      cellAt?: string,
    ): { cell: HTMLElement; value: HTMLElement } => {
      const cell = make('div', 'at-stat');
      if (cellAt) cell.dataset.at = cellAt;
      const value = make('b', '', '0');
      value.dataset.at = valueAt;
      cell.append(make('span', '', label), value);
      return { cell, value };
    };
    const statHits = createStat('命中数', 'result-hits');
    const statMisses = createStat('脱靶数', 'result-misses');
    const statWrongs = createStat('打错数', 'result-wrongs', 'result-wrong-cell');
    const statExpired = createStat('漏靶数', 'result-expired', 'result-expired-cell');
    const statAccuracy = createStat('命中率', 'result-accuracy');
    const statCombo = createStat('最大连击', 'result-combo');
    const statReaction = createStat('平均反应', 'result-reaction');
    resultGrid.append(
      statHits.cell,
      statMisses.cell,
      statWrongs.cell,
      statExpired.cell,
      statAccuracy.cell,
      statCombo.cell,
      statReaction.cell,
    );

    const resultActions = make('div', 'at-result-actions');
    const againButton = make('button', 'at-primary');
    againButton.type = 'button';
    againButton.dataset.action = 'again';
    againButton.append(make('span', '', '再来一局'), make('kbd', '', 'Enter'));
    const onAgainClick = (event: MouseEvent): void => {
      blurIfPointerClick(event);
      if (this.destroyed || this.paused) return;
      this.startRun();
    };
    againButton.addEventListener('click', onAgainClick);
    this.cleanups.push(() => againButton.removeEventListener('click', onAgainClick));
    resultActions.appendChild(againButton);

    resultPanel.append(resultHead, resultGrid, resultActions);
    resultOverlay.appendChild(resultPanel);
    root.appendChild(resultOverlay);

    // ---------- Toolbar ----------
    const toolbar = make('div', 'at-toolbar');
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '瞄准训练设置');

    const modeGroup = make('div', 'at-group at-mode-group');
    modeGroup.setAttribute('role', 'radiogroup');
    modeGroup.setAttribute('aria-label', '训练模式');
    const modeButtons = new Map<ModeId, HTMLButtonElement>();
    for (const mode of MODE_ORDER) {
      const button = make('button', 'at-chip', MODES[mode].label);
      button.type = 'button';
      button.dataset.mode = mode;
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', 'false');
      button.title = `${MODES[mode].title}（快捷键 ${MODE_ORDER.indexOf(mode) + 1}）`;
      const onClick = (event: MouseEvent): void => {
        blurIfPointerClick(event);
        this.applyMode(mode);
      };
      button.addEventListener('click', onClick);
      this.cleanups.push(() => button.removeEventListener('click', onClick));
      modeGroup.appendChild(button);
      modeButtons.set(mode, button);
    }

    const sizeGroup = make('div', 'at-group at-size-group');
    sizeGroup.setAttribute('role', 'radiogroup');
    sizeGroup.setAttribute('aria-label', '靶子大小');
    const sizeButtons = new Map<TargetSizeId, HTMLButtonElement>();
    for (const size of TARGET_SIZE_ORDER) {
      const button = make('button', 'at-chip', SIZE_SHORT_LABELS[size]);
      button.type = 'button';
      button.dataset.size = size;
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', 'false');
      button.setAttribute('aria-label', `靶子大小：${SIZE_LABELS[size]}`);
      button.title = `${SIZE_LABELS[size]}（快捷键 T 切换）`;
      const onClick = (event: MouseEvent): void => {
        blurIfPointerClick(event);
        this.applySize(size);
      };
      button.addEventListener('click', onClick);
      this.cleanups.push(() => button.removeEventListener('click', onClick));
      sizeGroup.appendChild(button);
      sizeButtons.set(size, button);
    }

    const restartButton = make('button', 'at-restart', '↻');
    restartButton.type = 'button';
    restartButton.dataset.action = 'restart';
    restartButton.setAttribute('aria-label', '重新开始');
    restartButton.title = '重新开始 (R)';
    const onRestartClick = (event: MouseEvent): void => {
      blurIfPointerClick(event);
      if (this.destroyed || this.paused) return;
      this.startRun();
    };
    restartButton.addEventListener('click', onRestartClick);
    this.cleanups.push(() => restartButton.removeEventListener('click', onRestartClick));

    toolbar.append(modeGroup, sizeGroup, restartButton);
    root.appendChild(toolbar);

    const statusEl = make('div', 'at-sr');
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    root.appendChild(statusEl);

    return {
      canvas,
      statusEl,
      hudScore,
      hudCombo,
      hudMult,
      hudComboCell: comboCell,
      timer,
      timerFill,
      timerTime,
      timerMode,
      startOverlay,
      resultOverlay,
      modeTitle,
      modeTagline,
      modeRules,
      bestScore,
      bestCombo,
      bestAccuracy,
      resultMode,
      resultScore,
      recordBadge,
      resultBest,
      resultBestCombo,
      resultBestAccuracy,
      resultHits: statHits.value,
      resultMisses: statMisses.value,
      resultWrongs: statWrongs.value,
      resultExpired: statExpired.value,
      resultAccuracy: statAccuracy.value,
      resultCombo: statCombo.value,
      resultReaction: statReaction.value,
      resultWrongCell: statWrongs.cell,
      resultExpiredCell: statExpired.cell,
      modeButtons,
      sizeButtons,
      restartButton,
    };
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
    this.updateEffects(dtMs);
    const events = this.engine.update(dtMs);
    if (events.length > 0) this.processEvents(events);
    this.syncUi();
  }

  private processEvents(events: AimEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'countdown': {
          sound.play('tick');
          break;
        }
        case 'go': {
          sound.play('wave');
          this.goBannerMs = GO_BANNER_MS;
          break;
        }
        case 'expire': {
          if (event.penalized) {
            sound.play('bounce');
            this.addFloater(event.target.x, event.target.y - 12, '漏靶', PALETTE.coral, 17, 660);
            this.addShockRing(
              event.target.x,
              event.target.y,
              Math.max(8, event.target.radius),
              PALETTE.coral,
              280,
              70,
            );
          }
          break;
        }
        case 'finish': {
          this.finishRun(event.result);
          break;
        }
        default:
          break;
      }
    }
  }

  private finishRun(result: RunResult): void {
    const outcome = recordRun(this.book, result);
    this.book = outcome.book;
    store.set(RECORDS_KEY, this.book);
    this.fillResult(result, outcome);
    sound.play(outcome.newBestScore ? 'powerup' : 'win');
  }

  private fillResult(result: RunResult, outcome: RecordUpdate): void {
    const refs = this.ui;
    if (!refs) return;
    refs.resultMode.textContent = `${MODES[result.mode].title} · ${SIZE_LABELS[result.size]}`;
    refs.resultScore.textContent = String(result.score);
    refs.recordBadge.hidden = !outcome.newBestScore;
    refs.resultBest.textContent = String(outcome.record.bestScore);
    refs.resultBestCombo.textContent = `${outcome.record.maxCombo}${outcome.newMaxCombo ? '（新高）' : ''}`;
    refs.resultBestAccuracy.textContent =
      outcome.record.bestAccuracy > 0
        ? `${outcome.record.bestAccuracy.toFixed(1)}%${outcome.newBestAccuracy ? '（新高）' : ''}`
        : '—';
    refs.resultHits.textContent = String(result.hits);
    refs.resultMisses.textContent = String(result.misses);
    refs.resultWrongs.textContent = String(result.wrongs);
    refs.resultExpired.textContent = String(result.expired);
    refs.resultAccuracy.textContent = formatAccuracy(result.accuracy, result.shots);
    refs.resultCombo.textContent = String(result.maxCombo);
    refs.resultReaction.textContent =
      result.averageReactionMs === null ? '—' : `${result.averageReactionMs} ms`;
    refs.resultWrongCell.hidden = result.mode !== 'switch';
    refs.resultExpiredCell.hidden = result.mode === 'burst';
  }

  private updateIdlePanel(): void {
    const refs = this.ui;
    if (!refs) return;
    const spec = MODES[this.engine.mode];
    refs.modeTitle.textContent = spec.title;
    refs.modeTagline.textContent = spec.tagline;
    refs.modeRules.replaceChildren(...spec.rules.map((rule) => make('li', '', rule)));
    const record = this.book[this.engine.mode];
    refs.bestScore.textContent = String(record.bestScore);
    refs.bestCombo.textContent = String(record.maxCombo);
    refs.bestAccuracy.textContent =
      record.bestAccuracy > 0 ? `${record.bestAccuracy.toFixed(1)}%` : '—';
  }

  private syncUi(force = false): void {
    const root = this.root;
    const refs = this.ui;
    if (!root || !refs || this.destroyed) return;
    const engine = this.engine;
    const status = engine.status;

    if (engine.score !== this.lastScore) {
      this.lastScore = engine.score;
      refs.hudScore.textContent = String(engine.score);
    }
    if (engine.combo !== this.lastCombo) {
      this.lastCombo = engine.combo;
      refs.hudCombo.textContent = String(engine.combo);
      const multiplier = comboMultiplier(Math.max(1, engine.combo));
      refs.hudMult.textContent = `×${multiplier}`;
      refs.hudComboCell.classList.toggle('is-hot', multiplier > 1);
    }
    const timeText =
      status === 'idle' ? formatSeconds(ROUND_DURATION_MS) : formatSeconds(engine.timeLeft);
    if (timeText !== this.lastTimeText) {
      this.lastTimeText = timeText;
      refs.timerTime.textContent = timeText;
    }
    const ratio = status === 'idle' ? 1 : engine.timeRatio;
    refs.timerFill.style.width = `${(ratio * 100).toFixed(2)}%`;
    const low = status === 'playing' && engine.timeLeft <= LOW_TIME_MS;
    if (low !== this.lastLow) {
      this.lastLow = low;
      refs.timer.classList.toggle('is-low', low);
    }

    if (!force && status === this.lastStatus) return;
    this.lastStatus = status;
    root.dataset.status = status;
    root.dataset.mode = engine.mode;
    root.dataset.size = engine.size;
    refs.startOverlay.hidden = status !== 'idle';
    refs.resultOverlay.hidden = status !== 'finished';
    const locked = status === 'countdown' || status === 'playing' || status === 'paused';
    for (const [mode, button] of refs.modeButtons) {
      button.setAttribute('aria-checked', mode === engine.mode ? 'true' : 'false');
      button.disabled = locked;
    }
    for (const [size, button] of refs.sizeButtons) {
      button.setAttribute('aria-checked', size === engine.size ? 'true' : 'false');
      button.disabled = locked;
    }
    refs.restartButton.disabled = status === 'paused';
    refs.timerMode.textContent = `${MODE_LABELS[engine.mode]} · ${SIZE_LABELS[engine.size]}`;
    if (status === 'idle') this.updateIdlePanel();
    this.updateAriaStatus();
    this.syncReticleClass();
  }

  private updateAriaStatus(): void {
    const refs = this.ui;
    if (!refs) return;
    const engine = this.engine;
    const label = `${MODES[engine.mode].title}·${SIZE_LABELS[engine.size]}`;
    let text: string;
    if (engine.status === 'idle') {
      text = `瞄准训练，当前选择 ${label}，本模式最佳 ${this.book[engine.mode].bestScore} 分。按回车或点击开始训练。`;
    } else if (engine.status === 'countdown') {
      text = `准备开始，${engine.countdownStep}`;
    } else if (engine.status === 'playing') {
      text = `${label} 进行中，得分 ${engine.score}，连击 ${engine.combo}`;
    } else if (engine.status === 'paused') {
      text = '游戏已暂停';
    } else {
      const result = engine.result;
      text = result
        ? `${label} 结束，得分 ${result.score}，命中 ${result.hits}，脱靶 ${result.misses}，最大连击 ${result.maxCombo}`
        : '本局结束';
    }
    if (refs.statusEl.textContent !== text) refs.statusEl.textContent = text;
  }

  private syncReticleClass(): void {
    const root = this.root;
    if (!root) return;
    const active = this.reticle.visible && this.engine.status === 'playing';
    root.classList.toggle('at-reticle', active);
  }

  private applyMode(mode: ModeId): void {
    if (this.destroyed || this.paused) return;
    if (!this.engine.setMode(mode)) return;
    store.set(SETTINGS_KEY, { mode: this.engine.mode, size: this.engine.size });
    this.clearEffects();
    sound.play('select');
    this.syncUi(true);
    this.render();
  }

  private applySize(size: TargetSizeId): void {
    if (this.destroyed || this.paused) return;
    if (!this.engine.setSize(size)) return;
    store.set(SETTINGS_KEY, { mode: this.engine.mode, size: this.engine.size });
    this.clearEffects();
    sound.play('click');
    this.syncUi(true);
    this.render();
  }

  private startRun(): void {
    if (this.destroyed || this.paused) return;
    if (!this.engine.restart()) return;
    this.clearEffects();
    sound.play('select');
    this.syncUi(true);
    this.render();
  }

  private clearEffects(): void {
    this.particles = [];
    this.floaters = [];
    this.shakeMs = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.goBannerMs = 0;
  }

  private updateEffects(dtMs: number): void {
    this.shakeMs = Math.max(0, this.shakeMs - dtMs);
    if (this.shakeMs > 0 && !this.reducedMotion) {
      const amplitude = 4.5 * (this.shakeMs / SHAKE_MS);
      this.shakeX = (Math.random() * 2 - 1) * amplitude;
      this.shakeY = (Math.random() * 2 - 1) * amplitude;
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }
    this.goBannerMs = Math.max(0, this.goBannerMs - dtMs);

    if (this.particles.length > 0) {
      const dt = dtMs / 1000;
      const drag = Math.exp(-dtMs / 520);
      const next: Particle[] = [];
      for (const particle of this.particles) {
        particle.life -= dtMs;
        if (particle.life <= 0) continue;
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.vx *= drag;
        particle.vy = particle.vy * drag + particle.gravity * dt;
        particle.rot += particle.vrot * dt;
        particle.size += particle.grow * dt;
        next.push(particle);
      }
      this.particles = next;
    }

    if (this.floaters.length > 0) {
      const dt = dtMs / 1000;
      const next: Floater[] = [];
      for (const floater of this.floaters) {
        floater.life -= dtMs;
        if (floater.life <= 0) continue;
        floater.y += floater.vy * dt;
        floater.vy *= Math.exp(-dtMs / 900);
        next.push(floater);
      }
      this.floaters = next;
    }
  }

  private addParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    lifeMs: number,
    size: number,
    color: string,
    shape: Particle['shape'],
    gravity: number,
    vrot = 0,
    grow = 0,
  ): void {
    if (this.reducedMotion) return;
    this.particles.push({
      x,
      y,
      vx,
      vy,
      life: lifeMs,
      maxLife: lifeMs,
      size,
      color,
      shape,
      gravity,
      rot: Math.random() * Math.PI * 2,
      vrot,
      grow,
    });
    if (this.particles.length > PARTICLE_CAP) {
      this.particles.splice(0, this.particles.length - PARTICLE_CAP);
    }
  }

  private addShockRing(
    x: number,
    y: number,
    startRadius: number,
    color: string,
    lifeMs: number,
    grow = 130,
  ): void {
    this.addParticle(x, y, 0, 0, lifeMs, startRadius, color, 'ring', 0, 0, grow);
  }

  private addFloater(
    x: number,
    y: number,
    text: string,
    color: string,
    size: number,
    lifeMs: number,
  ): void {
    this.floaters.push({
      x,
      y,
      text,
      color,
      size,
      life: lifeMs,
      maxLife: lifeMs,
      vy: this.reducedMotion ? 0 : -42,
    });
    if (this.floaters.length > FLOATER_CAP) {
      this.floaters.splice(0, this.floaters.length - FLOATER_CAP);
    }
  }

  private spawnHitBurst(x: number, y: number, radius: number, multiplier: number): void {
    if (this.reducedMotion) return;
    const colors = [PALETTE.hot, PALETTE.gold, '#fff3d6', PALETTE.hotSoft, PALETTE.cyan];
    const count = 10 + Math.min(8, multiplier * 2);
    for (let index = 0; index < count; index += 1) {
      const angle = (Math.PI * 2 * index) / count + Math.random() * 0.5;
      const speed = 70 + Math.random() * (110 + radius * 2);
      this.addParticle(
        x,
        y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed - 20,
        300 + Math.random() * 220,
        1.8 + Math.random() * 2.2,
        colors[index % colors.length]!,
        index % 3 === 0 ? 'dot' : 'spark',
        220,
        (Math.random() - 0.5) * 10,
      );
    }
    this.addShockRing(x, y, Math.max(10, radius * 0.9), PALETTE.hot, 340, 150);
  }

  private spawnWrongBurst(x: number, y: number, radius: number): void {
    if (this.reducedMotion) return;
    this.addParticle(x, y, 0, 0, 320, Math.max(11, radius * 0.55), PALETTE.danger, 'cross', 0);
    const colors = [PALETTE.danger, PALETTE.hotSoft, '#ffffff'];
    for (let index = 0; index < 8; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 50 + Math.random() * 80;
      this.addParticle(
        x,
        y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        240 + Math.random() * 160,
        1.6 + Math.random() * 1.6,
        colors[index % colors.length]!,
        'dot',
        160,
      );
    }
    this.addShockRing(x, y, Math.max(9, radius * 0.8), PALETTE.danger, 300, 90);
  }

  private handleFire(outcome: FireOutcome, pointX: number, pointY: number): void {
    switch (outcome.kind) {
      case 'hit': {
        const target = outcome.target;
        sound.play('hit');
        if (outcome.multiplierUp) sound.play('powerup');
        this.spawnHitBurst(target.x, target.y, target.radius, outcome.multiplier);
        const size = outcome.multiplier >= 3 ? 28 : outcome.multiplier === 2 ? 25 : 22;
        this.addFloater(
          target.x,
          target.y - Math.min(18, target.radius * 0.4),
          `+${outcome.points}`,
          PALETTE.gold,
          size,
          640,
        );
        if (outcome.multiplierUp) {
          this.addFloater(
            target.x,
            target.y - target.radius - 22,
            `连击 ×${outcome.multiplier}`,
            PALETTE.cyanBright,
            16,
            940,
          );
        }
        break;
      }
      case 'wrong': {
        sound.play('error');
        this.shakeMs = this.reducedMotion ? 0 : SHAKE_MS;
        this.spawnWrongBurst(outcome.target.x, outcome.target.y, outcome.target.radius);
        const label = outcome.penalty > 0 ? `打错 -${outcome.penalty}` : '打错';
        this.addFloater(outcome.target.x, outcome.target.y - 14, label, PALETTE.danger, 19, 760);
        break;
      }
      case 'miss': {
        sound.play('shoot');
        this.addShockRing(pointX, pointY, 6, PALETTE.coral, 280, 70);
        this.addFloater(pointX, pointY - 16, '脱靶', PALETTE.coral, 16, 560);
        break;
      }
      case 'noop':
      default:
        break;
    }
  }

  private toFieldPoint(clientX: number, clientY: number): { x: number; y: number } {
    const canvas = this.canvas;
    if (!canvas) return { x: 0, y: 0 };
    return mapPointerToField(canvas.getBoundingClientRect(), clientX, clientY, this.engine.field);
  }

  private updateReticle(clientX: number, clientY: number): void {
    const point = this.toFieldPoint(clientX, clientY);
    this.reticle = { x: point.x, y: point.y, visible: true };
    this.syncReticleClass();
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    const point = this.toFieldPoint(event.clientX, event.clientY);
    if (event.pointerType === 'mouse' || event.pointerType === 'pen') {
      this.reticle = { x: point.x, y: point.y, visible: true };
      this.syncReticleClass();
    }
    if (this.engine.status !== 'playing') return;
    const outcome = this.engine.fire(point.x, point.y);
    this.handleFire(outcome, point.x, point.y);
    this.syncUi();
  };

  private onPointerMove = (event: PointerEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
    this.updateReticle(event.clientX, event.clientY);
  };

  private onPointerLeave = (): void => {
    if (this.destroyed) return;
    this.reticle = { ...this.reticle, visible: false };
    this.syncReticleClass();
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  /**
   * Pointer clicks on the host page's toolbar buttons leave focus on them, which would make
   * the next Enter / Space re-trigger that button. Blur buttons outside the game after a
   * pointer click; keyboard focus is left untouched.
   */
  private onWindowPointerUp = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (!target || typeof target.closest !== 'function') return;
    const button = target.closest('button, a');
    if (!(button instanceof HTMLElement)) return;
    if (this.root && this.root.contains(button)) return;
    button.blur();
  };

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.destroyed) return;
    if (this.reducedMotion) {
      this.particles = [];
      for (const floater of this.floaters) floater.vy = 0;
      this.shakeMs = 0;
      this.shakeX = 0;
      this.shakeY = 0;
    }
    if (!this.paused) this.render();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }
    const key = event.key;
    const lower = key.toLowerCase();
    const onButton = !!target && (target.tagName === 'BUTTON' || target.tagName === 'A');
    if (onButton && (key === 'Enter' || key === ' ' || key === 'Spacebar')) return;

    if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
      event.preventDefault();
      if (event.repeat) return;
      const status = this.engine.status;
      if (status === 'idle' || status === 'finished') this.startRun();
      return;
    }
    if (lower === 'r') {
      event.preventDefault();
      if (event.repeat) return;
      this.startRun();
      return;
    }
    if (key === '1' || key === '2' || key === '3') {
      event.preventDefault();
      if (event.repeat) return;
      const mode = MODE_ORDER[Number(key) - 1];
      if (mode) this.applyMode(mode);
      return;
    }
    if (lower === 't') {
      event.preventDefault();
      if (event.repeat) return;
      const index = TARGET_SIZE_ORDER.indexOf(this.engine.size);
      const next = TARGET_SIZE_ORDER[(index + 1) % TARGET_SIZE_ORDER.length];
      if (next) this.applySize(next);
    }
  };

  private computeSize(): void {
    const root = this.root;
    const canvas = this.canvas;
    if (!root || !canvas) return;
    const width = Math.max(1, Math.floor(root.clientWidth));
    const height = Math.max(1, Math.floor(root.clientHeight));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(width * this.dpr));
    canvas.height = Math.max(1, Math.round(height * this.dpr));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    this.engine.resize(width, height);
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const visual: VisualState = {
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      particles: this.particles,
      floaters: this.floaters,
      reticle: this.reticle,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      goBannerMs: this.goBannerMs,
    };
    drawScene(ctx, this.engine, visual);
  }
}
