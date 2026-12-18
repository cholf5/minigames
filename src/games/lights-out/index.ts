import type { GameFactory } from '../../core/GameModule';
import { LightsOutGame } from './LightsOutGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new LightsOutGame();
