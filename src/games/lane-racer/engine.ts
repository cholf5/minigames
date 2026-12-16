/**
 * Pure rules for Lane Racer (霓虹车道).
 *
 * The track is a fixed logical 540×960 portrait field. The renderer scales and centres it
 * uniformly, so desktop, portrait phone and short landscape windows never stretch the road.
 * No DOM, timer or audio APIs are used here: the run advances by clamped delta time with
 * fixed sub-steps, and every random decision goes through an injectable RNG, so the rules
 * stay unit-testable in Node.
 *
 * Rules:
 * - The player car drives up the highway automatically; only lane changes are controlled.
 *   The highway starts with 3 lanes and widens to 4 and 5 lanes as the distance grows.
 * - Traffic falls back toward the player at different speeds: sedans, coupes, vans and wide
 *   trucks. Some cars weave into a neighbouring lane while they approach.
 * - Speed grows with distance from SPEED_START to SPEED_MAX. A run ends on the first
 *   collision. Passing a car very closely scores a graze bonus (once per car).
 * - Score = whole metres travelled + graze bonuses. The board freezes while paused.
 */

export const FIELD_WIDTH = 540;
export const FIELD_HEIGHT = 960;

/** Distance from the field edge to the road surface. */
export const ROAD_MARGIN = 52;
export const ROAD_LEFT = ROAD_MARGIN;
export const ROAD_WIDTH = FIELD_WIDTH - ROAD_MARGIN * 2;

export const PLAYER_Y = 762;
export const PLAYER_WIDTH = 56;
export const PLAYER_HEIGHT = 112;
/** Logical units per second the car slides between lane centres. */
export const PLAYER_LATERAL_SPEED = 1450;

export const LANES_START = 3;
export const LANES_MID = 4;
export const LANES_MAX = 5;
/** Distance (in displayed metres) at which the highway gains a lane. */
export const LANE_UP_DISTANCES: readonly number[] = [0, 450, 1400];

export const SPEED_START = 545;
export const SPEED_MAX = 1345;
/** Added speed per logical unit travelled (≈ +8 km/h per second at the start). */
export const SPEED_GROWTH = 0.018;
/** World units per displayed metre. */
export const METERS_PER_UNIT = 0.05;
export const SPEED_KMH_PER_UNIT = METERS_PER_UNIT * 3.6;

/** Largest frame delta accepted by one `update` call, in seconds. */
export const MAX_FRAME_DT = 0.05;
/** Physics / collision sub-step; keeps fast traffic from tunnelling through the player. */
export const MAX_SUBSTEP = 0.008;

/** Seconds before the first traffic appears. */
export const INITIAL_SPAWN_DELAY = 1.15;
export const GRAZE_MARGIN = 17;
export const GRAZE_POINTS = 20;

export const MAX_STAGE = 6;
/** Distance (metres) at which each difficulty segment begins. */
export const STAGE_DISTANCES: readonly number[] = [0, 350, 850, 1450, 2200, 3100];

export type LaneRacerStatus = 'idle' | 'playing' | 'paused' | 'finished';
export type TrafficKind = 'sedan' | 'coupe' | 'van' | 'truck';

export const TRAFFIC_KINDS: readonly TrafficKind[] = ['sedan', 'coupe', 'van', 'truck'];

export interface TrafficMetrics {
  width: number;
  length: number;
}

export const TRAFFIC_METRICS: Readonly<Record<TrafficKind, TrafficMetrics>> = {
  sedan: { width: 54, length: 104 },
  coupe: { width: 58, length: 110 },
  van: { width: 62, length: 134 },
  truck: { width: 74, length: 196 },
};

export interface PlayerState {
  /** Target lane index; `x` eases toward this lane's centre. */
  lane: number;
  /** Continuous centre X in logical coordinates. */
  x: number;
  y: number;
}

export interface Traffic {
  id: number;
  kind: TrafficKind;
  lane: number;
  targetLane: number;
  x: number;
  y: number;
  /** Forward speed in logical units per second (always slower than the player). */
  speed: number;
  width: number;
  length: number;
  lateralSpeed: number;
  /** True once the player has grazed this car, so each car scores once. */
  grazed: boolean;
  age: number;
}

export type TrafficDraft = Omit<Traffic, 'id' | 'grazed' | 'age'>;

export interface RunSummary {
  score: number;
  /** Whole displayed metres travelled. */
  distance: number;
  grazes: number;
  time: number;
  /** Highest speed shown in the HUD, in km/h. */
  topSpeedKmh: number;
  lanes: number;
}

