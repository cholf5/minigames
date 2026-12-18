import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import {
  BeatEngine,
  COMBO_BONUS_PER_TIER,
  COMBO_BONUS_STEP,
  DIFFICULTY_LABELS,
  EMPTY_TRACK_RECORD,
  GOOD_WINDOW_MS,
  LANE_COUNT,
  OFFSET_LIMIT_MS,
  OFFSET_STEP_MS,
  PERFECT_WINDOW_MS,
  RECORDS_KEY,
  SETTINGS_KEY,
  SPEED_OPTIONS,
  TRACK_SPECS,
  isTrackId,
  mergeRunRecord,
  sanitizeRecordBook,
  sanitizeSettings,
  type BeatEvent,
  type BeatSettings,
  type Judgment,
  type RecordBook,
  type RecordUpdate,
  type RunResult,
  type SpeedOption,
  type TapResult,
  type TrackSpec,
} from './engine';
import {
  GO_BANNER_MS,
  HIT_FLASH_MS,
  LANE_ARROWS,
  LANE_KEYS,
  computeFieldLayout,
  drawStage,
  getStagePalette,
  hitTestLane,
  judgmentColor,
  judgmentLabel,
  laneCenterX,
  mapPointerToCanvas,
  mixHex,
  type Floater,
  type Particle,
  type StageTheme,
  type VisualState,
} from './renderer';
import './styles.css';

const store = storage.game('beat-tap');

const MAX_FRAME_MS = 50;
const PARTICLE_CAP = 180;
const FLOATER_CAP = 24;

const GEAR_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

interface StartCardRefs {
  button: HTMLButtonElement;
  best: HTMLElement;
}

interface UiRefs {
  canvas: HTMLCanvasElement;
  stage: HTMLElement;
  statusEl: HTMLElement;
  hudBadge: HTMLElement;
  hudTitle: HTMLElement;
  hudScore: HTMLElement;
  hudCombo: HTMLElement;
  hudComboCell: HTMLElement;
  hudAccuracy: HTMLElement;
  progressFill: HTMLElement;
  progressText: HTMLElement;
  startOverlay: HTMLElement;
  startTrackTitle: HTMLElement;
  startTrackMeta: HTMLElement;
  startTrackSub: HTMLElement;
  startBest: HTMLElement;
  startSettings: HTMLElement;
  startButton: HTMLButtonElement;
  startCards: Map<string, StartCardRefs>;
  trackChips: Map<string, HTMLButtonElement>;
  resultOverlay: HTMLElement;
  resultKicker: HTMLElement;
  recordBadge: HTMLElement;
  resultGrade: HTMLElement;
  fullComboBadge: HTMLElement;
  resultScore: HTMLElement;
  resultAccuracy: HTMLElement;
  resultPerfect: HTMLElement;
  resultGood: HTMLElement;
  resultMiss: HTMLElement;
  resultCombo: HTMLElement;
  resultTotal: HTMLElement;
  resultBest: HTMLElement;
  resultBestLine: HTMLElement;
  againButton: HTMLButtonElement;
  changeTrackButton: HTMLButtonElement;
  pauseOverlay: HTMLElement;
  pauseTrack: HTMLElement;
  resumeButton: HTMLButtonElement;
  pauseRestartButton: HTMLButtonElement;
  settingsOverlay: HTMLElement;
  settingsOffsetValue: HTMLElement;
  settingsOffsetMinus: HTMLButtonElement;
  settingsOffsetPlus: HTMLButtonElement;
  settingsOffsetReset: HTMLButtonElement;
  settingsClose: HTMLButtonElement;
  speedButtons: Map<SpeedOption, HTMLButtonElement>;
  settingsButton: HTMLButtonElement;
  restartButton: HTMLButtonElement;
}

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

function blurIfPointerClick(event: MouseEvent): void {
  if (event.detail <= 0) return;
  const current = event.currentTarget;
  if (current instanceof HTMLElement) current.blur();
}

function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function formatOffset(ms: number): string {
  return `${ms > 0 ? '+' : ''}${ms} ms`;
}

function speedLabel(speed: SpeedOption): string {
  switch (speed) {
    case 0.8:
      return '慢';
    case 1:
      return '标准';
    case 1.25:
      return '快';
    case 1.5:
      return '极速';
  }
}

function laneForKey(key: string): number | null {
  switch (key) {
    case 'd':
    case 'D':
    case 'ArrowLeft':
    case '1':
      return 0;
    case 'f':
    case 'F':
    case 'ArrowDown':
    case '2':
      return 1;
    case 'j':
    case 'J':
    case 'ArrowUp':
    case '3':
      return 2;
    case 'k':
    case 'K':
    case 'ArrowRight':
    case '4':
      return 3;
    default:
      return null;
  }
}

function laneForCode(code: string): number | null {
  switch (code) {
    case 'KeyD':
    case 'Numpad1':
      return 0;
    case 'KeyF':
    case 'Numpad2':
      return 1;
    case 'KeyJ':
    case 'Numpad3':
      return 2;
    case 'KeyK':
    case 'Numpad4':
      return 3;
    default:
      return null;
  }
}

/** Resolves a keyboard event to a lane and a stable press id (for keyup matching). */
function resolveLaneKey(event: KeyboardEvent): { lane: number; id: string } | null {
  const key = event.key;
  const direct = laneForKey(key);
  if (direct !== null) {
    return { lane: direct, id: key.length === 1 ? key.toLowerCase() : key };
  }
  const byCode = laneForCode(event.code);
  if (byCode !== null) return { lane: byCode, id: event.code };
  return null;
}

