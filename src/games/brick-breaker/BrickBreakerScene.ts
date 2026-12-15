import Phaser from 'phaser';
import { achievements, sound } from '../../core';
import { brickBreakerGameWonEvent } from '../milestoneEvents';
import { brickBreakerFrameCues } from '../soundCues';
import {
  LEVELS,
  LEVEL_COUNT,
  MAX_FRAME_DT,
  START_LIVES,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  BrickBreakerEngine,
  type Ball,
  type Brick,
  type Paddle,
  type UpdateResult,
} from './engine';

const FONT_FAMILY = 'system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const COLOR_BG = 0x070b14;
const LEVEL_CLEAR_DELAY = 1.35;
const MAX_PARTICLES = 240;
const TRAIL_LENGTH = 9;
const PADDLE_FLASH_TIME = 0.22;

interface Palette {
  base: number;
  light: number;
  dark: number;
}

const PALETTES: Record<number, Palette> = {
  1: { base: 0x22d3ee, light: 0x67e8f9, dark: 0x0e5f78 },
  2: { base: 0xa78bfa, light: 0xc4b5fd, dark: 0x5b21b6 },
  3: { base: 0xfbbf24, light: 0xfde68a, dark: 0xb45309 },
};

function paletteFor(maxHp: number): Palette {
  return PALETTES[maxHp] ?? PALETTES[1]!;
}

export interface BrickBreakerSceneOptions {
  highScore: number;
  onHighScore(score: number): void;
}

interface Layout {
  w: number;
  h: number;
  hudH: number;
  scale: number;
  offX: number;
  offY: number;
  boardW: number;
  boardH: number;
  cx: number;
  cy: number;
  hudTop: number;
  hudSmall: number;
  hudBig: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: number;
  size: number;
}

interface TrailPoint {
  x: number;
  y: number;
}

interface Star {
  nx: number;
  ny: number;
  r: number;
  alpha: number;
}

/**
 * Phaser scene for Brick Breaker. The logical 800×600 playfield is drawn inside a
 * container that is scaled uniformly and centered; HUD and overlays are drawn in
 * screen space so text stays crisp at every container size.
 */
export class BrickBreakerScene extends Phaser.Scene {
  private readonly options: BrickBreakerSceneOptions;
  private readonly engine = new BrickBreakerEngine();

  private layoutData: Layout = {
    w: 320,
    h: 320,
    hudH: 46,
    scale: 0.4,
    offX: 0,
    offY: 46,
    boardW: 320,
    boardH: 240,
    cx: 160,
    cy: 166,
    hudTop: 4,
    hudSmall: 11,
    hudBig: 17,
  };

  private bgGfx!: Phaser.GameObjects.Graphics;
  private worldContainer!: Phaser.GameObjects.Container;
  private fieldGfx!: Phaser.GameObjects.Graphics;
  private dynamicGfx!: Phaser.GameObjects.Graphics;
  private overlayGfx!: Phaser.GameObjects.Graphics;
  private hudGfx!: Phaser.GameObjects.Graphics;

  private scoreLabel!: Phaser.GameObjects.Text;
  private scoreValue!: Phaser.GameObjects.Text;
  private bestLabel!: Phaser.GameObjects.Text;
  private bestValue!: Phaser.GameObjects.Text;
  private levelText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private titleText!: Phaser.GameObjects.Text;
  private subtitleText!: Phaser.GameObjects.Text;
  private restartText!: Phaser.GameObjects.Text;

  private readonly heldKeys = new Set<'left' | 'right'>();
  private particles: Particle[] = [];
  private trail: TrailPoint[] = [];
  private paddleFlash = 0;
  private loseFlash = 0;
  private levelClearTimer = 0;
  private highScore: number;
  private newRecord = false;
  private destroyed = false;
  private timeAlive = 0;
  private readonly stars: Star[] = [];

  constructor(options: BrickBreakerSceneOptions) {
    super({ key: 'brick-breaker' });
    this.options = options;
    this.highScore = options.highScore;
  }

