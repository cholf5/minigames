import type { GameFactory } from '../../core/GameModule';
import { DominoesGame } from './DominoesGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new DominoesGame();
