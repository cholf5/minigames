/**
 * Reversi AI: three levels sharing one positional/mobility evaluation.
 *
 * Easy plays mostly random moves. Normal runs a two-ply search. Hard runs an
 * iterative-deepening alpha-beta search with a node and time budget, which keeps every
 * move responsive even on phones (and runs inside a worker from the UI).
 *
 * Pure module: no DOM, storage or sound access.
 */

import {
  BOARD_SIZE,
  DIRECTIONS,
  EMPTY,
  getOpponent,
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
  { id: 'easy', label: '简单', hint: '随手落子，适合熟悉规则' },
  { id: 'normal', label: '普通', hint: '兼顾位置与翻子机会' },
  { id: 'hard', label: '困难', hint: '多步搜索，提前布局角位' },
];

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

/** Message posted from the UI to the AI worker. */
export interface AiRequest {
  requestId: number;
  /** Row-major board values. */
  cells: number[];
  player: Player;
  difficulty: Difficulty;
}

/** Message posted back by the AI worker. */
export interface AiResponse {
  requestId: number;
  move: Position | null;
}

export interface AiOptions {
  /** Random source in [0, 1), used by the easy level. */
  random?: () => number;
  /** Hard/normal search budget. */
  timeLimitMs?: number;
  nodeLimit?: number;
  /** Maximum searched plies; hard defaults to 4. */
  maxDepth?: number;
}

const N = BOARD_SIZE;
const TOTAL = N * N;
const WIN_SCORE = 1_000_000;
const DEFAULT_TIME_MS = 300;
const DEFAULT_NODE_LIMIT = 45_000;
const DEFAULT_MAX_DEPTH = 4;

/** Classic positional table; corners are gold, X- and C-squares are traps. */
const WEIGHTS: readonly number[] = [
  100, -25, 10, 5, 5, 10, -25, 100, -25, -50, -2, -2, -2, -2, -50, -25, 10, -2, 1, 1, 1, 1, -2, 10,
  5, -2, 1, 0, 0, 1, -2, 5, 5, -2, 1, 0, 0, 1, -2, 5, 10, -2, 1, 1, 1, 1, -2, 10, -25, -50, -2, -2,
  -2, -2, -50, -25, 100, -25, 10, 5, 5, 10, -25, 100,
];

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function toFlat(board: Board): Int8Array {
  const flat = new Int8Array(TOTAL);
  for (let row = 0; row < N; row += 1) {
    const line = board[row]!;
    for (let col = 0; col < N; col += 1) flat[row * N + col] = line[col]!;
  }
  return flat;
}

/** Indices of the opponent discs captured by `player` at `index`; empty when illegal. */
function flipsAt(flat: Int8Array, index: number, player: Player): number[] {
  if (flat[index] !== EMPTY) return [];
  const opponent = getOpponent(player);
  const row = Math.floor(index / N);
  const col = index % N;
  const flips: number[] = [];
  for (const [dr, dc] of DIRECTIONS) {
    const line: number[] = [];
    let r = row + dr;
    let c = col + dc;
    while (r >= 0 && r < N && c >= 0 && c < N && flat[r * N + c] === opponent) {
      line.push(r * N + c);
      r += dr;
      c += dc;
    }
    if (line.length > 0 && r >= 0 && r < N && c >= 0 && c < N && flat[r * N + c] === player) {
      for (const cell of line) flips.push(cell);
    }
  }
  return flips;
}

function flatMoves(flat: Int8Array, player: Player): number[] {
  const moves: number[] = [];
  for (let index = 0; index < TOTAL; index += 1) {
    if (flat[index] !== EMPTY) continue;
    if (flipsAt(flat, index, player).length > 0) moves.push(index);
  }
  return moves;
}

function applyFlat(flat: Int8Array, index: number, player: Player): number[] {
  const flips = flipsAt(flat, index, player);
  if (flips.length === 0) return flips;
  flat[index] = player;
  for (const cell of flips) flat[cell] = player;
  return flips;
}

function undoFlat(flat: Int8Array, index: number, player: Player, flips: number[]): void {
  flat[index] = EMPTY;
  const opponent = getOpponent(player);
  for (const cell of flips) flat[cell] = opponent;
}

/** Orders legal moves by positional value, corners and high-value edges first. */
function orderMoves(flat: Int8Array, moves: readonly number[], player: Player): number[] {
  const scored = moves.map((index) => ({
    index,
    score: WEIGHTS[index]! * 4 + flipsAt(flat, index, player).length,
  }));
  scored.sort((left, right) => right.score - left.score || left.index - right.index);
  return scored.map((item) => item.index);
}

/** Static evaluation from the AI's point of view: position + mobility + discs. */
function evaluate(flat: Int8Array, ai: Player): number {
  const opponent = getOpponent(ai);
  let mine = 0;
  let theirs = 0;
  let position = 0;
  for (let index = 0; index < TOTAL; index += 1) {
    const value = flat[index];
    if (value === ai) {
      mine += 1;
      position += WEIGHTS[index]!;
    } else if (value === opponent) {
      theirs += 1;
      position -= WEIGHTS[index]!;
    }
  }
  const empties = TOTAL - mine - theirs;
  const mobility = flatMoves(flat, ai).length - flatMoves(flat, opponent).length;
  const mobilityWeight = empties <= 16 ? 4 : 11;
  const discWeight = empties <= 12 ? 5 : empties <= 28 ? 1 : 0.3;
  return position * 1.2 + mobility * mobilityWeight + (mine - theirs) * discWeight;
}

