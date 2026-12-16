import { describe, expect, it } from 'vitest';
import {
  BLACK,
  BLACK_KING,
  BLACK_ROOK,
  CASTLE_BLACK_KINGSIDE,
  CASTLE_BLACK_QUEENSIDE,
  ChessEngine,
  EMPTY,
  FIFTY_MOVE_PLIES,
  KNIGHT,
  PROMOTION_PIECES,
  QUEEN,
  SQUARE_COUNT,
  WHITE,
  WHITE_KING,
  WHITE_PAWN,
  WHITE_QUEEN,
  WHITE_ROOK,
  createEmptyBoard,
  createInitialBoard,
  findKing,
  formatMoveNotation,
  generateLegalMoves,
  generatePseudoMoves,
  insufficientMaterial,
  isInCheck,
  isSquareAttacked,
  makeMove,
  moveKey,
  parseFen,
  perft,
  pieceColor,
  pieceType,
  positionFromFen,
  positionKey,
  squareCol,
  squareFromName,
  squareIndex,
  squareName,
  squareRow,
  type Cell,
  type Move,
  type Position,
} from './engine';

function name(square: string): number {
  const index = squareFromName(square);
  expect(index).not.toBeNull();
  return index!;
}

function boardWith(pieces: Record<string, Cell>): Cell[] {
  const board = createEmptyBoard();
  for (const [key, cell] of Object.entries(pieces)) {
    board[name(key)] = cell;
  }
  return board;
}

function findMove(engine: ChessEngine, from: string, to: string, promotion?: string): Move {
  const moves = engine.movesBetween(name(from), name(to));
  const move = promotion ? moves.find((candidate) => candidate.promotion === promotion) : moves[0];
  expect(move, `expected a move ${from}-${to}${promotion ? `=${promotion}` : ''}`).toBeDefined();
  return move!;
}

function play(engine: ChessEngine, from: string, to: string, promotion?: string) {
  const outcome = engine.applyMove(findMove(engine, from, to, promotion));
  expect(outcome).not.toBeNull();
  return outcome!;
}

function position(fen: string): Position {
  return positionFromFen(fen);
}

function legalTargets(engine: ChessEngine, from: string): string[] {
  return engine
    .movesFrom(name(from))
    .map((move) => squareName(move.to))
    .sort();
}

describe('board helpers', () => {
  it('maps square indices to names and back', () => {
    expect(squareName(0)).toBe('a8');
    expect(squareName(63)).toBe('h1');
    expect(squareName(60)).toBe('e1');
    expect(name('e4')).toBe(36);
    expect(squareName(squareIndex(4, 4))).toBe('e4');
    expect(squareRow(36)).toBe(4);
    expect(squareCol(36)).toBe(4);
    expect(squareFromName('z9')).toBeNull();
    expect(squareFromName('e')).toBeNull();
  });

  it('builds the standard starting position', () => {
    const board = createInitialBoard();
    expect(board).toHaveLength(SQUARE_COUNT);
    expect(board.filter((cell) => pieceColor(cell) === WHITE)).toHaveLength(16);
    expect(board.filter((cell) => pieceColor(cell) === BLACK)).toHaveLength(16);
    expect(board[name('e1')]).toBe(WHITE_KING);
    expect(board[name('d1')]).toBe(WHITE_QUEEN);
    expect(board[name('e8')]).toBe(BLACK_KING);
    expect(board[name('d8')]).toBe(-5);
    expect(board[name('e2')]).toBe(1);
    expect(board[name('e7')]).toBe(-1);
    expect(board[name('a1')]).toBe(WHITE_ROOK);
    expect(board[name('h8')]).toBe(-4);
    expect(findKing(board, WHITE)).toBe(name('e1'));
    expect(findKing(board, BLACK)).toBe(name('e8'));
  });

  it('parses FEN placements, castling, en passant and clocks', () => {
    const parsed = parseFen('r3k2r/ppp2ppp/2n5/3Pp3/8/8/PPP2PPP/R3K2R w KQkq e6 12 34');
    const { position: parsedPosition } = parsed;
    expect(parsedPosition.board[name('a8')]).toBe(BLACK_ROOK);
    expect(parsedPosition.board[name('e8')]).toBe(BLACK_KING);
    expect(parsedPosition.board[name('d5')]).toBe(WHITE_PAWN);
    expect(parsedPosition.board[name('e5')]).toBe(-1);
    expect(parsedPosition.current).toBe(WHITE);
    expect(parsedPosition.castling).toBe(15);
    expect(parsedPosition.enPassant).toBe(name('e6'));
    expect(parsed.halfmoveClock).toBe(12);
    expect(parsed.fullmoveNumber).toBe(34);
  });

  it('rejects malformed FEN strings', () => {
    expect(() => parseFen('not a fen')).toThrow();
    expect(() => parseFen('8/8/8/8/8/8/8 w - - 0 1')).toThrow();
    expect(() => parseFen('8/8/8/8/8/8/8/8 w - - 0 1')).toThrow();
    expect(() => parseFen('4k3/8/8/8/8/8/8/4K3 x - - 0 1')).toThrow();
    expect(() => parseFen('4k3/8/8/8/8/8/8/4K3 w Z - 0 1')).toThrow();
  });

  it('detects attacked squares for every piece type', () => {
    const board = boardWith({
      e1: WHITE_KING,
      e8: BLACK_KING,
      d4: 1,
      f6: -2,
      c5: 3,
      h8: -4,
      a1: 5,
    });
    expect(isSquareAttacked(board, name('e5'), WHITE)).toBe(true); // pawn d4
    expect(isSquareAttacked(board, name('c5'), WHITE)).toBe(true); // pawn d4
    expect(isSquareAttacked(board, name('g8'), BLACK)).toBe(true); // knight f6
    expect(isSquareAttacked(board, name('b6'), WHITE)).toBe(true); // bishop c5
    expect(isSquareAttacked(board, name('h5'), BLACK)).toBe(true); // rook h8
    expect(isSquareAttacked(board, name('b2'), WHITE)).toBe(true); // queen a1
    expect(isSquareAttacked(board, name('h4'), WHITE)).toBe(false);
    expect(isSquareAttacked(board, name('f5'), WHITE)).toBe(false);
  });
});

