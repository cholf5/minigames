/**
 * Unified lifecycle contract every game must implement.
 * The lobby only talks to this interface — engine details (Phaser, React, Canvas)
 * stay inside each game's own directory.
 */
export interface GameModule {
  /** Create and start the game inside the given container. */
  mount(container: HTMLElement): void | Promise<void>;
  /** Pause the game. Implement together with `resume` to enable the toolbar pause button. */
  pause?(): void;
  /** Resume a paused game. */
  resume?(): void;
  /** Completely destroy the game and release every resource it created. */
  unmount(): void | Promise<void>;
}

/** A factory that produces a fresh, unmounted game instance. */
export type GameFactory = () => GameModule;

/** Static information shown in the lobby and on the game page. */
export interface GameMetadata {
  /** Unique kebab-case identifier, e.g. "snake". */
  id: string;
  name: string;
  description: string;
  /** Category ids, see src/games/categories.ts. */
  category: string[];
  /** Cover image URL. Use the shared placeholder when a game has no cover. */
  thumbnail: string;
  /** Human readable control instructions. */
  controls: string[];
  /** Featured games appear in the lobby's "推荐游戏" row. */
  featured?: boolean;
}
