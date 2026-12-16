/**
 * 像素跳跳（pixel-jump）纯规则引擎。
 *
 * 这里没有任何 DOM、计时器、音频或存储 API：物理与关卡推进都靠外部传入的
 * 截断增量时间推进，在 Node 里可以完整单测。渲染与音效属于 `renderer.ts` /
 * `PixelJumpGame.ts` 的职责。
 *
 * 玩法规则：
 * - 左右加速、地面摩擦、重力与可变跳高（提前松开按键会缩短上升），额外一次空中跳。
 * - 砖块/地面是实心 AABB 碰撞；掉落、尖刺与巡逻小兵会扣一条命。
 * - 从上方踩中巡逻兵可以把它踩扁并获得一次弹跳；侧面/底部接触则会受伤。
 * - 收集金币、触碰存档点后从该处复活，抵达终点旗帜即过关。3 条命用尽则本关失败。
 * - 每关独立计时，过关后记录最佳用时并解锁下一关；进度对象由存档层负责持久化。
 */

import { LEVELS, LEVEL_HEIGHT_TILES, type LevelDefinition } from './levels';

export const TILE = 32;
export const FIELD_HEIGHT = TILE * LEVEL_HEIGHT_TILES;
export const VIEW_MIN_WIDTH = 448;

export const PLAYER_WIDTH = 22;
export const PLAYER_HEIGHT = 30;
export const ENEMY_WIDTH = 26;
export const ENEMY_HEIGHT = 24;

export const MAX_LIVES = 3;
export const GRAVITY = 2000;
export const MAX_FALL_SPEED = 1050;
export const RUN_ACCEL = 1900;
export const AIR_ACCEL = 1250;
export const GROUND_FRICTION = 2400;
export const AIR_FRICTION = 320;
export const MAX_RUN_SPEED = 260;
export const JUMP_SPEED = 690;
export const DOUBLE_JUMP_SPEED = 600;
export const STOMP_BOUNCE = 430;
export const COYOTE_TIME = 0.09;
export const JUMP_BUFFER_TIME = 0.12;
export const RESPAWN_INVULNERABLE = 1.3;
export const CAMERA_ANCHOR = 0.44;
export const CAMERA_LERP = 9;

/** Longest simulation delta accepted in one call (tab switches are clamped). */
export const MAX_FRAME_DT = 0.05;
/** Physics sub-step so fast falls cannot tunnel through one-tile floors. */
export const MAX_SUBSTEP = 1 / 120;

const MAX_TIME_MS = 24 * 60 * 60 * 1000;

export type PixelJumpStatus = 'idle' | 'playing' | 'paused' | 'finished';
export type LevelOutcome = 'clear' | 'out';
export type DamageCause = 'spike' | 'enemy' | 'fall';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlayerState {
  /** Top-left corner in world pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  onGround: boolean;
  /** 1 = facing right, -1 = facing left. */
  facing: 1 | -1;
  /** 0 on the ground, 1 after the first jump, 2 after the air jump. */
  jumpsUsed: number;
  coyote: number;
  jumpBuffer: number;
  invulnerable: number;
}

export interface CoinState {
  id: number;
  /** Centre in world pixels. */
  x: number;
  y: number;
  /** Half-size of the collect box. */
  r: number;
  collected: boolean;
}

export interface EnemyState {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  dir: 1 | -1;
  speed: number;
}

export interface SpikeState {
  /** Full tile rectangle in world pixels (used for drawing). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Slightly inset lethal box. */
  hit: Rect;
}

export interface CheckpointState {
  id: number;
  /** Feet position in world pixels. */
  feetX: number;
  feetY: number;
  /** Trigger box in world pixels. */
  trigger: Rect;
  active: boolean;
}

export interface GoalState {
  /** Collision box in world pixels. */
  zone: Rect;
  /** Bottom centre of the flag pole. */
  baseX: number;
  baseY: number;
}

export interface LevelRuntime {
  definition: LevelDefinition;
  id: string;
  name: string;
  theme: number;
  width: number;
  height: number;
  widthPx: number;
  heightPx: number;
  /** Row-major solid tile grid. */
  solid: Uint8Array;
  coins: CoinState[];
  enemies: EnemyState[];
  spikes: SpikeState[];
  checkpoints: CheckpointState[];
  goal: GoalState;
  spawn: { feetX: number; feetY: number };
  coinTotal: number;
}

