/**
 * Pure Tic-Tac-Toe rules, opponents and persistence helpers.
 *
 * This module stays free of DOM, storage, timers and sound: the UI layer owns all of
 * those. Everything here is deterministic except the AI's optional injected random
 * source, which keeps tests repeatable.
 */

export const BOARD_SIZE = 3;
export const CELL_COUNT = 9;
export const EMPTY = 0;
export const PLAYER_X = 1;
export const PLAYER_O = 2;

export type Cell = 0 | 1 | 2;
export type Player = 1 | 2;
export type Board = Cell[];

export type GameStatus = 'playing' | 'won' | 'draw';

export interface Move {
  index: number;
  player: Player;
}

export interface MoveOutcome {
  move: Move;
  status: GameStatus;
  winner: Player | null;
  /** The three winning cell indices, or an empty array. */
  winLine: number[];
}

export type WinLine = readonly [number, number, number];

/** Every way to line up three cells: 3 rows, 3 columns, 2 diagonals. */
export const WIN_LINES: readonly WinLine[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
] as const;

/** Centre first, then corners, then edges — the tie-break order used by every AI level. */
export const PREFERRED_ORDER: readonly number[] = [4, 0, 2, 6, 8, 1, 3, 5, 7] as const;

export interface WinnerInfo {
  player: Player;
  line: number[];
}

export function createEmptyBoard(): Board {
  return Array<Cell>(CELL_COUNT).fill(EMPTY);
}

export function cloneBoard(board: readonly Cell[]): Board {
  return [...board];
}

export function getOpponent(player: Player): Player {
  return player === PLAYER_X ? PLAYER_O : PLAYER_X;
}

export function isValidIndex(index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < CELL_COUNT;
}

export function cellAt(board: readonly Cell[], index: number): Cell {
  return isValidIndex(index) ? (board[index] ?? EMPTY) : EMPTY;
}

export function isBoardFull(board: readonly Cell[]): boolean {
  return board.every((cell) => cell !== EMPTY);
}

export function availableCells(board: readonly Cell[]): number[] {
  const cells: number[] = [];
  for (let index = 0; index < CELL_COUNT; index += 1) {
    if ((board[index] ?? EMPTY) === EMPTY) cells.push(index);
  }
  return cells;
}

/** Returns the winner and its line, or null while nobody has three in a row. */
export function findWinner(board: readonly Cell[]): WinnerInfo | null {
  for (const line of WIN_LINES) {
    const first = board[line[0]] ?? EMPTY;
    if (first === EMPTY) continue;
    if (board[line[1]] === first && board[line[2]] === first) {
      return { player: first, line: [...line] };
    }
  }
  return null;
}

export function winningLineFor(board: readonly Cell[], player: Player): number[] | null {
  const winner = findWinner(board);
  return winner && winner.player === player ? winner.line : null;
}

/** True when dropping `player` on `index` completes a line. Does not mutate the board. */
export function isWinningMove(board: readonly Cell[], index: number, player: Player): boolean {
  if (!isValidIndex(index) || (board[index] ?? EMPTY) !== EMPTY) return false;
  const trial = cloneBoard(board);
  trial[index] = player;
  return winningLineFor(trial, player) !== null;
}

/** Number of distinct open lines where `player` already holds two cells. */
export function twoThreats(board: readonly Cell[], player: Player): number {
  const opponent = getOpponent(player);
  let threats = 0;
  for (const line of WIN_LINES) {
    let own = 0;
    let blocked = false;
    for (const index of line) {
      const cell = board[index] ?? EMPTY;
      if (cell === opponent) {
        blocked = true;
        break;
      }
      if (cell === player) own += 1;
    }
    if (!blocked && own === 2) threats += 1;
  }
  return threats;
}

/**
 * State machine for a single game. X always moves first unless a different starting
 * player is supplied; `place` validates every move and never throws.
 */
export class TicTacToeEngine {
  board: Board = createEmptyBoard();
  current: Player = PLAYER_X;
  startingPlayer: Player = PLAYER_X;
  status: GameStatus = 'playing';
  winner: Player | null = null;
  winLine: number[] = [];
  history: Move[] = [];
  lastMove: Move | null = null;

  constructor(startingPlayer: Player = PLAYER_X) {
    this.startingPlayer = startingPlayer;
    this.reset(startingPlayer);
  }

