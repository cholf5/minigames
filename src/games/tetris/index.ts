import type { GameFactory } from '../../core/GameModule';
import { TetrisGame } from './TetrisGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new TetrisGame();
