import type { GameFactory } from '../../core/GameModule';
import { BullsCowsGame } from './BullsCowsGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new BullsCowsGame();
