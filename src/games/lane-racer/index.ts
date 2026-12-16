import type { GameFactory } from '../../core/GameModule';
import { LaneRacerGame } from './LaneRacerGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new LaneRacerGame();
