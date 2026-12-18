import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './LaserMirrorGame';
import {
  LEVELS,
  LEVEL_COUNT,
  TIER_LABELS,
  cellAt,
  createLevelState,
  effectiveOrientation,
  evaluateOrientations,
  formatTime,
  getElapsedMs,
  getLevel,
  getLevelIndex,
  getLevelIndexById,
  getLevelTier,
  isLevelCompleted,
  isLevelId,
  isLevelUnlocked,
  pauseClock,
  recordSolve,
  restoreSession,
  resumeClock,
  rotateMirror,
  sanitizeProgress,
  sanitizeSettings,
  selectProgressLevel,
  serializeSession,
  type GameState,
  type LaserSettings,
  type LevelDefinition,
  type LevelEvaluation,
  type LevelRecord,
  type MirrorOrientation,
  type Progress,
} from './engine';

const store = storage.game('laser-mirror');
const PROGRESS_KEY = 'progress';
const SESSION_KEY = 'session';
const SETTINGS_KEY = 'settings';
const TOAST_MS = 2200;

const CONFETTI_COLORS = [
  '#67e8f9',
  '#ff5d8f',
  '#fde047',
  '#c084fc',
  '#5eead4',
  '#fda4af',
  '#93c5fd',
];
const CONFETTI_PIECES = Array.from({ length: 26 }, (_, index) => ({
  left: (index * 37 + 5) % 100,
  delay: ((index * 7) % 11) * 0.07,
  duration: 1.35 + ((index * 5) % 6) * 0.16,
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length]!,
  rotate: (index * 53) % 360,
  round: index % 3 === 0,
}));

type ToastTone = 'info' | 'good' | 'warn';

interface ToastState {
  id: number;
  text: string;
  tone: ToastTone;
}

interface WinState {
  levelId: string;
  timeMs: number;
  steps: number;
  newBestSteps: boolean;
  newBestTime: boolean;
  unlockedLevelId: string | null;
  nextLevelId: string | null;
  firstClear: boolean;
}

interface BootState {
  state: GameState;
  progress: Progress;
  settings: LaserSettings;
}

interface BoardSize {
  width: number;
  height: number;
}

interface CursorPos {
  x: number;
  y: number;
}

function nowMs(): number {
  return Date.now();
}

function firstRotatable(level: LevelDefinition): CursorPos {
  const mirror = level.mirrors.find((item) => item.rotatable) ?? level.mirrors[0];
  if (mirror) return { x: mirror.x, y: mirror.y };
  return { x: 0, y: 0 };
}

function loadInitial(pausedAtStart: boolean): BootState {
  const now = nowMs();
  const settings = sanitizeSettings(store.get<unknown>(SETTINGS_KEY, null));
  const storedProgress = sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null));
  const restored = restoreSession(store.get<unknown>(SESSION_KEY, null), now, !pausedAtStart);
  if (restored && isLevelUnlocked(storedProgress, restored.levelId)) {
    return {
      state: restored,
      progress: selectProgressLevel(storedProgress, restored.levelId),
      settings,
    };
  }
  store.remove(SESSION_KEY);
  const levelId =
    isLevelId(storedProgress.lastLevelId) &&
    isLevelUnlocked(storedProgress, storedProgress.lastLevelId)
      ? storedProgress.lastLevelId
      : LEVELS[0].id;
  const level = getLevel(levelId) ?? LEVELS[0];
  return {
    state: createLevelState(level, now, !pausedAtStart),
    progress: selectProgressLevel(storedProgress, level.id),
    settings,
  };
}

function persistSession(target: GameState, now: number): void {
  if (target.solved) {
    store.remove(SESSION_KEY);
    return;
  }
  const serialized = serializeSession(target, now);
  if (serialized) store.set(SESSION_KEY, serialized);
  else store.remove(SESSION_KEY);
}

