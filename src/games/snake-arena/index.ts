import type { GameFactory } from '../../core/GameModule';
import { SnakeArenaGame } from './SnakeArenaGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SnakeArenaGame();
