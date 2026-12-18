/**
 * Mancala opponents. Pure and deterministic apart from the injected random source used
 * by the easy level, so tests can replay every decision.
 *
 * - easy: sometimes a random legal pit, otherwise a greedy choice that values extra
 *   turns and captures.
 * - normal: one-ply heuristic — banking stones, captures, extra turns, and avoiding
 *   gifts (the best capture the opponent would get on the very next move).
 * - hard: iterative-deepening minimax with alpha-beta pruning (target depth 6, i.e.
 *   5–7 plies) over the same heuristic, bounded by a node budget and a time limit so
 *   it always returns quickly. The UI runs it after a short painted delay.
 */

import {
  applyMove,
  countPitStones,
  getOpponent,
  isLegalMove,
  legalMoves,
  oppositePit,
  pitOwner,
  pitsOf,
  storeOf,
  RING_SIZE,
  type BoardState,
  type MoveOutcome,
  type Player,
} from './engine';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  hint: string;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  { id: 'easy', label: '简单', hint: '随机落子或贪心抢额外回合，偶尔会送坑' },
  { id: 'normal', label: '普通', hint: '会算一步：抢额外回合、吃捕获、避开送坑' },
  { id: 'hard', label: '困难', hint: '搜索 6 层的极小极大，预判陷阱，很难对付' },
];

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export interface AiOptions {
  /** Random source in [0, 1); used by the easy level only. Defaults to Math.random. */
  random?: () => number;
  /** Search depth override for the hard level (plies). Defaults to 6. */
  depth?: number;
  /** Node budget override for the hard level. */
  nodeLimit?: number;
  /** Wall-clock budget override for the hard level, in milliseconds. */
  timeLimitMs?: number;
  /** Clock override for deterministic tests; defaults to Date.now. */
  now?: () => number;
}

export interface ThreatInfo {
  /** Largest single capture available on the next move (stones taken, 0 if none). */
  bestCapture: number;
  /** Number of pits whose next move lands in the own store (extra turns). */
  extraTurns: number;
}

const WIN_SCORE = 100_000;
const HARD_DEPTH = 6;
const HARD_NODE_LIMIT = 80_000;
const HARD_TIME_LIMIT_MS = 300;
const MAX_HARD_DEPTH = 12;
const EASY_RANDOM_CHANCE = 0.4;
/** The ring without the opponent store has 13 slots; longer sows revisit a pit. */
const SOW_CYCLE = 13;

/** Ring slot where a pit's stones would end up, skipping the opponent store. */
export function landingSlot(ring: readonly number[], pit: number, player: Player): number {
  const stones = ring[pit] ?? 0;
  const opponentStore = storeOf(getOpponent(player));
  let position = pit;
  for (let step = 0; step < stones; step += 1) {
    position += 1;
    if (position >= RING_SIZE) position = 0;
    if (position === opponentStore) {
      position += 1;
      if (position >= RING_SIZE) position = 0;
    }
  }
  return position;
}

/**
 * Cheap look at what a side could immediately gain from `ring`: its biggest capture and
 * how many pits hand out an extra turn. Exact without allocating a new board.
 */
export function threatInfo(ring: readonly number[], player: Player): ThreatInfo {
  const ownStore = storeOf(player);
  let bestCapture = 0;
  let extraTurns = 0;
  for (const pit of pitsOf(player)) {
    const stones = ring[pit] ?? 0;
    if (stones <= 0) continue;
    const last = landingSlot(ring, pit, player);
    if (last === ownStore) {
      extraTurns += 1;
      continue;
    }
    if (stones > SOW_CYCLE) continue;
    if (pitOwner(last) !== player || (ring[last] ?? 0) !== 0) continue;
    const opposite = oppositePit(last);
    if (opposite === null) continue;
    const oppositeStones = ring[opposite] ?? 0;
    if (oppositeStones > 0) bestCapture = Math.max(bestCapture, 1 + oppositeStones);
  }
  return { bestCapture, extraTurns };
}

function terminalScore(state: BoardState, perspective: Player): number {
  const storeDiff =
    (state.ring[storeOf(perspective)] ?? 0) - (state.ring[storeOf(getOpponent(perspective))] ?? 0);
  if (state.winner === perspective) return WIN_SCORE + storeDiff;
  if (state.winner === 'draw') return 0;
  return -WIN_SCORE + storeDiff;
}

/**
 * Static evaluation from `perspective`'s point of view: banked stones dominate, then
 * pit stones, then the capture / extra-turn threats available to each side.
 */
