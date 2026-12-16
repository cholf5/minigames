import Phaser from 'phaser';
import { sound } from '../../core';
import {
  DIFFICULTIES,
  GOAL_WIDTH,
  MAX_FRAME_DT,
  PADDLE_RADIUS,
  PUCK_RADIUS,
  SERVE_COUNTDOWN_MS,
  TABLE_LENGTH,
  TABLE_WIDTH,
  AirHockeyEngine,
  type Difficulty,
  type GameEvent,
  type Paddle,
} from './engine';
import { recordMatchResult, type AirHockeyStats } from './stats';

const FONT_FAMILY = 'system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const COLOR_BG = 0x050912;
const COLOR_PLAYER = 0x22d3ee;
const COLOR_PLAYER_LIGHT = 0xa5f3fc;
const COLOR_AI = 0xf472b6;
const COLOR_AI_LIGHT = 0xfbcfe8;
const COLOR_PUCK = 0x7dd3fc;
const COLOR_WALL = 0xfde68a;
const SERVE_TICK_MS = SERVE_COUNTDOWN_MS / 3;
const MAX_PARTICLES = 180;
const GOAL_FLASH_MS = 900;
const PADDLE_FLASH_MS = 180;

export interface AirHockeySceneOptions {
  difficulty: Difficulty;
  targetScore: number;
  stats: AirHockeyStats;
  reducedMotion: boolean;
  onStats(stats: AirHockeyStats): void;
  onStatus(text: string): void;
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
  horizontal: boolean;
  cx: number;
  cy: number;
  hudTop: number;
  hudSmall: number;
  hudBig: number;
}

interface Particle {
  along: number;
  across: number;
  vAlong: number;
  vAcross: number;
  life: number;
  maxLife: number;
  color: number;
  size: number;
}

interface TrailPoint {
  along: number;
  across: number;
}

/**
 * Phaser scene for Air Hockey. The logical table is drawn inside a scaled container that is
 * rotated for portrait screens, so the same rules and art serve both orientations. HUD and
 * overlays are drawn in screen space to keep text crisp.
 */
export class AirHockeyScene extends Phaser.Scene {
  private readonly options: AirHockeySceneOptions;
  private engine: AirHockeyEngine;
  private stats: AirHockeyStats;

  private layoutData: Layout = {
    w: 320,
    h: 320,
    hudH: 48,
    scale: 0.3,
    offX: 0,
    offY: 48,
    boardW: 96,
    boardH: 140,
    horizontal: false,
    cx: 160,
    cy: 148,
    hudTop: 8,
    hudSmall: 11,
    hudBig: 20,
  };

  private bgGfx!: Phaser.GameObjects.Graphics;
  private worldContainer!: Phaser.GameObjects.Container;
  private tableGfx!: Phaser.GameObjects.Graphics;
  private dynamicGfx!: Phaser.GameObjects.Graphics;
  private overlayGfx!: Phaser.GameObjects.Graphics;
  private hudGfx!: Phaser.GameObjects.Graphics;

  private playerLabel!: Phaser.GameObjects.Text;
  private playerScore!: Phaser.GameObjects.Text;
  private aiLabel!: Phaser.GameObjects.Text;
  private aiScore!: Phaser.GameObjects.Text;
  private centerText!: Phaser.GameObjects.Text;
  private streakText!: Phaser.GameObjects.Text;
  private countdownText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private titleText!: Phaser.GameObjects.Text;
  private subtitleText!: Phaser.GameObjects.Text;
  private buttonText!: Phaser.GameObjects.Text;

  private readonly heldKeys = new Set<'up' | 'down' | 'left' | 'right'>();
  private dragging = false;
  private particles: Particle[] = [];
  private trail: TrailPoint[] = [];
  private playerFlash = 0;
  private aiFlash = 0;
  private goalFlash = 0;
  private goalScorer: 'player' | 'ai' | null = null;
  private timeAlive = 0;
  private lastServeTick = -1;
  private destroyed = false;

  constructor(options: AirHockeySceneOptions) {
    super({ key: 'air-hockey' });
    this.options = options;
    this.stats = options.stats;
    this.engine = new AirHockeyEngine({
      difficulty: options.difficulty,
      winningScore: options.targetScore,
    });
  }

