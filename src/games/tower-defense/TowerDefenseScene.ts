import Phaser from 'phaser';
import { achievements, sound, type SoundCueId } from '../../core';
import { towerDefenseEventCues, type TowerDefenseCueEvent } from '../soundCues';
import { towerDefenseGameWonEvent } from '../milestoneEvents';
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  BUILD_SLOTS,
  CELL_SIZE,
  CORE_POINT,
  EARLY_START_BONUS_CAP,
  EARLY_START_BONUS_PER_SECOND,
  FIRST_PREP_TIME,
  MAX_FRAME_DT,
  MAX_TOWER_LEVEL,
  PATH_LENGTH,
  PATH_POINTS,
  SELL_REFUND_RATE,
  TOWER_DEFINITIONS,
  TOWER_KINDS,
  TowerDefenseEngine,
  gridCenter,
  isBuildSlot,
  pointAtPathDistance,
  towerLevelStats,
  type Enemy,
  type EnemyKind,
  type GridPoint,
  type Projectile,
  type Tower,
  type TowerDefenseEvents,
  type TowerKind,
} from './engine';
import { recordResult, type RecordedStats, type TowerDefenseStats } from './stats';

const FONT_FAMILY = 'system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const MAX_PARTICLES = 240;

interface Palette {
  base: number;
  light: number;
  dark: number;
  glow: number;
}

const TOWER_PALETTES: Readonly<Record<TowerKind, Palette>> = {
  pulse: { base: 0x0891b2, light: 0x67e8f9, dark: 0x155e75, glow: 0x22d3ee },
  mortar: { base: 0xd97706, light: 0xfcd34d, dark: 0x78350f, glow: 0xf59e0b },
  frost: { base: 0x0284c7, light: 0xbae6fd, dark: 0x0c4a6e, glow: 0x38bdf8 },
};

const ENEMY_PALETTES: Readonly<Record<EnemyKind, Palette>> = {
  drone: { base: 0x14b8a6, light: 0x5eead4, dark: 0x0f766e, glow: 0x2dd4bf },
  runner: { base: 0xf97316, light: 0xfdba74, dark: 0x9a3412, glow: 0xfb923c },
  tank: { base: 0xdb2777, light: 0xf9a8d4, dark: 0x831843, glow: 0xec4899 },
  warden: { base: 0xeab308, light: 0xfde047, dark: 0x854d0e, glow: 0xfacc15 },
  boss: { base: 0xef4444, light: 0xfca5a5, dark: 0x7f1d1d, glow: 0xf87171 },
};

