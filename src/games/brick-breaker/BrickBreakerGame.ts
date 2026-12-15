import Phaser from 'phaser';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import { BrickBreakerScene } from './BrickBreakerScene';
import { createPhaserGame, destroyPhaserGame } from '../phaserLifecycle';

const store = storage.game('brick-breaker');

/** Brick Breaker module: owns the Phaser instance and the high-score persistence. */
export class BrickBreakerGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private game: Phaser.Game | null = null;
  private scene: BrickBreakerScene | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private phaserCleanup: (() => void) | null = null;

  mount(container: HTMLElement): void {
    const saved = store.get<unknown>('high-score', 0);
    const highScore = typeof saved === 'number' && Number.isFinite(saved) && saved > 0 ? saved : 0;

    const root = document.createElement('div');
    root.className = 'brick-root';

    const host = document.createElement('div');
    host.className = 'brick-phaser-host';
    root.appendChild(host);
    container.appendChild(root);
    this.root = root;

    const width = Math.max(host.clientWidth, 320);
    const height = Math.max(host.clientHeight, 320);

    const scene = new BrickBreakerScene({
      highScore,
      onHighScore: (score) => {
        store.set('high-score', score);
      },
    });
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
