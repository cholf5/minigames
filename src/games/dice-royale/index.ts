import type { GameFactory } from '../../core/GameModule';
import { DiceRoyaleGame } from './DiceRoyaleGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new DiceRoyaleGame();
