import type { GameFactory } from '../../core/GameModule';
import { PoetryFillGame } from './PoetryFillGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new PoetryFillGame();
