/**
 * File templates for `pnpm new:game`.
 *
 * Each template is a minimal but complete playable game ("star chase") that follows the
 * repository conventions: pure engine + unit tests, a GameModule implementation, pause /
 * resume, keyboard / touch input, theme-aware surfaces and Chinese integration comments.
 */

function singleQuote(value) {
  return String(value).replaceAll('\\', '\\\\').replaceAll("'", "\\'");
}

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

export function metadataTemplate({ id, name, description, categories }) {
  return `import type { GameMetadata } from '../../core/GameModule';
import cover from './cover.svg';

export const metadata: GameMetadata = {
  id: '${singleQuote(id)}',
  name: '${singleQuote(oneLine(name))}',
  description: '${singleQuote(oneLine(description))}',
  category: [${categories.map((category) => `'${singleQuote(category)}'`).join(', ')}],
  thumbnail: cover,
  controls: [
    '方向键 / WASD：移动角色',
    '触屏：点击棋盘或使用屏幕方向键',
    '空格 / Enter：开始或重新开始，R：重开本局',
  ],
  featured: false,
};
`;
}

function indexTemplate({ className, type }) {
  const note =
    type === 'phaser' ? '// Phaser 场景只在游戏 chunk 中加载，lobby 不会静态引入 phaser。\n' : '';
  return `import type { GameFactory } from '../../core/GameModule';
${note}import { ${className}Game } from './${className}Game';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new ${className}Game();
`;
}

export function engineTemplate({ id }) {
  return `/**
 * ${id} 的纯规则引擎。
 *
 * 这里只允许纯 TypeScript：不要访问 DOM、播放音效、上报成就或读写存储。
 * 平台能力统一放在 Game / UI 层，这样本文件可以在 Node 环境中直接单测。
 */

export const BOARD_COLS = 5;
export const BOARD_ROWS = 5;
export const DEFAULT_ROUND_MS = 20_000;

export type Direction = 'up' | 'down' | 'left' | 'right';
export type GameStatus = 'ready' | 'playing' | 'paused' | 'over';

export interface Cell {
  row: number;
  col: number;
}

export interface GameState {
  status: GameStatus;
  player: Cell;
  target: Cell;
  score: number;
  timeLeftMs: number;
}

export interface MoveOutcome {
  state: GameState;
  scored: boolean;
}

export interface TickOutcome {
  state: GameState;
  justEnded: boolean;
}

export interface EngineOptions {
  /** 随机源，默认 Math.random；测试中注入固定值即可获得确定结果。 */
  rng?: () => number;
  /** 单局时长（毫秒），默认 20 秒。 */
  roundMs?: number;
}

const DIRECTIONS: Record<Direction, Cell> = {
  up: { row: -1, col: 0 },
  down: { row: 1, col: 0 },
  left: { row: 0, col: -1 },
  right: { row: 0, col: 1 },
};

const START_CELL: Cell = {
  row: Math.floor(BOARD_ROWS / 2),
  col: Math.floor(BOARD_COLS / 2),
};

function copyCell(cell: Cell): Cell {
  return { row: cell.row, col: cell.col };
}

function sameCell(a: Cell, b: Cell): boolean {
  return a.row === b.row && a.col === b.col;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 星之追逐：在网格中移动角色，踩到星星得分并刷新下一颗，限时结束。 */
export class StarChaseEngine {
  private readonly rng: () => number;
  private readonly roundMs: number;
  private state: GameState;

  constructor(options: EngineOptions = {}) {
    this.rng = options.rng ?? Math.random;
    const roundMs = options.roundMs;
    this.roundMs =
      typeof roundMs === 'number' && Number.isFinite(roundMs) && roundMs > 0
        ? roundMs
        : DEFAULT_ROUND_MS;
    this.state = this.freshState();
  }

  getState(): GameState {
    return {
      ...this.state,
      player: copyCell(this.state.player),
      target: copyCell(this.state.target),
    };
  }

  /** 开始或重开一局。 */
  start(): GameState {
    this.state = { ...this.freshState(), status: 'playing' };
    return this.getState();
  }

  /** 移动一格；踩到星星时得分并刷新目标。 */
  move(direction: Direction): MoveOutcome {
    if (this.state.status !== 'playing') {
      return { state: this.getState(), scored: false };
    }
    const delta = DIRECTIONS[direction];
    const player: Cell = {
      row: clamp(this.state.player.row + delta.row, 0, BOARD_ROWS - 1),
      col: clamp(this.state.player.col + delta.col, 0, BOARD_COLS - 1),
    };
    const scored = sameCell(player, this.state.target);
    this.state = {
      ...this.state,
      player,
      score: this.state.score + (scored ? 1 : 0),
      target: scored ? this.spawnTarget(player) : this.state.target,
    };
    return { state: this.getState(), scored };
  }

  /** 推进倒计时；暂停或结束时忽略时间。 */
  tick(deltaMs: number): TickOutcome {
    if (this.state.status !== 'playing' || !Number.isFinite(deltaMs) || deltaMs <= 0) {
      return { state: this.getState(), justEnded: false };
    }
    const timeLeftMs = Math.max(0, this.state.timeLeftMs - deltaMs);
    const justEnded = timeLeftMs === 0;
    this.state = {
      ...this.state,
      timeLeftMs,
      status: justEnded ? 'over' : 'playing',
    };
    return { state: this.getState(), justEnded };
  }

  pause(): GameState {
    if (this.state.status === 'playing') {
      this.state = { ...this.state, status: 'paused' };
    }
    return this.getState();
  }

  resume(): GameState {
    if (this.state.status === 'paused') {
      this.state = { ...this.state, status: 'playing' };
    }
    return this.getState();
  }

  private spawnTarget(player: Cell): Cell {
    const candidates: Cell[] = [];
    for (let row = 0; row < BOARD_ROWS; row += 1) {
      for (let col = 0; col < BOARD_COLS; col += 1) {
        const cell = { row, col };
        if (!sameCell(cell, player)) candidates.push(cell);
      }
    }
    const raw = this.rng();
    const safe = Number.isFinite(raw) ? clamp(raw, 0, 0.999999) : 0;
    const index = Math.min(candidates.length - 1, Math.floor(safe * candidates.length));
    return copyCell(candidates[index] ?? START_CELL);
  }

  private freshState(): GameState {
    const player = copyCell(START_CELL);
    return {
      status: 'ready',
      player,
      target: this.spawnTarget(player),
      score: 0,
      timeLeftMs: this.roundMs,
    };
  }
}
`;
}

