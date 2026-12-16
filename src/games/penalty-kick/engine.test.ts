import { describe, expect, it } from 'vitest';
import {
  DIFFICULTY_CONFIG,
  PenaltyKickEngine,
  REGULATION_ROUNDS,
  RESULT_HOLD_MS,
  SHOT_FLIGHT_MS,
  cellDistance,
  computeAimPoint,
  countGoals,
  createSeededRandom,
  isCorner,
  isShootoutDecided,
  isTopCorner,
  normalizeCell,
  pickWeightedCell,
  powerWideChance,
  saveChanceForDive,
  saveChanceForShot,
  type Difficulty,
  type KickOutcome,
  type ShootoutEvent,
} from './engine';

/** Random source that always returns the same value. */
function constant(value: number): () => number {
  return () => value;
}

/** Random source that walks a fixed queue and then keeps returning `fallback`. */
function scripted(values: readonly number[], fallback = 0.5): () => number {
  let index = 0;
  return () => {
    const value = values[index];
    index += 1;
    return value ?? fallback;
  };
}

const CENTER = { row: 1, col: 1 } as const;
const BOTTOM_RIGHT = { row: 2, col: 2 } as const;

/** Sends every event of the given type to the caller, in order. */
function eventsOfType<T extends ShootoutEvent['type']>(
  events: readonly ShootoutEvent[],
  type: T,
): Extract<ShootoutEvent, { type: T }>[] {
  return events.filter(
    (event): event is Extract<ShootoutEvent, { type: T }> => event.type === type,
  );
}

/** Advances a started engine until it finishes, answering every prompt idly. */
function autoPlay(engine: PenaltyKickEngine): number {
  let steps = 0;
  while (engine.phase !== 'finished' && steps < 400) {
    steps += 1;
    switch (engine.phase) {
      case 'aiming':
        expect(engine.shoot(CENTER, 0.65)).toBe(true);
        break;
      case 'defending':
        expect(engine.dive(CENTER)).toBe(true);
        break;
      case 'shooting':
      case 'saving':
        engine.update(SHOT_FLIGHT_MS + 1);
        break;
      case 'result':
        engine.update(RESULT_HOLD_MS + 1);
        break;
      default:
        throw new Error(`Unexpected phase ${engine.phase}`);
    }
  }
  return steps;
}

function drainAll(engine: PenaltyKickEngine): ShootoutEvent[] {
  return engine.drainEvents();
}

