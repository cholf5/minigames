/**
 * Chess opponents. Pure and deterministic apart from the injectable random source used by
 * the easy level, so tests can replay every decision.
 *
 * - easy: a uniformly random legal move.
 * - normal: two-ply alpha-beta with a quiescence search for captures.
 * - hard: iterative-deepening alpha-beta (up to four plies) plus quiescence, protected by
 *   node and time budgets so a phone never waits long. The UI additionally runs it inside a
 *   worker, keeping the board responsive.
 *
 * Evaluation combines material, piece-square placement, the bishop pair and mobility.
 */

import {
  BISHOP,
  EMPTY,
  KING,
  KNIGHT,
  PAWN,
  QUEEN,
  ROOK,
  generateLegalMoves,
  generatePseudoMoves,
  getOpponent,
  isInCheck,
  makeMove,
  pieceColor,
  pieceType,
  squareCol,
  squareRow,
  type Cell,
  type Color,
  type Move,
  type PieceType,
  type Position,
} from './engine';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  hint: string;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  { id: 'easy', label: '简单', hint: '随机走一步合法棋，适合熟悉规则' },
  { id: 'normal', label: '普通', hint: '两步搜索，会吃子、保护棋子并寻找将军' },
  { id: 'hard', label: '困难', hint: '多步搜索与吃子延伸，重视子力与位置' },
];

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export interface AiOptions {
  /** Random source in [0, 1); used by the easy level only. Defaults to Math.random. */
  random?: () => number;
  /** Soft wall-clock budget for normal/hard searches. */
  timeLimitMs?: number;
  /** Hard cap on evaluated nodes for normal/hard searches. */
  nodeLimit?: number;
  /** Deepest full-width ply. Normal defaults to 2, hard to 4. */
  maxDepth?: number;
}

/** Message posted from the UI to the AI worker. */
export interface AiRequest {
  requestId: number;
  position: Position;
  difficulty: Difficulty;
}

/** Message posted back by the AI worker. */
export interface AiResponse {
  requestId: number;
  move: Move | null;
}

const MATE_SCORE = 10_000_000;
const MATE_THRESHOLD = MATE_SCORE - 1_000;
const DEFAULT_NORMAL_DEPTH = 2;
const DEFAULT_HARD_DEPTH = 4;
const DEFAULT_NORMAL_TIME_MS = 260;
const DEFAULT_HARD_TIME_MS = 520;
const DEFAULT_NORMAL_NODES = 22_000;
const DEFAULT_HARD_NODES = 90_000;
const MAX_QUIESCENCE_PLIES = 4;

export const PIECE_VALUES: Readonly<Record<PieceType, number>> = {
  [PAWN]: 100,
  [KNIGHT]: 320,
  [BISHOP]: 330,
  [ROOK]: 500,
  [QUEEN]: 900,
  [KING]: 0,
};

// Tables are written with rank 8 first (matching square index 0 = a8) for White.
const PAWN_TABLE: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10,
  25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10,
  10, 5, 0, 0, 0, 0, 0, 0, 0, 0,
];

const KNIGHT_TABLE: readonly number[] = [
  -50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0,
  -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5,
  -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50,
];

const BISHOP_TABLE: readonly number[] = [
  -20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10,
  -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10,
  -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20,
];

const ROOK_TABLE: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0,
  0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5,
  5, 0, 0, 0,
];

const QUEEN_TABLE: readonly number[] = [
  -20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5,
  0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0,
  -10, -20, -10, -10, -5, -5, -10, -10, -20,
];

const KING_TABLE: readonly number[] = [
  -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40,
  -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30,
  -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0,
  10, 30, 20,
];

const PIECE_TABLES: Readonly<Record<PieceType, readonly number[]>> = {
  [PAWN]: PAWN_TABLE,
  [KNIGHT]: KNIGHT_TABLE,
  [BISHOP]: BISHOP_TABLE,
  [ROOK]: ROOK_TABLE,
  [QUEEN]: QUEEN_TABLE,
  [KING]: KING_TABLE,
};

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Piece-square bonus for a white piece; black pieces mirror the table vertically. */
export function positionBonus(type: PieceType, color: Color, square: number): number {
  const row = squareRow(square);
  const col = squareCol(square);
  const index = color === 'white' ? row * 8 + col : (7 - row) * 8 + col;
  return PIECE_TABLES[type][index] ?? 0;
}

