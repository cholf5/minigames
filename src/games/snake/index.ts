import type { GameFactory } from '../../core/GameModule';
import { SnakeGame } from './SnakeGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SnakeGame();
