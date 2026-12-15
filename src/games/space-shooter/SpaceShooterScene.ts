import Phaser from 'phaser';
import { achievements, sound } from '../../core';
import { spaceShooterWaveReachedEvent } from '../milestoneEvents';
import {
  MAX_FRAME_DT,
  START_LIVES,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  SpaceShooterEngine,
  comboMultiplier,
  type Bullet,
  type Enemy,
  type EnemyKind,
  type Player,
  type PowerUp,
  type UpdateEvents,
} from './engine';

const FONT_FAMILY = 'system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const MAX_PARTICLES = 320;

interface EnemyPalette {
  base: number;
  light: number;
  dark: number;
  glow: number;
}

const ENEMY_PALETTES: Record<EnemyKind, EnemyPalette> = {
  drone: { base: 0x14b8a6, light: 0x5eead4, dark: 0x0f766e, glow: 0x2dd4bf },
  weaver: { base: 0xa855f7, light: 0xd8b4fe, dark: 0x6b21a8, glow: 0xc084fc },
  gunner: { base: 0xf59e0b, light: 0xfcd34d, dark: 0xb45309, glow: 0xfbbf24 },
  armored: { base: 0xf43f5e, light: 0xfda4af, dark: 0x9f1239, glow: 0xfb7185 },
};

export interface SpaceShooterSceneOptions {
  highScore: number;
  onHighScore(score: number): void;
}

interface Layout {
  w: number;
  h: number;
  hudH: number;
  groupTop: number;
  offX: number;
  offY: number;
  scale: number;
  fieldW: number;
  fieldH: number;
  hudSmall: number;
  hudBig: number;
  leftX: number;
  rightX: number;
  bestX: number;
  labelY: number;
  valueY: number;
  row2Y: number;
  titleSize: number;
  bodySize: number;
  promptSize: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: number;
  drag: number;
}

interface Star {
  nx: number;
  ny: number;
  speed: number;
  size: number;
  alpha: number;
  phase: number;
  color: number;
  streak: boolean;
}

interface DragState {
  pointerX: number;
  pointerY: number;
  playerX: number;
  playerY: number;
}

type MoveKey = 'left' | 'right' | 'up' | 'down';

type Point = readonly [number, number];

function fillPoly(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  points: readonly Point[],
  color: number,
  alpha = 1,
): void {
  const pts = points.map(([x, y]) => ({ x: cx + x, y: cy + y }));
  g.fillStyle(color, alpha);
  g.fillPoints(pts, true);
}

function strokePoly(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  points: readonly Point[],
  color: number,
  alpha: number,
  width: number,
): void {
  const pts = points.map(([x, y]) => ({ x: cx + x, y: cy + y }));
  g.lineStyle(width, color, alpha);
  g.strokePoints(pts, true);
}

function mirror(points: readonly Point[]): Point[] {
  return points.map(([x, y]) => [-x, y] as const);
}

/**
 * Phaser scene for Space Shooter (星际防线). Everything is drawn with Phaser Graphics
 * (no external images): parallax starfield, original ships and enemies, bullets,
 * explosions and HUD. The 600×840 logical playfield is scaled uniformly and centered.
 */
export class SpaceShooterScene extends Phaser.Scene {
  private readonly options: SpaceShooterSceneOptions;
  private readonly engine = new SpaceShooterEngine();

  private layoutData: Layout = {
    w: 320,
    h: 320,
    hudH: 50,
    groupTop: 0,
    offX: 0,
    offY: 50,
    scale: 0.4,
    fieldW: 240,
    fieldH: 336,
    hudSmall: 10,
    hudBig: 15,
    leftX: 4,
    rightX: 236,
    bestX: 64,
    labelY: 3,
    valueY: 14,
    row2Y: 42,
    titleSize: 26,
    bodySize: 12,
    promptSize: 12,
  };

  private nebulaGfx!: Phaser.GameObjects.Graphics;
  private starGfx!: Phaser.GameObjects.Graphics;
  private worldContainer!: Phaser.GameObjects.Container;
  private fieldGfx!: Phaser.GameObjects.Graphics;
  private dynamicGfx!: Phaser.GameObjects.Graphics;
  private overlayGfx!: Phaser.GameObjects.Graphics;
  private hudGfx!: Phaser.GameObjects.Graphics;

  private scoreLabel!: Phaser.GameObjects.Text;
  private scoreValue!: Phaser.GameObjects.Text;
  private bestLabel!: Phaser.GameObjects.Text;
  private bestValue!: Phaser.GameObjects.Text;
  private waveLabel!: Phaser.GameObjects.Text;
  private waveText!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private powerText!: Phaser.GameObjects.Text;

  private readyTitle!: Phaser.GameObjects.Text;
  private readySub!: Phaser.GameObjects.Text;
  private readyPrompt!: Phaser.GameObjects.Text;
  private readyHint!: Phaser.GameObjects.Text;
  private overTitle!: Phaser.GameObjects.Text;
  private overStats!: Phaser.GameObjects.Text;
  private overPrompt!: Phaser.GameObjects.Text;
  private bannerTitle!: Phaser.GameObjects.Text;
  private bannerSub!: Phaser.GameObjects.Text;

  private readonly heldKeys = new Set<MoveKey>();
  private drag: DragState | null = null;
  private particles: Particle[] = [];
  private readonly stars: Star[] = [];
  private highScore: number;
  private newRecord = false;
  private damageFlash = 0;
  private timeAlive = 0;
  private destroyed = false;

  private lastScoreText = '';
  private lastBestText = '';
  private lastWaveText = '';
  private lastComboText = '';
  private lastPowerText = '';
  private lastOverStats = '';

  constructor(options: SpaceShooterSceneOptions) {
    super({ key: 'space-shooter' });
    this.options = options;
    this.highScore = options.highScore;
  }

