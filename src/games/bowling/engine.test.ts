import { describe, expect, it } from 'vitest';
import {
  ALL_PIN_IDS,
  BowlingEngine,
  LANE_HALF_WIDTH,
  MAX_SCORE,
  TOTAL_FRAMES,
  frameSymbols,
  impactForThrow,
  progressAfterRoll,
  resolveThrow,
  scoreFrames,
  summarizeFrames,
} from './engine';

/** Deterministic 32-bit PRNG for repeatable pin action. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function framesFrom(counts: readonly (readonly number[])[]): (readonly number[])[] {
  const frames: (readonly number[])[] = [];
  for (let index = 0; index < TOTAL_FRAMES; index += 1) frames.push(counts[index] ?? []);
  return frames;
}

describe('throw mapping', () => {
  it('maps aim and spin onto the impact point', () => {
    expect(impactForThrow({ aim: 0, power: 1, spin: 0 })).toBeCloseTo(0, 6);
    expect(impactForThrow({ aim: 0.5, power: 1, spin: 0 })).toBeCloseTo(0.86, 6);
    expect(impactForThrow({ aim: 0, power: 1, spin: -1 })).toBeCloseTo(-0.5, 6);
  });

  it('clamps out-of-range values and ignores NaN', () => {
    expect(impactForThrow({ aim: 5, power: 1, spin: 0 })).toBeCloseTo(1.72, 6);
    expect(impactForThrow({ aim: Number.NaN, power: 1, spin: 0 })).toBe(0);
  });
});

describe('pin action', () => {
  it('takes the ball into the gutter when the impact leaves the lane', () => {
    const resolution = resolveThrow({ aim: 1, power: 1, spin: 1 }, ALL_PIN_IDS, () => 0);
    expect(resolution.gutter).toBe(true);
    expect(resolution.falls).toHaveLength(0);
    expect(Math.abs(resolution.impactX)).toBeGreaterThan(LANE_HALF_WIDTH);
  });

  it('can clear the rack from the pocket with a full-power ball', () => {
    const resolution = resolveThrow({ aim: 0.2, power: 1, spin: 0 }, ALL_PIN_IDS, () => 0);
    expect(resolution.gutter).toBe(false);
    expect(resolution.falls).toHaveLength(10);
    expect(new Set(resolution.falls.map((fall) => fall.id)).size).toBe(10);
  });

  it('leaves deadwood when pin action is unlucky', () => {
    const resolution = resolveThrow({ aim: 0.5, power: 0.2, spin: 0 }, ALL_PIN_IDS, () => 0.99);
    expect(resolution.falls.map((fall) => fall.id).sort((a, b) => a - b)).toEqual([3]);
  });

  it('only knocks pins that are still standing', () => {
    const standing = ALL_PIN_IDS.filter((id) => id !== 3 && id !== 6);
    const resolution = resolveThrow({ aim: 0.5, power: 0.2, spin: 0 }, standing, () => 0.99);
    expect(resolution.falls.map((fall) => fall.id)).toEqual([9]);
  });

  it('is repeatable with the same random source', () => {
    const one = resolveThrow({ aim: 0.35, power: 0.8, spin: -0.2 }, ALL_PIN_IDS, seededRandom(7));
    const two = resolveThrow({ aim: 0.35, power: 0.8, spin: -0.2 }, ALL_PIN_IDS, seededRandom(7));
    expect(one).toEqual(two);
  });

  it('falls in a sensible order with increasing delays', () => {
    const resolution = resolveThrow({ aim: 0.2, power: 1, spin: 0 }, ALL_PIN_IDS, seededRandom(3));
    for (let index = 1; index < resolution.falls.length; index += 1) {
      expect(resolution.falls[index]!.delayMs).toBeGreaterThanOrEqual(
        resolution.falls[index - 1]!.delayMs,
      );
    }
  });
});

describe('frame progression', () => {
  it('keeps the frame open after a partial first ball', () => {
    const progress = progressAfterRoll({
      frame: 3,
      frameRolls: [6],
      pinsBefore: 10,
      knocked: 6,
    });
    expect(progress).toEqual({
      frameAfter: 3,
      ballAfter: 1,
      frameComplete: false,
      gameOver: false,
      newRack: false,
    });
  });

  it('advances after a strike and resets the rack', () => {
    const progress = progressAfterRoll({
      frame: 3,
      frameRolls: [10],
      pinsBefore: 10,
      knocked: 10,
    });
    expect(progress.frameAfter).toBe(4);
    expect(progress.frameComplete).toBe(true);
    expect(progress.newRack).toBe(true);
  });

  it('advances after the second ball of frames 1–9', () => {
    const progress = progressAfterRoll({
      frame: 9,
      frameRolls: [4, 5],
      pinsBefore: 6,
      knocked: 5,
    });
    expect(progress.frameAfter).toBe(10);
    expect(progress.ballAfter).toBe(0);
    expect(progress.frameComplete).toBe(true);
    expect(progress.newRack).toBe(true);
  });

  it('grants two bonus balls after a tenth-frame strike', () => {
    const first = progressAfterRoll({
      frame: 10,
      frameRolls: [10],
      pinsBefore: 10,
      knocked: 10,
    });
    expect(first.ballAfter).toBe(1);
    expect(first.gameOver).toBe(false);
    expect(first.newRack).toBe(true);

    const second = progressAfterRoll({
      frame: 10,
      frameRolls: [10, 4],
      pinsBefore: 10,
      knocked: 4,
    });
    expect(second.ballAfter).toBe(2);
    expect(second.gameOver).toBe(false);
    expect(second.newRack).toBe(false);

    const third = progressAfterRoll({
      frame: 10,
      frameRolls: [10, 4, 6],
      pinsBefore: 6,
      knocked: 6,
    });
    expect(third.gameOver).toBe(true);
    expect(third.frameComplete).toBe(true);
  });

  it('resets the rack for a tenth-frame spare and ends an open frame', () => {
    const spare = progressAfterRoll({
      frame: 10,
      frameRolls: [7, 3],
      pinsBefore: 3,
      knocked: 3,
    });
    expect(spare.ballAfter).toBe(2);
    expect(spare.newRack).toBe(true);
    expect(spare.gameOver).toBe(false);

    const open = progressAfterRoll({
      frame: 10,
      frameRolls: [7, 2],
      pinsBefore: 3,
      knocked: 2,
    });
    expect(open.gameOver).toBe(true);
  });
});

describe('scoreFrames', () => {
  it('scores a perfect game at 300', () => {
    const frames = framesFrom([[10], [10], [10], [10], [10], [10], [10], [10], [10], [10, 10, 10]]);
    const result = scoreFrames(frames);
    expect(result.total).toBe(MAX_SCORE);
    expect(result.cumulative).toEqual([30, 60, 90, 120, 150, 180, 210, 240, 270, 300]);
    expect(result.complete).toBe(true);
  });

  it('scores ten frames of spares at 150', () => {
    const frames = framesFrom([
      [5, 5],
      [5, 5],
      [5, 5],
      [5, 5],
      [5, 5],
      [5, 5],
      [5, 5],
      [5, 5],
      [5, 5],
      [5, 5, 5],
    ]);
    const result = scoreFrames(frames);
    expect(result.total).toBe(150);
    expect(result.complete).toBe(true);
  });

  it('scores an all-open game at 70', () => {
    const frames = framesFrom(Array.from({ length: 10 }, () => [3, 4]));
    expect(scoreFrames(frames).total).toBe(70);
  });

  it('scores a mixed game with strike and spare bonuses', () => {
    const frames = framesFrom([
      [10],
      [7, 2],
      [9, 1],
      [10],
      [10],
      [10],
      [2, 3],
      [6, 4],
      [7, 3],
      [3, 3],
    ]);
    expect(scoreFrames(frames)).toMatchObject({
      cumulative: [19, 28, 48, 78, 100, 115, 120, 137, 150, 156],
      total: 156,
      complete: true,
    });
  });

  it('holds back scores while bonus rolls are pending', () => {
    const frames = framesFrom([[10], [7]]);
    const result = scoreFrames(frames);
    expect(result.cumulative[0]).toBeNull();
    expect(result.cumulative[1]).toBeNull();
    expect(result.total).toBe(0);
    expect(result.complete).toBe(false);
  });

  it('handles tenth-frame bonus balls', () => {
    const strikeThenTwo = scoreFrames(framesFrom([...Array(9).fill([0, 0]), [10, 7, 2]]));
    expect(strikeThenTwo.cumulative[9]).toBe(19);

    const spareThenStrike = scoreFrames(framesFrom([...Array(9).fill([0, 0]), [7, 3, 10]]));
    expect(spareThenStrike.cumulative[9]).toBe(20);

    const open = scoreFrames(framesFrom([...Array(9).fill([0, 0]), [7, 2]]));
    expect(open.cumulative[9]).toBe(9);
    expect(open.complete).toBe(true);

    const pending = scoreFrames(framesFrom([...Array(9).fill([0, 0]), [10, 3]]));
    expect(pending.cumulative[9]).toBeNull();
    expect(pending.complete).toBe(false);
  });
});

describe('frameSymbols', () => {
  it('marks strikes, spares and misses', () => {
    expect(frameSymbols([10], 0)).toEqual(['X']);
    expect(frameSymbols([7, 2], 0)).toEqual(['7', '2']);
    expect(frameSymbols([7, 3], 0)).toEqual(['7', '/']);
    expect(frameSymbols([0, 0], 9)).toEqual(['-', '-']);
  });

  it('shows three tenth-frame marks', () => {
    expect(frameSymbols([10, 10, 10], 9)).toEqual(['X', 'X', 'X']);
    expect(frameSymbols([10, 3, 7], 9)).toEqual(['X', '3', '/']);
    expect(frameSymbols([7, 3, 10], 9)).toEqual(['7', '/', 'X']);
    expect(frameSymbols([7, 2], 9)).toEqual(['7', '2']);
  });
});

describe('BowlingEngine', () => {
  it('ignores rolls before the game starts', () => {
    const engine = new BowlingEngine({ random: () => 0 });
    expect(engine.roll({ aim: 0.2, power: 1, spin: 0 })).toBeNull();
    expect(engine.engineStatus).toBe('idle');
  });

  it('advances through a partial frame and clears deadwood', () => {
    const engine = new BowlingEngine({ random: () => 0.99 });
    engine.start();
    const first = engine.roll({ aim: 0.5, power: 0.2, spin: 0 })!;
    expect(first.frame).toBe(1);
    expect(first.ball).toBe(0);
    expect(first.count).toBe(1);
    expect(engine.frame).toBe(1);
    expect(engine.ball).toBe(1);
    expect(engine.standingPins).toHaveLength(9);

    const second = engine.roll({ aim: 1, power: 0.3, spin: 0 })!;
    expect(second.frame).toBe(1);
    expect(second.ball).toBe(1);
    expect(second.count).toBe(1);
    expect(second.frameComplete).toBe(true);
    expect(second.newRack).toBe(true);
    expect(engine.frame).toBe(2);
    expect(engine.ball).toBe(0);
    expect(engine.standingPins).toHaveLength(10);
  });

  it('finishes an open game after twenty gutter balls', () => {
    const engine = new BowlingEngine({ random: () => 0.5 });
    engine.start();
    let result = null;
    let rolls = 0;
    while (engine.engineStatus === 'playing' && rolls < 40) {
      result = engine.roll({ aim: 1, power: 0.5, spin: 1 });
      rolls += 1;
      if (result === null) break;
    }
    expect(rolls).toBe(20);
    expect(result?.gameOver).toBe(true);
    expect(engine.engineStatus).toBe('finished');
    expect(engine.totalScore).toBe(0);
  });

  it('scores a perfect game through the tenth-frame bonus balls', () => {
    const engine = new BowlingEngine({ random: () => 0 });
    engine.start();
    const results = [];
    for (let roll = 0; roll < 12; roll += 1) {
      const result = engine.roll({ aim: 0.2, power: 1, spin: 0 });
      expect(result).not.toBeNull();
      results.push(result!);
    }
    expect(results.every((result) => result.count === 10)).toBe(true);
    expect(results.every((result) => result.isStrike)).toBe(true);
    expect(results[11]!.gameOver).toBe(true);
    expect(engine.engineStatus).toBe('finished');
    expect(engine.totalScore).toBe(300);
    expect(engine.summary.strikes).toBe(12);
    expect(engine.summary.spares).toBe(0);
  });

  it('is repeatable with the same seed', () => {
    const run = (): { count: number; ids: number[] }[] => {
      const engine = new BowlingEngine({ random: seededRandom(42) });
      engine.start();
      const output: { count: number; ids: number[] }[] = [];
      for (let roll = 0; roll < 6; roll += 1) {
        const result = engine.roll({ aim: 0.35, power: 0.8, spin: -0.3 })!;
        output.push({ count: result.count, ids: [...result.knocked] });
      }
      return output;
    };
    expect(run()).toEqual(run());
  });

  it('summarizes strikes and spares from the frame record', () => {
    const summary = summarizeFrames(
      framesFrom([[10], [7, 3], [10], [10], [2, 3], [6, 4], [0, 0], [10], [9, 1], [10, 10, 10]]),
    );
    expect(summary.strikes).toBe(7);
    expect(summary.spares).toBe(3);
    expect(summary.totalScore).toBe(
      scoreFrames(
        framesFrom([[10], [7, 3], [10], [10], [2, 3], [6, 4], [0, 0], [10], [9, 1], [10, 10, 10]]),
      ).total,
    );
  });
});
