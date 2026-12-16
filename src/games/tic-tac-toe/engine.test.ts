import { describe, expect, it } from 'vitest';
import {
  CELL_COUNT,
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  DIFFICULTIES,
  EMPTY,
  PLAYER_O,
  PLAYER_X,
  PREFERRED_ORDER,
  TicTacToeEngine,
  WIN_LINES,
  availableCells,
  chooseMove,
  classifyAiResult,
  createEmptyBoard,
  findWinner,
  getOpponent,
  isBoardFull,
  isWinningMove,
  recordResult,
  sanitizeSettings,
  sanitizeStats,
  twoThreats,
  type Board,
  type Cell,
  type Difficulty,
  type Player,
} from './engine';

function boardFrom(rows: string): Board {
  const map: Record<string, Cell> = { '.': EMPTY, X: PLAYER_X, O: PLAYER_O };
  return [...rows.replace(/\s/g, '')].map((char) => map[char] ?? EMPTY);
}

/** Plays indices in order, alternating from X. */
function playMoves(engine: TicTacToeEngine, moves: readonly number[]): void {
  for (const index of moves) engine.place(index);
}

describe('board helpers', () => {
  it('creates an empty nine-cell board', () => {
    const board = createEmptyBoard();
    expect(board).toHaveLength(CELL_COUNT);
    expect(board.every((cell) => cell === EMPTY)).toBe(true);
    expect(isBoardFull(board)).toBe(false);
    expect(availableCells(board)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('exposes eight winning lines covering every cell', () => {
    expect(WIN_LINES).toHaveLength(8);
    const seen = new Set<number>();
    for (const line of WIN_LINES) {
      expect(line).toHaveLength(3);
      expect(new Set(line).size).toBe(3);
      for (const index of line) seen.add(index);
    }
    expect(seen.size).toBe(CELL_COUNT);
  });

  it('detects every winning line', () => {
    for (const line of WIN_LINES) {
      for (const player of [PLAYER_X, PLAYER_O] as const) {
        const board = createEmptyBoard();
        for (const index of line) board[index] = player;
        const winner = findWinner(board);
        expect(winner).not.toBeNull();
        expect(winner!.player).toBe(player);
        expect([...winner!.line].sort()).toEqual([...line].sort());
      }
    }
  });

  it('returns null for unfinished and drawn boards', () => {
    expect(findWinner(createEmptyBoard())).toBeNull();
    const draw = boardFrom('XOX XOO OXX');
    expect(findWinner(draw)).toBeNull();
    expect(isBoardFull(draw)).toBe(true);
  });

  it('detects immediate winning moves without mutating the board', () => {
    const board = boardFrom('XX. O.O ...');
    const snapshot = [...board];
    expect(isWinningMove(board, 2, PLAYER_X)).toBe(true);
    expect(isWinningMove(board, 4, PLAYER_O)).toBe(true);
    expect(isWinningMove(board, 0, PLAYER_X)).toBe(false);
    expect(isWinningMove(board, -1, PLAYER_X)).toBe(false);
    expect(isWinningMove(board, 9, PLAYER_X)).toBe(false);
    expect(board).toEqual(snapshot);
  });

  it('counts open two-in-a-row threats', () => {
    const board = boardFrom('XX. ..O ...');
    expect(twoThreats(board, PLAYER_X)).toBe(1);
    expect(twoThreats(board, PLAYER_O)).toBe(0);
    const fork = boardFrom('XX. ... ..X');
    expect(twoThreats(fork, PLAYER_X)).toBe(2);
  });

  it('alternates players and reports the opponent', () => {
    expect(getOpponent(PLAYER_X)).toBe(PLAYER_O);
    expect(getOpponent(PLAYER_O)).toBe(PLAYER_X);
  });
});

describe('TicTacToeEngine', () => {
  it('starts with X and alternates turns', () => {
    const engine = new TicTacToeEngine();
    expect(engine.current).toBe(PLAYER_X);
    expect(engine.status).toBe('playing');
    expect(engine.place(0)?.move.player).toBe(PLAYER_X);
    expect(engine.current).toBe(PLAYER_O);
    expect(engine.place(4)?.move.player).toBe(PLAYER_O);
    expect(engine.current).toBe(PLAYER_X);
    expect(engine.history).toHaveLength(2);
    expect(engine.lastMove).toEqual({ index: 4, player: PLAYER_O });
  });

  it('rejects occupied, out-of-range and non-integer cells', () => {
    const engine = new TicTacToeEngine();
    engine.place(4);
    expect(engine.place(4)).toBeNull();
    expect(engine.place(-1)).toBeNull();
    expect(engine.place(9)).toBeNull();
    expect(engine.place(1.5)).toBeNull();
    expect(engine.place(Number.NaN)).toBeNull();
    expect(engine.board[4]).toBe(PLAYER_X);
    expect(engine.history).toHaveLength(1);
    expect(engine.current).toBe(PLAYER_O);
  });

  it('declares a row win with the winning line and freezes the game', () => {
    const engine = new TicTacToeEngine();
    playMoves(engine, [0, 3, 1, 4]);
    const outcome = engine.place(2);
    expect(outcome).not.toBeNull();
    expect(outcome!.status).toBe('won');
    expect(outcome!.winner).toBe(PLAYER_X);
    expect(outcome!.winLine).toEqual([0, 1, 2]);
    expect(engine.status).toBe('won');
    expect(engine.current).toBe(PLAYER_X);
    expect(engine.place(5)).toBeNull();
    expect(engine.board[5]).toBe(EMPTY);
  });

  it('detects diagonal and column wins too', () => {
    const diagonal = new TicTacToeEngine();
    playMoves(diagonal, [0, 1, 4, 2]);
    const diag = diagonal.place(8);
    expect(diag?.winner).toBe(PLAYER_X);
    expect(diag?.winLine).toEqual([0, 4, 8]);

    const column = new TicTacToeEngine();
    playMoves(column, [2, 1, 0, 4, 8]);
    const col = column.place(7);
    expect(col?.winner).toBe(PLAYER_O);
    expect(col?.winLine).toEqual([1, 4, 7]);
  });

  it('declares a draw when the board fills without a line', () => {
    const engine = new TicTacToeEngine();
    // X O X / X O O / O X X
    playMoves(engine, [0, 1, 2, 4, 3, 5, 7, 6]);
    const outcome = engine.place(8);
    expect(outcome).not.toBeNull();
    expect(outcome!.status).toBe('draw');
    expect(outcome!.winner).toBeNull();
    expect(outcome!.winLine).toEqual([]);
    expect(isBoardFull(engine.board)).toBe(true);
    expect(engine.place(8)).toBeNull();
  });

  it('resets board, history and status, keeping the requested starter', () => {
    const engine = new TicTacToeEngine();
    playMoves(engine, [0, 3, 1, 4, 2]);
    expect(engine.status).toBe('won');
    engine.reset();
    expect(engine.board).toEqual(createEmptyBoard());
    expect(engine.history).toEqual([]);
    expect(engine.lastMove).toBeNull();
    expect(engine.status).toBe('playing');
    expect(engine.current).toBe(PLAYER_X);

    engine.reset(PLAYER_O);
    expect(engine.current).toBe(PLAYER_O);
    expect(engine.startingPlayer).toBe(PLAYER_O);
    expect(engine.place(0)?.move.player).toBe(PLAYER_O);
  });

  it('supports an O starter', () => {
    const engine = new TicTacToeEngine(PLAYER_O);
    expect(engine.place(4)?.move.player).toBe(PLAYER_O);
    expect(engine.current).toBe(PLAYER_X);
  });
});

describe('AI opponents', () => {
  const difficulties: Difficulty[] = ['easy', 'normal', 'hard'];

  it('publishes three difficulty choices with hints', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(difficulties);
    for (const item of DIFFICULTIES) {
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.hint.length).toBeGreaterThan(0);
    }
  });

  it('returns null on finished or full boards for every level', () => {
    const won = boardFrom('XXX O.O ...');
    const draw = boardFrom('XOX XOO OXX');
    for (const difficulty of difficulties) {
      expect(chooseMove(won, PLAYER_O, difficulty)).toBeNull();
      expect(chooseMove(draw, PLAYER_X, difficulty)).toBeNull();
    }
  });

  it('always picks an empty cell and never mutates the board', () => {
    const boards = [
      createEmptyBoard(),
      boardFrom('X.. ... ...'),
      boardFrom('XO. X.. O..'),
      boardFrom('.OX X.O O.X'),
    ];
    for (const board of boards) {
      for (const difficulty of difficulties) {
        for (const player of [PLAYER_X, PLAYER_O] as const) {
          const snapshot = [...board];
          const index = chooseMove(board, player, difficulty, { random: () => 0.37 });
          if (findWinner(board) || isBoardFull(board)) {
            expect(index).toBeNull();
          } else {
            expect(index).not.toBeNull();
            expect(board[index!]).toBe(EMPTY);
          }
          expect(board).toEqual(snapshot);
        }
      }
    }
  });

  it('easy is purely random across legal cells and honours the injected source', () => {
    const board = boardFrom('O.. ... ...');
    const picks = new Set<number>();
    for (let step = 0; step < 9; step += 1) {
      const random = () => (step + 0.5) / 9;
      picks.add(chooseMove(board, PLAYER_X, 'easy', { random })!);
    }
    expect([...picks].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(chooseMove(board, PLAYER_X, 'easy', { random: () => 0 })).toBe(1);
    expect(chooseMove(board, PLAYER_X, 'easy', { random: () => 0.999 })).toBe(8);
  });

  it('normal takes an immediate win', () => {
    const board = boardFrom('XX. O.O ...');
    expect(chooseMove(board, PLAYER_X, 'normal')).toBe(2);
  });

  it('normal blocks an immediate loss', () => {
    const board = boardFrom('XX. O.. ...');
    const index = chooseMove(board, PLAYER_O, 'normal');
    expect(index).toBe(2);
  });

  it('normal claims the centre on an empty board', () => {
    const board = createEmptyBoard();
    expect(chooseMove(board, PLAYER_X, 'normal')).toBe(4);
    expect(chooseMove(board, PLAYER_O, 'normal')).toBe(4);
  });

  it('hard opens in the centre and follows the preferred tie-break order', () => {
    const board = createEmptyBoard();
    expect(chooseMove(board, PLAYER_X, 'hard')).toBe(4);
    expect(chooseMove(board, PLAYER_O, 'hard')).toBe(4);
    expect(PREFERRED_ORDER[0]).toBe(4);
  });

  it('hard wins immediately and blocks an immediate threat', () => {
    const win = boardFrom('XX. O.O ...');
    expect(chooseMove(win, PLAYER_X, 'hard')).toBe(2);

    const block = boardFrom('XX. O.. ...');
    expect(chooseMove(block, PLAYER_O, 'hard')).toBe(2);
  });

  it('hard can never be beaten: exhaustive human strategies all fail', () => {
    const board = createEmptyBoard();
    let humanWins = 0;
    let finishedGames = 0;

    const walk = (): void => {
      for (const humanCell of availableCells(board)) {
        board[humanCell] = PLAYER_X;
        const humanResult = findWinner(board);
        if (humanResult?.player === PLAYER_X) {
          humanWins += 1;
          board[humanCell] = EMPTY;
          continue;
        }
        if (isBoardFull(board)) {
          finishedGames += 1;
          board[humanCell] = EMPTY;
          continue;
        }
        const aiCell = chooseMove(board, PLAYER_O, 'hard');
        expect(aiCell).not.toBeNull();
        board[aiCell!] = PLAYER_O;
        const aiResult = findWinner(board);
        if (aiResult?.player === PLAYER_O || isBoardFull(board)) {
          finishedGames += 1;
        } else {
          walk();
        }
        board[aiCell!] = EMPTY;
        board[humanCell] = EMPTY;
      }
    };

    walk();
    expect(humanWins).toBe(0);
    expect(finishedGames).toBeGreaterThan(0);
  });

  it('hard also holds as the first player against every human reply', () => {
    // AI is X and opens; human is O. Exhaustively verify O can never win.
    const board = createEmptyBoard();
    const opening = chooseMove(board, PLAYER_X, 'hard');
    expect(opening).not.toBeNull();
    board[opening!] = PLAYER_X;
    let humanWins = 0;

    const walk = (): void => {
      for (const humanCell of availableCells(board)) {
        board[humanCell] = PLAYER_O;
        const humanResult = findWinner(board);
        if (humanResult?.player === PLAYER_O) {
          humanWins += 1;
          board[humanCell] = EMPTY;
          continue;
        }
        if (isBoardFull(board)) {
          board[humanCell] = EMPTY;
          continue;
        }
        const aiCell = chooseMove(board, PLAYER_X, 'hard');
        expect(aiCell).not.toBeNull();
        board[aiCell!] = PLAYER_X;
        if (!findWinner(board) && !isBoardFull(board)) walk();
        board[aiCell!] = EMPTY;
        board[humanCell] = EMPTY;
      }
    };

    walk();
    expect(humanWins).toBe(0);
  });
});

describe('persistence helpers', () => {
  it('starts from zeroed defaults', () => {
    expect(DEFAULT_STATS).toEqual({ wins: 0, losses: 0, draws: 0 });
    expect(DEFAULT_SETTINGS).toEqual({ mode: 'ai', difficulty: 'normal', humanMark: PLAYER_X });
  });

  it('sanitizes corrupt stats', () => {
    expect(sanitizeStats(null)).toEqual(DEFAULT_STATS);
    expect(sanitizeStats('oops')).toEqual(DEFAULT_STATS);
    expect(sanitizeStats({ wins: 3.9, losses: -2, draws: Number.NaN, extra: 'ignored' })).toEqual({
      wins: 3,
      losses: 0,
      draws: 0,
    });
    expect(sanitizeStats({ wins: '7', losses: Infinity, draws: 2 })).toEqual({
      wins: 0,
      losses: 0,
      draws: 2,
    });
  });

  it('sanitizes corrupt settings', () => {
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ mode: 'pvp', difficulty: 'hard', humanMark: PLAYER_O })).toEqual({
      mode: 'pvp',
      difficulty: 'hard',
      humanMark: PLAYER_O,
    });
    expect(sanitizeSettings({ mode: 'weird', difficulty: 'insane', humanMark: 7 })).toEqual({
      mode: 'ai',
      difficulty: 'normal',
      humanMark: PLAYER_X,
    });
    expect(sanitizeSettings({ mode: 'pvp' })).toEqual({
      mode: 'pvp',
      difficulty: 'normal',
      humanMark: PLAYER_X,
    });
  });

  it('records results without mutating the input and classifies finished games', () => {
    const stats = { wins: 1, losses: 2, draws: 3 };
    expect(recordResult(stats, 'win')).toEqual({ wins: 2, losses: 2, draws: 3 });
    expect(recordResult(stats, 'loss')).toEqual({ wins: 1, losses: 3, draws: 3 });
    expect(recordResult(stats, 'draw')).toEqual({ wins: 1, losses: 2, draws: 4 });
    expect(stats).toEqual({ wins: 1, losses: 2, draws: 3 });

    const human: Player = PLAYER_X;
    expect(classifyAiResult('playing', null, human)).toBeNull();
    expect(classifyAiResult('won', PLAYER_X, human)).toBe('win');
    expect(classifyAiResult('won', PLAYER_O, human)).toBe('loss');
    expect(classifyAiResult('draw', null, human)).toBe('draw');
    expect(classifyAiResult('won', PLAYER_O, PLAYER_O)).toBe('win');
  });
});