export interface LaneRacerState {
  status: LaneRacerStatus;
  /** Survived run time in seconds. */
  time: number;
  /** Travelled logical units. */
  distance: number;
  /** Current forward speed in logical units per second. */
  speed: number;
  topSpeed: number;
  stage: number;
  lanes: number;
  player: PlayerState;
  traffic: Traffic[];
  grazes: number;
  grazePoints: number;
  spawnTimer: number;
  nextId: number;
}

export type LaneRacerEvent =
  | { type: 'stage-up'; stage: number; lanes: number }
  | { type: 'graze'; x: number; y: number; points: number }
  | { type: 'hit'; x: number; y: number; kind: TrafficKind }
  | { type: 'game-over'; summary: RunSummary };

export interface TrafficSpawnContext {
  stage: number;
  lanes: number;
  /** Current player speed in logical units per second. */
  speed: number;
  /** Lanes that already have traffic near the top of the screen. */
  occupiedLanes: readonly number[];
  /** Injectable random source in [0, 1). */
  rng: () => number;
}

export interface LaneRacerEngineOptions {
  /** Injectable random source in [0, 1); defaults to Math.random. */
  rng?: () => number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampInt(value: number, min: number, max: number): number {
  return Math.round(clamp(value, min, max));
}

/** Width of one lane for a lane count. */
export function laneWidth(laneCount: number): number {
  const count = clampInt(Number.isFinite(laneCount) ? laneCount : LANES_START, 1, LANES_MAX);
  return ROAD_WIDTH / count;
}

/** Centre X of a lane, clamped to the valid range. */
export function laneCenter(laneCount: number, lane: number): number {
  const count = clampInt(Number.isFinite(laneCount) ? laneCount : LANES_START, 1, LANES_MAX);
  const index = clampInt(Number.isFinite(lane) ? lane : 0, 0, count - 1);
  const width = ROAD_WIDTH / count;
  return ROAD_LEFT + width * (index + 0.5);
}

/** Clamps a lane index into a lane count. */
export function clampLane(laneCount: number, lane: number): number {
  const count = clampInt(Number.isFinite(laneCount) ? laneCount : LANES_START, 1, LANES_MAX);
  return clampInt(Number.isFinite(lane) ? lane : 0, 0, count - 1);
}

/** Nearest lane index for a continuous X coordinate. */
export function nearestLane(laneCount: number, x: number): number {
  const count = clampInt(Number.isFinite(laneCount) ? laneCount : LANES_START, 1, LANES_MAX);
  const width = ROAD_WIDTH / count;
  const safeX = Number.isFinite(x) ? x : ROAD_LEFT + ROAD_WIDTH / 2;
  return clampInt(Math.floor((safeX - ROAD_LEFT) / width), 0, count - 1);
}

/** Keeps a lane balanced when the highway widens: 3 → 4 → 5 lanes. */
export function remapLane(oldLane: number, oldCount: number, newCount: number): number {
  const from = clampInt(Number.isFinite(oldCount) ? oldCount : LANES_START, 1, LANES_MAX);
  const to = clampInt(Number.isFinite(newCount) ? newCount : LANES_START, 1, LANES_MAX);
  const lane = clampLane(from, oldLane);
  if (from === to || from <= 1) return clampLane(to, lane);
  return clampLane(to, Math.round((lane / (from - 1)) * (to - 1)));
}

/** Lane count for a travelled distance in displayed metres. */
export function lanesForDistance(distanceMeters: number): number {
  const meters = Number.isFinite(distanceMeters) ? Math.max(0, distanceMeters) : 0;
  if (meters >= LANE_UP_DISTANCES[2]!) return LANES_MAX;
  if (meters >= LANE_UP_DISTANCES[1]!) return LANES_MID;
  return LANES_START;
}

export function clampStage(stage: number): number {
  if (!Number.isFinite(stage)) return 1;
  return Math.min(MAX_STAGE, Math.max(1, Math.floor(stage)));
}

/** Difficulty segment for a distance in displayed metres. */
export function stageForDistance(distanceMeters: number): number {
  const meters = Number.isFinite(distanceMeters) ? Math.max(0, distanceMeters) : 0;
  let stage = 1;
  for (let index = 1; index < STAGE_DISTANCES.length; index += 1) {
    if (meters >= STAGE_DISTANCES[index]!) stage = index + 1;
  }
  return stage;
}

/** Forward speed for travelled logical units: linear growth, capped at SPEED_MAX. */
export function speedForDistance(distance: number): number {
  const safe = Number.isFinite(distance) ? Math.max(0, distance) : 0;
  return Math.min(SPEED_MAX, SPEED_START + safe * SPEED_GROWTH);
}

/** Converts a logical speed into the km/h figure shown in the HUD. */
export function speedKmh(speed: number): number {
  const safe = Number.isFinite(speed) ? Math.max(0, speed) : 0;
  return Math.round(safe * SPEED_KMH_PER_UNIT);
}

/** Seconds between traffic spawns for a stage; trucks get denser and gaps shrink. */
export function spawnInterval(stage: number): number {
  return Math.max(0.5, 1.16 - (clampStage(stage) - 1) * 0.12);
}

/** Relative spawn weights for each traffic kind at a stage. Each row sums to 100. */
export function trafficWeights(stage: number): Record<TrafficKind, number> {
  switch (clampStage(stage)) {
    case 1:
      return { sedan: 100, coupe: 0, van: 0, truck: 0 };
    case 2:
      return { sedan: 68, coupe: 32, van: 0, truck: 0 };
    case 3:
      return { sedan: 48, coupe: 30, van: 22, truck: 0 };
    case 4:
      return { sedan: 34, coupe: 28, van: 22, truck: 16 };
    case 5:
      return { sedan: 26, coupe: 26, van: 22, truck: 26 };
    default:
      return { sedan: 22, coupe: 24, van: 22, truck: 32 };
  }
}

/** Picks a traffic kind with one weighted RNG draw. */
export function pickTrafficKind(stage: number, rng: () => number): TrafficKind {
  const weights = trafficWeights(stage);
  const entries = TRAFFIC_KINDS.filter((kind) => weights[kind] > 0).map((kind) => ({
    kind,
    weight: weights[kind],
  }));
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  if (total <= 0) return 'sedan';
  const draw = rng();
  let roll = clamp(Number.isFinite(draw) ? draw : 0, 0, 0.999999) * total;
  for (const entry of entries) {
    if (roll < entry.weight) return entry.kind;
    roll -= entry.weight;
  }
  return entries[entries.length - 1]!.kind;
}

/** Fraction of the player's speed a traffic kind keeps; trucks are the slowest. */
export function trafficSpeedFactor(kind: TrafficKind): number {
  switch (kind) {
    case 'coupe':
      return 0.76;
    case 'sedan':
      return 0.64;
    case 'van':
      return 0.56;
    case 'truck':
      return 0.46;
    default:
      return 0.6;
  }
}

/**
 * Builds one traffic car at the top of the road. Returns null when every lane is already
 * blocked near the spawn line, so cars never stack on top of each other.
 */
export function generateTraffic(context: TrafficSpawnContext): TrafficDraft | null {
  const { rng } = context;
  const laneCount = clampInt(
    Number.isFinite(context.lanes) ? context.lanes : LANES_START,
    1,
    LANES_MAX,
  );
  const occupied = new Set(context.occupiedLanes.filter((lane) => Number.isFinite(lane)));
  const free: number[] = [];
  for (let lane = 0; lane < laneCount; lane += 1) {
    if (!occupied.has(lane)) free.push(lane);
  }
  if (free.length === 0) return null;

  const lane =
    free[Math.min(free.length - 1, Math.floor(clamp(rng(), 0, 0.999999) * free.length))]!;
  const kind = pickTrafficKind(context.stage, rng);
  const metrics = TRAFFIC_METRICS[kind];
  const playerSpeed = Number.isFinite(context.speed) ? Math.max(120, context.speed) : SPEED_START;
  const jitter = (clamp(rng(), 0, 0.999999) - 0.5) * 0.06;
  const factor = clamp(trafficSpeedFactor(kind) + jitter, 0.34, 0.86);
  const speed = Math.min(playerSpeed * 0.88, Math.max(140, playerSpeed * factor));

  let targetLane = lane;
  if (context.stage >= 2 && rng() < 0.22) {
    const options = [lane - 1, lane + 1].filter(
      (candidate) => candidate >= 0 && candidate < laneCount && !occupied.has(candidate),
    );
    if (options.length > 0) {
      targetLane = options[Math.min(options.length - 1, Math.floor(rng() * options.length))]!;
    }
  }

  return {
    kind,
    lane,
    targetLane,
    x: laneCenter(laneCount, lane),
    y: -metrics.length / 2 - 24 - rng() * 100,
    speed,
    width: metrics.width,
    length: metrics.length,
    lateralSpeed: 70 + rng() * 80,
  };
}

function makeState(): LaneRacerState {
  const lanes = LANES_START;
  return {
    status: 'idle',
    time: 0,
    distance: 0,
    speed: SPEED_START,
    topSpeed: SPEED_START,
    stage: 1,
    lanes,
    player: {
      lane: Math.floor(lanes / 2),
      x: laneCenter(lanes, Math.floor(lanes / 2)),
      y: PLAYER_Y,
    },
    traffic: [],
    grazes: 0,
    grazePoints: 0,
    spawnTimer: INITIAL_SPAWN_DELAY,
    nextId: 1,
  };
}

/** Player collision box (top-left origin), inset slightly so paint-scraping is fair. */
export function playerBox(state: LaneRacerState): Box {
  return {
    x: state.player.x - PLAYER_WIDTH / 2 + 3,
    y: PLAYER_Y - PLAYER_HEIGHT / 2 + 3,
    w: PLAYER_WIDTH - 6,
    h: PLAYER_HEIGHT - 6,
  };
}

/** Traffic collision box (top-left origin), inset slightly for the same reason. */
export function trafficBox(traffic: Traffic): Box {
  return {
    x: traffic.x - traffic.width / 2 + 2,
    y: traffic.y - traffic.length / 2 + 2,
    w: traffic.width - 4,
    h: traffic.length - 4,
  };
}

export function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** True when two boxes are within `margin` of each other on both axes. */
export function boxesNear(a: Box, b: Box, margin: number): boolean {
  const pad = Math.max(0, Number.isFinite(margin) ? margin : 0);
  return (
    a.x - pad < b.x + b.w && a.x + a.w + pad > b.x && a.y - pad < b.y + b.h && a.y + a.h + pad > b.y
  );
}

export class LaneRacerEngine {
  private readonly rng: () => number;
  readonly state: LaneRacerState;