export interface TowerDefenseSceneOptions {
  stats: TowerDefenseStats;
  onStats(stats: TowerDefenseStats): void;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ShopCard extends Rect {
  kind: TowerKind;
}

interface Layout {
  w: number;
  h: number;
  pad: number;
  hudH: number;
  boardX: number;
  boardY: number;
  boardSize: number;
  scale: number;
  panelSide: boolean;
  panelX: number;
  panelY: number;
  panelW: number;
  panelH: number;
  shopCards: ShopCard[];
  waveButton: Rect;
  speedButton: Rect;
  upgradeButton: Rect;
  sellButton: Rect;
  restartButton: Rect;
  overlayPanel: Rect;
  hudGroupW: number;
  hudSmall: number;
  hudBig: number;
  panelTitleSize: number;
  panelSubSize: number;
  cardNameSize: number;
  cardCostSize: number;
  buttonSize: number;
  hintSize: number;
  bannerTitleSize: number;
  bannerSubSize: number;
  overlayTitleSize: number;
  overlayBodySize: number;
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

interface Ring {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: number;
  width: number;
}

type PointTuple = readonly [number, number];

function fillPoly(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  points: readonly PointTuple[],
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
  points: readonly PointTuple[],
  color: number,
  alpha: number,
  width: number,
): void {
  const pts = points.map(([x, y]) => ({ x: cx + x, y: cy + y }));
  g.lineStyle(width, color, alpha);
  g.strokePoints(pts, true);
}

function regularPolygon(cx: number, cy: number, radius: number, sides: number, rotation = 0) {
  const points: { x: number; y: number }[] = [];
  for (let index = 0; index < sides; index += 1) {
    const angle = rotation + (index / sides) * Math.PI * 2;
    points.push({ x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
  }
  return points;
}

function rotate(x: number, y: number, angle: number): { x: number; y: number } {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Phaser scene for Tower Defense (晶核守卫). All art is original and drawn with Phaser
 * Graphics — grid, route, towers, enemies, projectiles, particles, HUD and panel. The
 * 672×672 logical board is scaled uniformly and centered; the shop sits below it in
 * portrait and beside it in landscape.
 */
export class TowerDefenseScene extends Phaser.Scene {
  private readonly options: TowerDefenseSceneOptions;
  private readonly engine = new TowerDefenseEngine();

  private layoutData: Layout = {
    w: 320,
    h: 320,
    pad: 8,
    hudH: 46,
    boardX: 0,
    boardY: 46,
    boardSize: 260,
    scale: 1,
    panelSide: false,
    panelX: 8,
    panelY: 320,
    panelW: 300,
    panelH: 130,
    shopCards: [],
    waveButton: { x: 0, y: 0, w: 0, h: 0 },
    speedButton: { x: 0, y: 0, w: 0, h: 0 },
    upgradeButton: { x: 0, y: 0, w: 0, h: 0 },
    sellButton: { x: 0, y: 0, w: 0, h: 0 },
    restartButton: { x: 0, y: 0, w: 0, h: 0 },
    overlayPanel: { x: 0, y: 0, w: 0, h: 0 },
    hudGroupW: 80,
    hudSmall: 9,
    hudBig: 16,
    panelTitleSize: 12,
    panelSubSize: 10,
    cardNameSize: 12,
    cardCostSize: 11,
    buttonSize: 12,
    hintSize: 9,
    bannerTitleSize: 26,
    bannerSubSize: 13,
    overlayTitleSize: 28,
    overlayBodySize: 13,
  };

  private bgGfx!: Phaser.GameObjects.Graphics;
  private worldContainer!: Phaser.GameObjects.Container;
  private boardMaskShape: Phaser.GameObjects.Graphics | null = null;
  private boardStatic!: Phaser.GameObjects.Graphics;
  private dynamicGfx!: Phaser.GameObjects.Graphics;
  private hudGfx!: Phaser.GameObjects.Graphics;
  private overlayGfx!: Phaser.GameObjects.Graphics;

  private goldLabel!: Phaser.GameObjects.Text;
  private goldValue!: Phaser.GameObjects.Text;
  private livesLabel!: Phaser.GameObjects.Text;
  private livesValue!: Phaser.GameObjects.Text;
  private waveLabel!: Phaser.GameObjects.Text;
  private waveValue!: Phaser.GameObjects.Text;
  private scoreLabel!: Phaser.GameObjects.Text;
  private scoreValue!: Phaser.GameObjects.Text;

  private panelTitle!: Phaser.GameObjects.Text;
  private panelSub!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private shopNames: Phaser.GameObjects.Text[] = [];
  private shopCosts: Phaser.GameObjects.Text[] = [];
  private shopKeys: Phaser.GameObjects.Text[] = [];
  private upgradeText!: Phaser.GameObjects.Text;
  private sellText!: Phaser.GameObjects.Text;
  private waveButtonText!: Phaser.GameObjects.Text;
  private waveSubText!: Phaser.GameObjects.Text;
  private speedText!: Phaser.GameObjects.Text;
  private ghostText!: Phaser.GameObjects.Text;
  private noticeText!: Phaser.GameObjects.Text;

  private bannerTitle!: Phaser.GameObjects.Text;
  private bannerSub!: Phaser.GameObjects.Text;
  private overlayTitle!: Phaser.GameObjects.Text;
  private overlayStats!: Phaser.GameObjects.Text;
  private overlayButtonText!: Phaser.GameObjects.Text;

  private stats: TowerDefenseStats;
  private recorded: RecordedStats | null = null;
  private runRecorded = false;
  private overlayLines = '';
  private selectedBuild: TowerKind = 'pulse';
  private hoverSlot: GridPoint | null = null;
  private particles: Particle[] = [];
  private rings: Ring[] = [];
  private damageFlash = 0;
  private notice = '';
  private noticeTimer = 0;
  private timeAlive = 0;
  private destroyed = false;
  private bossAnnounced = false;
  private readonly lastCueAt = new Map<SoundCueId, number>();

  constructor(options: TowerDefenseSceneOptions) {
    super({ key: 'tower-defense' });
    this.options = options;
    this.stats = options.stats;
  }

  create(): void {
    this.bgGfx = this.add.graphics().setDepth(0);
    this.worldContainer = this.add.container(0, 0).setDepth(1);
    this.boardStatic = this.add.graphics();
    this.dynamicGfx = this.add.graphics();
    this.worldContainer.add([this.boardStatic, this.dynamicGfx]);
    this.boardMaskShape = this.add.graphics().setDepth(-1);
    this.worldContainer.setMask(this.boardMaskShape.createGeometryMask());
    this.hudGfx = this.add.graphics().setDepth(3);
    this.overlayGfx = this.add.graphics().setDepth(4);

    const labelStyle = { fontFamily: FONT_FAMILY, color: '#8ea0c2' };
    const valueStyle = { fontFamily: FONT_FAMILY, color: '#f8fafc', fontStyle: 'bold' };

    this.goldLabel = this.add.text(0, 0, '金币', labelStyle).setDepth(6).setOrigin(0, 0.5);
    this.goldValue = this.add.text(0, 0, '0', valueStyle).setDepth(6).setOrigin(0, 0.5);
    this.livesLabel = this.add.text(0, 0, '生命', labelStyle).setDepth(6).setOrigin(0, 0.5);
    this.livesValue = this.add
      .text(0, 0, '0', { ...valueStyle, color: '#fda4af' })
      .setDepth(6)
      .setOrigin(0, 0.5);
    this.waveLabel = this.add.text(0, 0, '波次', labelStyle).setDepth(6).setOrigin(0, 0.5);
    this.waveValue = this.add
      .text(0, 0, '0', { ...valueStyle, color: '#67e8f9' })
      .setDepth(6)
      .setOrigin(0, 0.5);
    this.scoreLabel = this.add.text(0, 0, '得分', labelStyle).setDepth(6).setOrigin(0, 0.5);
    this.scoreValue = this.add
      .text(0, 0, '0', { ...valueStyle, color: '#fde047' })
      .setDepth(6)
      .setOrigin(0, 0.5);

    const panelTitleStyle = { fontFamily: FONT_FAMILY, color: '#e2e8f0', fontStyle: 'bold' };
    this.panelTitle = this.add.text(0, 0, '', panelTitleStyle).setDepth(6).setOrigin(0, 0.5);
    this.panelSub = this.add
      .text(0, 0, '', { fontFamily: FONT_FAMILY, color: '#94a3b8' })
      .setDepth(6)
      .setOrigin(0, 0);
    this.hintText = this.add
      .text(0, 0, '', { fontFamily: FONT_FAMILY, color: '#7c8ba3' })
      .setDepth(6)
      .setOrigin(0, 1);

    this.shopNames = TOWER_KINDS.map((kind) =>
      this.add
        .text(0, 0, TOWER_DEFINITIONS[kind].name, {
          fontFamily: FONT_FAMILY,
          color: '#e2e8f0',
          fontStyle: 'bold',
        })
        .setDepth(6)
        .setOrigin(0, 0.5),
    );
    this.shopCosts = TOWER_KINDS.map((kind) =>
      this.add
        .text(0, 0, `${TOWER_DEFINITIONS[kind].cost} 金`, {
          fontFamily: FONT_FAMILY,
          color: '#fbbf24',
          fontStyle: 'bold',
        })
        .setDepth(6)
        .setOrigin(0, 0.5),
    );
    this.shopKeys = TOWER_KINDS.map((_kind, index) =>
      this.add
        .text(0, 0, String(index + 1), {
          fontFamily: FONT_FAMILY,
          color: '#64748b',
          fontStyle: 'bold',
        })
        .setDepth(6)
        .setOrigin(1, 0.5),
    );

    this.upgradeText = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        color: '#fde047',
        fontStyle: 'bold',
        align: 'center',
      })
      .setDepth(6)
      .setOrigin(0.5);
    this.sellText = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        color: '#fda4af',
        fontStyle: 'bold',
        align: 'center',
      })
      .setDepth(6)
      .setOrigin(0.5);
    this.waveButtonText = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        color: '#ecfeff',
        fontStyle: 'bold',
        align: 'center',
      })
      .setDepth(6)
      .setOrigin(0.5);
    this.waveSubText = this.add
      .text(0, 0, '', { fontFamily: FONT_FAMILY, color: '#a5f3fc', align: 'center' })
      .setDepth(6)
      .setOrigin(0.5);
    this.speedText = this.add
      .text(0, 0, '1x', {
        fontFamily: FONT_FAMILY,
        color: '#e2e8f0',
        fontStyle: 'bold',
        align: 'center',
      })
      .setDepth(6)
      .setOrigin(0.5);
    this.ghostText = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        color: '#a5f3fc',
        fontStyle: 'bold',
        align: 'center',
        backgroundColor: 'rgba(3, 15, 26, 0.72)',
        padding: { x: 6, y: 3 },
      })
      .setDepth(7)
      .setOrigin(0.5);
    this.noticeText = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        color: '#fde68a',
        fontStyle: 'bold',
        align: 'center',
        backgroundColor: 'rgba(3, 15, 26, 0.78)',
        padding: { x: 9, y: 4 },
      })
      .setDepth(7)
      .setOrigin(0.5);

    this.bannerTitle = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        fontStyle: 'bold',
        color: '#67e8f9',
        align: 'center',
      })
      .setDepth(9)
      .setOrigin(0.5)
      .setVisible(false)
      .setShadow(0, 0, '#0891b2', 16, true, true);
    this.bannerSub = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        color: '#cbd5e1',
        align: 'center',
      })
      .setDepth(9)
      .setOrigin(0.5)
      .setVisible(false);

    this.overlayTitle = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        fontStyle: 'bold',
        color: '#fde68a',
        align: 'center',
      })
      .setDepth(8)
      .setOrigin(0.5)
      .setVisible(false)
      .setShadow(0, 0, '#f59e0b', 16, true, true);
    this.overlayStats = this.add
      .text(0, 0, '', {
        fontFamily: FONT_FAMILY,
        color: '#cbd5e1',
        align: 'center',
      })
      .setDepth(8)
      .setOrigin(0.5)
      .setVisible(false);
    this.overlayButtonText = this.add
      .text(0, 0, '再来一局', {
        fontFamily: FONT_FAMILY,
        color: '#042f2e',
        fontStyle: 'bold',
        align: 'center',
      })
      .setDepth(8)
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
      this.input.keyboard?.removeAllListeners();
      this.input.keyboard?.removeAllKeys(true);
      this.input.removeAllListeners();
      this.tweens.killAll();
      this.particles = [];
      this.rings = [];
      this.lastCueAt.clear();
    });
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.destroyed = true;
    });

    this.recomputeLayout();
    this.drawBackdrop();
    this.drawBoard();
    this.layoutTexts();
    this.showBanner('准备防御', `建造防御塔 · 第 1 波将在 ${FIRST_PREP_TIME} 秒后到达`, '#67e8f9');
    this.render();
  }

  override update(_time: number, delta: number): void {
    if (this.destroyed) return;
    const realDt = Math.min(Math.max(delta, 0) / 1000, MAX_FRAME_DT);
    this.timeAlive += realDt;

    if (this.engine.state.status === 'playing') {
      const events = this.engine.update(delta / 1000);
      this.processEvents(events);
    }

    if (this.noticeTimer > 0) this.noticeTimer = Math.max(0, this.noticeTimer - realDt);
    this.damageFlash = Math.max(0, this.damageFlash - realDt * 2.4);
    this.updateEffects(realDt);
    this.render();
  }

  pauseGame(): void {
    this.hoverSlot = null;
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
    keyboard.addCapture([
      C.SPACE,
      C.ENTER,
      C.ONE,
      C.TWO,
      C.THREE,
      C.U,
      C.X,
      C.F,
      C.ESC,
      C.UP,
      C.DOWN,
      C.LEFT,
      C.RIGHT,
    ]);
    keyboard.on(Phaser.Input.Keyboard.Events.ANY_KEY_DOWN, this.handleKeyDown, this);
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.destroyed || !this.scene.isActive()) return;
    const C = Phaser.Input.Keyboard.KeyCodes;
    const code = event.keyCode;
    const state = this.engine.state;
    const ended = state.status !== 'playing';

    if (code === C.SPACE || code === C.ENTER) {
      event.preventDefault();
      if (ended) this.restartRun();
      else if (state.phase === 'prep') this.startWave();
      return;
    }
    if (code === C.ESC) {
      this.engine.clearSelection();
      return;
    }
    if (ended) return;

    if (code === C.ONE) this.chooseTower(TOWER_KINDS[0]);
    else if (code === C.TWO) this.chooseTower(TOWER_KINDS[1]);
    else if (code === C.THREE) this.chooseTower(TOWER_KINDS[2]);
    else if (code === C.U) this.upgradeSelected();
    else if (code === C.X) this.sellSelected();
    else if (code === C.F) this.toggleSpeed();
  }

  private setupPointer(): void {
    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.handlePointerDown, this);
    this.input.on(Phaser.Input.Events.POINTER_MOVE, this.handlePointerMove, this);
    this.input.on(Phaser.Input.Events.GAME_OUT, this.handlePointerOut, this);
  }

  private handlePointerDown(pointer: Phaser.Input.Pointer): void {
    if (this.destroyed || !this.scene.isActive()) return;
    const L = this.layoutData;
    const x = pointer.x;
    const y = pointer.y;
    const state = this.engine.state;

    if (state.status !== 'playing') {
      if (this.pointInRect(x, y, L.restartButton)) this.restartRun();
      else if (this.pointInRect(x, y, L.overlayPanel)) {
        this.restartRun();
      }
      return;
    }

    if (this.pointInRect(x, y, L.speedButton)) {
      this.toggleSpeed();
      return;
    }
    if (this.pointInRect(x, y, L.waveButton)) {
      this.startWave();
      return;
    }

    const tower = this.engine.selectedTower();
    if (tower) {
      if (this.pointInRect(x, y, L.upgradeButton)) {
        this.upgradeSelected();
        return;
      }
      if (this.pointInRect(x, y, L.sellButton)) {
        this.sellSelected();
        return;
      }
    } else {
      for (const card of L.shopCards) {
        if (!this.pointInRect(x, y, card)) continue;
        this.chooseTower(card.kind);
        return;
      }
    }

    const slot = this.slotAt(x, y);
    if (slot) {
      const existing = this.engine.towerAt(slot.col, slot.row);
      if (existing) {
        this.engine.selectSlot(slot.col, slot.row);
        this.playCue('select');
        return;
      }
      const selected = state.selected;
      const samePlot = selected !== null && selected.col === slot.col && selected.row === slot.row;
      if (samePlot) {
        this.buildAt(slot.col, slot.row, this.selectedBuild);
      } else {
        this.engine.selectSlot(slot.col, slot.row);
        this.playCue('click');
      }
      return;
    }

    this.engine.clearSelection();
  }

  private handlePointerMove(pointer: Phaser.Input.Pointer): void {
    if (this.destroyed || !this.scene.isActive()) return;
    const slot = this.slotAt(pointer.x, pointer.y);
    const changed =
      (slot === null && this.hoverSlot !== null) ||
      (slot !== null &&
        (this.hoverSlot === null ||
          this.hoverSlot.col !== slot.col ||
          this.hoverSlot.row !== slot.row));
    if (changed) this.hoverSlot = slot;
  }

  private handlePointerOut(): void {
    this.hoverSlot = null;
  }

  private handleScenePause(): void {
    this.hoverSlot = null;
  }

  private pointInRect(x: number, y: number, rect: Rect): boolean {
    return (
      rect.w > 0 &&
      rect.h > 0 &&
      x >= rect.x &&
      x <= rect.x + rect.w &&
      y >= rect.y &&
      y <= rect.y + rect.h
    );
  }

  private slotAt(screenX: number, screenY: number): GridPoint | null {
    const L = this.layoutData;
    const x = (screenX - L.boardX) / L.scale;
    const y = (screenY - L.boardY) / L.scale;
    if (x < 0 || y < 0 || x > BOARD_WIDTH || y > BOARD_HEIGHT) return null;
    const col = Math.floor(x / CELL_SIZE);
    const row = Math.floor(y / CELL_SIZE);
    if (isBuildSlot(col, row)) return { col, row };
    // Snapping makes the compact plots on narrow phones forgiving to tap.
    let nearest: GridPoint | null = null;
    let nearestDistance = CELL_SIZE * 1.15;
    for (const slot of BUILD_SLOTS) {
      const center = gridCenter(slot.col, slot.row);
      const distance = Math.hypot(x - center.x, y - center.y);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = slot;
      }
    }
    return nearest;
  }

  // ---------- Actions ----------

  private chooseTower(kind: TowerKind): void {
    if (this.engine.state.status !== 'playing') return;
    this.selectedBuild = kind;
    const selected = this.engine.state.selected;
    if (selected && !this.engine.towerAt(selected.col, selected.row)) {
      this.buildAt(selected.col, selected.row, kind);
      return;
    }
    this.playCue('click');
  }

  private buildAt(col: number, row: number, kind: TowerKind): void {
    const result = this.engine.buildTower(col, row, kind);
    if (!result.ok) {
      this.handleFailure(result.reason);
      return;
    }
    const tower = result.tower;
    if (!tower) return;
    this.playCue('select');
    this.spawnBurst(tower.x, tower.y, 14, [TOWER_PALETTES[kind].light, 0xffffff], 90);
    this.addRing(tower.x, tower.y, 42, TOWER_PALETTES[kind].glow, 0.5);
    this.showNotice(`${TOWER_DEFINITIONS[kind].name} 已就位`);
  }

  private upgradeSelected(): void {
    const tower = this.engine.selectedTower();
    if (!tower) return;
    const result = this.engine.upgradeTower(tower.col, tower.row);
    if (!result.ok) {
      this.handleFailure(result.reason);
      return;
    }
    this.playCue('select');
    const palette = TOWER_PALETTES[tower.kind];
    this.spawnBurst(tower.x, tower.y, 16, [palette.light, palette.glow], 110);
    this.addRing(tower.x, tower.y, 46, palette.glow, 0.6);
    this.showNotice(`${TOWER_DEFINITIONS[tower.kind].name} 升级至 Lv.${tower.level}`);
  }

  private sellSelected(): void {
    const tower = this.engine.selectedTower();
    if (!tower) return;
    const result = this.engine.sellTower(tower.col, tower.row);
    if (!result.ok) {
      this.handleFailure(result.reason);
      return;
    }
    this.playCue('click');
    this.spawnBurst(tower.x, tower.y, 10, [0x94a3b8, 0xffffff], 70);
    this.showNotice(`已出售 · 返还 ${result.gold ?? 0} 金币`);
  }

  private handleFailure(reason: string | undefined): void {
    if (reason === 'gold') {
      this.playEvent({ type: 'denied' });
      this.showNotice('金币不足');
    } else if (reason === 'max-level') {
      this.playEvent({ type: 'denied' });
      this.showNotice('已经满级');
    } else if (reason === 'occupied') {
      this.playEvent({ type: 'denied' });
      this.showNotice('塔位已被占用');
    } else if (reason === 'empty') {
      this.playEvent({ type: 'denied' });
    }
  }

  private startWave(): void {
    const result = this.engine.startNextWave();
    if (!result.ok) return;
    const state = this.engine.state;
    this.playCue('wave');
    this.showWaveBanner(state.wave);
    if (result.bonus) this.showNotice(`提前迎击 · +${result.bonus} 金币`);
  }

  private toggleSpeed(): void {
    this.engine.toggleSpeed();
    this.playEvent({ type: 'speed' });
  }

  private restartRun(): void {
    this.engine.restart();
    this.runRecorded = false;
    this.recorded = null;
    this.overlayLines = '';
    this.selectedBuild = 'pulse';
    this.hoverSlot = null;
    this.particles = [];
    this.rings = [];
    this.damageFlash = 0;
    this.notice = '';
    this.noticeTimer = 0;
    this.bossAnnounced = false;
    this.playCue('select');
    this.showBanner('准备防御', `第 1 波将在 ${FIRST_PREP_TIME} 秒后到达`, '#67e8f9');
  }

  // ---------- Events ----------

  private playCue(cue: SoundCueId): void {
    sound.play(cue);
  }

  private playEvent(event: TowerDefenseCueEvent): void {
    const cues = towerDefenseEventCues(event);
    if (cues[0]) sound.play(cues[0]);
  }

  private playCueThrottled(cue: SoundCueId, interval: number): void {
    const now = this.timeAlive;
    const last = this.lastCueAt.get(cue);
    if (last !== undefined && now - last < interval) return;
    this.lastCueAt.set(cue, now);
    sound.play(cue);
  }

  private processEvents(events: TowerDefenseEvents): void {
    const state = this.engine.state;

    if (events.waveStarted !== null) {
      this.showWaveBanner(events.waveStarted);
      this.playCue('wave');
    }

    for (const spawn of events.spawns) {
      if (spawn.kind === 'boss' && !this.bossAnnounced) {
        this.bossAnnounced = true;
        this.showBanner('裂晶巨兽', '最终 BOSS 踏入战场', '#fda4af');
        this.playCueThrottled('wave', 1);
      }
    }

    for (const shot of events.shots) {
      const palette = TOWER_PALETTES[shot.towerKind];
      this.spawnBurst(shot.x, shot.y, 2, [palette.light, 0xffffff], 70);
    }
    if (events.shots.length > 0) this.playCueThrottled('shoot', 0.16);

    for (const impact of events.impacts) {
      const palette = TOWER_PALETTES[impact.towerKind];
      this.spawnBurst(
        impact.x,
        impact.y,
        impact.splash ? 10 : 5,
        [palette.light, palette.glow],
        95,
      );
      if (impact.splash) this.addRing(impact.x, impact.y, 34, palette.glow, 0.55);
    }
    if (events.impacts.length > 0) {
      const cue = towerDefenseEventCues({ type: 'impact', tower: events.impacts[0].towerKind });
      const first = cue[0];
      if (first) this.playCueThrottled(first, 0.12);
    }

    for (const kill of events.kills) {
      const palette = ENEMY_PALETTES[kill.kind];
      const big = kill.kind === 'boss' || kill.kind === 'warden';
      this.spawnBurst(
        kill.x,
        kill.y,
        big ? 26 : 12,
        [palette.base, palette.light, 0xffffff],
        big ? 180 : 115,
      );
      if (big) this.addRing(kill.x, kill.y, 60, palette.glow, 0.7);
    }
    if (events.kills.length > 0) {
      this.playCueThrottled('score', 0.15);
      const bounty = events.kills.reduce((total, kill) => total + kill.bounty, 0);
      if (bounty > 0) this.showNotice(`+${bounty} 金币`);
    }

    for (const leak of events.leaks) {
      const palette = ENEMY_PALETTES[leak.kind];
      this.damageFlash = 1;
      this.spawnBurst(leak.x, leak.y, 18, [0xf43f5e, palette.light, 0xffffff], 150);
      this.addRing(leak.x, leak.y, 70, 0xf43f5e, 0.85);
      if (!events.defeat) {
        this.playCueThrottled('error', 0.35);
        this.showNotice(`漏怪！生命 -${leak.damage}`);
      }
    }

    if (events.waveCleared && !events.victory) {
      this.playEvent({ type: 'wave-cleared' });
      this.showNotice(`第 ${events.waveCleared.wave} 波清除 · +${events.waveCleared.reward} 金币`);
    }

    if (events.victory) this.finishRun(true);
    else if (events.defeat) this.finishRun(false);

    if (state.status === 'won' || state.status === 'lost') this.hoverSlot = null;
  }

  private finishRun(won: boolean): void {
    if (this.runRecorded) return;
    this.runRecorded = true;
    if (won) achievements.reportGameEvent(towerDefenseGameWonEvent());
    this.recorded = recordResult(this.stats, {
      wave: this.engine.state.wave,
      score: this.engine.state.score,
      won,
    });
    this.stats = this.recorded.stats;
    this.options.onStats(this.stats);

    const state = this.engine.state;
    const lines = [
      `抵达第 ${state.wave} / ${state.totalWaves} 波 · 得分 ${state.score}`,
      `击杀 ${state.kills} · 漏怪 ${state.leaked} · 生命 ${state.lives}`,
      `最佳 第 ${this.stats.bestWave} 波 · 胜局 ${this.stats.wins} · 最高分 ${this.stats.bestScore}`,
    ];
    if (this.recorded.newBestWave || this.recorded.newBestScore || this.recorded.firstWin) {
      const notes: string[] = [];
      if (this.recorded.newBestWave) notes.push('新最高波次');
      if (this.recorded.newBestScore) notes.push('新最高分');
      if (this.recorded.firstWin) notes.push('首次胜利');
      lines.push(notes.join(' · '));
    }
    this.overlayLines = lines.join('\n');
    this.bannerTitle.setVisible(false);
    this.bannerSub.setVisible(false);
    this.playCue(won ? 'win' : 'lose');
    if (won) {
      const core = gridCenter(CORE_POINT.col, CORE_POINT.row);
      for (let index = 0; index < 5; index += 1) {
        this.addRing(core.x, core.y, 70 + index * 34, index % 2 === 0 ? 0xfbbf24 : 0x67e8f9, 0.65);
      }
    }
  }

  private showBanner(title: string, subtitle: string, color: string): void {
    this.tweens.killTweensOf([this.bannerTitle, this.bannerSub]);
    this.bannerTitle.setText(title).setColor(color).setVisible(true).setAlpha(1);
    this.bannerSub.setText(subtitle).setVisible(true).setAlpha(1);
    this.tweens.add({
      targets: [this.bannerTitle, this.bannerSub],
      alpha: 0,
      delay: 1000,
      duration: 420,
      ease: 'Cubic.easeIn',
      onComplete: () => {
        this.bannerTitle.setVisible(false);
        this.bannerSub.setVisible(false);
      },
    });
  }

  private showWaveBanner(wave: number): void {
    const final = wave >= this.engine.state.totalWaves;
    const subtitle = final
      ? '最终波 · 裂晶巨兽即将现身'
      : wave >= 8
        ? '精英波 · 晶卫与重甲兽来袭'
        : '守住每一个转角';
    this.showBanner(`第 ${wave} 波`, subtitle, final ? '#fda4af' : '#67e8f9');
  }

  private showNotice(text: string): void {
    this.notice = text;
    this.noticeTimer = 1.6;
  }

  // ---------- Effects ----------

  private spawnBurst(
    x: number,
    y: number,
    count: number,
    colors: readonly number[],
    speed: number,
  ): void {
    for (let index = 0; index < count; index += 1) {
      if (this.particles.length >= MAX_PARTICLES) break;
      const angle = Math.random() * Math.PI * 2;
      const velocity = speed * (0.35 + Math.random() * 0.75);
      const life = 0.3 + Math.random() * 0.45;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity,
        life,
        maxLife: life,
        size: 1.6 + Math.random() * 2.6,
        color: colors[Math.floor(Math.random() * colors.length)],
        drag: 2.6,
      });
    }
  }

  private addRing(x: number, y: number, maxRadius: number, color: number, life: number): void {
    if (this.rings.length > 40) this.rings.shift();
    this.rings.push({
      x,
      y,
      radius: maxRadius * 0.18,
      maxRadius,
      life,
      maxLife: life,
      color,
      width: 2,
    });
  }

  private updateEffects(dt: number): void {
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      const damping = Math.max(0, 1 - particle.drag * dt);
      particle.vx *= damping;
      particle.vy *= damping;
    }
    this.particles = this.particles.filter((particle) => particle.life > 0);
    for (const ring of this.rings) {
      ring.life -= dt;
      const progress = 1 - Math.max(0, ring.life / ring.maxLife);
      ring.radius = ring.maxRadius * (0.18 + 0.82 * progress);
    }
    this.rings = this.rings.filter((ring) => ring.life > 0);
  }

  // ---------- Layout ----------

  private recomputeLayout(): void {
    const w = Math.max(1, Math.floor(this.scale.width));
    const h = Math.max(1, Math.floor(this.scale.height));
    const pad = Math.round(clamp(w * 0.018, 6, 16));
    const hudH = Math.round(clamp(h * 0.1, 40, 58));
    const side = w > 500 && w >= h * 1.12;

    let boardX = 0;
    let boardY = 0;
    let boardSize = 0;
    let scale = 1;
    let panelX = 0;
    let panelY = 0;
    let panelW = 0;
    let panelH = 0;

    if (side) {
      panelW = Math.round(clamp(w * 0.2, 142, 198));
      const leftW = w - panelW - pad * 3;
      const contentH = h - hudH - pad * 2;
      scale = Math.max(0.05, Math.min(leftW / BOARD_WIDTH, contentH / BOARD_HEIGHT));
      boardSize = BOARD_WIDTH * scale;
      boardX = pad + (leftW - boardSize) / 2;
      boardY = hudH + pad + (contentH - boardSize) / 2;
      panelH = Math.min(contentH, Math.max(boardSize, 264));
      panelX = w - pad - panelW;
      panelY = hudH + pad + (contentH - panelH) / 2;
    } else {
      panelH = Math.round(clamp(h * 0.27, 128, 172));
      panelW = w - pad * 2;
      const contentH = h - hudH - panelH - pad * 2;
      scale = Math.max(0.05, Math.min((w - pad * 2) / BOARD_WIDTH, contentH / BOARD_HEIGHT));
      boardSize = BOARD_WIDTH * scale;
      boardX = (w - boardSize) / 2;
      boardY = hudH + pad + (contentH - boardSize) / 2;
      panelX = pad;
      panelY = h - pad - panelH;
    }

    if (this.boardMaskShape) {
      this.boardMaskShape.clear();
      this.boardMaskShape.fillStyle(0x050b16, 1);
      this.boardMaskShape.fillRoundedRect(boardX, boardY, boardSize, boardSize, 24);
    }

    const shopCards: ShopCard[] = [];
    let waveButton: Rect = { x: 0, y: 0, w: 0, h: 0 };
    let speedButton: Rect = { x: 0, y: 0, w: 0, h: 0 };
    let upgradeButton: Rect = { x: 0, y: 0, w: 0, h: 0 };
    let sellButton: Rect = { x: 0, y: 0, w: 0, h: 0 };

    if (side) {
      const pp = Math.max(8, Math.round(panelW * 0.06));
      const innerX = panelX + pp;
      const innerW = panelW - pp * 2;
      const hintH = 20;
      const speedH = Math.round(clamp(panelH * 0.085, 24, 34));
      const waveH = Math.round(clamp(panelH * 0.12, 30, 42));
      const bottom = panelY + panelH - pp;
      const speedY = bottom - hintH - 4 - speedH;
      const waveY = speedY - 6 - waveH;
      const cardsTop = panelY + 32;
      const cardGap = 6;
      const cardH = clamp((waveY - 8 - cardsTop - cardGap * 2) / 3, 30, 54);
      TOWER_KINDS.forEach((kind, index) => {
        shopCards.push({
          kind,
          x: innerX,
          y: cardsTop + index * (cardH + cardGap),
          w: innerW,
          h: cardH,
        });
      });
      waveButton = { x: innerX, y: waveY, w: innerW, h: waveH };
      speedButton = { x: innerX, y: speedY, w: innerW, h: speedH };
      const towerButtonH = clamp((waveY - 10 - (panelY + 78) - 6) / 2, 30, 42);
      upgradeButton = { x: innerX, y: panelY + 78, w: innerW, h: towerButtonH };
      sellButton = {
        x: innerX,
        y: panelY + 78 + towerButtonH + 6,
        w: innerW,
        h: towerButtonH,
      };
    } else {
      const pp = 8;
      const innerX = panelX + pp;
      const innerW = panelW - pp * 2;
      const cardsTop = panelY + 22;
      const cardH = clamp(panelH * 0.37, 36, 52);
      const gap = 6;
      const cardW = (innerW - gap * 2) / 3;
      TOWER_KINDS.forEach((kind, index) => {
        shopCards.push({
          kind,
          x: innerX + index * (cardW + gap),
          y: cardsTop,
          w: cardW,
          h: cardH,
        });
      });
      const waveY = cardsTop + cardH + 6;
      const speedW = Math.max(46, innerW * 0.16);
      const waveH = Math.round(clamp(panelH - (waveY - panelY) - 18, 26, 40));
      waveButton = { x: innerX, y: waveY, w: innerW - speedW - 6, h: waveH };
      speedButton = { x: innerX + innerW - speedW, y: waveY, w: speedW, h: waveH };
      const towerButtonW = (innerW - gap) / 2;
      upgradeButton = { x: innerX, y: cardsTop, w: towerButtonW, h: cardH };
      sellButton = { x: innerX + towerButtonW + gap, y: cardsTop, w: towerButtonW, h: cardH };
    }

    const restartW = Math.min(220, Math.max(140, boardSize * 0.5));
    const restartH = Math.max(38, Math.min(48, restartW * 0.2));
    const restartButton: Rect = {
      x: boardX + (boardSize - restartW) / 2,
      y: boardY + boardSize * 0.72,
      w: restartW,
      h: restartH,
    };
    const overlayPanel: Rect = {
      x: boardX + boardSize * 0.06,
      y: boardY + boardSize * 0.14,
      w: boardSize * 0.88,
      h: boardSize * 0.72,
    };
    restartButton.y = overlayPanel.y + overlayPanel.h * 0.78;

    this.layoutData = {
      w,
      h,
      pad,
      hudH,
      boardX,
      boardY,
      boardSize,
      scale,
      panelSide: side,
      panelX,
      panelY,
      panelW,
      panelH,
      shopCards,
      waveButton,
      speedButton,
      upgradeButton,
      sellButton,
      restartButton,
      overlayPanel,
      hudGroupW: (w - pad * 2) / 4,
      hudSmall: Math.round(clamp(boardSize * 0.028, 9, 12)),
      hudBig: Math.round(clamp(boardSize * 0.052, 15, 24)),
      panelTitleSize: Math.round(clamp(panelW * (side ? 0.075 : 0.03), 11, 15)),
      panelSubSize: Math.round(clamp(panelW * (side ? 0.07 : 0.026), 9, 12)),
      cardNameSize: Math.round(clamp(side ? panelW * 0.075 : panelW * 0.034, 10, 13)),
      cardCostSize: Math.round(clamp(side ? panelW * 0.068 : panelW * 0.031, 9, 12)),
      buttonSize: Math.round(clamp(panelW * (side ? 0.075 : 0.032), 10, 13)),
      hintSize: Math.round(clamp(side ? panelW * 0.06 : panelW * 0.026, 8, 11)),
      bannerTitleSize: Math.round(clamp(boardSize * 0.075, 20, 38)),
      bannerSubSize: Math.round(clamp(boardSize * 0.032, 11, 16)),
      overlayTitleSize: Math.round(clamp(boardSize * 0.075, 20, 38)),
      overlayBodySize: Math.round(clamp(boardSize * 0.034, 10, 15)),
    };
  }

  private layoutTexts(): void {
    const L = this.layoutData;
    const centerX = L.boardX + L.boardSize / 2;
    const hudTop = 3;
    const labelY = hudTop + L.hudH * 0.32;
    const valueY = hudTop + L.hudH * 0.68;
    const groups = [this.goldLabel, this.livesLabel, this.waveLabel, this.scoreLabel];
    const values = [this.goldValue, this.livesValue, this.waveValue, this.scoreValue];
    groups.forEach((label, index) => {
      const x = L.pad + L.hudGroupW * index + 24;
      label.setFontSize(L.hudSmall).setPosition(x, labelY);
      values[index].setFontSize(L.hudBig).setPosition(x, valueY);
    });

    const pp = L.panelSide ? Math.max(8, Math.round(L.panelW * 0.06)) : 8;
    const innerX = L.panelX + pp;
    const innerW = L.panelW - pp * 2;
    const titleY = L.panelSide ? L.panelY + 18 : L.panelY + 14;
    this.panelTitle.setFontSize(L.panelTitleSize).setPosition(innerX, titleY).setOrigin(0, 0.5);
    this.panelSub
      .setFontSize(L.panelSubSize)
      .setPosition(innerX, L.panelY + 30)
      .setWordWrapWidth(innerW)
      .setLineSpacing(1);
    this.hintText
      .setFontSize(L.hintSize)
      .setPosition(innerX, L.panelY + L.panelH - (L.panelSide ? 10 : 5))
      .setWordWrapWidth(innerW)
      .setOrigin(0, 1);

    this.shopCardsTextLayout();
    this.shopKeys.forEach((key, index) => {
      const card = L.shopCards[index];
      key.setFontSize(Math.max(8, L.hintSize - 1)).setPosition(card.x + card.w - 7, card.y + 10);
    });

    [this.upgradeText, this.sellText].forEach((text, index) => {
      const rect = index === 0 ? L.upgradeButton : L.sellButton;
      text.setFontSize(L.buttonSize).setPosition(rect.x + rect.w / 2, rect.y + rect.h / 2);
    });

    this.waveButtonText
      .setFontSize(L.buttonSize)
      .setPosition(
        L.waveButton.x + L.waveButton.w / 2,
        L.waveButton.y + L.waveButton.h / 2 - Math.max(4, L.buttonSize * 0.34),
      );
    this.waveSubText
      .setFontSize(Math.max(8, L.buttonSize - 3))
      .setPosition(
        L.waveButton.x + L.waveButton.w / 2,
        L.waveButton.y + L.waveButton.h / 2 + Math.max(6, L.buttonSize * 0.55),
      );
    this.speedText
      .setFontSize(L.buttonSize)
      .setPosition(L.speedButton.x + L.speedButton.w / 2, L.speedButton.y + L.speedButton.h / 2);

    this.ghostText.setFontSize(Math.max(9, L.hintSize));
    this.noticeText
      .setFontSize(Math.max(10, L.hintSize + 1))
      .setPosition(centerX, L.boardY + L.boardSize - 18);

    this.bannerTitle
      .setFontSize(L.bannerTitleSize)
      .setPosition(centerX, L.boardY + L.boardSize * 0.3);
    this.bannerSub
      .setFontSize(L.bannerSubSize)
      .setPosition(centerX, L.boardY + L.boardSize * 0.3 + L.bannerTitleSize * 0.92);

    const panel = L.overlayPanel;
    this.overlayTitle
      .setFontSize(L.overlayTitleSize)
      .setPosition(panel.x + panel.w / 2, panel.y + panel.h * 0.22)
      .setWordWrapWidth(panel.w * 0.86);
    this.overlayStats
      .setFontSize(L.overlayBodySize)
      .setPosition(panel.x + panel.w / 2, panel.y + panel.h * 0.42)
      .setWordWrapWidth(panel.w * 0.88)
      .setLineSpacing(4);
    this.overlayButtonText
      .setFontSize(L.overlayBodySize + 1)
      .setPosition(
        L.restartButton.x + L.restartButton.w / 2,
        L.restartButton.y + L.restartButton.h / 2,
      );
  }

  private shopCardsTextLayout(): void {
    const L = this.layoutData;
    L.shopCards.forEach((card, index) => {
      const textX = card.x + Math.max(30, card.w * 0.32);
      this.shopNames[index]
        .setFontSize(L.cardNameSize)
        .setPosition(textX, card.y + card.h * 0.33)
        .setOrigin(0, 0.5);
      this.shopCosts[index]
        .setFontSize(L.cardCostSize)
        .setPosition(textX, card.y + card.h * 0.7)
        .setOrigin(0, 0.5);
    });
  }

  private handleResize(): void {
    if (this.destroyed) return;
    this.recomputeLayout();
    this.drawBackdrop();
    this.drawBoard();
    this.layoutTexts();
    this.render();
  }

  private drawBackdrop(): void {
    const g = this.bgGfx;
    const L = this.layoutData;
    g.clear();
    // Soft board halo built from layered rounded rectangles (no shaders, no textures).
    const layers = 4;
    for (let index = layers; index >= 1; index -= 1) {
      const spread = index * 9;
      g.fillStyle(0x0891b2, 0.012 + (layers - index) * 0.006);
      g.fillRoundedRect(
        L.boardX - spread,
        L.boardY - spread,
        L.boardSize + spread * 2,
        L.boardSize + spread * 2,
        26,
      );
    }
  }

  private drawBoard(): void {
    const g = this.boardStatic;
    g.clear();

    g.fillStyle(0x04121f, 1);
    g.fillRoundedRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT, 18);
    g.fillStyle(0x071a2b, 1);
    g.fillRoundedRect(4, 4, BOARD_WIDTH - 8, BOARD_HEIGHT - 8, 16);

    // Grid.
    g.lineStyle(1, 0x38bdf8, 0.05);
    for (let index = 1; index < 12; index += 1) {
      const offset = index * CELL_SIZE;
      g.lineBetween(offset, 10, offset, BOARD_HEIGHT - 10);
      g.lineBetween(10, offset, BOARD_WIDTH - 10, offset);
    }

    // Circuit-like corner ornaments.
    g.lineStyle(2, 0x22d3ee, 0.2);
    const inset = 14;
    const arm = 30;
    g.lineBetween(inset, inset + arm, inset, inset);
    g.lineBetween(inset, inset, inset + arm, inset);
    g.lineBetween(BOARD_WIDTH - inset - arm, inset, BOARD_WIDTH - inset, inset);
    g.lineBetween(BOARD_WIDTH - inset, inset, BOARD_WIDTH - inset, inset + arm);
    g.lineBetween(inset, BOARD_HEIGHT - inset - arm, inset, BOARD_HEIGHT - inset);
    g.lineBetween(inset, BOARD_HEIGHT - inset, inset + arm, BOARD_HEIGHT - inset);
    g.lineBetween(
      BOARD_WIDTH - inset - arm,
      BOARD_HEIGHT - inset,
      BOARD_WIDTH - inset,
      BOARD_HEIGHT - inset,
    );
    g.lineBetween(
      BOARD_WIDTH - inset,
      BOARD_HEIGHT - inset,
      BOARD_WIDTH - inset,
      BOARD_HEIGHT - inset - arm,
    );

    // Route: dark outer band, slightly lighter inner walkway, glowing centre line.
    const drawRoute = (width: number, color: number, alpha: number): void => {
      g.lineStyle(width, color, alpha);
      for (let index = 0; index < PATH_POINTS.length - 1; index += 1) {
        const from = PATH_POINTS[index];
        const to = PATH_POINTS[index + 1];
        g.lineBetween(from.x, from.y, to.x, to.y);
      }
      for (const point of PATH_POINTS) {
        g.fillStyle(color, alpha);
        g.fillCircle(point.x, point.y, width / 2);
      }
    };
    drawRoute(48, 0x06293a, 0.9);
    drawRoute(38, 0x0b3a4c, 0.95);
    drawRoute(30, 0x0e4658, 0.75);

    // Direction chevrons.
    g.lineStyle(2, 0x67e8f9, 0.26);
    for (let distance = 90; distance < PATH_LENGTH; distance += 128) {
      const point = pointAtPathDistance(distance);
      const back = rotate(-8, -6, point.angle);
      const back2 = rotate(-8, 6, point.angle);
      g.lineBetween(point.x, point.y, point.x + back.x, point.y + back.y);
      g.lineBetween(point.x, point.y, point.x + back2.x, point.y + back2.y);
    }

    // Core pedestal.
    const core = gridCenter(CORE_POINT.col, CORE_POINT.row);
    g.fillStyle(0x2a1a05, 0.9);
    g.fillCircle(core.x, core.y, 27);
    g.lineStyle(2, 0xf59e0b, 0.4);
    g.strokeCircle(core.x, core.y, 27);
    g.lineStyle(1, 0xfde68a, 0.25);
    g.strokeCircle(core.x, core.y, 21);

    // Build plots.
    for (const slot of BUILD_SLOTS) {
      const center = gridCenter(slot.col, slot.row);
      const size = CELL_SIZE - 14;
      g.fillStyle(0x0b2a33, 0.72);
      g.fillRoundedRect(center.x - size / 2, center.y - size / 2, size, size, 8);
      g.lineStyle(1.5, 0x22d3ee, 0.28);
      g.strokeRoundedRect(center.x - size / 2, center.y - size / 2, size, size, 8);
      g.lineStyle(1.5, 0x67e8f9, 0.4);
      const tick = 6;
      const left = center.x - size / 2 + 4;
      const top = center.y - size / 2 + 4;
      const right = center.x + size / 2 - 4;
      const bottom = center.y + size / 2 - 4;
      g.lineBetween(left, top, left + tick, top);
      g.lineBetween(left, top, left, top + tick);
      g.lineBetween(right - tick, top, right, top);
      g.lineBetween(right, top, right, top + tick);
      g.lineBetween(left, bottom - tick, left, bottom);
      g.lineBetween(left, bottom, left + tick, bottom);
      g.lineBetween(right - tick, bottom, right, bottom);
      g.lineBetween(right, bottom - tick, right, bottom);
      g.fillStyle(0x22d3ee, 0.22);
      g.fillCircle(center.x, center.y, 2.6);
    }

    g.lineStyle(2, 0x22d3ee, 0.32);
    g.strokeRoundedRect(1, 1, BOARD_WIDTH - 2, BOARD_HEIGHT - 2, 18);
    g.lineStyle(1, 0x38bdf8, 0.1);
    g.strokeRoundedRect(9, 9, BOARD_WIDTH - 18, BOARD_HEIGHT - 18, 13);
  }

  // ---------- Rendering ----------

  private render(): void {
    if (this.destroyed) return;
    const L = this.layoutData;
    this.worldContainer.setPosition(L.boardX, L.boardY);
    this.worldContainer.setScale(L.scale);
    this.drawDynamic();
    this.drawHud();
    this.drawOverlay();
    this.syncTexts();
  }

  private drawDynamic(): void {
    const g = this.dynamicGfx;
    const state = this.engine.state;
    g.clear();

    const selected = state.selected;
    const selectedTower = this.engine.selectedTower();
    const previewSlot = this.previewSlot();
    const playing = state.status === 'playing';

    // Range previews and plot highlights.
    if (playing && selected && !selectedTower) {
      this.drawSlotHighlight(g, selected, 0x67e8f9, 0.9);
    }
    if (playing && this.hoverSlot && !selectedTower) {
      this.drawSlotHighlight(g, this.hoverSlot, 0x38bdf8, 0.5);
    }
    if (playing && selectedTower) {
      const stats = towerLevelStats(selectedTower.kind, selectedTower.level);
      this.drawRange(
        g,
        selectedTower.x,
        selectedTower.y,
        stats.range,
        TOWER_PALETTES[selectedTower.kind].light,
        0.5,
      );
      this.drawSlotHighlight(g, { col: selectedTower.col, row: selectedTower.row }, 0xfde047, 0.9);
    } else if (playing && previewSlot) {
      const stats = towerLevelStats(this.selectedBuild, 1);
      const center = gridCenter(previewSlot.col, previewSlot.row);
      this.drawRange(
        g,
        center.x,
        center.y,
        stats.range,
        TOWER_PALETTES[this.selectedBuild].light,
        0.42,
      );
    }

    this.drawPortal(g);
    this.drawCore(g);

    for (const tower of state.towers) this.drawTower(g, tower);
    for (const enemy of state.enemies) this.drawEnemy(g, enemy);
    for (const projectile of state.projectiles) this.drawProjectile(g, projectile);

    for (const ring of this.rings) {
      const alpha = Math.max(0, ring.life / ring.maxLife);
      g.lineStyle(ring.width, ring.color, alpha * 0.8);
      g.strokeCircle(ring.x, ring.y, ring.radius);
    }
    for (const particle of this.particles) {
      const ratio = Math.max(0, particle.life / particle.maxLife);
      g.fillStyle(particle.color, Math.min(1, ratio * 1.2));
      g.fillCircle(particle.x, particle.y, particle.size * (0.35 + 0.65 * ratio));
    }
  }

  private previewSlot(): GridPoint | null {
    const state = this.engine.state;
    const selected = state.selected;
    if (selected && !this.engine.towerAt(selected.col, selected.row)) return selected;
    if (this.hoverSlot && !this.engine.towerAt(this.hoverSlot.col, this.hoverSlot.row)) {
      return this.hoverSlot;
    }
    return null;
  }

  private drawRange(
    g: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    radius: number,
    color: number,
    alpha: number,
  ): void {
    g.fillStyle(color, alpha * 0.09);
    g.fillCircle(x, y, radius);
    g.lineStyle(1.5, color, alpha * 0.75);
    g.strokeCircle(x, y, radius);
    for (let index = 0; index < 24; index += 1) {
      const angle = (index / 24) * Math.PI * 2;
      const px = x + Math.cos(angle) * radius;
      const py = y + Math.sin(angle) * radius;
      g.fillStyle(color, alpha * 0.5);
      g.fillCircle(px, py, 1.4);
    }
  }

  private drawSlotHighlight(
    g: Phaser.GameObjects.Graphics,
    slot: GridPoint,
    color: number,
    alpha: number,
  ): void {
    const center = gridCenter(slot.col, slot.row);
    const size = CELL_SIZE - 12;
    g.lineStyle(2.5, color, alpha);
    g.strokeRoundedRect(center.x - size / 2, center.y - size / 2, size, size, 9);
    g.fillStyle(color, alpha * 0.08);
    g.fillRoundedRect(center.x - size / 2, center.y - size / 2, size, size, 9);
  }

  private drawPortal(g: Phaser.GameObjects.Graphics): void {
    const center = gridCenter(0, 1);
    const pulse = 0.5 + 0.5 * Math.sin(this.timeAlive * 3.2);
    g.fillStyle(0x6d28d9, 0.12 + pulse * 0.08);
    g.fillCircle(center.x, center.y, 30 + pulse * 4);
    g.lineStyle(2, 0xa78bfa, 0.45 + pulse * 0.25);
    g.strokeCircle(center.x, center.y, 20 + pulse * 3);
    g.lineStyle(1.5, 0xe9d5ff, 0.55);
    g.strokeCircle(center.x, center.y, 12);
    g.fillStyle(0x2e1065, 0.75);
    g.fillCircle(center.x, center.y, 10);
  }

  private drawCore(g: Phaser.GameObjects.Graphics): void {
    const center = gridCenter(CORE_POINT.col, CORE_POINT.row);
    const t = this.timeAlive;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.4);
    g.fillStyle(0xf59e0b, 0.08 + pulse * 0.05);
    g.fillCircle(center.x, center.y, 38 + pulse * 5);
    g.fillStyle(0xfbbf24, 0.1);
    g.fillCircle(center.x, center.y, 25);

    const spin = t * 0.6;
    for (let index = 0; index < 6; index += 1) {
      const angle = spin + (index / 6) * Math.PI * 2;
      const px = center.x + Math.cos(angle) * 21;
      const py = center.y + Math.sin(angle) * 21;
      g.fillStyle(0xfde68a, 0.5);
      g.fillCircle(px, py, 2.2);
    }

    fillPoly(
      g,
      center.x,
      center.y,
      [
        [0, -17],
        [11, -5],
        [8, 13],
        [-8, 13],
        [-11, -5],
      ],
      0xfbbf24,
      0.95,
    );
    fillPoly(
      g,
      center.x,
      center.y,
      [
        [0, -13],
        [6, -3],
        [4, 8],
        [-4, 8],
        [-6, -3],
      ],
      0xfef3c7,
      0.9,
    );
    g.lineStyle(1.4, 0xffffff, 0.5);
    g.lineBetween(center.x, center.y - 13, center.x, center.y + 8);
    g.lineBetween(center.x - 7, center.y - 2, center.x + 7, center.y + 7);
    g.lineBetween(center.x + 7, center.y - 2, center.x - 7, center.y + 7);
    g.lineStyle(2, 0xfde68a, 0.45 + pulse * 0.3);
    g.strokeCircle(center.x, center.y, 28);
  }

  private drawTower(g: Phaser.GameObjects.Graphics, tower: Tower): void {
    const palette = TOWER_PALETTES[tower.kind];
    const { x, y } = tower;
    const level = tower.level;

    g.fillStyle(0x000000, 0.3);
    g.fillEllipse(x, y + 13, 36, 13);
    g.fillStyle(0x08121f, 0.95);
    g.fillCircle(x, y, 19);
    g.lineStyle(2, palette.base, 0.85);
    g.strokeCircle(x, y, 19);
    g.fillStyle(palette.dark, 0.65);
    g.fillCircle(x, y, 14);

    if (tower.kind === 'pulse') {
      const tipX = x + Math.cos(tower.angle) * 16;
      const tipY = y + Math.sin(tower.angle) * 16;
      g.lineStyle(8, palette.dark, 1);
      g.lineBetween(x, y, tipX, tipY);
      g.lineStyle(4, palette.light, 1);
      g.lineBetween(x, y, tipX, tipY);
      g.fillStyle(palette.light, 1);
      g.fillCircle(tipX, tipY, 3.6);
      g.fillStyle(0x0b1220, 1);
      g.fillCircle(x, y, 8);
      g.fillStyle(palette.base, 1);
      g.fillCircle(x, y, 6);
      g.fillStyle(palette.light, 0.9);
      g.fillCircle(x - 1, y - 1, 2.4);
    } else if (tower.kind === 'mortar') {
      const tipX = x + Math.cos(tower.angle) * 13;
      const tipY = y + Math.sin(tower.angle) * 13;
      fillPoly(
        g,
        x,
        y,
        [
          [-14, 10],
          [-8, 2],
          [8, 2],
          [14, 10],
        ],
        palette.dark,
        0.95,
      );
      g.lineStyle(10, palette.dark, 1);
      g.lineBetween(x, y, tipX, tipY);
      g.lineStyle(5, palette.light, 1);
      g.lineBetween(x, y, tipX, tipY);
      g.lineStyle(2, 0xfff7ed, 0.95);
      g.strokeCircle(tipX, tipY, 4.4);
      g.fillStyle(palette.light, 1);
      g.fillCircle(x, y, 6);
    } else {
      fillPoly(
        g,
        x,
        y,
        [
          [0, -16],
          [12, -6],
          [10, 9],
          [0, 15],
          [-10, 9],
          [-12, -6],
        ],
        palette.dark,
        0.95,
      );
      strokePoly(
        g,
        x,
        y,
        [
          [0, -16],
          [12, -6],
          [10, 9],
          [0, 15],
          [-10, 9],
          [-12, -6],
        ],
        palette.base,
        0.9,
        1.8,
      );
      fillPoly(
        g,
        x,
        y,
        [
          [0, -10],
          [6, 0],
          [0, 10],
          [-6, 0],
        ],
        palette.light,
        0.95,
      );
      const spin = this.timeAlive * 1.4;
      for (let index = 0; index < 3; index += 1) {
        const angle = spin + (index / 3) * Math.PI * 2;
        const px = x + Math.cos(angle) * 15;
        const py = y + Math.sin(angle) * 15;
        g.fillStyle(0xbae6fd, 0.75);
        g.fillCircle(px, py, 1.9);
      }
    }

    if (tower.flash > 0) {
      const tipX = x + Math.cos(tower.angle) * 15;
      const tipY = y + Math.sin(tower.angle) * 15;
      g.fillStyle(0xffffff, Math.min(1, tower.flash * 8));
      g.fillCircle(tipX, tipY, tower.kind === 'mortar' ? 7 : 4.5);
    }

    for (let index = 0; index < level; index += 1) {
      const px = x - (level - 1) * 4 + index * 8;
      g.fillStyle(palette.light, 0.95);
      fillPoly(
        g,
        px,
        y + 15,
        [
          [0, -3],
          [3, 0],
          [0, 3],
          [-3, 0],
        ],
        palette.light,
        0.95,
      );
    }
  }

  private drawEnemy(g: Phaser.GameObjects.Graphics, enemy: Enemy): void {
    const palette = ENEMY_PALETTES[enemy.kind];
    const { x, y, radius } = enemy;
    const blink = enemy.hitFlash > 0;

    g.fillStyle(0x000000, 0.28);
    g.fillEllipse(x, y + radius * 0.82, radius * 2.1, radius * 0.7);

    if (enemy.kind === 'drone') {
      fillPoly(
        g,
        x,
        y,
        [
          [0, -radius],
          [radius, 0],
          [0, radius],
          [-radius, 0],
        ],
        palette.base,
        1,
      );
      fillPoly(
        g,
        x,
        y,
        [
          [0, -radius * 0.55],
          [radius * 0.55, 0],
          [0, radius * 0.55],
          [-radius * 0.55, 0],
        ],
        palette.light,
        0.9,
      );
      g.fillStyle(palette.dark, 0.9);
      g.fillCircle(x, y, radius * 0.28);
    } else if (enemy.kind === 'runner') {
      const direction = pointAtPathDistance(enemy.distance).angle;
      const front = rotate(radius, 0, direction);
      const backL = rotate(-radius * 0.7, -radius * 0.8, direction);
      const backR = rotate(-radius * 0.7, radius * 0.8, direction);
      const notch = rotate(-radius * 0.1, 0, direction);
      fillPoly(
        g,
        x,
        y,
        [
          [front.x, front.y],
          [backL.x, backL.y],
          [notch.x, notch.y],
          [backR.x, backR.y],
        ],
        palette.base,
        1,
      );
      fillPoly(
        g,
        x,
        y,
        [
          [rotate(radius * 0.45, 0, direction).x, rotate(radius * 0.45, 0, direction).y],
          [
            rotate(-radius * 0.3, -radius * 0.35, direction).x,
            rotate(-radius * 0.3, -radius * 0.35, direction).y,
          ],
          [rotate(-radius * 0.1, 0, direction).x, rotate(-radius * 0.1, 0, direction).y],
        ],
        palette.light,
        0.9,
      );
      g.lineStyle(1.5, palette.light, 0.5);
      const tail = rotate(-radius * 1.1, 0, direction);
      g.lineBetween(x + tail.x, y + tail.y, x + backL.x, y + backL.y);
      g.lineBetween(x + tail.x, y + tail.y, x + backR.x, y + backR.y);
    } else if (enemy.kind === 'tank') {
      const half = radius * 0.86;
      g.fillStyle(palette.dark, 1);
      g.fillRoundedRect(x - half, y - half, half * 2, half * 2, 4);
      g.lineStyle(2, palette.base, 0.95);
      g.strokeRoundedRect(x - half, y - half, half * 2, half * 2, 4);
      g.fillStyle(0x111827, 0.9);
      g.fillRect(x - half, y - half - 3, half * 2, 3);
      g.fillRect(x - half, y + half, half * 2, 3);
      g.fillStyle(palette.base, 1);
      g.fillCircle(x, y, radius * 0.5);
      g.fillStyle(palette.light, 0.9);
      g.fillCircle(x, y, radius * 0.26);
      g.lineStyle(4, palette.light, 0.9);
      g.lineBetween(x, y, x + Math.cos(0.6) * radius * 0.7, y + Math.sin(0.6) * radius * 0.7);
    } else if (enemy.kind === 'warden') {
      const points: PointTuple[] = regularPolygon(0, 0, radius, 6, Math.PI / 6).map(
        (point) => [point.x, point.y] as const,
      );
      fillPoly(g, x, y, points, palette.dark, 1);
      strokePoly(g, x, y, points, palette.base, 0.95, 2);
      fillPoly(
        g,
        x,
        y,
        [
          [0, -radius * 0.55],
          [radius * 0.42, 0],
          [0, radius * 0.55],
          [-radius * 0.42, 0],
        ],
        palette.light,
        0.95,
      );
      g.lineStyle(1.4, 0xfff7ed, 0.6);
      g.strokeCircle(x, y, radius * 0.72);
    } else {
      const spin = this.timeAlive * 0.8;
      g.fillStyle(palette.base, 0.09);
      g.fillCircle(x, y, radius * 1.6);
      const spikes: PointTuple[] = [];
      for (let index = 0; index < 16; index += 1) {
        const angle = spin + (index / 16) * Math.PI * 2;
        const length = index % 2 === 0 ? radius * 1.18 : radius * 0.82;
        spikes.push([Math.cos(angle) * length, Math.sin(angle) * length]);
      }
      fillPoly(g, x, y, spikes, palette.dark, 1);
      strokePoly(g, x, y, spikes, palette.base, 0.9, 1.6);
      g.fillStyle(palette.light, 0.95);
      g.fillCircle(x, y, radius * 0.32);
      g.fillStyle(0x7f1d1d, 1);
      g.fillCircle(x, y, radius * 0.2);
      g.lineStyle(2, 0xfef3c7, 0.55 + 0.3 * Math.sin(this.timeAlive * 5));
      g.strokeCircle(x, y, radius * 0.5);
    }

    if (blink) {
      g.fillStyle(0xffffff, 0.55);
      g.fillCircle(x, y, radius * 0.9);
    }

    if (enemy.slowTimer > 0) {
      g.lineStyle(1.5, 0x7dd3fc, 0.6);
      g.strokeCircle(x, y, radius + 4);
      g.fillStyle(0xbae6fd, 0.7);
      for (let index = 0; index < 4; index += 1) {
        const angle = this.timeAlive * 2 + (index / 4) * Math.PI * 2;
        g.fillCircle(x + Math.cos(angle) * (radius + 5), y + Math.sin(angle) * (radius + 5), 1.4);
      }
    }

    const barWidth = clamp(radius * 2.4, 18, enemy.kind === 'boss' ? 74 : 46);
    const barY = y - radius - (enemy.kind === 'boss' ? 16 : 11);
    const ratio = clamp(enemy.hp / enemy.maxHp, 0, 1);
    g.fillStyle(0x020617, 0.85);
    g.fillRoundedRect(x - barWidth / 2 - 1, barY - 1, barWidth + 2, 7, 3);
    g.fillStyle(ratio > 0.5 ? 0x4ade80 : ratio > 0.25 ? 0xfbbf24 : 0xf43f5e, 1);
    g.fillRoundedRect(x - barWidth / 2, barY, Math.max(1, barWidth * ratio), 5, 2);
  }

  private drawProjectile(g: Phaser.GameObjects.Graphics, projectile: Projectile): void {
    const palette = TOWER_PALETTES[projectile.kind];
    const target = this.engine.state.enemies.find((enemy) => enemy.id === projectile.targetId);
    const angle = target
      ? Math.atan2(target.y - projectile.y, target.x - projectile.x)
      : -Math.PI / 2;

    if (projectile.kind === 'pulse') {
      g.lineStyle(3, palette.light, 0.55);
      g.lineBetween(
        projectile.x - Math.cos(angle) * 11,
        projectile.y - Math.sin(angle) * 11,
        projectile.x,
        projectile.y,
      );
      g.fillStyle(0xffffff, 0.95);
      g.fillCircle(projectile.x, projectile.y, 2.6);
      g.fillStyle(palette.glow, 0.35);
      g.fillCircle(projectile.x, projectile.y, 5);
    } else if (projectile.kind === 'mortar') {
      g.lineStyle(5, palette.base, 0.35);
      g.lineBetween(
        projectile.x - Math.cos(angle) * 14,
        projectile.y - Math.sin(angle) * 14,
        projectile.x,
        projectile.y,
      );
      g.fillStyle(palette.dark, 1);
      g.fillCircle(projectile.x, projectile.y, 5.2);
      g.fillStyle(palette.light, 1);
      g.fillCircle(projectile.x, projectile.y, 3.4);
    } else {
      fillPoly(
        g,
        projectile.x,
        projectile.y,
        [
          [0, -6],
          [4, 0],
          [0, 6],
          [-4, 0],
        ],
        0xbae6fd,
        0.95,
      );
      g.fillStyle(0xffffff, 0.8);
      g.fillCircle(projectile.x, projectile.y, 1.6);
    }
  }

  private drawHud(): void {
    const L = this.layoutData;
    const state = this.engine.state;
    const g = this.hudGfx;
    g.clear();

    // HUD bar.
    g.fillStyle(0x071a2b, 0.85);
    g.fillRoundedRect(L.pad, 3, L.w - L.pad * 2, L.hudH - 6, 12);
    g.lineStyle(1, 0x38bdf8, 0.16);
    g.strokeRoundedRect(L.pad + 0.5, 3.5, L.w - L.pad * 2 - 1, L.hudH - 7, 12);

    const iconY = 3 + L.hudH * 0.58;
    for (let index = 0; index < 4; index += 1) {
      const x = L.pad + L.hudGroupW * index + 13;
      this.drawHudIcon(g, index, x, iconY, Math.max(4, L.hudSmall * 0.62));
    }

    if (state.status !== 'playing') return;

    // Panel chrome.
    g.fillStyle(0x081827, 0.92);
    g.fillRoundedRect(L.panelX, L.panelY, L.panelW, L.panelH, 12);
    g.lineStyle(1, 0x38bdf8, 0.14);
    g.strokeRoundedRect(L.panelX + 0.5, L.panelY + 0.5, L.panelW - 1, L.panelH - 1, 12);

    const tower = this.engine.selectedTower();
    if (!tower) {
      L.shopCards.forEach((card, index) => {
        const kind = TOWER_KINDS[index];
        const isSelected = kind === this.selectedBuild;
        g.fillStyle(isSelected ? 0x0e3140 : 0x0b1f2e, isSelected ? 1 : 0.9);
        g.fillRoundedRect(card.x, card.y, card.w, card.h, 9);
        g.lineStyle(isSelected ? 2 : 1, isSelected ? 0x67e8f9 : 0x38bdf8, isSelected ? 0.9 : 0.18);
        g.strokeRoundedRect(card.x, card.y, card.w, card.h, 9);
        this.drawMiniTower(
          g,
          kind,
          card.x + Math.max(17, card.h * 0.38),
          card.y + card.h / 2,
          Math.min(card.h * 0.3, 13),
        );
      });
    } else {
      this.drawActionButton(
        g,
        L.upgradeButton,
        tower.level >= MAX_TOWER_LEVEL ? 0x1e293b : 0x3f2c05,
        tower.level >= MAX_TOWER_LEVEL ? 0x64748b : 0xfbbf24,
        tower.level >= MAX_TOWER_LEVEL ? 0.35 : 1,
      );
      this.drawActionButton(g, L.sellButton, 0x2a0e18, 0xfb7185, 1);
    }

    // Wave button and speed toggle.
    const prep = state.phase === 'prep';
    g.fillStyle(prep ? 0x0e7490 : 0x102235, prep ? 0.9 : 0.85);
    g.fillRoundedRect(L.waveButton.x, L.waveButton.y, L.waveButton.w, L.waveButton.h, 9);
    g.lineStyle(prep ? 2 : 1, prep ? 0x67e8f9 : 0x38bdf8, prep ? 0.95 : 0.22);
    g.strokeRoundedRect(L.waveButton.x, L.waveButton.y, L.waveButton.w, L.waveButton.h, 9);
    g.fillStyle(0x0f2538, 1);
    g.fillRoundedRect(L.speedButton.x, L.speedButton.y, L.speedButton.w, L.speedButton.h, 9);
    g.lineStyle(1, 0x38bdf8, 0.4);
    g.strokeRoundedRect(L.speedButton.x, L.speedButton.y, L.speedButton.w, L.speedButton.h, 9);
  }

  private drawActionButton(
    g: Phaser.GameObjects.Graphics,
    rect: Rect,
    fill: number,
    border: number,
    alpha: number,
  ): void {
    g.fillStyle(fill, 0.95);
    g.fillRoundedRect(rect.x, rect.y, rect.w, rect.h, 9);
    g.lineStyle(1.5, border, 0.55);
    g.strokeRoundedRect(rect.x, rect.y, rect.w, rect.h, 9);
    g.fillStyle(border, 0.12 * alpha);
    g.fillRoundedRect(rect.x + 4, rect.y + 4, rect.w - 8, rect.h - 8, 7);
  }

  private drawMiniTower(
    g: Phaser.GameObjects.Graphics,
    kind: TowerKind,
    x: number,
    y: number,
    size: number,
  ): void {
    const palette = TOWER_PALETTES[kind];
    g.fillStyle(0x08121f, 1);
    g.fillCircle(x, y, size);
    g.lineStyle(1.5, palette.base, 0.9);
    g.strokeCircle(x, y, size);
    if (kind === 'pulse') {
      g.lineStyle(3, palette.light, 1);
      g.lineBetween(x, y, x + size * 0.7, y - size * 0.7);
      g.fillStyle(palette.light, 1);
      g.fillCircle(x + size * 0.7, y - size * 0.7, 2);
    } else if (kind === 'mortar') {
      fillPoly(
        g,
        x,
        y,
        [
          [-size * 0.5, size * 0.5],
          [size * 0.2, size * 0.1],
          [size * 0.6, size * 0.4],
        ],
        palette.light,
        0.95,
      );
      g.lineStyle(3, palette.light, 1);
      g.lineBetween(x, y, x + size * 0.55, y - size * 0.45);
    } else {
      fillPoly(
        g,
        x,
        y,
        [
          [0, -size * 0.75],
          [size * 0.55, 0],
          [0, size * 0.75],
          [-size * 0.55, 0],
        ],
        palette.light,
        0.95,
      );
    }
  }

  private drawHudIcon(
    g: Phaser.GameObjects.Graphics,
    index: number,
    x: number,
    y: number,
    size: number,
  ): void {
    if (index === 0) {
      g.fillStyle(0xfbbf24, 1);
      g.fillCircle(x, y, size);
      g.lineStyle(1, 0xfef3c7, 0.8);
      g.strokeCircle(x, y, size * 0.62);
    } else if (index === 1) {
      g.fillStyle(0xfb7185, 1);
      g.fillCircle(x - size * 0.45, y - size * 0.22, size * 0.52);
      g.fillCircle(x + size * 0.45, y - size * 0.22, size * 0.52);
      fillPoly(
        g,
        x,
        y,
        [
          [-size, -size * 0.4],
          [size, -size * 0.4],
          [0, size],
        ],
        0xfb7185,
        1,
      );
    } else if (index === 2) {
      g.fillStyle(0x22d3ee, 0.9);
      g.fillRect(x - size * 0.8, y - size, size * 0.32, size * 2);
      g.fillStyle(0x67e8f9, 0.95);
      g.fillRect(x - size * 0.48, y - size, size * 1.25, size * 0.9);
      g.fillStyle(0xa5f3fc, 0.9);
      g.fillRect(x - size * 0.48, y - size, size * 1.25, size * 0.28);
    } else {
      const points: PointTuple[] = [];
      for (let point = 0; point < 10; point += 1) {
        const angle = -Math.PI / 2 + (point / 10) * Math.PI * 2;
        const radius = point % 2 === 0 ? size : size * 0.45;
        points.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
      }
      fillPoly(g, x, y, points, 0xfde047, 1);
    }
  }

  private drawOverlay(): void {
    const L = this.layoutData;
    const state = this.engine.state;
    const g = this.overlayGfx;
    g.clear();

    if (this.damageFlash > 0) {
      g.fillStyle(0xf43f5e, this.damageFlash * 0.2);
      g.fillRoundedRect(L.boardX, L.boardY, L.boardSize, L.boardSize, 16);
    }

    if (state.status === 'playing') return;

    g.fillStyle(0x02060f, 0.74);
    g.fillRect(0, 0, L.w, L.h);
    const panel = L.overlayPanel;
    g.fillStyle(0x081a2a, 0.92);
    g.fillRoundedRect(panel.x, panel.y, panel.w, panel.h, 16);
    g.lineStyle(1.5, state.status === 'won' ? 0xfbbf24 : 0xf43f5e, 0.5);
    g.strokeRoundedRect(panel.x, panel.y, panel.w, panel.h, 16);
    g.lineStyle(1, 0x38bdf8, 0.18);
    g.strokeRoundedRect(panel.x + 7, panel.y + 7, panel.w - 14, panel.h - 14, 12);

    const button = L.restartButton;
    g.fillStyle(state.status === 'won' ? 0xfbbf24 : 0xfb7185, 0.92);
    g.fillRoundedRect(button.x, button.y, button.w, button.h, 10);
    g.lineStyle(1.5, 0xfff7ed, 0.55);
    g.strokeRoundedRect(button.x, button.y, button.w, button.h, 10);
  }

  private syncTexts(): void {
    const L = this.layoutData;
    const state = this.engine.state;
    const playing = state.status === 'playing';
    const tower = this.engine.selectedTower();
    const selected = state.selected;
    const emptySelected =
      selected !== null && this.engine.towerAt(selected.col, selected.row) === null;
    const def = TOWER_DEFINITIONS[this.selectedBuild];

    this.setValue(this.goldValue, String(state.gold));
    this.setValue(this.livesValue, `${state.lives}/${state.maxLives}`);
    this.setValue(this.waveValue, `${state.wave}/${state.totalWaves}`);
    this.setValue(this.scoreValue, String(state.score));
    this.speedText.setText(`${state.speed}x`);
    this.speedText.setColor(state.speed === 2 ? '#67e8f9' : '#cbd5e1');

    this.shopNames.forEach((text, index) => {
      text.setVisible(playing && !tower);
      text.setColor(TOWER_KINDS[index] === this.selectedBuild ? '#ecfeff' : '#cbd5e1');
    });
    this.shopCosts.forEach((text) => text.setVisible(playing && !tower));
    this.shopKeys.forEach((text) => text.setVisible(playing && !tower));

    this.upgradeText.setVisible(playing && tower !== null);
    this.sellText.setVisible(playing && tower !== null);
    if (tower) {
      const stats = towerLevelStats(tower.kind, tower.level);
      const upgradeCost = stats.upgradeCost;
      this.upgradeText.setText(
        tower.level >= MAX_TOWER_LEVEL ? '已满级' : `升级 · ${upgradeCost} 金`,
      );
      const refund = Math.floor(tower.invested * SELL_REFUND_RATE);
      this.sellText.setText(`出售 · +${refund} 金`);
      this.upgradeText.setColor(
        tower.level >= MAX_TOWER_LEVEL || state.gold < upgradeCost ? '#94a3b8' : '#fde047',
      );
    }

    if (playing) {
      if (tower) {
        this.panelTitle.setText(`${TOWER_DEFINITIONS[tower.kind].name} · Lv.${tower.level}`);
        this.panelSub.setText(this.towerStatsText(tower));
        this.hintText.setText(
          L.panelSide ? 'U 升级 · X 出售 · 点击空白取消' : this.towerStatsText(tower),
        );
      } else if (emptySelected && selected) {
        this.panelTitle.setText(`空地 · ${def.name} ${def.cost} 金`);
        this.panelSub.setText('选择下方防御塔开始建造');
        this.hintText.setText(
          L.panelSide ? '点同一塔位或下方卡片建造' : `再点一次该塔位建造 · 需 ${def.cost} 金币`,
        );
      } else {
        this.panelTitle.setText('防御塔工坊');
        this.panelSub.setText('');
        this.hintText.setText(
          L.panelSide
            ? '点击空塔位建造 · 点击防御塔管理'
            : '点击空塔位选择建造 · 点击已有防御塔升级 / 出售',
        );
      }
    } else {
      this.panelTitle.setText('');
      this.panelSub.setText('');
      this.hintText.setText('');
    }
    this.panelSub.setVisible(L.panelSide && playing && tower !== null);

    const prep = state.phase === 'prep';
    this.waveButtonText.setVisible(playing);
    this.waveSubText.setVisible(playing);
    this.speedText.setVisible(playing);
    if (playing) {
      if (prep) {
        const bonus = Math.min(
          EARLY_START_BONUS_CAP,
          Math.ceil(state.prepTimer) * EARLY_START_BONUS_PER_SECOND,
        );
        this.waveButtonText.setText(`开始第 ${state.wave} 波`);
        this.waveSubText.setText(`倒计时 ${Math.ceil(state.prepTimer)}s · 提前 +${bonus} 金`);
      } else {
        const remaining = state.enemies.length + state.spawnQueue.length;
        this.waveButtonText.setText(`第 ${state.wave} 波 · 作战中`);
        this.waveSubText.setText(`剩余 ${remaining} 个敌人`);
      }
    }

    // Ghost build preview label.
    const preview = playing && !tower ? this.previewSlot() : null;
    if (preview) {
      const center = gridCenter(preview.col, preview.row);
      const screenX = L.boardX + center.x * L.scale;
      const screenY = L.boardY + center.y * L.scale - 26;
      this.ghostText
        .setText(`${def.name} · ${def.cost} 金`)
        .setPosition(clamp(screenX, 60, L.w - 60), Math.max(28, screenY))
        .setVisible(true);
    } else {
      this.ghostText.setVisible(false);
    }

    this.noticeText.setVisible(playing && this.noticeTimer > 0 && this.notice.length > 0);
    if (this.noticeText.visible) this.noticeText.setText(this.notice);

    const ended = state.status !== 'playing';
    this.overlayTitle.setVisible(ended);
    this.overlayStats.setVisible(ended);
    this.overlayButtonText.setVisible(ended);
    if (ended) {
      const won = state.status === 'won';
      this.overlayTitle.setText(won ? '晶核守住！' : '晶核失守');
      this.overlayTitle.setColor(won ? '#fde68a' : '#fda4af');
      this.overlayStats.setText(this.overlayLines);
      this.overlayButtonText.setText(won ? '再来一局' : '重新布防');
    }

    // Hide HUD value flair when fully ended but keep the summary visible above the dim.
    this.goldLabel.setAlpha(ended ? 0.35 : 1);
    this.goldValue.setAlpha(ended ? 0.35 : 1);
    this.livesLabel.setAlpha(ended ? 0.35 : 1);
    this.livesValue.setAlpha(ended ? 0.35 : 1);
    this.waveLabel.setAlpha(ended ? 0.35 : 1);
    this.waveValue.setAlpha(ended ? 0.35 : 1);
    this.scoreLabel.setAlpha(ended ? 0.35 : 1);
    this.scoreValue.setAlpha(ended ? 0.35 : 1);
  }

  private towerStatsText(tower: Tower): string {
    const stats = towerLevelStats(tower.kind, tower.level);
    const rate = (1 / stats.fireInterval).toFixed(1);
    if (tower.kind === 'mortar') {
      return `伤害 ${stats.damage} · 射程 ${stats.range} · ${rate} 次/秒 · 溅射 ${stats.splashRadius}`;
    }
    if (tower.kind === 'frost') {
      const slow = Math.round((1 - stats.slowFactor) * 100);
      return `伤害 ${stats.damage} · 射程 ${stats.range} · ${rate} 次/秒 · 减速 ${slow}%`;
    }
    return `伤害 ${stats.damage} · 射程 ${stats.range} · ${rate} 次/秒`;
  }

  private setValue(text: Phaser.GameObjects.Text, value: string): void {
    if (text.text !== value) text.setText(value);
  }
}
