/**
 * Pure English draughts (checkers) rules.
 *
 * - 8×8 board; only the dark squares are playable. Red has 12 men on rows 5–7 and moves
 *   up (towards row 0); white has 12 men on rows 0–2 and moves down. Red moves first.
 * - Men step diagonally forward; kings step diagonally in every direction.
 * - A capture jumps over one adjacent enemy piece onto the empty square directly behind it.
 *   Captures are mandatory and a jump chain must be continued while further jumps exist,
 *   so one "move" is a whole chain.
 * - A man reaching the far row is promoted to a king and its move ends immediately (the
 *   classic English rule), even if the landing square would allow another jump as a king.
 * - The game is won when the opponent has no pieces or no legal move, and drawn after
 *   `DRAW_IDLE_PLIES` consecutive plies without a capture or a man move.
 *
 * No DOM, storage, timers or sound may live here: this module is deterministic and
 * Node-testable. The AI (`ai.ts`) and the UI own everything else.
 */

export const BOARD_SIZE = 8;
export const SQUARE_COUNT = 64;
export const PIECES_PER_SIDE = 12;
/** Consecutive plies without a capture or man move after which the game is drawn. */
export const DRAW_IDLE_PLIES = 80;

export const EMPTY = 0;
export const RED_MAN = 1;
export const RED_KING = 2;
export const WHITE_MAN = 3;
export const WHITE_KING = 4;

export type Cell = 0 | 1 | 2 | 3 | 4;
export type Player = 'red' | 'white';
export type GameStatus = 'playing' | 'won' | 'draw';
/** Why the game ended: all enemy pieces captured, enemy blocked, or the idle limit. */
export type EndReason = 'no-pieces' | 'blocked' | 'idle';

export const RED: Player = 'red';
export const WHITE: Player = 'white';

/** A complete move: one step, or a whole forced jump chain. */
export interface Move {
  /** Square the piece starts on (0–63). */
  from: number;
  /** Landing squares in order; the last one is where the piece ends. */
  path: number[];
  /** Captured squares, one per jump, in the same order as the jumps. */
  captured: number[];
}

export interface AppliedMove extends Move {
  player: Player;
  promoted: boolean;
}

export interface MoveOutcome {
  move: AppliedMove;
  status: GameStatus;
  winner: Player | null;
  endReason: EndReason | null;
  /** True when the moving man became a king on this move. */
  promoted: boolean;
  captures: number;
}

export interface CheckersSetup {
  board?: readonly Cell[];
  current?: Player;
  startingPlayer?: Player;
}

const DIAGONALS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
] as const;

function forwardDirections(player: Player): readonly (readonly [number, number])[] {
  return player === RED ? [DIAGONALS[0]!, DIAGONALS[1]!] : [DIAGONALS[2]!, DIAGONALS[3]!];
}

export function getOpponent(player: Player): Player {
  return player === RED ? WHITE : RED;
}

export function squareRow(square: number): number {
  return Math.floor(square / BOARD_SIZE);
}

export function squareCol(square: number): number {
  return square % BOARD_SIZE;
}

export function squareIndex(row: number, col: number): number {
  return row * BOARD_SIZE + col;
}

export function inBounds(row: number, col: number): boolean {
  return row >= 0 && row < BOARD_SIZE && col >= 0 && col < BOARD_SIZE;
}

/** Dark squares (row + col odd) are the playable ones; light squares are decoration. */
export function isPlayableSquare(square: number): boolean {
  if (!Number.isInteger(square) || square < 0 || square >= SQUARE_COUNT) return false;
  return (squareRow(square) + squareCol(square)) % 2 === 1;
}

export function piecePlayer(cell: Cell): Player | null {
  if (cell === RED_MAN || cell === RED_KING) return RED;
  if (cell === WHITE_MAN || cell === WHITE_KING) return WHITE;
  return null;
}

