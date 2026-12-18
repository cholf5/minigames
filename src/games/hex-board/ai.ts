/**
 * Computer opponents for Hex (六角棋). Pure and Node-testable: every level accepts an
 * injectable random source, and all decisions are returned as an empty cell index.
 *
 * - easy:   immediate win, otherwise block an immediate loss, otherwise random.
 * - normal: weighted shortest-path play. A cell's cost is 0 for own stones, 1 for empty
 *           cells and blocked for the opponent; the AI minimises its own path cost while
 *           maximising the opponent's.
 * - hard:   lookahead-guided Monte-Carlo Tree Search (UCT). A two-ply shortest-path
 *           lookahead ranks the root moves, then fast frontier playouts with light greedy
 *           sampling refine the choice; a fixed simulation budget and a wall-clock safety
 *           limit keep a move responsive.
 */

import {
  EMPTY,
  FIRST_PLAYER,
  PLAYER_GOALS,
  SECOND_PLAYER,
  findWinner,
  getEmptyCells,
  getNeighborTable,
  isOnEdge,
  isWinningMove,
  oppositePlayer,
  type Cell,
  type Player,
} from './engine';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface DifficultyInfo {
  id: Difficulty;
  label: string;
  hint: string;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  { id: 'easy', label: '简单', hint: '随性落子，只在一手取胜或眼看要输时出手' },
  { id: 'normal', label: '普通', hint: '最短路径推演：压缩己方连线距离，同时拉长对手的最短路径' },
  { id: 'hard', label: '困难', hint: '蒙特卡洛树搜索：最短路径前瞻结合随机模拟推演，攻守更老练' },
];

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export interface AiOptions {
  /** Random source in [0, 1). Defaults to Math.random. */
  random?: () => number;
  /** Hard level: maximum number of MCTS simulations (defaults depend on board size). */
  maxSimulations?: number;
  /**
   * Hard level: wall-clock safety budget in milliseconds (default 380 ms).
   * Pass 0 (or Infinity) to disable the clock for fully deterministic tests.
   */
  timeBudgetMs?: number;
  /** Injectable clock used together with `timeBudgetMs` (defaults to Date.now). */
  now?: () => number;
}

const INF = 1_000_000;
const EXPLORATION = 1.25;
const MCTS_RATE_WEIGHT = 1.8;

function randomPick<T>(items: readonly T[], random: () => number): T {
  return items[randomIndex(items.length, random)]!;
}

/**
 * Minimum number of empty cells on a path linking `player`'s two goal edges, treating
 * the player's own stones as free and opponent stones as walls. 0 means already connected.
 */
export function shortestPathCost(board: readonly Cell[], size: number, player: Player): number {
  const total = size * size;
  const neighbors = getNeighborTable(size);
  const goal = PLAYER_GOALS[player];
  const dist = new Int32Array(total).fill(INF);
  const done = new Uint8Array(total);
  // 0-1 BFS with a fixed-size deque centred in the buffer.
  const deque = new Int32Array(total * 12 + 16);
  let head = Math.floor(deque.length / 2);
  let tail = head;

  const weight = (index: number): number => {
    const value = board[index];
    if (value === player) return 0;
    if (value === EMPTY) return 1;
    return INF;
  };

  for (let index = 0; index < total; index += 1) {
    if (!isOnEdge(index, size, goal.start)) continue;
    const w = weight(index);
    if (w >= INF) continue;
    dist[index] = w;
    if (w === 0) deque[--head] = index;
    else deque[tail++] = index;
  }

  while (head < tail) {
    const current = deque[head++]!;
    if (done[current]) continue;
    done[current] = 1;
    const currentDist = dist[current]!;
    if (isOnEdge(current, size, goal.end)) return currentDist;
    const adjacent = neighbors[current] ?? [];
    for (const next of adjacent) {
      if (done[next]) continue;
      const w = weight(next);
      if (w >= INF) continue;
      const candidate = currentDist + w;
      if (candidate < dist[next]!) {
        dist[next] = candidate;
        if (w === 0) deque[--head] = next;
        else deque[tail++] = next;
      }
    }
  }
  return INF;
}

function immediateWinningMoves(
  board: readonly Cell[],
  size: number,
  moves: readonly number[],
  player: Player,
  neighbors: readonly (readonly number[])[],
): number[] {
  const wins: number[] = [];
  for (const move of moves) {
    if (isWinningMove(board, size, move, player, neighbors)) wins.push(move);
  }
  return wins;
}