describe('goal cells and geometry', () => {
  it('normalizes out-of-range and malformed cells', () => {
    expect(normalizeCell({ row: -3, col: 9 })).toEqual({ row: 0, col: 2 });
    expect(normalizeCell({ row: 1.4, col: 1.6 })).toEqual({ row: 1, col: 2 });
    expect(normalizeCell(null)).toEqual({ row: 1, col: 1 });
    expect(normalizeCell({ row: Number.NaN, col: 0 })).toEqual({ row: 1, col: 0 });
  });

  it('measures Chebyshev distance and identifies corners', () => {
    expect(cellDistance({ row: 0, col: 0 }, { row: 2, col: 2 })).toBe(2);
    expect(cellDistance({ row: 0, col: 0 }, { row: 0, col: 1 })).toBe(1);
    expect(cellDistance(CENTER, CENTER)).toBe(0);
    expect(isCorner({ row: 0, col: 2 })).toBe(true);
    expect(isCorner({ row: 1, col: 0 })).toBe(false);
    expect(isTopCorner({ row: 0, col: 2 })).toBe(true);
    expect(isTopCorner({ row: 2, col: 2 })).toBe(false);
  });

  it('keeps regular aim points inside the goal and wide ones outside', () => {
    const inside = computeAimPoint({ row: 0, col: 0 }, false, 0, 0);
    expect(inside.x).toBeGreaterThan(0);
    expect(inside.x).toBeLessThan(1);
    expect(inside.y).toBeGreaterThan(0);
    expect(inside.y).toBeLessThan(1);

    const wideLeft = computeAimPoint({ row: 1, col: 0 }, true, 0, 0.5);
    expect(wideLeft.x).toBeLessThan(0);
    const wideRight = computeAimPoint({ row: 1, col: 2 }, true, 0.5, 0.5);
    expect(wideRight.x).toBeGreaterThan(1);
    const over = computeAimPoint({ row: 1, col: 1 }, true, 0.95, 0.5);
    expect(over.y).toBeLessThan(0);
  });

  it('picks weighted cells deterministically and falls back to the centre', () => {
    const onlyTopLeft = [
      [1, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    expect(pickWeightedCell(onlyTopLeft, 0.01)).toEqual({ row: 0, col: 0 });
    expect(pickWeightedCell(onlyTopLeft, 0.99)).toEqual({ row: 0, col: 0 });
    const empty = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    expect(pickWeightedCell(empty, 0.5)).toEqual({ row: 1, col: 1 });
  });
});

describe('shot probabilities', () => {
  it('makes saves likelier when the keeper dives on the shot', () => {
    const normal = DIFFICULTY_CONFIG.normal;
    const exact = saveChanceForShot(normal, BOTTOM_RIGHT, BOTTOM_RIGHT, 0.65);
    const adjacent = saveChanceForShot(normal, BOTTOM_RIGHT, CENTER, 0.65);
    const far = saveChanceForShot(normal, BOTTOM_RIGHT, { row: 0, col: 0 }, 0.65);
    expect(exact).toBeGreaterThan(adjacent);
    expect(adjacent).toBeGreaterThan(far);
  });

  it('raises save chances for weak shots and lowers them for corner finishes', () => {
    const normal = DIFFICULTY_CONFIG.normal;
    const slow = saveChanceForShot(normal, CENTER, CENTER, 0.3);
    const fast = saveChanceForShot(normal, CENTER, CENTER, 0.95);
    expect(slow).toBeGreaterThan(fast);

    const centre = saveChanceForShot(normal, CENTER, CENTER, 0.65);
    const topCorner = saveChanceForShot(normal, { row: 0, col: 0 }, { row: 0, col: 0 }, 0.65);
    expect(topCorner).toBeLessThan(centre);
  });

  it('scales keeper quality with difficulty', () => {
    for (const keeperCell of [CENTER, BOTTOM_RIGHT, { row: 0, col: 2 }]) {
      const easy = saveChanceForShot(DIFFICULTY_CONFIG.easy, CENTER, keeperCell, 0.65);
      const normal = saveChanceForShot(DIFFICULTY_CONFIG.normal, CENTER, keeperCell, 0.65);
      const hard = saveChanceForShot(DIFFICULTY_CONFIG.hard, CENTER, keeperCell, 0.65);
      expect(easy).toBeLessThan(normal);
      expect(normal).toBeLessThan(hard);
    }
  });

  it('only allows a save from an exact or adjacent dive', () => {
    const normal = DIFFICULTY_CONFIG.normal;
    const exact = saveChanceForDive(normal, CENTER, CENTER, 0.7);
    const adjacent = saveChanceForDive(normal, { row: 1, col: 0 }, CENTER, 0.7);
    const far = saveChanceForDive(normal, { row: 0, col: 0 }, { row: 2, col: 2 }, 0.7);
    expect(exact).toBeGreaterThan(adjacent);
    expect(far).toBe(0);
  });

  it('makes hard AI penalties harder to keep out', () => {
    const easy = saveChanceForDive(DIFFICULTY_CONFIG.easy, CENTER, CENTER, 0.8);
    const hard = saveChanceForDive(DIFFICULTY_CONFIG.hard, CENTER, CENTER, 0.8);
    expect(easy).toBeGreaterThan(hard);
    const slow = saveChanceForDive(DIFFICULTY_CONFIG.hard, CENTER, CENTER, 0.55);
    const fast = saveChanceForDive(DIFFICULTY_CONFIG.hard, CENTER, CENTER, 0.95);
    expect(slow).toBeGreaterThan(fast);
  });

  it('only adds wide risk to power shots', () => {
    expect(powerWideChance(0.35)).toBe(0);
    expect(powerWideChance(0.65)).toBe(0);
    expect(powerWideChance(0.88)).toBe(0);
    expect(powerWideChance(0.95)).toBeGreaterThan(0);
    expect(powerWideChance(1)).toBeGreaterThan(powerWideChance(0.95));
  });

  it('counts goals only for the goal outcome', () => {
    const outcomes: KickOutcome[] = ['goal', 'saved', 'wide', 'goal'];
    expect(countGoals(outcomes)).toBe(2);
  });
});

describe('possible difficulty configurations', () => {
  it('orders the three presets by keeper strength and AI accuracy', () => {
    const { easy, normal, hard } = DIFFICULTY_CONFIG;
    expect(easy.keeperReadChance).toBeLessThan(normal.keeperReadChance);
    expect(normal.keeperReadChance).toBeLessThan(hard.keeperReadChance);
    expect(easy.aiMissChance).toBeGreaterThan(normal.aiMissChance);
    expect(normal.aiMissChance).toBeGreaterThan(hard.aiMissChance);
    for (const config of [easy, normal, hard]) {
      const weights = config.aiWeights.flat();
      expect(weights).toHaveLength(9);
      expect(weights.every((weight) => weight >= 0)).toBe(true);
      expect(weights.some((weight) => weight > 0)).toBe(true);
      expect(config.aiPowerMin).toBeLessThanOrEqual(config.aiPowerMax);
    }
  });

  it('maps each difficulty id to its configuration', () => {
    const ids: Difficulty[] = ['easy', 'normal', 'hard'];
    for (const id of ids) expect(DIFFICULTY_CONFIG[id].id).toBe(id);
  });
});

describe('shootout decision logic', () => {
  const goal: KickOutcome = 'goal';
  const miss: KickOutcome = 'wide';
  const goals = (count: number): KickOutcome[] => Array.from({ length: count }, () => goal);

  it('does not end an empty or level shootout', () => {
    expect(isShootoutDecided([], [], false)).toBe(false);
    expect(isShootoutDecided(goals(5), goals(5), false)).toBe(false);
    expect(isShootoutDecided(goals(2), goals(2), false)).toBe(false);
  });

  it('ends regulation once a lead is out of reach', () => {
    // Player 4 goals after 4 kicks, AI 0 after 3 kicks: AI has 2 left.
    expect(isShootoutDecided(goals(4), [miss, miss, miss], false)).toBe(true);
    // Player 1 goal after 4 kicks, AI 3 after 4 kicks: player can only reach 2.
    expect(isShootoutDecided([goal, miss, miss, miss], [goal, goal, goal, miss], false)).toBe(true);
    // Same score with kicks remaining is not decided.
    expect(isShootoutDecided(goals(2), goals(2), false)).toBe(false);
    // Player leads 3-1 before the AI's fourth kick: AI can still equalise.
    expect(isShootoutDecided([goal, miss, goal, goal], [goal, miss, miss], false)).toBe(false);
  });

  it('requires a completed sudden-death round and a score difference', () => {
    expect(isShootoutDecided(goals(5), goals(5), true)).toBe(false);
    expect(isShootoutDecided(goals(6), goals(5), true)).toBe(false);
    expect(isShootoutDecided(goals(6), goals(6), true)).toBe(false);
    expect(isShootoutDecided([...goals(6), goal], [...goals(6), miss], true)).toBe(true);
    expect(isShootoutDecided([...goals(6), miss], [...goals(6), goal], true)).toBe(true);
  });
});

describe('PenaltyKickEngine', () => {
  it('starts in the aiming phase with a clean scoreline', () => {
    const engine = new PenaltyKickEngine({ random: constant(0.5) });
    engine.start('normal');
    expect(engine.phase).toBe('aiming');
    expect(engine.stage).toBe('shoot');
    expect(engine.round).toBe(1);
    expect(engine.playerScore).toBe(0);
    expect(engine.aiScore).toBe(0);
    expect(engine.playerKicks).toHaveLength(0);
    expect(engine.suddenDeath).toBe(false);

    const stageEvents = eventsOfType(drainAll(engine), 'stage');
    expect(stageEvents).toHaveLength(1);
    expect(stageEvents[0]).toMatchObject({ stage: 'shoot', round: 1, suddenDeath: false });
  });

  it('resolves a clean penalty as a goal', () => {
    const engine = new PenaltyKickEngine({ random: constant(0.99) });
    engine.start('normal');
    expect(engine.shoot(CENTER, 0.65)).toBe(true);
    expect(engine.phase).toBe('shooting');
    const shot = engine.shot;
    expect(shot?.shooter).toBe('player');
    expect(shot?.keeper).toEqual(BOTTOM_RIGHT);
    expect(shot?.outcome).toBe('goal');

    engine.drainEvents();
    engine.update(SHOT_FLIGHT_MS + 1);
    expect(engine.phase).toBe('result');
    expect(engine.playerScore).toBe(1);
    const resolved = eventsOfType(drainAll(engine), 'resolve');
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({
      shooter: 'player',
      outcome: 'goal',
      playerScore: 1,
      aiScore: 0,
    });
  });

  it('saves a penalty when the keeper reads the shot', () => {
    const engine = new PenaltyKickEngine({ random: constant(0) });
    engine.start('normal');
    engine.shoot(BOTTOM_RIGHT, 0.65);
    expect(engine.shot?.keeper).toEqual(BOTTOM_RIGHT);
    expect(engine.shot?.outcome).toBe('saved');

    engine.update(SHOT_FLIGHT_MS + 1);
    expect(engine.playerScore).toBe(0);
    expect(engine.playerKicks).toEqual(['saved']);
  });

  it('sends a full-power shot wide without a save roll', () => {
    const engine = new PenaltyKickEngine({ random: constant(0) });
    engine.start('normal');
    engine.shoot(CENTER, 0.95);
    expect(engine.shot?.outcome).toBe('wide');
    expect(engine.shot?.aim.x).toBeLessThan(0);

    engine.update(SHOT_FLIGHT_MS + 1);
    expect(engine.playerKicks).toEqual(['wide']);
    expect(engine.playerScore).toBe(0);
  });

  it('gives the hard keeper a better read chance than the easy keeper', () => {
    const easy = new PenaltyKickEngine({ random: constant(0.2), difficulty: 'easy' });
    easy.start();
    easy.shoot(CENTER, 0.65);
    expect(easy.shot?.keeper).not.toEqual(CENTER);

    const hard = new PenaltyKickEngine({ random: constant(0.2), difficulty: 'hard' });
    hard.start();
    hard.shoot(CENTER, 0.65);
    expect(hard.shot?.keeper).toEqual(CENTER);
  });

  it('clamps malformed shot input instead of throwing', () => {
    const engine = new PenaltyKickEngine({ random: constant(0.99) });
    engine.start();
    expect(engine.shoot({ row: 99, col: -4 }, Number.NaN)).toBe(true);
    expect(engine.shot?.target).toEqual({ row: 2, col: 0 });
    expect(engine.shot?.power).toBeGreaterThan(0);
  });

  it('rejects kicks outside their phase and ignores repeat input', () => {
    const engine = new PenaltyKickEngine({ random: constant(0.99) });
    expect(engine.shoot(CENTER, 0.65)).toBe(false);
    expect(engine.dive(CENTER)).toBe(false);

    engine.start();
    expect(engine.dive(CENTER)).toBe(false);
    expect(engine.shoot(CENTER, 0.65)).toBe(true);
    expect(engine.shoot(CENTER, 0.65)).toBe(false);

    engine.update(SHOT_FLIGHT_MS + 1);
    engine.update(RESULT_HOLD_MS + 1);
    expect(engine.phase).toBe('defending');
    expect(engine.shoot(CENTER, 0.65)).toBe(false);
    expect(engine.dive(CENTER)).toBe(true);
    expect(engine.dive(CENTER)).toBe(false);
  });

  it('switches to defence after the player kick and to round two after the AI kick', () => {
    const engine = new PenaltyKickEngine({ random: constant(0.99) });
    engine.start('easy');
    engine.drainEvents();

    engine.shoot(CENTER, 0.65);
    engine.update(SHOT_FLIGHT_MS + 1);
    engine.update(RESULT_HOLD_MS + 1);
    expect(engine.phase).toBe('defending');
    expect(engine.stage).toBe('defend');
    expect(engine.round).toBe(1);
    expect(engine.roundLabel).toBe('第 1 / 5 轮');

    engine.dive(CENTER);
    expect(engine.phase).toBe('saving');
    expect(engine.shot?.shooter).toBe('ai');
    engine.update(SHOT_FLIGHT_MS + 1);
    engine.update(RESULT_HOLD_MS + 1);

    const events = drainAll(engine);
    expect(eventsOfType(events, 'stage').map((event) => event.stage)).toEqual(['defend', 'shoot']);
    expect(engine.phase).toBe('aiming');
    expect(engine.round).toBe(2);
    expect(engine.aiKicks).toHaveLength(1);
  });

  it('keeps the AI kick outcomes and save counter consistent', () => {
    const engine = new PenaltyKickEngine({ random: constant(0), difficulty: 'easy' });
    engine.start();
    engine.shoot(CENTER, 0.65);
    engine.update(SHOT_FLIGHT_MS + 1);
    engine.update(RESULT_HOLD_MS + 1);
    engine.dive(CENTER);
    engine.update(SHOT_FLIGHT_MS + 1);
    engine.update(RESULT_HOLD_MS + 1);

    expect(engine.aiKicks).toHaveLength(1);
    expect(engine.faced).toBe(1);
    const saves = engine.aiKicks.filter((outcome) => outcome === 'saved').length;
    expect(engine.saves).toBe(saves);
  });

  it('finishes early once the AI can no longer catch up', () => {
    // Each round: player scores a clean goal, then the AI drags its kick wide.
    const roundPattern = [0.99, 0.5, 0.5, 0.99, 0.99, 0.99, 0.5, 0.0, 0.5, 0.5, 0.5];
    const queue: number[] = [];
    for (let round = 0; round < 6; round += 1) queue.push(...roundPattern);
    const engine = new PenaltyKickEngine({ random: scripted(queue) });
    engine.start('normal');
    autoPlay(engine);

    expect(engine.phase).toBe('finished');
    // 3-0 after the AI's third kick already puts the result beyond reach.
    expect(engine.playerKicks).toHaveLength(3);
    expect(engine.aiKicks).toHaveLength(3);
    expect(engine.playerScore).toBe(3);
    expect(engine.aiScore).toBe(0);
    expect(engine.suddenDeath).toBe(false);
    expect(engine.summary).toMatchObject({
      result: 'win',
      playerScore: 3,
      aiScore: 0,
      shots: 3,
      faced: 3,
      suddenDeath: false,
      rounds: 3,
    });
  });

  it('goes to sudden death after a tied five rounds and ends on the first split', () => {
    // Player scores, AI also scores, five times.
    const tiedRound = [0.99, 0.5, 0.5, 0.99, 0.99, 0.99, 0.5, 0.99, 0.5, 0.5, 0.5, 0.99];
    // Sudden death: player scores, AI drags it wide.
    const suddenDeathRound = [0.99, 0.5, 0.5, 0.99, 0.99, 0.99, 0.5, 0.0, 0.5, 0.5, 0.5];
    const queue: number[] = [];
    for (let round = 0; round < 5; round += 1) queue.push(...tiedRound);
    queue.push(...suddenDeathRound);
    const engine = new PenaltyKickEngine({ random: scripted(queue) });
    engine.start('normal');

    let sawSuddenDeath = false;
    let suddenDeathRoundSeen = 0;
    let steps = 0;
    while (engine.phase !== 'finished' && steps < 400) {
      steps += 1;
      for (const event of engine.drainEvents()) {
        if (event.type === 'suddenDeath') sawSuddenDeath = true;
        if (event.type === 'stage' && event.suddenDeath) suddenDeathRoundSeen = event.round;
      }
      switch (engine.phase) {
        case 'aiming':
          engine.shoot(CENTER, 0.65);
          break;
        case 'defending':
          engine.dive(CENTER);
          break;
        case 'shooting':
        case 'saving':
          engine.update(SHOT_FLIGHT_MS + 1);
          break;
        case 'result':
          engine.update(RESULT_HOLD_MS + 1);
          break;
        default:
          break;
      }
    }

    expect(sawSuddenDeath).toBe(true);
    expect(suddenDeathRoundSeen).toBe(REGULATION_ROUNDS + 1);
    expect(engine.phase).toBe('finished');
    expect(engine.suddenDeath).toBe(true);
    expect(engine.round).toBe(REGULATION_ROUNDS + 1);
    expect(engine.playerScore).toBe(6);
    expect(engine.aiScore).toBe(5);
    expect(engine.summary).toMatchObject({
      result: 'win',
      playerScore: 6,
      aiScore: 5,
      suddenDeath: true,
    });
    expect(engine.roundLabel).toBe('突然死亡第 1 轮');
  });

  it('reports a loss when the AI wins', () => {
    // Player misses everything, AI scores every kick: AI clinches after its fourth.
    const roundPattern = [0.99, 0.5, 0.5, 0.99, 0.99, 0.0, 0.5, 0.99, 0.5, 0.5, 0.5, 0.99];
    const queue: number[] = [];
    for (let round = 0; round < 6; round += 1) queue.push(...roundPattern);
    const engine = new PenaltyKickEngine({ random: scripted(queue) });
    engine.start('normal');
    autoPlay(engine);

    expect(engine.phase).toBe('finished');
    expect(engine.playerScore).toBe(0);
    expect(engine.aiScore).toBeGreaterThanOrEqual(3);
    expect(engine.summary?.result).toBe('lose');
  });

  it('finishes deterministically for every seed and keeps counters consistent', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const engine = new PenaltyKickEngine({ random: createSeededRandom(seed) });
      engine.start('normal');
      autoPlay(engine);

      expect(engine.phase).toBe('finished');
      const summary = engine.summary;
      expect(summary).not.toBeNull();
      if (!summary) continue;
      expect(summary.shots).toBe(engine.playerKicks.length);
      expect(summary.faced).toBe(engine.aiKicks.length);
      expect(summary.playerScore).toBe(countGoals(engine.playerKicks));
      expect(summary.aiScore).toBe(countGoals(engine.aiKicks));
      expect(summary.saves).toBe(engine.aiKicks.filter((outcome) => outcome === 'saved').length);
      expect(summary.rounds).toBe(Math.max(engine.playerKicks.length, engine.aiKicks.length));
      expect(summary.result).toBe(summary.playerScore > summary.aiScore ? 'win' : 'lose');
      expect(engine.playerKicks.length).toBeGreaterThanOrEqual(3);
      expect(engine.playerKicks.length).toBeLessThanOrEqual(20);

      const events = drainAll(engine);
      expect(eventsOfType(events, 'finish')).toHaveLength(1);

      // Extra updates after the final whistle do nothing.
      engine.update(RESULT_HOLD_MS);
      expect(engine.phase).toBe('finished');
      expect(engine.summary).toEqual(summary);
    }
  });

  it('replays the same shootout from the same seed', () => {
    function play(seed: number): KickOutcome[][] {
      const engine = new PenaltyKickEngine({ random: createSeededRandom(seed) });
      engine.start('hard');
      autoPlay(engine);
      return [[...engine.playerKicks], [...engine.aiKicks]];
    }
    expect(play(12345)).toEqual(play(12345));
    expect(play(12345)).not.toEqual(play(54321));
  });

  it('resets to idle and starts over cleanly', () => {
    const engine = new PenaltyKickEngine({ random: constant(0.99) });
    engine.start('easy');
    engine.shoot(CENTER, 0.65);
    engine.update(SHOT_FLIGHT_MS + 1);
    engine.update(RESULT_HOLD_MS + 1);
    expect(engine.phase).toBe('defending');

    engine.reset();
    expect(engine.phase).toBe('idle');
    expect(engine.playerScore).toBe(0);
    expect(engine.aiScore).toBe(0);
    expect(engine.playerKicks).toHaveLength(0);
    expect(engine.aiKicks).toHaveLength(0);
    expect(engine.difficulty).toBe('easy');

    engine.start('hard');
    expect(engine.phase).toBe('aiming');
    expect(engine.difficulty).toBe('hard');
    expect(engine.round).toBe(1);
    expect(engine.suddenDeath).toBe(false);
  });

  it('changes difficulty without losing the running shootout state', () => {
    const engine = new PenaltyKickEngine({ random: constant(0.99) });
    engine.start('normal');
    engine.setDifficulty('hard');
    expect(engine.difficulty).toBe('hard');
    expect(engine.phase).toBe('aiming');
  });
});
