import { describe, expect, it } from 'vitest';
import {
  DIFFICULTIES,
  chooseMove,
  evaluateForSideToMove,
  evaluatePosition,
  isDifficulty,
  positionBonus,
  type AiOptions,
} from './ai';
import {
  KING,
  KNIGHT,
  QUEEN,
  WHITE_QUEEN,
  generateLegalMoves,
  makeMove,
  moveKey,
  parseFen,
  squareFromName,
  type Move,
  type Position,
} from './engine';

function positionFrom(fen: string): Position {
  return parseFen(fen).position;
}

function square(name: string): number {
  const index = squareFromName(name);
  expect(index).not.toBeNull();
  return index!;
}

function expectLegal(position: Position, move: Move | null): Move {
  expect(move).not.toBeNull();
  const legal = generateLegalMoves(position);
  expect(legal.some((candidate) => moveKey(candidate) === moveKey(move!))).toBe(true);
  return move!;
}

const FAST: AiOptions = { timeLimitMs: 5_000, nodeLimit: 300_000, maxDepth: 2 };

describe('difficulty catalogue', () => {
  it('lists three levels and validates ids', () => {
    expect(DIFFICULTIES.map((level) => level.id)).toEqual(['easy', 'normal', 'hard']);
    for (const level of DIFFICULTIES) {
      expect(level.label.length).toBeGreaterThan(0);
      expect(level.hint.length).toBeGreaterThan(0);
      expect(isDifficulty(level.id)).toBe(true);
    }
    expect(isDifficulty('expert')).toBe(false);
    expect(isDifficulty(null)).toBe(false);
  });
});

describe('easy level', () => {
  it('always returns a legal move, using the injected random source', () => {
    const initial = positionFrom('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    for (let seed = 0; seed < 25; seed += 1) {
      const move = chooseMove(initial, 'easy', {
        random: () => ((seed * 37 + 11) % 100) / 100,
      });
      expectLegal(initial, move);
    }
  });

  it('returns null when the game is already over', () => {
    const mate = positionFrom('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
    expect(generateLegalMoves(mate)).toHaveLength(0);
    expect(chooseMove(mate, 'easy')).toBeNull();
    expect(chooseMove(mate, 'hard')).toBeNull();
  });
});

describe('search levels', () => {
  it('captures a free queen', () => {
    const position = positionFrom('4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1');
    for (const difficulty of ['normal', 'hard'] as const) {
      const move = expectLegal(position, chooseMove(position, difficulty, FAST));
      expect(move.from).toBe(square('e4'));
      expect(move.to).toBe(square('d5'));
    }
  });

  it('finds a back-rank mate in one', () => {
    const position = positionFrom('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1');
    for (const difficulty of ['normal', 'hard'] as const) {
      const move = expectLegal(position, chooseMove(position, difficulty, FAST));
      expect(move.from).toBe(square('a1'));
      expect(move.to).toBe(square('a8'));
    }
  });

  it('does not leave its queen hanging on the same file', () => {
    const position = positionFrom('3r2k1/8/8/8/8/8/8/3Q2K1 w - - 0 1');
    for (const difficulty of ['normal', 'hard'] as const) {
      const move = expectLegal(position, chooseMove(position, difficulty, FAST));
      const next = makeMove(position, move);
      expect(next.board[square('d1')]).not.toBe(WHITE_QUEEN);
    }
  });

  it('never mutates the searched position', () => {
    const position = positionFrom(
      'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
    );
    const before = [...position.board];
    chooseMove(position, 'hard', FAST);
    expect(position.board).toEqual(before);
  });

  it('keeps every AI-vs-AI move legal through a short game', () => {
    let position = positionFrom('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    let random = 0.13;
    const nextRandom = () => {
      random = (random * 9301 + 0.49297) % 1;
      return random;
    };
    for (let ply = 0; ply < 16; ply += 1) {
      const legal = generateLegalMoves(position);
      if (legal.length === 0) break;
      const move = chooseMove(position, ply % 2 === 0 ? 'easy' : 'normal', {
        random: nextRandom,
        timeLimitMs: 2_000,
        nodeLimit: 40_000,
        maxDepth: 1,
      });
      expectLegal(position, move);
      position = makeMove(position, move!);
    }
  });
});

describe('evaluation', () => {
  it('is balanced at the start and material-driven afterwards', () => {
    const initial = positionFrom('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(evaluatePosition(initial)).toBe(0);
    const whiteQueen = positionFrom('4k3/8/8/8/8/8/8/3QK3 w - - 0 1');
    expect(evaluatePosition(whiteQueen)).toBeGreaterThan(500);
    const blackQueen = positionFrom('3qk3/8/8/8/8/8/8/4K3 w - - 0 1');
    expect(evaluatePosition(blackQueen)).toBeLessThan(-500);
  });

  it('rewards central placement and mirrors it for black', () => {
    expect(positionBonus(KNIGHT, 'white', square('d4'))).toBeGreaterThan(
      positionBonus(KNIGHT, 'white', square('b1')),
    );
    expect(positionBonus(KING, 'white', square('g1'))).toBe(
      positionBonus(KING, 'black', square('g8')),
    );
    expect(positionBonus(QUEEN, 'white', square('d4'))).toBe(
      positionBonus(QUEEN, 'black', square('d5')),
    );
  });

  it('reports values from the side to move perspective', () => {
    const whiteAdvantage = positionFrom('4k3/8/8/8/8/8/8/3QK3 w - - 0 1');
    expect(evaluateForSideToMove(whiteAdvantage)).toBeGreaterThan(0);
    expect(evaluateForSideToMove({ ...whiteAdvantage, current: 'black' })).toBeLessThan(0);
  });
});