function bishopPairCount(board: readonly Cell[], color: Color): number {
  let count = 0;
  for (const cell of board) {
    if (pieceColor(cell) === color && pieceType(cell) === BISHOP) count += 1;
  }
  return count;
}

/** Static evaluation from White's point of view (positive favours White). */
export function evaluatePosition(position: Position): number {
  let score = 0;
  for (let square = 0; square < position.board.length; square += 1) {
    const cell = position.board[square]!;
    if (cell === EMPTY) continue;
    const color = pieceColor(cell)!;
    const type = pieceType(cell);
    const value = PIECE_VALUES[type] + positionBonus(type, color, square);
    score += color === 'white' ? value : -value;
  }
  if (bishopPairCount(position.board, 'white') >= 2) score += 26;
  if (bishopPairCount(position.board, 'black') >= 2) score -= 26;

  // Mobility: how many pseudo-legal moves each side has. Cheap enough at this depth.
  const whiteMoves = generatePseudoMoves({ ...position, current: 'white' }).length;
  const blackMoves = generatePseudoMoves({ ...position, current: 'black' }).length;
  score += (whiteMoves - blackMoves) * 2;

  return score;
}

/** Negamax evaluation: positive values favour the side to move. */
export function evaluateForSideToMove(position: Position): number {
  const score = evaluatePosition(position);
  return position.current === 'white' ? score : -score;
}

function moveOrderScore(move: Move): number {
  let score = 0;
  if (move.captured !== EMPTY) {
    score += 10 * PIECE_VALUES[pieceType(move.captured)] - PIECE_VALUES[pieceType(move.piece)];
  }
  if (move.promotion) score += PIECE_VALUES[QUEEN];
  if (move.castle) score += 40;
  return score;
}

function orderMoves(moves: readonly Move[]): Move[] {
  return [...moves].sort((left, right) => moveOrderScore(right) - moveOrderScore(left));
}

interface SearchContext {
  nodes: number;
  nodeLimit: number;
  deadline: number;
  stop: boolean;
}

function shouldStop(ctx: SearchContext): boolean {
  if (ctx.stop) return true;
  ctx.nodes += 1;
  if (ctx.nodes >= ctx.nodeLimit) {
    ctx.stop = true;
    return true;
  }
  if ((ctx.nodes & 127) === 0 && now() >= ctx.deadline) {
    ctx.stop = true;
    return true;
  }
  return false;
}

function quiescence(
  position: Position,
  alpha: number,
  beta: number,
  depth: number,
  ctx: SearchContext,
): number {
  if (shouldStop(ctx)) return evaluateForSideToMove(position);
  const inCheck = isInCheck(position);
  const moves = generateLegalMoves(position);
  if (moves.length === 0) {
    return inCheck ? -(MATE_SCORE - 1) : 0;
  }

  let best = -Infinity;
  let currentAlpha = alpha;
  if (!inCheck) {
    const standPat = evaluateForSideToMove(position);
    if (standPat >= beta) return standPat;
    if (standPat > currentAlpha) currentAlpha = standPat;
    best = standPat;
    if (depth >= MAX_QUIESCENCE_PLIES) return currentAlpha;
  }

  const candidates = inCheck
    ? orderMoves(moves)
    : orderMoves(moves.filter((move) => move.captured !== EMPTY || move.promotion));
  if (candidates.length === 0) return currentAlpha;

  for (const move of candidates) {
    const value = -quiescence(makeMove(position, move), -beta, -currentAlpha, depth + 1, ctx);
    if (ctx.stop) return best === -Infinity ? currentAlpha : best;
    if (value > best) best = value;
    if (value > currentAlpha) currentAlpha = value;
    if (currentAlpha >= beta) break;
  }
  return currentAlpha;
}