export interface LevelSummary {
  outcome: LevelOutcome;
  levelIndex: number;
  levelName: string;
  timeMs: number;
  coins: number;
  coinTotal: number;
  bestTimeMs: number | null;
  newBestTime: boolean;
  lastLevel: boolean;
  nextLevelIndex: number | null;
}

export interface PixelJumpState {
  status: PixelJumpStatus;
  level: LevelRuntime;
  levelIndex: number;
  lives: number;
  coins: number;
  timeMs: number;
  player: PlayerState;
  cameraX: number;
  outcome: LevelOutcome | null;
  summary: LevelSummary | null;
  respawn: { feetX: number; feetY: number };
  activeCheckpoint: number | null;
}

export type PixelJumpEvent =
  | { type: 'jump'; x: number; y: number; double: boolean }
  | { type: 'land'; x: number; y: number; impact: number }
  | { type: 'coin'; x: number; y: number; total: number }
  | { type: 'checkpoint'; x: number; y: number; index: number }
  | { type: 'stomp'; x: number; y: number }
  | { type: 'damaged'; x: number; y: number; livesLeft: number; cause: DamageCause }
  | { type: 'respawn'; x: number; y: number }
  | { type: 'level-clear'; summary: LevelSummary }
  | { type: 'level-failed'; summary: LevelSummary };

export interface PixelJumpProgress {
  /** Furthest unlocked level, stored 1-based (1..levelCount). */
  unlocked: number;
  /** Best clear time in milliseconds per level id. */
  bestTimes: Record<string, number>;
}

export interface PixelJumpEngineOptions {
  /** Level set to play; defaults to the built-in campaign. */
  levels?: readonly LevelDefinition[];
  /** Initial level index, clamped to the level set. */
  levelIndex?: number;
  /** Raw persisted progress, sanitized before use. */
  progress?: unknown;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createProgress(): PixelJumpProgress {
  return { unlocked: 1, bestTimes: {} };
}

/** Coerces untrusted storage data into a safe progress object. */
export function sanitizeProgress(raw: unknown, levelIds: readonly string[]): PixelJumpProgress {
  const progress = createProgress();
  const levelCount = levelIds.length;
  if (levelCount === 0) return progress;
  progress.unlocked = 1;
  if (!isRecord(raw)) return progress;

  const unlocked = raw.unlocked;
  if (typeof unlocked === 'number' && Number.isFinite(unlocked)) {
    progress.unlocked = clamp(Math.floor(unlocked), 1, levelCount);
  }

  if (isRecord(raw.bestTimes)) {
    const allowed = new Set(levelIds);
    for (const [key, value] of Object.entries(raw.bestTimes)) {
      if (!allowed.has(key)) continue;
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      if (value <= 0 || value > MAX_TIME_MS) continue;
      progress.bestTimes[key] = Math.round(value);
      // A recorded time for a level proves the next level was unlocked at that point.
      const clearedIndex = levelIds.indexOf(key);
      progress.unlocked = Math.max(progress.unlocked, clamp(clearedIndex + 2, 1, levelCount));
    }
  }
  return progress;
}

/**
 * Applies a cleared level to the progress object without mutating it: records the best
 * time and unlocks the next level (never lowering the unlocked count).
 */
export function recordLevelClear(
  progress: PixelJumpProgress,
  levelId: string,
  levelIndex: number,
  levelCount: number,
  timeMs: number,
): { progress: PixelJumpProgress; bestTimeMs: number; newBestTime: boolean } {
  const safeTime = Math.max(0, Math.round(Number.isFinite(timeMs) ? timeMs : 0));
  const previous = progress.bestTimes[levelId];
  const hasPrevious = typeof previous === 'number' && Number.isFinite(previous);
  const newBestTime = !hasPrevious || safeTime < previous;
  const bestTimeMs = newBestTime ? safeTime : previous;
  const unlocked = Math.max(progress.unlocked, clamp(levelIndex + 2, 1, Math.max(1, levelCount)));
  return {
    progress: {
      unlocked,
      bestTimes: newBestTime
        ? { ...progress.bestTimes, [levelId]: bestTimeMs }
        : progress.bestTimes,
    },
    bestTimeMs,
    newBestTime,
  };
}

const SPIKE_HIT_INSET_X = 5;
const SPIKE_HIT_INSET_TOP = 13;

/** Builds the mutable runtime for one level definition. */
export function compileLevel(definition: LevelDefinition): LevelRuntime {
  const width = Math.max(1, Math.floor(definition.width));
  const height = Math.max(1, Math.floor(definition.height ?? LEVEL_HEIGHT_TILES));
  const solid = new Uint8Array(width * height);

  const mark = (x: number, y: number): void => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    solid[y * width + x] = 1;
  };

