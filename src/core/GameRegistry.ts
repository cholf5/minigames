import type { GameFactory, GameMetadata, GameModule } from './GameModule';

export interface GameEntry {
  metadata: GameMetadata;
  /** Lazily imports the game module and returns a factory for a fresh instance. */
  load: () => Promise<GameFactory>;
}

/**
 * Central catalogue of all games.
 * Metadata is registered eagerly (tiny), game code is loaded on demand via dynamic import.
 */
export class GameRegistry {
  private readonly entries = new Map<string, GameEntry>();

  constructor(entries: readonly GameEntry[] = []) {
    for (const entry of entries) this.register(entry);
  }

  register(entry: GameEntry): void {
    const { id } = entry.metadata;
    if (!id) throw new Error('Game metadata must include a non-empty id');
    if (this.entries.has(id)) throw new Error(`Game "${id}" is already registered`);
    this.entries.set(id, entry);
  }

  /** All registered game metadata, in registration order. */
  getAll(): GameMetadata[] {
    return Array.from(this.entries.values(), (entry) => entry.metadata);
  }

  get(id: string): GameMetadata | undefined {
    return this.entries.get(id)?.metadata;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  /** Dynamically loads the game module and creates a new instance. */
  async load(id: string): Promise<GameModule> {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`Game "${id}" is not registered`);
    const factory = await entry.load();
    return factory();
  }
}
