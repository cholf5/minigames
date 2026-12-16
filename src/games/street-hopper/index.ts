import type { GameFactory } from '../../core/GameModule';
import { StreetHopperGame } from './StreetHopperGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new StreetHopperGame();