export function evaluatePosition(state: BoardState, perspective: Player): number {
  if (state.status === 'finished') return terminalScore(state, perspective);
  const opponent = getOpponent(perspective);
  const storeDiff = (state.ring[storeOf(perspective)] ?? 0) - (state.ring[storeOf(opponent)] ?? 0);
  const pitDiff = countPitStones(state.ring, perspective) - countPitStones(state.ring, opponent);

  const mover = state.current;
  const moverInfo = threatInfo(state.ring, mover);
  const idleInfo = threatInfo(state.ring, getOpponent(mover));
  // Threat weights are symmetric so the evaluation stays zero-sum between perspectives;
  // the side to move gets the larger weight because its threats are immediate.
  const moverThreat = moverInfo.bestCapture * 2.8 + moverInfo.extraTurns * 1.6;
  const idleThreat = idleInfo.bestCapture * 2.2 + idleInfo.extraTurns * 1.2;
  let score = storeDiff * 10 + pitDiff * 1.2;
  score += mover === perspective ? moverThreat - idleThreat : idleThreat - moverThreat;
  return score;
}

function chooseEasy(state: BoardState, legal: readonly number[], random: () => number): number {
  if (random() < EASY_RANDOM_CHANCE) {
    const index = Math.min(legal.length - 1, Math.max(0, Math.floor(random() * legal.length)));
    return legal[index]!;
  }
  const ownStore = storeOf(state.current);
  const before = state.ring[ownStore] ?? 0;
  let bestPit = legal[0]!;
  let bestScore = -Infinity;
  for (const pit of legal) {
    const outcome = applyMove(state, pit);
    if (!outcome) continue;
    const gained = (outcome.state.ring[ownStore] ?? 0) - before;
    const score = (outcome.extraTurn ? 100 : 0) + outcome.capturedStones * 20 + gained * 3;
    if (score > bestScore) {
      bestScore = score;
      bestPit = pit;
    }
  }
  return bestPit;
}

function scoreNormalMove(state: BoardState, outcome: MoveOutcome): number {
  const player = outcome.player;
  const opponent = getOpponent(player);
  const child = outcome.state;
  if (child.status === 'finished') return terminalScore(child, player);

  const ownStore = child.ring[storeOf(player)] ?? 0;
  const oppStore = child.ring[storeOf(opponent)] ?? 0;
  const storeBefore = state.ring[storeOf(player)] ?? 0;

  let score = (ownStore - oppStore) * 10;
  score += (ownStore - storeBefore) * 4;
  if (outcome.extraTurn) score += 7;

  // The opponent moves next unless we earned an extra turn; penalise what we gift them.
  const oppInfo = threatInfo(child.ring, opponent);
  const ownInfo = threatInfo(child.ring, player);
  const oppWeight = outcome.extraTurn ? 1.5 : 3.2;
  const ownWeight = outcome.extraTurn ? 1.6 : 0.6;
  score -= oppInfo.bestCapture * oppWeight + oppInfo.extraTurns * (oppWeight * 0.5);
  score += ownInfo.bestCapture * ownWeight + ownInfo.extraTurns * (ownWeight * 0.5);
  return score;
}

function chooseNormal(state: BoardState, legal: readonly number[]): number {
  let bestPit = legal[0]!;
  let bestScore = -Infinity;
  for (const pit of legal) {
    const outcome = applyMove(state, pit);
    if (!outcome) continue;
    const score = scoreNormalMove(state, outcome);
    if (score > bestScore) {
      bestScore = score;
      bestPit = pit;
    }
  }
  return bestPit;
}

interface OrderedMove {
  pit: number;
  outcome: MoveOutcome;
  order: number;
}

/** Applies every legal move once and orders them best-first for alpha-beta pruning. */
function orderedMoves(state: BoardState): OrderedMove[] {
  const player = state.current;
  const ownStore = storeOf(player);
  const storeBefore = state.ring[ownStore] ?? 0;
  const moves: OrderedMove[] = [];
  for (const pit of legalMoves(state)) {
    const outcome = applyMove(state, pit);
    if (!outcome) continue;
    const storeAfter = outcome.state.ring[ownStore] ?? 0;
    const wins = outcome.state.status === 'finished' && outcome.state.winner === player ? 5_000 : 0;
    const order =
      wins +
      (outcome.extraTurn ? 1_000 : 0) +
      outcome.capturedStones * 50 +
      (storeAfter - storeBefore) * 5;
    moves.push({ pit, outcome, order });
  }
  moves.sort((left, right) => right.order - left.order || left.pit - right.pit);
  return moves;
}

