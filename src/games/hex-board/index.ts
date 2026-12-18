import type { GameFactory } from '../../core/GameModule';
import { HexBoardGame } from './HexBoardGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new HexBoardGame();
