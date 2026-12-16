/**
 * Pure rules for Marble Tilt (滚珠平衡).
 *
 * The board is a fixed logical 1000×720 field. The canvas renderer scales it uniformly
 * and centres it, so desktop, portrait phone and landscape phone layouts all keep the
 * same physics. No DOM or timer APIs are used here: the engine advances by clamped delta
 * time with fixed sub-steps, and every rule stays unit-testable in Node.
 *
 * Rules:
 * - Tilting the table accelerates the marble; drag slows it down and the speed is capped.
 * - Walls and brass pegs bounce the marble with restitution.
 * - Falling into a trap hole fails the level; the marble is reset at the start point.
 * - Rolling into the jade goal hole clears the level, records the best time and unlocks
 *   the next level.
 */

export const FIELD_WIDTH = 1000;
export const FIELD_HEIGHT = 720;
export const BALL_RADIUS = 12;

/** Acceleration at full tilt, in logical units per second squared. */
export const TILT_ACCELERATION = 1100;
/** Exponential velocity drag per second; keeps the marble from gliding forever. */
export const TILT_DRAG = 1.3;
export const MAX_SPEED = 450;
export const STOP_SPEED = 4;

/** Largest frame delta accepted by one `update` call, in seconds. */
export const MAX_FRAME_DT = 0.05;
/** Physics sub-step; keeps the marble from tunnelling through thin walls. */
export const MAX_SUBSTEP = 1 / 240;

export const WALL_RESTITUTION = 0.58;
export const PEG_RESTITUTION = 0.72;
export const TANGENT_DAMPING = 0.12;
/** Impacts slower than this do not emit a bounce event (and therefore no sound). */
export const BOUNCE_MIN_SPEED = 70;

/** A trap catches the marble's centre inside this fraction of its radius. */
export const TRAP_CAPTURE_RATIO = 0.72;
/** The goal accepts the marble's centre inside this fraction of its radius. */
export const GOAL_CAPTURE_RATIO = 0.8;
export const FAIL_RETRY_DELAY = 1.05;

export const GOAL_RADIUS = 27;

export type MarbleStatus = 'idle' | 'playing' | 'paused' | 'finished';
/** Sub-phase of a live run: rolling, after a clear, or after a fall. */
export type MarblePhase = 'rolling' | 'cleared' | 'failed';