  create(): void {
    for (let i = 0; i < 46; i += 1) {
      this.stars.push({
        nx: ((i * 97 + 13) % 101) / 101,
        ny: ((i * 53 + 7) % 97) / 97,
        r: 0.6 + ((i * 17) % 10) * 0.14,
        alpha: 0.06 + ((i * 29) % 10) * 0.012,
      });
    }

    this.bgGfx = this.add.graphics();
    this.worldContainer = this.add.container(0, 0);
    this.fieldGfx = this.add.graphics();
    this.dynamicGfx = this.add.graphics();
    this.worldContainer.add([this.fieldGfx, this.dynamicGfx]);
    this.overlayGfx = this.add.graphics();
    this.hudGfx = this.add.graphics();

    const labelStyle = { fontFamily: FONT_FAMILY, color: '#8ea0c2' };
    this.scoreLabel = this.add.text(0, 0, '得分', labelStyle);
    this.bestLabel = this.add.text(0, 0, '最高', labelStyle);
    this.scoreValue = this.add
      .text(0, 0, '0', { ...labelStyle, color: '#f8fafc', fontStyle: 'bold' })
      .setOrigin(0, 0);
    this.bestValue = this.add
      .text(0, 0, String(this.highScore), { ...labelStyle, color: '#fbbf24', fontStyle: 'bold' })
      .setOrigin(0, 0);
    this.levelText = this.add
      .text(0, 0, '', { ...labelStyle, color: '#cbd5e1', fontStyle: 'bold' })
      .setOrigin(0, 0.5);

    this.hintText = this.add
      .text(0, 0, '点击或按空格发球 · 拖动 / ← → 移动挡板', {
        fontFamily: FONT_FAMILY,
        color: '#e2e8f0',
        backgroundColor: '#0f172acc',
        padding: { x: 10, y: 6 },
        align: 'center',
      })
      .setOrigin(0.5, 0.5)
      .setVisible(false);
    this.titleText = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        fontStyle: 'bold',
        color: '#f8fafc',
      })
      .setOrigin(0.5)
      .setVisible(false);
    this.subtitleText = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        color: '#cbd5e1',
        align: 'center',
      })
      .setOrigin(0.5)
      .setVisible(false);
    this.restartText = this.add
      .text(0, 0, '再来一局', {
        fontFamily: FONT_FAMILY,
        fontStyle: 'bold',
        color: '#ffffff',
      })
      .setOrigin(0.5)
      .setVisible(false);

    this.setupKeyboard();
    this.setupPointer();

    this.scale.on(Phaser.Scale.Events.RESIZE, this.handleResize, this);
    this.events.on(Phaser.Scenes.Events.PAUSE, this.handleScenePause, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.destroyed = true;
      this.scale.off(Phaser.Scale.Events.RESIZE, this.handleResize, this);
      this.events.off(Phaser.Scenes.Events.PAUSE, this.handleScenePause, this);
      this.input.keyboard?.off(Phaser.Input.Keyboard.Events.ANY_KEY_DOWN, this.handleKeyDown, this);
      this.input.keyboard?.off(Phaser.Input.Keyboard.Events.ANY_KEY_UP, this.handleKeyUp, this);
      this.input.keyboard?.removeAllListeners();
      this.input.keyboard?.removeAllKeys(true);
      this.input.removeAllListeners();
      this.tweens.killAll();
      this.heldKeys.clear();
      this.particles = [];
      this.trail = [];
    });
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.destroyed = true;
    });

    this.recomputeLayout();
    this.drawBackground();
    this.drawField();
    this.layoutTexts();
    this.render();
  }

  override update(_time: number, delta: number): void {
    if (this.destroyed) return;
    const dt = Math.min(Math.max(delta, 0) / 1000, MAX_FRAME_DT);
    this.timeAlive += dt;

    const status = this.engine.state.status;
    if (status === 'ready' || status === 'playing') {
      const left = this.heldKeys.has('left');
      const right = this.heldKeys.has('right');
      if (left !== right) this.engine.movePaddle(left ? -1 : 1, dt);
    }

    const result = this.engine.update(dt);
    this.processResult(result);

    if (this.engine.state.status === 'level-clear') {
      this.levelClearTimer -= dt;
      if (this.levelClearTimer <= 0) this.advanceLevel();
    }

    this.updateEffects(dt);
    this.render();
  }

  pauseGame(): void {
    this.heldKeys.clear();
    if (this.scene.isActive()) this.scene.pause();
  }

  resumeGame(): void {
    if (this.scene.isPaused()) this.scene.resume();
  }

  // ---------- Input ----------

  private setupKeyboard(): void {
    const keyboard = this.input.keyboard;
    if (!keyboard) return;
    const C = Phaser.Input.Keyboard.KeyCodes;
    keyboard.addCapture([C.LEFT, C.RIGHT, C.A, C.D, C.SPACE, C.ENTER]);
    // Event-driven input: short taps still register even between frames.
    keyboard.on(Phaser.Input.Keyboard.Events.ANY_KEY_DOWN, this.handleKeyDown, this);
    keyboard.on(Phaser.Input.Keyboard.Events.ANY_KEY_UP, this.handleKeyUp, this);
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.destroyed || !this.scene.isActive()) return;
    const C = Phaser.Input.Keyboard.KeyCodes;
    const code = event.keyCode;
    if (code === C.LEFT || code === C.A) {
      this.heldKeys.add('left');
      return;
    }
    if (code === C.RIGHT || code === C.D) {
      this.heldKeys.add('right');
      return;
    }
    if (code === C.SPACE || code === C.ENTER) {
      const status = this.engine.state.status;
      if (status === 'ready') this.launchBall();
      else if (status === 'level-clear') this.advanceLevel();
      else if (status === 'game-over' || status === 'victory') this.restartGame();
    }
  }

  private handleKeyUp(event: KeyboardEvent): void {
    const C = Phaser.Input.Keyboard.KeyCodes;
    const code = event.keyCode;
    if (code === C.LEFT || code === C.A) this.heldKeys.delete('left');
    if (code === C.RIGHT || code === C.D) this.heldKeys.delete('right');
  }

  private setupPointer(): void {
    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.handlePointerDown, this);
    this.input.on(Phaser.Input.Events.POINTER_MOVE, this.handlePointerMove, this);
  }

  private handlePointerDown(pointer: Phaser.Input.Pointer): void {
    if (this.destroyed || !this.scene.isActive()) return;
    this.movePaddleToScreenX(pointer.x);
    const status = this.engine.state.status;
    if (status === 'ready') this.launchBall();
    else if (status === 'level-clear') this.advanceLevel();
    else if (status === 'game-over' || status === 'victory') this.restartGame();
  }

  private handlePointerMove(pointer: Phaser.Input.Pointer): void {
    if (this.destroyed || !this.scene.isActive()) return;
    const native = pointer.event as (Event & { pointerType?: string }) | undefined;
    const isMouse =
      (typeof MouseEvent !== 'undefined' && native instanceof MouseEvent) ||
      native?.pointerType === 'mouse';
    if (!pointer.isDown && !isMouse) return;
    this.movePaddleToScreenX(pointer.x);
  }

  private movePaddleToScreenX(screenX: number): void {
    const { offX, scale } = this.layoutData;
    this.engine.setPaddleX((screenX - offX) / scale);
  }

  private handleScenePause(): void {
    this.heldKeys.clear();
  }

  // ---------- Game flow helpers ----------

  private launchBall(): void {
    if (!this.engine.launch()) return;
    sound.play('select');
    this.paddleFlash = 0.16;
  }

  private advanceLevel(): void {
    if (!this.engine.nextLevel()) return;
    this.levelClearTimer = 0;
    this.trail = [];
    this.particles = [];
    this.paddleFlash = 0.35;
  }

  private restartGame(): void {
    this.engine.reset();
    sound.play('select');
    this.newRecord = false;
    this.particles = [];
    this.trail = [];
    this.levelClearTimer = 0;
    this.paddleFlash = 0;
    this.loseFlash = 0;
  }

  private processResult(result: UpdateResult): void {
    const state = this.engine.state;
    for (const cue of brickBreakerFrameCues(result)) sound.play(cue);
    if (result.paddleHit) {
      this.paddleFlash = PADDLE_FLASH_TIME;
      this.spawnPaddleSparks();
    }
    for (const hit of result.hits) {
      const brick = hit.brick;
      this.spawnBurst(
        brick.x + brick.width / 2,
        brick.y + brick.height / 2,
        brick.width,
        brick.height,
        brick.maxHp,
        hit.destroyed,
      );
      if (hit.destroyed) this.cameras.main.shake(60, 0.002);
    }
    if (state.score > this.highScore) {
      this.highScore = state.score;
      this.newRecord = true;
      this.options.onHighScore(this.highScore);
    }
    if (result.lostBall) {
      this.loseFlash = 0.5;
      this.trail = [];
      if (result.gameOver) this.cameras.main.shake(220, 0.006);
    }
    if (result.levelCleared) {
      this.trail = [];
      if (result.won) {
        this.levelClearTimer = 0;
        this.cameras.main.shake(140, 0.003);
        achievements.reportGameEvent(brickBreakerGameWonEvent());
      } else {
        this.levelClearTimer = LEVEL_CLEAR_DELAY;
      }
    }
  }

  private spawnBurst(
    cx: number,
    cy: number,
    width: number,
    height: number,
    maxHp: number,
    destroyed: boolean,
  ): void {
    const palette = paletteFor(maxHp);
    const count = destroyed ? 14 : 6;
    const baseSpeed = destroyed ? 140 : 80;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = baseSpeed * (0.4 + Math.random() * 0.9);
      const life = 0.4 + Math.random() * 0.35;
      this.particles.push({
        x: cx + (Math.random() - 0.5) * width * 0.65,
        y: cy + (Math.random() - 0.5) * height * 0.55,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40,
        life,
        maxLife: life,
        color: Math.random() < 0.35 ? palette.light : palette.base,
        size: 2.5 + Math.random() * 3,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private spawnPaddleSparks(): void {
    const { paddle, ball } = this.engine.state;
    const sx = Phaser.Math.Clamp(ball.x, paddle.x - paddle.width / 2, paddle.x + paddle.width / 2);
    const sy = paddle.y - paddle.height / 2;
    for (let i = 0; i < 7; i += 1) {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.8;
      const speed = 50 + Math.random() * 90;
      const life = 0.25 + Math.random() * 0.2;
      this.particles.push({
        x: sx + (Math.random() - 0.5) * 14,
        y: sy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life,
        maxLife: life,
        color: Math.random() < 0.5 ? 0xf8fafc : 0x67e8f9,
        size: 2 + Math.random() * 2,
      });
    }
  }

  private updateEffects(dt: number): void {
    this.paddleFlash = Math.max(0, this.paddleFlash - dt);
    this.loseFlash = Math.max(0, this.loseFlash - dt);
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i]!;
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 300 * dt;
      p.vx *= Math.max(0, 1 - 1.4 * dt);
    }

    const state = this.engine.state;
    if (state.status === 'playing') {
      const last = this.trail[this.trail.length - 1];
      if (!last || Math.abs(last.x - state.ball.x) + Math.abs(last.y - state.ball.y) > 1.5) {
        this.trail.push({ x: state.ball.x, y: state.ball.y });
        if (this.trail.length > TRAIL_LENGTH) this.trail.shift();
      }
    } else if (this.trail.length > 0) {
      this.trail = [];
    }
  }

  // ---------- Layout & static drawing ----------

  private handleResize(): void {
    if (this.destroyed) return;
    this.recomputeLayout();
    this.drawBackground();
    this.layoutTexts();
    this.render();
  }

  private recomputeLayout(): void {
    const w = Math.max(1, Math.floor(this.scale.width));
    const h = Math.max(1, Math.floor(this.scale.height));
    const hudH = Math.round(Phaser.Math.Clamp(h * 0.085, 44, 62));
    const pad = Math.max(6, Math.min(16, w * 0.02));
    const availW = w - pad * 2;
    const availH = h - hudH - pad * 2;
    const scale = Math.max(0.05, Math.min(availW / WORLD_WIDTH, availH / WORLD_HEIGHT));
    const boardW = WORLD_WIDTH * scale;
    const boardH = WORLD_HEIGHT * scale;
    // Center the HUD + playfield as one group so the HUD stays attached to the board
    // on tall portrait screens as well as on short landscape screens.
    const offX = Math.round((w - boardW) / 2);
    const groupTop = Math.round((h - (hudH + boardH)) / 2);
    const offY = groupTop + hudH;
    const hudSmall = Math.round(Phaser.Math.Clamp(h * 0.021, 11, 13));
    const hudBig = Math.round(Phaser.Math.Clamp(h * 0.043, 17, 25));
    const hudTop = groupTop + Math.max(4, (hudH - (hudSmall + hudBig + 3)) / 2);

    this.layoutData = {
      w,
      h,
      hudH,
      scale,
      offX,
      offY,
      boardW,
      boardH,
      cx: offX + boardW / 2,
      cy: offY + boardH / 2,
      hudTop,
      hudSmall,
      hudBig,
    };
    this.worldContainer.setPosition(offX, offY).setScale(scale);
  }

  private drawBackground(): void {
    const g = this.bgGfx;
    const { w, h, offX, offY, boardW, boardH } = this.layoutData;
    g.clear();
    g.fillStyle(COLOR_BG, 1);
    g.fillRect(0, 0, w, h);

    // Soft corner glows built from layered translucent circles.
    const glowR = Math.max(w, h) * 0.55;
    for (let i = 0; i < 3; i += 1) {
      const factor = 1 - i * 0.28;
      g.fillStyle(0x22d3ee, 0.022);
      g.fillCircle(w * 0.14, h * 0.08, glowR * factor);
      g.fillStyle(0x8b5cf6, 0.026);
      g.fillCircle(w * 0.88, h * 0.9, glowR * factor);
    }
    for (const star of this.stars) {
      g.fillStyle(0xffffff, star.alpha);
      g.fillCircle(star.nx * w, star.ny * h, star.r);
    }

    // Playfield base with rounded corners + outer frame.
    g.fillStyle(0x0b1220, 1);
    g.fillRoundedRect(offX - 4, offY - 4, boardW + 8, boardH + 8, 12);
    g.fillStyle(0x0a1124, 1);
    g.fillRoundedRect(offX, offY, boardW, boardH, 8);
  }

  private drawField(): void {
    const g = this.fieldGfx;
    g.clear();
    g.lineStyle(1, 0xffffff, 0.028);
    for (let x = 80; x < WORLD_WIDTH; x += 80) {
      g.lineBetween(x, 0, x, WORLD_HEIGHT);
    }
    for (let y = 60; y < WORLD_HEIGHT; y += 60) {
      g.lineBetween(0, y, WORLD_WIDTH, y);
    }
    g.fillStyle(0xffffff, 0.016);
    g.fillRect(0, 0, WORLD_WIDTH, 54);
    g.fillStyle(0xef4444, 0.16);
    g.fillRect(0, WORLD_HEIGHT - 3, WORLD_WIDTH, 3);
  }

  private layoutTexts(): void {
    const { h, offX, boardW, boardH, cx, cy, hudTop, hudSmall, hudBig } = this.layoutData;
    const total = hudSmall + hudBig + 3;
    const left = offX + 8;
    const bestX = left + Math.max(92, boardW * 0.24);
    this.scoreLabel.setFontSize(hudSmall).setPosition(left, hudTop);
    this.scoreValue.setFontSize(hudBig).setPosition(left, hudTop + hudSmall + 2);
    this.bestLabel.setFontSize(hudSmall).setPosition(bestX, hudTop);
    this.bestValue.setFontSize(hudBig).setPosition(bestX, hudTop + hudSmall + 2);
    this.levelText
      .setFontSize(Math.round(Phaser.Math.Clamp(h * 0.028, 12, 17)))
      .setPosition(offX + boardW * 0.58, hudTop + total / 2);

    this.hintText
      .setFontSize(Math.round(Phaser.Math.Clamp(boardW * 0.034, 11, 16)))
      .setPosition(cx, cy + boardH * 0.26);

    this.titleText.setFontSize(Math.round(Phaser.Math.Clamp(boardW * 0.085, 20, 42)));
    this.subtitleText
      .setFontSize(Math.round(Phaser.Math.Clamp(boardW * 0.038, 12, 17)))
      .setWordWrapWidth(Math.max(160, boardW * 0.86));
    this.restartText.setFontSize(Math.round(Phaser.Math.Clamp(boardW * 0.042, 14, 19)));
  }

  // ---------- Rendering ----------

  private setText(target: Phaser.GameObjects.Text, value: string): void {
    if (target.text !== value) target.setText(value);
  }

  private render(): void {
    if (this.destroyed) return;
    const g = this.dynamicGfx;
    const frame = this.overlayGfx;
    const hud = this.hudGfx;
    const layout = this.layoutData;
    const { offX, offY, boardW, boardH, cx, cy, hudTop, hudSmall, hudBig } = layout;
    const state = this.engine.state;
    g.clear();
    frame.clear();
    hud.clear();

    // Frame border + hit feedback.
    const borderColor = this.loseFlash > 0 ? 0xf43f5e : 0x22d3ee;
    const borderAlpha = this.loseFlash > 0 ? 0.6 : 0.24;
    frame.lineStyle(1.5, borderColor, borderAlpha);
    frame.strokeRoundedRect(offX - 2, offY - 2, boardW + 4, boardH + 4, 10);
    if (this.loseFlash > 0) {
      frame.fillStyle(0xf43f5e, Math.min(0.22, this.loseFlash * 0.3));
      frame.fillRoundedRect(offX, offY, boardW, boardH, 8);
    }

    for (const brick of state.bricks) {
      if (brick.alive) this.drawBrick(g, brick);
    }

    // Ball trail.
    for (let i = 0; i < this.trail.length; i += 1) {
      const point = this.trail[i]!;
      const t = (i + 1) / (this.trail.length + 1);
      g.fillStyle(0x67e8f9, 0.28 * t);
      g.fillCircle(point.x, point.y, state.ball.radius * (0.35 + 0.55 * t));
    }

    this.drawPaddle(g, state.paddle, this.paddleFlash);
    if (state.status !== 'game-over') {
      const pulse = state.status === 'ready' ? 1 + Math.sin(this.timeAlive * 6) * 0.07 : 1;
      this.drawBall(g, state.ball, pulse);
    }

    for (const p of this.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      g.fillStyle(p.color, alpha);
      g.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }

    // HUD values.
    this.setText(this.scoreValue, String(state.score));
    this.setText(this.bestValue, String(this.highScore));
    this.setText(this.levelText, `关卡 ${state.levelIndex + 1}/${LEVEL_COUNT}`);
    const livesY = hudTop + (hudSmall + hudBig + 2) / 2;
    const rightX = offX + boardW - 14;
    for (let i = 0; i < START_LIVES; i += 1) {
      const x = rightX - i * 17;
      if (i < state.lives) {
        hud.fillStyle(0x22d3ee, 0.22);
        hud.fillCircle(x, livesY, 9);
        hud.fillStyle(0x22d3ee, 1);
        hud.fillCircle(x, livesY, 5.5);
        hud.fillStyle(0xffffff, 0.75);
        hud.fillCircle(x - 1.5, livesY - 1.5, 1.8);
      } else {
        hud.lineStyle(1.5, 0x64748b, 0.7);
        hud.strokeCircle(x, livesY, 5);
      }
    }

    // Overlays / banners.
    this.hintText.setVisible(false);
    this.titleText.setVisible(false);
    this.subtitleText.setVisible(false);
    this.restartText.setVisible(false);

    if (state.status === 'ready') {
      this.hintText.setAlpha(0.65 + 0.35 * Math.sin(this.timeAlive * 4.5)).setVisible(true);
    } else if (state.status === 'level-clear') {
      frame.fillStyle(0x030712, 0.45);
      frame.fillRoundedRect(offX, offY, boardW, boardH, 8);
      const bandH = Phaser.Math.Clamp(boardH * 0.3, 92, 148);
      const bandW = boardW * 0.88;
      const bandX = cx - bandW / 2;
      const bandY = cy - bandH / 2;
      frame.fillStyle(0x0b1428, 0.93);
      frame.fillRoundedRect(bandX, bandY, bandW, bandH, 14);
      frame.lineStyle(1.5, 0x22d3ee, 0.5);
      frame.strokeRoundedRect(bandX, bandY, bandW, bandH, 14);

      const nextIndex = Math.min(LEVEL_COUNT - 1, state.levelIndex + 1);
      const remaining = Phaser.Math.Clamp(this.levelClearTimer / LEVEL_CLEAR_DELAY, 0, 1);
      const barW = boardW * 0.5;
      const barH = 5;
      const barX = cx - barW / 2;
      const barY = bandY + bandH - 20;
      frame.fillStyle(0x1e293b, 1);
      frame.fillRoundedRect(barX, barY, barW, barH, 2.5);
      frame.fillStyle(0x22d3ee, 1);
      if (remaining > 0.001) {
        frame.fillRoundedRect(barX, barY, Math.max(4, barW * remaining), barH, 2.5);
      }

      this.titleText
        .setColor('#f8fafc')
        .setText(`第 ${state.levelIndex + 1} 关完成！`)
        .setPosition(cx, cy - bandH * 0.16)
        .setVisible(true);
      this.subtitleText
        .setColor('#a5f3fc')
        .setText(`下一关：${LEVELS[nextIndex]!.name} · 球速提升`)
        .setPosition(cx, cy + bandH * 0.08)
        .setVisible(true);
    } else if (state.status === 'game-over' || state.status === 'victory') {
      const won = state.status === 'victory';
      frame.fillStyle(0x030712, 0.72);
      frame.fillRoundedRect(offX, offY, boardW, boardH, 8);

      const btnW = Math.round(Phaser.Math.Clamp(boardW * 0.42, 150, 220));
      const btnH = Math.round(Phaser.Math.Clamp(boardH * 0.13, 40, 50));
      const btnX = cx - btnW / 2;
      const btnY = cy + boardH * 0.18;
      frame.fillStyle(0x8b5cf6, 1);
      frame.fillRoundedRect(btnX, btnY, btnW, btnH, 12);
      frame.fillStyle(0xffffff, 0.14);
      frame.fillRoundedRect(btnX + 4, btnY + 3, btnW - 8, btnH * 0.4, 8);

      const sub = `得分 ${state.score} · 最高 ${this.highScore}${this.newRecord ? ' · 新纪录！' : ''}\n点击任意处或按 Enter 重开`;
      this.titleText
        .setColor(won ? '#fde68a' : '#f8fafc')
        .setText(won ? '全部通关！' : '游戏结束')
        .setPosition(cx, cy - boardH * 0.2)
        .setVisible(true);
      this.subtitleText
        .setColor(this.newRecord ? '#fde68a' : '#cbd5e1')
        .setText(sub)
        .setPosition(cx, cy - boardH * 0.03)
        .setVisible(true);
      this.restartText.setPosition(cx, btnY + btnH / 2).setVisible(true);
    }
  }

  private drawBrick(g: Phaser.GameObjects.Graphics, brick: Brick): void {
    const palette = paletteFor(brick.maxHp);
    const ratio = brick.hp / brick.maxHp;
    const { x, y, width: w, height: h } = brick;
    const radius = Math.min(6, h * 0.24);

    g.fillStyle(0x020617, 0.35);
    g.fillRoundedRect(x + 1.5, y + 2.5, w, h, radius);
    g.fillStyle(palette.dark, 1);
    g.fillRoundedRect(x, y, w, h, radius);
    g.fillStyle(palette.base, 0.55 + 0.45 * ratio);
    g.fillRoundedRect(x + 1.5, y + 1.5, w - 3, h - 3, Math.max(2, radius - 1));
    if (ratio < 1) {
      g.fillStyle(0x060b16, (1 - ratio) * 0.42);
      g.fillRoundedRect(x + 1.5, y + 1.5, w - 3, h - 3, Math.max(2, radius - 1));
    }
    g.fillStyle(palette.light, 0.5 * (0.4 + 0.6 * ratio));
    g.fillRoundedRect(x + 5, y + 4, w - 10, h * 0.26, 2);

    if (ratio < 1) {
      g.lineStyle(1.2, 0x0b1120, 0.5);
      const mx = x + w / 2;
      const my = y + h / 2;
      if (brick.id % 2 === 0) {
        g.lineBetween(mx - w * 0.2, y + 4, mx - w * 0.05, my);
        g.lineBetween(mx - w * 0.05, my, mx + w * 0.16, y + h - 5);
      } else {
        g.lineBetween(mx + w * 0.16, y + 4, mx + w * 0.02, my + 2);
        g.lineBetween(mx + w * 0.02, my + 2, mx - w * 0.14, y + h - 4);
      }
    }

    if (brick.maxHp > 1) {
      const pipR = 2.2;
      const spacing = 8;
      const startX = x + w / 2 - ((brick.maxHp - 1) * spacing) / 2;
      const py = y + h - 6;
      for (let i = 0; i < brick.maxHp; i += 1) {
        if (i < brick.hp) g.fillStyle(0xffffff, 0.85);
        else g.fillStyle(0x0b1120, 0.55);
        g.fillCircle(startX + i * spacing, py, pipR);
      }
    }
  }

  private drawPaddle(g: Phaser.GameObjects.Graphics, paddle: Paddle, flash: number): void {
    const x = paddle.x - paddle.width / 2;
    const y = paddle.y - paddle.height / 2;
    if (flash > 0) {
      const a = Math.min(1, flash / PADDLE_FLASH_TIME);
      g.fillStyle(0x67e8f9, 0.24 * a);
      g.fillRoundedRect(x - 8, y - 6, paddle.width + 16, paddle.height + 12, 13);
    }
    g.fillStyle(0x0891b2, 1);
    g.fillRoundedRect(x, y, paddle.width, paddle.height, 7);
    g.fillStyle(flash > 0 ? 0xd8f7ff : 0x22d3ee, 0.96);
    g.fillRoundedRect(x + 1.5, y + 1.5, paddle.width - 3, paddle.height - 3, 6);
    g.fillStyle(0xffffff, 0.48);
    g.fillRoundedRect(x + 8, y + 3, paddle.width - 16, 3.5, 2);
    g.fillStyle(0x7c3aed, 0.85);
    g.fillRoundedRect(paddle.x - 14, y + paddle.height * 0.45, 28, 3, 1.5);
  }

  private drawBall(g: Phaser.GameObjects.Graphics, ball: Ball, pulse: number): void {
    const r = ball.radius * pulse;
    g.fillStyle(0x67e8f9, 0.16);
    g.fillCircle(ball.x, ball.y, r * 2.3);
    g.fillStyle(0x22d3ee, 0.35);
    g.fillCircle(ball.x, ball.y, r * 1.35);
    g.fillStyle(0xf8fafc, 1);
    g.fillCircle(ball.x, ball.y, r);
    g.fillStyle(0xffffff, 0.9);
    g.fillCircle(ball.x - r * 0.28, ball.y - r * 0.28, r * 0.34);
  }
}
