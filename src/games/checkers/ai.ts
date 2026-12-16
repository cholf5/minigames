/**
 * Checkers opponents. Pure and deterministic apart from the injected random source used
 * by the easy level, so tests can replay every decision.
 *
 * - easy: a uniformly random legal move (captures are still forced by the rules).
 * - normal: alpha-beta search, three plies.
 * - hard: alpha-beta search, six plies, with a node budget so it returns quickly.
 *
 * The search is synchronous and short; the UI runs it after a short "thinking" delay so
 * the board has already painted the player's move.
 */

import {
  RED,
  WHITE,
  type Cell,
  type Move,
  type Player,
  applyMoveToBoard,
  cloneMove,
  generateMoves,
  getOpponent,
  isKing,
  moveKey,
  promoteCell,
  squareCol,
  squareRow,
  moveTo,
} from './engine';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  hint: string;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  { id: 'easy', label: '简单', hint: '随机挑一步合法走法，偶尔会送子' },
  { id: 'normal', label: '普通', hint: '会算三步，懂得保子与抓机会' },
  { id: 'hard', label: '困难', hint: '搜得更深，设下连环陷阱，很难对付' },
];

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export interface AiOptions {
  /** Random source in [0, 1); used by the easy level only. Defaults to Math.random. */
  random?: () => number;
}

const WIN_SCORE = 100_000;
const MAN_VALUE = 100;
const KING_VALUE = 168;
const NORMAL_DEPTH = 3;
const NORMAL_NODE_LIMIT = 14_000;
const HARD_DEPTH = 6;
const HARD_NODE_LIMIT = 60_000;

function cloneMoves(moves: readonly Move[]): Move[] {
  return moves.map(cloneMove);
}

/** Material + advancement + back-row safety + central control, from `ai`'s side. */
export function evaluateBoard(board: readonly Cell[], ai: Player): number {
  let score = 0;
  for (let square = 0; square < board.length; square += 1) {
    const cell = board[square] ?? 0;
    if (cell === 0) continue;
    const owner: Player = cell === 1 || cell === 2 ? RED : WHITE;
    const row = squareRow(square);
    const col = squareCol(square);
    let value = isKing(cell) ? KING_VALUE : MAN_VALUE;
    if (!isKing(cell)) {
      // Men are worth more the closer they are to promotion.
      value += (owner === RED ? 7 - row : row) * 4;
      const backRow = owner === RED ? 7 : 0;
      if (row === backRow) value += 6;
    }
    // Central squares keep more options open; edges are slightly cramped.
    value += (3.5 - Math.abs(col - 3.5)) * 2;
    score += owner === ai ? value : -value;
  }
  return score;
}

function moveHeuristic(board: readonly Cell[], move: Move): number {
  const landing = moveTo(move);
  const piece = board[move.from] ?? 0;
  const promotes = promoteCell(piece, landing) !== piece;
  const centrality = 3.5 - Math.abs(squareCol(landing) - 3.5);
  return move.captured.length * 100 + (promotes ? 45 : 0) + centrality;
}

function orderMoves(board: readonly Cell[], moves: readonly Move[]): Move[] {
  return [...moves].sort(
    (left, right) =>
      moveHeuristic(board, right) - moveHeuristic(board, left) ||
      moveKey(left).localeCompare(moveKey(right)),
  );
}

interface SearchContext {
  ai: Player;
  nodes: number;
  nodeLimit: number;
}

/** Fixed-perspective alpha-beta: positive values favour `ctx.ai`. */
function search(
  board: readonly Cell[],
  toMove: Player,
  depth: number,
  ply: number,
  alpha: number,
  beta: number,
  ctx: SearchContext,
): number {
  ctx.nodes += 1;
  if (ctx.nodes > ctx.nodeLimit) return evaluateBoard(board, ctx.ai);

  const moves = generateMoves(board, toMove);
  if (moves.length === 0) {
    return toMove === ctx.ai ? -(WIN_SCORE - ply) : WIN_SCORE - ply;
  }
  if (depth <= 0) return evaluateBoard(board, ctx.ai);

  const ordered = orderMoves(board, moves);
  const maximizing = toMove === ctx.ai;
  const opponent = getOpponent(toMove);
  let best = maximizing ? -Infinity : Infinity;

  for (const move of ordered) {
    const child = applyMoveToBoard(board, move);
    const value = search(child, opponent, depth - 1, ply + 1, alpha, beta, ctx);
    if (maximizing) {
      if (value > best) best = value;
      if (best > alpha) alpha = best;
    } else {
      if (value < best) best = value;
      if (best < beta) beta = best;
    }
    if (beta <= alpha) break;
  }
  return best;
}

function chooseWithSearch(
  board: readonly Cell[],
  player: Player,
  depth: number,
  nodeLimit: number,
): Move | null {
  const moves = generateMoves(board, player);
  if (moves.length === 0) return null;
  const ordered = orderMoves(board, moves);
  const opponent = getOpponent(player);
  const ctx: SearchContext = { ai: player, nodes: 0, nodeLimit };

  let bestMove = ordered[0]!;
  let bestScore = -Infinity;
  let alpha = -Infinity;
  for (const move of ordered) {
    const child = applyMoveToBoard(board, move);
    const value = search(child, opponent, depth - 1, 1, alpha, Infinity, ctx);
    if (value > bestScore) {
      bestScore = value;
      bestMove = move;
    }
    if (value > alpha) alpha = value;
  }
  return cloneMove(bestMove);
}

function chooseEasy(moves: readonly Move[], random: () => number): Move {
  const index = Math.min(moves.length - 1, Math.max(0, Math.floor(random() * moves.length)));
  return cloneMove(moves[index]!);
}

/**
 * Picks a legal move for `player`. Never mutates the board and returns null when the
 * side has no legal move. Every level returns a complete forced jump chain.
 */
export function chooseMove(
  board: readonly Cell[],
  player: Player,
  difficulty: Difficulty,
  options: AiOptions = {},
): Move | null {
  const moves = generateMoves(board, player);
  if (moves.length === 0) return null;
  const random = options.random ?? Math.random;

  if (difficulty === 'easy') return chooseEasy(moves, random);
  if (difficulty === 'hard') {
    return chooseWithSearch(board, player, HARD_DEPTH, HARD_NODE_LIMIT);
  }
  return chooseWithSearch(board, player, NORMAL_DEPTH, NORMAL_NODE_LIMIT);
}

/** Legal moves for `player` as a fresh array (used by tests and the hint UI). */
export function legalMovesFor(board: readonly Cell[], player: Player): Move[] {
  return cloneMoves(generateMoves(board, player));
}
