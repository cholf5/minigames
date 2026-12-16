import type { GameFactory } from '../../core/GameModule';
import { MatchThreeGame } from './MatchThreeGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new MatchThreeGame();
