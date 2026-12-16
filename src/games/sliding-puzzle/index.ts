import type { GameFactory } from '../../core/GameModule';
import { SlidingPuzzleGame } from './SlidingPuzzleGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SlidingPuzzleGame();
