import Phaser from 'phaser';
import { sound } from '../../core';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { createPhaserGame, destroyPhaserGame } from '../phaserLifecycle';
import {
  DEFAULT_DIFFICULTY,
  DEFAULT_WINNING_SCORE,
  DIFFICULTIES,
  isDifficulty,
  type Difficulty,
} from './engine';
import { AirHockeyScene } from './AirHockeyScene';
import { sanitizeStats, type AirHockeyStats } from './stats';
import './styles.css';

const store = storage.game('air-hockey');
const STATS_KEY = 'stats';
const DIFFICULTY_KEY = 'difficulty';
const TARGET_KEY = 'target';

const TARGET_SCORES = [5, 7] as const;
type TargetScore = (typeof TARGET_SCORES)[number];

function isTargetScore(value: unknown): value is TargetScore {
  return value === 5 || value === 7;
}

/** Air Hockey module: owns the Phaser instance, toolbar and the persisted record. */
export class AirHockeyGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private game: Phaser.Game | null = null;
  private scene: AirHockeyScene | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private phaserCleanup: (() => void) | null = null;
  private toolbar: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;

  private readonly difficultyButtons = new Map<Difficulty, HTMLButtonElement>();
  private readonly targetButtons = new Map<TargetScore, HTMLButtonElement>();
  private difficulty: Difficulty = DEFAULT_DIFFICULTY;
  private target: TargetScore = 7;
  private stats: AirHockeyStats = sanitizeStats(null);
  private paused = false;

  mount(container: HTMLElement): void {
    this.paused = false;
    const savedStats = store.get<unknown>(STATS_KEY, null);
    this.stats = sanitizeStats(savedStats);
    const savedDifficulty = store.get<unknown>(DIFFICULTY_KEY, null);
    this.difficulty = isDifficulty(savedDifficulty) ? savedDifficulty : DEFAULT_DIFFICULTY;
    const savedTarget = store.get<unknown>(TARGET_KEY, null);
    this.target = isTargetScore(savedTarget) ? savedTarget : DEFAULT_WINNING_SCORE;
    this.difficultyButtons.clear();
    this.targetButtons.clear();

    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const root = document.createElement('div');
    root.className = 'air-root';
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', '桌上冰球');

    const toolbar = this.buildToolbar();
    root.appendChild(toolbar);

    const host = document.createElement('div');
    host.className = 'air-host';
    root.appendChild(host);

    const statusEl = document.createElement('div');
    statusEl.className = 'air-sr';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    root.appendChild(statusEl);

    container.appendChild(root);
    this.root = root;
    this.toolbar = toolbar;
    this.statusEl = statusEl;

    const scene = new AirHockeyScene({
      difficulty: this.difficulty,
      targetScore: this.target,
      stats: this.stats,
      reducedMotion,
      onStats: (stats) => {
        this.stats = stats;
        store.set(STATS_KEY, stats);
      },
      onStatus: (text) => {
        if (this.statusEl && this.statusEl.textContent !== text) {
          this.statusEl.textContent = text;
        }
      },
    });
    this.scene = scene;

    const width = Math.max(host.clientWidth, 320);
    const height = Math.max(host.clientHeight, 320);
    const created = createPhaserGame(
      document,
      window,
      () =>
        new Phaser.Game({
          type: Phaser.AUTO,
          parent: host,
          backgroundColor: '#050912',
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
    if (this.paused) return;
    this.paused = true;
    this.scene?.pauseGame();
    this.setToolbarEnabled(false);
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.scene?.resumeGame();
    this.setToolbarEnabled(true);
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
    this.toolbar = null;
    this.statusEl = null;
    this.difficultyButtons.clear();
    this.targetButtons.clear();
  }

  private buildToolbar(): HTMLDivElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'air-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '桌上冰球设置');

    const brand = document.createElement('span');
    brand.className = 'air-brand';
    brand.textContent = '桌上冰球';
    toolbar.appendChild(brand);

    const difficultyGroup = document.createElement('div');
    difficultyGroup.className = 'air-group';
    difficultyGroup.setAttribute('role', 'group');
    difficultyGroup.setAttribute('aria-label', '难度选择');
    for (const info of DIFFICULTIES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'air-chip';
      button.textContent = info.label;
      button.title = info.hint;
      button.setAttribute('aria-label', `难度：${info.label}`);
      button.addEventListener('click', () => this.onDifficultyClick(info.id));
      this.difficultyButtons.set(info.id, button);
      difficultyGroup.appendChild(button);
    }
    toolbar.appendChild(difficultyGroup);

    const targetGroup = document.createElement('div');
    targetGroup.className = 'air-group';
    targetGroup.setAttribute('role', 'group');
    targetGroup.setAttribute('aria-label', '目标分数');
    for (const score of TARGET_SCORES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'air-chip air-chip-score';
      button.textContent = `${score} 分`;
      button.title = `先到 ${score} 分获胜`;
      button.setAttribute('aria-label', `目标分数：先到 ${score} 分`);
      button.addEventListener('click', () => this.onTargetClick(score));
      this.targetButtons.set(score, button);
      targetGroup.appendChild(button);
    }
    toolbar.appendChild(targetGroup);

    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'air-restart';
    restart.textContent = '↻ 重开';
    restart.setAttribute('aria-label', '重新开始');
    restart.addEventListener('click', () => this.onRestartClick());
    toolbar.appendChild(restart);

    this.refreshButtons();
    return toolbar;
  }

  private onDifficultyClick(difficulty: Difficulty): void {
    if (this.paused || !this.scene) return;
    if (difficulty === this.difficulty) return;
    sound.play('click');
    this.difficulty = difficulty;
    store.set(DIFFICULTY_KEY, difficulty);
    this.scene.setDifficulty(difficulty);
    this.refreshButtons();
  }

  private onTargetClick(target: TargetScore): void {
    if (this.paused || !this.scene) return;
    if (target === this.target) return;
    sound.play('click');
    this.target = target;
    store.set(TARGET_KEY, target);
    this.scene.setTargetScore(target);
    this.refreshButtons();
  }

  private onRestartClick(): void {
    if (this.paused || !this.scene) return;
    this.scene.restartMatch();
  }

  private refreshButtons(): void {
    for (const [difficulty, button] of this.difficultyButtons) {
      const active = difficulty === this.difficulty;
      button.classList.toggle('air-chip-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    for (const [score, button] of this.targetButtons) {
      const active = score === this.target;
      button.classList.toggle('air-chip-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  private setToolbarEnabled(enabled: boolean): void {
    const toolbar = this.toolbar;
    if (!toolbar) return;
    toolbar.classList.toggle('air-toolbar-paused', !enabled);
    for (const button of toolbar.querySelectorAll('button')) {
      button.disabled = !enabled;
    }
  }
}
