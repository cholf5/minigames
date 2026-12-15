import type { GameModule } from '../../core/GameModule';
import { achievements, sound } from '../../core';
import { storage } from '../../core/Storage';
import { tetrisLinesClearedEvent } from '../milestoneEvents';
import { tetrisOutcomeCues } from '../soundCues';
import {
  BOARD_COLS,
  BOARD_ROWS,
  SPAWN_SHAPES,
  TetrisEngine,
  getPieceCells,
  type ActivePiece,
  type TetrominoType,
} from './engine';

const store = storage.game('tetris');

const FONT_FAMILY = 'system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';

interface BlockPalette {
  base: string;
  light: string;
  dark: string;
}

const PALETTE: Record<TetrominoType, BlockPalette> = {
  I: { base: '#22d3ee', light: '#a5f3fc', dark: '#0e7490' },
  O: { base: '#facc15', light: '#fef08a', dark: '#a16207' },
  T: { base: '#a855f7', light: '#e9d5ff', dark: '#7e22ce' },
  S: { base: '#22c55e', light: '#bbf7d0', dark: '#15803d' },
  Z: { base: '#f43f5e', light: '#fecdd3', dark: '#be123c' },
  J: { base: '#3b82f6', light: '#bfdbfe', dark: '#1d4ed8' },
  L: { base: '#f97316', light: '#fed7aa', dark: '#c2410c' },
};

interface Layout {
  w: number;
  h: number;
  dpr: number;
  cell: number;
  boardX: number;
  boardY: number;
  boardW: number;
  boardH: number;
  sideW: number;
  panelPad: number;
  touchReserve: number;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawBlock(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  size: number,
  palette: BlockPalette,
  alpha = 1,
  ghost = false,
): void {
  const inset = Math.max(0.5, size * 0.045);
  const x = px + inset;
  const y = py + inset;
  const s = size - inset * 2;
  const radius = Math.max(2, size * 0.16);

  if (ghost) {
    ctx.save();
    ctx.globalAlpha = 0.34 * alpha;
    ctx.strokeStyle = palette.base;
    ctx.lineWidth = Math.max(1.5, size * 0.07);
    roundRectPath(ctx, x + 1, y + 1, s - 2, s - 2, radius);
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.globalAlpha = alpha;
  roundRectPath(ctx, x, y, s, s, radius);
  const gradient = ctx.createLinearGradient(x, y, x + s, y + s);
  gradient.addColorStop(0, palette.light);
  gradient.addColorStop(0.38, palette.base);
  gradient.addColorStop(1, palette.dark);
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,0.3)';
  roundRectPath(ctx, x + s * 0.16, y + s * 0.12, s * 0.68, s * 0.15, radius * 0.5);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, x + 0.5, y + 0.5, s - 1, s - 1, radius);
  ctx.stroke();
  ctx.restore();
}