  constructor(options: LaneRacerEngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.state = makeState();
  }

  /** Returns to the idle screen. */
  reset(): void {
    const fresh = makeState();
    Object.assign(this.state, fresh);
    this.state.traffic = [];
  }

  /** Begins a run from idle or finished. Returns false while a run is live. */
  start(): boolean {
    if (this.state.status === 'playing' || this.state.status === 'paused') return false;
    this.reset();
    this.state.status = 'playing';
    return true;
  }

  /** Resets and immediately starts a fresh run (restart button / R). */
  restart(): boolean {
    this.reset();
    this.state.status = 'playing';
    return true;
  }

  pause(): boolean {
    if (this.state.status !== 'playing') return false;
    this.state.status = 'paused';
    return true;
  }

  resume(): boolean {
    if (this.state.status !== 'paused') return false;
    this.state.status = 'playing';
    return true;
  }

  get status(): LaneRacerStatus {
    return this.state.status;
  }

  get player(): PlayerState {
    return this.state.player;
  }

  get speedKmh(): number {
    return speedKmh(this.state.speed);
  }

  get distanceMeters(): number {
    return Math.floor(this.state.distance * METERS_PER_UNIT);
  }

  /** Whole metres travelled plus graze bonuses. */
  get score(): number {
    return this.distanceMeters + this.state.grazePoints;
  }

