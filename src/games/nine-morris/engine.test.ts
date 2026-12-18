import { describe, expect, it } from 'vitest';
import {
  BLACK,
  BLACK_PLAYER,
  DRAW_NO_CAPTURE_PLIES,
  EDGES,
  EMPTY,
  MILLS,
  MILLS_BY_POINT,
  MIN_PIECES,
  NEIGHBORS,
  NineMorrisEngine,
  PIECES_PER_PLAYER,
  POINTS,
  POINT_COUNT,
  WHITE,
  actionKey,
  applyAction,
  areAdjacent,
  canFly,
  capturablePieces,
  completedMills,
  completedMillsAt,
  countOnBoard,
  countTotal,
  createInitialState,
  createState,
  generateActions,
  isInMill,
  moveCursor,
  phaseOf,
  pointName,
  type Action,
  type Cell,
  type Player,
} from './engine';

function boardOf(pieces: { black?: readonly number[]; white?: readonly number[] }): Cell[] {
  const board = Array<Cell>(POINT_COUNT).fill(EMPTY);
  for (const point of pieces.black ?? []) board[point] = BLACK;
  for (const point of pieces.white ?? []) board[point] = WHITE;
  return board;
}

function setup(
  pieces: { black?: readonly number[]; white?: readonly number[] },
  options: {
    turn?: Player;
    inHand?: Partial<Record<Player, number>>;
    pliesSinceCapture?: number;
  } = {},
) {
  return createState({
    board: boardOf(pieces),
    turn: options.turn ?? BLACK_PLAYER,
    inHand: options.inHand ?? { black: 0, white: 0 },
    pliesSinceCapture: options.pliesSinceCapture,
  });
}

function applyOk(state: ReturnType<typeof createState>, action: Action) {
  const result = applyAction(state, action);
  expect(result).not.toBeNull();
  return result!;
}

describe('board geometry', () => {
  it('defines 24 unique points across three rings', () => {
    expect(POINTS).toHaveLength(POINT_COUNT);
    expect(POINTS).toHaveLength(24);
    const seen = new Set<string>();
    for (let id = 0; id < POINT_COUNT; id += 1) {
      const point = POINTS[id]!;
      expect(point.id).toBe(id);
      expect(point.ring).toBe(Math.floor(id / 8));
      expect(point.row).toBeGreaterThanOrEqual(0);
      expect(point.row).toBeLessThanOrEqual(6);
      expect(point.col).toBeGreaterThanOrEqual(0);
      expect(point.col).toBeLessThanOrEqual(6);
      seen.add(`${point.row},${point.col}`);
    }
    expect(seen.size).toBe(24);
  });

  it('has a symmetric adjacency list with 32 edges', () => {
    for (let from = 0; from < POINT_COUNT; from += 1) {
      const neighbors = NEIGHBORS[from]!;
      expect(neighbors.length).toBeGreaterThanOrEqual(2);
      expect(neighbors.length).toBeLessThanOrEqual(4);
      for (const to of neighbors) {
        expect(to).not.toBe(from);
        expect(NEIGHBORS[to]).toContain(from);
        expect(areAdjacent(from, to)).toBe(true);
      }
    }
    expect(EDGES).toHaveLength(32);
    expect(areAdjacent(0, 2)).toBe(false);
    expect(areAdjacent(1, 9)).toBe(true);
    expect(areAdjacent(9, 17)).toBe(true);
    expect(areAdjacent(0, 99)).toBe(false);
  });

  it('defines 16 collinear mills indexed by point', () => {
    expect(MILLS).toHaveLength(16);
    const unique = new Set(MILLS.map((mill) => [...mill].sort((a, b) => a - b).join(',')));
    expect(unique.size).toBe(16);
    for (const mill of MILLS) {
      const [a, b, c] = mill;
      expect(new Set(mill).size).toBe(3);
      expect(areAdjacent(a, b)).toBe(true);
      expect(areAdjacent(b, c)).toBe(true);
      const pa = POINTS[a]!;
      const pb = POINTS[b]!;
      const pc = POINTS[c]!;
      expect(pb.row * 2).toBe(pa.row + pc.row);
      expect(pb.col * 2).toBe(pa.col + pc.col);
      for (const point of mill) {
        expect(MILLS_BY_POINT[point]).toContain(MILLS.indexOf(mill));
      }
    }
    for (let point = 0; point < POINT_COUNT; point += 1) {
      for (const index of MILLS_BY_POINT[point]!) {
        expect(MILLS[index]).toContain(point);
      }
    }
  });

  it('names points for accessibility', () => {
    expect(pointName(0)).toBe('外圈左上');
    expect(pointName(1)).toBe('外圈上中');
    expect(pointName(9)).toBe('中圈上中');
    expect(pointName(23)).toBe('内圈左中');
    expect(pointName(99)).toBe('点位 99');
  });

  it('moves the keyboard cursor sensibly', () => {
    expect(moveCursor(0, 'right')).toBe(1);
    expect(moveCursor(0, 'down')).toBe(7);
    expect(moveCursor(0, 'left')).toBe(0);
    expect(moveCursor(0, 'up')).toBe(0);
    expect(moveCursor(1, 'down')).toBe(9);
    expect(moveCursor(9, 'down')).toBe(17);
    expect(moveCursor(23, 'up')).toBe(16);
    expect(moveCursor(23, 'left')).toBe(15);
    expect(moveCursor(23, 'down')).toBe(22);
    expect(moveCursor(23, 'right')).toBe(19);
    expect(moveCursor(2, 'left')).toBe(1);
    expect(moveCursor(4, 'up')).toBe(3);
  });
});

