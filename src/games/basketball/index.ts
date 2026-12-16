import type { GameFactory } from '../../core/GameModule';
import { BasketballGame } from './BasketballGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new BasketballGame();