function chooseEasy(
  board: readonly Cell[],
  size: number,
  player: Player,
  empties: readonly number[],
  neighbors: readonly (readonly number[])[],
  random: () => number,
): number {
  const wins = immediateWinningMoves(board, size, empties, player, neighbors);
  if (wins.length > 0) return randomPick(wins, random);
  const blocks = immediateWinningMoves(board, size, empties, oppositePlayer(player), neighbors);
  if (blocks.length > 0) return randomPick(blocks, random);
  return randomPick(empties, random);
}

interface ScoredMove {
  move: number;
  score: number;
}

/** Shortest-path heuristic score for every candidate, higher is better. */
function scoreShortestPathMoves(
  board: readonly Cell[],
  size: number,
  player: Player,
  candidates: readonly number[],
  neighbors: readonly (readonly number[])[],
): ScoredMove[] {
  const opponent = oppositePlayer(player);
  const ownBefore = shortestPathCost(board, size, player);
  const oppBefore = shortestPathCost(board, size, opponent);
  const trial = board.slice() as Cell[];
  const center = (size - 1) / 2;
  const scored: ScoredMove[] = [];

  for (const move of candidates) {
    trial[move] = player;
    const ownAfter = shortestPathCost(trial, size, player);
    const oppAfter = shortestPathCost(trial, size, opponent);
    trial[move] = EMPTY;

    const ownGain = ownBefore - ownAfter;
    const oppGain = oppAfter - oppBefore;

    let ownAdjacent = 0;
    let oppAdjacent = 0;
    for (const next of neighbors[move] ?? []) {
      if (board[next] === player) ownAdjacent += 1;
      else if (board[next] === opponent) oppAdjacent += 1;
    }
    const r = Math.floor(move / size);
    const q = move - r * size;
    const centrality = 1 - (Math.abs(q - center) + Math.abs(r - center)) / size;
    scored.push({
      move,
      score:
        ownGain * 1.0 +
        oppGain * 0.94 +
        ownAdjacent * 0.055 +
        oppAdjacent * 0.03 +
        centrality * 0.015,
    });
  }
  return scored;
}

function chooseNormal(
  board: readonly Cell[],
  size: number,
  player: Player,
  empties: readonly number[],
  neighbors: readonly (readonly number[])[],
  random: () => number,
): number {
  const opponent = oppositePlayer(player);
  const wins = immediateWinningMoves(board, size, empties, player, neighbors);
  if (wins.length > 0) return randomPick(wins, random);

  // If the opponent can finish on their next move, occupying one of those cells is the
  // only way to keep the game alive; evaluate just those forced blocks.
  const blocks = immediateWinningMoves(board, size, empties, opponent, neighbors);
  const candidates = blocks.length > 0 ? blocks : empties;
  const scored = scoreShortestPathMoves(board, size, player, candidates, neighbors);

  let bestMove = scored[0]!.move;
  let bestScore = -Infinity;
  for (const entry of scored) {
    const jitter = random();
    const score = entry.score + (Number.isFinite(jitter) ? jitter : 0) * 0.001;
    if (score > bestScore) {
      bestScore = score;
      bestMove = entry.move;
    }
  }
  return bestMove;
}

// ---------------------------------------------------------------------------
// Hard: Monte-Carlo Tree Search with union-find random playouts
// ---------------------------------------------------------------------------

interface McNode {
  move: number;
  mover: Player;
  playerToMove: Player;
  board: Int8Array;
  untried: number[];
  children: McNode[];
  visits: number;
  wins: number;
  terminalWinner: Player | null;
}

/**
 * Fast playout on an Int8Array board. Returns the winning player.
 * Virtual union-find nodes: total = left, total + 1 = right, total + 2 = top, total + 3 = bottom.
 */
