import type { GameFactory } from '../../core/GameModule';
import { RockPaperScissorsGame } from './RockPaperScissorsGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new RockPaperScissorsGame();
