import type { GameFactory } from '../../core/GameModule';
import { CheckersGame } from './CheckersGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new CheckersGame();