describe('initial state and placing', () => {
  it('starts empty with nine pieces each and black to move', () => {
    const state = createInitialState();
    expect(state.board).toEqual(Array<Cell>(24).fill(EMPTY));
    expect(state.inHand).toEqual({ black: 9, white: 9 });
    expect(state.turn).toBe('black');
    expect(state.status).toBe('playing');
    expect(state.pendingCapture).toBe(false);
    expect(phaseOf(state)).toBe('placing');
    expect(generateActions(state)).toHaveLength(24);
    expect(generateActions(state)[0]).toEqual({ type: 'place', to: 0 });
    expect(generateActions(state)[23]).toEqual({ type: 'place', to: 23 });
  });

  it('places a piece, decrements the hand and passes the turn without mutating', () => {
    const state = createInitialState();
    const before = JSON.stringify(state);
    const { state: next, outcome } = applyOk(state, { type: 'place', to: 9 });
    expect(JSON.stringify(state)).toBe(before);
    expect(next.board[9]).toBe(BLACK);
    expect(next.inHand).toEqual({ black: 8, white: 9 });
    expect(next.turn).toBe('white');
    expect(next.moveCount).toBe(1);
    expect(next.pliesSinceCapture).toBe(1);
    expect(next.pendingCapture).toBe(false);
    expect(next.lastMove).toEqual({
      player: 'black',
      from: null,
      to: 9,
      captured: null,
      mill: false,
    });
    expect(outcome).toMatchObject({
      player: 'black',
      millFormed: false,
      requiresCapture: false,
      status: 'playing',
    });
  });

  it('rejects illegal placing actions', () => {
    const state = createState({
      board: boardOf({ black: [0], white: [1] }),
      inHand: { black: 8, white: 8 },
    });
    expect(applyAction(state, { type: 'place', to: 0 })).toBeNull();
    expect(applyAction(state, { type: 'place', to: 1 })).toBeNull();
    expect(applyAction(state, { type: 'place', to: 24 })).toBeNull();
    expect(applyAction(state, { type: 'place', to: -1 })).toBeNull();
    expect(applyAction(state, { type: 'move', from: 0, to: 2 })).toBeNull();
    expect(applyAction(state, { type: 'capture', at: 1 })).toBeNull();
  });

  it('enters the moving stage once both hands are empty', () => {
    const state = createState({
      board: boardOf({
        black: [0, 1, 2, 3, 4, 5, 6, 7],
        white: [8, 9, 10, 11, 12, 13, 14, 15],
      }),
      inHand: { black: 1, white: 1 },
      turn: 'black',
    });
    // Black places the ninth piece; no mill (points 0–7 form no mill on their own).
    const { state: afterBlack } = applyOk(state, { type: 'place', to: 16 });
    expect(afterBlack.inHand.black).toBe(0);
    expect(phaseOf(afterBlack)).toBe('placing');
    // White places the ninth piece; moving begins.
    const { state: afterWhite } = applyOk(afterBlack, { type: 'place', to: 23 });
    expect(afterWhite.inHand).toEqual({ black: 0, white: 0 });
    expect(phaseOf(afterWhite)).toBe('moving');
    expect(afterWhite.turn).toBe('black');
    expect(afterWhite.pendingCapture).toBe(false);
  });
});

