import type { GameFactory } from '../../core/GameModule';
import { WaterSortGame } from './WaterSortGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new WaterSortGame();
