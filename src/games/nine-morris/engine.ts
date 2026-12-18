/**
 * Pure Nine Men's Morris rules.
 *
 * Board: three concentric squares (rings 0–2, outer to inner) with three points per
 * side, 24 points in total. Points are numbered clockwise ring by ring:
 *   0–7   outer ring  (top-left corner → top-middle → top-right → …)
 *   8–15  middle ring
 *   16–23 inner ring
 * Adjacent points are joined by the square edges and four spokes; every mill is a
 * corner–middle–corner row/column or a spoke (16 mills in total).
 *
 * Rules implemented (all explained in the in-game rules panel):
 * - Placing: both sides start with 9 pieces in hand; on a turn a piece is placed on any
 *   empty point. Once both hands are empty the moving stage begins.
 * - Moving: a piece slides along a line to an adjacent empty point.
 * - Flying: a side with exactly 3 pieces on the board and none in hand may move to any
 *   empty point.
 * - Mills: a newly formed mill (a mill through the point that was just filled) lets the
 *   mover remove one enemy piece. A mill that merely stayed complete while another piece
 *   moved does not earn a capture, so the same mill cannot be farmed without breaking
 *   and re-forming it.
 * - Capture protection: a piece inside an enemy mill cannot be removed unless every
 *   enemy piece on the board is part of a mill.
 * - Win: the opponent has fewer than 3 pieces left (in hand and on board) or has no
 *   legal move when their turn begins. Draw: `DRAW_NO_CAPTURE_PLIES` consecutive
 *   actions without a capture.
 *
 * No DOM, storage, timers or sound may live here: this module is deterministic and
 * Node-testable. The AI (`ai.ts`) and the UI own everything else.
 */

export const POINT_COUNT = 24;
export const PIECES_PER_PLAYER = 9;
export const MIN_PIECES = 3;
/** Consecutive place/move actions without a capture after which the game is drawn. */
export const DRAW_NO_CAPTURE_PLIES = 50;

export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

export type Cell = 0 | 1 | 2;
export type Player = 'black' | 'white';
export type Phase = 'placing' | 'moving' | 'flying';
export type GameStatus = 'playing' | 'won' | 'draw';
export type EndReason = 'under-three' | 'blocked' | 'no-capture';
export type Direction = 'up' | 'down' | 'left' | 'right';

export const BLACK_PLAYER: Player = 'black';
export const WHITE_PLAYER: Player = 'white';

export interface PointInfo {
  id: number;
  ring: 0 | 1 | 2;
  /** Grid coordinates 0–6 on the 7×7 lattice (row from top, column from left). */
  row: number;
  col: number;
}

const POINT_COORDS: ReadonlyArray<readonly [number, number]> = [
  // outer ring 0–7 (clockwise from top-left)
  [0, 0],
  [0, 3],
  [0, 6],
  [3, 6],
  [6, 6],
  [6, 3],
  [6, 0],
  [3, 0],
  // middle ring 8–15
  [1, 1],
  [1, 3],
  [1, 5],
  [3, 5],
  [5, 5],
  [5, 3],
  [5, 1],
  [3, 1],
  // inner ring 16–23
  [2, 2],
  [2, 3],
  [2, 4],
  [3, 4],
  [4, 4],
  [4, 3],
  [4, 2],
  [3, 2],
];

/** 24 points in ring order. */
export const POINTS: readonly PointInfo[] = POINT_COORDS.map(([row, col], id) => ({
  id,
  ring: Math.floor(id / 8) as 0 | 1 | 2,
  row,
  col,
}));

/** Adjacent points for each point (ring edges plus the four spokes). */
export const NEIGHBORS: readonly (readonly number[])[] = [
  // outer ring
  [1, 7],
  [0, 2, 9],
  [1, 3],
  [2, 4, 11],
  [3, 5],
  [4, 6, 13],
  [5, 7],
  [6, 0, 15],
  // middle ring
  [9, 15],
  [8, 10, 1, 17],
  [9, 11],
  [10, 12, 3, 19],
  [11, 13],
  [12, 14, 5, 21],
  [13, 15],
  [14, 8, 7, 23],
  // inner ring
  [17, 23],
  [16, 18, 9],
  [17, 19],
  [18, 20, 11],
  [19, 21],
  [20, 22, 13],
  [21, 23],
  [22, 16, 15],
];