export function engineTestTemplate({ id }) {
  return `import { describe, expect, it } from 'vitest';
import { BOARD_COLS, BOARD_ROWS, DEFAULT_ROUND_MS, StarChaseEngine } from './engine';

/** 固定随机源，让目标总是落在 row-major 的第一个空格。 */
const fixedRng = () => 0;

describe('${id} engine', () => {
  it('starts ready with a full round and no score', () => {
    const state = new StarChaseEngine({ rng: fixedRng }).getState();
    expect(state.status).toBe('ready');
    expect(state.score).toBe(0);
    expect(state.timeLeftMs).toBe(DEFAULT_ROUND_MS);
    expect(state.target).not.toEqual(state.player);
  });

  it('starts a round and keeps the player in bounds', () => {
    const engine = new StarChaseEngine({ rng: fixedRng });
    expect(engine.start().status).toBe('playing');
    for (let index = 0; index < 20; index += 1) engine.move('up');
    const top = engine.move('up').state.player;
    expect(top.row).toBe(0);
    expect(top.col).toBeGreaterThanOrEqual(0);
    expect(top.col).toBeLessThan(BOARD_COLS);
    expect(top.row).toBeLessThan(BOARD_ROWS);
  });

  it('scores when walking onto the target and respawns it elsewhere', () => {
    const engine = new StarChaseEngine({ rng: fixedRng });
    const started = engine.start();
    expect(started.target).toEqual({ row: 0, col: 0 });

    let scored = false;
    for (const direction of ['up', 'up', 'left', 'left'] as const) {
      scored = engine.move(direction).scored || scored;
    }
    const state = engine.getState();
    expect(scored).toBe(true);
    expect(state.score).toBe(1);
    expect(state.target).not.toEqual(state.player);
  });

  it('freezes the countdown while paused', () => {
    const engine = new StarChaseEngine({ rng: fixedRng, roundMs: 500 });
    engine.start();
    expect(engine.tick(100).state.timeLeftMs).toBe(400);

    engine.pause();
    expect(engine.tick(100).state.timeLeftMs).toBe(400);

    engine.resume();
    expect(engine.tick(100).state.timeLeftMs).toBe(300);
  });

  it('ends the round at zero and clamps the remaining time', () => {
    const engine = new StarChaseEngine({ rng: fixedRng, roundMs: 100 });
    engine.start();
    const outcome = engine.tick(250);
    expect(outcome.justEnded).toBe(true);
    expect(outcome.state.status).toBe('over');
    expect(outcome.state.timeLeftMs).toBe(0);
    expect(engine.tick(250).justEnded).toBe(false);
    expect(engine.move('up').scored).toBe(false);
  });

  it('ignores invalid deltas and ignores moves before start', () => {
    const engine = new StarChaseEngine({ rng: fixedRng });
    expect(engine.tick(Number.NaN).state.timeLeftMs).toBe(DEFAULT_ROUND_MS);
    expect(engine.tick(-10).state.timeLeftMs).toBe(DEFAULT_ROUND_MS);
    expect(engine.move('up').scored).toBe(false);
  });
});
`;
}

export function stylesReactTemplate({ id }) {
  const p = `g-${id}`;
  return `/* ${id} — generated by pnpm new:game. Uses the shared theme tokens. */
.${p}-root {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 100%;
  padding: 16px;
  box-sizing: border-box;
  overflow: hidden;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  color: var(--c-fg);
  background: radial-gradient(110% 80% at 50% 0%, var(--c-surface) 0%, var(--c-bg) 72%);
}

.${p}-hud {
  display: grid;
  grid-template-columns: repeat(3, minmax(64px, 1fr));
  gap: 8px;
  width: min(100%, 440px);
  padding: 10px 12px;
  border: 1px solid var(--c-border);
  border-radius: 14px;
  background: color-mix(in srgb, var(--c-surface) 88%, transparent);
  box-shadow: 0 12px 30px -18px rgba(0, 0, 0, 0.6);
}

.${p}-hud div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.${p}-hud span {
  font-size: 11px;
  letter-spacing: 0.14em;
  color: var(--c-muted);
}

.${p}-hud strong {
  font-size: 22px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.${p}-hud div:nth-child(2) strong {
  color: var(--c-accent-2);
}

.${p}-hud div:nth-child(3) strong {
  color: var(--c-accent);
}

.${p}-timebar {
  width: min(100%, 440px);
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: color-mix(in srgb, var(--c-fg) 10%, transparent);
}

.${p}-timebar-fill {
  width: 100%;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--c-accent-2), var(--c-accent));
  transform-origin: left center;
  transition: transform 100ms linear;
}

.${p}-board-wrap {
  position: relative;
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 0;
}

.${p}-board {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 6px;
  width: min(100%, 440px, calc(100dvh - 270px));
  aspect-ratio: 1;
  padding: 10px;
  box-sizing: border-box;
  border: 1px solid var(--c-border);
  border-radius: 20px;
  background: color-mix(in srgb, var(--c-surface) 92%, transparent);
  box-shadow:
    0 20px 50px -24px rgba(0, 0, 0, 0.7),
    inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

.${p}-cell {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  background: color-mix(in srgb, var(--c-fg) 5%, transparent);
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.18);
}

.${p}-star {
  font-size: clamp(18px, 5vw, 30px);
  line-height: 1;
  color: #fbbf24;
  text-shadow: 0 0 14px rgba(251, 191, 36, 0.75);
  animation: ${p}-pulse 900ms ease-in-out infinite alternate;
}

.${p}-player {
  width: 52%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: radial-gradient(circle at 34% 30%, #e9d5ff, var(--c-accent) 62%, #4c1d95);
  box-shadow:
    0 0 16px color-mix(in srgb, var(--c-accent) 70%, transparent),
    inset 0 -2px 4px rgba(0, 0, 0, 0.35);
}

@keyframes ${p}-pulse {
  from {
    transform: scale(0.86);
    opacity: 0.8;
  }
  to {
    transform: scale(1.08);
    opacity: 1;
  }
}

.${p}-overlay {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 20px;
  border-radius: 20px;
  text-align: center;
  background: color-mix(in srgb, var(--c-bg) 72%, transparent);
  backdrop-filter: blur(6px);
}

.${p}-overlay p {
  margin: 0;
  font-size: 24px;
  font-weight: 800;
  letter-spacing: 0.02em;
}

.${p}-overlay span {
  color: var(--c-muted);
  font-size: 13px;
}

.${p}-overlay strong {
  font-size: 18px;
  color: var(--c-accent-2);
}

.${p}-overlay button,
.${p}-restart {
  border: 0;
  border-radius: 999px;
  color: #0b1020;
  font-weight: 800;
  background: linear-gradient(135deg, var(--c-accent-2), var(--c-accent));
  box-shadow: 0 8px 24px -10px var(--c-accent);
}

.${p}-overlay button {
  margin-top: 6px;
  padding: 10px 26px;
  font-size: 15px;
}

.${p}-restart {
  width: 40px;
  height: 40px;
  font-size: 18px;
}

.${p}-dpad {
  display: none;
  grid-template-columns: repeat(3, 52px);
  grid-template-rows: repeat(3, 52px);
  gap: 6px;
  justify-content: center;
}

.${p}-dpad button {
  border: 1px solid var(--c-border);
  border-radius: 14px;
  color: var(--c-fg);
  font-size: 18px;
  background: color-mix(in srgb, var(--c-surface-2) 92%, transparent);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
}

.${p}-dpad button:active {
  background: color-mix(in srgb, var(--c-accent) 26%, var(--c-surface-2));
  transform: translateY(1px);
}

.${p}-dpad-up {
  grid-area: 1 / 2;
}

.${p}-dpad-left {
  grid-area: 2 / 1;
}

.${p}-dpad-down {
  grid-area: 3 / 2;
}

.${p}-dpad-right {
  grid-area: 2 / 3;
}

.${p}-hint {
  margin: 0;
  color: var(--c-muted);
  font-size: 12px;
  text-align: center;
}

@media (pointer: coarse) {
  .${p}-dpad {
    display: grid;
  }

  .${p}-hint {
    display: none;
  }
}

@media (max-height: 560px) {
  .${p}-root {
    gap: 6px;
    padding: 10px;
  }

  .${p}-hud {
    padding: 6px 10px;
  }

  .${p}-hud strong {
    font-size: 18px;
  }

  .${p}-board {
    width: min(100%, 440px, calc(100dvh - 220px));
  }

  .${p}-dpad {
    grid-template-columns: repeat(3, 44px);
    grid-template-rows: repeat(3, 44px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .${p}-star {
    animation: none;
  }

  .${p}-timebar-fill {
    transition: none;
  }
}
`;
}

