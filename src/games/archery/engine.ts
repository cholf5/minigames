/**
 * Pure rules for Archery (射箭挑战).
 *
 * A side-on outdoor range in three dimensions: the archer stands at `x = 0`, the round
 * target face sits 40 units downrange, `y` is height above the ground and `z` is the
 * lateral offset to the right. The player moves an aim reticle over the target face and
 * holds to draw; releasing launches the arrow. Gravity bends the trajectory and a
 * per-arrow crosswind pushes it sideways, so the reticle has to be held a little upwind.
 *
 * The launch angle is solved backwards from the aim point (the no-wind landing point),
 * which keeps pointer aiming direct while the arrow still flies a real parabola. Drawing
 * harder flattens the arc and shortens the wind exposure; holding too long makes the
 * release shaky. Everything here is DOM-free and testable in Node.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Aim point in target radii: `x` right, `y` up, `(0, 0)` is the bullseye. */
export interface AimPoint {
  x: number;
  y: number;
}

export interface ArrowHit {
  /** Landing point in target radii (may lie outside the face). */
  faceX: number;
  faceY: number;
  /** Distance from the bullseye in target radii. */
  radius: number;
  /** Ring 1..10, or 0 for a miss. */
  ring: number;
  /** Points awarded (same as the ring). */
  score: number;
  label: string;
  /** True when the arrow hit the ground short of the target. */
  ground: boolean;
  timeMs: number;
}

export interface ShotInfo {
  /** Aim point after release jitter. */
  aim: AimPoint;
  power: number;
  wind: number;
  speed: number;
}

export interface FlightState {
  launch: Vec3;
  velocity: Vec3;
  position: Vec3;
  wind: number;
  /** Sampled path, newest last (for the trail renderer). */
  points: Vec3[];
  timeMs: number;
}

export interface RunSummary {
  totalScore: number;
  arrows: number;
  thrown: number;
  hits: number;
  bullseyes: number;
  bestArrow: number;
  accuracy: number;
}

export interface Rating {
  label: string;
  stars: number;
}

export type ArcheryStatus = 'idle' | 'aiming' | 'shooting' | 'paused' | 'finished';

export type ArcheryEvent =
  | { type: 'ready'; arrowNumber: number; wind: number }
  | { type: 'shoot'; shot: ShotInfo }
  | {
      type: 'land';
      hit: ArrowHit;
      totalScore: number;
      arrowNumber: number;
      last: boolean;
    }
  | { type: 'game-over'; summary: RunSummary };

export interface ArcheryOptions {
  /** Arrows per round, clamped to 1..30. */
  arrows?: number;
  /** Injectable random source in [0, 1); defaults to Math.random. */
  random?: () => number;
}

/** Distance from the shooting line to the target face, in world units (metres). */
export const TARGET_DISTANCE = 40;
/** Outer scoring radius of the target face. */
export const TARGET_RADIUS = 1.15;
/** Height of the target centre above the ground. */
export const TARGET_CENTER_HEIGHT = 2.05;
/** Height of the bow hand, and of the arrow at release. */
export const LAUNCH_HEIGHT = 1.55;
export const GRAVITY = 9.8;

/** Arrow speed at zero and full draw, in world units per second. */
export const MIN_SPEED = 30;
export const MAX_SPEED = 48;

export const ARROWS_PER_ROUND = 10;
export const MAX_ARROWS = 30;
export const RING_COUNT = 10;

/** Draw time that reaches full power. */
export const DRAW_TIME_MS = 900;
/** Holding beyond this starts to tire the bow arm. */
export const FATIGUE_START_MS = 1500;
/** Time over which the arm shakes all the way down to `MIN_STABILITY`. */
export const FATIGUE_FADE_MS = 1400;
export const MIN_STABILITY = 0.28;
export const MAX_DRAW_MS = 6000;

/** Reticle travel range in target radii. Slightly beyond the face so misses are possible. */
export const AIM_LIMIT = 1.35;
/** Arrow-key reticle speed in target radii per second. */
export const AIM_SPEED = 1.1;

/** Crosswind acceleration range in world units per second squared. */
export const WIND_MIN = 0.4;
export const WIND_MAX = 1.9;

/** Quiet pause after a landing before the next arrow is nocked. */
export const FEEDBACK_MS = 950;

/** Largest frame delta the engine accepts, protects against tab-switch spikes. */
export const MAX_UPDATE_MS = 50;
export const MAX_FLIGHT_MS = 6000;
export const FLIGHT_STEP_S = 1 / 240;

