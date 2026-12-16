import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  DIFFICULTIES,
  EMPTY,
  PLAYER_O,
  PLAYER_X,
  TicTacToeEngine,
  chooseMove,
  classifyAiResult,
  getOpponent,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  type Difficulty,
  type GameMode,
  type GameStatus,
  type MoveOutcome,
  type Player,
  type TicTacToeSettings,
  type TicTacToeStats,
} from './engine';

const store = storage.game('tic-tac-toe');

/** A visible pause before the computer answers, longer on harder levels. */
const AI_DELAY_MS: Record<Difficulty, number> = { easy: 340, normal: 440, hard: 540 };
const INVALID_FLASH_MS = 380;
const MAX_BOARD_PX = 480;

function loadSettings(): TicTacToeSettings {
  return sanitizeSettings(store.get<unknown>('settings', null));
}

function loadStats(): TicTacToeStats {
  return sanitizeStats(store.get<unknown>('stats', null));
}

function markLabel(player: Player): string {
  return player === PLAYER_X ? 'X' : 'O';
}

function markClass(player: Player): string {
  return player === PLAYER_X ? 'ttt-x' : 'ttt-o';
}

/** Original X / O artwork drawn as SVG strokes; CSS animates them drawing in. */
function MarkGlyph({ player }: { player: Player }) {
  if (player === PLAYER_X) {
    return (
      <svg
        className="ttt-mark ttt-mark-x"
        viewBox="0 0 100 100"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M26 26 L74 74" pathLength={1} />
        <path d="M74 26 L26 74" pathLength={1} />
      </svg>
    );
  }
  return (
    <svg className="ttt-mark ttt-mark-o" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <circle cx="50" cy="50" r="27" pathLength={1} />
    </svg>
  );
}

type ResultKind = 'human-win' | 'ai-win' | 'draw' | 'x-win' | 'o-win';

interface ResultInfo {
  kind: ResultKind;
  title: string;
  subtitle: string;
}

function describeResult(
  status: GameStatus,
  winner: Player | null,
  mode: GameMode,
  humanMark: Player,
): ResultInfo | null {
  if (status === 'playing') return null;
  if (status === 'draw') {
    return { kind: 'draw', title: '平局', subtitle: '九格下满，互不相让' };
  }
  if (mode === 'pvp') {
    return {
      kind: winner === PLAYER_X ? 'x-win' : 'o-win',
      title: `${markLabel(winner ?? PLAYER_X)} 获胜`,
      subtitle: '三子连线，一气呵成',
    };
  }
  if (winner === humanMark) {
    return { kind: 'human-win', title: '你赢了！', subtitle: '三子连线，漂亮的一手' };
  }
  return { kind: 'ai-win', title: '电脑获胜', subtitle: '换个思路，再来一局' };
}

function describeStatus(
  status: GameStatus,
  current: Player,
  winner: Player | null,
  mode: GameMode,
  humanMark: Player,
  aiTurn: boolean,
): string {
  if (status === 'playing') {
    if (mode === 'pvp') return `轮到 ${markLabel(current)} 落子`;
    if (aiTurn) return '电脑思考中';
    return `轮到你落子（${markLabel(humanMark)}）`;
  }
  if (status === 'draw') return '平局 · 棋盘已满';
  if (mode === 'pvp') return `${markLabel(winner ?? current)} 获胜 · 三子连线`;
  return winner === humanMark ? '你赢了！三子连线' : '电脑获胜';
}

interface InvalidFlash {
  index: number;
  token: number;
}