describe('mills and captures', () => {
  it('forms a mill by placing and keeps the turn until a capture is made', () => {
    const state = setup(
      { black: [0, 1], white: [8, 16, 20, 22] },
      { inHand: { black: 1, white: 0 }, turn: 'black' },
    );
    const { state: afterPlace, outcome } = applyOk(state, { type: 'place', to: 2 });
    expect(outcome.millFormed).toBe(true);
    expect(outcome.requiresCapture).toBe(true);
    expect(afterPlace.pendingCapture).toBe(true);
    expect(afterPlace.turn).toBe('black');
    expect(afterPlace.status).toBe('playing');
    expect(completedMillsAt(afterPlace.board, 2, 'black')).toEqual([0]);
    expect(afterPlace.lastMove?.mill).toBe(true);
    expect(generateActions(afterPlace)).toEqual([
      { type: 'capture', at: 8 },
      { type: 'capture', at: 16 },
      { type: 'capture', at: 20 },
      { type: 'capture', at: 22 },
    ]);

    // While a capture is owed, no other action is legal.
    expect(applyAction(afterPlace, { type: 'place', to: 3 })).toBeNull();
    expect(applyAction(afterPlace, { type: 'move', from: 2, to: 3 })).toBeNull();
    expect(applyAction(afterPlace, { type: 'capture', at: 2 })).toBeNull();
    expect(applyAction(afterPlace, { type: 'capture', at: 5 })).toBeNull();

    const { state: afterCapture, outcome: captureOutcome } = applyOk(afterPlace, {
      type: 'capture',
      at: 16,
    });
    expect(captureOutcome.captured).toBe(16);
    expect(afterCapture.board[16]).toBe(EMPTY);
    expect(afterCapture.pendingCapture).toBe(false);
    expect(afterCapture.turn).toBe('white');
    expect(afterCapture.pliesSinceCapture).toBe(0);
    expect(afterCapture.lastMove?.captured).toBe(16);
    expect(afterCapture.status).toBe('playing');
    expect(countOnBoard(afterCapture.board, 'white')).toBe(3);
    expect(canFly(afterCapture, 'white')).toBe(true);
  });

  it('wins by reducing the opponent below three pieces', () => {
    const state = setup(
      { black: [0, 1], white: [8, 16, 20] },
      { inHand: { black: 1, white: 0 }, turn: 'black' },
    );
    const { state: pending } = applyOk(state, { type: 'place', to: 2 });
    expect(pending.pendingCapture).toBe(true);
    const { state: won, outcome } = applyOk(pending, { type: 'capture', at: 16 });
    expect(outcome.status).toBe('won');
    expect(outcome.winner).toBe('black');
    expect(outcome.endReason).toBe('under-three');
    expect(won.status).toBe('won');
    expect(won.winner).toBe('black');
    expect(won.endReason).toBe('under-three');
    expect(generateActions(won)).toEqual([]);
    expect(applyAction(won, { type: 'place', to: 5 })).toBeNull();
  });

  it('protects pieces inside an enemy mill unless every enemy piece is in a mill', () => {
    const state = setup(
      { black: [0, 1], white: [8, 9, 10, 16] },
      { inHand: { black: 1, white: 0 }, turn: 'black' },
    );
    const { state: pending } = applyOk(state, { type: 'place', to: 2 });
    expect(isInMill(pending.board, 8, 'white')).toBe(true);
    expect(capturablePieces(pending.board, 'white')).toEqual([16]);
    expect(generateActions(pending)).toEqual([{ type: 'capture', at: 16 }]);
    expect(applyAction(pending, { type: 'capture', at: 8 })).toBeNull();
    expect(applyAction(pending, { type: 'capture', at: 9 })).toBeNull();

    const allInMill = setup(
      { black: [0, 1], white: [8, 9, 10] },
      { inHand: { black: 1, white: 0 }, turn: 'black' },
    );
    const { state: pendingAll } = applyOk(allInMill, { type: 'place', to: 2 });
    expect(capturablePieces(pendingAll.board, 'white')).toEqual([8, 9, 10]);
    expect(generateActions(pendingAll)).toHaveLength(3);
  });

  it('does not allow a capture when the opponent has no pieces on the board', () => {
    const state = setup(
      { black: [0, 1], white: [] },
      { inHand: { black: 1, white: 9 }, turn: 'black' },
    );
    const { state: next, outcome } = applyOk(state, { type: 'place', to: 2 });
    expect(outcome.millFormed).toBe(true);
    expect(outcome.requiresCapture).toBe(false);
    expect(next.pendingCapture).toBe(false);
    expect(next.turn).toBe('white');
    expect(next.pliesSinceCapture).toBe(1);
    expect(generateActions(next).every((action) => action.type === 'place')).toBe(true);
  });

  it('only awards a capture for a newly formed mill', () => {
    // Black already owns mill [0,1,2]; moving piece 4 to 3 leaves that mill complete but
    // forms no new mill at the destination.
    const state = setup({ black: [0, 1, 2, 4, 5, 16], white: [8, 10, 12, 14] }, { turn: 'black' });
    expect(completedMills(state.board, 'black')).toEqual([0]);
    const { state: next, outcome } = applyOk(state, { type: 'move', from: 4, to: 3 });
    expect(outcome.millFormed).toBe(false);
    expect(next.pendingCapture).toBe(false);
    expect(next.turn).toBe('white');
    expect(completedMills(next.board, 'black')).toEqual([0]);
  });

  it('allows a capture when the same mill is broken and re-formed on a later move', () => {
    const state = setup({ black: [0, 1, 2, 4, 5, 16], white: [8, 10, 12, 14] }, { turn: 'black' });
    const { state: broken } = applyOk(state, { type: 'move', from: 2, to: 3 });
    expect(completedMills(broken.board, 'black')).toEqual([]);
    expect(broken.pendingCapture).toBe(false);
    expect(broken.turn).toBe('white');

    const { state: whiteMoved } = applyOk(broken, { type: 'move', from: 8, to: 9 });
    expect(whiteMoved.turn).toBe('black');

    const { state: reformed, outcome } = applyOk(whiteMoved, { type: 'move', from: 3, to: 2 });
    expect(outcome.millFormed).toBe(true);
    expect(reformed.pendingCapture).toBe(true);
    expect(completedMillsAt(reformed.board, 2, 'black')).toEqual([0]);
  });

  it('grants only one capture even when the move completes a second mill', () => {
    // [0,1,2] is already a mill; moving 9 -> 17 completes [16,17,18] as well.
    const state = setup({ black: [0, 1, 2, 9, 16, 18], white: [8, 10, 12, 14] }, { turn: 'black' });
    const { state: next, outcome } = applyOk(state, { type: 'move', from: 9, to: 17 });
    expect(outcome.millFormed).toBe(true);
    expect(completedMills(next.board, 'black')).toEqual([0, 8]);
    expect(next.pendingCapture).toBe(true);
    // Only one capture is granted even though two mills are complete.
    const { state: afterCapture } = applyOk(next, { type: 'capture', at: 8 });
    expect(afterCapture.pendingCapture).toBe(false);
    expect(afterCapture.turn).toBe('white');
    expect(afterCapture.status).toBe('playing');
  });
});