describe('move generation', () => {
  it('offers twenty legal opening moves', () => {
    const engine = new ChessEngine();
    expect(engine.status).toBe('playing');
    expect(engine.current).toBe(WHITE);
    expect(engine.legalMoves).toHaveLength(20);
    expect(legalTargets(engine, 'e2')).toEqual(['e3', 'e4']);
    expect(legalTargets(engine, 'g1')).toEqual(['f3', 'h3']);
    expect(engine.movesFrom(name('e1'))).toHaveLength(0);
    expect(engine.legalMoves.some((move) => move.castle)).toBe(false);
  });

  it('moves pawns one or two squares and captures diagonally', () => {
    const engine = new ChessEngine();
    play(engine, 'e2', 'e4');
    expect(engine.board[name('e4')]).toBe(WHITE_PAWN);
    expect(engine.board[name('e2')]).toBe(EMPTY);
    expect(engine.enPassant).toBe(name('e3'));
    expect(engine.current).toBe(BLACK);
    play(engine, 'd7', 'd5');
    expect(engine.enPassant).toBe(name('d6'));
    play(engine, 'e4', 'd5');
    expect(engine.board[name('d5')]).toBe(WHITE_PAWN);
    expect(engine.history).toHaveLength(3);
    expect(engine.history[2]!.san).toBe('exd5');
  });

  it('cannot push a pawn into an occupied square but can capture beside it', () => {
    const engine = new ChessEngine('4k3/8/8/8/3pp3/4P3/8/4K3 w - - 0 1');
    expect(legalTargets(engine, 'e3')).toEqual(['d4']);
    expect(engine.movesFrom(name('e3')).some((move) => move.to === name('e4'))).toBe(false);
    play(engine, 'e3', 'd4');
    expect(engine.board[name('d4')]).toBe(WHITE_PAWN);
    expect(engine.history[0]!.san).toBe('exd4');
  });

  it('keeps knights and sliders inside the board and behind their own pieces', () => {
    const engine = new ChessEngine();
    play(engine, 'g1', 'f3');
    play(engine, 'a7', 'a6');
    expect(legalTargets(engine, 'f3')).toEqual(['d4', 'e5', 'g1', 'g5', 'h4']);
    // Bishops are blocked by their own pawns; rooks likewise.
    expect(engine.movesFrom(name('c1'))).toHaveLength(0);
    expect(engine.movesFrom(name('a1'))).toHaveLength(0);
  });

  it('generates all four promotion choices and underpromotes correctly', () => {
    const engine = new ChessEngine('8/4P3/8/8/8/8/8/4K2k w - - 0 1');
    const promotions = engine.movesBetween(name('e7'), name('e8'));
    expect(promotions).toHaveLength(4);
    expect(promotions.map((move) => move.promotion).sort()).toEqual([...PROMOTION_PIECES].sort());
    const knightPromotion = promotions.find((move) => move.promotion === 'knight')!;
    const outcome = engine.applyMove(knightPromotion);
    expect(outcome).not.toBeNull();
    expect(engine.board[name('e8')]).toBe(2);
    expect(outcome!.move.san).toBe('e8=N');
  });

  it('handles en passant for both colors', () => {
    const engine = new ChessEngine();
    play(engine, 'e2', 'e4');
    play(engine, 'a7', 'a6');
    play(engine, 'e4', 'e5');
    play(engine, 'd7', 'd5');
    const capture = engine
      .movesFrom(name('e5'))
      .find((move) => move.enPassant && move.to === name('d6'));
    expect(capture).toBeDefined();
    play(engine, 'e5', 'd6');
    expect(engine.board[name('d6')]).toBe(WHITE_PAWN);
    expect(engine.board[name('d5')]).toBe(EMPTY);
    expect(engine.history[4]!.san).toBe('exd6');
    expect(engine.enPassant).toBeNull();
  });

  it('does not allow en passant after another move', () => {
    const engine = new ChessEngine();
    play(engine, 'e2', 'e4');
    play(engine, 'a7', 'a6');
    play(engine, 'e4', 'e5');
    play(engine, 'd7', 'd5');
    play(engine, 'h2', 'h3');
    play(engine, 'a6', 'a5');
    expect(engine.movesFrom(name('e5')).some((move) => move.enPassant)).toBe(false);
  });

  it('forbids en passant that exposes its own king', () => {
    const engine = new ChessEngine('8/8/8/KPp4r/8/8/8/4k3 w - c6 0 1');
    expect(
      engine.movesFrom(name('b5')).some((move) => move.enPassant || move.to === name('c6')),
    ).toBe(false);
    expect(legalTargets(engine, 'b5')).toEqual(['b6']);
  });

  it('pins pieces that would expose the king', () => {
    const knight = new ChessEngine('4r1k1/8/8/8/8/8/4N3/4K3 w - - 0 1');
    expect(knight.movesFrom(name('e2'))).toHaveLength(0);
    const rook = new ChessEngine('4r1k1/8/8/8/8/8/4R3/4K3 w - - 0 1');
    expect(legalTargets(rook, 'e2')).toEqual(['e3', 'e4', 'e5', 'e6', 'e7', 'e8']);
  });
});

