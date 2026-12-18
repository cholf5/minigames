import type { GameFactory } from '../../core/GameModule';
import { MancalaGame } from './MancalaGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new MancalaGame();
