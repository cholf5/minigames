import type { GameFactory } from '../../core/GameModule';
import { NineMorrisGame } from './NineMorrisGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new NineMorrisGame();