  /** Changes one lane, clamped at the road edges. Returns whether the car moved. */
  changeLane(direction: number): boolean {
    if (this.state.status !== 'playing') return false;
    const dir = direction < 0 ? -1 : direction > 0 ? 1 : 0;
    if (dir === 0) return false;
    const next = this.state.player.lane + dir;
    if (next < 0 || next >= this.state.lanes) return false;
    this.state.player.lane = next;
    return true;
  }

  /** Advances the run, returning the events that happened this frame. */
  update(delta: number): LaneRacerEvent[] {
    const events: LaneRacerEvent[] = [];
    if (this.state.status !== 'playing') return events;
    const dt = clamp(Number.isFinite(delta) ? delta : 0, 0, MAX_FRAME_DT);
    if (dt <= 0) return events;

    let remaining = dt;
    while (remaining > 1e-6) {
      const step = Math.min(remaining, MAX_SUBSTEP);
      this.step(step, events);
      remaining -= step;
      if (this.state.status !== 'playing') break;
    }
    return events;
  }

  private step(dt: number, events: LaneRacerEvent[]): void {
    const state = this.state;

    state.time += dt;
    state.speed = speedForDistance(state.distance);
    state.distance += state.speed * dt;
    state.topSpeed = Math.max(state.topSpeed, state.speed);

    const meters = this.distanceMeters;
    const stage = stageForDistance(meters);
    const lanes = lanesForDistance(meters);
    if (stage !== state.stage || lanes !== state.lanes) {
      if (lanes !== state.lanes) this.widenRoad(lanes);
      state.stage = stage;
      state.lanes = lanes;
      events.push({ type: 'stage-up', stage, lanes });
    }

    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      this.spawnTraffic();
      state.spawnTimer = spawnInterval(state.stage) * (0.82 + this.rng() * 0.45);
    }