function simulatePlayout(
  baseBoard: Int8Array,
  size: number,
  firstMover: Player,
  neighbors: readonly (readonly number[])[],
  random: () => number,
): Player {
  const total = size * size;
  const nodeCount = total + 4;
  const sim = baseBoard.slice();
  const parent = new Int32Array(nodeCount);
  for (let i = 0; i < nodeCount; i += 1) parent[i] = i;

  // Playouts only pick from the "frontier" of empty cells touching a stone, which keeps
  // continuations local and far more informative than uniform board-wide random play.
  const frontier = new Int32Array(total);
  const inFrontier = new Uint8Array(total);
  let frontierLength = 0;

  const find = (value: number): number => {
    let root = value;
    while (parent[root] !== root) root = parent[root]!;
    let cursor = value;
    while (parent[cursor] !== cursor) {
      const next = parent[cursor]!;
      parent[cursor] = root;
      cursor = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootA] = rootB;
  };
  const place = (index: number, player: Player): void => {
    const r = Math.floor(index / size);
    const q = index - r * size;
    if (player === FIRST_PLAYER) {
      if (q === 0) union(index, total);
      if (q === size - 1) union(index, total + 1);
    } else {
      if (r === 0) union(index, total + 2);
      if (r === size - 1) union(index, total + 3);
    }
    const adjacent = neighbors[index] ?? [];
    for (const next of adjacent) {
      const value = sim[next]!;
      if (value === player) union(index, next);
      else if (value === EMPTY && !inFrontier[next]) {
        inFrontier[next] = 1;
        frontier[frontierLength] = next;
        frontierLength += 1;
      }
    }
  };

  for (let index = 0; index < total; index += 1) {
    const player = sim[index]!;
    if (player !== EMPTY) place(index, player as Player);
  }
  if (frontierLength === 0) {
    // Only possible for a board without stones: seed the frontier with every empty cell.
    for (let index = 0; index < total; index += 1) {
      if (sim[index] === EMPTY) {
        inFrontier[index] = 1;
        frontier[frontierLength] = index;
        frontierLength += 1;
      }
    }
  }

  let player = firstMover;
  while (frontierLength > 0) {
    // Light greedy sampling: inspect a few random frontier cells and favour moves that
    // touch our own stones or block adjacent opponent stones.
    const samples = Math.min(frontierLength, 3);
    let pick = randomIndex(frontierLength, random);
    let pickScore = -Infinity;
    for (let sample = 0; sample < samples; sample += 1) {
      const candidate = sample === 0 ? pick : randomIndex(frontierLength, random);
      const cell = frontier[candidate]!;
      let own = 0;
      let opp = 0;
      for (const nb of neighbors[cell] ?? []) {
        const value = sim[nb]!;
        if (value === player) own += 1;
        else if (value !== EMPTY) opp += 1;
      }
      const score = own * 2 + opp * 1.5 + random() * 0.6;
      if (score > pickScore) {
        pickScore = score;
        pick = candidate;
      }
    }
    const index = frontier[pick]!;
    frontierLength -= 1;
    frontier[pick] = frontier[frontierLength]!;
    inFrontier[index] = 0;
    sim[index] = player;
    place(index, player);
    if (player === FIRST_PLAYER) {
      if (find(total) === find(total + 1)) return FIRST_PLAYER;
    } else if (find(total + 2) === find(total + 3)) {
      return SECOND_PLAYER;
    }
    player = oppositePlayer(player);
  }

  // Only reachable when the playout fills the board: by the Hex theorem one side is connected.
  return find(total) === find(total + 1) ? FIRST_PLAYER : SECOND_PLAYER;
}

function randomIndex(length: number, random: () => number): number {
  let value = random();
  if (!Number.isFinite(value)) value = 0;
  if (value < 0) value = 0;
  if (value >= 1) value = 1 - Number.EPSILON;
  return Math.min(length - 1, Math.floor(value * length));
}

/** Checks whether the stone at `index` (already placed on the Int8Array board) completed a connection. */
function connectsAfterPlacing(
  board: Int8Array,
  size: number,
  index: number,
  player: Player,
  neighbors: readonly (readonly number[])[],
): boolean {
  const total = size * size;
  const r = Math.floor(index / size);
  const q = index - r * size;
  let touchesStart = player === FIRST_PLAYER ? q === 0 : r === 0;
  let touchesEnd = player === FIRST_PLAYER ? q === size - 1 : r === size - 1;
  if (touchesStart && touchesEnd) return true;

  const seen = new Uint8Array(total);
  seen[index] = 1;
  const queue: number[] = [index];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head]!;
    head += 1;
    for (const next of neighbors[current] ?? []) {
      if (seen[next] || board[next] !== player) continue;
      seen[next] = 1;
      const nr = Math.floor(next / size);
      const nq = next - nr * size;
      if (player === FIRST_PLAYER) {
        if (nq === 0) touchesStart = true;
        if (nq === size - 1) touchesEnd = true;
      } else {
        if (nr === 0) touchesStart = true;
        if (nr === size - 1) touchesEnd = true;
      }
      if (touchesStart && touchesEnd) return true;
      queue.push(next);
    }
  }
  return false;
}

