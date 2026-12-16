import type { GameFactory } from '../../core/GameModule';
import { AirHockeyGame } from './AirHockeyGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new AirHockeyGame();