export interface MarbleWall {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MarblePeg {
  x: number;
  y: number;
  r: number;
}

export interface MarbleHole {
  x: number;
  y: number;
  r: number;
}

export interface MarbleLevel {
  id: string;
  name: string;
  start: { x: number; y: number };
  goal: { x: number; y: number; r: number };
  walls: readonly MarbleWall[];
  pegs: readonly MarblePeg[];
  traps: readonly MarbleHole[];
}

export interface MarbleProgress {
  /** Highest unlocked level index (0-based). */
  unlocked: number;
  /** Best completion time in seconds, keyed by level id. */
  bestTimes: Record<string, number>;
  /** How many level clears have been recorded. */
  clears: number;
}

export interface MarbleBall {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}

export interface MarbleClear {
  levelIndex: number;
  time: number;
  best: number;
  newRecord: boolean;
}

export interface MarbleState {
  status: MarbleStatus;
  phase: MarblePhase;
  levelIndex: number;
  /** Seconds spent on the current attempt (reset on a retry). */
  levelTime: number;
  /** Seconds spent since the run started (survives retries). */
  runTime: number;
  /** Countdown until an automatic retry after falling into a trap. */
  retryTimer: number;
  fails: number;
  ball: MarbleBall;
  tilt: { x: number; y: number };
  bestTime: number | null;
  lastClear: MarbleClear | null;
  progress: MarbleProgress;
}

export interface MarbleEngineOptions {
  levels?: readonly MarbleLevel[];
  progress?: MarbleProgress;
}

export type MarbleEvent =
  | { type: 'bounce'; x: number; y: number; speed: number; surface: 'wall' | 'peg' | 'edge' }
  | { type: 'goal'; x: number; y: number }
  | {
      type: 'cleared';
      levelIndex: number;
      time: number;
      best: number;
      newRecord: boolean;
      lastLevel: boolean;
    }
  | { type: 'fallen'; levelIndex: number; x: number; y: number; fails: number }
  | { type: 'retry'; levelIndex: number }
  | { type: 'all-clear'; totalTime: number };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTime(value: number): number {
  return Math.round(value * 100) / 100;
}

function pointDistance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

/** Clamps a tilt vector so keyboard, joystick and orientation input stay within unit length. */
export function clampTilt(x: number, y: number): { x: number; y: number } {
  const safeX = Number.isFinite(x) ? clamp(x, -1, 1) : 0;
  const safeY = Number.isFinite(y) ? clamp(y, -1, 1) : 0;
  const length = Math.hypot(safeX, safeY);
  if (length > 1) return { x: safeX / length, y: safeY / length };
  return { x: safeX, y: safeY };
}

export function defaultProgress(): MarbleProgress {
  return { unlocked: 0, bestTimes: {}, clears: 0 };
}

/** Best time for a level, or null when the level has never been cleared. */
export function bestTimeFor(progress: MarbleProgress, levelId: string): number | null {
  const value = progress.bestTimes[levelId];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Accepts anything that may have been stored (or written by an older build) and returns a
 * valid progress object. Unknown level ids, negative or non-finite times, oversized clears
 * and out-of-range unlocks are all dropped / clamped instead of throwing.
 */
export function sanitizeProgress(
  raw: unknown,
  levels: readonly MarbleLevel[] = LEVELS,
): MarbleProgress {
  const maxIndex = Math.max(0, levels.length - 1);
  if (!raw || typeof raw !== 'object') return defaultProgress();
  const record = raw as Record<string, unknown>;

  let unlocked = 0;
  if (typeof record.unlocked === 'number' && Number.isFinite(record.unlocked)) {
    unlocked = clamp(Math.floor(record.unlocked), 0, maxIndex);
  }

  const bestTimes: Record<string, number> = {};
  if (record.bestTimes && typeof record.bestTimes === 'object') {
    const source = record.bestTimes as Record<string, unknown>;
    for (const level of levels) {
      const value = source[level.id];
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        bestTimes[level.id] = roundTime(value);
      }
    }
  }

  let clears = 0;
  if (typeof record.clears === 'number' && Number.isFinite(record.clears)) {
    clears = clamp(Math.floor(record.clears), 0, Number.MAX_SAFE_INTEGER);
  }

  return { unlocked, bestTimes, clears };
}

export interface ClearRecord {
  progress: MarbleProgress;
  best: number;
  newRecord: boolean;
}

/**
 * Returns a new progress object after clearing a level. Pure: the input is never mutated,
 * so the game layer can persist the result and React state stays predictable.
 */
export function recordLevelClear(
  progress: MarbleProgress,
  level: MarbleLevel,
  levelIndex: number,
  time: number,
  levelCount: number = LEVELS.length,
): ClearRecord {
  const safe = Number.isFinite(time) ? Math.max(0.01, time) : 0.01;
  const rounded = roundTime(safe);
  const previous = bestTimeFor(progress, level.id);
  const best = previous === null ? rounded : Math.min(previous, rounded);
  const newRecord = previous === null || rounded < previous;
  const maxIndex = Math.max(0, levelCount - 1);
  const unlocked = Math.max(progress.unlocked, clamp(levelIndex + 1, 0, maxIndex));
  return {
    progress: {
      unlocked,
      bestTimes: { ...progress.bestTimes, [level.id]: best },
      clears: progress.clears + 1,
    },
    best,
    newRecord,
  };
}

/**
 * Static sanity check for a level definition. Returns human-readable issues; an empty
 * array means the level is structurally valid. Path connectivity is covered by tests.
 */
export function validateLevel(level: MarbleLevel): string[] {
  const issues: string[] = [];
  const insideBoard = (x: number, y: number, margin: number): boolean =>
    x >= margin && x <= FIELD_WIDTH - margin && y >= margin && y <= FIELD_HEIGHT - margin;

  if (!level.id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(level.id)) {
    issues.push('关卡 id 必须是小写 kebab-case');
  }
  if (!level.name.trim()) issues.push('关卡名称不能为空');
  if (!insideBoard(level.start.x, level.start.y, BALL_RADIUS + 2)) {
    issues.push('起点越界或离边界太近');
  }
  if (!insideBoard(level.goal.x, level.goal.y, level.goal.r) || !(level.goal.r > BALL_RADIUS)) {
    issues.push('目标洞越界或半径过小');
  }

  const rectDistance = (x: number, y: number, wall: MarbleWall): number => {
    const dx = Math.max(wall.x - x, 0, x - (wall.x + wall.w));
    const dy = Math.max(wall.y - y, 0, y - (wall.y + wall.h));
    return Math.hypot(dx, dy);
  };

  for (const wall of level.walls) {
    if (!(wall.w > 0) || !(wall.h > 0)) {
      issues.push('墙体尺寸必须为正');
      continue;
    }
    if (
      wall.x < 0 ||
      wall.y < 0 ||
      wall.x + wall.w > FIELD_WIDTH ||
      wall.y + wall.h > FIELD_HEIGHT
    ) {
      issues.push('墙体超出场地范围');
    }
  }

  for (const peg of level.pegs) {
    if (!(peg.r > 0)) {
      issues.push('障碍柱半径必须为正');
      continue;
    }
    if (!insideBoard(peg.x, peg.y, peg.r)) issues.push('障碍柱越界');
  }

  for (const trap of level.traps) {
    if (!(trap.r > 0)) {
      issues.push('陷阱洞半径必须为正');
      continue;
    }
    if (!insideBoard(trap.x, trap.y, trap.r)) {
      issues.push('陷阱洞越界');
      continue;
    }
    if (pointDistance(level.start.x, level.start.y, trap.x, trap.y) < trap.r + BALL_RADIUS + 8) {
      issues.push('陷阱洞离起点太近');
    }
    if (pointDistance(level.goal.x, level.goal.y, trap.x, trap.y) < trap.r + level.goal.r + 8) {
      issues.push('陷阱洞与目标洞重叠');
    }
    for (const peg of level.pegs) {
      if (pointDistance(peg.x, peg.y, trap.x, trap.y) < peg.r + trap.r + 2) {
        issues.push('陷阱洞与障碍柱重叠');
      }
    }
  }

  for (const wall of level.walls) {
    if (rectDistance(level.start.x, level.start.y, wall) < BALL_RADIUS + 2) {
      issues.push('起点与墙体重叠');
    }
    if (rectDistance(level.goal.x, level.goal.y, wall) < level.goal.r + BALL_RADIUS) {
      issues.push('目标洞与墙体重叠');
    }
  }

  for (const peg of level.pegs) {
    if (pointDistance(level.start.x, level.start.y, peg.x, peg.y) < peg.r + BALL_RADIUS + 2) {
      issues.push('起点与障碍柱重叠');
    }
    if (
      pointDistance(level.goal.x, level.goal.y, peg.x, peg.y) <
      level.goal.r + peg.r + BALL_RADIUS
    ) {
      issues.push('目标洞与障碍柱重叠');
    }
  }

  return issues;
}

export const LEVELS: readonly MarbleLevel[] = [
  {
    id: 'first-tilt',
    name: '初次倾斜',
    start: { x: 110, y: 610 },
    goal: { x: 870, y: 110, r: GOAL_RADIUS },
    walls: [
      { x: 330, y: 0, w: 30, h: 400 },
      { x: 640, y: 320, w: 30, h: 400 },
    ],
    pegs: [{ x: 520, y: 560, r: 24 }],
    traps: [
      { x: 480, y: 460, r: 19 },
      { x: 760, y: 590, r: 19 },
    ],
  },
  {
    id: 'peg-garden',
    name: '绕柱花园',
    start: { x: 110, y: 110 },
    goal: { x: 890, y: 610, r: GOAL_RADIUS },
    walls: [
      { x: 470, y: 0, w: 30, h: 250 },
      { x: 470, y: 470, w: 30, h: 250 },
    ],
    pegs: [
      { x: 250, y: 360, r: 30 },
      { x: 750, y: 360, r: 30 },
      { x: 640, y: 610, r: 26 },
    ],
    traps: [
      { x: 500, y: 120, r: 19 },
      { x: 420, y: 620, r: 19 },
      { x: 120, y: 400, r: 19 },
    ],
  },
  {
    id: 'serpentine',
    name: 'S 形回廊',
    start: { x: 110, y: 660 },
    goal: { x: 880, y: 90, r: GOAL_RADIUS },
    walls: [
      { x: 0, y: 180, w: 720, h: 28 },
      { x: 280, y: 400, w: 720, h: 28 },
      { x: 0, y: 590, w: 720, h: 28 },
    ],
    pegs: [{ x: 500, y: 300, r: 24 }],
    traps: [
      { x: 450, y: 520, r: 19 },
      { x: 880, y: 300, r: 19 },
      { x: 150, y: 90, r: 19 },
    ],
  },
  {
    id: 'trap-corridor',
    name: '陷阱回廊',
    start: { x: 80, y: 360 },
    goal: { x: 920, y: 360, r: GOAL_RADIUS },
    walls: [
      { x: 360, y: 0, w: 28, h: 240 },
      { x: 360, y: 480, w: 28, h: 240 },
      { x: 640, y: 0, w: 28, h: 240 },
      { x: 640, y: 480, w: 28, h: 240 },
    ],
    pegs: [{ x: 500, y: 300, r: 26 }],
    traps: [
      { x: 250, y: 160, r: 19 },
      { x: 250, y: 560, r: 19 },
      { x: 500, y: 120, r: 19 },
      { x: 500, y: 600, r: 19 },
      { x: 750, y: 160, r: 19 },
      { x: 750, y: 560, r: 19 },
    ],
  },
  {
    id: 'crossroads',
    name: '十字路口',
    start: { x: 100, y: 100 },
    goal: { x: 900, y: 620, r: GOAL_RADIUS },
    walls: [
      { x: 478, y: 0, w: 30, h: 260 },
      { x: 478, y: 460, w: 30, h: 260 },
      { x: 0, y: 330, w: 400, h: 30 },
      { x: 600, y: 330, w: 400, h: 30 },
    ],
    pegs: [
      { x: 300, y: 520, r: 24 },
      { x: 700, y: 200, r: 24 },
    ],
    traps: [
      { x: 200, y: 200, r: 19 },
      { x: 800, y: 200, r: 19 },
      { x: 200, y: 600, r: 19 },
      { x: 800, y: 600, r: 19 },
    ],
  },
  {
    id: 'needle-gates',
    name: '针孔走廊',
    start: { x: 100, y: 650 },
    goal: { x: 920, y: 90, r: GOAL_RADIUS },
    walls: [
      { x: 250, y: 0, w: 28, h: 520 },
      { x: 500, y: 200, w: 28, h: 520 },
      { x: 750, y: 0, w: 28, h: 520 },
    ],
    pegs: [
      { x: 375, y: 600, r: 24 },
      { x: 625, y: 120, r: 24 },
      { x: 875, y: 600, r: 24 },
    ],
    traps: [
      { x: 370, y: 120, r: 19 },
      { x: 620, y: 620, r: 19 },
      { x: 850, y: 300, r: 19 },
    ],
  },
  {
    id: 'double-ring',
    name: '双环试炼',
    start: { x: 100, y: 620 },
    goal: { x: 500, y: 360, r: 30 },
    walls: [],
    pegs: Array.from({ length: 16 }, (_, index) => {
      if (index === 0) return null;
      const angle = (index / 16) * Math.PI * 2;
      return {
        x: Math.round(500 + Math.cos(angle) * 170),
        y: Math.round(360 + Math.sin(angle) * 170),
        r: 26,
      };
    }).filter((peg): peg is MarblePeg => peg !== null),
    traps: [
      { x: 260, y: 180, r: 19 },
      { x: 260, y: 540, r: 19 },
      { x: 760, y: 180, r: 19 },
      { x: 760, y: 540, r: 19 },
    ],
  },
  {
    id: 'comb-maze',
    name: '蜂巢迷阵',
    start: { x: 100, y: 650 },
    goal: { x: 900, y: 80, r: GOAL_RADIUS },
    walls: [
      { x: 0, y: 150, w: 760, h: 26 },
      { x: 240, y: 330, w: 760, h: 26 },
      { x: 0, y: 510, w: 760, h: 26 },
    ],
    pegs: [
      { x: 520, y: 240, r: 24 },
      { x: 380, y: 420, r: 24 },
      { x: 620, y: 600, r: 24 },
    ],
    traps: [
      { x: 420, y: 640, r: 19 },
      { x: 600, y: 240, r: 19 },
      { x: 340, y: 240, r: 19 },
      { x: 860, y: 420, r: 19 },
    ],
  },
  {
    id: 'final-trial',
    name: '终局试炼',
    start: { x: 110, y: 640 },
    goal: { x: 880, y: 100, r: GOAL_RADIUS },
    walls: [
      { x: 180, y: 0, w: 26, h: 380 },
      { x: 180, y: 560, w: 26, h: 160 },
      { x: 380, y: 180, w: 26, h: 540 },
      { x: 580, y: 0, w: 26, h: 420 },
      { x: 780, y: 260, w: 26, h: 460 },
    ],
    pegs: [
      { x: 300, y: 250, r: 22 },
      { x: 520, y: 520, r: 22 },
      { x: 700, y: 200, r: 22 },
    ],
    traps: [
      { x: 280, y: 470, r: 19 },
      { x: 480, y: 120, r: 19 },
      { x: 700, y: 500, r: 19 },
      { x: 880, y: 400, r: 19 },
    ],
  },
];

function createBall(level: MarbleLevel): MarbleBall {
  return {
    x: level.start.x,
    y: level.start.y,
    vx: 0,
    vy: 0,
    radius: BALL_RADIUS,
  };
}

function createState(levels: readonly MarbleLevel[], progress: MarbleProgress): MarbleState {
  const first = levels[0]!;
  return {
    status: 'idle',
    phase: 'rolling',
    levelIndex: 0,
    levelTime: 0,
    runTime: 0,
    retryTimer: 0,
    fails: 0,
    ball: createBall(first),
    tilt: { x: 0, y: 0 },
    bestTime: bestTimeFor(progress, first.id),
    lastClear: null,
    progress,
  };
}

export class MarbleTiltEngine {
  private readonly levels: readonly MarbleLevel[];
  state: MarbleState;

