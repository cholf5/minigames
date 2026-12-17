import type { GameFactory } from '../../core/GameModule';
import { HangmanGame } from './HangmanGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new HangmanGame();