export function isKing(cell: Cell): boolean {
  return cell === RED_KING || cell === WHITE_KING;
}

export function isMan(cell: Cell): boolean {
  return cell === RED_MAN || cell === WHITE_MAN;
}

export function isCell(value: unknown): value is Cell {
  return value === 0 || value === 1 || value === 2 || value === 3 || value === 4;
}

export function promotionRow(player: Player): number {
  return player === RED ? 0 : BOARD_SIZE - 1;
}

/** Home (starting) row for a side. */
export function homeRow(player: Player): number {
  return player === RED ? BOARD_SIZE - 1 : 0;
}

export function createEmptyBoard(): Cell[] {
  return Array<Cell>(SQUARE_COUNT).fill(EMPTY);
}

export function createInitialBoard(): Cell[] {
  const board = createEmptyBoard();
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const square = squareIndex(row, col);
      if (!isPlayableSquare(square)) continue;
      if (row <= 2) board[square] = WHITE_MAN;
      else if (row >= BOARD_SIZE - 3) board[square] = RED_MAN;
    }
  }
  return board;
}

export function cloneBoard(board: readonly Cell[]): Cell[] {
  return [...board];
}

/**
 * Parses eight text rows (top to bottom) into a board. `r`/`R` are red man/king,
 * `w`/`W` white man/king; every other character means an empty square. Light squares
 * are always cleared. Handy for readable test positions.
 */
export function boardFromRows(rows: readonly string[]): Cell[] {
  const board = createEmptyBoard();
  const map: Record<string, Cell> = {
    r: RED_MAN,
    R: RED_KING,
    w: WHITE_MAN,
    W: WHITE_KING,
  };
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    const line = (rows[row] ?? '').replace(/\s/g, '');
    for (let col = 0; col < BOARD_SIZE && col < line.length; col += 1) {
      const square = squareIndex(row, col);
      if (!isPlayableSquare(square)) continue;
      board[square] = map[line[col] ?? ''] ?? EMPTY;
    }
  }
  return board;
}

function normalizeBoard(board: readonly Cell[]): Cell[] {
  const next = createEmptyBoard();
  for (let square = 0; square < SQUARE_COUNT; square += 1) {
    const value = board[square];
    if (isPlayableSquare(square) && isCell(value)) next[square] = value;
  }
  return next;
}

export function countPieces(board: readonly Cell[], player: Player): number {
  let count = 0;
  for (const cell of board) {
    if (piecePlayer(cell) === player) count += 1;
  }
  return count;
}

export function countKings(board: readonly Cell[], player: Player): number {
  let count = 0;
  for (const cell of board) {
    if (piecePlayer(cell) === player && isKing(cell)) count += 1;
  }
  return count;
}

export function promoteCell(cell: Cell, square: number): Cell {
  if (cell === RED_MAN && squareRow(square) === promotionRow(RED)) return RED_KING;
  if (cell === WHITE_MAN && squareRow(square) === promotionRow(WHITE)) return WHITE_KING;
  return cell;
}

export function moveTo(move: Move): number {
  return move.path[move.path.length - 1] ?? move.from;
}

export function moveKey(move: Move): string {
  return `${move.from}|${move.path.join(',')}|${move.captured.join(',')}`;
}

export function cloneMove(move: Move): Move {
  return { from: move.from, path: [...move.path], captured: [...move.captured] };
}

/**
 * Collects every maximal jump chain that starts on `from`. The work board already has
 * earlier captures removed, which also prevents jumping the same piece twice.
 */
