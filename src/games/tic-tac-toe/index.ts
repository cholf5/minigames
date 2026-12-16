import type { GameFactory } from '../../core/GameModule';
import { TicTacToeGame } from './TicTacToeGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new TicTacToeGame();