  constructor(options: MarbleEngineOptions = {}) {
    this.levels = options.levels && options.levels.length > 0 ? options.levels : LEVELS;
    const progress = sanitizeProgress(options.progress ?? defaultProgress(), this.levels);
    this.state = createState(this.levels, progress);
  }

  get level(): MarbleLevel {
    return this.levels[this.state.levelIndex] ?? this.levels[0]!;
  }

  get levelCount(): number {
    return this.levels.length;
  }

  get status(): MarbleStatus {
    return this.state.status;
  }

  get phase(): MarblePhase {
    return this.state.phase;
  }

  get progress(): MarbleProgress {
    return this.state.progress;
  }

  get isLastLevel(): boolean {
    return this.state.levelIndex >= this.levels.length - 1;
  }

  /** Replaces the stored progress, e.g. after the settings centre clears local data. */
  loadProgress(progress: MarbleProgress): void {
    this.state.progress = sanitizeProgress(progress, this.levels);
    this.state.bestTime = bestTimeFor(this.state.progress, this.level.id);
  }

  /** Starts a run at the requested level (defaults to the highest unlocked level). */
  start(levelIndex: number = this.state.progress.unlocked): boolean {
    if (this.state.status === 'playing' && this.state.phase === 'rolling') return false;
    const maxIndex = Math.max(0, this.levels.length - 1);
    const index = clamp(Math.floor(levelIndex), 0, maxIndex);
    this.state.status = 'playing';
    this.state.levelIndex = index;
    this.state.runTime = 0;
    this.state.fails = 0;
    this.state.lastClear = null;
    this.state.tilt = { x: 0, y: 0 };
    this.resetLevel();
    return true;
  }

