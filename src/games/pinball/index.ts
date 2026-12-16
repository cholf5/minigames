import type { GameFactory } from '../../core/GameModule';
import { PinballGame } from './PinballGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new PinballGame();
