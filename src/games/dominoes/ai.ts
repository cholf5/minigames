/**
 * Computer opponents for Double-Six dominoes. Pure and deterministic apart from the
 * injected random source used by the easy level.
 *
 * - easy: picks a uniformly random legal move.
 * - normal: heuristic that sheds high pips, keeps doubles for later and prefers moves
 *   that leave follow-up tiles in hand.
 * - hard: also counts unseen tiles to block the opponent's open ends, weighs blocking
 *   more once the boneyard is empty, and plans its own follow-up chain.
 */

import {
  findInHand,
  handPips,
  hasLegalMove,
  legalMoves,
  openEnds,
  otherPip,
  tileMatches,
  tilePips,
  unseenTiles,
  type GameState,
  type Move,
  type Player,
  type Tile,
} from './engine';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface DifficultyInfo {
  readonly id: Difficulty;
  readonly label: string;
  readonly hint: string;
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  { id: 'easy', label: '简单', hint: '随机挑一张能出的牌，常常错过封锁机会' },
  { id: 'normal', label: '普通', hint: '优先出大点数、保留双牌，并照顾自己的后续出牌' },
  { id: 'hard', label: '困难', hint: '记牌算张，封锁对手开放端并规划连续出牌' },
];

export const DIFFICULTY_IDS: readonly Difficulty[] = DIFFICULTIES.map((item) => item.id);

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export function difficultyLabel(difficulty: Difficulty): string {
  return DIFFICULTIES.find((item) => item.id === difficulty)?.label ?? difficulty;
}

export interface AiOptions {
  /** Random source in [0, 1); used by the easy level only. Defaults to Math.random. */
  readonly random?: () => number;
}

export type AiAction =
  | { readonly type: 'play'; readonly move: Move }
  | { readonly type: 'draw' }
  | { readonly type: 'pass' };

interface Simulation {
  readonly tile: Tile;
  readonly left: number;
  readonly right: number;
  readonly remaining: readonly Tile[];
}

function simulateMove(state: GameState, player: Player, move: Move): Simulation | null {
  const tile = findInHand(state, player, move.tileId);
  if (!tile) return null;
  const remaining = state.hands[player].filter((item) => item.id !== tile.id);
  if (state.chain.length === 0) {
    if (move.side !== 'start') return null;
    return { tile, left: tile.a, right: tile.b, remaining };
  }
  const ends = openEnds(state);
  if (!ends) return null;
  if (move.side === 'left') {
    if (!tileMatches(tile, ends.left)) return null;
    return { tile, left: otherPip(tile, ends.left), right: ends.right, remaining };
  }
  if (move.side === 'right') {
    if (!tileMatches(tile, ends.right)) return null;
    return { tile, left: ends.left, right: otherPip(tile, ends.right), remaining };
  }
  return null;
}

function ownFollowUps(remaining: readonly Tile[], left: number, right: number): number {
  let count = 0;
  for (const tile of remaining) {
    if (tileMatches(tile, left)) count += 1;
    if (tileMatches(tile, right)) count += 1;
  }
  return count;
}

/** Simple heuristic: shed heavy tiles, hold doubles back, keep own follow-ups open. */
export function scoreNormal(state: GameState, player: Player, move: Move): number {
  const sim = simulateMove(state, player, move);
  if (!sim) return Number.NEGATIVE_INFINITY;
  if (sim.remaining.length === 0) return 100_000;
  let score = tilePips(sim.tile);
  if (sim.tile.a === sim.tile.b) score -= 3.5;
  score += ownFollowUps(sim.remaining, sim.left, sim.right) * 1.8;
  return score;
}

/**
 * Hard heuristic: expected opponent replies from unseen tiles (exact when the boneyard
 * is empty), own follow-up moves, pip shedding and blocked-endgame hand weight.
 */
export function scoreHard(
  state: GameState,
  player: Player,
  move: Move,
  unseen: readonly Tile[] = unseenTiles(state, player),
): number {
  const sim = simulateMove(state, player, move);
  if (!sim) return Number.NEGATIVE_INFINITY;
  if (sim.remaining.length === 0) return 1_000_000;

  const opponent = player === 'player' ? 'ai' : 'player';
  const opponentHandSize = state.hands[opponent].length;
  const boneyardEmpty = state.boneyard.length === 0;
  const unseenTotal = unseen.length;
  let score = 0;

  if (boneyardEmpty) {
    // With an empty boneyard the unseen tiles are exactly the opponent's hand.
    let opponentMoves = 0;
    for (const tile of unseen) {
      if (tileMatches(tile, sim.left)) opponentMoves += 1;
      if (tileMatches(tile, sim.right)) opponentMoves += 1;
    }
    score -= opponentMoves * 14;
    if (opponentMoves === 0) score += 22;
  } else if (unseenTotal > 0 && opponentHandSize > 0) {
    let playableTiles = 0;
    for (const tile of unseen) {
      if (tileMatches(tile, sim.left) || tileMatches(tile, sim.right)) playableTiles += 1;
    }
    const expected = (playableTiles * opponentHandSize) / unseenTotal;
    score -= expected * 6.5;
  }

  score += ownFollowUps(sim.remaining, sim.left, sim.right) * 5;
  score += tilePips(sim.tile) * 0.9;
  score -= handPips(sim.remaining) * 0.12;
  // Holding a double gives control over that pip; keep a small bonus for saving it.
  if (sim.tile.a === sim.tile.b && sim.remaining.length > 1) score -= 0.6;
  return score;
}

function chooseEasy(moves: readonly Move[], random: () => number): Move {
  const raw = random();
  const unit = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  const index = Math.floor(unit * moves.length);
  return { ...moves[index]! };
}

function chooseBest(
  state: GameState,
  player: Player,
  moves: readonly Move[],
  difficulty: 'normal' | 'hard',
): Move {
  const unseen = difficulty === 'hard' ? unseenTiles(state, player) : [];
  let bestMove: Move = moves[0]!;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const move of moves) {
    const score =
      difficulty === 'hard'
        ? scoreHard(state, player, move, unseen)
        : scoreNormal(state, player, move);
    if (score > bestScore) {
      bestScore = score;
      bestMove = move;
    }
  }
  return { ...bestMove };
}

/** Picks a legal play for `player`; returns null when no legal play exists. */
export function chooseMove(
  state: GameState,
  player: Player,
  difficulty: Difficulty,
  options: AiOptions = {},
): Move | null {
  if (state.status !== 'playing') return null;
  const moves = legalMoves(state, player);
  if (moves.length === 0) return null;
  if (difficulty === 'easy') return chooseEasy(moves, options.random ?? Math.random);
  return chooseBest(state, player, moves, difficulty);
}

/**
 * The next action for `player`: a legal move when one exists, otherwise draw from the
 * boneyard, otherwise pass. Returns null when it is not that side's turn or the round is over.
 */
export function chooseAction(
  state: GameState,
  player: Player,
  difficulty: Difficulty,
  options: AiOptions = {},
): AiAction | null {
  if (state.status !== 'playing' || state.current !== player) return null;
  const moves = legalMoves(state, player);
  if (moves.length > 0) {
    const move =
      difficulty === 'easy'
        ? chooseEasy(moves, options.random ?? Math.random)
        : chooseBest(state, player, moves, difficulty);
    return { type: 'play', move };
  }
  if (state.boneyard.length > 0) return { type: 'draw' };
  if (!hasLegalMove(state, player)) return { type: 'pass' };
  return null;
}
