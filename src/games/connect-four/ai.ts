import { COLS, DIRECTIONS, EMPTY, RED, ROWS, YELLOW, type Board, type Player } from './engine';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  hint: string;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  { id: 'easy', label: '简单', hint: '随性落子，偶尔会漏掉防守' },
  { id: 'normal', label: '普通', hint: '会抢连四、堵三连，稳扎稳打' },
  { id: 'hard', label: '困难', hint: '多步搜索，擅长制造双重威胁' },
];

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

const N = COLS;
const TOTAL = COLS * ROWS;
const WIN_SCORE = 1_000_000;
const EVAL_DEFENSE = 1.12;
/** Scores for a four-window containing only one player's stones (1–4). */
const WINDOW_SCORES = [0, 3, 30, 380, 100_000] as const;
const CENTER_WEIGHTS = [0, 1, 2, 3, 2, 1, 0] as const;
const NORMAL_DEPTH = 3;
const NORMAL_NODE_LIMIT = 12_000;
const HARD_DEPTH = 6;
const HARD_NODE_LIMIT = 90_000;

export interface AiOptions {
  /** Random source in [0, 1); used only by the easy level. Defaults to Math.random. */
  random?: () => number;
}

/** All 69 four-cell windows (horizontal, vertical, both diagonals) as flat indices. */
const WINDOWS: readonly Int8Array[] = (() => {
  const windows: Int8Array[] = [];
  const push = (indices: number[]): void => {
    windows.push(Int8Array.from(indices));
  };
  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col + 3 < COLS; col += 1) {
      push([0, 1, 2, 3].map((k) => row * N + col + k));
    }
  }
  for (let col = 0; col < COLS; col += 1) {
    for (let row = 0; row + 3 < ROWS; row += 1) {
      push([0, 1, 2, 3].map((k) => (row + k) * N + col));
    }
  }
  for (let row = 0; row + 3 < ROWS; row += 1) {
    for (let col = 0; col + 3 < COLS; col += 1) {
      push([0, 1, 2, 3].map((k) => (row + k) * N + col + k));
    }
  }
  for (let row = 0; row + 3 < ROWS; row += 1) {
    for (let col = 3; col < COLS; col += 1) {
      push([0, 1, 2, 3].map((k) => (row + k) * N + col - k));
    }
  }
  return windows;
})();

function toFlat(board: Board): Int8Array {
  const flat = new Int8Array(TOTAL);
  for (let row = 0; row < ROWS; row += 1) {
    const line = board[row]!;
    for (let col = 0; col < COLS; col += 1) flat[row * N + col] = line[col]!;
  }
  return flat;
}

function other(player: Player): Player {
  return player === RED ? YELLOW : RED;
}

function dropIndex(flat: Int8Array, col: number): number {
  if (col < 0 || col >= COLS) return -1;
  for (let row = ROWS - 1; row >= 0; row -= 1) {
    const index = row * N + col;
    if (flat[index] === EMPTY) return index;
  }
  return -1;
}

function hasFour(flat: Int8Array, index: number, player: Player): boolean {
  const row = Math.floor(index / N);
  const col = index % N;
  for (const [dr, dc] of DIRECTIONS) {
    let count = 1;
    for (const sign of [1, -1] as const) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (r >= 0 && r < ROWS && c >= 0 && c < COLS && flat[r * N + c] === player) {
        count += 1;
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (count >= 4) return true;
  }
  return false;
}

function isFull(flat: Int8Array): boolean {
  for (let col = 0; col < COLS; col += 1) {
    if (flat[col] === EMPTY) return false;
  }
  return true;
}

function availableColumns(flat: Int8Array): number[] {
  const columns: number[] = [];
  for (let col = 0; col < COLS; col += 1) {
    if (flat[col] === EMPTY) columns.push(col);
  }
  return columns;
}

function evaluate(flat: Int8Array, aiPlayer: Player): number {
  const opponent = other(aiPlayer);
  let aiScore = 0;
  let opponentScore = 0;
  for (const window of WINDOWS) {
    let aiStones = 0;
    let opponentStones = 0;
    for (let k = 0; k < 4; k += 1) {
      const value = flat[window[k]!]!;
      if (value === aiPlayer) aiStones += 1;
      else if (value === opponent) opponentStones += 1;
    }
    if (aiStones > 0 && opponentStones > 0) continue;
    if (aiStones > 0) aiScore += WINDOW_SCORES[aiStones]!;
    else if (opponentStones > 0) opponentScore += WINDOW_SCORES[opponentStones]!;
  }
  let center = 0;
  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      const value = flat[row * N + col]!;
      if (value === aiPlayer) center += CENTER_WEIGHTS[col]! * 3;
      else if (value === opponent) center -= CENTER_WEIGHTS[col]! * 4;
    }
  }
  return aiScore - opponentScore * EVAL_DEFENSE + center;
}

/** Columns where `player` drops a fourth disc; deterministic, left to right. */
function immediateWins(flat: Int8Array, player: Player): number[] {
  const wins: number[] = [];
  for (const col of availableColumns(flat)) {
    const index = dropIndex(flat, col);
    if (index < 0) continue;
    flat[index] = player;
    const win = hasFour(flat, index, player);
    flat[index] = EMPTY;
    if (win) wins.push(col);
  }
  return wins;
}

/**
 * Cheap move ordering for search nodes: immediate wins first, then blocks, then centre
 * columns. Keeping this separate from the full evaluation keeps deep searches fast.
 */
