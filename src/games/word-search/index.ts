import type { GameFactory } from '../../core/GameModule';
import { WordSearchGame } from './WordSearchGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new WordSearchGame();
