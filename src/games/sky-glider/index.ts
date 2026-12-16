import type { GameFactory } from '../../core/GameModule';
import { SkyGliderGame } from './SkyGliderGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SkyGliderGame();