interface SearchContext {
  ai: Player;
  nodes: number;
  nodeLimit: number;
  deadline: number;
  now: () => number;
  aborted: boolean;
}

function outOfBudget(ctx: SearchContext): boolean {
  if (ctx.aborted) return true;
  if (ctx.nodes >= ctx.nodeLimit) {
    ctx.aborted = true;
    return true;
  }
  if ((ctx.nodes & 63) === 0 && ctx.now() >= ctx.deadline) {
    ctx.aborted = true;
    return true;
  }
  return false;
}

/** Fixed-perspective alpha-beta: positive values favour `ctx.ai`. */
function search(
  state: BoardState,
  depth: number,
  alpha: number,
  beta: number,
  ctx: SearchContext,
): number {
  ctx.nodes += 1;
  if (state.status === 'finished') return terminalScore(state, ctx.ai);
  if (depth <= 0) return evaluatePosition(state, ctx.ai);
  if (outOfBudget(ctx)) return evaluatePosition(state, ctx.ai);

  const moves = orderedMoves(state);
  if (moves.length === 0) return evaluatePosition(state, ctx.ai);

  const maximizing = state.current === ctx.ai;
  let best = maximizing ? -Infinity : Infinity;
  for (const move of moves) {
    const value = search(move.outcome.state, depth - 1, alpha, beta, ctx);
    if (ctx.aborted) {
      return best === -Infinity || best === Infinity ? value : best;
    }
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

function clampDepth(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return HARD_DEPTH;
  return Math.min(MAX_HARD_DEPTH, Math.max(1, Math.floor(value)));
}

function chooseHard(state: BoardState, options: AiOptions): number {
  const rootMoves = orderedMoves(state);
  if (rootMoves.length === 0) return -1;
  let bestPit = rootMoves[0]!.pit;
  if (rootMoves.length === 1) return bestPit;

  const targetDepth = clampDepth(options.depth);
  const nodeLimit = options.nodeLimit ?? HARD_NODE_LIMIT;
  const timeLimitMs = options.timeLimitMs ?? HARD_TIME_LIMIT_MS;
  const now = options.now ?? Date.now;
  if (nodeLimit <= 0 || timeLimitMs <= 0 || targetDepth <= 1) return bestPit;

  const ctx: SearchContext = {
    ai: state.current,
    nodes: 0,
    nodeLimit: Math.max(1, Math.floor(nodeLimit)),
    deadline: now() + timeLimitMs,
    now,
    aborted: false,
  };

  for (let depth = 2; depth <= targetDepth; depth += 1) {
    let iterationBest = rootMoves[0]!.pit;
    let iterationScore = -Infinity;
    let alpha = -Infinity;
    let completed = true;
    for (const move of rootMoves) {
      ctx.nodes += 1;
      if (ctx.nodes > ctx.nodeLimit) {
        ctx.aborted = true;
        completed = false;
        break;
      }
      if ((ctx.nodes & 63) === 0 && now() >= ctx.deadline) {
        ctx.aborted = true;
        completed = false;
        break;
      }
      const value = search(move.outcome.state, depth - 1, alpha, Infinity, ctx);
      if (ctx.aborted) {
        completed = false;
        break;
      }
      if (value > iterationScore) {
        iterationScore = value;
        iterationBest = move.pit;
      }
      if (value > alpha) alpha = value;
    }
    if (!completed) break;
    bestPit = iterationBest;
    // A move that already wins the whole board cannot be beaten.
    if (iterationScore >= WIN_SCORE) break;
  }
  return bestPit;
}

/**
 * Picks a legal pit for the side to move in `state`. Never mutates the state and
 * returns null when there is no legal move (finished game or empty side).
 */
export function chooseMove(
  state: BoardState,
  difficulty: Difficulty,
  options: AiOptions = {},
): number | null {
  if (state.status !== 'playing') return null;
  const legal = legalMoves(state);
  if (legal.length === 0) return null;

  if (difficulty === 'easy') {
    return chooseEasy(state, legal, options.random ?? Math.random);
  }
  if (difficulty === 'hard') {
    const pit = chooseHard(state, options);
    return isLegalMove(state, pit) ? pit : legal[0]!;
  }
  return chooseNormal(state, legal);
}