describe('castling', () => {
  const castleFen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';

  it('allows both castles when the path is clear', () => {
    const engine = new ChessEngine(castleFen);
    expect(engine.movesBetween(name('e1'), name('g1'))).toHaveLength(1);
    expect(engine.movesBetween(name('e1'), name('c1'))).toHaveLength(1);
    play(engine, 'e1', 'g1');
    expect(engine.board[name('g1')]).toBe(WHITE_KING);
    expect(engine.board[name('f1')]).toBe(WHITE_ROOK);
    expect(engine.board[name('h1')]).toBe(EMPTY);
    expect(engine.board[name('e1')]).toBe(EMPTY);
    expect(engine.history[0]!.san).toBe('O-O');

    const queenside = new ChessEngine(castleFen);
    play(queenside, 'e1', 'c1');
    expect(queenside.board[name('c1')]).toBe(WHITE_KING);
    expect(queenside.board[name('d1')]).toBe(WHITE_ROOK);
    expect(queenside.history[0]!.san).toBe('O-O-O');
  });

  it('rejects castling through an attacked square', () => {
    const engine = new ChessEngine('r3kr2/8/8/8/8/8/8/R3K2R w KQ - 0 1');
    expect(engine.movesBetween(name('e1'), name('g1'))).toHaveLength(0);
    expect(engine.movesBetween(name('e1'), name('c1'))).toHaveLength(1);
  });

  it('rejects castling while in check or with a blocked path', () => {
    const inCheck = new ChessEngine('k3r3/8/8/8/8/8/8/R3K2R w KQ - 0 1');
    expect(inCheck.inCheck).toBe(true);
    expect(inCheck.movesBetween(name('e1'), name('g1'))).toHaveLength(0);
    expect(inCheck.movesBetween(name('e1'), name('c1'))).toHaveLength(0);

    const blocked = new ChessEngine('4k3/8/8/8/8/8/8/RN2K1NR w KQ - 0 1');
    expect(blocked.movesBetween(name('e1'), name('g1'))).toHaveLength(0);
    expect(blocked.movesBetween(name('e1'), name('c1'))).toHaveLength(0);
  });

  it('loses rights when the king or rook moves, and after a rook is captured', () => {
    const kingMoves = new ChessEngine(castleFen);
    play(kingMoves, 'e1', 'e2');
    play(kingMoves, 'a8', 'a7');
    play(kingMoves, 'e2', 'e1');
    play(kingMoves, 'a7', 'a8');
    expect(kingMoves.movesBetween(name('e1'), name('g1'))).toHaveLength(0);
    expect(kingMoves.movesBetween(name('e1'), name('c1'))).toHaveLength(0);

    const rookMoves = new ChessEngine(castleFen);
    play(rookMoves, 'h1', 'g1');
    play(rookMoves, 'a8', 'a7');
    play(rookMoves, 'g1', 'h1');
    play(rookMoves, 'a7', 'a8');
    expect(rookMoves.movesBetween(name('e1'), name('g1'))).toHaveLength(0);
    expect(rookMoves.movesBetween(name('e1'), name('c1'))).toHaveLength(1);

    const captured = new ChessEngine(castleFen);
    play(captured, 'a1', 'a8');
    expect(captured.castling & CASTLE_BLACK_QUEENSIDE).toBe(0);
    expect(captured.castling & CASTLE_BLACK_KINGSIDE).toBe(CASTLE_BLACK_KINGSIDE);
  });

  it('updates black castling rights too', () => {
    const engine = new ChessEngine('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1');
    play(engine, 'e8', 'g8');
    play(engine, 'a1', 'a2');
    play(engine, 'a8', 'a7');
    expect(engine.board[name('g8')]).toBe(BLACK_KING);
    expect(engine.board[name('f8')]).toBe(BLACK_ROOK);
    play(engine, 'e1', 'e2');
    expect(engine.castling & CASTLE_BLACK_KINGSIDE).toBe(0);
    expect(engine.castling & CASTLE_BLACK_QUEENSIDE).toBe(0);
  });
});