function negamax(
  position: Position,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
  ctx: SearchContext,
): number {
  if (shouldStop(ctx)) return evaluateForSideToMove(position);
  const moves = generateLegalMoves(position);
  if (moves.length === 0) {
    return isInCheck(position) ? -(MATE_SCORE - ply) : 0;
  }
  if (depth <= 0) return quiescence(position, alpha, beta, 0, ctx);

  let currentAlpha = alpha;
  let best = -Infinity;
  for (const move of orderMoves(moves)) {
    const value = -negamax(makeMove(position, move), depth - 1, -beta, -currentAlpha, ply + 1, ctx);
    if (ctx.stop) break;
    if (value > best) best = value;
    if (value > currentAlpha) currentAlpha = value;
    if (currentAlpha >= beta) break;
  }
  return best === -Infinity ? currentAlpha : best;
}

interface RootResult {
  move: Move;
  score: number;
}

function searchAtDepth(position: Position, depth: number, ctx: SearchContext): RootResult | null {
  const moves = orderMoves(generateLegalMoves(position));
  if (moves.length === 0) return null;
  let bestMove = moves[0]!;
  let bestScore = -Infinity;
  let alpha = -Infinity;

  for (const move of moves) {
    const value = -negamax(makeMove(position, move), depth - 1, -Infinity, -alpha, 1, ctx);
    if (ctx.stop) return null;
    if (value > bestScore) {
      bestScore = value;
      bestMove = move;
    }
    if (value > alpha) alpha = value;
  }
  return { move: bestMove, score: bestScore };
}

function chooseEasy(position: Position, random: () => number): Move | null {
  const moves = generateLegalMoves(position);
  if (moves.length === 0) return null;
  const index = Math.min(moves.length - 1, Math.max(0, Math.floor(random() * moves.length)));
  return moves[index]!;
}

function chooseWithSearch(
  position: Position,
  difficulty: Difficulty,
  options: AiOptions,
): Move | null {
  const legal = generateLegalMoves(position);
  if (legal.length === 0) return null;
  const hard = difficulty === 'hard';
  const maxDepth = options.maxDepth ?? (hard ? DEFAULT_HARD_DEPTH : DEFAULT_NORMAL_DEPTH);
  const ctx: SearchContext = {
    nodes: 0,
    nodeLimit: options.nodeLimit ?? (hard ? DEFAULT_HARD_NODES : DEFAULT_NORMAL_NODES),
    deadline:
      now() + (options.timeLimitMs ?? (hard ? DEFAULT_HARD_TIME_MS : DEFAULT_NORMAL_TIME_MS)),
    stop: false,
  };

  let best: Move | null = null;
  for (let depth = 1; depth <= Math.max(1, maxDepth); depth += 1) {
    const result = searchAtDepth(position, depth, ctx);
    if (!result) break;
    best = result.move;
    if (result.score >= MATE_THRESHOLD) break;
    if (now() >= ctx.deadline) break;
  }
  return best ?? legal[0]!;
}

/**
 * Picks a legal move for the side to move. Never mutates the position and returns null when
 * the game is already over. Every level returns a move from the engine's legal list.
 */
export function chooseMove(
  position: Position,
  difficulty: Difficulty,
  options: AiOptions = {},
): Move | null {
  const legal = generateLegalMoves(position);
  if (legal.length === 0) return null;
  if (difficulty === 'easy') return chooseEasy(position, options.random ?? Math.random);
  const move = chooseWithSearch(position, difficulty, options);
  return move &&
    legal.some(
      (candidate) =>
        candidate.from === move.from &&
        candidate.to === move.to &&
        candidate.promotion === move.promotion,
    )
    ? move
    : legal[0]!;
}

/** Legal moves for the side to move as a fresh array (tests, hints). */
export function legalMovesFor(position: Position): Move[] {
  return generateLegalMoves(position);
}

/** Small helper for UIs: the opponent of the side to move, ready for status labels. */
export function sideName(color: Color): string {
  return color === 'white' ? '白方' : '黑方';
}

export function opponentOf(color: Color): Color {
  return getOpponent(color);
}