  create(): void {
    this.bgGfx = this.add.graphics();
    this.worldContainer = this.add.container(0, 0);
    this.tableGfx = this.add.graphics();
    this.dynamicGfx = this.add.graphics();
    this.worldContainer.add([this.tableGfx, this.dynamicGfx]);
    this.overlayGfx = this.add.graphics();
    this.hudGfx = this.add.graphics();

    const labelStyle = { fontFamily: FONT_FAMILY, color: '#94a3b8' };
    this.playerLabel = this.add.text(0, 0, '你', labelStyle).setOrigin(0, 0);
    this.aiLabel = this.add.text(0, 0, '电脑', labelStyle).setOrigin(1, 0);
    this.playerScore = this.add
      .text(0, 0, '0', { ...labelStyle, color: '#67e8f9' })
      .setOrigin(0, 0);
    this.aiScore = this.add.text(0, 0, '0', { ...labelStyle, color: '#f9a8d4' }).setOrigin(1, 0);
    this.centerText = this.add
      .text(0, 0, '', { ...labelStyle, color: '#cbd5e1' })
      .setOrigin(0.5, 0);
    this.streakText = this.add
      .text(0, 0, '', { ...labelStyle, color: '#fbbf24' })
      .setOrigin(0.5, 0);

    this.countdownText = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        fontStyle: 'bold',
        color: '#f8fafc',
      })
      .setOrigin(0.5)
      .setVisible(false);
    this.hintText = this.add
      .text(0, 0, '移动球拍，把冰球打向对方球门', {
        fontFamily: FONT_FAMILY,
        color: '#cbd5e1',
        align: 'center',
        backgroundColor: '#08111fcc',
        padding: { x: 10, y: 5 },
      })
      .setOrigin(0.5)
      .setVisible(false);
    this.titleText = this.add
      .text(0, 0, '', { fontFamily: FONT_FAMILY, fontStyle: 'bold', color: '#f8fafc' })
      .setOrigin(0.5)
      .setVisible(false);
    this.subtitleText = this.add
      .text(0, 0, '', { fontFamily: FONT_FAMILY, color: '#cbd5e1', align: 'center' })
      .setOrigin(0.5)
      .setVisible(false);
    this.buttonText = this.add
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
    this.drawTable();
    this.layoutTexts();
    this.render();
    this.announceStatus();
  }

  override update(_time: number, delta: number): void {
    if (this.destroyed) return;
    const dt = Math.min(Math.max(delta, 0) / 1000, MAX_FRAME_DT);
    this.timeAlive += dt;

    const direction = this.keyboardDirection();
    if (direction.along !== 0 || direction.across !== 0) {
      this.engine.movePlayer(direction.along, direction.across, dt * 1000);
    }

    this.engine.update(dt * 1000);
    const events = this.engine.drainEvents();
    if (events.length > 0) this.processEvents(events);

    this.updateCountdownSound();
    this.updateEffects(dt * 1000);
    this.render();
  }

  // ---------- Public API used by the game module / toolbar ----------

  pauseGame(): void {
    this.heldKeys.clear();
    this.dragging = false;
    if (this.scene.isActive()) this.scene.pause();
  }

  resumeGame(): void {
    if (this.scene.isPaused()) this.scene.resume();
  }

  setDifficulty(difficulty: Difficulty): void {
    this.engine.setDifficulty(difficulty);
    this.render();
  }

  setTargetScore(score: number): void {
    this.engine = new AirHockeyEngine({
      difficulty: this.engine.difficulty,
      winningScore: score,
    });
    this.resetEffects();
    this.render();
    this.announceStatus();
  }

  restartMatch(): void {
    this.engine.reset();
    this.resetEffects();
    sound.play('click');
    this.render();
    this.announceStatus();
  }

  // ---------- Input ----------

  private setupKeyboard(): void {
    const keyboard = this.input.keyboard;
    if (!keyboard) return;
    const C = Phaser.Input.Keyboard.KeyCodes;
    keyboard.addCapture([C.UP, C.DOWN, C.LEFT, C.RIGHT, C.W, C.A, C.S, C.D, C.SPACE, C.ENTER, C.R]);
    keyboard.on(Phaser.Input.Keyboard.Events.ANY_KEY_DOWN, this.handleKeyDown, this);
    keyboard.on(Phaser.Input.Keyboard.Events.ANY_KEY_UP, this.handleKeyUp, this);
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.destroyed || !this.scene.isActive()) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      typeof target.closest === 'function' &&
      target.closest('button, input, select, textarea, [contenteditable="true"]')
    ) {
      return;
    }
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
    if (code === C.UP || code === C.W) {
      this.heldKeys.add('up');
      return;
    }
    if (code === C.DOWN || code === C.S) {
      this.heldKeys.add('down');
      return;
    }
    if (code === C.SPACE || code === C.ENTER) {
      if (this.engine.status === 'gameover' && !event.repeat) this.restartMatch();
      return;
    }
    if (code === C.R && !event.repeat) {
      this.restartMatch();
    }
  }

  private handleKeyUp(event: KeyboardEvent): void {
    const C = Phaser.Input.Keyboard.KeyCodes;
    const code = event.keyCode;
    if (code === C.LEFT || code === C.A) this.heldKeys.delete('left');
    if (code === C.RIGHT || code === C.D) this.heldKeys.delete('right');
    if (code === C.UP || code === C.W) this.heldKeys.delete('up');
    if (code === C.DOWN || code === C.S) this.heldKeys.delete('down');
  }

  private setupPointer(): void {
    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.handlePointerDown, this);
    this.input.on(Phaser.Input.Events.POINTER_MOVE, this.handlePointerMove, this);
    this.input.on(Phaser.Input.Events.POINTER_UP, this.handlePointerUp, this);
    this.input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.handlePointerUp, this);
  }

  private handlePointerDown(pointer: Phaser.Input.Pointer): void {
    if (this.destroyed || !this.scene.isActive()) return;
    if (this.engine.status === 'gameover') {
      this.restartMatch();
      return;
    }
    this.dragging = true;
    this.applyPointer(pointer, true);
  }

  private handlePointerMove(pointer: Phaser.Input.Pointer): void {
    if (this.destroyed || !this.scene.isActive()) return;
    if (this.engine.status === 'gameover') return;
    if (!this.dragging) {
      const native = pointer.event as (Event & { pointerType?: string }) | undefined;
      const isMouse =
        (typeof MouseEvent !== 'undefined' && native instanceof MouseEvent) ||
        native?.pointerType === 'mouse';
      if (!isMouse) return;
    }
    this.applyPointer(pointer, this.dragging);
  }

  private handlePointerUp(): void {
    this.dragging = false;
  }

  private applyPointer(pointer: Phaser.Input.Pointer, allowOutside: boolean): void {
    if (!allowOutside && !this.isInsideBoard(pointer.x, pointer.y)) return;
    const point = this.screenToLogical(pointer.x, pointer.y);
    this.engine.setPlayerPaddle(point.along, point.across);
  }

  private isInsideBoard(x: number, y: number): boolean {
    const layout = this.layoutData;
    return (
      x >= layout.offX &&
      x <= layout.offX + layout.boardW &&
      y >= layout.offY &&
      y <= layout.offY + layout.boardH
    );
  }

  private screenToLogical(x: number, y: number): { along: number; across: number } {
    const layout = this.layoutData;
    if (layout.horizontal) {
      return { along: (x - layout.offX) / layout.scale, across: (y - layout.offY) / layout.scale };
    }
    return {
      along: TABLE_LENGTH - (y - layout.offY) / layout.scale,
      across: (x - layout.offX) / layout.scale,
    };
  }

  private keyboardDirection(): { along: number; across: number } {
    const up = this.heldKeys.has('up');
    const down = this.heldKeys.has('down');
    const left = this.heldKeys.has('left');
    const right = this.heldKeys.has('right');
    if (this.layoutData.horizontal) {
      return {
        along: (right ? 1 : 0) - (left ? 1 : 0),
        across: (down ? 1 : 0) - (up ? 1 : 0),
      };
    }
    return {
      along: (up ? 1 : 0) - (down ? 1 : 0),
      across: (right ? 1 : 0) - (left ? 1 : 0),
    };
  }

  private handleScenePause(): void {
    this.heldKeys.clear();
    this.dragging = false;
  }

  // ---------- Events & effects ----------

  private processEvents(events: GameEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'paddle-hit': {
          sound.play('hit');
          if (event.side === 'player') {
            this.playerFlash = PADDLE_FLASH_MS;
            this.spawnBurst(event.along, event.across, COLOR_PLAYER, 10, 240);
          } else {
            this.aiFlash = PADDLE_FLASH_MS;
            this.spawnBurst(event.along, event.across, COLOR_AI, 10, 240);
          }
          break;
        }
        case 'wall-bounce': {
          sound.play('bounce');
          this.spawnBurst(event.along, event.across, COLOR_WALL, 4, 130);
          break;
        }
        case 'serve-launch': {
          sound.play('shoot');
          this.trail = [];
          break;
        }
        case 'score': {
          sound.play(event.scorer === 'player' ? 'score' : 'error');
          this.goalFlash = GOAL_FLASH_MS;
          this.goalScorer = event.scorer;
          this.spawnBurst(
            event.along,
            event.across,
            event.scorer === 'player' ? COLOR_PLAYER : COLOR_AI,
            22,
            340,
          );
          this.trail = [];
          if (!this.options.reducedMotion) {
            this.cameras.main.shake(130, 0.003);
          }
          this.announceStatus();
          break;
        }
        case 'game-over': {
          sound.play(event.winner === 'player' ? 'win' : 'lose');
          this.stats = recordMatchResult(this.stats, event.winner);
          this.options.onStats(this.stats);
          this.announceStatus();
          if (!this.options.reducedMotion) {
            this.cameras.main.shake(240, 0.005);
          }
          break;
        }
        default:
          break;
      }
    }
  }

  private announceStatus(): void {
    const engine = this.engine;
    const score = `${engine.score.player} 比 ${engine.score.ai}`;
    let text: string;
    if (engine.status === 'gameover') {
      text = `${engine.winner === 'player' ? '你赢了' : '电脑获胜'}，最终比分 ${score}`;
    } else if (engine.status === 'goal') {
      text = `得分，你 ${score} 电脑`;
    } else if (engine.status === 'serve') {
      text = `准备开球，你 ${score} 电脑`;
    } else {
      text = `你 ${score} 电脑`;
    }
    this.options.onStatus(text);
  }

  private updateCountdownSound(): void {
    if (this.engine.status !== 'serve') {
      this.lastServeTick = -1;
      return;
    }
    const tick = Math.max(1, Math.ceil(this.engine.serveTimerMs / SERVE_TICK_MS));
    if (this.lastServeTick !== -1 && tick < this.lastServeTick && tick <= 3) {
      sound.play('tick');
    }
    this.lastServeTick = tick;
  }

  private spawnBurst(
    along: number,
    across: number,
    color: number,
    count: number,
    speed: number,
  ): void {
    const reduced = this.options.reducedMotion;
    const total = reduced ? Math.max(2, Math.round(count * 0.4)) : count;
    for (let i = 0; i < total; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const magnitude = speed * (0.35 + Math.random() * 0.8);
      const life = 260 + Math.random() * 320;
      this.particles.push({
        along,
        across,
        vAlong: Math.cos(angle) * magnitude,
        vAcross: Math.sin(angle) * magnitude,
        life,
        maxLife: life,
        color,
        size: 2 + Math.random() * 3,
      });
    }
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private updateEffects(dtMs: number): void {
    this.playerFlash = Math.max(0, this.playerFlash - dtMs);
    this.aiFlash = Math.max(0, this.aiFlash - dtMs);
    this.goalFlash = Math.max(0, this.goalFlash - dtMs);
    if (this.goalFlash === 0) this.goalScorer = null;

    const drag = Math.exp(-dtMs / 380);
    const next: Particle[] = [];
    for (const particle of this.particles) {
      particle.life -= dtMs;
      if (particle.life <= 0) continue;
      particle.along += (particle.vAlong * dtMs) / 1000;
      particle.across += (particle.vAcross * dtMs) / 1000;
      particle.vAlong *= drag;
      particle.vAcross *= drag;
      next.push(particle);
    }
    this.particles = next;

    if (this.engine.status === 'playing' || this.engine.status === 'goal') {
      const { along, across } = this.engine.puck;
      const last = this.trail[this.trail.length - 1];
      if (!last || Math.hypot(last.along - along, last.across - across) > 8) {
        this.trail.push({ along, across });
        const maxTrail = this.options.reducedMotion ? 8 : 16;
        if (this.trail.length > maxTrail) this.trail.shift();
      }
    } else if (this.engine.status === 'serve' || this.engine.status === 'gameover') {
      this.trail = [];
    }
  }

  private resetEffects(): void {
    this.particles = [];
    this.trail = [];
    this.playerFlash = 0;
    this.aiFlash = 0;
    this.goalFlash = 0;
    this.goalScorer = null;
    this.lastServeTick = -1;
    this.heldKeys.clear();
    this.dragging = false;
  }

  // ---------- Layout ----------

  private handleResize(): void {
    if (this.destroyed) return;
    this.recomputeLayout();
    this.drawBackground();
    this.drawTable();
    this.layoutTexts();
    this.render();
  }

  private recomputeLayout(): void {
    const w = Math.max(1, Math.floor(this.scale.width));
    const h = Math.max(1, Math.floor(this.scale.height));
    const hudH = Math.round(Phaser.Math.Clamp(h * 0.1, 46, 68));
    const pad = Math.round(Phaser.Math.Clamp(Math.min(w, h) * 0.02, 6, 18));
    const availW = Math.max(40, w - pad * 2);
    const availH = Math.max(40, h - hudH - pad * 2);

    // Reserve room for the rails and the goal recesses, which are drawn outside the playfield
    // surface; otherwise the goal boxes would overlap the HUD or the container edge.
    const railOverhang = 32;
    const endOverhang = 96;
    const contentLength = TABLE_LENGTH + endOverhang * 2;
    const contentWidth = TABLE_WIDTH + railOverhang * 2;
    const verticalScale = Math.min(availW / contentWidth, availH / contentLength);
    const horizontalScale = Math.min(availW / contentLength, availH / contentWidth);
    const horizontal = horizontalScale > verticalScale;
    const scale = Math.max(0.02, horizontal ? horizontalScale : verticalScale);
    const contentW = (horizontal ? contentLength : contentWidth) * scale;
    const contentH = (horizontal ? contentWidth : contentLength) * scale;
    const groupTop = Math.round((h - (hudH + contentH)) / 2);
    const contentLeft = (w - contentW) / 2;
    const contentTop = groupTop + hudH;
    const boardW = (horizontal ? TABLE_LENGTH : TABLE_WIDTH) * scale;
    const boardH = (horizontal ? TABLE_WIDTH : TABLE_LENGTH) * scale;
    const offX = Math.round(contentLeft + (horizontal ? endOverhang : railOverhang) * scale);
    const offY = Math.round(contentTop + (horizontal ? railOverhang : endOverhang) * scale);

    this.layoutData = {
      w,
      h,
      hudH,
      scale,
      offX,
      offY,
      boardW,
      boardH,
      horizontal,
      cx: offX + boardW / 2,
      cy: offY + boardH / 2,
      hudTop: groupTop + 4,
      hudSmall: Math.round(Phaser.Math.Clamp(Math.min(w, h) * 0.022, 10, 14)),
      hudBig: Math.round(Phaser.Math.Clamp(Math.min(w, h) * 0.055, 18, 30)),
    };

    if (horizontal) {
      this.worldContainer.setRotation(0).setScale(scale).setPosition(offX, offY);
    } else {
      this.worldContainer
        .setRotation(-Math.PI / 2)
        .setScale(scale)
        .setPosition(offX, offY + boardH);
    }
  }

  private drawBackground(): void {
    const g = this.bgGfx;
    const { w, h } = this.layoutData;
    g.clear();
    g.fillStyle(COLOR_BG, 1);
    g.fillRect(0, 0, w, h);

    const glow = Math.max(w, h) * 0.6;
    for (let i = 0; i < 3; i += 1) {
      const factor = 1 - i * 0.3;
      g.fillStyle(COLOR_PLAYER, 0.02);
      g.fillCircle(w * 0.1, h * 0.85, glow * factor);
      g.fillStyle(COLOR_AI, 0.022);
      g.fillCircle(w * 0.92, h * 0.1, glow * factor);
    }

    // Faint rink dots so the arena never looks empty on wide screens.
    g.fillStyle(0xffffff, 0.03);
    const step = Math.max(34, Math.round(Math.min(w, h) * 0.08));
    for (let x = step; x < w; x += step) {
      for (let y = step; y < h; y += step) {
        g.fillCircle(x, y, 1);
      }
    }
  }

  private drawTable(): void {
    const g = this.tableGfx;
    g.clear();
    const L = TABLE_LENGTH;
    const W = TABLE_WIDTH;

    // Rail frame and soft edge glow.
    g.fillStyle(0x071426, 1);
    g.fillRoundedRect(-30, -30, L + 60, W + 60, 48);
    g.fillStyle(0x0a1c33, 1);
    g.fillRoundedRect(-15, -15, L + 30, W + 30, 36);
    g.lineStyle(14, COLOR_PLAYER, 0.05);
    g.strokeRoundedRect(-8, -8, L + 16, W + 16, 30);

    // Ice surface.
    g.fillStyle(0x08203a, 1);
    g.fillRoundedRect(0, 0, L, W, 26);
    g.fillStyle(0x0a2743, 1);
    g.fillRoundedRect(8, 8, L - 16, W - 16, 20);

    // Team-tinted halves.
    g.fillStyle(COLOR_PLAYER, 0.045);
    g.fillRoundedRect(8, 8, L / 2 - 8, W - 16, { tl: 20, bl: 20, tr: 0, br: 0 });
    g.fillStyle(COLOR_AI, 0.045);
    g.fillRoundedRect(L / 2, 8, L / 2 - 8, W - 16, { tl: 0, bl: 0, tr: 20, br: 20 });

    // Air holes.
    g.fillStyle(0xdbeafe, 0.05);
    let row = 0;
    for (let along = 46; along < L - 34; along += 48) {
      const offset = row % 2 === 0 ? 0 : 22;
      for (let across = 34 + offset; across < W - 26; across += 44) {
        g.fillCircle(along, across, 1.15);
      }
      row += 1;
    }

    // Centre line, circle and face-off mark.
    g.lineStyle(2, 0xbfdbfe, 0.16);
    g.lineBetween(L / 2, 14, L / 2, W - 14);
    g.lineStyle(2, 0xbfdbfe, 0.12);
    g.strokeCircle(L / 2, W / 2, 88);
    g.fillStyle(0xbfdbfe, 0.18);
    g.fillCircle(L / 2, W / 2, 4);
    g.lineStyle(1.5, 0xbfdbfe, 0.07);
    g.strokeCircle(L / 2, W / 2, 150);

    // Goal creases.
    g.lineStyle(2, COLOR_PLAYER, 0.2);
    g.lineBetween(142, W / 2 - 166, 142, W / 2 + 166);
    g.lineStyle(2, COLOR_AI, 0.2);
    g.lineBetween(L - 142, W / 2 - 166, L - 142, W / 2 + 166);

    // Rails on top of the surface.
    g.lineStyle(6, 0x143a5c, 1);
    g.strokeRoundedRect(4, 4, L - 8, W - 8, 24);
    g.lineStyle(1.5, 0x93eafd, 0.18);
    g.strokeRoundedRect(11, 11, L - 22, W - 22, 19);
    g.lineStyle(1.5, 0xffffff, 0.05);
    g.strokeRoundedRect(18, 18, L - 36, W - 36, 14);

    // Goal recesses.
    this.drawGoal(g, 0, COLOR_PLAYER, COLOR_PLAYER_LIGHT);
    this.drawGoal(g, L, COLOR_AI, COLOR_AI_LIGHT);

    // Corner bolts for a little mechanical detail.
    g.fillStyle(0x9fb6cf, 0.22);
    for (const [x, y] of [
      [26, 26],
      [L - 26, 26],
      [26, W - 26],
      [L - 26, W - 26],
    ] as const) {
      g.fillCircle(x, y, 4);
    }
  }

  private drawGoal(
    g: Phaser.GameObjects.Graphics,
    along: number,
    color: number,
    light: number,
  ): void {
    const W = TABLE_WIDTH;
    const depth = 64;
    const top = W / 2 - GOAL_WIDTH / 2;
    const x = along === 0 ? -depth : along;
    g.fillStyle(0x030a14, 1);
    g.fillRoundedRect(x, top, depth, GOAL_WIDTH, 12);
    g.lineStyle(3, color, 0.55);
    g.strokeRoundedRect(x, top, depth, GOAL_WIDTH, 12);
    g.fillStyle(color, 0.1);
    g.fillRoundedRect(
      along === 0 ? -depth + 10 : along + 10,
      top + 10,
      depth - 20,
      GOAL_WIDTH - 20,
      8,
    );
    g.lineStyle(2, light, 0.35);
    g.lineBetween(along, top, along, top + GOAL_WIDTH);
  }

  private layoutTexts(): void {
    const layout = this.layoutData;
    const { offX, boardW, boardH, cx, cy, hudTop, hudSmall, hudBig } = layout;
    const left = offX + 14;
    const right = offX + boardW - 14;
    const topRow = hudTop + 2;

    this.playerLabel.setFontSize(hudSmall).setPosition(left, topRow);
    this.aiLabel.setFontSize(hudSmall).setPosition(right, topRow);
    this.playerScore.setFontSize(hudBig).setPosition(left, topRow + hudSmall + 2);
    this.aiScore.setFontSize(hudBig).setPosition(right, topRow + hudSmall + 2);
    this.centerText
      .setFontSize(hudSmall)
      .setPosition(cx, topRow)
      .setWordWrapWidth(Math.max(120, boardW * 0.5));
    this.streakText.setFontSize(hudSmall).setPosition(cx, topRow + hudSmall + 4);

    const ringRadius = Math.round(Phaser.Math.Clamp(Math.min(boardW, boardH) * 0.1, 26, 54));
    this.countdownText
      .setFontSize(Math.round(ringRadius * 1.05))
      .setPosition(cx, cy - ringRadius * 0.5);
    this.hintText
      .setFontSize(Math.round(Phaser.Math.Clamp(boardH * 0.032, 11, 16)))
      .setPosition(cx, cy + ringRadius * 1.7)
      .setWordWrapWidth(Math.max(180, boardW * 0.8));

    this.titleText.setFontSize(Math.round(Phaser.Math.Clamp(boardW * 0.055, 20, 36)));
    this.subtitleText
      .setFontSize(Math.round(Phaser.Math.Clamp(boardW * 0.03, 12, 16)))
      .setWordWrapWidth(Math.max(180, boardW * 0.82));
    this.buttonText.setFontSize(Math.round(Phaser.Math.Clamp(boardW * 0.034, 14, 18)));
  }

  // ---------- Rendering ----------

  private setText(target: Phaser.GameObjects.Text, value: string): void {
    if (target.text !== value) target.setText(value);
  }

  private render(): void {
    if (this.destroyed) return;
    const layout = this.layoutData;
    const state = this.engine;
    const g = this.dynamicGfx;
    const overlay = this.overlayGfx;
    const hud = this.hudGfx;
    g.clear();
    overlay.clear();
    hud.clear();

    this.setText(this.playerScore, String(state.score.player));
    this.setText(this.aiScore, String(state.score.ai));
    const difficulty = DIFFICULTIES.find((info) => info.id === state.difficulty);
    this.setText(this.centerText, `先到 ${state.winningScore} 分 · ${difficulty?.label ?? ''}`);
    const streakLabel =
      this.stats.streak >= 2
        ? `连胜 ${this.stats.streak}`
        : this.stats.bestStreak > 0
          ? `最佳连胜 ${this.stats.bestStreak}`
          : `战绩 ${this.stats.wins} 胜 ${this.stats.losses} 负`;
    this.setText(this.streakText, streakLabel);

    // HUD backing.
    hud.fillStyle(0x081120, 0.55);
    hud.fillRoundedRect(layout.offX, layout.hudTop - 2, layout.boardW, layout.hudH - 6, 12);
    hud.lineStyle(1, 0xffffff, 0.04);
    hud.strokeRoundedRect(layout.offX, layout.hudTop - 2, layout.boardW, layout.hudH - 6, 12);
    hud.fillStyle(COLOR_PLAYER, 0.7);
    hud.fillRoundedRect(layout.offX + 10, layout.hudTop + layout.hudH - 10, 26, 2, 1);
    hud.fillStyle(COLOR_AI, 0.7);
    hud.fillRoundedRect(
      layout.offX + layout.boardW - 36,
      layout.hudTop + layout.hudH - 10,
      26,
      2,
      1,
    );

    this.drawDynamic();

    this.countdownText.setVisible(false);
    this.hintText.setVisible(false);
    this.titleText.setVisible(false);
    this.subtitleText.setVisible(false);
    this.buttonText.setVisible(false);

    if (state.status === 'serve') {
      const progress = Phaser.Math.Clamp(state.serveTimerMs / SERVE_COUNTDOWN_MS, 0, 1);
      const radius = Math.round(
        Phaser.Math.Clamp(Math.min(layout.boardW, layout.boardH) * 0.1, 26, 54),
      );
      const ringX = layout.cx;
      const ringY = layout.cy - radius * 0.5;
      overlay.lineStyle(4, 0x38bdf8, 0.16);
      overlay.strokeCircle(ringX, ringY, radius);
      overlay.lineStyle(4, COLOR_PLAYER_LIGHT, 0.85);
      overlay.beginPath();
      overlay.arc(ringX, ringY, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress, false);
      overlay.strokePath();

      const seconds = Math.max(1, Math.ceil(state.serveTimerMs / SERVE_TICK_MS));
      this.setText(this.countdownText, String(Math.min(3, seconds)));
      this.countdownText.setColor('#f8fafc').setPosition(ringX, ringY).setVisible(true);
      this.hintText
        .setText('移动球拍，把冰球打向对方球门')
        .setPosition(layout.cx, layout.cy + radius * 1.7)
        .setVisible(true);
    } else if (state.status === 'goal') {
      const scored = this.goalScorer === 'player';
      this.titleText
        .setColor(scored ? '#a5f3fc' : '#fbcfe8')
        .setText(scored ? '你得分！' : '电脑得分')
        .setPosition(layout.cx, layout.cy - 14)
        .setVisible(true);
      this.subtitleText
        .setColor('#cbd5e1')
        .setText(`${state.score.player} : ${state.score.ai}`)
        .setPosition(layout.cx, layout.cy + 24)
        .setVisible(true);
    } else if (state.status === 'gameover') {
      this.drawGameOverPanel(overlay);
    }
  }

  private drawDynamic(): void {
    const g = this.dynamicGfx;
    const state = this.engine;
    const reduced = this.options.reducedMotion;

    // Goal flash tint at the scoring end.
    if (this.goalFlash > 0 && this.goalScorer) {
      const alpha = Math.min(1, this.goalFlash / GOAL_FLASH_MS);
      const color = this.goalScorer === 'player' ? COLOR_AI : COLOR_PLAYER;
      const start = this.goalScorer === 'player' ? TABLE_LENGTH / 2 : 0;
      g.fillStyle(color, 0.08 * alpha);
      g.fillRect(start, 8, TABLE_LENGTH / 2 - 8, TABLE_WIDTH - 16);
      const goalX = this.goalScorer === 'player' ? TABLE_LENGTH : 0;
      g.fillStyle(color, 0.22 * alpha);
      g.fillCircle(goalX, TABLE_WIDTH / 2, GOAL_WIDTH * 0.55);
    }

    // Puck trail.
    for (let i = 0; i < this.trail.length; i += 1) {
      const point = this.trail[i]!;
      const t = (i + 1) / (this.trail.length + 1);
      g.fillStyle(COLOR_PUCK, 0.28 * t);
      g.fillCircle(point.along, point.across, PUCK_RADIUS * (0.35 + 0.55 * t));
    }

    this.drawPaddle(g, state.playerPaddle, this.playerFlash / PADDLE_FLASH_MS, true);
    this.drawPaddle(g, state.aiPaddle, this.aiFlash / PADDLE_FLASH_MS, false);

    if (state.status !== 'gameover' || this.goalFlash > 0) {
      const pulse = reduced ? 1 : 1 + Math.sin(this.timeAlive * 5) * 0.05;
      this.drawPuck(g, pulse);
    }

    for (const particle of this.particles) {
      const alpha = Math.max(0, particle.life / particle.maxLife);
      g.fillStyle(particle.color, alpha * 0.9);
      g.fillCircle(particle.along, particle.across, particle.size);
    }

    // Serve target marker, so the waiting puck is easy to find.
    if (state.status === 'serve' && !reduced) {
      const t = (this.timeAlive * 1.4) % 1;
      g.lineStyle(2, COLOR_PUCK, 0.3 * (1 - t));
      g.strokeCircle(state.puck.along, state.puck.across, PUCK_RADIUS + 8 + t * 26);
    }
  }

  private drawPaddle(
    g: Phaser.GameObjects.Graphics,
    paddle: Paddle,
    flash: number,
    isPlayer: boolean,
  ): void {
    const color = isPlayer ? COLOR_PLAYER : COLOR_AI;
    const light = isPlayer ? COLOR_PLAYER_LIGHT : COLOR_AI_LIGHT;
    const x = paddle.along;
    const y = paddle.across;
    const r = PADDLE_RADIUS;

    g.fillStyle(color, 0.09 + flash * 0.22);
    g.fillCircle(x, y, r * 1.55);
    g.fillStyle(0x02060d, 0.55);
    g.fillCircle(x + 2, y + 4, r + 4);
    g.lineStyle(3, color, 0.55 + flash * 0.35);
    g.strokeCircle(x, y, r + 3);
    g.fillStyle(0x0b1e33, 1);
    g.fillCircle(x, y, r);
    g.fillStyle(color, 0.92);
    g.fillCircle(x, y, r - 5);
    g.fillStyle(light, 0.28 + flash * 0.35);
    g.fillCircle(x, y, r - 14);
    g.lineStyle(2, 0xffffff, 0.3 + flash * 0.4);
    g.strokeCircle(x, y, r - 20);
    g.fillStyle(0xffffff, 0.55);
    g.fillCircle(x - r * 0.34, y - r * 0.34, r * 0.15);

    // Raised centre knob.
    g.fillStyle(0x07131f, 0.9);
    g.fillCircle(x, y, r * 0.44);
    g.fillStyle(light, 0.9);
    g.fillCircle(x, y, r * 0.29);
    g.fillStyle(0xffffff, 0.7);
    g.fillCircle(x - r * 0.1, y - r * 0.1, r * 0.1);
  }

  private drawPuck(g: Phaser.GameObjects.Graphics, pulse: number): void {
    const { along, across } = this.engine.puck;
    const r = PUCK_RADIUS * pulse;
    g.fillStyle(COLOR_PUCK, 0.1);
    g.fillCircle(along, across, r * 3);
    g.fillStyle(COLOR_PUCK, 0.22);
    g.fillCircle(along, across, r * 1.85);
    g.fillStyle(0xe8f7ff, 1);
    g.fillCircle(along, across, r);
    g.lineStyle(2, 0xffffff, 0.5);
    g.strokeCircle(along, across, r - 3);
    g.fillStyle(0xffffff, 0.85);
    g.fillCircle(along - r * 0.3, across - r * 0.3, r * 0.34);
  }

  private drawGameOverPanel(overlay: Phaser.GameObjects.Graphics): void {
    const layout = this.layoutData;
    const { cx, cy, boardW, boardH } = layout;
    const won = this.engine.winner === 'player';
    const panelW = Math.round(Phaser.Math.Clamp(boardW * 0.78, 220, 440));
    const panelH = Math.round(Phaser.Math.Clamp(boardH * 0.5, 190, 300));
    const px = cx - panelW / 2;
    const py = cy - panelH / 2;

    overlay.fillStyle(0x020610, 0.72);
    overlay.fillRoundedRect(layout.offX, layout.offY, boardW, boardH, 14);
    overlay.fillStyle(0x081426, 0.96);
    overlay.fillRoundedRect(px, py, panelW, panelH, 18);
    overlay.lineStyle(1.5, won ? COLOR_PLAYER : COLOR_AI, 0.55);
    overlay.strokeRoundedRect(px, py, panelW, panelH, 18);

    const btnW = Math.round(Phaser.Math.Clamp(panelW * 0.5, 140, 210));
    const btnH = Math.round(Phaser.Math.Clamp(panelH * 0.22, 42, 52));
    const btnX = cx - btnW / 2;
    const btnY = py + panelH - btnH - 18;
    overlay.fillStyle(won ? 0x0e7490 : 0x9d174d, 1);
    overlay.fillRoundedRect(btnX, btnY, btnW, btnH, 12);
    overlay.fillStyle(0xffffff, 0.14);
    overlay.fillRoundedRect(btnX + 4, btnY + 3, btnW - 8, btnH * 0.42, 9);
    overlay.lineStyle(1.5, won ? COLOR_PLAYER_LIGHT : COLOR_AI_LIGHT, 0.5);
    overlay.strokeRoundedRect(btnX, btnY, btnW, btnH, 12);

    this.titleText
      .setColor(won ? '#a5f3fc' : '#fbcfe8')
      .setText(won ? '你赢了！' : '电脑获胜')
      .setPosition(cx, py + panelH * 0.22)
      .setVisible(true);
    this.subtitleText
      .setColor('#cbd5e1')
      .setText(
        `${this.engine.score.player} : ${this.engine.score.ai} · 战绩 ${this.stats.wins} 胜 ${this.stats.losses} 负\n最佳连胜 ${this.stats.bestStreak} · 点击任意处或按 Enter 再来一局`,
      )
      .setPosition(cx, py + panelH * 0.47)
      .setVisible(true);
    this.buttonText
      .setText('再来一局')
      .setPosition(cx, btnY + btnH / 2)
      .setVisible(true);
  }
}
