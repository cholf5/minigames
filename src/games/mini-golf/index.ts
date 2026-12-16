import type { GameFactory } from '../../core/GameModule';
import { MiniGolfGame } from './MiniGolfGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new MiniGolfGame();
