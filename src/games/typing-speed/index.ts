import type { GameFactory } from '../../core/GameModule';
import { TypingSpeedGame } from './TypingSpeedGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new TypingSpeedGame();
