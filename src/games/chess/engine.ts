/**
 * Pure chess rules: a full 8×8 FIDE-style move generator and game state machine.
 *
 * - Squares are indexed row-major with row 0 = rank 8 (black's home rank) and file 0 = a,
 *   so square 0 is a8 and square 63 is h1. White starts at the bottom and moves up.
 * - White pieces are positive (pawn 1 … king 6), black pieces negative, empty is 0.
 * - Standard moves are generated, then filtered so the moving side never leaves its king
 *   in check. Castling additionally rejects a king that starts in, passes through or lands
 *   on an attacked square. En passant, promotion (queen/rook/bishop/knight) and all castling
 *   rights updates are handled.
 * - A game ends in checkmate or one of the draws below. This implementation *automatically*
 *   declares a draw on threefold repetition and on fifty moves without a capture or pawn
 *   move (the rules allow these draws to be claimed; auto-declared keeps play moving).
 *   Insufficient material is also detected automatically.
 * - SAN move notation is produced with proper disambiguation plus `+` / `#` suffixes.
 *
 * No DOM, storage, timers or sound may live here: the module is deterministic and both the
 * AI and the UI build on it.
 */

export const BOARD_SIZE = 8;
export const SQUARE_COUNT = 64;

export const EMPTY = 0;
export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;

export const WHITE_PAWN = 1;
export const WHITE_KNIGHT = 2;
export const WHITE_BISHOP = 3;
export const WHITE_ROOK = 4;
export const WHITE_QUEEN = 5;
export const WHITE_KING = 6;
export const BLACK_PAWN = -1;
export const BLACK_KNIGHT = -2;
export const BLACK_BISHOP = -3;
export const BLACK_ROOK = -4;
export const BLACK_QUEEN = -5;
export const BLACK_KING = -6;

export type PieceType = 1 | 2 | 3 | 4 | 5 | 6;
export type Cell = -6 | -5 | -4 | -3 | -2 | -1 | 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type Color = 'white' | 'black';
export type GameStatus = 'playing' | 'won' | 'draw';
export type EndReason =
  'checkmate' | 'stalemate' | 'insufficient-material' | 'fifty-move' | 'threefold';
export type Promotion = 'queen' | 'rook' | 'bishop' | 'knight';
export type CastleSide = 'kingside' | 'queenside';

export const WHITE: Color = 'white';
export const BLACK: Color = 'black';
export const COLORS: readonly Color[] = [WHITE, BLACK];
export const PROMOTION_PIECES: readonly Promotion[] = ['queen', 'rook', 'bishop', 'knight'];

export const CASTLE_WHITE_KINGSIDE = 1;
export const CASTLE_WHITE_QUEENSIDE = 2;
export const CASTLE_BLACK_KINGSIDE = 4;
export const CASTLE_BLACK_QUEENSIDE = 8;
export const CASTLE_ALL = 15;

/** Plies without a capture or a pawn move after which the game is drawn. */
export const FIFTY_MOVE_PLIES = 100;

const FILES = 'abcdefgh';
const RANKS = '87654321';

const PAWN_DIRECTION: Readonly<Record<Color, number>> = { white: -8, black: 8 };
const PAWN_START_ROW: Readonly<Record<Color, number>> = { white: 6, black: 1 };
const PROMOTION_ROW: Readonly<Record<Color, number>> = { white: 0, black: 7 };
const HOME_ROW: Readonly<Record<Color, number>> = { white: 7, black: 0 };

const KNIGHT_STEPS: readonly (readonly [number, number])[] = [
  [-2, -1],
  [-2, 1],
  [-1, -2],
  [-1, 2],
  [1, -2],
  [1, 2],
  [2, -1],
  [2, 1],
] as const;
const KING_STEPS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
] as const;
const BISHOP_DIRECTIONS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
] as const;
const ROOK_DIRECTIONS: readonly (readonly [number, number])[] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
] as const;

const PIECE_LETTERS: Readonly<Record<PieceType, string>> = {
  [PAWN]: '',
  [KNIGHT]: 'N',
  [BISHOP]: 'B',
  [ROOK]: 'R',
  [QUEEN]: 'Q',
  [KING]: 'K',
};

