import type { GameFactory } from '../../core/GameModule';
import { BlockFitGame } from './BlockFitGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new BlockFitGame();
