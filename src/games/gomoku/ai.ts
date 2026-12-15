import {
  BLACK,
  BOARD_SIZE,
  DIRECTIONS,
  EMPTY,
  WHITE,
  type Board,
  type Player,
  type Position,
} from './engine';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  hint: string;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  { id: 'easy', label: '简单', hint: '会挡住直接的五连，偶尔走闲棋' },
  { id: 'normal', label: '普通', hint: '会堵三、抢四，稳扎稳打' },
  { id: 'hard', label: '困难', hint: '多步搜索，擅长制造双重威胁' },
];

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

const N = BOARD_SIZE;
const TOTAL = N * N;
const CENTER_ROW = (N - 1) / 2;
const CENTER_COL = (N - 1) / 2;

/** Scores for a 5-cell window containing `stones` of one player and only empty cells otherwise. */
const POINT_SCORES = [0, 1, 14, 320, 15000, 1_000_000] as const;
/** Board evaluation scores for a 5-cell window without opponent stones. */
const EVAL_SCORES = [0, 2, 24, 420, 18000, 1_000_000] as const;
const WIN_SCORE = 10_000_000;
const EVAL_DEFENSE = 1.08;
const HOVER_RADIUS = 2;
const HARD_DEPTH = 4;
const HARD_ROOT_LIMIT = 12;
const HARD_NODE_LIMIT = 60000;

const WIN_DIRS: readonly (readonly [number, number])[] = DIRECTIONS;

export interface AiOptions {
  /** Random source in [0, 1); used only by the easy level. Defaults to Math.random. */
  random?: () => number;
}

function toFlat(board: Board): Int8Array {
  const flat = new Int8Array(TOTAL);
  for (let row = 0; row < N; row += 1) {
    const line = board[row]!;
    for (let col = 0; col < N; col += 1) flat[row * N + col] = line[col]!;
  }
  return flat;
}

function hasAnyStone(flat: Int8Array): boolean {
  for (let i = 0; i < TOTAL; i += 1) if (flat[i] !== EMPTY) return true;
  return false;
}

function centerIndex(): number {
  return Math.floor(CENTER_ROW) * N + Math.floor(CENTER_COL);
}

function hasFiveFlat(flat: Int8Array, row: number, col: number, player: Player): boolean {
  for (const [dr, dc] of WIN_DIRS) {
    let count = 1;
    for (const sign of [1, -1] as const) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (r >= 0 && r < N && c >= 0 && c < N && flat[r * N + c] === player) {
        count += 1;
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (count >= 5) return true;
  }
  return false;
}

function lineValue(flat: Int8Array, row: number, col: number, player: Player): number {
  if (row < 0 || row >= N || col < 0 || col >= N) return 2;
  const value = flat[row * N + col]!;
  if (value === player) return 1;
  if (value === EMPTY) return 0;
  return 2;
}

/**
 * Heuristic value of having `player` on (row, col): counts 5-cell windows through the cell
 * that contain no opponent stones or board edges.
 */
function pointScoreAt(flat: Int8Array, row: number, col: number, player: Player): number {
  let total = 0;
  for (const [dr, dc] of WIN_DIRS) {
    const line = new Int8Array(9);
    for (let offset = -4; offset <= 4; offset += 1) {
      line[offset + 4] =
        offset === 0 ? 1 : lineValue(flat, row + dr * offset, col + dc * offset, player);
    }
    for (let start = 0; start <= 4; start += 1) {
      let stones = 0;
      let blocked = false;
      for (let k = 0; k < 5; k += 1) {
        const v = line[start + k]!;
        if (v === 2) {
          blocked = true;
          break;
        }
        if (v === 1) stones += 1;
      }
      if (!blocked) total += POINT_SCORES[stones]!;
    }
  }
  return total;
}

/** Empty cells within Chebyshev distance `radius` of at least one stone, in row-major order. */
function collectCandidates(flat: Int8Array, radius: number): number[] {
  if (!hasAnyStone(flat)) return [centerIndex()];
  const marked = new Uint8Array(TOTAL);
  for (let row = 0; row < N; row += 1) {
    for (let col = 0; col < N; col += 1) {
      if (flat[row * N + col] === EMPTY) continue;
      const rMin = Math.max(0, row - radius);
      const rMax = Math.min(N - 1, row + radius);
      const cMin = Math.max(0, col - radius);
      const cMax = Math.min(N - 1, col + radius);
      for (let r = rMin; r <= rMax; r += 1) {
        for (let c = cMin; c <= cMax; c += 1) {
          const idx = r * N + c;
          if (flat[idx] === EMPTY) marked[idx] = 1;
        }
      }
    }
  }
  const result: number[] = [];
  for (let i = 0; i < TOTAL; i += 1) if (marked[i]) result.push(i);
  return result;
}

function findWinningMoves(flat: Int8Array, player: Player, candidates: number[]): number[] {
  const wins: number[] = [];
  for (const idx of candidates) {
    const row = Math.floor(idx / N);
    const col = idx % N;
    flat[idx] = player;
    const win = hasFiveFlat(flat, row, col, player);
    flat[idx] = EMPTY;
    if (win) wins.push(idx);
  }
  return wins;
}

interface ScoredMove {
  idx: number;
  score: number;
}

function centerBonus(row: number, col: number): number {
  const distance = Math.abs(row - CENTER_ROW) + Math.abs(col - CENTER_COL);
  return Math.max(0, 14 - distance) * 2;
}

/**
 * Scores each candidate by attack + defense potential and returns the best `limit` moves
 * ordered by descending score (ties keep row-major order).
 */
function orderMoves(
  flat: Int8Array,
  candidates: number[],
  player: Player,
  limit: number,
): number[] {
  const opponent: Player = player === BLACK ? WHITE : BLACK;
  const scored: ScoredMove[] = [];
  for (const idx of candidates) {
    if (flat[idx] !== EMPTY) continue;
    const row = Math.floor(idx / N);
    const col = idx % N;
    flat[idx] = player;
    const own = pointScoreAt(flat, row, col, player);
    flat[idx] = opponent;
    const defense = pointScoreAt(flat, row, col, opponent);
    flat[idx] = EMPTY;
    scored.push({ idx, score: own + defense * 0.9 + centerBonus(row, col) });
  }
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, limit).map((item) => item.idx);
}