const PROMOTION_TYPES: Readonly<Record<Promotion, PieceType>> = {
  queen: QUEEN,
  rook: ROOK,
  bishop: BISHOP,
  knight: KNIGHT,
};

const PROMOTION_LETTERS: Readonly<Record<Promotion, string>> = {
  queen: 'Q',
  rook: 'R',
  bishop: 'B',
  knight: 'N',
};

const FEN_PIECES: Readonly<Record<string, Cell>> = {
  P: WHITE_PAWN,
  N: WHITE_KNIGHT,
  B: WHITE_BISHOP,
  R: WHITE_ROOK,
  Q: WHITE_QUEEN,
  K: WHITE_KING,
  p: BLACK_PAWN,
  n: BLACK_KNIGHT,
  b: BLACK_BISHOP,
  r: BLACK_ROOK,
  q: BLACK_QUEEN,
  k: BLACK_KING,
};

export function getOpponent(color: Color): Color {
  return color === 'white' ? 'black' : 'white';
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

/** `e4`-style name for a square index (a8 = 0, h1 = 63). */
export function squareName(square: number): string {
  return `${FILES[squareCol(square)] ?? '?'}${RANKS[squareRow(square)] ?? '?'}`;
}

/** Parses `e4`-style notation; returns null for malformed names. */
export function squareFromName(name: string): number | null {
  if (name.length !== 2) return null;
  const col = FILES.indexOf(name[0]!.toLowerCase());
  const row = RANKS.indexOf(name[1]!);
  if (col < 0 || row < 0) return null;
  return squareIndex(row, col);
}

export function pieceColor(cell: Cell): Color | null {
  if (cell > 0) return 'white';
  if (cell < 0) return 'black';
  return null;
}

export function pieceType(cell: Cell): PieceType {
  return Math.abs(cell) as PieceType;
}

export function pieceFor(color: Color, type: PieceType): Cell {
  return (color === 'white' ? type : -type) as Cell;
}

export function isCell(value: unknown): value is Cell {
  return typeof value === 'number' && Number.isInteger(value) && value >= -6 && value <= 6;
}

export function createEmptyBoard(): Cell[] {
  return Array<Cell>(SQUARE_COUNT).fill(EMPTY);
}

export function createInitialBoard(): Cell[] {
  const board = createEmptyBoard();
  const backRank: readonly Cell[] = [
    WHITE_ROOK,
    WHITE_KNIGHT,
    WHITE_BISHOP,
    WHITE_QUEEN,
    WHITE_KING,
    WHITE_BISHOP,
    WHITE_KNIGHT,
    WHITE_ROOK,
  ];
  for (let col = 0; col < BOARD_SIZE; col += 1) {
    board[squareIndex(0, col)] = pieceFor(BLACK, backRank[col] as PieceType);
    board[squareIndex(1, col)] = BLACK_PAWN;
    board[squareIndex(6, col)] = WHITE_PAWN;
    board[squareIndex(7, col)] = backRank[col] as Cell;
  }
  return board;
}

export function cloneBoard(board: readonly Cell[]): Cell[] {
  return [...board];
}

/** A searchable position: board, side to move, castling rights and en passant target. */
export interface Position {
  board: Cell[];
  current: Color;
  castling: number;
  enPassant: number | null;
}

export function clonePosition(position: Position): Position {
  return {
    board: [...position.board],
    current: position.current,
    castling: position.castling,
    enPassant: position.enPassant,
  };
}

/** Stable key used for threefold repetition. En passant is included whenever set. */
export function positionKey(position: Position): string {
  return `${position.board.join(',')}|${position.current}|${position.castling}|${
    position.enPassant ?? '-'
  }`;
}

export interface Move {
  from: number;
  to: number;
  /** The moving piece before promotion. */
  piece: Cell;
  /** Captured piece, or EMPTY. En passant captures store the pawn. */
  captured: Cell;
  promotion: Promotion | null;
  castle: CastleSide | null;
  enPassant: boolean;
}

export function cloneMove(move: Move): Move {
  return { ...move };
}

/** Identity of a move for matching UI choices against generated legal moves. */
export function moveKey(move: Move): string {
  return `${move.from}:${move.to}:${move.promotion ?? ''}`;
}

function baseMove(from: number, to: number, piece: Cell, captured: Cell): Move {
  return { from, to, piece, captured, promotion: null, castle: null, enPassant: false };
}

export function findKing(board: readonly Cell[], color: Color): number {
  const king = pieceFor(color, KING);
  for (let square = 0; square < SQUARE_COUNT; square += 1) {
    if (board[square] === king) return square;
  }
  return -1;
}

/** True when `by` attacks `square` on this board (used for checks and castling). */
export function isSquareAttacked(board: readonly Cell[], square: number, by: Color): boolean {
  if (!Number.isInteger(square) || square < 0 || square >= SQUARE_COUNT) return false;
  const row = squareRow(square);
  const col = squareCol(square);
  const enemyPawn = pieceFor(by, PAWN);
  const enemyKnight = pieceFor(by, KNIGHT);
  const enemyBishop = pieceFor(by, BISHOP);
  const enemyRook = pieceFor(by, ROOK);
  const enemyQueen = pieceFor(by, QUEEN);
  const enemyKing = pieceFor(by, KING);

  // Pawns: a white pawn attacks from the row below (row + 1), black from above.
  const pawnRow = by === 'white' ? row + 1 : row - 1;
  if (inBounds(pawnRow, col - 1) && board[squareIndex(pawnRow, col - 1)] === enemyPawn) {
    return true;
  }
  if (inBounds(pawnRow, col + 1) && board[squareIndex(pawnRow, col + 1)] === enemyPawn) {
    return true;
  }

  for (const [dr, dc] of KNIGHT_STEPS) {
    if (!inBounds(row + dr, col + dc)) continue;
    if (board[squareIndex(row + dr, col + dc)] === enemyKnight) return true;
  }

  for (const [dr, dc] of KING_STEPS) {
    if (!inBounds(row + dr, col + dc)) continue;
    if (board[squareIndex(row + dr, col + dc)] === enemyKing) return true;
  }

  for (const [dr, dc] of BISHOP_DIRECTIONS) {
    let r = row + dr;
    let c = col + dc;
    while (inBounds(r, c)) {
      const cell = board[squareIndex(r, c)]!;
      if (cell !== EMPTY) {
        if (cell === enemyBishop || cell === enemyQueen) return true;
        break;
      }
      r += dr;
      c += dc;
    }
  }

  for (const [dr, dc] of ROOK_DIRECTIONS) {
    let r = row + dr;
    let c = col + dc;
    while (inBounds(r, c)) {
      const cell = board[squareIndex(r, c)]!;
      if (cell !== EMPTY) {
        if (cell === enemyRook || cell === enemyQueen) return true;
        break;
      }
      r += dr;
      c += dc;
    }
  }

  return false;
}

export function isInCheck(position: Position, color: Color = position.current): boolean {
  const king = findKing(position.board, color);
  if (king < 0) return false;
  return isSquareAttacked(position.board, king, getOpponent(color));
}

function addPawnMove(
  moves: Move[],
  from: number,
  to: number,
  piece: Cell,
  captured: Cell,
  promotion: boolean,
): void {
  if (!promotion) {
    moves.push(baseMove(from, to, piece, captured));
    return;
  }
  for (const choice of PROMOTION_PIECES) {
    moves.push({ ...baseMove(from, to, piece, captured), promotion: choice });
  }
}

function castlingRightFor(color: Color, side: CastleSide): number {
  if (color === 'white') {
    return side === 'kingside' ? CASTLE_WHITE_KINGSIDE : CASTLE_WHITE_QUEENSIDE;
  }
  return side === 'kingside' ? CASTLE_BLACK_KINGSIDE : CASTLE_BLACK_QUEENSIDE;
}

function rookSquare(color: Color, side: CastleSide): number {
  const row = HOME_ROW[color];
  return side === 'kingside' ? squareIndex(row, 7) : squareIndex(row, 0);
}

function kingSquare(color: Color): number {
  return squareIndex(HOME_ROW[color], 4);
}

function canCastle(position: Position, color: Color, side: CastleSide): boolean {
  if ((position.castling & castlingRightFor(color, side)) === 0) return false;
  const king = kingSquare(color);
  if (position.board[king] !== pieceFor(color, KING)) return false;
  if (position.board[rookSquare(color, side)] !== pieceFor(color, ROOK)) return false;
  const row = HOME_ROW[color];
  const emptyCols = side === 'kingside' ? [5, 6] : [1, 2, 3];
  for (const col of emptyCols) {
    if (position.board[squareIndex(row, col)] !== EMPTY) return false;
  }
  // The king may not castle out of, through or into check.
  const enemy = getOpponent(color);
  const pathCols = side === 'kingside' ? [4, 5, 6] : [4, 3, 2];
  for (const col of pathCols) {
    if (isSquareAttacked(position.board, squareIndex(row, col), enemy)) return false;
  }
  return true;
}

/** Every pseudo-legal move for the side to move (may leave the king in check). */
export function generatePseudoMoves(position: Position): Move[] {
  const moves: Move[] = [];
  const { board, current } = position;

  for (let square = 0; square < SQUARE_COUNT; square += 1) {
    const piece = board[square]!;
    if (piece === EMPTY || pieceColor(piece) !== current) continue;
    const type = pieceType(piece);
    const row = squareRow(square);
    const col = squareCol(square);

    if (type === PAWN) {
      const direction = PAWN_DIRECTION[current];
      const targetRow = row + Math.sign(direction);
      const promotion = targetRow === PROMOTION_ROW[current];
      if (inBounds(targetRow, col)) {
        const one = squareIndex(targetRow, col);
        if (board[one] === EMPTY) {
          addPawnMove(moves, square, one, piece, EMPTY, promotion);
          if (row === PAWN_START_ROW[current]) {
            const two = one + direction;
            if (board[two] === EMPTY) {
              moves.push(baseMove(square, two, piece, EMPTY));
            }
          }
        }
      }
      for (const dc of [-1, 1]) {
        if (!inBounds(targetRow, col + dc)) continue;
        const to = squareIndex(targetRow, col + dc);
        const target = board[to]!;
        if (target !== EMPTY && pieceColor(target) !== current) {
          addPawnMove(moves, square, to, piece, target, promotion);
          continue;
        }
        if (position.enPassant === to) {
          const victimSquare = to - direction;
          const victim = board[victimSquare]!;
          if (
            victim !== EMPTY &&
            pieceColor(victim) === getOpponent(current) &&
            pieceType(victim) === PAWN
          ) {
            moves.push({
              ...baseMove(square, to, piece, victim),
              enPassant: true,
            });
          }
        }
      }
      continue;
    }

    if (type === KNIGHT) {
      for (const [dr, dc] of KNIGHT_STEPS) {
        if (!inBounds(row + dr, col + dc)) continue;
        const to = squareIndex(row + dr, col + dc);
        const target = board[to]!;
        if (target !== EMPTY && pieceColor(target) === current) continue;
        moves.push(baseMove(square, to, piece, target));
      }
      continue;
    }

    if (type === KING) {
      for (const [dr, dc] of KING_STEPS) {
        if (!inBounds(row + dr, col + dc)) continue;
        const to = squareIndex(row + dr, col + dc);
        const target = board[to]!;
        if (target !== EMPTY && pieceColor(target) === current) continue;
        moves.push(baseMove(square, to, piece, target));
      }
      for (const side of ['kingside', 'queenside'] as const) {
        if (!canCastle(position, current, side)) continue;
        const king = kingSquare(current);
        const to = side === 'kingside' ? king + 2 : king - 2;
        moves.push({
          ...baseMove(king, to, piece, EMPTY),
          castle: side,
        });
      }
      continue;
    }

    const directions =
      type === BISHOP
        ? BISHOP_DIRECTIONS
        : type === ROOK
          ? ROOK_DIRECTIONS
          : [...BISHOP_DIRECTIONS, ...ROOK_DIRECTIONS];
    for (const [dr, dc] of directions) {
      let r = row + dr;
      let c = col + dc;
      while (inBounds(r, c)) {
        const to = squareIndex(r, c);
        const target = board[to]!;
        if (target !== EMPTY) {
          if (pieceColor(target) !== current) moves.push(baseMove(square, to, piece, target));
          break;
        }
        moves.push(baseMove(square, to, piece, EMPTY));
        r += dr;
        c += dc;
      }
    }
  }

  return moves;
}

/** Castling-right flag lost when a rook leaves or is captured on a corner square. */
function rightLostByCorner(square: number): number {
  if (square === 63) return CASTLE_WHITE_KINGSIDE;
  if (square === 56) return CASTLE_WHITE_QUEENSIDE;
  if (square === 7) return CASTLE_BLACK_KINGSIDE;
  if (square === 0) return CASTLE_BLACK_QUEENSIDE;
  return 0;
}

/** Applies a move to a new position. The input position is never mutated. */
export function makeMove(position: Position, move: Move): Position {
  const board = [...position.board];
  const color = pieceColor(move.piece) ?? position.current;
  const type = pieceType(move.piece);
  let castling = position.castling;

  board[move.from] = EMPTY;
  if (move.enPassant) {
    const victim = move.to + (color === 'white' ? 8 : -8);
    board[victim] = EMPTY;
  }
  const capturedPiece = board[move.to]!;
  board[move.to] = move.promotion ? pieceFor(color, PROMOTION_TYPES[move.promotion]) : move.piece;

  if (move.castle) {
    const row = HOME_ROW[color];
    if (move.castle === 'kingside') {
      board[squareIndex(row, 7)] = EMPTY;
      board[squareIndex(row, 5)] = pieceFor(color, ROOK);
    } else {
      board[squareIndex(row, 0)] = EMPTY;
      board[squareIndex(row, 3)] = pieceFor(color, ROOK);
    }
  }

  if (type === KING) {
    castling &=
      color === 'white'
        ? ~(CASTLE_WHITE_KINGSIDE | CASTLE_WHITE_QUEENSIDE)
        : ~(CASTLE_BLACK_KINGSIDE | CASTLE_BLACK_QUEENSIDE);
  }
  if (type === ROOK) castling &= ~rightLostByCorner(move.from);
  if (capturedPiece !== EMPTY && pieceType(capturedPiece) === ROOK) {
    castling &= ~rightLostByCorner(move.to);
  }

  let enPassant: number | null = null;
  if (type === PAWN && Math.abs(move.to - move.from) === 16) {
    enPassant = (move.from + move.to) / 2;
  }

  return { board, current: getOpponent(color), castling, enPassant };
}

/** All fully legal moves for the side to move. */
export function generateLegalMoves(position: Position): Move[] {
  const pseudo = generatePseudoMoves(position);
  const legal: Move[] = [];
  const moving = position.current;
  for (const move of pseudo) {
    const next = makeMove(position, move);
    if (!isInCheck(next, moving)) legal.push(move);
  }
  return legal;
}

export function perft(position: Position, depth: number): number {
  if (depth <= 0) return 1;
  const moves = generateLegalMoves(position);
  if (depth === 1) return moves.length;
  let nodes = 0;
  for (const move of moves) nodes += perft(makeMove(position, move), depth - 1);
  return nodes;
}

/** True for the standard automatic dead positions: bare kings, king + single minor, and
 * king + bishop versus king + bishop on one colour. */
export function insufficientMaterial(board: readonly Cell[]): boolean {
  const pieces: { type: PieceType; color: Color; square: number }[] = [];
  for (let square = 0; square < SQUARE_COUNT; square += 1) {
    const cell = board[square]!;
    if (cell === EMPTY || pieceType(cell) === KING) continue;
    pieces.push({
      type: pieceType(cell),
      color: pieceColor(cell)!,
      square,
    });
  }
  if (pieces.length === 0) return true;
  if (pieces.some((piece) => piece.type !== BISHOP && piece.type !== KNIGHT)) return false;
  if (pieces.length === 1) return true;
  // The only two-minor dead position is king + bishop against king + bishop when both
  // bishops sit on the same colour (they can never cover both escape-square colours).
  if (pieces.length !== 2) return false;
  const [first, second] = pieces;
  if (first!.type !== BISHOP || second!.type !== BISHOP) return false;
  if (first!.color === second!.color) return false;
  return (
    (squareRow(first!.square) + squareCol(first!.square)) % 2 ===
    (squareRow(second!.square) + squareCol(second!.square)) % 2
  );
}

/** SAN text for a move, without the trailing check/mate marker. */
export function formatMoveNotation(
  position: Position,
  move: Move,
  legalMoves: readonly Move[] = generateLegalMoves(position),
): string {
  if (move.castle === 'kingside') return 'O-O';
  if (move.castle === 'queenside') return 'O-O-O';
  const type = pieceType(move.piece);
  const target = squareName(move.to);
  const capture = move.captured !== EMPTY || move.enPassant;
  let text = '';

  if (type === PAWN) {
    if (capture) text += FILES[squareCol(move.from)];
  } else {
    text += PIECE_LETTERS[type];
    const others = legalMoves.filter(
      (candidate) =>
        candidate.to === move.to &&
        candidate.from !== move.from &&
        pieceType(candidate.piece) === type,
    );
    if (others.length > 0) {
      const sameFile = others.some(
        (candidate) => squareCol(candidate.from) === squareCol(move.from),
      );
      const sameRank = others.some(
        (candidate) => squareRow(candidate.from) === squareRow(move.from),
      );
      if (!sameFile) text += FILES[squareCol(move.from)];
      else if (!sameRank) text += RANKS[squareRow(move.from)];
      else text += squareName(move.from);
    }
  }

  if (capture) text += 'x';
  text += target;
  if (move.promotion) text += `=${PROMOTION_LETTERS[move.promotion]}`;
  return text;
}

export interface ParsedFen {
  position: Position;
  halfmoveClock: number;
  fullmoveNumber: number;
}

/** Parses a standard FEN string. Throws on malformed input; useful for tests and setups. */
export function parseFen(fen: string): ParsedFen {
  const fields = fen.trim().split(/\s+/);
  if (fields.length < 4) throw new Error(`Invalid FEN: ${fen}`);
  const [placement, side, castlingField, enPassantField] = fields;
  const halfmoveClock = Number(fields[4] ?? '0');
  const fullmoveNumber = Number(fields[5] ?? '1');
  const rows = placement!.split('/');
  if (rows.length !== BOARD_SIZE) throw new Error(`Invalid FEN placement: ${placement}`);

  const board = createEmptyBoard();
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    const line = rows[row]!;
    let col = 0;
    for (const char of line) {
      if (char >= '1' && char <= '8') {
        col += Number(char);
        continue;
      }
      const cell = FEN_PIECES[char];
      if (cell === undefined) throw new Error(`Invalid FEN piece: ${char}`);
      if (col >= BOARD_SIZE) throw new Error(`Invalid FEN row: ${line}`);
      board[squareIndex(row, col)] = cell;
      col += 1;
    }
    if (col !== BOARD_SIZE) throw new Error(`Invalid FEN row: ${line}`);
  }

  if (findKing(board, 'white') < 0 || findKing(board, 'black') < 0) {
    throw new Error('FEN must contain both kings');
  }

  const current: Color =
    side === 'b'
      ? 'black'
      : side === 'w'
        ? 'white'
        : (() => {
            throw new Error(`Invalid FEN side: ${side}`);
          })();

  let castling = 0;
  if (castlingField !== '-') {
    for (const char of castlingField!) {
      if (char === 'K') castling |= CASTLE_WHITE_KINGSIDE;
      else if (char === 'Q') castling |= CASTLE_WHITE_QUEENSIDE;
      else if (char === 'k') castling |= CASTLE_BLACK_KINGSIDE;
      else if (char === 'q') castling |= CASTLE_BLACK_QUEENSIDE;
      else throw new Error(`Invalid FEN castling: ${castlingField}`);
    }
  }
  // Drop rights that the placement does not support.
  if (board[60] !== WHITE_KING) castling &= ~(CASTLE_WHITE_KINGSIDE | CASTLE_WHITE_QUEENSIDE);
  if (board[63] !== WHITE_ROOK) castling &= ~CASTLE_WHITE_KINGSIDE;
  if (board[56] !== WHITE_ROOK) castling &= ~CASTLE_WHITE_QUEENSIDE;
  if (board[4] !== BLACK_KING) castling &= ~(CASTLE_BLACK_KINGSIDE | CASTLE_BLACK_QUEENSIDE);
  if (board[7] !== BLACK_ROOK) castling &= ~CASTLE_BLACK_KINGSIDE;
  if (board[0] !== BLACK_ROOK) castling &= ~CASTLE_BLACK_QUEENSIDE;

  let enPassant: number | null = null;
  if (enPassantField !== '-') {
    const parsed = squareFromName(enPassantField!);
    if (parsed === null) throw new Error(`Invalid FEN en passant: ${enPassantField}`);
    enPassant = parsed;
  }

  return {
    position: { board, current, castling, enPassant },
    halfmoveClock: Number.isFinite(halfmoveClock) && halfmoveClock >= 0 ? halfmoveClock : 0,
    fullmoveNumber: Number.isFinite(fullmoveNumber) && fullmoveNumber >= 1 ? fullmoveNumber : 1,
  };
}

