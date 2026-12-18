/**
 * Pure rules engine for Double-Six dominoes (多米诺接龙).
 *
 * Everything here is deterministic given an injected random source, immutable and free of
 * DOM/platform APIs so it can be unit-tested in Node and reused by the AI module.
 *
 * Rules implemented:
 * - 28 tiles (0-0 … 6-6), 7 dealt to each side, 14 left in the boneyard.
 * - The side holding the highest double opens; if nobody holds a double, the side holding
 *   the highest tile opens. The opener may play any tile from hand (the chain starts with it).
 * - On each turn a tile matching either open end of the chain is played on that end.
 * - With no legal play the side must draw from the boneyard until a drawn tile is playable
 *   or the boneyard is empty; with an empty boneyard and no play the side passes.
 * - A side that empties its hand wins immediately. If both sides are stuck with an empty
 *   boneyard the round is blocked: the lower hand pip total wins, equal totals draw.
 */

export type Player = 'player' | 'ai';
export type Side = 'left' | 'right';
export type MoveSide = Side | 'start';
export type Rng = () => number;

export const MAX_PIP = 6;
export const HAND_SIZE = 7;
export const TILE_COUNT = 28;
export const PLAYERS: readonly Player[] = ['player', 'ai'];

export interface Tile {
  readonly id: string;
  /** Lower pip (0–6). */
  readonly a: number;
  /** Higher pip (0–6), `a <= b`. */
  readonly b: number;
}

export interface PlacedTile {
  readonly tile: Tile;
  /** Pip shown on the left half of the laid tile. */
  readonly left: number;
  /** Pip shown on the right half of the laid tile. */
  readonly right: number;
  readonly side: MoveSide;
  readonly by: Player;
}

export interface Move {
  readonly tileId: string;
  readonly side: MoveSide;
}

export type GameStatus = 'playing' | 'finished';
export type EndReason = 'empty-hand' | 'blocked';

export interface GameState {
  readonly hands: Record<Player, readonly Tile[]>;
  readonly boneyard: readonly Tile[];
  readonly chain: readonly PlacedTile[];
  readonly current: Player;
  readonly starter: Player;
  readonly status: GameStatus;
  readonly winner: Player | null;
  readonly endReason: EndReason | null;
  readonly lastPlaced: PlacedTile | null;
  /** Number of tiles played onto the chain. */
  readonly moves: number;
  /** Consecutive passes (reset whenever a tile is played or drawn). */
  readonly passes: number;
}

export type ActionError =
  | 'not-playing'
  | 'not-your-turn'
  | 'tile-not-in-hand'
  | 'must-start'
  | 'already-started'
  | 'no-match'
  | 'must-play'
  | 'boneyard-empty'
  | 'must-draw';

export type ActionResult =
  | {
      readonly ok: true;
      readonly state: GameState;
      readonly placed?: PlacedTile;
      readonly drawn?: Tile;
    }
  | { readonly ok: false; readonly error: ActionError };

export function opponentOf(player: Player): Player {
  return player === 'player' ? 'ai' : 'player';
}

export function makeTile(a: number, b: number): Tile {
  const low = Math.min(a, b);
  const high = Math.max(a, b);
  return { id: `${low}-${high}`, a: low, b: high };
}

export function tileLabel(tile: Tile): string {
  return `${tile.a}|${tile.b}`;
}

export function isDouble(tile: Tile): boolean {
  return tile.a === tile.b;
}

export function tilePips(tile: Tile): number {
  return tile.a + tile.b;
}

export function tileMatches(tile: Tile, pip: number): boolean {
  return tile.a === pip || tile.b === pip;
}

/** The other pip of a tile that contains `pip`. Throws when the tile does not match. */
export function otherPip(tile: Tile, pip: number): number {
  if (tile.a === pip) return tile.b;
  if (tile.b === pip) return tile.a;
  throw new Error(`Tile ${tile.id} does not contain pip ${pip}`);
}

export function createDeck(): Tile[] {
  const deck: Tile[] = [];
  for (let a = 0; a <= MAX_PIP; a += 1) {
    for (let b = a; b <= MAX_PIP; b += 1) {
      deck.push(makeTile(a, b));
    }
  }
  return deck;
}

export function sortHand(tiles: readonly Tile[]): Tile[] {
  return [...tiles].sort(
    (left, right) => right.b - left.b || right.a - left.a || left.id.localeCompare(right.id),
  );
}

/** Fisher-Yates shuffle driven by an injectable RNG; never mutates the input. */
export function shuffle<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const raw = rng();
    const unit = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
    const swap = Math.min(index, Math.floor(unit * (index + 1)));
    const temp = result[index]!;
    result[index] = result[swap]!;
    result[swap] = temp;
  }
  return result;
}