  create(): void {
    this.createStars();

    this.nebulaGfx = this.add.graphics().setDepth(0);
    this.starGfx = this.add.graphics().setDepth(0);
    this.worldContainer = this.add.container(0, 0).setDepth(1);
    this.fieldGfx = this.add.graphics();
    this.dynamicGfx = this.add.graphics();
    this.worldContainer.add([this.fieldGfx, this.dynamicGfx]);
    this.overlayGfx = this.add.graphics().setDepth(2);
    this.hudGfx = this.add.graphics().setDepth(3);

    const labelStyle = { fontFamily: FONT_FAMILY, color: '#8ea0c2' };
    this.scoreLabel = this.add.text(0, 0, '得分', labelStyle).setDepth(4).setOrigin(0, 0);
    this.scoreValue = this.add
      .text(0, 0, '0', { ...labelStyle, color: '#f8fafc', fontStyle: 'bold' })
      .setDepth(4)
      .setOrigin(0, 0);
    this.bestLabel = this.add.text(0, 0, '最高', labelStyle).setDepth(4).setOrigin(0, 0);
    this.bestValue = this.add
      .text(0, 0, String(this.highScore), { ...labelStyle, color: '#fbbf24', fontStyle: 'bold' })
      .setDepth(4)
      .setOrigin(0, 0);
    this.waveLabel = this.add.text(0, 0, '波次', labelStyle).setDepth(4).setOrigin(1, 0);
    this.waveText = this.add
      .text(0, 0, '第 1 波', { ...labelStyle, color: '#67e8f9', fontStyle: 'bold' })
      .setDepth(4)
      .setOrigin(1, 0);
    this.comboText = this.add
      .text(0, 0, '', { ...labelStyle, color: '#fde047', fontStyle: 'bold' })
      .setDepth(4)
      .setOrigin(0, 0.5)
      .setVisible(false);
    this.powerText = this.add
      .text(0, 0, '', { ...labelStyle, color: '#7dd3fc', fontStyle: 'bold' })
      .setDepth(4)
      .setOrigin(1, 0.5)
      .setVisible(false);

    const centered = { fontFamily: FONT_FAMILY, align: 'center', color: '#cbd5e1' };
    this.readyTitle = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        fontStyle: 'bold',
        color: '#f8fafc',
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(5)
      .setVisible(false)
      .setShadow(0, 0, '#22d3ee', 14, true, true);
    this.readySub = this.add
      .text(0, 0, '驾驶星隼战机，守住最后一道星际防线', centered)
      .setOrigin(0.5)
      .setDepth(5)
      .setVisible(false);
    this.readyPrompt = this.add
      .text(0, 0, '按空格或点击屏幕开始', {
        fontFamily: FONT_FAMILY,
        fontStyle: 'bold',
        color: '#67e8f9',
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(5)
      .setVisible(false);
    this.readyHint = this.add
      .text(
        0,
        0,
        '方向键 / WASD / 鼠标或触摸拖动移动 · 飞船自动开火\n拾取双发与护盾道具，连击可放大得分',
        {
          ...centered,
          color: '#94a3b8',
        },
      )
      .setOrigin(0.5)
      .setDepth(5)
      .setVisible(false);

    this.overTitle = this.add
      .text(0, 0, '防线失守', {
        fontFamily: FONT_FAMILY,
        fontStyle: 'bold',
        color: '#fda4af',
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(5)
      .setVisible(false)
      .setShadow(0, 0, '#f43f5e', 14, true, true);
    this.overStats = this.add.text(0, 0, '', centered).setOrigin(0.5).setDepth(5).setVisible(false);
    this.overPrompt = this.add
      .text(0, 0, '按空格或点击屏幕重新开始', {
        fontFamily: FONT_FAMILY,
        fontStyle: 'bold',
        color: '#67e8f9',
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(5)
      .setVisible(false);

    this.bannerTitle = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        fontStyle: 'bold',
        color: '#67e8f9',
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(6)
      .setVisible(false)
      .setShadow(0, 0, '#0ea5e9', 12, true, true);
    this.bannerSub = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        color: '#cbd5e1',
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(6)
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
      this.drag = null;
      this.particles = [];
    });
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.destroyed = true;
    });

    this.recomputeLayout();
    this.drawStaticScene();
    this.layoutTexts();
    this.drawStars();
    this.render();
  }

  override update(_time: number, delta: number): void {
    if (this.destroyed) return;
    const dt = Math.min(Math.max(delta, 0) / 1000, MAX_FRAME_DT);
    this.timeAlive += dt;

    if (this.engine.state.status === 'playing') {
      let mx = 0;
      let my = 0;
      if (this.heldKeys.has('left')) mx -= 1;
      if (this.heldKeys.has('right')) mx += 1;
      if (this.heldKeys.has('up')) my -= 1;
      if (this.heldKeys.has('down')) my += 1;
      this.engine.setMoveInput(mx, my);
    } else {
      this.engine.setMoveInput(0, 0);
    }

    const events = this.engine.update(dt);
    this.processEvents(events);

    const score = this.engine.state.score;
    if (score > this.highScore) {
      this.highScore = score;
      this.newRecord = true;
      this.options.onHighScore(this.highScore);
    }

    this.updateStars(dt);
    this.updateEffects(dt);
    this.render();
  }

  pauseGame(): void {
    this.heldKeys.clear();
    this.drag = null;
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
    keyboard.addCapture([C.UP, C.DOWN, C.LEFT, C.RIGHT, C.W, C.A, C.S, C.D, C.SPACE, C.ENTER]);
    // Event-driven input: short taps register even between frames.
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
    if (code === C.UP || code === C.W) {
      this.heldKeys.add('up');
      return;
    }
    if (code === C.DOWN || code === C.S) {
      this.heldKeys.add('down');
      return;
    }
    if (code === C.SPACE || code === C.ENTER) {
      const status = this.engine.state.status;
      if (status === 'ready') this.startGame();
      else if (status === 'game-over') this.restartGame();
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
    const status = this.engine.state.status;
    if (status === 'ready') {
      this.startGame();
      return;
    }
    if (status === 'game-over') {
      this.restartGame();
      return;
    }
    const player = this.engine.state.player;
    this.drag = {
      pointerX: pointer.x,
      pointerY: pointer.y,
      playerX: player.x,
      playerY: player.y,
    };
  }

  private handlePointerMove(pointer: Phaser.Input.Pointer): void {
    if (this.destroyed || !this.scene.isActive() || !this.drag) return;
    if (!pointer.isDown) return;
    const { scale } = this.layoutData;
    this.engine.setPlayerPosition(
      this.drag.playerX + (pointer.x - this.drag.pointerX) / scale,
      this.drag.playerY + (pointer.y - this.drag.pointerY) / scale,
    );
  }

  private handlePointerUp(): void {
    this.drag = null;
  }

  private handleScenePause(): void {
    this.heldKeys.clear();
    this.drag = null;
  }

  // ---------- Flow ----------

  private startGame(): void {
    if (!this.engine.start()) return;
    sound.play('select');
    this.newRecord = false;
    this.damageFlash = 0;
    this.particles = [];
    this.showBanner('第 1 波', '准备迎击', '#67e8f9');
  }

  private restartGame(): void {
    this.engine.restart();
    sound.play('select');
    this.newRecord = false;
    this.damageFlash = 0;
    this.particles = [];
    this.showBanner('第 1 波', '准备迎击', '#67e8f9');
  }

  private showBanner(title: string, subtitle: string, color: string): void {
    this.tweens.killTweensOf([this.bannerTitle, this.bannerSub]);
    this.bannerTitle.setText(title).setColor(color).setVisible(true).setAlpha(1);
    this.bannerSub.setText(subtitle).setVisible(true).setAlpha(1);
    this.tweens.add({
      targets: [this.bannerTitle, this.bannerSub],
      alpha: 0,
      delay: 780,
      duration: 420,
      ease: 'Cubic.easeIn',
      onComplete: () => {
        this.bannerTitle.setVisible(false);
        this.bannerSub.setVisible(false);
      },
    });
  }

  private processEvents(events: UpdateEvents): void {
    if (events.shotFired) {
      sound.play('shoot');
      const player = this.engine.state.player;
      this.spawnSpark(player.x, player.y - 26, 2, 0x67e8f9, 60);
    }
    for (const hit of events.enemiesDamaged) {
      const palette = ENEMY_PALETTES[hit.kind];
      this.spawnSpark(hit.x, hit.y, 5, palette.light, 110);
    }
    if (events.enemiesDestroyed.length > 0) {
      sound.play('score');
    }
    for (const kill of events.enemiesDestroyed) {
      const palette = ENEMY_PALETTES[kill.kind];
      const big = kill.kind === 'armored';
      this.spawnBurst(
        kill.x,
        kill.y,
        big ? 30 : 16,
        [palette.base, palette.light, 0xffffff],
        big ? 220 : 170,
      );
      this.spawnFloatingText(
        `+${kill.points}`,
        kill.x,
        kill.y - 18,
        kill.combo >= 2 ? '#fde047' : '#f8fafc',
      );
      this.cameras.main.shake(big ? 130 : 55, big ? 0.0045 : 0.0018);
    }
    if (events.powerUpDropped) {
      const color = events.powerUpDropped.kind === 'double' ? 0xfacc15 : 0x38bdf8;
      this.spawnSpark(events.powerUpDropped.x, events.powerUpDropped.y, 8, color, 90);
    }
    if (events.playerHit) {
      const hit = events.playerHit;
      sound.play('hit');
      if (hit.gameOver) sound.play('lose');
      if (hit.shielded) {
        this.spawnRing(hit.x, hit.y, 16, 0x7dd3fc);
        this.spawnFloatingText('护盾抵消', hit.x, hit.y - 34, '#7dd3fc');
        this.cameras.main.shake(80, 0.003);
      } else {
        this.spawnBurst(hit.x, hit.y, 26, [0xf43f5e, 0xfbbf24, 0xf8fafc], 240);
        this.cameras.main.shake(hit.gameOver ? 260 : 190, hit.gameOver ? 0.008 : 0.006);
        this.damageFlash = hit.gameOver ? 0.7 : 0.45;
        if (!hit.gameOver) this.spawnFloatingText('机体受损', hit.x, hit.y - 40, '#fda4af');
      }
    }
    if (events.powerUpCollected) {
      const got = events.powerUpCollected;
      sound.play('powerup');
      if (got.kind === 'double') {
        this.spawnRing(got.x, got.y, 12, 0xfacc15);
        this.spawnFloatingText('双发火力！', got.x, got.y - 24, '#fde047');
      } else {
        this.spawnRing(got.x, got.y, 12, 0x7dd3fc);
        this.spawnFloatingText('护盾展开！', got.x, got.y - 24, '#7dd3fc');
      }
    }
    if (events.waveCleared) {
      this.showBanner(
        `第 ${events.waveCleared.wave} 波 清除`,
        `波次奖励 +${events.waveCleared.bonus} 分`,
        '#fde047',
      );
    }
    if (events.waveStarted) {
      achievements.reportGameEvent(spaceShooterWaveReachedEvent(events.waveStarted));
      sound.play('wave');
      this.showBanner(`第 ${events.waveStarted} 波`, '敌机来袭', '#67e8f9');
    }
  }

  // ---------- Effects ----------

  private spawnSpark(x: number, y: number, count: number, color: number, speed: number): void {
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = speed * (0.35 + Math.random() * 0.85);
      const life = 0.22 + Math.random() * 0.22;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity,
        life,
        maxLife: life,
        size: 1.8 + Math.random() * 2,
        color,
        drag: 2.6,
      });
    }
    this.trimParticles();
  }