function createNode(
  board: Int8Array,
  move: number,
  mover: Player,
  playerToMove: Player,
  terminalWinner: Player | null,
  size: number,
  rootMoves: readonly number[] | null,
): McNode {
  const untried: number[] = [];
  if (terminalWinner === null) {
    if (rootMoves) {
      for (const item of rootMoves) untried.push(item);
    } else {
      const total = size * size;
      for (let index = 0; index < total; index += 1) {
        if (board[index] === EMPTY) untried.push(index);
      }
    }
  }
  return {
    move,
    mover,
    playerToMove,
    board,
    untried,
    children: [],
    visits: 0,
    wins: 0,
    terminalWinner,
  };
}

/**
 * Two-ply shortest-path lookahead value for a candidate root move:
 * after `player` plays `move`, the opponent picks the reply that minimises
 * (opponent distance - player distance); the worst reply is returned. Larger is better
 * for `player`; an immediate opponent win after the move yields a large negative value.
 */
function lookaheadValue(
  board: readonly Cell[],
  size: number,
  player: Player,
  move: number,
  neighbors: readonly (readonly number[])[],
  replyLimit: number,
): number {
  const opponent = oppositePlayer(player);
  const trial = board.slice() as Cell[];
  trial[move] = player;
  const oppEmpties = getEmptyCells(trial, size);
  if (oppEmpties.length === 0) return 0;

  for (const reply of oppEmpties) {
    if (isWinningMove(trial, size, reply, opponent, neighbors)) return -1000;
  }

  let replies: readonly number[] = oppEmpties;
  if (oppEmpties.length > replyLimit) {
    const ranked = scoreShortestPathMoves(trial, size, opponent, oppEmpties, neighbors);
    ranked.sort((left, right) => right.score - left.score || left.move - right.move);
    replies = ranked.slice(0, replyLimit).map((entry) => entry.move);
  }

  let worst = Number.POSITIVE_INFINITY;
  for (const reply of replies) {
    trial[reply] = opponent;
    const ownDistance = shortestPathCost(trial, size, player);
    const oppDistance = shortestPathCost(trial, size, opponent);
    trial[reply] = EMPTY;
    const value = oppDistance - ownDistance;
    if (value < worst) worst = value;
  }
  return Number.isFinite(worst) ? worst : 0;
}

