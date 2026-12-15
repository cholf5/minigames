import type { GameFactory } from '../../core/GameModule';
import { GomokuGame } from './GomokuGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new GomokuGame();
