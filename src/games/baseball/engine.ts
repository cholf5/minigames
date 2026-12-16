/**
 * Pure rules for Baseball (棒球打击).
 *
 * Home plate sits at the origin of a small right-handed world: `x` points out toward
 * centre field, `y` is height above the grass and `z` is lateral (positive = first base
 * side). The pitcher releases 18.4 m away and the ball crosses the plate plane after
 * `flightMs`; the batter swings with Space / a tap and the timing error decides whether
 * the bat meets the ball, where on the bat it meets and how hard the ball is hit.
 *
 * A batted ball is integrated with gravity plus a constant crosswind until it lands,
 * then it is graded against the park: over the 92 m fence is a home run, shorter fair
 * balls are singles, doubles or triples by distance, a weak fair ball is caught and a
 * ball outside the 45° foul lines is foul.
 *
 * Everything here is DOM-free and fully deterministic when a random source is injected.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type PitchKind = 'fastball' | 'slider' | 'curve' | 'changeup';

export interface PitchProfile {
  kind: PitchKind;
  name: string;
  /** Weight of this pitch in the pitcher's mix. */
  weight: number;
  minSpeed: number;
  maxSpeed: number;
  /** Accumulated break at the plate (also the mid-flight bow). */
  breakY: readonly [number, number];
  breakZ: readonly [number, number];
}

export const PITCH_PROFILES: readonly PitchProfile[] = [
  {
    kind: 'fastball',
    name: '直球',
    weight: 0.34,
    minSpeed: 20.2,
    maxSpeed: 21.8,
    breakY: [-0.05, 0],
    breakZ: [-0.04, 0.04],
  },
  {
    kind: 'slider',
    name: '滑球',
    weight: 0.26,
    minSpeed: 18.2,
    maxSpeed: 19.4,
    breakY: [-0.07, -0.02],
    breakZ: [-0.3, -0.18],
  },
  {
    kind: 'curve',
    name: '曲球',
    weight: 0.24,
    minSpeed: 16.4,
    maxSpeed: 17.4,
    breakY: [-0.42, -0.24],
    breakZ: [0.04, 0.16],
  },
  {
    kind: 'changeup',
    name: '变速球',
    weight: 0.16,
    minSpeed: 15.2,
    maxSpeed: 16.2,
    breakY: [-0.16, -0.05],
    breakZ: [-0.06, 0.08],
  },
];

export interface PitchSpec {
  kind: PitchKind;
  name: string;
  /** Release point on the mound. */
  release: Vec3;
  /** Where the ball crosses the plate plane (before the late break is applied). */
  plate: Vec3;
  /** Late break baked into the path (negative y = dropping). */
  breakVec: Vec3;
  /** Release to plate, in milliseconds. */
  flightMs: number;
  /** Real integration speed, in metres per second. */
  speed: number;
  /** Cosmetic radar-gun number. */
  speedKmh: number;
  inZone: boolean;
}

export type TimingTier = 'perfect' | 'good' | 'okay' | 'miss';
export type AimDirection = -1 | 0 | 1;

export const PITCH_DISTANCE = 18.4;
export const RELEASE_HEIGHT = 1.85;
export const PLATE_X = 0;
export const STRIKE_ZONE = {
  halfWidth: 0.24,
  bottom: 0.5,
  top: 1.05,
} as const;

export const FENCE_DISTANCE = 92;
export const FOUL_ANGLE_DEG = 45;
export const GRAVITY = 9.8;

/** Contact timing windows around the plate crossing, in milliseconds. */
export const TIMING_WINDOWS = {
  perfect: 78,
  good: 165,
  okay: 255,
} as const;

/** A swing after the ball has passed can still count, up to this long after arrival. */
export const LATE_GRACE_MS = 300;

/** Feedback pause before the next pitch / the final summary. */
export const RESULT_HOLD_MS = 1000;

export const PITCHES_PER_ROUND = 10;
export const MAX_PITCHES = 30;
export const OUTS_PER_ROUND = 3;
export const STRIKES_PER_OUT = 3;

