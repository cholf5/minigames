import type { GameFactory } from '../../core/GameModule';
import { SpellingBeeGame } from './SpellingBeeGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SpellingBeeGame();
