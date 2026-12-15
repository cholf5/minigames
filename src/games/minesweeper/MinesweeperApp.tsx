import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { achievements, sound } from '../../core';
import { storage } from '../../core/Storage';
import { minesweeperGameWonEvent } from '../milestoneEvents';
import { minesweeperFlagCue, minesweeperRevealCues } from '../soundCues';
import {
  DIFFICULTIES,
  chordCell,
  createBoard,
  isDifficultyId,
  revealCell,
  toggleFlag,
  type Cell,
  type DifficultyId,
  type MinesweeperState,
} from './engine';

const store = storage.game('minesweeper');

function nowMs(): number {
  return Date.now();
}

const NUMBER_COLORS: Record<number, string> = {
  1: '#7dd3fc',
  2: '#86efac',
  3: '#fca5a5',
  4: '#d8b4fe',
  5: '#fcd34d',
  6: '#67e8f9',
  7: '#f1f5f9',
  8: '#cbd5e1',
};

type BestTimes = Partial<Record<DifficultyId, number>>;

function loadDifficulty(): DifficultyId {
  const raw = store.get<unknown>('settings', null);
  if (raw && typeof raw === 'object' && 'difficulty' in raw) {
    const value = (raw as { difficulty: unknown }).difficulty;
    if (isDifficultyId(value)) return value;
  }
  return 'beginner';
}

function loadBestTimes(): BestTimes {
  const raw = store.get<unknown>('best-times', {});
  const result: BestTimes = {};
  if (raw && typeof raw === 'object') {
    for (const difficulty of DIFFICULTIES) {
      const value = (raw as Record<string, unknown>)[difficulty.id];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        result[difficulty.id] = value;
      }
    }
  }
  return result;
}

function cellLabel(cell: Cell, row: number, col: number): string {
  const position = `第 ${row + 1} 行第 ${col + 1} 列`;
  if (cell.state === 'flagged') return `${position}，已插旗`;
  if (cell.state === 'revealed') {
    if (cell.mine) return `${position}，地雷`;
    return `${position}，已翻开${cell.adjacent > 0 ? `，周围 ${cell.adjacent} 颗雷` : ''}`;
  }
  return `${position}，未翻开`;
}

function cellText(cell: Cell): string {
  if (cell.state === 'flagged') return cell.wrongFlag ? '❌' : '🚩';
  if (cell.state === 'revealed') {
    if (cell.mine) return '💣';
    if (cell.adjacent > 0) return String(cell.adjacent);
  }
  return '';
}

const FACE: Record<MinesweeperState['status'], string> = {
  ready: '🙂',
  playing: '🙂',
  won: '😎',
  lost: '😵',
};

