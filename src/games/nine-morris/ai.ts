/**
 * Nine Men's Morris opponents. Pure and deterministic apart from the injected random
 * source used by the easy level, so tests can replay every decision.
 *
 * - easy: a uniformly random legal action.
 * - normal: greedy — scores every complete turn (including any capture it earns) with the
 *   static evaluation and picks the best one: captures mills, blocks enemy threats and
 *   prefers freeing cramped pieces.
 * - hard: alpha-beta minimax over complete turns, four turns deep, with move ordering by
 *   the static evaluation and a node budget so the UI never stalls.
 *
 * A "turn option" is one complete move for a side: the place/move action plus, when it
 * forms a mill, the capture action chosen along with it. The search therefore never stops
 * halfway through a turn.
 */

import {
  EMPTY,
  MILLS,
  MILLS_BY_POINT,
  MIN_PIECES,
  NEIGHBORS,
  POINT_COUNT,
  POINTS,
  applyAction,
  cloneAction,
  generateActions,
  otherPlayer,
  playerCell,
  type Action,
  type Cell,
  type GameState,
  type Player,
} from './engine';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  hint: string;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  { id: 'easy', label: '简单', hint: '随机走一步合法棋，经常漏掉三连与防守' },
  { id: 'normal', label: '普通', hint: '贪心：见三连就吃、会堵你的三连、优先挪动被困的孤棋' },
  { id: 'hard', label: '困难', hint: '四层 Alpha-Beta 搜索，会设双三连陷阱，很难对付' },
];

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export interface AiOptions {
  /** Random source in [0, 1); used by the easy level only. Defaults to Math.random. */
  random?: () => number;
}

export const HARD_DEPTH = 4;
export const HARD_NODE_LIMIT = 28_000;

const WIN_SCORE = 1_000_000;

/** For every point, the pairs of other points that complete each mill through it. */
const MILL_PAIRS: readonly (readonly (readonly [number, number])[])[] = POINTS.map((point) =>
  (MILLS_BY_POINT[point.id] ?? []).map((millIndex) => {
    const others = MILLS[millIndex]!.filter((other) => other !== point.id);
    return [others[0]!, others[1]!] as const;
  }),
);
const PIECE_WEIGHT = 120;
const MILL_WEIGHT = 52;
const THREAT_WEIGHT = 16;
const DOUBLE_THREAT_BONUS = 34;
const MOBILITY_WEIGHT = 3;
const DEGREE_BONUS = 2;

function countEmpty(board: readonly Cell[]): number {
  let count = 0;
  for (let point = 0; point < POINT_COUNT; point += 1) {
    if (board[point] === EMPTY) count += 1;
  }
  return count;
}

function adjacentEmptyCount(board: readonly Cell[], cell: Cell): number {
  let total = 0;
  for (let point = 0; point < POINT_COUNT; point += 1) {
    if (board[point] !== cell) continue;
    for (const to of NEIGHBORS[point] ?? []) {
      if (board[to] === EMPTY) total += 1;
    }
  }
  return total;
}

/**
 * Static evaluation from `ai`'s point of view: material, completed mills, open-mill
 * threats (including double threats), mobility and control of the three-way junctions.
 */
