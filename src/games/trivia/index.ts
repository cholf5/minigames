import type { GameFactory } from '../../core/GameModule';
import { TriviaGame } from './TriviaGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new TriviaGame();
