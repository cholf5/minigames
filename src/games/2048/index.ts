import type { GameFactory } from '../../core/GameModule';
import { Game2048Game } from './Game2048Game';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new Game2048Game();