export function reactAppTemplate({ id, className, title }) {
  const p = `g-${id}`;
  return `import { useCallback, useEffect, useState } from 'react';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import type { PauseController } from './${className}Game';
import {
  BOARD_COLS,
  BOARD_ROWS,
  DEFAULT_ROUND_MS,
  StarChaseEngine,
  type Direction,
  type GameState,
} from './engine';

const store = storage.game('${id}');

const KEY_DIRECTIONS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  W: 'up',
  s: 'down',
  S: 'down',
  a: 'left',
  A: 'left',
  d: 'right',
  D: 'right',
};

const DPAD_BUTTONS: ReadonlyArray<{ direction: Direction; label: string; corner: string; aria: string }> = [
  { direction: 'up', label: '▲', corner: 'up', aria: '向上移动' },
  { direction: 'left', label: '◀', corner: 'left', aria: '向左移动' },
  { direction: 'down', label: '▼', corner: 'down', aria: '向下移动' },
  { direction: 'right', label: '▶', corner: 'right', aria: '向右移动' },
];

function loadBestScore(): number {
  const saved = store.get<unknown>('best-score', 0);
  return typeof saved === 'number' && Number.isFinite(saved) && saved > 0 ? Math.floor(saved) : 0;
}

/** ${title}：React 示例。平台暂停通过 PauseController 同步到规则引擎。 */
export function ${className}App({ controller }: { controller: PauseController }) {
  const [engine] = useState(() => new StarChaseEngine());

  const [game, setGame] = useState<GameState>(() => engine.getState());
  const [paused, setPaused] = useState(() => controller.isPaused());
  const [best, setBest] = useState(loadBestScore);

  const finishRound = useCallback(
    (state: GameState) => {
      const record = state.score > best;
      sound.play(record ? 'win' : 'lose');
      if (record) {
        setBest(state.score);
        store.set('best-score', state.score);
      }
    },
    [best],
  );

  // 平台暂停 / 继续：暂停时计时和输入一起冻结。
  useEffect(() => {
    const applyPaused = (next: boolean) => {
      setPaused(next);
      if (next) engine.pause();
      else engine.resume();
      setGame(engine.getState());
    };
    const unsubscribe = controller.subscribe(applyPaused);
    if (controller.isPaused()) applyPaused(true);
    return unsubscribe;
  }, [controller, engine]);

  useEffect(() => {
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const delta = Math.min(Math.max(now - last, 0), 250);
      last = now;
      if (engine.getState().status !== 'playing') return;
      const outcome = engine.tick(delta);
      setGame(outcome.state);
      if (outcome.justEnded) finishRound(outcome.state);
    }, 100);
    return () => window.clearInterval(timer);
  }, [engine, finishRound]);

  const startRound = useCallback(() => {
    if (paused) return;
    setGame(engine.start());
    sound.play('select');
  }, [engine, paused]);

  const move = useCallback(
    (direction: Direction) => {
      if (engine.getState().status !== 'playing') return;
      const outcome = engine.move(direction);
      setGame(outcome.state);
      if (outcome.scored) sound.play('score');
    },
    [engine],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const direction = KEY_DIRECTIONS[event.key];
      if (direction) {
        event.preventDefault();
        move(direction);
        return;
      }
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        startRound();
        return;
      }
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        const status = engine.getState().status;
        if (status === 'ready' || status === 'over') startRound();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine, move, startRound]);

  const timeRatio = Math.max(0, Math.min(1, game.timeLeftMs / DEFAULT_ROUND_MS));
  const showStart = !paused && (game.status === 'ready' || game.status === 'over');

  // 平台集成提示：音效统一调用 sound.play；本局最佳分通过 storage.game 持久化；
  // 成就需先在 core/achievements 中注册事件类型与定义，再由游戏层调用
  // achievements.reportGameEvent(...)。不要直接访问 localStorage 或自建 AudioContext。

  return (
    <div className="${p}-root">
      <div className="${p}-hud" role="status" aria-live="polite">
        <div>
          <span>得分</span>
          <strong>{game.score}</strong>
        </div>
        <div>
          <span>剩余</span>
          <strong>{Math.ceil(game.timeLeftMs / 1000)}s</strong>
        </div>
        <div>
          <span>最佳</span>
          <strong>{best}</strong>
        </div>
      </div>

      <div className="${p}-timebar" aria-hidden="true">
        <div className="${p}-timebar-fill" style={{ transform: 'scaleX(' + timeRatio + ')' }} />
      </div>

      <div className="${p}-board-wrap">
        <div className="${p}-board" role="grid" aria-label="${title}游戏区域">
          {Array.from({ length: BOARD_ROWS * BOARD_COLS }, (_, index) => {
            const row = Math.floor(index / BOARD_COLS);
            const col = index % BOARD_COLS;
            const isPlayer = game.player.row === row && game.player.col === col;
            const isTarget = game.target.row === row && game.target.col === col;
            return (
              <div className="${p}-cell" key={index} role="gridcell">
                {isTarget && <span className="${p}-star" aria-label="星星">★</span>}
                {isPlayer && <span className="${p}-player" aria-label="玩家" />}
              </div>
            );
          })}
        </div>

        {paused ? (
          <div className="${p}-overlay" role="status">
            <p>已暂停</p>
            <span>使用工具栏的继续按钮恢复游戏</span>
          </div>
        ) : showStart ? (
          <div className="${p}-overlay" role="dialog" aria-label="开始游戏">
            <p>{game.status === 'over' ? '时间到' : '星之追逐'}</p>
            {game.status === 'over' && <strong>本局得分 {game.score}</strong>}
            <span>踩到星星得分，20 秒内挑战更高分</span>
            <button type="button" onClick={startRound}>
              开始游戏
            </button>
          </div>
        ) : null}
      </div>

      <div className="${p}-dpad">
        {DPAD_BUTTONS.map((item) => (
          <button
            key={item.direction}
            type="button"
            className={'${p}-dpad-' + item.corner}
            aria-label={item.aria}
            onClick={() => move(item.direction)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <p className="${p}-hint">方向键 / WASD 移动，空格或 Enter 开始；踩到星星得分。</p>
    </div>
  );
}
`;
}