/** Final disc-count score with a decidable margin for the search. */
function endScore(flat: Int8Array, ai: Player): number {
  const opponent = getOpponent(ai);
  let mine = 0;
  let theirs = 0;
  for (let index = 0; index < TOTAL; index += 1) {
    if (flat[index] === ai) mine += 1;
    else if (flat[index] === opponent) theirs += 1;
  }
  if (mine === theirs) return 0;
  return mine > theirs ? WIN_SCORE + (mine - theirs) : -WIN_SCORE + (mine - theirs);
}

interface SearchContext {
  flat: Int8Array;
  ai: Player;
  nodes: number;
  nodeLimit: number;
  deadline: number;
  aborted: boolean;
}

function search(
  ctx: SearchContext,
  player: Player,
  depth: number,
  alpha: number,
  beta: number,
): number {
  ctx.nodes += 1;
  if (ctx.nodes > ctx.nodeLimit || now() > ctx.deadline) {
    ctx.aborted = true;
    return evaluate(ctx.flat, ctx.ai);
  }

  const moves = flatMoves(ctx.flat, player);
  if (moves.length === 0) {
    const opponent = getOpponent(player);
    if (flatMoves(ctx.flat, opponent).length === 0) return endScore(ctx.flat, ctx.ai);
    if (depth <= 0) return evaluate(ctx.flat, ctx.ai);
    return search(ctx, opponent, depth - 1, alpha, beta);
  }
  if (depth <= 0) return evaluate(ctx.flat, ctx.ai);

  const ordered = orderMoves(ctx.flat, moves, player);
  const maximizing = player === ctx.ai;
  let best = maximizing ? -Infinity : Infinity;
  for (const index of ordered) {
    const flips = applyFlat(ctx.flat, index, player);
    const value = search(ctx, getOpponent(player), depth - 1, alpha, beta);
    undoFlat(ctx.flat, index, player, flips);
    if (ctx.aborted) return evaluate(ctx.flat, ctx.ai);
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

/** Iterative-deepening root search; returns the best index found before the budget ends. */
function chooseSearch(
  flat: Int8Array,
  player: Player,
  limits: { timeLimitMs: number; nodeLimit: number; maxDepth: number },
): number {
  const moves = flatMoves(flat, player);
  if (moves.length === 0) return -1;

  const ctx: SearchContext = {
    flat,
    ai: player,
    nodes: 0,
    nodeLimit: limits.nodeLimit,
    deadline: now() + limits.timeLimitMs,
    aborted: false,
  };
  let ordered = orderMoves(flat, moves, player);
  let best = ordered[0]!;

  for (let depth = 2; depth <= limits.maxDepth; depth += 2) {
    let bestAtDepth = ordered[0]!;
    let bestScore = -Infinity;
    let alpha = -Infinity;
    for (const index of ordered) {
      const flips = applyFlat(flat, index, player);
      const score = search(ctx, getOpponent(player), depth - 1, alpha, Infinity);
      undoFlat(flat, index, player, flips);
      if (ctx.aborted) break;
      if (score > bestScore) {
        bestScore = score;
        bestAtDepth = index;
        if (score > alpha) alpha = score;
      }
    }
    if (!ctx.aborted) {
      best = bestAtDepth;
      // Search the previous best first next time around.
      ordered = [bestAtDepth, ...ordered.filter((index) => index !== bestAtDepth)];
      if (bestScore >= WIN_SCORE) break;
    }
    if (ctx.aborted || now() > ctx.deadline || ctx.nodes > ctx.nodeLimit) break;
  }
  return best;
}

function chooseEasy(moves: readonly number[], random: () => number): number {
  // Sometimes grabs the most valuable cell, otherwise picks any legal move.
  if (random() < 0.35) {
    let best = moves[0]!;
    for (const index of moves) {
      if (WEIGHTS[index]! > WEIGHTS[best]!) best = index;
    }
    return best;
  }
  const pick = Math.min(moves.length - 1, Math.max(0, Math.floor(random() * moves.length)));
  return moves[pick]!;
}

/**
 * Picks a legal move for `player` without mutating `board`.
 * Returns null when the side to move has no legal move.
 */
export function chooseMove(
  board: Board,
  player: Player,
  difficulty: Difficulty,
  options: AiOptions = {},
): Position | null {
  const flat = toFlat(board);
  const moves = flatMoves(flat, player);
  if (moves.length === 0) return null;

  let index: number;
  if (difficulty === 'easy') {
    index = chooseEasy(moves, options.random ?? Math.random);
  } else if (difficulty === 'normal') {
    index = chooseSearch(flat, player, {
      timeLimitMs: options.timeLimitMs ?? 120,
      nodeLimit: options.nodeLimit ?? 8_000,
      maxDepth: 2,
    });
  } else {
    index = chooseSearch(flat, player, {
      timeLimitMs: options.timeLimitMs ?? DEFAULT_TIME_MS,
      nodeLimit: options.nodeLimit ?? DEFAULT_NODE_LIMIT,
      maxDepth: Math.max(2, options.maxDepth ?? DEFAULT_MAX_DEPTH),
    });
  }
  if (index < 0 || flat[index] !== EMPTY) {
    index = moves[0]!;
  }
  return { row: Math.floor(index / N), col: index % N };
}