  /** Resets the current level; keeps the run timer and progress. */
  restartLevel(): boolean {
    if (this.state.status !== 'playing') return false;
    this.state.lastClear = null;
    this.resetLevel();
    return true;
  }

  /** Advances to the next level after a clear. Returns false on the final level. */
  nextLevel(): boolean {
    if (this.state.status !== 'playing' || this.state.phase !== 'cleared') return false;
    if (this.isLastLevel) return false;
    this.state.levelIndex += 1;
    this.state.lastClear = null;
    this.resetLevel();
    return true;
  }

  pause(): boolean {
    if (this.state.status !== 'playing') return false;
    this.state.status = 'paused';
    this.state.tilt = { x: 0, y: 0 };
    return true;
  }

  resume(): boolean {
    if (this.state.status !== 'paused') return false;
    this.state.status = 'playing';
    return true;
  }

  /** Sets the tilt vector; non-finite values are ignored. */
  setTilt(x: number, y: number): void {
    this.state.tilt = clampTilt(x, y);
  }

  clearTilt(): void {
    this.state.tilt = { x: 0, y: 0 };
  }

  /** Advances the run, returning the events that happened this frame. */
  update(delta: number): MarbleEvent[] {
    const events: MarbleEvent[] = [];
    if (this.state.status !== 'playing') return events;
    const dt = clamp(Number.isFinite(delta) ? delta : 0, 0, MAX_FRAME_DT);
    if (dt <= 0) return events;

    if (this.state.phase === 'failed') {
      this.state.retryTimer = Math.max(0, this.state.retryTimer - dt);
      if (this.state.retryTimer <= 0) {
        this.resetLevel();
        events.push({ type: 'retry', levelIndex: this.state.levelIndex });
      }
      return events;
    }

    if (this.state.phase !== 'rolling') return events;

    let remaining = dt;
    while (remaining > 1e-6) {
      const step = Math.min(remaining, MAX_SUBSTEP);
      this.step(step, events);
      remaining -= step;
      if (this.state.phase !== 'rolling') break;
    }
    return events;
  }

