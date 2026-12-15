import Phaser from 'phaser';
import { achievements, sound } from '../../core';
import { snakeScoreEvent } from '../milestoneEvents';
import { snakeGameOverCue } from '../soundCues';
import { SnakeEngine, type Direction, type Point, type SnakeState } from './engine';

const FONT_FAMILY = 'system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const COLOR_HEAD = 0xa3e635;
const COLOR_TAIL = 0x10b981;

export interface SnakeSceneOptions {
  highScore: number;
  onHighScore(score: number): void;
}

interface Layout {
  w: number;
  h: number;
  hudH: number;
  cell: number;
  originX: number;
  originY: number;
  boardW: number;
  boardH: number;
}

function lerpColor(from: number, to: number, t: number): number {
  const k = Math.min(1, Math.max(0, t));
  const fr = (from >> 16) & 0xff;
  const fg = (from >> 8) & 0xff;
  const fb = from & 0xff;
  const tr = (to >> 16) & 0xff;
  const tg = (to >> 8) & 0xff;
  const tb = to & 0xff;
  const r = Math.round(fr + (tr - fr) * k);
  const g = Math.round(fg + (tg - fg) * k);
  const b = Math.round(fb + (tb - fb) * k);
  return (r << 16) | (g << 8) | b;
}

const DIRECTION_VECTORS: Record<Direction, Point> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** Phaser scene rendering and timing for Snake. Drawing is vector-based, so no image assets are needed. */
export class SnakeScene extends Phaser.Scene {
  private readonly options: SnakeSceneOptions;
  private readonly engine = new SnakeEngine();
  private boardGfx!: Phaser.GameObjects.Graphics;
  private dynamicGfx!: Phaser.GameObjects.Graphics;
  private scoreLabel!: Phaser.GameObjects.Text;
  private scoreValue!: Phaser.GameObjects.Text;
  private bestLabel!: Phaser.GameObjects.Text;
  private bestValue!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private titleText!: Phaser.GameObjects.Text;
  private subtitleText!: Phaser.GameObjects.Text;
  private layoutData: Layout = {
    w: 320,
    h: 320,
    hudH: 48,
    cell: 12,
    originX: 10,
    originY: 56,
    boardW: 240,
    boardH: 240,
  };
  private accumulator = 0;
  private highScore: number;
  private newRecord = false;
  private hintDismissed = false;
  private swipeStart: { x: number; y: number } | null = null;
  private destroyed = false;

  constructor(options: SnakeSceneOptions) {
    super({ key: 'snake' });
    this.options = options;
    this.highScore = options.highScore;
  }