export const MIN_EXIT_SPEED = 18;
export const EXIT_SPEED_SPAN = 15;
export const AIM_SPRAY_DEG = 26;
export const TIMING_SPRAY_DEG = 18;

/** Distance thresholds for batted balls that stay in the park. */
export const SINGLE_DISTANCE = 26;
export const DOUBLE_DISTANCE = 46;
export const TRIPLE_DISTANCE = 72;

export const MAX_UPDATE_MS = 50;
export const FLIGHT_STEP_MS = 1000 / 120;
export const MAX_HIT_FLIGHT_MS = 7000;
/** Points a run needs to count as a strong result. */
export const GOOD_RUN_SCORE = 16;

export type BaseballStatus = 'idle' | 'pitching' | 'swinging' | 'flying' | 'finished';

export type PlayKind =
  | 'single'
  | 'double'
  | 'triple'
  | 'homerun'
  | 'out'
  | 'foul'
  | 'strike'
  | 'ball'
  | 'miss'
  | 'strikeout';

export interface PlayResult {
  kind: PlayKind;
  label: string;
  detail: string;
  /** Points added to the run total. */
  points: number;
  /** Landing distance in metres (0 when the ball was not put in play). */
  distance: number;
  fair: boolean;
  /** This play recorded an out. */
  out: boolean;
  /** This play was a strikeout (subset of `out`). */
  strikeout: boolean;
  /** 0..1 contact quality, 0 for non-contact plays. */
  quality: number;
  /** Timing tier of the swing that produced this play, or null for a taken pitch. */
  timing: TimingTier | null;
}

export interface Contact {
  tier: Exclude<TimingTier, 'miss'>;
  deltaMs: number;
  zoneQuality: number;
  exitSpeed: number;
  launchAngleDeg: number;
  sprayDeg: number;
  /** 0..1 overall "wow" factor used for effects. */
  quality: number;
}

export interface SwingRecord {
  tier: TimingTier;
  deltaMs: number;
  aim: AimDirection;
}

export interface Landing {
  x: number;
  z: number;
  distance: number;
  /** Spray angle in degrees, 0 = centre field, positive = right field. */
  angleDeg: number;
  timeMs: number;
}

export interface BattedFlight {
  start: Vec3;
  velocity: Vec3;
  wind: number;
  position: Vec3;
  elapsedMs: number;
  /** Sampled path, newest last. */
  points: Vec3[];
  landing: Landing | null;
}

export interface RunSummary {
  score: number;
  pitches: number;
  hits: number;
  homeRuns: number;
  outs: number;
  strikeouts: number;
  swings: number;
  perfects: number;
  longestHit: number;
}

export interface Rating {
  label: string;
  stars: number;
}

export type BaseballEvent =
  | { type: 'pitch'; pitch: PitchSpec; pitchNumber: number }
  | { type: 'swing'; tier: TimingTier; deltaMs: number; aim: AimDirection }
  | { type: 'contact'; contact: Contact }
  | { type: 'result'; play: PlayResult; pitchNumber: number }
  | { type: 'game-over'; summary: RunSummary };