function collectCaptures(
  board: readonly Cell[],
  origin: number,
  from: number,
  player: Player,
  king: boolean,
  path: number[],
  captured: number[],
  out: Move[],
): void {
  const row = squareRow(from);
  const col = squareCol(from);
  const directions = king ? DIAGONALS : forwardDirections(player);
  const before = out.length;
  for (const [dr, dc] of directions) {
    const victimRow = row + dr;
    const victimCol = col + dc;
    const landingRow = row + dr * 2;
    const landingCol = col + dc * 2;
    if (!inBounds(victimRow, victimCol) || !inBounds(landingRow, landingCol)) continue;
    const victimSquare = squareIndex(victimRow, victimCol);
    const landingSquare = squareIndex(landingRow, landingCol);
    const victim = board[victimSquare] ?? EMPTY;
    if (victim === EMPTY || piecePlayer(victim) === player) continue;
    if (board[landingSquare] !== EMPTY) continue;

    const nextBoard = [...board];
    nextBoard[victimSquare] = EMPTY;
    const nextPath = [...path, landingSquare];
    const nextCaptured = [...captured, victimSquare];

    // Promotion ends the move immediately: no further jumps are possible as a king.
    if (!king && landingRow === promotionRow(player)) {
      out.push({ from: origin, path: nextPath, captured: nextCaptured });
      continue;
    }
    collectCaptures(nextBoard, origin, landingSquare, player, king, nextPath, nextCaptured, out);
  }
  // No further jump was possible from here: this chain is maximal.
  if (out.length === before && path.length > 0) {
    out.push({ from: origin, path: [...path], captured: [...captured] });
  }
}

/**
 * All legal moves for `player`. When any capture exists, only capture chains are
 * returned — captures are mandatory.
 */
export function generateMoves(board: readonly Cell[], player: Player): Move[] {
  const steps: Move[] = [];
  const captures: Move[] = [];
  for (let square = 0; square < SQUARE_COUNT; square += 1) {
    const cell = board[square] ?? EMPTY;
    if (piecePlayer(cell) !== player) continue;
    const king = isKing(cell);
    const row = squareRow(square);
    const col = squareCol(square);
    const directions = king ? DIAGONALS : forwardDirections(player);

    for (const [dr, dc] of directions) {
      const targetRow = row + dr;
      const targetCol = col + dc;
      if (!inBounds(targetRow, targetCol)) continue;
      const target = squareIndex(targetRow, targetCol);
      if (board[target] === EMPTY) {
        steps.push({ from: square, path: [target], captured: [] });
      }
    }

    collectCaptures(board, square, square, player, king, [], [], captures);
  }
  return captures.length > 0 ? captures : steps;
}

/** Applies a legal move to a copy of `board`, promoting a man that reaches the far row. */
export function applyMoveToBoard(board: readonly Cell[], move: Move): Cell[] {
  const next = [...board];
  const piece = next[move.from] ?? EMPTY;
  for (const square of move.captured) next[square] = EMPTY;
  next[move.from] = EMPTY;
  const landing = moveTo(move);
  next[landing] = promoteCell(piece, landing);
  return next;
}

interface Snapshot {
  board: Cell[];
  current: Player;
  status: GameStatus;
  winner: Player | null;
  endReason: EndReason | null;
  idlePlies: number;
  lastMove: AppliedMove | null;
}

/**
 * State machine for one game. `applyMove` validates against the cached legal moves and
 * never throws; `undo` restores complete snapshots so promotion and endings revert too.
 */
export class CheckersEngine {
  board: Cell[] = createEmptyBoard();
  current: Player = RED;
  startingPlayer: Player = RED;
  status: GameStatus = 'playing';
  winner: Player | null = null;
  endReason: EndReason | null = null;
  idlePlies = 0;
  history: AppliedMove[] = [];
  lastMove: AppliedMove | null = null;

  private snapshots: Snapshot[] = [];
  private legal: Move[] = [];

  constructor(setup: CheckersSetup = {}) {
    this.startingPlayer = setup.startingPlayer ?? setup.current ?? RED;
    this.board = setup.board ? normalizeBoard(setup.board) : createInitialBoard();
    this.current = setup.current ?? this.startingPlayer;
    this.refreshLegal();
  }

  /** Legal moves for the side to play; empty once the game has finished. */
  get legalMoves(): readonly Move[] {
    return this.legal;
  }

