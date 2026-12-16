/**
 * Pure rules for Bowling (保龄球).
 *
 * The pin deck is described in pin-spacing units: the head pin (1) sits at `(0, 0)`
 * and every following row is `√3 / 2` deeper, so all ten pins are one unit apart.
 * The ball enters the deck at `impactX` (also in pin-spacing units, positive = right)
 * and a simplified collision cascade decides which pins fall. The model is deliberately
 * compact — direct contact plus pin-to-pin energy transfer — but keeps the real bowling
 * ideas: the pocket, weak hits, deadwood and the 7/10 split.
 *
 * Scoring is the standard ten-frame game with strike and spare bonuses. Everything here
 * is DOM-free and deterministic when a seeded `random` source is injected.
 */

export const TOTAL_FRAMES = 10;
export const PIN_COUNT = 10;
export const MAX_SCORE = 300;

/** Half width of the lane in pin-spacing units (a lane is 41.5 in, pins 12 in apart). */
export const LANE_HALF_WIDTH = 1.78;

/** Aim range mapped to the head-pin line. */
export const AIM_TO_IMPACT = 1.72;
/** Lateral shift of the impact point caused by full spin. */
export const SPIN_TO_IMPACT = 0.5;

/** Largest delta a `roll` accepts is not relevant — the engine is instantaneous. */

export interface PinLayout {
  id: number;
  /** Lateral position in pin-spacing units. */
  x: number;
  /** Depth into the pin deck; 0 = head pin, 2.598 = back row. */
  y: number;
  /** 0 = head pin row … 3 = back row. */
  row: number;
}

const ROW_GAP = Math.sqrt(3) / 2;

export const PINS: readonly PinLayout[] = [
  { id: 1, x: 0, y: 0, row: 0 },
  { id: 2, x: -0.5, y: ROW_GAP, row: 1 },
  { id: 3, x: 0.5, y: ROW_GAP, row: 1 },
  { id: 4, x: -1, y: ROW_GAP * 2, row: 2 },
  { id: 5, x: 0, y: ROW_GAP * 2, row: 2 },
  { id: 6, x: 1, y: ROW_GAP * 2, row: 2 },
  { id: 7, x: -1.5, y: ROW_GAP * 3, row: 3 },
  { id: 8, x: -0.5, y: ROW_GAP * 3, row: 3 },
  { id: 9, x: 0.5, y: ROW_GAP * 3, row: 3 },
  { id: 10, x: 1.5, y: ROW_GAP * 3, row: 3 },
];

export const ALL_PIN_IDS: readonly number[] = PINS.map((pin) => pin.id);

export type EngineStatus = 'idle' | 'playing' | 'finished';

export interface ThrowParams {
  /** -1 .. 1, negative = left. */
  aim: number;
  /** 0 .. 1. */
  power: number;
  /** -1 .. 1 hook/spin; positive bends the ball to the right. */
  spin: number;
}

export interface PinFall {
  id: number;
  /** Milliseconds after the ball reaches the head pin. */
  delayMs: number;
  /** -1 = falls left, 1 = falls right. */
  direction: number;
  /** 0 .. 1 impact energy used by the renderer for the fall animation. */
  strength: number;
}

export interface ThrowResolution {
  aim: number;
  power: number;
  spin: number;
  impactX: number;
  gutter: boolean;
  falls: PinFall[];
}

export interface RollResult extends ThrowResolution {
  /** Pin ids in the order they fell. */
  knocked: readonly number[];
  count: number;
  pinsBefore: number;
  /** Pin ids still standing right after the ball, before any rack reset. */
  standingAfter: readonly number[];
  /** Pin ids standing for the next ball (all ten after a rack reset). */
  standingNext: readonly number[];
  /** 1-based frame of this roll. */
  frame: number;
  /** 0-based ball index inside the frame. */
  ball: number;
  frameRolls: readonly number[];
  isStrike: boolean;
  isSpare: boolean;
  frameComplete: boolean;
  gameOver: boolean;
  newRack: boolean;
  frameAfter: number;
  ballAfter: number;
  totalScore: number;
  cumulative: readonly (number | null)[];
}