export function reactGameTemplate({ className }) {
  return `import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GameModule } from '../../core/GameModule';
import { ${className}App } from './${className}App';
import './styles.css';

export interface PauseController {
  isPaused(): boolean;
  subscribe(listener: (paused: boolean) => void): () => void;
}

/** React 示例：在隔离的 React root 中挂载，并把平台暂停状态同步给应用。 */
export class ${className}Game implements GameModule {
  private root: Root | null = null;
  private host: HTMLDivElement | null = null;
  private paused = false;
  private readonly listeners = new Set<(paused: boolean) => void>();
  private readonly controller: PauseController = {
    isPaused: () => this.paused,
    subscribe: (listener) => {
      this.listeners.add(listener);
      return () => {
        this.listeners.delete(listener);
      };
    },
  };

  mount(container: HTMLElement): void {
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    container.appendChild(host);
    this.host = host;
    const root = createRoot(host);
    this.root = root;
    root.render(createElement(${className}App, { controller: this.controller }));
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    for (const listener of this.listeners) listener(true);
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    for (const listener of this.listeners) listener(false);
  }

  unmount(): void {
    this.listeners.clear();
    this.paused = false;
    const root = this.root;
    this.root = null;
    if (root) root.unmount();
    this.host?.remove();
    this.host = null;
  }
}
`;
}

export function stylesCanvasTemplate({ id }) {
  const p = `g-${id}`;
  return `/* ${id} — generated by pnpm new:game. Canvas surface + touch controls. */
.${p}-root {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  background: #070b14;
}

.${p}-canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
}

.${p}-dpad {
  position: absolute;
  right: 16px;
  bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  display: none;
  grid-template-columns: repeat(3, 50px);
  grid-template-rows: repeat(3, 50px);
  gap: 6px;
}

.${p}-dpad button {
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-radius: 14px;
  color: #e2e8f0;
  font-size: 18px;
  background: rgba(15, 23, 42, 0.72);
  backdrop-filter: blur(4px);
}

.${p}-dpad button:active {
  background: rgba(139, 92, 246, 0.34);
  transform: translateY(1px);
}

.${p}-dpad-up {
  grid-area: 1 / 2;
}

.${p}-dpad-left {
  grid-area: 2 / 1;
}

.${p}-dpad-down {
  grid-area: 3 / 2;
}

.${p}-dpad-right {
  grid-area: 2 / 3;
}

@media (pointer: coarse) {
  .${p}-dpad {
    display: grid;
  }
}

@media (max-height: 520px) {
  .${p}-dpad {
    right: 10px;
    bottom: calc(10px + env(safe-area-inset-bottom, 0px));
    grid-template-columns: repeat(3, 42px);
    grid-template-rows: repeat(3, 42px);
  }
}
`;
}