    this.movePlayer(dt);
    this.moveTraffic(dt);
    this.resolveCollisions(events);
    if (state.status !== 'playing') return;
    this.cleanup();
  }

  /** Re-balances lane indices after the highway widens, keeping the cars' X positions. */
  private widenRoad(lanes: number): void {
    const state = this.state;
    const old = state.lanes;
    if (lanes === old) return;
    state.player.lane = remapLane(state.player.lane, old, lanes);
    for (const traffic of state.traffic) {
      traffic.lane = remapLane(traffic.lane, old, lanes);
      traffic.targetLane = remapLane(traffic.targetLane, old, lanes);
    }
  }

  private spawnTraffic(): void {
    const state = this.state;
    const occupied = new Set(
      state.traffic.filter((traffic) => traffic.y < 480).map((traffic) => traffic.lane),
    );
    const count = state.stage >= 4 && this.rng() < 0.4 ? 2 : 1;
    for (let index = 0; index < count; index += 1) {
      const draft = generateTraffic({
        stage: state.stage,
        lanes: state.lanes,
        speed: state.speed,
        occupiedLanes: [...occupied],
        rng: this.rng,
      });
      if (!draft) return;
      occupied.add(draft.lane);
      state.traffic.push({
        ...draft,
        id: this.nextId(),
        grazed: false,
        age: 0,
      });
    }
  }

  private nextId(): number {
    const id = this.state.nextId;
    this.state.nextId += 1;
    return id;
  }

  private movePlayer(dt: number): void {
    const state = this.state;
    const target = laneCenter(state.lanes, state.player.lane);
    const dx = target - state.player.x;
    const step = PLAYER_LATERAL_SPEED * dt;
    if (Math.abs(dx) <= step || Math.abs(dx) < 0.01) {
      state.player.x = target;
    } else {
      state.player.x += Math.sign(dx) * step;
    }
  }

  private moveTraffic(dt: number): void {
    const state = this.state;
    for (const traffic of state.traffic) {
      traffic.age += dt;
      const closing = state.speed - traffic.speed;
      traffic.y += closing * dt;
      const target = laneCenter(state.lanes, traffic.targetLane);
      const dx = target - traffic.x;
      const step = traffic.lateralSpeed * dt;
      if (Math.abs(dx) <= step) {
        traffic.x = target;
      } else {
        traffic.x += Math.sign(dx) * step;
      }
    }
  }

  private resolveCollisions(events: LaneRacerEvent[]): void {
    const state = this.state;
    const player = playerBox(state);
    for (const traffic of state.traffic) {
      const box = trafficBox(traffic);
      if (boxesOverlap(player, box)) {
        state.status = 'finished';
        events.push({
          type: 'hit',
          x: traffic.x,
          y: traffic.y,
          kind: traffic.kind,
        });
        events.push({ type: 'game-over', summary: this.summary() });
        return;
      }
      if (!traffic.grazed && boxesNear(player, box, GRAZE_MARGIN)) {
        traffic.grazed = true;
        state.grazes += 1;
        state.grazePoints += GRAZE_POINTS;
        events.push({
          type: 'graze',
          x: traffic.x,
          y: traffic.y,
          points: GRAZE_POINTS,
        });
      }
    }
  }

  private cleanup(): void {
    const state = this.state;
    state.traffic = state.traffic.filter(
      (traffic) => traffic.y - traffic.length / 2 < FIELD_HEIGHT + 140,
    );
  }

  summary(): RunSummary {
    const state = this.state;
    return {
      score: this.score,
      distance: this.distanceMeters,
      grazes: state.grazes,
      time: state.time,
      topSpeedKmh: speedKmh(state.topSpeed),
      lanes: state.lanes,
    };
  }
}
