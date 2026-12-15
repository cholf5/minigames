import type { GameFactory } from '../../core/GameModule';
import { BrickBreakerGame } from './BrickBreakerGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new BrickBreakerGame();
