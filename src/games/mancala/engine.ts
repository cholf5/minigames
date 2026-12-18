/**
 * Pure Kalah (mancala) rules.
 *
 * Board layout (viewed from the human side, South):
 *
 *   [North store]  N0  N1  N2  N3  N4  N5   (top row, left to right)
 *   (empty)        S0  S1  S2  S3  S4  S5   [South store] (bottom row)
 *
 * Internally everything lives on one 14-slot ring walked counter-clockwise:
 *
 *   0..5   South pits S0..S5 (left to right)
 *   6      South store
 *   7..12  North pits N5..N0 (ring order; N0 sits leftmost on screen)
 *   13     North store
 *
 * - 6 pits and one store per side, 4 stones per pit (48 in total).
 * - A move picks a non-empty own pit and sows every stone one by one into the
 *   following slots, skipping the opponent's store. The mover's own store is used.
 * - Landing the last stone in the own store grants an extra turn.
 * - Landing the last stone in an own pit that was empty before that stone landed,
 *   while the opposite pit holds stones, captures that stone plus the whole opposite
 *   pit into the mover's store.
 * - When either side has no stones left in its pits the game ends: both sides sweep
 *   their remaining pit stones into their own stores and the larger store wins;
 *   equal stores are a draw.
 *
 * No DOM, storage, timers or sound may live here: this module is deterministic and
 * Node-testable. The AI (`ai.ts`) and the UI own everything else.
 */

export const PITS_PER_SIDE = 6;
export const RING_SIZE = 14;
export const INITIAL_STONES = 4;
export const TOTAL_STONES = PITS_PER_SIDE * 2 * INITIAL_STONES;
export const SOUTH_STORE = 6;
export const NORTH_STORE = 13;

export type Player = 'south' | 'north';
export const SOUTH: Player = 'south';
export const NORTH: Player = 'north';

export type GameStatus = 'playing' | 'finished';
export type Winner = Player | 'draw';

/** Ring slots of the South pits, left to right on screen. */
export const SOUTH_PITS: readonly number[] = [0, 1, 2, 3, 4, 5];
/** Ring slots of the North pits in ring (counter-clockwise) order. */
export const NORTH_PITS: readonly number[] = [7, 8, 9, 10, 11, 12];

export interface BoardState {
  /** 14 slot counts: South pits, South store, North pits, North store. */
  readonly ring: readonly number[];
  readonly current: Player;
  readonly status: GameStatus;
  readonly winner: Winner | null;
}

/** One stone landing during a sow, in order. Drives the UI animation. */
export interface SowStep {
  readonly ringIndex: number;
  readonly player: Player;
  readonly isStore: boolean;
}

export interface MoveOutcome {
  readonly player: Player;
  readonly pit: number;
  readonly stones: number;
  /** True only when the game continues and the mover sows again. */
  readonly extraTurn: boolean;
  readonly capturedStones: number;
  readonly capturedOpponentPit: number | null;
  readonly landedInStore: boolean;
  readonly state: BoardState;
}

export interface MoveResult extends MoveOutcome {
  readonly steps: readonly SowStep[];
}

/** Readable description of a custom position; arrays are left-to-right on screen. */
export interface PositionInput {
  south?: readonly number[];
  north?: readonly number[];
  southStore?: number;
  northStore?: number;
  current?: Player;
}

export function getOpponent(player: Player): Player {
  return player === SOUTH ? NORTH : SOUTH;
}

export function storeOf(player: Player): number {
  return player === SOUTH ? SOUTH_STORE : NORTH_STORE;
}

export function pitsOf(player: Player): readonly number[] {
  return player === SOUTH ? SOUTH_PITS : NORTH_PITS;
}

/** Owner of a ring slot, or null for the two stores. */
export function pitOwner(ringIndex: number): Player | null {
  if (!Number.isInteger(ringIndex)) return null;
  if (ringIndex >= 0 && ringIndex < PITS_PER_SIDE) return SOUTH;
  if (ringIndex >= 7 && ringIndex <= 12) return NORTH;
  return null;
}

export function isOwnPit(player: Player, ringIndex: number): boolean {
  return pitOwner(ringIndex) === player;
}

/** Screen column (1..6, left to right) of a pit, or null for a store. */
export function pitColumn(ringIndex: number): number | null {
  const owner = pitOwner(ringIndex);
  if (owner === SOUTH) return ringIndex + 1;
  if (owner === NORTH) return 13 - ringIndex;
  return null;
}

/** Ring slot for a player's pit at a screen column (1..6, left to right). */
export function pitRing(player: Player, column: number): number {
  const clamped = Math.min(PITS_PER_SIDE, Math.max(1, Math.floor(column)));
  return player === SOUTH ? clamped - 1 : 13 - clamped;
}

/** The pit directly across the board from a pit; null for stores. */
export function oppositePit(ringIndex: number): number | null {
  return pitOwner(ringIndex) === null ? null : 12 - ringIndex;
}

function toCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function countPitStones(ring: readonly number[], player: Player): number {
  let total = 0;
  for (const pit of pitsOf(player)) total += ring[pit] ?? 0;
  return total;
}

export function totalStones(state: BoardState): number {
  let total = 0;
  for (const value of state.ring) total += value ?? 0;
  return total;
}

