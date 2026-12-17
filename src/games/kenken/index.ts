import type { GameFactory } from '../../core/GameModule';
import { KenKenGame } from './KenKenGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new KenKenGame();