/** Every mill as [corner, middle, corner] or [outer, middle, inner]. */
export const MILLS: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [2, 3, 4],
  [4, 5, 6],
  [6, 7, 0],
  [8, 9, 10],
  [10, 11, 12],
  [12, 13, 14],
  [14, 15, 8],
  [16, 17, 18],
  [18, 19, 20],
  [20, 21, 22],
  [22, 23, 16],
  [1, 9, 17],
  [3, 11, 19],
  [5, 13, 21],
  [7, 15, 23],
];

/** Indices into `MILLS` for every mill that passes through each point. */
export const MILLS_BY_POINT: readonly (readonly number[])[] = POINTS.map((point) =>
  MILLS.reduce<number[]>((acc, mill, index) => {
    if (mill.includes(point.id)) acc.push(index);
    return acc;
  }, []),
);

/** Undirected edges between adjacent points, each listed once. */
export const EDGES: readonly (readonly [number, number])[] = (() => {
  const edges: Array<readonly [number, number]> = [];
  for (let from = 0; from < POINT_COUNT; from += 1) {
    for (const to of NEIGHBORS[from] ?? []) {
      if (from < to) edges.push([from, to]);
    }
  }
  return edges;
})();

const RING_NAMES = ['外圈', '中圈', '内圈'] as const;
const SLOT_NAMES = ['左上', '上中', '右上', '右中', '右下', '下中', '左下', '左中'] as const;

/** Human-readable Chinese name of a point, e.g. "外圈左上". */
export function pointName(point: number): string {
  const info = POINTS[point];
  if (!info) return `点位 ${point}`;
  return `${RING_NAMES[info.ring]}${SLOT_NAMES[point % 8]}`;
}

export function otherPlayer(player: Player): Player {
  return player === BLACK_PLAYER ? WHITE_PLAYER : BLACK_PLAYER;
}

export function playerCell(player: Player): Cell {
  return player === BLACK_PLAYER ? BLACK : WHITE;
}

export function cellOwner(cell: Cell): Player | null {
  if (cell === BLACK) return BLACK_PLAYER;
  if (cell === WHITE) return WHITE_PLAYER;
  return null;
}

export function isPoint(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < POINT_COUNT;
}

export function areAdjacent(from: number, to: number): boolean {
  if (!isPoint(from) || !isPoint(to)) return false;
  return (NEIGHBORS[from] ?? []).includes(to);
}

export type Action =
  | { type: 'place'; to: number }
  | { type: 'move'; from: number; to: number }
  | { type: 'capture'; at: number };

export function cloneAction(action: Action): Action {
  return { ...action };
}

export function actionKey(action: Action): string {
  if (action.type === 'place') return `place:${action.to}`;
  if (action.type === 'move') return `move:${action.from}-${action.to}`;
  return `capture:${action.at}`;
}

export interface LastMove {
  player: Player;
  /** Origin point for a move; null for a placement. */
  from: number | null;
  to: number;
  /** Captured point, once the mover has removed a piece. */
  captured: number | null;
  /** True when the place/move action completed a new mill. */
  mill: boolean;
}

export interface GameState {
  board: Cell[];
  turn: Player;
  startingPlayer: Player;
  inHand: Record<Player, number>;
  /** True while the side to move owes a capture after forming a mill. */
  pendingCapture: boolean;
  status: GameStatus;
  winner: Player | null;
  endReason: EndReason | null;
  pliesSinceCapture: number;
  /** Number of place/move actions played so far (captures are not counted). */
  moveCount: number;
  lastMove: LastMove | null;
}

export interface StateSetup {
  board?: readonly Cell[];
  turn?: Player;
  startingPlayer?: Player;
  inHand?: Partial<Record<Player, number>>;
  pliesSinceCapture?: number;
}

export interface ActionOutcome {
  action: Action;
  player: Player;
  millFormed: boolean;
  requiresCapture: boolean;
  captured: number | null;
  status: GameStatus;
  winner: Player | null;
  endReason: EndReason | null;
}