export function positionFromFen(fen: string): Position {
  return parseFen(fen).position;
}

export interface AppliedMove extends Move {
  player: Color;
  /** SAN with `+` / `#` suffix. */
  san: string;
  /** The opponent is in check after this move. */
  check: boolean;
  /** This move delivered checkmate. */
  mate: boolean;
  status: GameStatus;
}

export interface MoveOutcome {
  move: AppliedMove;
  status: GameStatus;
  winner: Color | null;
  endReason: EndReason | null;
  check: boolean;
}

interface Snapshot {
  board: Cell[];
  current: Color;
  castling: number;
  enPassant: number | null;
  halfmoveClock: number;
  fullmoveNumber: number;
  status: GameStatus;
  winner: Color | null;
  endReason: EndReason | null;
  lastMove: AppliedMove | null;
  repetitions: Map<string, number>;
}

/**
 * State machine for one game. `applyMove` validates against the cached legal moves and
 * never throws; `undo` restores complete snapshots, including clocks and draw counters.
 */
export class ChessEngine {
  board: Cell[] = createEmptyBoard();
  current: Color = 'white';
  castling = CASTLE_ALL;
  enPassant: number | null = null;
  halfmoveClock = 0;
  fullmoveNumber = 1;
  status: GameStatus = 'playing';
  winner: Color | null = null;
  endReason: EndReason | null = null;
  history: AppliedMove[] = [];
  lastMove: AppliedMove | null = null;

