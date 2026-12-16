import { useCallback, useEffect, useRef, useState } from 'react';
import { sound, type SoundCueId } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './SimonSequenceGame';
import {
  DEFAULT_DIFFICULTY,
  DEFAULT_MODE,
  DIFFICULTIES,
  MODES,
  PAD_NAMES,
  SimonEngine,
  evaluateRun,
  getBest,
  getDifficulty,
  getMode,
  isDifficultyId,
  isModeId,
  sanitizeBestTable,
  withBest,
  type BestRecord,
  type BestTable,
  type DifficultyId,
  type ModeId,
} from './engine';

const store = storage.game('simon-sequence');
const BEST_KEY = 'best';
const DIFFICULTY_KEY = 'difficulty';
const MODE_KEY = 'mode';

const PAD_CUES: readonly SoundCueId[] = ['tick', 'flip', 'bounce', 'select'];
const PAD_QWER: readonly string[] = ['Q', 'W', 'E', 'R'];
const KEY_TO_PAD: Readonly<Record<string, number | undefined>> = {
  '1': 0,
  '2': 1,
  '3': 2,
  '4': 3,
  q: 0,
  w: 1,
  e: 2,
  r: 3,
};

const NEXT_ROUND_DELAY_MS = 560;

function loadBest(): BestTable {
  return sanitizeBestTable(store.get<unknown>(BEST_KEY, {}));
}

function loadDifficulty(): DifficultyId {
  const saved = store.get<unknown>(DIFFICULTY_KEY, DEFAULT_DIFFICULTY);
  return isDifficultyId(saved) ? saved : DEFAULT_DIFFICULTY;
}

function loadMode(): ModeId {
  const saved = store.get<unknown>(MODE_KEY, DEFAULT_MODE);
  return isModeId(saved) ? saved : DEFAULT_MODE;
}

function PadGlyph({ index }: { index: number }) {
  return (
    <svg viewBox="0 0 48 48" fill="currentColor" aria-hidden="true" focusable="false">
      {index === 0 && <path d="M24 6 L44 40 H4 Z" />}
      {index === 1 && <path d="M24 3 L45 24 L24 45 L3 24 Z" />}
      {index === 2 && <circle cx="24" cy="24" r="19" />}
      {index === 3 && <path d="M19 4 h10 v15 h15 v10 h-15 v15 h-10 v-15 h-15 v-10 h15 Z" />}
    </svg>
  );
}

interface ResultState {
  difficulty: DifficultyId;
  mode: ModeId;
  score: number;
  bestLength: number;
  completedRounds: number;
  sequenceLength: number;
  correctSteps: number;
  record: BestRecord;
  newBestLength: boolean;
  newBestScore: boolean;
}

function bestLabel(record: BestRecord | undefined): string {
  if (!record || (record.bestLength === 0 && record.bestScore === 0)) return '暂无';
  return `${record.bestLength} 步 · ${record.bestScore} 分`;
}

function Stat({
  label,
  value,
  testId,
  accent,
}: {
  label: string;
  value: string;
  testId: string;
  accent: string;
}) {
  return (
    <div className="simon-stat">
      <span className="simon-stat-label">{label}</span>
      <strong className={`simon-stat-value ${accent}`} data-testid={testId}>
        {value}
      </strong>
    </div>
  );
}

