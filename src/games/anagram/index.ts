import type { GameFactory } from '../../core/GameModule';
import { AnagramGame } from './AnagramGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new AnagramGame();
