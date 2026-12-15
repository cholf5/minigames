import type { GameFactory } from '../../core/GameModule';
import { ConnectFourGame } from './ConnectFourGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new ConnectFourGame();