describe('check and game endings', () => {
  it("detects and delivers Fool's Mate", () => {
    const engine = new ChessEngine();
    play(engine, 'f2', 'f3');
    play(engine, 'e7', 'e5');
    play(engine, 'g2', 'g4');
    const outcome = play(engine, 'd8', 'h4');
    expect(outcome.check).toBe(true);
    expect(outcome.status).toBe('won');
    expect(outcome.winner).toBe(BLACK);
    expect(outcome.endReason).toBe('checkmate');
    expect(outcome.move.san).toBe('Qh4#');
    expect(engine.status).toBe('won');
    expect(engine.winner).toBe(BLACK);
    expect(engine.legalMoves).toHaveLength(0);
    expect(engine.inCheck).toBe(true);
    expect(engine.applyMove({ ...outcome.move })).toBeNull();
  });

  it('declares stalemate when the side to move has no legal move and is not checked', () => {
    const engine = new ChessEngine('7k/5Q2/5K2/8/8/8/8/8 w - - 0 1');
    const outcome = play(engine, 'f6', 'g6');
    expect(outcome.check).toBe(false);
    expect(outcome.status).toBe('draw');
    expect(outcome.endReason).toBe('stalemate');
    expect(engine.legalMoves).toHaveLength(0);
    expect(engine.inCheck).toBe(false);
  });

  it('supports the fifty-move draw', () => {
    const engine = new ChessEngine('4k3/8/8/8/8/8/8/R3K3 w - - 99 50');
    const outcome = play(engine, 'a1', 'a2');
    expect(outcome.status).toBe('draw');
    expect(outcome.endReason).toBe('fifty-move');
    expect(engine.halfmoveClock).toBe(FIFTY_MOVE_PLIES);
  });

  it('detects threefold repetition and restores it on undo', () => {
    const engine = new ChessEngine();
    const shuffle: readonly (readonly [string, string])[] = [
      ['g1', 'f3'],
      ['g8', 'f6'],
      ['f3', 'g1'],
      ['f6', 'g8'],
      ['g1', 'f3'],
      ['g8', 'f6'],
      ['f3', 'g1'],
      ['f6', 'g8'],
    ];
    for (let index = 0; index < shuffle.length; index += 1) {
      const [from, to] = shuffle[index]!;
      const outcome = play(engine, from, to);
      if (index < shuffle.length - 1) {
        expect(outcome.status).toBe('playing');
      } else {
        expect(outcome.status).toBe('draw');
        expect(outcome.endReason).toBe('threefold');
      }
    }
    expect(engine.history).toHaveLength(8);
    engine.undo(1);
    expect(engine.status).toBe('playing');
    expect(engine.legalMoves.length).toBeGreaterThan(0);
  });

  it('resets and undoes full snapshots including stats and clocks', () => {
    const engine = new ChessEngine();
    play(engine, 'e2', 'e4');
    play(engine, 'c7', 'c5');
    play(engine, 'g1', 'f3');
    expect(engine.halfmoveClock).toBe(1);
    expect(engine.fullmoveNumber).toBe(2);
    engine.undo(2);
    expect(engine.current).toBe(BLACK);
    expect(engine.board[name('g1')]).toBe(KNIGHT);
    expect(engine.board[name('f3')]).toBe(EMPTY);
    expect(engine.board[name('c5')]).toBe(EMPTY);
    expect(engine.board[name('c7')]).toBe(-1);
    expect(engine.halfmoveClock).toBe(0);
    expect(engine.fullmoveNumber).toBe(1);
    expect(engine.history).toHaveLength(1);
    engine.reset();
    expect(engine.history).toHaveLength(0);
    expect(engine.board).toEqual(createInitialBoard());
    expect(engine.castling).toBe(15);
  });

  it('marks insufficient material positions', () => {
    expect(insufficientMaterial(boardWith({ e1: WHITE_KING, e8: BLACK_KING }))).toBe(true);
    expect(insufficientMaterial(boardWith({ e1: WHITE_KING, e8: BLACK_KING, d4: 2 }))).toBe(true);
    expect(insufficientMaterial(boardWith({ e1: WHITE_KING, e8: BLACK_KING, d4: 3 }))).toBe(true);
    expect(insufficientMaterial(boardWith({ e1: WHITE_KING, e8: BLACK_KING, c1: 3, f8: -3 }))).toBe(
      true,
    );
    expect(insufficientMaterial(boardWith({ e1: WHITE_KING, e8: BLACK_KING, c1: 3, f8: 3 }))).toBe(
      false,
    );
    expect(insufficientMaterial(boardWith({ e1: WHITE_KING, e8: BLACK_KING, d4: 1 }))).toBe(false);
    expect(insufficientMaterial(boardWith({ e1: WHITE_KING, e8: BLACK_KING, d4: 2, f4: 2 }))).toBe(
      false,
    );
  });

  it('ends with insufficient material after the last piece is captured', () => {
    const engine = new ChessEngine('4k3/8/8/8/8/8/3b4/4K3 w - - 20 40');
    const outcome = play(engine, 'e1', 'd2');
    expect(engine.board[name('d2')]).toBe(WHITE_KING);
    expect(engine.board[name('e1')]).toBe(EMPTY);
    expect(outcome.status).toBe('draw');
    expect(outcome.endReason).toBe('insufficient-material');
  });
});

