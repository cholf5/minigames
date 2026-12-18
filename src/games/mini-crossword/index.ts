import type { GameFactory } from '../../core/GameModule';
import { MiniCrosswordGame } from './MiniCrosswordGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new MiniCrosswordGame();