export function MinesweeperApp() {
  const rootRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [wraps, setWraps] = useState({ width: 0, height: 0 });
  const [difficulty, setDifficulty] = useState<DifficultyId>(loadDifficulty);
  const [game, setGame] = useState<MinesweeperState>(() => createBoard(difficulty));
  const [bestTimes, setBestTimes] = useState<BestTimes>(loadBestTimes);
  const [flagMode, setFlagMode] = useState(false);
  const [clock, setClock] = useState<number>(() => nowMs());
  const longPress = useRef<{ timer: number; fired: boolean }>({ timer: 0, fired: false });
  const lastPointerType = useRef<string>('mouse');
  const gameRef = useRef(game);
  const bestTimesRef = useRef(bestTimes);

  useEffect(() => {
    gameRef.current = game;
    bestTimesRef.current = bestTimes;
  }, [game, bestTimes]);

  // Measure available space so the board fits desktop and mobile viewports.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      setBox({ width: root.clientWidth, height: root.clientHeight });
      const wrap = wrapRef.current;
      if (wrap) setWraps({ width: wrap.clientWidth, height: wrap.clientHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    if (wrapRef.current) observer.observe(wrapRef.current);
    return () => observer.disconnect();
  }, []);

  // Tick the on-screen timer only while playing.
  useEffect(() => {
    if (game.status !== 'playing') return;
    const id = window.setInterval(() => setClock(nowMs()), 250);
    return () => window.clearInterval(id);
  }, [game.status]);

  useEffect(() => {
    const press = longPress.current;
    return () => window.clearTimeout(press.timer);
  }, []);

  const elapsed = useMemo(() => {
    if (game.startedAt === null) return 0;
    const end = game.endedAt ?? (game.status === 'playing' ? clock : game.startedAt);
    return Math.max(0, Math.floor((end - game.startedAt) / 1000));
  }, [game.startedAt, game.endedAt, game.status, clock]);

  const commit = useCallback((next: MinesweeperState, kind: 'reveal' | 'flag') => {
    const prev = gameRef.current;
    if (next === prev) return;
    if (kind === 'flag') {
      const cue = minesweeperFlagCue(true);
      if (cue) sound.play(cue);
    } else {
      for (const cue of minesweeperRevealCues(next)) sound.play(cue);
    }
    if (
      next.status === 'won' &&
      prev.status !== 'won' &&
      next.startedAt !== null &&
      next.endedAt !== null
    ) {
      const seconds = Math.max(0, Math.floor((next.endedAt - next.startedAt) / 1000));
      const best = bestTimesRef.current[next.difficulty];
      if (best === undefined || seconds < best) {
        const updated: BestTimes = { ...bestTimesRef.current, [next.difficulty]: seconds };
        bestTimesRef.current = updated;
        setBestTimes(updated);
        store.set('best-times', updated);
      }
      achievements.reportGameEvent(minesweeperGameWonEvent(next.difficulty));
    }
    gameRef.current = next;
    setGame(next);
  }, []);

  const toggleFlagAt = useCallback(
    (index: number) => {
      const prev = gameRef.current;
      if (prev.status === 'won' || prev.status === 'lost') return;
      commit(toggleFlag(prev, index), 'flag');
    },
    [commit],
  );

  const startNew = useCallback((nextDifficulty: DifficultyId) => {
    sound.play('click');
    setDifficulty(nextDifficulty);
    const board = createBoard(nextDifficulty);
    gameRef.current = board;
    setGame(board);
    setFlagMode(false);
    store.set('settings', { difficulty: nextDifficulty });
  }, []);

  const handleClick = (index: number) => {
    if (longPress.current.fired) {
      longPress.current.fired = false;
      return;
    }
    const current = gameRef.current;
    const cell = current.cells[index];
    if (!cell || current.status === 'won' || current.status === 'lost') return;
    if (flagMode) {
      toggleFlagAt(index);
      return;
    }
    if (cell.state === 'revealed') {
      commit(chordCell(current, index, nowMs()), 'reveal');
    } else if (cell.state === 'hidden') {
      commit(revealCell(current, index, nowMs()), 'reveal');
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>, index: number) => {
    lastPointerType.current = event.pointerType;
    if (event.pointerType === 'mouse') return;
    window.clearTimeout(longPress.current.timer);
    longPress.current.fired = false;
    longPress.current.timer = window.setTimeout(() => {
      longPress.current.fired = true;
      toggleFlagAt(index);
    }, 420);
  };

  const cancelLongPress = () => {
    window.clearTimeout(longPress.current.timer);
  };

  const handleContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (lastPointerType.current !== 'mouse') return;
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-cell-index]');
    if (!target) return;
    const index = Number(target.dataset.cellIndex);
    if (Number.isNaN(index)) return;
    toggleFlagAt(index);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'f' || event.key === 'F') {
      event.preventDefault();
      toggleFlagAt(index);
    }
  };

  const CELL_GAP = 2;
  const BOARD_PAD = 6;
  const availW = Math.max(160, (box.width || 320) - 28);
  const availH = Math.max(120, (wraps.height || Math.max(box.height - 170, 120)) - 10);
  const cellSize = Math.max(
    22,
    Math.min(
      44,
      Math.floor(
        Math.min(
          (availW - BOARD_PAD * 2 - (game.cols - 1) * CELL_GAP) / game.cols,
          (availH - BOARD_PAD * 2 - (game.rows - 1) * CELL_GAP) / game.rows,
        ),
      ),
    ),
  );
  const boardW = cellSize * game.cols + (game.cols - 1) * CELL_GAP + BOARD_PAD * 2 + 2;
  const panelWidth = Math.max(280, Math.min(Math.max(boardW, 320), Math.max(box.width - 20, 280)));
  const best = bestTimes[difficulty];

  let statusText = '左键翻开 · 右键插旗';
  if (game.status === 'won') statusText = `🎉 通关！用时 ${elapsed} 秒`;
  else if (game.status === 'lost') statusText = '💥 踩到地雷了，再来一局';
  else if (game.status === 'playing') statusText = '数字周围插旗后点击数字可快速翻开';

  return (
    <div
      ref={rootRef}
      className="h-full w-full select-none overflow-hidden p-2 sm:p-3 flex flex-col items-center"
    >
      <div className="flex h-full w-full min-h-0 flex-col items-center gap-2">
        <div
          className="shrink-0 rounded-2xl border border-white/10 bg-[#141c2f]/95 p-2 shadow-[0_10px_30px_rgba(0,0,0,0.35)]"
          style={{ width: panelWidth }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 rounded-xl bg-black/30 p-1">
              {DIFFICULTIES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => startNew(item.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors sm:px-3 sm:text-sm ${
                    item.id === difficulty
                      ? 'bg-violet-500 text-white shadow'
                      : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
                  }`}
                >
                  {item.name}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => startNew(difficulty)}
              aria-label="重新开始"
              title="重新开始"
              className="grid h-9 w-9 place-items-center rounded-xl bg-black/30 text-xl transition-transform hover:bg-white/10 active:scale-90"
            >
              {FACE[game.status]}
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 px-1 text-sm font-semibold tabular-nums">
            <span className="flex items-center gap-1.5 text-rose-300" aria-label="剩余雷数">
              💣 <span>{game.mines - game.flags}</span>
            </span>
            <span className="text-xs font-normal text-slate-400">
              最佳{' '}
              <span className="font-semibold text-amber-300">
                {best === undefined ? '--' : `${best}s`}
              </span>
            </span>
            <span className="flex items-center gap-1.5 text-sky-300" aria-label="用时">
              ⏱ <span>{elapsed}s</span>
            </span>
          </div>
        </div>

        <div
          ref={wrapRef}
          className="flex min-h-0 w-full flex-1 overflow-auto rounded-xl"
          style={{ maxWidth: panelWidth }}
        >
          <div
            className="m-auto grid w-max shrink-0 rounded-xl border border-white/5 bg-[#0b1220] shadow-[0_10px_30px_rgba(0,0,0,0.35)]"
            style={{
              gridTemplateColumns: `repeat(${game.cols}, ${cellSize}px)`,
              gap: CELL_GAP,
              padding: BOARD_PAD,
            }}
            onContextMenu={handleContextMenu}
          >
            {game.cells.map((cell, index) => {
              const row = Math.floor(index / game.cols);
              const col = index % game.cols;
              let stateClass = 'ms-cell-hidden';
              let color: string | undefined;
              if (cell.state === 'revealed') {
                if (cell.exploded) stateClass = 'ms-cell-exploded';
                else if (cell.mine) stateClass = 'ms-cell-mine';
                else if (cell.wrongFlag) stateClass = 'ms-cell-wrong';
                else stateClass = 'ms-cell-revealed';
                if (!cell.mine && cell.adjacent > 0) color = NUMBER_COLORS[cell.adjacent];
              } else if (cell.state === 'flagged') {
                stateClass = cell.wrongFlag ? 'ms-cell-wrong' : 'ms-cell-flagged';
              }
              return (
                <button
                  key={index}
                  type="button"
                  data-cell-index={index}
                  aria-label={cellLabel(cell, row, col)}
                  className={`ms-cell ${stateClass}`}
                  style={{
                    width: cellSize,
                    height: cellSize,
                    fontSize: Math.round(cellSize * 0.52),
                    color,
                  }}
                  onClick={() => handleClick(index)}
                  onPointerDown={(event) => handlePointerDown(event, index)}
                  onPointerUp={cancelLongPress}
                  onPointerLeave={cancelLongPress}
                  onPointerCancel={cancelLongPress}
                  onKeyDown={(event) => handleKeyDown(event, index)}
                >
                  {cellText(cell)}
                </button>
              );
            })}
          </div>
        </div>

        <div
          className="flex shrink-0 items-center justify-between gap-3"
          style={{ width: panelWidth }}
        >
          <button
            type="button"
            onClick={() => {
              setFlagMode((mode) => !mode);
              sound.play('click');
            }}
            aria-pressed={flagMode}
            className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors sm:text-sm ${
              flagMode
                ? 'border-amber-400/50 bg-amber-400/20 text-amber-200'
                : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
          >
            🚩 插旗模式{flagMode ? '：开' : '：关'}
          </button>
          <span className="truncate text-right text-[11px] text-slate-400 sm:text-xs">
            {statusText}
          </span>
        </div>
      </div>
    </div>
  );
}