export interface BaseballOptions {
  /** Injectable random source in [0, 1); defaults to Math.random. */
  random?: () => number;
  /** Pitches per round, clamped to 1..30. */
  pitches?: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function unitRandom(random: () => number): number {
  return clamp(finiteOr(random(), 0.5), 0, 0.999999);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clampPitches(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return PITCHES_PER_ROUND;
  return clamp(Math.floor(value), 1, MAX_PITCHES);
}

/** Timing tier for a swing error in milliseconds (negative = early). */
export function classifyTiming(deltaMs: number): TimingTier {
  const amount = Math.abs(finiteOr(deltaMs, 10_000));
  if (amount <= TIMING_WINDOWS.perfect) return 'perfect';
  if (amount <= TIMING_WINDOWS.good) return 'good';
  if (amount <= TIMING_WINDOWS.okay) return 'okay';
  return 'miss';
}

export function timingLabel(tier: TimingTier): string {
  switch (tier) {
    case 'perfect':
      return '完美';
    case 'good':
      return '扎实';
    case 'okay':
      return '勉强';
    default:
      return '挥空';
  }
}

/** True when the plate crossing point is inside the broadcast strike zone. */
export function isStrikePlate(plate: Vec3): boolean {
  return (
    Math.abs(plate.z) <= STRIKE_ZONE.halfWidth &&
    plate.y >= STRIKE_ZONE.bottom &&
    plate.y <= STRIKE_ZONE.top
  );
}

/**
 * How good the pitch location was to hit: 1 through the middle, dropping toward 0.35
 * for a pitch well off the plate.
 */
export function zoneQuality(pitch: PitchSpec): number {
  const centreY = (STRIKE_ZONE.top + STRIKE_ZONE.bottom) / 2;
  const half = (STRIKE_ZONE.top - STRIKE_ZONE.bottom) / 2;
  const nx = pitch.plate.z / STRIKE_ZONE.halfWidth;
  const ny = (pitch.plate.y - centreY) / half;
  const radius = Math.hypot(nx, ny);
  if (radius <= 0.72) return 1;
  return clamp(1 - (radius - 0.72) * 0.55, 0.35, 1);
}

function weightedKind(random: () => number): PitchProfile {
  const total = PITCH_PROFILES.reduce((sum, profile) => sum + profile.weight, 0);
  let roll = unitRandom(random) * total;
  for (const profile of PITCH_PROFILES) {
    roll -= profile.weight;
    if (roll <= 0) return profile;
  }
  return PITCH_PROFILES[PITCH_PROFILES.length - 1]!;
}

function rollPlateTarget(random: () => number): Vec3 {
  const outside = unitRandom(random) < 0.16;
  const centreY = (STRIKE_ZONE.top + STRIKE_ZONE.bottom) / 2;
  const half = (STRIKE_ZONE.top - STRIKE_ZONE.bottom) / 2;
  let y: number;
  let z: number;
  if (!outside) {
    z = (unitRandom(random) * 2 - 1) * STRIKE_ZONE.halfWidth * 0.9;
    y = centreY + (unitRandom(random) * 2 - 1) * half * 0.78;
  } else if (unitRandom(random) < 0.58) {
    // Wide: just off the outside corner.
    const side = unitRandom(random) < 0.5 ? -1 : 1;
    z = side * (STRIKE_ZONE.halfWidth + 0.07 + unitRandom(random) * 0.14);
    y = STRIKE_ZONE.bottom + unitRandom(random) * (STRIKE_ZONE.top - STRIKE_ZONE.bottom);
  } else {
    // High or low: the pitcher tries to expand the zone vertically.
    z = (unitRandom(random) * 2 - 1) * STRIKE_ZONE.halfWidth * 0.85;
    y =
      unitRandom(random) < 0.5
        ? STRIKE_ZONE.bottom - 0.08 - unitRandom(random) * 0.18
        : STRIKE_ZONE.top + 0.08 + unitRandom(random) * 0.2;
  }
  return { x: PLATE_X, y, z };
}

/** Builds one pitch. The random source is consumed in a fixed order. */
export function createPitch(random: () => number = Math.random): PitchSpec {
  const profile = weightedKind(random);
  const speed = lerp(profile.minSpeed, profile.maxSpeed, unitRandom(random));
  const releaseSide = unitRandom(random) < 0.5 ? -1 : 1;
  const release: Vec3 = {
    x: PITCH_DISTANCE,
    y: RELEASE_HEIGHT + (unitRandom(random) - 0.5) * 0.12,
    z: releaseSide * (0.18 + unitRandom(random) * 0.2),
  };
  const plate = rollPlateTarget(random);
  const breakVec: Vec3 = {
    x: 0,
    y: lerp(profile.breakY[0], profile.breakY[1], unitRandom(random)),
    z: lerp(profile.breakZ[0], profile.breakZ[1], unitRandom(random)),
  };
  return {
    kind: profile.kind,
    name: profile.name,
    release,
    plate,
    breakVec,
    flightMs: (PITCH_DISTANCE / speed) * 1000,
    speed,
    speedKmh: Math.round(speed * 7.1),
    inZone: isStrikePlate(plate),
  };
}

/**
 * Ball position along the pitch path. `t` is the fraction of the flight (1 = the plate).
 * The late break accumulates as `t²`, so the ball rides above the straight line and then
 * dives to its plate crossing.
 */
export function pitchPosition(pitch: PitchSpec, t: number): Vec3 {
  const progress = finiteOr(t, 0);
  const aim: Vec3 = {
    x: pitch.plate.x - pitch.breakVec.x,
    y: pitch.plate.y - pitch.breakVec.y,
    z: pitch.plate.z - pitch.breakVec.z,
  };
  const curve = progress * progress;
  return {
    x: lerp(pitch.release.x, aim.x, progress) + pitch.breakVec.x * curve,
    y: lerp(pitch.release.y, aim.y, progress) + pitch.breakVec.y * curve,
    z: lerp(pitch.release.z, aim.z, progress) + pitch.breakVec.z * curve,
  };
}

export interface ContactNoise {
  /** Extra launch-angle noise in degrees. */
  angleJitter: number;
  /** Extra spray noise in degrees. */
  sprayJitter: number;
  /** Extra exit-speed noise in m/s. */
  speedJitter: number;
}

export function rollContactNoise(random: () => number): ContactNoise {
  return {
    angleJitter: (unitRandom(random) - 0.5) * 5,
    sprayJitter: (unitRandom(random) - 0.5) * 8,
    speedJitter: (unitRandom(random) - 0.5) * 1.6,
  };
}

const TIER_POWER: Record<Exclude<TimingTier, 'miss'>, number> = {
  perfect: 1,
  good: 0.88,
  okay: 0.64,
};

/**
 * Turns a swing's timing error into a contact. Early swings get under the ball and pull
 * it, late swings chop it down and slice it the other way; the pitch location scales the
 * power and a pitch off the plate slices further away.
 */
export function computeContact(
  pitch: PitchSpec,
  deltaMs: number,
  aim: AimDirection,
  random: () => number = Math.random,
): Contact {
  const tier = classifyTiming(deltaMs) as Exclude<TimingTier, 'miss'>;
  const noise = rollContactNoise(random);
  const quality = zoneQuality(pitch);
  const delta = clamp(finiteOr(deltaMs, 0), -TIMING_WINDOWS.okay, TIMING_WINDOWS.okay);
  const power = TIER_POWER[tier];
  const zoneMul = 0.5 + 0.5 * quality;
  const exitSpeed = Math.max(
    8,
    (MIN_EXIT_SPEED + EXIT_SPEED_SPAN * power) * zoneMul + noise.speedJitter,
  );
  const launchAngleDeg = clamp(30 - (delta / TIMING_WINDOWS.okay) * 20 + noise.angleJitter, 4, 55);
  const slice = (1 - quality) * (pitch.plate.z >= 0 ? 1 : -1) * 12;
  const sprayDeg =
    aim * AIM_SPRAY_DEG +
    (delta / TIMING_WINDOWS.okay) * TIMING_SPRAY_DEG +
    slice +
    noise.sprayJitter;
  return {
    tier,
    deltaMs: delta,
    zoneQuality: quality,
    exitSpeed,
    launchAngleDeg,
    sprayDeg,
    quality: clamp((0.45 + 0.55 * power) * (0.6 + 0.4 * quality), 0, 1),
  };
}

/** Initial velocity for a batted ball at the given launch angle and spray. */
export function hitVelocity(contact: Contact): Vec3 {
  const launch = toRadians(contact.launchAngleDeg);
  const spray = toRadians(contact.sprayDeg);
  const horizontal = contact.exitSpeed * Math.cos(launch);
  return {
    x: horizontal * Math.cos(spray),
    y: contact.exitSpeed * Math.sin(launch),
    z: horizontal * Math.sin(spray),
  };
}

export function createBattedFlight(
  contact: Contact,
  wind: number,
  startHeight: number,
): BattedFlight {
  const start: Vec3 = { x: 0.6, y: clamp(finiteOr(startHeight, 0.9), 0.3, 1.3), z: 0 };
  return {
    start: { ...start },
    velocity: hitVelocity(contact),
    wind: finiteOr(wind, 0),
    position: { ...start },
    elapsedMs: 0,
    points: [{ ...start }],
    landing: null,
  };
}

function landingFrom(position: Vec3, timeMs: number): Landing {
  return {
    x: position.x,
    z: position.z,
    distance: Math.hypot(position.x, position.z),
    angleDeg: (Math.atan2(position.z, position.x) * 180) / Math.PI,
    timeMs,
  };
}

/**
 * Advances a batted ball by `dtMs` with fixed 1/120 s substeps. Returns the landing once
 * the ball reaches the ground (the landing is also stored on the flight).
 */
export function stepBattedFlight(flight: BattedFlight, dtMs: number): Landing | null {
  if (flight.landing) return flight.landing;
  let remaining = Math.max(0, finiteOr(dtMs, 0));
  while (remaining > 0) {
    const step = Math.min(remaining, FLIGHT_STEP_MS);
    remaining -= step;
    const dt = step / 1000;
    const next: Vec3 = {
      x: flight.position.x + flight.velocity.x * dt,
      y: flight.position.y + flight.velocity.y * dt - 0.5 * GRAVITY * dt * dt,
      z: flight.position.z + flight.velocity.z * dt + 0.5 * flight.wind * dt * dt,
    };
    flight.velocity.y -= GRAVITY * dt;
    flight.velocity.z += flight.wind * dt;
    flight.elapsedMs += step;

    if (next.y <= 0 && flight.position.y > 0) {
      const span = flight.position.y - next.y;
      const f = span > 1e-9 ? flight.position.y / span : 0;
      const landingPosition: Vec3 = {
        x: flight.position.x + (next.x - flight.position.x) * f,
        y: 0,
        z: flight.position.z + (next.z - flight.position.z) * f,
      };
      flight.position = landingPosition;
      flight.points.push({ ...landingPosition });
      flight.landing = landingFrom(landingPosition, flight.elapsedMs);
      return flight.landing;
    }

    flight.position = next;
    // Keep the trail light: one sample every other 1/120 s substep.
    if (flight.points.length < 900) flight.points.push({ ...next });

    if (flight.elapsedMs >= MAX_HIT_FLIGHT_MS) {
      const landingPosition: Vec3 = { ...next, y: 0 };
      flight.position = landingPosition;
      flight.landing = landingFrom(landingPosition, flight.elapsedMs);
      return flight.landing;
    }
  }
  return null;
}

/** Grades a landing distance and spray angle into a play. */
export function classifyLanding(distance: number, angleDeg: number): PlayKind {
  const dist = Math.max(0, finiteOr(distance, 0));
  const angle = Math.abs(finiteOr(angleDeg, 0));
  if (angle > FOUL_ANGLE_DEG) return 'foul';
  if (dist >= FENCE_DISTANCE - 0.4) return 'homerun';
  if (dist >= TRIPLE_DISTANCE) return 'triple';
  if (dist >= DOUBLE_DISTANCE) return 'double';
  if (dist >= SINGLE_DISTANCE) return 'single';
  return 'out';
}

const PLAY_INFO: Record<PlayKind, { label: string; points: number; out: boolean }> = {
  single: { label: '一垒安打', points: 1, out: false },
  double: { label: '二垒安打', points: 2, out: false },
  triple: { label: '三垒安打', points: 3, out: false },
  homerun: { label: '本垒打', points: 4, out: false },
  out: { label: '被接杀', points: 0, out: true },
  foul: { label: '界外球', points: 0, out: false },
  strike: { label: '好球', points: 0, out: false },
  ball: { label: '坏球', points: 0, out: false },
  miss: { label: '挥棒落空', points: 0, out: false },
  strikeout: { label: '三振出局', points: 0, out: true },
};

export function playLabel(kind: PlayKind): string {
  return PLAY_INFO[kind].label;
}

function makePlay(
  kind: PlayKind,
  extra: Partial<Pick<PlayResult, 'detail' | 'distance' | 'fair' | 'quality'>> = {},
): PlayResult {
  const info = PLAY_INFO[kind];
  return {
    kind,
    label: info.label,
    detail: extra.detail ?? '',
    points: info.points,
    distance: extra.distance ?? 0,
    fair: extra.fair ?? kind !== 'foul',
    out: info.out,
    strikeout: kind === 'strikeout',
    quality: extra.quality ?? 0,
    timing: null,
  };
}

/** Builds the play result for a landing, including its distance details. */
export function playFromLanding(landing: Landing, quality: number): PlayResult {
  const kind = classifyLanding(landing.distance, landing.angleDeg);
  const distance = round1(landing.distance);
  if (kind === 'foul') {
    return makePlay('foul', { detail: `落点 ${distance} 米 · 界外`, fair: false, distance });
  }
  if (kind === 'homerun') {
    return makePlay('homerun', { detail: `飞行 ${distance} 米`, distance, quality });
  }
  if (kind === 'out') {
    return makePlay('out', { detail: `落点 ${distance} 米 · 内野接杀`, distance, quality });
  }
  return makePlay(kind, { detail: `落点 ${distance} 米`, distance, quality });
}

/** Simulates a complete batted ball. Used by tests and by preview helpers. */
export function simulateBattedBall(
  contact: Contact,
  wind: number,
  startHeight: number,
): { flight: BattedFlight; landing: Landing } {
  const flight = createBattedFlight(contact, wind, startHeight);
  let guard = 0;
  while (!flight.landing && guard < 10_000) {
    stepBattedFlight(flight, 16.7);
    guard += 1;
  }
  const landing = flight.landing ?? landingFrom(flight.position, flight.elapsedMs);
  return { flight, landing };
}

export function rollWind(random: () => number): number {
  const magnitude = unitRandom(random) * 1.6;
  return unitRandom(random) < 0.5 ? -magnitude : magnitude;
}

/** Rating label and star count for a finished run. */
export function rateRun(score: number): Rating {
  const value = finiteOr(score, 0);
  if (value >= 28) return { label: '球场重炮', stars: 5 };
  if (value >= GOOD_RUN_SCORE) return { label: '强打者', stars: 4 };
  if (value >= 9) return { label: '稳健打者', stars: 3 };
  if (value >= 4) return { label: '替补球员', stars: 2 };
  return { label: '初登球场', stars: 1 };
}

export class BaseballEngine {
  readonly pitchesPerRound: number;

  status: BaseballStatus = 'idle';
  paused = false;
  pitch: PitchSpec | null = null;
  pitchElapsedMs = 0;
  flight: BattedFlight | null = null;
  lastPlay: PlayResult | null = null;
  lastSwing: SwingRecord | null = null;
  /** Where the most recent batted ball came down, kept for the overhead view. */
  lastLanding: Landing | null = null;
  /** Sampled trail of the most recent batted ball, kept for the overhead view. */
  lastTrajectory: Vec3[] = [];
  aim: AimDirection = 0;
  wind = 0;
  lastContactQuality = 0;

  pitchesSeen = 0;
  strikes = 0;
  outs = 0;
  score = 0;
  hits = 0;
  homeRuns = 0;
  singles = 0;
  doubles = 0;
  triples = 0;
  strikeouts = 0;
  swings = 0;
  perfects = 0;
  longestHit = 0;

  private readonly random: () => number;
  private resumeStatus: BaseballStatus = 'idle';
  private holdMs = 0;
  private events: BaseballEvent[] = [];

  constructor(options: BaseballOptions = {}) {
    this.random = options.random ?? Math.random;
    this.pitchesPerRound = clampPitches(options.pitches);
  }

  get pitchNumber(): number {
    return Math.max(1, Math.min(this.pitchesPerRound, this.pitchesSeen));
  }

  get pitchesRemaining(): number {
    return Math.max(0, this.pitchesPerRound - this.pitchesSeen);
  }

  get currentT(): number {
    if (!this.pitch) return 0;
    return this.pitchElapsedMs / this.pitch.flightMs;
  }

  drainEvents(): BaseballEvent[] {
    const drained = this.events;
    this.events = [];
    return drained;
  }

  /** Starts a fresh round. */
  start(): void {
    this.resetState();
    this.wind = rollWind(this.random);
    this.status = 'pitching';
    this.throwNextPitch();
  }

  /** Returns to the idle attract screen. */
  reset(): void {
    this.resetState();
    this.status = 'idle';
  }

  pause(): void {
    if (this.paused) return;
    if (this.status === 'idle' || this.status === 'finished') return;
    this.resumeStatus = this.status;
    this.paused = true;
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.status = this.resumeStatus;
  }

  /** Nudges the aim left or right (clamped to the three lanes). */
  moveAim(delta: -1 | 1): void {
    this.aim = clamp(this.aim + delta, -1, 1) as AimDirection;
  }

  setAim(direction: AimDirection): void {
    this.aim = clamp(Math.round(direction), -1, 1) as AimDirection;
  }

  /** Ball position for the renderer: the pitch while it is coming in, the fly once hit. */
  getBallPosition(): Vec3 | null {
    if (this.status === 'flying') return this.flight ? { ...this.flight.position } : null;
    if (this.status === 'pitching' && this.pitch) {
      return pitchPosition(this.pitch, this.currentT);
    }
    return null;
  }

  /**
   * Swings the bat. The timing error is measured against the plate crossing
   * (`flightMs`), so a swing at the exact frame the ball reaches the plate is perfect.
   */
  swing(): SwingRecord | null {
    if (this.status !== 'pitching' || !this.pitch) return null;
    const pitch = this.pitch;
    const deltaMs = this.pitchElapsedMs - pitch.flightMs;
    const tier = classifyTiming(deltaMs);
    this.swings += 1;
    const record: SwingRecord = { tier, deltaMs, aim: this.aim };
    this.lastSwing = record;
    this.events.push({ type: 'swing', tier, deltaMs, aim: this.aim });

    if (tier === 'miss') {
      this.pitch = null;
      this.pitchElapsedMs = 0;
      this.settle(makePlay('miss', { detail: deltaMs < 0 ? '出手太早' : '出手太晚' }));
      return record;
    }

    this.perfects += tier === 'perfect' ? 1 : 0;
    const contact = computeContact(pitch, deltaMs, this.aim, this.random);
    this.lastContactQuality = contact.quality;
    this.events.push({ type: 'contact', contact });
    this.flight = createBattedFlight(contact, this.wind, pitch.plate.y);
    this.status = 'flying';
    this.pitch = null;
    this.pitchElapsedMs = 0;
    return record;
  }

  update(dtMs: number): void {
    if (this.paused) return;
    if (this.status === 'idle' || this.status === 'finished') return;
    if (!Number.isFinite(dtMs) || dtMs <= 0) return;
    const dt = Math.min(dtMs, MAX_UPDATE_MS);

    if (this.status === 'pitching') {
      this.pitchElapsedMs += dt;
      if (this.pitch && this.pitchElapsedMs > this.pitch.flightMs + LATE_GRACE_MS) {
        this.resolveTake();
      }
      return;
    }

    if (this.status === 'flying') {
      if (!this.flight) return;
      const flight = this.flight;
      const landing = stepBattedFlight(flight, dt);
      if (landing) {
        const play = playFromLanding(landing, this.lastContactQuality);
        this.lastLanding = landing;
        this.lastTrajectory = flight.points.map((point) => ({ ...point }));
        this.flight = null;
        this.settle(play);
      }
      return;
    }

    if (this.status === 'swinging') {
      this.holdMs -= dt;
      if (this.holdMs <= 0) {
        this.holdMs = 0;
        this.advance();
      }
    }
  }

  getSummary(): RunSummary {
    return {
      score: this.score,
      pitches: this.pitchesSeen,
      hits: this.hits,
      homeRuns: this.homeRuns,
      outs: this.outs,
      strikeouts: this.strikeouts,
      swings: this.swings,
      perfects: this.perfects,
      longestHit: this.longestHit,
    };
  }

  private resetState(): void {
    this.status = 'idle';
    this.paused = false;
    this.pitch = null;
    this.pitchElapsedMs = 0;
    this.flight = null;
    this.lastPlay = null;
    this.lastSwing = null;
    this.lastLanding = null;
    this.lastTrajectory = [];
    this.aim = 0;
    this.wind = 0;
    this.pitchesSeen = 0;
    this.strikes = 0;
    this.outs = 0;
    this.score = 0;
    this.hits = 0;
    this.homeRuns = 0;
    this.singles = 0;
    this.doubles = 0;
    this.triples = 0;
    this.strikeouts = 0;
    this.swings = 0;
    this.perfects = 0;
    this.longestHit = 0;
    this.holdMs = 0;
    this.resumeStatus = 'idle';
    this.lastContactQuality = 0;
    this.events = [];
  }

  private throwNextPitch(): void {
    this.pitchesSeen += 1;
    const pitch = createPitch(this.random);
    this.pitch = pitch;
    this.pitchElapsedMs = 0;
    this.lastPlay = null;
    this.lastSwing = null;
    this.lastLanding = null;
    this.lastTrajectory = [];
    this.lastContactQuality = 0;
    this.events.push({ type: 'pitch', pitch, pitchNumber: this.pitchesSeen });
  }

  private resolveTake(): void {
    if (!this.pitch) return;
    const play = this.pitch.inZone
      ? makePlay('strike', { detail: '正中好球带 · 站着不动' })
      : makePlay('ball', { detail: '偏出好球带' });
    this.pitch = null;
    this.pitchElapsedMs = 0;
    this.settle(play);
  }

  /**
   * Applies a resolved play to the counts, emits it and starts the feedback hold.
   * Hits and outs end the at-bat and clear the strike count; fouls add a strike until
   * there are two, and a third strike becomes a strikeout play.
   */
  private settle(play: PlayResult): void {
    const finalPlay = this.applyPlay(play);
    finalPlay.timing = this.lastSwing ? this.lastSwing.tier : null;
    this.lastPlay = finalPlay;
    this.status = 'swinging';
    this.holdMs = RESULT_HOLD_MS;
    this.events.push({ type: 'result', play: finalPlay, pitchNumber: this.pitchesSeen });
  }

  private applyPlay(play: PlayResult): PlayResult {
    switch (play.kind) {
      case 'single':
      case 'double':
      case 'triple':
      case 'homerun': {
        this.score += play.points;
        this.hits += 1;
        if (play.kind === 'single') this.singles += 1;
        if (play.kind === 'double') this.doubles += 1;
        if (play.kind === 'triple') this.triples += 1;
        if (play.kind === 'homerun') this.homeRuns += 1;
        if (play.distance > this.longestHit) this.longestHit = play.distance;
        this.strikes = 0;
        return play;
      }
      case 'out': {
        this.registerOut();
        return play;
      }
      case 'foul': {
        if (this.strikes < STRIKES_PER_OUT - 1) this.strikes += 1;
        return play;
      }
      case 'miss':
      case 'strike': {
        this.strikes += 1;
        if (this.strikes >= STRIKES_PER_OUT) {
          this.strikes = 0;
          this.registerOut();
          this.strikeouts += 1;
          return makePlay('strikeout', {
            detail: play.detail ? `${play.detail} · 三振出局` : '三振出局',
          });
        }
        return play;
      }
      case 'ball':
      default:
        return play;
    }
  }

  private registerOut(): void {
    this.outs += 1;
    this.strikes = 0;
  }

  private advance(): void {
    if (this.outs >= OUTS_PER_ROUND || this.pitchesSeen >= this.pitchesPerRound) {
      this.status = 'finished';
      this.pitch = null;
      this.flight = null;
      this.events.push({ type: 'game-over', summary: this.getSummary() });
      return;
    }
    this.status = 'pitching';
    this.throwNextPitch();
  }
}