/** Canvas 2D four-lane falling-note rhythm game. */
export class BeatTapGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private ui: UiRefs | null = null;
  private cleanups: Array<() => void> = [];

  private engine = new BeatEngine();
  private book: RecordBook = sanitizeRecordBook(null);
  private settings: BeatSettings = sanitizeSettings(null);
  private theme: StageTheme = 'dark';

  private resizeObserver: ResizeObserver | null = null;
  private motionQuery: MediaQueryList | null = null;
  private themeObserver: MutationObserver | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private destroyed = false;
  private platformPaused = false;
  private internalPaused = false;
  private resumeAfterPlatform = false;
  private settingsOpen = false;
  private reducedMotion = false;

  private viewWidth = 0;
  private viewHeight = 0;
  private dpr = 1;

  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private hitFlashMs = [0, 0, 0, 0];
  private goBannerMs = 0;
  private visualTimeMs = 0;
  private readonly keyLanes = new Map<string, number>();
  private readonly pointerLanes = new Map<number, number>();

  private lastStatusKey = '';
  private lastScore = -1;
  private lastCombo = -1;
  private lastAccuracyText = '';
  private lastProgress = -1;
  private lastTimeText = '';

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.platformPaused = false;
    this.internalPaused = false;
    this.resumeAfterPlatform = false;
    this.settingsOpen = false;
    this.lastStatusKey = '';
    this.lastScore = -1;
    this.lastCombo = -1;
    this.lastAccuracyText = '';
    this.lastProgress = -1;
    this.lastTimeText = '';
    this.visualTimeMs = 0;
    this.goBannerMs = 0;
    this.clearEffects();
    this.keyLanes.clear();
    this.pointerLanes.clear();

    this.settings = sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
    this.book = sanitizeRecordBook(store.get<unknown>(RECORDS_KEY, null));
    this.engine = new BeatEngine({
      trackId: this.settings.trackId,
      speed: this.settings.speed,
      offsetMs: this.settings.offsetMs,
    });
    this.theme = this.readTheme();

    const root = document.createElement('div');
    root.className = 'bt-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '节奏踏步');
    root.dataset.status = 'idle';
    root.dataset.track = this.engine.track.id;
    root.dataset.difficulty = this.engine.track.difficulty;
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

    this.motionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    this.reducedMotion = this.motionQuery?.matches ?? false;
    this.motionQuery?.addEventListener('change', this.onMotionPreferenceChange);

    if (typeof MutationObserver !== 'undefined') {
      this.themeObserver = new MutationObserver(this.onThemeMutation);
      this.themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      });
    }

    this.listen<Window, KeyboardEvent>(window, 'keydown', this.onKeyDown, { passive: false });
    this.listen<Window, KeyboardEvent>(window, 'keyup', this.onKeyUp);
    this.listen<Window, Event>(window, 'blur', this.onWindowBlur);
    this.listen<Window, PointerEvent>(window, 'pointerup', this.onWindowPointerUp, true);
    this.listen<Window, PointerEvent>(window, 'pointercancel', this.onWindowPointerUp, true);
    this.listen<HTMLCanvasElement, PointerEvent>(refs.canvas, 'pointerdown', this.onPointerDown);
    this.listen<HTMLDivElement, Event>(root, 'contextmenu', this.onContextMenu);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed) return;
        this.computeSize();
        if (!this.platformPaused && !this.internalPaused) this.render();
      });
      this.resizeObserver.observe(refs.stage);
    }

    this.computeSize();
    this.syncUi(true);
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.destroyed || this.platformPaused) return;
    this.platformPaused = true;
    this.resumeAfterPlatform = this.engine.pause();
    this.stopLoop();
    this.syncUi();
  }

  resume(): void {
    if (this.destroyed || !this.platformPaused) return;
    this.platformPaused = false;
    if (this.resumeAfterPlatform) {
      this.resumeAfterPlatform = false;
      if (this.engine.resume()) {
        this.internalPaused = false;
        this.syncUi();
        this.startLoop();
        return;
      }
    }
    this.resumeAfterPlatform = false;
    this.syncUi();
    if (!this.internalPaused) this.startLoop();
  }

  unmount(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.platformPaused = true;
    this.stopLoop();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.motionQuery?.removeEventListener('change', this.onMotionPreferenceChange);
    this.motionQuery = null;
    this.themeObserver?.disconnect();
    this.themeObserver = null;
    this.runCleanups();
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.ui = null;
    this.particles = [];
    this.floaters = [];
    this.keyLanes.clear();
    this.pointerLanes.clear();
  }

  // -------------------------------------------------------------------------
  // Setup
  // -------------------------------------------------------------------------

  private listen<T extends EventTarget, E extends Event>(
    target: T,
    type: string,
    listener: (event: E) => void,
    options?: boolean | AddEventListenerOptions,
  ): void {
    const wrapped: EventListener = (event) => listener(event as E);
    target.addEventListener(type, wrapped, options);
    this.cleanups.push(() => target.removeEventListener(type, wrapped, options));
  }

  private runCleanups(): void {
    for (const cleanup of this.cleanups) {
      try {
        cleanup();
      } catch {
        // The node is being detached; ignore listener cleanup failures.
      }
    }
    this.cleanups = [];
  }

  private readTheme(): StageTheme {
    return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  }

  private buildInterface(root: HTMLDivElement): UiRefs {
    // ---------- HUD ----------
    const hud = make('header', 'bt-hud');
    const hudRow = make('div', 'bt-hud-row');
    const trackId = make('div', 'bt-track-id');
    const hudBadge = make('span', 'bt-badge', '轻微');
    hudBadge.dataset.bt = 'difficulty';
    const hudTitle = make('strong', 'bt-track-title', '星尘漫步');
    hudTitle.dataset.bt = 'track-title';
    trackId.append(hudBadge, hudTitle);

    const stats = make('div', 'bt-stats');
    const scoreCell = make('div', 'bt-stat bt-stat-score');
    const hudScore = make('strong', '', '0');
    hudScore.dataset.bt = 'score';
    scoreCell.append(make('span', 'bt-stat-label', '得分'), hudScore);

    const comboCell = make('div', 'bt-stat bt-stat-combo');
    const hudCombo = make('strong', '', '0');
    hudCombo.dataset.bt = 'combo';
    comboCell.append(make('span', 'bt-stat-label', '连击'), hudCombo);

    const accCell = make('div', 'bt-stat bt-stat-acc');
    const hudAccuracy = make('strong', '', '100.0%');
    hudAccuracy.dataset.bt = 'accuracy';
    accCell.append(make('span', 'bt-stat-label', '准确率'), hudAccuracy);

    stats.append(scoreCell, comboCell, accCell);
    hudRow.append(trackId, stats);

    const progressRow = make('div', 'bt-progress-row');
    const progressTrack = make('div', 'bt-progress');
    const progressFill = make('div', 'bt-progress-fill');
    progressTrack.appendChild(progressFill);
    const progressText = make('span', 'bt-time', '0:00 / 0:00');
    progressText.dataset.bt = 'time';
    progressRow.append(progressTrack, progressText);
    hud.append(hudRow, progressRow);
    root.appendChild(hud);

    // ---------- Stage ----------
    const stage = make('div', 'bt-stage');
    const canvas = make('canvas', 'bt-canvas');
    canvas.setAttribute('aria-label', '节奏踏步四轨音轨');
    stage.appendChild(canvas);
    root.appendChild(stage);

    // ---------- Start overlay ----------
    const startOverlay = make('div', 'bt-overlay bt-start');
    const startPanel = make('div', 'bt-panel bt-start-panel');
    const startHead = make('div', 'bt-head');
    startHead.append(
      make('span', 'bt-kicker', 'BEAT TAP · 四轨节奏'),
      make('h2', 'bt-title', '节奏踏步'),
      make('p', 'bt-sub', '踩准节拍，点亮四条霓虹音轨'),
    );

    const startCards = new Map<string, StartCardRefs>();
    const startTrackList = make('div', 'bt-track-cards');
    startTrackList.setAttribute('role', 'radiogroup');
    startTrackList.setAttribute('aria-label', '选择曲目');
    for (const spec of TRACK_SPECS) {
      const card = make('button', 'bt-track-card');
      card.type = 'button';
      card.dataset.track = spec.id;
      card.setAttribute('role', 'radio');
      card.setAttribute('aria-checked', 'false');
      const cardTop = make('span', 'bt-card-top');
      cardTop.append(
        make('strong', 'bt-card-title', spec.title),
        make('span', `bt-card-diff bt-diff-${spec.difficulty}`, DIFFICULTY_LABELS[spec.difficulty]),
      );
      const cardMeta = make('span', 'bt-card-meta', `${spec.bpm} BPM`);
      const cardBest = make('span', 'bt-card-best', '未挑战');
      card.append(cardTop, cardMeta, cardBest);
      this.listen<HTMLButtonElement, MouseEvent>(card, 'click', (event) => {
        blurIfPointerClick(event);
        this.selectTrack(spec.id);
      });
      startTrackList.appendChild(card);
      startCards.set(spec.id, { button: card, best: cardBest });
    }

    const detail = make('div', 'bt-track-detail');
    const detailHead = make('div', 'bt-detail-head');
    const startTrackTitle = make('strong', 'bt-detail-title', '');
    startTrackTitle.dataset.bt = 'start-track-title';
    const startTrackMeta = make('span', 'bt-detail-meta', '');
    startTrackMeta.dataset.bt = 'start-track-meta';
    detailHead.append(startTrackTitle, startTrackMeta);
    const startTrackSub = make('p', 'bt-detail-sub', '');
    const bestRow = make('div', 'bt-best-row');
    const startBest = make('span', 'bt-best-text', '');
    startBest.dataset.bt = 'start-best';
    bestRow.appendChild(startBest);
    const startSettings = make('span', 'bt-settings-summary', '');
    startSettings.dataset.bt = 'settings-summary';
    detail.append(detailHead, startTrackSub, bestRow, startSettings);

    const hints = make('div', 'bt-hints');
    const hintKeys = make('span', 'bt-hint-keys');
    for (const key of LANE_KEYS) hintKeys.appendChild(make('kbd', '', key));
    hintKeys.appendChild(make('span', 'bt-hint-sep', '/'));
    for (const arrow of LANE_ARROWS) hintKeys.appendChild(make('kbd', '', arrow));
    hints.append(
      hintKeys,
      make(
        'span',
        'bt-hint-text',
        `Perfect ±${PERFECT_WINDOW_MS}ms · Good ±${GOOD_WINDOW_MS}ms · 每 ${COMBO_BONUS_STEP} 连击 +${COMBO_BONUS_PER_TIER} 分`,
      ),
    );

    const startButton = make('button', 'bt-primary');
    startButton.type = 'button';
    startButton.dataset.action = 'start';
    startButton.append(make('span', '', '开始踏步'), make('kbd', '', 'Space'));
    this.listen<HTMLButtonElement, MouseEvent>(startButton, 'click', (event) => {
      blurIfPointerClick(event);
      this.startRun();
    });

    startPanel.append(startHead, startTrackList, detail, hints, startButton);
    startOverlay.appendChild(startPanel);
    stage.appendChild(startOverlay);

    // ---------- Result overlay ----------
    const resultOverlay = make('div', 'bt-overlay bt-result');
    resultOverlay.hidden = true;
    const resultPanel = make('div', 'bt-panel bt-result-panel');
    const resultHead = make('div', 'bt-result-head');
    const resultTop = make('div', 'bt-result-top');
    const resultKicker = make('span', 'bt-kicker', '');
    resultKicker.dataset.bt = 'result-kicker';
    const recordBadge = make('span', 'bt-record-badge', '★ 新纪录');
    recordBadge.dataset.bt = 'new-record';
    recordBadge.hidden = true;
    resultTop.append(resultKicker, recordBadge);

    const resultMain = make('div', 'bt-result-main');
    const gradeWrap = make('div', 'bt-grade-wrap');
    const resultGrade = make('strong', 'bt-grade', 'S');
    resultGrade.dataset.bt = 'grade';
    resultGrade.dataset.grade = 'S';
    const resultGradeLabel = make('span', 'bt-grade-label', '评级');
    const fullComboBadge = make('span', 'bt-fc-badge', '全连 FC');
    fullComboBadge.dataset.bt = 'full-combo';
    fullComboBadge.hidden = true;
    gradeWrap.append(resultGrade, resultGradeLabel, fullComboBadge);

    const scoreWrap = make('div', 'bt-result-score-wrap');
    const resultScoreRow = make('div', 'bt-result-score');
    const resultScore = make('strong', '', '0');
    resultScore.dataset.bt = 'result-score';
    resultScoreRow.append(resultScore, make('span', '', '分'));
    const resultAccuracy = make('span', 'bt-result-acc', '准确率 100.0%');
    resultAccuracy.dataset.bt = 'result-accuracy';
    scoreWrap.append(resultScoreRow, resultAccuracy);
    resultMain.append(gradeWrap, scoreWrap);
    resultHead.append(resultTop, resultMain);

    const resultGrid = make('div', 'bt-result-grid');
    const createStat = (label: string, valueAt: string, cellAt?: string) => {
      const cell = make('div', 'bt-stat-cell');
      if (cellAt) cell.dataset.bt = cellAt;
      const value = make('b', '', '0');
      value.dataset.bt = valueAt;
      cell.append(make('span', '', label), value);
      return value;
    };
    const resultPerfect = createStat('完美', 'result-perfect');
    const resultGood = createStat('良好', 'result-good');
    const resultMiss = createStat('失误', 'result-miss', 'result-miss-cell');
    const resultCombo = createStat('最大连击', 'result-combo');
    const resultTotal = createStat('音符总数', 'result-total');
    const resultBest = createStat('本曲最佳', 'result-best');
    resultGrid.append(
      resultPerfect.parentElement!,
      resultGood.parentElement!,
      resultMiss.parentElement!,
      resultCombo.parentElement!,
      resultTotal.parentElement!,
      resultBest.parentElement!,
    );

    const resultBestLine = make('p', 'bt-result-best-line', '');
    resultBestLine.dataset.bt = 'result-best-line';

    const resultActions = make('div', 'bt-result-actions');
    const againButton = make('button', 'bt-primary');
    againButton.type = 'button';
    againButton.dataset.action = 'again';
    againButton.append(make('span', '', '再来一局'), make('kbd', '', 'Space'));
    this.listen<HTMLButtonElement, MouseEvent>(againButton, 'click', (event) => {
      blurIfPointerClick(event);
      this.startRun();
    });
    const changeTrackButton = make('button', 'bt-secondary');
    changeTrackButton.type = 'button';
    changeTrackButton.dataset.action = 'change-track';
    changeTrackButton.textContent = '更换曲目';
    this.listen<HTMLButtonElement, MouseEvent>(changeTrackButton, 'click', (event) => {
      blurIfPointerClick(event);
      this.backToSelect();
    });
    resultActions.append(againButton, changeTrackButton);

    resultPanel.append(resultHead, resultGrid, resultBestLine, resultActions);
    resultOverlay.appendChild(resultPanel);
    stage.appendChild(resultOverlay);

    // ---------- Pause overlay ----------
    const pauseOverlay = make('div', 'bt-overlay bt-pause');
    pauseOverlay.hidden = true;
    const pausePanel = make('div', 'bt-panel bt-pause-panel');
    const pauseHead = make('div', 'bt-head');
    pauseHead.append(make('span', 'bt-kicker', 'PAUSED'), make('h3', 'bt-pause-title', '已暂停'));
    const pauseTrack = make('p', 'bt-pause-track', '');
    pauseTrack.dataset.bt = 'pause-track';
    const pauseHint = make('p', 'bt-pause-hint', '节拍已冻结，按 Esc 或点击继续');
    const pauseActions = make('div', 'bt-pause-actions');
    const resumeButton = make('button', 'bt-primary');
    resumeButton.type = 'button';
    resumeButton.dataset.action = 'resume';
    resumeButton.append(make('span', '', '继续踏步'), make('kbd', '', 'Esc'));
    this.listen<HTMLButtonElement, MouseEvent>(resumeButton, 'click', (event) => {
      blurIfPointerClick(event);
      this.resumeInternal();
    });
    const pauseRestartButton = make('button', 'bt-secondary');
    pauseRestartButton.type = 'button';
    pauseRestartButton.dataset.action = 'pause-restart';
    pauseRestartButton.append(make('span', '', '重新开始'), make('kbd', '', 'R'));
    this.listen<HTMLButtonElement, MouseEvent>(pauseRestartButton, 'click', (event) => {
      blurIfPointerClick(event);
      this.startRun();
    });
    pauseActions.append(resumeButton, pauseRestartButton);
    pausePanel.append(pauseHead, pauseTrack, pauseHint, pauseActions);
    pauseOverlay.appendChild(pausePanel);
    stage.appendChild(pauseOverlay);

    // ---------- Settings overlay ----------
    const settingsOverlay = make('div', 'bt-overlay bt-settings');
    settingsOverlay.hidden = true;
    const settingsPanel = make('div', 'bt-panel bt-settings-panel');
    const settingsHead = make('div', 'bt-settings-head');
    const settingsHeadText = make('div', 'bt-head');
    settingsHeadText.append(
      make('span', 'bt-kicker', 'CALIBRATION'),
      make('h3', 'bt-settings-title', '节奏调校'),
    );
    const settingsClose = make('button', 'bt-close-btn', '×');
    settingsClose.type = 'button';
    settingsClose.dataset.action = 'close-settings';
    settingsClose.setAttribute('aria-label', '关闭调校');
    this.listen<HTMLButtonElement, MouseEvent>(settingsClose, 'click', (event) => {
      blurIfPointerClick(event);
      this.closeSettings();
    });
    settingsHead.append(settingsHeadText, settingsClose);

    const speedSection = make('section', 'bt-setting-section');
    speedSection.appendChild(make('h4', 'bt-setting-label', '下落速度'));
    const speedRow = make('div', 'bt-option-row');
    speedRow.setAttribute('role', 'radiogroup');
    speedRow.setAttribute('aria-label', '下落速度');
    const speedButtons = new Map<SpeedOption, HTMLButtonElement>();
    for (const speed of SPEED_OPTIONS) {
      const button = make('button', 'bt-option-btn');
      button.type = 'button';
      button.dataset.speed = String(speed);
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', 'false');
      button.append(make('strong', '', `${speed}×`), make('span', '', speedLabel(speed)));
      this.listen<HTMLButtonElement, MouseEvent>(button, 'click', (event) => {
        blurIfPointerClick(event);
        this.applySpeed(speed);
      });
      speedRow.appendChild(button);
      speedButtons.set(speed, button);
    }
    speedSection.append(
      speedRow,
      make('p', 'bt-setting-note', '速度越高，音符下落越快；不影响谱面与得分。'),
    );

    const offsetSection = make('section', 'bt-setting-section');
    offsetSection.appendChild(make('h4', 'bt-setting-label', '判定偏移'));
    const offsetRow = make('div', 'bt-offset-row');
    const settingsOffsetMinus = make('button', 'bt-offset-btn', '−');
    settingsOffsetMinus.type = 'button';
    settingsOffsetMinus.dataset.action = 'offset-minus';
    settingsOffsetMinus.setAttribute('aria-label', `判定偏移减少 ${OFFSET_STEP_MS} 毫秒`);
    const settingsOffsetValue = make('output', 'bt-offset-value', '+0 ms');
    settingsOffsetValue.dataset.bt = 'offset-value';
    const settingsOffsetPlus = make('button', 'bt-offset-btn', '+');
    settingsOffsetPlus.type = 'button';
    settingsOffsetPlus.dataset.action = 'offset-plus';
    settingsOffsetPlus.setAttribute('aria-label', `判定偏移增加 ${OFFSET_STEP_MS} 毫秒`);
    const settingsOffsetReset = make('button', 'bt-offset-reset', '归零');
    settingsOffsetReset.type = 'button';
    settingsOffsetReset.dataset.action = 'offset-reset';
    offsetRow.append(
      settingsOffsetMinus,
      settingsOffsetValue,
      settingsOffsetPlus,
      settingsOffsetReset,
    );
    this.listen<HTMLButtonElement, MouseEvent>(settingsOffsetMinus, 'click', (event) => {
      blurIfPointerClick(event);
      this.applyOffset(this.settings.offsetMs - OFFSET_STEP_MS);
    });
    this.listen<HTMLButtonElement, MouseEvent>(settingsOffsetPlus, 'click', (event) => {
      blurIfPointerClick(event);
      this.applyOffset(this.settings.offsetMs + OFFSET_STEP_MS);
    });
    this.listen<HTMLButtonElement, MouseEvent>(settingsOffsetReset, 'click', (event) => {
      blurIfPointerClick(event);
      this.applyOffset(0);
    });
    offsetSection.append(
      offsetRow,
      make(
        'p',
        'bt-setting-note',
        `正值让判定更晚，负值更早（±${OFFSET_LIMIT_MS} ms，每次 ${OFFSET_STEP_MS} ms），设置会自动保存。`,
      ),
    );
    settingsPanel.append(settingsHead, speedSection, offsetSection);
    settingsOverlay.appendChild(settingsPanel);
    this.listen<HTMLDivElement, MouseEvent>(settingsOverlay, 'click', (event) => {
      if (event.target === settingsOverlay) this.closeSettings();
    });
    stage.appendChild(settingsOverlay);

    // ---------- Footer controls ----------
    const controls = make('footer', 'bt-controls');
    controls.setAttribute('role', 'toolbar');
    controls.setAttribute('aria-label', '曲目与调校');
    const chipGroup = make('div', 'bt-chip-group');
    chipGroup.setAttribute('role', 'radiogroup');
    chipGroup.setAttribute('aria-label', '曲目难度');
    const trackChips = new Map<string, HTMLButtonElement>();
    for (const spec of TRACK_SPECS) {
      const chip = make('button', 'bt-chip', DIFFICULTY_LABELS[spec.difficulty]);
      chip.type = 'button';
      chip.dataset.track = spec.id;
      chip.setAttribute('role', 'radio');
      chip.setAttribute('aria-checked', 'false');
      chip.title = `${spec.title} · ${spec.bpm} BPM`;
      chip.setAttribute(
        'aria-label',
        `${spec.title}（${DIFFICULTY_LABELS[spec.difficulty]}，${spec.bpm} BPM）`,
      );
      this.listen<HTMLButtonElement, MouseEvent>(chip, 'click', (event) => {
        blurIfPointerClick(event);
        this.selectTrack(spec.id);
      });
      chipGroup.appendChild(chip);
      trackChips.set(spec.id, chip);
    }

    const settingsButton = make('button', 'bt-icon-btn');
    settingsButton.type = 'button';
    settingsButton.dataset.action = 'settings';
    settingsButton.setAttribute('aria-label', '速度与判定调校');
    settingsButton.title = '速度与判定调校';
    settingsButton.innerHTML = GEAR_SVG;
    this.listen<HTMLButtonElement, MouseEvent>(settingsButton, 'click', (event) => {
      blurIfPointerClick(event);
      this.openSettings();
    });

    const restartButton = make('button', 'bt-icon-btn bt-restart', '↻');
    restartButton.type = 'button';
    restartButton.dataset.action = 'restart';
    restartButton.setAttribute('aria-label', '重新开始');
    restartButton.title = '重新开始 (R)';
    this.listen<HTMLButtonElement, MouseEvent>(restartButton, 'click', (event) => {
      blurIfPointerClick(event);
      this.startRun();
    });

    controls.append(chipGroup, settingsButton, restartButton);
    root.appendChild(controls);

    const statusEl = make('div', 'bt-sr');
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    root.appendChild(statusEl);

    return {
      canvas,
      stage,
      statusEl,
      hudBadge,
      hudTitle,
      hudScore,
      hudCombo,
      hudComboCell: comboCell,
      hudAccuracy,
      progressFill,
      progressText,
      startOverlay,
      startTrackTitle,
      startTrackMeta,
      startTrackSub,
      startBest,
      startSettings,
      startButton,
      startCards,
      trackChips,
      resultOverlay,
      resultKicker,
      recordBadge,
      resultGrade,
      fullComboBadge,
      resultScore,
      resultAccuracy,
      resultPerfect,
      resultGood,
      resultMiss,
      resultCombo,
      resultTotal,
      resultBest,
      resultBestLine,
      againButton,
      changeTrackButton,
      pauseOverlay,
      pauseTrack,
      resumeButton,
      pauseRestartButton,
      settingsOverlay,
      settingsOffsetValue,
      settingsOffsetMinus,
      settingsOffsetPlus,
      settingsOffsetReset,
      settingsClose,
      speedButtons,
      settingsButton,
      restartButton,
    };
  }

  // -------------------------------------------------------------------------
  // Loop & sizing
  // -------------------------------------------------------------------------

  private startLoop(): void {
    if (this.rafId !== null || this.destroyed || this.platformPaused || this.internalPaused) return;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private frame = (now: number): void => {
    this.rafId = null;
    if (this.destroyed || this.platformPaused || this.internalPaused) return;
    const dt = Math.min(Math.max(now - this.lastTime, 0), MAX_FRAME_MS);
    this.lastTime = now;
    this.tick(dt);
    this.render();
    if (!this.destroyed && !this.platformPaused && !this.internalPaused) {
      this.rafId = requestAnimationFrame(this.frame);
    }
  };

  private tick(dt: number): void {
    this.visualTimeMs += dt;
    this.updateEffects(dt);
    if (this.goBannerMs > 0) this.goBannerMs = Math.max(0, this.goBannerMs - dt);
    const events = this.engine.advance(dt);
    if (events.length > 0) this.processEvents(events);
    this.syncUi();
  }

  private computeSize(): void {
    const stage = this.ui?.stage;
    const canvas = this.canvas;
    if (!stage || !canvas) return;
    const rect = stage.getBoundingClientRect();
    const cssWidth = Math.max(1, Math.round(rect.width));
    const cssHeight = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    this.viewWidth = cssWidth;
    this.viewHeight = cssHeight;
    this.dpr = dpr;
    const pixelWidth = Math.round(cssWidth * dpr);
    const pixelHeight = Math.round(cssHeight * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx || this.destroyed) return;
    const scale = this.dpr || 1;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const visual: VisualState = {
      timeMs: this.visualTimeMs,
      reducedMotion: this.reducedMotion,
      theme: this.theme,
      particles: this.particles,
      floaters: this.floaters,
      pressedLanes: this.pressedLaneSnapshot(),
      hitFlashMs: this.hitFlashMs,
      goBannerMs: this.goBannerMs,
    };
    drawStage(ctx, this.viewWidth, this.viewHeight, this.engine, visual);
  }

  private pressedLaneSnapshot(): boolean[] {
    const lanes = [false, false, false, false];
    for (const lane of this.keyLanes.values()) lanes[lane] = true;
    for (const lane of this.pointerLanes.values()) lanes[lane] = true;
    return lanes;
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed) return;
    const resolved = resolveLaneKey(event);
    if (resolved) {
      event.preventDefault();
      if (event.repeat || this.platformPaused) return;
      this.keyLanes.set(resolved.id, resolved.lane);
      this.pressLane(resolved.lane);
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      if (event.repeat || this.platformPaused) return;
      if (this.settingsOpen) {
        this.closeSettings();
        return;
      }
      this.toggleInternalPause();
      return;
    }

    if (
      event.key === ' ' ||
      event.key === 'Spacebar' ||
      event.code === 'Space' ||
      event.key === 'Enter'
    ) {
      event.preventDefault();
      if (event.repeat || this.platformPaused || this.settingsOpen) return;
      const phase = this.engine.phase;
      if (phase === 'idle' || phase === 'finished') this.startRun();
      else if (phase === 'paused') this.resumeInternal();
      return;
    }

    if (event.key === 'r' || event.key === 'R') {
      if (event.repeat || this.platformPaused || this.settingsOpen) return;
      event.preventDefault();
      this.startRun();
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (this.destroyed) return;
    const resolved = resolveLaneKey(event);
    if (resolved) this.keyLanes.delete(resolved.id);
    else if (event.key.length === 1) this.keyLanes.delete(event.key.toLowerCase());
  };

  private onWindowBlur = (): void => {
    this.keyLanes.clear();
    this.pointerLanes.clear();
  };

  private onPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || this.platformPaused) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const canvas = this.canvas;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const point = mapPointerToCanvas(rect, event.clientX, event.clientY);
    const layout = computeFieldLayout(this.viewWidth, this.viewHeight);
    const lane = hitTestLane(layout, point.x, point.y);
    if (lane === null) return;
    event.preventDefault();
    this.pointerLanes.set(event.pointerId, lane);
    this.pressLane(lane);
  };

  private onWindowPointerUp = (event: PointerEvent): void => {
    this.pointerLanes.delete(event.pointerId);
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private onMotionPreferenceChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (this.reducedMotion) {
      this.particles = [];
      for (const floater of this.floaters) floater.rise = 0;
    }
    if (!this.platformPaused && !this.internalPaused) this.render();
  };

  private onThemeMutation = (): void => {
    const next = this.readTheme();
    if (next === this.theme) return;
    this.theme = next;
    if (!this.platformPaused && !this.internalPaused) this.render();
  };

  private pressLane(lane: number): void {
    if (this.destroyed || this.platformPaused) return;
    const result = this.engine.tap(lane);
    this.handleTapResult(result);
  }

  private handleTapResult(result: TapResult): void {
    if (result.kind === 'ignored' || result.kind === 'empty') return;
    const palette = getStagePalette(this.theme);
    if (result.kind === 'early') {
      sound.play('tick');
      this.addFloater(result.lane, '太早', palette.muted, 12, 520);
      this.syncUi();
      return;
    }
    if (result.kind === 'hit') {
      const judgment: Judgment = result.judgment;
      sound.play(judgment === 'perfect' ? 'score' : 'click');
      this.hitFlashMs[result.lane] = HIT_FLASH_MS;
      this.addFloater(
        result.lane,
        judgmentLabel(judgment),
        judgmentColor(judgment, palette),
        judgment === 'perfect' ? 17 : 15,
      );
      this.addBurst(result.lane, judgment);
      this.syncUi();
      return;
    }
    // Defensive late miss returned by tap().
    sound.play('error');
    this.addFloater(result.lane, 'MISS', palette.miss, 16);
    this.addRing(result.lane, palette.miss);
    this.syncUi();
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  private startRun(): void {
    if (this.destroyed || this.platformPaused) return;
    this.settingsOpen = false;
    this.internalPaused = false;
    this.resumeAfterPlatform = false;
    this.engine.startRun();
    this.clearEffects();
    this.goBannerMs = 0;
    this.lastTime = performance.now();
    sound.play('tick');
    if (this.ui) this.ui.statusEl.textContent = `开始 ${this.engine.track.title}`;
    this.syncUi(true);
    this.startLoop();
    this.render();
  }

  private selectTrack(trackId: string): void {
    if (this.destroyed || this.platformPaused || this.engine.isActive) return;
    if (!isTrackId(trackId)) return;
    if (!this.engine.setTrack(trackId)) return;
    this.settings = { ...this.settings, trackId };
    store.set(SETTINGS_KEY, this.settings);
    this.internalPaused = false;
    this.clearEffects();
    this.goBannerMs = 0;
    sound.play('select');
    this.syncUi(true);
    this.startLoop();
    this.render();
  }

  private backToSelect(): void {
    if (this.destroyed || this.platformPaused) return;
    if (this.engine.phase !== 'finished') return;
    this.engine.resetToIdle();
    this.settingsOpen = false;
    this.internalPaused = false;
    this.clearEffects();
    this.goBannerMs = 0;
    sound.play('click');
    this.syncUi(true);
    this.render();
  }

  private openSettings(): void {
    if (this.destroyed || this.platformPaused || this.engine.isActive || this.settingsOpen) return;
    this.settingsOpen = true;
    sound.play('click');
    this.syncUi(true);
    this.render();
  }

  private closeSettings(): void {
    if (this.destroyed || !this.settingsOpen) return;
    this.settingsOpen = false;
    sound.play('click');
    this.syncUi(true);
    this.render();
  }

  private applySpeed(speed: SpeedOption): void {
    if (this.destroyed || this.platformPaused || this.engine.isActive) return;
    const normalized = this.engine.setSpeed(speed);
    if (normalized === this.settings.speed) return;
    this.settings = { ...this.settings, speed: normalized };
    store.set(SETTINGS_KEY, this.settings);
    sound.play('select');
    this.syncUi(true);
    this.render();
  }

  private applyOffset(next: number): void {
    if (this.destroyed || this.platformPaused) return;
    const snapped = this.engine.setOffset(next);
    if (snapped === this.settings.offsetMs) return;
    this.settings = { ...this.settings, offsetMs: snapped };
    store.set(SETTINGS_KEY, this.settings);
    sound.play('move');
    this.syncUi(true);
    this.render();
  }

  private toggleInternalPause(): void {
    const phase = this.engine.phase;
    if (phase === 'countdown' || phase === 'playing') {
      if (this.engine.pause()) {
        this.internalPaused = true;
        this.stopLoop();
        if (this.ui) this.ui.statusEl.textContent = '已暂停';
        this.syncUi(true);
        this.render();
      }
    } else if (phase === 'paused' && this.internalPaused) {
      this.resumeInternal();
    }
  }

  private resumeInternal(): void {
    if (this.destroyed || this.platformPaused || !this.internalPaused) return;
    if (this.engine.resume()) {
      this.internalPaused = false;
      sound.play('select');
      if (this.ui) this.ui.statusEl.textContent = '继续';
      this.syncUi(true);
      this.startLoop();
      this.render();
    }
  }

  private processEvents(events: BeatEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'countdown':
          sound.play('tick');
          break;
        case 'go':
          sound.play('wave');
          this.goBannerMs = GO_BANNER_MS;
          if (this.ui) this.ui.statusEl.textContent = '出发';
          break;
        case 'miss':
          this.onAutoMiss(event.note.lane);
          break;
        case 'finish':
          this.handleFinish(event.result);
          break;
        default:
          break;
      }
    }
  }

  private onAutoMiss(lane: number): void {
    const palette = getStagePalette(this.theme);
    sound.play('error');
    this.addFloater(lane, 'MISS', palette.miss, 16);
    this.addRing(lane, palette.miss);
    this.syncUi();
  }

  private handleFinish(result: RunResult): void {
    const outcome: RecordUpdate = mergeRunRecord(this.book, result);
    this.book = outcome.book;
    store.set(RECORDS_KEY, this.book);
    this.internalPaused = false;
    this.fillResult(result, outcome);
    sound.play(outcome.newBestScore ? 'powerup' : 'win');
    if (this.ui) {
      this.ui.statusEl.textContent = `曲目结束，评级 ${result.grade}，得分 ${result.score}`;
    }
    this.syncUi(true);
  }

  private fillResult(result: RunResult, outcome: RecordUpdate): void {
    const refs = this.ui;
    if (!refs) return;
    const spec = this.engine.track;
    refs.resultKicker.textContent = `${DIFFICULTY_LABELS[spec.difficulty]} · ${spec.title}`;
    refs.resultGrade.textContent = result.grade;
    refs.resultGrade.dataset.grade = result.grade;
    refs.resultGrade.classList.remove('is-pop');
    // Restart the reveal animation on every new result.
    void refs.resultGrade.offsetWidth;
    refs.resultGrade.classList.add('is-pop');
    refs.fullComboBadge.hidden = !result.fullCombo;
    refs.recordBadge.hidden = !outcome.newBestScore;
    refs.resultScore.textContent = String(result.score);
    refs.resultAccuracy.textContent = `准确率 ${result.accuracy.toFixed(1)}%`;
    refs.resultPerfect.textContent = String(result.perfect);
    refs.resultGood.textContent = String(result.good);
    refs.resultMiss.textContent = String(result.miss);
    refs.resultCombo.textContent = String(result.maxCombo);
    refs.resultTotal.textContent = String(result.totalNotes);
    refs.resultBest.textContent = String(outcome.record.bestScore);
    refs.resultBestLine.textContent = `本曲最佳 ${outcome.record.bestScore} 分 · 评级 ${outcome.record.bestGrade ?? '—'} · 最高连击 ${outcome.record.maxCombo} · 已游玩 ${outcome.record.plays} 次`;
  }

  // -------------------------------------------------------------------------
  // Effects
  // -------------------------------------------------------------------------

  private clearEffects(): void {
    this.particles = [];
    this.floaters = [];
    this.hitFlashMs = [0, 0, 0, 0];
  }

  private updateEffects(dt: number): void {
    if (this.particles.length > 0) {
      const seconds = dt / 1000;
      for (const particle of this.particles) {
        particle.life -= dt;
        particle.x += particle.vx * seconds;
        particle.y += particle.vy * seconds;
        particle.vy += particle.gravity * seconds;
      }
      this.particles = this.particles.filter((particle) => particle.life > 0);
    }
    if (this.floaters.length > 0) {
      const seconds = dt / 1000;
      for (const floater of this.floaters) {
        floater.life -= dt;
        floater.y -= floater.rise * seconds;
      }
      this.floaters = this.floaters.filter((floater) => floater.life > 0);
    }
    for (let lane = 0; lane < LANE_COUNT; lane += 1) {
      if (this.hitFlashMs[lane]! > 0) {
        this.hitFlashMs[lane] = Math.max(0, this.hitFlashMs[lane]! - dt);
      }
    }
  }

  private layoutSnapshot() {
    return computeFieldLayout(this.viewWidth, this.viewHeight);
  }

  private addFloater(lane: number, text: string, color: string, size = 16, life = 720): void {
    const layout = this.layoutSnapshot();
    const laneWidth = layout.laneWidth;
    const floater: Floater = {
      x: laneCenterX(layout, lane),
      y: layout.judgeY - Math.max(24, laneWidth * 0.32),
      text,
      color,
      size: Math.min(size, Math.max(12, laneWidth * 0.24)),
      life,
      maxLife: life,
      rise: this.reducedMotion ? 0 : 38,
    };
    this.floaters.push(floater);
    if (this.floaters.length > FLOATER_CAP) {
      this.floaters.splice(0, this.floaters.length - FLOATER_CAP);
    }
  }

  private addRing(lane: number, color: string): void {
    if (this.reducedMotion) return;
    const layout = this.layoutSnapshot();
    this.particles.push({
      x: laneCenterX(layout, lane),
      y: layout.judgeY,
      vx: 0,
      vy: 0,
      life: 300,
      maxLife: 300,
      size: Math.max(12, layout.laneWidth * 0.18),
      color,
      kind: 'ring',
      gravity: 0,
    });
    this.trimParticles();
  }

  private addBurst(lane: number, judgment: Judgment): void {
    const palette = getStagePalette(this.theme);
    const layout = this.layoutSnapshot();
    const centerX = laneCenterX(layout, lane);
    const originY = layout.judgeY;
    const laneColor = palette.laneColors[lane]!;
    const color = judgment === 'perfect' ? laneColor : mixHex(laneColor, palette.noteTint, 0.35);

    if (this.reducedMotion) return;

    this.particles.push({
      x: centerX,
      y: originY,
      vx: 0,
      vy: 0,
      life: 280,
      maxLife: 280,
      size: Math.max(12, layout.laneWidth * (judgment === 'perfect' ? 0.2 : 0.15)),
      color,
      kind: 'ring',
      gravity: 0,
    });

    const count = judgment === 'perfect' ? 13 : 8;
    for (let index = 0; index < count; index += 1) {
      const spread = (Math.random() - 0.5) * Math.PI * 1.15;
      const angle = -Math.PI / 2 + spread;
      const speed = 70 + Math.random() * (judgment === 'perfect' ? 190 : 130);
      const isSpark = index % 3 === 0;
      this.particles.push({
        x: centerX + (Math.random() - 0.5) * layout.laneWidth * 0.45,
        y: originY + (Math.random() - 0.5) * 6,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 340 + Math.random() * 260,
        maxLife: 600,
        size: isSpark ? 2.2 + Math.random() * 1.6 : 1.4 + Math.random() * 2,
        color,
        kind: isSpark ? 'spark' : 'dot',
        gravity: 430,
      });
    }
    this.trimParticles();
  }

  private trimParticles(): void {
    if (this.particles.length > PARTICLE_CAP) {
      this.particles.splice(0, this.particles.length - PARTICLE_CAP);
    }
  }

  // -------------------------------------------------------------------------
  // UI sync
  // -------------------------------------------------------------------------

  private updateSelectionUi(): void {
    const refs = this.ui;
    if (!refs) return;
    const trackId = this.engine.track.id;
    for (const [id, chip] of refs.trackChips) {
      const selected = id === trackId;
      chip.setAttribute('aria-checked', selected ? 'true' : 'false');
      chip.classList.toggle('is-selected', selected);
    }
    for (const [id, card] of refs.startCards) {
      const selected = id === trackId;
      card.button.setAttribute('aria-checked', selected ? 'true' : 'false');
      card.button.classList.toggle('is-selected', selected);
      const record = this.book[id] ?? EMPTY_TRACK_RECORD;
      card.best.textContent =
        record.plays > 0 ? `${record.bestGrade ?? '—'} 级 · ${record.bestScore} 分` : '未挑战';
    }
    for (const [speed, button] of refs.speedButtons) {
      button.setAttribute('aria-checked', speed === this.settings.speed ? 'true' : 'false');
    }
    refs.settingsOffsetValue.textContent = formatOffset(this.settings.offsetMs);
    refs.settingsOffsetMinus.disabled = this.settings.offsetMs <= -OFFSET_LIMIT_MS;
    refs.settingsOffsetPlus.disabled = this.settings.offsetMs >= OFFSET_LIMIT_MS;
  }

  private updateStartPanel(): void {
    const refs = this.ui;
    if (!refs) return;
    const spec: TrackSpec = this.engine.track;
    const chart = this.engine.chart;
    const record = this.book[spec.id] ?? EMPTY_TRACK_RECORD;
    refs.startTrackTitle.textContent = spec.title;
    refs.startTrackMeta.textContent = `${DIFFICULTY_LABELS[spec.difficulty]} · ${spec.bpm} BPM · ${Math.round(chart.durationMs / 1000)} 秒 · ${chart.notes.length} 音符`;
    refs.startTrackSub.textContent = spec.subtitle;
    refs.startBest.textContent =
      record.plays > 0
        ? `最佳 ${record.bestScore} 分 · ${record.bestGrade ?? '—'} 级 · 准确率 ${record.bestAccuracy.toFixed(1)}% · 最高连击 ${record.maxCombo}`
        : '尚未挑战 · 完成一曲留下你的最佳纪录';
    refs.startSettings.textContent = `速度 ${this.settings.speed}× · 判定偏移 ${formatOffset(this.settings.offsetMs)}`;
  }

  private syncUi(force = false): void {
    const root = this.root;
    const refs = this.ui;
    if (!root || !refs || this.destroyed) return;
    const engine = this.engine;
    const phase = engine.phase;

    const statusKey = `${engine.track.id}|${phase}|${this.internalPaused ? 1 : 0}|${this.settingsOpen ? 1 : 0}|${this.settings.speed}|${this.settings.offsetMs}`;
    if (force || statusKey !== this.lastStatusKey) {
      this.lastStatusKey = statusKey;
      root.dataset.status = phase;
      root.dataset.track = engine.track.id;
      root.dataset.difficulty = engine.track.difficulty;
      root.dataset.internalPaused = this.internalPaused ? 'true' : 'false';
      root.dataset.settingsOpen = this.settingsOpen ? 'true' : 'false';

      refs.startOverlay.hidden = phase !== 'idle';
      refs.resultOverlay.hidden = phase !== 'finished';
      refs.pauseOverlay.hidden = !(phase === 'paused' && this.internalPaused);
      refs.settingsOverlay.hidden = !this.settingsOpen;

      const locked = engine.isActive;
      refs.settingsButton.disabled = locked;
      for (const chip of refs.trackChips.values()) chip.disabled = locked;
      for (const button of refs.speedButtons.values()) button.disabled = locked;

      const difficultyLabel = DIFFICULTY_LABELS[engine.track.difficulty];
      refs.hudBadge.textContent = difficultyLabel;
      refs.hudBadge.dataset.difficulty = engine.track.difficulty;
      refs.hudTitle.textContent = engine.track.title;
      refs.pauseTrack.textContent = `${engine.track.title} · ${difficultyLabel} · ${engine.track.bpm} BPM`;
      this.updateSelectionUi();
      this.updateStartPanel();
    }

    if (force || engine.score !== this.lastScore) {
      this.lastScore = engine.score;
      refs.hudScore.textContent = String(engine.score);
    }

    if (force || engine.combo !== this.lastCombo) {
      this.lastCombo = engine.combo;
      refs.hudCombo.textContent = String(engine.combo);
      refs.hudComboCell.classList.toggle('is-hot', engine.combo >= 10);
    }

    const accuracyText = `${engine.accuracy.toFixed(1)}%`;
    if (force || accuracyText !== this.lastAccuracyText) {
      this.lastAccuracyText = accuracyText;
      refs.hudAccuracy.textContent = accuracyText;
    }

    const progress = engine.progress;
    if (force || Math.abs(progress - this.lastProgress) > 0.0004) {
      this.lastProgress = progress;
      refs.progressFill.style.transform = `scaleX(${progress.toFixed(4)})`;
    }

    const displayMs =
      phase === 'idle' || phase === 'countdown'
        ? 0
        : Math.min(engine.nowMs, engine.chart.durationMs);
    const timeText = `${formatClock(displayMs)} / ${formatClock(engine.chart.durationMs)}`;
    if (force || timeText !== this.lastTimeText) {
      this.lastTimeText = timeText;
      refs.progressText.textContent = timeText;
    }
  }
}
