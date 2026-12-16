import type { GameFactory } from '../../core/GameModule';
import { WordGuessGame } from './WordGuessGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new WordGuessGame();
