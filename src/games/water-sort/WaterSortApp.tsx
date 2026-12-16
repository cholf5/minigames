import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sound, type SoundCueId } from '../../core';
import { storage } from '../../core/Storage';
import {
  LEVEL_COUNT,
  WaterSortEngine,
  advanceProgress,
  clampLevel,
  isLevelUnlocked,
  sanitizeProgress,
  type PourFailure,
  type PourPlan,
  type Tube,
  type WaterSortProgress,
  type WaterSortSnapshot,
} from './engine';
import { computeTubeLayout } from './layout';
import { liquidColor } from './palette';

const store = storage.game('water-sort');
const PROGRESS_KEY = 'progress';
const POUR_MS = 260;
const TOAST_MS = 2100;
const HINT_MS = 4500;

const REASON_TEXT: Record<PourFailure, string> = {
  'invalid-tube': '这支试管不存在',
  'same-tube': '已经选中这支试管了',
  'empty-source': '空试管里没有液体',
  'full-target': '目标试管已经装满了',
  'color-mismatch': '只能倒在同色液体或空试管上',
  finished: '本关已经完成了',
};

const CONFETTI = [
  { left: 10, delay: 0, color: '#f43f5e' },
  { left: 24, delay: 90, color: '#facc15' },
  { left: 38, delay: 30, color: '#4ade80' },
  { left: 52, delay: 130, color: '#22d3ee' },
  { left: 64, delay: 60, color: '#a78bfa' },
  { left: 78, delay: 150, color: '#e879f9' },
  { left: 90, delay: 20, color: '#fb923c' },
] as const;

interface Session {
  engine: WaterSortEngine;
  snapshot: WaterSortSnapshot;
}

interface ToastState {
  text: string;
  id: number;
}

interface PouringState {
  from: number;
  to: number;
  color: number;
  amount: number;
  id: number;
}

function loadProgress(): WaterSortProgress {
  return sanitizeProgress(store.get<unknown>(PROGRESS_KEY, null));
}

function createSession(level: number): Session {
  const engine = new WaterSortEngine(level);
  return { engine, snapshot: engine.getSnapshot() };
}

function liquidBackground(tube: Tube): string {
  if (tube.length === 0) return 'transparent';
  const step = 100 / tube.length;
  const stops = tube.map((color, index) => {
    const hex = liquidColor(color).hex;
    return `${hex} ${(index * step).toFixed(3)}% ${((index + 1) * step).toFixed(3)}%`;
  });
  return `linear-gradient(to top, ${stops.join(', ')})`;
}

function describeTube(tube: Tube, complete: boolean): string {
  if (tube.length === 0) return '空试管';
  const contents = tube.map((color) => liquidColor(color).name).join('、');
  return `从底到顶：${contents}${complete ? '，已完成' : ''}`;
}

