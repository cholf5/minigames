import type { GameFactory } from '../../core/GameModule';
import { IdiomChainGame } from './IdiomChainGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new IdiomChainGame();