  private resetLevel(): void {
    const level = this.level;
    this.state.phase = 'rolling';
    this.state.levelTime = 0;
    this.state.retryTimer = 0;
    this.state.ball = createBall(level);
    this.state.tilt = { x: 0, y: 0 };
    this.state.bestTime = bestTimeFor(this.state.progress, level.id);
  }

  private step(dt: number, events: MarbleEvent[]): void {
    const state = this.state;
    const ball = state.ball;
    state.levelTime += dt;
    state.runTime += dt;

    ball.vx += state.tilt.x * TILT_ACCELERATION * dt;
    ball.vy += state.tilt.y * TILT_ACCELERATION * dt;

    const drag = Math.exp(-TILT_DRAG * dt);
    ball.vx *= drag;
    ball.vy *= drag;

    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > MAX_SPEED) {
      const scale = MAX_SPEED / speed;
      ball.vx *= scale;
      ball.vy *= scale;
    } else if (speed < STOP_SPEED && state.tilt.x === 0 && state.tilt.y === 0) {
      ball.vx = 0;
      ball.vy = 0;
    }

    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    for (let pass = 0; pass < 2; pass += 1) {
      this.resolveBoundary(events);
      for (const wall of this.level.walls) this.resolveWall(wall, events);
      for (const peg of this.level.pegs) this.resolvePeg(peg, events);
    }

