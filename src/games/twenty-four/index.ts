import type { GameFactory } from '../../core/GameModule';
import { TwentyFourGame } from './TwentyFourGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new TwentyFourGame();
