import type { GameFactory } from '../../core/GameModule';
import { SpotDifferenceGame } from './SpotDifferenceGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new SpotDifferenceGame();
