import type { GameFactory } from '../../core/GameModule';
import { BingoGame } from './BingoGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new BingoGame();
