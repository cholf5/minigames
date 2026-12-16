import { describe, expect, it } from 'vitest';
import {
  CurlingEngine,
  HACK,
  HOUSE,
  MAX_TOTAL_SCORE,
  RING_BUTTON,
  RING_EIGHT,
  RING_FOUR,
  RING_TWELVE,
  STONE_LIMIT,
  SWEEP_FUEL_MS,
  type CurlingEvent,
  type Stone,
  distanceToHouse,
  isNewBest,
  isOutOfPlay,
  predictThrow,
  recordScore,
  ringForDistance,
  sanitizeBest,
  scoreStones,
} from './engine';

function advanceUntilSettled(engine: CurlingEngine): CurlingEvent[] {
  const events: CurlingEvent[] = [];
  for (let step = 0; step < 900; step += 1) {
    events.push(...engine.advance(0.05));
    if (engine.status === 'aiming' || engine.status === 'finished') break;
  }
  return events;
}

function makeTarget(x: number, y: number): Stone {
  return { id: 99, x, y, vx: 0, vy: 0, spin: 0, out: false };
}

describe('ring scoring', () => {
  it('scores each ring at its boundary', () => {
    expect(ringForDistance(0)).toBe(4);
    expect(ringForDistance(RING_BUTTON)).toBe(4);
    expect(ringForDistance(RING_BUTTON + 0.01)).toBe(3);
    expect(ringForDistance(RING_FOUR)).toBe(3);
    expect(ringForDistance(RING_FOUR + 0.01)).toBe(2);
    expect(ringForDistance(RING_EIGHT)).toBe(2);
    expect(ringForDistance(RING_EIGHT + 0.01)).toBe(1);
    expect(ringForDistance(RING_TWELVE)).toBe(1);
    expect(ringForDistance(RING_TWELVE + 0.01)).toBe(0);
    expect(ringForDistance(Number.NaN)).toBe(0);
    expect(ringForDistance(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('sums only stones still on the sheet', () => {
    const stones: Stone[] = [
      makeTarget(HOUSE.x, HOUSE.y), // button: 4
      makeTarget(HOUSE.x + 70, HOUSE.y), // 4-foot: 3
      makeTarget(HOUSE.x + 120, HOUSE.y), // 8-foot: 2
      makeTarget(HOUSE.x + 180, HOUSE.y), // 12-foot: 1
      makeTarget(HOUSE.x + 400, HOUSE.y), // outside: 0
      { ...makeTarget(HOUSE.x, HOUSE.y), id: 5, out: true }, // would be 4 but left
    ];
    expect(scoreStones(stones)).toBe(10);
    expect(scoreStones([])).toBe(0);
  });

  it('counts the full sheet of eight stones as the maximum', () => {
    expect(MAX_TOTAL_SCORE).toBe(STONE_LIMIT * 4);
  });

  it('detects leaving the sheet only once fully over the edge', () => {
    expect(isOutOfPlay(0, 0)).toBe(false);
    expect(isOutOfPlay(900, 1700)).toBe(false);
    expect(isOutOfPlay(-1, 500)).toBe(true);
    expect(isOutOfPlay(901, 500)).toBe(true);
    expect(isOutOfPlay(500, -1)).toBe(true);
    expect(isOutOfPlay(500, 1701)).toBe(true);
  });
});

describe('best score helpers', () => {
  it('cleans stored values', () => {
    expect(sanitizeBest(12)).toBe(12);
    expect(sanitizeBest(12.9)).toBe(12);
    expect(sanitizeBest(-3)).toBe(0);
    expect(sanitizeBest('12')).toBe(0);
    expect(sanitizeBest(Number.NaN)).toBe(0);
    expect(sanitizeBest(MAX_TOTAL_SCORE + 8)).toBe(MAX_TOTAL_SCORE);
  });

  it('treats a higher total as a record and 0 as none', () => {
    expect(isNewBest(0, 9)).toBe(true);
    expect(isNewBest(9, 10)).toBe(true);
    expect(isNewBest(10, 10)).toBe(false);
    expect(isNewBest(10, 9)).toBe(false);
    expect(isNewBest(0, 0)).toBe(false);
    expect(recordScore(11, 14)).toEqual({ best: 14, newRecord: true });
    expect(recordScore(14, 14)).toEqual({ best: 14, newRecord: false });
    expect(recordScore(14, 9)).toEqual({ best: 14, newRecord: false });
    expect(recordScore(null, 6)).toEqual({ best: 6, newRecord: true });
  });
});

describe('throwing', () => {
  it('starts idle and rejects throws before the round begins', () => {
    const engine = new CurlingEngine();
    expect(engine.status).toBe('idle');
    expect(engine.throwStone({ aim: 0, power: 0.6, spin: 0 })).toBe(false);
    engine.start();
    expect(engine.status).toBe('aiming');
    expect(engine.remainingStones).toBe(STONE_LIMIT);
    expect(engine.throwStone({ aim: 0, power: 0.6, spin: 0 })).toBe(true);
    expect(engine.status).toBe('sliding');
    expect(engine.stonesThrown).toBe(1);
    expect(engine.stones).toHaveLength(1);
    expect(engine.throwStone({ aim: 0, power: 0.6, spin: 0 })).toBe(false);
  });

  it('clamps untrusted input', () => {
    const engine = new CurlingEngine();
    engine.start();
    engine.throwStone({ aim: Number.NaN, power: Number.POSITIVE_INFINITY, spin: 9 });
    const stone = engine.lastStone;
    expect(stone?.spin).toBe(1);
    expect(stone?.x).toBe(HACK.x);
    expect(stone?.y).toBe(HACK.y);
    expect(stone?.vx).toBe(0);
    expect(stone?.vy).toBeLessThan(0);
  });

  it('sends a mid-power stone to the button and a soft one nowhere near it', () => {
    const soft = predictThrow({ aim: 0, power: 0.4, spin: 0 });
    expect(soft.distance).toBeGreaterThan(300);
    expect(soft.out).toBe(false);

    const drawn = predictThrow({ aim: 0, power: 0.62, spin: 0 });
    expect(drawn.out).toBe(false);
    expect(drawn.distance).toBeLessThan(RING_BUTTON);
    expect(drawn.points.length).toBeGreaterThan(10);
    expect(drawn.points[0]).toEqual({ x: HACK.x, y: HACK.y });
  });

  it('curls to the right with positive spin and to the left with negative spin', () => {
    const right = predictThrow({ aim: 0, power: 0.62, spin: 1 });
    const left = predictThrow({ aim: 0, power: 0.62, spin: -1 });
    const straight = predictThrow({ aim: 0, power: 0.62, spin: 0 });
    expect(straight.rest.x).toBeCloseTo(HACK.x, 0);
    expect(right.rest.x).toBeGreaterThan(straight.rest.x + 80);
    expect(left.rest.x).toBeLessThan(straight.rest.x - 80);
  });

  it('aims within the sheet and can slide off the side at full power', () => {
    const angled = predictThrow({ aim: 1, power: 0.62, spin: 0 });
    expect(angled.rest.x).toBeGreaterThan(HOUSE.x + RING_TWELVE);
    expect(angled.rest.x).toBeLessThan(900);

    const wide = predictThrow({ aim: 1, power: 1, spin: 0 });
    expect(wide.out).toBe(true);
  });

  it('sends a full-power straight stone past the back line', () => {
    const preview = predictThrow({ aim: 0, power: 1, spin: 0 });
    expect(preview.out).toBe(true);
    expect(preview.distance).toBe(Number.POSITIVE_INFINITY);
  });

  it('predicts the same free-path landing as the simulation', () => {
    const preview = predictThrow({ aim: 0.25, power: 0.58, spin: 0.5 });
    const engine = new CurlingEngine();
    engine.start();
    engine.throwStone({ aim: 0.25, power: 0.58, spin: 0.5 });
    advanceUntilSettled(engine);
    expect(engine.lastStone?.x).toBeCloseTo(preview.rest.x, 5);
    expect(engine.lastStone?.y).toBeCloseTo(preview.rest.y, 5);
    expect(engine.total).toBe(ringForDistance(preview.distance));
  });
});

describe('sliding and settling', () => {
  it('slows to rest under friction and scores the resting stone', () => {
    const engine = new CurlingEngine();
    engine.start();
    engine.throwStone({ aim: 0, power: 0.62, spin: 0 });
    let sawRest: CurlingEvent | null = null;
    for (let step = 0; step < 400 && engine.status !== 'aiming'; step += 1) {
      for (const event of engine.advance(0.05)) {
        if (event.type === 'rest') sawRest = event;
      }
    }
    expect(engine.status).toBe('aiming');
    expect(engine.lastStone?.vx).toBe(0);
    expect(engine.lastStone?.vy).toBe(0);
    expect(sawRest).not.toBeNull();
    const rest = sawRest as Extract<CurlingEvent, { type: 'rest' }>;
    expect(rest.ring).toBe(4);
    expect(rest.points).toBe(4);
    expect(rest.total).toBe(4);
    expect(engine.total).toBe(4);
  });

  it('can come to rest, then be nudged by the next stone', () => {
    const engine = new CurlingEngine();
    engine.start();
    engine.stones.push(makeTarget(HOUSE.x, 900));
    engine.throwStone({ aim: 0, power: 0.5, spin: 0 });
    const events = advanceUntilSettled(engine);
    const collision = events.find((event) => event.type === 'collision');
    expect(collision).toBeDefined();
    expect(engine.status).toBe('aiming');
    const pushed = engine.stones.find((stone) => stone.id === 99);
    expect(pushed).toBeDefined();
    expect(pushed?.y).toBeLessThan(900 - 100);
    expect(engine.stones.every((stone) => stone.vx === 0 && stone.vy === 0)).toBe(true);
  });

  it('removes stones that leave the sheet and does not score them', () => {
    const engine = new CurlingEngine();
    engine.start();
    engine.throwStone({ aim: 0, power: 1, spin: 0 });
    const events = advanceUntilSettled(engine);
    const rest = events.find((event) => event.type === 'rest');
    expect(events.some((event) => event.type === 'out')).toBe(true);
    expect(engine.lastStone?.out).toBe(true);
    expect(engine.total).toBe(0);
    expect(rest && rest.type === 'rest' ? rest.out : null).toBe(true);
    expect(engine.status).toBe('aiming');
  });

  it('runs a complete eight-stone round and finishes', () => {
    const engine = new CurlingEngine();
    engine.start();
    const finishEvents: CurlingEvent[] = [];
    for (let stone = 0; stone < STONE_LIMIT; stone += 1) {
      expect(engine.status).toBe('aiming');
      const aim = ((stone % 3) - 1) * 0.4;
      expect(engine.throwStone({ aim, power: 0.5, spin: stone % 2 === 0 ? 0.4 : -0.4 })).toBe(true);
      const events = advanceUntilSettled(engine);
      finishEvents.push(...events.filter((event) => event.type === 'finish'));
      if (stone < STONE_LIMIT - 1) expect(engine.status).toBe('aiming');
    }
    expect(engine.stonesThrown).toBe(STONE_LIMIT);
    expect(engine.status).toBe('finished');
    expect(engine.remainingStones).toBe(0);
    expect(finishEvents).toHaveLength(1);
    const finish = finishEvents[0];
    expect(finish && finish.type === 'finish' ? finish.total : -1).toBe(engine.total);
    expect(engine.total).toBe(scoreStones(engine.stones));
    expect(engine.throwStone({ aim: 0, power: 0.6, spin: 0 })).toBe(false);
  });
});

describe('sweeping', () => {
  it('extends the slide and sharpens the line', () => {
    const plain = new CurlingEngine();
    plain.start();
    plain.throwStone({ aim: 0, power: 0.4, spin: 1 });
    advanceUntilSettled(plain);

    const swept = new CurlingEngine();
    swept.start();
    swept.throwStone({ aim: 0, power: 0.4, spin: 1 });
    let guard = 0;
    while (swept.status === 'sliding' || swept.status === 'sweeping') {
      swept.setSweeping(true);
      swept.advance(0.05);
      guard += 1;
      if (guard > 900) break;
    }

    expect(swept.sweepFuelMs).toBe(0);
    expect(swept.status).toBe('aiming');
    const plainStone = plain.lastStone;
    const sweptStone = swept.lastStone;
    expect(plainStone).toBeDefined();
    expect(sweptStone).toBeDefined();
    expect((sweptStone?.y ?? 0) < (plainStone?.y ?? 0) - 250).toBe(true);
    expect(Math.abs((sweptStone?.x ?? 0) - HACK.x)).toBeLessThan(
      Math.abs((plainStone?.x ?? 0) - HACK.x) - 20,
    );
  });

  it('only sweeps while the stone is moving and drains the fuel', () => {
    const engine = new CurlingEngine();
    engine.start();
    engine.setSweeping(true);
    expect(engine.sweeping).toBe(false);

    engine.throwStone({ aim: 0, power: 0.5, spin: 0 });
    engine.setSweeping(true);
    expect(engine.status).toBe('sweeping');
    expect(engine.sweeping).toBe(true);

    for (let step = 0; step < 200 && engine.sweeping; step += 1) engine.advance(0.05);
    expect(engine.sweepFuelMs).toBe(0);
    expect(engine.sweeping).toBe(false);
    expect(engine.status).toBe('sliding');

    engine.setSweeping(false);
    expect(engine.status).toBe('sliding');
  });

  it('cannot sweep after the stone settles or before a throw', () => {
    const engine = new CurlingEngine();
    engine.start();
    engine.throwStone({ aim: 0, power: 0.55, spin: 0 });
    advanceUntilSettled(engine);
    expect(engine.status).toBe('aiming');
    engine.setSweeping(true);
    expect(engine.sweeping).toBe(false);
    expect(engine.sweepFuelMs).toBe(SWEEP_FUEL_MS);
  });
});

describe('pause', () => {
  it('freezes the slide and resumes where it stopped', () => {
    const engine = new CurlingEngine();
    engine.start();
    engine.throwStone({ aim: 0, power: 0.62, spin: 0 });
    engine.advance(0.4);
    const x = engine.lastStone?.x ?? 0;
    const y = engine.lastStone?.y ?? 0;
    const vx = engine.lastStone?.vx ?? 0;
    const vy = engine.lastStone?.vy ?? 0;

    engine.pause();
    expect(engine.status).toBe('paused');
    expect(engine.advance(1)).toEqual([]);
    expect(engine.lastStone?.x).toBe(x);
    expect(engine.lastStone?.y).toBe(y);
    expect(engine.lastStone?.vx).toBe(vx);
    expect(engine.lastStone?.vy).toBe(vy);

    engine.resume();
    expect(engine.status).toBe('sliding');
    engine.advance(0.1);
    expect(engine.lastStone?.y).not.toBe(y);
    expect(engine.lastStone?.vy).not.toBe(vy);
  });

  it('can pause while aiming and ignores pause for idle or finished rounds', () => {
    const engine = new CurlingEngine();
    engine.pause();
    expect(engine.status).toBe('idle');
    engine.start();
    engine.pause();
    expect(engine.status).toBe('paused');
    engine.resume();
    expect(engine.status).toBe('aiming');

    const finished = new CurlingEngine();
    finished.start();
    for (let stone = 0; stone < STONE_LIMIT; stone += 1) {
      finished.throwStone({ aim: 0.2, power: 0.3, spin: 0 });
      advanceUntilSettled(finished);
    }
    expect(finished.status).toBe('finished');
    finished.pause();
    expect(finished.status).toBe('finished');
  });
});

describe('geometry helpers', () => {
  it('measures from the house centre', () => {
    expect(distanceToHouse(HOUSE.x, HOUSE.y)).toBe(0);
    expect(distanceToHouse(HOUSE.x + 3, HOUSE.y + 4)).toBeCloseTo(5, 6);
  });
});
