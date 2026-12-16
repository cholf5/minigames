import type { GameFactory } from '../../core/GameModule';
import { ColorCardsGame } from './ColorCardsGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new ColorCardsGame();