  for (const [rx, ry, rw, rh] of definition.solids) {
    for (let row = ry; row < ry + rh; row += 1) {
      for (let col = rx; col < rx + rw; col += 1) mark(col, row);
    }
  }

  let nextId = 1;
  const coins: CoinState[] = (definition.coins ?? []).map(([cx, cy]) => ({
    id: nextId++,
    x: (cx + 0.5) * TILE,
    y: (cy + 0.5) * TILE,
    r: 8,
    collected: false,
  }));

  const enemies: EnemyState[] = (definition.enemies ?? []).map((spec) => ({
    id: nextId++,
    x: spec.x * TILE + (TILE - ENEMY_WIDTH) / 2,
    y: spec.y * TILE - ENEMY_HEIGHT,
    w: ENEMY_WIDTH,
    h: ENEMY_HEIGHT,
    dir: spec.dir === 1 ? 1 : -1,
    speed: clamp(spec.speed ?? 46, 10, 200),
  }));

  const spikes: SpikeState[] = [];
  for (const [sx, sy, sw, sh] of definition.spikes ?? []) {
    for (let row = sy; row < sy + sh; row += 1) {
      for (let col = sx; col < sx + sw; col += 1) {
        const x = col * TILE;
        const y = row * TILE;
        spikes.push({
          x,
          y,
          w: TILE,
          h: TILE,
          hit: {
            x: x + SPIKE_HIT_INSET_X,
            y: y + SPIKE_HIT_INSET_TOP,
            w: TILE - SPIKE_HIT_INSET_X * 2,
            h: TILE - SPIKE_HIT_INSET_TOP,
          },
        });
      }
    }
  }

  const checkpoints: CheckpointState[] = (definition.checkpoints ?? []).map(([cx, cy]) => ({
    id: nextId++,
    feetX: (cx + 0.5) * TILE,
    feetY: cy * TILE,
    trigger: { x: cx * TILE, y: (cy - 2) * TILE, w: TILE, h: TILE * 2 },
    active: false,
  }));

  const goalX = definition.goal.x * TILE;
  const goalY = definition.goal.y * TILE;
  const goal: GoalState = {
    zone: { x: goalX, y: goalY - TILE, w: TILE, h: TILE * 2 },
    baseX: goalX + TILE / 2,
    baseY: goalY + TILE,
  };

  return {
    definition,
    id: definition.id,
    name: definition.name,
    theme: clamp(Math.floor(definition.theme ?? 0), 0, 6),
    width,
    height,
    widthPx: width * TILE,
    heightPx: height * TILE,
    solid,
    coins,
    enemies,
    spikes,
    checkpoints,
    goal,
    spawn: {
      feetX: (definition.spawn.x + 0.5) * TILE,
      feetY: definition.spawn.y * TILE,
    },
    coinTotal: coins.length,
  };
}