/**
 * Who opens: the holder of the highest double (6-6 beats 5-5 …); if neither hand has a
 * double, the holder of the highest tile (by high pip, then low pip) opens.
 */
export function findStarter(hands: Record<Player, readonly Tile[]>): Player {
  let bestDouble: { player: Player; value: number } | null = null;
  for (const player of PLAYERS) {
    for (const tile of hands[player]) {
      if (isDouble(tile) && (!bestDouble || tile.a > bestDouble.value)) {
        bestDouble = { player, value: tile.a };
      }
    }
  }
  if (bestDouble) return bestDouble.player;

  let bestTile: { player: Player; tile: Tile } | null = null;
  for (const player of PLAYERS) {
    for (const tile of hands[player]) {
      if (
        !bestTile ||
        tile.b > bestTile.tile.b ||
        (tile.b === bestTile.tile.b && tile.a > bestTile.tile.a)
      ) {
        bestTile = { player, tile };
      }
    }
  }
  return bestTile ? bestTile.player : 'player';
}

export interface DealResult {
  readonly hands: Record<Player, readonly Tile[]>;
  readonly boneyard: readonly Tile[];
  readonly starter: Player;
}

/** Shuffles a full deck and deals 7 tiles to each side; the rest is the boneyard. */
export function deal(rng: Rng = Math.random): DealResult {
  const deck = shuffle(createDeck(), rng);
  const playerHand = sortHand(deck.slice(0, HAND_SIZE));
  const aiHand = sortHand(deck.slice(HAND_SIZE, HAND_SIZE * 2));
  const hands: Record<Player, readonly Tile[]> = { player: playerHand, ai: aiHand };
  const boneyard = deck.slice(HAND_SIZE * 2);
  return { hands, boneyard, starter: findStarter(hands) };
}

export function createGame(rng: Rng = Math.random): GameState {
  const { hands, boneyard, starter } = deal(rng);
  return {
    hands,
    boneyard,
    chain: [],
    current: starter,
    starter,
    status: 'playing',
    winner: null,
    endReason: null,
    lastPlaced: null,
    moves: 0,
    passes: 0,
  };
}

export interface SetupOptions {
  readonly playerHand: readonly Tile[];
  readonly aiHand: readonly Tile[];
  readonly boneyard?: readonly Tile[];
  readonly chain?: readonly PlacedTile[];
  readonly current?: Player;
  readonly starter?: Player;
}

/** Builds a custom in-progress state for tests, puzzles and deterministic replays. */
export function setupGame(options: SetupOptions): GameState {
  const hands: Record<Player, readonly Tile[]> = {
    player: sortHand(options.playerHand),
    ai: sortHand(options.aiHand),
  };
  const current = options.current ?? 'player';
  return {
    hands,
    boneyard: [...(options.boneyard ?? [])],
    chain: [...(options.chain ?? [])],
    current,
    starter: options.starter ?? current,
    status: 'playing',
    winner: null,
    endReason: null,
    lastPlaced:
      options.chain && options.chain.length > 0 ? options.chain[options.chain.length - 1]! : null,
    moves: options.chain?.length ?? 0,
    passes: 0,
  };
}

export interface OpenEnds {
  readonly left: number;
  readonly right: number;
}

export function openEnds(state: GameState): OpenEnds | null {
  if (state.chain.length === 0) return null;
  return {
    left: state.chain[0]!.left,
    right: state.chain[state.chain.length - 1]!.right,
  };
}

export function handPips(tiles: readonly Tile[]): number {
  let total = 0;
  for (const tile of tiles) total += tilePips(tile);
  return total;
}

export function findInHand(state: GameState, player: Player, tileId: string): Tile | null {
  return state.hands[player].find((tile) => tile.id === tileId) ?? null;
}

/** All legal plays for `player` in the current state, in deterministic order. */
export function legalMoves(state: GameState, player: Player = state.current): Move[] {
  if (state.status !== 'playing') return [];
  const hand = state.hands[player];
  const moves: Move[] = [];
  if (state.chain.length === 0) {
    for (const tile of hand) moves.push({ tileId: tile.id, side: 'start' });
    return moves;
  }
  const ends = openEnds(state)!;
  for (const tile of hand) {
    if (tileMatches(tile, ends.left)) moves.push({ tileId: tile.id, side: 'left' });
    if (tileMatches(tile, ends.right)) moves.push({ tileId: tile.id, side: 'right' });
  }
  return moves;
}

export function hasLegalMove(state: GameState, player: Player = state.current): boolean {
  return legalMoves(state, player).length > 0;
}

export function canDraw(state: GameState, player: Player = state.current): boolean {
  return (
    state.status === 'playing' &&
    player === state.current &&
    state.boneyard.length > 0 &&
    !hasLegalMove(state, player)
  );
}

