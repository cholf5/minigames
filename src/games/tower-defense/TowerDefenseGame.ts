import Phaser from 'phaser';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { createPhaserGame, destroyPhaserGame } from '../phaserLifecycle';
import { TowerDefenseScene } from './TowerDefenseScene';
import { DEFAULT_STATS, sanitizeStats, type TowerDefenseStats } from './stats';

const store = storage.game('tower-defense');

/** Tower Defense module: owns the Phaser instance and the record persistence. */
export class TowerDefenseGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private game: Phaser.Game | null = null;
  private scene: TowerDefenseScene | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private phaserCleanup: (() => void) | null = null;

  mount(container: HTMLElement): void {
    const saved = store.get<unknown>('stats', DEFAULT_STATS);
    const stats: TowerDefenseStats = sanitizeStats(saved);

    const root = document.createElement('div');
    root.className = 'tower-root';

    const host = document.createElement('div');
    host.className = 'tower-phaser-host';
    root.appendChild(host);
    container.appendChild(root);
    this.root = root;

    const width = Math.max(host.clientWidth, 320);
    const height = Math.max(host.clientHeight, 320);

    const scene = new TowerDefenseScene({
      stats,
      onStats: (next) => store.set('stats', next),
    });
    this.scene = scene;

    const created = createPhaserGame(
      document,
      window,
      () =>
        new Phaser.Game({
          type: Phaser.AUTO,
          parent: host,
          backgroundColor: '#050b16',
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
