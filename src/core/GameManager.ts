import type { GameModule } from './GameModule';
import type { GameRegistry } from './GameRegistry';

export type GameStatus = 'idle' | 'loading' | 'running' | 'paused' | 'error';

export interface GameManagerSnapshot {
  gameId: string | null;
  status: GameStatus;
  error: string | null;
  /** True when the running module implements both pause() and resume(). */
  canPause: boolean;
}

export type GameManagerListener = () => void;

const IDLE_SNAPSHOT: GameManagerSnapshot = Object.freeze({
  gameId: null,
  status: 'idle',
  error: null,
  canPause: false,
});

function canPauseModule(module: GameModule): boolean {
  return typeof module.pause === 'function' && typeof module.resume === 'function';
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error.length > 0) return error;
  return '未知错误';
}

/**
 * Owns the single active game instance.
 * Only one game may run at a time: starting a new game always tears down the previous one.
 */
export class GameManager {
  private readonly registry: GameRegistry;
  private readonly listeners = new Set<GameManagerListener>();
  private snapshot: GameManagerSnapshot = IDLE_SNAPSHOT;
  private module: GameModule | null = null;
  private container: HTMLElement | null = null;
  /** Incremented on every start/stop so stale async work can detect it was superseded. */
  private token = 0;

  constructor(registry: GameRegistry) {
    this.registry = registry;
  }

  getSnapshot = (): GameManagerSnapshot => this.snapshot;

  subscribe = (listener: GameManagerListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Loads and mounts a game into the container, cleaning up any previously running game. */
  async start(gameId: string, container: HTMLElement): Promise<void> {
    const token = ++this.token;
    await this.teardown();
    if (token !== this.token) return;

    this.container = container;
    this.update({ gameId, status: 'loading', error: null, canPause: false });

    try {
      const module = await this.registry.load(gameId);
      if (token !== this.token) return;

      this.module = module;
      this.update({ canPause: canPauseModule(module) });

      await module.mount(container);
      if (token !== this.token) {
        // Superseded while mounting: release the module unless teardown already did.
        if (this.module === module) {
          this.module = null;
          await this.safeUnmount(module);
        }
        return;
      }
      this.update({ status: 'running' });
    } catch (error) {
      if (token !== this.token) return;
      const failed = this.module;
      this.module = null;
      if (failed) await this.safeUnmount(failed);
      this.update({ status: 'error', error: toErrorMessage(error), canPause: false });
    }
  }

  /** Pauses the current game and releases all resources. */
  async stop(): Promise<void> {
    const token = ++this.token;
    await this.teardown();
    // A newer start() may have taken over while the old module was unmounting.
    if (token !== this.token) return;
    this.update({ gameId: null, status: 'idle', error: null, canPause: false });
  }

  pause(): void {
    const module = this.module;
    if (this.snapshot.status !== 'running' || !module || typeof module.pause !== 'function') return;
    try {
      module.pause();
      this.update({ status: 'paused' });
    } catch (error) {
      console.error('[GameManager] pause failed', error);
    }
  }

  resume(): void {
    const module = this.module;
    if (this.snapshot.status !== 'paused' || !module || typeof module.resume !== 'function') return;
    try {
      module.resume();
      this.update({ status: 'running' });
    } catch (error) {
      console.error('[GameManager] resume failed', error);
    }
  }

  togglePause(): void {
    if (this.snapshot.status === 'paused') this.resume();
    else this.pause();
  }

  /** Tears down the current instance and mounts a fresh one of the same game. */
  async restart(): Promise<void> {
    const { gameId } = this.snapshot;
    const container = this.container;
    if (!gameId || !container) return;
    await this.start(gameId, container);
  }

  private update(patch: Partial<GameManagerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  private async teardown(): Promise<void> {
    const module = this.module;
    const status = this.snapshot.status;
    this.module = null;
    this.container = null;
    if (!module) return;

    // Exit flow: pause (when supported) before unmount.
    if (typeof module.pause === 'function' && status === 'running') {
      try {
        module.pause();
      } catch (error) {
        console.error('[GameManager] pause failed during teardown', error);
      }
    }
    await this.safeUnmount(module);
  }

  private async safeUnmount(module: GameModule): Promise<void> {
    // Yield a microtask so modules that own a nested React root (Minesweeper) are never
    // unmounted synchronously while the host React tree is still rendering/committing.
    await Promise.resolve();
    try {
      await module.unmount();
    } catch (error) {
      console.error('[GameManager] unmount failed', error);
    }
  }
}
