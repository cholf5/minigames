import type { GameFactory } from '../../core/GameModule';
import { WhackAMoleGame } from './WhackAMoleGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new WhackAMoleGame();
