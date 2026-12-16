import type { GameFactory } from '../../core/GameModule';
import { PoolGame } from './PoolGame';

export { metadata } from './metadata';

export const createGame: GameFactory = () => new PoolGame();