  reset(startingPlayer: Player = this.startingPlayer): void {
    this.startingPlayer = startingPlayer;
    this.board = createEmptyBoard();
    this.current = startingPlayer;
    this.status = 'playing';
    this.winner = null;
    this.winLine = [];
    this.history = [];
    this.lastMove = null;
  }

  canPlace(index: number): boolean {
    return (
      this.status === 'playing' && isValidIndex(index) && (this.board[index] ?? EMPTY) === EMPTY
    );
  }

  /** Places the current player's mark. Returns null for illegal or post-game moves. */
  place(index: number): MoveOutcome | null {
    if (!this.canPlace(index)) return null;

    const player = this.current;
    const move: Move = { index, player };
    this.board[index] = player;
    this.history.push(move);
    this.lastMove = move;

    const winner = findWinner(this.board);
    if (winner) {
      this.status = 'won';
      this.winner = winner.player;
      this.winLine = winner.line;
    } else if (isBoardFull(this.board)) {
      this.status = 'draw';
    } else {
      this.current = getOpponent(player);
    }

    return {
      move: { ...move },
      status: this.status,
      winner: this.winner,
      winLine: [...this.winLine],
    };
  }
}

/* ------------------------------------------------------------------ AI ---- */

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  hint: string;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  { id: 'easy', label: '简单', hint: '随机落子，适合熟悉规则' },
  { id: 'normal', label: '普通', hint: '会抢中心、封堵你的连线' },
  { id: 'hard', label: '困难', hint: '完美走法，最多只能逼平' },
];

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export interface AiOptions {
  /** Random source in [0, 1). Used by easy and for normal's tie-breaks. */
  random?: () => number;
}

const POSITION_WEIGHTS = [3, 2, 3, 2, 4, 2, 3, 2, 3] as const;
const WIN_SCORE = 100;
const HARD_EXHAUSTIVE_LIMIT = 1_000_000;

function pickRandom(items: readonly number[], random: () => number): number {
  const index = Math.min(items.length - 1, Math.max(0, Math.floor(random() * items.length)));
  return items[index]!;
}

function byPreference(cells: readonly number[]): number[] {
  return [...cells].sort(
    (left, right) => PREFERRED_ORDER.indexOf(left) - PREFERRED_ORDER.indexOf(right),
  );
}

function preferredFirst(cells: readonly number[]): number {
  return byPreference(cells)[0]!;
}

function chooseEasy(board: Board, random: () => number): number | null {
  const cells = availableCells(board);
  if (cells.length === 0) return null;
  return pickRandom(cells, random);
}

/** Heuristic: take a win, block a loss, then value forks, centre and corners. */
function chooseNormal(board: Board, player: Player, random: () => number): number | null {
  const cells = availableCells(board);
  if (cells.length === 0) return null;
  const opponent = getOpponent(player);

  const wins = cells.filter((index) => isWinningMove(board, index, player));
  if (wins.length > 0) return preferredFirst(wins);

  const blocks = cells.filter((index) => isWinningMove(board, index, opponent));
  if (blocks.length > 0) return preferredFirst(blocks);

  let bestScore = -Infinity;
  const bestCells: number[] = [];
  for (const index of cells) {
    board[index] = player;
    const ownThreats = twoThreats(board, player);
    board[index] = EMPTY;
    board[index] = opponent;
    const rivalValue = twoThreats(board, opponent);
    board[index] = EMPTY;

    const score =
      POSITION_WEIGHTS[index]! +
      ownThreats * 30 +
      (PREFERRED_ORDER.indexOf(index) < 3 ? 2 : 0) -
      rivalValue * 8;
    if (score > bestScore) {
      bestScore = score;
      bestCells.length = 0;
      bestCells.push(index);
    } else if (score === bestScore) {
      bestCells.push(index);
    }
  }
  if (bestCells.length === 0) return null;
  if (bestCells.length === 1) return bestCells[0]!;
  return byPreference(bestCells)[
    Math.min(bestCells.length - 1, Math.floor(random() * bestCells.length))
  ]!;
}

function boardKey(board: readonly Cell[], toMove: Player): string {
  return `${board.join('')}${toMove}`;
}