export function canvasGameTemplate({ id, className, title }) {
  const p = `g-${id}`;
  return `import type { GameModule } from '../../core/GameModule';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  BOARD_COLS,
  BOARD_ROWS,
  DEFAULT_ROUND_MS,
  StarChaseEngine,
  type Direction,
  type GameState,
} from './engine';
import './styles.css';

const store = storage.game('${id}');

const FONT_FAMILY = 'system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const COLOR_ACCENT = '#8b5cf6';
const COLOR_ACCENT_2 = '#22d3ee';
const COLOR_STAR = '#fbbf24';

const KEY_DIRECTIONS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  W: 'up',
  s: 'down',
  S: 'down',
  a: 'left',
  A: 'left',
  d: 'right',
  D: 'right',
};

const DPAD_BUTTONS: ReadonlyArray<{ direction: Direction; label: string; corner: string; aria: string }> = [
  { direction: 'up', label: '▲', corner: 'up', aria: '向上移动' },
  { direction: 'left', label: '◀', corner: 'left', aria: '向左移动' },
  { direction: 'down', label: '▼', corner: 'down', aria: '向下移动' },
  { direction: 'right', label: '▶', corner: 'right', aria: '向右移动' },
];

interface Layout {
  width: number;
  height: number;
  board: number;
  boardX: number;
  boardY: number;
  cell: number;
}

function loadBestScore(): number {
  const saved = store.get<unknown>('best-score', 0);
  return typeof saved === 'number' && Number.isFinite(saved) && saved > 0 ? Math.floor(saved) : 0;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outer: number,
  inner: number,
): void {
  ctx.beginPath();
  for (let index = 0; index < 10; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (index * Math.PI) / 5;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/**
 * ${title}：Canvas 2D 示例，响应式绘制、键盘 / 点击 / 屏幕方向键控制。
 * 平台集成：音效统一用 core 的 sound.play；分数通过 storage.game 持久化；
 * 成就需先在 core/achievements 注册事件类型，再调用 achievements.reportGameEvent(...)。
 */
export class ${className}Game implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private engine = new StarChaseEngine();
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private best = loadBestScore();
  private layout: Layout = {
    width: 320,
    height: 480,
    board: 280,
    boardX: 20,
    boardY: 96,
    cell: 56,
  };
  private readonly buttons: HTMLButtonElement[] = [];

  mount(container: HTMLElement): void {
    this.destroyed = false;
    this.paused = false;
    this.best = loadBestScore();
    this.engine = new StarChaseEngine();

    const root = document.createElement('div');
    root.className = '${p}-root';

    const canvas = document.createElement('canvas');
    canvas.className = '${p}-canvas';
    canvas.setAttribute('aria-label', '${title}游戏区域');
    root.appendChild(canvas);

    const dpad = document.createElement('div');
    dpad.className = '${p}-dpad';
    for (const item of DPAD_BUTTONS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = '${p}-dpad-' + item.corner;
      button.setAttribute('aria-label', item.aria);
      button.textContent = item.label;
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        this.tryMove(item.direction);
      });
      dpad.appendChild(button);
      this.buttons.push(button);
    }
    root.appendChild(dpad);
    container.appendChild(root);

    this.root = root;
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is not available');
    this.ctx = ctx;

    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('keydown', this.onKeyDown);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(root);
    }
    this.resize();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.engine.pause();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.render(this.engine.getState());
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.engine.resume();
    this.startLoop();
  }

  unmount(): void {
    this.destroyed = true;
    this.paused = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener('keydown', this.onKeyDown);
    this.canvas?.removeEventListener('pointerdown', this.onPointerDown);
    this.buttons.length = 0;
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
  }

  private startLoop(): void {
    if (this.rafId !== null || this.destroyed || this.paused) return;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  private frame = (now: number): void => {
    this.rafId = null;
    if (this.destroyed || this.paused) return;
    const delta = Math.min(Math.max(now - this.lastTime, 0), 100);
    this.lastTime = now;
    const outcome = this.engine.tick(delta);
    if (outcome.justEnded) this.finishRound(outcome.state);
    this.render(outcome.state);
    this.rafId = requestAnimationFrame(this.frame);
  };

  private startRound(): void {
    if (this.paused || this.destroyed) return;
    sound.play('select');
    this.render(this.engine.start());
  }

  private tryMove(direction: Direction): void {
    if (this.paused || this.destroyed) return;
    const status = this.engine.getState().status;
    if (status === 'ready' || status === 'over') {
      this.startRound();
      return;
    }
    const outcome = this.engine.move(direction);
    if (outcome.scored) sound.play('score');
    this.render(outcome.state);
  }

  private finishRound(state: GameState): void {
    const record = state.score > this.best;
    sound.play(record ? 'win' : 'lose');
    if (record) {
      this.best = state.score;
      store.set('best-score', state.score);
    }
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.paused || this.destroyed) return;
    const direction = KEY_DIRECTIONS[event.key];
    if (direction) {
      event.preventDefault();
      this.tryMove(direction);
      return;
    }
    if (event.key === 'r' || event.key === 'R') {
      event.preventDefault();
      this.startRound();
      return;
    }
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      const status = this.engine.getState().status;
      if (status === 'ready' || status === 'over') this.startRound();
    }
  };

  private onPointerDown = (event: PointerEvent): void => {
    event.preventDefault();
    if (this.paused || this.destroyed) return;
    const status = this.engine.getState().status;
    if (status === 'ready' || status === 'over') {
      this.startRound();
      return;
    }
    const cell = this.pointToCell(event.offsetX, event.offsetY);
    if (!cell) return;
    const state = this.engine.getState();
    const rowDelta = cell.row - state.player.row;
    const colDelta = cell.col - state.player.col;
    if (rowDelta === 0 && colDelta === 0) return;
    const direction: Direction =
      Math.abs(rowDelta) >= Math.abs(colDelta)
        ? rowDelta < 0
          ? 'up'
          : 'down'
        : colDelta < 0
          ? 'left'
          : 'right';
    this.tryMove(direction);
  };

  private pointToCell(x: number, y: number): { row: number; col: number } | null {
    const { board, boardX, boardY, cell } = this.layout;
    if (x < boardX || y < boardY || x >= boardX + board || y >= boardY + board) return null;
    const col = Math.min(BOARD_COLS - 1, Math.floor((x - boardX) / cell));
    const row = Math.min(BOARD_ROWS - 1, Math.floor((y - boardY) / cell));
    return { row, col };
  }

  private resize(): void {
    const root = this.root;
    const canvas = this.canvas;
    const ctx = this.ctx;
    if (!root || !canvas || !ctx) return;
    const rect = root.getBoundingClientRect();
    const width = Math.max(240, Math.floor(rect.width));
    const height = Math.max(240, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const hud = 96;
    const board = Math.max(150, Math.min(width - 36, height - hud - 64, 520));
    this.layout = {
      width,
      height,
      board,
      boardX: (width - board) / 2,
      boardY: hud + Math.max(0, (height - hud - 64 - board) / 2),
      cell: board / BOARD_COLS,
    };
    this.render(this.engine.getState());
  }

  private render(state: GameState): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { width, height, board, boardX, boardY, cell } = this.layout;

    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, '#070b14');
    bg.addColorStop(0.55, '#0b1224');
    bg.addColorStop(1, '#101a30');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = 'rgba(148, 163, 184, 0.05)';
    for (let x = 24; x < width; x += 32) {
      for (let y = 24; y < height; y += 32) {
        ctx.beginPath();
        ctx.arc(x, y, 1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.textBaseline = 'top';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 20px ' + FONT_FAMILY;
    ctx.fillText('${title.toUpperCase()}', 22, 20);
    ctx.fillStyle = '#8fa0bd';
    ctx.font = '12px ' + FONT_FAMILY;
    ctx.fillText('踩到星星得分 · 20 秒限时', 22, 46);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 22px ' + FONT_FAMILY;
    ctx.fillText(String(state.score), width - 22, 18);
    ctx.fillStyle = '#8fa0bd';
    ctx.font = '12px ' + FONT_FAMILY;
    ctx.fillText('最佳 ' + Math.max(this.best, state.score), width - 22, 46);
    ctx.textAlign = 'left';

    const ratio = Math.max(0, Math.min(1, state.timeLeftMs / DEFAULT_ROUND_MS));
    ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
    roundRect(ctx, boardX, 68, board, 6, 3);
    ctx.fill();
    const bar = ctx.createLinearGradient(boardX, 0, boardX + board, 0);
    bar.addColorStop(0, COLOR_ACCENT_2);
    bar.addColorStop(1, COLOR_ACCENT);
    ctx.fillStyle = bar;
    roundRect(ctx, boardX, 68, Math.max(6, board * ratio), 6, 3);
    ctx.fill();

    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    roundRect(ctx, boardX - 10, boardY - 10, board + 20, board + 20, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();

    for (let row = 0; row < BOARD_ROWS; row += 1) {
      for (let col = 0; col < BOARD_COLS; col += 1) {
        const x = boardX + col * cell + 4;
        const y = boardY + row * cell + 4;
        ctx.fillStyle = (row + col) % 2 === 0 ? 'rgba(148, 163, 184, 0.08)' : 'rgba(148, 163, 184, 0.04)';
        roundRect(ctx, x, y, cell - 8, cell - 8, Math.max(8, cell * 0.18));
        ctx.fill();
      }
    }

    const starX = boardX + (state.target.col + 0.5) * cell;
    const starY = boardY + (state.target.row + 0.5) * cell;
    ctx.save();
    ctx.shadowColor = 'rgba(251, 191, 36, 0.9)';
    ctx.shadowBlur = 22;
    ctx.fillStyle = COLOR_STAR;
    drawStar(ctx, starX, starY, cell * 0.3, cell * 0.13);
    ctx.fill();
    ctx.restore();

    const playerX = boardX + (state.player.col + 0.5) * cell;
    const playerY = boardY + (state.player.row + 0.5) * cell;
    ctx.save();
    ctx.shadowColor = 'rgba(139, 92, 246, 0.9)';
    ctx.shadowBlur = 20;
    const orb = ctx.createRadialGradient(
      playerX - cell * 0.08,
      playerY - cell * 0.08,
      2,
      playerX,
      playerY,
      cell * 0.32,
    );
    orb.addColorStop(0, '#e9d5ff');
    orb.addColorStop(0.55, COLOR_ACCENT);
    orb.addColorStop(1, '#4c1d95');
    ctx.fillStyle = orb;
    ctx.beginPath();
    ctx.arc(playerX, playerY, cell * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (this.paused) {
      this.drawOverlay('已暂停', '使用工具栏的继续按钮恢复游戏');
    } else if (state.status === 'ready') {
      this.drawOverlay('星之追逐', '点击 / 空格开始 · 方向键移动');
    } else if (state.status === 'over') {
      this.drawOverlay('时间到', '本局 ' + state.score + ' 分 · 点击 / 空格再来一局');
    }
  }

  private drawOverlay(title: string, subtitle: string): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { width, height, boardX, boardY, board } = this.layout;
    ctx.fillStyle = 'rgba(7, 11, 20, 0.72)';
    roundRect(ctx, boardX - 10, boardY - 10, board + 20, board + 20, 24);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 26px ' + FONT_FAMILY;
    ctx.fillText(title, width / 2, height / 2 - 12);
    ctx.fillStyle = '#8fa0bd';
    ctx.font = '13px ' + FONT_FAMILY;
    ctx.fillText(subtitle, width / 2, height / 2 + 22);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
  }
}
`;
}

