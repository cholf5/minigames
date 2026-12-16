import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './SpotDifferenceGame';
import { SpotDifferenceScene, type WrongMark } from './SpotDifferenceScene';
import {
  LEVELS,
  TOUCH_HIT_TOLERANCE,
  SpotDifferenceEngine,
  formatTime,
  getBest,
  levelIndexById,
  recordClear,
  sanitizeProgress,
  type LevelId,
  type Progress,
} from './engine';

const store = storage.game('spot-difference');
const PROGRESS_KEY = 'progress';
const WRONG_FLASH_MS = 720;
const HINT_FLASH_MS = 3000;
const TOAST_MS = 2100;

function loadProgress(): Progress {
  return sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null));
}

function initialLevelIndex(progress: Progress): number {
  const index = Math.min(progress.unlocked, LEVELS.length) - 1;
  return Math.max(0, Math.min(index, LEVELS.length - 1));
}

function createEngine(index: number, paused: boolean): SpotDifferenceEngine {
  const level = LEVELS[index] ?? LEVELS[0]!;
  const engine = new SpotDifferenceEngine({ levelId: level.id });
  if (paused) engine.pause(Date.now());
  return engine;
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const apply = () => setMatches(mql.matches);
    apply();
    mql.addEventListener('change', apply);
    return () => mql.removeEventListener('change', apply);
  }, [query]);
  return matches;
}

interface ResultState {
  levelId: LevelId;
  levelName: string;
  total: number;
  timeMs: number;
  bestMs: number;
  newBest: boolean;
  hintsUsed: number;
  hintsTotal: number;
  mistakes: number;
  nextLevelId: LevelId | null;
}

interface ToastState {
  text: string;
  kind: 'ok' | 'bad' | 'info';
}

type Side = 'left' | 'right';
type ViewMode = 'both' | 'left' | 'right';

function Stat({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="sd-stat">
      <span className="sd-stat-label">{label}</span>
      <strong className="sd-stat-value" data-testid={testId}>
        {value}
      </strong>
    </div>
  );
}

function MagnifierIcon() {
  return (
    <svg className="sd-brand-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6.6" fill="none" stroke="currentColor" strokeWidth="2" />
      <line
        x1="15.6"
        y1="15.6"
        x2="21"
        y2="21"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="10.5" cy="10.5" r="2.4" fill="currentColor" opacity="0.55" />
    </svg>
  );
}

function Overlay({
  children,
  soft,
  label,
  testId,
}: {
  children: ReactNode;
  soft?: boolean;
  label: string;
  testId?: string;
}) {
  return (
    <div
      className={`sd-overlay ${soft ? 'sd-overlay--soft' : ''}`}
      role={soft ? 'status' : 'dialog'}
      aria-modal={soft ? undefined : true}
      aria-label={label}
      data-testid={testId}
    >
      {children}
    </div>
  );
}