describe('moving and flying', () => {
  it('moves a piece along a line to an adjacent empty point', () => {
    const state = setup({ black: [0, 3, 4, 16], white: [8, 10, 12, 14] }, { turn: 'black' });
    expect(canFly(state, 'black')).toBe(false);
    const { state: next, outcome } = applyOk(state, { type: 'move', from: 0, to: 1 });
    expect(next.board[0]).toBe(EMPTY);
    expect(next.board[1]).toBe(BLACK);
    expect(next.turn).toBe('white');
    expect(next.moveCount).toBe(1);
    expect(outcome.millFormed).toBe(false);
    expect(next.lastMove).toEqual({
      player: 'black',
      from: 0,
      to: 1,
      captured: null,
      mill: false,
    });
  });

  it('rejects illegal moves', () => {
    const state = setup({ black: [0, 3, 4, 16], white: [1, 8, 10, 12, 14] }, { turn: 'black' });
    // Not adjacent.
    expect(applyAction(state, { type: 'move', from: 0, to: 2 })).toBeNull();
    // Occupied destination (own or enemy).
    expect(applyAction(state, { type: 'move', from: 3, to: 4 })).toBeNull();
    expect(applyAction(state, { type: 'move', from: 0, to: 1 })).toBeNull();
    // Empty origin, enemy piece, same point.
    expect(applyAction(state, { type: 'move', from: 2, to: 3 })).toBeNull();
    expect(applyAction(state, { type: 'move', from: 8, to: 9 })).toBeNull();
    expect(applyAction(state, { type: 'move', from: 0, to: 0 })).toBeNull();
    // Placing or capturing outside its phase.
    expect(applyAction(state, { type: 'place', to: 2 })).toBeNull();
    expect(applyAction(state, { type: 'capture', at: 8 })).toBeNull();
  });

  it('moves to form a mill and then captures', () => {
    const state = setup({ black: [0, 1, 3, 16], white: [8, 10, 12, 14] }, { turn: 'black' });
    const { state: pending, outcome } = applyOk(state, { type: 'move', from: 3, to: 2 });
    expect(outcome.millFormed).toBe(true);
    expect(pending.pendingCapture).toBe(true);
    expect(pending.turn).toBe('black');
    expect(pending.lastMove).toEqual({
      player: 'black',
      from: 3,
      to: 2,
      captured: null,
      mill: true,
    });
    expect(generateActions(pending)).toEqual([
      { type: 'capture', at: 8 },
      { type: 'capture', at: 10 },
      { type: 'capture', at: 12 },
      { type: 'capture', at: 14 },
    ]);
    const { state: afterCapture } = applyOk(pending, { type: 'capture', at: 8 });
    expect(afterCapture.turn).toBe('white');
    expect(afterCapture.board[8]).toBe(EMPTY);
    expect(afterCapture.pliesSinceCapture).toBe(0);
  });

  it('lets a side with exactly three pieces fly to any empty point', () => {
    const state = setup({ black: [0, 8, 16], white: [2, 4, 10, 12] }, { turn: 'black' });
    expect(canFly(state, 'black')).toBe(true);
    expect(canFly(state, 'white')).toBe(false);
    expect(phaseOf(state)).toBe('flying');
    const actions = generateActions(state);
    expect(actions).toContainEqual({ type: 'move', from: 0, to: 23 });
    expect(actions).toHaveLength(3 * 17);
    const { state: next } = applyOk(state, { type: 'move', from: 0, to: 23 });
    expect(next.board[23]).toBe(BLACK);
    expect(next.board[0]).toBe(EMPTY);
    expect(next.turn).toBe('white');
    // White still has four pieces, so white cannot fly.
    expect(applyAction(next, { type: 'move', from: 2, to: 23 })).toBeNull();
    expect(applyAction(next, { type: 'move', from: 2, to: 20 })).toBeNull();
    expect(applyAction(next, { type: 'move', from: 2, to: 3 })).not.toBeNull();
  });

  it('applies flying per side, not globally', () => {
    const state = setup({ black: [0, 8, 16, 20], white: [2, 4, 10] }, { turn: 'white' });
    expect(canFly(state, 'white')).toBe(true);
    expect(canFly(state, 'black')).toBe(false);
    expect(phaseOf(state)).toBe('flying');
    const { state: next } = applyOk(state, { type: 'move', from: 2, to: 23 });
    expect(next.turn).toBe('black');
    // Black has four pieces: only adjacent moves.
    expect(applyAction(next, { type: 'move', from: 0, to: 23 })).toBeNull();
    expect(applyAction(next, { type: 'move', from: 0, to: 1 })).not.toBeNull();
  });

  it('does not allow flying while pieces are still in hand', () => {
    const state = createState({
      board: boardOf({ black: [0, 8, 16], white: [2, 4, 10, 12] }),
      inHand: { black: 1, white: 0 },
      turn: 'black',
    });
    expect(canFly(state, 'black')).toBe(false);
    expect(phaseOf(state)).toBe('placing');
    expect(applyAction(state, { type: 'move', from: 0, to: 23 })).toBeNull();
    expect(applyAction(state, { type: 'move', from: 0, to: 1 })).toBeNull();
    expect(applyAction(state, { type: 'place', to: 23 })).not.toBeNull();
  });
});