  create(): void {
    this.boardGfx = this.add.graphics();
    this.dynamicGfx = this.add.graphics();

    const textStyle = { fontFamily: FONT_FAMILY, color: '#8ea0c2' };
    this.scoreLabel = this.add.text(0, 0, '得分', textStyle);
    this.bestLabel = this.add.text(0, 0, '最高', textStyle).setOrigin(1, 0);
    this.scoreValue = this.add
      .text(0, 0, '0', { ...textStyle, color: '#f8fafc', fontStyle: 'bold' })
      .setOrigin(0, 0);
    this.bestValue = this.add
      .text(0, 0, String(this.highScore), { ...textStyle, color: '#fbbf24', fontStyle: 'bold' })
      .setOrigin(1, 0);

    this.hintText = this.add
      .text(0, 0, '方向键 / WASD / 滑动屏幕控制', {
        fontFamily: FONT_FAMILY,
        fontSize: '13px',
        color: '#e2e8f0',
        backgroundColor: '#0f172acc',
        padding: { x: 10, y: 6 },
      })
      .setOrigin(0.5, 1)
      .setAlpha(0.9);

    this.titleText = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '28px',
        fontStyle: 'bold',
        color: '#f8fafc',
      })
      .setOrigin(0.5)
      .setVisible(false);
    this.subtitleText = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '14px',
        color: '#cbd5e1',
        align: 'center',
        wordWrap: { width: 300 },
      })
      .setOrigin(0.5)
      .setVisible(false);

    this.setupKeyboard();
    this.setupPointer();

    this.scale.on(Phaser.Scale.Events.RESIZE, this.handleResize, this);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.destroyed = true;
      this.scale.off(Phaser.Scale.Events.RESIZE, this.handleResize, this);
      this.input.keyboard?.off(Phaser.Input.Keyboard.Events.ANY_KEY_DOWN, this.handleKeyDown, this);
      this.input.keyboard?.removeAllListeners();
      this.input.keyboard?.removeAllKeys(true);
      this.input.removeAllListeners();
      this.tweens.killAll();
    });
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.destroyed = true;
    });

    this.recomputeLayout();
    this.drawBoard();
    this.layoutTexts();
    this.render();
  }

  override update(_time: number, delta: number): void {
    if (this.destroyed) return;
    const state = this.engine.state;

    if (state.status === 'running') {
      this.accumulator += Math.min(delta, 100);
      const interval = this.tickInterval(state);
      while (this.accumulator >= interval) {
        this.accumulator -= interval;
        const result = this.engine.step();
        if (result.dead) {
          this.onGameOver();
          break;
        }
        if (result.ate) this.onEat();
        if (this.hasWon()) {
          this.onGameOver();
          break;
        }
      }
    }
    this.render();
  }

  private hasWon(): boolean {
    return this.engine.state.status === 'won';
  }

  /** Called by the DOM virtual D-pad and pointer swipes. */
  inputDirection(direction: Direction): void {
    if (this.engine.setDirection(direction)) {
      this.dismissHint();
    }
  }

  pauseGame(): void {
    if (this.scene.isActive()) this.scene.pause();
  }

  resumeGame(): void {
    if (this.scene.isPaused()) this.scene.resume();
  }

  private tickInterval(state: SnakeState): number {
    const growth = state.snake.length - 3;
    return Math.max(65, 155 - growth * 3.5);
  }

  private setupKeyboard(): void {
    const keyboard = this.input.keyboard;
    if (!keyboard) return;
    const C = Phaser.Input.Keyboard.KeyCodes;
    keyboard.addCapture([C.UP, C.DOWN, C.LEFT, C.RIGHT, C.SPACE, C.W, C.A, C.S, C.D, C.ENTER]);
    // Event-driven input: every keydown is handled, even very short taps between frames.
    keyboard.on(Phaser.Input.Keyboard.Events.ANY_KEY_DOWN, this.handleKeyDown, this);
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.destroyed || !this.scene.isActive()) return;
    const code = event.keyCode;
    const C = Phaser.Input.Keyboard.KeyCodes;
    if (this.engine.state.status !== 'running') {
      if (code === C.ENTER || code === C.SPACE) this.restartGame();
      return;
    }
    if (code === C.UP || code === C.W) this.inputDirection('up');
    else if (code === C.DOWN || code === C.S) this.inputDirection('down');
    else if (code === C.LEFT || code === C.A) this.inputDirection('left');
    else if (code === C.RIGHT || code === C.D) this.inputDirection('right');
  }

  private setupPointer(): void {
    this.input.on(Phaser.Input.Events.POINTER_DOWN, (pointer: Phaser.Input.Pointer) => {
      this.swipeStart = { x: pointer.x, y: pointer.y };
    });
    this.input.on(Phaser.Input.Events.POINTER_UP, (pointer: Phaser.Input.Pointer) => {
      const start = this.swipeStart;
      this.swipeStart = null;
      if (!start) return;
      const dx = pointer.x - start.x;
      const dy = pointer.y - start.y;
      const distance = Math.hypot(dx, dy);

      if (this.engine.state.status !== 'running') {
        this.restartGame();
        return;
      }
      if (distance < 24) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        this.inputDirection(dx > 0 ? 'right' : 'left');
      } else {
        this.inputDirection(dy > 0 ? 'down' : 'up');
      }
    });
  }

  private onEat(): void {
    const state = this.engine.state;
    sound.play('score');
    achievements.reportGameEvent(snakeScoreEvent(state.score));
    this.scoreValue.setText(String(state.score));
    if (state.score > this.highScore) {
      this.highScore = state.score;
      this.newRecord = true;
      this.bestValue.setText(String(this.highScore));
      this.options.onHighScore(this.highScore);
    }
    const head = state.snake[0];
    const { originX, originY, cell } = this.layoutData;
    if (head) {
      const popup = this.add
        .text(originX + (head.x + 0.5) * cell, originY + head.y * cell, '+10', {
          fontFamily: FONT_FAMILY,
          fontSize: `${Math.max(12, Math.round(cell * 0.6))}px`,
          fontStyle: 'bold',
          color: '#bef264',
        })
        .setOrigin(0.5);
      this.tweens.add({
        targets: popup,
        y: popup.y - cell * 1.4,
        alpha: 0,
        duration: 500,
        ease: 'Cubic.easeOut',
        onComplete: () => popup.destroy(),
      });
    }
  }

  private onGameOver(): void {
    const state = this.engine.state;
    const won = state.status === 'won';
    sound.play(snakeGameOverCue(won));
    this.cameras.main.shake(180, 0.005);
    const { originX, originY, boardW, boardH } = this.layoutData;
    const centerX = originX + boardW / 2;
    const centerY = originY + boardH / 2;
    const titleSize = Math.round(Phaser.Math.Clamp(boardW * 0.085, 20, 40));
    const subSize = Math.round(Phaser.Math.Clamp(boardW * 0.04, 12, 16));

    this.titleText
      .setText(won ? '完美通关！' : '游戏结束')
      .setFontSize(titleSize)
      .setPosition(centerX, centerY - titleSize * 0.7)
      .setVisible(true);
    this.subtitleText
      .setText(
        `${this.newRecord ? '新纪录！' : ''}得分 ${state.score}\n按 Enter 或点击屏幕重新开始`,
      )
      .setFontSize(subSize)
      .setPosition(centerX, centerY + subSize * 1.3)
      .setWordWrapWidth(Math.max(160, boardW * 0.9))
      .setVisible(true);
  }

  private restartGame(): void {
    this.engine.reset();
    sound.play('select');
    this.accumulator = 0;
    this.newRecord = false;
    this.scoreValue.setText('0');
    this.bestValue.setText(String(this.highScore));
    this.titleText.setVisible(false);
    this.subtitleText.setVisible(false);
    this.hintDismissed = false;
    this.hintText.setAlpha(0.9).setVisible(true);
  }

  private dismissHint(): void {
    if (this.hintDismissed) return;
    this.hintDismissed = true;
    this.tweens.add({ targets: this.hintText, alpha: 0, duration: 300 });
  }

  private handleResize(): void {
    if (this.destroyed) return;
    this.recomputeLayout();
    this.drawBoard();
    this.layoutTexts();
    this.render();
  }

  private recomputeLayout(): void {
    const w = Math.max(1, Math.floor(this.scale.width));
    const h = Math.max(1, Math.floor(this.scale.height));
    const hudH = Phaser.Math.Clamp(h * 0.1, 44, 62);
    const padX = Math.max(6, Math.min(24, w * 0.03));
    const padBottom = Math.max(6, Math.min(24, h * 0.03));
    const availW = w - padX * 2;
    const availH = h - hudH - padBottom;
    const { cols, rows } = this.engine;
    const cell = Math.max(4, Math.floor(Math.min(availW / cols, availH / rows)));
    const boardW = cell * cols;
    const boardH = cell * rows;
    this.layoutData = {
      w,
      h,
      hudH,
      cell,
      originX: Math.floor((w - boardW) / 2),
      originY: Math.floor(hudH + (availH - boardH) / 2),
      boardW,
      boardH,
    };
  }

  private layoutTexts(): void {
    const { w, h, hudH, originX, originY, boardW, boardH } = this.layoutData;
    const small = Math.round(Phaser.Math.Clamp(h * 0.024, 11, 14));
    const big = Math.round(Phaser.Math.Clamp(h * 0.05, 18, 28));
    const total = small + big + 2;
    const top = Math.max(4, (hudH - total) / 2);

    this.scoreLabel.setFontSize(small).setPosition(originX + 6, top);
    this.scoreValue.setFontSize(big).setPosition(originX + 6, top + small + 2);
    this.bestLabel.setFontSize(small).setPosition(originX + boardW - 6, top);
    this.bestValue.setFontSize(big).setPosition(originX + boardW - 6, top + small + 2);

    const centerX = originX + boardW / 2;
    this.hintText
      .setPosition(centerX, originY + boardH - 10)
      .setFontSize(Math.round(Phaser.Math.Clamp(w * 0.028, 11, 14)));
    const titleSize = Math.round(Phaser.Math.Clamp(boardW * 0.085, 20, 40));
    const subSize = Math.round(Phaser.Math.Clamp(boardW * 0.04, 12, 16));
    const centerY = originY + boardH / 2;
    this.titleText.setFontSize(titleSize).setPosition(centerX, centerY - titleSize * 0.7);
    this.subtitleText
      .setFontSize(subSize)
      .setPosition(centerX, centerY + subSize * 1.3)
      .setWordWrapWidth(Math.max(160, boardW * 0.9));
  }

  private drawBoard(): void {
    const g = this.boardGfx;
    const { originX, originY, boardW, boardH, cell } = this.layoutData;
    const { cols, rows } = this.engine;
    g.clear();

    g.fillStyle(0x0c1526, 1);
    g.fillRoundedRect(originX - 6, originY - 6, boardW + 12, boardH + 12, 14);
    g.lineStyle(1, 0x2b3d60, 0.9);
    g.strokeRoundedRect(originX - 6, originY - 6, boardW + 12, boardH + 12, 14);

    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        if ((x + y) % 2 === 0) {
          g.fillStyle(0xffffff, 0.022);
          g.fillRect(originX + x * cell, originY + y * cell, cell, cell);
        }
      }
    }
    g.lineStyle(1, 0xffffff, 0.035);
    for (let x = 1; x < cols; x += 1) {
      g.lineBetween(originX + x * cell, originY, originX + x * cell, originY + boardH);
    }
    for (let y = 1; y < rows; y += 1) {
      g.lineBetween(originX, originY + y * cell, originX + boardW, originY + y * cell);
    }
  }

  private render(): void {
    if (this.destroyed) return;
    const g = this.dynamicGfx;
    const state = this.engine.state;
    const { originX, originY, boardW, boardH, cell } = this.layoutData;
    g.clear();

    // Food (apple-like glowing orb)
    if (state.food) {
      const cx = originX + (state.food.x + 0.5) * cell;
      const cy = originY + (state.food.y + 0.5) * cell;
      const pulse = 1 + Math.sin(this.time.now / 190) * 0.08;
      g.fillStyle(0xfb7185, 0.16);
      g.fillCircle(cx, cy, cell * 0.56 * pulse);
      g.fillStyle(0xf43f5e, 1);
      g.fillCircle(cx, cy, cell * 0.33);
      g.fillStyle(0x34d399, 1);
      g.fillCircle(cx + cell * 0.11, cy - cell * 0.36, Math.max(1, cell * 0.085));
      g.fillStyle(0xffffff, 0.6);
      g.fillCircle(cx - cell * 0.11, cy - cell * 0.11, Math.max(1, cell * 0.075));
    }

    // Snake body
    const { snake } = state;
    const inset = Math.max(1, cell * 0.055);
    const radius = Math.max(2, cell * 0.28);
    for (let i = snake.length - 1; i >= 0; i -= 1) {
      const segment = snake[i]!;
      const t = snake.length > 1 ? i / (snake.length - 1) : 0;
      const color = lerpColor(COLOR_HEAD, COLOR_TAIL, t);
      g.fillStyle(color, 1);
      g.fillRoundedRect(
        originX + segment.x * cell + inset,
        originY + segment.y * cell + inset,
        cell - inset * 2,
        cell - inset * 2,
        radius,
      );
    }

    // Head details (eyes look toward the travel direction)
    const head = snake[0]!;
    const hcx = originX + (head.x + 0.5) * cell;
    const hcy = originY + (head.y + 0.5) * cell;
    const dir = DIRECTION_VECTORS[state.direction];
    const perpX = -dir.y;
    const perpY = dir.x;
    const eyeR = Math.max(1.2, cell * 0.115);
    const pupilR = Math.max(0.8, cell * 0.055);
    for (const side of [-1, 1]) {
      const ex = hcx + dir.x * cell * 0.16 + perpX * side * cell * 0.2;
      const ey = hcy + dir.y * cell * 0.16 + perpY * side * cell * 0.2;
      g.fillStyle(0xf8fafc, 1);
      g.fillCircle(ex, ey, eyeR);
      g.fillStyle(0x052e16, 1);
      g.fillCircle(ex + dir.x * cell * 0.04, ey + dir.y * cell * 0.04, pupilR);
    }

    // Game-over dimmer
    if (state.status !== 'running') {
      g.fillStyle(0x030712, 0.72);
      g.fillRoundedRect(originX - 6, originY - 6, boardW + 12, boardH + 12, 14);
    }
  }
}