export function canPass(state: GameState, player: Player = state.current): boolean {
  return (
    state.status === 'playing' &&
    player === state.current &&
    state.boneyard.length === 0 &&
    !hasLegalMove(state, player)
  );
}

function fail(error: ActionError): ActionResult {
  return { ok: false, error };
}

/**
 * Plays a tile from `player`'s hand onto the chain. Enforces turn order, chain endpoints
 * and the empty-chain opening rule; returns a fresh state without mutating the input.
 */
export function applyPlay(state: GameState, player: Player, move: Move): ActionResult {
  if (state.status !== 'playing') return fail('not-playing');
  if (player !== state.current) return fail('not-your-turn');
  const tile = findInHand(state, player, move.tileId);
  if (!tile) return fail('tile-not-in-hand');

  let placed: PlacedTile;
  if (state.chain.length === 0) {
    if (move.side !== 'start') return fail('must-start');
    placed = { tile, left: tile.a, right: tile.b, side: 'start', by: player };
  } else if (move.side === 'left') {
    const ends = openEnds(state)!;
    if (!tileMatches(tile, ends.left)) return fail('no-match');
    placed = { tile, left: otherPip(tile, ends.left), right: ends.left, side: 'left', by: player };
  } else if (move.side === 'right') {
    const ends = openEnds(state)!;
    if (!tileMatches(tile, ends.right)) return fail('no-match');
    placed = {
      tile,
      left: ends.right,
      right: otherPip(tile, ends.right),
      side: 'right',
      by: player,
    };
  } else {
    return fail('already-started');
  }

  const remaining = state.hands[player].filter((item) => item.id !== tile.id);
  const hands: Record<Player, readonly Tile[]> = { ...state.hands, [player]: remaining };
  const chain = placed.side === 'left' ? [placed, ...state.chain] : [...state.chain, placed];
  const next: GameState = {
    ...state,
    hands,
    chain,
    current: opponentOf(player),
    lastPlaced: placed,
    moves: state.moves + 1,
    passes: 0,
  };

  if (remaining.length === 0) {
    return {
      ok: true,
      state: { ...next, status: 'finished', winner: player, endReason: 'empty-hand' },
      placed,
    };
  }
  return { ok: true, state: next, placed };
}

/** Draws one tile from the top of the boneyard; only legal when the side cannot play. */
export function applyDraw(state: GameState, player: Player = state.current): ActionResult {
  if (state.status !== 'playing') return fail('not-playing');
  if (player !== state.current) return fail('not-your-turn');
  if (hasLegalMove(state, player)) return fail('must-play');
  if (state.boneyard.length === 0) return fail('boneyard-empty');

  const [drawn, ...rest] = state.boneyard;
  const tile = drawn!;
  const hands: Record<Player, readonly Tile[]> = {
    ...state.hands,
    [player]: sortHand([...state.hands[player], tile]),
  };
  return {
    ok: true,
    state: { ...state, hands, boneyard: rest, passes: 0 },
    drawn: tile,
  };
}

/**
 * Passes the turn when the side has no legal play and the boneyard is empty. If the
 * opponent is stuck as well the round ends blocked and hand pip totals decide the winner.
 */
export function applyPass(state: GameState, player: Player = state.current): ActionResult {
  if (state.status !== 'playing') return fail('not-playing');
  if (player !== state.current) return fail('not-your-turn');
  if (hasLegalMove(state, player)) return fail('must-play');
  if (state.boneyard.length > 0) return fail('must-draw');

  const other = opponentOf(player);
  const passes = state.passes + 1;
  if (!hasLegalMove(state, other)) {
    const mine = handPips(state.hands[player]);
    const theirs = handPips(state.hands[other]);
    let winner: Player | null = null;
    if (mine < theirs) winner = player;
    else if (theirs < mine) winner = other;
    return {
      ok: true,
      state: {
        ...state,
        status: 'finished',
        winner,
        endReason: 'blocked',
        passes,
      },
    };
  }
  return { ok: true, state: { ...state, current: other, passes } };
}

/** Tiles the given side cannot see: everything outside its own hand and the chain. */
export function unseenTiles(state: GameState, player: Player): Tile[] {
  const known = new Set<string>();
  for (const tile of state.hands[player]) known.add(tile.id);
  for (const placed of state.chain) known.add(placed.tile.id);
  return createDeck().filter((tile) => !known.has(tile.id));
}

/** Describes the result for the human side; null while the game is still running. */
export function classifyResult(
  state: GameState,
  human: Player = 'player',
): 'win' | 'loss' | 'draw' | null {
  if (state.status === 'playing') return null;
  if (state.winner === null) return 'draw';
  return state.winner === human ? 'win' : 'loss';
}