export function stylesPhaserTemplate({ id }) {
  const p = `g-${id}`;
  return `/* ${id} — generated by pnpm new:game. Phaser host + touch controls. */
.${p}-root {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  background: #070b14;
}

.${p}-phaser-host {
  position: absolute;
  inset: 0;
}

.${p}-phaser-host canvas {
  display: block;
}

.${p}-dpad {
  position: absolute;
  right: 16px;
  bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  display: none;
  grid-template-columns: repeat(3, 50px);
  grid-template-rows: repeat(3, 50px);
  gap: 6px;
}

.${p}-dpad button {
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-radius: 14px;
  color: #e2e8f0;
  font-size: 18px;
  background: rgba(15, 23, 42, 0.72);
  backdrop-filter: blur(4px);
}

.${p}-dpad button:active {
  background: rgba(139, 92, 246, 0.34);
  transform: translateY(1px);
}

.${p}-dpad-up {
  grid-area: 1 / 2;
}

.${p}-dpad-left {
  grid-area: 2 / 1;
}

.${p}-dpad-down {
  grid-area: 3 / 2;
}

.${p}-dpad-right {
  grid-area: 2 / 3;
}

@media (pointer: coarse) {
  .${p}-dpad {
    display: grid;
  }
}

@media (max-height: 520px) {
  .${p}-dpad {
    right: 10px;
    bottom: calc(10px + env(safe-area-inset-bottom, 0px));
    grid-template-columns: repeat(3, 42px);
    grid-template-rows: repeat(3, 42px);
  }
}
`;
}

