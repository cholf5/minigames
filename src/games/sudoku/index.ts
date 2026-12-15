import type { GameFactory } from '../../core/GameModule';
import { SudokuGame } from './SudokuGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SudokuGame();
