import type { GameFactory } from '../../core/GameModule';
import { SimonSequenceGame } from './SimonSequenceGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SimonSequenceGame();