/** Total score at which a run counts as a strong result. */
export const GOOD_RUN_SCORE = 65;

export const DEFAULT_ARROWS = ARROWS_PER_ROUND;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function unitRandom(random: () => number): number {
  return clamp(finiteOr(random(), 0.5), 0, 0.999999);
}

export function speedForPower(power: number): number {
  const p = clamp(finiteOr(power, 0), 0, 1);
  return MIN_SPEED + (MAX_SPEED - MIN_SPEED) * p;
}

export function powerForDraw(drawMs: number): number {
  if (!Number.isFinite(drawMs) || drawMs <= 0) return 0;
  return clamp(drawMs / DRAW_TIME_MS, 0, 1);
}

/** 1 while the draw is fresh, falling to `MIN_STABILITY` when the arm tires. */
export function stabilityForDraw(drawMs: number): number {
  if (!Number.isFinite(drawMs) || drawMs <= FATIGUE_START_MS) return 1;
  const fade = clamp((drawMs - FATIGUE_START_MS) / FATIGUE_FADE_MS, 0, 1);
  return 1 - (1 - MIN_STABILITY) * fade;
}

/**
 * Release spread in target radii. A rushed (under-drawn) release and a long, tiring hold
 * both widen it; a crisp full draw is the most accurate.
 */
export function spreadFor(power: number, drawMs: number): number {
  const p = clamp(finiteOr(power, 0), 0, 1);
  const underdraw = p < 0.4 ? ((0.4 - p) / 0.4) * 0.12 : 0;
  const fatigue = 1 - stabilityForDraw(drawMs);
  return 0.012 + underdraw + fatigue * 0.2;
}