export function SpotDifferenceApp({ controller }: { controller: PauseController }) {
  const [progress, setProgress] = useState<Progress>(loadProgress);
  const progressRef = useRef(progress);
  const [levelIndex, setLevelIndex] = useState(() => initialLevelIndex(progress));
  const engineRef = useRef<SpotDifferenceEngine | null>(null);
  const [engine, setEngine] = useState<SpotDifferenceEngine>(() =>
    createEngine(initialLevelIndex(progress), controller.isPaused()),
  );
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [clock, setClock] = useState(() => Date.now());
  const [, bump] = useState(0);
  const [result, setResult] = useState<ResultState | null>(null);
  const [hintId, setHintId] = useState<string | null>(null);
  const [wrongMark, setWrongMark] = useState<WrongMark | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('both');
  const [stage, setStage] = useState({ w: 0, h: 0 });

  const stageRef = useRef<HTMLDivElement>(null);
  const levelsRef = useRef<HTMLDivElement>(null);
  const hintTimerRef = useRef<number | null>(null);
  const wrongTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const wrongSeqRef = useRef(0);

  const wide = useMediaQuery('(min-width: 760px)');
  const coarse = useMediaQuery('(pointer: coarse)');
  const tolerance = coarse ? TOUCH_HIT_TOLERANCE : 1;

  const clearHintTimer = useCallback(() => {
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
  }, []);

  const clearWrongTimer = useCallback(() => {
    if (wrongTimerRef.current !== null) {
      window.clearTimeout(wrongTimerRef.current);
      wrongTimerRef.current = null;
    }
  }, []);

  const clearToastTimer = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, []);

  const showToast = useCallback(
    (text: string, kind: ToastState['kind']) => {
      setToast({ text, kind });
      clearToastTimer();
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast(null);
      }, TOAST_MS);
    },
    [clearToastTimer],
  );

  const commitProgress = useCallback((next: Progress) => {
    progressRef.current = next;
    setProgress(next);
    store.set(PROGRESS_KEY, next);
  }, []);

  const installLevel = useCallback(
    (index: number) => {
      const level = LEVELS[index];
      if (!level) return;
      const now = Date.now();
      const next = new SpotDifferenceEngine({ levelId: level.id });
      if (controller.isPaused()) next.pause(now);
      engineRef.current = next;
      setEngine(next);
      setLevelIndex(index);
      setPaused(controller.isPaused());
      setClock(now);
      setResult(null);
      setHintId(null);
      setWrongMark(null);
      setToast(null);
      clearHintTimer();
      clearWrongTimer();
      clearToastTimer();
      bump((value) => value + 1);
    },
    [clearHintTimer, clearToastTimer, clearWrongTimer, controller],
  );

  // 平台暂停：冻结计时并锁定点击。
  useEffect(() => {
    const apply = (next: boolean) => {
      const now = Date.now();
      const current = engineRef.current;
      setPaused(next);
      setClock(now);
      if (next) current?.pause(now);
      else current?.resume(now);
      bump((value) => value + 1);
    };
    const unsubscribe = controller.subscribe(apply);
    if (controller.isPaused()) apply(true);
    return unsubscribe;
  }, [controller]);

  // 初始引擎在首次渲染后接入 ref，供事件处理器与暂停订阅使用。
  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  // 切关 / 切换视图 / 屏幕形态变化时，把对照区滚回顶部。
  useEffect(() => {
    const el = stageRef.current;
    if (el) el.scrollTop = 0;
  }, [engine, viewMode, wide]);

  // 让当前关卡的胶囊在窄屏横向列表里保持可见。
  useEffect(() => {
    const container = levelsRef.current;
    const active = container?.querySelector<HTMLElement>('.sd-level.is-active');
    if (!container || !active) return;
    const containerRect = container.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (activeRect.left < containerRect.left + 6) {
      container.scrollLeft = Math.max(
        0,
        container.scrollLeft - (containerRect.left + 6 - activeRect.left),
      );
    } else if (activeRect.right > containerRect.right - 6) {
      container.scrollLeft += activeRect.right - containerRect.right + 6;
    }
  }, [levelIndex, progress.unlocked]);

  const running = engine.status === 'playing' && engine.startedAt !== null && !paused;
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setClock(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [running]);

  // 场景自适应：桌面左右并排，窄屏上下堆叠，取可用宽高的最小值保证不溢出。
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const next = { w: Math.round(rect.width), h: Math.round(rect.height) };
      setStage((previous) => (previous.w === next.w && previous.h === next.h ? previous : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  useEffect(
    () => () => {
      clearHintTimer();
      clearWrongTimer();
      clearToastTimer();
    },
    [clearHintTimer, clearToastTimer, clearWrongTimer],
  );

  const finishLevel = useCallback(
    (current: SpotDifferenceEngine, now: number) => {
      const timeMs = current.elapsed(now);
      const record = recordClear(progressRef.current, current.level.id, timeMs, current.mistakes);
      commitProgress(record.progress);
      setHintId(null);
      clearHintTimer();
      setResult({
        levelId: current.level.id,
        levelName: current.level.name,
        total: current.level.differences.length,
        timeMs,
        bestMs: record.bestMs,
        newBest: record.newBest,
        hintsUsed: current.hintsUsed,
        hintsTotal: current.hintLimit,
        mistakes: current.mistakes,
        nextLevelId: record.nextLevelId,
      });
      setToast(null);
      clearToastTimer();
      sound.play('win');
    },
    [clearHintTimer, clearToastTimer, commitProgress],
  );

  const handleTap = useCallback(
    (side: Side, x: number, y: number) => {
      const current = engineRef.current;
      if (!current || paused || current.status !== 'playing') return;
      const now = Date.now();
      const outcome = current.tapScene(x, y, now, tolerance);
      setClock(now);

      if (outcome.outcome === 'hit') {
        if (hintId !== null && hintId === outcome.difference?.id) {
          setHintId(null);
          clearHintTimer();
        }
        if (outcome.won) {
          finishLevel(current, now);
        } else {
          sound.play('match');
          showToast(`找到一处！还剩 ${outcome.remaining} 处`, 'ok');
        }
      } else if (outcome.outcome === 'duplicate') {
        sound.play('tick');
        showToast('这处已经找到啦', 'info');
      } else if (outcome.outcome === 'miss') {
        sound.play('error');
        wrongSeqRef.current += 1;
        setWrongMark({ side, x, y, id: wrongSeqRef.current });
        clearWrongTimer();
        wrongTimerRef.current = window.setTimeout(() => {
          wrongTimerRef.current = null;
          setWrongMark(null);
        }, WRONG_FLASH_MS);
        showToast(`点空了 +${Math.round(current.penaltyMs / 1000)} 秒`, 'bad');
      }
      bump((value) => value + 1);
    },
    [clearHintTimer, clearWrongTimer, finishLevel, hintId, paused, showToast, tolerance],
  );

  const handleHint = useCallback(() => {
    const current = engineRef.current;
    if (!current || paused || current.status !== 'playing') return;
    const now = Date.now();
    const next = current.hint(now);
    if (!next) {
      sound.play('error');
      showToast('提示次数用完了，靠眼力继续吧', 'info');
      return;
    }
    sound.play('tick');
    setHintId(next.id);
    clearHintTimer();
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = null;
      setHintId(null);
    }, HINT_FLASH_MS);
    setClock(now);
    showToast('提示：留意闪烁的圆环', 'info');
    bump((value) => value + 1);
  }, [clearHintTimer, paused, showToast]);

  const handleRestart = useCallback(() => {
    if (paused) return;
    sound.play('click');
    installLevel(levelIndex);
  }, [installLevel, levelIndex, paused]);

  const handleSelectLevel = useCallback(
    (index: number) => {
      if (paused || index === levelIndex) return;
      if (index < 0 || index >= LEVELS.length) return;
      if (index + 1 > progressRef.current.unlocked) {
        sound.play('error');
        showToast('先完成上一关，才能解锁这里', 'info');
        return;
      }
      sound.play('click');
      installLevel(index);
    },
    [installLevel, levelIndex, paused, showToast],
  );

  const handleNextLevel = useCallback(() => {
    if (!result?.nextLevelId) return;
    const index = levelIndexById(result.nextLevelId);
    if (index < 0) return;
    sound.play('click');
    installLevel(index);
  }, [installLevel, result]);

  const handleResetLevels = useCallback(() => {
    sound.play('click');
    installLevel(0);
  }, [installLevel]);

  const handleViewMode = useCallback(
    (mode: ViewMode) => {
      if (mode === viewMode) return;
      sound.play('click');
      setViewMode(mode);
    },
    [viewMode],
  );

  // 键盘快捷键：H 提示、R 重开、1–5 切换已解锁关卡。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'h') {
        event.preventDefault();
        handleHint();
      } else if (key === 'r') {
        event.preventDefault();
        handleRestart();
      } else if (/^[1-5]$/.test(key)) {
        event.preventDefault();
        handleSelectLevel(Number(key) - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleHint, handleRestart, handleSelectLevel]);

  const level = engine.level;
  const total = level.differences.length;
  const foundCount = engine.foundCount;
  const elapsed = engine.elapsed(clock);
  const best = getBest(progress, level.id);
  const hintsLeft = engine.hintsLeft;
  const canInteract = !paused && engine.status === 'playing';
  const progressPct = Math.round(engine.progressRatio * 100);

  const sides: Side[] = [];
  if (wide || viewMode === 'both') {
    sides.push('left', 'right');
  } else if (viewMode === 'left') {
    sides.push('left');
  } else {
    sides.push('right');
  }

  const available = Math.max(0, stage.w - 24);
  let frameWidth = 0;
  if (available > 0) {
    if (wide) {
      const byWidth = (available - 12) / 2;
      const byHeight = Math.max(0, stage.h - 34) * (4 / 3);
      frameWidth = Math.floor(Math.min(byWidth, byHeight));
    } else {
      frameWidth = Math.floor(Math.min(available, viewMode === 'both' ? 720 : 900));
    }
  }
  const frameHeight = Math.max(0, Math.floor(frameWidth * 0.75));
  const nextLevel = result?.nextLevelId ? LEVELS[levelIndexById(result.nextLevelId)] : undefined;
  const frameStyle: CSSProperties = frameWidth > 0 ? { width: `${frameWidth}px` } : {};
  const canvasStyle: CSSProperties =
    frameHeight > 0 ? { height: `${frameHeight}px` } : { aspectRatio: '4 / 3' };

  return (
    <div className="sd-root" data-paused={paused ? 'true' : undefined}>
      <header className="sd-hud">
        <div className="sd-hud-row">
          <div className="sd-brand">
            <span className="sd-brand-mark">
              <MagnifierIcon />
            </span>
            <div>
              <h1>找不同</h1>
              <p>SPOT THE DIFFERENCE</p>
            </div>
          </div>
          <div className="sd-stats">
            <Stat label="用时" value={formatTime(elapsed)} testId="sd-time" />
            <Stat label="差异" value={`${foundCount}/${total}`} testId="sd-found-count" />
            <Stat label="提示" value={String(hintsLeft)} testId="sd-hints-left" />
            <Stat label="最佳" value={best ? formatTime(best.timeMs) : '—'} testId="sd-best" />
          </div>
        </div>

        <div className="sd-levels" ref={levelsRef} role="group" aria-label="关卡选择">
          {LEVELS.map((entry, index) => {
            const locked = index + 1 > progress.unlocked;
            const active = index === levelIndex;
            const cleared = progress.best[entry.id] !== undefined;
            const entryBest = progress.best[entry.id];
            return (
              <button
                key={entry.id}
                type="button"
                className={`sd-level ${active ? 'is-active' : ''} ${locked ? 'is-locked' : ''}`}
                data-level-id={entry.id}
                data-locked={locked ? 'true' : 'false'}
                aria-pressed={active}
                aria-label={`${entry.name}${locked ? '（未解锁）' : ''}`}
                disabled={paused}
                onClick={() => handleSelectLevel(index)}
              >
                <span className="sd-level-index">{String(index + 1).padStart(2, '0')}</span>
                <span className="sd-level-name">{entry.name}</span>
                <span className="sd-level-tag" aria-hidden="true">
                  {locked ? '锁' : cleared ? '✓' : ''}
                </span>
                {entryBest && <span className="sd-level-best">{formatTime(entryBest.timeMs)}</span>}
              </button>
            );
          })}
        </div>

        <div className="sd-progressbar" aria-hidden="true">
          <span style={{ width: `${progressPct}%` }} />
        </div>

        <div className="sd-controls">
          <div className="sd-viewbar" role="group" aria-label="手机视图">
            {(
              [
                ['both', '上下对照'],
                ['left', '只看原图'],
                ['right', '只看对比'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={`sd-view-button ${viewMode === mode ? 'is-active' : ''}`}
                data-view={mode}
                aria-pressed={viewMode === mode}
                onClick={() => handleViewMode(mode)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="sd-actions">
            <button
              type="button"
              className="sd-button"
              data-action="hint"
              disabled={!canInteract || hintsLeft <= 0}
              onClick={handleHint}
            >
              提示 <span className="sd-button-count">{hintsLeft}</span>
            </button>
            <button
              type="button"
              className="sd-button"
              data-action="restart"
              disabled={paused}
              onClick={handleRestart}
            >
              重开本关
            </button>
          </div>
        </div>
      </header>

      <div className="sd-stage" ref={stageRef} data-wide={wide ? 'true' : 'false'}>
        {sides.map((side) => (
          <figure key={side} className="sd-frame" style={frameStyle} data-side={side}>
            <figcaption>
              <span className="sd-frame-label">{side === 'left' ? 'A · 原图' : 'B · 对比图'}</span>
              <span className="sd-frame-level">{level.name}</span>
            </figcaption>
            <div className="sd-canvas" style={canvasStyle}>
              <SpotDifferenceScene
                level={level}
                side={side}
                foundIds={engine.found}
                hintId={hintId}
                wrongMark={wrongMark}
                onTap={(x: number, y: number) => handleTap(side, x, y)}
              />
              {paused && <div className="sd-canvas-veil" aria-hidden="true" />}
            </div>
          </figure>
        ))}

        <p className="sd-help">
          点击任意一幅图中的差异 · 点错 +{Math.round(engine.penaltyMs / 1000)} 秒 · 提示{' '}
          {level.hintLimit} 次
        </p>
      </div>

      {toast && (
        <div
          className={`sd-toast sd-toast--${toast.kind}`}
          role="status"
          aria-live="polite"
          data-testid="sd-toast"
        >
          {toast.text}
        </div>
      )}

      {paused && !result && (
        <Overlay soft label="已暂停" testId="sd-pause-overlay">
          <div className="sd-pause-card">
            <span className="sd-pause-mark" aria-hidden="true">
              ❚❚
            </span>
            <p>已暂停</p>
            <span>计时与点击都已冻结，继续游戏即可回到场景。</span>
          </div>
        </Overlay>
      )}

      {result && (
        <Overlay label="本关结算" testId="sd-result">
          <div className="sd-result">
            <div className="sd-confetti" aria-hidden="true">
              {Array.from({ length: 14 }, (_, index) => (
                <i
                  key={index}
                  style={{
                    left: `${5 + index * 6.8}%`,
                    animationDelay: `${(index % 7) * 0.09}s`,
                    transform: `rotate(${(index * 53) % 360}deg)`,
                  }}
                />
              ))}
            </div>
            <p className="sd-result-kicker">
              {result.levelName} · 第 {levelIndexById(result.levelId) + 1} 关 · {result.total}{' '}
              处差异
            </p>
            <h2 id="sd-result-title">{result.newBest ? '新纪录！' : '全部找到！'}</h2>
            <div className="sd-result-grid">
              <div>
                <span>用时</span>
                <strong data-testid="sd-result-time">{formatTime(result.timeMs)}</strong>
              </div>
              <div>
                <span>本关最佳</span>
                <strong>{formatTime(result.bestMs)}</strong>
              </div>
              <div>
                <span>点错</span>
                <strong>{result.mistakes}</strong>
              </div>
              <div>
                <span>提示</span>
                <strong>
                  {result.hintsUsed}/{result.hintsTotal}
                </strong>
              </div>
            </div>
            {result.newBest && <p className="sd-result-badge">✦ 新纪录 ✦</p>}
            <div className="sd-result-actions">
              {result.nextLevelId ? (
                <button
                  type="button"
                  className="sd-button sd-button--accent"
                  data-action="next"
                  onClick={handleNextLevel}
                >
                  下一关{nextLevel ? ` · ${nextLevel.name}` : ''}
                </button>
              ) : (
                <button
                  type="button"
                  className="sd-button sd-button--accent"
                  data-action="first"
                  onClick={handleResetLevels}
                >
                  回到第一关
                </button>
              )}
              <button type="button" className="sd-button" onClick={handleRestart}>
                重玩本关
              </button>
            </div>
            {result.nextLevelId === null && (
              <p className="sd-result-note">五关全部完成，试试刷新每关的最佳用时？</p>
            )}
          </div>
        </Overlay>
      )}
    </div>
  );
}