/** Sweeps both sides' pit stones into their stores and marks the game finished. */
function finalizeIfOver(state: BoardState): BoardState {
  if (state.status !== 'playing') return state;
  const southPits = countPitStones(state.ring, SOUTH);
  const northPits = countPitStones(state.ring, NORTH);
  if (southPits > 0 && northPits > 0) return state;

  const ring = [...state.ring];
  ring[SOUTH_STORE] = (ring[SOUTH_STORE] ?? 0) + southPits;
  ring[NORTH_STORE] = (ring[NORTH_STORE] ?? 0) + northPits;
  for (const pit of SOUTH_PITS) ring[pit] = 0;
  for (const pit of NORTH_PITS) ring[pit] = 0;

  const southStore = ring[SOUTH_STORE] ?? 0;
  const northStore = ring[NORTH_STORE] ?? 0;
  const winner: Winner =
    southStore === northStore ? 'draw' : southStore > northStore ? SOUTH : NORTH;
  return { ring, current: state.current, status: 'finished', winner };
}

export function createInitialState(): BoardState {
  const ring = Array.from({ length: RING_SIZE }, (_, index) =>
    index === SOUTH_STORE || index === NORTH_STORE ? 0 : INITIAL_STONES,
  );
  return { ring, current: SOUTH, status: 'playing', winner: null };
}

/**
 * Builds a position from human-readable rows (left to right on screen). Missing pits
 * are empty. A position where either side has no pit stones is swept and finished.
 */
export function createState(input: PositionInput = {}): BoardState {
  const ring = Array<number>(RING_SIZE).fill(0);
  for (let column = 0; column < PITS_PER_SIDE; column += 1) {
    ring[column] = toCount(input.south?.[column]);
    ring[12 - column] = toCount(input.north?.[column]);
  }
  ring[SOUTH_STORE] = toCount(input.southStore);
  ring[NORTH_STORE] = toCount(input.northStore);
  const state: BoardState = {
    ring,
    current: input.current === NORTH ? NORTH : SOUTH,
    status: 'playing',
    winner: null,
  };
  return finalizeIfOver(state);
}

/** Ring slots the side to move may sow from; empty once the game is finished. */
export function legalMoves(state: BoardState): number[] {
  if (state.status !== 'playing') return [];
  const moves: number[] = [];
  for (const pit of pitsOf(state.current)) {
    if ((state.ring[pit] ?? 0) > 0) moves.push(pit);
  }
  return moves;
}

export function isLegalMove(state: BoardState, pit: number): boolean {
  if (state.status !== 'playing') return false;
  return pitOwner(pit) === state.current && (state.ring[pit] ?? 0) > 0;
}

interface ResolvedMove {
  outcome: MoveOutcome;
  steps: SowStep[] | null;
}

function resolveMove(state: BoardState, pit: number, collectSteps: boolean): ResolvedMove | null {
  if (state.status !== 'playing') return null;
  if (!Number.isInteger(pit)) return null;
  const player = state.current;
  if (pitOwner(pit) !== player) return null;
  const stones = state.ring[pit] ?? 0;
  if (stones <= 0) return null;

  const opponent = getOpponent(player);
  const ownStore = storeOf(player);
  const opponentStore = storeOf(opponent);
  const ring = [...state.ring];
  ring[pit] = 0;

  const steps: SowStep[] | null = collectSteps ? [] : null;
  let position = pit;
  for (let step = 0; step < stones; step += 1) {
    position += 1;
    if (position >= RING_SIZE) position = 0;
    if (position === opponentStore) {
      position += 1;
      if (position >= RING_SIZE) position = 0;
    }
    ring[position] = (ring[position] ?? 0) + 1;
    if (steps) steps.push({ ringIndex: position, player, isStore: position === ownStore });
  }

  const landedInStore = position === ownStore;
  let capturedStones = 0;
  let capturedOpponentPit: number | null = null;
  if (!landedInStore && pitOwner(position) === player) {
    const opposite = oppositePit(position);
    // The landing pit holds exactly one stone, so it was empty before the last stone.
    if (ring[position] === 1 && opposite !== null && (ring[opposite] ?? 0) > 0) {
      capturedOpponentPit = opposite;
      capturedStones = 1 + (ring[opposite] ?? 0);
      ring[position] = 0;
      ring[opposite] = 0;
      ring[ownStore] = (ring[ownStore] ?? 0) + capturedStones;
    }
  }

  const settled = finalizeIfOver({
    ring,
    current: player,
    status: 'playing',
    winner: null,
  });
  const finished = settled.status === 'finished';
  const extraTurn = landedInStore && !finished;
  const next: BoardState = finished
    ? settled
    : { ...settled, current: extraTurn ? player : opponent };

  const outcome: MoveOutcome = {
    player,
    pit,
    stones,
    extraTurn,
    capturedStones,
    capturedOpponentPit,
    landedInStore,
    state: next,
  };
  return { outcome, steps };
}

/** Full move simulation including every sow step; null when the move is illegal. */
export function simulateMove(state: BoardState, pit: number): MoveResult | null {
  const resolved = resolveMove(state, pit, true);
  if (!resolved) return null;
  return { ...resolved.outcome, steps: resolved.steps ?? [] };
}

/** Same rules without the animation steps; cheaper for AI search. */
export function applyMove(state: BoardState, pit: number): MoveOutcome | null {
  return resolveMove(state, pit, false)?.outcome ?? null;
}