    if (this.checkTraps(events)) return;
    this.checkGoal(events);
  }

  private resolveBoundary(events: MarbleEvent[]): void {
    const ball = this.state.ball;
    const radius = ball.radius;
    if (ball.x < radius) {
      ball.x = radius;
      if (ball.vx < 0) this.bounceVelocity(1, 0, -ball.vx, 'edge', events);
    } else if (ball.x > FIELD_WIDTH - radius) {
      ball.x = FIELD_WIDTH - radius;
      if (ball.vx > 0) this.bounceVelocity(-1, 0, ball.vx, 'edge', events);
    }
    if (ball.y < radius) {
      ball.y = radius;
      if (ball.vy < 0) this.bounceVelocity(0, 1, -ball.vy, 'edge', events);
    } else if (ball.y > FIELD_HEIGHT - radius) {
      ball.y = FIELD_HEIGHT - radius;
      if (ball.vy > 0) this.bounceVelocity(0, -1, ball.vy, 'edge', events);
    }
  }

  private resolveWall(wall: MarbleWall, events: MarbleEvent[]): void {
    const ball = this.state.ball;
    const closestX = clamp(ball.x, wall.x, wall.x + wall.w);
    const closestY = clamp(ball.y, wall.y, wall.y + wall.h);
    let dx = ball.x - closestX;
    let dy = ball.y - closestY;
    let distance = Math.hypot(dx, dy);
    if (distance >= ball.radius) return;

    if (distance === 0) {
      // The centre ended up inside the wall: push out through the nearest face.
      const left = ball.x - wall.x;
      const right = wall.x + wall.w - ball.x;
      const top = ball.y - wall.y;
      const bottom = wall.y + wall.h - ball.y;
      const smallest = Math.min(left, right, top, bottom);
      if (smallest === left) {
        dx = -1;
        dy = 0;
        distance = 0;
      } else if (smallest === right) {
        dx = 1;
        dy = 0;
        distance = 0;
      } else if (smallest === top) {
        dx = 0;
        dy = -1;
        distance = 0;
      } else {
        dx = 0;
        dy = 1;
        distance = 0;
      }
      ball.x += dx * (ball.radius + smallest);
      ball.y += dy * (ball.radius + smallest);
      const impact = -(ball.vx * dx + ball.vy * dy);
      this.bounceVelocity(dx, dy, impact, 'wall', events);
      return;
    }

    const nx = dx / distance;
    const ny = dy / distance;
    const depth = ball.radius - distance;
    ball.x += nx * depth;
    ball.y += ny * depth;
    const normalSpeed = -(ball.vx * nx + ball.vy * ny);
    this.bounceVelocity(nx, ny, normalSpeed, 'wall', events);
  }