  private spawnBurst(
    x: number,
    y: number,
    count: number,
    colors: readonly number[],
    speed: number,
  ): void {
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = speed * (0.25 + Math.random() * 0.95);
      const life = 0.35 + Math.random() * 0.45;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 12,
        y: y + (Math.random() - 0.5) * 12,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity,
        life,
        maxLife: life,
        size: 2 + Math.random() * 3.6,
        color: colors[Math.floor(Math.random() * colors.length)] ?? 0xffffff,
        drag: 1.5,
      });
    }
    this.trimParticles();
  }

  private spawnRing(x: number, y: number, count: number, color: number): void {
    for (let index = 0; index < count; index += 1) {
      const angle = (index / count) * Math.PI * 2;
      const velocity = 170 + Math.random() * 40;
      const life = 0.34 + Math.random() * 0.14;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity,
        life,
        maxLife: life,
        size: 2.6,
        color,
        drag: 2.2,
      });
    }
    this.trimParticles();
  }

  private trimParticles(): void {
    if (this.particles.length > MAX_PARTICLES) {
      this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    }
  }

  private updateEffects(dt: number): void {
    if (this.damageFlash > 0) this.damageFlash = Math.max(0, this.damageFlash - dt);
    for (let index = this.particles.length - 1; index >= 0; index -= 1) {
      const particle = this.particles[index]!;
      particle.life -= dt;
      if (particle.life <= 0) {
        this.particles.splice(index, 1);
        continue;
      }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      const damping = Math.max(0, 1 - particle.drag * dt);
      particle.vx *= damping;
      particle.vy *= damping;
      particle.vy += 40 * dt;
    }
  }

  private spawnFloatingText(text: string, worldX: number, worldY: number, color: string): void {
    if (this.destroyed) return;
    const { offX, offY, scale, fieldW } = this.layoutData;
    const sx = Phaser.Math.Clamp(offX + worldX * scale, offX + 28, offX + fieldW - 28);
    const sy = Phaser.Math.Clamp(
      offY + worldY * scale,
      offY + 18,
      offY + this.layoutData.fieldH - 18,
    );
    const size = Math.round(Phaser.Math.Clamp(fieldW * 0.045, 12, 19));
    const label = this.add
      .text(sx, sy, text, {
        fontFamily: FONT_FAMILY,
        fontSize: `${size}px`,
        fontStyle: 'bold',
        color,
        stroke: '#040814',
        strokeThickness: 3,
      })
      .setOrigin(0.5)
      .setDepth(8);
    this.tweens.add({
      targets: label,
      y: sy - Math.max(28, size * 2),
      alpha: 0,
      duration: 680,
      ease: 'Cubic.easeOut',
      onComplete: () => label.destroy(),
    });
  }

  // ---------- Stars & background ----------

  private createStars(): void {
    for (let index = 0; index < 138; index += 1) {
      const layer = index < 76 ? 0 : index < 112 ? 1 : 2;
      const palette = [0xcbd5e1, 0x93c5fd, 0xf8fafc, 0xa5f3fc, 0xfbcfe8];
      const colorRoll = (index * 7) % 10;
      const color =
        layer === 2 || colorRoll < 2
          ? (palette[2 + (index % (palette.length - 2))] ?? 0xffffff)
          : (palette[index % 2] ?? 0xcbd5e1);
      this.stars.push({
        nx: ((index * 97 + 13) % 101) / 101,
        ny: ((index * 53 + 7) % 97) / 97,
        speed:
          layer === 0
            ? 0.016 + (index % 5) * 0.004
            : layer === 1
              ? 0.05 + (index % 7) * 0.008
              : 0.11 + (index % 4) * 0.02,
        size:
          layer === 0
            ? 0.65 + (index % 3) * 0.22
            : layer === 1
              ? 1 + (index % 4) * 0.22
              : 1.5 + (index % 4) * 0.28,
        alpha:
          layer === 0
            ? 0.35 + (index % 5) * 0.05
            : layer === 1
              ? 0.5 + (index % 4) * 0.07
              : 0.75 + (index % 3) * 0.08,
        phase: (index * 1.37) % (Math.PI * 2),
        color,
        streak: layer === 2,
      });
    }
  }

  private updateStars(dt: number): void {
    const h = Math.max(1, this.layoutData.h);
    for (const star of this.stars) {
      star.ny += (star.speed * dt * 620) / h;
      if (star.ny > 1.02) star.ny -= 1.04;
    }
    this.drawStars();
  }

  private drawStars(): void {
    const { w, h } = this.layoutData;
    const g = this.starGfx;
    g.clear();
    for (const star of this.stars) {
      const x = star.nx * w;
      const y = star.ny * h;
      const alpha = Phaser.Math.Clamp(
        star.alpha * (0.72 + 0.28 * Math.sin(this.timeAlive * 1.8 + star.phase)),
        0,
        1,
      );
      if (star.streak) {
        const length = Math.max(4, star.speed * h * 0.1);
        g.lineStyle(star.size * 0.8, star.color, alpha);
        g.lineBetween(x, y, x, y - length);
        g.fillStyle(star.color, alpha);
        g.fillCircle(x, y, star.size * 0.7);
      } else {
        g.fillStyle(star.color, alpha);
        g.fillCircle(x, y, star.size);
      }
    }
  }

  private drawStaticScene(): void {
    const { w, h } = this.layoutData;

    const nebula = this.nebulaGfx;
    nebula.clear();
    const blobs: ReadonlyArray<{ nx: number; ny: number; r: number; color: number }> = [
      { nx: 0.16, ny: 0.18, r: 0.48, color: 0x6d28d9 },
      { nx: 0.86, ny: 0.3, r: 0.4, color: 0x0e7490 },
      { nx: 0.74, ny: 0.84, r: 0.46, color: 0x9d174d },
      { nx: 0.08, ny: 0.78, r: 0.34, color: 0x1d4ed8 },
    ];
    const base = Math.max(w, h);
    for (const blob of blobs) {
      const cx = blob.nx * w;
      const cy = blob.ny * h;
      const radius = blob.r * base;
      for (let step = 0; step < 5; step += 1) {
        nebula.fillStyle(blob.color, 0.016 + step * 0.013);
        nebula.fillCircle(cx, cy, radius * (1 - step * 0.17));
      }
    }

    const field = this.fieldGfx;
    field.clear();
    field.fillStyle(0x040a18, 0.44);
    field.fillRoundedRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT, 20);
    for (let y = 120; y < WORLD_HEIGHT; y += 120) {
      field.lineStyle(1, 0x38bdf8, 0.035);
      field.lineBetween(16, y, WORLD_WIDTH - 16, y);
    }
    field.lineStyle(3, 0x22d3ee, 0.34);
    field.strokeRoundedRect(1.5, 1.5, WORLD_WIDTH - 3, WORLD_HEIGHT - 3, 20);
    field.lineStyle(1, 0x38bdf8, 0.14);
    field.strokeRoundedRect(9, 9, WORLD_WIDTH - 18, WORLD_HEIGHT - 18, 15);
    field.lineStyle(4, 0x67e8f9, 0.55);
    const inset = 22;
    const arm = 36;
    field.lineBetween(inset, inset + arm, inset, inset);
    field.lineBetween(inset, inset, inset + arm, inset);
    field.lineBetween(WORLD_WIDTH - inset - arm, inset, WORLD_WIDTH - inset, inset);
    field.lineBetween(WORLD_WIDTH - inset, inset, WORLD_WIDTH - inset, inset + arm);
    field.lineBetween(inset, WORLD_HEIGHT - inset - arm, inset, WORLD_HEIGHT - inset);
    field.lineBetween(inset, WORLD_HEIGHT - inset, inset + arm, WORLD_HEIGHT - inset);
    field.lineBetween(
      WORLD_WIDTH - inset - arm,
      WORLD_HEIGHT - inset,
      WORLD_WIDTH - inset,
      WORLD_HEIGHT - inset,
    );
    field.lineBetween(
      WORLD_WIDTH - inset,
      WORLD_HEIGHT - inset,
      WORLD_WIDTH - inset,
      WORLD_HEIGHT - inset - arm,
    );
  }

  // ---------- Layout ----------

  private recomputeLayout(): void {
    const w = Math.max(1, Math.floor(this.scale.width));
    const h = Math.max(1, Math.floor(this.scale.height));
    const pad = Math.max(4, Math.min(14, w * 0.015));
    const hudH = Math.round(Phaser.Math.Clamp(h * 0.085, 50, 66));
    const availW = w - pad * 2;
    const availH = h - hudH - pad;
    const scale = Math.max(0.05, Math.min(availW / WORLD_WIDTH, availH / WORLD_HEIGHT));
    const fieldW = WORLD_WIDTH * scale;
    const fieldH = WORLD_HEIGHT * scale;
    const groupTop = Math.round((h - (hudH + fieldH)) / 2);
    const offX = Math.round((w - fieldW) / 2);
    const offY = groupTop + hudH;

    const hudSmall = Math.round(Phaser.Math.Clamp(fieldW * 0.034, 10, 13));
    const hudBig = Math.round(Phaser.Math.Clamp(fieldW * 0.056, 15, 24));
    const leftX = offX + Math.max(6, fieldW * 0.02);
    const rightX = offX + fieldW - Math.max(6, fieldW * 0.02);
    const labelY = groupTop + 3;
    const valueY = labelY + hudSmall + 1;
    const row2Y = valueY + hudBig + 3 + (hudSmall + 1) / 2;
    const bestX = leftX + Math.max(64, fieldW * 0.22);
    const titleSize = Math.round(Phaser.Math.Clamp(fieldW * 0.115, 26, 48));
    const bodySize = Math.round(Phaser.Math.Clamp(fieldW * 0.042, 12, 17));
    const promptSize = Math.round(Phaser.Math.Clamp(fieldW * 0.045, 12, 18));

    this.layoutData = {
      w,
      h,
      hudH,
      groupTop,
      offX,
      offY,
      scale,
      fieldW,
      fieldH,
      hudSmall,
      hudBig,
      leftX,
      rightX,
      bestX,
      labelY,
      valueY,
      row2Y,
      titleSize,
      bodySize,
      promptSize,
    };
  }

  private layoutTexts(): void {
    const L = this.layoutData;
    const setHud = (text: Phaser.GameObjects.Text, x: number, y: number, size: number): void => {
      text.setFontSize(size).setPosition(x, y);
    };

    setHud(this.scoreLabel, L.leftX, L.labelY, L.hudSmall);
    setHud(this.scoreValue, L.leftX, L.valueY, L.hudBig);
    setHud(this.bestLabel, L.bestX, L.labelY, L.hudSmall);
    setHud(this.bestValue, L.bestX, L.valueY, L.hudBig);
    setHud(this.waveLabel, L.rightX, L.labelY, L.hudSmall);
    setHud(this.waveText, L.rightX, L.valueY, L.hudBig);
    this.comboText.setFontSize(L.hudSmall).setPosition(L.leftX + 60, L.row2Y);
    this.powerText.setFontSize(L.hudSmall).setPosition(L.rightX, L.row2Y);

    const cx = L.offX + L.fieldW / 2;
    const cy = L.offY + L.fieldH / 2;
    const wrap = Math.max(140, L.fieldW * 0.84);

    this.readyTitle
      .setFontSize(L.titleSize)
      .setPosition(cx, cy - L.fieldH * 0.2)
      .setWordWrapWidth(wrap);
    this.readySub
      .setFontSize(L.bodySize)
      .setPosition(cx, cy - L.fieldH * 0.2 + L.titleSize * 0.95)
      .setWordWrapWidth(wrap);
    this.readyPrompt
      .setFontSize(L.promptSize)
      .setPosition(cx, cy + L.fieldH * 0.02)
      .setWordWrapWidth(wrap);
    this.readyHint
      .setFontSize(Math.max(10, L.hudSmall))
      .setPosition(cx, cy + L.fieldH * 0.14)
      .setWordWrapWidth(wrap)
      .setLineSpacing(4);

    this.overTitle
      .setFontSize(L.titleSize)
      .setPosition(cx, cy - L.fieldH * 0.18)
      .setWordWrapWidth(wrap);
    this.overStats
      .setFontSize(L.bodySize + 1)
      .setPosition(cx, cy + L.fieldH * 0.01)
      .setWordWrapWidth(wrap)
      .setLineSpacing(6);
    this.overPrompt
      .setFontSize(L.promptSize)
      .setPosition(cx, cy + L.fieldH * 0.17)
      .setWordWrapWidth(wrap);

    this.bannerTitle
      .setFontSize(Math.round(L.titleSize * 0.85))
      .setPosition(cx, L.offY + L.fieldH * 0.3);
    this.bannerSub
      .setFontSize(L.bodySize + 1)
      .setPosition(cx, L.offY + L.fieldH * 0.3 + L.titleSize * 0.8);
  }

  private handleResize(): void {
    if (this.destroyed) return;
    this.recomputeLayout();
    this.worldContainer.setPosition(this.layoutData.offX, this.layoutData.offY);
    this.worldContainer.setScale(this.layoutData.scale);
    this.drawStaticScene();
    this.layoutTexts();
    this.drawStars();
    this.render();
  }

  // ---------- Rendering ----------

  private render(): void {
    if (this.destroyed) return;
    const L = this.layoutData;
    this.worldContainer.setPosition(L.offX, L.offY);
    this.worldContainer.setScale(L.scale);
    this.drawDynamic();
    this.drawOverlay();
    this.drawHud();
    this.syncTexts();
  }

  private drawDynamic(): void {
    const g = this.dynamicGfx;
    g.clear();
    const state = this.engine.state;

    for (const powerUp of state.powerUps) this.drawPowerUp(g, powerUp);
    for (const bullet of state.bullets) {
      if (!bullet.friendly) this.drawEnemyBullet(g, bullet);
    }
    for (const enemy of state.enemies) this.drawEnemy(g, enemy);
    for (const bullet of state.bullets) {
      if (bullet.friendly) this.drawPlayerBullet(g, bullet);
    }
    if (state.status !== 'game-over') {
      const player = state.player;
      const blinking =
        state.status === 'playing' &&
        player.invulnerable > 0 &&
        Math.floor(state.time * 16) % 2 === 0;
      if (!blinking) this.drawPlayerShip(g, player);
      if (player.shield) this.drawShieldBubble(g, player);
    }
    for (const particle of this.particles) {
      const ratio = Math.max(0, particle.life / particle.maxLife);
      g.fillStyle(particle.color, Math.min(1, ratio * 1.15));
      g.fillCircle(particle.x, particle.y, particle.size * (0.35 + 0.65 * ratio));
    }
  }

  private drawPlayerShip(g: Phaser.GameObjects.Graphics, player: Player): void {
    const { x, y } = player;
    const t = this.timeAlive;

    // Soft halo.
    g.fillStyle(0x38bdf8, 0.07);
    g.fillCircle(x, y, 40);
    g.fillStyle(0x22d3ee, 0.1);
    g.fillCircle(x, y, 25);

    // Engine flame.
    const flicker = 0.5 + 0.5 * Math.sin(t * 37);
    const flame = 16 + 8 * Math.sin(t * 29) + 4 * flicker;
    fillPoly(
      g,
      x,
      y,
      [
        [-6, 18],
        [0, 24 + flame],
        [6, 18],
      ],
      0xfb923c,
      0.85,
    );
    fillPoly(
      g,
      x,
      y,
      [
        [-3, 18],
        [0, 20 + flame * 0.62],
        [3, 18],
      ],
      0xfef3c7,
      0.95,
    );

    // Wings.
    const leftWing: Point[] = [
      [-4, -3],
      [-23, 12],
      [-27, 21],
      [-14, 18],
      [-6, 12],
    ];
    fillPoly(g, x, y, leftWing, 0x1d4ed8);
    fillPoly(g, x, y, mirror(leftWing), 0x1d4ed8);
    const leftTip: Point[] = [
      [-16, 12],
      [-25, 18],
      [-13, 16],
    ];
    fillPoly(g, x, y, leftTip, 0x67e8f9, 0.9);
    fillPoly(g, x, y, mirror(leftTip), 0x67e8f9, 0.9);

    // Hull.
    fillPoly(
      g,
      x,
      y,
      [
        [0, -28],
        [6, -14],
        [9, 4],
        [7, 16],
        [4, 21],
        [-4, 21],
        [-7, 16],
        [-9, 4],
        [-6, -14],
      ],
      0x38bdf8,
    );
    fillPoly(
      g,
      x,
      y,
      [
        [0, -22],
        [3, -6],
        [4, 12],
        [2, 18],
        [-2, 18],
        [-4, 12],
        [-3, -6],
      ],
      0x0ea5e9,
      0.9,
    );
    fillPoly(
      g,
      x,
      y,
      [
        [0, -25],
        [2.5, -12],
        [0, -8],
        [-2.5, -12],
      ],
      0xe0f2fe,
      0.95,
    );

    // Cockpit.
    g.fillStyle(0xe0f2fe, 0.96);
    g.fillEllipse(x, y - 9, 7.5, 14);
    g.fillStyle(0x22d3ee, 0.95);
    g.fillEllipse(x, y - 8, 3.6, 8);

    // Engine pods.
    g.fillStyle(0x0e7490, 1);
    g.fillCircle(x - 9, y + 17, 3.4);
    g.fillCircle(x + 9, y + 17, 3.4);
    g.fillStyle(0x67e8f9, 0.95);
    g.fillCircle(x - 9, y + 17, 1.8);
    g.fillCircle(x + 9, y + 17, 1.8);
  }

  private drawShieldBubble(g: Phaser.GameObjects.Graphics, player: Player): void {
    const pulse = 0.75 + 0.25 * Math.sin(this.timeAlive * 6);
    g.fillStyle(0x38bdf8, 0.08);
    g.fillCircle(player.x, player.y, 33);
    g.lineStyle(2.2, 0x7dd3fc, 0.55 + 0.25 * pulse);
    g.strokeCircle(player.x, player.y, 33);
    g.lineStyle(1, 0xbae6fd, 0.35);
    g.strokeCircle(player.x, player.y, 28);
  }

  private drawEnemy(g: Phaser.GameObjects.Graphics, enemy: Enemy): void {
    const pal = ENEMY_PALETTES[enemy.kind];
    const { x, y } = enemy;
    const r = enemy.radius;

    // Thruster glow.
    g.fillStyle(pal.glow, 0.16);
    g.fillCircle(x, y - r * 0.7, r * 0.6);

    switch (enemy.kind) {
      case 'drone': {
        fillPoly(
          g,
          x,
          y,
          [
            [0, -16],
            [7, -6],
            [-7, -6],
          ],
          pal.dark,
        );
        fillPoly(
          g,
          x,
          y,
          [
            [0, 20],
            [13, 2],
            [10, -10],
            [0, -6],
            [-10, -10],
            [-13, 2],
          ],
          pal.base,
        );
        fillPoly(
          g,
          x,
          y,
          [
            [0, 12],
            [6, 0],
            [5, -6],
            [-5, -6],
            [-6, 0],
          ],
          pal.dark,
        );
        g.fillStyle(pal.light, 0.95);
        g.fillCircle(x, y + 1, 5);
        g.fillStyle(0xffffff, 0.95);
        g.fillCircle(x, y + 1, 2.2);
        g.fillStyle(pal.light, 0.85);
        g.fillCircle(x - 10, y + 2, 1.7);
        g.fillCircle(x + 10, y + 2, 1.7);
        break;
      }
      case 'weaver': {
        const leftBlade: Point[] = [
          [-8, -2],
          [-25, 6],
          [-17, 15],
          [-6, 8],
        ];
        fillPoly(g, x, y, leftBlade, pal.dark, 0.95);
        fillPoly(g, x, y, mirror(leftBlade), pal.dark, 0.95);
        const leftEdge: Point[] = [
          [-15, 4],
          [-23, 8],
          [-17, 12],
        ];
        fillPoly(g, x, y, leftEdge, pal.light, 0.75);
        fillPoly(g, x, y, mirror(leftEdge), pal.light, 0.75);
        fillPoly(
          g,
          x,
          y,
          [
            [0, 21],
            [9, 2],
            [5, -12],
            [0, -8],
            [-5, -12],
            [-9, 2],
          ],
          pal.base,
        );
        fillPoly(
          g,
          x,
          y,
          [
            [0, 15],
            [2.5, -1],
            [0, -8],
            [-2.5, -1],
          ],
          pal.dark,
        );
        g.fillStyle(pal.light, 1);
        g.fillCircle(x, y + 3, 4.2);
        g.fillStyle(0xffffff, 0.9);
        g.fillCircle(x, y + 3, 1.8);
        break;
      }
      case 'gunner': {
        fillPoly(
          g,
          x,
          y,
          [
            [0, 24],
            [16, 12],
            [20, -4],
            [11, -15],
            [-11, -15],
            [-20, -4],
            [-16, 12],
          ],
          pal.dark,
        );
        fillPoly(
          g,
          x,
          y,
          [
            [0, 16],
            [10, 7],
            [12, -3],
            [6, -10],
            [-6, -10],
            [-12, -3],
            [-10, 7],
          ],
          pal.base,
        );
        // Cannons.
        g.fillStyle(pal.dark, 1);
        g.fillRoundedRect(x - 18, y + 3, 6, 17, 2);
        g.fillRoundedRect(x + 12, y + 3, 6, 17, 2);
        g.fillStyle(pal.light, 0.95);
        g.fillRect(x - 18, y + 15, 6, 5);
        g.fillRect(x + 12, y + 15, 6, 5);
        // Core.
        g.fillStyle(pal.light, 0.95);
        g.fillCircle(x, y - 1, 6);
        g.fillStyle(0xffffff, 0.95);
        g.fillCircle(x, y - 1, 2.6);
        break;
      }
      case 'armored': {
        fillPoly(
          g,
          x,
          y,
          [
            [0, 31],
            [21, 19],
            [29, 1],
            [22, -16],
            [11, -22],
            [-11, -22],
            [-22, -16],
            [-29, 1],
            [-21, 19],
          ],
          pal.dark,
        );
        fillPoly(
          g,
          x,
          y,
          [
            [0, 24],
            [15, 14],
            [21, 2],
            [16, -13],
            [8, -17],
            [-8, -17],
            [-16, -13],
            [-21, 2],
            [-15, 14],
          ],
          pal.base,
        );
        fillPoly(
          g,
          x,
          y,
          [
            [0, 15],
            [9, 8],
            [12, 0],
            [8, -9],
            [-8, -9],
            [-12, 0],
            [-9, 8],
          ],
          pal.dark,
        );
        // Armor seams.
        g.lineStyle(2, pal.light, 0.45);
        g.lineBetween(x - 22, y + 2, x - 13, y - 6);
        g.lineBetween(x + 22, y + 2, x + 13, y - 6);
        g.lineBetween(x - 8, y - 17, x - 4, y - 10);
        g.lineBetween(x + 8, y - 17, x + 4, y - 10);
        // Core intensity tracks remaining health.
        const ratio = Math.max(0.2, enemy.hp / enemy.maxHp);
        g.fillStyle(pal.light, 0.35 + 0.6 * ratio);
        g.fillCircle(x, y - 1, 7);
        g.fillStyle(0xffffff, 0.4 + 0.5 * ratio);
        g.fillCircle(x, y - 1, 3);
        break;
      }
    }

    // Health bar for multi-hit enemies.
    if (enemy.maxHp > 1 && enemy.hp < enemy.maxHp) {
      const barW = Math.max(28, r * 1.7);
      const barX = x - barW / 2;
      const barY = y - r - 12;
      g.fillStyle(0x040814, 0.75);
      g.fillRoundedRect(barX - 1, barY - 1, barW + 2, 6, 3);
      g.fillStyle(pal.glow, 0.95);
      g.fillRoundedRect(barX, barY, Math.max(2, barW * (enemy.hp / enemy.maxHp)), 4, 2);
    }

    if (enemy.hitFlash > 0) {
      g.fillStyle(0xffffff, Math.min(0.7, (enemy.hitFlash / 0.12) * 0.5));
      g.fillCircle(x, y, r * 0.92);
    }
  }

  private drawPlayerBullet(g: Phaser.GameObjects.Graphics, bullet: Bullet): void {
    g.fillStyle(0x22d3ee, 0.22);
    g.fillRoundedRect(bullet.x - 7, bullet.y - 18, 14, 30, 7);
    g.fillStyle(0x67e8f9, 0.6);
    g.fillRoundedRect(bullet.x - 4, bullet.y - 14, 8, 24, 4);
    g.fillStyle(0xf0f9ff, 1);
    g.fillRoundedRect(bullet.x - 2, bullet.y - 11, 4, 16, 2);
  }

  private drawEnemyBullet(g: Phaser.GameObjects.Graphics, bullet: Bullet): void {
    const { x, y } = bullet;
    g.fillStyle(0xf472b6, 0.14);
    g.fillCircle(x, y, 13);
    g.fillStyle(0xf472b6, 0.42);
    g.fillCircle(x, y, 8);
    g.fillStyle(0xfda4af, 1);
    g.fillCircle(x, y, 5.4);
    g.fillStyle(0xffffff, 0.92);
    g.fillCircle(x - 1, y - 1, 2.3);
  }

  private drawPowerUp(g: Phaser.GameObjects.Graphics, powerUp: PowerUp): void {
    const { x, y } = powerUp;
    const color = powerUp.kind === 'double' ? 0xfacc15 : 0x38bdf8;
    const light = powerUp.kind === 'double' ? 0xfef08a : 0x7dd3fc;
    const pulse = 1 + 0.08 * Math.sin(powerUp.age * 6);
    const spin = powerUp.age * 1.6;

    g.fillStyle(color, 0.14);
    g.fillCircle(x, y, 27 * pulse);
    g.fillStyle(color, 0.2);
    g.fillCircle(x, y, 19);

    const diamond: Point[] = [];
    for (let index = 0; index < 4; index += 1) {
      const angle = spin + (index * Math.PI) / 2;
      diamond.push([Math.cos(angle) * 14, Math.sin(angle) * 14]);
    }
    fillPoly(g, x, y, diamond, 0x0b1220, 0.92);
    strokePoly(g, x, y, diamond, color, 0.95, 2.4);

    if (powerUp.kind === 'double') {
      for (const dx of [-5, 5]) {
        g.fillStyle(light, 1);
        g.fillRoundedRect(x + dx - 2.5, y - 2, 5, 8, 2);
        g.fillTriangle(x + dx - 4, y - 1, x + dx + 4, y - 1, x + dx, y - 8);
      }
    } else {
      g.lineStyle(3, light, 1);
      g.strokeCircle(x, y, 7);
      g.fillStyle(light, 0.35);
      g.fillCircle(x, y, 7);
      g.fillStyle(0xffffff, 0.85);
      g.fillCircle(x, y, 2.4);
    }
  }

  private drawOverlay(): void {
    const L = this.layoutData;
    const g = this.overlayGfx;
    g.clear();
    const state = this.engine.state;

    if (state.status === 'ready' || state.status === 'game-over') {
      g.fillStyle(0x030712, 0.66);
      g.fillRoundedRect(L.offX, L.offY, L.fieldW, L.fieldH, Math.max(8, 20 * L.scale));
      const panelW = L.fieldW * 0.9;
      const panelH = L.fieldH * 0.28;
      const px = L.offX + (L.fieldW - panelW) / 2;
      const py = L.offY + L.fieldH * 0.5 - panelH / 2;
      g.fillStyle(0x0a1326, 0.55);
      g.fillRoundedRect(px, py, panelW, panelH, 14);
      g.lineStyle(1.5, 0x22d3ee, 0.28);
      g.strokeRoundedRect(px, py, panelW, panelH, 14);
    }

    if (this.damageFlash > 0) {
      g.fillStyle(0xf43f5e, this.damageFlash * 0.28);
      g.fillRoundedRect(L.offX, L.offY, L.fieldW, L.fieldH, Math.max(8, 20 * L.scale));
    }
  }

  private drawHud(): void {
    const L = this.layoutData;
    const g = this.hudGfx;
    const state = this.engine.state;
    g.clear();

    // HUD backdrop.
    g.fillStyle(0x0a1428, 0.55);
    g.fillRoundedRect(L.offX, L.groupTop, L.fieldW, Math.max(40, L.hudH - 5), 12);
    g.lineStyle(1, 0x38bdf8, 0.14);
    g.strokeRoundedRect(
      L.offX + 0.5,
      L.groupTop + 0.5,
      L.fieldW - 1,
      Math.max(40, L.hudH - 5) - 1,
      12,
    );

    // Lives as mini ships.
    for (let index = 0; index < START_LIVES; index += 1) {
      const active = index < state.lives;
      const cx = L.leftX + 8 + index * Math.max(15, L.hudSmall + 5);
      const cy = L.row2Y;
      fillPoly(
        g,
        cx,
        cy,
        [
          [0, -6],
          [5, 3],
          [2, 1.5],
          [0, 4.5],
          [-2, 1.5],
          [-5, 3],
        ],
        active ? 0x67e8f9 : 0x334155,
        active ? 1 : 0.75,
      );
    }
  }

  private setCached(
    text: Phaser.GameObjects.Text,
    key: 'score' | 'best' | 'wave' | 'combo' | 'power' | 'overStats',
    value: string,
  ): void {
    let last = '';
    if (key === 'score') last = this.lastScoreText;
    else if (key === 'best') last = this.lastBestText;
    else if (key === 'wave') last = this.lastWaveText;
    else if (key === 'combo') last = this.lastComboText;
    else if (key === 'power') last = this.lastPowerText;
    else last = this.lastOverStats;
    if (last === value) return;
    text.setText(value);
    if (key === 'score') this.lastScoreText = value;
    else if (key === 'best') this.lastBestText = value;
    else if (key === 'wave') this.lastWaveText = value;
    else if (key === 'combo') this.lastComboText = value;
    else if (key === 'power') this.lastPowerText = value;
    else this.lastOverStats = value;
  }

  private syncTexts(): void {
    const state = this.engine.state;
    this.setCached(this.scoreValue, 'score', String(state.score));
    this.setCached(this.bestValue, 'best', String(this.highScore));
    this.setCached(this.waveText, 'wave', `第 ${state.wave} 波`);

    const showCombo = state.combo >= 2 && state.status === 'playing';
    this.comboText.setVisible(showCombo);
    if (showCombo) {
      this.setCached(this.comboText, 'combo', `连击 x${comboMultiplier(state.combo)}`);
    }

    const powerParts: string[] = [];
    if (state.player.doubleTimer > 0)
      powerParts.push(`双发 ${state.player.doubleTimer.toFixed(1)}s`);
    if (state.player.shield) powerParts.push('护盾');
    const showPower = powerParts.length > 0 && state.status === 'playing';
    this.powerText.setVisible(showPower);
    if (showPower) {
      const powerStr = powerParts.join(' · ');
      if (powerStr !== this.lastPowerText) {
        this.powerText.setColor(state.player.shield ? '#7dd3fc' : '#fde047');
      }
      this.setCached(this.powerText, 'power', powerStr);
    }

    const ready = state.status === 'ready';
    this.readyTitle.setVisible(ready).setText('星际防线');
    this.readySub.setVisible(ready);
    this.readyPrompt.setVisible(ready).setAlpha(0.58 + 0.42 * Math.sin(this.timeAlive * 4));
    this.readyHint.setVisible(ready);

    const over = state.status === 'game-over';
    this.overTitle.setVisible(over);
    this.overStats.setVisible(over);
    this.overPrompt.setVisible(over).setAlpha(0.58 + 0.42 * Math.sin(this.timeAlive * 4));
    if (over) {
      const lines = [`得分 ${state.score}`, `抵达第 ${state.wave} 波 · 最高分 ${this.highScore}`];
      if (this.newRecord) lines.push('新纪录！');
      this.setCached(this.overStats, 'overStats', lines.join('\n'));
    }
  }
}