function orderColumns(flat: Int8Array, player: Player): number[] {
  const opponent = other(player);
  const scored: Array<{ col: number; score: number }> = [];
  for (const col of availableColumns(flat)) {
    const index = dropIndex(flat, col);
    flat[index] = player;
    const win = hasFour(flat, index, player);
    flat[index] = EMPTY;
    let block = false;
    if (!win) {
      flat[index] = opponent;
      block = hasFour(flat, index, opponent);
      flat[index] = EMPTY;
    }
    scored.push({
      col,
      score: (win ? 10_000 : 0) + (block ? 2_000 : 0) - Math.abs(col - 3),
    });
  }
  scored.sort((a, b) => b.score - a.score || a.col - b.col);
  return scored.map((item) => item.col);
}

interface SearchContext {
  flat: Int8Array;
  ai: Player;
  nodes: number;
  nodeLimit: number;
  aborted: boolean;
}

/** Fixed-perspective alpha-beta: positive values favour the AI. */
function search(
  ctx: SearchContext,
  player: Player,
  depth: number,
  ply: number,
  alpha: number,
  beta: number,
): number {
  ctx.nodes += 1;
  if (ctx.nodes > ctx.nodeLimit) {
    ctx.aborted = true;
    return evaluate(ctx.flat, ctx.ai);
  }
  const columns = orderColumns(ctx.flat, player);
  if (columns.length === 0) return 0;

  const maximizing = player === ctx.ai;
  const opponent = other(player);
  let best = maximizing ? -Infinity : Infinity;

  for (const col of columns) {
    const index = dropIndex(ctx.flat, col);
    if (index < 0) continue;
    ctx.flat[index] = player;
    let value: number;
    if (hasFour(ctx.flat, index, player)) {
      value = maximizing ? WIN_SCORE - ply : -(WIN_SCORE - ply);
    } else if (depth <= 1) {
      value = evaluate(ctx.flat, ctx.ai);
    } else {
      value = search(ctx, opponent, depth - 1, ply + 1, alpha, beta);
    }
    ctx.flat[index] = EMPTY;

    if (maximizing) {
      if (value > best) best = value;
      if (best > alpha) alpha = best;
    } else {
      if (value < best) best = value;
      if (best < beta) beta = best;
    }
    if (beta <= alpha || ctx.aborted) break;
  }
  return best;
}

function pickRandom<T>(items: readonly T[], random: () => number): T {
  const index = Math.min(items.length - 1, Math.max(0, Math.floor(random() * items.length)));
  return items[index]!;
}

function chooseEasy(flat: Int8Array, player: Player, random: () => number): number | null {
  const columns = availableColumns(flat);
  if (columns.length === 0) return null;

  const wins = immediateWins(flat, player);
  if (wins.length > 0) return pickRandom(wins, random);

  // Easy defence is unreliable: sometimes it simply overlooks the opponent's threat.
  const blocks = immediateWins(flat, other(player));
  if (blocks.length > 0 && random() < 0.6) return pickRandom(blocks, random);

  const scored: Array<{ col: number; score: number }> = [];
  for (const col of columns) {
    const index = dropIndex(flat, col);
    flat[index] = player;
    const score = evaluate(flat, player) + CENTER_WEIGHTS[col]! * 12;
    flat[index] = EMPTY;
    scored.push({ col, score });
  }
  scored.sort((a, b) => b.score - a.score || a.col - b.col);
  const pool = scored.slice(0, 3);
  return pickRandom(pool, random).col;
}

function chooseWithSearch(
  flat: Int8Array,
  player: Player,
  depth: number,
  nodeLimit: number,
): number | null {
  const columns = orderColumns(flat, player);
  if (columns.length === 0) return null;

  const wins = immediateWins(flat, player);
  if (wins.length > 0) {
    // Prefer the centre-most winning column so games stay deterministic.
    wins.sort((a, b) => Math.abs(a - 3) - Math.abs(b - 3) || a - b);
    return wins[0]!;
  }
  const blocks = immediateWins(flat, other(player));
  if (blocks.length === 1) return blocks[0]!;

  const ctx: SearchContext = {
    flat,
    ai: player,
    nodes: 0,
    nodeLimit,
    aborted: false,
  };
  let bestColumn = columns[0]!;
  let bestScore = -Infinity;
  let alpha = -Infinity;

  for (const col of columns) {
    const index = dropIndex(flat, col);
    if (index < 0) continue;
    flat[index] = player;
    let score: number;
    if (hasFour(flat, index, player)) {
      score = WIN_SCORE;
    } else {
      score = search(ctx, other(player), depth - 1, 1, alpha, Infinity);
    }
    flat[index] = EMPTY;

    if (score > bestScore) {
      bestScore = score;
      bestColumn = col;
    }
    if (bestScore > alpha) alpha = bestScore;
    if (ctx.aborted) break;
  }
  return bestColumn;
}

/**
 * Picks a column for `player`. Never mutates `board`. Returns null only when the board is
 * full. Every level takes an immediate win; normal/hard always block an immediate loss.
 */
export function chooseColumn(
  board: Board,
  player: Player,
  difficulty: Difficulty,
  options: AiOptions = {},
): number | null {
  const flat = toFlat(board);
  if (isFull(flat)) return null;

  if (difficulty === 'easy') {
    return chooseEasy(flat, player, options.random ?? Math.random);
  }
  if (difficulty === 'normal') {
    return chooseWithSearch(flat, player, NORMAL_DEPTH, NORMAL_NODE_LIMIT);
  }
  return chooseWithSearch(flat, player, HARD_DEPTH, HARD_NODE_LIMIT);
}