/** Uniform point inside a disc of the given radius, using two random samples. */
export function jitterFor(random: () => number, spread: number): AimPoint {
  const amount = Number.isFinite(spread) ? Math.max(0, spread) : 0;
  if (amount === 0) return { x: 0, y: 0 };
  const angle = unitRandom(random) * Math.PI * 2;
  const radius = Math.sqrt(unitRandom(random)) * amount;
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

/** Rolls a per-arrow crosswind (positive = pushing right). */
export function rollWind(random: () => number): number {
  const magnitude = WIND_MIN + (WIND_MAX - WIND_MIN) * unitRandom(random);
  const direction = unitRandom(random) < 0.5 ? -1 : 1;
  return magnitude * direction;
}

function clampAim(aimX: number, aimY: number): AimPoint {
  return {
    x: clamp(finiteOr(aimX, 0), -AIM_LIMIT, AIM_LIMIT),
    y: clamp(finiteOr(aimY, 0), -AIM_LIMIT, AIM_LIMIT),
  };
}

/**
 * Solves the launch velocity that carries the arrow to the given aim point with no wind.
 *
 * With `u = tan(pitch)`, `h = targetY - launchY` and horizontal distance `d`, the
 * projectile equation is `k·u² - d·u + (h + k) = 0` with `k = g·d² / (2v²)`. The flatter
 * of the two roots is used, matching how a real sighted bow is aimed.
 */
export function solveLaunch(aimX: number, aimY: number, power: number): Vec3 {
  const aim = clampAim(aimX, aimY);
  const speed = speedForPower(power);
  const targetZ = aim.x * TARGET_RADIUS;
  const targetY = TARGET_CENTER_HEIGHT + aim.y * TARGET_RADIUS;
  const horizontal = Math.hypot(TARGET_DISTANCE, targetZ);
  const yaw = Math.atan2(targetZ, TARGET_DISTANCE);
  const drop = targetY - LAUNCH_HEIGHT;
  const k = (GRAVITY * horizontal * horizontal) / (2 * speed * speed);
  const discriminant = horizontal * horizontal - 4 * k * (drop + k);
  let tanPitch: number;
  if (!Number.isFinite(discriminant) || discriminant <= 0) {
    // Out of range at this speed: launch at the angle that maximises range.
    tanPitch = k > 0 ? horizontal / (2 * k) : 1;
  } else {
    tanPitch = (horizontal - Math.sqrt(discriminant)) / (2 * k);
  }
  const pitch = Math.atan(tanPitch);
  const horizontalSpeed = speed * Math.cos(pitch);
  return {
    x: horizontalSpeed * Math.cos(yaw),
    y: speed * Math.sin(pitch),
    z: horizontalSpeed * Math.sin(yaw),
  };
}

/** Maps a landing point (target radii) to a score. Exactly one ring of 10 down to 1. */
export function classifyTargetHit(
  faceX: number,
  faceY: number,
  timeMs = 0,
  ground = false,
): ArrowHit {
  const fx = finiteOr(faceX, 0);
  const fy = finiteOr(faceY, 0);
  const radius = Math.hypot(fx, fy);
  if (ground || radius >= 1) {
    return {
      faceX: fx,
      faceY: fy,
      radius,
      ring: 0,
      score: 0,
      label: '脱靶',
      ground,
      timeMs,
    };
  }
  const ring = clamp(Math.ceil((1 - radius) * RING_COUNT), 1, RING_COUNT);
  return {
    faceX: fx,
    faceY: fy,
    radius,
    ring,
    score: ring,
    label: ring === RING_COUNT ? '靶心' : `${ring} 环`,
    ground: false,
    timeMs,
  };
}

function groundHit(z: number, timeMs: number): ArrowHit {
  const faceX = z / TARGET_RADIUS;
  const faceY = -TARGET_CENTER_HEIGHT / TARGET_RADIUS;
  return {
    faceX,
    faceY,
    radius: Math.hypot(faceX, faceY),
    ring: 0,
    score: 0,
    label: '脱靶',
    ground: true,
    timeMs,
  };
}

export interface SimulatedShot {
  hit: ArrowHit;
  points: Vec3[];
}

/** Integrates one shot to the target plane (or the ground). Used by tests and previews. */
export function simulateFlight(launch: Vec3, wind: number): SimulatedShot {
  const w = finiteOr(wind, 0);
  const position: Vec3 = { x: 0, y: LAUNCH_HEIGHT, z: 0 };
  const velocity: Vec3 = { x: launch.x, y: launch.y, z: launch.z };
  const points: Vec3[] = [{ ...position }];
  let timeMs = 0;
  const maxSteps = Math.ceil(MAX_FLIGHT_MS / 1000 / FLIGHT_STEP_S);
  for (let step = 0; step < maxSteps; step += 1) {
    // Exact constant-acceleration step: avoids the systematic drop of an Euler integrator.
    const next: Vec3 = {
      x: position.x + velocity.x * FLIGHT_STEP_S,
      y: position.y + velocity.y * FLIGHT_STEP_S - 0.5 * GRAVITY * FLIGHT_STEP_S * FLIGHT_STEP_S,
      z: position.z + velocity.z * FLIGHT_STEP_S + 0.5 * w * FLIGHT_STEP_S * FLIGHT_STEP_S,
    };
    velocity.y -= GRAVITY * FLIGHT_STEP_S;
    velocity.z += w * FLIGHT_STEP_S;
    timeMs += FLIGHT_STEP_S * 1000;

    if (next.x >= TARGET_DISTANCE) {
      const span = next.x - position.x;
      const f = span > 1e-9 ? (TARGET_DISTANCE - position.x) / span : 1;
      const y = position.y + (next.y - position.y) * f;
      const z = position.z + (next.z - position.z) * f;
      points.push({ x: TARGET_DISTANCE, y, z });
      if (y <= 0) return { hit: groundHit(z, timeMs), points };
      return {
        hit: classifyTargetHit(
          z / TARGET_RADIUS,
          (y - TARGET_CENTER_HEIGHT) / TARGET_RADIUS,
          timeMs,
        ),
        points,
      };
    }
    if (next.y <= 0) {
      const span = position.y - next.y;
      const f = span > 1e-9 ? position.y / span : 1;
      const x = position.x + (next.x - position.x) * f;
      const z = position.z + (next.z - position.z) * f;
      points.push({ x, y: 0, z });
      return { hit: groundHit(z, timeMs), points };
    }
    position.x = next.x;
    position.y = next.y;
    position.z = next.z;
    points.push({ ...position });
  }
  return { hit: groundHit(position.z, timeMs), points };
}

/** Convenience helper: aim point + power → sampled no-wind trajectory. */
export function predictTrajectory(aimX: number, aimY: number, power: number, wind = 0): Vec3[] {
  return simulateFlight(solveLaunch(aimX, aimY, power), wind).points;
}

/** Rating label and star count for a finished run. */
export function rateRun(totalScore: number): Rating {
  const score = finiteOr(totalScore, 0);
  if (score >= 90) return { label: '神箭手', stars: 5 };
  if (score >= 75) return { label: '百步穿杨', stars: 4 };
  if (score >= GOOD_RUN_SCORE) return { label: '稳健射手', stars: 3 };
  if (score >= 40) return { label: '进阶弓手', stars: 2 };
  return { label: '初学乍练', stars: 1 };
}

function clampArrows(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_ARROWS;
  return clamp(Math.floor(value), 1, MAX_ARROWS);
}

export class ArcheryEngine {
  readonly arrowsPerRound: number;

  status: ArcheryStatus = 'idle';
  /** Current crosswind acceleration (positive = to the right). */
  wind = 0;
  aim: AimPoint = { x: 0, y: 0 };
  drawing = false;
  drawMs = 0;
  flight: FlightState | null = null;
  landedHits: ArrowHit[] = [];
  totalScore = 0;
  hits = 0;
  bullseyes = 0;
  bestArrow = 0;
  postShotMs = 0;

  private readonly random: () => number;
  private resumeStatus: 'aiming' | 'shooting' = 'aiming';
  private events: ArcheryEvent[] = [];

  constructor(options: ArcheryOptions = {}) {
    this.random = options.random ?? Math.random;
    this.arrowsPerRound = clampArrows(options.arrows);
  }

  get power(): number {
    return powerForDraw(this.drawMs);
  }

  get stability(): number {
    return stabilityForDraw(this.drawMs);
  }

  get arrowsRemaining(): number {
    return Math.max(0, this.arrowsPerRound - this.landedHits.length);
  }

  get arrowNumber(): number {
    return Math.min(this.arrowsPerRound, this.landedHits.length + 1);
  }

  get lastHit(): ArrowHit | null {
    return this.landedHits.length > 0 ? this.landedHits[this.landedHits.length - 1]! : null;
  }

  drainEvents(): ArcheryEvent[] {
    const drained = this.events;
    this.events = [];
    return drained;
  }

  start(): void {
    this.status = 'aiming';
    this.aim = { x: 0, y: 0 };
    this.drawing = false;
    this.drawMs = 0;
    this.flight = null;
    this.landedHits = [];
    this.totalScore = 0;
    this.hits = 0;
    this.bullseyes = 0;
    this.bestArrow = 0;
    this.postShotMs = 0;
    this.resumeStatus = 'aiming';
    this.events = [];
    this.wind = rollWind(this.random);
    this.events.push({ type: 'ready', arrowNumber: 1, wind: this.wind });
  }

  reset(): void {
    this.status = 'idle';
    this.wind = 0;
    this.aim = { x: 0, y: 0 };
    this.drawing = false;
    this.drawMs = 0;
    this.flight = null;
    this.landedHits = [];
    this.totalScore = 0;
    this.hits = 0;
    this.bullseyes = 0;
    this.bestArrow = 0;
    this.postShotMs = 0;
    this.resumeStatus = 'aiming';
    this.events = [];
  }

  pause(): void {
    if (this.status === 'aiming' || this.status === 'shooting') {
      this.resumeStatus = this.status;
      this.status = 'paused';
      this.cancelDraw();
    }
  }

  resume(): void {
    if (this.status !== 'paused') return;
    this.status = this.resumeStatus;
  }

  setAim(x: number, y: number): void {
    if (this.status !== 'aiming') return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.aim = clampAim(x, y);
  }

  /** Moves the reticle for keyboard input; `dx`/`dy` are a direction, not a distance. */
  moveAim(dx: number, dy: number, dtMs: number): void {
    if (this.status !== 'aiming') return;
    const length = Math.hypot(dx, dy);
    if (length === 0) return;
    const dt = clamp(finiteOr(dtMs, 0), 0, MAX_UPDATE_MS) / 1000;
    this.setAim(
      this.aim.x + (dx / length) * AIM_SPEED * dt,
      this.aim.y + (dy / length) * AIM_SPEED * dt,
    );
  }

  beginDraw(): boolean {
    if (this.status !== 'aiming' || this.drawing || this.flight) return false;
    this.drawing = true;
    this.drawMs = 0;
    return true;
  }

  cancelDraw(): void {
    this.drawing = false;
    this.drawMs = 0;
  }

  /** Releases the drawn bow. Returns the shot that was launched, or `null`. */
  release(): ShotInfo | null {
    if (this.status !== 'aiming' || !this.drawing) return null;
    const power = this.power;
    const spread = spreadFor(power, this.drawMs);
    const jitter = jitterFor(this.random, spread);
    const aim = clampAim(this.aim.x + jitter.x, this.aim.y + jitter.y);
    const launch = solveLaunch(aim.x, aim.y, power);
    const position: Vec3 = { x: 0, y: LAUNCH_HEIGHT, z: 0 };
    this.flight = {
      launch: { ...launch },
      velocity: { ...launch },
      position,
      wind: this.wind,
      points: [{ ...position }],
      timeMs: 0,
    };
    this.drawing = false;
    this.drawMs = 0;
    this.status = 'shooting';
    const shot: ShotInfo = { aim, power, wind: this.wind, speed: speedForPower(power) };
    this.events.push({ type: 'shoot', shot });
    return shot;
  }

  update(dtMs: number): void {
    if (this.status !== 'aiming' && this.status !== 'shooting') return;
    if (!Number.isFinite(dtMs) || dtMs <= 0) return;
    const dt = Math.min(dtMs, MAX_UPDATE_MS);
    if (this.drawing) this.drawMs = Math.min(this.drawMs + dt, MAX_DRAW_MS);
    if (this.flight) {
      this.stepFlight(dt / 1000);
      return;
    }
    if (this.status === 'shooting' && this.postShotMs > 0) {
      this.postShotMs -= dt;
      if (this.postShotMs <= 0) {
        this.postShotMs = 0;
        this.advanceArrow();
      }
    }
  }

  getSummary(): RunSummary {
    const thrown = this.landedHits.length;
    return {
      totalScore: this.totalScore,
      arrows: this.arrowsPerRound,
      thrown,
      hits: this.hits,
      bullseyes: this.bullseyes,
      bestArrow: this.bestArrow,
      accuracy: thrown === 0 ? 0 : this.hits / thrown,
    };
  }

  private stepFlight(dtSeconds: number): void {
    let remaining = dtSeconds;
    while (remaining > 0 && this.flight) {
      const flight = this.flight;
      const step = Math.min(remaining, FLIGHT_STEP_S);
      remaining -= step;
      const previous = flight.position;
      const next: Vec3 = {
        x: previous.x + flight.velocity.x * step,
        y: previous.y + flight.velocity.y * step - 0.5 * GRAVITY * step * step,
        z: previous.z + flight.velocity.z * step + 0.5 * flight.wind * step * step,
      };
      flight.velocity.y -= GRAVITY * step;
      flight.velocity.z += flight.wind * step;
      flight.timeMs += step * 1000;

      if (next.x >= TARGET_DISTANCE) {
        const span = next.x - previous.x;
        const f = span > 1e-9 ? (TARGET_DISTANCE - previous.x) / span : 1;
        const y = previous.y + (next.y - previous.y) * f;
        const z = previous.z + (next.z - previous.z) * f;
        flight.position = { x: TARGET_DISTANCE, y, z };
        flight.points.push({ ...flight.position });
        this.land(
          y <= 0
            ? groundHit(z, flight.timeMs)
            : classifyTargetHit(
                z / TARGET_RADIUS,
                (y - TARGET_CENTER_HEIGHT) / TARGET_RADIUS,
                flight.timeMs,
              ),
        );
        return;
      }
      if (next.y <= 0) {
        const span = previous.y - next.y;
        const f = span > 1e-9 ? previous.y / span : 1;
        const x = previous.x + (next.x - previous.x) * f;
        const z = previous.z + (next.z - previous.z) * f;
        flight.position = { x, y: 0, z };
        flight.points.push({ ...flight.position });
        this.land(groundHit(z, flight.timeMs));
        return;
      }
      flight.position = next;
      flight.points.push({ ...next });
      if (flight.timeMs >= MAX_FLIGHT_MS) {
        this.land(groundHit(next.z, flight.timeMs));
        return;
      }
    }
  }

  private land(hit: ArrowHit): void {
    this.flight = null;
    this.landedHits.push(hit);
    this.totalScore += hit.score;
    if (hit.score > 0) this.hits += 1;
    if (hit.ring === RING_COUNT) this.bullseyes += 1;
    if (hit.score > this.bestArrow) this.bestArrow = hit.score;
    this.postShotMs = FEEDBACK_MS;
    this.events.push({
      type: 'land',
      hit,
      totalScore: this.totalScore,
      arrowNumber: this.landedHits.length,
      last: this.landedHits.length >= this.arrowsPerRound,
    });
  }

  private advanceArrow(): void {
    if (this.landedHits.length >= this.arrowsPerRound) {
      this.status = 'finished';
      this.events.push({ type: 'game-over', summary: this.getSummary() });
      return;
    }
    this.status = 'aiming';
    this.wind = rollWind(this.random);
    this.events.push({
      type: 'ready',
      arrowNumber: this.landedHits.length + 1,
      wind: this.wind,
    });
  }
}