export function TicTacToeApp() {
  const [engine] = useState(() => new TicTacToeEngine());
  const [settings, setSettings] = useState<TicTacToeSettings>(loadSettings);
  const [stats, setStats] = useState<TicTacToeStats>(loadStats);
  const [session, setSession] = useState<TicTacToeStats>({ wins: 0, losses: 0, draws: 0 });
  const statsRef = useRef(stats);
  const [tick, setTick] = useState(0);
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [invalid, setInvalid] = useState<InvalidFlash | null>(null);
  const [boardSize, setBoardSize] = useState(0);

  const { mode, difficulty, humanMark } = settings;

  const areaRef = useRef<HTMLDivElement>(null);
  const aiRequestRef = useRef(0);

  // Keep the board a centred square inside whatever space the stage gives us.
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const measure = () => {
      const width = area.clientWidth;
      const height = area.clientHeight;
      if (width <= 0 || height <= 0) return;
      const next = Math.max(1, Math.min(MAX_BOARD_PX, Math.floor(Math.min(width, height))));
      setBoardSize((prev) => (Math.abs(prev - next) <= 1 ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  // Clear the illegal-move flash shortly after it starts.
  useEffect(() => {
    if (!invalid) return;
    const timer = window.setTimeout(() => setInvalid(null), INVALID_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [invalid]);

  const restartGame = useCallback(() => {
    engine.reset(PLAYER_X);
    aiRequestRef.current += 1;
    setInvalid(null);
    setOverlayDismissed(false);
    setTick((value) => value + 1);
  }, [engine]);

  const finishGame = useCallback(
    (outcome: MoveOutcome) => {
      if (outcome.status === 'playing') return;
      if (outcome.status === 'draw') {
        sound.play('tick');
        return;
      }
      if (mode === 'ai') sound.play(outcome.winner === humanMark ? 'win' : 'lose');
      else sound.play('win');
    },
    [mode, humanMark],
  );

  // Persist only human-vs-computer results; local two-player games stay casual.
  const recordFinishedGame = useCallback(
    (outcome: MoveOutcome) => {
      const result = classifyAiResult(outcome.status, outcome.winner, humanMark);
      if (!result) return;
      const nextStats = recordResult(statsRef.current, result);
      statsRef.current = nextStats;
      setStats(nextStats);
      store.set('stats', nextStats);
      setSession((prev) => recordResult(prev, result));
    },
    [humanMark],
  );

  const commitMove = useCallback(
    (outcome: MoveOutcome) => {
      if (outcome.status === 'playing') {
        sound.play('select');
      } else {
        finishGame(outcome);
        if (mode === 'ai') recordFinishedGame(outcome);
      }
      setTick((value) => value + 1);
    },
    [finishGame, mode, recordFinishedGame],
  );

  // AI turn: schedule one move after a short "thinking" delay. The effect is re-armed
  // after every move; the request counter makes stale timers harmless.
  useEffect(() => {
    if (mode !== 'ai' || engine.status !== 'playing' || engine.current === humanMark) return;
    const requestId = aiRequestRef.current + 1;
    aiRequestRef.current = requestId;
    const timer = window.setTimeout(() => {
      if (aiRequestRef.current !== requestId) return;
      if (engine.status !== 'playing' || engine.current === humanMark) return;
      const index = chooseMove(engine.board, engine.current, difficulty);
      if (index === null || aiRequestRef.current !== requestId) return;
      const outcome = engine.place(index);
      if (!outcome) return;
      if (outcome.status === 'playing') {
        sound.play('click');
      } else {
        finishGame(outcome);
        if (mode === 'ai') recordFinishedGame(outcome);
      }
      setTick((value) => value + 1);
    }, AI_DELAY_MS[difficulty]);
    return () => {
      window.clearTimeout(timer);
      if (aiRequestRef.current === requestId) aiRequestRef.current += 1;
    };
  }, [tick, mode, difficulty, humanMark, engine, finishGame, recordFinishedGame]);

  const humanPlay = useCallback(
    (index: number) => {
      if (engine.status !== 'playing') return;
      if (mode === 'ai' && engine.current !== humanMark) return;
      if ((engine.board[index] ?? EMPTY) !== EMPTY) {
        sound.play('error');
        setInvalid({ index, token: Date.now() });
        return;
      }
      const outcome = engine.place(index);
      if (!outcome) return;
      commitMove(outcome);
    },
    [engine, mode, humanMark, commitMove],
  );

  const changeSettings = useCallback(
    (patch: Partial<TicTacToeSettings>, restart: boolean) => {
      sound.play('click');
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        store.set('settings', next);
        return next;
      });
      if (restart) restartGame();
    },
    [restartGame],
  );

  const handleBoardKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key >= '1' && event.key <= '9') {
      event.preventDefault();
      humanPlay(Number(event.key) - 1);
      return;
    }
    if (event.key === 'r' || event.key === 'R') {
      event.preventDefault();
      sound.play('click');
      restartGame();
    }
  };

  const status = engine.status;
  const winner = engine.winner;
  const aiTurn = status === 'playing' && mode === 'ai' && engine.current !== humanMark;
  const canPlay = status === 'playing' && (mode === 'pvp' || engine.current === humanMark);
  const result = describeResult(status, winner, mode, humanMark);
  const statusText = describeStatus(status, engine.current, winner, mode, humanMark, aiTurn);
  const showOverlay = result !== null && !overlayDismissed;
  const turnPlayer: Player = status === 'playing' ? engine.current : (winner ?? humanMark);

  const framePadding = boardSize > 0 ? Math.max(5, Math.round(boardSize * 0.026)) : 6;
  const gridGap = boardSize > 0 ? Math.max(4, Math.round(boardSize * 0.022)) : 6;
  const frameRadius = boardSize > 0 ? Math.max(12, Math.round(boardSize * 0.05)) : 18;

  const frameStyle: CSSProperties = {
    width: boardSize,
    height: boardSize,
    padding: framePadding,
    borderRadius: frameRadius,
  };

  const winCenters =
    status === 'won' && engine.winLine.length === 3
      ? engine.winLine.map((index) => ({
          x: (index % 3) * (100 / 3) + 100 / 6,
          y: Math.floor(index / 3) * (100 / 3) + 100 / 6,
        }))
      : null;

  return (
    <div className="ttt-root" data-testid="tic-tac-toe-root" onKeyDown={handleBoardKeyDown}>
      <div className="ttt-shell">
        <div className="ttt-panel">
          <div className="ttt-head">
            <div className="ttt-brand">
              <h1 className="ttt-title">井字棋</h1>
              <span className="ttt-subtitle">TIC-TAC-TOE · 3×3</span>
            </div>
            <div className="ttt-stats" data-testid="stats" title="人机历史战绩（自动保存）">
              <span className="ttt-stat ttt-stat-win">
                胜 <b data-testid="stat-wins">{stats.wins}</b>
              </span>
              <span className="ttt-stat ttt-stat-loss">
                负 <b data-testid="stat-losses">{stats.losses}</b>
              </span>
              <span className="ttt-stat ttt-stat-draw">
                平 <b data-testid="stat-draws">{stats.draws}</b>
              </span>
            </div>
          </div>

          <div className="ttt-controls">
            <div className="ttt-seg" role="group" aria-label="对战模式">
              <button
                type="button"
                data-testid="mode-ai"
                aria-pressed={mode === 'ai'}
                onClick={() => changeSettings({ mode: 'ai' }, true)}
                className={`ttt-seg-btn${mode === 'ai' ? ' ttt-seg-btn-active' : ''}`}
              >
                人机
              </button>
              <button
                type="button"
                data-testid="mode-pvp"
                aria-pressed={mode === 'pvp'}
                onClick={() => changeSettings({ mode: 'pvp' }, true)}
                className={`ttt-seg-btn${mode === 'pvp' ? ' ttt-seg-btn-active' : ''}`}
              >
                双人
              </button>
            </div>

            {mode === 'ai' && (
              <div className="ttt-seg" role="group" aria-label="电脑难度">
                {DIFFICULTIES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`difficulty-${item.id}`}
                    title={item.hint}
                    aria-pressed={difficulty === item.id}
                    onClick={() => changeSettings({ difficulty: item.id }, false)}
                    className={`ttt-seg-btn${difficulty === item.id ? ' ttt-seg-btn-active' : ''}`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            {mode === 'ai' && (
              <div className="ttt-seg" role="group" aria-label="先后手">
                <button
                  type="button"
                  data-testid="side-first"
                  title="执 X 先手"
                  aria-pressed={humanMark === PLAYER_X}
                  onClick={() => changeSettings({ humanMark: PLAYER_X }, true)}
                  className={`ttt-seg-btn${humanMark === PLAYER_X ? ' ttt-seg-btn-active' : ''}`}
                >
                  先手
                </button>
                <button
                  type="button"
                  data-testid="side-second"
                  title="执 O 后手"
                  aria-pressed={humanMark === PLAYER_O}
                  onClick={() => changeSettings({ humanMark: PLAYER_O }, true)}
                  className={`ttt-seg-btn${humanMark === PLAYER_O ? ' ttt-seg-btn-active' : ''}`}
                >
                  后手
                </button>
              </div>
            )}
          </div>

          <div className="ttt-status-row">
            {status !== 'draw' && (
              <span className={`ttt-turn ${markClass(turnPlayer)}`} aria-hidden="true">
                <MarkGlyph player={turnPlayer} />
              </span>
            )}
            <span className="ttt-status" data-testid="status" aria-live="polite">
              {statusText}
            </span>
            {aiTurn && (
              <span className="ttt-thinking" data-testid="thinking" aria-label="电脑思考中">
                <i />
                <i />
                <i />
              </span>
            )}
            <span className="ttt-moves">{engine.history.length} 手</span>
            <button
              type="button"
              className="ttt-btn ttt-btn-primary"
              data-testid="restart"
              onClick={() => {
                sound.play('click');
                restartGame();
              }}
            >
              重新开始
            </button>
          </div>

          <p className="ttt-hint">点击 / 触摸空格落子 · 数字键 1–9 落子 · R 重新开始</p>
        </div>

        <div ref={areaRef} className="ttt-board-area">
          {boardSize > 0 && (
            <div
              className="ttt-board-frame"
              style={frameStyle}
              tabIndex={0}
              role="group"
              aria-label={`井字棋棋盘，${statusText}`}
              data-testid="board"
            >
              <div className="ttt-grid" style={{ gap: gridGap }}>
                {engine.board.map((cell, index) => {
                  const isWin = status === 'won' && engine.winLine.includes(index);
                  const isLast = engine.lastMove?.index === index;
                  const isInvalid = invalid?.index === index;
                  const empty = cell === EMPTY;
                  const label = empty ? '空' : markLabel(cell);
                  return (
                    <button
                      key={index}
                      type="button"
                      data-testid={`cell-${index}`}
                      data-cell={index}
                      data-mark={empty ? 'empty' : markLabel(cell)}
                      className={[
                        'ttt-cell',
                        empty && canPlay ? 'ttt-cell-playable' : '',
                        isWin ? 'ttt-cell-win' : '',
                        isLast && !isWin ? `ttt-cell-last ${markClass(cell as Player)}` : '',
                        isInvalid ? 'ttt-cell-invalid' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      aria-label={`第 ${index + 1} 格，${label}`}
                      onClick={() => humanPlay(index)}
                    >
                      {empty ? (
                        canPlay ? (
                          <span className="ttt-ghost" aria-hidden="true">
                            <MarkGlyph player={engine.current} />
                          </span>
                        ) : null
                      ) : (
                        <MarkGlyph player={cell as Player} />
                      )}
                    </button>
                  );
                })}

                {winCenters && (
                  <svg className="ttt-winline" viewBox="0 0 100 100" aria-hidden="true">
                    <line
                      x1={winCenters[0]!.x}
                      y1={winCenters[0]!.y}
                      x2={winCenters[2]!.x}
                      y2={winCenters[2]!.y}
                      pathLength={1}
                    />
                  </svg>
                )}
              </div>

              {showOverlay && result && (
                <div
                  className="ttt-overlay"
                  data-testid="result-overlay"
                  data-result={result.kind}
                  role="dialog"
                  aria-label="对局结果"
                >
                  <div className={`ttt-result ttt-result-${result.kind}`}>
                    <div className="ttt-result-emblem" aria-hidden="true">
                      {status === 'draw' ? (
                        <>
                          <MarkGlyph player={PLAYER_X} />
                          <MarkGlyph player={PLAYER_O} />
                        </>
                      ) : (
                        <MarkGlyph player={winner ?? getOpponent(humanMark)} />
                      )}
                    </div>
                    <h2 className="ttt-result-title" data-testid="result-title">
                      {result.title}
                    </h2>
                    <p className="ttt-result-sub">{result.subtitle}</p>
                    <p className="ttt-result-meta" data-testid="session-stats">
                      {engine.history.length} 手完成
                      {mode === 'ai'
                        ? ` · 本会话 ${session.wins} 胜 ${session.losses} 负 ${session.draws} 平`
                        : ' · 本地双人'}
                    </p>
                    <div className="ttt-result-actions">
                      <button
                        type="button"
                        data-testid="result-again"
                        className="ttt-result-primary"
                        onClick={() => {
                          sound.play('click');
                          restartGame();
                        }}
                      >
                        再来一局
                      </button>
                      <button
                        type="button"
                        data-testid="result-view"
                        className="ttt-result-secondary"
                        onClick={() => {
                          sound.play('click');
                          setOverlayDismissed(true);
                        }}
                      >
                        查看棋盘
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