  private resolvePeg(peg: MarblePeg, events: MarbleEvent[]): void {
    const ball = this.state.ball;
    let dx = ball.x - peg.x;
    let dy = ball.y - peg.y;
    let distance = Math.hypot(dx, dy);
    const minDistance = ball.radius + peg.r;
    if (distance >= minDistance) return;

    if (distance === 0) {
      dx = 1;
      dy = 0;
      distance = 0;
    } else {
      dx /= distance;
      dy /= distance;
    }
    ball.x = peg.x + dx * (minDistance + 0.01);
    ball.y = peg.y + dy * (minDistance + 0.01);
    const normalSpeed = -(ball.vx * dx + ball.vy * dy);
    this.bounceVelocity(dx, dy, normalSpeed, 'peg', events);
  }

  private bounceVelocity(
    nx: number,
    ny: number,
    normalSpeed: number,
    surface: 'wall' | 'peg' | 'edge',
    events: MarbleEvent[],
  ): void {
    if (normalSpeed <= 0) return;
    const ball = this.state.ball;
    const restitution = surface === 'peg' ? PEG_RESTITUTION : WALL_RESTITUTION;
    // `normalSpeed` is the (positive) impact speed along the outward normal, so the
    // reflected velocity pulls away from the surface along that same normal.
    ball.vx += (1 + restitution) * normalSpeed * nx;
    ball.vy += (1 + restitution) * normalSpeed * ny;

    const tx = -ny;
    const ty = nx;
    const tangential = ball.vx * tx + ball.vy * ty;
    ball.vx -= tangential * TANGENT_DAMPING * tx;
    ball.vy -= tangential * TANGENT_DAMPING * ty;

    if (normalSpeed >= BOUNCE_MIN_SPEED) {
      events.push({
        type: 'bounce',
        x: ball.x,
        y: ball.y,
        speed: normalSpeed,
        surface,
      });
    }
  }

  private checkTraps(events: MarbleEvent[]): boolean {
    const ball = this.state.ball;
    for (const trap of this.level.traps) {
      if (pointDistance(ball.x, ball.y, trap.x, trap.y) <= trap.r * TRAP_CAPTURE_RATIO) {
        this.fallInto(ball.x, ball.y, events);
        return true;
      }
    }
    return false;
  }

  private fallInto(x: number, y: number, events: MarbleEvent[]): void {
    const state = this.state;
    state.phase = 'failed';
    state.retryTimer = FAIL_RETRY_DELAY;
    state.fails += 1;
    state.ball.vx = 0;
    state.ball.vy = 0;
    state.tilt = { x: 0, y: 0 };
    events.push({
      type: 'fallen',
      levelIndex: state.levelIndex,
      x,
      y,
      fails: state.fails,
    });
  }

  private checkGoal(events: MarbleEvent[]): void {
    const state = this.state;
    const goal = this.level.goal;
    if (pointDistance(state.ball.x, state.ball.y, goal.x, goal.y) > goal.r * GOAL_CAPTURE_RATIO) {
      return;
    }

    const level = this.level;
    const time = state.levelTime;
    const record = recordLevelClear(
      state.progress,
      level,
      state.levelIndex,
      time,
      this.levels.length,
    );
    state.progress = record.progress;
    state.bestTime = record.best;
    state.lastClear = {
      levelIndex: state.levelIndex,
      time: roundTime(time),
      best: record.best,
      newRecord: record.newRecord,
    };
    state.phase = 'cleared';
    state.ball.x = goal.x;
    state.ball.y = goal.y;
    state.ball.vx = 0;
    state.ball.vy = 0;
    state.tilt = { x: 0, y: 0 };

    const lastLevel = this.isLastLevel;
    if (lastLevel) state.status = 'finished';
    events.push({ type: 'goal', x: goal.x, y: goal.y });
    events.push({
      type: 'cleared',
      levelIndex: state.levelIndex,
      time: roundTime(time),
      best: record.best,
      newRecord: record.newRecord,
      lastLevel,
    });
    if (lastLevel) {
      events.push({ type: 'all-clear', totalTime: roundTime(state.runTime) });
    }
  }
}