export function SimonSequenceApp({ controller }: { controller: PauseController }) {
  const [engine] = useState(
    () => new SimonEngine({ difficulty: loadDifficulty(), mode: loadMode() }),
  );
  const [difficulty, setDifficulty] = useState<DifficultyId>(engine.difficulty.id);
  const [mode, setMode] = useState<ModeId>(engine.mode);
  const [bestTable, setBestTable] = useState<BestTable>(loadBest);
  const [result, setResult] = useState<ResultState | null>(null);
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [pressedPad, setPressedPad] = useState<number | null>(null);
  const [boardSize, setBoardSize] = useState(260);
  const [, rerender] = useState(0);

  const stageRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);
  const pausedRef = useRef(paused);

  const clearTimers = useCallback(() => {
    const timers = timersRef.current;
    timersRef.current = [];
    for (const id of timers) window.clearTimeout(id);
  }, []);

  const later = useCallback((fn: () => void, delay: number) => {
    const id = window.setTimeout(fn, delay);
    timersRef.current.push(id);
  }, []);

  const playSequence = useCallback(() => {
    clearTimers();
    setPressedPad(null);
    const length = engine.startPlayback();
    rerender((value) => value + 1);
    if (length === 0) return;

    const stepMs = engine.stepMs;
    const litMs = engine.litMs;

    for (let index = 0; index < length; index += 1) {
      later(() => {
        if (pausedRef.current) return;
        const pad = engine.showStep(index);
        if (pad !== null) sound.play(PAD_CUES[pad]!);
        rerender((value) => value + 1);
        later(() => {
          engine.endStep();
          rerender((value) => value + 1);
        }, litMs);
      }, index * stepMs);
    }

    later(
      () => {
        if (pausedRef.current) return;
        if (engine.startInput()) sound.play('select');
        rerender((value) => value + 1);
      },
      length * stepMs + Math.max(90, Math.round(stepMs * 0.22)),
    );
  }, [engine, clearTimers, later]);

  // Keep measurement-based board sizing so the four pads always fit the stage.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const width = Math.floor(stage.clientWidth);
      const height = Math.floor(stage.clientHeight);
      const next = Math.max(128, Math.min(540, Math.min(width, height) - 10));
      setBoardSize((prev) => (prev === next ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  // Platform pause/resume is mirrored into the engine and the timer list.
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      pausedRef.current = next;
      setPaused(next);
      if (next) {
        clearTimers();
        engine.pause();
        setPressedPad(null);
      } else {
        engine.resume();
        if (engine.phase === 'showing') playSequence();
      }
      rerender((value) => value + 1);
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, engine, clearTimers, playSequence]);

  useEffect(() => clearTimers, [clearTimers]);

  const startRun = useCallback(() => {
    if (paused) return;
    clearTimers();
    engine.setDifficulty(difficulty);
    engine.setMode(mode);
    engine.startRun();
    setResult(null);
    setPressedPad(null);
    rerender((value) => value + 1);
    sound.play('wave');
    playSequence();
  }, [paused, clearTimers, engine, difficulty, mode, playSequence]);

  const backToReady = useCallback(() => {
    if (paused) return;
    sound.play('click');
    clearTimers();
    engine.reset();
    engine.setDifficulty(difficulty);
    engine.setMode(mode);
    setResult(null);
    setPressedPad(null);
    rerender((value) => value + 1);
  }, [paused, clearTimers, engine, difficulty, mode]);

  const chooseDifficulty = useCallback(
    (id: DifficultyId) => {
      if (paused || id === difficulty) return;
      sound.play('click');
      setDifficulty(id);
      store.set(DIFFICULTY_KEY, id);
      engine.setDifficulty(id);
      clearTimers();
      setResult(null);
      rerender((value) => value + 1);
    },
    [paused, difficulty, engine, clearTimers],
  );

  const chooseMode = useCallback(
    (id: ModeId) => {
      if (paused || id === mode) return;
      sound.play('click');
      setMode(id);
      store.set(MODE_KEY, id);
      engine.setMode(id);
      clearTimers();
      setResult(null);
      rerender((value) => value + 1);
    },
    [paused, mode, engine, clearTimers],
  );

  const replaySequence = useCallback(() => {
    if (paused || engine.phase !== 'input') return;
    sound.play('click');
    engine.replay();
    rerender((value) => value + 1);
    playSequence();
  }, [paused, engine, playSequence]);

  const handlePad = useCallback(
    (pad: number) => {
      if (paused || engine.phase !== 'input') return;
      const outcome = engine.press(pad);

      const flash = (duration: number) => {
        setPressedPad(pad);
        later(() => setPressedPad((current) => (current === pad ? null : current)), duration);
      };

      if (outcome.kind === 'ignored') {
        rerender((value) => value + 1);
        return;
      }

      if (outcome.kind === 'progress') {
        sound.play(PAD_CUES[pad]!);
        flash(150);
        rerender((value) => value + 1);
        return;
      }

      if (outcome.kind === 'wrong') {
        sound.play('error');
        flash(240);
        const previous = getBest(bestTable, difficulty, mode);
        const evaluation = evaluateRun(previous, {
          length: engine.bestLength,
          score: engine.score,
        });
        const isRecord = evaluation.newBestLength || evaluation.newBestScore;
        if (isRecord) {
          const nextTable = withBest(bestTable, difficulty, mode, evaluation.record);
          setBestTable(nextTable);
          store.set(BEST_KEY, nextTable);
        }
        setResult({
          difficulty,
          mode,
          score: engine.score,
          bestLength: engine.bestLength,
          completedRounds: engine.completedRounds,
          sequenceLength: outcome.sequenceLength,
          correctSteps: outcome.correctSteps,
          record: evaluation.record,
          newBestLength: evaluation.newBestLength,
          newBestScore: evaluation.newBestScore,
        });
        rerender((value) => value + 1);
        later(() => sound.play(isRecord ? 'powerup' : 'lose'), 340);
        return;
      }

      // Round complete: reward, then replay the longer sequence after a short beat.
      sound.play(PAD_CUES[pad]!);
      flash(170);
      later(() => sound.play('score'), 130);
      later(() => playSequence(), NEXT_ROUND_DELAY_MS);
      rerender((value) => value + 1);
    },
    [paused, engine, bestTable, difficulty, mode, later, playSequence],
  );

  // Keyboard: 1–4 / Q W E R press pads, space replays, enter starts or retries.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (paused) return;
      const key = event.key.toLowerCase();
      const pad = KEY_TO_PAD[key];
      if (pad !== undefined) {
        if (engine.phase !== 'input') return;
        event.preventDefault();
        handlePad(pad);
        return;
      }
      if (key === ' ' || key === 'spacebar') {
        if (engine.phase === 'input') {
          event.preventDefault();
          replaySequence();
        }
        return;
      }
      if (key === 'enter') {
        if (engine.phase === 'idle' || engine.phase === 'over') {
          event.preventDefault();
          startRun();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [paused, engine, handlePad, replaySequence, startRun]);

  const best = getBest(bestTable, difficulty, mode);
  const canReplay = !paused && engine.phase === 'input';
  const isLive = !paused && engine.phase === 'input';

  let statusLabel = '准备';
  let statusDetail = mode === 'reverse' ? '反向模式' : '正序模式';
  if (paused) {
    statusLabel = '已暂停';
    statusDetail = '进度已冻结';
  } else if (engine.phase === 'showing') {
    statusLabel = '观看';
    statusDetail = `第 ${engine.round} 关`;
  } else if (engine.phase === 'input') {
    statusLabel = '轮到你了';
    statusDetail = `${engine.inputIndex} / ${engine.length}`;
  } else if (engine.phase === 'over') {
    statusLabel = '结束';
    statusDetail = `${engine.completedRounds} 关`;
  }

  const hubSize = Math.max(46, Math.round(boardSize * 0.27));
  const hubStateFont = Math.max(9, Math.round(hubSize * 0.155));
  const hubDetailFont = Math.max(8, Math.round(hubSize * 0.125));
  const glyphSize = Math.round(boardSize * 0.085);

  return (
    <div
      className="simon-root"
      data-testid="simon-root"
      data-phase={engine.phase}
      data-paused={paused}
    >
      <header className="simon-hud">
        <div className="simon-brand">
          <h1 className="simon-title">声光记忆</h1>
          <span className="simon-sub">SIMON SEQUENCE</span>
        </div>

        <div className="simon-actions">
          <button
            type="button"
            className="simon-hud-btn"
            data-testid="replay-btn"
            onClick={replaySequence}
            disabled={!canReplay}
            title="重播本关序列（空格）"
          >
            <span aria-hidden="true">↻</span> 重播
          </button>
          <button
            type="button"
            className="simon-hud-btn"
            data-testid="restart-btn"
            onClick={backToReady}
            disabled={paused}
            title="回到准备界面"
          >
            <span aria-hidden="true">⌂</span> 重开
          </button>
        </div>

        <div className="simon-stats">
          <Stat label="得分" value={String(engine.score)} testId="score" accent="is-score" />
          <Stat label="序列" value={String(engine.length)} testId="length" accent="is-length" />
          <Stat
            label="最长"
            value={best ? `${best.bestLength}` : '—'}
            testId="best-length"
            accent="is-best"
          />
          <Stat
            label="最高分"
            value={best ? `${best.bestScore}` : '—'}
            testId="best-score"
            accent="is-best"
          />
        </div>
      </header>

      <div ref={stageRef} className="simon-stage">
        <div
          className={`simon-board${isLive ? ' is-live' : ''}`}
          style={{ width: boardSize, height: boardSize }}
          data-testid="board"
          data-sequence={engine.sequence.join(',')}
          data-input-index={engine.inputIndex}
          aria-label="四个色块：从左上开始顺时针为珊瑚、琥珀、青碧、紫罗兰"
        >
          {[0, 1, 2, 3].map((pad) => {
            const lit = engine.litPad === pad || pressedPad === pad;
            return (
              <button
                key={pad}
                type="button"
                className={`simon-pad simon-pad--${pad}${lit ? ' is-lit' : ''}`}
                data-testid={`pad-${pad}`}
                data-pad={pad}
                data-lit={lit ? 'true' : 'false'}
                aria-label={`${PAD_NAMES[pad]}色块（按键 ${pad + 1} 或 ${PAD_QWER[pad]}）`}
                onClick={() => handlePad(pad)}
              >
                <span
                  className="simon-pad-glyph"
                  style={{ width: glyphSize, height: glyphSize }}
                  aria-hidden="true"
                >
                  <PadGlyph index={pad} />
                </span>
                <span className="simon-pad-key" aria-hidden="true">
                  {pad + 1}
                  <span className="simon-pad-qwer">{PAD_QWER[pad]}</span>
                </span>
              </button>
            );
          })}

          <div
            className="simon-hub"
            style={{ width: hubSize, height: hubSize }}
            role="status"
            aria-live="polite"
          >
            <span className="simon-hub-state" style={{ fontSize: hubStateFont }}>
              {statusLabel}
            </span>
            <span
              className="simon-hub-detail"
              style={{ fontSize: hubDetailFont }}
              data-testid="hub-detail"
            >
              {statusDetail}
            </span>
          </div>
        </div>

        {paused && (
          <div className="simon-overlay simon-overlay--soft" data-testid="pause-overlay">
            <div className="simon-pause-chip">
              <span aria-hidden="true">❚❚</span> 已暂停 · 回放与输入已冻结
            </div>
          </div>
        )}

        {engine.phase === 'idle' && (
          <div className="simon-overlay" data-testid="start-overlay">
            <div className="simon-card">
              <p className="simon-eyebrow">SIMON SEQUENCE</p>
              <h2 className="simon-card-title">声光记忆</h2>
              <p className="simon-card-text">
                四个色块会依次亮起并发出不同音色，记住顺序后按同样节奏点击复现。每过一关多一步，回放也会更快。
              </p>

              <div className="simon-field">
                <span className="simon-field-label">难度</span>
                <div className="simon-seg" role="group" aria-label="难度选择">
                  {DIFFICULTIES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="simon-seg-btn"
                      aria-pressed={difficulty === item.id}
                      data-testid={`difficulty-${item.id}`}
                      onClick={() => chooseDifficulty(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <span className="simon-field-hint">{getDifficulty(difficulty).hint}</span>
              </div>

              <div className="simon-field">
                <span className="simon-field-label">玩法</span>
                <div className="simon-seg" role="group" aria-label="玩法选择">
                  {MODES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="simon-seg-btn"
                      aria-pressed={mode === item.id}
                      data-testid={`mode-${item.id}`}
                      onClick={() => chooseMode(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <span className="simon-field-hint">{getMode(mode).hint}</span>
              </div>

              <p className="simon-best-line" data-testid="start-best">
                当前最高：{bestLabel(best)}
              </p>

              <button
                type="button"
                className="simon-cta"
                data-testid="start-btn"
                onClick={startRun}
                disabled={paused}
              >
                开始游戏
              </button>
            </div>
          </div>
        )}

        {result && (
          <div
            className="simon-overlay"
            data-testid="result-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="本局结束"
          >
            <div className="simon-card">
              <p className="simon-eyebrow">序列中断</p>
              <h2 className="simon-card-title">记忆到此为止</h2>

              <div className="simon-result-score">
                <span>本局得分</span>
                <strong data-testid="result-score">{result.score}</strong>
              </div>

              <div className="simon-result-grid">
                <div>
                  <span>最长序列</span>
                  <strong data-testid="result-length">{result.bestLength} 步</strong>
                </div>
                <div>
                  <span>完成关卡</span>
                  <strong>{result.completedRounds} 关</strong>
                </div>
                <div>
                  <span>本关序列</span>
                  <strong>{result.sequenceLength} 步</strong>
                </div>
              </div>

              <p className="simon-result-detail">
                本关答对 {result.correctSteps} / {result.sequenceLength} 步 ·{' '}
                {getDifficulty(result.difficulty).label} · {getMode(result.mode).label}
              </p>

              <p className="simon-best-line">
                最高纪录：{result.record.bestLength} 步 · {result.record.bestScore} 分
              </p>

              {(result.newBestLength || result.newBestScore) && (
                <p className="simon-record" data-testid="new-record">
                  ★ 新纪录
                  {result.newBestLength && result.newBestScore
                    ? '：最长序列与最高分'
                    : result.newBestLength
                      ? '：最长序列'
                      : '：最高分'}
                </p>
              )}

              <div className="simon-result-actions">
                <button
                  type="button"
                  className="simon-cta"
                  data-testid="again-btn"
                  onClick={startRun}
                >
                  再来一局
                </button>
                <button
                  type="button"
                  className="simon-secondary"
                  data-testid="back-btn"
                  onClick={backToReady}
                >
                  调整难度
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <p className="simon-hint">键盘 1–4 或 Q W E R 对应色块 · 空格重播 · 回车开始</p>
    </div>
  );
}