  private snapshots: Snapshot[] = [];
  private legal: Move[] = [];
  private checked = false;
  private repetitions = new Map<string, number>();

  constructor(fen?: string) {
    this.reset(fen);
  }

  /** Standard starting position, or a FEN position when provided. */
  reset(fen?: string): void {
    if (fen) {
      const parsed = parseFen(fen);
      this.board = parsed.position.board;
      this.current = parsed.position.current;
      this.castling = parsed.position.castling;
      this.enPassant = parsed.position.enPassant;
      this.halfmoveClock = parsed.halfmoveClock;
      this.fullmoveNumber = parsed.fullmoveNumber;
    } else {
      this.board = createInitialBoard();
      this.current = 'white';
      this.castling = CASTLE_ALL;
      this.enPassant = null;
      this.halfmoveClock = 0;
      this.fullmoveNumber = 1;
    }
    this.status = 'playing';
    this.winner = null;
    this.endReason = null;
    this.history = [];
    this.lastMove = null;
    this.snapshots = [];
    this.repetitions = new Map([[positionKey(this.getPosition()), 1]]);
    this.refresh();
  }

  get position(): Position {
    return {
      board: this.board,
      current: this.current,
      castling: this.castling,
      enPassant: this.enPassant,
    };
  }

  /** Detached copy for AI searches and workers. */
  snapshotPosition(): Position {
    return clonePosition(this.position);
  }