export interface BowlingOptions {
  random?: () => number;
}

export interface GameSummary {
  totalScore: number;
  strikes: number;
  spares: number;
  frames: readonly (readonly number[])[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Maps a throw onto the lateral impact point on the head-pin line. */
export function impactForThrow(params: ThrowParams): number {
  const aim = clamp(safeNumber(params.aim), -1, 1);
  const spin = clamp(safeNumber(params.spin), -1, 1);
  return aim * AIM_TO_IMPACT + spin * SPIN_TO_IMPACT;
}

/**
 * Simplified pin action. The ball knocks the first standing pins its line touches,
 * then those pins transfer energy to neighbours with a probability that falls off with
 * distance and with every hop. A seeded `random` source makes the whole thing repeatable.
 */
export function resolveThrow(
  params: ThrowParams,
  standingIds: readonly number[],
  random: () => number,
): ThrowResolution {
  const aim = clamp(safeNumber(params.aim), -1, 1);
  const power = clamp(safeNumber(params.power), 0, 1);
  const spin = clamp(safeNumber(params.spin), -1, 1);
  const impactX = aim * AIM_TO_IMPACT + spin * SPIN_TO_IMPACT;

  if (Math.abs(impactX) > LANE_HALF_WIDTH) {
    return { aim, power, spin, impactX, gutter: true, falls: [] };
  }

  const standing = PINS.filter((pin) => standingIds.includes(pin.id));
  if (standing.length === 0) {
    return { aim, power, spin, impactX, gutter: false, falls: [] };
  }

  // A stronger ball covers a wider patch of the pin deck.
  const contactRadius = 0.56 + 0.24 * power;
  // The hook keeps bending slightly through the deck.
  const entrySlope = spin * 0.05;
  const pocket = Math.abs(impactX) >= 0.14 && Math.abs(impactX) <= 0.56;

  const contacts = standing
    .map((pin) => ({
      pin,
      distance: Math.abs(pin.x - (impactX + entrySlope * pin.y)),
    }))
    .filter((candidate) => candidate.distance <= contactRadius)
    .sort((a, b) => a.pin.y - b.pin.y || a.distance - b.distance);

  const maxDirect = power >= 0.8 ? 3 : power >= 0.45 ? 2 : 1;
  const direct = contacts.slice(0, maxDirect);

  const falls: PinFall[] = [];
  const fallen = new Set<number>();
  interface FallNode {
    pin: PinLayout;
    energy: number;
    time: number;
    depth: number;
  }
  const queue: FallNode[] = [];
  const baseEnergy = clamp(0.34 + 0.66 * power + (pocket ? 0.07 : 0), 0.2, 1.05);

  direct.forEach((candidate, index) => {
    const proximity = 1 - candidate.distance / contactRadius;
    const energy = clamp(baseEnergy * (0.6 + 0.4 * proximity), 0.18, 1);
    const delay = 18 + index * 34 + random() * 28;
    const direction = candidate.pin.x >= impactX ? 1 : -1;
    falls.push({ id: candidate.pin.id, delayMs: delay, direction, strength: energy });
    fallen.add(candidate.pin.id);
    queue.push({ pin: candidate.pin, energy, time: delay, depth: 0 });
  });

  const candidatesByDepth = [...PINS].sort((a, b) => a.y - b.y);
  let guard = 0;
  while (queue.length > 0 && guard < 160) {
    guard += 1;
    const node = queue.shift()!;
    if (node.energy < 0.18 || node.depth >= 5) continue;

    for (const target of candidatesByDepth) {
      if (fallen.has(target.id)) continue;
      if (!standingIds.includes(target.id)) continue;
      const dx = target.x - node.pin.x;
      const dy = target.y - node.pin.y;
      const distance = Math.hypot(dx, dy);
      if (distance > 1.32) continue;

      const forward = dy >= -0.05 ? 1 : 0.6;
      const lateral = Math.abs(dx) > 1.14 ? 0.82 : 1;
      const pocketBoost = pocket ? 0.07 : 0;
      const chance = clamp(
        (0.93 - 0.19 * distance) * (0.48 + 0.52 * node.energy) * forward * lateral + pocketBoost,
        0,
        0.96,
      );
      if (chance < 0.055) continue;
      if (random() >= chance) continue;

      const energy = clamp(node.energy * (0.62 + 0.14 * random()), 0.15, 1);
      const spread = Math.abs(dx) < 1e-6 ? (random() < 0.5 ? -1 : 1) : Math.sign(dx);
      const delay = node.time + 62 + random() * 110 + distance * 34;
      falls.push({
        id: target.id,
        delayMs: delay,
        direction: spread * (0.55 + 0.45 * energy),
        strength: energy,
      });
      fallen.add(target.id);
      queue.push({ pin: target, energy, time: delay, depth: node.depth + 1 });
    }
  }

  falls.sort((a, b) => a.delayMs - b.delayMs || a.id - b.id);
  return { aim, power, spin, impactX, gutter: false, falls };
}

export interface RollProgressInput {
  frame: number;
  frameRolls: readonly number[];
  pinsBefore: number;
  knocked: number;
}

export interface RollProgress {
  frameAfter: number;
  ballAfter: number;
  frameComplete: boolean;
  gameOver: boolean;
  newRack: boolean;
}

/**
 * Ten-frame state machine after a roll. `frameRolls` includes the roll that just
 * happened. Extracted from the engine so the tenth-frame bonus-ball rules can be
 * tested with arbitrary pin counts.
 */
export function progressAfterRoll(input: RollProgressInput): RollProgress {
  const frame = clamp(Math.floor(input.frame), 1, TOTAL_FRAMES);
  const rolls = input.frameRolls;
  const freshRackCleared = input.pinsBefore === PIN_COUNT && input.knocked === PIN_COUNT;

  if (frame < TOTAL_FRAMES) {
    if (rolls.length <= 1) {
      if (freshRackCleared) {
        return {
          frameAfter: frame + 1,
          ballAfter: 0,
          frameComplete: true,
          gameOver: false,
          newRack: true,
        };
      }
      return {
        frameAfter: frame,
        ballAfter: 1,
        frameComplete: false,
        gameOver: false,
        newRack: false,
      };
    }
    return {
      frameAfter: frame + 1,
      ballAfter: 0,
      frameComplete: true,
      gameOver: false,
      newRack: true,
    };
  }

  // Tenth frame: bonus balls stay on the same rack unless the rack was cleared.
  if (rolls.length <= 1) {
    return {
      frameAfter: TOTAL_FRAMES,
      ballAfter: 1,
      frameComplete: false,
      gameOver: false,
      newRack: input.knocked === PIN_COUNT,
    };
  }

  if (rolls.length === 2) {
    const first = rolls[0] ?? 0;
    if (first === 10) {
      return {
        frameAfter: TOTAL_FRAMES,
        ballAfter: 2,
        frameComplete: false,
        gameOver: false,
        newRack: input.knocked === PIN_COUNT,
      };
    }
    if (first + (rolls[1] ?? 0) === 10) {
      return {
        frameAfter: TOTAL_FRAMES,
        ballAfter: 2,
        frameComplete: false,
        gameOver: false,
        newRack: true,
      };
    }
    return {
      frameAfter: TOTAL_FRAMES,
      ballAfter: 2,
      frameComplete: true,
      gameOver: true,
      newRack: false,
    };
  }

  return {
    frameAfter: TOTAL_FRAMES,
    ballAfter: rolls.length,
    frameComplete: true,
    gameOver: true,
    newRack: false,
  };
}

/** Standard ten-frame scoring; `null` means the frame is still waiting for bonus rolls. */
export function scoreFrames(frames: readonly (readonly number[])[]): {
  cumulative: (number | null)[];
  total: number;
  complete: boolean;
} {
  const normalized: number[][] = [];
  for (let frame = 0; frame < TOTAL_FRAMES; frame += 1) {
    normalized.push((frames[frame] ?? []).slice(0, 3));
  }

  const flat: number[] = [];
  const offsets: number[] = [];
  for (const rolls of normalized) {
    offsets.push(flat.length);
    flat.push(...rolls);
  }

  const cumulative: (number | null)[] = [];
  let running: number | null = 0;

  for (let frame = 0; frame < TOTAL_FRAMES; frame += 1) {
    const rolls = normalized[frame]!;
    const start = offsets[frame]!;
    let score: number | null = null;

    if (frame < TOTAL_FRAMES - 1) {
      const first = rolls[0];
      if (first === undefined) {
        score = null;
      } else if (first === 10) {
        const bonus = flat.slice(start + 1, start + 3);
        if (bonus.length === 2) score = 10 + bonus[0]! + bonus[1]!;
      } else if (rolls.length >= 2) {
        const second = rolls[1]!;
        if (first + second === 10) {
          const bonus = flat.slice(start + 2, start + 3);
          if (bonus.length === 1) score = 10 + bonus[0]!;
        } else {
          score = first + second;
        }
      }
    } else {
      const first = rolls[0];
      if (first === undefined) {
        score = null;
      } else if (first === 10) {
        if (rolls.length >= 3) score = rolls[0]! + rolls[1]! + rolls[2]!;
      } else if (rolls.length >= 2) {
        if (first + rolls[1]! === 10) {
          if (rolls.length >= 3) score = 10 + rolls[2]!;
        } else {
          score = first + rolls[1]!;
        }
      }
    }

    if (score === null || running === null) {
      cumulative.push(null);
      running = null;
    } else {
      running += score;
      cumulative.push(running);
    }
  }

  let total = 0;
  for (const value of cumulative) {
    if (value !== null) total = value;
  }

  const tenth = normalized[TOTAL_FRAMES - 1]!;
  const complete =
    tenth.length === 3 || (tenth.length === 2 && tenth[0]! !== 10 && tenth[0]! + tenth[1]! !== 10);

  return { cumulative, total, complete };
}

/** Compact scoreboard symbols for one frame: `X`, `/`, digits and `-` for a miss. */
export function frameSymbols(rolls: readonly number[], frameIndex: number): string[] {
  const digit = (count: number): string => (count === 0 ? '-' : String(count));
  const out: string[] = [];

  if (frameIndex < TOTAL_FRAMES - 1) {
    const first = rolls[0];
    if (first === undefined) return out;
    out.push(first === 10 ? 'X' : digit(first));
    if (first !== 10 && rolls.length >= 2) {
      const second = rolls[1]!;
      out.push(first + second === 10 ? '/' : digit(second));
    }
    return out;
  }

  const first = rolls[0];
  if (first === undefined) return out;
  out.push(first === 10 ? 'X' : digit(first));

  if (rolls.length >= 2) {
    const second = rolls[1]!;
    if (first === 10) out.push(second === 10 ? 'X' : digit(second));
    else out.push(first + second === 10 ? '/' : digit(second));
  }

  if (rolls.length >= 3) {
    const second = rolls[1]!;
    const third = rolls[2]!;
    if (third === 10) out.push('X');
    else if (second !== 10 && second + third === 10) out.push('/');
    else out.push(digit(third));
  }

  return out;
}

export function summarizeFrames(frames: readonly (readonly number[])[]): GameSummary {
  let strikes = 0;
  let spares = 0;
  for (let frame = 0; frame < TOTAL_FRAMES; frame += 1) {
    for (const symbol of frameSymbols(frames[frame] ?? [], frame)) {
      if (symbol === 'X') strikes += 1;
      else if (symbol === '/') spares += 1;
    }
  }
  const { total } = scoreFrames(frames);
  return { totalScore: total, strikes, spares, frames: frames.slice(0, TOTAL_FRAMES) };
}

export class BowlingEngine {
  private readonly random: () => number;
  private status: EngineStatus = 'idle';
  private frames: number[][] = emptyFrames();
  private frameIndex = 0;
  private ballIndex = 0;
  private standing = new Set<number>(ALL_PIN_IDS);
  private last: RollResult | null = null;

  constructor(options: BowlingOptions = {}) {
    this.random = options.random ?? Math.random;
  }

  get engineStatus(): EngineStatus {
    return this.status;
  }

  /** 1-based frame number. */
  get frame(): number {
    return this.frameIndex + 1;
  }

  /** 0-based ball index inside the current frame. */
  get ball(): number {
    return this.ballIndex;
  }

  get standingPins(): readonly number[] {
    return [...this.standing].sort((a, b) => a - b);
  }

  get framesData(): readonly (readonly number[])[] {
    return this.frames.map((rolls) => [...rolls]);
  }

  get currentFrameRolls(): readonly number[] {
    return [...(this.frames[this.frameIndex] ?? [])];
  }

  get lastRoll(): RollResult | null {
    return this.last;
  }

  get frameScores(): readonly (number | null)[] {
    return scoreFrames(this.frames).cumulative;
  }

  get totalScore(): number {
    return scoreFrames(this.frames).total;
  }

  get summary(): GameSummary {
    return summarizeFrames(this.frames);
  }

  start(): void {
    this.status = 'playing';
    this.frames = emptyFrames();
    this.frameIndex = 0;
    this.ballIndex = 0;
    this.standing = new Set(ALL_PIN_IDS);
    this.last = null;
  }

  roll(params: ThrowParams): RollResult | null {
    if (this.status !== 'playing') return null;

    const frame = this.frame;
    const ball = this.ballIndex;
    const pinsBefore = this.standing.size;
    const resolution = resolveThrow(params, [...this.standing], this.random);

    const knocked = resolution.falls.map((fall) => fall.id);
    for (const id of knocked) this.standing.delete(id);
    const standingAfter = this.standingPins;

    const frameRolls = this.frames[this.frameIndex]!;
    frameRolls.push(knocked.length);

    const progress = progressAfterRoll({
      frame,
      frameRolls,
      pinsBefore,
      knocked: knocked.length,
    });

    const isStrike = pinsBefore === PIN_COUNT && knocked.length === PIN_COUNT;
    const rollCount = frameRolls.length;
    const isSpare =
      !isStrike &&
      rollCount >= 2 &&
      frameRolls[rollCount - 2] !== 10 &&
      frameRolls[rollCount - 2]! + frameRolls[rollCount - 1]! === 10;

    if (progress.newRack) this.standing = new Set(ALL_PIN_IDS);
    this.frameIndex = progress.frameAfter - 1;
    this.ballIndex = progress.ballAfter;
    if (progress.gameOver) this.status = 'finished';

    const scored = scoreFrames(this.frames);
    const result: RollResult = {
      ...resolution,
      knocked,
      count: knocked.length,
      pinsBefore,
      standingAfter,
      standingNext: this.standingPins,
      frame,
      ball,
      frameRolls: [...frameRolls],
      isStrike,
      isSpare,
      frameComplete: progress.frameComplete,
      gameOver: progress.gameOver,
      newRack: progress.newRack,
      frameAfter: progress.frameAfter,
      ballAfter: progress.ballAfter,
      totalScore: scored.total,
      cumulative: scored.cumulative,
    };
    this.last = result;
    return result;
  }
}

function emptyFrames(): number[][] {
  return Array.from({ length: TOTAL_FRAMES }, () => []);
}