/** Minimax with memoization; positive scores favour the AI at `aiPlayer`. */
function minimax(
  board: Board,
  toMove: Player,
  aiPlayer: Player,
  ply: number,
  memo: Map<string, number>,
  budget: { nodes: number },
): number {
  const key = boardKey(board, toMove);
  const cached = memo.get(key);
  if (cached !== undefined) return cached;
  budget.nodes += 1;

  const result = findWinner(board);
  if (result) {
    const score = result.player === aiPlayer ? WIN_SCORE - ply : ply - WIN_SCORE;
    memo.set(key, score);
    return score;
  }
  if (isBoardFull(board) || budget.nodes > HARD_EXHAUSTIVE_LIMIT) {
    memo.set(key, 0);
    return 0;
  }

  const cells = byPreference(availableCells(board));
  const maximizing = toMove === aiPlayer;
  let best = maximizing ? -Infinity : Infinity;
  for (const index of cells) {
    board[index] = toMove;
    const value = minimax(board, getOpponent(toMove), aiPlayer, ply + 1, memo, budget);
    board[index] = EMPTY;
    if (maximizing ? value > best : value < best) best = value;
  }
  memo.set(key, best);
  return best;
}

/** Perfect play: searches the whole game tree, so the AI never loses. */
function chooseHard(board: Board, player: Player): number | null {
  const cells = availableCells(board);
  if (cells.length === 0) return null;

  let bestIndex: number | null = null;
  let bestScore = -Infinity;
  // One memo per root decision: every candidate shares the same filled-cell depth, so
  // terminal scores stay comparable and the whole tree is explored only once.
  const memo = new Map<string, number>();
  const budget = { nodes: 0 };
  for (const index of byPreference(cells)) {
    board[index] = player;
    const score = minimax(board, getOpponent(player), player, 1, memo, budget);
    board[index] = EMPTY;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  }
  return bestIndex;
}

/**
 * Picks a legal cell for `player`. Never mutates the board and returns null for a
 * finished or full board. Easy is random, normal is heuristic, hard plays perfectly.
 */
export function chooseMove(
  board: readonly Cell[],
  player: Player,
  difficulty: Difficulty,
  options: AiOptions = {},
): number | null {
  if (findWinner(board) || isBoardFull(board)) return null;
  const work = cloneBoard(board);
  const random = options.random ?? Math.random;

  if (difficulty === 'easy') return chooseEasy(work, random);
  if (difficulty === 'hard') return chooseHard(work, player);
  return chooseNormal(work, player, random);
}

/* ------------------------------------------------------ persistence ---- */

export type GameMode = 'ai' | 'pvp';

export interface TicTacToeStats {
  /** Human wins against the computer. */
  wins: number;
  /** Human losses against the computer. */
  losses: number;
  /** Drawn games against the computer. */
  draws: number;
}

export interface TicTacToeSettings {
  mode: GameMode;
  difficulty: Difficulty;
  /** Human mark in AI mode; X always moves first. */
  humanMark: Player;
}

export const DEFAULT_STATS: TicTacToeStats = { wins: 0, losses: 0, draws: 0 };
export const DEFAULT_SETTINGS: TicTacToeSettings = {
  mode: 'ai',
  difficulty: 'normal',
  humanMark: PLAYER_X,
};

function sanitizeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export function sanitizeStats(value: unknown): TicTacToeStats {
  if (!value || typeof value !== 'object') return { ...DEFAULT_STATS };
  const record = value as Record<string, unknown>;
  return {
    wins: sanitizeCount(record.wins),
    losses: sanitizeCount(record.losses),
    draws: sanitizeCount(record.draws),
  };
}

export function sanitizeSettings(value: unknown): TicTacToeSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_SETTINGS };
  const record = value as Record<string, unknown>;
  return {
    mode: record.mode === 'pvp' ? 'pvp' : 'ai',
    difficulty: isDifficulty(record.difficulty) ? record.difficulty : DEFAULT_SETTINGS.difficulty,
    humanMark: record.humanMark === PLAYER_O ? PLAYER_O : PLAYER_X,
  };
}

export type GameResult = 'win' | 'loss' | 'draw';

export function recordResult(stats: TicTacToeStats, result: GameResult): TicTacToeStats {
  if (result === 'win') return { ...stats, wins: stats.wins + 1 };
  if (result === 'loss') return { ...stats, losses: stats.losses + 1 };
  return { ...stats, draws: stats.draws + 1 };
}

/** Maps a finished human-vs-AI game to a result; null while it is still playing. */
export function classifyAiResult(
  status: GameStatus,
  winner: Player | null,
  humanMark: Player,
): GameResult | null {
  if (status === 'playing') return null;
  if (status === 'draw') return 'draw';
  return winner === humanMark ? 'win' : 'loss';
}
