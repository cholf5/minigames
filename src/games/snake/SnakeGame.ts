import Phaser from 'phaser';
import type { GameModule } from '../../core/GameModule';
import { storage } from '../../core/Storage';
import type { Direction } from './engine';
import { SnakeScene } from './SnakeScene';
import { createPhaserGame, destroyPhaserGame } from '../phaserLifecycle';

const store = storage.game('snake');

const DPAD_BUTTONS: ReadonlyArray<{
  dir: Direction;
  label: string;
  className: string;
  aria: string;
}> = [
  { dir: 'up', label: '▲', className: 'snake-dpad-up', aria: '向上' },
  { dir: 'left', label: '◀', className: 'snake-dpad-left', aria: '向左' },
  { dir: 'right', label: '▶', className: 'snake-dpad-right', aria: '向右' },
  { dir: 'down', label: '▼', className: 'snake-dpad-down', aria: '向下' },
];

/** Snake game module: owns the Phaser instance, keyboard/swipe input and touch controls. */
export class SnakeGame implements GameModule {
  private root: HTMLDivElement | null = null;
  private game: Phaser.Game | null = null;
  private scene: SnakeScene | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private phaserCleanup: (() => void) | null = null;

  mount(container: HTMLElement): void {
    const saved = store.get<unknown>('high-score', 0);
    const highScore = typeof saved === 'number' && Number.isFinite(saved) ? saved : 0;

    const root = document.createElement('div');
    root.className = 'snake-root';

    const host = document.createElement('div');
    host.className = 'snake-phaser-host';
    root.appendChild(host);

    const dpad = document.createElement('div');
    dpad.className = 'touch-controls snake-dpad';
    for (const item of DPAD_BUTTONS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `snake-dpad-btn ${item.className}`;
      button.setAttribute('aria-label', item.aria);
      button.textContent = item.label;
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        this.scene?.inputDirection(item.dir);
      });
      dpad.appendChild(button);
    }
    root.appendChild(dpad);
    container.appendChild(root);
    this.root = root;

    const width = Math.max(host.clientWidth, 320);
    const height = Math.max(host.clientHeight, 320);

    const scene = new SnakeScene({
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