export interface ActionResult {
  state: GameState;
  outcome: ActionOutcome;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function normalizeBoard(board: readonly Cell[] | undefined): Cell[] {
  const next = Array<Cell>(POINT_COUNT).fill(EMPTY);
  if (!board) return next;
  for (let point = 0; point < POINT_COUNT; point += 1) {
    const value = board[point];
    if (value === BLACK || value === WHITE) next[point] = value;
  }
  return next;
}

export function cloneState(state: GameState): GameState {
  return {
    ...state,
    board: [...state.board],
    inHand: { ...state.inHand },
    lastMove: state.lastMove ? { ...state.lastMove } : null,
  };
}

export function countOnBoard(board: readonly Cell[], player: Player): number {
  const cell = playerCell(player);
  let count = 0;
  for (let point = 0; point < POINT_COUNT; point += 1) {
    if (board[point] === cell) count += 1;
  }
  return count;
}

/** Pieces on the board plus pieces still waiting to be placed. */
export function countTotal(state: GameState, player: Player): number {
  return countOnBoard(state.board, player) + state.inHand[player];
}

export function emptyPoints(board: readonly Cell[]): number[] {
  const points: number[] = [];
  for (let point = 0; point < POINT_COUNT; point += 1) {
    if (board[point] === EMPTY) points.push(point);
  }
  return points;
}

/** Indices of completed mills through `point` for `player`. */
export function completedMillsAt(board: readonly Cell[], point: number, player: Player): number[] {
  const cell = playerCell(player);
  const result: number[] = [];
  for (const millIndex of MILLS_BY_POINT[point] ?? []) {
    const mill = MILLS[millIndex]!;
    if (mill.every((p) => board[p] === cell)) result.push(millIndex);
  }
  return result;
}

export function completedMills(board: readonly Cell[], player: Player): number[] {
  const cell = playerCell(player);
  const result: number[] = [];
  for (let index = 0; index < MILLS.length; index += 1) {
    const mill = MILLS[index]!;
    if (mill.every((p) => board[p] === cell)) result.push(index);
  }
  return result;
}

export function isInMill(board: readonly Cell[], point: number, player: Player): boolean {
  return completedMillsAt(board, point, player).length > 0;
}

/**
 * Enemy pieces that may be removed from `board` for `victim`: pieces inside a mill are
 * protected unless every piece the victim has on the board sits in a mill.
 */
export function capturablePieces(board: readonly Cell[], victim: Player): number[] {
  const cell = playerCell(victim);
  const own: number[] = [];
  const unprotected: number[] = [];
  for (let point = 0; point < POINT_COUNT; point += 1) {
    if (board[point] !== cell) continue;
    own.push(point);
    if (!isInMill(board, point, victim)) unprotected.push(point);
  }
  if (own.length === 0) return [];
  return unprotected.length > 0 ? unprotected : own;
}

/** True when `player` has no pieces in hand and exactly three on the board. */
export function canFly(state: GameState, player: Player): boolean {
  return state.inHand[player] === 0 && countOnBoard(state.board, player) === MIN_PIECES;
}

/** Global stage: placing while either side still holds pieces, then flying or moving. */
export function phaseOf(state: GameState): Phase {
  if (state.inHand.black > 0 || state.inHand.white > 0) return 'placing';
  if (canFly(state, BLACK_PLAYER) || canFly(state, WHITE_PLAYER)) return 'flying';
  return 'moving';
}

function hasAnyMove(state: GameState, player: Player): boolean {
  if (state.inHand[player] > 0) {
    return state.board.some((cell) => cell === EMPTY);
  }
  const cell = playerCell(player);
  const flying = canFly(state, player);
  for (let from = 0; from < POINT_COUNT; from += 1) {
    if (state.board[from] !== cell) continue;
    if (flying) {
      if (state.board.some((value) => value === EMPTY)) return true;
    } else if ((NEIGHBORS[from] ?? []).some((to) => state.board[to] === EMPTY)) {
      return true;
    }
  }
  return false;
}

/** Marks a fresh state as finished when a side is already beaten at the start. */
function resolveInitialStatus(state: GameState): void {
  const opponent = otherPlayer(state.turn);
  if (countTotal(state, state.turn) < MIN_PIECES) {
    state.status = 'won';
    state.winner = opponent;
    state.endReason = 'under-three';
    return;
  }
  if (countTotal(state, opponent) < MIN_PIECES) {
    state.status = 'won';
    state.winner = state.turn;
    state.endReason = 'under-three';
    return;
  }
  if (!hasAnyMove(state, state.turn)) {
    state.status = 'won';
    state.winner = opponent;
    state.endReason = 'blocked';
  }
}

export function createState(setup: StateSetup = {}): GameState {
  const startingPlayer = setup.startingPlayer ?? setup.turn ?? BLACK_PLAYER;
  const board = normalizeBoard(setup.board);
  const placedBlack = countOnBoard(board, BLACK_PLAYER);
  const placedWhite = countOnBoard(board, WHITE_PLAYER);
  const inHand = {
    black:
      setup.inHand?.black !== undefined
        ? clampInt(setup.inHand.black, 0, PIECES_PER_PLAYER)
        : Math.max(0, PIECES_PER_PLAYER - placedBlack),
    white:
      setup.inHand?.white !== undefined
        ? clampInt(setup.inHand.white, 0, PIECES_PER_PLAYER)
        : Math.max(0, PIECES_PER_PLAYER - placedWhite),
  };
  const state: GameState = {
    board,
    turn: setup.turn ?? startingPlayer,
    startingPlayer,
    inHand,
    pendingCapture: false,
    status: 'playing',
    winner: null,
    endReason: null,
    pliesSinceCapture:
      setup.pliesSinceCapture !== undefined ? Math.max(0, Math.floor(setup.pliesSinceCapture)) : 0,
    moveCount: 0,
    lastMove: null,
  };
  resolveInitialStatus(state);
  return state;
}

export function createInitialState(startingPlayer: Player = BLACK_PLAYER): GameState {
  return createState({ startingPlayer, turn: startingPlayer });
}

/** Legal actions for the side to move; empty once the game has finished. */
export function generateActions(state: GameState): Action[] {
  if (state.status !== 'playing') return [];
  const player = state.turn;
  const cell = playerCell(player);

  if (state.pendingCapture) {
    return capturablePieces(state.board, otherPlayer(player)).map((at) => ({
      type: 'capture',
      at,
    }));
  }

  if (state.inHand[player] > 0) {
    const actions: Action[] = [];
    for (let to = 0; to < POINT_COUNT; to += 1) {
      if (state.board[to] === EMPTY) actions.push({ type: 'place', to });
    }
    return actions;
  }

  const actions: Action[] = [];
  const flying = canFly(state, player);
  for (let from = 0; from < POINT_COUNT; from += 1) {
    if (state.board[from] !== cell) continue;
    if (flying) {
      for (let to = 0; to < POINT_COUNT; to += 1) {
        if (state.board[to] === EMPTY) actions.push({ type: 'move', from, to });
      }
    } else {
      const targets = [...(NEIGHBORS[from] ?? [])].sort((a, b) => a - b);
      for (const to of targets) {
        if (state.board[to] === EMPTY) actions.push({ type: 'move', from, to });
      }
    }
  }
  return actions;
}

export function legalActionsFor(state: GameState, player: Player): Action[] {
  if (state.status !== 'playing' || state.turn !== player) return [];
  return generateActions(state);
}

/**
 * Applies one legal action without mutating `state`. Returns null for any illegal action.
 * A place/move that forms a new mill and leaves the opponent with a removable piece keeps
 * the turn with the mover (`pendingCapture = true`) until a capture action is played.
 */
export function applyAction(state: GameState, action: Action): ActionResult | null {
  if (state.status !== 'playing') return null;
  const mover = state.turn;
  const opponent = otherPlayer(mover);
  const moverCell = playerCell(mover);

  if (state.pendingCapture) {
    if (action.type !== 'capture') return null;
    const targets = capturablePieces(state.board, opponent);
    if (!targets.includes(action.at)) return null;

    const next = cloneState(state);
    next.board[action.at] = EMPTY;
    next.pendingCapture = false;
    next.pliesSinceCapture = 0;
    if (next.lastMove) next.lastMove = { ...next.lastMove, captured: action.at };

    if (countTotal(next, opponent) < MIN_PIECES) {
      next.status = 'won';
      next.winner = mover;
      next.endReason = 'under-three';
    } else {
      next.turn = opponent;
      if (!hasAnyMove(next, opponent)) {
        next.status = 'won';
        next.winner = mover;
        next.endReason = 'blocked';
        next.turn = mover;
      }
    }
    return {
      state: next,
      outcome: {
        action: cloneAction(action),
        player: mover,
        millFormed: false,
        requiresCapture: false,
        captured: action.at,
        status: next.status,
        winner: next.winner,
        endReason: next.endReason,
      },
    };
  }

  if (action.type === 'capture') return null;

  if (action.type === 'place') {
    if (state.inHand[mover] <= 0) return null;
    if (!isPoint(action.to) || state.board[action.to] !== EMPTY) return null;
  } else {
    if (state.inHand[mover] > 0) return null;
    if (!isPoint(action.from) || !isPoint(action.to) || action.from === action.to) return null;
    if (state.board[action.from] !== moverCell || state.board[action.to] !== EMPTY) return null;
    if (!canFly(state, mover) && !areAdjacent(action.from, action.to)) return null;
  }

  const next = cloneState(state);
  if (action.type === 'place') {
    next.board[action.to] = moverCell;
    next.inHand[mover] -= 1;
  } else {
    next.board[action.from] = EMPTY;
    next.board[action.to] = moverCell;
  }
  next.moveCount += 1;

  const millFormed = completedMillsAt(next.board, action.to, mover).length > 0;
  next.lastMove = {
    player: mover,
    from: action.type === 'move' ? action.from : null,
    to: action.to,
    captured: null,
    mill: millFormed,
  };

  const targets = millFormed ? capturablePieces(next.board, opponent) : [];
  if (targets.length > 0) {
    next.pendingCapture = true;
  } else {
    next.pliesSinceCapture += 1;
    next.turn = opponent;
    if (countTotal(next, opponent) < MIN_PIECES) {
      next.status = 'won';
      next.winner = mover;
      next.endReason = 'under-three';
      next.turn = mover;
    } else if (!hasAnyMove(next, opponent)) {
      next.status = 'won';
      next.winner = mover;
      next.endReason = 'blocked';
      next.turn = mover;
    } else if (next.pliesSinceCapture >= DRAW_NO_CAPTURE_PLIES) {
      next.status = 'draw';
      next.winner = null;
      next.endReason = 'no-capture';
    }
  }

  return {
    state: next,
    outcome: {
      action: cloneAction(action),
      player: mover,
      millFormed,
      requiresCapture: targets.length > 0,
      captured: null,
      status: next.status,
      winner: next.winner,
      endReason: next.endReason,
    },
  };
}

/**
 * Keyboard cursor navigation: picks the nearest point in the requested direction,
 * strongly preferring points on the same row/column.
 */
export function moveCursor(point: number, direction: Direction): number {
  const origin = POINTS[point];
  if (!origin) return point;
  let best = point;
  let bestScore = Infinity;
  for (const candidate of POINTS) {
    let along = 0;
    let across = 0;
    if (direction === 'left') {
      if (candidate.col >= origin.col) continue;
      along = origin.col - candidate.col;
      across = Math.abs(candidate.row - origin.row);
    } else if (direction === 'right') {
      if (candidate.col <= origin.col) continue;
      along = candidate.col - origin.col;
      across = Math.abs(candidate.row - origin.row);
    } else if (direction === 'up') {
      if (candidate.row >= origin.row) continue;
      along = origin.row - candidate.row;
      across = Math.abs(candidate.col - origin.col);
    } else {
      if (candidate.row <= origin.row) continue;
      along = candidate.row - origin.row;
      across = Math.abs(candidate.col - origin.col);
    }
    const score = along + across * 2.2;
    if (score < bestScore) {
      bestScore = score;
      best = candidate.id;
    }
  }
  return best;
}

export interface HistoryEntry {
  action: Action;
  player: Player;
  /** Full state before the action was applied. */
  snapshot: GameState;
  outcome: ActionOutcome;
}

/**
 * Stateful wrapper used by the UI: keeps the current state plus a snapshot per action so
 * undo can restore exact earlier states (including a pending capture).
 */
export class NineMorrisEngine {
  state: GameState;
  readonly history: HistoryEntry[] = [];