describe('win and draw conditions', () => {
  it('wins by blocking the opponent with no legal move', () => {
    const state = setup({ black: [7, 9, 11, 13], white: [8, 10, 12, 14] }, { turn: 'black' });
    expect(phaseOf(state)).toBe('moving');
    const { state: next, outcome } = applyOk(state, { type: 'move', from: 7, to: 15 });
    expect(outcome.millFormed).toBe(false);
    expect(outcome.status).toBe('won');
    expect(outcome.winner).toBe('black');
    expect(outcome.endReason).toBe('blocked');
    expect(next.status).toBe('won');
    expect(next.winner).toBe('black');
    expect(next.endReason).toBe('blocked');
    expect(generateActions(next)).toEqual([]);
    // The same position created directly is already finished for the blocked side.
    const direct = setup({ black: [9, 11, 13, 15], white: [8, 10, 12, 14] }, { turn: 'white' });
    expect(direct.status).toBe('won');
    expect(direct.winner).toBe('black');
    expect(direct.endReason).toBe('blocked');
  });

  it('does not call a side with three pieces blocked because it can fly', () => {
    const state = setup({ black: [9, 11, 13, 15], white: [8, 10, 12] }, { turn: 'white' });
    expect(state.status).toBe('playing');
    expect(canFly(state, 'white')).toBe(true);
    expect(generateActions(state).length).toBeGreaterThan(0);
  });

  it('draws after the no-capture limit', () => {
    const state = setup(
      { black: [0, 6, 16], white: [2, 4, 20] },
      { turn: 'black', pliesSinceCapture: DRAW_NO_CAPTURE_PLIES - 1 },
    );
    const { state: next, outcome } = applyOk(state, { type: 'move', from: 0, to: 1 });
    expect(outcome.status).toBe('draw');
    expect(outcome.winner).toBeNull();
    expect(outcome.endReason).toBe('no-capture');
    expect(next.status).toBe('draw');
    expect(next.endReason).toBe('no-capture');
    expect(next.pliesSinceCapture).toBe(DRAW_NO_CAPTURE_PLIES);
    expect(generateActions(next)).toEqual([]);
  });

  it('resets the no-capture counter when a capture happens', () => {
    const state = setup(
      { black: [0, 1, 3, 16], white: [8, 9, 10, 12] },
      { turn: 'black', pliesSinceCapture: DRAW_NO_CAPTURE_PLIES - 1 },
    );
    const { state: pending } = applyOk(state, { type: 'move', from: 3, to: 2 });
    expect(pending.pendingCapture).toBe(true);
    expect(pending.pliesSinceCapture).toBe(DRAW_NO_CAPTURE_PLIES - 1);
    const { state: afterCapture, outcome } = applyOk(pending, { type: 'capture', at: 12 });
    expect(outcome.status).toBe('playing');
    expect(afterCapture.status).toBe('playing');
    expect(afterCapture.pliesSinceCapture).toBe(0);
    expect(afterCapture.turn).toBe('white');
  });

  it('treats a capture that blocks the opponent as a win', () => {
    // White's pieces at 8,10,12,14 are hemmed in by black at 9,11,13,15; white's only
    // mobile piece is at 4. Removing that piece wins by blockade.
    const placing = setup(
      { black: [0, 1, 9, 11, 13, 15, 16, 17], white: [4, 8, 10, 12, 14] },
      { inHand: { black: 1, white: 0 }, turn: 'black' },
    );
    const { state: pending } = applyOk(placing, { type: 'place', to: 2 });
    expect(pending.pendingCapture).toBe(true);
    const { state: after, outcome } = applyOk(pending, { type: 'capture', at: 4 });
    expect(outcome.status).toBe('won');
    expect(outcome.winner).toBe('black');
    expect(outcome.endReason).toBe('blocked');
    expect(after.status).toBe('won');
    expect(after.endReason).toBe('blocked');
    expect(after.board[4]).toBe(EMPTY);
  });
});

