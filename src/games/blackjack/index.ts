import type { GameFactory } from '../../core/GameModule';
import { BlackjackGame } from './BlackjackGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new BlackjackGame();
