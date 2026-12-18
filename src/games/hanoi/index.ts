import type { GameFactory } from '../../core/GameModule';
import { HanoiGame } from './HanoiGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new HanoiGame();