describe('NineMorrisEngine history and undo', () => {
  it('undoes the human move before the computer has replied', () => {
    const engine = new NineMorrisEngine();
    expect(engine.canUndoFor('black')).toBe(false);
    expect(engine.undoToHumanTurn('black')).toBe(0);
    expect(engine.applyAction({ type: 'place', to: 0 })).not.toBeNull();
    expect(engine.state.turn).toBe('white');
    expect(engine.canUndoFor('black')).toBe(true);
    expect(engine.undoToHumanTurn('black')).toBe(1);
    expect(engine.state).toEqual(createInitialState());
    expect(engine.history).toHaveLength(0);
    expect(engine.canUndoFor('black')).toBe(false);
  });

  it('undoes the human turn and the computer reply together', () => {
    const engine = new NineMorrisEngine();
    engine.applyAction({ type: 'place', to: 0 });
    engine.applyAction({ type: 'place', to: 8 });
    engine.applyAction({ type: 'place', to: 1 });
    engine.applyAction({ type: 'place', to: 9 });
    const beforeHuman = engine.state;
    engine.applyAction({ type: 'place', to: 2 });
    expect(engine.state.pendingCapture).toBe(true);
    expect(engine.canUndoFor('black')).toBe(true);
    // Undo while owing a capture reverts just the mill-forming placement.
    expect(engine.undoToHumanTurn('black')).toBe(1);
    expect(engine.state).toEqual(beforeHuman);

    // Now play the mill, the capture and a computer reply.
    engine.applyAction({ type: 'place', to: 2 });
    engine.applyAction({ type: 'capture', at: 8 });
    engine.applyAction({ type: 'place', to: 10 });
    expect(engine.state.turn).toBe('black');
    expect(engine.history).toHaveLength(7);
    expect(engine.undoToHumanTurn('black')).toBe(3);
    expect(engine.state).toEqual(beforeHuman);
    expect(engine.history).toHaveLength(4);
  });

  it('does not let the second player undo the computer opening', () => {
    const engine = new NineMorrisEngine({ startingPlayer: 'black', turn: 'black' });
    engine.applyAction({ type: 'place', to: 0 });
    expect(engine.state.turn).toBe('white');
    expect(engine.canUndoFor('white')).toBe(false);
    expect(engine.undoToHumanTurn('white')).toBe(0);
    engine.applyAction({ type: 'place', to: 8 });
    expect(engine.canUndoFor('white')).toBe(true);
    // White takes back only their own move; the computer opening stays on the board.
    expect(engine.undoToHumanTurn('white')).toBe(1);
    expect(engine.history).toHaveLength(1);
    expect(engine.state.turn).toBe('white');
    expect(engine.state.board[0]).toBe(BLACK);
    expect(engine.state.board[8]).toBe(EMPTY);
  });

  it('resets state and history', () => {
    const engine = new NineMorrisEngine();
    engine.applyAction({ type: 'place', to: 0 });
    engine.applyAction({ type: 'place', to: 8 });
    engine.reset();
    expect(engine.history).toHaveLength(0);
    expect(engine.state).toEqual(createInitialState());
  });
});

