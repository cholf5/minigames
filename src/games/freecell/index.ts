import type { GameFactory } from '../../core/GameModule';
import { FreecellGame } from './FreecellGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new FreecellGame();