export function phaserSceneTemplate({ id, className, title }) {
  return `import Phaser from 'phaser';
import { sound } from '../../core';
import { storage } from '../../core/Storage';
import {
  BOARD_COLS,
  BOARD_ROWS,
  DEFAULT_ROUND_MS,
  StarChaseEngine,
  type Direction,
  type GameState,
} from './engine';

const store = storage.game('${id}');

const FONT_FAMILY = 'system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const KEY_DIRECTIONS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  W: 'up',
  s: 'down',
  S: 'down',
  a: 'left',
  A: 'left',
  d: 'right',
  D: 'right',
};

interface SceneLayout {
  width: number;
  height: number;
  board: number;
  boardX: number;
  boardY: number;
  cell: number;
}

/** ${title}：Phaser 3 示例。矢量绘制，无图片 / 音频资源，跟随容器 RESIZE。 */
export class ${className}Scene extends Phaser.Scene {
  private readonly engine = new StarChaseEngine();
  private backgroundGfx!: Phaser.GameObjects.Graphics;
  private boardGfx!: Phaser.GameObjects.Graphics;
  private scoreText!: Phaser.GameObjects.Text;
  private bestText!: Phaser.GameObjects.Text;
  private timeText!: Phaser.GameObjects.Text;
  private titleText!: Phaser.GameObjects.Text;
  private overlayTitle!: Phaser.GameObjects.Text;
  private overlayBody!: Phaser.GameObjects.Text;
  private best = 0;
  private paused = false;
  private destroyed = false;
  private layout: SceneLayout = {
    width: 320,
    height: 480,
    board: 280,
    boardX: 20,
    boardY: 96,
    cell: 56,
  };

  constructor(best: number) {
    super({ key: '${id}-scene' });
    this.best = best;
  }

  create(): void {
    this.backgroundGfx = this.add.graphics();
    this.boardGfx = this.add.graphics();

    this.titleText = this.add
      .text(0, 0, '${title.toUpperCase()}', {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        fontStyle: 'bold',
        color: '#f8fafc',
      })
      .setOrigin(0, 0);

    const labelStyle = { fontFamily: FONT_FAMILY, fontSize: '12px', color: '#8fa0bd' };
    this.scoreText = this.add.text(0, 0, '得分 0', labelStyle).setOrigin(0, 0);
    this.bestText = this.add.text(0, 0, '最佳 ' + this.best, labelStyle).setOrigin(0, 0);
    this.timeText = this.add.text(0, 0, '剩余 20.0s', labelStyle).setOrigin(1, 0);

    this.overlayTitle = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '28px',
        fontStyle: 'bold',
        color: '#f8fafc',
      })
      .setOrigin(0.5)
      .setVisible(false);
    this.overlayBody = this.add
      .text(0, 0, '', { fontFamily: FONT_FAMILY, fontSize: '14px', color: '#cbd5e1' })
      .setOrigin(0.5)
      .setVisible(false);

    this.input.keyboard?.on('keydown', this.handleKeyDown);
    this.input.on('pointerdown', this.handlePointerDown);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.handleShutdown);
  }

  override update(_time: number, delta: number): void {
    if (this.destroyed || this.paused) return;
    const outcome = this.engine.tick(Math.min(delta, 100));
    if (outcome.justEnded) this.finishRound(outcome.state);
    this.render(outcome.state);
  }

  pauseGame(): void {
    if (this.destroyed || this.paused) return;
    this.paused = true;
    this.engine.pause();
    this.render(this.engine.getState());
  }

  resumeGame(): void {
    if (this.destroyed || !this.paused) return;
    this.paused = false;
    this.engine.resume();
    this.render(this.engine.getState());
  }

  inputDirection(direction: Direction): void {
    if (this.destroyed || this.paused) return;
    this.tryMove(direction);
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    const direction = KEY_DIRECTIONS[event.key];
    if (direction) {
      event.preventDefault();
      this.tryMove(direction);
      return;
    }
    if (event.key === 'r' || event.key === 'R') {
      event.preventDefault();
      this.startRound();
      return;
    }
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      const status = this.engine.getState().status;
      if (status === 'ready' || status === 'over') this.startRound();
    }
  };

  private handlePointerDown = (pointer: Phaser.Input.Pointer): void => {
    if (this.destroyed || this.paused) return;
    const state = this.engine.getState();
    if (state.status === 'ready' || state.status === 'over') {
      this.startRound();
      return;
    }
    const { board, boardX, boardY, cell } = this.layout;
    if (pointer.x < boardX || pointer.y < boardY) return;
    if (pointer.x >= boardX + board || pointer.y >= boardY + board) return;
    const col = Math.min(BOARD_COLS - 1, Math.floor((pointer.x - boardX) / cell));
    const row = Math.min(BOARD_ROWS - 1, Math.floor((pointer.y - boardY) / cell));
    const rowDelta = row - state.player.row;
    const colDelta = col - state.player.col;
    if (rowDelta === 0 && colDelta === 0) return;
    const direction: Direction =
      Math.abs(rowDelta) >= Math.abs(colDelta)
        ? rowDelta < 0
          ? 'up'
          : 'down'
        : colDelta < 0
          ? 'left'
          : 'right';
    this.tryMove(direction);
  };

  private handleShutdown = (): void => {
    this.destroyed = true;
    this.input.keyboard?.off('keydown', this.handleKeyDown);
    this.input.off('pointerdown', this.handlePointerDown);
  };

  private startRound(): void {
    if (this.destroyed || this.paused) return;
    sound.play('select');
    this.render(this.engine.start());
  }

  private tryMove(direction: Direction): void {
    if (this.paused) return;
    const outcome = this.engine.move(direction);
    if (outcome.scored) sound.play('score');
    this.render(outcome.state);
  }

  private finishRound(state: GameState): void {
    const record = state.score > this.best;
    sound.play(record ? 'win' : 'lose');
    if (record) {
      this.best = state.score;
      store.set('best-score', state.score);
    }
  }

  private render(state: GameState): void {
    if (this.destroyed) return;
    const width = this.scale.width;
    const height = this.scale.height;
    const hud = 96;
    const board = Math.max(150, Math.min(width - 36, height - hud - 64, 520));
    this.layout = {
      width,
      height,
      board,
      boardX: (width - board) / 2,
      boardY: hud + Math.max(0, (height - hud - 64 - board) / 2),
      cell: board / BOARD_COLS,
    };
    const { boardX, boardY, cell } = this.layout;

    const bg = this.backgroundGfx;
    bg.clear();
    bg.fillGradientStyle(0x070b14, 0x0b1224, 0x101a30, 0x070b14, 1);
    bg.fillRect(0, 0, width, height);
    bg.fillStyle(0x94a3b8, 0.05);
    for (let x = 24; x < width; x += 32) {
      for (let y = 24; y < height; y += 32) {
        bg.fillCircle(x, y, 1);
      }
    }

    this.titleText.setPosition(22, 18);
    this.scoreText.setPosition(22, 52).setText('得分 ' + state.score);
    this.bestText.setPosition(22, 70).setText('最佳 ' + Math.max(this.best, state.score));
    this.timeText.setPosition(width - 22, 52).setText('剩余 ' + (state.timeLeftMs / 1000).toFixed(1) + 's');

    const gfx = this.boardGfx;
    gfx.clear();

    gfx.fillStyle(0x94a3b8, 0.16);
    gfx.fillRoundedRect(boardX, 46, board, 6, 3);
    const ratio = Math.max(0, Math.min(1, state.timeLeftMs / DEFAULT_ROUND_MS));
    gfx.fillStyle(0x8b5cf6, 1);
    gfx.fillRoundedRect(boardX, 46, Math.max(6, board * ratio), 6, 3);

    gfx.fillStyle(0x0f172a, 0.92);
    gfx.fillRoundedRect(boardX - 10, boardY - 10, board + 20, board + 20, 24);
    gfx.lineStyle(1, 0x94a3b8, 0.18);
    gfx.strokeRoundedRect(boardX - 10, boardY - 10, board + 20, board + 20, 24);

    for (let row = 0; row < BOARD_ROWS; row += 1) {
      for (let col = 0; col < BOARD_COLS; col += 1) {
        const x = boardX + col * cell + 4;
        const y = boardY + row * cell + 4;
        gfx.fillStyle(0x94a3b8, (row + col) % 2 === 0 ? 0.09 : 0.05);
        gfx.fillRoundedRect(x, y, cell - 8, cell - 8, Math.max(8, cell * 0.18));
      }
    }

    const starX = boardX + (state.target.col + 0.5) * cell;
    const starY = boardY + (state.target.row + 0.5) * cell;
    gfx.fillStyle(0xfbbf24, 0.18);
    gfx.fillCircle(starX, starY, cell * 0.42);
    gfx.fillStyle(0xfbbf24, 1);
    gfx.fillPoints(this.starPoints(starX, starY, cell * 0.3, cell * 0.13), true);

    const playerX = boardX + (state.player.col + 0.5) * cell;
    const playerY = boardY + (state.player.row + 0.5) * cell;
    gfx.fillStyle(0x8b5cf6, 0.22);
    gfx.fillCircle(playerX, playerY, cell * 0.38);
    gfx.fillStyle(0xa855f7, 1);
    gfx.fillCircle(playerX, playerY, cell * 0.27);
    gfx.fillStyle(0xe9d5ff, 1);
    gfx.fillCircle(playerX - cell * 0.08, playerY - cell * 0.08, cell * 0.08);

    const showOverlay = this.paused || state.status !== 'playing';
    this.overlayTitle
      .setVisible(showOverlay)
      .setPosition(width / 2, height / 2 - 18)
      .setText(
        this.paused
          ? '已暂停'
          : state.status === 'over'
            ? '时间到'
            : '星之追逐',
      );
    this.overlayBody
      .setVisible(showOverlay)
      .setPosition(width / 2, height / 2 + 18)
      .setText(
        this.paused
          ? '使用工具栏的继续按钮恢复游戏'
          : state.status === 'over'
            ? '本局 ' + state.score + ' 分 · 点击 / 空格再来一局'
            : '点击 / 空格开始 · 方向键移动',
      );
  }

  private starPoints(cx: number, cy: number, outer: number, inner: number): Phaser.Geom.Point[] {
    const points: Phaser.Geom.Point[] = [];
    for (let index = 0; index < 10; index += 1) {
      const radius = index % 2 === 0 ? outer : inner;
      const angle = -Math.PI / 2 + (index * Math.PI) / 5;
      points.push(new Phaser.Geom.Point(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius));
    }
    return points;
  }
}
`;
}