/** All 5-cell windows on the board (rows, columns, both diagonals). */
const WINDOWS: readonly Int8Array[] = (() => {
  const windows: Int8Array[] = [];
  const push = (indices: number[]): void => {
    windows.push(Int8Array.from(indices));
  };
  for (let row = 0; row < N; row += 1) {
    for (let col = 0; col + 4 < N; col += 1) {
      push([0, 1, 2, 3, 4].map((k) => row * N + col + k));
    }
  }
  for (let col = 0; col < N; col += 1) {
    for (let row = 0; row + 4 < N; row += 1) {
      push([0, 1, 2, 3, 4].map((k) => (row + k) * N + col));
    }
  }
  for (let row = 0; row + 4 < N; row += 1) {
    for (let col = 0; col + 4 < N; col += 1) {
      push([0, 1, 2, 3, 4].map((k) => (row + k) * N + col + k));
    }
  }
  for (let row = 0; row + 4 < N; row += 1) {
    for (let col = 4; col < N; col += 1) {
      push([0, 1, 2, 3, 4].map((k) => (row + k) * N + col - k));
    }
  }
  return windows;
})();

function evaluateBoard(flat: Int8Array, aiPlayer: Player): number {
  const opponent: Player = aiPlayer === BLACK ? WHITE : BLACK;
  let aiScore = 0;
  let opponentScore = 0;
  for (const window of WINDOWS) {
    let aiStones = 0;
    let opponentStones = 0;
    for (let k = 0; k < 5; k += 1) {
      const value = flat[window[k]!]!;
      if (value === aiPlayer) aiStones += 1;
      else if (value === opponent) opponentStones += 1;
    }
    if (aiStones > 0 && opponentStones > 0) continue;
    if (aiStones > 0) aiScore += EVAL_SCORES[aiStones]!;
    else if (opponentStones > 0) opponentScore += EVAL_SCORES[opponentStones]!;
  }
  return aiScore - opponentScore * EVAL_DEFENSE;
}

interface SearchContext {
  flat: Int8Array;
  ai: Player;
  nodes: number;
  maxDepth: number;
}

