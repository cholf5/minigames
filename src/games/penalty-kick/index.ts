import type { GameFactory } from '../../core/GameModule';
import { PenaltyKickGame } from './PenaltyKickGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new PenaltyKickGame();