/** Canvas 2D Tetris: responsive playfield + HUD, keyboard and touch controls. */
export class TetrisGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private engine: TetrisEngine = new TetrisEngine();
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private destroyed = false;
  private newRecord = false;
  private highScore = 0;
  private readonly hasCoarsePointer =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  private layout: Layout = {
    w: 320,
    h: 480,
    dpr: 1,
    cell: 18,
    boardX: 70,
    boardY: 4,
    boardW: 180,
    boardH: 360,
    sideW: 64,
    panelPad: 6,
    touchReserve: 0,
  };
  private readonly keysDown = new Set<string>();
  private softDropAccumulator = 0;
  private flashUntil = 0;
  private previousLines = 0;
  private previousLevel = 1;
  private previousStatus: 'playing' | 'over' = 'playing';
  private repeatTimers = new Map<HTMLButtonElement, { timeout: number; interval: number }>();

  mount(container: HTMLElement): void {
    this.destroyed = false;
    const saved = store.get<unknown>('high-score', 0);
    this.highScore = typeof saved === 'number' && Number.isFinite(saved) ? saved : 0;
    this.engine = new TetrisEngine();
    this.previousLines = 0;
    this.previousLevel = 1;
    this.previousStatus = 'playing';
    this.newRecord = false;

    const root = document.createElement('div');
    root.className = 'tetris-root';

    const canvas = document.createElement('canvas');
    canvas.className = 'tetris-canvas';
    canvas.setAttribute('aria-label', '俄罗斯方块游戏区域');
    root.appendChild(canvas);

    const controls = document.createElement('div');
    controls.className = 'touch-controls tetris-touch';
    const buttons: Array<{ label: string; aria: string; action: () => void; repeat?: boolean }> = [
      { label: '↺', aria: '逆时针旋转', action: () => this.safeRotate(-1) },
      { label: '◀', aria: '左移', action: () => this.safeMove(-1), repeat: true },
      { label: '▼', aria: '软降', action: () => this.safeSoftDrop(), repeat: true },
      { label: '▶', aria: '右移', action: () => this.safeMove(1), repeat: true },
      { label: '↻', aria: '顺时针旋转', action: () => this.safeRotate(1) },
      { label: '⤓', aria: '硬降', action: () => this.safeHardDrop() },
    ];
    for (const item of buttons) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tetris-touch-btn';
      button.setAttribute('aria-label', item.aria);
      button.textContent = item.label;
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        if (this.paused || this.destroyed) return;
        if (this.engine.status === 'over') {
          this.restart();
          return;
        }
        item.action();
        if (item.repeat) this.startRepeat(button, item.action);
      });
      const stop = () => this.stopRepeat(button);
      button.addEventListener('pointerup', stop);
      button.addEventListener('pointercancel', stop);
      button.addEventListener('pointerleave', stop);
      button.addEventListener('contextmenu', (event) => event.preventDefault());
      controls.appendChild(button);
    }
    root.appendChild(controls);
    container.appendChild(root);

    this.root = root;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    if (!this.ctx) throw new Error('Canvas 2D context is not available');

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    canvas.addEventListener('pointerdown', this.onCanvasPointerDown);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed) return;
        this.computeLayout();
        this.render();
      });
      this.resizeObserver.observe(root);
    }

    this.computeLayout();
    this.render();
    this.startLoop();
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.paused = true;
    this.clearTransientInput();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resume(): void {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.previousLines = this.engine.lines;
    this.previousLevel = this.engine.level;
    this.previousStatus = this.engine.status;
    this.startLoop();
  }

  unmount(): void {
    this.destroyed = true;
    this.paused = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    for (const button of Array.from(this.repeatTimers.keys())) this.stopRepeat(button);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    this.canvas?.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.root?.remove();
    this.root = null;
    this.canvas = null;
    this.ctx = null;
    this.keysDown.clear();
  }

  private startLoop(): void {
    if (this.rafId !== null || this.destroyed || this.paused) return;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  private frame = (now: number): void => {
    this.rafId = null;
    if (this.destroyed || this.paused) return;
    const dt = Math.min(Math.max(now - this.lastTime, 0), 100);
    this.lastTime = now;

    if (this.engine.status === 'playing') {
      const holdingSoft =
        this.keysDown.has('ArrowDown') || this.keysDown.has('s') || this.keysDown.has('S');
      if (holdingSoft) {
        this.softDropAccumulator += dt;
        while (this.softDropAccumulator >= 45) {
          this.softDropAccumulator -= 45;
          if (!this.engine.softDrop()) break;
          this.afterScoreChange();
        }
      } else {
        this.softDropAccumulator = 0;
      }
      this.engine.update(dt);
      this.afterScoreChange();
    }

    this.render();
    this.rafId = requestAnimationFrame(this.frame);
  };

  private afterScoreChange(): void {
    if (this.engine.score > this.highScore) {
      this.highScore = this.engine.score;
      this.newRecord = true;
      store.set('high-score', this.highScore);
    }
    if (this.engine.lines > this.previousLines) {
      const event = tetrisLinesClearedEvent(this.previousLines, this.engine.lines);
      this.flashUntil = performance.now() + 120;
      if (event) achievements.reportGameEvent(event);
    }
    const linesCleared = this.engine.lines - this.previousLines;
    const leveledUp = this.engine.level > this.previousLevel;
    const gameOver = this.previousStatus !== 'over' && this.engine.status === 'over';
    for (const cue of tetrisOutcomeCues({ linesCleared, leveledUp, gameOver })) {
      sound.play(cue);
    }
    this.previousLines = this.engine.lines;
    this.previousLevel = this.engine.level;
    this.previousStatus = this.engine.status;
  }

  private safeMove(dx: number): void {
    if (this.engine.status !== 'playing') return;
    this.engine.move(dx);
  }

  private safeRotate(direction: 1 | -1): void {
    if (this.engine.status !== 'playing') return;
    if (this.engine.rotate(direction)) sound.play('tick');
  }

  private safeSoftDrop(): void {
    if (this.engine.status !== 'playing') return;
    if (this.engine.softDrop()) this.afterScoreChange();
  }

  private safeHardDrop(): void {
    if (this.engine.status !== 'playing') return;
    const distance = this.engine.hardDrop();
    if (distance > 0) sound.play('hit');
    this.afterScoreChange();
    this.render();
  }

  private restart(): void {
    this.engine.reset();
    sound.play('select');
    this.highScore = Math.max(this.highScore, 0);
    this.newRecord = false;
    this.previousLines = 0;
    this.previousLevel = 1;
    this.previousStatus = 'playing';
    this.softDropAccumulator = 0;
    this.flashUntil = 0;
    this.render();
  }

  private startRepeat(button: HTMLButtonElement, action: () => void): void {
    this.stopRepeat(button);
    const delay = window.setTimeout(() => {
      const interval = window.setInterval(() => {
        if (this.paused || this.destroyed || this.engine.status !== 'playing') return;
        action();
      }, 55);
      this.repeatTimers.set(button, { timeout: 0, interval });
    }, 180);
    this.repeatTimers.set(button, { timeout: delay, interval: 0 });
  }

  private stopRepeat(button: HTMLButtonElement): void {
    const entry = this.repeatTimers.get(button);
    if (!entry) return;
    if (entry.timeout) window.clearTimeout(entry.timeout);
    if (entry.interval) window.clearInterval(entry.interval);
    this.repeatTimers.delete(button);
  }

  private onCanvasPointerDown = (): void => {
    if (this.destroyed || this.paused) return;
    if (this.engine.status === 'over') this.restart();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || this.paused) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return;
    }
    const key = event.key;
    const handled = [
      'ArrowLeft',
      'ArrowRight',
      'ArrowDown',
      'ArrowUp',
      ' ',
      'z',
      'Z',
      'x',
      'X',
      'a',
      'A',
      'd',
      'D',
      's',
      'S',
      'w',
      'W',
      'Enter',
    ];
    if (!handled.includes(key)) return;
    event.preventDefault();

    if (this.engine.status === 'over') {
      if ((key === 'Enter' || key === ' ') && !event.repeat) this.restart();
      return;
    }

    switch (key) {
      case 'ArrowLeft':
      case 'a':
      case 'A':
        this.safeMove(-1);
        break;
      case 'ArrowRight':
      case 'd':
      case 'D':
        this.safeMove(1);
        break;
      case 'ArrowDown':
      case 's':
      case 'S':
        this.keysDown.add(key);
        if (!event.repeat) this.safeSoftDrop();
        break;
      case 'ArrowUp':
      case 'x':
      case 'X':
      case 'w':
      case 'W':
        if (!event.repeat) this.safeRotate(1);
        break;
      case 'z':
      case 'Z':
        if (!event.repeat) this.safeRotate(-1);
        break;
      case ' ':
        if (!event.repeat) this.safeHardDrop();
        break;
      default:
        break;
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.keysDown.delete(event.key);
  };

  private onWindowBlur = (): void => {
    this.clearTransientInput();
  };

  private clearTransientInput(): void {
    this.keysDown.clear();
    this.softDropAccumulator = 0;
    for (const button of Array.from(this.repeatTimers.keys())) this.stopRepeat(button);
  }

  private computeLayout(): void {
    const root = this.root;
    const canvas = this.canvas;
    if (!root || !canvas) return;
    const w = Math.max(1, Math.floor(root.clientWidth));
    const h = Math.max(1, Math.floor(root.clientHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;

    const touchReserve = this.hasCoarsePointer
      ? Math.min(64, Math.max(48, Math.round(h * 0.09)))
      : 0;
    const pad = w < 480 ? 6 : 12;
    const sideW = Math.max(54, Math.min(168, Math.floor(w * (w < 560 ? 0.155 : 0.19))));
    const boardAreaW = w - sideW * 2 - pad * 2;
    const boardAreaH = h - pad * 2 - touchReserve;
    const cell = Math.max(
      6,
      Math.floor(Math.min(boardAreaW / BOARD_COLS, boardAreaH / BOARD_ROWS)),
    );
    const boardW = cell * BOARD_COLS;
    const boardH = cell * BOARD_ROWS;
    const boardX = Math.round((w - boardW) / 2);
    const boardY = Math.round(pad + Math.max(0, (boardAreaH - boardH) / 2));
    this.layout = {
      w,
      h,
      dpr,
      cell,
      boardX,
      boardY,
      boardW,
      boardH,
      sideW,
      panelPad: Math.max(5, Math.round(sideW * 0.08)),
      touchReserve,
    };
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const L = this.layout;
    ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
    ctx.clearRect(0, 0, L.w, L.h);

    // Backdrop behind the playfield
    roundRectPath(ctx, L.boardX - 5, L.boardY - 5, L.boardW + 10, L.boardH + 10, 12);
    ctx.fillStyle = '#0b1324';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Cell grid inside the playfield
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 1; c < BOARD_COLS; c += 1) {
      const x = L.boardX + c * L.cell + 0.5;
      ctx.moveTo(x, L.boardY);
      ctx.lineTo(x, L.boardY + L.boardH);
    }
    for (let r = 1; r < BOARD_ROWS; r += 1) {
      const y = L.boardY + r * L.cell + 0.5;
      ctx.moveTo(L.boardX, y);
      ctx.lineTo(L.boardX + L.boardW, y);
    }
    ctx.stroke();

    // Locked blocks
    for (let r = 0; r < BOARD_ROWS; r += 1) {
      const row = this.engine.board[r]!;
      for (let c = 0; c < BOARD_COLS; c += 1) {
        const type = row[c];
        if (!type) continue;
        drawBlock(ctx, L.boardX + c * L.cell, L.boardY + r * L.cell, L.cell, PALETTE[type]);
      }
    }

    // Ghost + active piece
    const active = this.engine.active;
    if (active && this.engine.status !== 'over') {
      const ghost: ActivePiece = { ...active, y: this.engine.ghostY() };
      if (ghost.y !== active.y) {
        for (const cell of getPieceCells(ghost)) {
          if (cell.y < 0) continue;
          drawBlock(
            ctx,
            L.boardX + cell.x * L.cell,
            L.boardY + cell.y * L.cell,
            L.cell,
            PALETTE[cell.type],
            1,
            true,
          );
        }
      }
      for (const cell of getPieceCells(active)) {
        if (cell.y < 0) continue;
        drawBlock(
          ctx,
          L.boardX + cell.x * L.cell,
          L.boardY + cell.y * L.cell,
          L.cell,
          PALETTE[cell.type],
        );
      }
    }

    // Line clear flash
    if (this.flashUntil > performance.now()) {
      const remaining = (this.flashUntil - performance.now()) / 120;
      ctx.fillStyle = `rgba(255,255,255,${Math.max(0, remaining) * 0.22})`;
      ctx.fillRect(L.boardX, L.boardY, L.boardW, L.boardH);
    }

    this.renderStatsPanel(ctx);
    this.renderNextPanel(ctx);

    if (this.engine.status === 'over') this.renderGameOver(ctx);
  }

  private fillText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    size: number,
    weight: number,
    color: string,
    align: CanvasTextAlign = 'left',
  ): void {
    let fontSize = size;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.fillStyle = color;
    for (let i = 0; i < 6; i += 1) {
      ctx.font = `${weight} ${fontSize}px ${FONT_FAMILY}`;
      if (ctx.measureText(text).width <= maxWidth || fontSize <= 8) break;
      fontSize -= 1;
    }
    ctx.fillText(text, x, y);
  }

  private renderStatsPanel(ctx: CanvasRenderingContext2D): void {
    const L = this.layout;
    const x = Math.max(4, L.boardX - 8 - L.sideW);
    const y = L.boardY;
    const w = L.sideW;
    const h = Math.min(L.boardH, L.h - y - 4);
    const p = L.panelPad;

    roundRectPath(ctx, x, y, w, h, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const labelSize = Math.max(9, Math.min(12, Math.round(w * 0.1)));
    const valueSize = Math.max(13, Math.min(22, Math.round(w * 0.17)));
    const items: Array<[string, string]> = [
      ['得分', String(this.engine.score)],
      ['最高', String(this.highScore)],
      ['等级', String(this.engine.level)],
      ['消行', String(this.engine.lines)],
    ];
    const innerH = h - p * 2;
    const itemH = innerH / items.length;
    items.forEach(([label, value], index) => {
      const top = y + p + index * itemH;
      this.fillText(ctx, label, x + p, top + itemH * 0.12, w - p * 2, labelSize, 500, '#94a3b8');
      const valueColor = index === 1 ? '#fbbf24' : '#f8fafc';
      this.fillText(
        ctx,
        value,
        x + p,
        top + itemH * 0.12 + labelSize + 4,
        w - p * 2,
        valueSize,
        700,
        valueColor,
      );
      if (index < items.length - 1) {
        const lineY = top + itemH - 2;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
        ctx.beginPath();
        ctx.moveTo(x + p, lineY);
        ctx.lineTo(x + w - p, lineY);
        ctx.stroke();
      }
    });
  }

  private renderNextPanel(ctx: CanvasRenderingContext2D): void {
    const L = this.layout;
    const x = Math.min(L.w - 4 - L.sideW, L.boardX + L.boardW + 8);
    const y = L.boardY;
    const w = L.sideW;
    const h = Math.min(L.boardH, L.h - y - 4);
    const p = L.panelPad;

    roundRectPath(ctx, x, y, w, h, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const titleSize = Math.max(9, Math.min(12, Math.round(w * 0.1)));
    this.fillText(ctx, '下一个', x + p, y + p, w - p * 2, titleSize, 500, '#94a3b8');
    const titleH = titleSize + 8;

    const previews = this.engine.queue.slice(0, 3);
    const gap = Math.max(4, Math.round(h * 0.012));
    const areaTop = y + p + titleH;
    const areaH = h - p * 2 - titleH;
    const boxH = Math.max(28, (areaH - gap * (previews.length - 1)) / Math.max(1, previews.length));

    previews.forEach((type, index) => {
      const boxY = areaTop + index * (boxH + gap);
      const boxW = w - p * 2;
      roundRectPath(ctx, x + p, boxY, boxW, boxH, 8);
      ctx.fillStyle = 'rgba(2, 6, 23, 0.45)';
      ctx.fill();
      if (index === 0) {
        ctx.strokeStyle = 'rgba(139, 92, 246, 0.35)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      const shape = SPAWN_SHAPES[type];
      const bounds = shapeBounds(shape);
      const mini = Math.max(
        4,
        Math.min((boxW - 10) / bounds.width, (boxH - 8) / bounds.height, L.cell * 0.55, 20),
      );
      const startX = x + p + (boxW - bounds.width * mini) / 2;
      const startY = boxY + (boxH - bounds.height * mini) / 2;
      for (let r = 0; r < shape.length; r += 1) {
        for (let c = 0; c < shape.length; c += 1) {
          if (!shape[r]![c]) continue;
          drawBlock(
            ctx,
            startX + (c - bounds.minCol) * mini,
            startY + (r - bounds.minRow) * mini,
            mini,
            PALETTE[type],
          );
        }
      }
    });
  }

  private renderGameOver(ctx: CanvasRenderingContext2D): void {
    const L = this.layout;
    ctx.fillStyle = 'rgba(3, 7, 18, 0.66)';
    ctx.fillRect(0, 0, L.w, L.h);

    const cardW = Math.min(Math.max(L.boardW * 0.94, 230), L.w - 24);
    const cardH = 168;
    const cardX = Math.round((L.w - cardW) / 2);
    const cardY = Math.round(Math.max(8, (L.h - cardH) / 2));

    roundRectPath(ctx, cardX, cardY, cardW, cardH, 18);
    ctx.fillStyle = '#101a2e';
    ctx.fill();
    ctx.strokeStyle = 'rgba(139, 92, 246, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const cx = L.w / 2;
    let y = cardY + 22;
    this.fillText(ctx, '游戏结束', cx, y, cardW - 24, 24, 800, '#f8fafc', 'center');
    y += 38;
    this.fillText(
      ctx,
      `${this.newRecord ? '新纪录！' : ''}得分 ${this.engine.score} · 最高 ${this.highScore}`,
      cx,
      y,
      cardW - 24,
      14,
      600,
      this.newRecord ? '#fbbf24' : '#cbd5e1',
      'center',
    );
    y += 30;
    this.fillText(
      ctx,
      '点击屏幕 / 按 Enter 重新开始',
      cx,
      y,
      cardW - 24,
      13,
      500,
      '#94a3b8',
      'center',
    );
    y += 26;
    this.fillText(
      ctx,
      '↻ 旋转 · ⤓ 硬降',
      cx,
      y,
      cardW - 24,
      12,
      400,
      'rgba(148,163,184,0.7)',
      'center',
    );
  }
}

function shapeBounds(shape: number[][]): {
  minRow: number;
  maxRow: number;
  minCol: number;
  maxCol: number;
  width: number;
  height: number;
} {
  let minRow = Infinity;
  let maxRow = -Infinity;
  let minCol = Infinity;
  let maxCol = -Infinity;
  for (let r = 0; r < shape.length; r += 1) {
    for (let c = 0; c < shape.length; c += 1) {
      if (!shape[r]![c]) continue;
      minRow = Math.min(minRow, r);
      maxRow = Math.max(maxRow, r);
      minCol = Math.min(minCol, c);
      maxCol = Math.max(maxCol, c);
    }
  }
  return {
    minRow,
    maxRow,
    minCol,
    maxCol,
    width: maxCol - minCol + 1,
    height: maxRow - minRow + 1,
  };
}