export function evaluateState(state: GameState, ai: Player): number {
  if (state.status === 'won') return state.winner === ai ? WIN_SCORE : -WIN_SCORE;
  if (state.status === 'draw') return 0;

  const opponent = otherPlayer(ai);
  const aiCell = playerCell(ai);
  const oppCell = playerCell(opponent);
  const board = state.board;

  let aiOnBoard = 0;
  let oppOnBoard = 0;
  for (let point = 0; point < POINT_COUNT; point += 1) {
    const cell = board[point];
    if (cell === aiCell) aiOnBoard += 1;
    else if (cell === oppCell) oppOnBoard += 1;
  }

  let aiMills = 0;
  let oppMills = 0;
  for (const mill of MILLS) {
    const a = board[mill[0]];
    const b = board[mill[1]];
    const c = board[mill[2]];
    if (a === aiCell && b === aiCell && c === aiCell) aiMills += 1;
    else if (a === oppCell && b === oppCell && c === oppCell) oppMills += 1;
  }

  const aiTotal = aiOnBoard + state.inHand[ai];
  const oppTotal = oppOnBoard + state.inHand[opponent];
  let score = (aiTotal - oppTotal) * PIECE_WEIGHT + (aiMills - oppMills) * MILL_WEIGHT;

  for (let point = 0; point < POINT_COUNT; point += 1) {
    if (board[point] !== EMPTY) continue;
    let aiOpen = 0;
    let oppOpen = 0;
    for (const [first, second] of MILL_PAIRS[point]!) {
      const a = board[first];
      const b = board[second];
      if (a === aiCell && b === aiCell) aiOpen += 1;
      else if (a === oppCell && b === oppCell) oppOpen += 1;
    }
    if (aiOpen > 0) {
      score += THREAT_WEIGHT * aiOpen;
      if (aiOpen >= 2) score += DOUBLE_THREAT_BONUS;
    }
    if (oppOpen > 0) {
      score -= THREAT_WEIGHT * oppOpen;
      if (oppOpen >= 2) score -= DOUBLE_THREAT_BONUS;
    }
  }

  // Mobility and junction control only matter once placement is over.
  if (state.inHand[ai] === 0 && state.inHand[opponent] === 0) {
    const empties = countEmpty(board);
    const aiMob = aiOnBoard === MIN_PIECES ? empties : adjacentEmptyCount(board, aiCell);
    const oppMob = oppOnBoard === MIN_PIECES ? empties : adjacentEmptyCount(board, oppCell);
    score += (aiMob - oppMob) * MOBILITY_WEIGHT;
    for (let point = 0; point < POINT_COUNT; point += 1) {
      const cell = board[point];
      if (cell === EMPTY) continue;
      if ((NEIGHBORS[point] ?? []).length >= 3) {
        score += cell === aiCell ? DEGREE_BONUS : -DEGREE_BONUS;
      }
    }
  }

  return score;
}

export interface TurnOption {
  /** One action, or a place/move action followed by its capture. */
  actions: Action[];
  /** Resulting state after the whole turn has been played. */
  state: GameState;
}

/** Every complete turn available to the side to move, including capture choices. */
export function generateTurnOptions(state: GameState): TurnOption[] {
  if (state.status !== 'playing') return [];
  const actions = generateActions(state);
  const options: TurnOption[] = [];

  if (state.pendingCapture) {
    for (const action of actions) {
      const result = applyAction(state, action);
      if (result) options.push({ actions: [cloneAction(action)], state: result.state });
    }
    return options;
  }

  for (const action of actions) {
    const first = applyAction(state, action);
    if (!first) continue;
    if (first.state.pendingCapture && first.state.status === 'playing') {
      for (const capture of generateActions(first.state)) {
        const second = applyAction(first.state, capture);
        if (second) {
          options.push({
            actions: [cloneAction(action), cloneAction(capture)],
            state: second.state,
          });
        }
      }
    } else {
      options.push({ actions: [cloneAction(action)], state: first.state });
    }
  }
  return options;
}

interface SearchContext {
  ai: Player;
  nodes: number;
  nodeLimit: number;
}

interface ScoredOption {
  option: TurnOption;
  score: number;
}

function orderOptions(options: TurnOption[], ai: Player, maximizing: boolean): ScoredOption[] {
  const scored = options.map((option) => ({ option, score: evaluateState(option.state, ai) }));
  scored.sort((left, right) => (maximizing ? right.score - left.score : left.score - right.score));
  return scored;
}