/** Fixed-perspective alpha-beta (positive values favour the AI). */
function search(
  ctx: SearchContext,
  player: Player,
  depth: number,
  alpha: number,
  beta: number,
): number {
  ctx.nodes += 1;
  if (ctx.nodes > HARD_NODE_LIMIT) return evaluateBoard(ctx.flat, ctx.ai);

  const candidates = collectCandidates(ctx.flat, HOVER_RADIUS);
  if (candidates.length === 0) return 0;
  const moves = orderMoves(ctx.flat, candidates, player, depth >= 3 ? 10 : 8);
  if (moves.length === 0) return 0;

  const maximizing = player === ctx.ai;
  const opponent: Player = player === BLACK ? WHITE : BLACK;
  let best = maximizing ? -Infinity : Infinity;
  const ply = ctx.maxDepth - depth + 1;

  for (const idx of moves) {
    const row = Math.floor(idx / N);
    const col = idx % N;
    ctx.flat[idx] = player;
    let value: number;
    if (hasFiveFlat(ctx.flat, row, col, player)) {
      value = maximizing ? WIN_SCORE - ply : -(WIN_SCORE - ply);
    } else if (depth <= 1) {
      value = evaluateBoard(ctx.flat, ctx.ai);
    } else {
      value = search(ctx, opponent, depth - 1, alpha, beta);
    }
    ctx.flat[idx] = EMPTY;

    if (maximizing) {
      if (value > best) best = value;
      if (best > alpha) alpha = best;
    } else {
      if (value < best) best = value;
      if (best < beta) beta = best;
    }
    if (alpha >= beta) break;
  }
  return best;
}

function toPosition(idx: number): Position {
  return { row: Math.floor(idx / N), col: idx % N };
}

function chooseHard(
  flat: Int8Array,
  player: Player,
  candidates: number[],
  opponent: Player,
): Position | null {
  const rootMoves = orderMoves(flat, candidates, player, HARD_ROOT_LIMIT);
  if (rootMoves.length === 0) return null;

  let bestIdx = rootMoves[0]!;
  let bestScore = -Infinity;

  for (const idx of rootMoves) {
    const row = Math.floor(idx / N);
    const col = idx % N;
    flat[idx] = player;
    const ctx: SearchContext = { flat, ai: player, nodes: 0, maxDepth: HARD_DEPTH };
    let score: number;
    if (hasFiveFlat(flat, row, col, player)) {
      score = WIN_SCORE;
    } else {
      score = search(
        ctx,
        opponent,
        HARD_DEPTH - 1,
        bestScore === -Infinity ? -Infinity : bestScore,
        Infinity,
      );
    }
    flat[idx] = EMPTY;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  }
  return toPosition(bestIdx);
}

function chooseEasy(
  flat: Int8Array,
  player: Player,
  opponent: Player,
  random: () => number,
): Position | null {
  let candidates = collectCandidates(flat, 1);
  if (candidates.length === 0) candidates = collectCandidates(flat, HOVER_RADIUS);
  if (candidates.length === 0) return null;

  const scored: ScoredMove[] = [];
  for (const idx of candidates) {
    const row = Math.floor(idx / N);
    const col = idx % N;
    flat[idx] = player;
    const own = pointScoreAt(flat, row, col, player);
    flat[idx] = opponent;
    const defense = pointScoreAt(flat, row, col, opponent);
    flat[idx] = EMPTY;
    // Easy level defends loosely and picks randomly among close alternatives.
    scored.push({ idx, score: own + defense * 0.45 + centerBonus(row, col) * 0.5 });
  }
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const bestScore = scored[0]!.score;
  const pool = scored.filter((item) => item.score >= bestScore * 0.62).slice(0, 3);
  const pick = Math.min(pool.length - 1, Math.floor(random() * pool.length));
  return toPosition(pool[Math.max(0, pick)]!.idx);
}

/**
 * Picks a move for `player`. Never mutates `board`. Returns null when the board is full.
 * All levels take an immediate win and block an immediate opponent five first.
 */
export function chooseMove(
  board: Board,
  player: Player,
  difficulty: Difficulty,
  options: AiOptions = {},
): Position | null {
  const flat = toFlat(board);
  if (!hasAnyStone(flat)) return toPosition(centerIndex());

  const candidates = collectCandidates(flat, HOVER_RADIUS);
  if (candidates.length === 0) return null;
  const opponent: Player = player === BLACK ? WHITE : BLACK;

  const wins = findWinningMoves(flat, player, candidates);
  if (wins.length > 0) return toPosition(wins[0]!);

  const threats = findWinningMoves(flat, opponent, candidates);
  if (threats.length > 0) {
    const block = orderMoves(flat, threats, player, 1)[0];
    return block === undefined ? null : toPosition(block);
  }

  if (difficulty === 'easy') {
    return chooseEasy(flat, player, opponent, options.random ?? Math.random);
  }

  if (difficulty === 'normal') {
    const best = orderMoves(flat, candidates, player, 1)[0];
    return best === undefined ? null : toPosition(best);
  }

  return chooseHard(flat, player, candidates, opponent);
}
