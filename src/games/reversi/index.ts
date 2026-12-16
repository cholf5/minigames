import type { GameFactory } from '../../core/GameModule';
import { ReversiGame } from './ReversiGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new ReversiGame();