function chooseHard(
  board: readonly Cell[],
  size: number,
  player: Player,
  empties: readonly number[],
  neighbors: readonly (readonly number[])[],
  random: () => number,
  options: AiOptions,
): number {
  const opponent = oppositePlayer(player);
  const wins = immediateWinningMoves(board, size, empties, player, neighbors);
  if (wins.length > 0) return randomPick(wins, random);

  const blocks = immediateWinningMoves(board, size, empties, opponent, neighbors);
  let rootMoves: number[];
  const lookahead = new Map<number, number>();
  if (blocks.length > 0) {
    if (blocks.length === 1) return blocks[0]!;
    // Several immediate threats remain; every block still loses, so search among the blocks.
    rootMoves = blocks.slice(0, 6);
    for (const move of rootMoves) lookahead.set(move, -1000);
  } else {
    // Shortlist by the fast one-ply shortest-path heuristic, then score each shortlisted
    // move with a two-ply lookahead where the opponent answers with their best reply.
    const ranked = scoreShortestPathMoves(board, size, player, empties, neighbors);
    ranked.sort((left, right) => right.score - left.score || left.move - right.move);
    const shortlistSize = size <= 7 ? 9 : size <= 9 ? 10 : 12;
    const replyLimit = size <= 7 ? 18 : 24;
    const evaluated = ranked.slice(0, shortlistSize).map((entry) => ({
      move: entry.move,
      value: lookaheadValue(board, size, player, entry.move, neighbors, replyLimit),
    }));
    evaluated.sort((left, right) => right.value - left.value || left.move - right.move);
    const finalists = evaluated.slice(0, size <= 9 ? 4 : 5);
    rootMoves = finalists.map((entry) => entry.move);
    for (const entry of finalists) lookahead.set(entry.move, entry.value);
  }
  if (rootMoves.length === 1) return rootMoves[0]!;

  const total = size * size;
  const baseBoard = new Int8Array(total);
  for (let index = 0; index < total; index += 1) {
    const value = board[index];
    baseBoard[index] = value === FIRST_PLAYER || value === SECOND_PLAYER ? value : EMPTY;
  }

  const root = createNode(baseBoard, -1, opponent, player, null, size, rootMoves);

  const defaultSimulations = size <= 7 ? 2200 : size <= 9 ? 3800 : 3400;
  const requested = options.maxSimulations ?? defaultSimulations;
  const maxSimulations = Number.isFinite(requested)
    ? Math.max(1, Math.floor(requested))
    : defaultSimulations;
  const timeBudgetMs = options.timeBudgetMs ?? 380;
  const useClock = Number.isFinite(timeBudgetMs) && timeBudgetMs > 0;
  const now = options.now ?? Date.now;
  const deadline = useClock ? now() + timeBudgetMs : Number.POSITIVE_INFINITY;

  for (let simulation = 0; simulation < maxSimulations; simulation += 1) {
    if (useClock && (simulation & 31) === 0 && simulation > 0 && now() >= deadline) break;

    const path: McNode[] = [root];
    let node = root;

    while (node.terminalWinner === null && node.untried.length === 0 && node.children.length > 0) {
      let bestChild = node.children[0]!;
      let bestUct = -Infinity;
      const logVisits = Math.log(Math.max(1, node.visits));
      for (const child of node.children) {
        const visits = Math.max(1, child.visits);
        const uct = child.wins / visits + EXPLORATION * Math.sqrt(logVisits / visits);
        if (uct > bestUct) {
          bestUct = uct;
          bestChild = child;
        }
      }
      node = bestChild;
      path.push(node);
    }

    let winner: Player;
    if (node.terminalWinner !== null) {
      winner = node.terminalWinner;
    } else if (node.untried.length === 0) {
      // Full board without a recorded win (defensive): resolve it with the exact rule.
      const resolved = findWinner(Array.from(node.board) as Cell[], size);
      winner = resolved ? resolved.winner : node.playerToMove;
    } else {
      const pick = randomIndex(node.untried.length, random);
      const move = node.untried[pick]!;
      node.untried[pick] = node.untried[node.untried.length - 1]!;
      node.untried.pop();

      const mover = node.playerToMove;
      const childBoard = node.board.slice();
      childBoard[move] = mover;
      const terminalWinner = connectsAfterPlacing(childBoard, size, move, mover, neighbors)
        ? mover
        : null;
      const child = createNode(
        childBoard,
        move,
        mover,
        oppositePlayer(mover),
        terminalWinner,
        size,
        null,
      );
      node.children.push(child);
      path.push(child);
      node = child;

      winner =
        terminalWinner ??
        simulatePlayout(childBoard, size, oppositePlayer(mover), neighbors, random);
    }

    for (let index = path.length - 1; index >= 0; index -= 1) {
      const visited = path[index]!;
      visited.visits += 1;
      if (index > 0 && winner === visited.mover) visited.wins += 1;
    }
  }

  if (root.children.length === 0) return randomPick(rootMoves, random);

  // Combine the two-ply lookahead value (integer steps) with the MCTS win rate: the
  // simulations break lookahead ties and may override a one-step difference only when
  // the simulated evidence is strong. More visits win exact ties.
  const bestLookahead = Math.max(...rootMoves.map((move) => lookahead.get(move) ?? 0));
  let chosen = rootMoves[0]!;
  let bestCombined = Number.NEGATIVE_INFINITY;
  let bestVisits = -1;
  for (const child of root.children) {
    if (child.terminalWinner === player) return child.move;
    const base = lookahead.get(child.move) ?? bestLookahead;
    const rate = child.visits > 0 ? child.wins / child.visits : 0.5;
    const combined = base + MCTS_RATE_WEIGHT * (rate - 0.5);
    if (
      combined > bestCombined + 1e-9 ||
      (Math.abs(combined - bestCombined) <= 1e-9 && child.visits > bestVisits)
    ) {
      bestCombined = combined;
      bestVisits = child.visits;
      chosen = child.move;
    }
  }
  return chosen;
}

/**
 * Chooses a legal move for `player` on `board`. Returns null when the game is already
 * decided, the board is full, or no empty cell exists. Never mutates `board`.
 */
export function chooseMove(
  board: readonly Cell[],
  size: number,
  player: Player,
  difficulty: Difficulty,
  options: AiOptions = {},
): number | null {
  if (size < 1 || !Number.isInteger(size)) return null;
  const total = size * size;
  if (board.length < total) return null;
  if (findWinner(board, size) !== null) return null;

  const empties = getEmptyCells(board, size);
  if (empties.length === 0) return null;
  const random = options.random ?? Math.random;
  const neighbors = getNeighborTable(size);

  if (difficulty === 'easy') return chooseEasy(board, size, player, empties, neighbors, random);
  if (difficulty === 'normal') return chooseNormal(board, size, player, empties, neighbors, random);
  return chooseHard(board, size, player, empties, neighbors, random, options);
}
