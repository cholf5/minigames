import type { GameFactory } from '../../core/GameModule';
import { MazeEscapeGame } from './MazeEscapeGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new MazeEscapeGame();
