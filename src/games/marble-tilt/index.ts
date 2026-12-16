import type { GameFactory } from '../../core/GameModule';
import { MarbleTiltGame } from './MarbleTiltGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new MarbleTiltGame();