  constructor(setup: StateSetup = {}) {
    this.state = createState(setup);
  }

  get legalActions(): Action[] {
    return generateActions(this.state);
  }

  applyAction(action: Action): ActionResult | null {
    const result = applyAction(this.state, action);
    if (!result) return null;
    this.history.push({
      action: cloneAction(action),
      player: this.state.turn,
      snapshot: cloneState(this.state),
      outcome: result.outcome,
    });
    this.state = result.state;
    return result;
  }

  reset(setup: StateSetup = {}): void {
    this.state = createState(setup);
    this.history.length = 0;
  }

  /** Index of the history entry to revert to so it is `human`'s turn to act fresh. */
  private undoIndexFor(human: Player): number {
    for (let index = this.history.length - 1; index >= 0; index -= 1) {
      const snapshot = this.history[index]!.snapshot;
      if (snapshot.status === 'playing' && snapshot.turn === human && !snapshot.pendingCapture) {
        return index;
      }
    }
    return -1;
  }

  canUndoFor(human: Player): boolean {
    return this.state.status === 'playing' && this.undoIndexFor(human) >= 0;
  }

  /**
   * Reverts the human's latest turn and the computer's reply (including any capture
   * actions) so it is the human's turn again. Returns how many actions were removed.
   */
  undoToHumanTurn(human: Player): number {
    if (this.state.status !== 'playing') return 0;
    const index = this.undoIndexFor(human);
    if (index < 0) return 0;
    const removed = this.history.length - index;
    this.state = cloneState(this.history[index]!.snapshot);
    this.history.length = index;
    return removed;
  }
}
