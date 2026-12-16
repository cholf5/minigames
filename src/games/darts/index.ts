import type { GameFactory } from '../../core/GameModule';
import { DartsGame } from './DartsGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new DartsGame();
