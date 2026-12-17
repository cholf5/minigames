import type { GameFactory } from '../../core/GameModule';
import { BaseballGame } from './BaseballGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new BaseballGame();
