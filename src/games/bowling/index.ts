import type { GameFactory } from '../../core/GameModule';
import { BowlingGame } from './BowlingGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new BowlingGame();