export function phaserGameTemplate({ id, className }) {
  const p = `g-${id}`;
  return `import Phaser from 'phaser';
import type { GameModule } from '../../core/GameModule';
import { createPhaserGame, destroyPhaserGame } from '../phaserLifecycle';
import { ${className}Scene } from './${className}Scene';
import type { Direction } from './engine';
import { storage } from '../../core/Storage';
import './styles.css';

const store = storage.game('${id}');

const DPAD_BUTTONS: ReadonlyArray<{ direction: Direction; label: string; corner: string; aria: string }> = [
  { direction: 'up', label: '▲', corner: 'up', aria: '向上移动' },
  { direction: 'left', label: '◀', corner: 'left', aria: '向左移动' },
  { direction: 'down', label: '▼', corner: 'down', aria: '向下移动' },
  { direction: 'right', label: '▶', corner: 'right', aria: '向右移动' },
];

function loadBestScore(): number {
  const saved = store.get<unknown>('best-score', 0);
  return typeof saved === 'number' && Number.isFinite(saved) && saved > 0 ? Math.floor(saved) : 0;
}

/**
 * Phaser 3 示例：懒加载、RESIZE、noAudio，并在 unmount 中彻底销毁。
 * 平台约定：音效由 sound.play 在场景层触发；分数通过 storage.game 持久化；
 * 成就需先在 core/achievements 注册事件类型，再调用 achievements.reportGameEvent(...)。
 */
export class ${className}Game implements GameModule {
  private root: HTMLDivElement | null = null;
  private game: Phaser.Game | null = null;
  private scene: ${className}Scene | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private phaserCleanup: (() => void) | null = null;

  mount(container: HTMLElement): void {
    const root = document.createElement('div');
    root.className = '${p}-root';

    const host = document.createElement('div');
    host.className = '${p}-phaser-host';
    root.appendChild(host);

    const dpad = document.createElement('div');
    dpad.className = '${p}-dpad';
    for (const item of DPAD_BUTTONS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = '${p}-dpad-' + item.corner;
      button.setAttribute('aria-label', item.aria);
      button.textContent = item.label;
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        this.scene?.inputDirection(item.direction);
      });
      dpad.appendChild(button);
    }
    root.appendChild(dpad);
    container.appendChild(root);
    this.root = root;

    const width = Math.max(host.clientWidth, 320);
    const height = Math.max(host.clientHeight, 320);
    const scene = new ${className}Scene(loadBestScore());
    this.scene = scene;

    const created = createPhaserGame(
      document,
      window,
      () =>
        new Phaser.Game({
          type: Phaser.AUTO,
          parent: host,
          backgroundColor: '#070b14',
          banner: false,
          disableContextMenu: true,
          audio: { noAudio: true },
          scale: {
            mode: Phaser.Scale.RESIZE,
            autoCenter: Phaser.Scale.NO_CENTER,
            width,
            height,
          },
          scene,
        }),
    );
    this.game = created.game;
    this.phaserCleanup = created.cleanup;

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry || !this.game) return;
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w < 16 || h < 16) return;
        if (w === this.game.scale.width && h === this.game.scale.height) return;
        this.game.scale.resize(w, h);
      });
      this.resizeObserver.observe(host);
    }
  }

  pause(): void {
    this.scene?.pauseGame();
  }

  resume(): void {
    this.scene?.resumeGame();
  }

  unmount(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.scene = null;
    if (this.game) {
      destroyPhaserGame(this.game, this.phaserCleanup);
      this.game = null;
    } else {
      this.phaserCleanup?.();
    }
    this.phaserCleanup = null;
    this.root?.remove();
    this.root = null;
  }
}
`;
}

/**
 * Builds every file for a new game. Keys are relative to the game folder.
 */
export function buildGameFiles({ id, name, type, categories, description }) {
  const className = pascalNameFromId(id);
  const title = name;
  const common = {
    'metadata.ts': metadataTemplate({ id, name, description, categories }),
    'index.ts': indexTemplate({ className, type }),
    'engine.ts': engineTemplate({ id }),
    'engine.test.ts': engineTestTemplate({ id }),
  };

  if (type === 'react') {
    return {
      ...common,
      [`${className}App.tsx`]: reactAppTemplate({ id, className, title }),
      [`${className}Game.ts`]: reactGameTemplate({ className }),
      'styles.css': stylesReactTemplate({ id }),
    };
  }
  if (type === 'canvas') {
    return {
      ...common,
      [`${className}Game.ts`]: canvasGameTemplate({ id, className, title }),
      'styles.css': stylesCanvasTemplate({ id }),
    };
  }
  return {
    ...common,
    [`${className}Game.ts`]: phaserGameTemplate({ id, className }),
    [`${className}Scene.ts`]: phaserSceneTemplate({ id, className, title }),
    'styles.css': stylesPhaserTemplate({ id }),
  };
}

function pascalNameFromId(id) {
  const pascal = id
    .split('-')
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
  return /^[0-9]/.test(pascal) ? `Game${pascal}` : pascal;
}
