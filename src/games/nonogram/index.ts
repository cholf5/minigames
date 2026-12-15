import type { GameFactory } from '../../core/GameModule';
import { NonogramGame } from './NonogramGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new NonogramGame();
