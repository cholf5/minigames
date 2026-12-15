import type { GameFactory } from '../../core/GameModule';
import { NeonDodgeGame } from './NeonDodgeGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new NeonDodgeGame();
