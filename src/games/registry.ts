import { GameRegistry } from '../core/GameRegistry';
import { buildDiscoveredEntries, type GameIndexModule, type MetadataModule } from './discoverGames';

/**
 * Built-in game catalogue, auto-discovered from the file system.
 *
 * Adding a game = create `src/games/<id>/metadata.ts` + `src/games/<id>/index.ts`.
 * - metadata is imported eagerly (tiny), so the lobby can list every game synchronously;
 * - game code stays behind a lazy `index.ts` glob, so each game is still
 *   an independent lazy chunk and the lobby bundle never includes Phaser or game logic.
 *
 * No shared file needs editing when a game folder is added, which keeps parallel game
 * development conflict-free.
 */
const metadataModules = import.meta.glob<MetadataModule>('./*/metadata.ts', { eager: true });
const gameLoaders = import.meta.glob<GameIndexModule>('./*/index.ts');

export const gameRegistry = new GameRegistry(buildDiscoveredEntries(metadataModules, gameLoaders));