  get legalMoves(): readonly Move[] {
    return this.legal;
  }

  get inCheck(): boolean {
    return this.checked;
  }

  movesFrom(square: number): Move[] {
    return this.legal.filter((move) => move.from === square);
  }

  movesBetween(from: number, to: number): Move[] {
    return this.legal.filter((move) => move.from === from && move.to === to);
  }

  canMoveFrom(square: number): boolean {
    return this.legal.some((move) => move.from === square);
  }

  applyMove(move: Move): MoveOutcome | null {
    if (this.status !== 'playing') return null;
    const match = this.legal.find((candidate) => moveKey(candidate) === moveKey(move));
    if (!match) return null;

    const player = this.current;
    const before = this.getPosition();
    const notation = formatMoveNotation(before, match, this.legal);
    const snapshot: Snapshot = {
      board: [...this.board],
      current: this.current,
      castling: this.castling,
      enPassant: this.enPassant,
      halfmoveClock: this.halfmoveClock,
      fullmoveNumber: this.fullmoveNumber,
      status: this.status,
      winner: this.winner,
      endReason: this.endReason,
      lastMove: this.lastMove,
      repetitions: new Map(this.repetitions),
    };

    const next = makeMove(before, match);
    this.board = next.board;
    this.current = next.current;
    this.castling = next.castling;
    this.enPassant = next.enPassant;
    this.halfmoveClock =
      pieceType(match.piece) === PAWN || match.captured !== EMPTY ? 0 : this.halfmoveClock + 1;
    if (player === 'black') this.fullmoveNumber += 1;

    const key = positionKey(next);
    const repeats = (this.repetitions.get(key) ?? 0) + 1;
    this.repetitions.set(key, repeats);

    const opponentMoves = generateLegalMoves(next);
    const opponentInCheck = isInCheck(next, this.current);
    let status: GameStatus = 'playing';
    let winner: Color | null = null;
    let endReason: EndReason | null = null;

    if (opponentMoves.length === 0) {
      if (opponentInCheck) {
        status = 'won';
        winner = player;
        endReason = 'checkmate';
      } else {
        status = 'draw';
        endReason = 'stalemate';
      }
    } else if (insufficientMaterial(next.board)) {
      status = 'draw';
      endReason = 'insufficient-material';
    } else if (this.halfmoveClock >= FIFTY_MOVE_PLIES) {
      status = 'draw';
      endReason = 'fifty-move';
    } else if (repeats >= 3) {
      status = 'draw';
      endReason = 'threefold';
    }

    const mate = endReason === 'checkmate';
    const applied: AppliedMove = {
      ...cloneMove(match),
      player,
      san: `${notation}${mate ? '#' : opponentInCheck ? '+' : ''}`,
      check: opponentInCheck,
      mate,
      status,
    };

    this.history.push(applied);
    this.snapshots.push(snapshot);
    this.lastMove = applied;
    this.status = status;
    this.winner = winner;
    this.endReason = endReason;
    this.refresh();

    return {
      move: applied,
      status,
      winner,
      endReason,
      check: opponentInCheck,
    };
  }

  /** Removes up to `steps` moves, restoring every earlier counter and draw state. */
  undo(steps = 1): AppliedMove[] {
    const removed: AppliedMove[] = [];
    for (let index = 0; index < steps && this.history.length > 0; index += 1) {
      const move = this.history.pop()!;
      const snapshot = this.snapshots.pop()!;
      this.board = [...snapshot.board];
      this.current = snapshot.current;
      this.castling = snapshot.castling;
      this.enPassant = snapshot.enPassant;
      this.halfmoveClock = snapshot.halfmoveClock;
      this.fullmoveNumber = snapshot.fullmoveNumber;
      this.status = snapshot.status;
      this.winner = snapshot.winner;
      this.endReason = snapshot.endReason;
      this.lastMove = snapshot.lastMove;
      this.repetitions = snapshot.repetitions;
      removed.push(move);
    }
    if (removed.length > 0) this.refresh();
    return removed;
  }

  private getPosition(): Position {
    return {
      board: this.board,
      current: this.current,
      castling: this.castling,
      enPassant: this.enPassant,
    };
  }

  private refresh(): void {
    this.legal = this.status === 'playing' ? generateLegalMoves(this.position) : [];
    this.checked = isInCheck(this.position);
  }
}
