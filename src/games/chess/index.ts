import type { GameFactory } from '../../core/GameModule';
import { ChessGame } from './ChessGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new ChessGame();