/** Alpha-beta over complete turns; positive values favour `ctx.ai`. */
function search(
  state: GameState,
  depth: number,
  ply: number,
  alpha: number,
  beta: number,
  ctx: SearchContext,
): number {
  ctx.nodes += 1;
  if (state.status === 'won') {
    return state.winner === ctx.ai ? WIN_SCORE - ply : -(WIN_SCORE - ply);
  }
  if (state.status === 'draw') return 0;
  if (depth <= 0 || ctx.nodes > ctx.nodeLimit) return evaluateState(state, ctx.ai);

  const options = generateTurnOptions(state);
  if (options.length === 0) return evaluateState(state, ctx.ai);
  const maximizing = state.turn === ctx.ai;

  // At the horizon, evaluate the children directly; ordering would only repeat the work.
  if (depth === 1) {
    let bestLeaf = maximizing ? -Infinity : Infinity;
    for (const option of options) {
      ctx.nodes += 1;
      if (ctx.nodes > ctx.nodeLimit) break;
      const child = option.state;
      let value: number;
      if (child.status === 'won') {
        value = child.winner === ctx.ai ? WIN_SCORE - (ply + 1) : -(WIN_SCORE - (ply + 1));
      } else if (child.status === 'draw') {
        value = 0;
      } else {
        value = evaluateState(child, ctx.ai);
      }
      if (maximizing) {
        if (value > bestLeaf) bestLeaf = value;
        if (bestLeaf > alpha) alpha = bestLeaf;
      } else {
        if (value < bestLeaf) bestLeaf = value;
        if (bestLeaf < beta) beta = bestLeaf;
      }
      if (beta <= alpha) break;
    }
    if (bestLeaf === -Infinity || bestLeaf === Infinity) return evaluateState(state, ctx.ai);
    return bestLeaf;
  }

  const ordered = orderOptions(options, ctx.ai, maximizing);
  let best = maximizing ? -Infinity : Infinity;

  for (const { option } of ordered) {
    if (ctx.nodes > ctx.nodeLimit) break;
    const value = search(option.state, depth - 1, ply + 1, alpha, beta, ctx);
    if (maximizing) {
      if (value > best) best = value;
      if (best > alpha) alpha = best;
    } else {
      if (value < best) best = value;
      if (best < beta) beta = best;
    }
    if (beta <= alpha) break;
  }

  if (best === -Infinity || best === Infinity) return evaluateState(state, ctx.ai);
  return best;
}

function chooseEasy(state: GameState, random: () => number): Action | null {
  const actions = generateActions(state);
  if (actions.length === 0) return null;
  const index = Math.min(actions.length - 1, Math.max(0, Math.floor(random() * actions.length)));
  return cloneAction(actions[index]!);
}

function chooseGreedy(state: GameState): Action | null {
  const options = generateTurnOptions(state);
  if (options.length === 0) return null;
  let best = options[0]!;
  let bestScore = -Infinity;
  for (const option of options) {
    const score = evaluateState(option.state, state.turn);
    if (score > bestScore) {
      bestScore = score;
      best = option;
    }
  }
  return cloneAction(best.actions[0]!);
}

function chooseSearch(state: GameState, depth: number, nodeLimit: number): Action | null {
  const options = generateTurnOptions(state);
  if (options.length === 0) return null;
  const ai = state.turn;
  const ctx: SearchContext = { ai, nodes: 0, nodeLimit };
  const ordered = orderOptions(options, ai, true);

  let best = ordered[0]!.option;
  let bestScore = -Infinity;
  let alpha = -Infinity;
  for (const { option } of ordered) {
    const value = search(option.state, depth - 1, 1, alpha, WIN_SCORE + 1, ctx);
    if (value > bestScore) {
      bestScore = value;
      best = option;
    }
    if (value > alpha) alpha = value;
    if (ctx.nodes > ctx.nodeLimit) break;
  }
  return cloneAction(best.actions[0]!);
}

/**
 * Picks a legal action for the side to move. Never mutates `state` and returns null when
 * the game has finished or the side has no legal action. When the returned action forms a
 * mill the caller should ask again for the follow-up capture action.
 */
export function chooseAction(
  state: GameState,
  difficulty: Difficulty,
  options: AiOptions = {},
): Action | null {
  if (state.status !== 'playing') return null;
  if (difficulty === 'easy') {
    return chooseEasy(state, options.random ?? Math.random);
  }
  if (difficulty === 'normal') return chooseGreedy(state);
  return chooseSearch(state, HARD_DEPTH, HARD_NODE_LIMIT);
}
