import type { GameFactory } from '../../core/GameModule';
import { FruitSliceGame } from './FruitSliceGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new FruitSliceGame();