describe('SAN notation', () => {
  it('writes simple moves, captures, castling, promotion and check', () => {
    const engine = new ChessEngine();
    expect(play(engine, 'e2', 'e4').move.san).toBe('e4');
    expect(play(engine, 'd7', 'd5').move.san).toBe('d5');
    expect(play(engine, 'e4', 'd5').move.san).toBe('exd5');
    expect(play(engine, 'd8', 'd5').move.san).toBe('Qxd5');
    expect(play(engine, 'b1', 'c3').move.san).toBe('Nc3');
    expect(play(engine, 'd5', 'a5').move.san).toBe('Qa5');

    const castle = new ChessEngine('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    expect(play(castle, 'e1', 'g1').move.san).toBe('O-O');
    expect(play(castle, 'e8', 'c8').move.san).toBe('O-O-O');

    const promotion = new ChessEngine('8/4P3/8/8/8/8/8/4K2k w - - 0 1');
    expect(play(promotion, 'e7', 'e8', 'queen').move.san).toBe('e8=Q');
  });

  it('adds file/rank disambiguation when two pieces can reach the target', () => {
    const rookPosition = position('4k3/8/8/8/8/8/8/KR5R w - - 0 1');
    const rookMoves = generateLegalMoves(rookPosition);
    const left = rookMoves.find((move) => move.from === name('b1') && move.to === name('d1'))!;
    const right = rookMoves.find((move) => move.from === name('h1') && move.to === name('d1'))!;
    expect(formatMoveNotation(rookPosition, left, rookMoves)).toBe('Rbd1');
    expect(formatMoveNotation(rookPosition, right, rookMoves)).toBe('Rhd1');

    const knightPosition = position('4k3/8/8/8/8/2N1N3/8/4K3 w - - 0 1');
    const knightMoves = generateLegalMoves(knightPosition);
    const c3 = knightMoves.find((move) => move.from === name('c3') && move.to === name('d5'))!;
    expect(formatMoveNotation(knightPosition, c3, knightMoves)).toBe('Ncd5');
  });

  it('uses rank disambiguation when the file is shared', () => {
    const rookPosition = position('R7/8/4k3/8/8/8/8/R6K w - - 0 1');
    const rookMoves = generateLegalMoves(rookPosition);
    const fromA1 = rookMoves.find((move) => move.from === name('a1') && move.to === name('a4'))!;
    const fromA8 = rookMoves.find((move) => move.from === name('a8') && move.to === name('a4'))!;
    expect(formatMoveNotation(rookPosition, fromA1, rookMoves)).toBe('R1a4');
    expect(formatMoveNotation(rookPosition, fromA8, rookMoves)).toBe('R8a4');
  });
});

describe('perft', () => {
  it('matches the standard starting-position node counts', () => {
    const initial = positionFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(perft(initial, 1)).toBe(20);
    expect(perft(initial, 2)).toBe(400);
    expect(perft(initial, 3)).toBe(8902);
  });

  it('matches Kiwipete (castling, captures, en passant)', () => {
    const kiwipete = positionFromFen(
      'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    );
    expect(perft(kiwipete, 1)).toBe(48);
    expect(perft(kiwipete, 2)).toBe(2039);
    expect(perft(kiwipete, 3)).toBe(97862);
  });

  it('matches position 3 (en passant pins and checks)', () => {
    const test = positionFromFen('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1');
    expect(perft(test, 1)).toBe(14);
    expect(perft(test, 2)).toBe(191);
    expect(perft(test, 3)).toBe(2812);
  });

  it('matches position 4 (promotions and castling)', () => {
    const test = positionFromFen(
      'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
    );
    expect(perft(test, 1)).toBe(6);
    expect(perft(test, 2)).toBe(264);
    expect(perft(test, 3)).toBe(9467);
  });

  it('matches position 5 (promotion and discovered checks)', () => {
    const test = positionFromFen('rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8');
    expect(perft(test, 1)).toBe(44);
    expect(perft(test, 2)).toBe(1486);
    expect(perft(test, 3)).toBe(62379);
  });
});

describe('pure helpers', () => {
  it('does not mutate the position when applying a move', () => {
    const initial = positionFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const snapshot = [...initial.board];
    const move = generateLegalMoves(initial).find(
      (candidate) => candidate.from === name('e2') && candidate.to === name('e4'),
    )!;
    const next = makeMove(initial, move);
    expect(initial.board).toEqual(snapshot);
    expect(next.board[name('e4')]).toBe(WHITE_PAWN);
    expect(next.current).toBe(BLACK);
    expect(next.enPassant).toBe(name('e3'));
    expect(positionKey(next)).not.toBe(positionKey(initial));
  });

  it('classifies pieces and move identity consistently', () => {
    expect(pieceType(-5)).toBe(QUEEN);
    expect(pieceColor(-5)).toBe(BLACK);
    expect(pieceColor(EMPTY)).toBeNull();
    const engine = new ChessEngine();
    const move = engine.legalMoves[0]!;
    expect(moveKey(move)).toBe(`${move.from}:${move.to}:`);
    expect(generatePseudoMoves(engine.position).length).toBeGreaterThanOrEqual(
      engine.legalMoves.length,
    );
    expect(isInCheck(engine.position, WHITE)).toBe(false);
  });
});
