import type { GameFactory } from '../../core/GameModule';
import { ReactionTestGame } from './ReactionTestGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new ReactionTestGame();
