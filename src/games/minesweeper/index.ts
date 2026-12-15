import type { GameFactory } from '../../core/GameModule';
import { MinesweeperGame } from './MinesweeperGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new MinesweeperGame();