function describeCell(level: LevelDefinition, state: GameState, x: number, y: number): string {
  const cell = cellAt(level, x, y);
  if (!cell) return '空格';
  switch (cell.kind) {
    case 'wall':
      return '墙壁';
    case 'emitter':
      return '激光发射器';
    case 'mirror': {
      const orientation = effectiveOrientation(cell.mirror, state.orientations);
      const label = orientation === '/' ? '斜杠 /' : '反斜杠 \\';
      return cell.mirror.rotatable ? `可旋转镜，朝向 ${label}` : `固定镜，朝向 ${label}`;
    }
    case 'target': {
      const lit = evaluateOrientations(level, state.orientations).litTargets.includes(
        cell.target.id,
      );
      return lit ? '光晶，已点亮' : '光晶，尚未点亮';
    }
    case 'hazard': {
      const hit = evaluateOrientations(level, state.orientations).hitHazards.includes(
        cell.hazard.id,
      );
      return hit ? '暗晶，正在吸收光束' : '暗晶，请避开';
    }
  }
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

/* ------------------------------------------------------------------ */
/* 本地图标与小组件                                                     */
/* ------------------------------------------------------------------ */

function ChevronIcon() {
  return (
    <svg className="lm-icon lm-icon--chevron" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function ResetIcon() {
  return (
    <svg className="lm-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 12a8 8 0 1 0 2.6-5.9" />
      <path d="M4 4v4.5h4.5" />
    </svg>
  );
}

function GridIcon() {
  return (
    <svg className="lm-icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.6" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6" />
    </svg>
  );
}

function NextIcon() {
  return (
    <svg className="lm-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 12h13" />
      <path d="M12.5 6l6 6-6 6" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg className="lm-icon lm-icon--check" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 12.5l4.4 4.4L19 7" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg className="lm-icon lm-icon--lock" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="5.5" y="10.5" width="13" height="9" rx="2.4" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg className="lm-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function MirrorGraphic({ orientation, fixed }: { orientation: MirrorOrientation; fixed: boolean }) {
  return (
    <svg viewBox="0 0 100 100" className="lm-mirror-svg" aria-hidden="true">
      <circle
        cx="50"
        cy="50"
        r="41"
        className={`lm-mirror-ring${fixed ? ' lm-mirror-ring--fixed' : ''}`}
      />
      {fixed ? <circle cx="50" cy="50" r="33" className="lm-mirror-ring-inner" /> : null}
      <g
        className="lm-mirror-rotor"
        style={{ transform: orientation === '/' ? 'rotate(0deg)' : 'rotate(90deg)' }}
      >
        <line x1="22" y1="78" x2="78" y2="22" className="lm-mirror-base" />
        <line x1="29" y1="71" x2="71" y2="29" className="lm-mirror-shine" />
        <circle cx="22" cy="78" r="4.6" className="lm-mirror-cap" />
        <circle cx="78" cy="22" r="4.6" className="lm-mirror-cap" />
      </g>
    </svg>
  );
}

function WinOverlay({
  level,
  levelNumber,
  win,
  best,
  totalLevels,
  reducedMotion,
  onNext,
  onReplay,
  onOpenLevels,
}: {
  level: LevelDefinition;
  levelNumber: number;
  win: WinState;
  best: LevelRecord | undefined;
  totalLevels: number;
  reducedMotion: boolean;
  onNext: () => void;
  onReplay: () => void;
  onOpenLevels: () => void;
}) {
  const isFinal = win.nextLevelId === null;
  const recordLabel = win.firstClear
    ? '首次通关'
    : win.newBestSteps || win.newBestTime
      ? '刷新最佳纪录'
      : '再次通关';
  return (
    <div
      className="lm-win"
      data-testid="lm-win"
      role="dialog"
      aria-modal="false"
      aria-labelledby="lm-win-title"
    >
      {!reducedMotion ? (
        <div className="lm-confetti" aria-hidden="true">
          {CONFETTI_PIECES.map((piece, index) => (
            <span
              key={index}
              className={`lm-confetti-piece${piece.round ? ' is-round' : ''}`}
              style={
                {
                  left: `${piece.left}%`,
                  animationDelay: `${piece.delay}s`,
                  animationDuration: `${piece.duration}s`,
                  background: piece.color,
                  '--lm-rot': `${piece.rotate}deg`,
                } as CSSProperties
              }
            />
          ))}
        </div>
      ) : null}
      <div className="lm-win-card">
        <span className="lm-win-eyebrow">
          {isFinal ? '全部通关' : `第 ${levelNumber} 关 · ${TIER_LABELS[getLevelTier(level.id)]}`}
        </span>
        <h2 id="lm-win-title" className="lm-win-title">
          {isFinal ? '星核点亮！' : '光路贯通！'}
        </h2>
        <p className="lm-win-sub">
          {level.name} · {recordLabel}
        </p>
        <div className="lm-win-stats">
          <span>
            <small>用时</small>
            <b>{formatTime(win.timeMs)}</b>
          </span>
          <span>
            <small>步数</small>
            <b>{win.steps}</b>
          </span>
          {best ? (
            <span>
              <small>最佳</small>
              <b>
                {best.bestSteps} 步 · {formatTime(best.bestTimeMs)}
              </b>
            </span>
          ) : null}
        </div>
        {win.unlockedLevelId ? (
          <p className="lm-win-unlock" data-testid="lm-win-unlock">
            已解锁第 {getLevelIndexById(win.unlockedLevelId) + 1} 关
          </p>
        ) : isFinal ? (
          <p className="lm-win-unlock" data-testid="lm-win-unlock">
            已完成全部 {totalLevels} 关
          </p>
        ) : null}
        <div className="lm-win-actions">
          {win.nextLevelId ? (
            <button
              type="button"
              className="lm-btn lm-btn--primary"
              data-testid="lm-win-next"
              onClick={onNext}
            >
              <NextIcon />
              <span>下一关</span>
            </button>
          ) : null}
          <button
            type="button"
            className={`lm-btn${isFinal ? ' lm-btn--primary' : ''}`}
            data-testid="lm-win-replay"
            onClick={onReplay}
          >
            <ResetIcon />
            <span>重玩本关</span>
          </button>
          <button
            type="button"
            className="lm-btn lm-btn--ghost"
            data-testid="lm-win-levels"
            onClick={onOpenLevels}
            aria-haspopup="dialog"
          >
            <GridIcon />
            <span>关卡列表</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function LevelDialog({
  progress,
  currentLevelId,
  settings,
  reducedMotion,
  dialogRef,
  closeBtnRef,
  onClose,
  onPick,
  onToggleBeamFlow,
}: {
  progress: Progress;
  currentLevelId: string;
  settings: LaserSettings;
  reducedMotion: boolean;
  dialogRef: RefObject<HTMLDivElement | null>;
  closeBtnRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onPick: (levelId: string) => void;
  onToggleBeamFlow: () => void;
}) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const panel = dialogRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const initial =
      panel?.querySelector<HTMLElement>('[data-lm-dialog-initial="true"]') ?? closeBtnRef.current;
    initial?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const items = Array.from(
        root.querySelectorAll<HTMLElement>('button, [href], [tabindex]:not([tabindex="-1"])'),
      ).filter((element) => !element.hasAttribute('disabled'));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey) {
        if (active === first || !active || !root.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !active || !root.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [closeBtnRef, dialogRef]);

  return (
    <div className="lm-dialog">
      <button
        type="button"
        className="lm-dialog-backdrop"
        aria-label="关闭关卡选择"
        tabIndex={-1}
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        className="lm-dialog-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lm-dialog-title"
        data-testid="lm-dialog"
      >
        <div className="lm-dialog-head">
          <div className="lm-dialog-heading">
            <h2 id="lm-dialog-title">关卡选择</h2>
            <p>
              已完成 {progress.completed.length} / {LEVEL_COUNT} 关
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="lm-icon-btn"
            onClick={onClose}
            aria-label="关闭关卡选择"
            data-testid="lm-dialog-close"
          >
            <CloseIcon />
          </button>
        </div>
        <div className="lm-level-grid">
          {LEVELS.map((lvl, index) => {
            const unlocked = isLevelUnlocked(progress, lvl.id);
            const completed = isLevelCompleted(progress, lvl.id);
            const current = lvl.id === currentLevelId;
            const best = progress.best[lvl.id];
            return (
              <button
                key={lvl.id}
                type="button"
                className={`lm-level-tile${current ? ' is-current' : ''}${completed ? ' is-complete' : ''}${unlocked ? '' : ' is-locked'}`}
                aria-disabled={!unlocked}
                aria-current={current ? 'true' : undefined}
                data-lm-dialog-initial={current ? 'true' : undefined}
                data-testid={`lm-level-${index + 1}`}
                onClick={() => onPick(lvl.id)}
              >
                <span className="lm-tile-top">
                  <span className="lm-tile-num">{String(index + 1).padStart(2, '0')}</span>
                  <span className="lm-tile-name">{lvl.name}</span>
                  <span className="lm-tile-mark" aria-hidden="true">
                    {completed ? <CheckIcon /> : unlocked ? null : <LockIcon />}
                  </span>
                </span>
                <span className="lm-tile-sub">
                  {TIER_LABELS[getLevelTier(lvl.id)]} · 参考 {lvl.par} 步
                </span>
                <span className="lm-tile-best">
                  {completed && best
                    ? `最佳 ${best.bestSteps} 步 · ${formatTime(best.bestTimeMs)}`
                    : unlocked
                      ? current
                        ? '正在挑战'
                        : '待挑战'
                      : '未解锁'}
                </span>
              </button>
            );
          })}
        </div>
        <div className="lm-dialog-foot">
          <div className="lm-switch-row">
            <div className="lm-switch-copy">
              <span className="lm-switch-label">光束流动动画</span>
              <span className="lm-switch-note">
                {reducedMotion
                  ? '系统已开启减少动态效果，光束保持静止'
                  : '关闭后光束与庆祝动效保持静态'}
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.beamFlow}
              aria-label="光束流动动画"
              className={`lm-switch${settings.beamFlow ? ' is-on' : ''}`}
              data-testid="lm-beam-flow"
              onClick={onToggleBeamFlow}
            >
              <span className="lm-switch-knob" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function BoardCells({
  level,
  orientations,
  evaluation,
  onRotate,
}: {
  level: LevelDefinition;
  orientations: Readonly<Record<string, MirrorOrientation>>;
  evaluation: LevelEvaluation;
  onRotate: (x: number, y: number) => void;
}) {
  const index = getLevelIndex(level);
  const litSet = new Set(evaluation.litTargets);
  const hazardSet = new Set(evaluation.hitHazards);
  const total = level.cols * level.rows;
  return (
    <>
      {Array.from({ length: total }, (_, cellIndex) => {
        const y = Math.floor(cellIndex / level.cols);
        const x = cellIndex % level.cols;
        const cell = index.cells.get(cellIndex);
        const alt = (x + y) % 2 === 1 ? ' lm-cell--alt' : '';
        const key = `${x},${y}`;
        const selectCell = () => onRotate(x, y);
        if (!cell) {
          return (
            <div
              key={key}
              className={`lm-cell lm-cell--empty${alt}`}
              aria-hidden="true"
              onClick={selectCell}
            />
          );
        }
        if (cell.kind === 'wall') {
          return (
            <div
              key={key}
              className={`lm-cell lm-cell--wall${alt}`}
              aria-hidden="true"
              onClick={selectCell}
            >
              <span className="lm-wall" />
            </div>
          );
        }
        if (cell.kind === 'emitter') {
          return (
            <div
              key={key}
              className={`lm-cell lm-cell--emitter${alt}`}
              aria-hidden="true"
              onClick={selectCell}
            >
              <svg
                viewBox="0 0 100 100"
                className={`lm-emitter-svg lm-emitter--${cell.emitter.dir}`}
                aria-hidden="true"
              >
                <circle cx="50" cy="50" r="31" className="lm-emitter-ring" />
                <path
                  d="M50 15 L75 47 L60 47 L60 79 L40 79 L40 47 L25 47 Z"
                  className="lm-emitter-arrow"
                />
              </svg>
            </div>
          );
        }
        if (cell.kind === 'target') {
          const lit = litSet.has(cell.target.id);
          return (
            <div
              key={key}
              className={`lm-cell lm-cell--target${alt}${lit ? ' lm-cell--lit' : ''}`}
              aria-hidden="true"
              onClick={selectCell}
            >
              <svg viewBox="0 0 100 100" className="lm-target-svg" aria-hidden="true">
                <circle cx="50" cy="48" r="35" className="lm-target-halo" />
                <path d="M50 10 L78 40 L50 90 L22 40 Z" className="lm-target-body" />
                <path
                  d="M22 40 H78 M50 10 L36 40 L50 90 M50 10 L64 40 L50 90"
                  className="lm-target-facets"
                />
                <circle cx="50" cy="48" r="4.6" className="lm-target-spark" />
              </svg>
            </div>
          );
        }
        if (cell.kind === 'hazard') {
          const hit = hazardSet.has(cell.hazard.id);
          return (
            <div
              key={key}
              className={`lm-cell lm-cell--hazard${alt}${hit ? ' lm-cell--hazard-hit' : ''}`}
              aria-hidden="true"
              onClick={selectCell}
            >
              <svg viewBox="0 0 100 100" className="lm-hazard-svg" aria-hidden="true">
                <circle cx="50" cy="52" r="36" className="lm-hazard-halo" />
                <path d="M50 90 L18 43 L32 16 L50 29 L68 16 L82 43 Z" className="lm-hazard-body" />
                <path
                  d="M50 29 L50 90 M32 16 L43 43 L50 29 M68 16 L57 43 L50 29"
                  className="lm-hazard-facets"
                />
              </svg>
            </div>
          );
        }
        const mirror = cell.mirror;
        const orientation = effectiveOrientation(mirror, orientations);
        if (mirror.rotatable) {
          return (
            <button
              key={key}
              type="button"
              className={`lm-cell lm-cell--mirror lm-cell--rotatable${alt}`}
              data-lm-mirror="true"
              data-mirror-id={mirror.id}
              data-orientation={orientation}
              data-testid={`lm-mirror-${mirror.id}`}
              aria-label={`可旋转镜，第 ${y + 1} 行第 ${x + 1} 列，当前朝向${orientation === '/' ? '斜杠 /' : '反斜杠 \\'}，点击或按 R 旋转`}
              title={`点击旋转 · 当前 ${orientation === '/' ? '/' : '\\'}`}
              onClick={() => onRotate(x, y)}
            >
              <MirrorGraphic orientation={orientation} fixed={false} />
            </button>
          );
        }
        return (
          <button
            key={key}
            type="button"
            className={`lm-cell lm-cell--mirror lm-cell--fixed${alt}`}
            data-lm-mirror="fixed"
            data-mirror-id={mirror.id}
            data-orientation={orientation}
            data-testid={`lm-mirror-${mirror.id}`}
            aria-label={`固定镜，第 ${y + 1} 行第 ${x + 1} 列，朝向${orientation === '/' ? '斜杠 /' : '反斜杠 \\'}，不可旋转`}
            title="固定镜 · 不可旋转"
            onClick={() => onRotate(x, y)}
          >
            <MirrorGraphic orientation={orientation} fixed />
            <span className="lm-fixed-pin" aria-hidden="true" />
          </button>
        );
      })}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 主组件                                                               */
/* ------------------------------------------------------------------ */

export function LaserMirrorApp({ controller }: { controller: PauseController }) {
  const [boot] = useState(() => loadInitial(controller.isPaused()));
  const [state, setState] = useState<GameState>(boot.state);
  const [progress, setProgress] = useState<Progress>(boot.progress);
  const [settings, setSettings] = useState<LaserSettings>(boot.settings);
  const [paused, setPaused] = useState<boolean>(() => controller.isPaused());
  const [now, setNow] = useState<number>(() => nowMs());
  const [cursor, setCursor] = useState<CursorPos>(() =>
    firstRotatable(getLevel(boot.state.levelId) ?? LEVELS[0]),
  );
  const [boardSize, setBoardSize] = useState<BoardSize>({ width: 0, height: 0 });
  const [levelDialogOpen, setLevelDialogOpen] = useState(false);
  const [win, setWin] = useState<WinState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [liveMessage, setLiveMessage] = useState('');
  const reducedMotion = usePrefersReducedMotion();

  const stateRef = useRef(state);
  const progressRef = useRef(progress);
  const pausedRef = useRef(paused);
  const cursorRef = useRef(cursor);
  const dialogOpenRef = useRef(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const dialogCloseRef = useRef<HTMLButtonElement>(null);
  const toastSeq = useRef(0);
  const liveSeq = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const recordTimerRef = useRef<number | null>(null);

  const commitState = useCallback((next: GameState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const updateCursor = useCallback((next: CursorPos) => {
    cursorRef.current = next;
    setCursor(next);
  }, []);

  const showToast = useCallback((text: string, tone: ToastTone = 'info') => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastSeq.current += 1;
    const id = toastSeq.current;
    setToast({ id, text, tone });
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast((previous) => (previous && previous.id === id ? null : previous));
    }, TOAST_MS);
  }, []);

  const announce = useCallback((text: string) => {
    liveSeq.current += 1;
    setLiveMessage(`${text}（${liveSeq.current}）`);
  }, []);

  const handleReset = useCallback(() => {
    if (pausedRef.current) return;
    const stamp = nowMs();
    const current = stateRef.current;
    const currentLevel = getLevel(current.levelId) ?? LEVELS[0];
    if (dialogOpenRef.current) {
      dialogOpenRef.current = false;
      setLevelDialogOpen(false);
    }
    const fresh = createLevelState(currentLevel, stamp, true);
    updateCursor(firstRotatable(currentLevel));
    commitState(fresh);
    setNow(stamp);
    setWin(null);
    setToast(null);
    sound.play('clear');
    announce(`已重置第 ${getLevelIndexById(currentLevel.id) + 1} 关`);
  }, [announce, commitState, updateCursor]);

  const openLevelDialog = useCallback(() => {
    if (pausedRef.current || dialogOpenRef.current) return;
    const stamp = nowMs();
    dialogOpenRef.current = true;
    setLevelDialogOpen(true);
    setNow(stamp);
    const current = stateRef.current;
    if (!current.solved) {
      const pausedState = pauseClock(current, stamp);
      if (pausedState !== current) commitState(pausedState);
    }
    sound.play('select');
  }, [commitState]);

  const closeLevelDialog = useCallback(() => {
    if (!dialogOpenRef.current) return;
    dialogOpenRef.current = false;
    setLevelDialogOpen(false);
    const stamp = nowMs();
    setNow(stamp);
    const current = stateRef.current;
    if (!pausedRef.current && !current.solved) {
      const resumed = resumeClock(current, stamp);
      if (resumed !== current) commitState(resumed);
    }
    sound.play('click');
  }, [commitState]);

  const handlePickLevel = useCallback(
    (levelId: string) => {
      const target = getLevel(levelId);
      if (!target) return;
      const currentProgress = progressRef.current;
      if (!isLevelUnlocked(currentProgress, levelId)) {
        sound.play('error');
        showToast('先通关上一关，才能解锁这一关', 'warn');
        announce('关卡尚未解锁');
        return;
      }
      const currentState = stateRef.current;
      const stamp = nowMs();
      if (dialogOpenRef.current) {
        dialogOpenRef.current = false;
        setLevelDialogOpen(false);
      }
      if (levelId === currentState.levelId && !currentState.solved) {
        setNow(stamp);
        if (!pausedRef.current) {
          const resumed = resumeClock(currentState, stamp);
          if (resumed !== currentState) commitState(resumed);
        }
        sound.play('click');
        return;
      }
      const updatedProgress = selectProgressLevel(currentProgress, levelId);
      if (updatedProgress !== currentProgress) {
        progressRef.current = updatedProgress;
        setProgress(updatedProgress);
      }
      const fresh = createLevelState(target, stamp, !pausedRef.current);
      updateCursor(firstRotatable(target));
      commitState(fresh);
      setNow(stamp);
      setWin(null);
      setToast(null);
      sound.play('select');
      announce(`第 ${getLevelIndexById(levelId) + 1} 关 ${target.name}`);
    },
    [announce, commitState, showToast, updateCursor],
  );

  const handleNextLevel = useCallback(() => {
    if (pausedRef.current) return;
    const current = stateRef.current;
    const index = getLevelIndexById(current.levelId);
    const next = LEVELS[index + 1];
    if (!next) {
      sound.play('error');
      showToast('已经是最后一关啦', 'info');
      announce('已经是最后一关');
      return;
    }
    if (!isLevelUnlocked(progressRef.current, next.id)) {
      sound.play('error');
      showToast('点亮本关全部光晶后，下一关才会解锁', 'warn');
      announce('下一关尚未解锁');
      return;
    }
    handlePickLevel(next.id);
  }, [announce, handlePickLevel, showToast]);

  const handleRotateAt = useCallback(
    (x: number, y: number, fromKeyboard = false) => {
      if (pausedRef.current) return;
      const current = stateRef.current;
      const currentLevel = getLevel(current.levelId) ?? LEVELS[0];
      const cell = cellAt(currentLevel, x, y);
      updateCursor({ x, y });
      if (!cell || cell.kind !== 'mirror') {
        if (fromKeyboard) {
          sound.play('error');
          showToast('先把光标移到可旋转镜上', 'warn');
          announce('这里没有可旋转的镜子');
        }
        return;
      }
      if (!cell.mirror.rotatable) {
        sound.play('error');
        showToast('固定镜带着琥珀钉，不能旋转', 'warn');
        announce('固定镜不能旋转');
        return;
      }
      if (current.solved) return;
      const stamp = nowMs();
      const outcome = rotateMirror(currentLevel, current, cell.mirror.id, stamp);
      if (!outcome.changed) return;
      setNow(stamp);
      commitState(outcome.state);
      sound.play('flip');
      const evaluation = outcome.evaluation;
      if (outcome.solvedNow) {
        const solvedTime = outcome.state.solvedTimeMs ?? 0;
        const firstClear = !isLevelCompleted(progressRef.current, currentLevel.id);
        const result = recordSolve(
          progressRef.current,
          currentLevel.id,
          outcome.state.steps,
          solvedTime,
        );
        progressRef.current = result.progress;
        setProgress(result.progress);
        setWin({
          levelId: currentLevel.id,
          timeMs: solvedTime,
          steps: outcome.state.steps,
          newBestSteps: result.newBestSteps,
          newBestTime: result.newBestTime,
          unlockedLevelId: result.unlockedLevelId,
          nextLevelId: result.nextLevelId,
          firstClear,
        });
        setToast(null);
        sound.play('win');
        if (result.newBestSteps || result.newBestTime) {
          if (recordTimerRef.current !== null) window.clearTimeout(recordTimerRef.current);
          recordTimerRef.current = window.setTimeout(() => {
            recordTimerRef.current = null;
            sound.play('powerup');
          }, 520);
        }
        announce(
          `过关！第 ${getLevelIndexById(currentLevel.id) + 1} 关 ${currentLevel.name}，用时 ${formatTime(solvedTime)}，${outcome.state.steps} 步`,
        );
      } else if (evaluation.hitHazards.length > 0) {
        sound.play('error');
        announce(`光束被暗晶吸收，还有 ${evaluation.unlitTargets.length} 颗光晶未点亮`);
      } else if (outcome.newlyLitTargetIds.length > 0) {
        sound.play('match');
        announce(
          `点亮了 ${outcome.newlyLitTargetIds.length} 颗光晶，当前 ${evaluation.litTargets.length}/${currentLevel.targets.length}`,
        );
      } else {
        announce(`已点亮 ${evaluation.litTargets.length}/${currentLevel.targets.length} 颗光晶`);
      }
    },
    [announce, commitState, showToast, updateCursor],
  );

  const moveCursor = useCallback(
    (dx: number, dy: number) => {
      if (pausedRef.current) return;
      const current = stateRef.current;
      const currentLevel = getLevel(current.levelId) ?? LEVELS[0];
      const currentCursor = cursorRef.current;
      const nx = Math.min(currentLevel.cols - 1, Math.max(0, currentCursor.x + dx));
      const ny = Math.min(currentLevel.rows - 1, Math.max(0, currentCursor.y + dy));
      if (nx === currentCursor.x && ny === currentCursor.y) return;
      const next = { x: nx, y: ny };
      cursorRef.current = next;
      setCursor(next);
      sound.play('move');
      announce(`第 ${ny + 1} 行第 ${nx + 1} 列，${describeCell(currentLevel, current, nx, ny)}`);
    },
    [announce],
  );

  const toggleBeamFlow = useCallback(() => {
    setSettings((previous) => ({ beamFlow: !previous.beamFlow }));
    sound.play('click');
  }, []);

  const level = getLevel(state.levelId) ?? LEVELS[0];
  const levelIndex = getLevelIndexById(level.id);
  const levelNumber = levelIndex + 1;
  const tierLabel = TIER_LABELS[getLevelTier(level.id)];
  const evaluation = useMemo(
    () => evaluateOrientations(level, state.orientations),
    [level, state.orientations],
  );
  const elapsed = getElapsedMs(state, now);
  const best = progress.best[level.id];
  const nextLevel = LEVELS[levelIndex + 1] ?? null;
  const nextLevelId = nextLevel ? nextLevel.id : null;
  const canGoNext = nextLevelId !== null && isLevelUnlocked(progress, nextLevelId);
  const still = reducedMotion || !settings.beamFlow;

  // 连接工具栏暂停按钮：冻结计时与输入。
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      pausedRef.current = next;
      const stamp = nowMs();
      setNow(stamp);
      setPaused(next);
      const current = stateRef.current;
      if (next) {
        const pausedState = pauseClock(current, stamp);
        if (pausedState !== current) commitState(pausedState);
      } else if (!dialogOpenRef.current) {
        const resumed = resumeClock(current, stamp);
        if (resumed !== current) commitState(resumed);
      }
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [commitState, controller]);

  const clockRunning = !paused && !state.solved && !levelDialogOpen;

  useEffect(() => {
    if (!clockRunning) return;
    const id = window.setInterval(() => {
      const stamp = nowMs();
      setNow(stamp);
      persistSession(stateRef.current, stamp);
    }, 500);
    return () => window.clearInterval(id);
  }, [clockRunning]);

  // 对局状态变化时同步引用并持久化会话；过关即移除会话。
  useEffect(() => {
    stateRef.current = state;
    persistSession(state, nowMs());
  }, [state]);

  useEffect(() => {
    progressRef.current = progress;
    store.set(PROGRESS_KEY, progress);
  }, [progress]);

  useEffect(() => {
    store.set(SETTINGS_KEY, settings);
  }, [settings]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    cursorRef.current = cursor;
  }, [cursor]);

  // 刷新 / 切换游戏前刷新保存。
  useEffect(() => {
    const flush = () => persistSession(stateRef.current, nowMs());
    const handleVisibility = () => {
      if (document.hidden) flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', handleVisibility);
      flush();
    };
  }, []);

  // 卸载时清理所有计时器。
  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (recordTimerRef.current !== null) window.clearTimeout(recordTimerRef.current);
    },
    [],
  );

  // 测量棋盘可用区域，让矩形棋盘在任意宽高比下完整呈现且不变形。
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const measure = () => {
      const width = frame.clientWidth;
      const height = frame.clientHeight;
      if (width <= 0 || height <= 0) return;
      const ratio = level.cols / level.rows;
      const boardWidth = Math.max(1, Math.floor(Math.min(width, height * ratio)));
      const boardHeight = Math.max(1, Math.floor(boardWidth / ratio));
      setBoardSize((previous) =>
        previous.width === boardWidth && previous.height === boardHeight
          ? previous
          : { width: boardWidth, height: boardHeight },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [level.cols, level.rows]);

  // 键盘：方向键 / WASD 移动光标，R / 空格 / 回车旋转，X 重置，L 关卡，N 下一关。
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (dialogOpenRef.current || pausedRef.current) return;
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
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const key = event.key;
      switch (key) {
        case 'ArrowUp':
        case 'w':
        case 'W':
          event.preventDefault();
          moveCursor(0, -1);
          return;
        case 'ArrowDown':
        case 's':
        case 'S':
          event.preventDefault();
          moveCursor(0, 1);
          return;
        case 'ArrowLeft':
        case 'a':
        case 'A':
          event.preventDefault();
          moveCursor(-1, 0);
          return;
        case 'ArrowRight':
        case 'd':
        case 'D':
          event.preventDefault();
          moveCursor(1, 0);
          return;
        case 'r':
        case 'R':
          event.preventDefault();
          handleRotateAt(cursorRef.current.x, cursorRef.current.y, true);
          return;
        case ' ':
        case 'Enter': {
          const active = document.activeElement as HTMLElement | null;
          const onMirrorCell = active?.getAttribute('data-lm-mirror') === 'true';
          const onControl =
            active !== null &&
            active !== document.body &&
            !onMirrorCell &&
            (active.tagName === 'BUTTON' ||
              active.tagName === 'A' ||
              active.tagName === 'INPUT' ||
              active.tagName === 'TEXTAREA' ||
              active.tagName === 'SELECT' ||
              active.getAttribute('role') === 'switch');
          if (onControl) return;
          event.preventDefault();
          handleRotateAt(cursorRef.current.x, cursorRef.current.y, true);
          return;
        }
        case 'x':
        case 'X':
          event.preventDefault();
          handleReset();
          return;
        case 'l':
        case 'L':
          event.preventDefault();
          openLevelDialog();
          return;
        case 'n':
        case 'N':
          event.preventDefault();
          handleNextLevel();
          return;
        default:
          return;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleNextLevel, handleReset, handleRotateAt, moveCursor, openLevelDialog]);

  let statusText: string;
  let statusTone: 'info' | 'good' | 'danger';
  if (state.solved) {
    statusText = `全部 ${level.targets.length} 颗光晶已点亮，光路贯通！`;
    statusTone = 'good';
  } else if (evaluation.hitHazards.length > 0) {
    statusText = evaluation.allTargetsLit
      ? '光晶已全部点亮，但光束被暗晶吸收 · 请避开暗晶'
      : `光束被暗晶吸收 · 还有 ${evaluation.unlitTargets.length} 颗光晶未点亮`;
    statusTone = 'danger';
  } else if (evaluation.litTargets.length > 0) {
    statusText = `已点亮 ${evaluation.litTargets.length}/${level.targets.length} 颗光晶 · 还差 ${evaluation.unlitTargets.length} 颗`;
    statusTone = 'info';
  } else {
    statusText =
      level.hazards.length > 0 ? '旋转镜子，把激光引向光晶并避开暗晶' : '旋转镜子，把激光引向光晶';
    statusTone = 'info';
  }

  const rootClass = `lm-root${still ? ' lm-root--still' : ''}`;

  return (
    <div className={rootClass} data-testid="lm-root">
      <header className="lm-top">
        <button
          type="button"
          className="lm-level-btn"
          onClick={openLevelDialog}
          aria-haspopup="dialog"
          data-testid="lm-open-levels"
          title="关卡选择 (L)"
        >
          <span className="lm-level-badge">{tierLabel}</span>
          <span className="lm-level-title">
            第 {levelNumber} 关 · {level.name}
          </span>
          <ChevronIcon />
        </button>
        <div className="lm-stats" role="group" aria-label="对局数据">
          <div className="lm-stat">
            <span className="lm-stat-label">步数</span>
            <strong className="lm-stat-value" data-testid="lm-steps">
              {state.steps}
            </strong>
          </div>
          <div className="lm-stat">
            <span className="lm-stat-label">用时</span>
            <strong className="lm-stat-value" data-testid="lm-time">
              {formatTime(elapsed)}
            </strong>
          </div>
          <div className="lm-stat">
            <span className="lm-stat-label">光晶</span>
            <strong className="lm-stat-value" data-testid="lm-targets">
              {evaluation.litTargets.length}/{level.targets.length}
            </strong>
          </div>
        </div>
      </header>

      <div className="lm-stage">
        <div className="lm-frame" ref={frameRef}>
          {boardSize.width > 0 ? (
            <div
              className="lm-board"
              style={{ width: `${boardSize.width}px`, height: `${boardSize.height}px` }}
              data-testid="lm-board"
            >
              <div
                className="lm-grid"
                role="group"
                aria-label={`${level.cols} 列 ${level.rows} 行棋盘，第 ${levelNumber} 关 ${level.name}`}
                style={{
                  gridTemplateColumns: `repeat(${level.cols}, minmax(0, 1fr))`,
                  gridTemplateRows: `repeat(${level.rows}, minmax(0, 1fr))`,
                }}
              >
                <BoardCells
                  level={level}
                  orientations={state.orientations}
                  evaluation={evaluation}
                  onRotate={handleRotateAt}
                />
              </div>
              <svg
                className="lm-beams"
                viewBox={`0 0 ${level.cols} ${level.rows}`}
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {evaluation.beams.map((beam) => {
                  const points = beam.path.map((point) => `${point.x},${point.y}`).join(' ');
                  const end = beam.path[beam.path.length - 1] ?? { x: 0, y: 0 };
                  return (
                    <g key={beam.emitterId} className="lm-beam">
                      <polyline className="lm-beam-halo" points={points} />
                      <polyline className="lm-beam-glow" points={points} />
                      <polyline className="lm-beam-core" points={points} />
                      <polyline className="lm-beam-flow" points={points} />
                      {beam.reflections.map((reflection, index) => (
                        <g key={`${reflection.mirrorId}-${index}`} className="lm-spark">
                          <circle
                            className="lm-spark-halo"
                            cx={reflection.x + 0.5}
                            cy={reflection.y + 0.5}
                            r="0.18"
                          />
                          <circle
                            className="lm-spark-core"
                            cx={reflection.x + 0.5}
                            cy={reflection.y + 0.5}
                            r="0.07"
                          />
                        </g>
                      ))}
                      <circle className="lm-beam-end" cx={end.x} cy={end.y} r="0.065" />
                    </g>
                  );
                })}
              </svg>
              <div
                className="lm-cursor"
                style={{
                  left: `${(cursor.x / level.cols) * 100}%`,
                  top: `${(cursor.y / level.rows) * 100}%`,
                  width: `${100 / level.cols}%`,
                  height: `${100 / level.rows}%`,
                }}
                aria-hidden="true"
              />
            </div>
          ) : null}
        </div>
        {toast ? (
          <div className={`lm-toast lm-toast--${toast.tone}`} role="status" data-testid="lm-toast">
            {toast.text}
          </div>
        ) : null}
        {win ? (
          <WinOverlay
            level={level}
            levelNumber={levelNumber}
            win={win}
            best={progress.best[win.levelId]}
            totalLevels={LEVEL_COUNT}
            reducedMotion={reducedMotion}
            onNext={handleNextLevel}
            onReplay={handleReset}
            onOpenLevels={openLevelDialog}
          />
        ) : null}
      </div>

      <section className="lm-info" aria-label="关卡信息与操作">
        <div className={`lm-status lm-status--${statusTone}`} data-testid="lm-status" role="status">
          <span className="lm-status-dot" aria-hidden="true" />
          <span className="lm-status-text">{statusText}</span>
        </div>
        <div className="lm-meta">
          <span className="lm-chip">参考 {level.par} 步</span>
          {best ? (
            <span className="lm-chip lm-chip--best" data-testid="lm-best">
              最佳 {best.bestSteps} 步 · {formatTime(best.bestTimeMs)}
            </span>
          ) : (
            <span className="lm-chip lm-chip--dim">尚无最佳记录</span>
          )}
          {level.hazards.length > 0 ? (
            <span className="lm-chip lm-chip--warn">暗晶 ×{level.hazards.length}</span>
          ) : null}
          {level.emitters.length > 1 ? <span className="lm-chip">双光束</span> : null}
        </div>
        <div className="lm-actions">
          <button
            type="button"
            className="lm-btn"
            data-testid="lm-reset"
            onClick={handleReset}
            title="重置本关 (X)"
          >
            <ResetIcon />
            <span>重置本关</span>
          </button>
          <button
            type="button"
            className="lm-btn"
            data-testid="lm-levels"
            onClick={openLevelDialog}
            aria-haspopup="dialog"
            title="关卡列表 (L)"
          >
            <GridIcon />
            <span>关卡列表</span>
          </button>
          <button
            type="button"
            className={`lm-btn${state.solved && canGoNext ? ' lm-btn--primary' : ''}`}
            data-testid="lm-next"
            onClick={handleNextLevel}
            disabled={!canGoNext}
            title={canGoNext ? '下一关 (N)' : nextLevel ? '点亮本关全部光晶后解锁' : '已是最后一关'}
          >
            <NextIcon />
            <span>下一关</span>
          </button>
        </div>
        <div className="lm-hint">
          <span>点击 / 轻点冰蓝镜旋转 · 琥珀钉固定镜不可转</span>
          <span className="lm-hint-keys">
            方向键移动 · R / 空格旋转 · X 重置 · L 关卡 · N 下一关
          </span>
        </div>
      </section>

      <div className="lm-sr-only" aria-live="polite" data-testid="lm-live">
        {liveMessage}
      </div>

      {levelDialogOpen ? (
        <LevelDialog
          progress={progress}
          currentLevelId={state.levelId}
          settings={settings}
          reducedMotion={reducedMotion}
          dialogRef={dialogRef}
          closeBtnRef={dialogCloseRef}
          onClose={closeLevelDialog}
          onPick={handlePickLevel}
          onToggleBeamFlow={toggleBeamFlow}
        />
      ) : null}
    </div>
  );
}