  movesFrom(square: number): Move[] {
    return this.legal.filter((move) => move.from === square);
  }

  canMoveFrom(square: number): boolean {
    return this.legal.some((move) => move.from === square);
  }

  /** True when only captures are legal (the mandatory-capture rule is active). */
  get capturesMandatory(): boolean {
    return this.legal.length > 0 && this.legal.every((move) => move.captured.length > 0);
  }

  reset(startingPlayer: Player = this.startingPlayer): void {
    this.startingPlayer = startingPlayer;
    this.board = createInitialBoard();
    this.current = startingPlayer;
    this.status = 'playing';
    this.winner = null;
    this.endReason = null;
    this.idlePlies = 0;
    this.history = [];
    this.snapshots = [];
    this.lastMove = null;
    this.refreshLegal();
  }

  applyMove(move: Move): MoveOutcome | null {
    if (this.status !== 'playing') return null;
    const key = moveKey(move);
    const match = this.legal.find((candidate) => moveKey(candidate) === key);
    if (!match) return null;

    const player = this.current;
    const movingPiece = this.board[match.from] ?? EMPTY;
    const landing = moveTo(match);
    const snapshot: Snapshot = {
      board: [...this.board],
      current: this.current,
      status: this.status,
      winner: this.winner,
      endReason: this.endReason,
      idlePlies: this.idlePlies,
      lastMove: this.lastMove,
    };

    for (const square of match.captured) this.board[square] = EMPTY;
    this.board[match.from] = EMPTY;
    const landedPiece = promoteCell(movingPiece, landing);
    this.board[landing] = landedPiece;

    const promoted = landedPiece !== movingPiece;
    const captures = match.captured.length;
    // A man move (including promotion) keeps the game alive; kings-only shuffling counts.
    this.idlePlies = captures > 0 || isMan(movingPiece) ? 0 : this.idlePlies + 1;

    const applied: AppliedMove = {
      from: match.from,
      path: [...match.path],
      captured: [...match.captured],
      player,
      promoted,
    };
    this.history.push(applied);
    this.snapshots.push(snapshot);
    this.lastMove = applied;

    const opponent = getOpponent(player);
    let status: GameStatus = 'playing';
    let winner: Player | null = null;
    let endReason: EndReason | null = null;

    if (countPieces(this.board, opponent) === 0) {
      status = 'won';
      winner = player;
      endReason = 'no-pieces';
    } else if (generateMoves(this.board, opponent).length === 0) {
      status = 'won';
      winner = player;
      endReason = 'blocked';
    } else if (this.idlePlies >= DRAW_IDLE_PLIES) {
      status = 'draw';
      endReason = 'idle';
    }

    this.status = status;
    this.winner = winner;
    this.endReason = endReason;
    if (status === 'playing') this.current = opponent;
    else this.current = player;
    this.refreshLegal();

    return {
      move: { ...applied, path: [...applied.path], captured: [...applied.captured] },
      status,
      winner,
      endReason,
      promoted,
      captures,
    };
  }

  /** Removes up to `steps` most recent moves, restoring the exact earlier state. */
  undo(steps = 1): AppliedMove[] {
    const removed: AppliedMove[] = [];
    for (let index = 0; index < steps && this.history.length > 0; index += 1) {
      const move = this.history.pop()!;
      const snapshot = this.snapshots.pop()!;
      this.board = [...snapshot.board];
      this.current = snapshot.current;
      this.status = snapshot.status;
      this.winner = snapshot.winner;
      this.endReason = snapshot.endReason;
      this.idlePlies = snapshot.idlePlies;
      this.lastMove = snapshot.lastMove;
      removed.push(move);
    }
    if (removed.length > 0) this.refreshLegal();
    return removed;
  }

  private refreshLegal(): void {
    this.legal = this.status === 'playing' ? generateMoves(this.board, this.current) : [];
  }
}