export function WaterSortApp() {
  const [progress, setProgress] = useState<WaterSortProgress>(loadProgress);
  const progressRef = useRef(progress);
  const [session, setSession] = useState<Session>(() => createSession(progress.currentLevel));
  const [selected, setSelected] = useState<number | null>(null);
  const [pouring, setPouring] = useState<PouringState | null>(null);
  const [hint, setHint] = useState<PourPlan | null>(null);
  const [shake, setShake] = useState<{ index: number; id: number } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [levelPickerOpen, setLevelPickerOpen] = useState(false);
  const [runKey, setRunKey] = useState(0);
  const [arena, setArena] = useState({ width: 0, height: 0 });
  const arenaRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const seq = useRef(0);
  const toastTimer = useRef<number | null>(null);
  const hintTimer = useRef<number | null>(null);
  const shakeTimer = useRef<number | null>(null);
  const pourTimer = useRef<number | null>(null);
  const soundTimers = useRef<number[]>([]);

  useEffect(() => {
    progressRef.current = progress;
  }, [progress]);

  useEffect(() => {
    return () => {
      for (const timer of [toastTimer, hintTimer, shakeTimer, pourTimer]) {
        if (timer.current !== null) window.clearTimeout(timer.current);
      }
      for (const id of soundTimers.current) window.clearTimeout(id);
      soundTimers.current = [];
    };
  }, []);

  useEffect(() => {
    const element = arenaRef.current;
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      setArena((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (levelPickerOpen) closeButtonRef.current?.focus();
  }, [levelPickerOpen]);

  const showToast = useCallback((text: string) => {
    seq.current += 1;
    setToast({ text, id: seq.current });
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  const shakeTube = useCallback((index: number) => {
    seq.current += 1;
    setShake({ index, id: seq.current });
    if (shakeTimer.current !== null) window.clearTimeout(shakeTimer.current);
    shakeTimer.current = window.setTimeout(() => setShake(null), 460);
  }, []);

  const syncSnapshot = useCallback(() => {
    setSession((prev) => ({ engine: prev.engine, snapshot: prev.engine.getSnapshot() }));
  }, []);

  const playLater = useCallback((cue: SoundCueId, delay: number) => {
    const id = window.setTimeout(() => {
      sound.play(cue);
      soundTimers.current = soundTimers.current.filter((timer) => timer !== id);
    }, delay);
    soundTimers.current.push(id);
  }, []);

  const applyPour = useCallback(
    (plan: PourPlan) => {
      const result = session.engine.pour(plan.from, plan.to);
      if (result.kind !== 'poured') {
        sound.play('error');
        showToast(REASON_TEXT[result.reason]);
        return;
      }
      seq.current += 1;
      setSelected(null);
      setHint(null);
      setPouring({
        from: result.from,
        to: result.to,
        color: result.color,
        amount: result.amount,
        id: seq.current,
      });
      syncSnapshot();
      sound.play(result.amount >= 3 ? 'bounce' : 'move');
      if (result.completed.length > 0) playLater('score', 170);
      if (result.won) {
        playLater('win', 300);
        const updated = advanceProgress(progressRef.current, session.engine.level);
        progressRef.current = updated;
        setProgress(updated);
        store.set(PROGRESS_KEY, updated);
      }
      if (pourTimer.current !== null) window.clearTimeout(pourTimer.current);
      pourTimer.current = window.setTimeout(() => setPouring(null), POUR_MS);
    },
    [playLater, session, showToast, syncSnapshot],
  );

  const handleTubeClick = useCallback(
    (index: number) => {
      if (pouring || session.snapshot.won) return;
      const tube = session.engine.tubes[index];
      if (!tube) return;
      if (selected === null) {
        if (tube.length === 0) {
          sound.play('tick');
          shakeTube(index);
          showToast('空试管里没有液体');
          return;
        }
        if (session.snapshot.complete[index]) {
          sound.play('tick');
          showToast('这支试管已经完成了');
          return;
        }
        sound.play('select');
        setHint(null);
        setSelected(index);
        return;
      }
      if (selected === index) {
        sound.play('click');
        setSelected(null);
        return;
      }
      const check = session.engine.canPour(selected, index);
      if (!check.ok) {
        sound.play('error');
        shakeTube(index);
        showToast(REASON_TEXT[check.reason]);
        return;
      }
      applyPour(check.plan);
    },
    [applyPour, pouring, selected, session, shakeTube, showToast],
  );

  const handleUndo = useCallback(() => {
    if (pouring) return;
    if (!session.engine.undo()) {
      sound.play('error');
      showToast('还没有可以撤销的步骤');
      return;
    }
    sound.play('click');
    setSelected(null);
    setHint(null);
    syncSnapshot();
  }, [pouring, session, showToast, syncSnapshot]);

  const handleRestart = useCallback(() => {
    if (pouring) return;
    session.engine.restart();
    syncSnapshot();
    setSelected(null);
    setHint(null);
    setPouring(null);
    setLevelPickerOpen(false);
    setRunKey((value) => value + 1);
    sound.play('click');
    showToast('已重新开始本关');
  }, [pouring, session, showToast, syncSnapshot]);

  const handleHint = useCallback(() => {
    if (pouring || session.snapshot.won) return;
    const plan = session.engine.hint();
    sound.play('tick');
    if (!plan) {
      setHint(null);
      showToast('暂时没有有用的倒法，可以撤销或重来');
      return;
    }
    setHint(plan);
    if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(null), HINT_MS);
  }, [pouring, session, showToast]);

  const startLevel = useCallback((level: number) => {
    const next = clampLevel(level);
    setSession(createSession(next));
    setSelected(null);
    setHint(null);
    setPouring(null);
    setShake(null);
    setToast(null);
    setLevelPickerOpen(false);
    setRunKey((value) => value + 1);
    if (toastTimer.current !== null) {
      window.clearTimeout(toastTimer.current);
      toastTimer.current = null;
    }
    if (hintTimer.current !== null) {
      window.clearTimeout(hintTimer.current);
      hintTimer.current = null;
    }
    if (shakeTimer.current !== null) {
      window.clearTimeout(shakeTimer.current);
      shakeTimer.current = null;
    }
    if (pourTimer.current !== null) {
      window.clearTimeout(pourTimer.current);
      pourTimer.current = null;
    }
    for (const id of soundTimers.current) window.clearTimeout(id);
    soundTimers.current = [];
    const updated: WaterSortProgress = { ...progressRef.current, currentLevel: next };
    progressRef.current = updated;
    setProgress(updated);
    store.set(PROGRESS_KEY, updated);
    sound.play('select');
  }, []);

  const handleNext = useCallback(() => {
    startLevel(Math.min(LEVEL_COUNT, session.snapshot.level + 1));
  }, [session.snapshot.level, startLevel]);

  const handleReplay = useCallback(() => {
    startLevel(session.snapshot.level);
  }, [session.snapshot.level, startLevel]);

  const openLevelPicker = useCallback(() => {
    sound.play('click');
    setLevelPickerOpen(true);
  }, []);

  const closeLevelPicker = useCallback(() => {
    sound.play('click');
    setLevelPickerOpen(false);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'Escape') {
        setLevelPickerOpen(false);
        setSelected(null);
        return;
      }
      if (levelPickerOpen) return;
      const key = event.key.toLowerCase();
      if (key === 'u') {
        event.preventDefault();
        handleUndo();
      } else if (key === 'h') {
        event.preventDefault();
        handleHint();
      } else if (key === 'r') {
        event.preventDefault();
        handleRestart();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleHint, handleRestart, handleUndo, levelPickerOpen]);

  const view = session.snapshot;
  const layout = useMemo(
    () => computeTubeLayout(arena.width, arena.height, view.tubes.length),
    [arena.height, arena.width, view.tubes.length],
  );
  const emptyCount = view.tubes.filter((tube) => tube.length === 0).length;
  const finalLevel = view.level >= LEVEL_COUNT;

  const tubeClassNames = (index: number): string => {
    const classes = ['ws-tube'];
    if (selected === index) classes.push('ws-tube--selected');
    if (view.complete[index] && view.tubes[index]!.length > 0) classes.push('ws-tube--done');
    if (pouring?.from === index) classes.push('ws-tube--pour-from');
    if (pouring?.to === index) classes.push('ws-tube--pour-to');
    if (hint?.from === index) classes.push('ws-tube--hint-from');
    if (hint?.to === index) classes.push('ws-tube--hint-to');
    if (shake?.index === index) {
      classes.push(shake.id % 2 === 0 ? 'ws-tube--shake-a' : 'ws-tube--shake-b');
    }
    return classes.join(' ');
  };

  return (
    <div
      className="ws-root"
      data-testid="water-sort"
      data-level={view.level}
      data-won={view.won ? 'true' : 'false'}
    >
      <header className="ws-hud">
        <div className="ws-hud-row">
          <div className="ws-level-chip">
            <span className="ws-level-caption">第</span>
            <strong data-testid="level">{view.level}</strong>
            <span className="ws-level-caption">关</span>
          </div>
          <div className="ws-stats">
            <span className="ws-stat" data-testid="moves">
              步数 <strong>{view.moves}</strong>
            </span>
            <span className="ws-stat" data-testid="cleared">
              已通关 <strong>{progress.cleared}</strong>/{LEVEL_COUNT}
            </span>
            <span className="ws-stat ws-stat--muted">
              {view.colors} 色 · {emptyCount} 空管
            </span>
          </div>
        </div>
        <div className="ws-actions">
          <button
            type="button"
            className="ws-action"
            onClick={handleUndo}
            disabled={!view.canUndo || pouring !== null}
            data-testid="undo"
          >
            撤销<span className="ws-key">U</span>
          </button>
          <button
            type="button"
            className="ws-action"
            onClick={handleHint}
            disabled={pouring !== null || view.won}
            data-testid="hint"
          >
            提示<span className="ws-key">H</span>
          </button>
          <button
            type="button"
            className="ws-action"
            onClick={handleRestart}
            disabled={pouring !== null}
            data-testid="restart"
          >
            重来<span className="ws-key">R</span>
          </button>
          <button
            type="button"
            className="ws-action"
            onClick={openLevelPicker}
            data-testid="levels"
          >
            关卡<span className="ws-key">≡</span>
          </button>
        </div>
      </header>

      <div ref={arenaRef} className="ws-arena" data-testid="arena">
        <div
          key={`${view.level}-${runKey}`}
          className="ws-grid"
          role="group"
          aria-label="试管区域"
          style={{
            gridTemplateColumns: `repeat(${layout.columns}, ${layout.tubeWidth}px)`,
            columnGap: `${layout.gapX}px`,
            rowGap: `${layout.gapY}px`,
          }}
        >
          {view.tubes.map((tube, index) => {
            const top = tube.length > 0 ? tube[tube.length - 1]! : null;
            const complete = view.complete[index] && tube.length > 0;
            return (
              <button
                key={index}
                type="button"
                className={tubeClassNames(index)}
                style={{ height: `${layout.tubeHeight}px` }}
                onClick={() => handleTubeClick(index)}
                aria-pressed={selected === index}
                aria-label={`第 ${index + 1} 支试管，${describeTube(tube, complete)}${
                  selected === index ? '，已选中' : ''
                }`}
                data-testid={`tube-${index}`}
                data-tube-index={index}
                data-fill={tube.length}
              >
                <span className="ws-rim" aria-hidden="true" />
                <span className="ws-vessel">
                  <span
                    className="ws-liquid"
                    style={{
                      height: `${(tube.length / view.capacity) * 100}%`,
                      background: liquidBackground(tube),
                    }}
                    aria-hidden="true"
                  >
                    {top !== null && (
                      <span
                        className="ws-surface"
                        style={{
                          background: `linear-gradient(180deg, rgba(255,255,255,0.55), ${liquidColor(top).glow})`,
                        }}
                      />
                    )}
                  </span>
                </span>
                {complete && (
                  <span className="ws-done-badge" aria-hidden="true">
                    ✓
                  </span>
                )}
                {pouring?.to === index && (
                  <span
                    className="ws-drop"
                    style={{ background: liquidColor(pouring.color).hex }}
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      <footer className="ws-footer">
        点击试管选液 · 倒入同色或空试管 · 每管只剩一种颜色即过关
      </footer>

      {toast && (
        <div key={toast.id} className="ws-toast" role="status" aria-live="polite">
          {toast.text}
        </div>
      )}

      {view.won && (
        <div className="ws-overlay" data-testid="win-overlay">
          <div className="ws-win-card" role="dialog" aria-modal="true" aria-label="本关完成">
            <div className="ws-confetti" aria-hidden="true">
              {CONFETTI.map((piece) => (
                <span
                  key={`${piece.left}-${piece.delay}`}
                  style={{
                    left: `${piece.left}%`,
                    animationDelay: `${piece.delay}ms`,
                    background: piece.color,
                  }}
                />
              ))}
            </div>
            <p className="ws-win-eyebrow">
              {progress.cleared >= LEVEL_COUNT ? '全部通关' : '本关完成'}
            </p>
            <h2 className="ws-win-title">第 {view.level} 关</h2>
            <p className="ws-win-sub" data-testid="win-moves">
              {view.moves} 步完成 · 已通关 {progress.cleared}/{LEVEL_COUNT}
            </p>
            <div className="ws-win-actions">
              {finalLevel ? (
                <button
                  type="button"
                  className="ws-primary"
                  onClick={() => startLevel(1)}
                  data-testid="restart-all"
                >
                  重新挑战
                </button>
              ) : (
                <button
                  type="button"
                  className="ws-primary"
                  onClick={handleNext}
                  data-testid="next-level"
                >
                  下一关
                </button>
              )}
              <button
                type="button"
                className="ws-secondary"
                onClick={handleReplay}
                data-testid="replay-level"
              >
                重玩本关
              </button>
            </div>
          </div>
        </div>
      )}

      {levelPickerOpen && (
        <div
          className="ws-overlay"
          data-testid="level-picker"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeLevelPicker();
          }}
        >
          <div className="ws-picker-card" role="dialog" aria-modal="true" aria-label="选择关卡">
            <div className="ws-picker-head">
              <div>
                <h2>选择关卡</h2>
                <p>
                  已通关 {progress.cleared} / {LEVEL_COUNT}
                </p>
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                className="ws-icon-button"
                onClick={closeLevelPicker}
                aria-label="关闭关卡选择"
                data-testid="close-levels"
              >
                ✕
              </button>
            </div>
            <div className="ws-level-grid">
              {Array.from({ length: LEVEL_COUNT }, (_, index) => index + 1).map((level) => {
                const unlocked = isLevelUnlocked(level, progress);
                const cleared = level <= progress.cleared;
                const current = level === view.level;
                const classes = ['ws-level-button'];
                if (cleared) classes.push('ws-level-button--cleared');
                if (current) classes.push('ws-level-button--current');
                return (
                  <button
                    key={level}
                    type="button"
                    className={classes.join(' ')}
                    disabled={!unlocked}
                    onClick={() => startLevel(level)}
                    aria-label={`第 ${level} 关${cleared ? '，已通关' : ''}${
                      unlocked ? '' : '，未解锁'
                    }`}
                    data-testid={`level-${level}`}
                  >
                    <span>{level}</span>
                    {cleared && <span className="ws-level-tick">✓</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
