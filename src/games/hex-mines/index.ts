import type { GameFactory } from '../../core/GameModule';
import { HexMinesGame } from './HexMinesGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new HexMinesGame();