function createPlayer(spawn: { feetX: number; feetY: number }): PlayerState {
  return {
    x: spawn.feetX - PLAYER_WIDTH / 2,
    y: spawn.feetY - PLAYER_HEIGHT,
    w: PLAYER_WIDTH,
    h: PLAYER_HEIGHT,
    vx: 0,
    vy: 0,
    onGround: true,
    facing: 1,
    jumpsUsed: 0,
    coyote: COYOTE_TIME,
    jumpBuffer: 0,
    invulnerable: 0,
  };
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function playerRect(player: PlayerState): Rect {
  return { x: player.x, y: player.y, w: player.w, h: player.h };
}

export class PixelJumpEngine {
  private readonly levels: readonly LevelDefinition[];
  private stateValue: PixelJumpState;
  private progressValue: PixelJumpProgress;

  private leftHeld = false;
  private rightHeld = false;
  private jumpQueued = false;

  constructor(options: PixelJumpEngineOptions = {}) {
    this.levels = options.levels && options.levels.length > 0 ? [...options.levels] : LEVELS;
    const ids = this.levels.map((level) => level.id);
    this.progressValue = sanitizeProgress(options.progress, ids);

    const requested = options.levelIndex ?? this.progressValue.unlocked - 1;
    const startIndex = clamp(
      Number.isFinite(requested) ? Math.floor(requested) : 0,
      0,
      this.levels.length - 1,
    );
    this.stateValue = this.createIdleState(startIndex);
  }

  private createIdleState(levelIndex: number): PixelJumpState {
    const level = compileLevel(this.levels[levelIndex]!);
    return {
      status: 'idle',
      level,
      levelIndex,
      lives: MAX_LIVES,
      coins: 0,
      timeMs: 0,
      player: createPlayer(level.spawn),
      cameraX: 0,
      outcome: null,
      summary: null,
      respawn: { ...level.spawn },
      activeCheckpoint: null,
    };
  }

  get state(): PixelJumpState {
    return this.stateValue;
  }

  get status(): PixelJumpStatus {
    return this.stateValue.status;
  }

  get progress(): PixelJumpProgress {
    return this.progressValue;
  }

  get levelCount(): number {
    return this.levels.length;
  }

  get level(): LevelRuntime {
    return this.stateValue.level;
  }

  get player(): PlayerState {
    return this.stateValue.player;
  }

  get bestTimeMs(): number | null {
    const best = this.progressValue.bestTimes[this.stateValue.level.id];
    return typeof best === 'number' && Number.isFinite(best) ? best : null;
  }

  get unlockedCount(): number {
    return this.progressValue.unlocked;
  }

  get isLastLevel(): boolean {
    return this.stateValue.levelIndex >= this.levels.length - 1;
  }

  /** Starts the current level from the idle overlay. */
  start(): boolean {
    if (this.stateValue.status !== 'idle' && this.stateValue.status !== 'finished') return false;
    this.beginAttempt(this.stateValue.levelIndex);
    return true;
  }

  /** Restarts the current level with full lives and a fresh timer (safe mid-run). */
  retry(): boolean {
    this.beginAttempt(this.stateValue.levelIndex);
    return true;
  }

  /** Moves from the clear overlay to the next level. */
  advance(): boolean {
    if (this.stateValue.status !== 'finished' || this.stateValue.outcome !== 'clear') return false;
    if (this.stateValue.levelIndex + 1 >= this.levels.length) return false;
    this.beginAttempt(this.stateValue.levelIndex + 1);
    return true;
  }

  /** Starts the campaign again from level 1 (used by the all-clear overlay). */
  restartCampaign(): boolean {
    this.beginAttempt(0);
    return true;
  }

  /** Pauses a live run; the overlay is drawn by the renderer. */
  pause(): boolean {
    if (this.stateValue.status !== 'playing') return false;
    this.stateValue.status = 'paused';
    this.clearInput();
    return true;
  }

  resume(): boolean {
    if (this.stateValue.status !== 'paused') return false;
    this.stateValue.status = 'playing';
    this.clearInput();
    return true;
  }

  setInput(left: boolean, right: boolean): void {
    this.leftHeld = Boolean(left);
    this.rightHeld = Boolean(right);
  }

  pressJump(): void {
    if (this.stateValue.status !== 'playing') return;
    this.jumpQueued = true;
  }

  /** Releasing early shortens the jump (variable jump height). */
  releaseJump(): void {
    const player = this.stateValue.player;
    if (this.stateValue.status !== 'playing') return;
    if (!player.onGround && player.vy < 0) player.vy *= 0.45;
  }

  clearInput(): void {
    this.jumpQueued = false;
    this.leftHeld = false;
    this.rightHeld = false;
    this.stateValue.player.jumpBuffer = 0;
  }

  /** Smoothly follows the player; `viewWidth` and `delta` are in world px / seconds. */
  updateCamera(viewWidth: number, delta: number): void {
    const state = this.stateValue;
    const view = Math.max(1, Number.isFinite(viewWidth) ? viewWidth : VIEW_MIN_WIDTH);
    const maxCamera = Math.max(0, state.level.widthPx - view);
    const target = clamp(state.player.x + state.player.w / 2 - view * CAMERA_ANCHOR, 0, maxCamera);
    if (state.status === 'paused') {
      state.cameraX = clamp(state.cameraX, 0, maxCamera);
      return;
    }
    const dt = clamp(Number.isFinite(delta) ? delta : 0, 0, 0.1);
    const follow = Math.min(1, 1 - Math.exp(-CAMERA_LERP * dt));
    state.cameraX = clamp(state.cameraX + (target - state.cameraX) * follow, 0, maxCamera);
  }

  update(delta: number): PixelJumpEvent[] {
    const events: PixelJumpEvent[] = [];
    if (this.stateValue.status !== 'playing') return events;
    const total = clamp(Number.isFinite(delta) ? delta : 0, 0, MAX_FRAME_DT);
    let remaining = total;
    while (remaining > 1e-6 && this.stateValue.status === 'playing') {
      const step = Math.min(remaining, MAX_SUBSTEP);
      this.step(step, events);
      remaining -= step;
    }
    return events;
  }

  private beginAttempt(levelIndex: number): void {
    const safeIndex = clamp(levelIndex, 0, this.levels.length - 1);
    const level = compileLevel(this.levels[safeIndex]!);
    this.stateValue = {
      status: 'playing',
      level,
      levelIndex: safeIndex,
      lives: MAX_LIVES,
      coins: 0,
      timeMs: 0,
      player: createPlayer(level.spawn),
      cameraX: 0,
      outcome: null,
      summary: null,
      respawn: { ...level.spawn },
      activeCheckpoint: null,
    };
    this.jumpQueued = false;
    this.leftHeld = false;
    this.rightHeld = false;
  }

  private solidAt(col: number, row: number): boolean {
    const level = this.stateValue.level;
    if (col < 0 || col >= level.width) return true;
    if (row < 0 || row >= level.height) return false;
    return level.solid[row * level.width + col] === 1;
  }

  private step(dt: number, events: PixelJumpEvent[]): void {
    const state = this.stateValue;
    const player = state.player;

    state.timeMs += dt * 1000;
    player.invulnerable = Math.max(0, player.invulnerable - dt);
    player.coyote = Math.max(0, player.coyote - dt);

    this.applyHorizontalInput(dt);
    this.applyJump(dt, events);
    this.movePlayer(dt, events);
    this.updateEnemies(dt);
    this.resolveHazards(events);
    if (state.status !== 'playing') return;
    this.collectCoins(events);
    this.touchCheckpoints(events);
    this.checkGoal(events);
  }

  private applyHorizontalInput(dt: number): void {
    const player = this.stateValue.player;
    const direction = (this.rightHeld ? 1 : 0) - (this.leftHeld ? 1 : 0);
    if (direction !== 0) {
      const accel = player.onGround ? RUN_ACCEL : AIR_ACCEL;
      player.vx = clamp(player.vx + direction * accel * dt, -MAX_RUN_SPEED, MAX_RUN_SPEED);
      player.facing = direction > 0 ? 1 : -1;
    } else {
      const friction = (player.onGround ? GROUND_FRICTION : AIR_FRICTION) * dt;
      if (Math.abs(player.vx) <= friction) player.vx = 0;
      else player.vx -= Math.sign(player.vx) * friction;
    }
  }

  private applyJump(dt: number, events: PixelJumpEvent[]): void {
    const player = this.stateValue.player;
    if (this.jumpQueued) {
      this.jumpQueued = false;
      player.jumpBuffer = JUMP_BUFFER_TIME;
    }
    player.jumpBuffer = Math.max(0, player.jumpBuffer - dt);
    if (player.jumpBuffer <= 0) return;

    if (player.onGround || player.coyote > 0) {
      player.jumpBuffer = 0;
      player.onGround = false;
      player.coyote = 0;
      player.jumpsUsed = 1;
      player.vy = -JUMP_SPEED;
      events.push({
        type: 'jump',
        x: player.x + player.w / 2,
        y: player.y + player.h,
        double: false,
      });
      return;
    }
    if (player.jumpsUsed < 2) {
      player.jumpBuffer = 0;
      player.jumpsUsed = 2;
      player.vy = -DOUBLE_JUMP_SPEED;
      events.push({
        type: 'jump',
        x: player.x + player.w / 2,
        y: player.y + player.h,
        double: true,
      });
    }
  }

  private movePlayer(dt: number, events: PixelJumpEvent[]): void {
    const player = this.stateValue.player;
    const wasOnGround = player.onGround;

    player.vy = Math.min(MAX_FALL_SPEED, player.vy + GRAVITY * dt);

    player.x += player.vx * dt;
    this.resolveHorizontal(player);

    const impact = player.vy;
    player.onGround = false;
    player.y += player.vy * dt;
    this.resolveVertical(player);

    if (player.onGround) {
      player.jumpsUsed = 0;
      player.coyote = COYOTE_TIME;
      if (!wasOnGround) {
        events.push({
          type: 'land',
          x: player.x + player.w / 2,
          y: player.y + player.h,
          impact: Math.max(0, impact),
        });
      }
    }
  }

  private resolveHorizontal(player: PlayerState): void {
    if (player.vx === 0) return;
    const top = Math.floor(player.y / TILE);
    const bottom = Math.floor((player.y + player.h - 0.001) / TILE);
    if (player.vx > 0) {
      const col = Math.floor((player.x + player.w - 0.001) / TILE);
      for (let row = top; row <= bottom; row += 1) {
        if (!this.solidAt(col, row)) continue;
        player.x = col * TILE - player.w;
        player.vx = 0;
        return;
      }
    } else {
      const col = Math.floor(player.x / TILE);
      for (let row = top; row <= bottom; row += 1) {
        if (!this.solidAt(col, row)) continue;
        player.x = (col + 1) * TILE;
        player.vx = 0;
        return;
      }
    }
  }

  private resolveVertical(player: PlayerState): void {
    const left = Math.floor(player.x / TILE);
    const right = Math.floor((player.x + player.w - 0.001) / TILE);
    if (player.vy > 0) {
      const row = Math.floor((player.y + player.h - 0.001) / TILE);
      for (let col = left; col <= right; col += 1) {
        if (!this.solidAt(col, row)) continue;
        player.y = row * TILE - player.h;
        player.vy = 0;
        player.onGround = true;
        return;
      }
    } else if (player.vy < 0) {
      const row = Math.floor(player.y / TILE);
      for (let col = left; col <= right; col += 1) {
        if (!this.solidAt(col, row)) continue;
        player.y = (row + 1) * TILE;
        player.vy = 0;
        return;
      }
    } else {
      // Standing still: probe one pixel down so grounding stays stable.
      const row = Math.floor((player.y + player.h + 1) / TILE);
      for (let col = left; col <= right; col += 1) {
        if (!this.solidAt(col, row)) continue;
        player.onGround = true;
        return;
      }
    }
  }

  private updateEnemies(dt: number): void {
    const level = this.stateValue.level;
    for (const enemy of level.enemies) {
      const nextX = enemy.x + enemy.dir * enemy.speed * dt;
      if (nextX < 0) {
        enemy.dir = 1;
        enemy.x = 0;
        continue;
      }
      if (nextX + enemy.w > level.widthPx) {
        enemy.dir = -1;
        enemy.x = level.widthPx - enemy.w;
        continue;
      }
      const probeX = enemy.dir > 0 ? nextX + enemy.w + 2 : nextX - 2;
      const probeCol = Math.floor(probeX / TILE);
      const topRow = Math.floor(enemy.y / TILE);
      const bottomRow = Math.floor((enemy.y + enemy.h - 0.001) / TILE);
      let blocked = false;
      for (let row = topRow; row <= bottomRow; row += 1) {
        if (this.solidAt(probeCol, row)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        const groundRow = Math.floor((enemy.y + enemy.h + 2) / TILE);
        if (!this.solidAt(probeCol, groundRow)) blocked = true;
      }
      if (blocked) {
        enemy.dir = enemy.dir > 0 ? -1 : 1;
        continue;
      }
      enemy.x = nextX;
    }
  }

  private resolveHazards(events: PixelJumpEvent[]): void {
    const state = this.stateValue;
    const player = state.player;
    const box = playerRect(player);

    for (const spike of state.level.spikes) {
      if (!rectsOverlap(box, spike.hit)) continue;
      if (player.invulnerable > 0) continue;
      this.hurt('spike', player.x + player.w / 2, player.y + player.h, events);
      return;
    }

    for (let index = state.level.enemies.length - 1; index >= 0; index -= 1) {
      const enemy = state.level.enemies[index]!;
      if (!rectsOverlap(box, enemy)) continue;
      const feet = player.y + player.h;
      const stomping = player.vy > 60 && feet - enemy.y < 22;
      if (stomping) {
        state.level.enemies.splice(index, 1);
        player.vy = -STOMP_BOUNCE;
        player.jumpsUsed = 1;
        events.push({ type: 'stomp', x: enemy.x + enemy.w / 2, y: enemy.y + enemy.h / 2 });
        continue;
      }
      if (player.invulnerable > 0) continue;
      this.hurt('enemy', player.x + player.w / 2, player.y + player.h, events);
      return;
    }

    if (state.status === 'playing' && player.y > state.level.heightPx + 64) {
      this.hurt('fall', player.x + player.w / 2, state.level.heightPx, events);
    }
  }

  private hurt(cause: DamageCause, x: number, y: number, events: PixelJumpEvent[]): void {
    const state = this.stateValue;
    const player = state.player;
    if (state.status !== 'playing' || player.invulnerable > 0) return;

    state.lives = Math.max(0, state.lives - 1);
    events.push({ type: 'damaged', x, y, livesLeft: state.lives, cause });

    if (state.lives <= 0) {
      this.finish('out', events);
      return;
    }

    this.respawnPlayer();
    player.invulnerable = RESPAWN_INVULNERABLE;
    events.push({ type: 'respawn', x: player.x + player.w / 2, y: player.y + player.h });
  }

  private respawnPlayer(): void {
    const state = this.stateValue;
    const player = state.player;
    player.x = state.respawn.feetX - PLAYER_WIDTH / 2;
    player.y = state.respawn.feetY - PLAYER_HEIGHT;
    player.vx = 0;
    player.vy = 0;
    player.onGround = true;
    player.facing = 1;
    player.jumpsUsed = 0;
    player.coyote = COYOTE_TIME;
    player.jumpBuffer = 0;
  }

  private collectCoins(events: PixelJumpEvent[]): void {
    const state = this.stateValue;
    const box = playerRect(state.player);
    for (let index = state.level.coins.length - 1; index >= 0; index -= 1) {
      const coin = state.level.coins[index]!;
      if (coin.collected) continue;
      const hit: Rect = { x: coin.x - coin.r, y: coin.y - coin.r, w: coin.r * 2, h: coin.r * 2 };
      if (!rectsOverlap(box, hit)) continue;
      coin.collected = true;
      state.level.coins.splice(index, 1);
      state.coins += 1;
      events.push({ type: 'coin', x: coin.x, y: coin.y, total: state.coins });
    }
  }

  private touchCheckpoints(events: PixelJumpEvent[]): void {
    const state = this.stateValue;
    const box = playerRect(state.player);
    for (const checkpoint of state.level.checkpoints) {
      if (checkpoint.active) continue;
      if (!rectsOverlap(box, checkpoint.trigger)) continue;
      checkpoint.active = true;
      state.respawn = { feetX: checkpoint.feetX, feetY: checkpoint.feetY };
      state.activeCheckpoint = checkpoint.id;
      const index = state.level.checkpoints.indexOf(checkpoint);
      events.push({
        type: 'checkpoint',
        x: checkpoint.feetX,
        y: checkpoint.feetY,
        index,
      });
    }
  }

  private checkGoal(events: PixelJumpEvent[]): void {
    const state = this.stateValue;
    if (state.status !== 'playing') return;
    if (!rectsOverlap(playerRect(state.player), state.level.goal.zone)) return;
    this.finish('clear', events);
  }

  private finish(outcome: LevelOutcome, events: PixelJumpEvent[]): void {
    const state = this.stateValue;
    if (state.status !== 'playing') return;
    state.status = 'finished';
    state.outcome = outcome;
    this.clearInput();

    const previousBest = this.progressValue.bestTimes[state.level.id];
    let bestTimeMs: number | null =
      typeof previousBest === 'number' && Number.isFinite(previousBest) ? previousBest : null;
    let newBestTime = false;

    if (outcome === 'clear') {
      const result = recordLevelClear(
        this.progressValue,
        state.level.id,
        state.levelIndex,
        this.levels.length,
        state.timeMs,
      );
      this.progressValue = result.progress;
      bestTimeMs = result.bestTimeMs;
      newBestTime = result.newBestTime;
    }

    const lastLevel = state.levelIndex >= this.levels.length - 1;
    const summary: LevelSummary = {
      outcome,
      levelIndex: state.levelIndex,
      levelName: state.level.name,
      timeMs: Math.round(state.timeMs),
      coins: state.coins,
      coinTotal: state.level.coinTotal,
      bestTimeMs,
      newBestTime,
      lastLevel,
      nextLevelIndex: outcome === 'clear' && !lastLevel ? state.levelIndex + 1 : null,
    };
    state.summary = summary;
    events.push(
      outcome === 'clear' ? { type: 'level-clear', summary } : { type: 'level-failed', summary },
    );
  }
}