describe('action helpers and random playouts', () => {
  it('builds stable action keys', () => {
    expect(actionKey({ type: 'place', to: 4 })).toBe('place:4');
    expect(actionKey({ type: 'move', from: 1, to: 9 })).toBe('move:1-9');
    expect(actionKey({ type: 'capture', at: 12 })).toBe('capture:12');
  });

  it('keeps every invariant across seeded random games', () => {
    for (const seed of [1, 7, 42, 1337, 90210]) {
      let randomState = seed >>> 0;
      const random = () => {
        randomState = (randomState * 1664525 + 1013904223) >>> 0;
        return randomState / 0x1_0000_0000;
      };
      let state = createInitialState();
      let steps = 0;
      while (state.status === 'playing' && steps < 3000) {
        const actions = generateActions(state);
        expect(actions.length).toBeGreaterThan(0);
        const action = actions[Math.floor(random() * actions.length)]!;
        const result = applyAction(state, action);
        expect(result).not.toBeNull();
        state = result!.state;
        steps += 1;

        // Structural invariants.
        expect(state.board).toHaveLength(POINT_COUNT);
        for (const cell of state.board) expect([0, 1, 2]).toContain(cell);
        expect(countOnBoard(state.board, 'black')).toBeLessThanOrEqual(PIECES_PER_PLAYER);
        expect(countOnBoard(state.board, 'white')).toBeLessThanOrEqual(PIECES_PER_PLAYER);
        expect(state.inHand.black).toBeGreaterThanOrEqual(0);
        expect(state.inHand.white).toBeGreaterThanOrEqual(0);
        expect(state.inHand.black + countOnBoard(state.board, 'black')).toBeLessThanOrEqual(
          PIECES_PER_PLAYER,
        );
        expect(state.inHand.white + countOnBoard(state.board, 'white')).toBeLessThanOrEqual(
          PIECES_PER_PLAYER,
        );
        if (state.pendingCapture) {
          const opponent = state.turn === 'black' ? 'white' : 'black';
          expect(countOnBoard(state.board, opponent)).toBeGreaterThan(0);
          expect(capturablePieces(state.board, opponent).length).toBeGreaterThan(0);
        }
        if (state.status === 'playing') {
          expect(countTotal(state, 'black')).toBeGreaterThanOrEqual(MIN_PIECES);
          expect(countTotal(state, 'white')).toBeGreaterThanOrEqual(MIN_PIECES);
          expect(state.pliesSinceCapture).toBeLessThan(DRAW_NO_CAPTURE_PLIES);
        }
      }
      expect(state.status === 'won' || state.status === 'draw').toBe(true);
      expect(generateActions(state)).toEqual([]);
    }
  });
});
